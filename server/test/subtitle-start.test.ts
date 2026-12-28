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
const { extractSubtitle, partialContent } = await import('../src/services/subtitles.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-substart-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const MINUTES = 10;
const film = path.join(dir, 'film.mkv');
/** A film with a line every 5 seconds, as SubRip (stream 1) and as ASS (stream 2). */
const made = (() => {
  const ts = (s: number) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
  let srt = '';
  for (let s = 5, i = 1; s < MINUTES * 60 - 5; s += 5, i++) srt += `${i}\n${ts(s)} --> ${ts(s + 2)}\nLine at ${s} s\n\n`;
  fs.writeFileSync(path.join(dir, 'film.srt'), srt);
  try {
    execFileSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=160x90:r=5:d=${MINUTES * 60}`, '-i', path.join(dir, 'film.srt'),
      '-map', '0:v', '-map', '1', '-map', '1', '-c:v', 'mpeg4', '-g', '25', '-c:s:0', 'srt', '-c:s:1', 'ass', film]);
    return true;
  } catch {
    return false;
  }
})();
const skip = !made && 'ffmpeg not installed';

let n = 0;
function media(where: { path?: string; url?: string }): string {
  const id = `substart-${++n}`;
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES (?, 'movie', 'S', 's', '2026', '2026')", id);
  db.run('INSERT INTO media (id, item_id, path, remote_url, mtime, duration_ms, subs) VALUES (?, ?, ?, ?, 1700, ?, ?)', `${id}-m`, id, where.path ?? null, where.url ?? null, MINUTES * 60_000,
    JSON.stringify([1, 2].map((index) => ({ index, codec: index === 1 ? 'subrip' : 'ass', language: 'eng', title: null, default: false, forced: false, external: false }))));
  return `${id}-m`;
}
async function until(what: string, ok: () => boolean, ms = 10_000) {
  for (const end = Date.now() + ms; !ok();) {
    if (Date.now() > end) assert.fail(`never happened: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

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
    const ex = extractSubtitle(media({ url: slow.url }), index, ext);
    try {
      await until('a line before the film has been read', () => /Line at 5 s/.test(partialContent(ex).toString()));
      assert.equal(ex.complete, false, 'the film has not been read to the end yet');
      assert.match(partialContent(ex).toString(), /Line at 200 s/, 'every line read so far is there, not only the first');
    } finally {
      slow.finish();
    }
    assert.match(fs.readFileSync(await ex.done, 'utf8'), /Line at 590 s/, 'and the finished track has them all');
  });
}
