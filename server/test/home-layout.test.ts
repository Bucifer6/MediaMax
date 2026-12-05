// "Customize Home": per-profile hidden rows and row order (UserPreferences.homeLayout), applied by the home builder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HomeRow } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser, getUser, updateMe } = await import('../src/services/auth.ts');
const { applyHomeLayout, buildHome } = await import('../src/services/items.ts');
const { updateBranding } = await import('../src/services/branding.ts');

const row = (id: string): HomeRow => ({ id, type: 'genre', title: id, items: [] });
const ids = (rows: HomeRow[]) => rows.map((r) => r.id);

test('no layout (or an empty one) keeps the server order', () => {
  const rows = ['a', 'b', 'c'].map(row);
  assert.deepEqual(ids(applyHomeLayout(rows, undefined)), ['a', 'b', 'c']);
  assert.deepEqual(ids(applyHomeLayout(rows, { hidden: [], order: [] })), ['a', 'b', 'c']);
  assert.deepEqual(ids(applyHomeLayout(rows, 'junk')), ['a', 'b', 'c']);
});

test('hidden rows are dropped; ordered rows first, the rest keep their relative server order', () => {
  const rows = ['continue', 'nextup', 'recent', 'genre', 'top10'].map(row);
  const out = applyHomeLayout(rows, { hidden: ['recent'], order: ['top10', 'continue'] });
  assert.deepEqual(ids(out), ['top10', 'continue', 'nextup', 'genre']);
  // Unknown ids in the layout are ignored; junk entries are skipped.
  assert.deepEqual(ids(applyHomeLayout(rows, { hidden: ['nope', 42], order: ['missing', 'genre', null] })), ['genre', 'continue', 'nextup', 'recent', 'top10']);
});

test('a base id covers the rows it expands to; an exact id wins', () => {
  const rows = ['continue', 'lib:movies', 'lib:shows', 'lib:music', 'top10'].map(row);
  assert.deepEqual(ids(applyHomeLayout(rows, { hidden: ['lib'], order: [] })), ['continue', 'top10']);
  assert.deepEqual(ids(applyHomeLayout(rows, { hidden: ['lib:shows'], order: ['lib:music', 'top10'] })), ['lib:music', 'top10', 'continue', 'lib:movies']);
  assert.deepEqual(ids(applyHomeLayout(rows, { hidden: [], order: ['lib', 'lib:music'] })), ['lib:movies', 'lib:shows', 'lib:music', 'continue', 'top10']);
});

test('buildHome applies each profile\'s own layout', async () => {
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'hl-movies', name: 'Films', type: 'movies', paths: '[]', created_at: now });
  for (let i = 1; i <= 3; i++) db.insert('items', { id: `hl${i}`, library_id: 'hl-movies', type: 'movie', title: `HL ${i}`, sort_title: `hl ${i}`, added_at: now, updated_at: now });
  updateBranding({
    homeRows: [
      { id: 'recent', type: 'recent', enabled: true },
      { id: 'lib-recent', type: 'library-recent', enabled: true },
      { id: 'spot', type: 'spotlight', enabled: true, title: 'Spotlight' },
    ],
  });
  const a = await createUser({ username: 'hl-a', password: 'pass1234', isAdmin: true });
  const b = await createUser({ username: 'hl-b', password: 'pass1234' });
  const before = ids(buildHome(getUser(a.id)));
  assert.deepEqual(before, ['recent', 'lib-recent:hl-movies', 'spot']);
  await updateMe(a.id, { preferences: { homeLayout: { hidden: ['recent'], order: ['spot'] } } });
  assert.deepEqual(ids(buildHome(getUser(a.id))), ['spot', 'lib-recent:hl-movies']);
  // Another profile is unaffected.
  assert.deepEqual(ids(buildHome(getUser(b.id))), before);
  // Reset to default.
  await updateMe(a.id, { preferences: { homeLayout: { hidden: [], order: [] } } });
  assert.deepEqual(ids(buildHome(getUser(a.id))), before);
});

test('the TV view keeps the lean rows in TV order, video libraries only, with fewer cards', async () => {
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'tvh-movies', name: 'TV Films', type: 'movies', paths: '[]', created_at: now });
  db.insert('libraries', { id: 'tvh-music', name: 'TV Music', type: 'music', paths: '[]', created_at: now });
  for (let i = 1; i <= 20; i++) db.insert('items', { id: `tvh${i}`, library_id: 'tvh-movies', type: 'movie', title: `TVH ${i}`, sort_title: `tvh ${i}`, added_at: now, updated_at: now });
  db.insert('items', { id: 'tvh-album', library_id: 'tvh-music', type: 'album', title: 'TVH Album', sort_title: 'tvh album', added_at: now, updated_at: now });
  updateBranding({
    homeRows: [
      { id: 'spot', type: 'spotlight', enabled: true, title: 'Spotlight' },
      { id: 'lib-recent', type: 'library-recent', enabled: true, limit: 40 },
      { id: 'top10', type: 'top10', enabled: true },
      { id: 'recent', type: 'recent', enabled: true, limit: 40 },
      { id: 'favorites', type: 'favorites', enabled: true },
    ],
  });
  const u = await createUser({ username: 'tvh-a', password: 'pass1234' });
  const full = ids(buildHome(getUser(u.id)));
  assert.ok(full.includes('spot') && full.includes('lib-recent:tvh-music'));
  const tv = buildHome(getUser(u.id), 'tv');
  // Spotlight / Top 10 / Favourites are dropped, music has no row, What's new comes before the per-library rows.
  assert.deepEqual(ids(tv).filter((id) => id.startsWith('recent') || id.startsWith('lib-recent:tvh')), ['recent', 'lib-recent:tvh-movies']);
  assert.ok(!ids(tv).some((id) => id === 'spot' || id === 'top10' || id === 'favorites' || id === 'lib-recent:tvh-music'));
  assert.ok(tv.every((r) => r.items.length <= 15));
  // The profile's own layout still applies.
  await updateMe(u.id, { preferences: { homeLayout: { hidden: ['recent'], order: [] } } });
  assert.ok(!ids(buildHome(getUser(u.id), 'tv')).includes('recent'));
});
