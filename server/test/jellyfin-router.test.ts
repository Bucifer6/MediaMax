/** Jellyfin apps: the on/off switch, the /jellyfin router, Jellyfin's ways of sending a token, public system info. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const { createUser, issueToken, authenticate } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { config } = await import('../src/config.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled, jellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { JF_ROUTES, route, makeQuery } = await import('../src/routes/jellyfin/router.ts');
const { parseJellyfinAuth, jfDevice } = await import('../src/services/jellyfin/clientAuth.ts');
const { clientKey, rememberValidToken } = await import('../src/util/rateLimit.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'jf-admin', password: 'pass1234', isAdmin: true });
const user = await createUser({ username: 'jf-user', password: 'pass1234' });
const tok = issueToken(user.id, { deviceId: 'd1', deviceName: 't', platform: 'other' }).token;
const adminTok = issueToken(admin.id, { deviceId: 'a1', deviceName: 't', platform: 'web' }).token;
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const emby = (t: string) => ({ 'x-emby-token': t });

test('off by default: 404 everywhere (Review Focus 5)', async () => {
  assert.equal(jellyfinEnabled(), false);
  assert.equal((await app.inject('/jellyfin/System/Info/Public')).statusCode, 404);
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby(tok) })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/System/Ping' })).statusCode, 404);
});

test('on: public info has the exact strings the apps check', async () => {
  setJellyfinEnabled(true, admin);
  const res = await app.inject('/jellyfin/system/info/public');
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.Version, '12.4.0');
  assert.equal(b.ProductName, 'Jellyfin Server');
  assert.match(b.Id, /^[0-9a-f]{32}$/);
  assert.equal(b.StartupWizardCompleted, true);
  assert.equal(typeof b.ServerName, 'string');
  assert.match(b.LocalAddress, /^http:\/\/.+:\d+\/jellyfin$/);
  // GET /jellyfin goes to Jellyfin's website.
  const bare = await app.inject('/jellyfin');
  assert.equal(bare.statusCode, 302);
  assert.equal(bare.headers.location, 'jellyfin/web/');
});

test('ping and branding are public', async () => {
  for (const method of ['GET', 'POST'] as const) {
    const res = await app.inject({ method, url: '/jellyfin/System/Ping' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json(), 'Jellyfin Server');
    assert.match(String(res.headers['content-type']), /json/);
  }
  assert.deepEqual((await app.inject('/jellyfin/Branding/Configuration')).json(), { LoginDisclaimer: null, CustomCss: null, SplashscreenEnabled: false });
});

test('every non-public route is 401 without a token', async () => {
  const closed = JF_ROUTES.filter((r) => !r.public);
  assert.ok(closed.length > 0);
  for (const r of closed) {
    const url = '/jellyfin' + r.pattern.replace(/\{[^}]+\}/g, '0'.repeat(32));
    assert.equal((await app.inject({ method: r.method as any, url })).statusCode, 401, `${r.method} ${r.pattern}`);
  }
});

test('the /jellyfin prefix matches in any case; paths after it keep their case', async () => {
  for (const url of ['/Jellyfin/System/Info/Public', '/JELLYFIN/system/info/public', '/jellyFin/System/Info/Public?x=1']) {
    const res = await app.inject(url);
    assert.equal(res.statusCode, 200, url);
    assert.match(String(res.headers['content-type']), /json/, url);
    assert.equal(res.json().ProductName, 'Jellyfin Server', url);
  }
  const ping = await app.inject({ method: 'POST', url: '/JELLYFIN/System/Ping' });
  assert.equal(ping.json(), 'Jellyfin Server');
  assert.equal((await app.inject({ url: '/Jellyfin/System/Info', headers: emby(tok) })).statusCode, 200);
  assert.equal((await app.inject('/Jellyfin/System/Info')).statusCode, 401);
  const upper = await app.inject('/JELLYFIN');
  assert.equal(upper.statusCode, 302);
  assert.equal(upper.headers.location, 'jellyfin/web/');
  // Only the prefix: a path that merely starts with the letters is not rewritten.
  assert.notEqual((await app.inject('/JELLYFINX/System/Ping')).body, '"Jellyfin Server"');
});

test('an unknown route is 404', async () => {
  assert.equal((await app.inject({ url: '/jellyfin/No/Such/Route', headers: emby(tok) })).statusCode, 404);
});

test('MediaBrowser header and X-Emby-Token authenticate', async () => {
  for (const headers of [
    { authorization: `MediaBrowser Client="Jellyfin%20for%20Android%20TV", Device="TV", DeviceId="x", Version="0.20.2", Token="${tok}"` },
    { 'x-emby-token': tok },
    { 'x-mediabrowser-token': tok },
    { 'x-emby-authorization': `MediaBrowser Client="Swiftfin", Token="${tok}"` },
    { authorization: `emby DeviceId=x, Device=TV, Client=Swiftfin iOS, Version=1.4.1, Token=${tok}` },
  ]) {
    const res = await app.inject({ url: '/jellyfin/System/Info', headers });
    assert.equal(res.statusCode, 200, JSON.stringify(headers));
    const b = res.json();
    assert.equal(b.Version, '12.4.0');
    assert.equal(b.HasPendingRestart, false);
    assert.equal(b.WebSocketPortNumber, config.port);
  }
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby('not-a-token') })).statusCode, 401);
});

test('parseJellyfinAuth reads the header fields, decodes them and records where the token came from', () => {
  const req = (headers: Record<string, string>, url = '/jellyfin/x') => ({ headers, url, query: {} }) as any;
  const a = parseJellyfinAuth(req({ authorization: 'MediaBrowser Client="Jellyfin%20for%20Android%20TV", Device="Living, room", DeviceId="abc", Version="0.20.2", Token="t1"' }));
  assert.deepEqual(a, { client: 'Jellyfin for Android TV', device: 'Living, room', deviceId: 'abc', version: '0.20.2', token: 't1', tokenFrom: 'header' });
  assert.equal(parseJellyfinAuth(req({}, '/jellyfin/x?API_KEY=q1')).token, 'q1');
  assert.equal(parseJellyfinAuth(req({}, '/jellyfin/x?apikey=q2')).tokenFrom, 'query');
  assert.deepEqual(parseJellyfinAuth(req({})), { client: '', device: '', deviceId: '', version: '', token: null, tokenFrom: null });
  // Headers win over the query.
  assert.equal(parseJellyfinAuth(req({ 'x-emby-token': 'h' }, '/jellyfin/x?token=q')).token, 'h');
  assert.equal(parseJellyfinAuth(req({ authorization: 'Bearer zzz' })).token, null);
  const d = jfDevice(a);
  assert.deepEqual(d, { deviceId: 'abc', deviceName: 'Living, room (Jellyfin for Android TV)', platform: 'androidtv', appVersion: '0.20.2' });
  const plat = (client: string) => jfDevice({ ...a, client }).platform;
  assert.equal(plat('Swiftfin tvOS'), 'tvos');
  assert.equal(plat('Swiftfin iOS'), 'ios');
  assert.equal(plat('Jellyfin Android'), 'android');
  assert.equal(plat('Jellyfin Web'), 'other');
  assert.ok(jfDevice({ ...a, deviceId: '' }).deviceId);
});

/* Test-only routes (public, so the "every non-public route is 401" sweep above is not affected). */
const seen: Record<string, unknown> = {};
route('GET', '/JfTest/{id}', (c) => ({ which: 'param', id: c.params.id }), { public: true });
route('GET', '/JfTest/Literal', () => ({ which: 'literal' }), { public: true });
route('GET', '/JfTest/{id}/Sub/{sub}', (c) => ({ which: 'param-sub', id: c.params.id, sub: c.params.sub }), { public: true });
route('GET', '/JfTest/Literal/Sub/{sub}', (c) => ({ which: 'literal-sub', sub: c.params.sub }), { public: true });
route('POST', '/JfTest/Post', (c) => {
  seen.body = c.body;
  return undefined;
}, { public: true });
route('GET', '/JfTest/Media/{x}', (c) => {
  seen.auth = c.auth;
  c.reply.type('application/x-mpegURL');
  return '#EXTM3U\n';
}, { public: true, media: true });
route('GET', '/JfTest/MediaJson', () => ({ secret: 1 }), { public: true, media: true });
route('GET', '/JfTest/HeaderOnly', () => 'ok', { public: true, media: true, headerTokenOnly: true });
route('GET', '/JfTest/Stream', (c) => {
  c.reply.type('video/mp2t');
  c.reply.send(Readable.from([Buffer.from('abc'), Buffer.from('def')]));
  return c.reply;
}, { public: true, media: true });
route('GET', '/JfTest/Buffer', () => Buffer.from([1, 2, 3]), { public: true, media: true });
route('GET', '/JfTest/Fail', () => {
  throw new Error('boom');
}, { public: true });

