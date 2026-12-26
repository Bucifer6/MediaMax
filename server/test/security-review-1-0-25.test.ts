// Sign-in, session and permission fixes from the 1.0.25 audit (server-auth).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

const auth = await import('../src/services/auth.ts');
const { db } = await import('../src/db.ts');
const { totp } = await import('../src/util/totp.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const oidc = await import('../src/services/oidc.ts');
const profiles = await import('../src/services/profiles.ts');
const { requestLevel } = await import('../src/services/requestPerms.ts');
const { clientKey } = await import('../src/util/rateLimit.ts');
const pairing = await import('../src/services/pairing.ts');
const { buildApp, logSafeUrl } = await import('../src/app.ts');
const app = await buildApp();
after(() => app.close());

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

test('single sign-on: waiting sign-ins are capped per address and overall, and an over-long return address is refused', async (t) => {
  const original = getSettings().oidc;
  const originalFetch = globalThis.fetch;
  updateSettings({ oidc: { ...original, enabled: true, issuer: 'https://audit-idp.test', clientId: 'vibe-audit' } });
  globalThis.fetch = (async (input: string | URL | Request) => {
    if (String(input).endsWith('/.well-known/openid-configuration')) {
      return new Response(JSON.stringify({ issuer: 'https://audit-idp.test', authorization_endpoint: 'https://audit-idp.test/authorize', token_endpoint: 'https://audit-idp.test/token' }), { headers: { 'content-type': 'application/json' } });
    }
    throw new Error('unexpected request');
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    updateSettings({ oidc: original });
    oidc._resetOidcPending();
  });
  oidc._resetOidcPending();
  const start = (ip: string, query = '') => app.inject({ url: `/api/v1/auth/oidc/start?deviceName=${'A'.repeat(4000)}${query}`, remoteAddress: ip });
  const toIdp = (r: { headers: Record<string, unknown> }) => String(r.headers.location).startsWith('https://audit-idp.test/authorize');

  for (let i = 0; i < oidc.OIDC_PENDING_LIMITS.perAddress; i++) assert.ok(toIdp(await start(`2001:db8:5:6::${i + 1}`)), `start ${i}`);
  // The same /64 is the same address: the next one waits.
  const busy = await start('2001:db8:5:6::ff');
  assert.equal(busy.statusCode, 302);
  assert.match(String(busy.headers.location), /^\/login#error=Too%20many%20sign-ins/);
  assert.ok(toIdp(await start('198.51.100.20')), 'another address still signs in');

  // Overall cap.
  const total = oidc.OIDC_PENDING_LIMITS.total;
  oidc.OIDC_PENDING_LIMITS.total = oidc.OIDC_PENDING_LIMITS.perAddress + 3;
  t.after(() => {
    oidc.OIDC_PENDING_LIMITS.total = total;
  });
  assert.ok(toIdp(await start('198.51.100.21')));
  assert.ok(toIdp(await start('198.51.100.22')));
  assert.match(String((await start('198.51.100.23')).headers.location), /#error=Too%20many%20sign-ins/);
  oidc.OIDC_PENDING_LIMITS.total = total;

  // A return address of any length was stored for 10 minutes.
  const long = await start('198.51.100.30', `&redirect=${encodeURIComponent(`kinora://oidc/${'a'.repeat(3000)}`)}&codeChallenge=${'c'.repeat(43)}`);
  assert.match(String(long.headers.location), /^kinora:\/\/oidc#error=/);
});

test('sign-in limit: concurrent guesses from an IPv6 or IPv4-mapped client count while they are checked', async () => {
  const burst = async (addr: string) => {
    const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: addr, payload: { username: `nobody-${addr}-${i}`, password: 'guess-1', deviceId: 'burst' } })));
    return rs.filter((r) => r.statusCode === 429).length;
  };
  assert.ok((await burst('2001:db8:77::7')) >= 10, 'IPv6');
  assert.ok((await burst('::ffff:198.51.100.9')) >= 10, 'IPv4-mapped');
});

test('an admin API key cannot change the trusted proxies; a signed-in admin device can', async () => {
  const admin = await auth.createUser({ username: 'net-admin', password: 'pass1234', isAdmin: true });
  const { key } = auth.createApiKey(admin.id, 'integration');
  const session = auth.issueToken(admin.id, { deviceId: 'net-admin-dev' }).token;
  const body = { mode: 'proxy', trustedProxies: ['203.0.113.0/24'] };
  const viaKey = await app.inject({ method: 'PUT', url: '/api/v1/admin/network', headers: { 'x-api-key': key }, payload: body });
  assert.equal(viaKey.statusCode, 403, viaKey.body);
  assert.equal(viaKey.json().error, 'api_key_not_allowed');
  const viaDevice = await app.inject({ method: 'PUT', url: '/api/v1/admin/network', headers: bearer(session), payload: { mode: 'direct' } });
  assert.equal(viaDevice.statusCode, 200, viaDevice.body);
});

test('turning on two-step sign-in needs the current password (a stolen session cannot lock the owner out)', async () => {
  auth._resetSignInLockouts();
  const u = await auth.createUser({ username: 'tf-owner', password: 'pass1234' });
  const tok = auth.issueToken(u.id, { deviceId: 'tf-dev' }).token;
  const { secret } = (await app.inject({ method: 'POST', url: '/api/v1/auth/me/2fa/setup', headers: bearer(tok) })).json();
  const enable = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/v1/auth/me/2fa/enable', headers: bearer(tok), payload });
  const missing = await enable({ code: totp(secret) });
  assert.equal(missing.statusCode, 403, missing.body);
  assert.equal(missing.json().error, 'current_password_required');
  assert.equal((await enable({ code: totp(secret), currentPassword: 'wrong-guess' })).statusCode, 403);
  assert.equal(auth.getUser(u.id).totpEnabled, false);
  const ok = await enable({ code: totp(secret), currentPassword: 'pass1234' });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().recoveryCodes.length, 8);
  assert.equal(auth.getUser(u.id).totpEnabled, true);

  // An account without a password (single sign-on) has nothing to type: it needs a single sign-on made on this device
  // a moment ago, as for a first password.
  const sso = await auth.createUser({ username: 'tf-sso' });
  db.run('UPDATE users SET oidc_sub = ? WHERE id = ?', 'https://idp.example|tf-sso', sso.id);
  const { secret: s2 } = auth.totpSetup(sso.id);
  await assert.rejects(auth.totpEnable(sso.id, totp(s2)), /single sign-on/);
  const fresh = auth.authenticate(auth.issueToken(sso.id, { deviceId: 'tf-sso-dev' }, undefined, { signedInWith: 'sso' }).token)!;
  await auth.totpEnable(sso.id, totp(s2), undefined, fresh.deviceRowId);
  assert.equal(auth.getUser(sso.id).totpEnabled, true);
});

