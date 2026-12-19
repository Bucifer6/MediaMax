// Made-for-you generators: On Repeat, Daily Mix 1–4, Discover Weekly, Newly added (New on <server>) and New releases. Pure functions of the
// listening profile and a context (user, allowed tracks, feature map, now) over a seeded library.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { allowedTracks, invalidateAllowed } = await import('../src/services/music/allowed.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');
const { onRepeat, dailyMixes, discoverWeekly, newOnServer, newReleaseSongs, recentReleases } = await import('../src/services/music/madeForYou.ts');
const { releasedWithin } = await import('../src/services/music/fresh.ts');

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
/** Release dates: `rel` on the track, `album` on its album (set when the album is first made). */
type Released = { rel?: { release_date?: string; year?: number }; album?: { release_date?: string; year?: number } };
function track(id: string, artist: string, album: string, genre: string, addedAt = OLD, k = 0, released: Released = {}) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: OLD, updated_at: OLD });
  if (!db.get('SELECT 1 FROM items WHERE id = ?', album)) db.insert('items', { id: album, library_id: LIB, type: 'album', title: album, sort_title: album, parent_id: artist, genres: JSON.stringify([genre]), added_at: OLD, updated_at: OLD, ...released.album });
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, parent_id: album, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: addedAt, updated_at: addedAt, ...released.rel });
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
// Newly added, a later week: 6 added 3 days before NOW3 (two by rock0, two jazz, two folk) and 30 added 20 days before.
// (Artists named new… and folk, like the NOW2 songs, so they stay out of the way of the lists made at NOW.)
const NOW3 = NOW2 + 60 * DAY;
for (let i = 0; i < 6; i++) {
  const [artist, genre] = i < 2 ? ['rock0', 'Rock'] : i < 4 ? ['newn3jazz', 'Jazz'] : [`newn3folk${i}`, 'Folk'];
  track(`n3-a${i}`, artist, `${artist}-n3al`, genre, iso(NOW3 - 3 * DAY - i * 1000), k++);
}
for (let i = 0; i < 30; i++) track(`n3-b${i}`, `newn3b${i % 6}`, `newn3b${i % 6}-al`, 'Folk', iso(NOW3 - 20 * DAY - i * 1000), k++);
// …and a week later only 3 new songs.
const NOW4 = NOW3 + 30 * DAY;
for (let i = 0; i < 3; i++) track(`n4-a${i}`, `newn4a${i}`, `newn4a${i}-al`, 'Folk', iso(NOW4 - 2 * DAY - i * 1000), k++);
// New releases (at REL_NOW, 18 Dec 2026): 6 released in November 2026 (one dated by its album), newest first r0…r5;
// 10 from 2023 in every form a date takes (full, month, bare year, year column, the album's), all added yesterday;
// and a carol released in November.
const REL_NOW = Date.UTC(2026, 11, 18, 12);
const yesterday = iso(REL_NOW - DAY);
for (let i = 0; i < 5; i++) track(`rel-r${i}`, `newrelr${i % 3}`, `newrelr${i % 3}-al`, 'Folk', yesterday, k++, { rel: { release_date: `2026-11-${25 - i}` } });
track('rel-r5', 'newrelr5', 'newrelr5-al', 'Folk', yesterday, k++, { album: { release_date: '2026-11-19', year: 2026 } });
const OLD_FORMS: Released[] = [
  { rel: { release_date: '2023-11-20' } }, { rel: { release_date: '2023-12' } }, { rel: { release_date: '2023' } }, { rel: { year: 2023 } },
  { rel: { release_date: '2023-06-01T00:00:00Z', year: 2023 } },
];
for (let i = 0; i < 5; i++) track(`rel-o${i}`, 'newrelo', 'newrelo-al', 'Folk', yesterday, k++, OLD_FORMS[i]);
for (let i = 5; i < 10; i++) track(`rel-o${i}`, 'newrelo2', `newrelo2-al${i}`, 'Folk', yesterday, k++, { album: i % 2 ? { release_date: '2023-03-03' } : { year: 2023 } });
track('rel-xmas', 'newrelxmas', 'newrelxmas-al', 'Folk', yesterday, k++, { rel: { release_date: '2026-11-26' } });
// A reissue: an album dated November 2026 holding a 1975 recording and a new 2026 one.
track('rel-reissue75', 'newrelre', 'newrelre-al', 'Folk', yesterday, k++, { rel: { year: 1975 }, album: { release_date: '2026-11-10', year: 2026 } });
track('rel-reissue26', 'newrelre', 'newrelre-al', 'Folk', yesterday, k++, { rel: { year: 2026 } });
db.run(`UPDATE items SET genres = '["Christmas"]' WHERE id IN ('rel-xmas', 'newrelxmas-al')`);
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

