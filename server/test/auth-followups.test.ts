/**
 * Review follow-ups: TOTP replay, one PIN lockout for sign-in screen + profile switching, admin user edits validated
 * like creation, IPTV detail fetches only for users who may see the item, preferences size cap, remote-streaming check
 * on DJ transition previews, Subsonic not revealing 2FA on a wrong password, and API keys kept out of media URLs.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const profiles = await import('../src/services/profiles.ts');
const settings = await import('../src/services/settings.ts');
const { totp } = await import('../src/util/totp.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());

const admin = await auth.createUser({ username: 'admin', password: 'pass1234', isAdmin: true });
const adminTok = auth.issueToken(admin.id, { deviceId: 'adm' }).token;
const DEV = { deviceId: 'd1', deviceName: 'Test', platform: 'web' } as const;
const call = (token: string, method: string, url: string, payload?: unknown, extra: Record<string, unknown> = {}) =>
  app.inject({ method: method as any, url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as any } : {}), ...extra });

/**
 * Turn 2FA on; returns the secret, the code that enabled it (its time step is now consumed) and when it was made.
 * Tests replay that exact code and derive later codes from `at`: computing "the current code" again could land in the
 * next 30 s step, which is a fresh, valid code (the test failed whenever a step boundary fell in between).
 */
async function enable2fa(userId: string) {
  const { secret } = auth.totpSetup(userId);
  const at = Date.now();
  const code = totp(secret, at);
  await auth.totpEnable(userId, code, 'pass1234'); // consumes this step
  return { secret, code, at };
}

test('TOTP: a code is accepted once; it and earlier steps are rejected afterwards (login, profile login, disable)', async () => {
  await auth.createUser({ username: 'tina', password: 'pass1234' });
  const id = db.get('SELECT id FROM users WHERE username = ?', 'tina')!.id;
  const { secret, code: now, at } = await enable2fa(id);
  const next = totp(secret, at + 30000);
  // The enabling code can't be replayed to sign in.
  await assert.rejects(auth.login('tina', 'pass1234', DEV, undefined, now), (e: any) => e.code === 'totp_invalid');
  auth._resetSignInLockouts();
  assert.ok((await auth.login('tina', 'pass1234', DEV, undefined, next)).token);
  await assert.rejects(auth.login('tina', 'pass1234', DEV, undefined, next), (e: any) => e.code === 'totp_invalid');
  auth._resetSignInLockouts();
  // Disabling with an already-used code fails too.
  await assert.rejects(auth.totpDisable(id, next), /not valid/);
  assert.equal(auth.getUser(id).totpEnabled, true);
});

test('TOTP: disabling consumes the code', async () => {
  await auth.createUser({ username: 'tom', password: 'pass1234' });
  const id = db.get('SELECT id FROM users WHERE username = ?', 'tom')!.id;
  const { secret, at } = await enable2fa(id);
  const next = totp(secret, at + 30000);
  await auth.totpDisable(id, next);
  assert.equal(auth.getUser(id).totpEnabled, false);
});

test('TOTP: a recovery code turns two-step sign-in off too (the field says "authenticator or recovery code")', async () => {
  await auth.createUser({ username: 'rita', password: 'pass1234' });
  const id = db.get('SELECT id FROM users WHERE username = ?', 'rita')!.id;
  auth._resetSignInLockouts();
  const { secret } = auth.totpSetup(id);
  const { recoveryCodes } = await auth.totpEnable(id, totp(secret), 'pass1234');
  await assert.rejects(auth.totpDisable(id, 'aaaaa-bbbbb'), /not valid/);
  await auth.totpDisable(id, recoveryCodes[0]!);
  assert.equal(auth.getUser(id).totpEnabled, false);
});

