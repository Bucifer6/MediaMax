// Radio stays fresh across sessions: songs the listener played in the last 7 days are kept out (they come back, least
// recently played first, only when too little else is left), older plays count against a song a little, a song radio
// still starts with its seed, and a Christmas radio still plays carols first.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { recentlyHeard, heardPenalty, isRecent, HEARD_MAX_PENALTY } = await import('../src/services/dj/heard.ts');

const DAY = 86_400_000;
const iso = new Date().toISOString();
const LIB = 'rv-lib';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', iso);

/** An album of n tracks (`<id>-t0` …) by `artist` in `genre`, each with a media row. */
function album(id: string, artist: string, genre: string, n: number, lib = LIB): string[] {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: lib, type: 'artist', title: artist, sort_title: artist, added_at: iso, updated_at: iso });
  db.insert('items', { id, library_id: lib, type: 'album', title: id, sort_title: id, parent_id: artist, genres: JSON.stringify([genre]), added_at: iso, updated_at: iso });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = `${id}-t${i}`;
    db.insert('items', { id: t, library_id: lib, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: iso, updated_at: iso });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    ids.push(t);
  }
  return ids;
}

/** A play of `itemId` by `userId` that started `daysAgo` days before `at`; returns its start in ms. */
function play(userId: string, itemId: string, daysAgo: number, at = Date.now()): number {
  const ms = at - daysAgo * DAY;
  db.run('INSERT INTO play_history (user_id, item_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?)', userId, itemId, new Date(ms).toISOString(), 'file', 'web');
  return ms;
}

/** A seeded PRNG (mulberry32), so a radio's random choices are reproducible. */
function seeded(n: number): () => number {
  let a = n >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 40 Rock tracks over 4 albums and artists; 12 Bluegrass; a Jazz album; 16 carols.
const rock = ['a', 'b', 'c', 'd'].flatMap((k) => album(`rv-rock-${k}`, `rv-rocker-${k}`, 'Rock', 10));
const grass = ['a', 'b', 'c'].flatMap((k) => album(`rv-grass-${k}`, `rv-picker-${k}`, 'Bluegrass', 4));
const jazz = album('rv-jazz', 'rv-jazzer', 'Jazz', 8);
const carols = ['a', 'b'].flatMap((k) => album(`rv-carols-${k}`, `rv-choir-${k}`, 'Christmas', 8));
// A smaller Christmas library (under CHRISTMAS_MIN carols, so they come first rather than alone) with its own Rock.
const LIB2 = 'rv-lib2';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB2, 'Music 2', 'music', '[]', iso);
const fewRock = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].flatMap((k) => album(`rv-few-rock-${k}`, `rv-few-rocker-${k}`, 'Rock', 5, LIB2));
const fewCarols = ['a', 'b'].flatMap((k) => album(`rv-few-carols-${k}`, `rv-few-choir-${k}`, 'Christmas', 5, LIB2));
// An album whose favourite track the listener played yesterday.
const soul = album('rv-soul', 'rv-soulster', 'Soul', 6);
refreshFeatureMap();

test("recentlyHeard reads one user's last play per song within 60 days", async () => {
  const a = await createUser({ username: 'rv-heard-a', password: 'pass1234' });
  const b = await createUser({ username: 'rv-heard-b', password: 'pass1234' });
  const now = Date.now();
  const day1 = play(a.id, rock[0], 1, now);
  play(a.id, rock[1], 31, now);
  const day30 = play(a.id, rock[1], 30, now); // the later of two plays counts
  play(a.id, rock[2], 90, now); // too long ago
  play(b.id, rock[3], 1, now); // someone else's
  const heard = recentlyHeard(a.id, now);
  assert.deepEqual([...heard.entries()].sort(), [[rock[0], day1], [rock[1], day30]].sort());
});

