// Converted downloads (GET /stream/download/:id?quality=…, routes/playback.ts convertedDownload) are ffmpeg's stdout,
// sent with no Content-Length. A run that fails part-way must break the transfer: ended cleanly, the app kept the
// cut-off film as a finished download.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-convdl-'));
const source = path.join(work, 'film.mkv');
fs.writeFileSync(source, 'not really a film');
const now = new Date().toISOString();
db.insert('libraries', { id: 'cdl-lib', name: 'Films', type: 'movies', paths: JSON.stringify([work]), created_at: now });
db.insert('items', { id: 'cdl-1', library_id: 'cdl-lib', type: 'movie', title: 'Film', sort_title: 'film', added_at: now, updated_at: now });
db.insert('media', { id: 'cdl-m1', item_id: 'cdl-1', path: source, container: 'mkv', video_codec: 'hevc', height: 2160, duration_ms: 60_000 });

const admin = await createUser({ username: 'cdladmin', password: 'pass1234', isAdmin: true });
const token = issueToken(admin.id, { deviceId: 'cdl', deviceName: 'test', platform: 'ios' }).token;
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const port = (app.server.address() as { port: number }).port;
const real = config.ffmpeg;
after(async () => {
  config.ffmpeg = real;
  await app.close();
  fs.rmSync(work, { recursive: true, force: true });
});

/** A stand-in ffmpeg that writes some of the file, then exits with `code`. */
function fakeFfmpeg(code: number): string {
  const f = path.join(work, `ffmpeg-${code}.sh`);
  fs.writeFileSync(f, `#!/bin/sh\nprintf 'first part of the film'\nsleep 0.2\nprintf ' and the rest'\nexit ${code}\n`, { mode: 0o755 });
  return f;
}

/** The download as the app sees it: status, body, and whether the response ended cleanly. */
function download(): Promise<{ status: number; body: string; complete: boolean }> {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/v1/stream/download/cdl-1?quality=720p', headers: { authorization: `Bearer ${token}` } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body, complete: res.complete }));
      res.on('aborted', () => resolve({ status: res.statusCode ?? 0, body, complete: false }));
      res.on('error', () => resolve({ status: res.statusCode ?? 0, body, complete: false }));
    });
    req.on('error', () => resolve({ status: 0, body: '', complete: false }));
  });
}

test('a converted download whose ffmpeg run succeeds ends cleanly with the whole file', async () => {
  config.ffmpeg = fakeFfmpeg(0);
  const r = await download();
  assert.equal(r.status, 200);
  assert.equal(r.complete, true);
  assert.equal(r.body, 'first part of the film and the rest');
});

test('a converted download whose ffmpeg run fails part-way breaks the transfer instead of ending it', async () => {
  config.ffmpeg = fakeFfmpeg(1);
  const r = await download();
  assert.ok(r.status !== 200 || !r.complete, `the app must not see a finished file (status ${r.status}, ${r.body.length} bytes, complete ${r.complete})`);
});

test('a converted song is written in a folder of its own under the cache, which goes with the download', async () => {
  const said = path.join(work, 'song-out');
  const f = path.join(work, 'ffmpeg-song.sh');
  fs.writeFileSync(f, `#!/bin/sh\nfor a; do last="$a"; done\necho "$last" > ${said}\nstat -c %a "$(dirname "$last")" >> ${said}\nprintf song > "$last"\n`, { mode: 0o755 });
  config.ffmpeg = f;
  db.insert('libraries', { id: 'cdl-tmp', name: 'Music', type: 'music', paths: JSON.stringify([work]), created_at: now });
  db.insert('items', { id: 'cdl-tmp-song', library_id: 'cdl-tmp', type: 'track', title: 'Song', sort_title: 'song', added_at: now, updated_at: now });
  db.insert('media', { id: 'cdl-tmp-m', item_id: 'cdl-tmp-song', path: path.join(work, 'tmp-song.flac'), container: 'flac', duration_ms: 2000 });
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/stream/download/cdl-tmp-song?quality=720p`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(await res.text(), 'song');
  const [out, mode] = fs.readFileSync(said, 'utf8').trim().split('\n');
  assert.equal(path.dirname(path.dirname(out)), config.cacheDir);
  assert.equal(mode, '700');
  for (const end = Date.now() + 2000; Date.now() < end && fs.existsSync(path.dirname(out)); ) await new Promise((r) => setTimeout(r, 20));
  assert.equal(fs.existsSync(path.dirname(out)), false);
});

test('a song with an embedded cover converts to audio only (the cover made every converted song fail)', async () => {
  config.ffmpeg = real;
  const { execFileSync } = await import('node:child_process');
  const cover = path.join(work, 'cover.png');
  const song = path.join(work, 'song.flac');
  execFileSync(real, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=red:s=301x301', '-frames:v', '1', cover]);
  execFileSync(real, ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', '-i', cover, '-map', '0', '-map', '1', '-c:a', 'flac', '-c:v', 'png', '-disposition:v', 'attached_pic', song]);
  db.insert('libraries', { id: 'cdl-music', name: 'Music', type: 'music', paths: JSON.stringify([work]), created_at: now });
  db.insert('items', { id: 'cdl-song', library_id: 'cdl-music', type: 'track', title: 'Song', sort_title: 'song', added_at: now, updated_at: now });
  db.insert('media', { id: 'cdl-ms', item_id: 'cdl-song', path: song, container: 'flac', duration_ms: 2000 });
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/stream/download/cdl-song?quality=1080p`, { headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.status, 200);
  const cl = Number(res.headers.get('content-length'));
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(cl, buf.length, 'converted audio download sends exact Content-Length');
  assert.equal(buf.includes(Buffer.from('moof')), false, 'converted audio uses standard faststart M4A, not fragmented empty_moov');
  const out = path.join(work, 'song.m4a');
  fs.writeFileSync(out, buf);
  const streams = execFileSync(config.ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim().split('\n');
  assert.deepEqual(streams, ['audio']);
  const dur = Number(execFileSync(config.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).trim());
  assert.ok(dur > 1.5, `converted M4A container duration must be populated (${dur}s) for offline iOS AVPlayer`);
});
