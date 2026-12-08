// Similar artists: ListenBrainz labs similar artists linked to the library, stored as normalised scores (both
// directions), refreshed weekly or when an artist's MusicBrainz id changes, and the affinity the picker reads.
// Every external service is a local mock; no real network calls.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { refreshArtistSimilarity, artistAffinity } = await import('../src/services/music/artistSimilarity.ts');
const { recogniseMusic } = await import('../src/services/music/recognise.ts');
const { setProviderHttpOptions, clearCache } = await import('../src/services/metadata/http.ts');
const { updateMetadataSettings } = await import('../src/services/metadata/config.ts');

const R = (n: string) => `${n}${n}${n}${n}${n}${n}${n}${n}-${n}${n}${n}${n}-4${n}${n}${n}-8${n}${n}${n}-${n.repeat(12)}`;
const MB = { seed: R('1'), byMbid: R('2'), byName: R('3'), stranger: R('4'), seed2: R('5') };

/* --------------------------------- mock services -------------------------------- */

const hits: string[] = [];
function route(p: string, q: URLSearchParams): { status?: number; json?: unknown } {
  if (p === '/labs/similar-artists/json') {
    const mbid = q.get('artist_mbids');
    // The seed itself comes back too (with the top score); it is not a similar artist.
    if (mbid === MB.seed || mbid === MB.seed2) return { json: [
      { artist_mbid: mbid, name: 'Seed', score: 999 },
      { artist_mbid: MB.byMbid, name: 'Renamed In MusicBrainz', score: 100 },
      { artist_mbid: MB.stranger, name: 'Not In The Library', score: 70 },
      { artist_mbid: R('6'), name: 'by name', score: 40 },
    ] };
    return { json: [] };
  }
  return { status: 404, json: {} };
}

