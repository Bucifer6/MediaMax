// Radio and mix latency on a large library where every song has a timbre and a sound vector.
import { test, mock } from 'node:test';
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
    // One album in a hundred is Etno, a style of no family: a small set of its own (1 % of the library).
    const artist = `mxs-ar${a % 2000}`, album = `mxs-al${a}`, genre = a % 100 === 7 ? 'Etno' : GENRES[a % GENRES.length];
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

test(`Your DJ top-ups in a small set (1 % of ${TRACKS} tracks) stay quick`, async () => {
  const { getUser } = await import('../src/services/auth.ts');
  const { startSession, moreSession, switchSession, getSession } = await import('../src/services/dj/session.ts');
  const user = getUser((await createUser({ username: 'mxs-dj2', password: 'pass1234' })).id)!;
  // A listener who plays plenty, all outside the small set: every themed segment (On repeat, Forgotten favourites,
  // New music…) has songs, none of them in the set. Those segments used to fetch their usual pool from the whole
  // library, then keep only the set's songs (none), at each of three cooldown levels: seconds per top-up.
  const at = (days: number) => new Date(Date.now() - days * 24 * 3600_000).toISOString();
  const play = (id: string, days: number) =>
    db.run('INSERT INTO play_history (user_id, item_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?)', user.id, id, at(days), 'direct', 'web');
  const outside = (i: number) => (Math.floor(i / PER_ALBUM) % 100 === 7 ? `mxs-${i + PER_ALBUM}` : `mxs-${i}`);
  db.tx(() => {
    for (let k = 0; k < 200; k++) for (let n = 0; n < 2; n++) play(outside(k * 211 + 3), 1 + n + (k % 20));
    for (let k = 0; k < 200; k++) for (let n = 0; n < 3; n++) play(outside(k * 197 + 5), 200 + n);
  });
  getFeatureMap();
  const r = await startSession(user, {});
  const sess = getSession(user, r.id)!;
  // What the phone sends: the songs it played before (here 1,000 from elsewhere) and this session's.
  const h: string[] = [...Array.from({ length: 1000 }, (_, k) => `mxs-${k * 37 + 1}`), ...r.items.map((i) => i.id)];
  for (let k = 0; k < 40 && sess.set?.key !== 'style:etno'; k++) h.push(...(await switchSession(user, sess, { history: h.slice(-1500) })).items.map((i) => i.id));
  assert.equal(sess.set?.key, 'style:etno', 'switched into the small set');
  assert.ok(sess.set!.ids.size < TRACKS * 0.02);
  const more: number[] = [];
  let inSql = 0;
  const all = db.all.bind(db);
  const spy = mock.method(db, 'all', (sql: string, ...p: never[]) => {
    if (sql.includes('i.id IN (SELECT value FROM json_each(?))') && sess.set && p.some((x) => x === sess.set!.idsJson())) inSql++;
    return all(sql, ...p);
  });
  try {
    // Ten top-ups: the set's songs pass into the cooldown and every themed segment falls back to its relaxed levels.
    for (let k = 0; k < 10; k++) {
      const t0 = performance.now();
      const x = await moreSession(user, sess, { history: h.slice(-1500) });
      more.push(performance.now() - t0);
      assert.ok(x.items.length > 0);
      if (sess.set) assert.ok(x.items.every((i) => sess.set!.ids.has(i.id)), `${x.segment.title}: every song from the set`);
      h.push(...x.items.map((i) => i.id));
    }
  } finally {
    spy.mock.restore();
  }
  console.log(`Your DJ in a ${sess.set?.ids.size ?? 0}-track set of ${TRACKS}: more ${more.map((t) => t.toFixed(0)).join(' / ')} ms`);
  assert.ok(inSql > 0, 'themed segments look inside the small set in SQL');
  for (const ms of more) assert.ok(ms < 700, `${ms.toFixed(0)} ms`);
});

test(`a stale feature map on ${TRACKS} tracks is rebuilt in the background while Your DJ answers from the old one`, async () => {
  const { getUser } = await import('../src/services/auth.ts');
  const { startSession } = await import('../src/services/dj/session.ts');
  const { rebuildMode, refreshFeatureMap, whenFeatureMapBuilt } = await import('../src/services/music/featureMap.ts');
  const user = getUser((await createUser({ username: 'mxs-dj3', password: 'pass1234' })).id)!;
  const m0 = getFeatureMap();
  rebuildMode.background = true; // as the server runs (index.ts)
  try {
    // Any album or artist edit used to make the map stale, and the next request rebuilt it (seconds, server frozen).
    refreshFeatureMap();
    let t0 = performance.now();
    assert.equal(getFeatureMap(), m0, 'the old map keeps serving');
    const getMs = performance.now() - t0;
    // The event loop keeps turning while the new map builds.
    let last = performance.now();
    let gap = 0;
    const timer = setInterval(() => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; }, 5);
    await whenFeatureMapBuilt();
    await new Promise((r) => setTimeout(r, 20)); // a tick after the last slice, so the gap counts it
    clearInterval(timer);
    const m1 = getFeatureMap();
    assert.ok(m1.version > m0.version, 'the new map is published');
    // A session started while the map is stale answers at once from the old map.
    refreshFeatureMap();
    t0 = performance.now();
    const s = await startSession(user, {});
    const startMs = performance.now() - t0;
    assert.ok(s.items.length > 0);
    await whenFeatureMapBuilt();
    console.log(`stale map, ${TRACKS} tracks: getFeatureMap ${getMs.toFixed(0)} ms, longest event-loop gap during the build ${gap.toFixed(0)} ms, Your DJ start ${startMs.toFixed(0)} ms`);
    assert.ok(getMs < 300, `${getMs.toFixed(0)} ms`);
    assert.ok(gap < 300, `${gap.toFixed(0)} ms`);
    assert.ok(startMs < 1500, `${startMs.toFixed(0)} ms`);
    assert.ok(getFeatureMap().version > m1.version);
  } finally {
    rebuildMode.background = false;
  }
});
