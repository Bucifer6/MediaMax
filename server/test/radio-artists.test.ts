// A radio goes round many artists: with plenty of artists that fit, it does not keep coming back to the same few
// (the seed's artist, or the first ones in the library when many songs score the same). Taking turns never takes a radio
// out of the seed's style early, and never puts other music before Christmas songs that were asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix, similarSongs } = await import('../src/services/dj/mix.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');

const iso = new Date().toISOString();

function library(id: string, artists: number, perArtist: number, genre: string, year: (a: number) => number): string[] {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', iso);
  return artistsIn(id, 'a', artists, perArtist, () => genre, year);
}

/** Artists `<id>-<name>0`, `<id>-<name>1`… in library `id`, one album each, tagged `genre` ('' = no tag). Their songs. */
function artistsIn(id: string, name: string, artists: number, perArtist: number, genre: (a: number) => string, year: (a: number) => number): string[] {
  const ids: string[] = [];
  for (let a = 0; a < artists; a++) {
    const artist = `${id}-${name}${a}`, album = `${artist}-al`;
    const genres = JSON.stringify(genre(a) ? [genre(a)] : []);
    db.insert('items', { id: artist, library_id: id, type: 'artist', title: artist, sort_title: artist, added_at: iso, updated_at: iso });
    db.insert('items', { id: album, library_id: id, type: 'album', title: album, sort_title: album, parent_id: artist, genres, year: year(a), added_at: iso, updated_at: iso });
    for (let i = 0; i < perArtist; i++) {
      const t = `${album}-t${i}`;
      db.insert('items', { id: t, library_id: id, type: 'track', title: t, sort_title: t, parent_id: album, grandparent_id: artist, genres, year: year(a), duration_ms: 180000, added_at: iso, updated_at: iso });
      db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
      ids.push(t);
    }
  }
  return ids;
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

const SAME = 'ra-same', YEARS = 'ra-years', FEW = 'ra-few';
const same = library(SAME, 40, 15, 'House', () => 2000); // every song scores the same
const years = library(YEARS, 40, 15, 'House', (a) => 1980 + ((a * 7) % 40));
const few = library(FEW, 5, 10, 'House', () => 2000);

// (No Christmas word in an id: titles are the ids, and a title like that makes the song a carol.)
const UNTAGGED = 'ra-untagged', CAROLS = 'ra-many', STYLES = 'ra-styles';
const untagged = library(UNTAGGED, 100, 8, '', (a) => 1970 + (a % 40));
library(CAROLS, 20, 8, 'Christmas', (a) => 1960 + a);
artistsIn(CAROLS, 'r', 20, 8, () => 'Rock', (a) => 1960 + a);
// Two small styles beside 1,000 other songs: Reggae, unlike anything there, and Metalcore, close to the Metal there.
const others = ['Rock', 'Pop', 'House', 'Jazz', 'Hip Hop', 'Metal', 'Classical', 'Country'];
const reggae = library(STYLES, 5, 12, 'Reggae', (a) => 1995 + a);
const metalcore = artistsIn(STYLES, 'm', 4, 15, () => 'Metalcore', (a) => 1995 + a);
artistsIn(STYLES, 'o', 100, 10, (a) => others[a % others.length], (a) => 1960 + (a % 60));
// Too few carols (CHRISTMAS_MIN) for a radio of only carols, by one or two artists, beside other music.
const CAROLS2 = 'ra-two', CAROLS1 = 'ra-one';
const carolsOfTwo = library(CAROLS2, 2, 7, 'Christmas', () => 1990);
const rockBesideCarols = artistsIn(CAROLS2, 'r', 8, 8, () => 'Rock', (a) => 1980 + a);
const carolsOfOne = library(CAROLS1, 1, 14, 'Christmas', () => 1990);
artistsIn(CAROLS1, 'r', 40, 10, (a) => others[a % 4], (a) => 1970 + a);
refreshFeatureMap();

const artistOf = (id: string) => id.split('-al')[0];

/** A radio as an app plays it: 25 songs, then top-ups of 10 that send the whole queue as history. Artists, in order. */
const radio = (...args: Parameters<typeof radioSongs>) => radioSongs(...args).map(artistOf);
/** The same radio's songs. */
function radioSongs(user: Parameters<typeof buildMix>[0], req: Record<string, unknown>, songs: number, random: () => number): string[] {
  const first = buildMix(user, { ...req, count: 25 }, undefined, { random });
  const queue = first.tracks.map((t) => t.item.id);
  while (queue.length < songs) {
    const more = buildMix(user, { ...req, seedItemId: undefined, anchorIds: first.anchorIds, energyPct: first.energyPct, history: queue.slice(), count: 10 }, undefined, { random });
    if (!more.tracks.length) break;
    queue.push(...more.tracks.map((t) => t.item.id));
  }
  assert.equal(new Set(queue).size, queue.length, 'no song twice');
  return queue.slice(0, songs);
}

const most = (artists: string[]) => Math.max(...[...new Set(artists)].map((a) => artists.filter((x) => x === a).length));

for (const mode of ['radio', 'mix'] as const) {
  for (const [name, lib, ids] of [['songs that all score the same', SAME, same], ['songs of many years', YEARS, years]] as const) {
    test(`${mode}: a song radio goes round many artists (${name})`, async () => {
      const u = await createUser({ username: `ra-${mode}-${lib}-song`, password: 'pass1234' });
      for (const n of [1, 2, 3]) {
        const artists = radio(u, { seedItemId: ids[0], mode, libraryId: lib }, 60, seeded(n));
        assert.ok(new Set(artists).size >= 20, `radio ${n}: only ${new Set(artists).size} of 40 artists in 60 songs`);
        assert.ok(most(artists) <= 9, `radio ${n}: one artist ${most(artists)} times in 60 songs`);
        // The seed's artist is still heard more than its even share (1.5 of 60) in a radio; a mix beat-matches first.
        assert.ok(artists.filter((a) => a === artistOf(ids[0])).length >= (mode === 'radio' ? 3 : 1), `radio ${n}: the seed's artist is hardly heard`);
      }
    });
    test(`${mode}: a genre radio goes round many artists (${name})`, async () => {
      const u = await createUser({ username: `ra-${mode}-${lib}-genre`, password: 'pass1234' });
      for (const n of [1, 2, 3]) {
        const artists = radio(u, { genres: ['House'], mode, libraryId: lib }, 60, seeded(n));
        assert.ok(new Set(artists).size >= 20, `radio ${n}: only ${new Set(artists).size} of 40 artists in 60 songs`);
        assert.ok(most(artists) <= 9, `radio ${n}: one artist ${most(artists)} times in 60 songs`);
      }
    });
  }
}

test('a radio over few artists shares the songs out between them', async () => {
  const u = await createUser({ username: 'ra-few', password: 'pass1234' });
  const artists = radio(u, { seedItemId: few[0], mode: 'radio', libraryId: FEW }, 45, seeded(4));
  assert.equal(artists.length, 45);
  assert.equal(new Set(artists).size, 5);
});

/** How many of the first `n` songs are in `set`, on average over the radios. */
const average = (queues: string[][], n: number, set: string[]) => queues.reduce((sum, q) => sum + q.slice(0, n).filter((id) => set.includes(id)).length, 0) / queues.length;
const RADIOS = [...Array(10)].map((_, i) => i + 1);

for (const mode of ['radio', 'mix'] as const) {
  for (const [name, style] of [['of a family of its own', reggae], ['with plenty of its family beside it', metalcore]] as const) {
    test(`${mode}: a small style ${name} plays before the radio moves on to others`, async () => {
      const u = await createUser({ username: `ra-${mode}-style-${style.length}-${style[0]}`, password: 'pass1234' });
      const queues = RADIOS.map((n) => radioSongs(u, { seedItemId: style[0], mode, libraryId: STYLES }, 60, seeded(n)));
      assert.ok(average(queues, 25, style) >= 24, `${average(queues, 25, style)} of the first 25 songs are in the seed's style`);
      assert.ok(average(queues, 60, style) >= 50, `${average(queues, 60, style)} of 60 songs are in the seed's style, which has 60`);
      // The style's own artists still take turns.
      for (const q of queues) assert.ok(most(q.slice(0, 25).map(artistOf)) <= 9, q.slice(0, 25).map(artistOf).join(' '));
    });
  }
  test(`${mode}: untagged music: the seed's artist does not come back every time it may`, async () => {
    const u = await createUser({ username: `ra-${mode}-untagged`, password: 'pass1234' });
    for (const n of [1, 2, 3]) {
      const artists = radio(u, { seedItemId: untagged[30], mode, libraryId: UNTAGGED }, 60, seeded(n));
      const seeds = artists.slice(0, 25).filter((a) => a === artistOf(untagged[30])).length;
      assert.ok(seeds <= 4, `radio ${n}: the seed's artist ${seeds} times in the first 25 songs`);
      assert.ok(new Set(artists).size >= 25, `radio ${n}: only ${new Set(artists).size} of 100 artists in 60 songs`);
    }
  });
  test(`${mode}: a Christmas radio goes round the artists of its carols`, async () => {
    const u = await createUser({ username: `ra-${mode}-xmas`, password: 'pass1234' });
    for (const n of [1, 2, 3]) {
      const artists = radio(u, { occasion: 'christmas', mode, libraryId: CAROLS }, 40, seeded(n));
      assert.ok(artists.every((a) => a.startsWith(`${CAROLS}-a`)), 'only carols while there are 15 or more');
      assert.ok(new Set(artists).size >= 17, `radio ${n}: only ${new Set(artists).size} of 20 artists in 40 songs`);
      assert.ok(most(artists) <= 5, `radio ${n}: one artist ${most(artists)} times in 40 songs`);
    }
  });
}

test('a few carols by two artists still come first in a radio from another song', async () => {
  const u = await createUser({ username: 'ra-carols-two', password: 'pass1234' });
  // What a radio from a song sends with a play rule for Rock and Christmas.
  const req = { seedItemId: rockBesideCarols[0], mode: 'radio', libraryId: CAROLS2, rules: { includeGenres: ['Rock', 'Christmas'] } };
  const queues = RADIOS.map((n) => radioSongs(u, req, 45, seeded(n)));
  // Two of every four songs at most: an artist stays out for three songs.
  assert.ok(average(queues, 25, carolsOfTwo) >= 11, `${average(queues, 25, carolsOfTwo)} carols in the first 25 songs`);
  assert.ok(average(queues, 45, carolsOfTwo) >= 13.5, `${average(queues, 45, carolsOfTwo)} of 14 carols in 45 songs`);
});

test('a few carols by one artist still come first in a Christmas radio', async () => {
  const u = await createUser({ username: 'ra-carols-one', password: 'pass1234' });
  const queues = RADIOS.map((n) => radioSongs(u, { occasion: 'christmas', mode: 'radio', libraryId: CAROLS1 }, 60, seeded(n)));
  // One of every four songs at most.
  assert.ok(average(queues, 25, carolsOfOne) >= 6.5, `${average(queues, 25, carolsOfOne)} carols in the first 25 songs`);
  assert.ok(average(queues, 60, carolsOfOne) >= 13, `${average(queues, 60, carolsOfOne)} of 14 carols in 60 songs`);
});

for (const mode of ['radio', 'mix'] as const) {
  test(`${mode}: songs that score the same are not taken in library order, so the last artists of the library are played too`, async () => {
    const u = await createUser({ username: `ra-${mode}-last`, password: 'pass1234' });
    const last = new Set(same.slice(-10 * 15).map(artistOf)); // the last 10 of 40 artists
    for (const n of [1, 2, 3, 4, 5]) {
      const from = radio(u, { seedItemId: same[0], mode, libraryId: SAME }, 60, seeded(n)).filter((a) => last.has(a)).length;
      assert.ok(from >= 6, `radio ${n}: ${from} of 60 songs are by the last quarter of the artists`);
    }
  });
}

test("More like this lists the seed's artist as often as it may, however much of it was heard", async () => {
  const u = await createUser({ username: 'ra-like', password: 'pass1234' });
  const list = () => similarSongs(u, same[0], 40).map((i) => i.id);
  const before = list();
  // No artist twice within four songs, so the closest one is every fourth.
  before.forEach((id, i) => assert.equal(artistOf(id) === artistOf(same[0]), i % 4 === 3, before.map(artistOf).join(' ')));
  for (const id of same.slice(0, 15)) db.run('INSERT INTO play_history (user_id, item_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?)', u.id, id, iso, 'file', 'web');
  assert.deepEqual(list(), before);
});
