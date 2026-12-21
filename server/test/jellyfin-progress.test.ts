/** Jellyfin apps: progress reports, watched and favourites. */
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

/* A tiny real film (PlaybackInfo needs readable media) and a second library the viewer can't see. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfprog-'));
const secret = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfprog-x-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(secret, { recursive: true, force: true });
});
const mk = (file: string) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]).status, 0);
mk(path.join(root, 'Prog One (2021).mp4'));
mk(path.join(root, 'Prog Two (2021).mp4'));
fs.writeFileSync(path.join(root, 'Prog One (2021).en.srt'), '1\n00:00:00,500 --> 00:00:01,500\nHello\n');
fs.writeFileSync(path.join(secret, 'Prog Secret (2021).mp4'), 'x');
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfg-movies', 'Movies', 'movies', ?, 0, ?)", JSON.stringify([root]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfg-secret', 'Secret', 'movies', ?, 0, ?)", JSON.stringify([secret]), now);
await scanLibrary('jfg-movies');
await scanLibrary('jfg-secret');
const itemIn = (lib: string, title?: string) =>
  db.get<{ id: string }>(`SELECT id FROM items WHERE library_id = ?${title ? ' AND title = ?' : ''}`, ...(title ? [lib, title] : [lib]))!.id;
const film = itemIn('jfg-movies', 'Prog One');
const otherFilm = itemIn('jfg-movies', 'Prog Two');
const hidden = itemIn('jfg-secret');
db.run('UPDATE items SET duration_ms = 3600000 WHERE id = ?', film);
const g = toGuid('item', film);
const hg = toGuid('item', hidden);
void otherFilm;
const directProfile = {
  DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
  SubtitleProfiles: [{ Format: 'srt', Method: 'External' }, { Format: 'subrip', Method: 'External' }],
};

const admin = await createUser({ username: 'jfg-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jfg-viewer', password: 'pass1234', libraryIds: ['jfg-movies'] } as any);
const other = await createUser({ username: 'jfg-other', password: 'pass1234', libraryIds: ['jfg-movies'] } as any);
const tok = issueToken(viewer.id, { deviceId: 'jfg-1', deviceName: 'TV', platform: 'androidtv' }).token;
const otherTok = issueToken(other.id, { deviceId: 'jfg-2', deviceName: 'Phone', platform: 'ios' }).token;

const hdr = (t = tok) => ({ 'x-emby-token': t });
const send = (method: 'GET' | 'POST' | 'DELETE', url: string, body?: object, t = tok) =>
  app.inject({ method, url: `/jellyfin${url}`, headers: { ...hdr(t), ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { payload: JSON.stringify(body) } : {}) });
const pos = (id = film, user = viewer.id) => db.get<{ position_ms: number }>('SELECT position_ms FROM user_data WHERE user_id = ? AND item_id = ?', user, id)?.position_ms;

test('progress then stopped saves the resume point Vibe apps see', async () => {
  const pi = await send('POST', `/Items/${g}/PlaybackInfo`, { DeviceProfile: { DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4', VideoCodec: 'h264', AudioCodec: 'aac' }] } });
  assert.equal(pi.statusCode, 200, pi.body);
  const sid = pi.json().PlaySessionId;
  assert.ok(sid);
  assert.equal((await send('POST', '/Sessions/Playing', { ItemId: g, PlaySessionId: sid, PositionTicks: 0 })).statusCode, 204);
  assert.equal((await send('POST', '/Sessions/Playing/Progress', { ItemId: g, PlaySessionId: sid, PositionTicks: 600_000_000, IsPaused: true })).statusCode, 204);
  assert.equal(pos(), 60000);
  assert.equal((await send('POST', '/Sessions/Playing/Ping', { PlaySessionId: sid })).statusCode, 204);
  // Another user's session is refused.
  assert.equal((await send('POST', '/Sessions/Playing/Progress', { ItemId: g, PlaySessionId: sid, PositionTicks: 1 }, otherTok)).statusCode, 403);
  assert.equal((await send('POST', '/Sessions/Playing/Stopped', { ItemId: g, PlaySessionId: sid, PositionTicks: 900_000_000 })).statusCode, 204);
  assert.equal(pos(), 90000);
});

test('unknown PlaySessionId (server restarted) still saves via ItemId (Review Focus 4)', async () => {
  const r = await send('POST', '/Sessions/Playing/Stopped', { ItemId: g, PlaySessionId: 'gone-after-restart', PositionTicks: 1_200_000_000 });
  assert.equal(r.statusCode, 204, r.body);
  assert.equal(pos(), 120000);
  // Without an ItemId there is nothing to keep, and still no error.
  assert.equal((await send('POST', '/Sessions/Playing/Progress', { PlaySessionId: 'gone', PositionTicks: 5 })).statusCode, 204);
});

test('watched via UserPlayedItems marks the item played in Vibe; DELETE unmarks', async () => {
  const played = () => db.get<{ played: number }>('SELECT played FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, film)?.played;
  const r = await send('POST', `/UserPlayedItems/${g}`);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().Played, true);
  assert.equal(played(), 1);
  const r2 = await send('DELETE', `/Users/${toGuid('user', viewer.id)}/PlayedItems/${g}`);
  assert.equal(r2.json().Played, false);
  assert.equal(played(), 0);
  assert.equal((await send('POST', `/Users/${toGuid('user', viewer.id)}/PlayedItems/${g}`)).json().Played, true);
});

test('favourite round-trips', async () => {
  assert.equal((await send('POST', `/UserFavoriteItems/${g}`)).json().IsFavorite, true);
  assert.equal((await send('GET', `/UserItems/${g}/UserData`)).json().IsFavorite, true);
  assert.equal((await send('DELETE', `/UserFavoriteItems/${g}`)).json().IsFavorite, false);
  assert.equal((await send('POST', `/Users/${toGuid('user', viewer.id)}/FavoriteItems/${g}`)).json().IsFavorite, true);
  assert.equal((await send('DELETE', `/Users/${toGuid('user', viewer.id)}/FavoriteItems/${g}`)).json().IsFavorite, false);
});

test('hidden item → 404', async () => {
  assert.equal((await send('POST', `/UserPlayedItems/${hg}`)).statusCode, 404);
  assert.equal((await send('POST', `/UserFavoriteItems/${hg}`)).statusCode, 404);
  assert.equal((await send('GET', `/UserItems/${hg}/UserData`)).statusCode, 404);
  assert.equal((await send('POST', '/UserPlayedItems/zzz')).statusCode, 404);
  // A progress report for a hidden item saves nothing.
  assert.equal((await send('POST', '/Sessions/Playing/Progress', { ItemId: hg, PlaySessionId: 'x', PositionTicks: 600_000_000 })).statusCode, 204);
  assert.equal(pos(hidden), undefined);
});

test('progress translates the reported SubtitleStreamIndex from a Jellyfin position; null leaves it, -1 turns it off', async () => {
  const pi = (await send('POST', `/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const sid = pi.PlaySessionId;
  const p = pi.MediaSources[0].MediaStreams.findIndex((s: any) => s.Type === 'Subtitle');
  assert.ok(p > 0);
  const report = (extra: object) => send('POST', '/Sessions/Playing/Progress', { ItemId: g, PlaySessionId: sid, PositionTicks: 1_000_000, ...extra });
  assert.equal((await report({ SubtitleStreamIndex: p })).statusCode, 204);
  assert.equal(getSession(sid)!.details!.subtitle?.action, 'external');
  assert.equal((await report({ SubtitleStreamIndex: null })).statusCode, 204);
  assert.equal(getSession(sid)!.details!.subtitle?.action, 'external');
  assert.equal((await report({ SubtitleStreamIndex: -1 })).statusCode, 204);
  assert.equal(getSession(sid)!.details!.subtitle ?? null, null);
});

test('the website reports with an empty PlaySessionId: the session stops and history has one row (G1, R2-8)', async () => {
  const before = db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, film)!.n;
  const pi = (await send('POST', `/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  for (const [u, extra] of [['/Sessions/Playing', {}], ['/Sessions/Playing/Progress', { PositionTicks: 30_000_000 }], ['/Sessions/Playing/Stopped', { PositionTicks: 40_000_000 }]] as const)
    assert.equal((await send('POST', u, { ItemId: g, PlaySessionId: '', ...extra })).statusCode, 204);
  assert.equal(getSession(pi.PlaySessionId), undefined);
  assert.equal(db.get<{ n: number }>('SELECT COUNT(*) n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, film)!.n, before + 1);
});

test('an empty PlaySessionId with a subtitle position: the device session gets the translated index', async () => {
  const pi = (await send('POST', `/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  const p = pi.MediaSources[0].MediaStreams.findIndex((x: any) => x.Type === 'Subtitle');
  assert.equal((await send('POST', '/Sessions/Playing/Progress', { ItemId: g, PlaySessionId: '', PositionTicks: 10_000_000, SubtitleStreamIndex: p })).statusCode, 204);
  assert.equal(getSession(pi.PlaySessionId)!.details!.subtitle?.action, 'external');
});

test("a report for another item never touches this device's session", async () => {
  const pi = (await send('POST', `/Items/${g}/PlaybackInfo`, { DeviceProfile: directProfile })).json();
  await send('POST', '/Sessions/Playing/Stopped', { ItemId: toGuid('item', otherFilm), PlaySessionId: '' });
  assert.ok(getSession(pi.PlaySessionId));
});
