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

test('sound vectors load into the map and survive a swap-remove', () => {
  const vec = (k: number) => Float32Array.from({ length: 58 }, (_, i) => k + i / 100);
  const put = (id: string, k: number) => db.run('INSERT OR REPLACE INTO track_sound (item_id, media_mtime, version, vector, analyzed_at) VALUES (?, 1, 1, ?, ?)', id, new Uint8Array(vec(k).buffer), now);
  track('fm-s1');
  track('fm-s2');
  track('fm-s3');
  put('fm-s2', 2);
  put('fm-s3', 3);
  invalidate(['fm-s1', 'fm-s2', 'fm-s3']);
  let m = getFeatureMap();
  assert.equal(m.byId('fm-s1')!.hasSound, false);
  assert.equal(m.sound(m.byId('fm-s1')!.idx), null);
  const same = (id: string, k: number) => {
    const t = m.byId(id)!, got = m.sound(t.idx)!;
    assert.equal(t.hasSound, true);
    vec(k).forEach((x, i) => assert.ok(Math.abs(got[i] - x) < 1e-6));
  };
  same('fm-s2', 2);
  same('fm-s3', 3);
  db.run("DELETE FROM items WHERE id = 'fm-s1'");
  invalidate(['fm-s1']);
  m = getFeatureMap();
  assert.equal(m.byId('fm-s1'), undefined);
  same('fm-s2', 2);
  same('fm-s3', 3);
});

