// The per-person allowed set: which tracks of the feature map someone may hear (library access, content rating,
// admin-enforced DJ restrictions and any extra play-rule sets).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, getUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks, invalidateAllowed } = await import('../src/services/music/allowed.ts');
const { setEnforced } = await import('../src/services/dj/rules.ts');

const now = new Date().toISOString();
function lib(id: string) {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', now);
}
function album(libId: string, id: string, artist: string, genre: string, n: number, rating: string | null = null) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: libId, type: 'artist', title: artist, sort_title: artist, added_at: now, updated_at: now });
  db.insert('items', { id, library_id: libId, type: 'album', title: id, sort_title: id, parent_id: artist, genres: JSON.stringify([genre]), added_at: now, updated_at: now });
  for (let i = 0; i < n; i++) {
    const t = `${id}-t${i}`;
    db.insert('items', { id: t, library_id: libId, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: artist, genres: JSON.stringify([genre]), content_rating: rating, duration_ms: 180000, added_at: now, updated_at: now });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  }
}
lib('ma-a');
lib('ma-b');
album('ma-a', 'ma-pop', 'ma-popstar', 'Pop', 3);
album('ma-a', 'ma-rap', 'ma-rapper', 'Rap', 2, 'R');
album('ma-b', 'ma-jazz', 'ma-jazzer', 'Jazz', 2);

/** Ids of the tracks a user may hear, from the bitset over map indexes. */
function heard(bits: Uint8Array): Set<string> {
  const map = getFeatureMap();
  const out = new Set<string>();
  for (let i = 0; i < map.size; i++) if (bits[i]) out.add(map.at(i).id);
  return out;
}
const tracksOf = (album: string, n: number) => Array.from({ length: n }, (_, i) => `${album}-t${i}`);

test('library access, rating cap and enforced restrictions each remove tracks', async () => {
  const all = await createUser({ username: 'ma-all', password: 'pass1234' });
  const oneLib = await createUser({ username: 'ma-onelib', password: 'pass1234', libraryIds: ['ma-a'] });
  const capped = await createUser({ username: 'ma-capped', password: 'pass1234', maxContentRating: 'PG-13' });
  const restricted = await createUser({ username: 'ma-restricted', password: 'pass1234' });
  setEnforced(restricted.id, { excludeGenres: ['Jazz'] });

  const everything = [...tracksOf('ma-pop', 3), ...tracksOf('ma-rap', 2), ...tracksOf('ma-jazz', 2)];
  assert.deepEqual([...heard(allowedTracks(all))].sort(), everything.sort());

  const a = heard(allowedTracks(oneLib));
  assert.ok(tracksOf('ma-pop', 3).every((t) => a.has(t)));
  assert.ok(tracksOf('ma-jazz', 2).every((t) => !a.has(t)), 'no access to the other library');

  const c = heard(allowedTracks(capped));
  assert.ok(tracksOf('ma-pop', 3).every((t) => c.has(t)));
  assert.ok(tracksOf('ma-rap', 2).every((t) => !c.has(t)), 'R-rated tracks are above the cap');

  const r = heard(allowedTracks(restricted));
  assert.ok(tracksOf('ma-pop', 3).every((t) => r.has(t)));
  assert.ok(tracksOf('ma-jazz', 2).every((t) => !r.has(t)), 'admin-enforced restriction removes Jazz');

  // Extra rule sets (the listener's own preset) narrow further.
  const pop = heard(allowedTracks(all, { rules: [{ includeGenres: ['Pop'] }] }));
  assert.deepEqual([...pop].sort(), tracksOf('ma-pop', 3).sort());
  // ... without touching the cached base set.
  assert.equal(heard(allowedTracks(all)).size, everything.length);
});

test('losing a library hides its tracks after invalidateAllowed', async () => {
  const u = await createUser({ username: 'ma-loses', password: 'pass1234', libraryIds: ['ma-a', 'ma-b'] });
  assert.ok(heard(allowedTracks(u)).has('ma-jazz-t0'));
  db.run('UPDATE users SET library_ids = ? WHERE id = ?', JSON.stringify(['ma-a']), u.id);
  invalidateAllowed(u.id);
  const after = heard(allowedTracks(getUser(u.id)));
  assert.ok(!after.has('ma-jazz-t0') && !after.has('ma-jazz-t1'), 'tracks of the lost library are gone');
  assert.ok(after.has('ma-pop-t0'));
});

test('rating a track above someone\'s cap hides it at once (same cache key, changed data)', async () => {
  const { updateItem } = await import('../src/services/items.ts');
  const kid = await createUser({ username: 'ma-kid', password: 'pass1234', maxContentRating: 'PG-13' });
  assert.ok(heard(allowedTracks(kid)).has('ma-pop-t1'));
  updateItem('ma-pop-t1', { contentRating: 'R' });
  const after = heard(allowedTracks(kid));
  assert.ok(!after.has('ma-pop-t1'), 'the newly R-rated track is gone without waiting for the cache');
  assert.ok(after.has('ma-pop-t0'));
});

test('Edit metadata refuses impossible numbers: year outside 1800–2200, rating outside 0–10', async () => {
  const { updateItem } = await import('../src/services/items.ts');
  for (const bad of [{ year: -5 }, { year: 99999 }, { communityRating: 99 }, { communityRating: -3 }]) {
    assert.throws(() => updateItem('ma-pop-t0', bad as any), /must be between/, JSON.stringify(bad));
  }
  updateItem('ma-pop-t0', { year: 1999, communityRating: 7.5 });
  updateItem('ma-pop-t0', { year: null, communityRating: null });
});
