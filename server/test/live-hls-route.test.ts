// Live TV segments through the HLS route: a segment that is gone (older than the playlist) is a 404 at once, so a
// player that fell behind recovers instead of waiting 20 s; a segment still to come is waited for.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { buildApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const { registerSession, stopAllSessions } = await import('../src/services/playback.ts');
const { TranscodeJob } = await import('../src/services/transcoder.ts');

const user = await createUser({ username: 'live-hls-route', password: 'testpass123', allowRemote: true });
const token = issueToken(user.id, { deviceId: 'live-hls-route', deviceName: 'Phone', platform: 'ios' }).token;
const app = await buildApp();

// A stand-in ffmpeg that does nothing: the test writes the channel's files.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-live-route-'));
const fake = path.join(work, 'ffmpeg');
fs.writeFileSync(fake, '#!/bin/sh\nfor a; do [ "$a" = "-hls_segment_filename" ] && exec sleep 600; done\nexit 0\n');
fs.chmodSync(fake, 0o755);
const realFfmpeg = config.ffmpeg;
config.ffmpeg = fake;
after(async () => {
  stopAllSessions();
  await app.close();
  config.ffmpeg = realFfmpeg;
  fs.rmSync(work, { recursive: true, force: true });
});

test('live segments: one older than the playlist is a 404 at once; one still to come is waited for', async () => {
  const job = new TranscodeJob('live-route-job', {
    input: 'http://tuner.example/auto/v1', startSec: 0, durationSec: null, mode: 'live', liveResume: false,
    audioIndex: null, audioCopy: false, videoCopy: true, bitrate: 8000, maxHeight: null, sourceHeight: null, sourceCodec: null, hdr: false, hasVideo: true,
  });
  job.start(18);
  let pl = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:18\n';
  for (const n of [18, 19, 20]) {
    fs.writeFileSync(path.join(job.dir, `seg${n}.ts`), `segment ${n}`);
    pl += `#EXTINF:2.000000,\nseg${n}.ts\n`;
  }
  fs.writeFileSync(path.join(job.dir, 'ff.m3u8'), pl);
  const s = registerSession({
    ctx: authenticate(token)!, itemId: null, channelId: null, mediaId: null, method: 'live', job,
    title: 'Channel', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: '127.0.0.1',
  });
  const get = (file: string) => app.inject({ url: `/api/v1/livetv/hls/${s.id}/${file}`, remoteAddress: '127.0.0.1', headers: { authorization: `Bearer ${token}` } });

  const playlist = await get('index.m3u8');
  assert.equal(playlist.statusCode, 200);
  assert.match(playlist.body, /^seg18\.ts\?token=/m);

  const t0 = Date.now();
  const gone = await get('seg5.ts');
  assert.equal(gone.statusCode, 404);
  assert.ok(Date.now() - t0 < 1500, `a segment that will never come again answered after ${Date.now() - t0} ms`);

  assert.equal((await get('seg19.ts')).body, 'segment 19');
  // The next segment is still being made: the request waits for it.
  setTimeout(() => fs.writeFileSync(path.join(job.dir, 'seg21.ts'), 'segment 21'), 300);
  const next = await get('seg21.ts');
  assert.equal(next.statusCode, 200);
  assert.equal(next.body, 'segment 21');
});
