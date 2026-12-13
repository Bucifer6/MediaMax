// Metadata changes reach the music feature map as reloads of just the tracks under the album or artist that changed,
// and only when a field the map reads changed (genres, year, title, occasion). An artwork retry and a movie library's
// enrichLibrary (after every movie, show, DVR or watcher scan) leave the map alone. Before, each of them made the whole
// map stale, and the next Your DJ or radio request rebuilt it inside the request (seconds on a big library, the whole
// server blocked: the owner's 6 s "server blocked" on POST /dj/session). Deezer and TMDB are local mocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let tmdbSearches = 0;
const mockServer = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  res.setHeader('content-type', 'application/json');
  const send = (body: unknown) => res.end(JSON.stringify(body));
  // TMDB: no match for any title.
  if (url.pathname.startsWith('/3/search/')) {
    tmdbSearches++;
    return send({ results: [] });
  }
  // Deezer: an artist photo, an album with genres (Iowa) and one with a cover only (Vol 3).
  if (url.pathname === '/search/artist') {
    const hit = url.searchParams.get('q') === 'Slipknot';
    return send({ data: hit ? [{ id: 117, name: 'Slipknot', nb_fan: 9000, picture_xl: 'https://e-cdns-images.dzcdn.net/images/artist/slip/1000x1000-000000-80-0-0.jpg', md5_image: 'slip' }] : [] });
  }
  if (url.pathname === '/search/album') {
    const q = url.searchParams.get('q') ?? '';
    if (/album:"Iowa"/.test(q)) return send({ data: [{ id: 55, title: 'Iowa', artist: { name: 'Slipknot' } }] });
    if (/album:"Vol 3"/.test(q)) return send({ data: [{ id: 56, title: 'Vol 3', artist: { name: 'Slipknot' } }] });
    return send({ data: [] });
  }
  if (url.pathname === '/album/55') {
    return send({ id: 55, title: 'Iowa', cover_xl: 'https://e-cdns-images.dzcdn.net/images/cover/iowa/1000x1000.jpg', md5_image: 'iowa', genres: { data: [{ id: 152, name: 'Metal' }] }, tracks: { data: [] } });
  }
  if (url.pathname === '/album/56') {
    return send({ id: 56, title: 'Vol 3', cover_xl: 'https://e-cdns-images.dzcdn.net/images/cover/vol3/1000x1000.jpg', md5_image: 'vol3', genres: { data: [] }, tracks: { data: [] } });
  }
  send(url.pathname.startsWith('/search/') ? { data: [] } : { error: { code: 800, message: 'no data' } });
});
await new Promise<void>((r) => mockServer.listen(0, '127.0.0.1', () => r()));
const base = `http://127.0.0.1:${(mockServer.address() as AddressInfo).port}`;
process.env.MEDIAMAX_TMDB_API_BASE = `${base}/3`;
process.env.MEDIAMAX_TMDB_IMAGE_BASE = 'http://127.0.0.1:9/t/p/';