test('confirming with the current password or a code: 5 wrong tries lock it (change password or PIN, delete account, turn 2FA off)', async () => {
  auth._resetSignInLockouts();
  const u = await auth.createUser({ username: 'cora', password: 'pass1234' });
  const tok = auth.issueToken(u.id, { deviceId: 'cora-dev' }).token;
  const change = (currentPassword: string) => call(tok, 'PATCH', '/auth/me', { password: 'newpass123', currentPassword });
  // Wrong guesses through every form count together.
  assert.equal((await change('guess-1')).statusCode, 403);
  assert.equal((await call(tok, 'PATCH', '/auth/me', { pin: '1234', currentPassword: 'guess-2' })).statusCode, 403);
  assert.equal((await call(tok, 'POST', '/auth/me/delete', { password: 'guess-3' })).statusCode, 400);
  assert.equal((await change('guess-4')).statusCode, 403);
  assert.equal((await change('guess-5')).statusCode, 403);
  // Now even the right password is refused for a while, with the sign-in lockout's answer.
  const locked = await change('pass1234');
  assert.equal(locked.statusCode, 429);
  assert.equal(locked.json().error, 'account_locked');
  assert.equal((await call(tok, 'POST', '/auth/me/delete', { password: 'pass1234' })).statusCode, 429);
  assert.ok(auth.getUser(u.id), 'not deleted');
  // Two-step codes when turning it off count too.
  auth._resetSignInLockouts();
  const { secret } = auth.totpSetup(u.id);
  await auth.totpEnable(u.id, totp(secret), 'pass1234');
  for (let i = 0; i < 5; i++) assert.equal((await call(tok, 'POST', '/auth/me/2fa/disable', { code: `00000${i}` })).statusCode, 400);
  assert.equal((await call(tok, 'POST', '/auth/me/2fa/disable', { code: totp(secret, Date.now() + 30000) })).statusCode, 429);
  assert.equal(auth.getUser(u.id).totpEnabled, true);
  // A right answer before the limit clears the count.
  auth._resetSignInLockouts();
  assert.equal((await change('guess-1')).statusCode, 403);
  assert.equal((await change('pass1234')).statusCode, 200);
  auth._resetSignInLockouts();
});

test('PIN lockout: sign-in screen and profile switching share one budget; a PIN change clears it', async () => {
  auth._resetSignInLockouts();
  settings.updateSettings({ signInScreen: { showUsers: true, homeNetworkOnly: false } } as any);
  const owner = await auth.createUser({ username: 'pam', password: 'pass1234', pin: '1111', showOnSignIn: true });
  const kid = await profiles.createProfile(owner, owner.id, { displayName: 'Kid' });
  const kidCtx = () => auth.authenticate(auth.issueToken(kid.id, { deviceId: 'kid-dev' }).token)!;
  for (let i = 0; i < 3; i++) await assert.rejects(auth.profileLogin(owner.id, '9999', DEV, '127.0.0.1'), /Incorrect PIN/);
  for (let i = 0; i < 2; i++) await assert.rejects(profiles.switchProfile(kidCtx(), owner.id, '9999', '127.0.0.1'), (e: any) => e.code === 'pin_invalid');
  // 5 wrong PINs in total: both paths are locked now, even with the right PIN.
  await assert.rejects(profiles.switchProfile(kidCtx(), owner.id, '1111', '127.0.0.1'), (e: any) => e.statusCode === 429 && e.code === 'pin_locked');
  await assert.rejects(auth.profileLogin(owner.id, '1111', DEV, '127.0.0.1'), (e: any) => e.statusCode === 429);
  // The owner sets a new PIN: the lockout ends.
  await auth.updateMe(owner.id, { pin: '2222', currentPassword: 'pass1234' });
  assert.ok((await auth.profileLogin(owner.id, '2222', DEV, '127.0.0.1')).token);
  // Admin PIN reset clears it too.
  for (let i = 0; i < 5; i++) await assert.rejects(auth.profileLogin(owner.id, '9999', DEV, '127.0.0.1'));
  await assert.rejects(auth.profileLogin(owner.id, '2222', DEV, '127.0.0.1'), (e: any) => e.statusCode === 429);
  await auth.updateUser(owner.id, { pin: '3333' }, admin.id);
  assert.ok((await auth.profileLogin(owner.id, '3333', DEV, '127.0.0.1')).token);
});