/* ---------------------------- Newly added (New on <server>) ---------------------------- */

test('Newly added: songs added in the last 7 days only, never widened', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, NOW3);
  assert.deepEqual(newOnServer(p, ctx).sort(), ['n3-a0', 'n3-a1', 'n3-a2', 'n3-a3', 'n3-a4', 'n3-a5']);
  // At NOW: the 5 added 2 days before, not the 20 added 10 and 20 days before.
  const r = run(u);
  assert.deepEqual(newOnServer(r.p, r.ctx).sort(), ['new-a0', 'new-a1', 'new-a2', 'new-a3', 'new-a4']);
});

test('Newly added: fewer than 5 new songs is no list', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, NOW4);
  assert.deepEqual(newOnServer(p, ctx), []);
});

test('Newly added: 20 new songs this week, newest first', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, NOW2);
  const out = newOnServer(p, ctx);
  assert.equal(out.length, 20);
  assert.ok(out.every((id) => id.startsWith('new2-a')));
  assert.deepEqual(out.slice(0, 3), ['new2-a0', 'new2-a1', 'new2-a2'], 'newest first');
});

test('Newly added: played and liked left out, ordered by artist, then genre weight, then newest', async () => {
  const u = await newUser();
  for (let i = 0; i < 8; i++) play(u.id, tracksOf('rock0')[i], 3, 2, NOW3); // rock0 is a favourite artist
  for (let i = 0; i < 6; i++) play(u.id, tracksOf('jazz5')[i], 3, 2, NOW3); // jazz, more than folk below
  play(u.id, 'n3-a4', 1, 1, NOW3); // folk, played
  const { p, ctx } = run(u, NOW3);
  // Artist weight: rock0 first; then genre: jazz > folk; then newest. n3-a4 was played.
  assert.deepEqual(newOnServer(p, ctx), ['n3-a0', 'n3-a1', 'n3-a2', 'n3-a3', 'n3-a5']);
  const liker = await newUser();
  like(liker.id, 'n3-a5');
  const r = run(liker, NOW3);
  assert.deepEqual(newOnServer(r.p, r.ctx).sort(), ['n3-a0', 'n3-a1', 'n3-a2', 'n3-a3', 'n3-a4'], 'liked left out');
});

/* ---------------------------- New releases ---------------------------- */

test('releasedWithin: full and month dates by the window, a bare year only when it is this year, a future date as today', () => {
  const now = Date.UTC(2026, 11, 18, 12);
  assert.equal(releasedWithin('2026-11-01', null, now, 90), true);
  assert.equal(releasedWithin('2026-08-01', null, now, 90), false);
  assert.equal(releasedWithin('2027-01-10', null, now, 90), true, 'a future date counts as today');
  assert.equal(releasedWithin(null, 2026, now, 90), true);
  assert.equal(releasedWithin(null, 2023, now, 90), false);
  assert.equal(releasedWithin('2023', null, now, 90), false);
  assert.equal(releasedWithin('2026', null, now, 90), true, 'a bare-year date of this year');
  assert.equal(releasedWithin(null, null, now, 90), false);
  assert.equal(releasedWithin('', undefined, now, 90), false);
  assert.equal(releasedWithin('2026-10', null, now, 90), true);
  assert.equal(releasedWithin('2026-12-18T00:00:00Z', 2023, now, 90), true, 'the date wins over the year');
  assert.equal(releasedWithin('2023-05-01', 2026, now, 90), false);
});

