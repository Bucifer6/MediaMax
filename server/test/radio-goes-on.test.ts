// A radio, Endless and a mix go on as long as there are songs, whatever their tempo: a song that cannot be beat-matched is
// joined plainly instead of ending the music. And music without style tags does not stay with the few artists a radio
// already played: it goes round many artists, close to the seed's sound when the songs were analysed.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, getUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { buildMix, tempoDistance } = await import('../src/services/dj/mix.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');

const iso = new Date().toISOString();
type Mode = 'radio' | 'mix';
interface Analysis { bpm: number; sound?: number[] }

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
const rnd = seeded(17);

const newLibrary = (id: string) => db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, 'music', '[]', iso);

/** An artist `<lib>-<name>` with one album of `n` songs, tagged `genre` ('' = no tag). The songs. */
function artist(lib: string, name: string, n: number, genre: string, o: { year?: number; analysed?: () => Analysis | null } = {}): string[] {
  const id = `${lib}-${name}`, album = `${id}-al`, genres = JSON.stringify(genre ? [genre] : []), year = o.year ?? 2000;
  db.insert('items', { id, library_id: lib, type: 'artist', title: id, sort_title: id, added_at: iso, updated_at: iso });
  db.insert('items', { id: album, library_id: lib, type: 'album', title: album, sort_title: album, parent_id: id, genres, year, added_at: iso, updated_at: iso });
  return Array.from({ length: n }, (_, i) => {
    const t = `${album}-t${i}`;
    db.insert('items', { id: t, library_id: lib, type: 'track', title: t, sort_title: t, parent_id: album, grandparent_id: id, genres, year, duration_ms: 200000, added_at: iso, updated_at: iso });
    db.insert('media', { id: `${t}-m`, item_id: t, path: `/music/${t}.mp3`, container: 'mp3', duration_ms: 200000, size: 1, mtime: 1 });
    const a = o.analysed?.();
    if (a) {
      db.insert('track_analysis', { item_id: t, version: 4, bpm: a.bpm, bpm_confidence: 0.8, camelot: `${1 + Math.floor(rnd() * 12)}A`, energy: rnd(), analyzed_at: iso, timbre: a.sound ? JSON.stringify(a.sound.slice(0, 26)) : null });
      if (a.sound) db.insert('track_sound', { item_id: t, media_mtime: 1, version: SOUND_VERSION, vector: encodeVector(a.sound), analyzed_at: iso, error: null });
    }
    return t;
  });
}

const vector = () => Array.from({ length: SOUND_DIM }, () => rnd());
/** Songs that sound like `group`, each artist and each song a little of its own. */
function soundsLike(group: number[]): () => Analysis {
  const own = vector();
  return () => ({ bpm: 80 + rnd() * 70, sound: group.map((v, i) => v * 6 + own[i] * 3 + rnd() * 4) });
}

/** The same while a library is still being analysed: only this share of the songs is known. */
const partly = (share: number, songs: () => Analysis) => () => {
  const a = songs();
  return rnd() < share ? a : null;
};

const artistOf = (id: string) => id.split('-al')[0];
const most = (list: string[]) => Math.max(...[...new Set(list)].map((a) => list.filter((x) => x === a).length));
/** How many entries follow the same entry. */
const inARow = (list: string[]) => list.filter((x, i) => i && x === list[i - 1]).length;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const newUser = async (username: string) => getUser((await createUser({ username, password: 'pass1234' })).id)!;

/** A radio as an app plays it: 25 songs, then top-ups of 10 that send the whole queue as history. Each answer is full. */
function play(user: Parameters<typeof buildMix>[0], req: Record<string, unknown>, songs: number, random: () => number): string[] {
  const first = buildMix(user, { ...req, count: 25 }, undefined, { random });
  assert.equal(first.tracks.length, 25, 'the first answer is full');
  const queue = first.tracks.map((t) => t.item.id);
  while (queue.length < songs) {
    const more = buildMix(user, { ...req, seedItemId: undefined, anchorIds: first.anchorIds, energyPct: first.energyPct, history: queue.slice(), count: 10 }, undefined, { random });
    assert.equal(more.tracks.length, 10, `the answer after ${queue.length} songs is full`);
    queue.push(...more.tracks.map((t) => t.item.id));
  }
  return queue.slice(0, songs);
}

