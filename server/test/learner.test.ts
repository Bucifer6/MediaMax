import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap, invalidate } = await import('../src/services/music/featureMap.ts');
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_VERSION, SOUND_DIM } = await import('../src/services/dj/sound.ts');
const { getLearnerState, setLearnerState } = await import('../src/services/music/learnerState.ts');
const { setKv } = await import('../src/services/settings.ts');
const L = await import('../src/services/music/learner.ts');

const now = new Date().toISOString();
const LIB = 'ln-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', now);
db.insert('items', { id: 'ln-artist', library_id: LIB, type: 'artist', title: 'A', sort_title: 'a', added_at: now, updated_at: now });

/** Seeded PRNG (mulberry32) and a roughly normal draw. */
function prng(seed: number) {
  let a = seed;
  const uni = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { uni, norm: () => uni() + uni() + uni() + uni() - 2 };
}

const FAMILIES = ['Rock', 'Techno', 'Jazz'] as const;
const centres = FAMILIES.map((_, f) => {
  const r = prng(100 + f);
  return Array.from({ length: SOUND_DIM }, () => (r.uni() - 0.5) * 8);
});
const sample = (cluster: number, r: ReturnType<typeof prng>, sd = 0.5) => centres[cluster].map((c) => c + r.norm() * sd);