test('heardPenalty: 0.25 under 7 days and at 7 days, about 0.125 at 33.5 days, 0 at 60 days and with no play', () => {
  const now = Date.now();
  assert.equal(HEARD_MAX_PENALTY, 0.25);
  assert.equal(heardPenalty(now - 2 * DAY, now), 0.25);
  assert.equal(heardPenalty(now - 7 * DAY, now), 0.25);
  assert.ok(Math.abs(heardPenalty(now - 33.5 * DAY, now) - 0.125) < 1e-9);
  assert.equal(heardPenalty(now - 60 * DAY, now), 0);
  assert.equal(heardPenalty(now - 90 * DAY, now), 0);
  assert.equal(heardPenalty(undefined, now), 0);
  assert.equal(isRecent(now - 6.9 * DAY, now), true);
  assert.equal(isRecent(now - 7 * DAY, now), false);
  assert.equal(isRecent(undefined, now), false);
});

test('a radio leaves out songs played in the last 7 days', async () => {
  const u = await createUser({ username: 'rv-fresh', password: 'pass1234' });
  const recent = rock.filter((_, i) => i % 4 === 0); // 10 tracks spread over the 4 albums
  for (const id of recent) play(u.id, id, 2);
  const mix = buildMix(u, { genres: ['Rock'], count: 20, libraryId: LIB }, undefined, { random: seeded(1) });
  assert.equal(mix.tracks.length, 20);
  const got = mix.tracks.map((t) => t.item.id);
  assert.deepEqual(got.filter((id) => recent.includes(id)), [], 'no song heard this week');
});

test('songs heard 10 days ago come after songs not heard lately', async () => {
  const u = await createUser({ username: 'rv-older', password: 'pass1234' });
  const unheard = rock.filter((_, i) => i % 4 === 1);
  for (const id of rock) if (!unheard.includes(id)) play(u.id, id, 10);
  // The start is any song not heard this week; every pick after it is a weighted draw in which an older play counts
  // against a song. 30 of the 40 songs were heard, so a radio that forgot the plays would pick them 3 times out of 4.
  let picks = 0, heard = 0;
  for (let n = 1; n <= 30; n++) {
    const mix = buildMix(u, { genres: ['Rock'], count: 8, artistGap: 0, libraryId: LIB }, undefined, { random: seeded(n) });
    for (const t of mix.tracks.slice(1)) {
      picks++;
      if (!unheard.includes(t.item.id)) heard++;
    }
  }
  assert.ok(heard / picks <= 0.1, `${heard} of ${picks} songs were heard 10 days ago`);
});

test('when every song was played this week, the radio still plays, least recently played first', async () => {
  const u = await createUser({ username: 'rv-all-heard', password: 'pass1234' });
  // grass[0] 6 days ago … grass[11] 1.6 days ago.
  grass.forEach((id, i) => play(u.id, id, 6 - i * 0.4));
  const newest = grass.slice(-3);
  for (const n of [1, 2, 3, 4, 5]) {
    const mix = buildMix(u, { genres: ['Bluegrass'], count: 6 }, undefined, { random: seeded(n) });
    assert.equal(mix.tracks.length, 6, `radio ${n}: still plays`);
    assert.ok(!newest.includes(mix.tracks[0].item.id), `radio ${n}: starts with ${mix.tracks[0].item.id}, one of the 3 most recently played`);
  }
});

test('a song radio starts with its seed even when it was played yesterday', async () => {
  const u = await createUser({ username: 'rv-seed', password: 'pass1234' });
  play(u.id, jazz[3], 1);
  const mix = buildMix(u, { seedItemId: jazz[3], count: 6 }, undefined, { random: seeded(2) });
  assert.equal(mix.tracks[0].item.id, jazz[3]);
});

test('Christmas songs still come first when all of them were heard this week', async () => {
  const u = await createUser({ username: 'rv-xmas', password: 'pass1234' });
  carols.forEach((id, i) => play(u.id, id, 1 + i * 0.3));
  for (const n of [3, 4, 5]) {
    const mix = buildMix(u, { occasion: 'christmas', count: 10, libraryId: LIB }, undefined, { random: seeded(n) });
    const first = mix.tracks.slice(0, 5).map((t) => t.item.id);
    assert.equal(first.length, 5);
    assert.deepEqual(first.filter((id) => !carols.includes(id)), [], `radio ${n}: carols first`);
  }
});

