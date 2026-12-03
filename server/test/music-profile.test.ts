import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createUser } = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { getFeatureMap, refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { listeningProfile } = await import('../src/services/music/profile.ts');

const DAY = 86400000;
const NOW = Date.parse('2026-12-01T12:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const LIB = 'mp-lib';
const t0 = iso(NOW);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', LIB, 'Music', 'music', '[]', t0);
function track(id: string, artist: string, genre: string, timbre: number[]) {
  if (!db.get('SELECT 1 FROM items WHERE id = ?', artist)) db.insert('items', { id: artist, library_id: LIB, type: 'artist', title: artist, sort_title: artist, added_at: t0, updated_at: t0 });
  db.insert('items', { id, library_id: LIB, type: 'track', title: id, sort_title: id, grandparent_id: artist, genres: JSON.stringify([genre]), duration_ms: 180000, added_at: t0, updated_at: t0 });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
  db.insert('track_analysis', { item_id: id, version: 1, analyzed_at: t0, timbre: JSON.stringify(timbre) });
}
track('mp-a1', 'mp-artA', 'Rock', [1, 0]);
track('mp-a2', 'mp-artA', 'Rock', [1, 0]);
track('mp-b1', 'mp-artB', 'Jazz', [0, 1]);
refreshFeatureMap();

let n = 0;
async function user() {
  return (await createUser({ username: `mp-u${n++}`, password: 'pass1234' })).id;
}
function play(u: string, item: string, ageDays: number, extra: { duration_ms?: number | null; source?: string | null } = {}) {
  db.insert('play_history', { user_id: u, item_id: item, started_at: iso(NOW - ageDays * DAY), duration_ms: extra.duration_ms ?? null, source: extra.source ?? null });
}
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ~ ${b}`);

test('decay halves at 30 days', async () => {
  const u = await user();
  play(u, 'mp-a1', 0);
  play(u, 'mp-b1', 30);
  const p = listeningProfile(u, NOW);
  near(p.plays.get('mp-a1')!.weight, 1);
  near(p.plays.get('mp-b1')!.weight, 0.5);
  assert.equal(p.plays.get('mp-b1')!.count, 1);
  assert.equal(p.plays.get('mp-b1')!.last, NOW - 30 * DAY);
  assert.equal(p.totalPlays, 2);
  const g = getFeatureMap().genreId('jazz')!;
  near(p.genres.get(g)!, 0.5);
  near(p.artists.get('mp-artB')!, 0.5);
});

test('plays outside 90 days are ignored', async () => {
  const u = await user();
  play(u, 'mp-a1', 91);
  assert.equal(listeningProfile(u, NOW).totalPlays, 0);
});

test('short plays ignored', async () => {
  const u = await user();
  play(u, 'mp-a1', 0, { duration_ms: 29999 });
  play(u, 'mp-a1', 0, { duration_ms: 30000 });
  play(u, 'mp-a1', 0, { duration_ms: null });
  const p = listeningProfile(u, NOW);
  assert.equal(p.plays.get('mp-a1')!.count, 2);
  assert.equal(p.totalPlays, 2);
});

test('Your DJ counts half', async () => {
  const u = await user();
  play(u, 'mp-a1', 0, { source: 'yourdj' });
  play(u, 'mp-b1', 0);
  const p = listeningProfile(u, NOW);
  near(p.plays.get('mp-a1')!.weight, 0.5);
  near(p.plays.get('mp-b1')!.weight, 1);
});

test('likes boost artists and genres, and skips are recorded', async () => {
  const u = await user();
  db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', u, 'mp-a2', iso(NOW));
  db.run("INSERT INTO dj_feedback (user_id, item_id, kind, at) VALUES (?, 'mp-b1', 'skip', ?)", u, iso(NOW - 10 * DAY));
  db.run("INSERT INTO dj_feedback (user_id, item_id, kind, at) VALUES (?, 'mp-b1', 'skip', ?)", u, iso(NOW - 20 * DAY));
  db.run("INSERT INTO dj_feedback (user_id, item_id, kind, at) VALUES (?, 'mp-a1', 'skip', ?)", u, iso(NOW - 61 * DAY));
  db.run("INSERT INTO dj_feedback (user_id, item_id, kind, at) VALUES (?, 'mp-a1', 'love', ?)", u, iso(NOW));
  const p = listeningProfile(u, NOW);
  assert.ok(p.liked.has('mp-a2'));
  near(p.artists.get('mp-artA')!, 3);
  near(p.genres.get(getFeatureMap().genreId('rock')!)!, 2);
  assert.deepEqual([...p.skipped], [['mp-b1', 2]]);
  assert.equal(p.totalPlays, 0);
});

test('centroid is the weighted, normalised mean timbre', async () => {
  const u = await user();
  play(u, 'mp-a1', 0);
  play(u, 'mp-b1', 0);
  play(u, 'mp-b1', 0);
  const c = listeningProfile(u, NOW).centroid!;
  assert.ok(Math.abs(c[0] - 1 / Math.sqrt(5)) < 1e-6);
  assert.ok(Math.abs(c[1] - 2 / Math.sqrt(5)) < 1e-6);
});

test('empty history gives zeros and a null centroid', async () => {
  const u = await user();
  const p = listeningProfile(u, NOW);
  assert.equal(p.totalPlays, 0);
  assert.equal(p.centroid, null);
  assert.equal(p.plays.size + p.artists.size + p.genres.size + p.liked.size + p.skipped.size, 0);
});
