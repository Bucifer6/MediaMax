// Admin → Statistics breakdowns: minutes by kind per person, play history by kind, top films / shows / artists.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { statsBreakdown, historyBucketDays } = await import('../src/services/stats.ts');

test('breakdown by kind, history buckets and top lists', async () => {
  const now = new Date().toISOString();
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'sb-lib', 'Mixed', 'movies', '[]', now);
  const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
    db.insert('items', { id, library_id: 'sb-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
  mk('sb-film', 'movie', { title: 'Heat', duration_ms: 120 * 60000 });
  mk('sb-show', 'show', { title: 'The Bear' });
  mk('sb-ep1', 'episode', { grandparent_id: 'sb-show', duration_ms: 30 * 60000 });
  mk('sb-ep2', 'episode', { grandparent_id: 'sb-show', duration_ms: 30 * 60000 });
  mk('sb-artist', 'artist', { title: 'Adele' });
  mk('sb-song', 'track', { grandparent_id: 'sb-artist', duration_ms: 4 * 60000 });
  const ana = await createUser({ username: 'sb-ana', password: 'pass1234' });
  const dan = await createUser({ username: 'sb-dan', password: 'pass1234' });
  const play = (user: string, item: string, minutes: number, daysAgo = 0) => {
    const end = Date.now() - daysAgo * 86400000;
    db.run('INSERT INTO play_history (user_id, item_id, started_at, ended_at, duration_ms, method) VALUES (?, ?, ?, ?, ?, ?)',
      user, item, new Date(end - minutes * 60000).toISOString(), new Date(end).toISOString(), minutes * 60000, 'direct');
  };
  play(ana.id, 'sb-film', 120, 1);
  play(ana.id, 'sb-ep1', 30, 10);
  play(dan.id, 'sb-ep2', 30, 2);
  play(dan.id, 'sb-song', 4);
  play(dan.id, 'sb-song', 4);

  const b = statsBreakdown(30);
  assert.deepEqual(b.byUserKind[ana.id], { movies: 120, tv: 30, music: 0, live: 0, other: 0 });
  assert.deepEqual(b.byUserKind[dan.id], { movies: 0, tv: 30, music: 8, live: 0, other: 0 });
  assert.equal(b.bucketDays, 7);
  assert.equal(b.history.length, 5);
  const last = b.history[b.history.length - 1];
  assert.ok(last.minutes.movies >= 120 && last.minutes.music >= 8, 'this week');
  assert.ok(b.history[b.history.length - 2].minutes.tv >= 30, 'the week before');
  assert.equal(b.topShows.find((x) => x.itemId === 'sb-show')?.users, 2, 'two people watched The Bear');
  assert.equal(b.topShows.find((x) => x.itemId === 'sb-show')?.plays, 2);
  assert.equal(b.topArtists.find((x) => x.itemId === 'sb-artist')?.plays, 2);
  assert.equal(b.topMovies.find((x) => x.itemId === 'sb-film')?.title, 'Heat');

  const onlyDan = statsBreakdown(30, dan.id);
  assert.ok(!onlyDan.topMovies.some((x) => x.itemId === 'sb-film'), 'one person: their plays only');
  assert.equal(onlyDan.topShows.find((x) => x.itemId === 'sb-show')?.users, 1);
  assert.deepEqual(onlyDan.byUserKind[ana.id], b.byUserKind[ana.id], 'per-person minutes stay whole');

  assert.deepEqual([historyBucketDays(7), historyBucketDays(30), historyBucketDays(90), historyBucketDays(365)], [1, 7, 7, 30]);
  assert.equal(statsBreakdown(7).history.length, 7);
  assert.equal(statsBreakdown(365).history.length, 13);
});