/** `ctx` with the carol (and any of `banned`) not allowed. */
function without(ctx: ReturnType<typeof ctxFor>, banned: string[]) {
  const allowed = Uint8Array.from(ctx.allowed);
  for (const id of banned) allowed[getFeatureMap().byId(id)!.idx] = 0;
  return { ...ctx, allowed };
}

test('New releases: only songs released in the last 90 days, newest first — a 2023 song added yesterday never', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, REL_NOW);
  assert.ok(getFeatureMap().byId('rel-xmas')!.christmas, 'the carol is a carol');
  assert.deepEqual(newReleaseSongs(p, without(ctx, ['rel-xmas', 'rel-reissue26'])), ['rel-r0', 'rel-r1', 'rel-r2', 'rel-r3', 'rel-r4', 'rel-r5']);
  // Fewer than 5: no list.
  assert.deepEqual(newReleaseSongs(p, without(ctx, ['rel-xmas', 'rel-reissue26', 'rel-r1', 'rel-r3'])), []);
  // The scan the task makes once per pass gives the same list.
  assert.deepEqual(newReleaseSongs(p, { ...without(ctx, ['rel-xmas', 'rel-reissue26']), released: recentReleases(REL_NOW) }), ['rel-r0', 'rel-r1', 'rel-r2', 'rel-r3', 'rel-r4', 'rel-r5']);
});

test('New releases: a 1975 recording on an album out in November 2026 is a reissue, not new; a 2026 one on it is', async () => {
  const u = await newUser();
  const { p, ctx } = run(u, REL_NOW);
  const out = newReleaseSongs(p, ctx);
  assert.ok(!out.includes('rel-reissue75'), out.join());
  assert.ok(out.includes('rel-reissue26'), out.join());
  assert.ok(!recentReleases(REL_NOW).has('rel-reissue75'));
});

test('New releases: equal release days by artist weight; carols in season only', async () => {
  const u = await newUser();
  play(u.id, 'rel-r4', 1, 3, REL_NOW); // artist newrelr1 (rel-r1, rel-r4)
  const { p, ctx } = run(u, REL_NOW);
  assert.deepEqual(newReleaseSongs(p, ctx), ['rel-xmas', 'rel-r0', 'rel-r1', 'rel-r2', 'rel-r3', 'rel-r4', 'rel-r5', 'rel-reissue26'], 'December: the carol too');
  // Out of season (February, the November releases still within 90 days): no carol.
  const feb = Date.UTC(2027, 1, 10, 12);
  const r = run(u, feb);
  assert.deepEqual(newReleaseSongs(r.p, r.ctx), ['rel-r0', 'rel-r1', 'rel-r2', 'rel-r3', 'rel-r4', 'rel-r5'], 'no carol; 10 November is out of the window');
  // Same release day: the artist they play comes first.
  db.run("UPDATE items SET release_date = '2026-11-25' WHERE id IN ('rel-r1', 'rel-r4')");
  try {
    const s = run(u, feb);
    assert.deepEqual(newReleaseSongs(s.p, s.ctx).slice(0, 3), ['rel-r1', 'rel-r4', 'rel-r0']);
  } finally {
    db.run("UPDATE items SET release_date = '2026-11-24' WHERE id = 'rel-r1'");
    db.run("UPDATE items SET release_date = '2026-11-21' WHERE id = 'rel-r4'");
  }
});

/* ------------------------------ Review Focus 1 ------------------------------ */

test('a new user gets no taste-based lists, only Newly added (publish.ts uses the starter lists instead)', async () => {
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
