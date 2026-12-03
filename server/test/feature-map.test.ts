import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { getFeatureMap, invalidate, refreshFeatureMap, clock, MAX_AGE_MS } = await import('../src/services/music/featureMap.ts');

const now = new Date().toISOString();
const LIB = 'fm-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
db.insert('items', { id: 'fm-artist', library_id: LIB, type: 'artist', title: 'A', sort_title: 'a', added_at: now, updated_at: now });
db.insert('items', { id: 'fm-album', library_id: LIB, type: 'album', title: 'Al', sort_title: 'al', parent_id: 'fm-artist', genres: '["Jazz"]', year: 1999, added_at: now, updated_at: now });

function track(id: string, o: { genres?: string; media?: boolean } = {}) {
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: 'fm-album', grandparent_id: 'fm-artist', genres: o.genres ?? '[]', duration_ms: 1000, added_at: now, updated_at: now });
  if (o.media !== false) db.insert('media', { id: `${id}-m`, item_id: id, path: `/m/${id}.mp3`, container: 'mp3', duration_ms: 1000, size: 1, mtime: 1 });
}
const DIM = 28; // the analyser's real vector length
const pad = (head: number[]) => [...head, ...new Array(DIM - head.length).fill(0)];
function analyse(id: string, head: number[] | null, bpm = 120) {
  const timbre = head && pad(head);
  db.run('INSERT OR REPLACE INTO track_analysis (item_id, version, bpm, camelot, energy, analyzed_at, timbre) VALUES (?, 4, ?, ?, ?, ?, ?)', id, bpm, '8A', 0.5, now, timbre ? JSON.stringify(timbre) : null);
}
track('fm-a');
track('fm-b', { genres: '["Rock"]' });
track('fm-nomedia', { media: false });
analyse('fm-a', [3, 4, 0, 0]);

test('builds every track with a media file', () => {
  const m = getFeatureMap();
  assert.equal(m.size, 2);
  assert.ok(m.byId('fm-a'));
  assert.equal(m.byId('fm-nomedia'), undefined);
  const a = m.byId('fm-a')!;
  assert.equal(m.at(a.idx), a);
  assert.deepEqual([a.bpm, a.camelot, a.energy, a.year, a.albumId, a.artistId, a.libraryId], [120, '8A', 0.5, 1999, 'fm-album', 'fm-artist', LIB]);
});

test('timbre vectors are normalised', () => {
  const m = getFeatureMap();
  const v = m.timbre(m.byId('fm-a')!.idx)!;
  assert.ok(Math.abs(Math.hypot(...v) - 1) < 1e-5);
  assert.ok(Math.abs(v[0] - 0.6) < 1e-5);
  assert.equal(m.byId('fm-a')!.hasTimbre, true);
  assert.equal(m.timbre(m.byId('fm-b')!.idx), null);
});

test('album genres fill in for untagged tracks', () => {
  const m = getFeatureMap();
  const names = (id: string) => m.byId(id)!.genres.map((g) => m.genreName(g));
  assert.deepEqual(names('fm-a'), ['jazz']);
  assert.deepEqual(names('fm-b'), ['rock']);
  assert.equal(m.genreId('JAZZ'), m.byId('fm-a')!.genres[0]);
});

test('invalidate picks up a new, a changed and a deleted track', () => {
  // Enough tracks that three changes stay under the full-rebuild threshold (partial reload path).
  db.tx(() => { for (let i = 0; i < 100; i++) track(`fm-fill-${i}`); });
  invalidate(['fm-a']); // map built earlier: pick up the fillers
  invalidate(Array.from({ length: 100 }, (_, i) => `fm-fill-${i}`));
  const m = getFeatureMap();
  assert.equal(m.size, 102);
  const v0 = m.version;
  track('fm-new', { genres: '["Pop"]' });
  analyse('fm-b', [0, 0, 2, 0], 90);
  db.run('DELETE FROM media WHERE item_id = ?', 'fm-a');
  invalidate(['fm-new', 'fm-b', 'fm-a']);
  const m2 = getFeatureMap();
  assert.ok(m2.version > v0);
  assert.equal(m2.byId('fm-a'), undefined);
  assert.equal(m2.size, 102);
  assert.equal(m2.byId('fm-new')!.genres.map((g) => m2.genreName(g))[0], 'pop');
  const b = m2.byId('fm-b')!;
  assert.equal(b.bpm, 90);
  assert.deepEqual([...m2.timbre(b.idx)!], pad([0, 0, 1]));
  // Every slot is consistent after the swap-remove.
  for (let i = 0; i < m2.size; i++) assert.equal(m2.byId(m2.at(i).id)!.idx, i);
});