test('with fewer carols than a Christmas-only radio needs, carols heard this week still come before other music', async () => {
  const u = await createUser({ username: 'rv-few-xmas', password: 'pass1234' });
  const req = { seedItemId: fewRock[0], occasion: 'christmas' as const, count: 8, libraryId: LIB2 };
  const carolsIn = (m: ReturnType<typeof buildMix>) => m.tracks.slice(1).filter((t) => fewCarols.includes(t.item.id)).length;
  const before = [1, 2, 3].map((n) => carolsIn(buildMix(u, req, undefined, { random: seeded(n) })));
  assert.ok(before.every((n) => n > 0), `carols with no plays: ${before}`);
  for (const id of fewCarols) play(u.id, id, 2);
  const after = [1, 2, 3].map((n) => carolsIn(buildMix(u, req, undefined, { random: seeded(n) })));
  assert.deepEqual(after, before, 'the same carols as before they were heard');
});

test('an album radio starts with a song not heard this week', async () => {
  const u = await createUser({ username: 'rv-album-seed', password: 'pass1234' });
  db.run('INSERT INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', u.id, soul[2]);
  db.run('INSERT INTO user_data (user_id, item_id, rating) VALUES (?, ?, 9)', u.id, soul[4]);
  assert.equal(buildMix(u, { seedItemId: 'rv-soul', count: 4 }, undefined, { random: seeded(1) }).tracks[0].item.id, soul[2], 'the favourite, unheard');
  play(u.id, soul[2], 1);
  assert.equal(buildMix(u, { seedItemId: 'rv-soul', count: 4 }, undefined, { random: seeded(1) }).tracks[0].item.id, soul[4], 'the best of the rest');
  // Every track heard this week: the least recently played.
  soul.forEach((id, i) => { if (id !== soul[2]) play(u.id, id, 1.5 - i * 0.1); });
  play(u.id, soul[0], 3);
  assert.equal(buildMix(u, { seedItemId: 'rv-soul', count: 4 }, undefined, { random: seeded(1) }).tracks[0].item.id, soul[0]);
});

const { sampleTop } = await import('../src/services/dj/sample.ts');
const items = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ x: i, s: 1 - i * 0.03 }));

test('sampleTop returns the best when random is 0', () => {
  assert.equal(sampleTop(items, 6, 0.05, () => 0), 0);
  assert.equal(sampleTop([...items].reverse(), 6, 0.05, () => 0), 0);
});

test('sampleTop never returns anything outside the top k', () => {
  const r = seeded(11);
  for (let i = 0; i < 1000; i++) assert.ok((sampleTop(items, 3, 5, r) as number) < 3);
});

test('sampleTop favours higher scores', () => {
  const r = seeded(5);
  const n = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 2000; i++) n[sampleTop(items, 8, 0.05, r) as number]++;
  assert.ok(n[0] > n[4], `top drawn ${n[0]}, 5th ${n[4]}`);
});

test('sampleTop of an empty list is null', () => {
  assert.equal(sampleTop([], 5, 0.05, Math.random), null);
  assert.equal(sampleTop(items, 0, 0.05, Math.random), null);
});

