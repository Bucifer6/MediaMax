// Bring your own sources (0.8, phase 4): plugin stream / catalog / resolver contract, the permission (admin switch,
// never Kids), user-bound tokens, sorting and failing providers, keyword auto-play, the play proxy (Range + provider
// headers, SSRF guard unless the provider allows home-network URLs), catalog links scoped to the viewer's libraries,
// and the example plugins' pure helpers.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const { createUser, getUser, issueToken } = await import('../src/services/auth.ts');
const src = await import('../src/services/sources.ts');
const { buildApp } = await import('../src/app.ts');
const stremio = await import('../../plugins/examples/stremio-addons/index.js');
const debrid = await import('../../plugins/examples/debrid-sources/index.js');

let seenHeaders: http.IncomingHttpHeaders = {};
const media = http.createServer((req, res) => {
  seenHeaders = req.headers;
  const body = Buffer.alloc(1000, 7);
  const m = /bytes=(\d+)-(\d+)?/.exec(String(req.headers.range ?? ''));
  if (m) {
    const a = Number(m[1]);
    const b = Math.min(body.length - 1, m[2] ? Number(m[2]) : body.length - 1);
    res.writeHead(206, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${a}-${b}/${body.length}`, 'Content-Length': b - a + 1 });
    return res.end(body.subarray(a, b + 1));
  }
  if (req.url?.startsWith('/page')) {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end('<script>alert(1)</script>');
  }
  res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': body.length });
  res.end(body);
});

const iso = new Date().toISOString();
let base = '';
let admin: ReturnType<typeof getUser>;
let viewer: ReturnType<typeof getUser>;
let allowed: ReturnType<typeof getUser>;
const regs: (() => void)[] = [];

before(async () => {
  await new Promise<void>((r) => media.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(media.address() as AddressInfo).port}`;
  db.insert('libraries', { id: 'so-lib', name: 'Movies', type: 'movies', paths: '[]', created_at: iso });
  db.insert('libraries', { id: 'so-hidden', name: 'Hidden', type: 'movies', paths: '[]', created_at: iso });
  db.insert('items', { id: 'so-m1', library_id: 'so-lib', type: 'movie', title: 'The Matrix', sort_title: 'matrix', year: 1999, external_ids: JSON.stringify({ imdb: 'tt0133093' }), added_at: iso, updated_at: iso });
  db.insert('items', { id: 'so-m2', library_id: 'so-hidden', type: 'movie', title: 'Secret', sort_title: 'secret', external_ids: JSON.stringify({ imdb: 'tt0000002' }), added_at: iso, updated_at: iso });
  admin = getUser((await createUser({ username: 'so-admin', password: 'pass1234', isAdmin: true })).id);
  viewer = getUser((await createUser({ username: 'so-viewer', password: 'pass1234', libraryIds: ['so-lib'] })).id);
  allowed = getUser((await createUser({ username: 'so-allowed', password: 'pass1234', libraryIds: ['so-lib'], allowExternalSources: true })).id);

  const remote = src.sourcesContext('test.remote');
  remote.api.registerStreamProvider({
    id: 'web', name: 'Remote add-on',
    streams: async (q) => (q.imdbId === 'tt0133093' ? [
      { name: '720p web', url: `${base}/a.mp4`, quality: '720p' },
      { name: '2160p torrent', resolve: { kind: 'infohash', value: 'a'.repeat(40) }, quality: '2160p' },
      { name: 'bad', url: 'file:///etc/passwd' } as never,
    ] : []),
  });
  const lan = src.sourcesContext('test.lan');
  lan.api.registerStreamProvider({
    id: 'nas', name: 'Other server', allowPrivateUrls: true,
    streams: async () => [
      { name: 'NAS 1080p', url: `${base}/nas.mp4`, headers: { 'X-Emby-Token': 'secret-token', Host: 'evil', Range: 'bytes=0-1', 'Transfer-Encoding': 'chunked' }, quality: '1080p' },
      { name: 'NAS page', url: `${base}/page` },
    ],
  });
  const broken = src.sourcesContext('test.broken');
  broken.api.registerStreamProvider({ id: 'x', name: 'Broken', streams: async () => { throw new Error('boom'); } });
  const resolver = src.sourcesContext('test.resolver');
  resolver.api.registerResolver({ id: 'r', name: 'Debrid', kinds: ['infohash'], allowPrivateUrls: true, resolve: async () => ({ url: `${base}/resolved.mp4` }) });
  const cat = src.sourcesContext('test.cat');
  cat.api.registerCatalogProvider({
    id: 'c', name: 'Catalog',
    rows: async () => [{ id: 'top', title: 'Top', type: 'movie', items: [
      { id: 'tt0133093', type: 'movie', title: 'The Matrix', imdbId: 'tt0133093', posterUrl: 'http://insecure/p.jpg' },
      { id: 'tt0000002', type: 'movie', title: 'Secret', imdbId: 'tt0000002' },
    ] }],
  });
  regs.push(remote.unregister, lan.unregister, broken.unregister, resolver.unregister, cat.unregister);
});
after(() => {
  regs.forEach((u) => u());
  media.close();
});

const q = { type: 'movie' as const, imdbId: 'tt0133093', tmdbId: null, title: 'The Matrix', year: 1999 };

test('permission: admin switch per user, never Kids profiles, admins always', async () => {
  await assert.rejects(() => src.findStreams(viewer, q, null), /not turned on external sources/);
  await assert.rejects(() => src.findStreams({ ...allowed, isKids: true }, q, null), /Kids/);
  const r = await src.findStreams(admin, q, null);
  assert.ok(r.streams.length >= 3);
});

test('streams: invalid ones dropped, failing provider reported, ready first then quality', async () => {
  const r = await src.findStreams(allowed, q, 'so-m1');
  assert.deepEqual(r.local, { itemId: 'so-m1' });
  assert.deepEqual(r.streams.map((s) => s.name), ['NAS 1080p', '720p web', 'NAS page', '2160p torrent']);
  assert.equal(r.streams[3].needsResolve, true);
  assert.deepEqual(r.errors, [{ provider: 'Broken', message: 'boom' }]);
  for (const s of r.streams) assert.ok(!JSON.stringify(s).includes(base), 'no URL reaches the client');
});

test('tokens are bound to the user; resolvers turn info hashes into links; no resolver → 409', async () => {
  const r = await src.findStreams(allowed, q, null);
  const torrent = r.streams.find((s) => s.needsResolve)!;
  await assert.rejects(() => src.resolveToken(admin, torrent.token), /expired/);
  const out = await src.resolveToken(allowed, torrent.token);
  assert.equal(out.url, `${base}/resolved.mp4`);
  regs[3]();
  const again = await src.findStreams(allowed, q, null);
  await assert.rejects(() => src.resolveToken(allowed, again.streams.find((s) => s.needsResolve)!.token), /No resolver plugin/);
});

test('auto-play: first stream, or the first containing a keyword (plain text, no regex)', async () => {
  const r = await src.findStreams(allowed, q, null);
  assert.equal(src.autoPick(r.streams, 'manual', null), null);
  assert.equal(src.autoPick(r.streams, 'first', null)?.name, 'NAS 1080p');
  assert.equal(src.autoPick(r.streams, 'regex', 'nothing|720P')?.name, '720p web');
  assert.equal(src.autoPick(r.streams, 'regex', '(a+)+$')?.name ?? null, null, 'regex syntax is just text');
});

test('play proxy: provider headers + Range; remote URLs to the LAN are refused; home-network provider allowed', async () => {
  const app = await buildApp();
  const token = issueToken(allowed.id, { deviceId: 'so-d', deviceName: 't', platform: 'web' }).token;
  const r = await src.findStreams(allowed, q, null);
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  const web = r.streams.find((s) => s.name === '720p web')!;
  const ok = await app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${token}`, headers: { range: 'bytes=10-19' } });
  assert.equal(ok.statusCode, 206);
  assert.equal(ok.headers['content-range'], 'bytes 10-19/1000');
  assert.equal(ok.rawPayload.length, 10);
  assert.equal(seenHeaders['x-emby-token'], 'secret-token');
  assert.notEqual(seenHeaders.host, 'evil', 'Host cannot be set by a provider');
  assert.equal(seenHeaders.range, 'bytes=10-19', "the provider's Range is dropped; the player's is used");
  assert.notEqual(seenHeaders['transfer-encoding'], 'chunked');
  const page = r.streams.find((s) => s.name === 'NAS page')!;
  const html = await app.inject({ method: 'GET', url: `/api/v1/sources/play/${page.token}?token=${token}` });
  assert.equal(html.headers['content-type'], 'application/octet-stream', 'never HTML from this origin');
  assert.match(String(html.headers['content-security-policy']), /sandbox/);
  const blocked = await app.inject({ method: 'GET', url: `/api/v1/sources/play/${web.token}?token=${token}` });
  assert.equal(blocked.statusCode, 400);
  assert.match(blocked.body, /not allowed/);
  const play = await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${token}`, payload: { token: nas.token } });
  assert.equal(play.json().url, `/api/v1/sources/play/${nas.token}`);
  const speed = await app.inject({ method: 'POST', url: `/api/v1/sources/speedtest?token=${token}`, payload: { token: nas.token } });
  assert.equal(speed.json().bytes, 1000);
  const viewerToken = issueToken(viewer.id, { deviceId: 'so-v', deviceName: 't', platform: 'web' }).token;
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/sources/streams?itemId=so-m1&token=${viewerToken}` })).statusCode, 403);
  await app.close();
});

test('home-network-only accounts: source streams refused from the internet; stream limit applies at resolve', async () => {
  const app = await buildApp();
  const home = getUser((await createUser({ username: 'so-home', password: 'pass1234', libraryIds: ['so-lib'], allowExternalSources: true })).id);
  db.run('UPDATE users SET allow_remote = 0, max_streams = 1 WHERE id = ?', home.id);
  const token = issueToken(home.id, { deviceId: 'so-h', deviceName: 't', platform: 'web' }).token;
  const r = await src.findStreams(getUser(home.id), q, null);
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  const internet = { remoteAddress: '203.0.113.7' };
  const remotePlay = await app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${token}`, ...internet });
  assert.equal(remotePlay.statusCode, 403);
  assert.match(remotePlay.body, /remote_not_allowed/);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${token}`, payload: { token: nas.token }, ...internet })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/sources/speedtest?token=${token}`, payload: { token: nas.token }, ...internet })).statusCode, 403);
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/sources/subtitle/${nas.token}/0?token=${token}`, ...internet })).statusCode, 403);
  // At home it plays.
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${token}`, remoteAddress: '192.168.1.5' })).statusCode, 200);
  // Stream limit: another device of the account is already playing.
  const { registerSession, stopSession } = await import('../src/services/playback.ts');
  const other = registerSession({
    ctx: { user: getUser(home.id), deviceRowId: 'so-other', token: 't', device: { deviceId: 'so-other', deviceName: 'other', platform: 'web' as const } },
    itemId: null, channelId: null, mediaId: null, method: 'directplay', job: null, title: 'x', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null,
  });
  try {
    const limited = await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${token}`, payload: { token: nas.token }, remoteAddress: '192.168.1.5' });
    assert.equal(limited.statusCode, 429);
  } finally {
    stopSession(other.id, 'stopped', false);
  }
  await app.close();
});

test('a running source stream holds a play session: counts towards the stream limit until stopped or reaped', async () => {
  const app = await buildApp();
  const pb = await import('../src/services/playback.ts');
  const acct = getUser((await createUser({ username: 'so-limit', password: 'pass1234', libraryIds: ['so-lib'], allowExternalSources: true })).id);
  db.run('UPDATE users SET max_streams = 1 WHERE id = ?', acct.id);
  const tv = issueToken(acct.id, { deviceId: 'so-l-tv', deviceName: 'TV', platform: 'android' }).token;
  const phone = issueToken(acct.id, { deviceId: 'so-l-phone', deviceName: 'Phone', platform: 'ios' }).token;
  const r = await src.findStreams(getUser(acct.id), q, 'so-m1');
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  const home = { remoteAddress: '192.168.1.5' };
  const resolve = (t: string) => app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${t}`, payload: { token: nas.token, session: true }, ...home });

  const first = await resolve(tv);
  assert.equal(first.statusCode, 200);
  const sid = first.json().sessionId as string;
  assert.ok(sid, 'the resolve answer names its play session');
  const s = pb.getSession(sid)!;
  assert.equal(s.title, 'The Matrix');
  assert.equal(s.itemId, null, "an external file never moves the library copy's resume point");
  assert.ok(pb.listSessions().some((x) => x.id === sid), 'shown as now playing');

  // Another device of the account: over the limit while the source stream runs, for library playback too.
  const blocked = await resolve(phone);
  assert.equal(blocked.statusCode, 429);
  assert.match(blocked.body, /stream_limit/);
  assert.throws(() => pb.registerSession({
    ctx: { user: getUser(acct.id), deviceRowId: 'so-l-x', token: 't', device: { deviceId: 'so-l-x', deviceName: 'x', platform: 'web' as const } },
    itemId: null, channelId: null, mediaId: null, method: 'direct', job: null, title: 'x', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null,
  }), /limit 1/);

  // Heartbeats keep it alive; the proxy's byte requests too.
  s.lastActivity = 0;
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/playback/sessions/${sid}/progress?token=${tv}`, payload: { positionMs: 5000, state: 'playing' } })).json().ok, true);
  assert.ok(Date.now() - s.lastActivity < 5000);
  s.lastActivity = 0;
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${tv}`, headers: { range: 'bytes=0-9' }, ...home })).statusCode, 206);
  assert.ok(Date.now() - s.lastActivity < 5000);
  pb.reapSessions();
  assert.ok(pb.getSession(sid), 'still alive');

  // Stopped by the player: the slot is free.
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/playback/sessions/${sid}?token=${tv}` })).statusCode, 200);
  assert.equal(pb.getSession(sid), undefined);
  const second = await resolve(phone);
  assert.equal(second.statusCode, 200);
  const sid2 = second.json().sessionId as string;
  assert.equal((await resolve(tv)).statusCode, 429);

  // The player went away without stopping: reaped once idle, and the slot frees.
  pb.getSession(sid2)!.lastActivity = Date.now() - 10 * 60000;
  pb.reapSessions();
  assert.equal(pb.getSession(sid2), undefined);
  const third = await resolve(tv);
  assert.equal(third.statusCode, 200);
  pb.stopSession(third.json().sessionId, 'stopped', false);
  await app.close();
});

test('session opt-in: older clients resolve with the limit check only; new ones get a session', async () => {
  const app = await buildApp();
  const pb = await import('../src/services/playback.ts');
  const acct = getUser((await createUser({ username: 'so-optin', password: 'pass1234', libraryIds: ['so-lib'], allowExternalSources: true })).id);
  const t = issueToken(acct.id, { deviceId: 'so-o-1', deviceName: 'Old', platform: 'android' }).token;
  const r = await src.findStreams(getUser(acct.id), q, 'so-m1');
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  const before = pb.listSessions().length;
  const old = await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${t}`, payload: { token: nas.token }, remoteAddress: '192.168.1.5' });
  assert.equal(old.statusCode, 200);
  assert.equal(old.json().sessionId, undefined, 'no session for a client that did not ask');
  assert.equal(pb.listSessions().length, before);
  // Its byte requests don't start one either.
  assert.equal((await app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${t}`, headers: { range: 'bytes=0-9' }, remoteAddress: '192.168.1.5' })).statusCode, 206);
  assert.equal(pb.listSessions().length, before);
  const neu = await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${t}`, payload: { token: nas.token, session: true }, remoteAddress: '192.168.1.5' });
  const sid = neu.json().sessionId as string;
  assert.ok(pb.getSession(sid));
  const row = db.get<{ source: string; title: string; item_id: string | null }>('SELECT source, title, item_id FROM play_history WHERE id = ?', pb.getSession(sid)!.historyId);
  assert.deepEqual({ ...row }, { source: 'external', title: 'The Matrix', item_id: null }, 'history names the source stream');
  pb.stopSession(sid, 'stopped', false);
  await app.close();
});

