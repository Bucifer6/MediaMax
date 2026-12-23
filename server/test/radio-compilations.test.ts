// Compilation songs and songs without an artist are filed under one library artist ("Various Artists", "Unknown
// Artist"). A radio takes each of them as its own performer: they neither keep each other away as one artist would,
// nor count as "more by the same artist" when a radio starts from one of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, getUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix, orderTracks } = await import('../src/services/dj/mix.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { rebuildCredits } = await import('../src/services/music/credits.ts');
const { applyIdentification } = await import('../src/services/music/acoustid.ts');
const { fillRecordingsFromRelease } = await import('../src/services/music/musicbrainz.ts');
const { isPlaceholderArtist } = await import('../src/services/music/placeholderArtist.ts');

const iso = new Date().toISOString();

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

const newLibrary = (id: string) => db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', iso);
function addArtist(lib: string, id: string, title: string, mbid?: string) {
  db.insert('items', { id, library_id: lib, type: 'artist', title, sort_title: title, external_ids: JSON.stringify(mbid ? { musicbrainzArtist: mbid } : {}), added_at: iso, updated_at: iso });
}
/** An album as a scan stores it: `tag(i)` is the artist tag of song i (null: none). The songs. */
function album(lib: string, artist: string, id: string, n: number, tag: (i: number) => string | null, genre = 'Pop'): string[] {
  const genres = JSON.stringify([genre]);
  db.insert('items', { id, library_id: lib, type: 'album', title: id, sort_title: id, parent_id: artist, genres, year: 2000, added_at: iso, updated_at: iso });
  return Array.from({ length: n }, (_, i) => {
    const t = `${id}-t${i}`;
    db.insert('items', { id: t, library_id: lib, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: artist, genres, year: 2000, duration_ms: 180000, extra: JSON.stringify({ tags: { artist: tag(i) } }), added_at: iso, updated_at: iso });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
    return t;
  });
}

// 120 songs on 6 compilations, by 60 singers with two songs each and the band Alpha, beside 30 artists with 10 songs.
const POP = 'rc-pop';
newLibrary(POP);
addArtist(POP, 'rc-va', 'Various Artists');
const own = Array.from({ length: 30 }, (_, a) => {
  addArtist(POP, `rc-a${a}`, a ? `Band ${a}` : 'Alpha');
  return album(POP, `rc-a${a}`, `rc-a${a}-al`, 10, () => (a ? `Band ${a}` : 'Alpha'));
});
const compilations = Array.from({ length: 6 }, (_, c) => album(POP, 'rc-va', `rc-c${c}`, 20, (i) => (i === 0 ? 'Alpha feat. Somebody' : i === 1 ? 'Alpha' : `Singer ${(c * 20 + i) % 60}`))).flat();
// Songs nobody has a name for.
const NAMELESS = 'rc-nameless';
newLibrary(NAMELESS);
addArtist(NAMELESS, 'rc-unknown', 'Unknown Artist');
const nameless = Array.from({ length: 3 }, (_, c) => album(NAMELESS, 'rc-unknown', `rc-u${c}`, 20, () => null)).flat();
Array.from({ length: 30 }, (_, a) => {
  addArtist(NAMELESS, `rc-n${a}`, `Name ${a}`);
  return album(NAMELESS, `rc-n${a}`, `rc-n${a}-al`, 6, () => `Name ${a}`);
});
for (const lib of [POP, NAMELESS]) rebuildCredits(lib);
refreshFeatureMap();

const compilation = new Set(compilations);
const performer = (id: string) => getFeatureMap().byId(id)!.performer;
const newUser = async (username: string) => getUser((await createUser({ username, password: 'pass1234' })).id)!;
function play(user: Parameters<typeof buildMix>[0], req: Record<string, unknown>, songs: number, random: () => number): string[] {
  const first = buildMix(user, { ...req, count: 25 }, undefined, { random });
  const queue = first.tracks.map((t) => t.item.id);
  while (queue.length < songs) {
    const more = buildMix(user, { ...req, seedItemId: undefined, anchorIds: first.anchorIds, energyPct: first.energyPct, history: queue.slice(), count: 10 }, undefined, { random });
    if (!more.tracks.length) break;
    queue.push(...more.tracks.map((t) => t.item.id));
  }
  return queue.slice(0, songs);
}
const average = (queues: string[][], is: (id: string) => boolean) => queues.reduce((n, q) => n + q.filter(is).length, 0) / queues.length;
const RADIOS = [1, 2, 3, 4, 5, 6];

test('the performer of a song: its library artist, or on a compilation the artist it is tagged with', () => {
  assert.equal(performer(own[3][0]), 'rc-a3');
  assert.equal(performer('rc-c0-t1'), 'rc-a0', 'a library artist on a compilation is that artist');
  assert.equal(performer('rc-c0-t2'), performer('rc-c3-t2'), 'the same singer on two compilations');
  assert.notEqual(performer('rc-c0-t2'), performer('rc-c0-t3'));
  assert.ok(performer('rc-c0-t2'));
  assert.equal(performer(nameless[0]), null, 'nobody known');
  assert.equal(getFeatureMap().byId('rc-c0-t2')!.artistId, 'rc-va', 'it stays on the page of its library artist');
});

