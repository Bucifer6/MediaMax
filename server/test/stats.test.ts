// Server statistics SQL aggregation: totals, per-user, per-platform, per-method, daily breakdown, and top items.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { serverStats } = await import('../src/services/stats.ts');

test('serverStats aggregates movies, episodes (grouped by show), channels, external streams, and caps paused duration', () => {
  const now = new Date().toISOString();
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('st-lib', 'Stats', 'movies', '[]', 0, ?)", now);
  db.run("INSERT INTO users (id, username, display_name, is_admin, created_at) VALUES ('st-owner', 'st-owner', 'Alice', 1, ?)", now);
  db.run("INSERT INTO users (id, username, display_name, is_admin, parent_user_id, created_at) VALUES ('st-kid', 'st-kid', 'Bob', 0, 'st-owner', ?)", now);

  // Movie (runtime 60 min; paused play of 200 min should be capped at 66 min = 1.1x runtime)
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, duration_ms, added_at, updated_at) VALUES ('st-m1', 'st-lib', 'movie', 'Dune', 'dune', ?, ?, ?)", 60 * 60000, now, now);
  // Show + 2 episodes (grouped under show)
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('st-s1', 'st-lib', 'show', 'Andor', 'andor', ?, ?)", now, now);
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, grandparent_id, duration_ms, added_at, updated_at) VALUES ('st-e1', 'st-lib', 'episode', 'Ep 1', 'ep 1', 'st-s1', ?, ?, ?)", 50 * 60000, now, now);
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, grandparent_id, duration_ms, added_at, updated_at) VALUES ('st-e2', 'st-lib', 'episode', 'Ep 2', 'ep 2', 'st-s1', ?, ?, ?)", 50 * 60000, now, now);

  db.run("INSERT INTO play_history (user_id, item_id, platform, method, started_at, ended_at, duration_ms) VALUES ('st-owner', 'st-m1', 'web', 'direct', ?, ?, ?)", now, now, 200 * 60000);
  db.run("INSERT INTO play_history (user_id, item_id, platform, method, started_at, ended_at, duration_ms) VALUES ('st-kid', 'st-e1', 'android', 'transcode', ?, ?, ?)", now, now, 40 * 60000);
  db.run("INSERT INTO play_history (user_id, item_id, platform, method, started_at, ended_at, duration_ms) VALUES ('st-kid', 'st-e2', 'android', 'remux', ?, ?, ?)", now, now, 45 * 60000);
  db.run("INSERT INTO play_history (user_id, source, title, platform, method, started_at, ended_at, duration_ms) VALUES ('st-owner', 'external', 'Stream Film', 'web', 'direct', ?, ?, ?)", now, now, 20 * 60000);

  const st = serverStats(7);
  assert.equal(st.days, 7);
  assert.equal(st.totalPlays, 4);
  // 66 (capped movie) + 40 + 45 + 20 = 171
  assert.equal(st.totalMinutes, 171);

  assert.deepEqual(st.byUser, [
    { userId: 'st-owner', userName: 'Alice', plays: 2, minutes: 86 },
    { userId: 'st-kid', userName: 'Alice › Bob', plays: 2, minutes: 85 },
  ]);
  assert.deepEqual(st.byPlatform, [
    { platform: 'web', plays: 2 },
    { platform: 'android', plays: 2 },
  ]);
  assert.equal(st.byMethod.find((m) => m.method === 'direct')?.plays, 2);
  assert.equal(st.byMethod.find((m) => m.method === 'transcode')?.plays, 1);
  assert.equal(st.byMethod.find((m) => m.method === 'remux')?.plays, 1);

  assert.equal(st.topItems.length, 3);
  assert.equal(st.topItems[0].title, 'Andor');
  assert.equal(st.topItems[0].itemId, 'st-s1');
  assert.equal(st.topItems[0].plays, 2);
  assert.equal(st.topItems[0].minutes, 85);
  assert.equal(st.topItems[1].title, 'Dune');
  assert.equal(st.topItems[1].minutes, 66);
  assert.equal(st.topItems[2].title, 'Stream Film');
  assert.equal(st.topItems[2].itemId, null);

  assert.equal(st.playsByDay.length, 7);
  const today = now.slice(0, 10);
  assert.deepEqual(st.playsByDay.find((d) => d.date === today), { date: today, plays: 4, minutes: 171 });
});
