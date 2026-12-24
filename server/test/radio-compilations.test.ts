// Compilation songs and songs without an artist are filed under one library artist ("Various Artists", "Unknown
// Artist"). A radio takes each of them as its own performer: they neither keep each other away as one artist would,
// nor count as "more by the same artist" when a radio starts from one of them. Those with no artist at all come up about
// as often as their share of the songs that fit, and not many in a row.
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
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');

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
function album(lib: string, artist: string, id: string, n: number, tag: (i: number) => string | null, genre: string | string[] = 'Pop', year = 2000): string[] {
  const genres = JSON.stringify(genre ? [genre].flat() : []);
  db.insert('items', { id, library_id: lib, type: 'album', title: id, sort_title: id, parent_id: artist, genres, year, added_at: iso, updated_at: iso });
  return Array.from({ length: n }, (_, i) => {
    const t = `${id}-t${i}`;
    db.insert('items', { id: t, library_id: lib, type: 'track', title: t, sort_title: t, parent_id: id, grandparent_id: artist, genres, year, duration_ms: 180000, extra: JSON.stringify({ tags: { artist: tag(i) } }), added_at: iso, updated_at: iso });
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

interface Analysis { bpm: number; camelot: string; energy: number; sound: number[] }
const rnd = seeded(23);
const vector = () => Array.from({ length: SOUND_DIM }, () => rnd());
const year = () => 1970 + Math.floor(rnd() * 50);
/** Songs of one sound, those of an artist a little more alike. */
const HOUSE_SOUND = vector();
function analysedAs(group: number[]): () => Analysis {
  const own = vector();
  return () => ({ bpm: 80 + rnd() * 70, camelot: `${1 + Math.floor(rnd() * 12)}A`, energy: rnd(), sound: group.map((v, i) => v * 6 + own[i] * 3 + rnd() * 4) });
}
function analyse(songs: string[], next: () => Analysis) {
  for (const t of songs) {
    const a = next();
    db.insert('track_analysis', { item_id: t, version: 4, bpm: a.bpm, bpm_confidence: 0.8, camelot: a.camelot, energy: a.energy, analyzed_at: iso, timbre: JSON.stringify(a.sound.slice(0, 26)) });
    db.insert('track_sound', { item_id: t, media_mtime: 1, version: SOUND_VERSION, vector: encodeVector(a.sound), analyzed_at: iso, error: null });
  }
}
interface Mixed { lib: string; known: string[][]; nobody: string[] }
/** A library of `artists` artists with `per` songs each and `n` songs by nobody known, all of one genre ('' = no tag). */
function mixed(lib: string, artists: number, per: number, n: number, genre: string, analysed: { known?: boolean; nobody?: boolean } = {}, nobodyYear = year): Mixed {
  newLibrary(lib);
  addArtist(lib, `${lib}-un`, 'Unknown Artist');
  const known = Array.from({ length: artists }, (_, a) => {
    addArtist(lib, `${lib}-a${a}`, `${lib} ${a}`);
    const songs = album(lib, `${lib}-a${a}`, `${lib}-a${a}-al`, per, () => `${lib} ${a}`, genre, year());
    if (analysed.known) analyse(songs, analysedAs(HOUSE_SOUND));
    return songs;
  });
  const nobody = Array.from({ length: Math.ceil(n / 10) }, (_, c) => album(lib, `${lib}-un`, `${lib}-u${c}`, 10, () => null, genre, nobodyYear())).flat();
  if (analysed.nobody) analyse(nobody, () => analysedAs(HOUSE_SOUND)());
  return { lib, known, nobody };
}
const BOTH = { known: true, nobody: true };
/** Songs by nobody beside known artists: what each library is, and whether a mix is asked for too. */
const MIXED: [string, Mixed, ('radio' | 'mix')[]][] = [
  ['60 beside 30 artists', mixed('rc-m1', 30, 10, 60, 'Pop'), ['radio', 'mix']],
  ['60 beside 30 artists, analysed', mixed('rc-m2', 30, 10, 60, 'Pop', BOTH), ['radio', 'mix']],
  ['100 beside 40 artists', mixed('rc-m3', 40, 15, 100, 'Pop'), ['radio', 'mix']],
  ['100 beside 40 artists, analysed', mixed('rc-m4', 40, 15, 100, 'Pop', BOTH), ['radio', 'mix']],
  ['30 beside 60 artists', mixed('rc-m5', 60, 10, 30, 'Pop'), ['radio', 'mix']],
  ['150 beside 30 artists', mixed('rc-m9', 30, 10, 150, 'Pop'), ['radio', 'mix']],
  ['60 beside 8 artists', mixed('rc-m6', 8, 25, 60, 'Pop'), ['radio', 'mix']],
  ['20 beside 4 artists', mixed('rc-m10', 4, 25, 20, 'Pop'), ['radio', 'mix']],
  // Further from the seed's year than the others.
  ['100 from 1930 beside 40 artists', mixed('rc-m11', 40, 15, 100, 'Pop', {}, () => 1930), ['radio', 'mix']],
  ['100 beside 40 artists, no tags', mixed('rc-m7', 40, 15, 100, ''), ['radio', 'mix']],
  // Counted as neutral, a song that was not analysed is closer to the seed than most. A mix takes the known tempos first.
  ['60 not analysed beside 30 analysed artists', mixed('rc-m8', 30, 10, 60, 'Pop', { known: true }), ['radio']],
];
// A style of 44 songs, 20 of them by nobody: too few to draw from alone in a library of 2,600 songs of another style.
const SMALL = mixed('rc-small', 6, 4, 20, 'Reggae');
for (let a = 0; a < 130; a++) {
  addArtist(SMALL.lib, `rc-big${a}`, `Big ${a}`);
  album(SMALL.lib, `rc-big${a}`, `rc-big${a}-al`, 20, () => `Big ${a}`, 'Classical');
}
// Nearly everything is by nobody; everything is.
const MOSTLY = mixed('rc-most', 5, 10, 300, 'Pop'), ALL = mixed('rc-all', 0, 0, 120, 'Pop');
// Two styles, each with songs by nobody.
const STYLES = 'rc-styles';
newLibrary(STYLES);
addArtist(STYLES, 'rc-sun', 'Unknown Artist');
const inStyle = Object.fromEntries(['Rock', 'Classical'].map((g) => {
  const known = Array.from({ length: 15 }, (_, a) => {
    addArtist(STYLES, `rc-s${g}${a}`, `${g} ${a}`);
    return album(STYLES, `rc-s${g}${a}`, `rc-s${g}${a}-al`, 10, () => `${g} ${a}`, g);
  }).flat();
  return [g, { known, nobody: Array.from({ length: 6 }, (_, c) => album(STYLES, 'rc-sun', `rc-su${g}${c}`, 10, () => null, g)).flat() }];
}));
// An untagged library of two sounds, each with songs by nobody.
const SOUNDS = 'rc-sounds';
newLibrary(SOUNDS);
addArtist(SOUNDS, 'rc-soun', 'Unknown Artist');
const inSound = [vector(), vector()].map((sound, g) => {
  for (let a = 0; a < 15; a++) {
    addArtist(SOUNDS, `rc-so${g}-${a}`, `Sound ${g} ${a}`);
    analyse(album(SOUNDS, `rc-so${g}-${a}`, `rc-so${g}-${a}-al`, 15, () => `Sound ${g} ${a}`, ''), analysedAs(sound));
  }
  const nobody = Array.from({ length: 5 }, (_, c) => album(SOUNDS, 'rc-soun', `rc-sou${g}-${c}`, 10, () => null, '')).flat();
  analyse(nobody, () => analysedAs(sound)());
  return { nobody };
});
/** Pop by ten artists and `n` songs by nobody, and 12 carols of the same style: six choirs with two each, or nobody known (`byNobody`). */
function winter(lib: string, n: number, byNobody: (choir: number) => boolean) {
  const pop = mixed(lib, 10, 10, n, 'Pop');
  const carols = Array.from({ length: 6 }, (_, c) => {
    addArtist(lib, `${lib}-ch${c}`, `Choir ${c}`);
    return album(lib, byNobody(c) ? `${lib}-un` : `${lib}-ch${c}`, `${lib}-ch${c}-al`, 2, () => (byNobody(c) ? null : `Choir ${c}`), ['Pop', 'Christmas'], 1960);
  }).flat();
  return { ...pop, carols };
}
const WINTERS = [winter('rc-winter1', 100, () => false), winter('rc-winter2', 100, (c) => c % 2 === 0), winter('rc-winter3', 100, () => true)];
for (const lib of [POP, NAMELESS, STYLES, SOUNDS, MOSTLY.lib, ALL.lib, SMALL.lib, ...WINTERS.map((w) => w.lib), ...MIXED.map(([, m]) => m.lib)]) rebuildCredits(lib);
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
    assert.ok(share >= 10 && share <= 22, `${share.toFixed(1)} of 60 songs have no artist`);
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

/** The most songs in a row that `is` holds for. */
function longestRun(queue: string[], is: (id: string) => boolean): number {
  let most = 0, run = 0;
  for (const id of queue) most = Math.max(most, (run = is(id) ? run + 1 : 0));
  return most;
}
const SEEDS = Array.from({ length: 10 }, (_, n) => n + 1);

for (const [what, { lib, known, nobody }, modes] of MIXED) {
  for (const mode of modes) {
    test(`${mode}: songs by nobody known come up at about their share, ${what}`, async () => {
      const u = await newUser(`${lib}-${mode}`);
      const isNobody = (id: string) => nobody.includes(id);
      const queues = SEEDS.map((n) => play(u, { seedItemId: known[n % known.length][n % 10], mode, libraryId: lib }, 60, seeded(n * 7)));
      const even = 60 * nobody.length / (nobody.length + known.flat().length);
      const share = average(queues, isNobody);
      assert.ok(share >= even * 0.6 && share <= even * 1.4, `${share.toFixed(1)} of 60 songs are by nobody, ${even.toFixed(1)} is even`);
      const runs = queues.map((q) => longestRun(q, isNobody));
      assert.ok(runs.reduce((a, b) => a + b, 0) / runs.length <= 4 && Math.max(...runs) <= 6, `in a row: ${runs}`);
    });
  }
}

for (const mode of ['radio', 'mix']) {
  test(`${mode}: after songs that were all by known artists, those by nobody do not make up for it in one row`, async () => {
    const u = await newUser(`rc-after-${mode}`);
    const { lib, known, nobody } = MIXED.find(([what]) => what === '150 beside 30 artists')![1];
    for (const n of SEEDS) {
      // 30 songs of the queue came from elsewhere (an album, a playlist): Endless goes on from there.
      const history = known.map((songs) => songs[9]);
      const next = buildMix(u, { anchorIds: [known[n][0]], history, mode, libraryId: lib, count: 30 }, undefined, { random: seeded(n) }).tracks.map((t) => t.item.id);
      const run = longestRun(next, (id) => nobody.includes(id));
      assert.ok(run <= 4, `${run} in a row by nobody`);
    }
  });

  test(`${mode}: after an album by nobody known, songs by nobody come back within a few rounds`, async () => {
    const u = await newUser(`rc-back-${mode}`);
    for (const [what, most] of [['150 beside 30 artists', 12], ['60 beside 8 artists', 18]] as const) {
      const { lib, known, nobody } = MIXED.find(([w]) => w === what)![1];
      const waits = SEEDS.map((n) => {
        const next = buildMix(u, { anchorIds: [known[n % known.length][0]], history: nobody.slice(0, 25), mode, libraryId: lib, count: 40 }, undefined, { random: seeded(n) }).tracks.map((t) => t.item.id);
        return next.findIndex((id) => nobody.includes(id));
      });
      assert.ok(waits.every((w) => w >= 1 && w < most), `${what}: songs before the first by nobody: ${waits}`);
    }
  });

  test(`${mode}: in a small style their share is that of the style, not of all songs`, async () => {
    const u = await newUser(`rc-small-${mode}`);
    const isNobody = (id: string) => SMALL.nobody.includes(id);
    const style = new Set([...SMALL.known.flat(), ...SMALL.nobody]);
    const queues = SEEDS.map((n) => play(u, { seedItemId: SMALL.known[n % 6][n % 4], mode, libraryId: SMALL.lib }, 25, seeded(n * 7)));
    for (const q of queues) assert.ok(q.every((id) => style.has(id)));
    const share = average(queues, isNobody);
    assert.ok(share >= 6 && share <= 17, `${share.toFixed(1)} of 25 songs are by nobody, 11 is even`);
  });

  test(`${mode}: a library where nearly everything is by nobody plays on`, async () => {
    const u = await newUser(`rc-mostly-${mode}`);
    for (const { lib, known, nobody } of [MOSTLY, ALL]) {
      const queues = RADIOS.map((n) => play(u, { seedItemId: (known.length ? known[n % known.length] : nobody)[n], mode, libraryId: lib }, 100, seeded(n)));
      for (const q of queues) assert.equal(new Set(q).size, 100, 'a hundred songs, none twice');
      const even = 100 * nobody.length / (nobody.length + known.flat().length);
      const share = average(queues, (id) => nobody.includes(id));
      assert.ok(Math.abs(share - even) <= 5, `${share.toFixed(1)} of 100 songs are by nobody, ${even.toFixed(1)} is even`);
    }
  });

  test(`${mode}: a radio from a song by nobody stays with its style, or its sound`, async () => {
    const u = await newUser(`rc-stays-${mode}`);
    for (const n of RADIOS) {
      for (const [g, { known, nobody }] of Object.entries(inStyle)) {
        const songs = new Set([...known, ...nobody]);
        const q = play(u, { seedItemId: nobody[n * 7], mode, libraryId: STYLES }, 60, seeded(n));
        assert.ok(q.every((id) => songs.has(id)), `all of them are ${g}`);
        const run = longestRun(q, (id) => nobody.includes(id));
        assert.ok(run <= 6, `${run} in a row by nobody`);
      }
      inSound.forEach(({ nobody }, g) => {
        const q = play(u, { seedItemId: nobody[n * 7], mode, libraryId: SOUNDS }, 60, seeded(n));
        const same = q.filter((id) => id.startsWith(`rc-so${g}-`) || id.startsWith(`rc-sou${g}-`)).length;
        assert.ok(same >= 57, `${same} of 60 songs sound like the seed`);
      });
    }
  });
}

for (const [n, whose] of ['by choirs', 'half of them by nobody known', 'by nobody known'].entries()) {
  test(`asked for Christmas music, carols ${whose} come before liked songs by nobody that are due`, async () => {
    const { lib, known, nobody, carols } = WINTERS[n];
    const u = await newUser(lib);
    const now = Date.now();
    // The carols were heard last week, which counts against them.
    for (const t of carols) db.run('INSERT INTO play_history (user_id, item_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?)', u.id, t, new Date(now - 8 * 86_400_000).toISOString(), 'file', 'web');
    for (const t of nobody) db.run('INSERT INTO user_data (user_id, item_id, favorite, rating) VALUES (?, ?, 1, 10)', u.id, t);
    const queues = Array.from({ length: 60 }, (_, i) => buildMix(u, { seedItemId: known[i % 10][1], occasion: 'christmas', mode: 'radio', libraryId: lib, count: 13 }, undefined, { random: seeded(i), now }).tracks.map((t) => t.item.id));
    const others = queues.flatMap((q) => q.slice(1)).filter((id) => !carols.includes(id)).length;
    assert.ok(others <= 6, `${others} of 720 songs came before a carol`);
  });
}

test('asked for Christmas music after an album by nobody known, carols by nobody known still come first', async () => {
  const { lib, known, nobody, carols } = WINTERS[1];
  const u = await newUser('rc-after-album');
  for (const n of SEEDS) {
    const next = buildMix(u, { anchorIds: [known[n % 10][1]], history: nobody.slice(0, 25), occasion: 'christmas', mode: 'radio', libraryId: lib, count: 12 }, undefined, { random: seeded(n) }).tracks.map((t) => t.item.id);
    assert.deepEqual(next.filter((id) => !carols.includes(id)), []);
  }
});

test('Play as mix still takes a compilation by its library artist', async () => {
  const u = await newUser('rc-order');
  const order = () => orderTracks(u, { source: { type: 'library', id: POP }, limit: 200 }, undefined, { random: seeded(3) }).ids;
  const before = order();
  db.run('DELETE FROM track_artists');
  refreshFeatureMap();
  assert.equal(performer('rc-c0-t2'), null);
  assert.deepEqual(order(), before);
});
