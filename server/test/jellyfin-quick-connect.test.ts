/** Jellyfin apps: Quick Connect (the app shows a code, a signed-in Vibe session approves it). */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { createUser, updateUser, updateMe, deleteUser, issueToken, createApiKey, deviceUrlToken, authenticate, requestLinkCode, pollLinkCode, _resetLinks } = await import('../src/services/auth.ts');
const { createPasswordLink, usePasswordLink } = await import('../src/services/passwordLinks.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { updateBranding } = await import('../src/services/branding.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { _resetQuickConnect, qcApprove, qcPreview } = await import('../src/services/jellyfin/quickConnect.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'qc-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
beforeEach(() => {
  _resetQuickConnect();
  updateBranding({ features: { linkCodes: true } } as any);
});

const ATV_HEADERS = { authorization: 'MediaBrowser Client="Jellyfin for Android TV", Device="TV", DeviceId="atv-1", Version="0.20.2"' };
const jf = (method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = ATV_HEADERS, remoteAddress = '192.168.1.40') =>
  app.inject({ method, url: `/jellyfin${url}`, payload: payload as any, headers, remoteAddress });
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const approve = (token: string, code: string, ip = '192.168.1.10') =>
  app.inject({ method: 'POST', url: '/api/v1/jellyfin/quick-connect', headers: bearer(token), payload: { code }, remoteAddress: ip });
const preview = (token: string, code: string, ip = '192.168.1.10') =>
  app.inject({ method: 'GET', url: `/api/v1/jellyfin/quick-connect/preview?code=${code}`, headers: bearer(token), remoteAddress: ip });
const initiate = async (remoteAddress = '192.168.1.40') => {
  const r = await jf('POST', '/QuickConnect/Initiate', {}, ATV_HEADERS, remoteAddress);
  assert.equal(r.statusCode, 200, r.body);
  return r.json();
};
async function signedIn(username: string) {
  const u = await createUser({ username, password: 'pass1234' });
  return { user: u, token: issueToken(u.id, { deviceId: `${username}-phone`, deviceName: 'Phone', platform: 'ios' }).token };
}
const wrongCodes = (code: string, n: number) => Array.from({ length: n + 1 }, (_, i) => String(100000 + i)).filter((c) => c !== code).slice(0, n);

test('initiate → approve from a profile session → connect → authenticate', async () => {
  const owner = await signedIn('qc-owner');
  const profile = await createProfile(owner.user, owner.user.id, { displayName: 'Kid' });
  const init = await initiate();
  assert.match(init.Code, /^\d{6}$/);
  assert.match(init.Secret, /^[0-9A-F]{64}$/);
  assert.equal(init.Authenticated, false);
  assert.equal(init.DeviceId, 'atv-1');
  assert.equal(init.AppName, 'Jellyfin for Android TV');
  assert.equal(init.AppVersion, '0.20.2');
  assert.match(init.DateAdded, /Z$/);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  const profileTok = issueToken(profile.id, { deviceId: 'kid-tablet', deviceName: 'Tablet', platform: 'ios' }).token;
  const ok = await approve(profileTok, init.Code);
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json(), { ok: true, deviceName: 'TV (Jellyfin for Android TV)' });
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, true);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, true); // polling does not consume
  const r = await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret });
  assert.equal(r.statusCode, 200, r.body);
  const auth = r.json();
  assert.equal(auth.User.Id, toGuid('user', profile.id));
  assert.equal(authenticate(auth.AccessToken)?.user.id, profile.id);
  assert.equal(authenticate(auth.AccessToken)?.device.deviceId, 'atv-1');
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).statusCode, 404); // once only
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).statusCode, 404);
});

test('authenticate before approval is 401; an unknown secret is 404', async () => {
  const init = await initiate();
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).statusCode, 401);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: 'AB'.repeat(32) })).statusCode, 404);
  assert.equal((await jf('GET', '/QuickConnect/Connect?secret=nope')).statusCode, 404);
});

