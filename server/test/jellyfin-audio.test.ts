/** Jellyfin apps: music through PlaybackInfo and /Audio/{id}/stream; play counts. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { _setParentalClock } = await import('../src/services/parental.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { makeMusicFiles } = await import('./fixtures/jellyfin/musicFiles.ts');

const app = await buildApp();
after(async () => { stopAllSessions(); await app.close(); });

const here = path.dirname(fileURLToPath(import.meta.url));
const atv = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/jellyfin/androidtv-sdr-profile.json'), 'utf8'));
const mp3Only = {
  DirectPlayProfiles: [{ Type: 'Audio', Container: 'mp3', AudioCodec: 'mp3' }],
  TranscodingProfiles: [{ Type: 'Audio', Container: 'ts', AudioCodec: 'aac', Protocol: 'hls' }],
};

const f = await makeMusicFiles('ja');
const admin = await createUser({ username: 'ja-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'ja-user', password: 'pass1234', libraryIds: [f.lib] } as any);
const tok = issueToken(viewer.id, { deviceId: 'ja-1', deviceName: 'TV', platform: 'androidtv' }).token;
const G = (id: string) => toGuid('item', id);
const post = (url: string, body: object) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': tok, 'content-type': 'application/json' }, payload: JSON.stringify(body) });
const history = (id: string) => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, id)!.n;

test('Android TV: a FLAC song direct-plays, then streams with Range', async () => {
  const g = G(f.track('First'));
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: atv })).json();
  const ms = pi.MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, true); assert.equal(ms.TranscodingUrl ?? null, null);
  assert.ok(ms.MediaStreams.every((s: any, i: number) => s.Index === i && s.Type === 'Audio'));
  const u = `/jellyfin/Audio/${g}/stream?container=flac&mediaSourceId=${ms.Id}&static=true&tag=${encodeURIComponent(ms.ETag)}`;
  const r = await app.inject({ url: u });
  assert.equal(r.statusCode, 200); assert.match(r.headers['content-type'] as string, /^audio\/flac/);
  assert.equal((await app.inject({ url: u, headers: { range: 'bytes=0-99' } })).statusCode, 206);
});
test('Streamyfin: /Audio/{id}/stream with ApiKey and no tag; .{container} form', async () => {
  const g = G(f.track('Second'));
  for (const p of ['stream', 'stream.mp3'])
    assert.equal((await app.inject({ url: `/jellyfin/Audio/${g}/${p}?static=true&ApiKey=${tok}` })).statusCode, 200, p);
});
test('a profile without FLAC gets the HLS transcode', async () => {
  const ms = (await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: mp3Only })).json().MediaSources[0];
  assert.equal(ms.SupportsDirectPlay, false);
  assert.match(ms.TranscodingUrl, /^\/videos\/[0-9a-f]{32}\/hls\/[^/]+\/master\.m3u8\?ApiKey=/);
  assert.equal(ms.TranscodingSubProtocol, 'hls');
});
test('a song counts as played once at 90 %, with one history row and no resume point', async () => {
  const id = f.track('Fourth'); const g = G(id);
  const n = history(id);
  const pi = (await post(`/Items/${g}/PlaybackInfo`, { DeviceProfile: atv })).json();
  const rep = (u: string, ticks: number) => post(u, { ItemId: g, PlaySessionId: pi.PlaySessionId, PositionTicks: ticks });
  await rep('/Sessions/Playing', 0);
  await rep('/Sessions/Playing/Progress', 10_000_000);
  await rep('/Sessions/Playing/Stopped', 29_000_000); // 2.9 s of 3 s
  const ud = db.get<any>('SELECT played, play_count, position_ms FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id);
  assert.deepEqual([ud.played, ud.play_count, ud.position_ms], [1, 1, 0]);
  assert.equal(history(id), n + 1);
  await rep('/Sessions/Playing/Stopped', 29_000_000);
  assert.equal(db.get<any>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id).play_count, 1);
});
test("Vibe rules: hidden 404, outside the schedule refused, no transcode permission plays the file", async () => {
  assert.equal((await post(`/Items/${G(f.hidden)}/PlaybackInfo`, { DeviceProfile: atv })).statusCode, 404);
  assert.equal((await app.inject({ url: `/jellyfin/Audio/${G(f.hidden)}/stream?static=true&ApiKey=${tok}` })).statusCode, 404);
  _setParentalClock(() => new Date('2026-01-05T10:00:00')); // a Monday, local time, outside 08:00-09:00
  await updateUser(viewer.id, { viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }] } as any, admin.id);
  try {
    assert.equal((await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: atv })).json().ErrorCode, 'NotAllowed');
    assert.equal((await app.inject({ url: `/jellyfin/Audio/${G(f.track('First'))}/stream?static=true&ApiKey=${tok}` })).statusCode, 403);
  } finally { _setParentalClock(null); await updateUser(viewer.id, { viewingSchedule: [] } as any, admin.id); }
  await updateUser(viewer.id, { allowTranscode: false } as any, admin.id);
  try { assert.equal((await post(`/Items/${G(f.track('First'))}/PlaybackInfo`, { DeviceProfile: mp3Only })).json().MediaSources[0].SupportsDirectPlay, true); }
  finally { await updateUser(viewer.id, { allowTranscode: true } as any, admin.id); }
});