test('admin updateUser: same username/password rules as createUser; admins keep a password', async () => {
  const u = await auth.createUser({ username: 'ursula', password: 'pass1234' });
  let r = await call(adminTok, 'PATCH', `/users/${u.id}`, { password: 'short' });
  assert.equal(r.statusCode, 400, r.body);
  r = await call(adminTok, 'PATCH', `/users/${u.id}`, { username: 'bad/name' });
  assert.equal(r.statusCode, 400, r.body);
  r = await call(adminTok, 'PATCH', `/users/${u.id}`, { username: 'x'.repeat(65) });
  assert.equal(r.statusCode, 400, r.body);
  r = await call(adminTok, 'PATCH', `/users/${admin.id}`, { password: '' });
  assert.equal(r.statusCode, 400, r.body);
  assert.equal(auth.getUser(admin.id).hasPassword, true);
  // Promoting while clearing the password is refused as well.
  r = await call(adminTok, 'PATCH', `/users/${u.id}`, { password: '', isAdmin: true });
  assert.equal(r.statusCode, 400, r.body);
  // Non-admins may still be made passwordless (PIN-only / passwordless sign-in), and valid edits work.
  r = await call(adminTok, 'PATCH', `/users/${u.id}`, { password: '', username: 'ursula.b' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().hasPassword, false);
  assert.equal(r.json().username, 'ursula.b');
});

test('GET /items/:id(/children): no IPTV provider fetch for a user who cannot see the library', async () => {
  let hits = 0;
  const srv = http.createServer((_req, res) => {
    hits++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ info: { plot: 'Fetched' } }));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  after(() => srv.close());
  const now = new Date().toISOString();
  db.insert('live_sources', { id: 'src1', name: 'P', type: 'xtream', url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, username: 'a', password: 'b', created_at: now });
  db.insert('libraries', { id: 'lib-iptv', name: 'IPTV Movies', type: 'iptv-movies', paths: '[]', source_id: 'src1', created_at: now });
  db.insert('libraries', { id: 'lib-other', name: 'Other', type: 'movies', paths: '[]', created_at: now });
  db.insert('items', { id: 'iptv-m1', library_id: 'lib-iptv', type: 'movie', title: 'Film', sort_title: 'film', remote_ref: '42', added_at: now, updated_at: now });
  const outsider = await auth.createUser({ username: 'otto', password: 'pass1234', libraryIds: ['lib-other'] });
  const tok = auth.issueToken(outsider.id, { deviceId: 'o' }).token;
  assert.equal((await call(tok, 'GET', '/items/iptv-m1')).statusCode, 404);
  assert.equal((await call(tok, 'GET', '/items/iptv-m1/children')).statusCode, 404);
  assert.equal(hits, 0, 'no provider request for an item the user cannot see');
  // An administrator still triggers the lazy fetch.
  const r = await call(adminTok, 'GET', '/items/iptv-m1');
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(hits, 1);
});