/* ------------------------------ tempo ------------------------------ */

const HOME = 'go-home', ROCK = 'go-rock', JUMP = 'go-jump';
const STYLES = ['Rock', 'Classical', 'House', 'Jazz'];
newLibrary(HOME); // 160 songs, 4 styles, tempos 60 to 180
const home = Array.from({ length: 16 }, (_, a) => artist(HOME, `a${a}`, 10, STYLES[a % 4], { analysed: () => ({ bpm: 60 + rnd() * 120 }) })).flat();
newLibrary(ROCK); // 600 songs, 4 styles: enough of every tempo
const rock = Array.from({ length: 40 }, (_, a) => artist(ROCK, `a${a}`, 15, STYLES[a % 4], { analysed: () => ({ bpm: 60 + rnd() * 120 }) })).flat();
// One Reggae song at 100 BPM. No other Reggae song is within 6 % of it; the closest ones are at 116 and 117.
newLibrary(JUMP);
const [slow] = artist(JUMP, 'slow', 1, 'Reggae', { analysed: () => ({ bpm: 100 }) });
const near = [116, 117].flatMap((bpm) => artist(JUMP, `n${bpm}`, 4, 'Reggae', { analysed: () => ({ bpm }) }));
for (let a = 0; a < 6; a++) artist(JUMP, `far${a}`, 6, 'Reggae', { analysed: () => ({ bpm: 134 + a }) });
for (let a = 0; a < 6; a++) artist(JUMP, `other${a}`, 6, 'Classical', { analysed: () => ({ bpm: 100 }) });

/* ------------------------------ no tags ------------------------------ */

