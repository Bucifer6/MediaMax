// Made-for-you generators: On Repeat, Daily Mix 1–4, Discover Weekly, New on <server>. Pure functions of the
// listening profile and a context (user, allowed tracks, feature map, now) over a seeded library.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks, invalidateAllowed } = await import('../src/services/music/allowed.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');
const { onRepeat, dailyMixes, discoverWeekly, newOnServer } = await import('../src/services/music/madeForYou.ts');

const DAY = 86400000;
const NOW = new Date(2026, 11, 1, 12).getTime(); // local noon: an hour later is the same server-local day
const iso = (ms: number) => new Date(ms).toISOString();
const LIB = 'mfy-lib';
const OLD = iso(NOW - 200 * DAY);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', OLD);

/** Timbre families: each genre sounds alike, with a little per-track variation. */
const BASE: Record<string, number[]> = { Rock: [1, 0.1, 0, 0], Jazz: [0, 1, 0.1, 0], Pop: [0, 0, 1, 0.1], Polka: [0.1, 0, 0, 1], Folk: [0.5, 0.5, 0, 0] };
const artistOf = new Map<string, string>();
const albumOf = new Map<string, string>();
function track(id: string, artist: string, album: string, genre: string, addedAt = OLD, k = 0) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: OLD, updated_at: OLD });
  if (!db.get('SELECT 1 FROM items WHERE id = ?', album)) db.insert('items', { id: album, library_id: LIB, type: 'album', title: album, sort_title: album, parent_id: artist, genres: JSON.stringify([genre]), added_at: OLD, updated_at: OLD });
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: album, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: addedAt, updated_at: addedAt });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  const t = BASE[genre].map((v, i) => v + 0.05 * Math.sin(k * 7 + i * 3));
  db.insert('track_analysis', { item_id: id, version: 1, analyzed_at: OLD, timbre: JSON.stringify(t), bpm: 100 + (k % 30), energy: 0.3 + (k % 10) / 20, camelot: `${(k % 12) + 1}A` });
  artistOf.set(id, artist);
  albumOf.set(id, album);
}
/** 6 rock, 6 jazz, 4 pop artists; 3 albums × 4 tracks each. */
const ARTISTS: [string, string][] = [];
for (let a = 0; a < 6; a++) ARTISTS.push([`rock${a}`, 'Rock'], [`jazz${a}`, 'Jazz']);
for (let a = 0; a < 4; a++) ARTISTS.push([`pop${a}`, 'Pop']);
let k = 0;
for (const [artist, genre] of ARTISTS) {
  for (let al = 0; al < 3; al++) for (let t = 0; t < 4; t++) track(`${artist}-al${al}-t${t}`, artist, `${artist}-al${al}`, genre, OLD, k++);
}
const tracksOf = (artist: string) => [...artistOf].filter(([, a]) => a === artist).map(([id]) => id);

// New on <server> fixture: 5 added 2 days ago, 10 added 10 days ago, 10 added 20 days ago (before NOW).
track('new-a0', 'rock0', 'rock0-newal', 'Rock', iso(NOW - 2 * DAY - 1000), k++);
track('new-a1', 'rock0', 'rock0-newal', 'Rock', iso(NOW - 2 * DAY - 2000), k++);
track('new-a2', 'newjazz', 'newjazz-al', 'Jazz', iso(NOW - 2 * DAY - 3000), k++);
track('new-a3', 'newjazz', 'newjazz-al', 'Jazz', iso(NOW - 2 * DAY - 4000), k++);
track('new-a4', 'newpolka', 'newpolka-al', 'Polka', iso(NOW - 1 * DAY), k++);
for (let i = 0; i < 10; i++) track(`new-b${i}`, `newb${i % 5}`, `newb${i % 5}-al`, 'Polka', iso(NOW - 10 * DAY - i * 1000), k++);
for (let i = 0; i < 10; i++) track(`new-c${i}`, `newc${i % 5}`, `newc${i % 5}-al`, 'Polka', iso(NOW - 20 * DAY - i * 1000), k++);
// A later week with plenty of new songs: 20 added a day before NOW2 and 5 added 10 days before it.
const NOW2 = NOW + 100 * DAY;
for (let i = 0; i < 20; i++) track(`new2-a${i}`, `new2a${i % 10}`, `new2a${i % 10}-al`, 'Folk', iso(NOW2 - DAY - i * 1000), k++);
for (let i = 0; i < 5; i++) track(`new2-b${i}`, `new2b${i}`, `new2b${i}-al`, 'Folk', iso(NOW2 - 10 * DAY - i * 1000), k++);
refreshFeatureMap();

