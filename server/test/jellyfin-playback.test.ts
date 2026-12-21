/** Jellyfin apps: PlaybackInfo, direct streams, HLS, subtitles, ActiveEncodings and the bitrate test. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { getSession, stopAllSessions } = await import('../src/services/playback.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');

const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});

/* A tiny real film: H.264/AAC in MP4 with an English SRT beside it, and the same film in a library others can't see. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfplay-'));
const secret = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfplay-x-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(secret, { recursive: true, force: true });
});
const mk = (file: string) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]).status, 0);
mk(path.join(root, 'Play One (2021).mp4'));
fs.writeFileSync(path.join(root, 'Play One (2021).en.srt'), '1\n00:00:00,500 --> 00:00:02,000\nHello from SRT\n');
mk(path.join(secret, 'Secret One (2021).mp4'));
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfp-movies', 'Movies', 'movies', ?, 0, ?)", JSON.stringify([root]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfp-secret', 'Secret', 'movies', ?, 0, ?)", JSON.stringify([secret]), now);
await scanLibrary('jfp-movies');
await scanLibrary('jfp-secret');
const itemIn = (lib: string) => db.get<{ id: string }>('SELECT id FROM items WHERE library_id = ?', lib)!.id;
const film = itemIn('jfp-movies');
const hidden = itemIn('jfp-secret');
const g = toGuid('item', film);
const hg = toGuid('item', hidden);
const hiddenMediaId = db.get<{ id: string }>('SELECT id FROM media WHERE item_id = ?', hidden)!.id;

const admin = await createUser({ username: 'jfp-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jfp-viewer', password: 'pass1234', libraryIds: ['jfp-movies'] } as any);
const other = await createUser({ username: 'jfp-other', password: 'pass1234', libraryIds: ['jfp-movies'] } as any);
const homeOnly = await createUser({ username: 'jfp-home', password: 'pass1234', allowRemote: false } as any);
const tok = issueToken(viewer.id, { deviceId: 'jfp-1', deviceName: 'TV', platform: 'androidtv' }).token;
const otherTok = issueToken(other.id, { deviceId: 'jfp-2', deviceName: 'Phone', platform: 'ios' }).token;
const homeTok = issueToken(homeOnly.id, { deviceId: 'jfp-3', deviceName: 'TV', platform: 'androidtv' }).token;

const hdr = (t = tok) => ({ 'x-emby-token': t });
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: hdr(t) });
const post = (url: string, body: object, t = tok, extra: Record<string, unknown> = {}) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { ...hdr(t), 'content-type': 'application/json' }, payload: JSON.stringify(body), ...extra });

const directProfile = {
  DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
  SubtitleProfiles: [{ Format: 'srt', Method: 'External' }, { Format: 'subrip', Method: 'External' }],
};
const hlsProfile = { DirectPlayProfiles: [], TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }] };

test('direct play: PlaybackInfo → stream via tag, no auth header', async () => {
  const res = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile });
  assert.equal(res.statusCode, 200, res.body);
  const pi = res.json();
  const ms = pi.MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, true);
  assert.equal(ms.TranscodingUrl, null);
  assert.ok(pi.PlaySessionId);
  assert.match(ms.Id, /^[0-9a-f]{32}$/);
  assert.equal(ms.ETag.split('~')[1], pi.PlaySessionId);
  assert.match(ms.ETag.split('~')[2], /^mmd_/, 'the media token, never the session token');
  const r = await app.inject({ url: `/jellyfin/Videos/${g}/stream?static=true&mediaSourceId=${ms.Id}&tag=${encodeURIComponent(ms.ETag)}`, headers: { range: 'bytes=0-99' } });
  assert.equal(r.statusCode, 206, r.body);
  assert.equal(r.headers['content-type'], 'video/mp4');
  assert.equal(r.rawPayload.length, 100);
  // stream.{container} and an ApiKey in the address work the same.
  const k = await app.inject({ url: `/jellyfin/videos/${g}/stream.mp4?static=true&ApiKey=${encodeURIComponent(ms.ETag.split('~')[2])}`, headers: { range: 'bytes=0-9' } });
  assert.equal(k.statusCode, 206, k.body);
});

test('transcode: TranscodingUrl is relative, under /videos, and plays', async () => {
  const res = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: hlsProfile });
  assert.equal(res.statusCode, 200, res.body);
  const ms = res.json().MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, false);
  assert.equal(ms.SupportsTranscoding, true);
  assert.equal(ms.TranscodingSubProtocol, 'hls');
  assert.equal(ms.TranscodingContainer, 'ts');
  assert.match(ms.TranscodingUrl, /^\/videos\/[0-9a-f]{32}\/hls\/[^/]+\/master\.m3u8\?ApiKey=/);
  const master = await app.inject('/jellyfin' + ms.TranscodingUrl);
  assert.equal(master.statusCode, 200, master.body);
  assert.match(String(master.headers['content-type']), /mpegurl/);
  // Child URIs are relative and resolve back to the same route.
  const child = master.body.split('\n').find((l) => l && !l.startsWith('#'))!;
  assert.ok(child && !child.startsWith('/'), child);
  const base = ms.TranscodingUrl.slice(0, ms.TranscodingUrl.indexOf('master.m3u8'));
  const seg = await app.inject('/jellyfin' + base + child);
  assert.equal(seg.statusCode, 200, seg.body.slice(0, 200));
});

test('hidden item: PlaybackInfo and stream 404 (Review Focus 3)', async () => {
  assert.equal((await post(`/Items/${hg}/PlaybackInfo`, { DeviceProfile: directProfile })).statusCode, 404);
  assert.equal((await post(`/Items/${'0'.repeat(32)}/PlaybackInfo`, {})).statusCode, 404);
  assert.equal((await get(`/Videos/${hg}/stream?static=true`)).statusCode, 404);
  assert.equal((await get(`/Videos/${g}/stream?static=true&mediaSourceId=${toGuid('media', hiddenMediaId)}`)).statusCode, 404);
});

test('required MediaSourceInfo and MediaStream keys are present', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const item = (await get(`/Items/${g}`)).json();
  assert.equal(item.MediaSources.length, 1);
  for (const ms of [pi.MediaSources[0], item.MediaSources[0]]) {
    for (const k of ['ReadAtNativeFramerate', 'IgnoreDts', 'IgnoreIndex', 'GenPtsInput', 'IsInfiniteStream', 'RequiresOpening', 'RequiresClosing', 'RequiresLooping', 'SupportsProbing', 'Protocol', 'Type', 'IsRemote', 'SupportsDirectPlay', 'SupportsDirectStream', 'SupportsTranscoding', 'TranscodingSubProtocol', 'HasSegments']) assert.ok(k in ms, k);
    assert.deepEqual(ms.MediaStreams.map((s: any) => s.Type).sort(), ['Audio', 'Subtitle', 'Video']);
    for (const s of ms.MediaStreams) for (const k of ['Type', 'Index', 'IsInterlaced', 'IsDefault', 'IsForced', 'IsHearingImpaired', 'IsExternal', 'IsTextSubtitleStream', 'SupportsExternalStream']) assert.ok(k in s, `${s.Type}.${k}`);
    const indexes = ms.MediaStreams.map((s: any) => s.Index);
    assert.equal(new Set(indexes).size, indexes.length, 'stream indexes are unique');
    assert.equal(ms.Protocol, 'File');
    assert.equal(ms.Container, 'mp4');
  }
  assert.equal(item.MediaSources[0].ETag, item.MediaSources[0].Id);
  assert.equal(item.MediaSources[0].SupportsDirectPlay, true);
  assert.ok(item.MediaStreams.length >= 3);
});

test('EnableDirectPlay:false alone gives a TranscodingUrl (Android TV retry)', async () => {
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, EnableDirectPlay: false })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, false);
  assert.ok(ms.TranscodingUrl);
});

test('stream without tag or token is 401; restart-stale token is 401 not 500 (Review Focus 4)', async () => {
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/stream?static=true`)).statusCode, 401);
  const stale = 'mmd_nodevice.zzzzzz.' + 'A'.repeat(43);
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/stream?static=true&tag=${encodeURIComponent(`${'0'.repeat(32)}~gone~${stale}`)}`)).statusCode, 401);
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/stream?static=true&ApiKey=${encodeURIComponent(stale)}`)).statusCode, 401);
  assert.equal((await app.inject(`/jellyfin/videos/${g}/hls/gone/master.m3u8?ApiKey=${encodeURIComponent(stale)}`)).statusCode, 401);
  const media = toGuid('media', db.get<{ id: string }>('SELECT id FROM media WHERE item_id = ?', film)!.id);
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/${media}/Subtitles/1/Stream.srt?ApiKey=${encodeURIComponent(stale)}`)).statusCode, 401);
});

test('outside viewing hours → ErrorCode NotAllowed', async () => {
  db.run('UPDATE users SET viewing_schedule = ? WHERE id = ?', JSON.stringify([{ days: [], start: '00:00', end: '00:01' }]), viewer.id);
  try {
    const r = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile });
    assert.equal(r.statusCode, 200, r.body);
    assert.deepEqual(r.json(), { MediaSources: [], ErrorCode: 'NotAllowed' });
  } finally {
    db.run('UPDATE users SET viewing_schedule = NULL WHERE id = ?', viewer.id);
  }
});

test('external subtitle DeliveryUrl serves text', async () => {
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json().MediaSources[0];
  const sub = ms.MediaStreams.find((s: any) => s.Type === 'Subtitle');
  assert.equal(sub.IsTextSubtitleStream, true);
  assert.equal(sub.SupportsExternalStream, true);
  assert.equal(sub.DeliveryMethod, 'External');
  assert.match(sub.DeliveryUrl, /^\/videos\/[0-9a-f]{32}\/[0-9a-f]{32}\/subtitles\/\d+\/stream\.srt\?ApiKey=/);
  const r = await app.inject('/jellyfin' + sub.DeliveryUrl);
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.body, /Hello from SRT/);
  // The path with start ticks, and WebVTT, work too.
  const vtt = await app.inject('/jellyfin' + sub.DeliveryUrl.replace(/\/stream\.srt/, '/0/Stream.vtt'));
  assert.equal(vtt.statusCode, 200, vtt.body);
  assert.match(vtt.body, /^WEBVTT/);
});

test('ActiveEncodings stops only the caller’s session', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const sid = pi.PlaySessionId;
  assert.ok(getSession(sid));
  const del = (t: string) => app.inject({ method: 'DELETE', url: `/jellyfin/Videos/ActiveEncodings?deviceId=x&playSessionId=${sid}`, headers: hdr(t) });
  assert.equal((await del(otherTok)).statusCode, 204);
  assert.ok(getSession(sid), 'another user cannot stop it');
  assert.equal((await del(tok)).statusCode, 204);
  assert.equal(getSession(sid), undefined);
});

test('remote user without remote access → NotAllowed (internet remoteAddress)', async () => {
  const r = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile }, homeTok, { remoteAddress: '8.8.8.8' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().ErrorCode, 'NotAllowed');
  assert.deepEqual(r.json().MediaSources, []);
});

test('PlaybackInfo by GET with query values; StartTimeTicks and stream indexes pass through', async () => {
  const r = await app.inject({ url: `/jellyfin/Items/${g}/PlaybackInfo?StartTimeTicks=20000000&SubtitleStreamIndex=-1`, headers: hdr() });
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(r.json().PlaySessionId);
  assert.equal(getSession(r.json().PlaySessionId)?.positionMs, 2000);
});

test('BitrateTest allocates no new buffer per request and counts against the bandwidth-test budget', async () => {
  const { resetBandwidthUsage, BANDWIDTH_RATE } = await import('../src/routes/streaming.ts');
  resetBandwidthUsage();
  await get('/Playback/BitrateTest?size=1000'); // the shared block is made once, on first use
  const alloc = Buffer.alloc;
  let big = 0;
  (Buffer as any).alloc = (n: number, ...rest: any[]) => {
    if (n >= 100_000) big++;
    return (alloc as any).call(Buffer, n, ...rest);
  };
  try {
    for (let i = 0; i < 3; i++) assert.equal((await get('/Playback/BitrateTest?size=1000000')).rawPayload.length, 1_000_000);
  } finally {
    Buffer.alloc = alloc;
  }
  assert.equal(big, 0);
  // 10 MiB a time: the per-user byte budget runs out, then 429.
  let codes: number[] = [];
  for (let i = 0; i < Math.ceil(BANDWIDTH_RATE.maxBytes / (10 * 1024 * 1024)) + 1; i++) codes.push((await get('/Playback/BitrateTest?size=50000000')).statusCode);
  assert.equal(codes.at(-1), 429);
  assert.ok(codes.slice(0, -2).every((c) => c === 200));
  resetBandwidthUsage();
});

test('BitrateTest sends zero bytes, capped at 10 MB', async () => {
  const r = await get('/Playback/BitrateTest?size=5000');
  assert.equal(r.statusCode, 200);
  assert.equal(r.headers['content-type'], 'application/octet-stream');
  assert.equal(r.rawPayload.length, 5000);
  assert.ok(r.rawPayload.every((b) => b === 0));
  const big = await get('/Playback/BitrateTest?size=50000000');
  assert.equal(big.rawPayload.length, 10 * 1024 * 1024);
});

const webProfile = { ...directProfile, SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }, { Format: 'ass', Method: 'External' }, { Format: 'ssa', Method: 'External' }] };

test('website: indexes are positions, the requested tracks come back as defaults, subtitles as vtt and js', async () => {
  const probe = (await get(`/Items/${g}`)).json().MediaSources[0];
  const subPos = probe.MediaStreams.findIndex((s: any) => s.Type === 'Subtitle');
  const audioPos = probe.MediaStreams.findIndex((s: any) => s.Type === 'Audio');
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: webProfile, AudioStreamIndex: String(audioPos), SubtitleStreamIndex: String(subPos) })).json();
  const ms = pi.MediaSources[0];
  ms.MediaStreams.forEach((s: any, i: number) => assert.equal(s.Index, i));
  assert.equal(ms.DefaultSubtitleStreamIndex, subPos);
  assert.equal(ms.DefaultAudioStreamIndex, audioPos);
  assert.equal(ms.TranscodingSubProtocol, 'http');
  const url = ms.MediaStreams[subPos].DeliveryUrl;
  assert.match(url, new RegExp(`^/videos/${g}/${ms.Id}/subtitles/${subPos}/stream\\.vtt\\?ApiKey=`));
  const js = await app.inject({ url: '/jellyfin' + url.replace('.vtt', '.js') });
  assert.equal(js.statusCode, 200, js.body);
  assert.deepEqual(js.json().TrackEvents[0], { Id: '1', Text: 'Hello from SRT', StartPositionTicks: 5_000_000, EndPositionTicks: 20_000_000 });
});

test('Android TV still gets srt; transcode answers say hls', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  assert.match(pi.MediaSources[0].MediaStreams.find((s: any) => s.Type === 'Subtitle').DeliveryUrl, /stream\.srt\?/);
  assert.equal((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: hlsProfile })).json().MediaSources[0].TranscodingSubProtocol, 'hls');
});

test('MediaSource.Id resolves through /Users/{u}/Items/{id} to the owning item (R2-6)', async () => {
  const ms = (await get(`/Items/${g}`)).json().MediaSources[0];
  const r = await get(`/Users/${toGuid('user', viewer.id)}/Items/${ms.Id}`);
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().Id, g);
  assert.equal(r.json().MediaSources[0].Id, ms.Id);
  assert.equal((await get(`/Users/x/Items/${toGuid('media', hiddenMediaId)}`)).statusCode, 404);
});

test('a malformed DeviceProfile is a 400, never a 500', async () => {
  assert.equal((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: 'x', CodecProfiles: [{ Conditions: 5 }] } })).statusCode, 400);
  for (const dp of [{ DirectPlayProfiles: 'x', SubtitleProfiles: 'x' }, { SubtitleProfiles: [null, 5, { Format: 7, Method: 'External' }] }])
    assert.ok((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: dp })).statusCode < 500, JSON.stringify(dp));
});

test('TranscodingUrl carries PlaySessionId', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: hlsProfile })).json();
  assert.match(pi.MediaSources[0].TranscodingUrl, new RegExp(`[?&]PlaySessionId=${pi.PlaySessionId}(&|$)`));
});

test('HEAD never starts a session or a history row', async () => {
  const count = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  const n = count();
  const h = await app.inject({ method: 'HEAD', url: `/jellyfin/Items/${g}/PlaybackInfo`, headers: hdr() });
  assert.equal(h.statusCode, 200);
  assert.equal(count(), n);
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const ms = pi.MediaSources[0];
  const m = count();
  for (const u of [`/Videos/${g}/stream?static=true&mediaSourceId=${ms.Id}&tag=${encodeURIComponent(ms.ETag)}`, ms.MediaStreams.find((s: any) => s.DeliveryUrl)?.DeliveryUrl])
    assert.ok((await app.inject({ method: 'HEAD', url: '/jellyfin' + u })).statusCode < 400, u);
  assert.equal(count(), m);
});

test('remux still goes through the TranscodingUrl (SupportsDirectStream false)', async () => {
  const mkvOnly = { DirectPlayProfiles: [{ Type: 'Video', Container: 'mkv', VideoCodec: 'h264', AudioCodec: 'aac' }], TranscodingProfiles: hlsProfile.TranscodingProfiles };
  const ms = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: mkvOnly })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectStream, false);
  assert.ok(ms.TranscodingUrl);
});

test('external players without a token stay 401; session ids are 96 bits (R2-4: revisit if this changes)', async () => {
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  assert.equal(Buffer.from(pi.PlaySessionId, 'base64url').length, 12);
  assert.equal((await app.inject({ url: `/jellyfin/Videos/${g}/stream?static=true&playSessionId=${pi.PlaySessionId}` })).statusCode, 401);
});

/* Audio passthrough (Task 5): an E-AC-3 and a TrueHD film in MKV, for a device that direct-plays only MP4. */
const passRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfpass-'));
after(() => fs.rmSync(passRoot, { recursive: true, force: true }));
const mkPass = (file: string, audio: string[]) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=6', '-f', 'lavfi', '-i', 'sine=d=6:sample_rate=48000', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', ...audio, file]).status, 0, file);
mkPass(path.join(passRoot, 'Pass (2020).mkv'), ['-c:a', 'eac3', '-ac', '2']);
mkPass(path.join(passRoot, 'Truehd (2020).mkv'), ['-c:a', 'truehd', '-strict', '-2', '-ac', '2']);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfp-pass', 'Pass', 'movies', ?, 0, ?)", JSON.stringify([passRoot]), now);
await scanLibrary('jfp-pass');
// The scanner reads "Truehd" as a release tag, so that title keeps its year: match by prefix.
const passItem = (title: string) => toGuid('item', db.get<{ id: string }>("SELECT id FROM items WHERE library_id = ? AND title LIKE ? || '%'", 'jfp-pass', title)!.id);
const pg = passItem('Pass');
const tg = passItem('Truehd');
const passUser = await createUser({ username: 'jfp-pass', password: 'pass1234', libraryIds: ['jfp-pass'] } as any);
const passTok = issueToken(passUser.id, { deviceId: 'jfp-4', deviceName: 'TV', platform: 'androidtv' }).token;
const atv = JSON.parse(fs.readFileSync('test/fixtures/jellyfin/androidtv-sdr-profile.json', 'utf8'));
const atvMp4 = { ...atv, DirectPlayProfiles: atv.DirectPlayProfiles.map((p: any) => (p.Type === 'Video' ? { ...p, Container: 'mp4' } : p)) };
const acts = (sid: string) => [getSession(sid)!.details!.video!.action, getSession(sid)!.details!.audio!.action];

