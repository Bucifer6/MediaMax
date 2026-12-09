// Findings of the security review after 1.0.0: media-URL tokens and admin keys stay inside their limits, PINs end with
// a password reset, link codes are previewed, and untrusted input can't inflate, mislead FFmpeg or stall the parser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { consumeDeviceTicket, authenticate, deviceUrlToken, createUser, issueToken, createApiKey, updateMe, requestLinkCode, _resetLinks } = await import('../src/services/auth.ts');
const { isPlainMedia } = await import('../src/util/sniff.ts');
const { soapArg } = await import('../src/services/dlna.ts');
const { xmlTag } = await import('../src/services/renderers/xml.ts');

const app = await buildApp();
after(() => app.close());

const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
async function urlTokenFor(session: string): Promise<string> {
  const r = await app.inject({ method: 'GET', url: '/api/v1/auth/url-token', headers: bearer(session) });
  assert.equal(r.statusCode, 200);
  return r.json().token as string;
}

test('an admin media-URL token cannot run admin actions or renew itself', async () => {
  const admin = await createUser({ username: 'rv-url-admin', displayName: 'Admin', password: 'password123', isAdmin: true });
  const { token } = issueToken(admin.id, { deviceId: 'rv-url-dev', deviceName: 'Browser', platform: 'web' });
  const urlToken = await urlTokenFor(token);

  const ctx = authenticate(token)!;
  const earlier = deviceUrlToken(ctx.deviceRowId, Date.now() - 60_000);
  assert.equal(authenticate(earlier)?.token, earlier, 'child media URLs retain their original expiry');
  const issued = await app.inject({ method: 'POST', url: '/api/v1/auth/ws-ticket', headers: bearer(token) });
  assert.equal(issued.statusCode, 200);
  const { ticket } = issued.json();
  assert.equal(consumeDeviceTicket(ticket, 'backup:test'), null);
  assert.equal(consumeDeviceTicket(ticket, 'ws')?.user.id, admin.id);
  assert.equal(consumeDeviceTicket(ticket, 'ws'), null);
  const backup = await app.inject({ method: 'POST', url: '/api/v1/admin/backups', headers: bearer(urlToken) });
  assert.equal(backup.statusCode, 403, 'URL token must not create a backup');
  const list = await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: bearer(urlToken) });
  assert.equal(list.statusCode, 403, 'URL token must not read admin pages');
  const settings = await app.inject({ method: 'PUT', url: '/api/v1/settings', headers: bearer(urlToken), payload: { serverName: 'x' } });
  assert.equal(settings.statusCode, 403, 'URL token must not change settings');
  const renew = await app.inject({ method: 'GET', url: '/api/v1/auth/url-token', headers: bearer(urlToken) });
  assert.equal(renew.statusCode, 403, 'URL token must not mint a fresh one');

  // A media link must not grant backup access, even when the archive name is known.
  const dl = await app.inject({ method: 'GET', url: '/api/v1/admin/backups/none.tar.gz/download', headers: bearer(urlToken) });
  assert.equal(dl.statusCode, 403);
  // And the session itself keeps every admin right.
  const ok = await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: bearer(token) });
  assert.equal(ok.statusCode, 200);
});

test('an API key media-URL token (mmu_) is a URL token too', async () => {
  const admin = await createUser({ username: 'rv-mmu-admin', displayName: 'Admin', password: 'password123', isAdmin: true });
  const { key } = createApiKey(admin.id, 'automation');
  const r = await app.inject({ method: 'GET', url: '/api/v1/auth/url-token', headers: { 'x-api-key': key } });
  assert.equal(r.statusCode, 200);
  const mmu = r.json().token as string;
  assert.ok(mmu.startsWith('mmu_'));
  const res = await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: bearer(mmu) });
  assert.equal(res.statusCode, 403);
  // The key itself still runs the server.
  const byKey = await app.inject({ method: 'GET', url: '/api/v1/admin/backups', headers: { 'x-api-key': key } });
  assert.equal(byKey.statusCode, 200);
});

