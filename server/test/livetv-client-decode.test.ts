/**
 * Live TV on players that decode the channel themselves: a player that says what it decodes (`capabilities` in the
 * play request) gets the channel copied when it can decode its codec (HDHomeRun lineups name it) and, for broadcast
 * video, interlaced pictures; otherwise re-encoded. Players that don't say (older apps) keep the earlier rule.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-livedec-'));
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { createUser, issueToken, authenticate } = await import('../src/services/auth.ts');
const { stopSession } = await import('../src/services/playback.ts');
const { buildApp } = await import('../src/app.ts');

const { liveNeedsReencode, videoCodecName, liveCapabilities } = live;
const servers: http.Server[] = [];
after(() => {
  for (const s of servers) {
    s.close();
    s.closeAllConnections();
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});
const hasFfmpeg = (() => {
  try {
    execFileSync(config.ffmpeg, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/* Channels on an HDHomeRun whose lineup named their codec, streamed by a local server (set up before any test runs). */
const admin = await createUser({ username: 'decadmin', password: 'pw-123456', isAdmin: true });
const device = (id: string, platform: string) => authenticate(issueToken(admin.id, { deviceId: id, deviceName: id, platform: platform as any }).token)!;
const now = new Date().toISOString();
let port = 9;
if (hasFfmpeg) {
  const ts = path.join(tmp, 'ch.ts');
  execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '6',
    '-c:v', 'libx264', '-g', '10', '-c:a', 'aac', '-f', 'mpegts', '-y', ts]);
  const body = fs.readFileSync(ts);
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    res.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  servers.push(srv);
  port = (srv.address() as AddressInfo).port;
}
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('dec-hdhr', 'HDHomeRun', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", now);
const addChannel = (id: string, codec: string | null) =>
  db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, 'dec-hdhr', id, `Channel ${id}`, `http://127.0.0.1:${port}/${id}.ts`, id, codec);
addChannel('dec-h264', 'h264');
addChannel('dec-mpeg2', 'mpeg2video');

/* ------------------------------- the rule ------------------------------- */

test('liveNeedsReencode: radio never, "always" always, by what the player decodes, else the earlier rule', () => {
  const caps = (videoCodecs: string[], interlaced = true) => ({ videoCodecs, interlaced });
  const base = { radio: false, broadcast: true, videoCodec: 'mpeg2video' as string | null, platform: 'android' };
  const rows: [string, Parameters<typeof liveNeedsReencode>[0], boolean][] = [
    ['radio: no video', { ...base, radio: true, reencode: 'always', capabilities: caps([]) }, false],
    ["'always' (a player's last try)", { ...base, videoCodec: 'h264', reencode: 'always', capabilities: caps(['h264']) }, true],
    ['decodes the codec, interlaced too', { ...base, capabilities: caps(['h264', 'mpeg2video']) }, false],
    ['the lineup spells it MPEG2', { ...base, videoCodec: 'MPEG2', capabilities: caps(['mpeg2video']) }, false],
    ['the player spells it MPEG2', { ...base, capabilities: caps(['MPEG2']) }, false],
    ['does not decode MPEG-2', { ...base, capabilities: caps(['h264', 'hevc']) }, true],
    ['decodes it, but progressive only (broadcast video is interlaced)', { ...base, videoCodec: 'h264', capabilities: caps(['h264'], false) }, true],
    ['progressive only, not broadcast video (IPTV)', { ...base, broadcast: false, videoCodec: null, capabilities: caps(['h264'], false) }, false],
    ['codec unknown (not an HDHomeRun), interlaced decoded', { ...base, videoCodec: null, capabilities: caps(['h264']) }, false],
    ['codec unknown, progressive only, broadcast', { ...base, videoCodec: null, capabilities: caps(['h264'], false) }, true],
    ["capabilities win over the asked 'broadcast'", { ...base, videoCodec: 'h264', reencode: 'broadcast', capabilities: caps(['h264']) }, false],
    ['an IPTV codec the player lacks', { ...base, broadcast: false, videoCodec: 'hevc', capabilities: caps(['h264']) }, true],
    // Players that don't say: the earlier rule, unchanged.
    ['legacy: iPhone app, tuner channel', { ...base, videoCodec: 'h264', platform: 'ios' }, true],
    ['legacy: Apple TV app, tuner channel', { ...base, platform: 'tvos' }, true],
    ['legacy: iPhone app, IPTV channel', { ...base, broadcast: false, platform: 'ios' }, false],
    ['legacy: TV browser asks for broadcast', { ...base, platform: 'web', reencode: 'broadcast' }, true],
    ['legacy: TV browser asks for broadcast, IPTV', { ...base, broadcast: false, platform: 'web', reencode: 'broadcast' }, false],
    ['legacy: Android, tuner channel', { ...base }, false],
    ['legacy: web, never', { ...base, platform: 'web', reencode: 'never' as any }, false],
    ['legacy: null capabilities', { ...base, platform: 'ios', capabilities: null }, true],
  ];
  for (const [what, o, want] of rows) assert.equal(liveNeedsReencode(o), want, what);
});

