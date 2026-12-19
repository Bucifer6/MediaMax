// Artist country from MusicBrainz (weekly fill): stored in items.external_ids.country, '' when MusicBrainz has none.
// MusicBrainz is a mocked globalThis.fetch; no real network calls.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

const realFetch = globalThis.fetch;
let mode: 'ok' | 'down' = 'ok';
let fetches: string[] = [];
const M = (c: string) => `${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
const MBID = { ro: M('a'), none: M('b'), area: M('c'), gb: M('d'), next: M('e') };
const RECORDS: Record<string, unknown> = {
  [MBID.ro]: { id: MBID.ro, country: 'RO', area: { 'iso-3166-1-codes': ['RO'] } },
  [MBID.none]: { id: MBID.none, country: null, area: null },
  [MBID.area]: { id: MBID.area, country: null, area: { 'iso-3166-1-codes': ['gb', 'xx'] } },
  [MBID.gb]: { id: MBID.gb, country: 'gb' },
  [MBID.next]: { id: MBID.next, country: 'FR' },
};
globalThis.fetch = (async (input: unknown) => {
  const u = String(input instanceof Request ? input.url : input);
  fetches.push(u);
  if (mode === 'down') return new Response('busy', { status: 503 });
  const url = new URL(u);
  const m = /^\/ws\/2\/artist\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (url.host !== 'mb.test' || !m || !RECORDS[m[1]]) return new Response('{}', { status: 404 });
  return new Response(JSON.stringify(RECORDS[m[1]]), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;
after(() => {
  globalThis.fetch = realFetch;
});

const { db } = await import('../src/db.ts');
const { setProviderHttpOptions, clearCache } = await import('../src/services/metadata/http.ts');
const { artistCountry, fillArtistCountries } = await import('../src/services/music/artistCountry.ts');

setProviderHttpOptions('musicbrainz', { base: 'http://mb.test/ws/2', minIntervalMs: 0, holdMs: 1 });

const OLD = new Date(Date.now() - 400 * 86400000).toISOString();
const LIB = 'ac-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);
function artist(id: string, ids: Record<string, string>, tracks: number) {
  db.insert('items', { id, library_id: LIB, type: 'artist', title: `Artist ${id}`, sort_title: id, external_ids: JSON.stringify(ids), added_at: OLD, updated_at: OLD });
  db.insert('items', { id: `${id}-al`, library_id: LIB, type: 'album', title: `${id} album`, sort_title: id, parent_id: id, added_at: OLD, updated_at: OLD });
  for (let t = 0; t < tracks; t++) {
    db.insert('items', { id: `${id}-t${t}`, library_id: LIB, type: 'track', title: `${id}-t${t}`, sort_title: `${id}-t${t}`, parent_id: `${id}-al`, grandparent_id: id, added_at: OLD, updated_at: OLD });
  }
}
const ids = (id: string) => JSON.parse(db.get<{ external_ids: string }>('SELECT external_ids FROM items WHERE id = ?', id)!.external_ids) as Record<string, string>;
const asked = (mbid: string) => fetches.filter((f) => f.includes(`/artist/${mbid}`)).length;

artist('ac-ro', { musicbrainzArtist: MBID.ro, audiodbArtist: '77' }, 5);
artist('ac-none', { musicbrainzArtist: MBID.none }, 4);
artist('ac-area', { musicbrainzArtist: MBID.area }, 3);
artist('ac-gb', { musicbrainzArtist: MBID.gb }, 2);
artist('ac-nombid', {}, 9); // no MusicBrainz id: never asked

beforeEach(() => {
  mode = 'ok';
  fetches = [];
  clearCache('musicbrainz');
});

test('stores the country, upper case, and keeps other ids', async () => {
  assert.equal(artistCountry('ac-ro'), null);
  assert.equal(await fillArtistCountries(200), 4);
  assert.equal(artistCountry('ac-ro'), 'RO');
  assert.equal(artistCountry('ac-gb'), 'GB', 'lower case code is normalised');
  assert.equal(artistCountry('ac-area'), 'GB', "falls back to the area's first ISO code");
  assert.deepEqual(ids('ac-ro'), { musicbrainzArtist: MBID.ro, audiodbArtist: '77', country: 'RO' });
  assert.equal(asked(MBID.ro) + asked(MBID.none) + asked(MBID.area) + asked(MBID.gb), 4);
});

test('no country is stored as empty and not asked again', async () => {
  assert.equal(ids('ac-none').country, '');
  assert.equal(artistCountry('ac-none'), null);
  assert.equal(await fillArtistCountries(200), 0);
  assert.deepEqual(fetches, [], 'nothing left to ask');
  assert.equal(artistCountry('ac-nombid'), null);
});

test('a 503 stops without throwing; limit asks the artists with most tracks first', async () => {
  artist('ac-next', { musicbrainzArtist: MBID.next }, 1);
  artist('ac-more', { musicbrainzArtist: M('f') }, 8); // unknown to MusicBrainz (404): stored as none
  mode = 'down';
  assert.equal(await fillArtistCountries(200), 0);
  assert.equal(ids('ac-next').country, undefined, 'a refusal stores nothing');
  assert.ok(asked(M('f')) >= 1, 'the artist with most tracks was asked first');
  assert.equal(asked(MBID.next), 0, 'stopped at the first failure');
  mode = 'ok';
  clearCache('musicbrainz');
  fetches = [];
  assert.equal(await fillArtistCountries(1), 1, 'limit 1 asks only the first artist');
  assert.equal(fetches.length, 1);
  assert.equal(ids('ac-more').country, '', 'unknown to MusicBrainz: not asked again');
  assert.equal(ids('ac-next').country, undefined);
  assert.equal(await fillArtistCountries(200), 1);
  assert.equal(artistCountry('ac-next'), 'FR');
});
