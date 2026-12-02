// Library lists: watched filter and last-played sort for shows, a stable random order, literal search, extras kept out
// of smart lists and counts, collection counts that follow the viewer's limits, and 400s (not 500s) for bad input.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { queryItems, searchItems, createContainer, getItem } = await import('../src/services/items.ts');
const { evaluateSmart, normaliseFilter } = await import('../src/services/smart.ts');
const { createUser, getUser } = await import('../src/services/auth.ts');
const { toLibrary } = await import('../src/services/scanner.ts');

const now = '2026-01-01T00:00:00.000Z';
db.run("INSERT INTO libraries (id, name, type, paths, created_at) VALUES ('lq', 'LQ', 'shows', '[]', ?)", now);
const add = (id: string, type: string, title: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'lq', type, title, sort_title: title.toLowerCase(), added_at: now, updated_at: now, ...extra });
add('show-a', 'show', 'Show A');
add('show-b', 'show', 'Show B');
add('sa1', 'season', 'Season 1', { parent_id: 'show-a' });
add('sb1', 'season', 'Season 1', { parent_id: 'show-b' });
for (const [id, s, sh] of [['ea1', 'sa1', 'show-a'], ['ea2', 'sa1', 'show-a'], ['eb1', 'sb1', 'show-b']]) add(id, 'episode', id, { parent_id: s, grandparent_id: sh });
for (let i = 0; i < 40; i++) add(`m${i}`, 'movie', `Film ${String(i).padStart(2, '0')}`, { content_rating: i < 2 ? 'PG' : 'R' });
add('m100', 'movie', 'Film 100%');
add('xtra', 'video', 'Trailer', { parent_id: 'm0' });
const user = await createUser({ username: 'lq-viewer', password: 'pw-123456' });

test('a show is watched when all its episodes are; Last played follows its episodes', () => {
  db.run('INSERT INTO user_data (user_id, item_id, played, last_played_at) VALUES (?, ?, 1, ?), (?, ?, 1, ?), (?, ?, 0, ?)',
    user.id, 'ea1', '2026-02-01', user.id, 'ea2', '2026-02-02', user.id, 'eb1', '2026-03-01');
  const ids = (q: object) => queryItems(user, { libraryId: 'lq', type: 'show', ...q } as any).items.map((i) => i.id);
  assert.deepEqual(ids({ played: true }), ['show-a']);
  assert.deepEqual(ids({ played: false }), ['show-b']);
  assert.deepEqual(ids({ sort: 'lastPlayed' }), ['show-b', 'show-a'], 'most recently played episode first');
});

test('Random with a seed: pages of one list never repeat or skip; another seed is another order', () => {
  const page = (seed: number, offset: number) => queryItems(user, { libraryId: 'lq', type: 'movie', sort: 'random', seed, limit: 10, offset } as any).items.map((i) => i.id);
  const all = [0, 10, 20, 30, 40].flatMap((o) => page(42, o));
  assert.equal(all.length, 41);
  assert.equal(new Set(all).size, 41, 'no repeats across pages');
  assert.deepEqual(page(42, 0), page(42, 0), 'same seed, same order');
  assert.notDeepEqual(page(42, 0), page(7, 0));
});

test('search treats % and _ literally', () => {
  assert.deepEqual(searchItems(user, '100%').map((i) => i.id), ['m100']);
  assert.equal(searchItems(user, '_').length, 0);
  assert.deepEqual(queryItems(user, { libraryId: 'lq', search: '100%' } as any).items.map((i) => i.id), ['m100']);
});

test('extras are not titles: not in smart lists, not in the library count', () => {
  const r = evaluateSmart(user, normaliseFilter({ rules: [{ field: 'addedDays', op: 'lte', value: 3650 }] } as any), 500);
  assert.ok(!r.items.some((i) => i.id === 'xtra'), 'trailer not listed');
  assert.equal(toLibrary(db.get("SELECT * FROM libraries WHERE id = 'lq'")!).itemCount, 2 + 41, 'shows and films only');
});

test('a collection counts only what the viewer may see', async () => {
  const kid = await createUser({ username: 'lq-kid', password: 'pw-123456', maxContentRating: 'PG' } as any);
  const kidUser = getUser(kid.id);
  assert.equal(kidUser.maxContentRating, 'PG');
  const c = createContainer('collection', 'Mix', null, ['m0', 'm1', 'm2', 'm3', 'm4']);
  assert.equal(getItem(user, c, false).childCount, 5);
  assert.equal(getItem(kidUser, c, false).childCount, 2, 'only the two PG films');
});

test('bad input is a 400, not a 500', () => {
  const status = (fn: () => unknown) => { try { fn(); return 200; } catch (e: any) { return e.statusCode ?? 500; } };
  assert.equal(status(() => normaliseFilter({ rules: [null] } as any)), 400);
  assert.equal(status(() => evaluateSmart(user, normaliseFilter({ rules: [{ field: 'addedDays', op: 'lte', value: 1e20 }] } as any))), 200);
  assert.equal(status(() => createContainer('playlist', { evil: 1 } as any, user.id)), 400);
  assert.equal(status(() => createContainer('collection', 'X', null, [{}] as any)), 400);
});
