// A token in the address is a media credential (GET/HEAD, never admin, no JSON answers), and CORS only lets the
// server's own address, the Public URL and Admin → Network's other websites use the API (owner, 2026-12-11).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.ts';
import { createUser, issueToken } from '../src/services/auth.ts';
import { updateSettings, setKv } from '../src/services/settings.ts';
import { getNetwork, saveNetwork } from '../src/services/network.ts';
import { requireUser } from '../src/http.ts';

const app = await buildApp();
// A stand-in media route (non-JSON answer for a signed-in user), added before the app starts.
app.get('/api/v1/test-media', async (req, reply) => {
  requireUser(req);
  return reply.type('video/mp4').send(Buffer.from('frames'));
});
after(() => app.close());

const admin = await createUser({ username: 'atc-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'atc-viewer', password: 'pass1234' });
const session = issueToken(viewer.id, { deviceId: 'atc-v', deviceName: 'test', platform: 'web' }).token;
const adminSession = issueToken(admin.id, { deviceId: 'atc-a', deviceName: 'test', platform: 'web' }).token;
const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });

test('a session token in the address opens media but not the API, never as admin, and only for reads', async () => {
  const media = await get(`/api/v1/test-media?token=${session}`);
  assert.equal(media.statusCode, 200);
  assert.equal(media.body, 'frames');

  const me = await get(`/api/v1/auth/me?token=${session}`);
  assert.equal(me.statusCode, 403);
  assert.equal(me.json().error, 'url_token_media_only');
  assert.ok(!me.body.includes('atc-viewer'), 'nothing of the account leaks');
  // The same session in a header is a full session.
  assert.equal((await get('/api/v1/auth/me', { authorization: `Bearer ${session}` })).json().username, 'atc-viewer');
  // The short-lived media token the apps put in addresses gets the same treatment.
  const mmd = (await get('/api/v1/auth/url-token', { authorization: `Bearer ${session}` })).json().token as string;
  assert.match(mmd, /^mmd_/);
  assert.equal((await get(`/api/v1/test-media?token=${mmd}`)).statusCode, 200);
  assert.equal((await get(`/api/v1/auth/me?token=${mmd}`)).statusCode, 403);

  // Writes with a token in the address are refused before the route runs.
  const write = await app.inject({ method: 'POST', url: `/api/v1/auth/ws-ticket?token=${session}` });
  assert.equal(write.statusCode, 403);
  assert.equal(write.json().error, 'url_token_media_only');
  // An administrator's session in the address is not an administrator.
  assert.equal((await get(`/api/v1/admin/network?token=${adminSession}`)).statusCode, 403);
  assert.equal((await get('/api/v1/admin/network', { authorization: `Bearer ${adminSession}` })).statusCode, 200);
});