test('timbre survives a swap-remove of an earlier track', () => {
  const m = getFeatureMap();
  analyse('fm-fill-5', [0, 5, 0, 0]);
  invalidate(['fm-fill-5']);
  const last = m.at(m.size - 1).id;
  analyse(last, [0, 0, 0, 7]);
  invalidate([last]);
  getFeatureMap();
  db.run('DELETE FROM media WHERE item_id = ?', 'fm-new'); // mid-map track removed; the last one moves into its slot
  invalidate(['fm-new']);
  const m2 = getFeatureMap();
  if (last !== 'fm-new') assert.deepEqual([...m2.timbre(m2.byId(last)!.idx)!], pad([0, 0, 0, 1]));
  assert.deepEqual([...m2.timbre(m2.byId('fm-fill-5')!.idx)!], pad([0, 1]));
});

test('scale: 60k tracks build in under 5 s', () => {
  db.tx(() => {
    for (let i = 0; i < 60000; i++) {
      const t = `fm-big-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', t, LIB, 'track', t, t, 'fm-album', 'fm-artist', '["Rock","Pop"]', 180000, now, now);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${t}-m`, t, `/f/${t}.mp3`, 'mp3', 180000, 1, 1);
      const tb = JSON.stringify(Array.from({ length: DIM }, (_, k) => ((i * 31 + k * 7) % 97) / 10 + 0.1));
      db.run('INSERT INTO track_analysis (item_id, version, bpm, camelot, energy, analyzed_at, timbre) VALUES (?, 4, ?, ?, ?, ?, ?)', t, 100 + (i % 80), '5B', (i % 100) / 100, now, tb);
    }
  });
  global.gc?.();
  const heap0 = process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers;
  const t0 = performance.now();
  const ids = Array.from({ length: 60000 }, (_, i) => `fm-big-${i}`);
  invalidate(ids);
  const m = getFeatureMap();
  const ms = performance.now() - t0;
  if (global.gc) global.gc();
  const mb = (process.memoryUsage().heapUsed + process.memoryUsage().arrayBuffers - heap0) / 1048576;
  console.log(`feature map 60k: ${Math.round(ms)} ms, ~${mb.toFixed(1)} MB`);
  assert.ok(m.size >= 60000);
  assert.ok(ms < 5000, `${ms} ms`);
  assert.equal(m.byId('fm-big-1')!.hasTimbre, true);
  assert.ok(Math.abs(Math.hypot(...m.timbre(m.byId('fm-big-7')!.idx)!) - 1) < 1e-5);
});

test('a failed rebuild is retried, not kept as a broken map', () => {
  refreshFeatureMap();
  const before = getFeatureMap().version;
  refreshFeatureMap();
  const m = mock.method(db, 'iterate', () => { throw new Error('SQLITE_BUSY'); });
  assert.throws(() => getFeatureMap(), /SQLITE_BUSY/);
  m.mock.restore();
  const again = getFeatureMap();
  assert.ok(again.size >= 60000);
  assert.ok(again.version > before);
});

test('a failed reload keeps the pending ids for the next call', () => {
  const m0 = getFeatureMap();
  track('fm-late', { genres: '["Soul"]' });
  invalidate(['fm-late']);
  const m = mock.method(db, 'all', () => { throw new Error('SQLITE_BUSY'); });
  assert.throws(() => getFeatureMap(), /SQLITE_BUSY/);
  m.mock.restore();
  const m1 = getFeatureMap();
  assert.ok(m1.byId('fm-late'));
  assert.equal(m1.size, m0.size);
});

test('refreshFeatureMap picks up an album genre edit for untagged tracks', () => {
  const names = () => { const m = getFeatureMap(); return m.byId('fm-fill-1')!.genres.map((g) => m.genreName(g)); };
  assert.deepEqual(names(), ['jazz']);
  db.run('UPDATE items SET genres = ? WHERE id = ?', '["Blues"]', 'fm-album');
  assert.deepEqual(names(), ['jazz'], 'unchanged until refreshed');
  refreshFeatureMap();
  assert.deepEqual(names(), ['blues']);
});

test('a map older than 6 hours is rebuilt', () => {
  const v = getFeatureMap().version;
  const real = clock.now;
  try {
    clock.now = () => real() + MAX_AGE_MS - 1000;
    assert.equal(getFeatureMap().version, v, 'still fresh');
    clock.now = () => real() + MAX_AGE_MS + 1000;
    assert.ok(getFeatureMap().version > v);
  } finally {
    clock.now = real;
  }
});
