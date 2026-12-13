// Background feature-map rebuilds (rebuildMode.background, on in the server) when tracks are ADDED: the first radio
// and Your DJ after a first music scan, and radio seeded from a just-scanned album, work on the first call.
// Regression: the serving map was empty (warmed before any music) or lacked the new album while the build ran, so
// radio answered "No music matches those filters" / "No playable tracks for that seed" and Your DJ started empty.
// Its own file (own process): the map must be warmed on an empty library.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const fm = await import('../src/services/music/featureMap.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');
const { startSession } = await import('../src/services/dj/session.ts');

const now = new Date().toISOString();
const LIB = 'fa-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
db.insert('items', { id: 'fa-artist', library_id: LIB, type: 'artist', title: 'A', sort_title: 'a', added_at: now, updated_at: now });

/** What a scan does for a new album: insert its tracks, invalidate each, refresh the whole map at the end. */
function scanAlbum(id: string, n: number, genre: string): string[] {
  const ids: string[] = [];
  db.tx(() => {
    db.insert('items', { id, library_id: LIB, type: 'album', title: id, sort_title: id, parent_id: 'fa-artist', genres: JSON.stringify([genre]), added_at: now, updated_at: now });
    for (let i = 0; i < n; i++) {
      const t = `${id}-${String(i).padStart(5, '0')}`;
      ids.push(t);
      db.insert('items', { id: t, library_id: LIB, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: 'fa-artist', genres: JSON.stringify([genre]), duration_ms: 200000, added_at: now, updated_at: now });
      db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 200000, size: 1, mtime: 1 });
    }
  });
  fm.invalidate(ids); // scanner, per track
  fm.refreshFeatureMap(); // scan end
  return ids;
}
const radio = (user: Awaited<ReturnType<typeof createUser>>, seed: string) => {
  try {
    return { n: buildMix(user, { seedItemId: seed, count: 25, mode: 'radio' }).tracks.length, err: '' };
  } catch (e) {
    return { n: 0, err: (e as Error).message };
  }
};

test('background mode: the map warmed on an empty library, the first radio and Your DJ after the first scan have every track', async () => {
  fm.rebuildMode.background = true;
  try {
    await fm.warmFeatureMap();
    assert.equal(fm.getFeatureMap().size, 0, 'warmed before any music');
    const ids = scanAlbum('fa-first', fm.ADD_NOW_MAX + 500, 'Rock'); // a first scan bigger than one request may load
    const m = fm.getFeatureMap();
    assert.equal(m.size, ids.length, 'an empty map has nothing to serve meanwhile: built here, in full');
    const user = await createUser({ username: 'fa-first', password: 'pass1234' });
    const r = radio(user, ids[ids.length - 1]);
    assert.ok(r.n > 0, `first radio: ${r.err}`);
    const session = await startSession(user, {});
    assert.ok(session.items.length > 0, 'first Your DJ start has songs');
  } finally {
    await fm.whenFeatureMapBuilt();
    fm.rebuildMode.background = false;
  }
});

test('background mode: a scan adds an album over 5 % of the library: radio seeded from a new song works at once, without a rebuild in the request', async () => {
  fm.rebuildMode.background = true;
  try {
    const before = fm.getFeatureMap();
    const size0 = before.size;
    db.run('UPDATE items SET genres = ? WHERE id = ?', '["Soul"]', 'fa-first-00000'); // a track the same scan changed
    fm.invalidate(['fa-first-00000']);
    const fresh = scanAlbum('fa-new', Math.ceil(size0 * 0.08), 'Jazz');
    const user = await createUser({ username: 'fa-new', password: 'pass1234' });
    const r = radio(user, fresh[0]);
    assert.ok(r.n > 0, `radio from a new song: ${r.err}`);
    const m = fm.getFeatureMap();
    assert.ok(m === before, 'the old map serves while the build runs (no whole-library build in the request)');
    assert.equal(m.size, size0 + fresh.length, 'with the new album loaded');
    await fm.whenFeatureMapBuilt();
    const m1 = fm.getFeatureMap();
    assert.ok(m1 !== before && m1.version > before.version);
    assert.equal(m1.size, size0 + fresh.length);
    assert.deepEqual(m1.byId('fa-first-00000')!.genres.map((g) => m1.genreName(g)), ['soul']);
  } finally {
    await fm.whenFeatureMapBuilt();
    fm.rebuildMode.background = false;
  }
});

test('background mode: a request loads at most ADD_NOW_MAX new tracks; the build brings the rest', async () => {
  fm.rebuildMode.background = true;
  try {
    const before = fm.getFeatureMap();
    const size0 = before.size;
    const fresh = scanAlbum('fa-big', fm.ADD_NOW_MAX + 300, 'Pop');
    const t0 = performance.now();
    const m = fm.getFeatureMap();
    console.log(`loaded ${fm.ADD_NOW_MAX} new tracks into a ${size0}-track serving map in ${(performance.now() - t0).toFixed(0)} ms`);
    assert.ok(m === before);
    assert.equal(m.size, size0 + fm.ADD_NOW_MAX);
    await fm.whenFeatureMapBuilt();
    const m1 = fm.getFeatureMap();
    assert.equal(m1.size, size0 + fresh.length);
    assert.ok(m1.byId(fresh[fresh.length - 1]));
  } finally {
    await fm.whenFeatureMapBuilt();
    fm.rebuildMode.background = false;
  }
});