const PLAIN = 'go-plain', SOUND = 'go-sound', SIMILAR = 'go-sim', SIMILAR_SOUND = 'go-simsound', TAGGED = 'go-tagged';
newLibrary(PLAIN);
const plain = Array.from({ length: 40 }, (_, a) => artist(PLAIN, `a${a}`, 15, '', { year: 1970 + a })).flat();
const groups = [vector(), vector(), vector()];
const groupOf = (id: string) => Number(artistOf(id).split('-a')[1]) % 3;
newLibrary(SOUND);
const sound = Array.from({ length: 40 }, (_, a) => artist(SOUND, `a${a}`, 15, '', { year: 1970 + a, analysed: soundsLike(groups[a % 3]) })).flat();
/** The artists that are similar to artist 3 (all of its sound group). */
const similarArtists = (lib: string) => [6, 9].map((a) => `${lib}-a${a}`);
for (const lib of [SIMILAR, SIMILAR_SOUND]) {
  newLibrary(lib);
  for (let a = 0; a < 40; a++) artist(lib, `a${a}`, 15, '', { year: 1970 + a, analysed: lib === SIMILAR_SOUND ? soundsLike(groups[a % 3]) : undefined });
  for (const s of similarArtists(lib)) {
    db.insert('artist_similarity', { artist_id: `${lib}-a3`, similar_id: s, score: 0.9 });
    db.insert('artist_similarity', { artist_id: s, similar_id: `${lib}-a3`, score: 0.9 });
  }
}
// Rock, Classical and House with their own sound, and one artist without tags that sounds like Rock.
newLibrary(TAGGED);
const styleOf = (id: string) => STYLES[Number(artistOf(id).split('-a')[1]) % 3];
for (let a = 0; a < 60; a++) artist(TAGGED, `a${a}`, 10, STYLES[a % 3], { year: 1970 + (a % 40), analysed: soundsLike(groups[a % 3]) });
const untaggedSeeds = artist(TAGGED, 'a60', 10, '', { analysed: soundsLike(groups[0]) });
// A small style whose artists also have songs without tags, beside much other music.
const SMALL = 'go-small';
newLibrary(SMALL);
for (let a = 0; a < 60; a++) artist(SMALL, `o${a}`, 10, ['Rock', 'Pop', 'House', 'Jazz', 'Metal', 'Country'][a % 6], { analysed: soundsLike(groups[a % 2]) });
for (let a = 0; a < 4; a++) {
  const like = soundsLike(groups[2]);
  artist(SMALL, `s${a}`, 10, 'Reggae', { analysed: like });
  artist(SMALL, `s${a}-u`, 10, '', { analysed: like });
  db.run('UPDATE items SET grandparent_id = ? WHERE grandparent_id = ?', `${SMALL}-s${a}`, `${SMALL}-s${a}-u`);
}
// The library without tags and the tagged one with an untagged artist again, while they are still being analysed.
const SHARES = [0.95, 0.8, 0.1];
const partSound = (share: number) => `go-part${share * 100}`, partTagged = (share: number) => `go-ptag${share * 100}`;
const isAnalysed = (id: string) => !!db.get('SELECT 1 FROM track_sound WHERE item_id = ?', id);
for (const share of SHARES) {
  newLibrary(partSound(share));
  for (let a = 0; a < 40; a++) artist(partSound(share), `a${a}`, 15, '', { year: 1970 + a, analysed: partly(share, soundsLike(groups[a % 3])) });
  newLibrary(partTagged(share));
  for (let a = 0; a < 60; a++) artist(partTagged(share), `a${a}`, 10, STYLES[a % 3], { year: 1970 + (a % 40), analysed: partly(share, soundsLike(groups[a % 3])) });
  artist(partTagged(share), 'a60', 10, '', { analysed: soundsLike(groups[0]) });
}
// Six styles with their own sound, half of the artists without tags (artist a: style a % 6, tagged in rows of six).
const HALF = 'go-half', SIX = ['Rock', 'House', 'Jazz', 'Hip Hop', 'Metal', 'Classical'];
newLibrary(HALF);
const sixSounds = SIX.map(vector);
const sixOf = (id: string) => Number(artistOf(id).split('-a')[1]) % 6;
const halfUntagged: string[] = [];
for (let a = 0; a < 42; a++) {
  const tagged = Math.floor(a / 6) % 2 === 0;
  const songs = artist(HALF, `a${a}`, 20, tagged ? SIX[a % 6] : '', { year: 1970 + a, analysed: soundsLike(sixSounds[a % 6]) });
  if (!tagged) halfUntagged.push(...songs);
}
// Music without tags by 20 artists with 200 songs each, 3 or 4 of every sound: all analysed, or one song in 20.
const LONG = 'go-long', LONG_PART = 'go-longpart', ONE = 'go-one';
for (const lib of [LONG, LONG_PART]) {
  newLibrary(lib);
  db.tx(() => {
    for (let a = 0; a < 20; a++) artist(lib, `a${a}`, 200, '', { year: 1970 + a, analysed: partly(lib === LONG ? 1 : 0.05, soundsLike(sixSounds[a % 6])) });
  });
}
newLibrary(ONE); // two artists and nobody else
const two = [0, 1].flatMap((a) => artist(ONE, `a${a}`, 80, '', { analysed: soundsLike(groups[a]) }));
refreshFeatureMap();

const bpmOf = (id: string) => getFeatureMap().byId(id)!.bpm!;
/** How far a song's tempo is from the one before it, as the beat-matching limit measures it. */
const gap = (a: string, b: string) => {
  const t = tempoDistance(bpmOf(a), bpmOf(b))!;
  return Math.max(t.d, Math.abs(t.ratio - 1));
};
const withinLimit = (queue: string[]) => queue.slice(1).filter((id, i) => gap(queue[i], id) <= 0.06 + 1e-9).length / (queue.length - 1);

for (const curve of ['steady', 'wave'] as const) {
  test(`mix: goes on until every song of a small library was played (${curve})`, async () => {
    const u = await newUser(`go-home-${curve}`);
    for (const n of [1, 2, 3, 4]) {
      const queue = play(u, { seedItemId: home[n * 7], mode: 'mix', curve, libraryId: HOME }, 155, seeded(n));
      assert.equal(new Set(queue).size, 155, `mix ${n}: no song twice while others were not played`);
    }
  });
  test(`mix: beat-matches nearly every join of a library with enough of every tempo (${curve})`, async () => {
    const u = await newUser(`go-rock-${curve}`);
    for (const n of [1, 2, 3]) {
      const queue = play(u, { seedItemId: rock[n * 31], mode: 'mix', curve, libraryId: ROCK }, 105, seeded(n));
      assert.ok(withinLimit(queue) >= 0.95, `mix ${n}: ${(100 * withinLimit(queue)).toFixed(1)} % of the joins are within the limit`);
    }
  });
}

