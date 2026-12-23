// A radio goes round many artists: with plenty of artists that fit, it does not keep coming back to the same few
// (the seed's artist, or the first ones in the library when many songs score the same).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');

const iso = new Date().toISOString();

function library(id: string, artists: number, perArtist: number, genre: string, year: (a: number) => number): string[] {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', iso);
  const ids: string[] = [];
  const genres = JSON.stringify([genre]);
  for (let a = 0; a < artists; a++) {
    const artist = `${id}-a${a}`, album = `${artist}-al`;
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
refreshFeatureMap();

const artistOf = (id: string) => id.split('-al')[0];

/** A radio as an app plays it: 25 songs, then top-ups of 10 that send the whole queue as history. Artists, in order. */
function radio(user: Parameters<typeof buildMix>[0], req: Record<string, unknown>, songs: number, random: () => number): string[] {
  const first = buildMix(user, { ...req, count: 25 }, undefined, { random });
  const queue = first.tracks.map((t) => t.item.id);
  while (queue.length < songs) {
    const more = buildMix(user, { ...req, seedItemId: undefined, anchorIds: first.anchorIds, energyPct: first.energyPct, history: queue.slice(), count: 10 }, undefined, { random });
    if (!more.tracks.length) break;
    queue.push(...more.tracks.map((t) => t.item.id));
  }
  assert.equal(new Set(queue).size, queue.length, 'no song twice');
  return queue.slice(0, songs).map(artistOf);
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
