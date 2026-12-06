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
  // Guesses spread over many addresses still lock the account for everyone, at a higher count.
  auth._resetSignInLockouts();
  for (let i = 0; i < 50; i++) assert.equal((await login('lc-user', 'wrong', `10.21.${i >> 2}.${(i % 4) + 1}`)).statusCode, 401);
  const locked = await login('lc-user', 'pass1234', '10.20.1.1');
  assert.equal(locked.statusCode, 429);
  const body = locked.json();
  assert.equal(body.error, 'account_locked');
  assert.match(body.message, /^Too many failed attempts\. Try again in 15 minute\(s\)\.$/);
  assert.ok(body.retryAfter > 14 * 60 && body.retryAfter <= 15 * 60, String(body.retryAfter));
  assert.equal(locked.headers['retry-after'], String(body.retryAfter));
  auth._resetSignInLockouts();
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
