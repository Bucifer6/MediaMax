// DJ sets keep to similar tempos: the tempo tiers, Play as mix / mix-mode radio ordering and Your DJ batches.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap } = await import('../src/services/music/featureMap.ts');
const { buildMix, closestTempo, orderTracks, tempoDistance, tempoTier, SET_TEMPO_TIERS } = await import('../src/services/dj/mix.ts');
const { rowsByTempo } = await import('../src/services/dj/session.ts');

const LIB = 'djt-lib';
const NOW = new Date(2026, 11, 1, 12).toISOString();
const N = 160;
// Tempos spread wide (78–178 BPM) and shuffled, so a tempo-blind order would jump about.
const bpmOf = (i: number) => 78 + ((i * 37) % 100);

db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', NOW);
db.tx(() => {
  for (let a = 0; a < N / 4; a++) {
    const artist = `djt-ar${a}`, album = `djt-al${a}`;
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', artist, LIB, 'artist', artist, artist, NOW, NOW);
    db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, genres, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      album, LIB, 'album', album, album, artist, JSON.stringify(['House']), NOW, NOW);
    for (let k = 0; k < 4; k++) {
      const i = a * 4 + k, id = `djt-${i}`;
      db.run('INSERT INTO items (id, library_id, type, title, sort_title, parent_id, grandparent_id, genres, duration_ms, added_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, LIB, 'track', id, id, album, artist, JSON.stringify(['House']), 240000, NOW, NOW);
      db.run('INSERT INTO media (id, item_id, path, container, duration_ms, size, mtime) VALUES (?, ?, ?, ?, ?, ?, ?)', `${id}-m`, id, `/djt/${id}.mp3`, 'mp3', 240000, 1, 1);
      db.run('INSERT INTO track_analysis (item_id, version, bpm, bpm_confidence, camelot, energy, analyzed_at) VALUES (?, 4, ?, 0.9, ?, ?, ?)',
        id, bpmOf(i), `${1 + (i % 12)}A`, ((i * 7) % 100) / 100, NOW);
    }
  }
});

const steps = (ids: string[]) => {
  const map = getFeatureMap();
  const out: number[] = [];
  for (let i = 1; i < ids.length; i++) out.push(tempoDistance(map.byId(ids[i - 1])!.bpm, map.byId(ids[i])!.bpm)!.d);
  return out;
};

test('tempo tiers: half/double time aware, unknown and far tempos last', () => {
  assert.equal(tempoTier(128, 126), 0);
  assert.equal(tempoTier(128, 64), 0, 'half time');
  assert.equal(tempoTier(128, 120), 1);
  assert.equal(tempoTier(128, 115), 2);
  assert.equal(tempoTier(128, null), SET_TEMPO_TIERS.length);
  assert.equal(tempoTier(128, 95), SET_TEMPO_TIERS.length + 1);
  const list = [{ b: 100 }, { b: 127 }, { b: null }, { b: 131 }, { b: 64 }, { b: 140 }];
  assert.deepEqual(closestTempo(list, 128, (x) => x.b).map((x) => x.b), [127, 131, 64], 'the narrowest tier with enough');
  assert.deepEqual(closestTempo(list.slice(0, 3), 128, (x) => x.b).map((x) => x.b), [127], 'else the tier that has any');
  assert.deepEqual(closestTempo([{ b: null }, { b: 90 }], 128, (x) => x.b).map((x) => x.b), [null, 90], 'else everything');
  assert.deepEqual(closestTempo(list, null, (x) => x.b), list, 'no reference: as is');
});

test('Play as mix keeps each step close in tempo', async () => {
  const user = await createUser({ username: 'djt-user', password: 'pass1234' });
  const { ids } = orderTracks(user, { source: { type: 'library', id: LIB }, limit: 60 }, undefined, { random: () => 0.5 });
  assert.equal(ids.length, 60);
  const d = steps(ids);
  assert.ok(d.every((x) => x <= SET_TEMPO_TIERS[SET_TEMPO_TIERS.length - 1] + 1e-9), `a step jumps in tempo: ${d.map((x) => (x * 100).toFixed(1)).join(', ')}`);
  assert.ok(d.filter((x) => x <= SET_TEMPO_TIERS[0] + 1e-9).length >= d.length * 0.8, 'mostly within 4 %');
});

