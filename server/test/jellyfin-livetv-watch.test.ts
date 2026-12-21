/** Jellyfin apps: watching a channel (PlaybackInfo, LiveStreams, Vibe's HLS and every way an app stops). */
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const { buildApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { issueToken } = await import('../src/services/auth.ts');
const { getSession, listSessions, stopAllSessions } = await import('../src/services/playback.ts');
const { stopAllLive } = await import('../src/services/livetv/livetv.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { liveCapabilitiesOf } = await import('../src/services/jellyfin/deviceProfile.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { liveFixture, streamServer } = await import('./fixtures/jellyfin/live.ts');

const hasFfmpeg = spawnSync(config.ffmpeg, ['-version']).status === 0;

const app = await buildApp();
const fx = await liveFixture(app, 'jlw', { separate: true });
const fx1 = await liveFixture(app, 'jlw1', { maxConnections: 1, separate: true });
const srv = hasFfmpeg ? await streamServer() : null;
if (srv) {
  for (const f of [fx, fx1]) {
    for (const k of ['one', 'two', 'radio'] as const) db.run('UPDATE channels SET stream_url = ? WHERE id = ?', srv.ts(`${f.ch[k]}`), f.ch[k]);
  }
}
afterEach(() => {
  stopAllSessions();
  stopAllLive();
});
after(async () => {
  stopAllSessions();
  stopAllLive();
  srv?.close();
  updateSettings({ liveTvSourceMode: 'failover' } as any);
  await app.close();
});

const cg = (k: keyof typeof fx.ch) => toGuid('channel', fx.ch[k]);
const cg1 = (k: keyof typeof fx1.ch) => toGuid('channel', fx1.ch[k]);
const profile = {
  DirectPlayProfiles: [{ Type: 'Video', Container: 'ts', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Type: 'Video', Container: 'ts', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
};
const pi = (k: keyof typeof fx.ch, extra: Record<string, unknown> = {}, tok?: string) =>
  fx.post('/Items/' + cg(k) + '/PlaybackInfo', { DeviceProfile: profile, AutoOpenLiveStream: true, ...extra }, tok);
const pi1 = (k: keyof typeof fx1.ch, extra: Record<string, unknown> = {}, tok?: string) =>
  fx1.post('/Items/' + cg1(k) + '/PlaybackInfo', { DeviceProfile: profile, AutoOpenLiveStream: true, ...extra }, tok);
const streaming = { skip: !hasFfmpeg };

test('liveCapabilitiesOf', () => {
  assert.deepEqual(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', Container: 'ts', VideoCodec: 'h264,h265,mpeg2' }] } as any), { videoCodecs: ['h264', 'hevc', 'mpeg2video'], interlaced: true });
  assert.equal(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', VideoCodec: 'h264' }], CodecProfiles: [{ Conditions: [{ Property: 'IsInterlaced', Condition: 'Equals', Value: 'False' }] }] } as any)!.interlaced, false);
  assert.equal(liveCapabilitiesOf({ DirectPlayProfiles: [{ Type: 'Video', VideoCodec: 'h264' }], CodecProfiles: [{ Conditions: [{ Property: 'IsInterlaced', Condition: 'NotEquals', Value: 'true' }] }] } as any)!.interlaced, false);
  for (const dp of [undefined, {}, { DirectPlayProfiles: 'x' }, { CodecProfiles: [{ Conditions: 5 }] }]) assert.equal(liveCapabilitiesOf(dp as any), undefined);
  // Transcoding profiles that are MPEG-TS or HLS add their codecs; others (and Audio direct play) don't.
  assert.deepEqual(liveCapabilitiesOf({
    DirectPlayProfiles: [{ Type: 'Audio', VideoCodec: 'av1' }, { Type: 'Video', VideoCodec: 'AVC' }],
    TranscodingProfiles: [{ Container: 'mp4', Protocol: 'http', VideoCodec: 'vp9' }, { Container: 'mp4', Protocol: 'HLS', VideoCodec: 'hevc,h264' }, { Container: 'TS', VideoCodec: 'mpeg2video' }],
  } as any)!.videoCodecs, ['h264', 'hevc', 'mpeg2video']);
  assert.equal(liveCapabilitiesOf({ DirectPlayProfiles: [null, 5, { Type: 'Video', VideoCodec: 7 }] } as any), undefined);
});

test('information only (AutoOpenLiveStream false) starts nothing', async () => {
  const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  const r = (await pi('one', { AutoOpenLiveStream: false, IsPlayback: false })).json();
  assert.equal(r.MediaSources[0].RequiresOpening, true);
  assert.equal(r.MediaSources[0].OpenToken, cg('one'));
  assert.equal(r.MediaSources[0].LiveStreamId, undefined);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n, n);
  assert.ok(!listSessions().some((s) => s.channelId === fx.ch.one));
});

test('playing: one id for session and stream; the playlist plays through /videos/{channel}/hls', streaming, async () => {
  const r = (await pi('one')).json();
  const ms = r.MediaSources[0];
  assert.equal(ms.LiveStreamId, r.PlaySessionId);
  assert.equal(ms.IsInfiniteStream, true);
  assert.equal(ms.SupportsDirectPlay, false);
  assert.match(ms.TranscodingUrl, new RegExp(`^/videos/${cg('one')}/hls/${r.PlaySessionId}/index\\.m3u8\\?ApiKey=[^&]+&PlaySessionId=${r.PlaySessionId}&LiveStreamId=`));
  assert.equal(getSession(r.PlaySessionId)!.channelId, fx.ch.one);
  const pl = await app.inject('/jellyfin' + ms.TranscodingUrl);
  assert.equal(pl.statusCode, 200);
  assert.match(pl.body, /^#EXTM3U/);
  // The playlist through another channel's GUID, or an item's, is refused.
  assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl.replace(cg('one'), cg('two')))).statusCode, 404);
  assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl.replace(cg('one'), toGuid('item', 'jlw-no-such-item')))).statusCode, 404);
  assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl.replace(cg('one'), 'f'.repeat(32)))).statusCode, 404);
});