const { db } = await import('../src/db.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const { updateMetadataSettings } = await import('../src/services/metadata/config.ts');
const { enrichLibrary, refreshItem, retryMissingMusicArt } = await import('../src/services/metadata/index.ts');
const { getFeatureMap, invalidate } = await import('../src/services/music/featureMap.ts');
setProviderHttpOptions('deezer', { base, minIntervalMs: 0, holdMs: 10 });
updateMetadataSettings({ providers: { musicbrainz: { enabled: false } } as never });
updateSettings({ tmdbApiKey: 'test-key' });
test.after(() => {
  setProviderHttpOptions('deezer', null);
  mockServer.close();
});

const FETCHED = '2026-11-01T00:00:00.000Z';
const DAY = 24 * 3600_000;
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('fh-music', 'Music', 'music', '[]', 1, '2026-01-01')");
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('fh-movies', 'Movies', 'movies', '[]', 1, '2026-01-01')");
function add(id: string, type: 'artist' | 'album' | 'track' | 'movie', title: string, o: { lib?: string; parent?: string; grandparent?: string; genres?: string[]; poster?: string; fetched?: string | null } = {}) {
  db.run(`INSERT INTO items (id, library_id, type, title, sort_title, path, parent_id, grandparent_id, genres, poster, added_at, updated_at, providers_fetched_at, metadata_fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-01-01', '2026-01-01', ?, ?)`, id, o.lib ?? 'fh-music', type, title, title,
  type === 'artist' ? `artist:${title.toLowerCase()}` : `/${id}`, o.parent ?? null, o.grandparent ?? null, JSON.stringify(o.genres ?? []), o.poster ?? null,
  o.fetched === undefined ? FETCHED : o.fetched, type === 'movie' ? null : FETCHED);
  if (type === 'track') db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${id}-m`, id, `/m/${id}.mp3`, 'mp3', 1000, 1, 1);
}
add('fh-slip', 'artist', 'Slipknot');
add('fh-iowa', 'album', 'Iowa', { parent: 'fh-slip', poster: 'has-a-cover' });
add('fh-vol3', 'album', 'Vol 3', { parent: 'fh-slip' });
add('fh-other', 'album', 'Other', { parent: 'fh-slip', genres: ['Rock'], poster: 'has-a-cover' });
for (const t of ['fh-iowa-1', 'fh-iowa-2']) add(t, 'track', t, { parent: 'fh-iowa', grandparent: 'fh-slip' });
add('fh-vol3-1', 'track', 'fh-vol3-1', { parent: 'fh-vol3', grandparent: 'fh-slip' });
// Enough tracks elsewhere that reloading one album's stays a partial reload (under 5 % of the map).
for (let i = 0; i < 80; i++) add(`fh-f-${i}`, 'track', `fh-f-${i}`, { parent: 'fh-other', grandparent: 'fh-slip' });
const poster = (id: string) => db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', id)!.poster;
const genres = (id: string) => JSON.parse(db.get<{ genres: string }>('SELECT genres FROM items WHERE id = ?', id)!.genres);

test('an artwork-only retry (an artist photo, an album cover) leaves the feature map as it is', async () => {
  const m0 = getFeatureMap();
  const v0 = m0.version;
  assert.equal(await retryMissingMusicArt(undefined, Date.parse(FETCHED) + 2 * DAY), 2);
  assert.ok(poster('fh-slip'), 'the artist got its photo');
  assert.ok(poster('fh-vol3'), 'the album got its cover');
  assert.equal(getFeatureMap(), m0, 'no rebuild');
  assert.equal(m0.version, v0, 'nothing reloaded');
});

test('refreshing an album whose genres arrive reloads just its tracks, in place', async () => {
  const m0 = getFeatureMap();
  const v0 = m0.version;
  const untouched = m0.byId('fh-f-1');
  assert.equal(m0.byId('fh-iowa-1')!.family, null, 'no genres yet');
  await refreshItem('fh-iowa');
  assert.deepEqual(genres('fh-iowa'), ['Metal']);
  const m1 = getFeatureMap();
  assert.equal(m1, m0, 'no rebuild');
  assert.equal(m1.version, v0 + 1);
  assert.equal(m1.byId('fh-iowa-1')!.family, 'Metal');
  assert.equal(m1.byId('fh-iowa-2')!.family, 'Metal');
  assert.equal(m1.byId('fh-f-1'), untouched, 'tracks of other albums are not reloaded');
  // A second refresh that changes nothing the map reads reloads nothing.
  await refreshItem('fh-iowa');
  assert.equal(getFeatureMap().version, v0 + 1);
});

test('enriching a movie library (after any movie, show, DVR or watcher scan) leaves the music map alone', async () => {
  add('fh-film', 'movie', 'A Film Nobody Knows', { lib: 'fh-movies', fetched: null });
  const m0 = getFeatureMap();
  const v0 = m0.version;
  const before = tmdbSearches;
  await enrichLibrary('fh-movies');
  assert.ok(tmdbSearches > before, 'the movie was looked up');
  assert.equal(getFeatureMap(), m0, 'no rebuild');
  assert.equal(m0.version, v0);
});

test('enriching a music library reloads the tracks of the albums that changed, and nothing else', async () => {
  add('fh-new', 'album', 'Iowa', { parent: 'fh-slip', fetched: null });
  add('fh-nothing', 'album', 'Nothing Known', { parent: 'fh-slip', fetched: null });
  add('fh-new-1', 'track', 'fh-new-1', { parent: 'fh-new', grandparent: 'fh-slip' });
  add('fh-nothing-1', 'track', 'fh-nothing-1', { parent: 'fh-nothing', grandparent: 'fh-slip' });
  invalidate(['fh-new-1', 'fh-nothing-1']); // as the scanner does for new tracks
  const m0 = getFeatureMap();
  const v0 = m0.version;
  const plain = m0.byId('fh-nothing-1');
  await enrichLibrary('fh-music');
  assert.deepEqual(genres('fh-new'), ['Metal']);
  assert.deepEqual(genres('fh-nothing'), []);
  const m1 = getFeatureMap();
  assert.equal(m1, m0, 'no rebuild');
  assert.equal(m1.version, v0 + 1);
  assert.equal(m1.byId('fh-new-1')!.family, 'Metal');
  assert.equal(m1.byId('fh-nothing-1'), plain, 'an album that got nothing is not reloaded');
});
