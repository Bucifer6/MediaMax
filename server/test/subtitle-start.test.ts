// How soon subtitles show: a track inside a film is read with the film, which takes minutes for a big file on a slow disk.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { extractArgs, extractSubtitle, partialContent, prefetchSubtitle, readFrom, subtitleTrackList } = await import('../src/services/subtitles.ts');

const { encodeSup, sampleBitmap } = await import('../../web/test/pgsEncode.ts');
const { parsePgs } = await import('../../web/src/player/subtitles/pgs.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-substart-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const MINUTES = 10;
const film = path.join(dir, 'film.mkv');
/** A film with a line every 5 seconds, as SubRip (stream 1), as ASS (stream 2) and as pictures (PGS, stream 3). */
const made = (() => {
  const ts = (s: number) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
  let srt = '';
  for (let s = 5, i = 1; s < MINUTES * 60 - 5; s += 5, i++) srt += `${i}\n${ts(s)} --> ${ts(s + 2)}\nLine at ${s} s\n\n`;
  fs.writeFileSync(path.join(dir, 'film.srt'), srt);
  const bitmap = { x: 40, y: 150, width: 240, height: 40, pixels: sampleBitmap(240, 40) };
  const palette = [1, 2, 3].map((index) => ({ index, r: 255, g: 255, b: 255, a: 255 }));
  const pictures = [...srt.matchAll(/Line at (\d+) s/g)].map((m) => ({ startMs: Number(m[1]) * 1000, endMs: Number(m[1]) * 1000 + 2000, bitmap, palette }));
  fs.writeFileSync(path.join(dir, 'film.sup'), encodeSup(pictures, { width: 320, height: 240 }));
  try {
    execFileSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=160x90:r=5:d=${MINUTES * 60}`, '-i', path.join(dir, 'film.srt'), '-i', path.join(dir, 'film.sup'),
      '-map', '0:v', '-map', '1', '-map', '1', '-map', '2', '-c:v', 'mpeg4', '-g', '25', '-c:s:0', 'srt', '-c:s:1', 'ass', '-c:s:2', 'copy', film]);
    return true;
  } catch {
    return false;
  }
})();
const skip = !made && 'ffmpeg not installed';

let n = 0;
/** A library film: a copy of its own (a path belongs to one film), or read from `url`. */
function media(url: string | null = null): string {
  const id = `substart-${++n}`;
  const copy = path.join(dir, `${id}.mkv`);
  if (!url) fs.copyFileSync(film, copy);
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES (?, 'movie', 'S', 's', '2026', '2026')", id);
  db.run('INSERT INTO media (id, item_id, path, remote_url, mtime, duration_ms, subs) VALUES (?, ?, ?, ?, 1700, ?, ?)', `${id}-m`, id, url ? null : copy, url, MINUTES * 60_000,
    JSON.stringify(['subrip', 'ass', 'hdmv_pgs_subtitle'].map((codec, i) => ({ index: i + 1, codec, language: 'eng', title: null, default: false, forced: false, external: false }))));
  return `${id}-m`;
}
async function until(what: string, ok: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; !ok();) {
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** When the lines (or pictures) of a track begin, in seconds, in the order they come. */
const linesOf = (data: Buffer | string, ext = 'srt') => (ext === 'sup'
  ? parsePgs(data as Buffer).events.filter((e) => e.compositions.length).map((e) => Math.round(e.start / 1000))
  : [...data.toString().matchAll(/Line at (\d+) s/g)].map((m) => Number(m[1])));

/** Serves the first half of the film, and the rest once `finish` is called: a disk that is still busy reading it. */
async function halfRead() {
  const data = fs.readFileSync(film);
  const half = data.length >> 1;
  let finish = () => {};
  const rest = new Promise<void>((r) => (finish = r));
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/x-matroska', 'Content-Length': data.length });
    res.write(data.subarray(0, half));
    void rest.then(() => res.end(data.subarray(half)));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/film.mkv`, finish, close: () => server.close() };
}

for (const [index, ext] of [[1, 'srt'], [1, 'vtt'], [2, 'ass']] as const) {
  test(`the first lines are there while the rest of the film is still being read (.${ext})`, { skip }, async (tt) => {
    const slow = await halfRead();
    tt.after(() => slow.close());
    const ex = extractSubtitle(media(slow.url), index, ext);
    try {
      await until('every line read so far, before the film has been read', () => linesOf(partialContent(ex)).includes(200));
      assert.ok(linesOf(partialContent(ex)).includes(5));
      assert.equal(ex.complete, false, 'the film has not been read to the end yet');
    } finally {
      slow.finish();
    }
    assert.match(fs.readFileSync(await ex.done, 'utf8'), /Line at 590 s/, 'and the finished track has them all');
  });
}

/* ------------------------- resuming, skipping, switching on in the middle ------------------------- */

/** An ffmpeg whose read from the start of the film gets no further than `stopAt` seconds until `finish` is called. Reads from a later point are the real thing. */
function slowFromTheStart(tt: { after: (fn: () => void) => void }, stopAt: number) {
  const real = config.ffmpeg;
  const gate = path.join(dir, `gate-${++n}`);
  const calls = path.join(dir, `calls-${n}`);
  const fake = path.join(dir, `ffmpeg-${n}.sh`);
  // First a cut of the track up to `stopAt`, in place; then, once the gate is open, the full run over it.
  fs.writeFileSync(fake, `#!/bin/sh
echo "$*" >> "${calls}"
case " $* " in *" -ss "*) exec "${real}" "$@";; esac
for last; do :; done
"${real}" -v error -nostdin -y -t ${stopAt} -i "${film}" -map 0:\${VIBE_TEST_STREAM:-1} -c:s copy -f \${VIBE_TEST_FORMAT:-srt} "$last"
while [ ! -e "${gate}" ]; do sleep 0.02; done
exec "${real}" "$@"
`, { mode: 0o755 });
  config.ffmpeg = fake;
  const finish = () => fs.writeFileSync(gate, '');
  tt.after(() => {
    finish();
    config.ffmpeg = real;
  });
  return { finish, calls: () => fs.readFileSync(calls, 'utf8').trim().split('\n') };
}
const noShell = skip || (process.platform === 'win32' && 'needs a shell script');
for (const [index, ext, codec] of [[1, 'srt', 'subrip'], [1, 'vtt', 'subrip'], [2, 'ass', 'ass'], [3, 'sup', 'hdmv_pgs_subtitle']] as const) {
  test(`a stretch of a track ends where it should: nothing after it is read (.${ext})`, { skip }, () => {
    const out = path.join(dir, `stretch.${ext}`);
    execFileSync(config.ffmpeg, extractArgs(film, index, ext, codec, out, [], { fromMs: 120_000, ms: 60_000 }), { stdio: 'ignore' });
    const seconds = linesOf(fs.readFileSync(out), ext);
    assert.ok(seconds[0] >= 115 && seconds[0] <= 120 && seconds.includes(150), `starts at ${seconds[0]} s`);
    assert.ok(seconds.at(-1)! >= 170 && seconds.at(-1)! <= 180, `ends at ${seconds.at(-1)} s`);
  });
}

for (const [index, ext] of [[1, 'srt'], [2, 'ass'], [3, 'sup']] as const) {
  test(`the lines at the point of resuming don't wait for the film before it (.${ext})`, { skip: noShell }, async (tt) => {
    process.env.VIBE_TEST_STREAM = String(index);
    process.env.VIBE_TEST_FORMAT = ext;
    const slow = slowFromTheStart(tt, 60);
    const ex = extractSubtitle(media(), index, ext);
    await until('the first minute', () => linesOf(partialContent(ex), ext).includes(50));
    assert.ok(!linesOf(partialContent(ex), ext).includes(300));
    readFrom(ex, 300_000);
    await until('the lines from minute 5', () => linesOf(partialContent(ex), ext).includes(400));
    assert.equal(ex.complete, false);
    const data = partialContent(ex);
    const seconds = linesOf(data, ext);
    assert.ok(seconds.includes(5) && seconds.includes(300), 'the start is still there too');
    assert.deepEqual(seconds, [...new Set(seconds)].sort((a, b) => a - b), 'each line once, in order');
    if (ext === 'ass') assert.equal(data.toString().match(/\[Script Info\]/g)?.length, 1, 'one script, with one header');

    slow.finish();
    const whole = fs.readFileSync(await ex.done);
    assert.equal(linesOf(whole, ext).length, MINUTES * 12 - 2);
    // The same line has the same times both ways: subtitles must not jump once the whole track is in.
    const timesOf = (track: Buffer, s: number) => {
      if (ext === 'sup') return parsePgs(track).events.find((e) => Math.round(e.start / 1000) === s)?.start;
      const re = ext === 'ass' ? `Dialogue: [^,]*,([^,]*,[^,]*),.*Line at ${s} s` : `(.* --> .*)\\r?\\nLine at ${s} s`;
      return track.toString().match(new RegExp(re))?.[1];
    };
    for (const s of [300, 400]) {
      assert.ok(timesOf(whole, s));
      assert.equal(timesOf(data, s), timesOf(whole, s));
    }
    await until('no pieces left behind', () => fs.readdirSync(path.dirname(ex.file)).every((f) => !f.includes('.from')));
  });
}

test('a point that is read already, or being read, is not read again', { skip: noShell }, async (tt) => {
  process.env.VIBE_TEST_STREAM = '1';
  process.env.VIBE_TEST_FORMAT = 'srt';
  const slow = slowFromTheStart(tt, 60);
  const ex = extractSubtitle(media(), 1, 'srt');
  await until('the first minute', () => linesOf(partialContent(ex)).includes(50));
  const reads = () => slow.calls().filter((c) => c.includes('-ss ')).length;
  readFrom(ex, 20_000);
  assert.equal(ex.ahead.length, 0, 'the read from the start is there in a moment');
  readFrom(ex, 300_000);
  readFrom(ex, 310_000); // the player asks again every few seconds, a little further on
  await until('the lines from minute 5', () => linesOf(partialContent(ex)).includes(300));
  readFrom(ex, 330_000);
  assert.equal(reads(), 1);
  slow.finish();
  await ex.done;
  readFrom(ex, 400_000);
  assert.equal(reads(), 1, 'nothing to read ahead once the track is complete');
});

test('a film that is resumed gets its subtitles from there: as playback starts, and as the player asks', { skip: noShell }, async (tt) => {
  process.env.VIBE_TEST_STREAM = '1';
  process.env.VIBE_TEST_FORMAT = 'srt';
  const slow = slowFromTheStart(tt, 60);
  const id = media();
  const [track] = subtitleTrackList('?token=x', id, JSON.parse(db.get<{ subs: string }>('SELECT subs FROM media WHERE id = ?', id)!.subs)).tracks;
  prefetchSubtitle(id, track, false, 300_000);
  const ex = extractSubtitle(id, 1, 'srt');
  await until('the lines from minute 5', () => linesOf(partialContent(ex)).includes(300));
  assert.equal(ex.complete, false);
  slow.finish();
  await ex.done;
});