test('mix: with no fitting tempo in the style, the closest tempo of that style comes next, joined plainly', async () => {
  const u = await newUser('go-jump');
  for (let n = 1; n <= 8; n++) {
    const mix = buildMix(u, { seedItemId: slow, mode: 'mix', libraryId: JUMP, count: 25 }, undefined, { random: seeded(n) });
    assert.equal(mix.tracks.length, 25);
    assert.equal(mix.tracks[0].item.id, slow);
    assert.ok(near.includes(mix.tracks[1].item.id), `mix ${n}: ${mix.tracks[1].item.id} at ${bpmOf(mix.tracks[1].item.id)} BPM`);
    assert.ok(mix.tracks.every((t) => t.item.genres.includes('Reggae')), 'no song of another style because its tempo fits');
    for (const [i, t] of mix.tracks.entries()) {
      if (!i || gap(mix.tracks[i - 1].item.id, t.item.id) <= 0.06) continue;
      assert.notEqual(t.transition!.style, 'blend', 'never beat-matched beyond the limit');
      assert.equal(t.transition!.tempoRatio, 1, 'never stretched beyond the limit');
    }
  }
});

test('mix: a set made for a length may finish early instead', async () => {
  const u = await newUser('go-length');
  const mix = buildMix(u, { seedItemId: slow, mode: 'mix', libraryId: JUMP, durationMin: 60 }, undefined, { random: seeded(1) });
  assert.equal(mix.tracks.length, 1);
});

test('Your DJ: a typed request goes on when no song of the style has the tempo of the last one', async () => {
  const { startSession, requestSession, getSession } = await import('../src/services/dj/session.ts');
  const u = await newUser('go-dj');
  const session = getSession(u, (await startSession(u, {})).id)!;
  for (let k = 0; k < 6; k++) {
    const answer = await requestSession(u, session, { text: 'reggae', history: [slow] });
    assert.ok('items' in answer, 'an answer');
    assert.ok(answer.items.length >= 4, `${answer.items.length} songs`);
  }
});