test('mix-mode radio keeps each step close in tempo', async () => {
  const user = await createUser({ username: 'djt-user2', password: 'pass1234' });
  const mix = buildMix(user, { seedItemId: 'djt-5', count: 30, mode: 'mix' });
  const d = steps(mix.tracks.map((t) => t.item.id));
  assert.ok(d.length >= 20);
  assert.ok(d.every((x) => x <= SET_TEMPO_TIERS[SET_TEMPO_TIERS.length - 1] + 1e-9), `a step jumps in tempo: ${d.map((x) => (x * 100).toFixed(1)).join(', ')}`);
});

test('Anything starts anywhere in the library, respects exclusions and can still request favourites', async (t) => {
  const user = await createUser({ username: 'djt-variety', password: 'pass1234' });
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', user.id, 'djt-5', NOW);
  let seed = 42;
  t.mock.method(Math, 'random', () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32));
  const req = { mode: 'mix' as const, preferFavorites: false, count: 10 };
  const openers = new Set<string>();
  const songs = new Set<string>();
  for (let i = 0; i < 32; i++) {
    const first = buildMix(user, req).tracks.map((x) => x.item.id);
    openers.add(first[0]);
    const more = buildMix(user, { ...req, history: first });
    assert.deepEqual(more.anchorIds, first.slice(0, 3), 'a history-only top-up anchors on the first songs of the history');
    const ids = [...first, ...more.tracks.map((x) => x.item.id)];
    assert.equal(new Set(ids).size, 20);
    ids.forEach((id) => songs.add(id));
    const artists = ids.map((id) => Math.floor(Number(id.split('-')[1]) / 4));
    for (let k = 1; k < artists.length; k++) assert.ok(!artists.slice(Math.max(0, k - 3), k).includes(artists[k]));
  }
  assert.ok(openers.size > 20);
  assert.ok(songs.size > 140);
  t.diagnostic(`${openers.size} distinct openers and ${songs.size}/160 songs across 32 sets`);
  assert.equal(buildMix(user, { ...req, preferFavorites: true }).tracks[0].item.id, 'djt-5');
  assert.equal(buildMix(user, { ...req, seedItemId: 'djt-12' }).tracks[0].item.id, 'djt-12');
});

test('Your DJ batches draw from the closest tempos to the last track played', () => {
  const rows = Array.from({ length: N }, (_, i) => ({ id: `djt-${i}` }));
  const last = 'djt-3';
  const ref = getFeatureMap().byId(last)!.bpm!;
  const ordered = rowsByTempo(rows, [last]);
  assert.equal(ordered.length, rows.length);
  const tiers = ordered.map((r) => tempoTier(ref, getFeatureMap().byId(r.id)!.bpm));
  assert.deepEqual(tiers, [...tiers].sort((x, y) => x - y), 'closest tiers first');
  assert.ok(tiers.slice(0, 8).every((t) => t === 0), 'the first picks are within 4 %');
  // Without history: the builder's first analysed pick sets the tempo, and its order is kept within a tier.
  const fresh = rowsByTempo(rows, []);
  assert.equal(fresh[0].id, 'djt-0');
});

test('a set made for a length excludes out-of-limit partners even with one choice and no repeats; a counted one goes on with a plain join', async () => {
  const user = await createUser({ username: 'djt-hard-limit', password: 'pass1234' });
  const history = Array.from({ length: N }, (_, i) => i).filter((i) => i !== 0 && i !== 1).map((i) => `djt-${i}`);
  history.push('djt-0'); // 78 -> 115 BPM, no safe fold
  assert.equal(buildMix(user, { mode: 'mix', durationMin: 10, history }).tracks.length, 0);
  const more = buildMix(user, { mode: 'mix', count: 1, history }).tracks;
  assert.deepEqual(more.map((t) => t.item.id), ['djt-1'], 'a radio asks for a count: it must not stop');
  const join = more[0].transition!;
  assert.notEqual(join.style, 'blend', 'never beat-matched');
  assert.equal(join.tempoRatio, 1, 'never stretched');
  assert.deepEqual(orderTracks(user, { itemIds: ['djt-1'], history }).ids, ['djt-1']);
});
