/**
 * Live TV at a quality the viewer's connection carries: a channel the server restreams is re-encoded at 8 Mbps 1080p,
 * lowered (like a film's transcode) to the bandwidth the player measured, the user's max bitrate and the remote limit.
 * Before 1.0.32 every viewer got 8 Mbps, and an iPhone on mobile data ran dry and froze after about 40 s.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-livequal-'));
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const live = await import('../src/services/livetv/livetv.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { createUser, issueToken, authenticate } = await import('../src/services/auth.ts');
const { stopSession, warmSlots, countEncoders } = await import('../src/services/playback.ts');
const { buildApp } = await import('../src/app.ts');

const { liveQuality, liveMeasuredBandwidth } = live;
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

const admin = await createUser({ username: 'qualadmin', password: 'pw-123456', isAdmin: true });
// One sign-in per device id (issueToken makes a new device row each time): a device's second play replaces its first.
const devices = new Map<string, NonNullable<ReturnType<typeof authenticate>>>();
const device = (id: string, platform: string) => {
  if (!devices.has(id)) devices.set(id, authenticate(issueToken(admin.id, { deviceId: id, deviceName: id, platform: platform as any }).token)!);
  return devices.get(id)!;
};
const now = new Date().toISOString();
let port = 9;
if (hasFfmpeg) {
  const ts = path.join(tmp, 'ch.ts');
  execFileSync(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=10', '-f', 'lavfi', '-i', 'sine', '-t', '6',
    '-c:v', 'libx264', '-g', '10', '-c:a', 'aac', '-f', 'mpegts', '-y', ts]);
  const body = fs.readFileSync(ts);
  // A playlist for any .m3u8 path (one segment, then the end), the MPEG-TS file for anything else.
  const playlist = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:6.0,\nseg.ts\n#EXT-X-ENDLIST\n';
  const srv = http.createServer((req, res) => {
    if (/\.m3u8(\?|$)/.test(req.url ?? '')) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end(playlist);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    res.end(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  servers.push(srv);
  port = (srv.address() as AddressInfo).port;
}
// A tuner channel (always restreamed) and a provider's HLS channel the player fetches itself (never crosses the server).
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('q-hdhr', 'HDHomeRun', 'hdhomerun', 'http://127.0.0.1:9', 1, 1, ?)", now);
db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('q-iptv', 'IPTV', 'm3u', 'http://127.0.0.1:9/list.m3u', 1, 0, ?)", now);
const addChannel = (id: string, source: string, url: string, codec: string | null) =>
  db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?)', id, source, id, `Channel ${id}`, url, id, codec);
addChannel('q-tuner', 'q-hdhr', `http://127.0.0.1:${port}/q-tuner.ts`, 'h264');
addChannel('q-provider', 'q-iptv', 'http://127.0.0.1:9/q-provider/index.m3u8', null);

const PHONE = '203.0.113.7'; // outside the LAN
const HOME = '127.0.0.1';

test('liveQuality: 8 Mbps 1080p unless the connection, the user or the remote limit asks for less', () => {
  const rows: [string, Parameters<typeof liveQuality>[0], { height: number; kbps: number }][] = [
    ['nothing known', { isLocal: false }, { height: 1080, kbps: 8000 }],
    ['fast link (80 % of 20 Mbps)', { isLocal: false, measuredKbps: 20000 }, { height: 1080, kbps: 8000 }],
    ['exactly enough (80 % of 10 Mbps = 8 Mbps)', { isLocal: false, measuredKbps: 10000 }, { height: 1080, kbps: 8000 }],
    ['mobile data, 6 Mbps', { isLocal: false, measuredKbps: 6000 }, { height: 720, kbps: 4000 }],
    ['weak signal, 2.5 Mbps', { isLocal: false, measuredKbps: 2500 }, { height: 480, kbps: 1500 }],
    ['very slow, 1 Mbps', { isLocal: false, measuredKbps: 1000 }, { height: 360, kbps: 720 }],
    ['below the lowest step: still the lowest', { isLocal: false, measuredKbps: 200 }, { height: 360, kbps: 720 }],
    ['remote limit 3000', { isLocal: false, remoteMax: 3000 }, { height: 480, kbps: 1500 }],
    ['remote limit, but at home', { isLocal: true, remoteMax: 3000 }, { height: 1080, kbps: 8000 }],
    ["the user's max bitrate 4000", { isLocal: true, userMax: 4000 }, { height: 720, kbps: 4000 }],
    ['at home, a slow measurement still counts', { isLocal: true, measuredKbps: 3000 }, { height: 480, kbps: 1500 }],
  ];
  for (const [what, i, want] of rows) assert.deepEqual(liveQuality(i), want, what);
});

test('liveMeasuredBandwidth: a positive number of kbps, absent, or a 400', () => {
  assert.equal(liveMeasuredBandwidth(undefined), undefined);
  assert.equal(liveMeasuredBandwidth(null), undefined);
  assert.equal(liveMeasuredBandwidth(5200), 5200);
  for (const v of [0, -1, '5000', NaN, Infinity, 1e8, {}, true]) assert.throws(() => liveMeasuredBandwidth(v), (e: any) => e.statusCode === 400, String(v));
});

test('a phone on a slow link gets its own lower re-encode; home viewers keep 8 Mbps', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prev = getSettings().transcoding;
  updateSettings({ transcoding: { ...prev, maxConcurrent: 8 } });
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  try {
    const caps = { videoCodecs: ['h264'], interlaced: false }; // the iPhone: progressive only, so tuner video is re-encoded
    const phone = await play('q-phone', 'ios', 'q-tuner', { capabilities: caps, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone.job!.opts.videoCopy, false);
    assert.equal(phone.job!.opts.bitrate, 4000);
    assert.equal(phone.job!.opts.maxHeight, 720);
    assert.equal(phone.pi.adaptiveMode, 'restart', 'the app may step it down after stalls');
    assert.equal(phone.pi.maxBitrate, 4000, 'and knows what it was sent');

    const home = await play('q-home', 'ios', 'q-tuner', { capabilities: caps, measuredBandwidth: 50000 }, HOME);
    assert.equal(home.job!.opts.bitrate, 8000);
    assert.equal(home.job!.opts.maxHeight, 1080);
    assert.notEqual(home.job, phone.job, 'a home viewer does not join the 4 Mbps encode');

    const second = await play('q-phone2', 'ios', 'q-tuner', { capabilities: caps, measuredBandwidth: 5500 }, PHONE);
    assert.equal(second.job, phone.job, 'viewers at the same quality share one encode');

    // A player that would get the copy, on a slow link: re-encoded lower rather than sent the full broadcast.
    const android = await play('q-android', 'android', 'q-tuner', { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true }, measuredBandwidth: 2500 }, PHONE);
    assert.equal(android.job!.opts.videoCopy, false);
    assert.equal(android.job!.opts.bitrate, 1500);
    // …and with a fast one, still the copy, with no bitrate to step down from.
    const fast = await play('q-android-fast', 'android', 'q-tuner', { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true }, measuredBandwidth: 40000 }, PHONE);
    assert.equal(fast.job!.opts.videoCopy, true);
    assert.equal(fast.pi.adaptiveMode, undefined);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test("the server's remote limit lowers live TV for viewers outside the LAN", { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prevT = getSettings().transcoding;
  const prevS = getSettings().streaming;
  updateSettings({ transcoding: { ...prevT, maxConcurrent: 8 }, streaming: { ...(prevS ?? {}), remoteMaxBitrate: 3000 } as any });
  const started: string[] = [];
  try {
    const pi = await live.playChannel(device('q-limit', 'ios'), 'q-tuner', {} as any, PHONE);
    started.push(pi.sessionId);
    assert.equal(live.liveJobBySession.get(pi.sessionId)!.opts.bitrate, 1500);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent }, streaming: prevS as any });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('a provider channel the player fetches itself is never re-encoded to lower it', async () => {
  const pi = await live.playChannel(device('q-direct', 'android'), 'q-provider', { measuredBandwidth: 1000 } as any, PHONE);
  try {
    assert.equal(pi.url, 'http://127.0.0.1:9/q-provider/index.m3u8');
    assert.equal(live.liveJobBySession.get(pi.sessionId), undefined);
  } finally {
    stopSession(pi.sessionId, 'stopped');
  }
});

test('a provider HLS channel restreamed through Vibe (restreamOnly, as Jellyfin apps play) is lowered for a capped remote viewer', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prevT = getSettings().transcoding;
  const prevS = getSettings().streaming;
  updateSettings({ transcoding: { ...prevT, maxConcurrent: 8 }, streaming: { ...(prevS ?? {}), remoteMaxBitrate: 3000 } as any });
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('q-hls-np', 'HLS not restreamed', 'm3u', 'http://127.0.0.1:9/hls.m3u', 1, 0, ?)", now);
  addChannel('q-hls-np-ch', 'q-hls-np', `http://127.0.0.1:${port}/q-hls-np-ch/index.m3u8`, 'h264');
  const started: string[] = [];
  try {
    const caps = { videoCodecs: ['h264'], interlaced: true };
    const pi = await live.playChannel(device('q-hls-jf', 'android'), 'q-hls-np-ch', { forceHls: true, restreamOnly: true, capabilities: caps } as any, PHONE);
    started.push(pi.sessionId);
    assert.ok(!pi.url.includes('127.0.0.1:'), 'the provider address never reaches the player');
    const job = live.liveJobBySession.get(pi.sessionId)!;
    assert.equal(job.opts.videoCopy, false, 're-encoded, not the full-rate copy');
    assert.equal(job.opts.bitrate, 1500);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent }, streaming: prevS as any });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('POST /livetv/channels/:id/play: a malformed measuredBandwidth is a 400', async () => {
  const app = await buildApp();
  const tok = issueToken(admin.id, { deviceId: 'q-route', deviceName: 'route', platform: 'android' }).token;
  try {
    for (const measuredBandwidth of ['fast', -5, 0]) {
      const r = await app.inject({ method: 'POST', url: '/api/v1/livetv/channels/q-provider/play', headers: { authorization: `Bearer ${tok}` }, payload: { measuredBandwidth } });
      assert.equal(r.statusCode, 400, String(measuredBandwidth));
      assert.match(r.json().message, /measuredBandwidth/);
    }
  } finally {
    await app.close();
  }
});

test('review cases: older apps, MPEG-TS players, a full encoder and a one-connection source', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prev = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES ('q-one', 'One connection', 'm3u', 'http://127.0.0.1:9/one.m3u', 1, 1, 1, ?)", now);
  addChannel('q-one-ch', 'q-one', `http://127.0.0.1:${port}/q-one-ch.ts`, null);
  try {
    updateSettings({ transcoding: { ...prev, maxConcurrent: 8 } });
    // An older iPhone app sends no measurement: 8 Mbps re-encode, as before.
    const old = await play('q-old', 'ios', 'q-tuner', {}, PHONE);
    assert.equal(old.job!.opts.bitrate, 8000);
    // An MPEG-TS player on a slow link keeps the plain restream.
    const ts = await play('q-ts', 'android', 'q-tuner', { deviceProfile: { containers: ['ts'] }, capabilities: { videoCodecs: ['h264'], interlaced: true }, measuredBandwidth: 2000 }, PHONE);
    assert.equal(ts.pi.mimeType, 'video/mp2t');
    assert.equal(ts.job, undefined);
    // A one-connection source with a full-quality job running: a slow viewer joins it instead of being refused.
    const full = await play('q-one-home', 'android', 'q-one-ch', { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } }, HOME);
    assert.equal(full.job!.opts.videoCopy, true);
    const joined = await play('q-one-phone', 'android', 'q-one-ch', { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true }, measuredBandwidth: 3000 }, PHONE);
    assert.equal(joined.job, full.job, 'joins the running copy at the connection limit');
    // No encoder free and nothing of the channel running to join: a player that can take the copy gets it.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 0 } });
    addChannel('q-busy-ch', 'q-hdhr', `http://127.0.0.1:${port}/q-busy-ch.ts`, 'h264');
    const busy = await play('q-busy', 'android', 'q-busy-ch', { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true }, measuredBandwidth: 1000 }, PHONE);
    assert.equal(busy.job!.opts.videoCopy, true);
    assert.equal(busy.pi.adaptiveMode, undefined);
    assert.equal(busy.pi.maxBitrate, undefined, 'the copy names no bitrate: the app may count it as the copy played');
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('no room for another quality: the channel runs at one the viewer can take, so it gets a picture (1.0.33)', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  // 1.0.32 made each quality its own job, with its own tuner and encoder, and only a slow viewer could fall back to the
  // channel's full-quality job. Every other start that 1.0.31 served by sharing the channel's one job was refused.
  const prev = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const iphone = { capabilities: { videoCodecs: ['h264'], interlaced: false } }; // tuner video is re-encoded for it
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } }; // takes the copy
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES ('q-one2', 'One connection 2', 'm3u', 'http://127.0.0.1:9/one2.m3u', 1, 1, 1, ?)", now);
  addChannel('q-enc', 'q-hdhr', `http://127.0.0.1:${port}/q-enc.ts`, 'h264');
  addChannel('q-enc2', 'q-hdhr', `http://127.0.0.1:${port}/q-enc2.ts`, 'h264');
  addChannel('q-one2-ch', 'q-one2', `http://127.0.0.1:${port}/q-one2-ch.ts`, null);
  try {
    // One encoder, busy with the channel's 8 Mbps re-encode for an iPad at home: an iPhone away joins it.
    updateSettings({ transcoding: { ...prev, maxConcurrent: 1 } });
    const ipad = await play('q-enc-home', 'ios', 'q-enc', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal(ipad.job!.opts.bitrate, 8000);
    const away = await play('q-enc-away', 'ios', 'q-enc', { ...iphone, measuredBandwidth: 6000 }, PHONE);
    assert.equal(away.job, ipad.job, 'joined the running re-encode, not refused as transcoder_busy');
    assert.equal(away.pi.maxBitrate, 8000, 'and told what it gets');
    // Nothing of that channel running: still refused, as before.
    await assert.rejects(play('q-enc2-away', 'ios', 'q-enc2', { ...iphone, measuredBandwidth: 6000 }, PHONE), (e: any) => e.statusCode === 503 && e.code === 'transcoder_busy');

    // A one-connection source with the channel at 4 Mbps for a phone away.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 8 } });
    const phone = await play('q-one2-phone', 'android', 'q-one2-ch', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone.job!.opts.bitrate, 4000);
    // The TV at home wants the full copy: it joins the 4 Mbps job rather than being refused as source_busy.
    const tv = await play('q-one2-tv', 'android', 'q-one2-ch', decodes, HOME);
    assert.equal(tv.job, phone.job);
    // A viewer on a slower link (1.5 Mbps) joins it too: the nearest quality running.
    const slow = await play('q-one2-slow', 'android', 'q-one2-ch', { ...decodes, measuredBandwidth: 2500 }, PHONE);
    assert.equal(slow.job, phone.job);
    // The phone steps down after stalls: the app stops its stream, then asks at 1.5 Mbps. The others still hold the
    // only connection at 4 Mbps, so it gets that again (the app's guard then stops asking) instead of an error.
    stopSession(phone.pi.sessionId, 'stopped');
    const stepped = await play('q-one2-phone', 'android', 'q-one2-ch', { ...decodes, measuredBandwidth: 2000 }, PHONE);
    assert.equal(stepped.job, phone.job);
    assert.equal(stepped.pi.maxBitrate, 4000);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('catch-up and the lowest quality name their bitrate but offer no step-down; a remuxed provider stream is lowered too', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prev = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } };
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('q-cu', 'Catch-up IPTV', 'm3u', 'http://127.0.0.1:9/cu.m3u', 1, 1, ?)", now);
  db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, created_at) VALUES ('q-np', 'Not restreamed', 'm3u', 'http://127.0.0.1:9/np.m3u', 1, 0, ?)", now);
  db.run('INSERT INTO channels (id, source_id, remote_id, name, stream_url, epg_channel_id, video_codec, has_archive, custom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    'q-cu-ch', 'q-cu', 'q-cu-ch', 'Catch-up channel', `http://127.0.0.1:${port}/q-cu-ch.ts`, 'q-cu-ch', null, 1, JSON.stringify({ catchup: 'append', catchupSource: '?utc={utc}' }));
  addChannel('q-np-ch', 'q-np', `http://127.0.0.1:${port}/q-np-ch.ts`, null);
  try {
    updateSettings({ transcoding: { ...prev, maxConcurrent: 8 } });
    // Asking again lower would start the programme over from its start (the answer has no position).
    const start = new Date(Date.now() - 3600_000).toISOString();
    const cu = await play('q-cu-phone', 'android', 'q-cu-ch', { ...decodes, catchupStart: start, catchupDurationMin: 60, measuredBandwidth: 3000 }, PHONE);
    assert.equal(cu.job!.opts.bitrate, 1500);
    assert.equal(cu.pi.maxBitrate, 1500);
    assert.equal(cu.pi.adaptiveMode, undefined);
    // 360p is the lowest: nothing lower to ask for.
    const floor = await play('q-cu-slow', 'android', 'q-cu-ch', { ...decodes, measuredBandwidth: 500 }, PHONE);
    assert.equal(floor.job!.opts.bitrate, 720);
    assert.equal(floor.pi.maxBitrate, 720);
    assert.equal(floor.pi.adaptiveMode, undefined);
    // A provider's MPEG-TS stream (not restreamed) that Vibe remuxes for an HLS player crosses its link: lowered.
    const remux = await play('q-np-phone', 'android', 'q-np-ch', { ...decodes, measuredBandwidth: 2000 }, PHONE);
    assert.equal(remux.job!.opts.videoCopy, false);
    assert.equal(remux.job!.opts.bitrate, 1500);
    assert.equal(remux.pi.adaptiveMode, 'restart');
    // An MPEG-TS player still gets it straight from the provider.
    const ts = await play('q-np-ts', 'android', 'q-np-ch', { deviceProfile: { containers: ['ts'] }, capabilities: decodes.capabilities, measuredBandwidth: 2000 }, PHONE);
    assert.equal(ts.pi.url, `http://127.0.0.1:${port}/q-np-ch.ts`);
    assert.equal(ts.job, undefined);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prev.maxConcurrent } });
    for (const id of started) stopSession(id, 'stopped');
  }
});

test('another quality is joined only when no copy of the channel has room; with nothing to join, the copy', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prevT = getSettings().transcoding;
  const prevS = getSettings().streaming;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const stop = () => {
    for (const id of started.splice(0)) stopSession(id, 'stopped');
  };
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } };
  const iphone = { capabilities: { videoCodecs: ['h264'], interlaced: false } };
  const addSource = (id: string) =>
    db.run("INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES (?, ?, 'm3u', ?, 1, 1, 1, ?)", id, id, `http://127.0.0.1:9/${id}.m3u`, now);
  const addCopy = (id: string, source: string, name: string, number: string) =>
    db.run('INSERT INTO channels (id, source_id, remote_id, name, number, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, source, id, name, number, `http://127.0.0.1:${port}/${id}.ts`, id, null);
  updateSettings({ liveTvSourceMode: 'failover', transcoding: { ...prevT, maxConcurrent: 8 } } as any);
  try {
    // Two one-connection providers carry channel X. A phone away holds A at 4 Mbps; the TV at home holds B on Y.
    addSource('q-fa');
    addSource('q-fb');
    addCopy('q-fa-x', 'q-fa', 'Failover X', '701');
    addCopy('q-fb-x', 'q-fb', 'Failover X', '701');
    addCopy('q-fb-y', 'q-fb', 'Only on B', '702');
    addCopy('q-fb-z', 'q-fb', 'Also only on B', '703');
    const tvY = await play('q-f-tv', 'android', 'q-fb-y', decodes, HOME);
    const phone = await play('q-f-phone', 'android', 'q-fa-x', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone.job!.opts.bitrate, 4000);
    // The TV flips to X: B's connection is its own (this play replaces it), so it gets X in full there, as in 1.0.32,
    // instead of joining the phone's 4 Mbps job on A.
    const tvX = await play('q-f-tv', 'android', 'q-fa-x', decodes, HOME);
    assert.notEqual(tvX.job, phone.job);
    assert.equal(tvX.job!.opts.videoCopy, true);
    assert.notEqual(tvX.job, tvY.job);
    stop();

    // B held only by a channel kept warm for flipping: given up for the viewer's own quality.
    const other = await play('q-g-other', 'android', 'q-fb-z', decodes, HOME);
    stopSession(other.pi.sessionId, 'stopped');
    const phone2 = await play('q-g-phone', 'android', 'q-fa-x', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    const tv2 = await play('q-g-tv', 'android', 'q-fa-x', decodes, HOME);
    assert.notEqual(tv2.job, phone2.job);
    assert.equal(tv2.job!.opts.videoCopy, true);

    // Someone watches on B: no copy has room, so the TV joins the phone's job on A rather than being refused.
    stop();
    await play('q-h-other', 'android', 'q-fb-z', decodes, HOME);
    const phone3 = await play('q-h-phone', 'android', 'q-fa-x', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    const tv3 = await play('q-h-tv', 'android', 'q-fa-x', decodes, HOME);
    assert.equal(tv3.job, phone3.job);
    stop();

    // A step-down that reaches the server before the app's stop (endSession is fire and forget): alone on the job,
    // the phone's own job gives way and the lower one starts; with someone else on it, it is joined again.
    addSource('q-so');
    addCopy('q-so-x', 'q-so', 'Step X', '711');
    const alone = await play('q-s-phone', 'android', 'q-so-x', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    const lower = await play('q-s-phone', 'android', 'q-so-x', { ...decodes, measuredBandwidth: 2000 }, PHONE);
    assert.equal(lower.job!.opts.bitrate, 1500);
    assert.notEqual(lower.job, alone.job);
    const tvS = await play('q-s-tv', 'android', 'q-so-x', decodes, HOME);
    assert.equal(tvS.job, lower.job);
    const lowest = await play('q-s-phone', 'android', 'q-so-x', { ...decodes, measuredBandwidth: 1000 }, PHONE);
    assert.equal(lowest.job, lower.job, 'the TV still holds the only connection at 1.5 Mbps');
    stop();

    // One encoder. A lowered player that decodes the channel joins a watched re-encode instead of taking the copy (one
    // more tuner); a re-encode nobody watches (kept warm) is not joined, since it would be one encoder more.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 1 } });
    addChannel('q-e1', 'q-hdhr', `http://127.0.0.1:${port}/q-e1.ts`, 'h264');
    addChannel('q-e2', 'q-hdhr', `http://127.0.0.1:${port}/q-e2.ts`, 'h264');
    const ipad = await play('q-e-ipad', 'ios', 'q-e1', { ...iphone, measuredBandwidth: 50000 }, HOME);
    const decoder = await play('q-e-android', 'android', 'q-e1', { ...decodes, measuredBandwidth: 2500 }, PHONE);
    assert.equal(decoder.job, ipad.job);
    stop();
    const ipad2 = await play('q-e-ipad2', 'ios', 'q-e2', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal(ipad2.job!.opts.videoCopy, false); // the encoder is busy on q-e2; q-e1's 8 Mbps job is warm
    await assert.rejects(play('q-e-iphone', 'ios', 'q-e1', { ...iphone, measuredBandwidth: 6000 }, PHONE), (e: any) => e.code === 'transcoder_busy');
    stop();

    // No encoder free and only the 8 Mbps encode running: a picture beats an error, so viewers held to the remote
    // limit (3 Mbps) join it, and one that decodes the channel takes it rather than starting the copy (one more tuner).
    updateSettings({ streaming: { ...(prevS ?? {}), remoteMaxBitrate: 3000 } as any });
    addChannel('q-cap', 'q-hdhr', `http://127.0.0.1:${port}/q-cap.ts`, 'h264');
    const capIpad = await play('q-c-ipad', 'ios', 'q-cap', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal((await play('q-c-iphone', 'ios', 'q-cap', { ...iphone, measuredBandwidth: 50000 }, PHONE)).job, capIpad.job);
    assert.equal((await play('q-c-android', 'android', 'q-cap', { ...decodes, measuredBandwidth: 50000 }, PHONE)).job, capIpad.job);
    stop();
    // Nothing running to join: the one that decodes the channel gets the copy (as in 1.0.32), the iPhone is refused.
    addChannel('q-cap2', 'q-hdhr', `http://127.0.0.1:${port}/q-cap2.ts`, 'h264');
    await play('q-c2-ipad', 'ios', 'q-e2', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal((await play('q-c2-android', 'android', 'q-cap2', { ...decodes, measuredBandwidth: 50000 }, PHONE)).job!.opts.videoCopy, true);
    await assert.rejects(play('q-c2-iphone', 'ios', 'q-cap2', { ...iphone, measuredBandwidth: 50000 }, PHONE), (e: any) => e.code === 'transcoder_busy');
  } finally {
    updateSettings({ liveTvSourceMode: 'failover', transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent }, streaming: prevS as any } as any);
    stop();
  }
});

test('with several copies: the nearest quality on any copy, the own quality on another copy, and a copy that needs no encoder', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const prevT = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const stop = () => {
    for (const id of started.splice(0)) stopSession(id, 'stopped');
  };
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } };
  const iphone = { capabilities: { videoCodecs: ['h264'], interlaced: false } };
  const addSource = (id: string, type: string, max: number | null) =>
    db.run('INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)', id, id, type, `http://127.0.0.1:9/${id}.m3u`, max, now);
  const addCopy = (id: string, source: string, name: string, number: string, codec: string | null = null) =>
    db.run('INSERT INTO channels (id, source_id, remote_id, name, number, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, source, id, name, number, `http://127.0.0.1:${port}/${id}.ts`, id, codec);
  updateSettings({ liveTvSourceMode: 'failover', transcoding: { ...prevT, maxConcurrent: 8 } } as any);
  try {
    // A phone away holds copy A at 360p, an iPad at home copy B at 8 Mbps. The TV at home joins the iPad's 8 Mbps
    // (nearest to its own full quality), not the phone's 360p on the copy tried first.
    addSource('q-ra', 'm3u', 1);
    addSource('q-rb', 'm3u', 1);
    addCopy('q-ra-x', 'q-ra', 'Ranked X', '801');
    addCopy('q-rb-x', 'q-rb', 'Ranked X', '801');
    const phone = await play('q-r-phone', 'android', 'q-ra-x', { ...decodes, measuredBandwidth: 1000 }, PHONE);
    assert.equal(phone.job!.opts.bitrate, 720);
    const ipad = await play('q-r-ipad', 'ios', 'q-rb-x', { ...iphone, reencode: 'always' }, HOME);
    assert.equal(ipad.job!.opts.bitrate, 8000);
    const tv = await play('q-r-tv', 'android', 'q-ra-x', decodes, HOME);
    assert.equal(tv.job, ipad.job);
    stop();

    // Two encoders, both busy: a second iPad asking copy A (which has a connection left) joins the iPad's 8 Mbps encode
    // on copy B, its own quality, instead of the phone's 360p on A.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 2 } });
    addSource('q-sa', 'm3u', 2);
    addSource('q-sb', 'm3u', 1);
    addCopy('q-sa-x', 'q-sa', 'Own X', '802');
    addCopy('q-sb-x', 'q-sb', 'Own X', '802');
    const phone2 = await play('q-s-phone', 'android', 'q-sa-x', { ...decodes, measuredBandwidth: 1000 }, PHONE);
    const ipad2 = await play('q-s-ipad', 'ios', 'q-sb-x', { ...iphone, reencode: 'always' }, HOME);
    const ipad3 = await play('q-s-ipad2', 'ios', 'q-sa-x', { ...iphone, reencode: 'always' }, HOME);
    assert.equal(ipad3.job, ipad2.job);
    assert.notEqual(ipad3.job, phone2.job);
    stop();

    // One encoder, busy with another channel. An iPhone asks for the HDHomeRun copy (broadcast video: re-encoded for
    // it); the same channel from an IPTV provider plays on it as sent. That copy is tried, not refused as busy.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 1 } });
    addSource('q-tb', 'm3u', null);
    addCopy('q-t-tuner', 'q-hdhr', 'Tuner or IPTV', '803', 'h264');
    addCopy('q-t-iptv', 'q-tb', 'Tuner or IPTV', '803', 'h264');
    addChannel('q-t-other', 'q-hdhr', `http://127.0.0.1:${port}/q-t-other.ts`, 'h264');
    await play('q-t-ipad', 'ios', 'q-t-other', { ...iphone, measuredBandwidth: 50000 }, HOME);
    const iptv = await play('q-t-iphone', 'ios', 'q-t-tuner', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal(iptv.job!.opts.videoCopy, true);
    assert.match(iptv.pi.url, /\/livetv\/hls\//);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent } });
    stop();
  }
});

/**
 * A provider that keeps each stream open, as a live one does, and refuses one more: '/one-' a second stream of a
 * channel while one is open, '/lag-' also for 3 s after the last one closed (tuners and many providers still count a
 * connection for a moment), '/acct-' any stream while another '/acct-' one is open (a per-account limit).
 */
