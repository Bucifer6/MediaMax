// ListenBrainz recommendations are matched to the library by title and artist in one pass: accents, apostrophes and
// case don't stop a match, and a long list doesn't cost two database lookups per song.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const lb = await import('../src/services/listenbrainz.ts');

const u = await createUser({ username: 'lbm', password: 'pw-123456' });
const now = new Date().toISOString();
db.run('INSERT INTO listenbrainz_accounts (user_id, token, username, connected_at) VALUES (?, ?, ?, ?)', u.id, 'tok', 'lbm', now);
db.insert('libraries', { id: 'lbm-lib', name: 'Music', type: 'music', paths: '[]', created_at: now });
const track = (id: string, title: string, artistId: string) =>
  db.insert('items', { id, library_id: 'lbm-lib', type: 'track', title, sort_title: title.toLowerCase(), grandparent_id: artistId, duration_ms: 200000, added_at: now, updated_at: now });
for (const [id, title] of [['lbm-a1', 'Energy 52'], ['lbm-a2', 'Queen'], ['lbm-a3', 'Crystal Waters']]) {
  db.insert('items', { id, library_id: 'lbm-lib', type: 'artist', title, sort_title: title.toLowerCase(), added_at: now, updated_at: now });
}
track('lbm-cafe', 'Café del Mar', 'lbm-a1');
track('lbm-dont', 'Don’t Stop Me Now', 'lbm-a2');
track('lbm-pure', '100% Pure Love', 'lbm-a3');
track('lbm-other', '100 Pure Love', 'lbm-a2');

const recs = [
  { title: 'Cafe Del Mar', creator: 'Energy 52' },
  { title: "Don't Stop Me Now", creator: 'Queen' },
  { title: '100% Pure Love', creator: 'Crystal Waters' },
  { title: '100 Pure Love', creator: 'Someone Else' },
  ...Array.from({ length: 150 }, (_, i) => ({ title: `Missing ${i}`, creator: 'Nobody' })),
];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string) => {
  const path = new URL(url).pathname;
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  if (path.endsWith('/playlists/createdfor')) return json({ playlists: [{ playlist: { identifier: 'https://listenbrainz.org/playlist/pl-1', title: 'Weekly Jams for lbm' } }] });
  if (path.endsWith('/playlist/pl-1')) return json({ playlist: { title: 'Weekly Jams for lbm', track: recs } });
  return json({ payload: { mbids: [] } });
}) as typeof fetch;
after(() => (globalThis.fetch = realFetch));

test('songs match despite accents, apostrophes and case; the artist still has to match', async () => {
  const r = await lb.lbRecommendations(u, true);
  assert.equal(r.error, null);
  const tracks = r.lists[0].tracks;
  assert.deepEqual(tracks.slice(0, 4).map((t) => t.item?.id ?? null), ['lbm-cafe', 'lbm-dont', 'lbm-pure', null]);
  assert.deepEqual(tracks.slice(0, 3).map((t) => t.match), ['fuzzy', 'fuzzy', 'fuzzy']);
  assert.equal(tracks.length, recs.length);
  assert.ok(tracks.slice(4).every((t) => t.item === null));
});

test('a long list is matched with a few queries, not two per song', async () => {
  let queries = 0;
  const all = db.all.bind(db);
  const get = db.get.bind(db);
  (db as any).all = (...a: Parameters<typeof db.all>) => (queries++, all(...a));
  (db as any).get = (...a: Parameters<typeof db.get>) => (queries++, get(...a));
  try {
    await lb.lbRecommendations(u, true);
  } finally {
    (db as any).all = all;
    (db as any).get = get;
  }
  assert.ok(queries < 30, `${queries} queries`);
});
