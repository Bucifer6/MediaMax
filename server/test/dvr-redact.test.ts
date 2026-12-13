/**
 * A recording's error text (recordings.error) reaches every DVR user who may watch the channel, the WebSocket event and
 * the recording.failed / recording.completed webhooks. It is ffmpeg's stderr, which names the provider URL: Xtream puts
 * the username and password in its path (http://host/live/USER/PASS/1.ts). Only scheme + host may be left of it.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { updateSettings, getSettings } = await import('../src/services/settings.ts');
const auth = await import('../src/services/auth.ts');
const dvr = await import('../src/services/dvr.ts');
const { bus } = await import('../src/services/events.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const recRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dvr-redact-'));
updateSettings({ dvr: { ...getSettings().dvr, recordingsPath: recRoot, commercialDetection: false } } as any);

// The provider refuses every request, as an Xtream server does when the account's connection limit is reached.
const provider = http.createServer((_req, res) => {
  res.writeHead(403, { 'content-type': 'text/plain' });
  res.end('forbidden');
});
await new Promise<void>((r) => provider.listen(0, '127.0.0.1', () => r()));
after(() => {
  provider.close();
  provider.closeAllConnections();
});
const hostPort = `127.0.0.1:${(provider.address() as AddressInfo).port}`;
const SECRET = /xtreamuser|S3cretPass/;
const streamUrl = `http://${hostPort}/live/xtreamuser/S3cretPass/123.ts`;

const now = new Date().toISOString();
const at = (min: number) => new Date(Date.now() + min * 60000).toISOString();
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('rd-src', 'IPTV', 'm3u', 'http://127.0.0.1:9', 1, 1, ?)", now);
db.run("INSERT INTO channels (id, source_id, remote_id, name, stream_url, number) VALUES ('rd-ch', 'rd-src', '1', 'One', ?, 1)", streamUrl);
const admin = await auth.createUser({ username: 'rd-admin', password: 'pw-123456', isAdmin: true });
// A household member who may record and watch the channel, but did not schedule these recordings.
const member = await auth.createUser({ username: 'rd-member', password: 'pw-123456', allowDvr: true, allowLiveTv: true });
const seenByMember = (id: string) => dvr.listRecordings(auth.getUser(member.id)!).find((r) => r.id === id);
const row = (id: string) => db.get('SELECT * FROM recordings WHERE id = ?', id)!;
const eventFor = (name: 'recording.failed' | 'recording.completed', id: string) =>
  new Promise<any>((resolve) => bus.on(name, (r: any) => r.id === id && resolve(r)));

function assertRedacted(label: string, error: string | null | undefined) {
  assert.ok(error, `${label}: an error is stored`);
  assert.doesNotMatch(error, SECRET, `${label}: no provider username or password in ${JSON.stringify(error)}`);
  assert.ok(error.includes(hostPort), `${label}: the provider's host stays, so the reason can be told: ${JSON.stringify(error)}`);
  assert.match(error, /403/, `${label}: the refusal stays`);
}

test('a recording the provider refuses fails without the provider credentials in its error, API or webhook payload', async () => {
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES ('rd-fail', 'rd-ch', 'One', 'News', ?, ?, 'scheduled', ?, ?)",
    at(-1), at(30), admin.id, now);
  const failed = eventFor('recording.failed', 'rd-fail');
  await dvr.tick();
  const payload = await failed;
  assert.equal(row('rd-fail').status, 'failed');
  assertRedacted('recordings.error', row('rd-fail').error);
  assertRedacted('listRecordings for another member', seenByMember('rd-fail')?.error);
  assertRedacted('recording.failed payload', payload.error);
});

test('a resumed recording whose new part is refused is saved from its earlier part without the credentials in its error', async () => {
  const dir = path.join(recRoot, 'Late');
  fs.mkdirSync(dir, { recursive: true });
  const p1 = path.join(dir, 'Late part1.ts');
  const r = spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-b:v', '1M', '-f', 'mpegts', p1]);
  assert.equal(r.status, 0, String(r.stderr));
  assert.ok(fs.statSync(p1).size > 100_000);
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, path, parts, created_by, created_at) VALUES ('rd-resume', 'rd-ch', 'One', 'Late', ?, ?, 'recording', ?, ?, ?, ?)",
    at(-12), at(30), p1, JSON.stringify([{ path: p1, startedAt: at(-12), endedAt: at(-6) }]), admin.id, now);
  const completed = eventFor('recording.completed', 'rd-resume');
  await dvr.tick();
  const payload = await completed;
  assert.equal(row('rd-resume').status, 'completed', 'the earlier part is kept');
  assertRedacted('recordings.error', row('rd-resume').error);
  assertRedacted('listRecordings for another member', seenByMember('rd-resume')?.error);
  assertRedacted('recording.completed payload', payload.error);
});

test('the "stopped early" log line does not name the credentials (older ffmpeg prefixes read errors with the URL)', async (tt) => {
  // A stand-in ffmpeg that records something (> 100 KB) and then fails on its input the way ffmpeg 6.0 and older word it.
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dvr-redact-ff-'));
  const fake = path.join(work, 'fake-ffmpeg.sh');
  fs.writeFileSync(fake, `#!/bin/sh\nfor last; do :; done\nhead -c 200000 /dev/zero > "$last"\necho "${streamUrl}: I/O error" >&2\nexit 1\n`, { mode: 0o755 });
  const real = config.ffmpeg;
  config.ffmpeg = fake;
  tt.after(() => (config.ffmpeg = real));
  db.run("INSERT INTO recordings (id, channel_id, channel_name, title, start, end, status, created_by, created_at) VALUES ('rd-early', 'rd-ch', 'One', 'Early', ?, ?, 'scheduled', ?, ?)",
    at(-1), at(30), admin.id, now);
  await dvr.tick();
  const end = Date.now() + 10000;
  let line: string | undefined;
  while (!line && Date.now() < end) {
    line = recentLogLines(200).find((l) => l.includes('Recording "Early" stopped early'));
    if (!line) await new Promise((r) => setTimeout(r, 50));
  }
  assert.ok(line, 'the dropped stream is logged and resumed later');
  assert.doesNotMatch(line, SECRET, line);
  assert.ok(line.includes(hostPort), line);
  assert.equal(row('rd-early').status, 'recording', 'kept for resuming');
  db.run("UPDATE recordings SET status = 'cancelled' WHERE id = 'rd-early'");
  dvr.stopActiveRecordings();
});
