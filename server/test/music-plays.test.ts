// A song's plays: every play to the end counts (songs keep no resume point), whether it came through progress
// reports, the app's file-play stop report or a Subsonic scrobble; Subsonic scrobbles add history like file plays;
// time paused is not time listened.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, getUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { bus } = await import('../src/services/events.ts');
const { reportProgress } = await import('../src/services/items.ts');
const playback = await import('../src/services/playback.ts');
await import('../src/services/dj/session.ts'); // its 'playback.file' listener credits Your DJ songs
const scrobble = await import('../src/services/scrobble.ts');
const listens: { title: string; startedAt: number; listenedMs: number }[] = [];
scrobble.registerScrobbler({ id: 'test', nowPlaying: async () => undefined, listen: async (_u, t, startedAt, listenedMs) => void listens.push({ title: t.title, startedAt, listenedMs }) });
scrobble.initScrobbling();

const created = await createUser({ username: 'mplays', password: 'pw-123456' });
const user = getUser(created.id);
const token = issueToken(user.id, { deviceId: 'phone-mp', deviceName: 'Phone', platform: 'ios' }).token;
const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
db.insert('libraries', { id: 'mp-music', name: 'Music', type: 'music', paths: '[]', created_at: now });
const song = (id: string) => db.insert('items', { id, library_id: 'mp-music', type: 'track', title: id, sort_title: id, duration_ms: 200000, added_at: now, updated_at: now });
for (const id of ['mp-a', 'mp-b', 'mp-c', 'mp-d']) song(id);

const plays = (id: string) => db.get<{ play_count: number }>('SELECT play_count FROM user_data WHERE user_id = ? AND item_id = ?', user.id, id)?.play_count ?? 0;
const scrobbled: string[] = [];
bus.on('playback.scrobble', ({ itemId }: { itemId: string }) => scrobbled.push(itemId));

test('a song played to the end again counts again (progress reports)', () => {
  for (let n = 1; n <= 3; n++) {
    reportProgress(user, 'mp-a', 10000, 200000, 'playing');
    reportProgress(user, 'mp-a', 185000, 200000, 'playing');
    reportProgress(user, 'mp-a', 195000, 200000, 'playing');
    reportProgress(user, 'mp-a', 200000, 200000, 'stopped');
    assert.equal(plays('mp-a'), n, `play ${n}`);
  }
  assert.equal(scrobbled.filter((x) => x === 'mp-a').length, 3);
  // A skip short of the end counts nothing.
  reportProgress(user, 'mp-a', 30000, 200000, 'playing');
  reportProgress(user, 'mp-a', 40000, 200000, 'stopped');
  assert.equal(plays('mp-a'), 3);
});

test("the app's file plays (a stop report only) count each time; a stop after a counted report doesn't count twice", async () => {
  const report = (body: object) => app.inject({ method: 'POST', url: '/api/v1/items/mp-b/progress', headers: { authorization: `Bearer ${token}` }, payload: body });
  for (let n = 1; n <= 2; n++) {
    assert.equal((await report({ positionMs: 195000, durationMs: 200000, state: 'stopped', listenedMs: 195000 })).statusCode, 200);
    assert.equal(plays('mp-b'), n);
  }
  await report({ positionMs: 10000, durationMs: 200000, state: 'playing' });
  await report({ positionMs: 195000, durationMs: 200000, state: 'playing' });
  await report({ positionMs: 199000, durationMs: 200000, state: 'stopped', listenedMs: 190000 });
  assert.equal(plays('mp-b'), 3);
});

test('Subsonic scrobbles count each play, add history and go to the scrobblers; a scrobble sent again changes nothing', async () => {
  const sub = (q: string) => app.inject({ method: 'GET', url: `/rest/scrobble.view?u=mplays&p=pw-123456&f=json&v=1.16.1&c=test&${q}` });
  const history = () => db.all<{ method: string; platform: string; started_at: string; duration_ms: number; source: string | null }>(
    "SELECT method, platform, started_at, duration_ms, source FROM play_history WHERE user_id = ? AND item_id = 'mp-c' ORDER BY id", user.id);
  db.run('INSERT INTO dj_served (user_id, item_id, at) VALUES (?, ?, ?)', user.id, 'mp-c', new Date().toISOString());
  const t1 = Date.now() - 3600_000;
  const t2 = t1 + 600_000;
  const before = listens.length;
  await sub('id=mp-c&submission=false');
  assert.equal((await sub(`id=mp-c&submission=true&time=${t1}`)).json()['subsonic-response'].status, 'ok');
  await sub(`id=mp-c&submission=true&time=${t1}`); // sent again
  await sub(`id=mp-c&submission=true&time=${t2}`);
  assert.equal(plays('mp-c'), 2);
  const rows = history();
  assert.deepEqual(rows.map((r) => [r.method, r.platform, Date.parse(r.started_at), r.duration_ms]), [['subsonic', 'subsonic', t1, 200000], ['subsonic', 'subsonic', t2, 200000]]);
  assert.equal(rows[0].source, 'yourdj', 'a Your DJ song is credited');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(listens.slice(before).map((l) => [l.title, l.startedAt, l.listenedMs]), [['mp-c', t1, 200000], ['mp-c', t2, 200000]]);
  // Without a time the play ends now; a time in the future is not believed.
  await sub(`id=mp-c&submission=true&time=${Date.now() + 3600_000}`);
  const last = history().at(-1)!;
  assert.ok(Math.abs(Date.parse(last.started_at) + 200000 - Date.now()) < 5000);
  assert.equal(plays('mp-c'), 3);
});

test('time paused is not listened: a song paused then stopped early is no listen', async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const ctx = { user, deviceRowId: 'dev-mp', token: 't', device: { deviceId: 'dev-mp', deviceName: 'Web', platform: 'web' as const } } as any;
  const before = listens.length;
  const s = playback.registerSession({ ctx, itemId: 'mp-d', channelId: null, mediaId: null, method: 'direct', job: null, title: 'mp-d', subtitle: null, posterUrl: null, durationMs: 200000, remoteAddr: '127.0.0.1' });
  mock.timers.tick(20_000);
  playback.sessionProgress(ctx, s.id, 20_000, 'paused');
  mock.timers.tick(120_000);
  playback.sessionProgress(ctx, s.id, 20_000, 'paused');
  mock.timers.tick(5_000);
  playback.sessionProgress(ctx, s.id, 20_000, 'playing');
  mock.timers.tick(5_000);
  playback.sessionProgress(ctx, s.id, 25_000, 'stopped');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(listens.slice(before).map((l) => l.listenedMs), [25_000]);
  // Paused when the player went away: the pause up to its last report is left out too.
  assert.equal(scrobble.listenedMs({ positionMs: 30_000, startedAt: 0, lastActivity: 200_000, pausedMs: 10_000, pausedSince: 50_000 }, 900_000), 40_000);
});
