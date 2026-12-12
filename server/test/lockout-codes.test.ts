// Sign-in lockouts answer with stable error codes and a retry-after (seconds), so web and app show them translated;
// the English message and HTTP 429 stay as they were.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const auth = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
after(() => app.close());

const login = (username: string, password: string, ip: string) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password, deviceId: 'lc-dev' }, remoteAddress: ip });

test('account lockout: account_locked with retryAfter; wrong password stays invalid_credentials', async () => {
  auth._resetSignInLockouts();
  await auth.createUser({ username: 'lc-user', password: 'pass1234' });
  for (let i = 0; i < 5; i++) {
    const r = await login('lc-user', 'wrong', '10.20.0.1');
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().error, 'invalid_credentials');
  }
  // Locked for the client that guessed; the real owner elsewhere still signs in.
  assert.equal((await login('lc-user', 'pass1234', '10.20.0.1')).statusCode, 429);
  assert.equal((await login('lc-user', 'pass1234', '10.20.9.9')).statusCode, 200);
  // Wrong passwords spread over many addresses don't lock the real owner out from another one (owner, 2026-12-11).
  auth._resetSignInLockouts();
  for (let i = 0; i < 60; i++) assert.equal((await login('lc-user', 'wrong', `10.21.${i >> 2}.${(i % 4) + 1}`)).statusCode, 401);
  assert.equal((await login('lc-user', 'pass1234', '10.20.1.1')).statusCode, 200);
  // Wrong two-step codes (they need the right password) still add up across addresses and lock the account.
  auth._resetSignInLockouts();
  const { totp } = await import('../src/util/totp.ts');
  const u = await auth.createUser({ username: 'lc-codes', password: 'pass1234' });
  const { secret } = auth.totpSetup(u.id);
  await auth.totpEnable(u.id, totp(secret), 'pass1234');
  const code = (ip: string, totpCode: string) => app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'lc-codes', password: 'pass1234', totpCode, deviceId: 'lc-dev' }, remoteAddress: ip });
  const wrongCode = String((Number(totp(secret)) + 500000) % 1000000).padStart(6, '0');
  for (let i = 0; i < 50; i++) assert.equal((await code(`10.22.${i >> 2}.${(i % 4) + 1}`, wrongCode)).statusCode, 401);
  const locked = await code('10.20.1.2', totp(secret));
  assert.equal(locked.statusCode, 429);
  const body = locked.json();
  assert.equal(body.error, 'account_locked');
  assert.match(body.message, /^Too many failed attempts\. Try again in 15 minute\(s\)\.$/);
  assert.ok(body.retryAfter > 14 * 60 && body.retryAfter <= 15 * 60, String(body.retryAfter));
  assert.equal(locked.headers['retry-after'], String(body.retryAfter));
  auth._resetSignInLockouts();
});

test('ordinary two-step sign-ins are not failures: a household behind one address is not locked out', async () => {
  auth._resetSignInLockouts();
  const { totp } = await import('../src/util/totp.ts');
  const u = await auth.createUser({ username: 'lc-2fa', password: 'pass1234' });
  const { secret } = auth.totpSetup(u.id);
  await auth.totpEnable(u.id, totp(secret), 'pass1234');
  const ip = '10.40.0.1';
  // Right password, "now enter your code", twelve times from one address.
  for (let i = 0; i < 12; i++) {
    const r = await login('lc-2fa', 'pass1234', ip);
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().error, 'totp_required');
  }
  const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'lc-2fa', password: 'pass1234', totpCode: totp(secret, Date.now() + 30000), deviceId: 'lc-dev' }, remoteAddress: ip });
  assert.equal(ok.statusCode, 200, ok.body);
  auth._resetSignInLockouts();
});

test('IPv6 clients count by their /64: new addresses inside one /64 are the same address', async () => {
  const { limitAddress } = await import('../src/util/lockout.ts');
  assert.equal(limitAddress('2001:DB8:1:2::5'), '2001:db8:1:2::/64');
  assert.equal(limitAddress('2001:db8:1:2:ffff:1:2:3'), '2001:db8:1:2::/64');
  assert.equal(limitAddress('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(limitAddress('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(limitAddress('::ffff:192.0.2.7'), '192.0.2.7');
  assert.equal(limitAddress('192.0.2.7'), '192.0.2.7');
  assert.equal(limitAddress(null), '?');

  auth._resetSignInLockouts();
  await auth.createUser({ username: 'lc-six', password: 'pass1234' });
  for (let i = 1; i <= 5; i++) assert.equal((await login('lc-six', 'not-it', `2001:db8:1:2::${i}`)).statusCode, 401);
  const locked = await login('lc-six', 'pass1234', '2001:db8:1:2:ffff::9');
  assert.equal(locked.statusCode, 429);
  assert.equal(locked.json().error, 'account_locked');
  assert.equal((await login('lc-six', 'pass1234', '2001:db8:1:3::1')).statusCode, 200, 'another /64 is another address');
});

test('per-address sign-in limit: too_many_attempts with retryAfter', async () => {
  auth._resetSignInLockouts();
  const ip = '10.30.0.1';
  for (let i = 0; i < 10; i++) assert.equal((await login(`lc-nobody${i}`, 'x', ip)).statusCode, 401);
  const r = await login('lc-nobody-next', 'x', ip);
  assert.equal(r.statusCode, 429);
  const body = r.json();
  assert.equal(body.error, 'too_many_attempts');
  assert.equal(body.message, 'Too many sign-in attempts. Try again in a few minutes.');
  assert.ok(body.retryAfter > 9 * 60 && body.retryAfter <= 10 * 60, String(body.retryAfter));
  assert.ok(Number(r.headers['retry-after']) > 0);
});