async function heldProvider() {
  const body = fs.readFileSync(path.join(tmp, 'ch.ts'));
  const open = new Map<string, number>();
  const closed = new Map<string, number>();
  const hits = new Map<string, number>();
  const srv = http.createServer((req, res) => {
    const p = req.url!;
    hits.set(p, (hits.get(p) ?? 0) + 1);
    const o = open.get(p) ?? 0;
    const acct = [...open].some(([k, n]) => k.startsWith('/acct-') && n > 0);
    if ((p.startsWith('/one-') && o > 0) || (p.startsWith('/lag-') && (o > 0 || Date.now() - (closed.get(p) ?? 0) < 3000)) || (p.startsWith('/acct-') && acct)) {
      res.writeHead(503);
      res.end();
      return;
    }
    open.set(p, o + 1);
    res.on('close', () => {
      open.set(p, (open.get(p) ?? 1) - 1);
      closed.set(p, Date.now());
    });
    res.writeHead(200, { 'Content-Type': 'video/mp2t' });
    res.write(body);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  servers.push(srv);
  return { port: (srv.address() as AddressInfo).port, open, hits };
}

test('the copy already running is joined, not stopped; a provider refusing one more stream; ranks line up across a tuner and a provider', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const { port: held, open, hits } = await heldProvider();
  const prevT = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const stop = () => {
    for (const id of started.splice(0)) stopSession(id, 'stopped');
  };
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } };
  const iphone = { capabilities: { videoCodecs: ['h264'], interlaced: false } };
  const addSource = (id: string, type: string, proxy: number, max: number | null) =>
    db.run('INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)', id, id, type, `http://127.0.0.1:9/${id}.m3u`, proxy, max, now);
  const addCopy = (id: string, source: string, name: string, number: string, file: string, codec: string | null = null) =>
    db.run('INSERT INTO channels (id, source_id, remote_id, name, number, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, source, id, name, number, `http://127.0.0.1:${held}/${file}`, id, codec);
  updateSettings({ liveTvSourceMode: 'failover', transcoding: { ...prevT, maxConcurrent: 1 } } as any);
  try {
    // The one encoder busy with another channel. A one-connection provider: the TV at home played X (the copy) and
    // stopped, so the copy is kept warm. A phone away, lowered for its connection, joins that copy: the encoder is
    // checked before the connection, so the copy isn't stopped to make room for a re-encode that can't start, and the
    // provider isn't asked again (it would refuse for a moment).
    addSource('q-w', 'm3u', 1, 1);
    addSource('q-w-other', 'm3u', 1, null);
    addCopy('q-w-x', 'q-w', 'Warm X', '811', 'lag-q-w-x.ts');
    addCopy('q-w-o', 'q-w-other', 'Warm other', '812', 'q-w-o.ts');
    const busy = await play('q-w-ipad', 'ios', 'q-w-o', { ...iphone, reencode: 'always' }, HOME);
    assert.equal(busy.job!.opts.videoCopy, false);
    const tv = await play('q-w-tv', 'android', 'q-w-x', decodes, HOME);
    assert.equal(tv.job!.opts.videoCopy, true);
    stopSession(tv.pi.sessionId, 'stopped');
    const phone = await play('q-w-phone', 'android', 'q-w-x', { ...decodes, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone.job, tv.job, 'the warm copy is joined');
    assert.equal(hits.get('/lag-q-w-x.ts'), 1, 'the provider is asked once');
    // The same phone again (Wi-Fi to mobile data, its copy still open): its own copy is joined, not stopped.
    const again = await play('q-w-phone', 'android', 'q-w-x', { ...decodes, measuredBandwidth: 3000 }, PHONE);
    assert.equal(again.job, tv.job);
    assert.equal(hits.get('/lag-q-w-x.ts'), 1);
    stop();

    // A provider whose one-connection limit Vibe wasn't told (M3U, not restreamed) refuses the phone's own lower
    // stream while the TV's copy of the channel runs on it: the phone joins that copy, as 1.0.32 served it.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 8 } });
    addSource('q-u', 'm3u', 0, null);
    addCopy('q-u-x', 'q-u', 'Unknown limit X', '813', 'one-q-u-x.ts');
    const tv2 = await play('q-u-tv', 'android', 'q-u-x', decodes, HOME);
    assert.equal(tv2.job!.opts.videoCopy, true);
    const phone2 = await play('q-u-phone', 'android', 'q-u-x', { capabilities: decodes.capabilities, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone2.job, tv2.job);
    stop();
    // With nothing of the channel running (its one connection held outside Vibe), the refusal is the answer.
    addCopy('q-u-y', 'q-u', 'Unknown limit Y', '814', 'one-q-u-y.ts');
    open.set('/one-q-u-y.ts', 1);
    try {
      await assert.rejects(live.playChannel(device('q-u-phone2', 'android'), 'q-u-y', { capabilities: decodes.capabilities, measuredBandwidth: 6000 } as any, PHONE), (e: any) => e.code === 'stream_failed');
    } finally {
      open.set('/one-q-u-y.ts', 0);
    }

    // The channel on an HDHomeRun (broadcast video: re-encoded for an iPhone) and on an IPTV provider (h264: copied for
    // it), one connection each. An iPhone away holds the tuner at 4 Mbps, an iPad at home the provider at 8 Mbps. An
    // iPhone at home, both full, joins the 8 Mbps: rank n is the same quality on each copy, though the iPhone would take
    // the provider's copy and not the tuner's.
    addSource('q-k-hd', 'hdhomerun', 1, 1);
    addSource('q-k-ip', 'm3u', 1, 1);
    addCopy('q-k-t', 'q-k-hd', 'Rank X', '815', 'q-k-t.ts', 'h264');
    addCopy('q-k-i', 'q-k-ip', 'Rank X', '815', 'q-k-i.ts', 'h264');
    const away = await play('q-k-away', 'ios', 'q-k-t', { ...iphone, measuredBandwidth: 6000 }, PHONE);
    assert.equal(away.job!.opts.bitrate, 4000);
    const ipad = await play('q-k-ipad', 'ios', 'q-k-i', { ...iphone, reencode: 'always' }, HOME);
    assert.equal(ipad.job!.opts.bitrate, 8000);
    const home = await play('q-k-home', 'ios', 'q-k-t', { ...iphone, measuredBandwidth: 50000 }, HOME);
    assert.equal(home.job, ipad.job);
  } finally {
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent } });
    stop();
  }
});