test('a source stream whose session ended gets a new one from its heartbeat or byte requests, within the stream limit', async () => {
  const app = await buildApp();
  const pb = await import('../src/services/playback.ts');
  const acct = getUser((await createUser({ username: 'so-rebind', password: 'pass1234', libraryIds: ['so-lib'], allowExternalSources: true })).id);
  db.run('UPDATE users SET max_streams = 1 WHERE id = ?', acct.id);
  const tv = issueToken(acct.id, { deviceId: 'so-r-tv', deviceName: 'TV', platform: 'web' }).token;
  const r = await src.findStreams(getUser(acct.id), q, 'so-m1');
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  const home = { remoteAddress: '192.168.1.5' };
  const mine = () => pb.listSessions().filter((x) => x.userId === acct.id);
  const bytes = () => app.inject({ method: 'GET', url: `/api/v1/sources/play/${nas.token}?token=${tv}`, headers: { range: 'bytes=0-9' }, ...home });
  const beat = (body: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/v1/sources/heartbeat?token=${tv}`, payload: { token: nas.token, ...body }, ...home });
  const sid = (await app.inject({ method: 'POST', url: `/api/v1/sources/resolve?token=${tv}`, payload: { token: nas.token, session: true }, ...home })).json().sessionId as string;
  assert.equal(pb.getSession(sid)!.durationMs, null);

  // A live session: the heartbeat keeps it and learns the length from the player.
  assert.deepEqual((await beat({ positionMs: 1000, durationMs: 7_200_000, state: 'playing' })).json(), { ok: true, sessionId: sid });
  assert.equal(pb.getSession(sid)!.durationMs, 7_200_000);
  assert.equal(pb.getSession(sid)!.positionMs, 1000);

  // Reaped (e.g. the tab was frozen): the next heartbeat registers a new session and names it.
  pb.getSession(sid)!.lastActivity = Date.now() - 10 * 60000;
  pb.reapSessions();
  assert.equal(pb.getSession(sid), undefined);
  const back = (await beat({ positionMs: 2000, state: 'paused' })).json();
  assert.equal(back.ok, true);
  assert.ok(back.sessionId && back.sessionId !== sid);
  const s2 = pb.getSession(back.sessionId)!;
  assert.equal(s2.title, 'The Matrix');
  assert.equal(s2.durationMs, 7_200_000, 'keeps the length it learned');

  // Ended again (e.g. stopped by an unmounted player instance): a byte request brings it back too.
  pb.stopSession(s2.id, 'stopped', false);
  assert.equal((await bytes()).statusCode, 206);
  const s3 = mine()[0];
  assert.ok(s3 && s3.id !== s2.id);

  // Progress reports with the source token (the app's heartbeat, compatible with older servers) switch to it too.
  pb.stopSession(s3.id, 'stopped', false);
  const viaProgress = (await app.inject({ method: 'POST', url: `/api/v1/playback/sessions/${s3.id}/progress?token=${tv}`, payload: { positionMs: 3000, state: 'playing', sourceToken: nas.token }, ...home })).json();
  assert.equal(viaProgress.ok, true);
  assert.ok(viaProgress.sessionId && viaProgress.sessionId !== s3.id && pb.getSession(viaProgress.sessionId));

  // Over the limit (another device took the only slot): the stream keeps playing, without a second session.
  pb.stopSession(viaProgress.sessionId, 'stopped', false);
  const other = pb.registerSession({
    ctx: { user: getUser(acct.id), deviceRowId: 'so-r-other', token: 't', device: { deviceId: 'so-r-other', deviceName: 'other', platform: 'web' as const } },
    itemId: null, channelId: null, mediaId: null, method: 'direct', job: null, title: 'x', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null,
  });
  assert.deepEqual((await beat({ positionMs: 4000, state: 'playing' })).json(), { ok: true, sessionId: null });
  assert.equal((await bytes()).statusCode, 206, 'still served');
  assert.equal(mine().length, 1, 'no duplicate session');
  pb.stopSession(other.id, 'stopped', false);

  // Slot free again: back on the next heartbeat. Stopped by the player: byte requests don't bring it back.
  const again = (await beat({ positionMs: 5000, state: 'playing' })).json().sessionId as string;
  assert.ok(pb.getSession(again));
  const deviceRowId = pb.getSession(again)!.ctx.deviceRowId;
  assert.deepEqual((await beat({ positionMs: 5000, state: 'stopped' })).json(), { ok: true, sessionId: null });
  assert.equal(pb.getSession(again), undefined);
  await bytes();
  assert.equal(mine().length, 0);
  // …but a heartbeat saying it plays again does (a dev-mode remount, a page restored from the back/forward cache).
  const resumed = (await beat({ positionMs: 5000, state: 'playing' })).json().sessionId as string;
  assert.ok(pb.getSession(resumed));

  // Another playback took over this device: never replaced by the stream's stray requests.
  const lib = pb.registerSession({
    ctx: { user: getUser(acct.id), deviceRowId, token: 't', device: { deviceId: 'so-r-tv', deviceName: 'TV', platform: 'web' as const } },
    itemId: null, channelId: null, mediaId: null, method: 'direct', job: null, title: 'library', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null,
  });
  assert.equal(pb.getSession(resumed), undefined, 'replaced by the library playback');
  assert.equal((await beat({ positionMs: 6000, state: 'playing' })).json().sessionId, null);
  await bytes();
  assert.ok(pb.getSession(lib.id), 'the library playback keeps playing');
  pb.stopSession(lib.id, 'stopped', false);

  // An administrator stopped it: the token stops playing and no session comes back.
  const last = (await beat({ positionMs: 7000, state: 'playing' })).json().sessionId as string;
  assert.ok(last);
  const adminToken = issueToken(admin.id, { deviceId: 'so-r-admin', deviceName: 'a', platform: 'web' }).token;
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/v1/sessions/${last}?token=${adminToken}` })).statusCode, 200);
  assert.equal((await beat({ positionMs: 8000, state: 'playing' })).statusCode, 403);
  assert.equal((await bytes()).statusCode, 403);
  assert.equal(mine().length, 0);
  await app.close();
});

