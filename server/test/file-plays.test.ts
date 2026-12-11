// Songs the app plays from a file on the phone (downloads, songs kept ready) have no server session: their stop report
// on POST /items/:id/progress adds the play history row that stats, taste, Your DJ and Your Year read.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { bus } = await import('../src/services/events.ts');
await import('../src/services/dj/session.ts'); // its 'playback.file' listener credits Your DJ songs
const scrobble = await import('../src/services/scrobble.ts');
const listens: { userId: string; title: string; listenedMs: number }[] = [];
scrobble.registerScrobbler({ id: 'test', nowPlaying: async () => undefined, listen: async (userId, t, _at, listenedMs) => void listens.push({ userId, title: t.title, listenedMs }) });
scrobble.initScrobbling();

const user = await createUser({ username: 'fileplays', password: 'pw-123456' });
const token = issueToken(user.id, { deviceId: 'phone-1', deviceName: 'Phone', platform: 'ios' }).token;
const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
db.insert('libraries', { id: 'fp-music', name: 'Music', type: 'music', paths: '[]', created_at: now });
db.insert('libraries', { id: 'fp-movies', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
db.insert('items', { id: 'fp-song', library_id: 'fp-music', type: 'track', title: 'Song', sort_title: 'song', duration_ms: 200000, added_at: now, updated_at: now });
db.insert('items', { id: 'fp-film', library_id: 'fp-movies', type: 'movie', title: 'Film', sort_title: 'film', duration_ms: 6000000, added_at: now, updated_at: now });

const report = (id: string, body: object) =>
  app.inject({ method: 'POST', url: `/api/v1/items/${id}/progress`, headers: { authorization: `Bearer ${token}` }, payload: body });
const history = () => db.all<{ item_id: string; duration_ms: number; method: string; platform: string; started_at: string; ended_at: string }>(
  'SELECT item_id, duration_ms, method, platform, started_at, ended_at FROM play_history WHERE user_id = ? ORDER BY id', user.id);
const clear = () => db.run('DELETE FROM play_history WHERE user_id = ?', user.id);

test('a song stopped from a file adds one history row and counts the play', async () => {
  clear();
  assert.equal((await report('fp-song', { positionMs: 195000, durationMs: 200000, state: 'playing' })).statusCode, 200);
  assert.equal(history().length, 0, 'progress while playing adds no history');
  assert.equal((await report('fp-song', { positionMs: 195000, durationMs: 200000, state: 'stopped' })).statusCode, 200);
  const rows = history();
  assert.equal(rows.length, 1);
  assert.deepEqual({ ...rows[0], started_at: undefined, ended_at: undefined }, { item_id: 'fp-song', duration_ms: 195000, method: 'file', platform: 'ios', started_at: undefined, ended_at: undefined });
  assert.equal(Date.parse(rows[0].ended_at) - Date.parse(rows[0].started_at), 195000);
  assert.equal(db.get<{ play_count: number }>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', user.id, 'fp-song')!.play_count, 1);
});

test('a song skipped early still leaves its short history row, without counting a play', async () => {
  clear();
  db.run('UPDATE user_data SET play_count = 0, played = 0 WHERE user_id = ?', user.id);
  await report('fp-song', { positionMs: 12000, durationMs: 200000, state: 'stopped' });
  assert.deepEqual(history().map((r) => r.duration_ms), [12000]);
  assert.equal(db.get<{ play_count: number }>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', user.id, 'fp-song')!.play_count, 0);
});

test('a listened time past the song is cut to its length; nothing at 0 s, for films or for unknown items', async () => {
  clear();
  await report('fp-song', { positionMs: 1e15, state: 'stopped' });
  assert.deepEqual(history().map((r) => r.duration_ms), [200000]);
  clear();
  await report('fp-song', { positionMs: 0, state: 'stopped' });
  await report('fp-film', { positionMs: 3000000, durationMs: 6000000, state: 'stopped' });
  assert.equal((await report('no-such-item', { positionMs: 5000, state: 'stopped' })).statusCode, 404);
  assert.equal(history().length, 0);
});

test('the listened time and a late stop time are used (a stop time in the future or over a week old is not)', async () => {
  clear();
  const at = new Date(Date.now() - 3600000).toISOString();
  await report('fp-song', { positionMs: 190000, durationMs: 200000, state: 'stopped', listenedMs: 70000, endedAt: at });
  assert.deepEqual(history().map((r) => [r.duration_ms, r.ended_at]), [[70000, at]]);
  clear();
  for (const endedAt of [new Date(Date.now() + 3600000).toISOString(), new Date(Date.now() - 8 * 86400000).toISOString(), 'soon']) {
    const before = Date.now();
    await report('fp-song', { positionMs: 50000, state: 'stopped', endedAt });
    assert.ok(Date.parse(history().at(-1)!.ended_at) >= before - 5, `${endedAt} is replaced by now`);
  }
});

test('a file play goes to the scrobblers once and credits the Your DJ song it was', async () => {
  clear();
  const seen: unknown[] = [];
  const on = (p: unknown) => seen.push(p);
  bus.on('playback.file', on);
  db.run('INSERT INTO dj_served (user_id, item_id, at) VALUES (?, ?, ?)', user.id, 'fp-song', new Date().toISOString());
  await report('fp-song', { positionMs: 180000, durationMs: 200000, state: 'stopped', listenedMs: 180000 });
  bus.off('playback.file', on);
  assert.equal(seen.length, 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(listens.at(-1), { userId: user.id, title: 'Song', listenedMs: 180000 });
  assert.deepEqual({ ...(seen[0] as object), historyId: undefined, startedAt: undefined }, { userId: user.id, itemId: 'fp-song', listenedMs: 180000, historyId: undefined, startedAt: undefined });
  assert.equal(db.get<{ source: string }>('SELECT source FROM play_history WHERE user_id = ? ORDER BY id DESC LIMIT 1', user.id)!.source, 'yourdj');
  assert.ok(db.get<{ played_at: string | null }>('SELECT played_at FROM dj_served WHERE user_id = ?', user.id)!.played_at);
});