let n = 0;
async function newUser() {
  return createUser({ username: `mfy-u${n++}`, password: 'pass1234' });
}
function play(u: string, item: string, ageDays: number, times = 1, at = NOW) {
  for (let i = 0; i < times; i++) db.insert('play_history', { user_id: u, item_id: item, started_at: iso(at - ageDays * DAY - i * 60000), duration_ms: 180000, source: null });
}
function like(u: string, item: string) {
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?) ON CONFLICT(user_id, item_id) DO UPDATE SET favorite = 1', u, item, iso(NOW));
}
type User = Awaited<ReturnType<typeof newUser>>;
function ctxFor(user: User, now = NOW) {
  const allowed = allowedTracks(user);
  return { user, allowed, map: getFeatureMap(), now };
}
function run(user: User, now = NOW) {
  const ctx = ctxFor(user, now);
  return { p: listeningProfile(user.id, now), ctx };
}
/** Longest run of the same artist in a row. */
function longestRun(ids: string[]) {
  let best = 0, cur = 0, prev: string | undefined;
  for (const id of ids) {
    const a = getFeatureMap().byId(id)?.artistId ?? undefined;
    cur = a && a === prev ? cur + 1 : 1;
    prev = a;
    best = Math.max(best, cur);
  }
  return best;
}

/* ------------------------------ On Repeat ------------------------------ */

test('On Repeat needs 10 qualifying plays in 30 days', async () => {
  const u = await newUser();
  for (let i = 0; i < 9; i++) play(u.id, `rock1-al0-t${i % 4}`, 1 + i);
  play(u.id, 'rock1-al1-t0', 40, 5); // outside 30 days
  db.insert('play_history', { user_id: u.id, item_id: 'rock1-al1-t1', started_at: iso(NOW - DAY), duration_ms: 10000, source: null }); // too short
  const { p, ctx } = run(u);
  assert.deepEqual(onRepeat(p, ctx), []);
  play(u.id, 'rock1-al2-t0', 2);
  const r = run(u);
  assert.ok(onRepeat(r.p, r.ctx).length > 0);
});

test('On Repeat: top 30 of the last 30 days by count, ties by recency', async () => {
  const u = await newUser();
  play(u.id, 'jazz2-al0-t0', 1, 6);
  play(u.id, 'jazz2-al0-t1', 5, 3);
  play(u.id, 'jazz2-al0-t2', 2, 3); // same count, more recent
  play(u.id, 'jazz2-al0-t3', 45, 20); // outside the window
  const singles = [...tracksOf('jazz3'), ...tracksOf('jazz4'), ...tracksOf('jazz5')]; // 36 tracks played once
  singles.forEach((id, i) => play(u.id, id, 3 + (i % 20)));
  const { p, ctx } = run(u);
  const out = onRepeat(p, ctx);
  assert.equal(out.length, 30);
  assert.deepEqual(out.slice(0, 3), ['jazz2-al0-t0', 'jazz2-al0-t2', 'jazz2-al0-t1']);
  assert.ok(!out.includes('jazz2-al0-t3'));
});

test('On Repeat is never a one-song list', async () => {
  const u = await newUser();
  play(u.id, 'pop0-al0-t0', 1, 12);
  const { p, ctx } = run(u);
  assert.deepEqual(onRepeat(p, ctx), []);
});

/* ------------------------------ Daily Mix ------------------------------ */

/** A rock + jazz listener: 3 rock and 3 jazz artists with ≥ 3 plays, some likes. */
async function rockJazzListener() {
  const u = await newUser();
  for (const a of ['rock0', 'rock1', 'rock2', 'jazz0', 'jazz1', 'jazz2']) {
    const ts = tracksOf(a);
    play(u.id, ts[0], 1, 4);
    play(u.id, ts[1], 3, 2);
    play(u.id, ts[5], 10, 1);
  }
  like(u.id, 'rock0-al2-t3');
  return u;
}
const famOf = (artist: string) => artist.replace(/\d+$/, '');
const genreOf = (id: string) => famOf(artistOf.get(id) ?? '');

