/** Jellyfin apps: /Audio/{id}/universal (the website, the official phone apps, Android Auto): one session per play, HEAD starts nothing. */
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { createUser, issueToken, updateUser, authenticate, deviceUrlToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { stopAllSessions, listSessions } = await import('../src/services/playback.ts');
const { _setParentalClock } = await import('../src/services/parental.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { parseUniversal } = await import('../src/services/jellyfin/audio.ts');
const { makeQuery } = await import('../src/routes/jellyfin/router.ts');
const { makeMusicFiles } = await import('./fixtures/jellyfin/musicFiles.ts');

const app = await buildApp();
after(async () => { stopAllSessions(); await app.close(); });
afterEach(() => stopAllSessions());

const here = path.dirname(fileURLToPath(import.meta.url));
const atv = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/jellyfin/androidtv-sdr-profile.json'), 'utf8'));

const f = await makeMusicFiles('ju');
const admin = await createUser({ username: 'ju-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'ju-user', password: 'pass1234', libraryIds: [f.lib] } as any);
const tok = issueToken(viewer.id, { deviceId: 'ju-web', deviceName: 'Browser', platform: 'web' }).token;
const tok2 = issueToken(viewer.id, { deviceId: 'ju-tv', deviceName: 'TV', platform: 'androidtv' }).token;
const uid = G(viewer.id);
function G(id: string) { return toGuid('item', id); }

const WEB = 'opus,webm|opus,mp3,aac,m4a|aac,m4b|aac,flac,webma,webm|webma,wav,ogg';
const uni = (id: string, extra = '', t = tok, ps = '1734567890123') =>
  `/jellyfin/Audio/${G(id)}/universal?UserId=${uid}&DeviceId=ju-web&MaxStreamingBitrate=140000000&Container=${encodeURIComponent(WEB)}&TranscodingContainer=mp4&TranscodingProtocol=hls&AudioCodec=aac&ApiKey=${t}&PlaySessionId=${ps}&StartTimeTicks=0&EnableRedirection=true&EnableRemoteMedia=false${extra}`;
const uniMp3Only = (id: string) => uni(id).replace(`Container=${encodeURIComponent(WEB)}`, 'Container=mp3');
const live = (id: string) => listSessions().filter((s) => s.itemId === id);
const history = (id: string) => db.get<{ n: number }>('SELECT COUNT(*) AS n FROM play_history WHERE user_id = ? AND item_id = ?', viewer.id, id)!.n;
const post = (url: string, body: object, t = tok) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': t, 'content-type': 'application/json' }, payload: JSON.stringify(body) });

test('parseUniversal: containers, codecs, limits', () => {
  const u = parseUniversal(makeQuery(`Container=${encodeURIComponent('MP3,aac|AAC,bad name,flac|x y')}&MaxStreamingBitrate=140000000&StartTimeTicks=20000000&PlaySessionId=${'9'.repeat(65)}`));
  assert.deepEqual(u.entries.map((e) => e.containers[0]), ['mp3', 'aac']);
  assert.equal(u.maxBitrateKbps, 140000); assert.equal(u.startMs, 2000); assert.equal(u.clientSession, '');
  assert.equal(parseUniversal(makeQuery(`Container=${'x,'.repeat(500)}`)).entries.length, 50);
});
test('HEAD tells the type and starts nothing (G6)', async () => {
  const flac = f.track('First');
  const n = history(flac);
  const h = await app.inject({ method: 'HEAD', url: uni(flac) });
  assert.equal(h.statusCode, 200); assert.match(h.headers['content-type'] as string, /^audio\/flac/);
  const t = await app.inject({ method: 'HEAD', url: uniMp3Only(flac) });
  assert.equal(t.statusCode, 200); assert.match(t.headers['content-type'] as string, /^application\/x-mpegurl/i);
  assert.equal(history(flac), n); assert.equal(live(flac).length, 0);
});
test('HEAD + GET + Range GETs are one session; the website reports with its counter close it with one history row (Review Focus 1)', async () => {
  const id = f.track('First');
  const n = history(id);
  await app.inject({ method: 'HEAD', url: uni(id) });
  assert.equal((await app.inject({ url: uni(id) })).statusCode, 200);
  assert.equal((await app.inject({ url: uni(id), headers: { range: 'bytes=0-99' } })).statusCode, 206);
  assert.equal((await app.inject({ url: uni(id), headers: { range: 'bytes=100-' } })).statusCode, 206);
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
  for (const [u, t] of [['/Sessions/Playing', 0], ['/Sessions/Playing/Progress', 15_000_000], ['/Sessions/Playing/Stopped', 29_000_000]] as const)
    assert.equal((await post(u, { ItemId: G(id), PlaySessionId: '1734567890123', PositionTicks: t })).statusCode, 204);
  assert.equal(live(id).length, 0); assert.equal(history(id), n + 1);
  assert.equal(db.get<any>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, id).play_count, 1);
});
test('transcode: 302 to the session master playlist, relative to the base', async () => {
  const id = f.track('First');
  const r = await app.inject({ url: uniMp3Only(id) });
  assert.equal(r.statusCode, 302);
  const loc = r.headers.location as string;
  assert.match(loc, new RegExp(`^\\.\\./\\.\\./videos/${G(id)}/hls/[^/]+/master\\.m3u8\\?ApiKey=[^&]+&PlaySessionId=[^&]+$`));
  const m3u8 = await app.inject({ url: new URL(loc, `http://x/jellyfin/Audio/${G(id)}/universal`).pathname + loc.slice(loc.indexOf('?')) });
  assert.equal(m3u8.statusCode, 200); assert.match(m3u8.body, /^#EXTM3U/);
  const sid = (l: string) => l.match(/\/hls\/([^/]+)\//)![1];
  assert.equal(sid((await app.inject({ url: uniMp3Only(id) })).headers.location as string), sid(loc)); // the same play, the same session
});
test('a GET and a Range GET that arrive together are still one session and one history row', async () => {
  const id = f.track('Third');
  const n = history(id);
  await Promise.all([app.inject({ url: uni(id, '', tok, '77') }), app.inject({ url: uni(id, '', tok, '77'), headers: { range: 'bytes=0-99' } })]);
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
});
test('Android Auto: no PlaySessionId, a GET and two Range GETs are one history row', async () => {
  const id = f.track('Second');
  const n = history(id);
  const url = uni(id).replace(/&PlaySessionId=[^&]*/, '');
  await app.inject({ url });
  await app.inject({ url, headers: { range: 'bytes=0-99' } });
  await app.inject({ url, headers: { range: 'bytes=100-' } });
  assert.equal(live(id).length, 1); assert.equal(history(id), n + 1);
});
test('the next song on the device ends the previous one; a new counter is a new play', async () => {
  const a = f.track('First'), b = f.track('Second');
  await app.inject({ url: uni(a, '', tok, '1') });
  await app.inject({ url: uni(b, '', tok, '2') });
  assert.equal(live(a).length, 0); assert.equal(live(b).length, 1);
  const n = history(b);
  await app.inject({ url: uni(b, '', tok, '3') });
  assert.equal(history(b), n + 1);
});
test('Vibe rules: hidden 404, schedule 403, stream limit 429, remote 403, no transcode permission plays the file, media tokens refused', async () => {
  for (const method of ['HEAD', 'GET'] as const) assert.equal((await app.inject({ method, url: uni(f.hidden) })).statusCode, 404, method);
  const n = history(f.track('Fourth'));
  _setParentalClock(() => new Date('2026-01-05T10:00:00')); // a Monday, local time, outside 08:00-09:00
  await updateUser(viewer.id, { viewingSchedule: [{ days: [1], start: '08:00', end: '09:00' }] } as any, admin.id);
  try {
    for (const method of ['HEAD', 'GET'] as const) assert.equal((await app.inject({ method, url: uni(f.track('Fourth')) })).statusCode, 403, method);
    assert.equal(history(f.track('Fourth')), n);
  } finally { _setParentalClock(null); await updateUser(viewer.id, { viewingSchedule: [] } as any, admin.id); }
  await updateUser(viewer.id, { maxStreams: 1 } as any, admin.id);
  try {
    await post(`/Items/${G(f.track('Second'))}/PlaybackInfo`, { DeviceProfile: atv }, tok2); // another device of the viewer
    assert.equal((await app.inject({ url: uni(f.track('First')) })).statusCode, 429);
  } finally { await updateUser(viewer.id, { maxStreams: null } as any, admin.id); stopAllSessions(); }
  await updateUser(viewer.id, { allowRemote: false } as any, admin.id);
  try {
    for (const method of ['HEAD', 'GET'] as const)
      assert.equal((await app.inject({ method, url: uni(f.track('First')), remoteAddress: '203.0.113.5' })).statusCode, 403, method); // remote_not_allowed
  } finally { await updateUser(viewer.id, { allowRemote: true } as any, admin.id); }
  await updateUser(viewer.id, { allowTranscode: false } as any, admin.id);
  try {
    const h = await app.inject({ method: 'HEAD', url: uniMp3Only(f.track('First')) });
    assert.match(h.headers['content-type'] as string, /^audio\/flac/);
    assert.equal((await app.inject({ url: uniMp3Only(f.track('First')) })).statusCode, 200);
  } finally { await updateUser(viewer.id, { allowTranscode: true } as any, admin.id); }
  const media = deviceUrlToken(authenticate(tok)!.deviceRowId); // mmd_…
  assert.match(media, /^mmd_/);
  for (const method of ['HEAD', 'GET'] as const)
    assert.equal((await app.inject({ method, url: uni(f.track('First'), '', encodeURIComponent(media)) })).statusCode, 401, method);
});
test('odd query values: no Container, a huge list, a long PlaySessionId — never a 500', async () => {
  for (const extra of ['&Container=', `&Container=${'x,'.repeat(500)}`, `&PlaySessionId=${'9'.repeat(200)}`])
    assert.ok((await app.inject({ url: uni(f.track('Second'), extra) })).statusCode < 500, extra);
});