function addAlbum(id: string, genres: string | null) {
  db.insert('items', { id, library_id: LIB, type: 'album', title: id, sort_title: id, parent_id: 'ln-artist', genres: genres ?? '[]', added_at: now, updated_at: now });
}
function addTrack(id: string, album: string, vec: number[], o: { genres?: string; title?: string } = {}) {
  db.insert('items', { id, library_id: LIB, type: 'track', title: o.title ?? id, sort_title: id, parent_id: album, grandparent_id: 'ln-artist', genres: o.genres ?? '[]', duration_ms: 1000, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/m/${id}.mp3`, container: 'mp3', duration_ms: 1000, size: 1, mtime: 1 });
  setSound(id, vec);
}
function setSound(id: string, vec: number[]) {
  db.run('INSERT OR REPLACE INTO track_sound (item_id, media_mtime, version, vector, analyzed_at, error) VALUES (?, 1, ?, ?, ?, NULL)', id, SOUND_VERSION, encodeVector(vec), now);
}

// 30 albums of 10 tracks: 0-11 Rock, 12-20 Techno, 21-27 Jazz, 28 untagged (sounds Techno), 29 a compilation tagged Rock that sounds Techno.
const albumOf = (a: number) => `ln-al${a}`;
const albumCluster = (a: number) => (a < 12 ? 0 : a < 21 ? 1 : a < 28 ? 2 : 1);
const albumGenre = (a: number) => (a === 28 ? null : a === 29 ? 'Rock' : FAMILIES[albumCluster(a)]);
const original = new Map<string, number[]>();
const trackIds: string[] = [];
const OWN_DIFFERING = ['ln-t0-0', 'ln-t1-0', 'ln-t2-0']; // Rock albums' tracks that carry their own Jazz tag but sound Rock
db.tx(() => {
  const r = prng(7);
  for (let a = 0; a < 30; a++) {
    addAlbum(albumOf(a), albumGenre(a) ? JSON.stringify([albumGenre(a)]) : null);
    for (let t = 0; t < 10; t++) {
      const id = `ln-t${a}-${t}`;
      const vec = sample(albumCluster(a), r);
      original.set(id, vec);
      trackIds.push(id);
      addTrack(id, albumOf(a), vec, OWN_DIFFERING.includes(id) ? { genres: '["Jazz"]' } : {});
    }
  }
});

/** Back to the fixture as built: vectors, labels, no learned or online rows, no state. */
function restore() {
  db.tx(() => {
    for (const [id, vec] of original) setSound(id, vec);
    for (let a = 0; a < 30; a++) db.run('UPDATE items SET genres = ? WHERE id = ?', albumGenre(a) ? JSON.stringify([albumGenre(a)]) : '[]', albumOf(a));
    db.run("UPDATE items SET occasion = NULL, genres = '[]' WHERE type = 'track'");
    for (const id of OWN_DIFFERING) db.run("UPDATE items SET genres = '[\"Jazz\"]' WHERE id = ?", id);
    db.run('DELETE FROM track_genres');
    // Every fourth track of a tagged album also has an online recording tag for the album's style: these are the held-out examples.
    for (let a = 0; a < 28; a++)
      for (let t = 2; t < 10; t += 4) db.run("INSERT INTO track_genres (item_id, source, tag, count) VALUES (?, 'lastfm', ?, 100)", `ln-t${a}-${t}`, albumGenre(a));
  });
  setKv('musicLearner', null);
  refreshFeatureMap();
}
const learnedRows = () => db.all<{ item_id: string }>("SELECT DISTINCT item_id FROM track_genres WHERE source = 'learned'").map((r) => r.item_id);
const familyOf = (id: string) => getFeatureMap().byId(id)!.family;
const idxOf = (id: string) => getFeatureMap().byId(id)!.idx;

test('no model below 200 examples or with one family', () => {
  restore();
  assert.ok(L.buildModel(getFeatureMap()), 'the full fixture trains');
  // Drop the sound of every odd album: about 150 examples remain, still three families.
  db.run('UPDATE track_sound SET error = ? WHERE item_id IN (SELECT id FROM items WHERE parent_id IN (' + [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29].map((a) => `'${albumOf(a)}'`).join(',') + '))', 'x');
  refreshFeatureMap();
  assert.equal(L.buildModel(getFeatureMap()), null);
  // Plenty of examples, one family.
  restore();
  db.run("UPDATE items SET genres = '[\"Rock\"]' WHERE type = 'album'");
  db.run("UPDATE items SET genres = '[]' WHERE type = 'track'");
  db.run('DELETE FROM track_genres');
  refreshFeatureMap();
  assert.equal(L.buildModel(getFeatureMap()), null);
});

test('an untagged song is predicted from songs on other albums', () => {
  restore();
  const map = getFeatureMap();
  const model = L.buildModel(map)!;
  const p = L.predict(model, map, idxOf('ln-t28-3'))!;
  assert.equal(p.family, 'Electronic');
  assert.ok(p.confidence >= 0.8, `confidence ${p.confidence}`);
  assert.ok(p.styles.length >= 1 && p.styles.length <= L.MAX_LEARNED_STYLES);
  assert.equal(p.styles[0].name, 'Techno');
  assert.equal(p.christmas, 0);
});

test('a mis-tagged compilation is predicted from other albums, not its own', () => {
  restore();
  const map = getFeatureMap();
  const model = L.buildModel(map)!;
  for (let t = 0; t < 10; t++) {
    const p = L.predict(model, map, idxOf(`ln-t29-${t}`))!;
    assert.equal(p.family, 'Electronic', `track ${t}: ${p.family} at ${p.confidence}`);
    assert.ok(p.confidence >= 0.8);
  }
});

test('clean clusters evaluate as trusted', () => {
  restore();
  const map = getFeatureMap();
  const e = L.evaluate(L.buildModel(map)!, map);
  assert.ok(e.accuracy >= 0.9, `accuracy ${e.accuracy}`);
  assert.ok(e.highAccuracy >= 0.9, `high accuracy ${e.highAccuracy}`);
  assert.ok(e.highSamples >= 50, `high samples ${e.highSamples}`);
  assert.ok(e.samples >= e.highSamples);
});

test('learnStyles writes predictions only where they may count', async () => {
  restore();
  // An online recording tag with a family rules the track out; so does an own differing tag.
  db.run("INSERT INTO track_genres (item_id, source, tag, count) VALUES ('ln-t28-0', 'lastfm', 'Jazz', 100)");
  const progress: number[] = [];
  const r = await L.learnStyles((p) => progress.push(p));
  assert.equal(r.full, true);
  assert.ok(r.predicted > 0);
  assert.ok(progress.length > 0 && progress.every((p, i) => p >= 0 && p <= 100 && (i === 0 || p >= progress[i - 1])), progress.join(','));
  const state = getLearnerState()!;
  assert.equal(state.trusted, true);
  assert.equal(state.version, L.LEARNER_VERSION);
  const rows = new Set(learnedRows());
  for (const id of OWN_DIFFERING) assert.ok(!rows.has(id), `${id} has its own tag`);
  assert.ok(!rows.has('ln-t28-0'), 'online family tag');
  assert.ok(rows.has('ln-t28-1'), 'untagged track predicted');
  // Album-labelled tracks get rows only at high confidence: the Rock album's tracks sound Rock, so they do; none is stored below 0.8.
  for (const row of db.all<{ item_id: string; count: number }>("SELECT item_id, MAX(count) count FROM track_genres WHERE source = 'learned' GROUP BY item_id")) {
    const t = getFeatureMap().byId(row.item_id)!;
    if (t.tagged.family) assert.ok(row.count >= 800, `${row.item_id} stored at ${row.count}`);
  }
  const map = getFeatureMap();
  assert.equal(familyOf('ln-t29-4'), 'Electronic', 'compilation tracks follow what they sound like');
  assert.equal(map.byId('ln-t0-0')!.family, 'Jazz', 'a differing own tag keeps its family');
  assert.equal(map.byId('ln-t5-5')!.family, 'Rock');
});

test('the stored counts of a prediction sum to its confidence', async () => {
  restore();
  // Two Techno-like styles on the neighbours: the prediction splits over both.
  db.run("UPDATE items SET genres = '[\"House\"]' WHERE id IN (?, ?, ?, ?)", albumOf(12), albumOf(13), albumOf(14), albumOf(15));
  refreshFeatureMap();
  const map = getFeatureMap();
  const model = L.buildModel(map)!;
  const p = L.predict(model, map, idxOf('ln-t28-1'))!;
  assert.ok(p.styles.length >= 2, `styles ${p.styles.map((s) => s.name)}`);
  await L.learnStyles(undefined, { force: true });
  const rows = db.all<{ count: number }>("SELECT count FROM track_genres WHERE item_id = 'ln-t28-1' AND source = 'learned' AND tag != 'Christmas'");
  assert.ok(rows.length >= 2);
  const sum = rows.reduce((a, r) => a + r.count, 0);
  assert.ok(Math.abs(sum - Math.round(1000 * p.confidence)) <= 2, `sum ${sum} vs ${1000 * p.confidence}`);
});

test('Christmas is learned only with enough examples', async () => {
  // 3 flagged tracks in each of several Techno albums (under half, so the album rule stays out), all sounding like the target.
  const flag = (n: number) => {
    restore();
    const r = prng(55);
    const base = original.get('ln-t28-1')!;
    let k = 0;
    db.tx(() => {
      for (let a = 12; a < 21 && k < n; a++)
        for (let t = 0; t < 3 && k < n; t++, k++) {
          const id = `ln-t${a}-${t}`;
          setSound(id, base.map((v) => v + r.norm() * 0.02));
          db.run("UPDATE items SET occasion = 'christmas' WHERE id = ?", id);
        }
    });
    refreshFeatureMap();
  };
  flag(25);
  const map = getFeatureMap();
  assert.equal(L.predict(L.buildModel(map)!, map, idxOf('ln-t28-1'))!.christmas > 0.8, true);
  await L.learnStyles(undefined, { force: true });
  assert.equal(getFeatureMap().byId('ln-t28-1')!.christmas, true);
  assert.equal(getFeatureMap().byId('ln-t28-1')!.tagged.christmas, false);
  // Fewer than CHRISTMAS_MIN_EXAMPLES: no Christmas, though every neighbour of the target is flagged (15 = K).
  flag(15);
  const m2 = getFeatureMap();
  assert.equal(L.predict(L.buildModel(m2)!, m2, idxOf('ln-t28-1'))!.christmas, 0);
  await L.learnStyles(undefined, { force: true });
  assert.equal(getFeatureMap().byId('ln-t28-1')!.christmas, false);
  assert.equal(getFeatureMap().byId('ln-t28-1')!.learnedChristmas, false);
});

test('a noisy library is not trusted and album genres stand', async () => {
  restore();
  const r = prng(999);
  db.tx(() => { for (const id of original.keys()) setSound(id, Array.from({ length: SOUND_DIM }, () => r.norm())); });
  refreshFeatureMap();
  const res = await L.learnStyles(undefined, { force: true });
  assert.equal(res.full, true);
  assert.equal(getLearnerState()!.trusted, false);
  assert.ok(res.accuracy === null || res.accuracy < 0.7, `accuracy ${res.accuracy}`);
  const map = getFeatureMap();
  assert.equal(map.byId('ln-t5-5')!.family, 'Rock');
  assert.equal(map.byId('ln-t15-5')!.family, 'Electronic');
  assert.equal(map.byId('ln-t25-5')!.family, 'Jazz');
});

test('the second run without changes is incremental; more examples or a new learner version retrain everything', async () => {
  restore();
  assert.equal((await L.learnStyles()).full, true);
  const first = getLearnerState()!;
  const again = await L.learnStyles();
  assert.equal(again.full, false);
  assert.equal(getLearnerState()!.fullAt, first.fullAt);
  assert.equal(getLearnerState()!.examples, first.examples);
  // A new untagged song is predicted without a full run.
  const r = prng(31);
  db.tx(() => addTrack('ln-new', albumOf(28), sample(2, r)));
  invalidate(['ln-new']);
  refreshFeatureMap();
  assert.ok(!learnedRows().includes('ln-new'));
  const inc = await L.learnStyles();
  assert.equal(inc.full, false);
  assert.ok(inc.predicted >= 1 && inc.predicted <= 3, `predicted ${inc.predicted}`); // a borderline song may tip over as the statistics shift
  assert.ok(learnedRows().includes('ln-new'));
  assert.equal(getFeatureMap().byId('ln-new')!.family, 'Jazz');
  // 2% more labelled examples: full run.
  db.tx(() => { for (let i = 0; i < 10; i++) addTrack(`ln-more-${i}`, albumOf(0), sample(0, r)); });
  refreshFeatureMap();
  assert.equal((await L.learnStyles()).full, true);
  // A new learner version: full run.
  setLearnerState({ ...getLearnerState()!, version: L.LEARNER_VERSION - 1 });
  assert.equal((await L.learnStyles()).full, true);
  assert.equal(getLearnerState()!.version, L.LEARNER_VERSION);
  // Changed labels wait a week.
  db.run("UPDATE items SET genres = '[\"Jazz\"]' WHERE id = ?", albumOf(0));
  refreshFeatureMap();
  assert.equal((await L.learnStyles()).full, false);
  setLearnerState({ ...getLearnerState()!, fullAt: Date.now() - (L.RETRAIN_DAYS + 1) * 86400_000 });
  assert.equal((await L.learnStyles()).full, true);
});

test('a song deleted during a run is skipped without an error', async () => {
  restore();
  let early = false, late = false;
  const r = await L.learnStyles((p) => {
    if (!early && p >= 1 && p <= 79) {
      // Prediction phase: the song is not predicted yet and the map reloads without it (byId is undefined).
      early = true;
      db.run("DELETE FROM items WHERE id = 'ln-t29-9'");
      invalidate(['ln-t29-9']);
      assert.equal(getFeatureMap().byId('ln-t29-9'), undefined);
    } else if (!late && p > 80) {
      // Evaluation phase: its prediction is already collected, so the save must skip it.
      late = true;
      db.run("DELETE FROM items WHERE id = 'ln-t28-2'");
    }
  });
  assert.ok(early && late, `callbacks ran: ${early} ${late}`);
  assert.equal(r.full, true);
  const rows = learnedRows();
  assert.ok(!rows.includes('ln-t29-9'));
  assert.ok(!rows.includes('ln-t28-2'));
  assert.ok(rows.includes('ln-t28-4'));
});

test('3000 examples and 3000 targets are learned in under 10 s', async () => {
  db.run('DELETE FROM items WHERE type != ? AND library_id = ?', 'artist', LIB);
  db.run('DELETE FROM track_genres');
  setKv('musicLearner', null);
  const r = prng(4242);
  db.tx(() => {
    for (let a = 0; a < 600; a++) {
      const tagged = a < 300;
      addAlbum(`ln-big${a}`, tagged ? JSON.stringify([FAMILIES[a % 3]]) : null);
      for (let t = 0; t < 10; t++) addTrack(`ln-big${a}-${t}`, `ln-big${a}`, sample(a % 3, r));
    }
  });
  refreshFeatureMap();
  const t0 = performance.now();
  const res = await L.learnStyles(undefined, { force: true });
  getFeatureMap();
  const ms = performance.now() - t0;
  console.log(`learned 3000 examples + 3000 targets in ${Math.round(ms)} ms (predicted ${res.predicted})`);
  assert.ok(res.predicted >= 2900);
  assert.ok(ms < 10_000, `${ms} ms`);
});