test('Daily Mix needs 3 artists with 3 plays each', async () => {
  const u = await newUser();
  play(u.id, tracksOf('rock0')[0], 1, 5);
  play(u.id, tracksOf('rock1')[0], 1, 5);
  play(u.id, tracksOf('rock2')[0], 1, 2);
  play(u.id, tracksOf('rock3')[0], 1, 2);
  const { p, ctx } = run(u);
  assert.deepEqual(dailyMixes(p, ctx), []);
});

test('Daily Mixes group artists by sound and genre, mix known and unplayed songs from similar artists', async () => {
  const u = await rockJazzListener();
  const { p, ctx } = run(u);
  const mixes = dailyMixes(p, ctx);
  assert.equal(mixes.length, 2, 'rock and jazz make two mixes');
  const seen = new Set<string>();
  const played = new Set(p.plays.keys());
  for (const m of mixes) {
    const fam = famOf(m.artistIds[0]);
    assert.ok(m.artistIds.every((a) => famOf(a) === fam), `one family per mix: ${m.artistIds}`);
    assert.ok(m.trackIds.length >= 15 && m.trackIds.length <= 50, `size ${m.trackIds.length}`);
    assert.ok(m.trackIds.every((id) => genreOf(id) === fam || artistOf.get(id)!.startsWith('new')), `tracks stay in the family`);
    const own = m.trackIds.filter((id) => m.artistIds.includes(artistOf.get(id)!));
    const other = m.trackIds.filter((id) => !m.artistIds.includes(artistOf.get(id)!));
    assert.ok(own.length >= m.trackIds.length * 0.5, 'mostly known artists');
    assert.ok(other.length > 0 && other.every((id) => !played.has(id)), 'unplayed songs from similar artists');
    assert.ok(longestRun(m.trackIds) <= 3, 'at most 3 by an artist in a row');
    for (const id of m.trackIds) {
      assert.ok(!seen.has(id), `${id} in two mixes`);
      seen.add(id);
    }
    // Favourites are in: the most played song of each artist of the group.
    for (const a of m.artistIds) assert.ok(m.trackIds.includes(tracksOf(a)[0]), `${a}'s favourite`);
  }
  assert.ok(mixes[0].trackIds.includes('rock0-al2-t3') || mixes[1].trackIds.includes('rock0-al2-t3'), 'liked song is in');
});

test('Daily Mixes are stable within a day and vary across days', async () => {
  const u = await rockJazzListener();
  const { p, ctx } = run(u);
  const a = dailyMixes(p, ctx);
  const b = dailyMixes(p, { ...ctx, now: NOW + 3600_000 });
  assert.deepEqual(a, b, 'same day, same mixes');
  const days = [1, 2, 3, 4].map((d) => JSON.stringify(dailyMixes(p, { ...ctx, now: NOW + d * DAY })));
  assert.ok(days.some((d) => d !== JSON.stringify(a)), 'another day gives other mixes');
});

/* ---------------------------- Discover Weekly ---------------------------- */

async function discoverListener() {
  const u = await newUser();
  for (const a of ['rock0', 'rock1', 'jazz0', 'jazz1']) {
    const ts = tracksOf(a);
    for (let i = 0; i < 6; i++) play(u.id, ts[i], 1 + i, 1);
  }
  like(u.id, 'rock2-al0-t0'); // liked, never played
  db.run('INSERT INTO user_data (user_id, item_id, played, play_count) VALUES (?, ?, 1, 3)', u.id, 'rock3-al0-t0'); // played long ago
  return u;
}

test('Discover Weekly needs 20 plays in 90 days', async () => {
  const u = await newUser();
  for (let i = 0; i < 19; i++) play(u.id, tracksOf('rock0')[i % 12], 1 + i);
  const { p, ctx } = run(u);
  assert.deepEqual(discoverWeekly(p, ctx, []), []);
});

