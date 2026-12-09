// Artists and albums without a picture are asked again for artwork: a library fetched before a source existed (Deezer's
// artist photos came in 0.9.18) fills in by itself. An album-artist tag naming several artists borrows the first one's
// picture from the library until a picture of its own turns up. Deezer is a local mock; MusicBrainz is turned off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let searches: string[] = [];
const photo = (hash: string) => ({ picture_xl: `https://e-cdns-images.dzcdn.net/images/artist/${hash}/1000x1000-000000-80-0-0.jpg`, md5_image: hash });
const known: Record<string, { id: number; name: string; nb_fan: number; picture_xl: string; md5_image: string }> = {
  'slipknot': { id: 117, name: 'Slipknot', nb_fan: 9000, ...photo('slip') },
  'j balvin': { id: 4860761, name: 'J Balvin', nb_fan: 8000, ...photo('balvin') },
  'foo': { id: 7, name: 'Foo', nb_fan: 1, ...photo('foo') },
};
const deezerMock = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  res.setHeader('content-type', 'application/json');
  const send = (body: unknown) => res.end(JSON.stringify(body));
  if (url.pathname === '/search/artist') {
    const q = url.searchParams.get('q') ?? '';
    searches.push(q);
    const hit = known[q.toLowerCase()];
    return send({ data: hit ? [hit] : [] });
  }
  if (url.pathname === '/search/album' && /album:"Iowa"/.test(url.searchParams.get('q') ?? '')) {
    return send({ data: [{ id: 55, title: 'Iowa', artist: { name: 'Slipknot' } }] });
  }
  if (url.pathname === '/album/55') {
    return send({ id: 55, title: 'Iowa', cover_xl: 'https://e-cdns-images.dzcdn.net/images/cover/iowa/1000x1000.jpg', md5_image: 'iowa', genres: { data: [] }, tracks: { data: [] } });
  }
  send(url.pathname.startsWith('/search/') ? { data: [] } : { error: { code: 800, message: 'no data' } });
});
await new Promise<void>((r) => deezerMock.listen(0, '127.0.0.1', () => r()));