test('a profile loses the request permissions its owner loses; what an administrator raised and the owner kept stays', async () => {
  const admin = await auth.createUser({ username: 'rp-admin', password: 'pass1234', isAdmin: true });
  const all = (level: 'none' | 'request' | 'auto') => ({ movie: level, show: level, movie4k: level, show4k: level, music: level, book: level });
  const bob = await auth.createUser({ username: 'rp-bob', password: 'pass1234', requestPermissions: all('auto') });
  const kid = await profiles.createProfile(bob, bob.id, { displayName: 'Bob2', requestPermissions: all('auto') });
  assert.equal(requestLevel(auth.getUser(kid.id), 'movie'), 'auto');
  await auth.updateUser(bob.id, { requestPermissions: all('none') }, admin.id);
  assert.equal(requestLevel(auth.getUser(bob.id), 'movie'), 'none');
  assert.equal(requestLevel(auth.getUser(kid.id), 'movie'), 'none');
  assert.equal(requestLevel(auth.getUser(kid.id), 'show'), 'none');

  // Raised by an administrator above the owner: kept while the owner loses something else.
  const cara = await auth.createUser({ username: 'rp-cara', password: 'pass1234', requestPermissions: all('request') });
  const p = await profiles.createProfile(cara, cara.id, { displayName: 'Cara2' });
  await profiles.updateProfile(admin, p.id, { requestPermissions: { ...all('request'), movie: 'auto' } });
  await auth.updateUser(cara.id, { requestPermissions: { ...all('request'), show: 'none' } }, admin.id);
  assert.equal(requestLevel(auth.getUser(p.id), 'movie'), 'auto');
  assert.equal(requestLevel(auth.getUser(p.id), 'show'), 'none');

  // An administrator owner demoted: the profile's own permissions drop to the owner's.
  const dan = await auth.createUser({ username: 'rp-dan', password: 'pass1234', isAdmin: true, requestPermissions: all('request') });
  const d2 = await profiles.createProfile(dan, dan.id, { displayName: 'Dan2', requestPermissions: all('auto') });
  assert.equal(requestLevel(auth.getUser(d2.id), 'movie'), 'auto');
  await auth.updateUser(dan.id, { isAdmin: false }, admin.id);
  assert.equal(requestLevel(auth.getUser(d2.id), 'movie'), 'request');
});