test('Discover Weekly: 30 unplayed, unliked, not new, ≤ 2 per artist, ≤ 1 per album, close to taste', async () => {
  const u = await discoverListener();
  const { p, ctx } = run(u);
  const out = discoverWeekly(p, ctx, []);
  assert.equal(out.length, 30);
  assert.equal(new Set(out).size, 30);
  for (const id of out) {
    assert.ok(!p.plays.has(id), `${id} was played`);
    assert.ok(!id.startsWith('new-a'), `${id} was added this week`);
  }
  assert.ok(!out.includes('rock2-al0-t0'), 'liked songs are not discoveries');
  assert.ok(!out.includes('rock3-al0-t0'), 'songs played before the window are not discoveries');
  const perArtist = new Map<string, number>();
  const perAlbum = new Map<string, number>();
  for (const id of out) {
    const f = getFeatureMap().byId(id)!;
    perArtist.set(f.artistId!, (perArtist.get(f.artistId!) ?? 0) + 1);
    perAlbum.set(f.albumId!, (perAlbum.get(f.albumId!) ?? 0) + 1);
  }
  assert.ok(Math.max(...perArtist.values()) <= 2);
  assert.ok(Math.max(...perAlbum.values()) <= 1);
  // Rock and jazz (the taste) come before pop and polka.
  assert.ok(out.slice(0, 20).every((id) => ['rock', 'jazz'].includes(genreOf(id))), out.slice(0, 20).join());
});

test('Discover Weekly overlaps last week by at most 30 %, is stable within a day and varies across days', async () => {
  const u = await discoverListener();
  const { p, ctx } = run(u);
  const a = discoverWeekly(p, ctx, []);
  assert.deepEqual(discoverWeekly(p, { ...ctx, now: NOW + 3600_000 }, []), a);
  const again = discoverWeekly(p, ctx, a);
  assert.ok(again.length >= 10);
  assert.ok(again.filter((id) => a.includes(id)).length <= 9, 'at most 9 of 30 repeated');
  const days = [1, 2, 3].map((d) => JSON.stringify(discoverWeekly(p, { ...ctx, now: NOW + d * DAY }, [])));
  assert.ok(days.some((d) => d !== JSON.stringify(a)));
});

/* ---------------------------- New on <server> ---------------------------- */

test('New on <server> widens 7 → 14 → 30 days until 20 songs, newest-first within equal taste', async () => {
  const u = await newUser();
  const { p, ctx } = run(u);
  const out = newOnServer(p, ctx);
  // 5 in 7 days, 15 in 14 days, 25 in 30 days.
  assert.equal(out.length, 25);
  assert.ok(out.includes('new-c9'));
  assert.ok(!out.some((id) => id.startsWith('new2-')), 'not added yet');
});

test('New on <server> stays at 7 days when that is enough', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, NOW2);
  const out = newOnServer(p, ctx);
  assert.equal(out.length, 20);
  assert.ok(out.every((id) => id.startsWith('new2-a')));
  assert.deepEqual(out.slice(0, 3), ['new2-a0', 'new2-a1', 'new2-a2'], 'newest first');
});

test('New on <server>: played and liked left out, ordered by artist, then genre weight, then newest', async () => {
  const u = await newUser();
  for (let i = 0; i < 8; i++) play(u.id, tracksOf('rock0')[i], 3, 2); // rock0 is a favourite artist
  for (let i = 0; i < 6; i++) play(u.id, tracksOf('jazz5')[i], 3, 2); // jazz, more than polka below
  play(u.id, 'new-b0', 1); // artist newb0 (also new-b5), polka
  like(u.id, 'new-b1'); // artist newb1 (also new-b6), polka
  const { p, ctx } = run(u);
  const out = newOnServer(p, ctx);
  assert.ok(!out.includes('new-b0') && !out.includes('new-b1'), 'played and liked left out');
  // Artist weight: rock0 (16 plays) > newb1 (a like) > newb0 (one play); then genre: jazz > polka; then newest.
  assert.deepEqual(out.slice(0, 7), ['new-a0', 'new-a1', 'new-b6', 'new-b5', 'new-a2', 'new-a3', 'new-a4']);
});

/* ------------------------------ Review Focus 1 ------------------------------ */

test('a new user gets no taste-based lists, only New on <server> (publish.ts uses the starter lists instead)', async () => {
  const u = await newUser();
  const { p, ctx } = run(u);
  assert.deepEqual(onRepeat(p, ctx), []);
  assert.deepEqual(dailyMixes(p, ctx), []);
  assert.deepEqual(discoverWeekly(p, ctx, []), []);
  assert.ok(newOnServer(p, ctx).length > 0);
});