test('stats show source streams by the title kept on the history row', async () => {
  const { userStats, serverStats } = await import('../src/services/stats.ts');
  const u = getUser((await createUser({ username: 'so-stats', password: 'pass1234' })).id);
  db.run("INSERT INTO play_history (user_id, item_id, started_at, ended_at, duration_ms, method, platform, source, title) VALUES (?, NULL, ?, ?, ?, 'direct', 'web', 'external', 'Big Buck Bunny')",
    u.id, new Date(Date.now() - 3600000).toISOString(), new Date().toISOString(), 30 * 60000);
  const mine = userStats(u.id, null);
  assert.equal(mine.topMovies[0]?.title, 'Big Buck Bunny');
  assert.equal(mine.topMovies[0]?.itemId, null);
  assert.ok(serverStats(7).topItems.some((e) => e.title === 'Big Buck Bunny' && e.itemId === null));
});

test('progress reports name the length of a session started without one', async () => {
  const pb = await import('../src/services/playback.ts');
  const u = getUser((await createUser({ username: 'so-dur', password: 'pass1234' })).id);
  const ctx = { user: u, deviceRowId: 'so-dur-d', token: 't', device: { deviceId: 'so-dur-d', deviceName: 'd', platform: 'web' as const } };
  const s = pb.registerSession({ ctx, itemId: null, channelId: null, mediaId: null, method: 'direct', job: null, title: 'x', subtitle: null, posterUrl: null, durationMs: null, remoteAddr: null });
  pb.sessionProgress(ctx, s.id, 1000, 'playing', 90_000);
  assert.equal(pb.getSession(s.id)!.durationMs, 90_000);
  pb.sessionProgress(ctx, s.id, 2000, 'playing', 50_000);
  assert.equal(pb.getSession(s.id)!.durationMs, 90_000, 'a known length is kept');
  pb.stopSession(s.id, 'stopped', false);
});