test('literal segments beat parameters, whatever the registration order', async () => {
  assert.deepEqual((await app.inject('/jellyfin/jftest/literal')).json(), { which: 'literal' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/AbC')).json(), { which: 'param', id: 'AbC' }); // values keep their case
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Literal/Sub/Q')).json(), { which: 'literal-sub', sub: 'Q' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Other/sub/Q%20R')).json(), { which: 'param-sub', id: 'Other', sub: 'Q R' });
});

// Registered parameter-first, so only precedence can make the partly literal one win.
route('GET', '/JfTest/Rank/{id}', (c) => ({ which: 'param', id: c.params.id }), { public: true });
route('GET', '/JfTest/Rank/file.{ext}', (c) => ({ which: 'segment', ext: c.params.ext }), { public: true });
route('GET', '/JfTest/Same/{a}', () => ({ which: 'first' }), { public: true });
route('GET', '/JfTest/Same/{b}', () => ({ which: 'second' }), { public: true });
route('GET', '/JfTest/Len/{a}', () => ({ which: 'one' }), { public: true });
route('GET', '/JfTest/Len/{a}/{b}', () => ({ which: 'two' }), { public: true });

test('router tie-breaks: a partly literal segment beats a parameter; equal ranks keep registration order; lengths never collide', async () => {
  assert.deepEqual((await app.inject('/jellyfin/jftest/rank/FILE.mp4')).json(), { which: 'segment', ext: 'mp4' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Rank/other')).json(), { which: 'param', id: 'other' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Same/x')).json(), { which: 'first' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Len/x')).json(), { which: 'one' });
  assert.deepEqual((await app.inject('/jellyfin/JfTest/Len/x/y')).json(), { which: 'two' });
});

test('a session token in the query opens media only', async () => {
  assert.equal((await app.inject(`/jellyfin/System/Info?ApiKey=${tok}`)).statusCode, 403);
  const post = await app.inject({ method: 'POST', url: `/jellyfin/JfTest/Post?api_key=${tok}` });
  assert.equal(post.statusCode, 403);
  assert.match(post.json().Message, /only opens media/);
  assert.equal((await app.inject(`/jellyfin/JfTest/HeaderOnly?api_key=${tok}`)).statusCode, 403);
  // GET media route: accepted, and the handler sees a media-only context.
  const m = await app.inject(`/jellyfin/JfTest/Media/1?api_key=${tok}`);
  assert.equal(m.statusCode, 200);
  const ctx = seen.auth as any;
  assert.equal(ctx.user.id, user.id);
  assert.equal(ctx.viaUrlToken, true);
  assert.equal(ctx.inAddress, true);
  // A JSON answer to a query token is refused, as Vibe's own media-only rule does.
  assert.equal((await app.inject(`/jellyfin/JfTest/MediaJson?token=${tok}`)).statusCode, 403);
  // The same token in a header is a full session.
  await app.inject({ url: '/jellyfin/JfTest/Media/1', headers: emby(tok) });
  assert.ok(!(seen.auth as any).inAddress);
  assert.ok(authenticate(tok)); // still signed in
});

test('media handlers send their own body', async () => {
  const m = await app.inject('/jellyfin/JfTest/Media/1');
  assert.equal(m.statusCode, 200);
  assert.match(String(m.headers['content-type']), /application\/x-mpegURL/i);
  assert.equal(m.body, '#EXTM3U\n');
  const s = await app.inject('/jellyfin/JfTest/Stream');
  assert.equal(s.statusCode, 200);
  assert.match(String(s.headers['content-type']), /video\/mp2t/);
  assert.equal(s.body, 'abcdef');
  const b = await app.inject('/jellyfin/JfTest/Buffer');
  assert.deepEqual([...b.rawPayload], [1, 2, 3]);
});

test('undefined answers 204; odd or empty POST bodies parse', async () => {
  const r1 = await app.inject({ method: 'POST', url: '/jellyfin/JfTest/Post', headers: { 'content-type': 'text/plain' }, payload: '{"A":1}' });
  assert.equal(r1.statusCode, 204);
  assert.deepEqual(seen.body, { A: 1 });
  const r2 = await app.inject({ method: 'POST', url: '/jellyfin/JfTest/Post', headers: { 'content-type': 'application/x-weird' }, payload: 'not json' });
  assert.equal(r2.statusCode, 204);
  assert.deepEqual(seen.body, {});
  const r3 = await app.inject({ method: 'POST', url: '/jellyfin/JfTest/Post', headers: { 'content-type': 'application/json' }, payload: '' });
  assert.equal(r3.statusCode, 204);
  assert.deepEqual(seen.body, {});
  const r4 = await app.inject({ method: 'POST', url: '/jellyfin/JfTest/Post', headers: { 'content-type': 'application/json' }, payload: '{bad' });
  assert.equal(r4.statusCode, 204);
  assert.deepEqual(seen.body, {});
});

test('errors answer with { Message }', async () => {
  const res = await app.inject({ url: '/jellyfin/System/Info' });
  assert.equal(res.statusCode, 401);
  assert.equal(typeof res.json().Message, 'string');
  assert.equal((await app.inject('/jellyfin/JfTest/Fail')).statusCode, 500);
});

test('two Jellyfin devices on one address get separate rate-limit buckets', () => {
  const a = issueToken(user.id, { deviceId: 'rl-a', deviceName: 't', platform: 'other' }).token;
  const b = issueToken(user.id, { deviceId: 'rl-b', deviceName: 't', platform: 'other' }).token;
  rememberValidToken(a);
  rememberValidToken(b);
  const req = (t: string, url = '/jellyfin/Items') => ({ url, headers: { 'x-emby-token': t }, ip: '10.1.2.3', query: {} }) as any;
  const ka = clientKey(req(a));
  const kb = clientKey(req(b));
  assert.ok(ka.startsWith('t:'), ka);
  assert.ok(kb.startsWith('t:'), kb);
  assert.notEqual(ka, kb);
  assert.ok(clientKey(req(a, '/JELLYFIN/Items')).startsWith('t:'));
  // In the query too (stream URLs).
  assert.equal(clientKey({ url: `/jellyfin/Videos/x/stream?api_key=${a}`, headers: {}, ip: '10.1.2.3', query: { api_key: a } } as any), ka);
  // Other paths are unchanged: the Jellyfin header means nothing there.
  assert.ok(clientKey(req(a, '/api/v1/items')).startsWith('ip:'));
});

test('a media token is refused on JSON routes', async () => {
  const media = authenticate(tok)!.token; // mmd_…
  assert.match(media, /^mmd_/);
  assert.equal((await app.inject(`/jellyfin/System/Info?ApiKey=${encodeURIComponent(media)}`)).statusCode, 401);
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby(media) })).statusCode, 401);
  // ...and accepted on a GET media route, as media only.
  assert.equal((await app.inject(`/jellyfin/JfTest/Media/1?ApiKey=${encodeURIComponent(media)}`)).statusCode, 200);
  assert.equal((seen.auth as any).inAddress, true);
});