test('nothing the person may not hear is listed', async () => {
  const u = await rockJazzListener();
  for (let i = 0; i < 20; i++) play(u.id, tracksOf('jazz3')[i % 12], 2);
  const { p, ctx } = run(u);
  const map = getFeatureMap();
  const banned = new Set([...tracksOf('rock0'), ...tracksOf('rock3'), ...tracksOf('jazz4'), 'new-a2', 'new-c0']);
  const allowed = Uint8Array.from(ctx.allowed);
  for (const id of banned) allowed[map.byId(id)!.idx] = 0;
  const c = { ...ctx, allowed };
  const all = [...onRepeat(p, c), ...dailyMixes(p, c).flatMap((m) => m.trackIds), ...discoverWeekly(p, c, []), ...newOnServer(p, c)];
  assert.ok(all.length > 50);
  assert.ok(!all.some((id) => banned.has(id)));
});

/* ------------------------------ scale ------------------------------ */

test('Daily Mixes and Discover Weekly for one person on a 60k-track library stay fast', async (tc) => {
  const GENRES = Array.from({ length: 30 }, (_, i) => `g${i}`);
  db.tx(() => {
    for (let i = 0; i < 60000; i++) {
      const artist = `big-ar${Math.floor(i / 20)}`;
      const album = `big-al${Math.floor(i / 10)}`;
      const g = GENRES[Math.floor(i / 20) % 30];
      if (i % 20 === 0) db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', artist, LIB, 'artist', artist, artist, OLD, OLD);
      if (i % 10 === 0) db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, genres, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', album, LIB, 'album', album, album, artist, JSON.stringify([g]), OLD, OLD);
      const t = `big-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', t, LIB, 'track', t, t, album, artist, JSON.stringify([g]), 180000, OLD, OLD);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${t}-m`, t, `/big/${t}.mp3`, 'mp3', 180000, 1, 1);
      const tim = Array.from({ length: 25 }, (_, d) => Math.sin(i * 0.001 + d) + (d === (Math.floor(i / 20) % 25) ? 2 : 0));
      db.run('INSERT INTO track_analysis (item_id, version, analyzed_at, timbre, bpm, energy, camelot) VALUES (?, 1, ?, ?, ?, ?, ?)', t, OLD, JSON.stringify(tim), 90 + (i % 60), (i % 100) / 100, `${(i % 12) + 1}B`);
    }
  });
  refreshFeatureMap();
  invalidateAllowed();
  const u = await newUser();
  db.tx(() => {
    for (let i = 0; i < 400; i++) play(u.id, `big-${(i * 397) % 2400}`, i % 80);
  });
  const ctx = ctxFor(u);
  const p = listeningProfile(u.id, NOW);
  let t = performance.now();
  const mixes = dailyMixes(p, ctx);
  const dm = performance.now() - t;
  t = performance.now();
  const dw = discoverWeekly(p, ctx, []);
  const dwt = performance.now() - t;
  assert.ok(mixes.length >= 2, `${mixes.length} mixes`);
  assert.equal(dw.length, 30);
  tc.diagnostic(`60k: dailyMixes ${Math.round(dm)} ms, discoverWeekly ${Math.round(dwt)} ms`);
  assert.ok(dm < 1500, `dailyMixes took ${Math.round(dm)} ms`);
  assert.ok(dwt < 1500, `discoverWeekly took ${Math.round(dwt)} ms`);
});

/* ------------------------- starter lists (new listeners) ------------------------- */

test('freshness: newly added and newly released score highest; release dates read as day, month or year', async () => {
  const { freshness, releaseTime } = await import('../src/services/music/fresh.ts');
  assert.equal(releaseTime('2026-03-14', null), Date.UTC(2026, 2, 14));
  assert.equal(releaseTime('2026-03', null), Date.UTC(2026, 2, 15));
  assert.equal(releaseTime('2026', null), Date.UTC(2026, 6, 1));
  assert.equal(releaseTime(null, 2019), Date.UTC(2019, 6, 1));
  assert.equal(releaseTime('', 0), null);
  const old = NOW - 400 * DAY;
  assert.ok(freshness(NOW - DAY, null, NOW) > freshness(NOW - 60 * DAY, null, NOW), 'added lately');
  assert.ok(freshness(old, NOW - 10 * DAY, NOW) > freshness(old, NOW - 3 * 365 * DAY, NOW), 'released lately');
  assert.ok(freshness(NOW - DAY, NOW - DAY, NOW) > freshness(NOW - DAY, null, NOW), 'both beats one');
});

