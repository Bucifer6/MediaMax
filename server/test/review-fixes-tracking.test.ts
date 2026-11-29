// Review fixes for tracking and related services: imports keep resume points and local My List removals, SIMKL
// pushes finished plays once and skips unchanged pulls, MDBList stops on a rejected key, AutoSync ignores absurd cue
// times, the episode-ratings OMDb budget, and watch-together pauses ending a hold.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { createUser, getUser } = await import('../src/services/auth.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { setProviderHttpOptions } = await import('../src/services/metadata/http.ts');
const { bus } = await import('../src/services/events.ts');
const items = await import('../src/services/items.ts');
const simkl = await import('../src/services/simkl.ts');
const mdb = await import('../src/services/mdblist.ts');
const { runImport } = await import('../src/services/tracking.ts');
const { vttSpans, alignSpans } = await import('../src/services/autosync.ts');
const { reserveOmdbGrid } = await import('../src/services/episodeRatings.ts');
const { handleSyncPlay } = await import('../src/services/syncplay.ts');

const requests: { method: string; path: string; query: URLSearchParams; body: any }[] = [];
let activity = '2026-11-01T00:00:00Z';
const mock = http.createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    requests.push({ method: req.method ?? 'GET', path: u.pathname, query: u.searchParams, body: body ? JSON.parse(body) : null });
    const json = (status: number, b: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    if (u.pathname.startsWith('/mdb/')) return json(401, { error: 'Invalid API key' });
    if (u.pathname === '/simkl/sync/activities') return json(200, { all: activity });
    if (u.pathname.startsWith('/simkl/sync/all-items/')) return json(200, {});
    json(201, {});
  });
});

