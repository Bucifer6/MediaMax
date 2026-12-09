// Metadata that never arrived is asked for again: a TMDB lookup that failed (outage, rate limit, timeout) is not taken
// for "no such title", and titles left without a match or a poster are retried later with a growing delay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

let failing = true;
let searches = 0;
const tmdbMock = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const send = (code: number, body: unknown) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (url.pathname === '/3/search/movie') {
    searches++;
    if (failing) return send(503, { status_message: 'down' });
    const q = url.searchParams.get('query') ?? '';
    return send(200, { results: q.startsWith('Nothing') ? [] : [{ id: 56292, title: 'Mission: Impossible - Ghost Protocol', release_date: '2011-12-07' }] });
  }
  if (url.pathname === '/3/movie/56292') {
    return send(200, {
      id: 56292, title: 'Mission: Impossible - Ghost Protocol', original_title: 'Mission: Impossible - Ghost Protocol', release_date: '2011-12-07',
      vote_average: 7.1, poster_path: '/poster.jpg', backdrop_path: '/backdrop.jpg', genres: [], production_companies: [], credits: { cast: [], crew: [] },
    });
  }
  send(404, {});
});
await new Promise<void>((r) => tmdbMock.listen(0, '127.0.0.1', () => r()));
process.env.MEDIAMAX_TMDB_API_BASE = `http://127.0.0.1:${(tmdbMock.address() as AddressInfo).port}/3`;
process.env.MEDIAMAX_TMDB_IMAGE_BASE = 'http://127.0.0.1:9/t/p/';

const { db } = await import('../src/db.ts');
const settings = await import('../src/services/settings.ts');
const { enrichLibrary, retryMissingMetadata, retryDelayMs } = await import('../src/services/metadata/index.ts');
settings.updateSettings({ tmdbApiKey: 'test-key' });

db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('mr', 'Movies', 'movies', '[]', 1, '2026-01-01')");
function addMovie(id: string, title: string, year: number) {
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, year, added_at, updated_at) VALUES (?, 'mr', 'movie', ?, ?, ?, '2026-01-01', '2026-01-01')", id, title, title, year);
}
const row = (id: string) => db.get<{ poster: string | null; metadata_fetched_at: string | null; external_ids: string; extra: string; title: string }>('SELECT * FROM items WHERE id = ?', id)!;

test.after(() => tmdbMock.close());

test('a failed TMDB search leaves the title to be asked again, a working one fills it in', async () => {
  addMovie('mi4', 'Mission Impossible - Ghost Protocol', 2011);
  await enrichLibrary('mr');
  assert.ok(searches > 0, 'TMDB was asked');
  assert.equal(row('mi4').metadata_fetched_at, null, 'not marked as fetched after a failed lookup');
  assert.equal(row('mi4').poster, null);

  failing = false;
  await enrichLibrary('mr');
  assert.ok(row('mi4').metadata_fetched_at, 'fetched once TMDB answers');
  assert.ok(row('mi4').poster, 'poster filled in');
  assert.equal(JSON.parse(row('mi4').external_ids).tmdb, '56292');
});

test('titles without a match are retried after a day, then less and less often', async () => {
  assert.equal(retryDelayMs(0), 24 * 3600_000);
  assert.equal(retryDelayMs(1), 48 * 3600_000);
  assert.equal(retryDelayMs(20), 30 * 24 * 3600_000, 'at most a month apart');

  addMovie('none', 'Nothing Like This', 1999);
  await enrichLibrary('mr');
  const first = row('none').metadata_fetched_at;
  assert.ok(first, 'no match is recorded');
  const t0 = Date.parse(first!);

  // Not yet due.
  assert.equal(await retryMissingMetadata(undefined, t0 + 3600_000), 0);
  // Due after a day: asked again, still nothing, retry counted.
  const before = searches;
  assert.equal(await retryMissingMetadata(undefined, t0 + 25 * 3600_000), 1);
  assert.ok(searches > before);
  assert.equal(JSON.parse(row('none').extra).metaRetries, 1);
  // The next try waits two days from this one.
  const t1 = Date.parse(row('none').metadata_fetched_at!);
  assert.equal(await retryMissingMetadata(undefined, t1 + 25 * 3600_000), 0);

  // TMDB knows the title now: the retry fills it in and clears the counter.
  db.run("UPDATE items SET title = 'Mission Impossible - Ghost Protocol' WHERE id = 'none'");
  assert.equal(await retryMissingMetadata(undefined, t1 + 49 * 3600_000), 1);
  assert.ok(row('none').poster);
  assert.equal(JSON.parse(row('none').extra).metaRetries, undefined);
});

test('a locked poster or a library that does not fetch metadata is left alone', async () => {
  addMovie('locked', 'Nothing Locked', 2000);
  db.run(`UPDATE items SET metadata_fetched_at = '2020-01-01T00:00:00.000Z', locked_fields = '["poster"]' WHERE id = 'locked'`);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('mr2', 'Home videos', 'movies', '[]', 0, '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at, metadata_fetched_at) VALUES ('home', 'mr2', 'movie', 'Nothing Home', 'Nothing Home', '2026-01-01', '2026-01-01', '2020-01-01T00:00:00.000Z')");
  const before = searches;
  await retryMissingMetadata(undefined, Date.parse('2026-12-01'));
  assert.equal(row('locked').metadata_fetched_at, '2020-01-01T00:00:00.000Z');
  assert.equal(row('home').metadata_fetched_at, '2020-01-01T00:00:00.000Z');
  assert.equal(searches, before);
});