test('api_key=junk on /jellyfin writes no AUTH_FAIL line; a wrong mmk_ key does', async () => {
  const file = path.join(config.logDir, 'security.log');
  const read = () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
  const before = read();
  assert.equal((await app.inject('/jellyfin/System/Info/Public?api_key=junk')).statusCode, 200);
  assert.equal((await app.inject('/jellyfin/System/Info?api_key=junk')).statusCode, 401);
  assert.equal(read(), before);
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby('mmk_wrong') })).statusCode, 401);
  const added = read().slice(before.length).trim().split('\n').filter(Boolean);
  assert.equal(added.length, 1, added.join('\n'));
  assert.match(added[0], /AUTH_FAIL .*reason=api_key/);
});

test('query names and lists in any form (Review Focus 2)', () => {
  const q = makeQuery('Fields=A,B&fields=C&ParentId=p&IsFavorite=true&isPlayed=0&Limit=20&StartIndex=x&Empty=');
  assert.deepEqual(q.list('fields'), ['A', 'B', 'C']);
  assert.deepEqual(q.list('FIELDS'), ['A', 'B', 'C']);
  assert.deepEqual(q.list('nothing'), []);
  assert.equal(q.get('parentid'), 'p');
  assert.equal(q.get('PARENTID'), 'p');
  assert.equal(q.get('missing'), undefined);
  assert.equal(q.bool('isfavorite'), true);
  assert.equal(q.bool('IsPlayed'), false);
  assert.equal(q.bool('missing'), undefined);
  assert.equal(q.int('limit'), 20);
  assert.equal(q.int('startindex'), undefined);
  assert.equal(q.int('missing'), undefined);
  assert.deepEqual(q.list('empty'), []);
});

