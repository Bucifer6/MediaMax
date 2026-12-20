// Recent activity: who played what, and the weekly summary (run: npm test -w server).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { playMessage, shouldNotePlay, resetPlayNotes, maybeLogWeekly, MUSIC_MS, SAME_TITLE_MS } = await import('../src/services/activity.ts');
const { activitySummary, weeklyMessage, minutesText } = await import('../src/services/stats.ts');

const base = { userId: 'u1', userName: 'Ana', itemId: 'i1', channelId: null, device: 'iPad' };

test('play messages name the person, the title and the device', () => {
  assert.equal(playMessage({ ...base, itemType: 'movie', title: 'Inception', subtitle: '2010' }), 'Ana started watching Inception (2010) on iPad');
  assert.equal(playMessage({ ...base, itemType: 'episode', title: 'Pilot', subtitle: 'The Bear · S1E1' }), 'Ana started watching The Bear · S1E1 · Pilot on iPad');
  assert.equal(playMessage({ ...base, itemType: 'track', title: 'Hello', subtitle: 'Adele — 25', device: null }), 'Ana is listening to Hello (Adele — 25)');
  assert.equal(playMessage({ ...base, itemType: null, itemId: null, channelId: 'c1', title: 'BBC One', subtitle: 'News' }), 'Ana started watching BBC One (live TV) on iPad');
});

test('the same title, and music, are noted at most once per half hour', () => {
  resetPlayNotes();
  const t0 = 1_000_000_000_000;
  const movie = { ...base, itemType: 'movie', title: 'M', subtitle: null };
  assert.equal(shouldNotePlay(movie, t0), true);
  assert.equal(shouldNotePlay(movie, t0 + 60000), false, 'restart of the same film');
  assert.equal(shouldNotePlay(movie, t0 + SAME_TITLE_MS + 1), true);
  const song = (id: string) => ({ ...base, itemId: id, itemType: 'track', title: id, subtitle: null });
  assert.equal(shouldNotePlay(song('s1'), t0), true);
  assert.equal(shouldNotePlay(song('s2'), t0 + 180000), false, 'next song in the same listening session');
  assert.equal(shouldNotePlay({ ...song('s3'), userId: 'u2' }, t0 + 180000), true, 'someone else');
  assert.equal(shouldNotePlay(song('s4'), t0 + MUSIC_MS + 1), true);
});

test('weekly summary: per person, watched and listened, with what they played most', async () => {
  const now = new Date().toISOString();
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ap-lib', 'Mixed', 'movies', '[]', now);
  const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
    db.insert('items', { id, library_id: 'ap-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
  mk('ap-show', 'show', { title: 'The Bear' });
  mk('ap-ep', 'episode', { grandparent_id: 'ap-show', duration_ms: 30 * 60000 });
  mk('ap-artist', 'artist', { title: 'Adele' });
  mk('ap-song', 'track', { grandparent_id: 'ap-artist', duration_ms: 4 * 60000 });
  const ana = await createUser({ username: 'ap-ana', password: 'pass1234' });
  const dan = await createUser({ username: 'ap-dan', password: 'pass1234' });
  const play = (user: string, item: string, minutes: number, daysAgo = 0) => {
    const start = new Date(Date.now() - daysAgo * 86400000 - minutes * 60000).toISOString();
    db.run('INSERT INTO play_history (user_id, item_id, started_at, ended_at, duration_ms, method) VALUES (?, ?, ?, ?, ?, ?)', user, item, start, new Date(Date.parse(start) + minutes * 60000).toISOString(), minutes * 60000, 'direct');
  };
  play(ana.id, 'ap-ep', 30);
  play(ana.id, 'ap-ep', 30);
  play(ana.id, 'ap-song', 4);
  play(dan.id, 'ap-song', 4);
  play(dan.id, 'ap-ep', 30, 10); // older than a week
  const s = activitySummary(7);
  const a = s.users.find((u) => u.userId === ana.id)!;
  const d = s.users.find((u) => u.userId === dan.id)!;
  assert.deepEqual([a.plays, a.watchMinutes, a.listenMinutes, a.top], [3, 60, 4, 'The Bear']);
  assert.deepEqual([d.plays, d.watchMinutes, d.listenMinutes, d.top], [1, 0, 4, 'Adele']);
  assert.ok(s.users.indexOf(a) < s.users.indexOf(d), 'busiest first');
  const line = weeklyMessage(s)!;
  assert.match(line, /^This week: /);
  assert.ok(line.includes(`${ana.displayName} 1 h 4 min (most: The Bear)`), line);
  assert.equal(weeklyMessage({ days: 7, from: now, to: now, users: [] }), null);
  assert.equal(minutesText(45), '45 min');
  assert.equal(minutesText(120), '2 h');

  // Logged once a week, not on every daily clean-up.
  db.run("DELETE FROM activity WHERE type = 'activity.weekly'");
  assert.equal(maybeLogWeekly(() => line), true);
  assert.equal(maybeLogWeekly(() => line), false);
  assert.equal(maybeLogWeekly(() => line, Date.now() + 7 * 86400000), true);
});
