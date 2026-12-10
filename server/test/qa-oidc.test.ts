import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getSettings, updateSettings } from '../src/services/settings.js';
import { startLogin, finishLogin } from '../src/services/oidc.js';
import { buildApp } from '../src/app.js';

test('SSO rejects missing/invalid expiry and a UserInfo identity that differs from the ID token', async () => {
  const originalSettings = getSettings().oidc;
  updateSettings({ oidc: { ...originalSettings, enabled: true, issuer: 'https://qa-idp.test', clientId: 'vibe-qa', autoCreateUsers: true } });
  const originalFetch = globalThis.fetch;
  let idToken = '';
  let userInfo: { sub: string; name: string } | null = null;
  const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/.well-known/openid-configuration')) return json({ issuer: 'https://qa-idp.test', authorization_endpoint: 'https://qa-idp.test/authorize', token_endpoint: 'https://qa-idp.test/token', userinfo_endpoint: 'https://qa-idp.test/userinfo' });
    if (url.endsWith('/token')) return json({ id_token: idToken, access_token: userInfo ? 'qa-access-token' : undefined });
    if (url.endsWith('/userinfo')) return json(userInfo);
    throw new Error(`Unexpected QA request ${url}`);
  }) as typeof fetch;
  try {
    const cases = [
      { exp: undefined, sub: null, ok: false },
      { exp: 'invalid', sub: null, ok: false },
      { exp: 0, sub: null, ok: false },
      { exp: Math.floor(Date.now() / 1000) + 300, sub: 'different-user', ok: false },
      { exp: Math.floor(Date.now() / 1000) + 300, sub: 'alice', ok: true },
    ];
    const wronglyAccepted: string[] = [];
    for (const c of cases) {
      const pending = await startLogin('https://qa-media.test', 'https://qa-media.test/login', { deviceId: 'sso-qa', deviceName: 'QA', platform: 'web' });
      const claims = { iss: 'https://qa-idp.test', aud: 'vibe-qa', nonce: new URL(pending.url).searchParams.get('nonce'), sub: 'alice', preferred_username: 'qa-alice', exp: c.exp };
      idToken = `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.qa-signature`;
      userInfo = c.sub ? { sub: c.sub, name: c.sub } : null;
      const redirect = await finishLogin(pending.state, 'qa-code', pending.state);
      if (redirect.includes('#token=') !== c.ok) wronglyAccepted.push(`expiry=${String(c.exp)}, UserInfo sub=${c.sub}, expected token=${c.ok}`);
    }
    assert.deepEqual(wronglyAccepted, []);
  } finally {
    globalThis.fetch = originalFetch;
    updateSettings({ oidc: originalSettings });
  }
});

test('SSO that cannot start sends the browser back to the sign-in page with the reason, not a raw error page', async () => {
  const app = await buildApp();
  const { oidc: original, publicUrl } = getSettings();
  const originalFetch = globalThis.fetch;
  updateSettings({ oidc: { ...original, enabled: true, issuer: 'https://qa-idp-down.test', clientId: 'vibe-qa' } });
  globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
  try {
    const down = await app.inject({ url: '/api/v1/auth/oidc/start' });
    assert.equal(down.statusCode, 302);
    assert.match(String(down.headers.location), /^\/login#error=Could%20not%20reach%20the%20SSO%20provider/);
    // From the app: back to the app's own sign-in return, which shows the reason.
    const fromApp = await app.inject({ url: `/api/v1/auth/oidc/start?redirect=${encodeURIComponent('kinora://oidc')}` });
    assert.match(String(fromApp.headers.location), /^kinora:\/\/oidc#error=App%20sign-in%20needs%20a%20code%20challenge/);
    // Opened by another address than the Public URL: back to the sign-in page, saying which address works.
    updateSettings({ publicUrl: 'https://media.example.com' });
    const elsewhere = await app.inject({ url: `/api/v1/auth/oidc/start?redirect=${encodeURIComponent('http://localhost/login')}` });
    assert.equal(elsewhere.statusCode, 302);
    assert.match(String(elsewhere.headers.location), /^\/login#error=Single%20sign-on%20only%20works%20from%20https%3A%2F%2Fmedia\.example\.com/);
  } finally {
    globalThis.fetch = originalFetch;
    updateSettings({ oidc: original, publicUrl });
    await app.close();
  }
});
