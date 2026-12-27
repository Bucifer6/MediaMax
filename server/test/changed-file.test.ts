// A film whose file changed on disk since its last scan (a tool that removed subtitles, a swap by hand): Play reads it
// again, so the tracks it offers are those the file has. Subtitle extraction used to ask FFmpeg for tracks that were gone.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { listSessions, planCache, stopAllSessions } = await import('../src/services/playback.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { diskCheck } = await import('../src/util/onDisk.ts');
const { buildApp } = await import('../src/app.ts');

const user = await createUser({ username: 'changed', password: 'pw-123456', isAdmin: true });
const auth = { authorization: `Bearer ${issueToken(user.id, { deviceId: 'changed-web', deviceName: 'Test browser', platform: 'web' }).token}` };
const app = await buildApp();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-changed-'));
after(async () => {
  stopAllSessions();
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});
beforeEach(() => {
  stopAllSessions();
  planCache.invalidate();
});

/* ---------------------------------- files ---------------------------------- */

const ffmpeg = (...args: string[]) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
const made = path.join(root, 'made');
fs.mkdirSync(made);
const line = (language: string) => {
  const file = path.join(made, `${language}.srt`);
  fs.writeFileSync(file, `1\n00:00:00,500 --> 00:00:01,500\nIn ${language}\n`);
  return file;
};

