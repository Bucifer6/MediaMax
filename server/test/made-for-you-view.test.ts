// Made for you in the apps: the Home row and GET /music/made-for-you — the listener's own generated playlists in the
// spec order, the New releases summary, and which mixes are still locked for want of listening.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HomeResponse, MadeForYouResponse } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { getBranding, updateBranding } = await import('../src/services/branding.ts');
const { listContainers } = await import('../src/services/items.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { publishGenerated } = await import('../src/services/music/publish.ts');
const { rebuildLiked } = await import('../src/services/music/liked.ts');
const { buildApp } = await import('../src/app.ts');

const DAY = 86400000;
const iso = (ms: number) => new Date(ms).toISOString();
const OLD = iso(Date.now() - 400 * DAY);
const LIB = 'mfv-lib';
const MOV = 'mfv-mov';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', MOV, 'Movies', 'movies', '[]', OLD);

function track(id: string, artist: string) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) {
    db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: `Artist ${artist}`, sort_title: artist, added_at: OLD, updated_at: OLD });
    db.insert('items', { id: `${artist}-al`, library_id: LIB, type: 'album', title: `${artist} album`, sort_title: artist, parent_id: artist, genres: '["Rock"]', added_at: OLD, updated_at: OLD });
  }
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: `${artist}-al`, grandparent_id: artist, genres: '["Rock"]', duration_ms: 180000, added_at: OLD, updated_at: OLD });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
}
for (let a = 0; a < 5; a++) for (let t = 0; t < 6; t++) track(`mfv-a${a}-t${t}`, `mfv-a${a}`);
db.insert('items', { id: 'mfv-movie', library_id: MOV, type: 'movie', title: 'A movie', sort_title: 'a movie', added_at: OLD, updated_at: OLD });
refreshFeatureMap();

