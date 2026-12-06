// Fixes from the December 2026 security review: home-network trust never extends to the internet or to other
// websites, API keys die with a password change, and account limits reach new profiles.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { getEnforced, getOwnEnforced, setEnforced } = await import('../src/services/dj/rules.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());

const login = (username: string, remoteAddress: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress, headers, payload: { username, password: '' } });

test('a passwordless profile signs in only from the home network, and never for another website', async () => {
  const kid = await auth.createUser({ username: 'sf-kids', password: '' } as never);
  assert.equal(db.get('SELECT password_hash FROM users WHERE id = ?', kid.id)!.password_hash, null);
  assert.equal((await login('sf-kids', '192.168.1.20')).statusCode, 200);
  assert.equal((await login('sf-kids', '203.0.113.7')).statusCode, 401, 'from the internet: invalid credentials');
  assert.equal((await login('sf-kids', '192.168.1.20', { origin: 'https://evil.example' })).statusCode, 401, 'a page on another site');
  assert.equal((await login('sf-kids', '192.168.1.20', { 'sec-fetch-site': 'cross-site' })).statusCode, 401);
  assert.equal((await login('sf-kids', '192.168.1.20', { origin: 'http://localhost:80', host: 'localhost:80' })).statusCode, 200, 'the web app itself');

  db.run('UPDATE users SET show_on_signin = 1 WHERE id = ?', kid.id);
  const pick = (headers: Record<string, string>) => app.inject({ method: 'POST', url: '/api/v1/auth/profile-login', remoteAddress: '192.168.1.20', headers, payload: { userId: kid.id } });
  assert.equal((await pick({})).statusCode, 200);
  assert.equal((await pick({ origin: 'null' })).statusCode, 403);
  const list = await app.inject({ method: 'GET', url: '/api/v1/auth/profiles', remoteAddress: '192.168.1.20', headers: { origin: 'https://evil.example' } });
  assert.deepEqual(list.json(), []);
});

test('changing the password revokes API keys', async () => {
  const u = await auth.createUser({ username: 'sf-keys', password: 'pw-123456' });
  const key = auth.createApiKey(u.id, 'script');
  assert.ok(auth.authenticateApiKey(key.key));
  await auth.updateMe(u.id, { password: 'pw-654321', currentPassword: 'pw-123456' } as never);
  assert.equal(auth.authenticateApiKey(key.key), null);
});

test('DJ restrictions on an account also bind its profiles', async () => {
  const owner = await auth.createUser({ username: 'sf-dj', password: 'pw-123456' });
  setEnforced(owner.id, { cleanOnly: true, excludeGenres: ['Metal'] });
  const p = await createProfile(owner, owner.id, { displayName: 'Loophole' } as never);
  assert.equal(getEnforced(p.id).cleanOnly, true);
  assert.deepEqual(getEnforced(p.id).excludeGenres, ['Metal']);
  assert.deepEqual(getOwnEnforced(p.id), {}, 'the admin screen still shows what was set on the profile itself');
  setEnforced(p.id, { excludeGenres: ['Polka'] });
  assert.deepEqual(getEnforced(p.id).excludeGenres?.sort(), ['Metal', 'Polka']);
});