const iso = new Date().toISOString();
let user: ReturnType<typeof getUser>;
before(async () => {
  await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(mock.address() as AddressInfo).port}`;
  process.env.MEDIAMAX_SIMKL_API_BASE = `${base}/simkl`;
  setProviderHttpOptions('mdblist', { base: `${base}/mdb`, minIntervalMs: 0 });
  updateSettings({ simkl: { clientId: 'scid' } });
  db.insert('libraries', { id: 'rf-lib', name: 'All', type: 'movies', paths: '[]', created_at: iso });
  for (const [id, imdb] of [['rf-a', 'tt0000001'], ['rf-b', 'tt0000002'], ['rf-c', 'tt0000003']]) {
    db.insert('items', { id, library_id: 'rf-lib', type: 'movie', title: id, sort_title: id, external_ids: JSON.stringify({ imdb }), added_at: iso, updated_at: iso });
  }
  simkl.initSimkl();
  user = getUser((await createUser({ username: 'rf-user', password: 'pass1234' })).id);
  db.insert('simkl_accounts', { user_id: user.id, access_token: 'stok' });
});
after(() => mock.close());

const ud = (itemId: string) => db.get<{ played: number; position_ms: number }>('SELECT played, position_ms FROM user_data WHERE user_id = ? AND item_id = ?', user.id, itemId);
const onList = (itemId: string) => !!db.get('SELECT 1 FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, itemId);

test('a watched import keeps a resume point unless the service saw it watched after the local play', () => {
  db.run("INSERT INTO user_data (user_id, item_id, position_ms, last_played_at) VALUES (?, 'rf-a', 600000, '2026-11-10T00:00:00.000Z')", user.id);
  db.run("INSERT INTO user_data (user_id, item_id, position_ms, last_played_at) VALUES (?, 'rf-b', 600000, '2026-11-10T00:00:00.000Z')", user.id);
  const r = runImport(user, (imp) => {
    imp.watched('rf-a', '2026-01-01T00:00:00Z');
    imp.watched('rf-b', '2026-11-20T00:00:00Z');
    imp.watched('rf-c', null);
  });
  assert.equal(r.watched, 2);
  assert.deepEqual({ ...ud('rf-a') }, { played: 0, position_ms: 600000 }, 'an older watch elsewhere keeps the resume point');
  assert.deepEqual({ ...ud('rf-b') }, { played: 1, position_ms: 0 });
  assert.equal(ud('rf-c')?.played, 1);
});

test('a title taken off My List here is not re-imported, unless the service added it again later', async () => {
  items.setWatchlist(user, 'rf-a', true);
  items.setWatchlist(user, 'rf-a', false);
  items.setWatchlist(user, 'rf-b', true);
  items.setWatchlist(user, 'rf-b', false);
  await new Promise((r) => setTimeout(r, 50));
  const later = new Date(Date.now() + 60_000).toISOString();
  const r = runImport(user, (imp) => {
    imp.watchlist('rf-a', '2026-01-01T00:00:00Z');
    imp.watchlist('rf-b', later);
  });
  assert.equal(r.watchlist, 1);
  assert.equal(onList('rf-a'), false);
  assert.equal(onList('rf-b'), true);
  items.setWatchlist(user, 'rf-a', true);
  assert.equal(db.get('SELECT 1 FROM watchlist_removed WHERE user_id = ? AND item_id = ?', user.id, 'rf-a'), undefined, 'adding it again forgets the removal');
});

test('SIMKL: a finished play is pushed to history once, even when also marked watched', async () => {
  requests.length = 0;
  bus.emit('playback.scrobble', { user, itemId: 'rf-c' });
  items.setPlayed(user, 'rf-c', true);
  await new Promise((r) => setTimeout(r, 150));
  const hist = requests.filter((x) => x.path === '/simkl/sync/history');
  assert.equal(hist.length, 1);
  assert.deepEqual(hist[0].body.movies[0].ids, { imdb: 'tt0000003' });
});

test('SIMKL scheduled pull: skipped while /sync/activities is unchanged, then only changes since the last pull', async () => {
  requests.length = 0;
  await simkl.pullAllSimkl();
  const items1 = requests.filter((x) => x.path.startsWith('/simkl/sync/all-items/'));
  assert.equal(items1.length, 3);
  assert.equal(items1[0].query.get('date_from'), null, 'the first pull is a full one');
  requests.length = 0;
  assert.equal(await simkl.pullAllSimkl(), 0);
  assert.equal(requests.filter((x) => x.path.startsWith('/simkl/sync/all-items/')).length, 0);
  activity = '2026-11-02T00:00:00Z';
  requests.length = 0;
  assert.equal(await simkl.pullAllSimkl(), 1);
  const items3 = requests.filter((x) => x.path.startsWith('/simkl/sync/all-items/'));
  assert.equal(items3.length, 3);
  assert.equal(items3[0].query.get('date_from'), '2026-11-01T00:00:00Z');
});

test('MDBList: a rejected key fails the task after one request', async () => {
  updateSettings({ mdblist: { apiKey: 'bad', ratings: true } });
  requests.length = 0;
  await assert.rejects(() => mdb.refreshAllMdbRatings(), /rejected the API key \(HTTP 401\)/);
  assert.equal(requests.filter((x) => x.path.startsWith('/mdb/')).length, 1);
});

test('AutoSync ignores cues at absurd times instead of allocating for them', () => {
  const cues = Array.from({ length: 20 }, (_, k) => {
    const s = 60 + k * 5;
    return `00:0${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.000 --> 00:0${Math.floor(s / 60)}:${String((s % 60) + 2).padStart(2, '0')}.000`;
  });
  const src = `WEBVTT\n\n${cues.join('\n\n')}\n\n200:00:00.000 --> 200:00:02.000\n`;
  const spans = vttSpans(src);
  assert.equal(spans.length, 21);
  const before = process.memoryUsage().arrayBuffers;
  const r = alignSpans(spans, spans);
  assert.ok(process.memoryUsage().arrayBuffers - before < 100 * 1024 * 1024, 'no huge occupancy arrays');
  assert.equal(r.map.offsetMs, 0);
  assert.equal(r.score, 1);
});

test('episode ratings: the grid has its own daily OMDb budget; seasons already looked up today are free', () => {
  const day = new Date('2030-01-01T12:00:00Z');
  const show = (id: string, n: number) => Array.from({ length: n }, (_, s) => `${id}:${s + 1}`);
  for (let k = 0; k < 10; k++) assert.equal(reserveOmdbGrid(show(`tt${k}`, 20), day), true);
  assert.equal(reserveOmdbGrid(show('tt0', 20), day), true, 'already looked up today');
  assert.equal(reserveOmdbGrid(show('tt99', 1), day), false, 'budget used up');
  assert.equal(reserveOmdbGrid(show('tt99', 1), new Date('2030-01-02T00:00:00Z')), true, 'a new day');
});

test('watch together: pausing during a hold ends it for everyone and its timer never fires', async () => {
  const a = await createUser({ username: 'rf-sp-a', password: 'pass1234' });
  const b = await createUser({ username: 'rf-sp-b', password: 'pass1234' });
  const inbox = new Map<string, any[]>();
  const client = (userId: string) => {
    const list: any[] = [];
    inbox.set(userId, list);
    return { userId, send: (m: unknown) => list.push(m) } as any;
  };
  const ca = client(a.id);
  const cb = client(b.id);
  handleSyncPlay(ca, { type: 'syncplay.create', itemId: 'x' });
  const room = inbox.get(a.id)!.find((m) => m.type === 'syncplay.state').room;
  handleSyncPlay(cb, { type: 'syncplay.join', room: room.code });
  handleSyncPlay(ca, { type: 'syncplay.command', room: room.id, action: 'play', positionMs: 0 });
  handleSyncPlay(cb, { type: 'syncplay.buffering', room: room.id, buffering: true });
  const last = (u: string) => [...inbox.get(u)!].reverse().find((m) => m.type === 'syncplay.state').room;
  assert.equal(last(a.id).waiting, true);
  handleSyncPlay(ca, { type: 'syncplay.command', room: room.id, action: 'pause', positionMs: 5000 });
  assert.equal(last(a.id).waiting, false, 'members hear the hold ended');
  // Playing again while b still buffers holds again; the old timer must not have survived to cut this hold short.
  handleSyncPlay(ca, { type: 'syncplay.command', room: room.id, action: 'play', positionMs: 5000 });
  assert.equal(last(a.id).waiting, true);
  assert.equal(last(a.id).members.find((m: any) => m.userId === b.id).buffering, true);
  handleSyncPlay(cb, { type: 'syncplay.buffering', room: room.id, buffering: false });
  assert.equal(last(a.id).waiting, false);
});