const app = await buildApp();
const tokenFor = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `mfv-${id}`, deviceName: 'test', platform: 'web' }).token}` });
let n = 0;
const newUser = (extra: Record<string, unknown> = {}) => createUser({ username: `mfv-u${n++}`, password: 'pass1234', ...extra });
const tracks = (a: number) => Array.from({ length: 6 }, (_, t) => `mfv-a${a}-t${t}`);
/** `times` qualifying plays of `item`, `ageDays` ago. */
function play(u: string, item: string, ageDays: number, times = 1, durationMs: number | null = 180000) {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: u, item_id: item, started_at: iso(Date.now() - ageDays * DAY - i * 60000), duration_ms: durationMs, source: null });
}
async function madeForYou(userId: string): Promise<MadeForYouResponse> {
  const res = await app.inject({ method: 'GET', url: '/api/v1/music/made-for-you', headers: tokenFor(userId) });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}
async function homeRow(userId: string) {
  const res = await app.inject({ method: 'GET', url: '/api/v1/home', headers: tokenFor(userId) });
  assert.equal(res.statusCode, 200, res.body);
  return (res.json() as HomeResponse).rows.find((r) => r.type === 'madeforyou');
}
/** Every made-for-you kind for `u`, published out of order, plus Liked Songs. */
function publishAll(u: string) {
  publishGenerated(u, 'new-releases-songs', tracks(3), {});
  publishGenerated(u, 'new-on-server', tracks(4), {});
  publishGenerated(u, 'on-repeat', tracks(3), {});
  publishGenerated(u, 'daily-mix-2', tracks(1), {});
  publishGenerated(u, 'discover-weekly', tracks(2), {});
  publishGenerated(u, 'daily-mix-1', tracks(0), {});
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', u, 'mfv-a0-t0', OLD);
  rebuildLiked(u);
}
const ORDER = ['liked', 'daily-mix-1', 'daily-mix-2', 'discover-weekly', 'on-repeat', 'new-on-server', 'new-releases-songs'];

test('the built-in Made for you row is on by default, right after Continue Watching', () => {
  const rows = getBranding().homeRows;
  const i = rows.findIndex((r) => r.type === 'madeforyou');
  assert.ok(i > 0, 'there is a madeforyou row');
  assert.equal(rows[i - 1].type, 'continue');
  assert.deepEqual({ ...rows[i] }, { id: 'madeforyou', type: 'madeforyou', enabled: true, title: '', limit: 20 });
});

test('a new listener gets no playlists and every mix locked, on Home and from the endpoint', async () => {
  const u = await newUser();
  const r = await madeForYou(u.id);
  assert.deepEqual(r, { playlists: [], newReleases: null, locked: ['dailyMix', 'discoverWeekly', 'onRepeat'] });
  const row = await homeRow(u.id);
  assert.ok(row, 'the row shows (with the explainer) even without playlists');
  assert.equal(row.titleKey, 'home.row.madeForYou');
  assert.equal(row.title, 'Made for you');
  assert.deepEqual(row.items, []);
  assert.deepEqual(row.locked, ['dailyMix', 'discoverWeekly', 'onRepeat']);
  assert.equal(row.newReleases, null);
});

test('locked follows the generators\' thresholds', async () => {
  // 10 plays in 30 days of one artist: On Repeat unlocks; Daily Mix (3 artists × 3 plays) and Discover (20 plays) don't.
  const a = await newUser();
  play(a.id, 'mfv-a0-t0', 2, 10);
  assert.deepEqual((await madeForYou(a.id)).locked, ['dailyMix', 'discoverWeekly']);

  // 9 recent plays + 1 older than 30 days: On Repeat stays locked. Short plays (< 30 s) don't count.
  const b = await newUser();
  play(b.id, 'mfv-a0-t0', 2, 9);
  play(b.id, 'mfv-a0-t1', 40, 1);
  play(b.id, 'mfv-a0-t2', 1, 5, 10000);
  assert.deepEqual((await madeForYou(b.id)).locked, ['dailyMix', 'discoverWeekly', 'onRepeat']);

  // 3 artists × 3 plays in 90 days (older than 30): Daily Mix unlocks; 9 plays is not enough for Discover Weekly.
  const c = await newUser();
  for (let x = 0; x < 3; x++) play(c.id, `mfv-a${x}-t0`, 45, 3);
  assert.deepEqual((await madeForYou(c.id)).locked, ['discoverWeekly', 'onRepeat']);

  // 20 plays in 90 days unlocks Discover Weekly; plays older than 90 days count for nothing.
  const d = await newUser();
  play(d.id, 'mfv-a0-t0', 60, 20);
  play(d.id, 'mfv-a1-t0', 120, 30);
  play(d.id, 'mfv-a2-t0', 120, 30);
  assert.deepEqual((await madeForYou(d.id)).locked, ['dailyMix', 'onRepeat']);

  // A kind with a stored playlist is never locked, whatever the listening says now.
  const e = await newUser();
  publishGenerated(e.id, 'on-repeat', tracks(0), {});
  publishGenerated(e.id, 'daily-mix-3', tracks(1), {});
  assert.deepEqual((await madeForYou(e.id)).locked, ['discoverWeekly']);
});

test('playlists come in the spec order: Liked Songs, Daily Mixes, Discover Weekly, On Repeat, Newly added, New releases', async () => {
  const u = await newUser();
  publishAll(u.id);
  const r = await madeForYou(u.id);
  assert.deepEqual(r.playlists.map((p) => p.generated), ORDER);
  assert.deepEqual(r.locked, []);
  assert.equal(r.playlists[1].titleKey, 'music.made.dailyMix');
  assert.deepEqual(r.playlists[1].titleVars, { n: '1' });
  const row = await homeRow(u.id);
  assert.deepEqual(row!.items.map((p) => p.generated), ORDER);
  assert.deepEqual(row!.locked, []);
  // The Playlists page's Made for you section (Liked Songs lives in "Your playlists") uses the same order.
  assert.deepEqual(listContainers(u, 'playlist', 'made').map((p) => p.generated), ORDER.slice(1));
});

test('a full account: New releases and the Christmas Mix stay within the Home row\'s 20, before the genre mixes and charts', async () => {
  const u = await newUser();
  publishAll(u.id);
  publishGenerated(u.id, 'daily-mix-3', tracks(2), {});
  publishGenerated(u.id, 'daily-mix-4', tracks(4), {});
  const genres = ['rock', 'pop', 'jazz', 'latin', 'hip-hop', 'electronic', 'country', 'classical'];
  // Published before the Christmas Mix and in reverse, so only the order rule can put them where they are.
  for (let g = genres.length - 1; g >= 0; g--) publishGenerated(u.id, `genre-${genres[g]}`, tracks(g % 5), { order: g + 1 });
  const charts = ['us', 'gb', 'ro', 'world'];
  for (let c = charts.length - 1; c >= 0; c--) publishGenerated(u.id, `chart-${charts[c]}`, tracks(c), { order: c + 1 });
  publishGenerated(u.id, 'christmas-mix', tracks(1), {});
  const expected = ['liked', 'daily-mix-1', 'daily-mix-2', 'daily-mix-3', 'daily-mix-4', 'discover-weekly', 'on-repeat', 'new-on-server',
    'new-releases-songs', 'christmas-mix', ...genres.map((g) => `genre-${g}`), ...charts.map((c) => `chart-${c}`)];
  assert.equal(expected.length, 22);
  assert.deepEqual((await madeForYou(u.id)).playlists.map((p) => p.generated), expected, 'the full list, in order');
  const row = await homeRow(u.id);
  const shown = row!.items.map((p) => p.generated);
  assert.equal(shown.length, 20, 'the Home row keeps its limit of 20');
  assert.deepEqual(shown, expected.slice(0, 20));
  assert.ok(shown.includes('new-releases-songs') && shown.includes('christmas-mix'), shown.join(','));
});

test('an empty New releases or Newly added list leaves no playlist to show', async () => {
  const u = await newUser();
  publishAll(u.id);
  publishGenerated(u.id, 'new-releases-songs', [], {});
  publishGenerated(u.id, 'new-on-server', [], {});
  const r = await madeForYou(u.id);
  assert.deepEqual(r.playlists.map((p) => p.generated), ['liked', 'daily-mix-1', 'daily-mix-2', 'discover-weekly', 'on-repeat']);
  assert.deepEqual((await homeRow(u.id))!.items.map((p) => p.generated), ['liked', 'daily-mix-1', 'daily-mix-2', 'discover-weekly', 'on-repeat']);
});

test('only the listener\'s own generated playlists, never someone else\'s — admins included', async () => {
  const owner = await newUser();
  publishAll(owner.id);
  const other = await newUser();
  const admin = await newUser({ isAdmin: true });
  publishGenerated(admin.id, 'on-repeat', tracks(2), {});
  for (const u of [other, admin]) {
    const r = await madeForYou(u.id);
    assert.ok(r.playlists.every((p) => p.mine), 'only own playlists');
    const row = await homeRow(u.id);
    assert.ok(row!.items.every((p) => p.mine));
  }
  assert.deepEqual((await madeForYou(admin.id)).playlists.map((p) => p.generated), ['on-repeat']);
  assert.deepEqual((await madeForYou(other.id)).playlists, []);
});

test('New releases: a summary of the listener\'s own stored list, null when there is none', async () => {
  const u = await newUser();
  const other = await newUser();
  const updatedAt = iso(Date.now() - DAY);
  const list = [1, 2, 3].map((x) => ({ mbid: `mb-${x}`, title: `Release ${x}`, artist: 'A', artistId: 'mfv-a0', type: 'album', date: iso(Date.now() - 3 * DAY).slice(0, 10), coverUrl: null }));
  db.run('INSERT INTO music_new_releases (user_id, data, updated_at) VALUES (?, ?, ?)', u.id, JSON.stringify(list), updatedAt);
  assert.deepEqual((await madeForYou(u.id)).newReleases, { count: 3, updatedAt });
  assert.deepEqual((await homeRow(u.id))!.newReleases, { count: 3, updatedAt });
  assert.equal((await madeForYou(other.id)).newReleases, null);
  // An empty list (nothing new this week) is no card either.
  db.run('INSERT INTO music_new_releases (user_id, data, updated_at) VALUES (?, ?, ?)', other.id, '[]', updatedAt);
  assert.equal((await madeForYou(other.id)).newReleases, null);
});

test('no music access: no row and an empty answer', async () => {
  const u = await newUser({ libraryIds: [MOV] });
  publishGenerated(u.id, 'on-repeat', tracks(0), {});
  assert.equal(await homeRow(u.id), undefined);
  assert.deepEqual(await madeForYou(u.id), { playlists: [], newReleases: null, locked: [] });
});

test('the row respects its limit and can be turned off by the admin', async () => {
  const u = await newUser();
  publishAll(u.id);
  const rows = getBranding().homeRows;
  try {
    updateBranding({ homeRows: rows.map((r) => (r.type === 'madeforyou' ? { ...r, limit: 3 } : r)) });
    assert.deepEqual((await homeRow(u.id))!.items.map((p) => p.generated), ORDER.slice(0, 3));
    updateBranding({ homeRows: rows.map((r) => (r.type === 'madeforyou' ? { ...r, enabled: false } : r)) });
    assert.equal(await homeRow(u.id), undefined);
  } finally {
    updateBranding({ homeRows: rows });
  }
});

test('the endpoint needs a signed-in user', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/v1/music/made-for-you' });
  assert.equal(res.statusCode, 401);
});