/** A short film with these sound and subtitle tracks, in this order after the picture. */
function film(audio: string[], subs: string[]): Buffer {
  const out = path.join(made, 'film.mkv');
  ffmpeg('-f', 'lavfi', '-i', 'testsrc=d=2:s=320x180:r=10', '-f', 'lavfi', '-i', 'sine=d=2', ...subs.flatMap((l) => ['-i', line(l)]),
    '-map', '0:v', ...audio.flatMap(() => ['-map', '1:a']), ...subs.flatMap((_, i) => ['-map', `${i + 2}:0`]),
    ...audio.flatMap((l, i) => [`-metadata:s:a:${i}`, `language=${l}`]), ...subs.flatMap((l, i) => [`-metadata:s:s:${i}`, `language=${l}`]),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-c:s', 'srt', out);
  return fs.readFileSync(out);
}
const BEFORE = film(['eng', 'rum'], ['eng', 'fre', 'ger', 'rum']);
/** As a tool leaves it that keeps only some languages: every track after the picture has another number. */
const AFTER = film(['rum'], ['rum']);

let seconds = 1_798_370_865;
/** Put a file in place in one go, with a later date each time. */
function put(file: string, content: Buffer | string) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.new`, content);
  seconds += 60;
  fs.utimesSync(`${file}.new`, seconds, seconds);
  fs.renameSync(`${file}.new`, file);
}

let libraries = 0;
/** A scanned library with one file in it. */
async function scanned(type: string, name: string, content: Buffer | string) {
  const id = `changed-${++libraries}`;
  const dir = path.join(root, id);
  const file = path.join(dir, name);
  put(file, content);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES (?, ?, ?, ?, 0, '2026')", id, id, type, JSON.stringify([dir]));
  await scanLibrary(id);
  const row = () => db.get('SELECT * FROM media WHERE path = ?', file)!;
  return { library: id, file, row, item: row().item_id as string, media: row().id as string };
}
const FILM = 'Ebenezer (2026)/Ebenezer (2026).mkv';

/* --------------------------------- requests -------------------------------- */

/** Plays these files as they are. */
const deviceProfile = { maxBitrate: null, videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3'], containers: ['mkv', 'mp4', 'mp3'], supportsHls: true };
const post = (item: string, body: object = {}) => app.inject({ method: 'POST', url: `/api/v1/playback/${item}`, headers: auth, payload: { deviceProfile, ...body } });
async function play(item: string, body: object = {}) {
  const res = await post(item, body);
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}
const languages = (tracks: { language: string | null }[]) => tracks.map((t) => t.language);

/* ----------------------------------- tests ---------------------------------- */

test('Play offers the subtitles the file has now, and they can be read', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  assert.deepEqual(languages((await play(f.item)).subtitles), ['eng', 'fre', 'ger', 'rum']);
  put(f.file, AFTER);
  planCache.invalidate(); // (a decision is kept for a minute)

  const info = await play(f.item);
  assert.deepEqual(languages(info.subtitles), ['rum']);
  assert.deepEqual(languages(info.audioStreams), ['rum']);
  const subtitle = await app.inject({ url: `/api/v1/stream/subtitles/${f.media}/${info.subtitles[0].index}.srt`, headers: auth });
  assert.equal(subtitle.statusCode, 200, subtitle.body);
  assert.match(subtitle.body, /In rum/);
});

test('what Play read counts as scanned: the next scan has nothing left to do', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  put(f.file, AFTER);
  await play(f.item);
  const read = f.row();
  assert.equal(read.mtime, fs.statSync(f.file).mtimeMs);
  assert.equal(read.size, fs.statSync(f.file).size);
  await scanLibrary(f.library);
  assert.deepEqual(f.row(), read);
});

test('a file that has not changed is not read again', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  db.run("UPDATE media SET probed_at = 'the scan' WHERE id = ?", f.media);
  await play(f.item);
  assert.equal(f.row().probed_at, 'the scan');
});

test('a track picked from the old list is found under its new number', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  const old = f.row();
  const rum = (json: string) => JSON.parse(json).find((t: { language: string }) => t.language === 'rum').index;
  assert.equal(rum(old.audio), 2);
  // The old numbers of the Romanian tracks are the French subtitle and the Romanian sound of this one.
  put(f.file, film(['eng', 'ger', 'rum'], ['eng', 'fre', 'rum']));
  const picked = { tracksFrom: f.media, audioStreamIndex: rum(old.audio), subtitleShown: rum(old.subs) };
  // The second start is decided twice: such an app (Jellyfin's) can't play a repackaged film.
  for (const body of [picked, { ...picked, fullTimeline: true }]) {
    if (body !== picked) {
      planCache.invalidate();
      db.update('media', f.media, old);
    }
    const info = await play(f.item, body);
    assert.equal(info.method, body === picked ? 'remux' : 'transcode');
    assert.equal(info.audioStreams.find((t: { index: number }) => t.index === info.audioIndex).language, 'rum');
    assert.equal(info.subtitles.find((t: { index: number }) => t.index === info.subtitleIndex).language, 'rum');
  }
});

test('a picked track that is gone leaves the choice to the viewer\'s settings', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  const eng = JSON.parse(f.row().audio)[0].index;
  put(f.file, AFTER);
  const info = await play(f.item, { tracksFrom: f.media, audioStreamIndex: eng });
  assert.equal(info.audioStreams.find((t: { index: number }) => t.index === info.audioIndex).language, 'rum');
});

test('a changed file that can not be read keeps what is known of it', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  const known = f.row();
  put(f.file, 'still being written');
  await play(f.item);
  assert.deepEqual(f.row(), known);
});

test('a file that was still being copied when it was scanned plays once it is complete', async () => {
  const f = await scanned('movies', FILM, 'still being copied');
  assert.equal((await post(f.item)).json().error, 'unreadable_media');
  put(f.file, AFTER);
  assert.deepEqual(languages((await play(f.item)).subtitles), ['rum']);
});

test('another file of the title that has become a different film is not played instead', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  // The main file: wider, and in a format this device can't play.
  const main = path.join(path.dirname(f.file), 'Ebenezer (2026) wide.mkv');
  const wide = (length: number, codec: string, size: string) => {
    const out = path.join(made, 'wide.mkv');
    ffmpeg('-f', 'lavfi', '-i', `testsrc=d=${length}:s=${size}:r=10`, '-f', 'lavfi', '-i', `sine=d=${length}`, '-metadata:s:a:0', 'language=eng', '-c:v', codec, '-c:a', 'aac', out);
    return fs.readFileSync(out);
  };
  put(main, wide(2, 'mpeg4', '400x180'));
  await scanLibrary(f.library);
  const body = { tracksFrom: 'none' };
  assert.equal((await play(f.item, body)).mediaId, f.media, 'the same film, played as it is');
  stopAllSessions();
  planCache.invalidate();
  put(f.file, wide(8, 'libx264', '320x180'));
  const info = await play(f.item, body);
  assert.notEqual(info.mediaId, f.media);
  assert.equal(info.method, 'transcode');
});

test('a start that still waits for its disk doesn\'t end a newer one, of an app that says nothing about its tracks either', async () => {
  const slow = await scanned('movies', FILM, BEFORE);
  const other = await scanned('movies', FILM, BEFORE);
  let wake!: () => void;
  const awake = new Promise<void>((resolve) => (wake = resolve));
  let looking = false;
  const { stat } = diskCheck;
  diskCheck.stat = (file) => (file === slow.file ? ((looking = true), awake.then(() => stat(file))) : stat(file));
  try {
    const older = post(slow.item);
    older.catch(() => {});
    while (!looking) await new Promise((r) => setTimeout(r, 5));
    const newer = await play(other.item);
    wake();
    assert.equal((await older).json().error, 'stream_failed');
    assert.deepEqual(listSessions().map((s) => s.id), [newer.sessionId]);
  } finally {
    diskCheck.stat = stat;
  }
});

test('two starts of one film at the same time are both answered, as some apps ask twice', async () => {
  const f = await scanned('movies', FILM, BEFORE);
  const [one, two] = await Promise.all([play(f.item), play(f.item)]);
  assert.deepEqual(listSessions().map((s) => s.id), [two.sessionId]);
  assert.equal(one.mediaId, two.mediaId);
});

test('songs and music videos are left to the scan, which reads their tags too', async () => {
  const song = (title: string) => {
    const out = path.join(made, 'song.mp3');
    ffmpeg('-f', 'lavfi', '-i', 'sine=d=2', '-metadata', `title=${title}`, '-metadata', 'artist=Someone', '-metadata', 'album=Something', out);
    return fs.readFileSync(out);
  };
  const clip = (title: string) => {
    const out = path.join(made, 'clip.mkv');
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=d=2:s=320x180:r=10', '-f', 'lavfi', '-i', 'sine=d=2', '-metadata', `title=${title}`, '-metadata', 'artist=Someone',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', out);
    return fs.readFileSync(out);
  };
  for (const [type, name, make] of [['music', 'Someone/Something/01 Song.mp3', song], ['musicvideos', 'Someone - Clip.mkv', clip]] as const) {
    const f = await scanned(type, name, make('Old title'));
    put(f.file, make('New title'));
    await play(f.item);
    await scanLibrary(f.library);
    assert.equal(db.get('SELECT title FROM items WHERE id = ?', f.row().item_id)!.title, 'New title', type);
  }
});
