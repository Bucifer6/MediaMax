// Rate limiting on every route: a per-client ceiling (token, else address), this computer and workers exempt.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.MEDIAMAX_RATE_LIMIT = '5';
const { buildApp } = await import('../src/app.ts');
const { rateLimitPerMinute, clientKey, isLoopback, DEFAULT_RATE_LIMIT, rememberValidToken } = await import('../src/util/rateLimit.ts');
const app = await buildApp();

const get = (url: string, ip = '192.168.1.50', headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, remoteAddress: ip, headers });

test('a client over the ceiling gets 429 with Retry-After; other clients are unaffected', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await get('/api/v1/system/info')).statusCode, 200, `request ${i + 1}`);
  const over = await get('/api/v1/system/info');
  assert.equal(over.statusCode, 429);
  assert.equal(over.json().error, 'rate_limited');
  assert.ok(Number(over.headers['retry-after']) > 0, 'Retry-After');
  // Another device on the same network, and a signed-in device behind the same address, have their own buckets.
  assert.equal((await get('/api/v1/system/info', '192.168.1.51')).statusCode, 200);
  rememberValidToken('some-device-token'); // as the auth hook does once a token signs in
  assert.equal((await get('/api/v1/system/info', '192.168.1.50', { authorization: 'Bearer some-device-token' })).statusCode, 200);
  // A made-up token is not a new bucket: it counts against the address.
  assert.equal((await get('/api/v1/system/info', '192.168.1.50', { authorization: 'Bearer made-up-1' })).statusCode, 429);
});

test('this computer and worker media/upload requests are never limited', async () => {
  for (let i = 0; i < 12; i++) assert.notEqual((await get('/api/v1/system/info', '127.0.0.1')).statusCode, 429);
  for (let i = 0; i < 12; i++) assert.notEqual((await get('/api/v1/workers/media/not-a-token', '192.168.1.60')).statusCode, 429);
});

test('limit setting and client keys', () => {
  assert.equal(rateLimitPerMinute(''), DEFAULT_RATE_LIMIT, 'unset or empty: the default');
  assert.equal(rateLimitPerMinute('0'), 0, '0 turns it off');
  assert.equal(rateLimitPerMinute('300'), 300);
  assert.equal(rateLimitPerMinute('lots'), DEFAULT_RATE_LIMIT);
  assert.ok(isLoopback('127.0.0.1') && isLoopback('::1') && isLoopback('::ffff:127.0.0.1'));
  assert.ok(!isLoopback('192.168.1.5') && !isLoopback(null));
  assert.equal(clientKey({ headers: { authorization: 'Bearer secret-token' }, query: {}, ip: '1.2.3.4' } as any), 'ip:1.2.3.4', 'unknown token');
  rememberValidToken('secret-token');
  const k = clientKey({ headers: { authorization: 'Bearer secret-token' }, query: {}, ip: '1.2.3.4' } as any);
  assert.match(k, /^t:/);
  assert.ok(!k.includes('secret-token'), 'tokens are hashed');
  assert.equal(clientKey({ headers: {}, query: {}, ip: '1.2.3.4' } as any), 'ip:1.2.3.4');
});