test('videoCodecName: ffprobe names however a lineup or a player spells them', () => {
  const rows: [unknown, string | null][] = [
    ['MPEG2', 'mpeg2video'], ['mpeg2video', 'mpeg2video'], ['MPEG-2', 'mpeg2video'], ['H264', 'h264'], ['h.264', 'h264'], ['AVC', 'h264'], ['avc1', 'h264'],
    ['HEVC', 'hevc'], ['H.265', 'hevc'], ['hvc1', 'hevc'], ['AV1', 'av1'], ['', null], ['  ', null], [null, null], [undefined, null], [42, null],
  ];
  for (const [v, want] of rows) assert.equal(videoCodecName(v), want, String(v));
});

test('liveCapabilities: checked, cleaned; anything else is a 400', () => {
  assert.equal(liveCapabilities(undefined), undefined);
  assert.equal(liveCapabilities(null), undefined);
  assert.deepEqual(liveCapabilities({ videoCodecs: [' H264', 'h264', 'MPEG2video'], interlaced: true }), { videoCodecs: ['h264', 'mpeg2video'], interlaced: true });
  assert.deepEqual(liveCapabilities({ videoCodecs: [], interlaced: false }), { videoCodecs: [], interlaced: false });
  const bad: unknown[] = [
    'h264', [], 7, { interlaced: true }, { videoCodecs: 'h264', interlaced: true }, { videoCodecs: ['h264'] }, { videoCodecs: ['h264'], interlaced: 'yes' },
    { videoCodecs: [1], interlaced: true }, { videoCodecs: [''], interlaced: true }, { videoCodecs: ['x'.repeat(33)], interlaced: true },
    { videoCodecs: Array.from({ length: 17 }, (_, i) => `c${i}`), interlaced: true },
  ];
  for (const v of bad) assert.throws(() => liveCapabilities(v), (e: any) => e.statusCode === 400, JSON.stringify(v));
});

/* --------------------------- channels, end to end --------------------------- */

test('players that say what they decode get tuner channels copied when they can; older apps as before', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, maxConcurrent: 8 } });
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, '127.0.0.1');
    started.push(pi.sessionId);
    return live.liveJobBySession.get(pi.sessionId)!;
  };
  try {
    const h264 = ['h264', 'hevc'];
    // The iPhone app that says it decodes H.264 with interlacing: the H.264 channel copied, shared with a browser's remux.
    const copy = await play('dec-web', 'web', 'dec-h264', { forceHls: true });
    assert.equal(copy.opts.videoCopy, true);
    assert.equal(await play('dec-ios-caps', 'ios', 'dec-h264', { capabilities: { videoCodecs: h264, interlaced: true } }), copy, 'the iPhone shares the copy');
    // …but the MPEG-2 channel it can't decode is re-encoded for it.
    const re = await play('dec-ios-mpeg2', 'ios', 'dec-mpeg2', { capabilities: { videoCodecs: h264, interlaced: true } });
    assert.equal(re.opts.videoCopy, false);
    // An iPhone app that doesn't say: re-encoded, as before.
    const legacy = await play('dec-ios-old', 'ios', 'dec-h264', {});
    assert.equal(legacy.opts.videoCopy, false, 'older iPhone apps keep the re-encode');
    // An Android TV that decodes MPEG-2: the MPEG-2 channel copied.
    const android = await play('dec-android', 'android', 'dec-mpeg2', { forceHls: true, capabilities: { videoCodecs: ['h264', 'mpeg2video'], interlaced: true } });
    assert.equal(android.opts.videoCopy, true);
    // An Apple TV that takes progressive video only: the tuner's H.264 re-encoded, shared with the older iPhone app's.
    assert.equal(await play('dec-tvos', 'tvos', 'dec-h264', { capabilities: { videoCodecs: h264, interlaced: false } }), legacy);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('POST /livetv/channels/:id/play: a malformed capabilities is a 400; a good one, or none, plays', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const app = await buildApp();
  const tok = issueToken(admin.id, { deviceId: 'dec-route', deviceName: 'route', platform: 'android' }).token;
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/v1/livetv/channels/dec-h264/play', headers: { authorization: `Bearer ${tok}` }, payload });
  try {
    for (const capabilities of [{ videoCodecs: 'h264', interlaced: true }, { videoCodecs: ['h264'] }, [], 'h264', { videoCodecs: Array(17).fill('h264'), interlaced: true }]) {
      const r = await post({ forceHls: true, capabilities });
      assert.equal(r.statusCode, 400, JSON.stringify(capabilities));
      assert.match(r.json().message, /capabilities/);
    }
    for (const payload of [{ forceHls: true, capabilities: { videoCodecs: ['H264'], interlaced: true } }, { forceHls: true }, { forceHls: true, capabilities: null }]) {
      const r = await post(payload);
      assert.equal(r.statusCode, 200, `${JSON.stringify(payload)}: ${r.body}`);
      stopSession(r.json().sessionId, 'stopped');
    }
  } finally {
    await app.close();
  }
});
