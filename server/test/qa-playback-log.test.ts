// The film / episode start line names the device, like the live TV lines (`<user> → live "<channel>" on <device>`), so a
// transcode in the server log can be traced to the player that asked ("Razvan → transcode "1000 Men and Me": … exceeds
// 1280" could not say which of the owner's devices it was, 2026-12-13). A web browser's 1080p MKV is now remuxed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');

const user = await createUser({ username: 'logviewer', password: 'pw-123456' });
const tv = issueToken(user.id, { deviceId: 'log-lg-tv', deviceName: 'LG TV (webOS)', platform: 'web' }).token;
const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-startlog-'));
const made = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest',
  '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(root, 'Start Line Film (2021).mkv')]);
const haveFfmpeg = made.status === 0;
if (haveFfmpeg) {
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('log-movies', 'Movies', 'movies', ?, 0, '2026-01-01')", JSON.stringify([root]));
  await scanLibrary('log-movies');
}

/** What the web player sends from a TV browser (video containers left out, so an MKV is remuxed to HLS). */
const webTv = { videoCodecs: ['h264'], audioCodecs: ['aac', 'mp3'], containers: ['mp3', 'm4a', 'aac'], supportsHls: true, maxWidth: 1920, player: 'webos-mse' };

async function startLine(token: string): Promise<string> {
  const id = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'log-movies' AND title LIKE 'Start Line Film%'")!.id;
  const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${id}`, headers: { authorization: `Bearer ${token}` }, payload: { deviceProfile: webTv } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().method, 'remux');
  await app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${r.json().sessionId}`, headers: { authorization: `Bearer ${token}` } });
  const lines = recentLogLines(500).filter((l) => /→ remux "Start Line Film/.test(l));
  assert.ok(lines.length > 0, 'a start line was logged');
  return lines[lines.length - 1]!;
}

test('the film start line names the device: "<user> → remux "<title>" on <device>: <reasons>"', { skip: !haveFfmpeg && 'ffmpeg not available' }, async () => {
  const line = await startLine(tv);
  assert.match(line, /logviewer → remux "Start Line Film[^"]*" on LG TV \(webOS\) \(web\): container mkv not supported$/);
});