const { db } = await import('../src/db.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const { updateMetadataSettings } = await import('../src/services/metadata/config.ts');
const { applyBuiltinProviders } = await import('../src/services/metadata/builtin.ts');
const { retryMissingMusicArt, musicArtRetryLimits } = await import('../src/services/metadata/index.ts');
setProviderHttpOptions('deezer', { base: `http://127.0.0.1:${(deezerMock.address() as AddressInfo).port}`, minIntervalMs: 0 });
updateMetadataSettings({ providers: { musicbrainz: { enabled: false } } as never });
test.after(() => {
  setProviderHttpOptions('deezer', null);
  deezerMock.close();
});

const FETCHED = '2026-11-28T00:00:00.000Z';
const t0 = Date.parse(FETCHED);
const DAY = 24 * 3600_000;
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ma', 'Music', 'music', '[]', 1, '2026-01-01')");
function add(id: string, type: 'artist' | 'album', title: string, o: Partial<{ locked: boolean; lib: string; parent: string; fetched: string; extra: object }> = {}) {
  db.run(`INSERT INTO items (id, library_id, type, title, sort_title, path, parent_id, added_at, updated_at, providers_fetched_at, locked_fields, extra)
    VALUES (?, ?, ?, ?, ?, ?, ?, '2026-01-01', '2026-01-01', ?, ?, ?)`, id, o.lib ?? 'ma', type, title, title,
  type === 'artist' ? `artist:${title.toLowerCase()}` : `album:${id}`, o.parent ?? null, o.fetched ?? FETCHED, o.locked ? '["poster"]' : '[]', JSON.stringify(o.extra ?? {}));
}
const row = (id: string) => db.get<{ poster: string | null; external_ids: string; extra: string; provider_meta: string; providers_fetched_at: string }>('SELECT * FROM items WHERE id = ?', id)!;
const posterUrl = (id: string) => db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', row(id).poster)?.source;
const retries = (id: string) => JSON.parse(row(id).extra).artRetries;

test('an artist fetched before its photo source existed is asked again after a day, and gets the photo', async () => {
  add('slip', 'artist', 'Slipknot');
  assert.equal(await retryMissingMusicArt(undefined, t0 + 3600_000), 0, 'not due within a day');
  assert.equal(await retryMissingMusicArt(undefined, t0 + DAY + 3600_000), 1);
  assert.match(posterUrl('slip') ?? '', /\/slip\//);
  assert.equal(JSON.parse(row('slip').external_ids).deezerArtist, '117');
  assert.equal(retries('slip'), undefined, 'counter cleared once found');
});

test('a "nothing found" answer cached at the first fetch is not reused by the retry', async () => {
  add('late', 'artist', 'Late Bloomer', { fetched: new Date().toISOString() });
  await applyBuiltinProviders('late'); // Deezer has nothing yet: the empty answer is cached (a week by default)
  assert.equal(row('late').poster, null);
  known['late bloomer'] = { id: 8, name: 'Late Bloomer', nb_fan: 5, ...photo('late') };
  assert.equal(await retryMissingMusicArt(undefined, Date.now() + DAY + 60_000), 1);
  assert.match(posterUrl('late') ?? '', /\/late\//);
});

test("a tag naming several artists borrows the first one's library picture until it has its own", async () => {
  add('combo', 'artist', 'J Balvin; Bad Bunny');
  add('balvin', 'artist', 'J Balvin', { fetched: new Date().toISOString() });
  add('foobar', 'artist', 'Foo and Bar'); // "Foo" is on Deezer but not in this library: nothing borrowed
  await applyBuiltinProviders('balvin');
  assert.match(posterUrl('balvin') ?? '', /\/balvin\//);
  await applyBuiltinProviders('combo');
  await applyBuiltinProviders('foobar');
  assert.equal(row('combo').poster, row('balvin').poster, 'borrowed');
  assert.equal(JSON.parse(row('combo').provider_meta).borrowedPoster, true);
  assert.equal(JSON.parse(row('combo').external_ids).deezerArtist, undefined, "the first artist's id is not this artist's");
  assert.equal(row('foobar').poster, null);

  // A picture of its own turns up later: the retry still asks (borrowed counts as missing) and replaces it.
  known['j balvin; bad bunny'] = { id: 9, name: 'J Balvin; Bad Bunny', nb_fan: 1, ...photo('combo') };
  db.run("UPDATE items SET providers_fetched_at = ? WHERE id = 'combo'", FETCHED);
  await retryMissingMusicArt(undefined, Date.now() + 40 * DAY);
  assert.match(posterUrl('combo') ?? '', /\/combo\//);
  assert.equal(JSON.parse(row('combo').provider_meta).borrowedPoster, undefined);
  assert.equal(retries('combo'), undefined);
});

test('albums are asked too; the oldest tries go first, at most the per-run limit', async () => {
  db.run("UPDATE items SET poster = 'x' WHERE library_id = 'ma' AND COALESCE(poster, '') = ''"); // earlier tests' leftovers out of the way
  add('iowa', 'album', 'Iowa', { parent: 'slip', fetched: '2026-11-20T00:00:00.000Z' });
  add('newer', 'artist', 'Nobody Knows Us', { fetched: '2026-11-25T00:00:00.000Z' });
  add('newest', 'artist', 'Nobody Either', { fetched: '2026-11-26T00:00:00.000Z' });
  const saved = { ...musicArtRetryLimits };
  musicArtRetryLimits.perRun = 2;
  try {
    assert.equal(await retryMissingMusicArt(undefined, t0 + 10 * DAY), 2);
  } finally {
    Object.assign(musicArtRetryLimits, saved);
  }
  assert.match(posterUrl('iowa') ?? '', /\/iowa\//);
  assert.equal(retries('newer'), 1, 'tried and still without a picture');
  assert.equal(retries('newest'), undefined, 'left for the next run');
});

test('no picture anywhere: retried later and later; locked, NFO and non-fetching posters are left alone', async () => {
  db.run("UPDATE items SET poster = 'x' WHERE library_id = 'ma' AND COALESCE(poster, '') = ''");
  add('none', 'artist', 'Nobody At All');
  add('locked', 'artist', 'Slipknot Locked', { locked: true });
  add('nfo', 'artist', 'Slipknot NFO', { extra: { nfoFields: ['poster'] } });
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('ma2', 'Local only', 'music', '[]', 0, '2026-01-01')");
  add('local', 'artist', 'Slipknot', { lib: 'ma2' });
  searches = [];
  assert.equal(await retryMissingMusicArt(undefined, t0 + DAY + 3600_000), 2, 'the plain one and the NFO one (counted, not asked)');
  assert.deepEqual(searches, ['Nobody At All']);
  assert.equal(retries('none'), 1);
  assert.equal(retries('nfo'), 1);
  for (const id of ['none', 'locked', 'nfo', 'local']) assert.equal(row(id).poster, null, id);
  // The next try waits two days from this one.
  const t1 = Date.parse(row('none').providers_fetched_at);
  searches = [];
  await retryMissingMusicArt(undefined, t1 + DAY + 3600_000);
  assert.ok(!searches.includes('Nobody At All'), 'not yet');
  await retryMissingMusicArt(undefined, t1 + 2 * DAY + 3600_000);
  assert.ok(searches.includes('Nobody At All'));
});
