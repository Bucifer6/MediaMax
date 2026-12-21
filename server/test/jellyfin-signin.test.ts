/** Jellyfin apps: password sign-in, the user DTO, Users/Public, logout. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const { createUser, authenticate, issueToken } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
await import('../src/routes/jellyfin/users.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'jf-admin', password: 'pass1234', isAdmin: true });
const user = await createUser({ username: 'jf-user', password: 'pass1234', showOnSignIn: true });
setJellyfinEnabled(true, admin);

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const HDR = 'MediaBrowser Client="Jellyfin for Android TV", Device="Shield", DeviceId="tv-1", Version="0.20.2"';
const signIn = (Username: string, Pw: string, remoteAddress = '192.168.1.50') =>
  app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName', remoteAddress, headers: { authorization: HDR }, payload: { Username, Pw } });
const emby = (t: string) => ({ 'x-emby-token': t });

test('password sign-in returns a working Vibe device token', async () => {
  const r = await signIn('jf-user', 'pass1234');
  assert.equal(r.statusCode, 200, r.body);
  const b = r.json();
  assert.ok(b.AccessToken);
  assert.match(b.User.Id, /^[0-9a-f]{32}$/);
  assert.equal(b.User.Name, 'jf-user');
  assert.match(b.ServerId, /^[0-9a-f]{32}$/);
  assert.equal(b.SessionInfo.DeviceId, 'tv-1');
  assert.deepEqual(b.SessionInfo.PlayableMediaTypes, ['Video']);
  // SessionInfo.Id is a non-secret id: it must not contain any part of the token.
  assert.match(b.SessionInfo.Id, /^[0-9a-f]{32}$/);
  assert.ok(!b.AccessToken.includes(b.SessionInfo.Id) && !b.SessionInfo.Id.includes(b.AccessToken.slice(0, 8)));
  for (const k of ['IsAdministrator', 'EnableRemoteAccess', 'EnableMediaPlayback', 'AuthenticationProviderId', 'PasswordResetProviderId', 'SyncPlayAccess']) assert.ok(k in b.User.Policy, k);
  assert.equal(b.User.HasPassword, true);
  assert.deepEqual(b.User.Configuration.GroupedFolders, []);
  const dev = db.get('SELECT device_name, platform FROM devices WHERE token_hash = ?', sha256(b.AccessToken));
  assert.equal(dev.platform, 'androidtv');
  assert.match(dev.device_name, /Jellyfin for Android TV/);
  // The token works against an authenticated route.
  assert.equal((await app.inject({ url: '/jellyfin/Users/Me', headers: emby(b.AccessToken) })).statusCode, 200);
});

test('wrong password: 401 and lockout after 5', async () => {
  await createUser({ username: 'jf-lock', password: 'pass1234' });
  for (let i = 0; i < 5; i++) assert.equal((await signIn('jf-lock', 'nope', '10.9.9.9')).statusCode, 401);
  const r = await signIn('jf-lock', 'pass1234', '10.9.9.9');
  assert.equal(r.statusCode, 429, r.body);
});

test('two-step account: correct password still 401 with the Quick Connect message', async () => {
  await createUser({ username: 'jf-2fa', password: 'pass1234' });
  db.run("UPDATE users SET totp_enabled = 1 WHERE username = 'jf-2fa'");
  const r = await signIn('jf-2fa', 'pass1234', '10.8.8.8');
  assert.equal(r.statusCode, 401);
  assert.match(r.json().Message, /Quick Connect/);
});

test('a profile inside an account cannot sign in by name', async () => {
  const owner = await createUser({ username: 'jf-owner', password: 'pass1234' });
  const p = await createProfile(owner, owner.id, { displayName: 'Kid' });
  assert.equal((await signIn(p.username, '', '10.7.7.7')).statusCode, 401);
  assert.equal((await signIn('Kid', '', '10.7.7.7')).statusCode, 401);
});

test('Users/Public is empty from the internet, lists password accounts on the LAN', async () => {
  const net = await app.inject({ url: '/jellyfin/Users/Public', remoteAddress: '203.0.113.7' });
  assert.equal(net.statusCode, 200);
  assert.deepEqual(net.json(), []);
  const lan = await app.inject({ url: '/jellyfin/Users/Public', remoteAddress: '192.168.1.20' });
  assert.equal(lan.statusCode, 200);
  const list = lan.json();
  const me = list.find((u: any) => u.Name === 'jf-user');
  assert.ok(me, lan.body);
  assert.equal(me.HasPassword, true);
  assert.match(me.Id, /^[0-9a-f]{32}$/);
});

test('Users/{id} for another user is 404; Users/Me works; Logout kills the token', async () => {
  const t = (await signIn('jf-user', 'pass1234')).json();
  const h = emby(t.AccessToken);
  const me = await app.inject({ url: '/jellyfin/Users/Me', headers: h });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().Id, t.User.Id);
  assert.equal((await app.inject({ url: `/jellyfin/Users/${t.User.Id}`, headers: h })).statusCode, 200);
  const dashed = t.User.Id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5').toUpperCase();
  assert.equal((await app.inject({ url: `/jellyfin/Users/${dashed}`, headers: h })).statusCode, 200);
  const other = (await signIn('jf-admin', 'pass1234')).json();
  assert.equal((await app.inject({ url: `/jellyfin/Users/${other.User.Id}`, headers: h })).statusCode, 404);
  assert.equal((await app.inject({ url: '/jellyfin/Users/zzz', headers: h })).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Capabilities/Full', headers: h, payload: {} })).statusCode, 204);
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Capabilities', headers: h })).statusCode, 204);
  assert.equal((await app.inject({ url: '/jellyfin/UserImage', headers: h })).statusCode, 404);
  const out = await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Logout', headers: h });
  assert.equal(out.statusCode, 204);
  assert.equal(authenticate(t.AccessToken), null);
  assert.equal((await app.inject({ url: '/jellyfin/Users/Me', headers: h })).statusCode, 401);
});

test('R1: Users/Public needs no token; Logout with a token in the address is refused and the token survives', async () => {
  assert.equal((await app.inject({ url: '/jellyfin/Users/Public', remoteAddress: '203.0.113.9' })).statusCode, 200);
  const t = (await signIn('jf-user', 'pass1234')).json();
  const r = await app.inject({ method: 'POST', url: `/jellyfin/Sessions/Logout?api_key=${t.AccessToken}` });
  assert.equal(r.statusCode, 403);
  assert.ok(authenticate(t.AccessToken));
  assert.equal((await app.inject({ url: '/jellyfin/Users/Me', headers: emby(t.AccessToken) })).statusCode, 200);
});

test('Users/Public emits the username so the tile name signs in, even when the display name differs', async () => {
  await createUser({ username: 'jf-login', displayName: 'Friendly Name', password: 'pass1234', showOnSignIn: true });
  const list = (await app.inject({ url: '/jellyfin/Users/Public', remoteAddress: '192.168.1.20' })).json();
  assert.ok(!list.some((u: any) => u.Name === 'Friendly Name'));
  const tile = list.find((u: any) => u.Name === 'jf-login');
  assert.ok(tile, JSON.stringify(list));
  assert.equal((await signIn(tile.Name, 'pass1234')).statusCode, 200);
});

test('UserDto.Name is the username for accounts, "Owner › Profile" for profiles', async () => {
  const named = await createUser({ username: 'jfs-named', displayName: 'Jane Doe', password: 'pass1234' } as any);
  const kid = await createProfile(named, named.id, { displayName: 'Kid' });
  const me = (t: string) => app.inject({ url: '/jellyfin/Users/Me', headers: emby(t) });
  const auth = (await signIn('jfs-named', 'pass1234')).json();
  assert.equal(auth.User.Name, 'jfs-named');
  assert.equal((await me(auth.AccessToken)).json().Name, 'jfs-named');
  const kidTok = issueToken(kid.id, { deviceId: 'jfs-kid', deviceName: 'TV', platform: 'androidtv' }).token;
  assert.equal((await me(kidTok)).json().Name, 'Jane Doe › Kid');
});