test('a remuxable E-AC-3 film on Android TV: the video is transcoded, the audio copied (passthrough)', async () => {
  const pi = (await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json();
  assert.ok(pi.MediaSources[0].TranscodingUrl);
  assert.deepEqual(acts(pi.PlaySessionId), ['transcode', 'copy']);
});
test('audio is re-encoded for TrueHD, when the HLS profile does not list it, or on the app’s retry (Review Focus 4)', async () => {
  assert.deepEqual(acts((await post(`/Items/${tg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json().PlaySessionId), ['transcode', 'transcode']);
  const aacOnly = { ...atvMp4, TranscodingProfiles: atvMp4.TranscodingProfiles.map((t: any) => (t.Type === 'Video' ? { ...t, AudioCodec: 'aac' } : t)) };
  assert.deepEqual(acts((await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: aacOnly }, passTok)).json().PlaySessionId), ['transcode', 'transcode']);
  const retry = (await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4, EnableDirectPlay: false, EnableDirectStream: false }, passTok)).json();
  assert.deepEqual(acts(retry.PlaySessionId), ['transcode', 'transcode']);
  // Same device, profile changed back: a fresh plan, not the cached re-encode.
  assert.deepEqual(acts((await post(`/Items/${pg}/PlaybackInfo`, { DeviceProfile: atvMp4 }, passTok)).json().PlaySessionId), ['transcode', 'copy']);
});

const limited = await createUser({ username: 'jfp-limit', password: 'pass1234', libraryIds: ['jfp-movies'], maxStreams: 1 } as any);
const limTok1 = issueToken(limited.id, { deviceId: 'jfp-l1', deviceName: 'TV', platform: 'androidtv' }).token;
const limTok2 = issueToken(limited.id, { deviceId: 'jfp-l2', deviceName: 'Phone', platform: 'ios' }).token;

test('a stream limit gives RateLimitExceeded, not an error', async () => {
  assert.ok((await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile }, limTok1)).json().PlaySessionId);
  const res = await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile }, limTok2);
  assert.equal(res.statusCode, 200, res.body);
  const r = res.json();
  assert.deepEqual([r.MediaSources, r.ErrorCode], [[], 'RateLimitExceeded']);
});

test('burn-in: AlwaysBurnInSubtitleWhenTranscoding with a subtitle transcodes and encodes it; without one it does not', async () => {
  const pos = (await get(`/Items/${g}`)).json().MediaSources[0].MediaStreams.findIndex((s: any) => s.Type === 'Subtitle');
  assert.ok(pos >= 0);
  const b = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, AlwaysBurnInSubtitleWhenTranscoding: true, SubtitleStreamIndex: pos })).json().MediaSources[0];
  assert.ok(b.TranscodingUrl);
  assert.equal(b.MediaStreams[pos].DeliveryMethod, 'Encode');
  assert.equal(b.MediaStreams[pos].DeliveryUrl ?? null, null);
  const n = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile, AlwaysBurnInSubtitleWhenTranscoding: true })).json().MediaSources[0];
  assert.equal(n.TranscodingUrl, null);
});
