// The four security items the 2026-12-12 audits left to the owner: first-run setup by a re-pointed name (DNS
// rebinding), a first password planted on an account that has none, masked secrets kept for a new address, and the
// installer's IPv6 network (scripts/test-install.sh).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const setupCode = await import('../src/services/setupCode.ts');
const { endpointOf, keptSecret } = await import('../src/util/secrets.ts');
const { getSettings, updateSettings, SECRET_MASK } = await import('../src/services/settings.ts');
const { mergeAgents } = await import('../src/services/notify/kinds.ts');
const { normaliseHaSettings, DEFAULT_HA_SETTINGS } = await import('../src/services/smarthome/homeassistant.ts');
const { buildApp } = await import('../src/app.ts');
const app = await buildApp();
after(() => app.close());

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const setup = (host: string, body: Record<string, unknown>, remoteAddress = '127.0.0.1') =>
  app.inject({ method: 'POST', url: '/api/v1/setup', headers: { host }, remoteAddress, payload: { serverName: 'Followups', username: 'owner', password: 'owner-pass-1', ...body } });
const info = (host: string, remoteAddress = '127.0.0.1') => app.inject({ method: 'GET', url: '/api/v1/system/info', headers: { host }, remoteAddress }).then((r) => r.json());

/* ------------------------------ first-run setup ------------------------------ */

test('setup by the server\'s own address on the home network needs no code; any other name needs the one in the log', async () => {
  assert.equal(auth.userCount(), 0);
  // The person at the server: its address, a home-network name, localhost.
  for (const host of ['192.168.1.20:8484', 'nas.local', 'localhost:8484', '[fd00::5]:8484']) assert.equal((await info(host)).setupCodeRequired, undefined, host);
  // A name an attacker re-pointed at the server (DNS rebinding), a reverse proxy's domain, or the internet.
  assert.equal((await info('media.attacker.example')).setupCodeRequired, true);
  assert.equal((await info('192.168.1.20:8484', '203.0.113.9')).setupCodeRequired, true);

  const code = setupCode.announceSetupCode();
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(fs.readFileSync(setupCode.setupCodeFile(), 'utf8').trim(), code);
  if (process.platform !== 'win32') assert.equal(fs.statSync(setupCode.setupCodeFile()).mode & 0o777, 0o600);

  const missing = await setup('media.attacker.example', {});
  assert.equal(missing.statusCode, 403, missing.body);
  assert.equal(missing.json().error, 'setup_code_required');
  const wrong = await setup('media.attacker.example', { setupCode: 'AAAA-AAAA' });
  assert.equal(wrong.statusCode, 403);
  assert.equal(wrong.json().error, 'setup_code_invalid');
  assert.equal(auth.userCount(), 0);

  // Five wrong codes lock that address out (others can still try).
  for (let i = 0; i < 5; i++) await setup('media.example.org', { setupCode: 'BBBB-BBBB' }, '198.51.100.7');
  const locked = await setup('media.example.org', { setupCode: code }, '198.51.100.7');
  assert.equal(locked.statusCode, 429, locked.body);

  // The right code, typed loosely (lower case, no dash), sets the server up and is then gone.
  const ok = await setup('media.attacker.example', { setupCode: ` ${code.replace('-', '').toLowerCase()} ` });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.ok(ok.json().token);
  assert.equal(fs.existsSync(setupCode.setupCodeFile()), false);
  assert.equal((await setup('192.168.1.20:8484', {})).statusCode, 403);
  assert.equal((await info('media.attacker.example')).setupCodeRequired, undefined);
});

test('setup opened by the server\'s address on the home network still works without a code', async () => {
  db.run('DELETE FROM users');
  setupCode.announceSetupCode();
  const ok = await setup('192.168.1.20:8484', { username: 'lan-owner' });
  assert.equal(ok.statusCode, 200, ok.body);
  // Cross-site pages never could, code or not.
  db.run('DELETE FROM users');
  const code = setupCode.announceSetupCode();
  const cross = await app.inject({ method: 'POST', url: '/api/v1/setup', headers: { host: '192.168.1.20:8484', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }, payload: { serverName: 'x', username: 'x-owner', password: 'owner-pass-1', setupCode: code } });
  assert.equal(cross.statusCode, 403);
  assert.equal(auth.userCount(), 0);
  assert.equal((await setup('localhost', { username: 'final-owner' })).statusCode, 200);
});