test('the same song radio twice gives different songs in the same style', async () => {
  const u = await createUser({ username: 'rv-variety', password: 'pass1234' });
  const LIB3 = 'rv-lib3';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB3, 'Music 3', 'music', '[]', iso);
  const g = (name: string) => ['a', 'b', 'c', 'd'].flatMap((k) => album(`rv3-${name}-${k}`, `rv3-${name}-artist-${k}`, name, 10, LIB3));
  const pop = g('Pop');
  g('Metal');
  g('Folk');
  refreshFeatureMap();
  const seed = pop[0];
  const run = (n: number) => buildMix(u, { seedItemId: seed, count: 25, libraryId: LIB3 }, undefined, { random: seeded(n) }).tracks.map((t) => t.item.id);
  const a = run(1);
  const b = run(2);
  assert.equal(a.length, 25);
  assert.equal(b.length, 25);
  let differ = 0;
  for (let i = 0; i < 25; i++) if (a[i] !== b[i]) differ++;
  assert.ok(differ >= 8, `only ${differ} of 25 differ`);
  for (const ids of [a, b]) for (const id of ids.slice(1)) assert.ok(pop.includes(id), `${id} is not Pop`);
});

// A home for every radio: a genre or occasion radio anchors on its first songs, top-ups stay near them (older clients'
// too, from the first songs of their history), and a steady radio keeps the energy it started at.
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');
const { ANALYSIS_VERSION } = await import('../src/services/dj/analysis.ts');

/** Analysis (identical timbre and tempo) for each track, with a sound vector whose strong dimension is `hot`. */
function analyse(ids: string[], energy: (i: number) => number, hot: number | null) {
  ids.forEach((id, i) => {
    db.insert('track_analysis', { item_id: id, media_mtime: 1, version: ANALYSIS_VERSION, analyzed_at: iso, timbre: JSON.stringify([1, 0.2, 0.1, 0.3]), bpm: 120, energy: energy(i), camelot: '8A' });
    if (hot != null) {
      const v = Array.from({ length: SOUND_DIM }, (_, d) => (d === hot ? 1 : 0));
      db.insert('track_sound', { item_id: id, media_mtime: 1, version: SOUND_VERSION, vector: encodeVector(v), analyzed_at: iso, error: null });
    }
  });
}
// Two Rock sound clusters of 100 songs each, 10 albums and artists apiece.
const LIB4 = 'rv-lib4';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB4, 'Music 4', 'music', '[]', iso);
const clusterA = 'abcdefghij'.split('').flatMap((k) => album(`rv4-a-${k}`, `rv4-a-artist-${k}`, 'Rock', 10, LIB4));
const clusterB = 'abcdefghij'.split('').flatMap((k) => album(`rv4-b-${k}`, `rv4-b-artist-${k}`, 'Rock', 10, LIB4));
analyse(clusterA, () => 0.5, 0);
analyse(clusterB, () => 0.5, 20);
// 40 Rock songs, each its own album and artist, energy rising evenly from 0.3 to 0.7 (most music sits mid-range).
const LIB5 = 'rv-lib5';
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB5, 'Music 5', 'music', '[]', iso);
const ramp = Array.from({ length: 40 }, (_, i) => album(`rv5-${i}`, `rv5-artist-${i}`, 'Rock', 1, LIB5)[0]);
analyse(ramp, (i) => 0.3 + (0.4 * i) / 39, null);
refreshFeatureMap();

test('a genre radio anchors on its first 3 songs', async () => {
  const u = await createUser({ username: 'rv-home', password: 'pass1234' });
  const mix = buildMix(u, { genres: ['Rock'], count: 10, libraryId: LIB4 }, undefined, { random: seeded(1) });
  assert.equal(mix.tracks.length, 10);
  assert.deepEqual(mix.anchorIds, mix.tracks.slice(0, 3).map((t) => t.item.id));
});