test('catalogs: library links only for titles the viewer can see; only https posters', async () => {
  const rows = await src.catalogRows(allowed);
  const items = rows.find((r) => r.title === 'Top')!.items;
  assert.equal(items[0].libraryItemId, 'so-m1');
  assert.equal(items[0].posterUrl, null);
  assert.equal(items[1].libraryItemId, null, 'a title in a library they cannot see is not linked');
});

test('example plugins: Stremio streams and release text; debrid file picking', () => {
  assert.equal(stremio.stremioId({ type: 'episode', imdbId: 'tt1', season: 2, episode: 3 }), 'tt1:2:3');
  const d = stremio.describe('Movie.2160p.DV.HDR10.Atmos.TrueHD.7.1 💾 54.3 GB');
  assert.equal(d.quality, '2160p');
  assert.deepEqual(d.hdr, ['Dolby Vision', 'HDR']);
  assert.ok(d.audio.includes('Atmos') && d.audio.includes('7.1'));
  assert.equal(d.sizeBytes, Math.round(54.3 * 1024 ** 3));
  assert.deepEqual(stremio.toStream({ infoHash: 'B'.repeat(40), fileIdx: 2, name: 'T' }, 'Add-on')?.resolve, { kind: 'infohash', value: 'b'.repeat(40), fileIdx: 2 });
  assert.equal(stremio.toStream({ url: 'https://x/y.mkv', behaviorHints: { proxyHeaders: { request: { Referer: 'r' } } } }, 'A')?.headers.Referer, 'r');
  assert.equal(stremio.toStream({ ytId: 'abc' }, 'A'), null);
  assert.equal(debrid.magnetOf('infohash', 'abc'), 'magnet:?xt=urn:btih:abc');
  const files = [{ path: 'a/sample.mkv', bytes: 10 }, { path: 'a/movie.mkv', bytes: 1000 }, { path: 'a/info.nfo', bytes: 5000 }];
  assert.equal(debrid.pickFile(files)?.path, 'a/movie.mkv', 'the biggest video');
  assert.equal(debrid.pickFile(files, 0)?.path, 'a/sample.mkv', 'the file the stream named');
  assert.equal(debrid.pickFile(files, 2)?.path, 'a/movie.mkv', 'a non-video index falls back');
});

test('rate limits on resolve; tokens die with their plugin', async () => {
  src.resetSourceLimits();
  const r = await src.findStreams(allowed, q, null);
  const nas = r.streams.find((s) => s.name === 'NAS 1080p')!;
  for (let i = 0; i < 30; i++) src.takeBudget(allowed.id, 'resolve');
  assert.throws(() => src.takeBudget(allowed.id, 'resolve'), /Too many/);
  assert.doesNotThrow(() => src.takeBudget(admin.id, 'resolve'), 'per user');
  regs[1]();
  await assert.rejects(() => src.resolveToken(allowed, nas.token), /no longer available/);
});