/* ------------------------- accounts without a password ------------------------- */

const patchMe = (token: string, payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: '/api/v1/auth/me', headers: bearer(token), payload });
const sessionOf = (userId: string, deviceId: string, signedInWith?: auth.SignInMethod) =>
  auth.issueToken(userId, { deviceId }, undefined, signedInWith ? { signedInWith } : {}).token;

test('a single sign-on account gets a first password or PIN only after signing in with single sign-on on that device', async (t) => {
  const u = await auth.createUser({ username: 'sso-only' });
  db.run('UPDATE users SET oidc_sub = ? WHERE id = ?', 'https://idp.example|sso-only', u.id);

  // A stolen session (or one approved from another device, or a profile switch) has no recent sign-in.
  const stolen = sessionOf(u.id, 'stolen-dev');
  for (const body of [{ password: 'planted-pass-1' }, { pin: '1234' }]) {
    const r = await patchMe(stolen, body);
    assert.equal(r.statusCode, 403, r.body);
    assert.equal(r.json().error, 'fresh_sign_in_required');
    assert.match(r.json().message, /single sign-on/);
  }
  // A PIN or password-free sign-in doesn't prove the owner of an SSO account.
  assert.equal((await patchMe(sessionOf(u.id, 'pin-dev', 'pin'), { pin: '1234' })).statusCode, 403);
  // Nor does a device approved with a link code from a freshly signed-in one.
  const fresh = sessionOf(u.id, 'owner-dev', 'sso');
  const link = auth.requestLinkCode({ deviceId: 'tv-dev', deviceName: 'TV' });
  auth.approveLinkCode(auth.authenticate(fresh)!, link.code);
  const tv = auth.pollLinkCode(link.pollToken);
  assert.ok(tv.status === 'linked' && tv.token);
  assert.equal((await patchMe(tv.token!, { password: 'planted-pass-1' })).statusCode, 403);

  // The owner, just signed in with single sign-on on this device: allowed, for 10 minutes.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const late = sessionOf(u.id, 'late-dev', 'sso');
  t.mock.timers.tick(11 * 60_000);
  assert.equal((await patchMe(late, { pin: '1234' })).statusCode, 403);
  t.mock.timers.reset();
  const r = await patchMe(fresh, { password: 'owners-pass-1' });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(auth.getUser(u.id).hasPassword, true);

  // Now it has a password: the current one, or a fresh single sign-on (to replace a password nobody remembers).
  const other = sessionOf(u.id, 'other-dev');
  assert.equal((await patchMe(other, { password: 'another-pass-1' })).statusCode, 403);
  assert.equal((await patchMe(other, { password: 'another-pass-1', currentPassword: 'owners-pass-1' })).statusCode, 200);
  const again = sessionOf(u.id, 'again-dev', 'sso');
  assert.equal((await patchMe(again, { password: 'replaced-pass-1' })).statusCode, 200);
});