test('settings that decide who can sign in need an administrator on a device, not an API key', async () => {
  const admin = await createUser({ username: 'rv-oidc-admin', displayName: 'Admin', password: 'password123', isAdmin: true });
  const { key } = createApiKey(admin.id, 'automation');
  const evil = { oidc: { enabled: true, issuer: 'https://evil.example', clientId: 'x', autoCreateUsers: true, adminGroup: 'pwn' } };
  for (const payload of [evil, { allowPasswordlessProfiles: true }, { signInScreen: { showUsers: true, homeNetworkOnly: false } }]) {
    const r = await app.inject({ method: 'PUT', url: '/api/v1/settings', headers: { 'x-api-key': key }, payload });
    assert.equal(r.statusCode, 403, JSON.stringify(payload));
  }
  // Other settings still work from a key (integrations), and a device session can change SSO.
  const scan = await app.inject({ method: 'PUT', url: '/api/v1/settings', headers: { 'x-api-key': key }, payload: { scanIntervalMinutes: 60 } });
  assert.equal(scan.statusCode, 200);
  const { token } = issueToken(admin.id, { deviceId: 'rv-oidc-dev', deviceName: 'Browser', platform: 'web' });
  const dev = await app.inject({ method: 'PUT', url: '/api/v1/settings', headers: bearer(token), payload: { oidc: { enabled: false }, serverName: '<img src=x onerror=alert(1)>' } });
  assert.equal(dev.statusCode, 200);
  // Text an admin typed comes back as JSON data, never as an HTML page (CodeQL js/reflected-xss).
  assert.match(String(dev.headers['content-type']), /^application\/json/);
  assert.equal(dev.json().serverName, '<img src=x onerror=alert(1)>');
  const read = await app.inject({ method: 'GET', url: '/api/v1/settings', headers: bearer(token) });
  assert.match(String(read.headers['content-type']), /^application\/json/);
  assert.equal(read.json().serverName, '<img src=x onerror=alert(1)>');
});

test('a password change or reset removes the PIN; showing a user on the sign-in screen is a credential change', async () => {
  const u = await createUser({ username: 'rv-pin-user', displayName: 'User', password: 'password123', pin: '1234' });
  const pinOf = () => db.get<{ pin_hash: string | null }>('SELECT pin_hash FROM users WHERE id = ?', u.id)!.pin_hash;
  assert.ok(pinOf());
  await updateMe(u.id, { currentPassword: 'password123', password: 'password456' });
  assert.equal(pinOf(), null, 'a PIN planted from a stolen session must not outlive the password change');

  await updateMe(u.id, { currentPassword: 'password456', password: 'password789', pin: '5678' });
  assert.ok(pinOf(), 'a PIN set together with the new password is kept');

  const admin = await createUser({ username: 'rv-pin-admin', displayName: 'Admin', password: 'password123', isAdmin: true });
  const { token } = issueToken(admin.id, { deviceId: 'rv-pin-dev', deviceName: 'Browser', platform: 'web' });
  const reset = await app.inject({ method: 'PATCH', url: `/api/v1/users/${u.id}`, headers: bearer(token), payload: { password: 'reset-password-1' } });
  assert.equal(reset.statusCode, 200);
  assert.equal(pinOf(), null, 'an admin password reset removes the PIN');

  const { key } = createApiKey(admin.id, 'automation');
  const show = await app.inject({ method: 'PATCH', url: `/api/v1/users/${u.id}`, headers: { 'x-api-key': key }, payload: { showOnSignIn: true } });
  assert.equal(show.statusCode, 403);
});

