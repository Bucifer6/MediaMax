// Exercise the actual HTTP routes, including header vs URL authentication. No tuner or encoder needed.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildApp } from '../src/app.ts';
import { authenticate, createUser, issueToken } from '../src/services/auth.ts';
import { registerSession, stopAllSessions } from '../src/services/playback.ts';
import { TranscodeJob } from '../src/services/transcoder.ts';

const app = await buildApp();
const user = await createUser({ username: 'hls-continuity', password: 'test-password', allowRemote: true });
const device = (id: string) => issueToken(user.id, { deviceId: id, deviceName: id, platform: 'ios' }).token;
const phone = device('phone');
const other = device('other');
after(async () => {
  stopAllSessions();
  await app.close();
});

for (const mode of ['live', 'remux'] as const) {
  test(`${mode}: a playlist reload keeps each listed segment URL, with or without native headers`, async (t) => {
    const ctx = authenticate(phone)!;
    const job = new TranscodeJob('continuity-' + mode, {
      input: 'unused', mode, startSec: 0, durationSec: null, audioIndex: null,
      audioCopy: false, videoCopy: true, bitrate: 8000, maxHeight: null,
      sourceHeight: null, sourceCodec: 'h264', hdr: false, hasVideo: true,
    });
    const s = registerSession({
      ctx, method: mode, job, itemId: null, channelId: null, mediaId: null, title: mode,
      subtitle: null, posterUrl: null, durationMs: null, remoteAddr: '127.0.0.1',
    });
    const base = '/api/v1/' + (mode === 'live' ? 'livetv' : 'stream') + '/hls/' + s.id + '/';
    const url = base + (mode === 'live' ? 'index' : 'master') + '.m3u8?token=' + encodeURIComponent(ctx.token);
    const playlist = async (token?: string) => {
      const res = await app.inject({ url, headers: token ? { authorization: 'Bearer ' + token } : {} });
      assert.equal(res.statusCode, 200);
      return res.body.split('\n').filter(line => line.startsWith('seg'));
    };
    let manifest = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n';
    if (mode === 'remux') manifest += '#EXT-X-PLAYLIST-TYPE:EVENT\n';
    const append = (n: number) => {
      fs.writeFileSync(job.segmentPath(n), 'media ' + n);
      manifest += '#EXTINF:2.000000,\nseg' + n + '.ts\n';
      fs.writeFileSync(path.join(job.dir, 'ff.m3u8'), manifest);
    };
    append(0);
    append(1);
    const initial = await playlist(phone);
    assert.equal(initial.length, 2);
    assert.ok(initial.every(line => !line.includes(phone)), 'no long-lived session credentials in media links');
    const later = Date.now() + 10_000;
    t.mock.method(Date, 'now', () => later);
    append(2);
    const next = await playlist(phone);
    assert.equal(next.length, 3);
    assert.ok(initial.every((line, i) => next[i] === line), 'already-listed segments changed URL after 10 seconds');
    assert.ok((await playlist()).every((line, i) => next[i] === line), 'a headerless reload changed the URLs');
    assert.equal((await app.inject({ url: base + next[0] })).body, 'media 0');
    // A second device of this account may watch but must never receive the phone's signed media token.
    const alternate = await playlist(other);
    const credential = new URL(alternate[0], 'https://local.invalid/').searchParams.get('token');
    assert.ok(credential && credential !== other && authenticate(credential)?.deviceRowId === authenticate(other)!.deviceRowId);
    assert.equal((await app.inject({ url: base + 'seg0.ts' })).statusCode, 401);
  });
}