test('a genre radio top-up stays near its start', async () => {
  const u = await createUser({ username: 'rv-home-topup', password: 'pass1234' });
  const req = { genres: ['Rock'], count: 10, libraryId: LIB4 };
  // A radio whose first song is in cluster A.
  let n = 1;
  while (n < 50 && !clusterA.includes(buildMix(u, req, undefined, { random: seeded(n) }).tracks[0].item.id)) n++;
  assert.ok(n < 50, 'no radio of the first 50 seeds starts in cluster A');
  const random = seeded(n);
  let mix = buildMix(u, req, undefined, { random });
  const picks = mix.tracks.map((t) => t.item.id);
  for (let i = 0; i < 4; i++) {
    mix = buildMix(u, { ...req, history: [...picks], anchorIds: mix.anchorIds, energyPct: mix.energyPct }, undefined, { random });
    assert.equal(mix.tracks.length, 10);
    picks.push(...mix.tracks.map((t) => t.item.id));
  }
  const inA = picks.filter((id) => clusterA.includes(id)).length;
  assert.equal(picks.length, 50);
  assert.ok(inA >= 40, `${inA} of 50 in cluster A`);
  // Three songs from cluster B queued by hand: the next top-up still heads back to where the radio started.
  const detour = clusterB.slice(0, 3);
  mix = buildMix(u, { ...req, history: [...picks, ...detour], anchorIds: mix.anchorIds, energyPct: mix.energyPct }, undefined, { random });
  const back = mix.tracks.filter((t) => clusterA.includes(t.item.id)).length;
  assert.ok(back >= 8, `${back} of 10 back in cluster A after a detour`);
});

test('an old client top-up (history only) anchors on the first songs of the history', async () => {
  const u = await createUser({ username: 'rv-home-old', password: 'pass1234' });
  const history = [clusterA[0], clusterA[11], clusterA[22], clusterA[33], clusterA[44]];
  const mix = buildMix(u, { genres: ['Rock'], history, count: 10, libraryId: LIB4 }, undefined, { random: seeded(3) });
  assert.equal(mix.tracks.length, 10);
  assert.deepEqual(mix.anchorIds, history.slice(0, 3));
});

test('a DJ session request for a genre anchors on its own first songs, not on the session so far', async () => {
  const u = await createUser({ username: 'rv-home-session', password: 'pass1234' });
  // Songs from an earlier, unrelated request in the session, then the last few played.
  const history = [clusterB[0], clusterB[11], clusterB[22], clusterA[0], clusterA[11], clusterA[22]];
  const req = { genres: ['Rock'], history, count: 10, mode: 'mix' as const, libraryId: LIB4 };
  const mix = buildMix(u, req, undefined, { random: seeded(5), anchorOnHistory: false });
  assert.equal(mix.tracks.length, 10);
  assert.deepEqual(mix.anchorIds, mix.tracks.slice(0, 3).map((t) => t.item.id));
  // /dj/mix keeps anchoring older apps' top-ups on the first songs of their history.
  assert.deepEqual(buildMix(u, req, undefined, { random: seeded(5) }).anchorIds, history.slice(0, 3));
});

test('a DJ session request whose last song cannot be an anchor anchors on its own first songs, not the session\'s oldest', async () => {
  const u = await createUser({ username: 'rv-home-session-hidden', password: 'pass1234' });
  // Your DJ sends the last song played as the anchor; here it is not one the listener may hear (or not in the library).
  const history = [clusterB[0], clusterB[11], clusterB[22], clusterA[0], clusterA[11]];
  const req = { history, anchorIds: ['rv-not-a-track'], count: 10, mode: 'mix' as const, libraryId: LIB4 };
  const mix = buildMix(u, req, undefined, { random: seeded(6), anchorOnHistory: false });
  assert.equal(mix.tracks.length, 10);
  assert.deepEqual(mix.anchorIds, mix.tracks.slice(0, 3).map((t) => t.item.id));
});

test('a steady radio keeps its starting energy on top-ups', async () => {
  const u = await createUser({ username: 'rv-home-energy', password: 'pass1234' });
  // The last song is the most energetic one.
  const history = [ramp[5], ramp[8], ramp[39]];
  const mix = buildMix(u, { genres: ['Rock'], history, count: 10, energyPct: 0.2, libraryId: LIB5 }, undefined, { random: seeded(4) });
  assert.equal(mix.tracks.length, 10);
  assert.equal(mix.energyPct, 0.2);
  // ramp[i] is at percentile i / 40 of the library's energies.
  const pct = mix.tracks.map((t) => ramp.indexOf(t.item.id) / ramp.length);
  const mean = pct.reduce((a, b) => a + b, 0) / pct.length;
  assert.ok(mean < 0.45, `mean energy percentile ${mean.toFixed(3)}: ${pct.join(', ')}`);
});

