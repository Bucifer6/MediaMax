// Radio and mix latency on a large library where every song has a timbre and a sound vector.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap } = await import('../src/services/music/featureMap.ts');
const { encodeVector } = await import('../src/services/dj/soundAnalysis.ts');
const { SOUND_DIM, SOUND_VERSION } = await import('../src/services/dj/sound.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');

const LIB = 'mxs-lib';
const NOW = new Date(2026, 11, 1, 12).toISOString();
const TRACKS = 50_000;
const PER_ALBUM = 10;
const GENRES = ['Rock', 'Pop', 'House', 'Jazz', 'Hip Hop', 'Classical', 'Metal', 'Techno', 'Blues', 'Country'];

db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', NOW);
db.tx(() => {
  for (let a = 0; a < TRACKS / PER_ALBUM; a++) {
    const artist = `mxs-ar${a % 2000}`, album = `mxs-al${a}`, genre = GENRES[a % GENRES.length];
    if (a < 2000) db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', artist, LIB, 'artist', artist, artist, NOW, NOW);
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, genres, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      album, LIB, 'album', album, album, artist, JSON.stringify([genre]), NOW, NOW);
    for (let k = 0; k < PER_ALBUM; k++) {
      const i = a * PER_ALBUM + k, id = `mxs-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, LIB, 'track', id, id, album, artist, JSON.stringify([genre]), 200000, NOW, NOW);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${id}-m`, id, `/mxs/${id}.mp3`, 'mp3', 200000, 1, 1);
      const timbre = JSON.stringify(Array.from({ length: 26 }, (_, d) => ((i * 31 + d * 7) % 97) / 10 + 0.1));
      db.run('INSERT INTO track_analysis (item_id, version, bpm, bpm_confidence, camelot, energy, analyzed_at, timbre) VALUES (?, 4, ?, 0.8, ?, ?, ?, ?)',
        id, 90 + (i % 60), `${1 + (i % 12)}${i % 2 ? 'A' : 'B'}`, (i % 100) / 100, NOW, timbre);
      db.run('INSERT INTO track_sound (item_id, media_mtime, version, vector, analyzed_at) VALUES (?, 1, ?, ?, ?)',
        id, SOUND_VERSION, encodeVector(Array.from({ length: SOUND_DIM }, (_, d) => ((i * 13 + d * 5) % 41) / 7 + (a % GENRES.length) * (d % 3))), NOW);
    }
  }
});

test(`buildMix radio on ${TRACKS} tracks with timbre and sound vectors`, async () => {
  const user = await createUser({ username: 'mxs-user', password: 'pass1234' });
  assert.ok(getFeatureMap().size >= TRACKS); // the feature map is built outside the timing
  const run = (seed: string) => {
    const t0 = performance.now();
    const mix = buildMix(user, { seedItemId: seed, count: 25, mode: 'radio' });
    const ms = performance.now() - t0;
    assert.equal(mix.tracks.length, 25);
    return ms;
  };
  run('mxs-0'); // warm-up
  const times = ['mxs-1234', 'mxs-20001', 'mxs-40007'].map(run);
  console.log(`buildMix radio, ${TRACKS} tracks: ${times.map((t) => t.toFixed(0)).join(' / ')} ms`);
  for (const ms of times) assert.ok(ms < 4000, `${ms.toFixed(0)} ms`);
});

test(`Your DJ start and top-ups on ${TRACKS} tracks stay quick (they block the server while they run)`, async () => {
  const { getUser } = await import('../src/services/auth.ts');
  const { startSession, moreSession, getSession } = await import('../src/services/dj/session.ts');
  const user = getUser((await createUser({ username: 'mxs-dj', password: 'pass1234' })).id)!;
  getFeatureMap(); // built outside the timing
  const timed = async <T>(f: () => Promise<T>): Promise<[number, T]> => {
    const t0 = performance.now();
    const r = await f();
    return [performance.now() - t0, r];
  };
  const [startMs, s] = await timed(() => startSession(user, {}));
  const sess = getSession(user, s.id)!;
  const more: number[] = [];
  for (let k = 0; k < 3; k++) more.push((await timed(() => moreSession(user, sess, {})))[0]);
  console.log(`Your DJ, ${TRACKS} tracks: start ${startMs.toFixed(0)} ms, more ${more.map((t) => t.toFixed(0)).join(' / ')} ms`);
  // A new listener's "New music" joined a 1,500-id list to every track (seconds per top-up, the whole server frozen).
  for (const ms of [startMs, ...more]) assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
});