test('scale: 60k tracks build in under 5 s', () => {
  db.tx(() => {
    for (let i = 0; i < 60000; i++) {
      const t = `fm-big-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', t, LIB, 'track', t, t, 'fm-album', 'fm-artist', '["Rock","Pop"]', 180000, now, now);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${t}-m`, t, `/f/${t}.mp3`, 'mp3', 180000, 1, 1);
      const tb = JSON.stringify(Array.from({ length: DIM }, (_, k) => ((i * 31 + k * 7) % 97) / 10 + 0.1));
      db.run('INSERT INTO track_analysis (item_id, version, bpm, camelot, energy, analyzed_at, timbre) VALUES (?, 4, ?, ?, ?, ?, ?)', t, 100 + (i % 80), '5B', (i % 100) / 100, now, tb);
      db.run('INSERT INTO track_sound (item_id, media_mtime, version, vector, analyzed_at) VALUES (?, 1, 1, ?, ?)', t, new Uint8Array(Float32Array.from({ length: 58 }, (_, k) => ((i + k) % 17) / 3).buffer), now);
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
  assert.equal(m.byId('fm-big-1')!.hasSound, true);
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

// ---------------------------------------------------------------------------------------------------------------------
// Stage 1b: resolved per-song styles (own, album, artist and online recording tags).
const { saveTrackGenres } = await import('../src/services/music/trackGenres.ts');
function item(id: string, type: 'artist' | 'album' | 'track', o: { parent?: string; grandparent?: string; genres?: string[]; title?: string; locked?: string[] } = {}) {
  db.insert('items', {
    id, library_id: LIB, type, title: o.title ?? id, sort_title: id, parent_id: o.parent ?? null, grandparent_id: o.grandparent ?? null,
    genres: JSON.stringify(o.genres ?? []), locked_fields: JSON.stringify(o.locked ?? []), duration_ms: 1000, added_at: now, updated_at: now,
  });
  if (type === 'track') db.insert('media', { id: `${id}-m`, item_id: id, path: `/m/${id}.mp3`, container: 'mp3', duration_ms: 1000, size: 1, mtime: 1 });
}
// Seeded on first use, after the earlier tests, which count the map's tracks.
let seeded = false;
function seed() {
  if (seeded) return;
  seeded = true;
  item('fm-comp-artist', 'artist');
  item('fm-comp', 'album', { parent: 'fm-comp-artist', genres: ['Rock'] });
  item('fm-comp-t', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', genres: ['Rock'] });
  item('fm-locked-t', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', genres: ['Rock'], locked: ['genres'] });
  item('fm-xmas-rec', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', genres: ['Pop'], title: 'Plain Song' });
  item('fm-reload-t', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', genres: ['Rock'] });
  item('fm-jazz-artist', 'artist', { genres: ['Jazz'] });
  item('fm-bare-al', 'album', { parent: 'fm-jazz-artist' });
  item('fm-bare-t', 'track', { parent: 'fm-bare-al', grandparent: 'fm-jazz-artist' });
  item('fm-xa', 'artist', { genres: ['Christmas'] });
  item('fm-xa-al', 'album', { parent: 'fm-xa', genres: ['Pop'] });
  item('fm-xa-t', 'track', { parent: 'fm-xa-al', grandparent: 'fm-xa', genres: ['Pop'], title: 'Plain Song' });
  item('fm-locked-empty', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', locked: ['genres'] });
  item('fm-case-t', 'track', { parent: 'fm-comp', grandparent: 'fm-comp-artist', genres: ['Rock', 'zzq', 'ZZQ'] });
  refreshFeatureMap();
}
const styleNames = (id: string) => { const m = getFeatureMap(); return m.byId(id)!.styles.map((s) => m.styleName(s)); };

test('online recording tags set the family of a mis-tagged compilation track', () => {
  seed();
  saveTrackGenres('fm-comp-t', 'musicbrainz', [{ name: 'house', count: 4 }]);
  saveTrackGenres('fm-comp-t', 'lastfm', [{ name: 'house', count: 100 }]);
  refreshFeatureMap();
  const t = getFeatureMap().byId('fm-comp-t')!;
  assert.equal(t.family, 'Electronic');
  assert.deepEqual(styleNames('fm-comp-t'), ['House', 'Rock']); // heaviest first
  assert.equal(t.styleWeights.length, t.styles.length);
  assert.ok(Math.abs(t.styleWeights.reduce((a, w) => a + w, 0) - 1) < 1e-9);
  assert.ok(t.styleWeights[0] > t.styleWeights[1]);
  const m = getFeatureMap();
  assert.deepEqual(t.genres.map((g) => m.genreName(g)), ['rock'], 'genres keep their stage 1a meaning (raw own tags)');
});

test('artist genres fill an untagged track', () => {
  seed();
  const t = getFeatureMap().byId('fm-bare-t')!;
  assert.equal(t.family, 'Jazz');
  assert.deepEqual(t.styleWeights, [1]);
});

test('locked track genres ignore online tags', () => {
  seed();
  saveTrackGenres('fm-locked-t', 'musicbrainz', [{ name: 'house', count: 10 }]);
  refreshFeatureMap();
  assert.equal(getFeatureMap().byId('fm-locked-t')!.family, 'Rock');
  assert.deepEqual(styleNames('fm-locked-t'), ['Rock']);
});

test('recording Christmas tag flags the track; artist Christmas genre does not', () => {
  seed();
  assert.equal(getFeatureMap().byId('fm-xmas-rec')!.christmas, false);
  saveTrackGenres('fm-xmas-rec', 'musicbrainz', [{ name: 'christmas', count: 3 }, { name: 'pop', count: 5 }]);
  refreshFeatureMap();
  const m = getFeatureMap();
  assert.equal(m.byId('fm-xmas-rec')!.christmas, true);
  assert.equal(m.byId('fm-comp-t')!.christmas, false, 'one carol does not make the album Christmas');
  assert.equal(m.byId('fm-xa-t')!.christmas, false);
});

test('reload(ids) picks up new track_genres rows', () => {
  seed();
  const m0 = getFeatureMap();
  assert.equal(m0.byId('fm-reload-t')!.family, 'Rock');
  saveTrackGenres('fm-reload-t', 'musicbrainz', [{ name: 'house', count: 4 }]);
  saveTrackGenres('fm-reload-t', 'lastfm', [{ name: 'deep house', count: 100 }]);
  invalidate(['fm-reload-t']);
  const m1 = getFeatureMap();
  assert.equal(m1, m0, 'partial reload, not a rebuild');
  assert.equal(m1.byId('fm-reload-t')!.family, 'Electronic');
});

test('a locked but empty genre list carries no information: the track resolves as if unlocked', () => {
  seed();
  saveTrackGenres('fm-locked-empty', 'musicbrainz', [{ name: 'house', count: 4 }]);
  refreshFeatureMap();
  // Album Rock (0.45) and MusicBrainz house (0.8): house is heaviest.
  assert.equal(getFeatureMap().byId('fm-locked-empty')!.family, 'Electronic');
  assert.deepEqual(styleNames('fm-locked-empty'), ['House', 'Rock']);
});

test('styles stay heaviest first after unknown spellings that differ in case merge', () => {
  seed();
  const t = getFeatureMap().byId('fm-case-t')!;
  assert.deepEqual(styleNames('fm-case-t'), ['zzq', 'Rock']);
  assert.ok(Math.abs(t.styleWeights[0] - 2 / 3) < 1e-9 && Math.abs(t.styleWeights[1] - 1 / 3) < 1e-9);
  assert.equal(t.family, 'Rock');
});

// ---------------------------------------------------------------------------------------------------------------------
// Stage 2: learned styles only fill songs whose genres give no family; they never change a family the tags give.
const { saveLearnedGenres } = await import('../src/services/music/trackGenres.ts');
const { setLearnerState } = await import('../src/services/music/learnerState.ts');
const learnerState = (trusted: boolean) => setLearnerState({
  version: 3, soundVersion: 1, examples: 100, labelHash: 1, fullAt: 0, trusted, accuracy: 0.9, highAccuracy: trusted ? 0.9 : 0.6, samples: 100, highSamples: 80, predicted: 10,
});
const learn = (id: string, tags: [string, number][]) => saveLearnedGenres(new Map([[id, tags.map(([name, count]) => ({ name, count }))]]), { replaceAll: false });
const familyOf = (id: string) => getFeatureMap().byId(id)!.family;
let seeded2 = false;
function seedLearned() {
  if (seeded2) return;
  seeded2 = true;
  item('fl-artist', 'artist');
  item('fl-rock', 'album', { parent: 'fl-artist', genres: ['Rock'] });
  item('fl-none', 'album', { parent: 'fl-artist' });
  item('fl-own', 'track', { parent: 'fl-rock', grandparent: 'fl-artist', genres: ['Pop'] });
  item('fl-lock', 'track', { parent: 'fl-rock', grandparent: 'fl-artist', genres: ['Rock'], locked: ['genres'] });
  item('fl-online', 'track', { parent: 'fl-rock', grandparent: 'fl-artist' });
  item('fl-plain', 'track', { parent: 'fl-rock', grandparent: 'fl-artist' });
  item('fl-same', 'track', { parent: 'fl-rock', grandparent: 'fl-artist', genres: ['Rock'] }); // own tag repeating the album's
  item('fl-bare', 'track', { parent: 'fl-none', grandparent: 'fl-artist' });
  refreshFeatureMap();
}

test('learned tags count only for a song with no family: never with own, album, artist, online or locked genres', () => {
  seedLearned();
  learnerState(true);
  saveTrackGenres('fl-online', 'lastfm', [{ name: 'rock', count: 50 }]);
  refreshFeatureMap();
  const ids = ['fl-own', 'fl-lock', 'fl-online', 'fl-plain', 'fl-same'];
  const snap = () => ids.map((id) => [id, getFeatureMap().byId(id)!.family, styleNames(id), [...getFeatureMap().byId(id)!.styleWeights]]);
  const base = snap();
  for (const id of [...ids, 'fl-bare']) learn(id, [['House', 950]]);
  refreshFeatureMap();
  assert.deepEqual(snap(), base, 'a trusted, confident learned style changes nothing where the tags give a family');
  for (const id of ids) assert.equal(getFeatureMap().byId(id)!.learnable, false, id);
  assert.equal(getFeatureMap().byId('fl-bare')!.learnable, true);
  assert.equal(familyOf('fl-bare'), 'Electronic');
});

test('tagged keeps the vote without learned tags', () => {
  seedLearned();
  learn('fl-bare', [['House', 900]]);
  for (const trusted of [true, false]) {
    learnerState(trusted);
    refreshFeatureMap();
    const t = getFeatureMap().byId('fl-bare')!;
    assert.equal(t.tagged.family, null);
    assert.equal(t.tagged.source, null);
    assert.deepEqual(t.tagged.styles, []);
    assert.equal(t.family, 'Electronic', 'a song with no family gets the learned one, trusted or not');
    assert.deepEqual(styleNames('fl-bare'), ['House']);
  }
});

test('a trusted learner cannot change an album\'s family, even where the admin locked the album genre', () => {
  item('fk-artist', 'artist');
  item('fk-al', 'album', { parent: 'fk-artist', genres: ['Pop'], locked: ['genres'] });
  item('fk-1', 'track', { parent: 'fk-al', grandparent: 'fk-artist' });
  item('fk-2', 'track', { parent: 'fk-al', grandparent: 'fk-artist', genres: ['Pop'] });
  learn('fk-1', [['Classical', 1000]]);
  learn('fk-2', [['Classical', 1000], ['Christmas', 1000]]);
  learnerState(true);
  refreshFeatureMap();
  for (const id of ['fk-1', 'fk-2']) {
    const t = getFeatureMap().byId(id)!;
    assert.equal(t.family, 'Pop', id);
    assert.deepEqual(styleNames(id), ['Pop'], id);
    assert.equal(t.learnable, false, id);
    assert.equal(t.christmas, false, `${id}: no learned Christmas on a song with a family`);
  }
});

test('learned Christmas flags a song with no family only when the learner is trusted, not against an override, and not its album-mates', () => {
  item('fx-artist', 'artist');
  item('fx-al', 'album', { parent: 'fx-artist' });
  item('fx-1', 'track', { parent: 'fx-al', grandparent: 'fx-artist' });
  item('fx-2', 'track', { parent: 'fx-al', grandparent: 'fx-artist' });
  item('fx-3', 'track', { parent: 'fx-al', grandparent: 'fx-artist' });
  const xmas = (id: string) => getFeatureMap().byId(id)!.christmas;
  learn('fx-1', [['Pop', 500], ['Christmas', 900]]);
  learnerState(false);
  refreshFeatureMap();
  assert.equal(getFeatureMap().byId('fx-1')!.learnedChristmas, true, 'predicted');
  assert.equal(xmas('fx-1'), false, 'an untrusted learner never flags Christmas');
  assert.equal(familyOf('fx-1'), 'Pop', 'its style still fills the gap');
  learnerState(true);
  refreshFeatureMap();
  assert.equal(xmas('fx-1'), true);
  assert.equal(getFeatureMap().byId('fx-1')!.tagged.christmas, false);
  assert.equal(xmas('fx-2'), false);
  learn('fx-2', [['Christmas', 900]]); // two of three would pass the half rule if learned counted
  refreshFeatureMap();
  assert.equal(xmas('fx-2'), true);
  assert.equal(xmas('fx-3'), false, 'learned tracks never push the album over half');
  db.run("UPDATE items SET occasion = 'none' WHERE id = 'fx-1'");
  refreshFeatureMap();
  assert.equal(xmas('fx-1'), false, 'track override none blocks it');
  assert.equal(xmas('fx-2'), true);
  db.run("UPDATE items SET occasion = 'none' WHERE id = 'fx-al'");
  refreshFeatureMap();
  assert.equal(xmas('fx-2'), false, 'album override none blocks it');
  db.run("UPDATE items SET occasion = NULL WHERE id IN ('fx-al', 'fx-1')");
  // Partial reload keeps tagged.christmas the final pre-learned flag: the album verdict (title text) applies.
  db.run("UPDATE items SET title = 'Christmas Carols' WHERE id = 'fx-al'");
  refreshFeatureMap();
  assert.equal(getFeatureMap().byId('fx-3')!.tagged.christmas, true);
  assert.equal(xmas('fx-1'), true);
  assert.equal(getFeatureMap().byId('fx-1')!.tagged.christmas, true);
  db.run("UPDATE items SET occasion = 'none' WHERE id = 'fx-2'");
  invalidate(['fx-2']);
  const m = getFeatureMap();
  assert.equal(m.byId('fx-2')!.christmas, false);
  assert.equal(m.byId('fx-2')!.tagged.christmas, false);
  assert.equal(m.byId('fx-1')!.tagged.christmas, true);
});

test('a learner state saved before learner version 2 (no high-confidence count) is not trusted: no learned Christmas', () => {
  item('fv-artist', 'artist');
  item('fv-al', 'album', { parent: 'fv-artist' });
  item('fv-1', 'track', { parent: 'fv-al', grandparent: 'fv-artist' });
  learn('fv-1', [['Pop', 500], ['Christmas', 900]]);
  setLearnerState({ version: 1, soundVersion: 1, examples: 100, labelHash: 1, fullAt: 0, trusted: true, accuracy: 0.9, highAccuracy: 0.95, samples: 100, predicted: 10 });
  refreshFeatureMap();
  assert.equal(getFeatureMap().byId('fv-1')!.christmas, false);
  assert.equal(familyOf('fv-1'), 'Pop');
});

test('learned tags are ignored when online tags carry a family even if the album decides the family', () => {
  item('fo-artist', 'artist');
  item('fo-al', 'album', { parent: 'fo-artist', genres: ['Rock'] });
  item('fo-t', 'track', { parent: 'fo-al', grandparent: 'fo-artist' });
  saveTrackGenres('fo-t', 'lastfm', [{ name: 'rock', count: 50 }, { name: 'house', count: 50 }]);
  learn('fo-t', [['House', 900]]);
  learnerState(true);
  refreshFeatureMap();
  const t = getFeatureMap().byId('fo-t')!;
  assert.equal(t.tagged.source, 'album', 'the album decides the family here');
  assert.equal(t.family, 'Rock');
  assert.deepEqual(t.styles, t.tagged.styles);
  assert.equal(t.learnable, false);
});