test('a new listener: starter Daily Mixes and Discover Weekly of new music (newly released and newly added first)', async () => {
  const { mixNeedsHistory, discoverNeedsHistory, starterMixes, starterDiscover } = await import('../src/services/music/madeForYou.ts');
  const u = await newUser();
  const { p, ctx } = run(u);
  assert.ok(mixNeedsHistory(p, ctx.map) && discoverNeedsHistory(p));
  // An old album that came out ten days ago.
  db.run('UPDATE items SET release_date = ? WHERE id = ?', iso(NOW - 10 * DAY).slice(0, 10), 'jazz5-al0');
  try {
    // The library also holds the 60k-track scale fixture: the starter lists stay fast on it.
    let t0 = performance.now();
    const mixes = starterMixes(p, ctx);
    const ms = performance.now() - t0;
    assert.ok(ms < 1500, `starterMixes took ${Math.round(ms)} ms`);
    assert.ok(mixes.length >= 1);
    for (const m of mixes) assert.ok(m.trackIds.length >= 15 && m.artistIds.length >= 1);
    // The family with the most new music leads: the 21 songs added in the last 20 days (World).
    assert.ok(mixes[0].trackIds.every((id) => id.startsWith('new-')), mixes[0].trackIds.join(','));
    assert.ok(mixes[0].trackIds.length >= 20);
    assert.ok(mixes.every((m) => longestRun(m.trackIds) <= 3));

    t0 = performance.now();
    const dw = starterDiscover(p, ctx, []);
    assert.ok(performance.now() - t0 < 1500, 'starterDiscover is fast');
    assert.equal(dw.length, 30);
    const relIdx = dw.findIndex((id) => id.startsWith('jazz5-al0-'));
    assert.ok(relIdx >= 0 && relIdx < 4, `the new release leads (at ${relIdx})`);
    // Then the 13 newly added albums' songs (one per album) come before any other old song.
    const head = dw.slice(0, 14).filter((id) => !id.startsWith('jazz5-al0-'));
    assert.ok(head.every((id) => id.startsWith('new-')), head.join(','));
    assert.ok(dw.every((id) => !id.startsWith('new2-')), 'nothing added after now');
    const albums = dw.map((id) => getFeatureMap().byId(id)!.albumId);
    assert.equal(new Set(albums).size, albums.length, 'one song per album');
    assert.deepEqual(starterDiscover(p, { ...ctx, now: NOW + 3600_000 }, []), dw, 'stable within the day');
  } finally {
    db.run('UPDATE items SET release_date = NULL WHERE id = ?', 'jazz5-al0');
  }
});

test('starter lists leave out what the listener played, liked or may not hear, and tilt to liked genres', async () => {
  const { starterDiscover } = await import('../src/services/music/madeForYou.ts');
  const u = await newUser();
  play(u.id, 'new-a0', 1);
  like(u.id, 'new-a2');
  like(u.id, 'jazz0-al0-t0');
  const { p, ctx } = run(u);
  const allowed = Uint8Array.from(ctx.allowed);
  allowed[getFeatureMap().byId('new-b0')!.idx] = 0;
  const dw = starterDiscover(p, { ...ctx, allowed }, []);
  for (const id of ['new-a0', 'new-a2', 'jazz0-al0-t0', 'new-b0']) assert.ok(!dw.includes(id), id);
  // Liked Jazz: among the old songs, Jazz comes first.
  const firstOld = dw.find((id) => !id.startsWith('new-'));
  assert.equal(genreOf(firstOld!), 'jazz', firstOld);
});

test('someone with enough listening keeps the taste-based lists', async () => {
  const { mixNeedsHistory, discoverNeedsHistory } = await import('../src/services/music/madeForYou.ts');
  const u = await newUser();
  for (const a of ['rock0', 'rock1', 'jazz0']) for (const t of tracksOf(a).slice(0, 7)) play(u.id, t, 2, 1);
  const { p, ctx } = run(u);
  assert.equal(mixNeedsHistory(p, ctx.map), false);
  assert.equal(discoverNeedsHistory(p), false);
});