test('LiveStreams/Open plays from the OpenToken', streaming, async () => {
  const r = (await fx.post(`/LiveStreams/Open?ItemId=${cg('two')}`, { OpenToken: cg('two'), DeviceProfile: profile })).json();
  for (const k of ['MediaSource']) assert.ok(k in r, k); // LiveStreamResponse
  assert.equal(getSession(r.MediaSource.LiveStreamId)!.channelId, fx.ch.two);
});

test('LiveStreams/Open: unknown channel 404, no Live TV 403', async () => {
  assert.equal((await fx.post('/LiveStreams/Open', { OpenToken: toGuid('item', 'x') })).statusCode, 404);
  assert.equal((await fx.post(`/LiveStreams/Open?ItemId=${cg('hidden')}`)).statusCode, 404);
  assert.equal((await fx.post(`/LiveStreams/Open?ItemId=${cg('one')}`, {}, fx.tok.noLive)).statusCode, 403);
});

test('every way an app stops ends the Vibe session (and only the caller’s)', streaming, async () => {
  const stops: [string, (sid: string) => Promise<unknown>][] = [
    ['Stopped with PlaySessionId', (sid) => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: sid })],
    ['Stopped with LiveStreamId only', (sid) => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: '', LiveStreamId: sid })],
    ['Stopped with neither (device fallback)', () => fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: '' })],
    ['LiveStreams/Close', (sid) => fx.post(`/LiveStreams/Close?liveStreamId=${sid}`)],
    ['ActiveEncodings', (sid) => fx.del(`/Videos/ActiveEncodings?deviceId=x&playSessionId=${sid}`)],
  ];
  for (const [name, stop] of stops) {
    const sid = (await pi('one')).json().PlaySessionId;
    await fx.post(`/LiveStreams/Close?liveStreamId=${sid}`, undefined, fx.tok.viewer2);
    assert.ok(getSession(sid), `${name}: another user cannot close it`);
    await fx.post('/Sessions/Playing/Stopped', { ItemId: cg('two'), PlaySessionId: '' });
    assert.ok(getSession(sid), `${name}: a stop for another channel leaves it`);
    await stop(sid);
    assert.equal(getSession(sid), undefined, name);
  }
});

test('a late Stopped for the old channel after a flip leaves the new one playing', streaming, async () => {
  const a = (await pi('one')).json().PlaySessionId;
  const b = (await pi('two')).json().PlaySessionId;                // the website flips: a new PlaybackInfo
  assert.equal(getSession(a), undefined);
  assert.equal((await fx.post('/Sessions/Playing/Stopped', { ItemId: cg('one'), PlaySessionId: a })).statusCode, 204);
  assert.ok(getSession(b), 'session B still runs');
  assert.equal(getSession(b)!.channelId, fx.ch.two);
});

test('malformed PlaybackInfo and LiveStreams input never gives a 500', streaming, async () => {
  for (const body of [{ DeviceProfile: 'x', MaxStreamingBitrate: -1, AutoOpenLiveStream: 'maybe' }, { StartIndex: -5, Limit: -1, MinStartDate: 'x', ChannelIds: [5, null] }]) {
    assert.ok((await fx.post(`/Items/${cg('one')}/PlaybackInfo`, body)).statusCode < 500);
    assert.ok((await fx.post('/LiveStreams/Open', { OpenToken: 5, ...body })).statusCode < 500);
  }
  assert.equal((await fx.post('/LiveStreams/Close?liveStreamId=')).statusCode, 204);
});