test('wrong codes: 11th from one account is 429', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const guesser = await signedIn('qc-guesser');
  const friend = await signedIn('qc-friend');
  const init = await initiate();
  const guesses = wrongCodes(init.Code, 11);
  for (const [i, code] of guesses.slice(0, 10).entries()) {
    const r = i % 2 ? await preview(guesser.token, code, '203.0.113.7') : await approve(guesser.token, code, '203.0.113.7');
    assert.equal(r.statusCode, 404, `wrong code ${i + 1}`);
  }
  assert.equal((await approve(guesser.token, guesses[10], '203.0.113.7')).statusCode, 429);
  // The right code no longer helps that account, from any address.
  assert.equal((await approve(guesser.token, init.Code, '198.51.100.99')).statusCode, 429);
  assert.equal((await preview(guesser.token, init.Code, '198.51.100.99')).statusCode, 429);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  // Another account still can; after the window, the guesser can again.
  assert.equal((await approve(friend.token, init.Code, '198.51.100.20')).statusCode, 200);
  t.mock.timers.tick(10 * 60000 + 1);
  const again = await initiate();
  assert.equal((await approve(guesser.token, again.Code, '203.0.113.7')).statusCode, 200);
});

test('wrong codes: 31st from one address is 429, whatever the account', async () => {
  const init = await initiate();
  const guesses = wrongCodes(init.Code, 31);
  for (let i = 0; i < 30; i++) {
    const who = await signedIn(`qc-addr-${i}`);
    assert.equal((await approve(who.token, guesses[i], '203.0.113.50')).statusCode, 404);
  }
  const last = await signedIn('qc-addr-last');
  assert.equal((await approve(last.token, guesses[30], '203.0.113.50')).statusCode, 429);
  assert.equal((await approve(last.token, init.Code, '203.0.113.51')).statusCode, 200);
});

test('an expired request is 404 after 10 minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const u = await signedIn('qc-late');
  const init = await initiate();
  t.mock.timers.tick(10 * 60000 + 1);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).statusCode, 404);
  assert.equal((await approve(u.token, init.Code)).statusCode, 404);
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).statusCode, 404);
});

test('an approved request that is never redeemed expires too', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const u = await signedIn('qc-unredeemed');
  const init = await initiate();
  assert.equal((await approve(u.token, init.Code)).statusCode, 200);
  t.mock.timers.tick(10 * 60000 + 1);
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).statusCode, 404);
});

test('a URL token or API key cannot approve', async () => {
  const u = await signedIn('qc-keys');
  const init = await initiate();
  const key = createApiKey(u.user.id, 'script');
  const withKey = await app.inject({ method: 'POST', url: '/api/v1/jellyfin/quick-connect', headers: { 'x-api-key': key.key }, payload: { code: init.Code }, remoteAddress: '192.168.1.10' });
  assert.equal(withKey.statusCode, 403, withKey.body);
  const row = db.get('SELECT id FROM devices WHERE user_id = ?', u.user.id);
  const urlTok = deviceUrlToken(row.id);
  const viaUrl = await app.inject({ method: 'POST', url: `/api/v1/jellyfin/quick-connect?token=${urlTok}`, payload: { code: init.Code }, remoteAddress: '192.168.1.10' });
  assert.equal(viaUrl.statusCode, 403);
  const viaUrlBearer = await approve(urlTok, init.Code);
  assert.equal(viaUrlBearer.statusCode, 403);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  // The service refuses them itself, whatever route calls it.
  const ctx = authenticate(u.token)!;
  for (const bad of [{ ...ctx, viaUrlToken: true }, { ...ctx, deviceRowId: 'apikey:x' }]) {
    assert.throws(() => qcApprove(bad, init.Code, null), (e: any) => e.statusCode === 403);
    assert.throws(() => qcPreview(bad, init.Code, null), (e: any) => e.statusCode === 403);
  }
  // Nobody signed in at all.
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/jellyfin/quick-connect', payload: { code: init.Code } })).statusCode, 401);
});