let server: http.Server;
before(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    hits.push(u.pathname + u.search);
    const r = route(u.pathname, u.searchParams);
    res.writeHead(r.status ?? 200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.json ?? {}));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  setProviderHttpOptions('listenbrainzLabs', { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/labs`, minIntervalMs: 0 });
});
after(() => server?.close());

/* ------------------------------------ fixtures ------------------------------------ */

const now = new Date().toISOString();
const LIB = 'as-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
function artist(id: string, title: string, mbid?: string) {
  db.insert('items', { id, library_id: LIB, type: 'artist', title, sort_title: title.toLowerCase(), external_ids: JSON.stringify(mbid ? { musicbrainzArtist: mbid } : {}), added_at: now, updated_at: now });
}
const rows = () => db.all<{ artist_id: string; similar_id: string; score: number }>('SELECT artist_id, similar_id, score FROM artist_similarity ORDER BY artist_id, score DESC, similar_id').map((r) => ({ ...r }));
const labHits = () => hits.filter((h) => h.startsWith('/labs/similar-artists/json'));

beforeEach(() => {
  db.run("DELETE FROM items WHERE library_id = 'as-lib'");
  db.run("DELETE FROM recognition_checks WHERE source = 'similar-artists'");
  hits.length = 0;
  clearCache();
  updateMetadataSettings({ providers: { musicbrainz: { enabled: true, apiKey: null } } as any });
  artist('as-seed', 'Seed', MB.seed);
  artist('as-mbid', 'Library Name', MB.byMbid); // linked by MBID (the names differ)
  artist('as-name', 'By Name'); // linked by name only (no MBID)
});

/* -------------------------------------- tests -------------------------------------- */

test('stores normalised scores for linked artists only', async () => {
  artist('as-namesake', 'Not In The Library', R('7')); // same name as a labs artist, but another MusicBrainz artist
  const n = await refreshArtistSimilarity(() => undefined);
  assert.equal(labHits().length, 3, 'the artists with an MBID are asked about; the one without is not');
  assert.ok(!rows().some((r) => r.artist_id === 'as-namesake' || r.similar_id === 'as-namesake'), 'a name match with a different MBID is not linked');
  assert.equal(n, 1, 'one artist got links (the other has no similar artists in the library)');
  const seedRows = rows().filter((r) => r.artist_id === 'as-seed');
  assert.deepEqual(seedRows, [
    { artist_id: 'as-seed', similar_id: 'as-mbid', score: 1 },
    { artist_id: 'as-seed', similar_id: 'as-name', score: 0.4 },
  ]);
  // Both directions, as the max of the two.
  assert.equal(rows().find((r) => r.artist_id === 'as-name' && r.similar_id === 'as-seed')?.score, 0.4);
  db.run("UPDATE artist_similarity SET score = 0.9 WHERE artist_id = 'as-name' AND similar_id = 'as-seed'");
  db.run("UPDATE recognition_checks SET checked_at = 0 WHERE item_id = 'as-seed' AND source = 'similar-artists'");
  await refreshArtistSimilarity(() => undefined);
  assert.equal(rows().find((r) => r.artist_id === 'as-name' && r.similar_id === 'as-seed')?.score, 0.9, 'a higher reverse score is kept');
  assert.equal(db.get<{ ref: string }>('SELECT ref FROM recognition_checks WHERE item_id = ? AND source = ?', 'as-seed', 'similar-artists')?.ref, MB.seed);
});

test('a refresh replaces the old rows for that artist', async () => {
  artist('as-old', 'Old Friend');
  db.run('INSERT INTO artist_similarity (artist_id, similar_id, score) VALUES (?, ?, ?)', 'as-seed', 'as-old', 0.7);
  await refreshArtistSimilarity(() => undefined);
  assert.ok(!rows().some((r) => r.artist_id === 'as-seed' && r.similar_id === 'as-old'));
});

test('does not refetch within 7 days', async () => {
  await refreshArtistSimilarity(() => undefined);
  const n = labHits().length;
  clearCache();
  assert.equal(await refreshArtistSimilarity(() => undefined), 0);
  assert.equal(labHits().length, n, 'no call within a week');
  db.run("UPDATE recognition_checks SET checked_at = ? WHERE item_id = 'as-seed' AND source = 'similar-artists'", Date.now() - 8 * 86400_000);
  await refreshArtistSimilarity(() => undefined);
  assert.equal(labHits().length, n + 1, 'asked again after a week');
});

test('refetches when the artist MBID changes', async () => {
  await refreshArtistSimilarity(() => undefined);
  const n = labHits().length;
  db.run('UPDATE items SET external_ids = ? WHERE id = ?', JSON.stringify({ musicbrainzArtist: MB.seed2 }), 'as-seed');
  await refreshArtistSimilarity(() => undefined);
  assert.equal(labHits().length, n + 1);
  assert.ok(labHits().at(-1)!.includes(MB.seed2));
  assert.equal(db.get<{ ref: string }>('SELECT ref FROM recognition_checks WHERE item_id = ? AND source = ?', 'as-seed', 'similar-artists')?.ref, MB.seed2);
});

test('no network when MusicBrainz is off', async () => {
  updateMetadataSettings({ providers: { musicbrainz: { enabled: false, apiKey: null } } as any });
  assert.equal(await refreshArtistSimilarity(() => undefined), 0);
  assert.equal(labHits().length, 0);
});

test('Recognise music links similar artists in its last step', async () => {
  const progress: number[] = [];
  const r = await recogniseMusic((p) => progress.push(p));
  assert.equal(r.artists, 1);
  assert.ok(progress.some((p) => p > 85 && p < 100), `${progress}`);
  assert.equal(progress.at(-1), 100);
});

test('artistAffinity takes the max over seeds', async () => {
  artist('as-x', 'X');
  artist('as-y', 'Y');
  artist('as-other', 'Other');
  db.run('INSERT INTO artist_similarity (artist_id, similar_id, score) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)',
    'as-seed', 'as-x', 0.3, 'as-name', 'as-x', 0.7, 'as-seed', 'as-y', 0.5);
  const a = artistAffinity(new Set(['as-seed', 'as-name']));
  assert.equal(a.get('as-x'), 0.7);
  assert.equal(a.get('as-y'), 0.5);
  assert.equal(a.get('as-other'), undefined);
  assert.equal(artistAffinity(new Set(['as-name', 'as-seed'])), a, 'cached');
  await refreshArtistSimilarity(() => undefined);
  assert.notEqual(artistAffinity(new Set(['as-seed', 'as-name'])), a, 'a refresh clears the cache');
});
