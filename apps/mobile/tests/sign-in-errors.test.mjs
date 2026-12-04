// Sign-in / PIN errors in the interface language by code, with the server's retry-after (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, MediaMaxClient, signInErrorText } from '../src/api/client.ts';
import { syncLocale } from '../src/i18n/index.ts';

const device = { deviceId: 'd', deviceName: 'Test', platform: 'android', appVersion: '1' };
const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: null, device });

test('lockout answers carry the code and retry-after; the text is translated', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'account_locked', message: 'Too many failed attempts. Try again in 15 minute(s).', statusCode: 429, retryAfter: 890 }), { status: 429 });
  syncLocale('en');
  const e = await client.login('a', 'b').catch((x) => x);
  assert.ok(e instanceof ApiError);
  assert.equal(e.code, 'account_locked');
  assert.equal(e.retryAfter, 890);
  assert.equal(signInErrorText(e), 'Too many failed attempts. Try again in 15 minutes.');
  syncLocale('it');
  assert.equal(signInErrorText(e), 'Troppi tentativi non riusciti. Riprova tra 15 minuti.');
  syncLocale('ro');
  assert.equal(signInErrorText(new ApiError(401, 'invalid_credentials', 'Invalid username or password')), 'Nume de utilizator sau parolă greșită');
  assert.equal(signInErrorText(new ApiError(429, 'too_many_attempts', 'x', 60)), 'Prea multe încercări de conectare. Încearcă din nou peste 1 minut.');
  assert.equal(signInErrorText(new ApiError(429, 'pin_locked', 'x')), 'Prea multe PIN-uri greșite. Încearcă din nou peste 15 minute.');
  assert.equal(signInErrorText(new ApiError(500, 'internal_error', 'x')), null, 'other errors keep their own text');
  syncLocale('en');
});
