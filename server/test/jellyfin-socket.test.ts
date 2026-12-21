/** /jellyfin/socket: the website's keep-alive WebSocket (token from the query, nothing pushed, closes when the session ends). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

const { createUser, issueToken, createApiKey } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { setWsRecheckMs } = await import('../src/routes/ws.ts');
const { WebSocket } = await import('ws');

setWsRecheckMs(50);
const app = await buildApp();
await app.listen({ port: 0, host: '127.0.0.1' });
const base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const sockets: InstanceType<typeof WebSocket>[] = [];
after(async () => {
  for (const s of sockets) s.terminate();
  await app.close();
});

const admin = await createUser({ username: 'sock-admin', password: 'pass1234', isAdmin: true });
const user = await createUser({ username: 'sock-user', password: 'pass1234' });
const tok = issueToken(user.id, { deviceId: 'sd1', deviceName: 't', platform: 'web' }).token;
const tok2 = issueToken(user.id, { deviceId: 'sd2', deviceName: 't', platform: 'web' }).token;
const apiKey = createApiKey(admin.id, 'socket test').key;
const mediaToken = 'mmd_abc.def.ghi';
setJellyfinEnabled(true, admin);

type Opened = { ws: InstanceType<typeof WebSocket>; first: string };
function open(url: string, headers?: Record<string, string>): Promise<Opened> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${base}${url}`, { headers });
    sockets.push(ws);
    // Listen before 'open' so the server's first message (sent on open) is never missed.
    ws.once('message', (m: Buffer) => resolve({ ws, first: String(m) }));
    ws.once('unexpected-response', (_req, res) => reject(res.statusCode));
    ws.once('error', (e: Error) => reject(e));
    setTimeout(() => reject(new Error('no answer in 3 s')), 3000).unref();
  });
}
const statusOf = (url: string) => open(url).then(() => 0, (s) => s as number);
const next = (ws: InstanceType<typeof WebSocket>) => once(ws, 'message').then(([m]) => String(m));
const nextOrNull = (ws: InstanceType<typeof WebSocket>, ms: number) => Promise.race([next(ws), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
const closeCode = (ws: InstanceType<typeof WebSocket>) => once(ws, 'close').then(([code]) => code as number);

test('query ApiKey: ForceKeepAlive, then KeepAlive replies, in the outbound envelope', async () => {
  const { ws, first } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  const f = JSON.parse(first);
  for (const k of ['MessageType', 'MessageId', 'Data']) assert.ok(k in f, k);
  assert.equal(f.MessageType, 'ForceKeepAlive');
  assert.equal(f.Data, 60);
  assert.match(f.MessageId, /^[0-9a-f]{32}$/);
  ws.send(JSON.stringify({ MessageType: 'KeepAlive' }));
  const k = JSON.parse(await next(ws));
  assert.equal(k.MessageType, 'KeepAlive');
  assert.match(k.MessageId, /^[0-9a-f]{32}$/);
  assert.notEqual(k.MessageId, f.MessageId);
});

test('header token, api_key and token work; the path ignores case', async () => {
  assert.ok((await open('/jellyfin/socket', { authorization: `MediaBrowser Client="Jellyfin Android TV", Token="${tok}"` })).first);
  assert.ok((await open(`/Jellyfin/Socket?api_key=${tok}`)).first);
  assert.ok((await open(`/jellyfin/socket?token=${tok}`)).first);
});

test('no token, an unknown token, a media token or an API key → 401; off → 404', async () => {
  assert.equal(await statusOf('/jellyfin/socket'), 401);
  assert.equal(await statusOf('/jellyfin/socket?ApiKey=nope'), 401);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${mediaToken}`), 401);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=mmu_x.y.z`), 401);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${apiKey}`), 401);
  setJellyfinEnabled(false, admin);
  assert.equal(await statusOf(`/jellyfin/socket?ApiKey=${tok}`), 404);
  setJellyfinEnabled(true, admin);
});

test('subscriptions, unknown types and bad JSON get nothing pushed', async () => {
  const { ws } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  ws.send(JSON.stringify({ MessageType: 'SessionsStart', Data: '0,1000' }));
  ws.send(JSON.stringify({ MessageType: 'Whatever' }));
  ws.send('not json');
  assert.equal(await nextOrNull(ws, 300), null);
});

test('signing the device out, or turning the switch off, closes the socket with 4001', async () => {
  const { ws } = await open(`/jellyfin/socket?ApiKey=${tok2}`);
  const closed = closeCode(ws);
  await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Logout', headers: { 'x-emby-token': tok2 } });
  assert.equal(await closed, 4001);
  const { ws: ws2 } = await open(`/jellyfin/socket?ApiKey=${tok}`);
  const closed2 = closeCode(ws2);
  setJellyfinEnabled(false, admin);
  assert.equal(await closed2, 4001);
  setJellyfinEnabled(true, admin);
});