test('a link code is previewed (device, network) before it is approved', async () => {
  _resetLinks();
  const u = await createUser({ username: 'rv-link-user', displayName: 'User', password: 'password123' });
  const { token } = issueToken(u.id, { deviceId: 'rv-link-dev', deviceName: 'Phone', platform: 'ios' });
  const { code } = requestLinkCode({ deviceId: 'tv-1', deviceName: 'Living room TV', platform: 'androidtv' }, '203.0.113.9');

  const anon = await app.inject({ method: 'GET', url: `/api/v1/auth/link/preview?code=${code}` });
  assert.equal(anon.statusCode, 401);
  const r = await app.inject({ method: 'GET', url: `/api/v1/auth/link/preview?code=${code}`, headers: bearer(token) });
  assert.equal(r.statusCode, 200);
  const p = r.json();
  assert.equal(p.deviceName, 'Living room TV');
  assert.equal(p.platform, 'androidtv');
  assert.equal(p.homeNetwork, false);
  assert.equal(p.sameNetwork, false);
  // Previewing approves nothing.
  const again = await app.inject({ method: 'GET', url: `/api/v1/auth/link/preview?code=${code}`, headers: bearer(token) });
  assert.equal(again.statusCode, 200);
  const bad = await app.inject({ method: 'GET', url: '/api/v1/auth/link/preview?code=ZZZZ', headers: bearer(token) });
  assert.equal(bad.statusCode, 404);
});

test('isPlainMedia: an ID3 tag must be followed by audio, and SDP / IMF descriptions are refused', () => {
  const id3 = (body: Buffer, pad = 0) => Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 0]), Buffer.alloc(pad), body]);
  const frame = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(400).fill(0x11)]);
  assert.equal(isPlainMedia(id3(frame)), true, 'MP3 with an ID3 tag');
  assert.equal(isPlainMedia(id3(frame, 32)), true, 'MP3 with zero padding after the tag');
  assert.equal(isPlainMedia(id3(Buffer.concat([Buffer.from('fLaC'), Buffer.alloc(64)]))), true, 'FLAC with an ID3 tag');
  const sdp = Buffer.from('v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=x\r\nc=IN IP4 239.0.0.1\r\nm=audio 5004 RTP/AVP 0\r\n');
  assert.equal(isPlainMedia(id3(sdp)), false, 'an ID3 tag in front of SDP');
  assert.equal(isPlainMedia(Buffer.concat([frame, sdp])), false, 'SDP anywhere in the probe window');
  assert.equal(isPlainMedia(id3(Buffer.from('<?xml version="1.0"?><CompositionPlaylist>'))), false);
});

test('SOAP and device-description tag readers stay linear on unclosed tags', () => {
  const body = '<ObjectID>'.repeat(200_000);
  const t = Date.now();
  assert.equal(soapArg(body, 'ObjectID'), '');
  assert.equal(xmlTag(body, 'ObjectID'), null);
  assert.ok(Date.now() - t < 1000, `took ${Date.now() - t} ms`);
  assert.equal(soapArg('<u:Browse xmlns:u="x"><ObjectID>64$1</ObjectID><BrowseFlag>BrowseMetadata</BrowseFlag></u:Browse>', 'BrowseFlag'), 'BrowseMetadata');
  assert.equal(soapArg('<s:ObjectID>abc</s:ObjectID>', 'ObjectID'), 'abc');
  assert.equal(xmlTag('<a:Foo x="1">bar</a:Foo>', 'Foo'), 'bar');
  assert.equal(xmlTag('<Foo/>', 'Foo'), '');
});

test('profile editing checks the credential before changing a profile or accepting an avatar', async () => {
  const user = await createUser({ username: 'profile-editor', displayName: 'Original', password: 'password123' });
  const { token } = issueToken(user.id, { deviceId: 'editing' });
  const key = createApiKey(user.id, 'integration').key;
  const keyUrl = await app.inject({ url: '/api/v1/auth/url-token', headers: { 'x-api-key': key } });
  for (const media of [await urlTokenFor(token), keyUrl.json().token]) {
    const headers = bearer(media);
    const patch = await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers, payload: { displayName: 'Changed' } });
    assert.equal(patch.statusCode, 403);
    for (const url of ['/api/v1/auth/me/avatar', '/api/v1/profiles/' + user.id + '/avatar']) {
      for (const method of ['POST', 'DELETE'] as const) assert.equal((await app.inject({ method, url, headers })).statusCode, 403);
    }
  }
  const me = await app.inject({ url: '/api/v1/auth/me', headers: bearer(token) });
  assert.equal(me.json().displayName, 'Original');
  for (const headers of [bearer(token), { 'x-api-key': key }]) {
    assert.equal((await app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers, payload: { displayName: 'Edited' } })).statusCode, 200);
  }
});