test('the provider’s own address never reaches the app', streaming, async () => {
  db.run('UPDATE live_sources SET proxy_streams = 0 WHERE id = ?', fx.src);
  db.run('UPDATE channels SET stream_url = ? WHERE id = ?', srv!.hls('two'), fx.ch.two);
  try {
    const res = await pi('two');
    assert.ok(!res.body.includes(new URL(srv!.hls('two')).host), res.body);
    const r = res.json();
    assert.match(r.MediaSources[0].TranscodingUrl, /^\/videos\//);
    assert.notEqual(getSession(r.PlaySessionId)!.details?.stream.delivery, 'Direct from provider');
  } finally {
    db.run('UPDATE live_sources SET proxy_streams = 1 WHERE id = ?', fx.src);
    db.run('UPDATE channels SET stream_url = ? WHERE id = ?', srv!.ts(fx.ch.two), fx.ch.two);
  }
});

test('flipping channels on one tuner works; another device is still refused (Review Focus 1)', streaming, async () => {
  const a = (await pi1('one')).json();
  assert.ok(a.PlaySessionId, JSON.stringify(a));
  const b = (await pi1('two')).json();                           // the website: a new PlaybackInfo, no stop first
  assert.ok(b.PlaySessionId, JSON.stringify(b));
  assert.equal(getSession(a.PlaySessionId), undefined);
  await fx1.del(`/Videos/ActiveEncodings?deviceId=x&playSessionId=${b.PlaySessionId}`); // Android TV: stop, then the next one
  const c = (await pi1('one')).json();
  assert.ok(c.PlaySessionId, JSON.stringify(c));
  assert.equal((await pi1('two', {}, fx1.tok.viewer2)).json().ErrorCode, 'RateLimitExceeded');
});

test('Vibe’s rules: schedule, stream limit, remote access, Kids, hidden', streaming, async () => {
  db.run('UPDATE users SET viewing_schedule = ? WHERE id = ?', JSON.stringify([{ days: [], start: '00:00', end: '00:01' }]), fx.user.viewer.id);
  try { assert.deepEqual((await pi('one')).json(), { MediaSources: [], ErrorCode: 'NotAllowed' }); }
  finally { db.run('UPDATE users SET viewing_schedule = NULL WHERE id = ?', fx.user.viewer.id); }
  db.run('UPDATE users SET max_streams = 1 WHERE id = ?', fx.user.viewer2.id);
  try {
    await fx.post(`/Items/${cg('one')}/PlaybackInfo`, { DeviceProfile: profile }, fx.tok.viewer2);
    const other = issueToken(fx.user.viewer2.id, { deviceId: 'jlw-v2b', deviceName: 'Phone', platform: 'ios' }).token;
    assert.equal((await pi('two', {}, other)).json().ErrorCode, 'RateLimitExceeded');
  } finally { db.run('UPDATE users SET max_streams = NULL WHERE id = ?', fx.user.viewer2.id); }
  db.run('UPDATE users SET allow_remote = 0 WHERE id = ?', fx.user.liveOnly.id);
  try {
    const r = await app.inject({ method: 'POST', url: `/jellyfin/Items/${cg('one')}/PlaybackInfo`, remoteAddress: '8.8.8.8', headers: { 'x-emby-token': fx.tok.liveOnly, 'content-type': 'application/json' }, payload: JSON.stringify({ DeviceProfile: profile }) });
    assert.equal(r.json().ErrorCode, 'NotAllowed');
  } finally { db.run('UPDATE users SET allow_remote = 1 WHERE id = ?', fx.user.liveOnly.id); }
  assert.equal((await pi('one', {}, fx.tok.kids)).json().ErrorCode, 'NotAllowed');
  assert.equal((await pi('one', {}, fx.tok.noLive)).json().ErrorCode, 'NotAllowed');
  assert.equal((await pi('hidden')).statusCode, 404);
});

test('Live TV revoked mid-stream: the next playlist request is refused (Review Focus 3)', streaming, async () => {
  const ms = (await pi('one')).json().MediaSources[0];
  db.run('UPDATE users SET allow_live_tv = 0 WHERE id = ?', fx.user.viewer.id);
  try { assert.equal((await app.inject('/jellyfin' + ms.TranscodingUrl)).statusCode, 403); }
  finally { db.run('UPDATE users SET allow_live_tv = 1 WHERE id = ?', fx.user.viewer.id); }
});

test('transcode permission: the same answer as Vibe’s own Live TV for that user', streaming, async () => {
  db.run('UPDATE users SET allow_transcode = 0 WHERE id = ?', fx.user.viewer2.id);
  try {
    const own = await app.inject({ method: 'POST', url: `/api/v1/livetv/channels/${fx.ch.one}/play`, headers: { authorization: `Bearer ${fx.tok.viewer2}`, 'content-type': 'application/json' }, payload: JSON.stringify({ forceHls: true }) });
    const jf = (await pi('one', {}, fx.tok.viewer2)).json();
    assert.equal(own.statusCode === 200, !!jf.PlaySessionId);
  } finally { db.run('UPDATE users SET allow_transcode = 1 WHERE id = ?', fx.user.viewer2.id); }
});

test('HEAD on PlaybackInfo for a channel starts nothing', async () => {
  const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n;
  assert.equal((await app.inject({ method: 'HEAD', url: `/jellyfin/Items/${cg('one')}/PlaybackInfo`, headers: { 'x-emby-token': fx.tok.viewer } })).statusCode, 200);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history')!.n, n);
});
