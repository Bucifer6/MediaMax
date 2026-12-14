// Which app and version a device runs, and the apps' own problem reports: the version sent with every request keeps
// the device's version current (an app updates without signing in again), playback log lines name it, and
// POST /client-log puts an app's report in the server log as one safe line, rate limited per device.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { clientLabel } = await import('../src/util/clientLabel.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());
const user = await createUser({ username: 'clientlog-user', password: 'pass1234' });
const issued = issueToken(user.id, { deviceId: 'clientlog-phone', deviceName: 'Kitchen iPhone', platform: 'ios', appVersion: '1.0.30' });
const tok = issued.token;
const versionOf = () => db.get<{ app_version: string | null }>('SELECT app_version FROM devices WHERE device_id = ?', 'clientlog-phone')!.app_version;
const me = (headers: Record<string, string>) => app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${tok}`, ...headers } });
const logged = (t0: number) => recentLogLines(1000).map(String).filter((l) => Date.parse(l.slice(0, 24)) >= t0);

test('the version sent with each request updates the device; junk, "0" and address tokens do not', async () => {
  assert.equal(versionOf(), '1.0.30');
  assert.equal((await me({ 'x-kinora-version': '1.0.35' })).statusCode, 200);
  assert.equal(versionOf(), '1.0.35');
  await me({ 'x-kinora-version': '0' });
  await me({ 'x-kinora-version': '1.0.36\nINFO forged' });
  await me({ 'x-kinora-version': 'x'.repeat(40) });
  assert.equal(versionOf(), '1.0.35');
  await app.inject({ method: 'GET', url: `/api/v1/auth/me?token=${tok}`, headers: { 'x-kinora-version': '9.9.9' } });
  assert.equal(versionOf(), '1.0.35', 'a token in the address is not the app talking');
});

test('log lines name the device with its app and version', () => {
  assert.equal(clientLabel({ deviceName: "Ionut's Fire TV", platform: 'androidtv', appVersion: '1.0.35' }), "Ionut's Fire TV (androidtv 1.0.35)");
  assert.equal(clientLabel({ deviceName: '', platform: 'web', appVersion: undefined }), 'web');
});

test('POST /client-log writes one line with who, device and version; control characters cannot forge lines', async () => {
  const t0 = Date.now();
  const res = await app.inject({ method: 'POST', url: '/api/v1/client-log', headers: { authorization: `Bearer ${tok}` },
    payload: { level: 'error', area: 'music<player>', itemId: 'abc-1/../x', message: 'Song would not play\n2026-12-14T00:00:00.000Z INFO [auth] forged' } });
  assert.equal(res.statusCode, 204);
  const line = logged(t0).find((l) => l.includes('Song would not play'));
  assert.ok(line, 'reported');
  assert.match(line!, /clientlog-user on Kitchen iPhone \(ios 1\.0\.35\) \[musicplayer\] item abc-1x: Song would not play 2026/);
  assert.equal(logged(t0).filter((l) => l.includes('forged')).length, 1, 'the forged part stays inside the one line');
});

test('POST /client-log needs a signed-in app, a message, and stops at 20 a minute per device', async () => {
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/client-log', payload: { message: 'x' } })).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/client-log', headers: { authorization: `Bearer ${tok}` }, payload: { message: '  ' } })).statusCode, 400);
  const codes: number[] = [];
  for (let i = 0; i < 22; i++) codes.push((await app.inject({ method: 'POST', url: '/api/v1/client-log', headers: { authorization: `Bearer ${tok}` }, payload: { level: 'info', message: `report ${i}` } })).statusCode);
  assert.ok(codes.includes(429), 'rate limited');
  assert.ok(codes.filter((c) => c === 204).length <= 19, 'one report was already sent above');
});