test('both limits reached: the source answers; prepared films keep their encoders; a warm re-encode gives a provider back; catch-up asks once', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async () => {
  const { port: held, hits } = await heldProvider();
  const prevT = getSettings().transcoding;
  const started: string[] = [];
  const play = async (id: string, platform: string, channel: string, req: object, addr: string) => {
    const pi = await live.playChannel(device(id, platform), channel, req as any, addr);
    started.push(pi.sessionId);
    return { pi, job: live.liveJobBySession.get(pi.sessionId) };
  };
  const stop = () => {
    for (const id of started.splice(0)) stopSession(id, 'stopped');
  };
  const decodes = { forceHls: true, capabilities: { videoCodecs: ['h264'], interlaced: true } };
  const iphone = { capabilities: { videoCodecs: ['h264'], interlaced: false } };
  const addSource = (id: string, type: string, proxy: number, max: number | null) =>
    db.run('INSERT INTO live_sources (id, name, type, url, enabled, proxy_streams, max_connections, created_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)', id, id, type, `http://127.0.0.1:9/${id}.m3u`, proxy, max, now);
  const addCopy = (id: string, source: string, number: string, file: string, codec: string | null = null) =>
    db.run('INSERT INTO channels (id, source_id, remote_id, name, number, stream_url, epg_channel_id, video_codec) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, source, id, `Channel ${id}`, number, `http://127.0.0.1:${held}/${file}`, id, codec);
  updateSettings({ liveTvSourceMode: 'failover', transcoding: { ...prevT, maxConcurrent: 1 } } as any);
  let filmStopped = false;
  const warmFilm = () => {
    filmStopped = false;
    warmSlots.put({ key: 'q-film', device: 'q-film-device', userId: admin.id, itemId: 'q-film', kind: 'transcode', startSegment: 0, job: { stop: () => { filmStopped = true; } } as any });
  };
  try {
    // A one-connection provider and the one encoder, both held by an iPad's re-encode of another channel. A phone away
    // (lowered for its connection: it could take the copy) and an iPhone that needs the re-encode are told the
    // provider's connections are in use, as 1.0.32 told them, not that the server is busy converting: a free encoder
    // would not help either of them.
    addSource('q-b', 'm3u', 1, 1);
    addCopy('q-b-x', 'q-b', '821', 'q-b-x.ts');
    addCopy('q-b-y', 'q-b', '822', 'q-b-y.ts');
    await play('q-b-ipad', 'ios', 'q-b-y', { ...iphone, reencode: 'always' }, HOME);
    for (const [id, platform, req] of [['q-b-phone', 'android', { ...decodes, measuredBandwidth: 6000 }], ['q-b-iphone', 'ios', { ...iphone, measuredBandwidth: 6000 }]] as const) {
      await assert.rejects(live.playChannel(device(id, platform), 'q-b-x', req as any, PHONE), (e: any) => e.code === 'source_busy', id);
    }
    stop();

    // Three encoders, two busy (a film and an iPad's 8 Mbps re-encode of X on a one-tuner HDHomeRun), and another
    // device's film prepared (warm). An iPhone away needs X re-encoded at 4 Mbps: the tuner is in use, so it joins the
    // iPad's job, and the prepared film keeps its encoder. A start that goes ahead still takes it.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 3 } });
    countEncoders('q-film', () => 1);
    addSource('q-f-hd', 'hdhomerun', 1, 1);
    addCopy('q-f-x', 'q-f-hd', '823', 'q-f-x.ts', 'h264');
    addChannel('q-f-y', 'q-hdhr', `http://127.0.0.1:${port}/q-f-y.ts`, 'h264');
    const ipad = await play('q-f-ipad', 'ios', 'q-f-x', { ...iphone, reencode: 'always' }, HOME);
    warmFilm();
    const away = await play('q-f-iphone', 'ios', 'q-f-x', { ...iphone, measuredBandwidth: 6000 }, PHONE);
    assert.equal(away.job, ipad.job);
    assert.equal(filmStopped, false, 'a start that did not go ahead stopped no prepared film');
    await play('q-f-iphone2', 'ios', 'q-f-y', { ...iphone, measuredBandwidth: 6000 }, PHONE);
    assert.equal(filmStopped, true, 'a re-encode that starts takes the prepared film\'s encoder');
    warmSlots.drop('q-film-device');
    countEncoders('q-film', () => 0);
    stop();

    // A provider not restreamed, its one-connection limit not entered: a phone away left its 4 Mbps re-encode of X
    // (kept warm, nobody on it). The TV at home is refused; that warm job can't be joined, so it gives the connection
    // back and the TV's copy is asked once more.
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: 8 } });
    addSource('q-v', 'm3u', 0, null);
    addCopy('q-v-x', 'q-v', '824', 'one-q-v-x.ts');
    const phone = await play('q-v-phone', 'android', 'q-v-x', { capabilities: decodes.capabilities, measuredBandwidth: 6000 }, PHONE);
    assert.equal(phone.job!.opts.videoCopy, false);
    stopSession(started.pop()!, 'stopped');
    const tv = await play('q-v-tv', 'android', 'q-v-x', decodes, HOME);
    assert.equal(tv.job!.opts.videoCopy, true);
    assert.ok(phone.job!.ended, 'the warm re-encode was stopped');
    stop();
    // The other way round: the app's copy didn't decode, so it ends that session and asks for the re-encode. The warm
    // copy can't serve a player that needs the re-encode, so it gives the connection back too.
    addCopy('q-v-y', 'q-v', '826', 'one-q-v-y.ts');
    const copy = await play('q-v-app', 'android', 'q-v-y', { capabilities: decodes.capabilities }, HOME);
    assert.equal(copy.job!.opts.videoCopy, true);
    stopSession(started.pop()!, 'stopped');
    const re = await play('q-v-app', 'android', 'q-v-y', { capabilities: decodes.capabilities, reencode: 'always' }, HOME);
    assert.equal(re.job!.opts.videoCopy, false);
    assert.ok(copy.job!.ended, 'the warm copy was stopped');
    stop();

    // Catch-up from a provider with one connection per account, while the TV watches the channel live: the refusal is
    // the answer, after one request (a live job of the channel can't serve another device's catch-up).
    const cu = 'q-c-x';
    addSource('q-c', 'm3u', 0, null);
    db.run('INSERT INTO channels (id, source_id, remote_id, name, number, stream_url, epg_channel_id, has_archive, custom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      cu, 'q-c', cu, 'Catch-up X', '825', `http://127.0.0.1:${held}/acct-q-c-x.ts`, cu, 1, JSON.stringify({ catchup: 'append', catchupSource: '?utc={utc}' }));
    await play('q-c-tv', 'android', cu, decodes, HOME);
    const catchupStart = new Date(Date.now() - 3600_000).toISOString();
    const asked = () => [...hits].filter(([k]) => k.startsWith('/acct-q-c-x.ts?')).reduce((n, [, c]) => n + c, 0);
    const catchupReq = { capabilities: decodes.capabilities, catchupStart, catchupDurationMin: 60, measuredBandwidth: 6000 } as any;
    await assert.rejects(live.playChannel(device('q-c-phone', 'android'), cu, catchupReq, PHONE), (e: any) => e.code === 'stream_failed');
    assert.equal(asked(), 1);
    // The TV stops: its live job is kept warm, holding the account's one connection. Now the catch-up gets it back.
    const liveJob = live.liveJobBySession.get(started[started.length - 1]!);
    stop();
    const later = await play('q-c-phone', 'android', cu, catchupReq, PHONE);
    assert.ok(later.job, 'the catch-up started');
    assert.ok(liveJob!.ended, 'the warm live job was stopped');
    // And back to live: the catch-up, kept warm, gives the connection back (it is never joined).
    stop();
    const backLive = await play('q-c-phone', 'android', cu, { capabilities: decodes.capabilities, measuredBandwidth: 6000 }, PHONE);
    assert.ok(backLive.job && backLive.job !== later.job, 'live started');
    assert.ok(later.job!.ended, 'the warm catch-up was stopped');
  } finally {
    countEncoders('q-film', () => 0);
    warmSlots.drop('q-film-device');
    updateSettings({ transcoding: { ...getSettings().transcoding, maxConcurrent: prevT.maxConcurrent } });
    stop();
  }
});