for (const mode of ['radio', 'mix'] as Mode[]) {
  test(`${mode}: music without tags goes round many artists`, async () => {
    const u = await newUser(`go-plain-${mode}`);
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const artists = play(u, { seedItemId: plain[n * 90], mode, libraryId: PLAIN }, 60, seeded(n)).map(artistOf);
      const in25 = new Set(artists.slice(0, 25)).size;
      assert.ok(in25 >= 15, `radio ${n}: ${in25} artists in the first 25 songs`);
      assert.ok(new Set(artists).size >= 20, `radio ${n}: ${new Set(artists).size} artists in 60 songs`);
      assert.ok(most(artists.slice(0, 25)) <= 5, `radio ${n}: one artist ${most(artists.slice(0, 25))} times in the first 25 songs`);
    }
  });
  test(`${mode}: analysed music without tags stays with the seed's sound, from many artists`, async () => {
    const u = await newUser(`go-sound-${mode}`);
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const seed = sound[n * 80];
      const queue = play(u, { seedItemId: seed, mode, libraryId: SOUND }, 60, seeded(n)), artists = queue.map(artistOf);
      const same = queue.filter((id) => groupOf(id) === groupOf(seed)).length;
      assert.ok(same >= 57, `radio ${n}: ${same} of 60 songs sound like the seed`);
      // The seed's group has 13 or 14 artists.
      const in25 = new Set(artists.slice(0, 25)).size;
      assert.ok(in25 >= 8, `radio ${n}: ${in25} artists in the first 25 songs`);
      assert.ok(new Set(artists).size >= 11, `radio ${n}: ${new Set(artists).size} artists in 60 songs`);
      assert.ok(most(artists.slice(0, 25)) <= 6, `radio ${n}: one artist ${most(artists.slice(0, 25))} times in the first 25 songs`);
    }
  });
  for (const [name, lib] of [['', SIMILAR], [' that is analysed', SIMILAR_SOUND]] as const) {
    test(`${mode}: two similar artists come closer but do not hold a radio of music without tags${name}`, async () => {
      const u = await newUser(`${lib}-${mode}`);
      const queues = [1, 2, 3, 4, 5, 6].map((n) => play(u, { seedItemId: `${lib}-a3-al-t${n}`, mode, libraryId: lib }, 60, seeded(n)).map(artistOf));
      for (const [n, artists] of queues.entries()) assert.ok(new Set(artists.slice(0, 25)).size >= (lib === SIMILAR ? 15 : 8), `radio ${n + 1}: ${artists.slice(0, 25).join(' ')}`);
      // A stranger's even share is one song in 40, or with the sound known one in the group's 14 artists.
      const share = queues.flat().filter((a) => similarArtists(lib).includes(a)).length / (queues.length * 60 * 2);
      const even = lib === SIMILAR ? 1 / 40 : 1 / 14;
      if (mode === 'radio') assert.ok(share > even * 1.2, `a similar artist has ${(100 * share).toFixed(1)} % of the songs`);
    });
  }
  test(`${mode}: a song without tags in a tagged library starts a radio of the style it sounds like`, async () => {
    const u = await newUser(`go-tagged-${mode}`);
    for (const n of [1, 2, 3, 4, 5, 6]) {
      const queue = play(u, { seedItemId: untaggedSeeds[n], mode, libraryId: TAGGED }, 60, seeded(n));
      assert.ok(queue.every((id) => styleOf(id) === 'Rock'), `radio ${n}: ${queue.map(styleOf).join(' ')}`);
    }
  });
}

for (const mode of ['radio', 'mix'] as Mode[]) {
  for (const share of SHARES) {
    const analysed = `${share * 100} % analysed`;
    test(`${mode}: music without tags stays with the seed's sound while it is ${analysed}`, async () => {
      const lib = partSound(share), u = await newUser(`${lib}-${mode}`);
      const seeds = db.all<{ id: string }>('SELECT item_id AS id FROM track_sound WHERE item_id LIKE ? ORDER BY item_id', `${lib}-%`).map((r) => r.id);
      for (const n of [1, 2, 3, 4, 5, 6]) {
        const seed = seeds[Math.floor((n * seeds.length) / 7)];
        const queue = play(u, { seedItemId: seed, mode, libraryId: lib }, 60, seeded(n)), artists = queue.map(artistOf);
        const same = queue.filter((id) => groupOf(id) === groupOf(seed)).length;
        const unknown = queue.filter((id) => !isAnalysed(id)).length;
        assert.ok(same >= (share > 0.5 ? 57 : 50), `radio ${n}: ${same} of 60 songs sound like the seed, ${unknown} were not analysed`);
        assert.ok(new Set(artists.slice(0, 25)).size >= 8, `radio ${n}: ${new Set(artists.slice(0, 25)).size} artists in the first 25 songs`);
        assert.ok(most(artists.slice(0, 25)) <= 6, `radio ${n}: one artist ${most(artists.slice(0, 25))} times in the first 25 songs`);
      }
    });
    test(`${mode}: a song without tags starts a radio of the style it sounds like while a tagged library is ${analysed}`, async () => {
      const lib = partTagged(share), u = await newUser(`${lib}-${mode}`);
      for (let n = 0; n < 10; n++) {
        const queue = play(u, { seedItemId: `${lib}-a60-al-t${n}`, mode, libraryId: lib }, 60, seeded(n));
        assert.ok(queue.every((id) => styleOf(id) === 'Rock'), `radio ${n}: ${queue.map(styleOf).join(' ')}`);
      }
    });
  }
  test(`${mode}: a song without tags in a half tagged library keeps the radio with its sound`, async () => {
    const u = await newUser(`go-half-${mode}`);
    const shares = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
      const seed = halfUntagged[n * 44];
      return play(u, { seedItemId: seed, mode, libraryId: HALF }, 100, seeded(n)).filter((id) => sixOf(id) === sixOf(seed)).length;
    });
    // The seed's sound has 140 songs by 7 artists, 3 of them without tags.
    assert.ok(mean(shares) >= 75 && Math.min(...shares) >= 65, `${shares.join(', ')} of 100 songs sound like the seed`);
  });
  for (const lib of [LONG, LONG_PART]) {
    test(`${mode}: artists with very many songs do not hold a radio of music without tags${lib === LONG ? '' : ' that is hardly analysed'}`, async () => {
      const u = await newUser(`${lib}-${mode}`);
      const seeds = db.all<{ id: string }>('SELECT item_id AS id FROM track_sound WHERE item_id LIKE ? ORDER BY item_id', `${lib}-%`).map((r) => r.id);
      const queues = [1, 2, 3, 4, 5, 6].map((n) => play(u, { seedItemId: seeds[Math.floor((n * seeds.length) / 7)], mode, libraryId: lib }, 60, seeded(n)));
      for (const [n, queue] of queues.entries()) {
        const same = queue.filter((id) => sixOf(id) === sixOf(queue[0])).length;
        assert.ok(same >= 54, `radio ${n + 1}: ${same} of 60 songs sound like the seed`);
        const in25 = new Set(queue.slice(0, 25).map(artistOf)).size;
        assert.ok(in25 >= 3, `radio ${n + 1}: ${in25} artists in the first 25 songs`);
      }
      const repeats = queues.map((queue) => inARow(queue.map(artistOf)));
      assert.ok(mean(repeats) <= 8, `${repeats.join(', ')} of 60 songs come after one by the same artist`);
    });
  }
}