test('addresses outside sign-in count an IPv6 client by its /64 too (link codes, pairing, the request ceiling)', async () => {
  auth._resetLinks();
  for (let i = 1; i <= auth.LINK_LIMITS.perIp; i++) auth.requestLinkCode({ deviceId: `tv-${i}` }, `2001:db8:9:9::${i}`);
  assert.throws(() => auth.requestLinkCode({ deviceId: 'tv-x' }, '2001:db8:9:9:abcd::1'), /Too many devices/);
  auth.requestLinkCode({ deviceId: 'tv-y' }, '2001:db8:9:a::1');
  auth._resetLinks();

  const req = (ip: string) => ({ headers: {}, query: {}, ip }) as never;
  assert.equal(clientKey(req('2001:db8:1:2::5')), clientKey(req('2001:db8:1:2:ffff::9')));
  assert.notEqual(clientKey(req('2001:db8:1:2::5')), clientKey(req('2001:db8:1:3::5')));

  const limit = pairing.PAIR_LIMITS.failedClaimsPerWindow;
  pairing.PAIR_LIMITS.failedClaimsPerWindow = 2;
  try {
    const ctx = async (n: number) => {
      const u = await auth.createUser({ username: `pair-claim-${n}`, password: 'pass1234' });
      return auth.authenticate(auth.issueToken(u.id, { deviceId: `pc-${n}` }).token)!;
    };
    // Three people, two wrong codes each, all from one /64: the address has used up its 6 tries.
    for (let n = 1; n <= 3; n++) {
      const c = await ctx(n);
      for (let i = 0; i < 2; i++) assert.throws(() => pairing.claimPairing(c, { code: 'ZZZZZ9' }, `2001:db8:4:4::${n}${i}`), /invalid or has expired/);
    }
    const fourth = await ctx(4);
    assert.throws(() => pairing.claimPairing(fourth, { code: 'ZZZZZ9' }, '2001:db8:4:4::99'), /Too many wrong codes/);
  } finally {
    pairing.PAIR_LIMITS.failedClaimsPerWindow = limit;
  }
});

test('one account cannot use up the server-wide pool of one-time tickets', async () => {
  const hog = await auth.createUser({ username: 'ticket-hog', password: 'pass1234' });
  const other = await auth.createUser({ username: 'ticket-other', password: 'pass1234' });
  const ctx = auth.authenticate(auth.issueToken(hog.id, { deviceId: 'th-dev' }).token)!;
  for (let i = 0; i < auth.TICKETS_PER_ACCOUNT; i++) auth.issueDeviceTicket(ctx, 'ws');
  assert.throws(() => auth.issueDeviceTicket(ctx, 'ws'), /Too many pending tickets/);
  // Another device of the same account shares the budget; another account doesn't.
  const ctx2 = auth.authenticate(auth.issueToken(hog.id, { deviceId: 'th-dev-2' }).token)!;
  assert.throws(() => auth.issueDeviceTicket(ctx2, 'ws'), /Too many pending tickets/);
  assert.ok(auth.issueDeviceTicket(auth.authenticate(auth.issueToken(other.id, { deviceId: 'to-dev' }).token)!, 'ws'));
});

test('the error log line hides secrets in the address', () => {
  const cases: [string, string][] = [
    ['/api/v1/ws?ticket=abc123', '/api/v1/ws?ticket=***'],
    ['/api/v1/auth/link/poll?pollToken=xyz', '/api/v1/auth/link/poll?pollToken=***'],
    ['/rest/stream.view?u=bob&p=enc:6162&t=tok&s=salt&id=1', '/rest/stream.view?u=bob&p=***&t=***&s=salt&id=1'],
    ['/api/v1/workers/media/secret-run/file.mkv?key=k1', '/api/v1/workers/media/***/file.mkv?key=***'],
    ['/api/v1/workers/out/secret-run/seg1.ts', '/api/v1/workers/out/***/seg1.ts'],
    ['/api/v1/auth/password-link/one-time', '/api/v1/auth/password-link/***'],
    ['/api/v1/invites/abcdefghjk/accept', '/api/v1/invites/***/accept'],
    ['/api/v1/arr/webhook/hook-token', '/api/v1/arr/webhook/***'],
    ['/api/v1/sources/play/src-token?token=t', '/api/v1/sources/play/***?token=***'],
    ['/api/v1/items/1?api_key=mmk_x&sort=name', '/api/v1/items/1?api_key=***&sort=name'],
    ['/jellyfin/QuickConnect/Connect?Secret=AB12&x=1', '/jellyfin/QuickConnect/Connect?Secret=***&x=1'],
    ['/jellyfin/Items/1/Images/Primary?tag=signed&maxWidth=300', '/jellyfin/Items/1/Images/Primary?tag=***&maxWidth=300'],
  ];
  for (const [url, expected] of cases) assert.equal(logSafeUrl(url), expected);
});