test('the performer follows a changed credit', () => {
  db.run("UPDATE items SET extra = ? WHERE id = 'rc-c5-t9'", JSON.stringify({ tags: { artist: 'Band 7' } }));
  rebuildCredits(POP, ['rc-c5-t9']);
  assert.equal(performer('rc-c5-t9'), 'rc-a7');
});

test('a song nobody was known for gets its performer as soon as it is identified', () => {
  const [one, two] = nameless.slice(-2);
  assert.equal(performer(one), null);
  applyIdentification(one, { recordingMbid: null, acoustid: '', title: 'Found', artists: [{ name: 'Name 4', mbid: null, joinPhrase: '' }], score: 0.9 });
  assert.equal(performer(one), 'rc-n4');
  // The credits of an album's release, as MusicBrainz gives them.
  db.run("UPDATE items SET title = 'Lonely River' WHERE id = ?", two);
  const track = { position: 7, title: 'Lonely River', length: 180000, 'artist-credit': [{ name: 'Name 5', artist: { id: 'b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d', name: 'Name 5' } }] };
  assert.equal(fillRecordingsFromRelease('rc-u2', { media: [{ position: 1, tracks: [track] }] }), 1);
  assert.equal(performer(two), 'rc-n5');
  for (const id of [one, two]) db.run("UPDATE items SET provider_meta = '{}' WHERE id = ?", id);
  rebuildCredits(NAMELESS, [one, two]);
  assert.deepEqual([performer(one), performer(two)], [null, null]);
});

test('names that stand for no artist, in several spellings and languages, and by MusicBrainz id', () => {
  for (const name of ['Various Artists', 'various artists', 'Various', 'VA', 'V.A.', 'V/A', '[unknown]', '<Unknown>', 'Unknown Artist', '[no artist]', 'Verschiedene Künstler', 'Verschiedene Interpreten',
    'Artistes divers', 'Varios Artistas', 'Vários Artistas', 'Artisti Vari', 'Artiști diverși', 'Diverse artiesten', 'Różni wykonawcy', 'Různí interpreti', 'Разные исполнители', '群星', 'ヴァリアス・アーティスト', '']) {
    assert.ok(isPlaceholderArtist(name), name);
  }
  for (const name of ['Varius Manx', 'Queen', 'Unknown Mortal Orchestra', 'Diverse', 'Artist', 'Vampire Weekend', '!!!', 'The The']) assert.ok(!isPlaceholderArtist(name), name);
  assert.ok(isPlaceholderArtist('Divers', '89ad4ac3-39f7-470e-963a-56509c546377'), 'Various Artists by its id, whatever it is called');
  assert.ok(!isPlaceholderArtist('Divers', 'b10bbbfc-cf9e-42e0-be17-e2c3e1d2600d'));
});

for (const mode of ['radio', 'mix']) {
  test(`${mode}: compilation songs are played like other songs of the style`, async () => {
    const u = await newUser(`rc-share-${mode}`);
    const queues = RADIOS.map((n) => play(u, { seedItemId: own[n][0], mode, libraryId: POP }, 60, seeded(n)));
    // 120 of the 420 songs are on compilations: 17 of 60 is their even share.
    assert.ok(average(queues, (id) => compilation.has(id)) >= 12, `${average(queues, (id) => compilation.has(id)).toFixed(1)} of 60 songs are from compilations`);
    // An artist on a compilation and on its own album is one artist.
    for (const q of queues) {
      const who = q.map(performer);
      who.forEach((p, i) => assert.ok(!p || !who.slice(Math.max(0, i - 3), i).includes(p), `${p} twice within four songs`));
    }
  });
  test(`${mode}: songs without an artist are played like other songs of the style`, async () => {
    const u = await newUser(`rc-nameless-${mode}`);
    const queues = RADIOS.map((n) => play(u, { seedItemId: `rc-n${n}-al-t0`, mode, libraryId: NAMELESS }, 60, seeded(n)));
    // 60 of the 240 songs: 15 of 60 is their even share.
    const share = average(queues, (id) => nameless.includes(id));
    assert.ok(share >= 10, `${share.toFixed(1)} of 60 songs have no artist`);
  });
  test(`${mode}: a radio from the page of Various Artists is not held by compilations`, async () => {
    const u = await newUser(`rc-seed-${mode}`);
    for (const seedItemId of ['rc-va', 'rc-c2-t5']) {
      const queues = RADIOS.map((n) => play(u, { seedItemId, mode, libraryId: POP }, 60, seeded(n)));
      const share = average(queues, (id) => compilation.has(id));
      assert.ok(queues.every((q) => compilation.has(q[0])), 'it starts with one of them');
      assert.ok(share <= 32, `${share.toFixed(1)} of 60 songs are from compilations`);
      assert.ok(new Set(queues[0].map(performer)).size >= 30, `${new Set(queues[0].map(performer)).size} performers in 60 songs`);
    }
  });
}

test('Play as mix still takes a compilation by its library artist', async () => {
  const u = await newUser('rc-order');
  const order = () => orderTracks(u, { source: { type: 'library', id: POP }, limit: 200 }, undefined, { random: seeded(3) }).ids;
  const before = order();
  db.run('DELETE FROM track_artists');
  refreshFeatureMap();
  assert.equal(performer('rc-c0-t2'), null);
  assert.deepEqual(order(), before);
});