test('a passwordless home profile gets a PIN or password only right after signing in on that device', async () => {
  const prev = getSettings().allowPasswordlessProfiles;
  updateSettings({ allowPasswordlessProfiles: true });
  try {
    const u = await auth.createUser({ username: 'den-tv' });
    assert.equal((await patchMe(sessionOf(u.id, 'den-stolen'), { pin: '4321' })).json().error, 'fresh_sign_in_required');
    // A real sign-in (here, passwordless from the home network) marks the session.
    const signedIn = await auth.login('den-tv', '', { deviceId: 'den-dev' }, '192.168.1.40');
    const r = await patchMe(signedIn.token, { pin: '4321' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(auth.getUser(u.id).hasPin, true);
  } finally {
    updateSettings({ allowPasswordlessProfiles: prev });
  }
});

test('two-step sign-in on an account without a password needs a recent sign-in too', async () => {
  const u = await auth.createUser({ username: 'sso-2fa' });
  db.run('UPDATE users SET oidc_sub = ? WHERE id = ?', 'https://idp.example|sso-2fa', u.id);
  const { totp } = await import('../src/util/totp.ts');
  const stolen = sessionOf(u.id, 'sso-2fa-stolen');
  const { secret } = (await app.inject({ method: 'POST', url: '/api/v1/auth/me/2fa/setup', headers: bearer(stolen) })).json();
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/me/2fa/enable', headers: bearer(stolen), payload: { code: totp(secret) } });
  assert.equal(r.statusCode, 403, r.body);
  assert.equal(r.json().error, 'fresh_sign_in_required');
  const fresh = sessionOf(u.id, 'sso-2fa-fresh', 'sso');
  const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/me/2fa/enable', headers: bearer(fresh), payload: { code: totp(secret) } });
  assert.equal(ok.statusCode, 200, ok.body);
});

/* --------------------- masked secrets and a changed address --------------------- */

test('a masked secret is kept only for the same scheme, host and port', () => {
  assert.equal(endpointOf('https://Radarr.lan:7878/api/'), 'https://radarr.lan:7878');
  assert.equal(endpointOf('radarr.lan:7878'), 'tcp://radarr.lan:7878');
  assert.equal(keptSecret('k', 'http://radarr.lan:7878/v3', 'http://radarr.lan:7878'), 'k');
  for (const moved of ['http://evil.example:7878', 'https://radarr.lan:7878', 'http://radarr.lan:7879']) {
    assert.throws(() => keptSecret('k', moved, 'http://radarr.lan:7878', 'API key'), (e: any) => e.statusCode === 400 && e.code === 'secret_required' && /API key/.test(e.message));
  }
  // Nothing stored: nothing to leak.
  assert.equal(keptSecret('', 'http://evil.example', 'http://radarr.lan'), '');
});

test('*arr, single sign-on and notification agents ask for the secret again when their address changes', () => {
  updateSettings({ arr: [{ id: 'r1', kind: 'radarr', name: 'Radarr', url: 'http://radarr.lan:7878', apiKey: 'real-radarr-key' }] as never });
  const arr = (url: string) => updateSettings({ arr: [{ id: 'r1', kind: 'radarr', name: 'Radarr', url, apiKey: SECRET_MASK }] as never });
  assert.throws(() => arr('http://collector.example:7878'), (e: any) => e.code === 'secret_required');
  assert.equal(getSettings().arr[0].apiKey, 'real-radarr-key');
  arr('http://radarr.lan:7878/');
  assert.equal(getSettings().arr[0].apiKey, 'real-radarr-key');

  const oidc = getSettings().oidc;
  updateSettings({ oidc: { ...oidc, issuer: 'https://idp.example', clientId: 'vibe', clientSecret: 'real-client-secret' } });
  assert.throws(() => updateSettings({ oidc: { ...getSettings().oidc, issuer: 'https://idp.collector.example', clientSecret: SECRET_MASK } }), (e: any) => e.code === 'secret_required');
  updateSettings({ oidc: { ...getSettings().oidc, issuer: 'https://idp.example/', clientSecret: SECRET_MASK } });
  assert.equal(getSettings().oidc.clientSecret, 'real-client-secret');
  updateSettings({ oidc });

  const prev = [{ id: 'a1', kind: 'ntfy', name: 'ntfy', enabled: true, events: [], config: { server: 'https://ntfy.lan', topic: 'vibe', token: 'real-ntfy-token' } }] as never;
  const next = (server: string) => [{ id: 'a1', kind: 'ntfy', config: { server, topic: 'vibe', token: '••••' } }];
  assert.throws(() => mergeAgents(next('https://ntfy.collector.example'), prev, () => 'x'), (e: any) => e.code === 'secret_required');
  assert.equal(mergeAgents(next('https://ntfy.lan/'), prev, () => 'x')[0].config.token, 'real-ntfy-token');
});

test('Home Assistant\'s broker password is asked for again for a new broker', () => {
  const cur = { mqtt: { ...DEFAULT_HA_SETTINGS.mqtt, brokerUrl: 'mqtt://ha.lan:1883', password: 'real-broker-pass' } };
  assert.throws(() => normaliseHaSettings({ mqtt: { ...cur.mqtt, brokerUrl: 'mqtt://collector.example:1883', password: SECRET_MASK } }, cur), (e: any) => e.code === 'secret_required');
  assert.equal(normaliseHaSettings({ mqtt: { ...cur.mqtt, password: SECRET_MASK } }, cur).mqtt.password, 'real-broker-pass');
});

test('*arr Test, the AI providers and subs.ro do not send a stored key to a new address', async () => {
  const { testConn } = await import('../src/services/arr/client.ts');
  updateSettings({ arr: [{ id: 'r2', kind: 'sonarr', name: 'Sonarr', url: 'http://sonarr.lan:8989', apiKey: 'real-sonarr-key' }] as never });
  assert.throws(() => testConn({ id: 'r2', kind: 'sonarr', url: 'http://collector.example:8989', apiKey: SECRET_MASK } as never), (e: any) => e.code === 'secret_required');
  assert.throws(() => testConn({ id: 'r2', kind: 'sonarr', url: 'http://collector.example:8989' } as never), (e: any) => e.code === 'secret_required');
  assert.equal(testConn({ id: 'r2', kind: 'sonarr', url: 'http://sonarr.lan:8989', apiKey: SECRET_MASK } as never).apiKey, 'real-sonarr-key');

  const ai = getSettings().ai!;
  updateSettings({ ai: { ...ai, llm: { ...ai.llm, url: 'https://llm.lan/v1', apiKey: 'real-llm-key' } } });
  assert.throws(() => updateSettings({ ai: { ...getSettings().ai!, llm: { ...getSettings().ai!.llm, url: 'https://llm.collector.example/v1', apiKey: SECRET_MASK } } }), (e: any) => e.code === 'secret_required');
  updateSettings({ ai: { ...getSettings().ai!, llm: { ...getSettings().ai!.llm, apiKey: SECRET_MASK } } });
  assert.equal(getSettings().ai!.llm.apiKey, 'real-llm-key');

  const subs = getSettings().subtitles!;
  updateSettings({ subtitles: { ...subs, subsRo: { ...subs.subsRo, apiKey: 'real-subsro-key' } } });
  assert.throws(() => updateSettings({ subtitles: { ...getSettings().subtitles!, subsRo: { ...getSettings().subtitles!.subsRo, baseUrl: 'https://subs.collector.example', apiKey: SECRET_MASK } } }), (e: any) => e.code === 'secret_required');
  assert.equal(getSettings().subtitles!.subsRo.apiKey, 'real-subsro-key');
});

test('the Security dashboard keeps the CrowdSec password only for the same Local API', async () => {
  const dash = await import('../src/services/security/dashboard.ts');
  dash.saveSecuritySettings({ crowdsec: { url: 'http://crowdsec:8080', machineId: 'vibe', password: 'real-lapi-pass' } } as never);
  assert.throws(() => dash.saveSecuritySettings({ crowdsec: { url: 'http://collector.example:8080', machineId: 'vibe', password: SECRET_MASK } } as never), (e: any) => e.code === 'secret_required');
  dash.saveSecuritySettings({ crowdsec: { url: 'http://crowdsec:8080/', machineId: 'vibe', password: SECRET_MASK } } as never);
  assert.equal(dash.getSecuritySettings().crowdsec.password, 'real-lapi-pass');
});

test('a secret left out of the save is not kept for a new address either', () => {
  const oidc = getSettings().oidc;
  updateSettings({ oidc: { ...oidc, issuer: 'https://idp.example', clientId: 'vibe', clientSecret: 'real-client-secret' } });
  assert.throws(() => updateSettings({ oidc: { issuer: 'https://idp.collector.example' } as never }), (e: any) => e.code === 'secret_required');
  assert.equal(getSettings().oidc.issuer, 'https://idp.example');
  updateSettings({ oidc: { issuer: 'https://idp.collector.example', clientSecret: 'its-own-secret' } as never });
  updateSettings({ oidc });

  const ai = getSettings().ai!;
  updateSettings({ ai: { ...ai, llm: { ...ai.llm, url: 'https://llm.lan/v1', apiKey: 'real-llm-key' } } });
  assert.throws(() => updateSettings({ ai: { llm: { url: 'https://llm.collector.example/v1' } } as never }), (e: any) => e.code === 'secret_required');
  updateSettings({ aiDj: { tts: { ...getSettings().aiDj.tts, url: 'https://tts.lan', apiKey: 'real-tts-key' } } as never });
  assert.throws(() => updateSettings({ aiDj: { tts: { url: 'https://tts.collector.example' } } as never }), (e: any) => e.code === 'secret_required');
  assert.equal(getSettings().aiDj.tts.apiKey, 'real-tts-key');
  // A save that doesn't touch the address keeps the key, as before.
  updateSettings({ ai: { llm: { model: 'other-model' } } as never });
  assert.equal(getSettings().ai!.llm.apiKey, 'real-llm-key');

  const cur = { mqtt: { ...DEFAULT_HA_SETTINGS.mqtt, brokerUrl: 'mqtt://ha.lan:1883', password: 'real-broker-pass' } };
  assert.throws(() => normaliseHaSettings({ mqtt: { brokerUrl: 'mqtt://collector.example:1883' } } as never, cur), (e: any) => e.code === 'secret_required');
  assert.equal(normaliseHaSettings({ mqtt: { baseTopic: 'vibe' } } as never, cur).mqtt.password, 'real-broker-pass');
});

test('a Live TV source\'s saved password goes only to its own address (save and Test)', async () => {
  const livetv = await import('../src/services/livetv/livetv.ts');
  db.insert('live_sources', { id: 'xt-pass', name: 'Provider', type: 'xtream', url: 'http://provider.example:8080', username: 'me', password: 'real-xtream-pass', enabled: 0, proxy_streams: 1, import_vod: 0, import_series: 0, refresh_hours: 12, created_at: new Date().toISOString() });
  for (const password of [undefined, '••••••••']) {
    assert.throws(() => livetv.updateSource('xt-pass', { url: 'http://collector.example:8080', ...(password ? { password } : {}) } as never), (e: any) => e.code === 'secret_required');
  }
  assert.equal(db.get<{ url: string }>('SELECT url FROM live_sources WHERE id = ?', 'xt-pass')!.url, 'http://provider.example:8080');
  await assert.rejects(livetv.testSource({ sourceId: 'xt-pass', type: 'xtream', url: 'http://collector.example:8080', username: 'me', password: '' } as never), (e: any) => e.code === 'secret_required');
  // A new password with the new address is fine; so is renaming without touching the address.
  livetv.updateSource('xt-pass', { name: 'Renamed', password: '••••••••' } as never);
  assert.equal(db.get<{ password: string }>('SELECT password FROM live_sources WHERE id = ?', 'xt-pass')!.password, 'real-xtream-pass');
});

test('five wrong setup codes lock the address for 15 minutes from the last one', (t) => {
  db.run('DELETE FROM users');
  const code = setupCode.announceSetupCode();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const ip = '198.51.100.99';
  for (let i = 0; i < 4; i++) assert.throws(() => setupCode.checkSetupCode('WRONG-CODE', ip), (e: any) => e.code === 'setup_code_invalid');
  t.mock.timers.tick(14 * 60_000);
  assert.throws(() => setupCode.checkSetupCode('WRONG-CODE', ip), (e: any) => e.code === 'setup_code_invalid');
  t.mock.timers.tick(2 * 60_000);
  assert.throws(() => setupCode.checkSetupCode(code, ip), (e: any) => e.code === 'account_locked');
  t.mock.timers.tick(14 * 60_000);
  setupCode.checkSetupCode(code, ip);
  setupCode.forgetSetupCode();
});