test('a media token in a header is still media only: no account answers, no actions', async () => {
  const mmd = (await get('/api/v1/auth/url-token', { authorization: `Bearer ${session}` })).json().token as string;
  const bearer = { authorization: `Bearer ${mmd}` };
  assert.equal((await get('/api/v1/test-media', bearer)).statusCode, 200, 'media still opens');
  const me = await get('/api/v1/auth/me', bearer);
  assert.equal(me.statusCode, 403);
  assert.equal(me.json().error, 'url_token_media_only');
  assert.ok(!me.body.includes('atc-viewer'), 'nothing of the account leaks');
  // Refused before the route runs: no ticket, no change to the account.
  const ticket = await app.inject({ method: 'POST', url: '/api/v1/auth/ws-ticket', headers: bearer });
  assert.equal(ticket.statusCode, 403);
  assert.equal(ticket.json().error, 'url_token_media_only');
  const patch = await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers: { ...bearer, 'content-type': 'application/json' }, payload: { displayName: 'Changed' } });
  assert.equal(patch.statusCode, 403);
  assert.notEqual((await get('/api/v1/auth/me', { authorization: `Bearer ${session}` })).json().displayName, 'Changed');
  // The same however it is sent: HEAD, and the X-Kinora-Token / X-MediaMax-Token headers.
  assert.equal((await app.inject({ method: 'HEAD', url: '/api/v1/auth/me', headers: bearer })).statusCode, 403);
  for (const name of ['x-kinora-token', 'x-mediamax-token']) {
    assert.equal((await get('/api/v1/auth/me', { [name]: mmd })).json().error, 'url_token_media_only', name);
    const post = await app.inject({ method: 'POST', url: '/api/v1/auth/ws-ticket', headers: { [name]: mmd } });
    assert.equal(post.json().error, 'url_token_media_only', name);
  }
  // A session in the header with a media token in the address: the header's session is what counts.
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/auth/ws-ticket?token=${mmd}`, headers: { authorization: `Bearer ${session}` } })).statusCode, 200);
  // An administrator's media token in a header is not an administrator.
  const adminMmd = (await get('/api/v1/auth/url-token', { authorization: `Bearer ${adminSession}` })).json().token as string;
  assert.equal((await get('/api/v1/admin/network', { authorization: `Bearer ${adminMmd}` })).statusCode, 403);
});

test('CORS: own address, Public URL and listed websites get the API; other sites only public info, token media and Subsonic', async () => {
  const evil = 'https://evil.example';
  const acao = (r: { headers: Record<string, unknown> }) => r.headers['access-control-allow-origin'];

  // Another site: no CORS on the API, even with a valid session in a header…
  let r = await get('/api/v1/auth/me', { origin: evil, authorization: `Bearer ${session}` });
  assert.equal(acao(r), undefined);
  r = await app.inject({ method: 'OPTIONS', url: '/api/v1/auth/login', headers: { origin: evil, 'access-control-request-method': 'POST' } });
  assert.equal(acao(r), undefined);
  assert.notEqual(r.statusCode, 204, 'the preflight is not approved');
  // …but it may read the public server info, media opened with a token in the address and the Subsonic API.
  r = await get('/api/v1/system/info', { origin: evil });
  assert.equal(acao(r), evil);
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
  r = await get(`/api/v1/test-media?token=${session}`, { origin: evil });
  assert.equal(acao(r), evil);
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
  r = await app.inject({ method: 'OPTIONS', url: `/api/v1/test-media?token=${session}`, headers: { origin: evil, 'access-control-request-method': 'GET' } });
  assert.equal(acao(r), evil);
  r = await get('/rest/ping.view?f=json', { origin: evil });
  assert.equal(acao(r), evil);
  // Plugin admin pages run in a sandboxed frame (Origin: null) and call their own routes with ?token=mmp_…, any method.
  r = await app.inject({ method: 'OPTIONS', url: '/api/v1/plugins/demo/test?token=mmp_x', headers: { origin: 'null', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' } });
  assert.equal(r.statusCode, 204);
  assert.equal(acao(r), 'null');
  assert.equal(r.headers['access-control-allow-credentials'], undefined);
  // …but not other API routes.
  r = await app.inject({ method: 'OPTIONS', url: `/api/v1/auth/ws-ticket?token=${session}`, headers: { origin: 'null', 'access-control-request-method': 'POST' } });
  assert.equal(acao(r), undefined);

  // The server's own address.
  r = await get('/api/v1/auth/me', { host: 'vibe.local:8484', origin: 'http://vibe.local:8484', authorization: `Bearer ${session}` });
  assert.equal(acao(r), 'http://vibe.local:8484');
  assert.equal(r.headers['access-control-allow-credentials'], 'true');
  // The Public URL.
  updateSettings({ publicUrl: 'https://media.example.com' });
  r = await get('/api/v1/auth/me', { origin: 'https://media.example.com', authorization: `Bearer ${session}` });
  assert.equal(acao(r), 'https://media.example.com');
  assert.equal(r.headers['access-control-allow-credentials'], 'true');
  // A website added in Admin → Network (kept as its origin), preflight included.
  assert.equal((await get('/api/v1/auth/me', { origin: 'https://app.example.com' })).headers['access-control-allow-origin'], undefined);
  saveNetwork({ allowedOrigins: [' https://app.example.com/some/page ', ''] });
  assert.deepEqual(getNetwork().allowedOrigins, ['https://app.example.com']);
  r = await app.inject({ method: 'OPTIONS', url: '/api/v1/auth/login', headers: { origin: 'https://app.example.com', 'access-control-request-method': 'POST' } });
  assert.equal(r.statusCode, 204);
  assert.equal(acao(r), 'https://app.example.com');
  assert.equal(r.headers['access-control-allow-credentials'], 'true');
  r = await app.inject({ method: 'OPTIONS', url: '/api/v1/auth/me', headers: { origin: 'https://app.example.com', 'access-control-request-method': 'PUT' } });
  assert.match(String(r.headers['access-control-allow-methods']), /PUT/);
  assert.throws(() => saveNetwork({ allowedOrigins: ['ftp://files.example.com'] }), /isn't a web address/);
});

test('network settings saved before the website list read as an empty list and save unchanged', () => {
  setKv('network', { mode: 'direct', trustedProxies: ['loopback'], builtinHttps: { domain: null, email: null, httpPort: 80, httpsPort: 443, staging: false, hsts: true } });
  assert.deepEqual(getNetwork().allowedOrigins, []);
  assert.deepEqual(saveNetwork({ mode: 'direct' }).allowedOrigins, []);
});
