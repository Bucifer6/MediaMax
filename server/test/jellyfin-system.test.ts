/** Jellyfin apps (stage 2): endpoint info, Vibe's branding and the localisation lists the website asks for. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { updateBranding } = await import('../src/services/branding.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'jfs-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const tok = issueToken(admin.id, { deviceId: 'a1', deviceName: 't', platform: 'web' }).token;
const hdr = () => ({ 'x-emby-token': tok });
const get = (p: string) => app.inject({ url: `/jellyfin${p}`, headers: hdr() });
const pub = (p: string) => app.inject({ url: `/jellyfin${p}` });

test('System/Endpoint follows the caller address', async () => {
  assert.deepEqual((await app.inject({ url: '/jellyfin/System/Endpoint', headers: hdr(), remoteAddress: '192.168.1.5' })).json(), { IsLocal: false, IsInNetwork: true });
  assert.deepEqual((await app.inject({ url: '/jellyfin/System/Endpoint', headers: hdr(), remoteAddress: '8.8.8.8' })).json(), { IsLocal: false, IsInNetwork: false });
  assert.equal((await app.inject({ url: '/jellyfin/System/Endpoint' })).statusCode, 401);
});
test("branding comes from Vibe's; only Vibe asset URLs reach the CSS", async () => {
  assert.deepEqual((await pub('/Branding/Configuration')).json(), { LoginDisclaimer: null, CustomCss: null, SplashscreenEnabled: false });
  assert.equal((await pub('/Branding/Splashscreen')).statusCode, 404);
  updateBranding({ loginMessage: 'Hello **there**', logoWideUrl: '/api/v1/branding/assets/logoWide-1.png', loginBackgroundUrl: '/api/v1/branding/assets/loginBackground-2.jpg' } as any);
  const b = (await pub('/Branding/Configuration')).json();
  assert.equal(b.LoginDisclaimer, 'Hello **there**');
  assert.match(b.CustomCss, /\.pageTitleWithDefaultLogo\{background-image:url\("\/api\/v1\/branding\/assets\/logoWide-1\.png"\)\}/);
  assert.equal(b.SplashscreenEnabled, true);
  const css = await pub('/Branding/Css.css');
  assert.match(String(css.headers['content-type']), /^text\/css/);
  assert.equal(css.headers['cache-control'], 'no-cache');
  assert.equal(css.body, b.CustomCss);
  assert.equal((await pub('/Branding/Splashscreen')).headers.location, '/api/v1/branding/assets/loginBackground-2.jpg');
  updateBranding({ logoWideUrl: 'https://evil.example/x.png");}body{display:none' } as any);
  assert.doesNotMatch((await pub('/Branding/Css')).body, /evil/);
});
test('cultures and countries', async () => {
  const c = (await get('/Localization/Cultures')).json();
  assert.deepEqual(c.find((x: any) => x.TwoLetterISOLanguageName === 'en'), { Name: 'English', DisplayName: 'English', TwoLetterISOLanguageName: 'en', ThreeLetterISOLanguageName: 'eng', ThreeLetterISOLanguageNames: ['eng'] });
  assert.deepEqual(c.find((x: any) => x.TwoLetterISOLanguageName === 'ro').ThreeLetterISOLanguageNames, ['rum', 'ron']);
  assert.ok(c.every((x: any) => /^[a-z]{2}$/.test(x.TwoLetterISOLanguageName)));
  assert.ok((await get('/Localization/Countries')).json().some((x: any) => x.TwoLetterISORegionName === 'GB' && x.ThreeLetterISORegionName === 'GBR'));
  assert.deepEqual((await get('/Localization/Options')).json(), [{ Name: 'English', Value: 'en-US' }]);
  assert.deepEqual((await get('/Localization/ParentalRatings')).json(), []);
});
test('SyncPlay list, forgot password and options answer without errors', async () => {
  assert.deepEqual((await get('/SyncPlay/List')).json(), []);
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword', payload: { EnteredUsername: 'x' } })).json().Action, 'ContactAdmin');
});
test('response shapes (OpenAPI field names)', async () => {
  const has = (x: any, keys: string[]) => { for (const k of keys) assert.ok(k in x, k); };
  has((await get('/System/Endpoint')).json(), ['IsLocal', 'IsInNetwork']);
  has((await pub('/Branding/Configuration')).json(), ['LoginDisclaimer', 'CustomCss', 'SplashscreenEnabled']);
  has((await get('/Localization/Cultures')).json()[0], ['Name', 'DisplayName', 'TwoLetterISOLanguageName', 'ThreeLetterISOLanguageName', 'ThreeLetterISOLanguageNames']);
  has((await get('/Localization/Countries')).json()[0], ['Name', 'DisplayName', 'TwoLetterISORegionName', 'ThreeLetterISORegionName']);
  has((await get('/Localization/Options')).json()[0], ['Name', 'Value']);
  has((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword', payload: { EnteredUsername: 'x' } })).json(), ['Action', 'PinFile', 'PinExpirationDate']);
  has((await app.inject({ method: 'POST', url: '/jellyfin/Users/ForgotPassword/Pin', payload: { Pin: '1' } })).json(), ['Success', 'UsersReset']);
});
test('System/Info has the list the playback settings page loops over', async () => {
  const info = (await get('/System/Info')).json();
  assert.ok(Array.isArray(info.CastReceiverApplications), 'CastReceiverApplications is a list');
  for (const k of ['Version', 'Id', 'ServerName', 'HasPendingRestart']) assert.ok(k in info, k);
});
