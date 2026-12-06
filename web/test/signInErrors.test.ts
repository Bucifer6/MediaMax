// Sign-in errors (wrong password / PIN, lockouts) are shown in the interface language by their code, with the wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

const i18n = await import('../src/i18n/index.ts');
const { ApiRequestError, signInErrorMessage } = await import('../src/api/client.ts');

test('lockout codes are translated with the retry-after in minutes; unknown codes keep the server text', async () => {
  i18n.syncLocale('en');
  assert.equal(signInErrorMessage(new ApiRequestError(401, 'invalid_credentials', 'Invalid username or password')), 'Invalid username or password');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'account_locked', 'x', 840)), 'Too many failed attempts. Try again in 14 minutes.');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'account_locked', 'x', 30)), 'Too many failed attempts. Try again in 1 minute.');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'too_many_attempts', 'x')), 'Too many sign-in attempts. Try again in 10 minutes.', 'default wait');
  assert.equal(signInErrorMessage(new ApiRequestError(500, 'internal_error', 'Something went wrong')), 'Something went wrong');
  i18n.syncLocale('ro');
  await i18n.ensureLocale('ro');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'account_locked', 'x', 900)), 'Prea multe încercări eșuate. Încearcă din nou peste 15 minute.');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'pin_locked', 'x', 1200)), 'Prea multe PIN-uri greșite. Încearcă din nou peste 20 de minute.');
  i18n.syncLocale('fr');
  await i18n.ensureLocale('fr');
  assert.equal(signInErrorMessage(new ApiRequestError(429, 'too_many_attempts', 'x', 300)), 'Trop de tentatives de connexion. Réessayez dans 5 minutes.');
  i18n.syncLocale(null);
});