test('switching off then on keeps tokens working (Review Focus 5)', async () => {
  setJellyfinEnabled(false, admin);
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby(tok) })).statusCode, 404);
  assert.equal((await app.inject('/jellyfin/System/Info/Public')).statusCode, 404);
  setJellyfinEnabled(true, admin);
  assert.equal((await app.inject({ url: '/jellyfin/System/Info', headers: emby(tok) })).statusCode, 200);
});

test('admin API: normal user 403, admin toggles and activity is logged', async () => {
  assert.equal((await app.inject({ url: '/api/v1/admin/jellyfin', headers: bearer(tok) })).statusCode, 403);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/admin/jellyfin', headers: bearer(tok), payload: { enabled: false } })).statusCode, 403);
  const got = (await app.inject({ url: '/api/v1/admin/jellyfin', headers: bearer(adminTok) })).json();
  assert.equal(got.enabled, true);
  assert.match(got.address, /\/jellyfin$/);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/v1/admin/jellyfin', headers: bearer(adminTok), payload: { enabled: 'yes' } })).statusCode, 400);
  const put = await app.inject({ method: 'PUT', url: '/api/v1/admin/jellyfin', headers: bearer(adminTok), payload: { enabled: false } });
  assert.equal(put.statusCode, 200);
  assert.equal(put.json().enabled, false);
  assert.equal(jellyfinEnabled(), false);
  const rows = db.all<{ user_id: string }>("SELECT user_id FROM activity WHERE message LIKE 'Jellyfin apps turned off'");
  assert.ok(rows.length >= 1);
  assert.equal(rows.at(-1)!.user_id, admin.id);
  assert.ok(db.all("SELECT 1 FROM activity WHERE message LIKE 'Jellyfin apps turned on'").length >= 1);
  assert.equal((await app.inject('/jellyfin/System/Info/Public')).statusCode, 404);
});

test('one Jellyfin path rule', async () => {
  const { JELLYFIN_PATH } = await import('../src/services/jellyfin/clientAuth.ts');
  for (const p of ['/jellyfin', '/Jellyfin/Items', '/JELLYFIN?x=1']) assert.ok(JELLYFIN_PATH.test(p), p);
  for (const p of ['/jellyfinx', '/api/jellyfin']) assert.ok(!JELLYFIN_PATH.test(p), p);
  for (const f of ['src/http.ts', 'src/util/rateLimit.ts']) assert.ok(!fs.readFileSync(f, 'utf8').includes('jellyfin(?:[/?]|$)'), f);
});