test('an "Anything" mix keeps one style', async () => {
  const u = await createUser({ username: 'rv-anything', password: 'pass1234' });
  const LIB6 = 'rv-lib6';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB6, 'Music 6', 'music', '[]', iso);
  const genreOf = new Map<string, string>();
  ['Pop', 'Metal', 'Folk'].forEach((name, gi) => {
    const ids = 'abcd'.split('').flatMap((k) => album(`rv6-${name}-${k}`, `rv6-${name}-artist-${k}`, name, 10, LIB6));
    analyse(ids, () => 0.5, gi * 8);
    ids.forEach((id) => genreOf.set(id, name));
  });
  refreshFeatureMap();
  const run = (n: number) => buildMix(u, { mode: 'mix', preferFavorites: false, count: 20, libraryId: LIB6 }, undefined, { random: seeded(n) });
  const a = run(1);
  const ids = a.tracks.map((t) => t.item.id);
  assert.equal(ids.length, 20);
  assert.equal(a.anchorIds.length, 3);
  assert.deepEqual(a.anchorIds, ids.slice(0, 3));
  const same = ids.filter((id) => genreOf.get(id) === genreOf.get(ids[0])).length;
  assert.ok(same >= 16, `only ${same} of 20 share the start's genre`);
  const starts = new Set([1, 2, 3, 4, 5, 6].map((n) => run(n).tracks[0].item.id));
  assert.ok(starts.size > 1, 'another seed starts on another song');
  // An old phone's top-up (history only) anchors on the first songs of that history.
  const more = buildMix(u, { mode: 'mix', preferFavorites: false, count: 10, history: ids.slice(0, 10), libraryId: LIB6 }, undefined, { random: seeded(9) });
  assert.deepEqual(more.anchorIds, ids.slice(0, 3));
});

// Radio and DJ mixes draw among the best few; Play as mix (/dj/order) keeps taking the best, as it always has.
const { orderTracks } = await import('../src/services/dj/mix.ts');

test('a mix-mode radio draws among its best few joins, not always the best', async () => {
  const u = await createUser({ username: 'rv-mix-sample', password: 'pass1234' });
  // Cluster A's songs sound, mix and score alike: with a random of 0 the draw takes the best, with 0.999 one further down.
  const run = (r: number) => buildMix(u, { seedItemId: clusterA[0], count: 8, mode: 'mix', libraryId: LIB4 }, undefined, { random: () => r })
    .tracks.map((t) => t.item.id);
  const best = run(0);
  const drawn = run(0.999);
  assert.equal(best.length, 8);
  assert.equal(drawn.length, 8);
  assert.notDeepEqual(drawn, best);
});

test('Play as mix (/dj/order) takes the best join every time, whatever the randomness', async () => {
  const u = await createUser({ username: 'rv-order-greedy', password: 'pass1234' });
  // The same constant added to every score as a tie-break leaves the best where it is; a draw would move with it.
  const order = (r: number) => orderTracks(u, { itemIds: clusterA, startItemId: clusterA[0], limit: 20 }, undefined, { random: () => r }).ids;
  const at0 = order(0);
  assert.equal(at0.length, 20);
  for (const r of [0.5, 0.999]) assert.deepEqual(order(r), at0, `random ${r}`);
});

const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
after(() => app.close());

