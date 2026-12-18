// Radio stays fresh across sessions: songs the listener played in the last 7 days are kept out (they come back, least
// recently played first, only when too little else is left), older plays count against a song a little, a song radio
// still starts with its seed, and a Christmas radio still plays carols first.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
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
  const mix = buildMix(u, { genres: ['Rock'], count: 10, artistGap: 0, libraryId: LIB }, undefined, { random: seeded(7) });
  // The start is any song not heard this week; every pick after it is scored, and an older play counts against a song.
  assert.deepEqual(mix.tracks.slice(1).map((t) => t.item.id).filter((id) => !unheard.includes(id)), []);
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