test('PATCH /auth/me: preferences over 64 KB are refused', async () => {
  const u = await auth.createUser({ username: 'pete', password: 'pass1234' });
  const tok = auth.issueToken(u.id, { deviceId: 'p' }).token;
  let r = await call(tok, 'PATCH', '/auth/me', { preferences: { junk: 'x'.repeat(70 * 1024) } });
  assert.equal(r.statusCode, 400, r.body);
  assert.ok(String(db.get('SELECT preferences FROM users WHERE id = ?', u.id)!.preferences).length < 1024);
  r = await call(tok, 'PATCH', '/auth/me', { preferences: { autoplayNext: false } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().preferences.autoplayNext, false);
  // Bodies far over the cap are cut off before parsing.
  r = await call(tok, 'PATCH', '/auth/me', { preferences: { junk: 'x'.repeat(2 * 1024 * 1024) } });
  assert.equal(r.statusCode, 413);
});

test('DJ transition preview: home-network-only accounts get no rendered audio remotely', async () => {
  const u = await auth.createUser({ username: 'remy', password: 'pass1234', allowRemote: false });
  const tok = auth.issueToken(u.id, { deviceId: 'r' }).token;
  const r = await call(tok, 'GET', '/dj/transition-preview?from=a&to=b', undefined, { remoteAddress: '8.8.8.8' });
  assert.equal(r.statusCode, 403, r.body);
  assert.equal(r.json().error, 'remote_not_allowed');
  // On the home network the request gets past the check (and fails on the unknown tracks instead).
  const local = await call(tok, 'GET', '/dj/transition-preview?from=a&to=b', undefined, { remoteAddress: '192.168.1.5' });
  assert.equal(local.statusCode, 404, local.body);
});

test('Subsonic: a wrong password never reveals that the account uses two-factor', async () => {
  const u = await auth.createUser({ username: 'sid', password: 'pass1234' });
  await enable2fa(u.id);
  const q = (p: string) => app.inject({ method: 'GET', url: `/rest/ping.view?u=sid&p=${p}&v=1.16.1&c=test&f=json` });
  const wrong = (await q('nope1234')).json()['subsonic-response'];
  assert.equal(wrong.status, 'failed');
  assert.equal(wrong.error.message, 'Wrong username or password');
  const right = (await q('pass1234')).json()['subsonic-response'];
  assert.equal(right.status, 'failed');
  assert.match(right.error.message, /two-factor/);
});

test('API keys: media URLs carry a signed, expiring token, never the key itself', async () => {
  const u = await auth.createUser({ username: 'kay', password: 'pass1234' });
  const created = auth.createApiKey(u.id, 'script');
  const ctx = auth.authenticateApiKey(created.key)!;
  assert.ok(ctx.token.startsWith('mmu_'));
  assert.ok(!ctx.token.includes(created.key) && !ctx.token.includes(created.key.slice(4)));
  // The URL token authenticates as the key (e.g. ?token= on HLS / trickplay URLs)...
  assert.equal(auth.authenticate(ctx.token)?.user.id, u.id);
  // ...only for media, in the address or in a header (owner, 2026-12-11)...
  let r = await app.inject({ method: 'GET', url: `/api/v1/auth/me?token=${encodeURIComponent(ctx.token)}` });
  assert.equal(r.json().error, 'url_token_media_only');
  r = await app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${ctx.token}` } });
  assert.equal(r.json().error, 'url_token_media_only');
  // ...and with the key's limits: no credential actions.
  r = await app.inject({ method: 'GET', url: '/api/v1/auth/api-keys', headers: { authorization: `Bearer ${ctx.token}` } });
  assert.equal(r.statusCode, 403);
  // Tampered or expired tokens fail; deleting the key ends its URL tokens at once.
  assert.equal(auth.authenticate(ctx.token.slice(0, -2) + (ctx.token.endsWith('AA') ? 'BB' : 'AA')), null);
  assert.equal(auth.authenticate(auth.apiUrlToken(created.id, Date.now() - auth.API_URL_TOKEN_TTL_MS - 5000)), null);
  auth.deleteApiKey(u.id, created.id, false);
  r = await app.inject({ method: 'GET', url: `/api/v1/auth/me?token=${encodeURIComponent(ctx.token)}` });
  assert.equal(r.statusCode, 401);
});

test('Delete my account: needs the password, removes the account and its profiles, keeps the last admin', async () => {
  const u = await auth.createUser({ username: 'leaver', password: 'pass1234' });
  const tok = auth.issueToken(u.id, DEV).token;
  const kid = await profiles.createProfile(u, u.id, { displayName: 'Kid' });
  // Wrong or missing password: refused, nothing removed.
  assert.equal((await call(tok, 'POST', '/auth/me/delete', { password: 'nope' })).statusCode, 400);
  assert.equal((await call(tok, 'POST', '/auth/me/delete', {})).statusCode, 400);
  assert.ok(db.get('SELECT id FROM users WHERE id = ?', u.id));
  // An API key can't delete the account.
  const key = auth.createApiKey(u.id, 'script').key;
  const viaKey = await app.inject({ method: 'POST', url: '/api/v1/auth/me/delete', headers: { 'x-api-key': key }, payload: { password: 'pass1234' } });
  assert.equal(viaKey.statusCode, 403);
  // The right password deletes the account, its profiles and its sign-ins.
  const res = await call(tok, 'POST', '/auth/me/delete', { password: 'pass1234' });
  assert.equal(res.statusCode, 200, res.body);
  assert.equal(db.get('SELECT id FROM users WHERE id = ?', u.id), undefined);
  assert.equal(db.get('SELECT id FROM users WHERE id = ?', kid.id), undefined);
  assert.equal(auth.authenticate(tok), null);
  // The only administrator can't delete themselves.
  const onlyAdmin = await call(adminTok, 'POST', '/auth/me/delete', { password: 'pass1234' });
  assert.equal(onlyAdmin.statusCode, 400);
  assert.match(JSON.parse(onlyAdmin.body).message ?? onlyAdmin.body, /only administrator/);
});

test('Delete my account: a profile is refused; an account without a password confirms with its username', async () => {
  const owner = await auth.createUser({ username: 'ssouser', password: 'pass1234' });
  const p = await profiles.createProfile(owner, owner.id, { displayName: 'Teen' });
  const ptok = auth.issueToken(p.id, DEV).token;
  assert.equal((await call(ptok, 'POST', '/auth/me/delete', { password: 'pass1234' })).statusCode, 403);
  db.run('UPDATE users SET password_hash = NULL WHERE id = ?', owner.id);
  const otok = auth.issueToken(owner.id, DEV).token;
  assert.equal((await call(otok, 'POST', '/auth/me/delete', { username: 'someone' })).statusCode, 400);
  assert.equal((await call(otok, 'POST', '/auth/me/delete', { username: 'SSOuser' })).statusCode, 200);
  assert.equal(db.get('SELECT id FROM users WHERE id = ?', owner.id), undefined);
});