test('energyPct outside 0–1 is rejected', async () => {
  const u = await createUser({ username: 'rv-home-route', password: 'pass1234' });
  const headers = { authorization: `Bearer ${issueToken(u.id, { deviceId: 'rv-route', deviceName: 'test', platform: 'web' }).token}` };
  const post = (body: object) => app.inject({ method: 'POST', url: '/api/v1/dj/mix', headers, payload: body });
  for (const energyPct of [-0.1, 1.01, '0.5', [0.5]]) {
    const r = await post({ genres: ['Rock'], count: 3, libraryId: LIB5, energyPct });
    assert.equal(r.statusCode, 400, JSON.stringify(energyPct));
    assert.match(r.body, /energyPct must be between 0 and 1/);
  }
  const ok = await post({ genres: ['Rock'], count: 3, libraryId: LIB5, energyPct: 0.3 });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().request.energyPct, 0.3);
  assert.equal(ok.json().request.anchorIds.length, 3);
});

test('/dj/mix takes a history of up to 2,000 ids', async () => {
  const u = await createUser({ username: 'rv-route-history', password: 'pass1234' });
  const headers = { authorization: `Bearer ${issueToken(u.id, { deviceId: 'rv-route-h', deviceName: 'test', platform: 'web' }).token}` };
  const post = (body: object) => app.inject({ method: 'POST', url: '/api/v1/dj/mix', headers, payload: body });
  const history = (n: number) => [...clusterA.slice(0, 50), ...Array.from({ length: n - 50 }, (_, i) => `rv-gone-${i}`)];
  const ok = await post({ genres: ['Rock'], count: 3, libraryId: LIB4, history: history(2000) });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().tracks.length, 3);
  const tooLong = await post({ genres: ['Rock'], count: 3, libraryId: LIB4, history: history(2001) });
  assert.equal(tooLong.statusCode, 400);
  assert.match(tooLong.body, /history must be a list of up to 2000 item ids/);
});

test("/dj/mix: an old client's genre top-up (200 played, no anchorIds or energyPct) anchors on the first songs it played", async () => {
  const u = await createUser({ username: 'rv-route-old', password: 'pass1234' });
  const headers = { authorization: `Bearer ${issueToken(u.id, { deviceId: 'rv-route-o', deviceName: 'test', platform: 'web' }).token}` };
  const history = [...clusterA.slice(0, 100), ...clusterB.slice(0, 50), ...Array.from({ length: 50 }, (_, i) => `rv-gone-${i}`)];
  assert.equal(history.length, 200);
  const r = await app.inject({ method: 'POST', url: '/api/v1/dj/mix', headers, payload: { genres: ['Rock'], count: 10, libraryId: LIB4, history } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().tracks.length, 10);
  assert.ok(r.json().tracks.every((t: { item: { id: string } }) => !history.includes(t.item.id)), 'nothing played again');
  assert.deepEqual(r.json().request.anchorIds, history.slice(0, 3));
});

// Review fixes: the heard penalty counts in full in mix mode, "More like this" lists the closest matches every time,
// and a session that played the whole pool keeps going with the songs it played longest ago.
const { similarSongs } = await import('../src/services/dj/mix.ts');
const { ladderMin } = await import('../src/services/music/similarity.ts');

test('a mix-mode radio picks a song heard 8 days ago clearly less often than one not heard', async () => {
  const u = await createUser({ username: 'rv-mix-heard', password: 'pass1234' });
  const LIB8 = 'rv-lib8';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB8, 'Music 8', 'music', '[]', iso);
  // A seed and six songs that sound, mix and score alike, each its own album and artist; three were heard 8 days ago.
  const ids = Array.from({ length: 7 }, (_, i) => album(`rv8-${i}`, `rv8-artist-${i}`, 'Rock', 1, LIB8)[0]);
  analyse(ids, () => 0.5, 0);
  refreshFeatureMap();
  const [seed, ...rest] = ids;
  const heard = rest.slice(3);
  for (const id of heard) play(u.id, id, 8);
  let heardPicks = 0;
  const runs = 200;
  for (let n = 1; n <= runs; n++) {
    const mix = buildMix(u, { seedItemId: seed, count: 2, mode: 'mix', libraryId: LIB8 }, undefined, { random: seeded(n) });
    assert.equal(mix.tracks.length, 2);
    if (heard.includes(mix.tracks[1].item.id)) heardPicks++;
  }
  // Counted at a tenth of its weight, the penalty left a heard song about a third of the picks; in full, almost none.
  assert.ok(heardPicks <= runs / 20, `a heard song picked ${heardPicks} times of ${runs}`);
});

