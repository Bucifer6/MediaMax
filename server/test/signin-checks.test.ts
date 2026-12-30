// Signing in while something changes (a new password, a new PIN), and that every name is checked in the same way.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const profiles = await import('../src/services/profiles.ts');
const settings = await import('../src/services/settings.ts');
const { keyChecks } = await import('./key-checks.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
after(() => app.close());

const DEV = { deviceId: 'sc-tv', deviceName: 'TV', platform: 'web' as const };
const HOME = '192.168.1.20';
const admin = await auth.createUser({ username: 'sc-admin', password: 'pass1234', isAdmin: true });
settings.updateSettings({ signInScreen: { showUsers: true, homeNetworkOnly: false } } as never);
const checks = await keyChecks();
after(() => checks.end());
afterEach(() => {
  checks.letGo();
  auth._resetSignInLockouts();
});

let n = 0;
/** An account of its own for each test, and how many devices are signed in with it. */
async function account(more: object = {}) {
  const user = await auth.createUser({ username: `sc-user-${++n}`, password: 'old-pass-1', ...more });
  return { user, devices: () => db.get<{ n: number }>('SELECT COUNT(*) n FROM devices WHERE user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', user.id, user.id)!.n };
}
/** Begins `signIn`, whose check of `secret` is over only after `change`. */
async function meanwhile(secret: string, signIn: () => Promise<unknown>, change: () => Promise<unknown>) {
  checks.hold = secret;
  const before = checks.checked.length;
  const signing = signIn().then(() => 'signed in', (e: { code: string }) => e.code);
  while (!checks.checked.slice(before).includes(secret)) await new Promise((r) => setTimeout(r, 5));
  await change();
  checks.letGo();
  return signing;
}

test('a password that is changed while the old one is being checked: nobody is signed in with that, and it is no failed try', async () => {
  for (const change of [(id: string) => auth.updateUser(id, { password: 'new-pass-1' }, admin.id), (id: string) => auth.updateMe(id, { password: 'new-pass-1', currentPassword: 'old-pass-1' })]) {
    const { user, devices } = await account();
    assert.equal(await meanwhile('old-pass-1', () => auth.login(user.username, 'old-pass-1', DEV, HOME), () => change(user.id)), 'invalid_credentials');
    assert.equal(devices(), 0);
    for (let i = 0; i < 4; i++) await assert.rejects(auth.login(user.username, 'wrong', DEV, HOME), (e: { code: string }) => e.code === 'invalid_credentials');
    assert.ok((await auth.login(user.username, 'new-pass-1', DEV, HOME)).token, 'the fifth try still counts');
  }
});

test('two-step sign-in that is turned on while the password is being checked is asked for', async () => {
  const { user, devices } = await account();
  assert.equal(await meanwhile('old-pass-1', () => auth.login(user.username, 'old-pass-1', DEV, HOME), async () => db.run("UPDATE users SET totp_enabled = 1, totp_secret = 'JBSWY3DPEHPK3PXP' WHERE id = ?", user.id)), 'invalid_credentials');
  assert.equal(devices(), 0);
});

test('a PIN that is changed while the old one is being checked: nobody is signed in with that', async () => {
  const { user, devices } = await account({ pin: '1111', showOnSignIn: true });
  assert.equal(await meanwhile('1111', () => auth.profileLogin(user.id, '1111', DEV, HOME), () => auth.updateUser(user.id, { pin: '2222' }, admin.id)), 'pin_invalid');
  assert.equal(devices(), 0);
  assert.ok((await auth.profileLogin(user.id, '2222', DEV, HOME)).token);
});

test('switching to another profile while the account is signed out everywhere, or while that profile gets another PIN: it is not entered', async () => {
  for (const [change, code] of [
    [(id: string) => auth.updateUser(id, { password: 'new-pass-1' }, admin.id), 'unauthorized'],
    [(_: string, profile: string) => auth.updateUser(profile, { pin: '4444' }, admin.id), 'pin_invalid'],
  ] as const) {
    const { user, devices } = await account();
    const gran = await profiles.createProfile(auth.getUser(user.id), user.id, { displayName: `Gran ${n}`, pin: '3333' });
    const ctx = auth.authenticate((await auth.login(user.username, 'old-pass-1', DEV, HOME)).token)!;
    const was = devices();
    assert.equal(await meanwhile('3333', () => profiles.switchProfile(ctx, gran.id, '3333', HOME), () => change(user.id, gran.id)), code);
    assert.equal(devices(), code === 'unauthorized' ? 0 : was);
  }
});

test('each name costs one check, in the order in which they came: with a password, without one, and one that nobody has', async () => {
  const [known, none] = [await account(), await account()];
  db.run('UPDATE users SET password_hash = NULL WHERE id = ?', none.user.id);
  await auth.login('sc-nobody', 'first', DEV, '10.9.9.9').catch(() => {}); // the stand-in hash is made on first use
  checks.checked.length = 0;
  const names = [none.user.username, 'sc-nobody', known.user.username, 'sc-nobody-else', none.user.username];
  const codes = await Promise.all(names.map((name, i) => auth.login(name, `try ${i}`, DEV, '10.9.9.9').catch((e: { code: string }) => e.code)));
  assert.deepEqual([codes, checks.checked], [names.map(() => 'invalid_credentials'), names.map((_, i) => `try ${i}`)]);
});

test('a request whose body arrives after its session has ended does nothing: no API key, no linked device', async () => {
  const { user } = await account();
  const { token } = await auth.login(user.username, 'old-pass-1', DEV, HOME);
  const link = auth.requestLinkCode({ deviceId: 'sc-other', deviceName: 'Other' }, HOME);
  const late = [['/auth/api-keys', { name: 'late' }], ['/auth/link/approve', { code: link.code }]].map(([url, body]) => {
    const payload = new PassThrough();
    const answer = app.inject({ method: 'POST', url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, payload });
    return { answer, send: () => payload.end(JSON.stringify(body)) };
  });
  await new Promise((r) => setTimeout(r, 300)); // both are signed in, and wait for their bodies
  await auth.updateUser(user.id, { password: 'new-pass-1' }, admin.id);
  for (const { send } of late) send();
  assert.deepEqual((await Promise.all(late.map((l) => l.answer))).map((r) => r.statusCode), [401, 401]);
  assert.deepEqual([auth.listApiKeys(user.id).length, auth.pollLinkCode(link.pollToken).status], [0, 'pending']);
});