test('a two-step account can sign in via Quick Connect', async () => {
  const u = await signedIn('qc-2fa');
  db.run("UPDATE users SET totp_enabled = 1 WHERE id = ?", u.user.id);
  const init = await initiate();
  assert.equal((await approve(u.token, init.Code)).statusCode, 200);
  const r = await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().User.Id, toGuid('user', u.user.id));
});

test('preview shows the device and never touches the link-code guess counters', async () => {
  _resetLinks();
  const guesser = await signedIn('qc-previewer');
  const init = await initiate();
  const guesses = wrongCodes(init.Code, 12);
  for (const [i, code] of guesses.entries()) {
    const r = await preview(guesser.token, code, '203.0.113.77');
    assert.equal(r.statusCode, i < 10 ? 404 : 429, `preview ${i + 1}`);
  }
  // The link-code counter of that account and that address is untouched.
  const waiting = requestLinkCode({ deviceId: 'qc-link-tv', deviceName: 'Living room TV', platform: 'androidtv' }, '192.168.1.41');
  const linked = await app.inject({ method: 'POST', url: '/api/v1/auth/link/approve', headers: bearer(guesser.token), payload: { code: waiting.code }, remoteAddress: '203.0.113.77' });
  assert.equal(linked.statusCode, 200, linked.body);
  assert.equal(pollLinkCode(waiting.pollToken).status, 'linked');

  const viewer = await signedIn('qc-viewer');
  const p = await preview(viewer.token, init.Code, '192.168.1.40');
  assert.equal(p.statusCode, 200, p.body);
  const body = p.json();
  assert.equal(body.deviceName, 'TV (Jellyfin for Android TV)');
  assert.equal(body.appName, 'Jellyfin for Android TV');
  assert.equal(body.homeNetwork, true);
  assert.equal(body.sameNetwork, true);
  assert.match(body.requestedAt, /Z$/);
  const away = (await preview(viewer.token, init.Code, '198.51.100.3')).json();
  assert.equal(away.sameNetwork, false);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
  const net = await initiate('203.0.113.200');
  assert.equal((await preview(viewer.token, net.Code, '192.168.1.40')).json().homeNetwork, false);
});

test('an approved request cannot be approved again', async () => {
  const a = await signedIn('qc-first');
  const b = await signedIn('qc-second');
  const init = await initiate();
  assert.equal((await approve(a.token, init.Code)).statusCode, 200);
  assert.equal((await approve(b.token, init.Code)).statusCode, 404);
  assert.equal((await preview(b.token, init.Code)).statusCode, 404);
  const r = await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret });
  assert.equal(r.json().User.Id, toGuid('user', a.user.id));
});

test('pending codes are unique', async (t) => {
  const first = await initiate();
  const draws = [Number(first.Code), Number(first.Code), 123457];
  t.mock.method(crypto, 'randomInt', () => draws.shift() ?? 654321);
  const second = await initiate('192.168.1.41');
  assert.notEqual(second.Code, first.Code);
  assert.equal(second.Code, '123457');
});

test('codes keep leading zeros', async (t) => {
  t.mock.method(crypto, 'randomInt', () => 42);
  assert.equal((await initiate()).Code, '000042');
});

test('pending requests are capped per address', async () => {
  for (let i = 0; i < 5; i++) await initiate('203.0.113.90');
  assert.equal((await jf('POST', '/QuickConnect/Initiate', {}, ATV_HEADERS, '203.0.113.90')).statusCode, 429);
  assert.equal((await jf('POST', '/QuickConnect/Initiate', {}, ATV_HEADERS, '203.0.113.91')).statusCode, 200);
});

test('link codes switched off: Enabled false, Initiate and approve 403', async () => {
  const u = await signedIn('qc-off');
  const enabled = await jf('GET', '/QuickConnect/Enabled');
  assert.equal(enabled.statusCode, 200);
  assert.equal(enabled.json(), true);
  const init = await initiate();
  updateBranding({ features: { linkCodes: false } } as any);
  assert.equal((await jf('GET', '/QuickConnect/Enabled')).json(), false);
  assert.equal((await jf('POST', '/QuickConnect/Initiate', {})).statusCode, 403);
  assert.equal((await approve(u.token, init.Code)).statusCode, 403);
  assert.equal((await preview(u.token, init.Code)).statusCode, 403);
});