test('mix: analysed music without tags by two artists keeps to the tempo', async () => {
  const u = await newUser('go-one');
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const queue = play(u, { seedItemId: two[n * 13], mode: 'mix', libraryId: ONE }, 45, seeded(n));
    assert.ok(withinLimit(queue) >= 0.9, `mix ${n}: ${(100 * withinLimit(queue)).toFixed(1)} % of the joins are within the limit`);
  }
});

test('a small style whose artists also have songs without tags plays out before the radio moves on', async () => {
  for (const mode of ['radio', 'mix'] as Mode[]) {
    const u = await newUser(`go-small-${mode}`);
    const queues = [1, 2, 3, 4, 5, 6].map((n) => play(u, { seedItemId: `${SMALL}-s0-al-t${n}`, mode, libraryId: SMALL }, 25, seeded(n)));
    const theirs = queues.flat().filter((id) => id.startsWith(`${SMALL}-s`)).length / queues.length;
    assert.ok(theirs >= 22, `${mode}: ${theirs.toFixed(1)} of the first 25 songs are by the artists of the seed's style`);
  }
});

test('analysed music without tags: the same radio every day stays with its sound when much of it was heard this week', async () => {
  for (const mode of ['radio', 'mix'] as Mode[]) {
    const u = await newUser(`go-days-${mode}`);
    const request = { seedItemId: sound[45], mode, libraryId: SOUND };
    for (let day = 5; day >= 1; day--) {
      const now = Date.now() - day * 86400_000, random = seeded(day);
      const first = buildMix(u, { ...request, count: 60 }, undefined, { random, now }).tracks.map((t) => t.item.id);
      const same = first.filter((id) => groupOf(id) === groupOf(sound[45])).length;
      assert.ok(same >= 33, `${mode}, day ${6 - day}: ${same} of 60 songs sound like the seed`);
      for (const id of first) db.run('INSERT INTO play_history (user_id, item_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?)', u.id, id, new Date(now).toISOString(), 'file', 'web');
    }
  }
});

test("radio: the seed's artist comes a little more often than the others in music without tags", async () => {
  const u = await newUser('go-seed');
  const queues = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => play(u, { seedItemId: plain[n * 60], mode: 'radio', libraryId: PLAIN }, 60, seeded(n)));
  const own = queues.map((q) => q.filter((id) => artistOf(id) === artistOf(q[0])).length);
  assert.ok(own.reduce((a, b) => a + b, 0) / own.length >= 2.5, `the seed's artist: ${own.join(', ')} of 60 songs, an even share is 1.5`);
});
