// Single sign-on from the app: the request the app makes must be the one the server accepts (run: npm test in
// apps/mobile). The server (server/src/services/oidc.ts) refuses an app-scheme sign-in without a 43-character
// base64url challenge, answers with `#code=`, and redeems the code only with the verifier whose SHA-256 is that
// challenge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { MediaMaxClient } from '../src/api/client.ts';
import { PKCE_CHALLENGE_PATTERN, base64Url, parseRedirectFragment, pkceVerifier } from '../src/api/pkce.ts';

const device = { deviceId: 'd', deviceName: 'Test', platform: 'ios', appVersion: '1' };
const client = new MediaMaxClient({ baseUrl: 'http://server.test', token: null, device });

test('the app checks challenges the way the server does', () => {
  const server = readFileSync(new URL('../../../server/src/services/oidc.ts', import.meta.url), 'utf8');
  assert.match(server, /isAppRedirect\(redirect\) && !\/\^\[\\w-\]\{43\}\$\/\.test\(appChallenge/, 'server still requires a 43-character challenge for app sign-ins');
  assert.match(server, /#code=\$\{encodeURIComponent\(appCode\)\}/, 'server still answers app sign-ins with #code=');
  assert.equal(PKCE_CHALLENGE_PATTERN.source, '^[\\w-]{43}$');
});

test('verifier and challenge: the server would accept the challenge and match the verifier', () => {
  for (let i = 0; i < 200; i++) {
    const verifier = pkceVerifier(randomBytes(64));
    assert.match(verifier, /^[A-Za-z0-9_-]{64}$/);
    // What login.tsx does with expo-crypto: SHA-256 as standard base64, then base64url.
    const challenge = base64Url(createHash('sha256').update(verifier).digest('base64'));
    assert.match(challenge, PKCE_CHALLENGE_PATTERN);
    // What exchangeAppCode computes from the verifier.
    assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));
  }
  assert.throws(() => pkceVerifier(new Uint8Array(42)), /43/);
});

test('start URL carries the challenge; the exchange sends the code and verifier', async () => {
  const url = new URL(client.oidcStartUrl('kinora://oidc', 'c'.repeat(43)));
  assert.equal(url.pathname, '/api/v1/auth/oidc/start');
  assert.equal(url.searchParams.get('redirect'), 'kinora://oidc');
  assert.equal(url.searchParams.get('codeChallenge'), 'c'.repeat(43));
  assert.equal(url.searchParams.get('deviceId'), 'd');

  const frag = parseRedirectFragment(`kinora://oidc#code=${encodeURIComponent('ab+c/d')}`);
  assert.equal(frag.code, 'ab+c/d');
  assert.equal(parseRedirectFragment('kinora://oidc#error=Access%20denied').error, 'Access denied');

  let sent;
  globalThis.fetch = async (input, init) => {
    sent = { url: String(input), method: init?.method, body: JSON.parse(init?.body) };
    return new Response(JSON.stringify({ token: 't', user: { id: 'u' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const auth = await client.oidcExchange(frag.code, 'v'.repeat(64));
  assert.equal(sent.method, 'POST');
  assert.equal(new URL(sent.url).pathname, '/api/v1/auth/oidc/exchange');
  assert.deepEqual(sent.body, { code: 'ab+c/d', codeVerifier: 'v'.repeat(64) });
  assert.equal(auth.token, 't');
});

test('the sign-in screen uses the challenge and the exchange, never a token in the redirect', () => {
  const login = readFileSync(new URL('../app/login.tsx', import.meta.url), 'utf8');
  assert.match(login, /oidcStartUrl\(OIDC_REDIRECT, challenge\)/);
  assert.match(login, /oidcExchange\(frag\.code, verifier\)/);
  assert.doesNotMatch(login, /frag\.token/);
});