test('Link codes off: polling and redeeming an already-approved code are refused', async () => {
  const { Secret, Code } = await initiate();
  assert.equal((await approve((await signedIn('qc-off-approved')).token, Code)).statusCode, 200);
  updateBranding({ features: { linkCodes: false } } as any);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${Secret}`)).statusCode, 403);
  assert.equal((await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret })).statusCode, 403);
});

test('Authorize: the caller approves as themself; another userId is 403', async () => {
  const u = await signedIn('qc-authorize');
  const other = await signedIn('qc-authorize-other');
  const tvHeaders = { 'x-emby-token': u.token };
  const init = await initiate();
  const wrongUser = await jf('POST', `/QuickConnect/Authorize?code=${init.Code}&userId=${toGuid('user', other.user.id)}`, {}, tvHeaders);
  assert.equal(wrongUser.statusCode, 403);
  const r = await jf('POST', `/QuickConnect/Authorize?code=${init.Code}&userId=${toGuid('user', u.user.id)}`, {}, tvHeaders);
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json(), true);
  const auth = (await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: init.Secret })).json();
  assert.equal(auth.User.Id, toGuid('user', u.user.id));
  // Without userId, the caller.
  const second = await initiate();
  assert.equal((await jf('POST', `/QuickConnect/Authorize?code=${second.Code}`, {}, tvHeaders)).statusCode, 200);
});

test('Authorize with the token in the query is refused', async () => {
  const u = await signedIn('qc-query');
  const init = await initiate();
  const r = await jf('POST', `/QuickConnect/Authorize?code=${init.Code}&ApiKey=${u.token}`, {}, {});
  assert.equal(r.statusCode, 403);
  assert.equal((await jf('GET', `/QuickConnect/Connect?secret=${init.Secret}`)).json().Authenticated, false);
});

test('an approval ends with the sessions of its account: password change, reset, set-password link, disable, delete', async () => {
  const redeem = async (secret: string) => (await jf('POST', '/Users/AuthenticateWithQuickConnect', { Secret: secret })).statusCode;
  const approved = async (token: string, ip: string) => {
    const init = await initiate(ip);
    assert.equal((await approve(token, init.Code)).statusCode, 200);
    return init.Secret as string;
  };
  const bystander = await signedIn('qc-bystander');
  const kept = await approved(bystander.token, '192.168.1.60');
  const ends: [string, (id: string) => Promise<unknown>][] = [
    ['own password change', (id) => updateMe(id, { password: 'new-pass-1', currentPassword: 'pass1234' })],
    ['admin reset', (id) => updateUser(id, { password: 'new-pass-1' }, admin.id)],
    ['set-password link', (id) => usePasswordLink(createPasswordLink(id, 'test', admin.id).token, { password: 'new-pass-1', deviceId: 'd', deviceName: 'D', platform: 'web' } as never)],
    ['disabled, then enabled', async (id) => {
      await updateUser(id, { disabled: true }, admin.id);
      await updateUser(id, { disabled: false }, admin.id);
    }],
    ['deleted', async (id) => deleteUser(id, admin.id)],
  ];
  for (const [i, [name, end]] of ends.entries()) {
    const owner = await signedIn(`qc-ends-${i}`);
    const profile = await createProfile(owner.user, owner.user.id, { displayName: 'Kid' });
    const profileTok = issueToken(profile.id, { deviceId: `qc-ends-kid-${i}`, deviceName: 'Tablet', platform: 'ios' }).token;
    const secrets = [await approved(owner.token, `192.168.1.${70 + i}`), await approved(profileTok, `192.168.1.${70 + i}`)];
    await end(owner.user.id);
    assert.deepEqual([await redeem(secrets[0]), await redeem(secrets[1])], [404, 404], name);
  }
  assert.equal(await redeem(kept), 200, "someone else's approval is not touched");
});