test('"More like this" lists the closest matches, the same each time, including one heard yesterday', async () => {
  const u = await createUser({ username: 'rv-similar', password: 'pass1234' });
  const LIB7 = 'rv-lib7';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB7, 'Music 7', 'music', '[]', iso);
  // A seed, its sound twin (another artist), and 15 songs of the same genre that sound different.
  const [seed, twin] = [0, 1].map((i) => album(`rv7-${i}`, `rv7-artist-${i}`, 'Soul', 1, LIB7)[0]);
  analyse([seed, twin], () => 0.5, 3);
  const others = Array.from({ length: 15 }, (_, i) => album(`rv7-o${i}`, `rv7-o-artist-${i}`, 'Soul', 1, LIB7)[0]);
  analyse(others, () => 0.5, 30);
  refreshFeatureMap();
  play(u.id, twin, 1);
  const a = similarSongs(u, seed, 6).map((i) => i.id);
  const b = similarSongs(u, seed, 6).map((i) => i.id);
  assert.equal(a.length, 6);
  assert.deepEqual(b, a, 'the same list on every view');
  assert.equal(a[0], twin, 'the closest match, though heard yesterday');
  assert.ok(!a.includes(seed));
});

test('a session that played the whole pool goes on with the songs it played longest ago', async () => {
  const u = await createUser({ username: 'rv-pool-done', password: 'pass1234' });
  const LIB9 = 'rv-lib9';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB9, 'Music 9', 'music', '[]', iso);
  const pool = 'abcdef'.split('').flatMap((k) => album(`rv9-${k}`, `rv9-artist-${k}`, 'Rock', 5, LIB9));
  refreshFeatureMap();
  // Every song was played in this session, in an order unlike the library's.
  const history = [...pool].reverse();
  for (const mode of ['radio', 'mix'] as const) {
    const mix = buildMix(u, { genres: ['Rock'], count: 5, mode, history, libraryId: LIB9 }, undefined, { random: seeded(3) });
    const ids = mix.tracks.map((t) => t.item.id);
    assert.equal(ids.length, 5, `${mode}: still plays`);
    assert.equal(new Set(ids).size, 5, `${mode}: no song twice`);
    // The oldest ladderMin songs come back, and each pick lets the next oldest in.
    const oldest = history.slice(0, ladderMin(pool.length) + 4);
    assert.deepEqual(ids.filter((id) => !oldest.includes(id)), [], `${mode}: from the start of the history`);
  }
});

test('a small played-out pool never plays the song just played again', async () => {
  const u = await createUser({ username: 'rv-pool-small', password: 'pass1234' });
  const LIB10 = 'rv-lib10';
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB10, 'Music 10', 'music', '[]', iso);
  // Four songs by one artist, all played in this session.
  const pool = album('rv10-a', 'rv10-artist', 'Rock', 4, LIB10);
  refreshFeatureMap();
  const history = [pool[2], pool[0], pool[3], pool[1]];
  const last = history[history.length - 1];
  for (const mode of ['radio', 'mix'] as const) {
    for (const artistGap of [3, 0]) {
      for (let n = 1; n <= 40; n++) {
        const ids = buildMix(u, { genres: ['Rock'], count: 2, mode, artistGap, history, libraryId: LIB10 }, undefined, { random: seeded(n) })
          .tracks.map((t) => t.item.id);
        const what = `${mode}, artistGap ${artistGap}, run ${n}: ${ids.join()}`;
        assert.ok(ids.length >= 1, what);
        assert.notEqual(ids[0], last, `${what}: the song just played`);
        assert.equal(new Set(ids).size, ids.length, `${what}: a song twice`);
      }
    }
  }
});
