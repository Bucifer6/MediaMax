/** Jellyfin apps: serving Jellyfin's website at /jellyfin/web with its own config, cache rules and CSP. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const webDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jfweb-vibe-'));
fs.writeFileSync(path.join(webDir, 'index.html'), '<html>VIBE</html>');
process.env.MEDIAMAX_WEB_DIR = webDir;
process.env.MEDIAMAX_RATE_LIMIT = '5';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { jellyfinWebRoot, createJellyfinWeb, _setJellyfinWeb } = await import('../src/services/jellyfin/webArchive.ts');
const { jellyfinWebCsp, jellyfinWebConfig } = await import('../src/routes/jellyfin/web.ts');

const app = await buildApp();
after(() => {
  _setJellyfinWeb(null);
  return app.close();
});

const admin = await createUser({ username: 'jfw-admin', password: 'pass1234', isAdmin: true });
const user = await createUser({ username: 'jfw-user', password: 'pass1234' });
const tok = issueToken(user.id, { deviceId: 'd1', deviceName: 't', platform: 'other' }).token;

const get = (url: string, extra: Record<string, unknown> = {}) => app.inject({ url, remoteAddress: '127.0.0.1', ...extra });

test('off: everything under /jellyfin is 404', async () => {
  for (const u of ['/jellyfin', '/jellyfin/', '/jellyfin/web', '/jellyfin/web/', '/jellyfin/web/index.html']) assert.equal((await get(u)).statusCode, 404, u);
  setJellyfinEnabled(true, admin);
});

test('redirects to web/ in any case (Review Focus 3)', async () => {
  const loc = async (u: string) => {
    const r = await get(u);
    assert.equal(r.statusCode, 302, u);
    return r.headers.location;
  };
  assert.equal(await loc('/jellyfin'), 'jellyfin/web/');
  assert.equal(await loc('/jellyfin/'), 'web/');
  assert.equal(await loc('/jellyfin/web'), 'web/');
  assert.equal(await loc('/Jellyfin/Web'), 'web/');
});

test('not ready: a setup page that reloads itself; assets 503', async () => {
  const r = await get('/jellyfin/web/');
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /still being set up/);
  assert.match(r.body, /http-equiv="refresh"/);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.match(String(r.headers['content-security-policy']), /frame-src 'none'/);
  const a = await get('/jellyfin/web/main.jellyfin.bundle.js');
  assert.equal(a.statusCode, 503);
  assert.equal(a.headers['retry-after'], '30');
  assert.match(String(a.headers['content-security-policy']), /frame-src 'none'/);
});

// A tiny fake website (our own files, not Jellyfin's).
test('install a fake website', () => {
  const dir = path.join(jellyfinWebRoot(), '12.4.0');
  fs.mkdirSync(dir, { recursive: true });
  const files: Record<string, string> = {
    'index.html': '<html>FAKE</html>',
    'main.jellyfin.bundle.js': 'x',
    '1234.0123456789abcdef0123.chunk.js': 'y',
    'a..b.js': 'z',
    'config.json': '{"themes":[{"id":"dark","name":"Dark"}],"plugins":["syncPlay/plugin"]}',
    '.complete': '{"source":"download"}',
  };
  for (const [n, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, n), c);
  _setJellyfinWeb(createJellyfinWeb());
});

test('ready: files, cache rules, CSP, query strings ignored (Review Focus 3)', async () => {
  const idx = await get('/jellyfin/Web/index.html', { headers: { host: 'vibe.lan:8484' } });
  assert.equal(idx.statusCode, 200);
  assert.equal(idx.headers['cache-control'], 'no-cache');
  assert.equal(idx.headers['content-security-policy'], jellyfinWebCsp('vibe.lan:8484'));
  assert.match(jellyfinWebCsp('vibe.lan:8484'), /connect-src 'self' ws:\/\/vibe\.lan:8484 wss:\/\/vibe\.lan:8484;/);
  assert.match(jellyfinWebCsp('vibe.lan:8484'), /script-src 'self' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(jellyfinWebCsp('bad host!'), /ws:\/\//);
  const main = await get('/jellyfin/web/main.jellyfin.bundle.js?d66e3c06?deferred=true&ts=1');
  assert.equal(main.statusCode, 200);
  assert.equal(main.headers['cache-control'], 'no-cache');
  assert.equal((await get('/jellyfin/web/1234.0123456789abcdef0123.chunk.js')).headers['cache-control'], 'public, max-age=31536000, immutable');
  assert.equal((await get('/jellyfin/web/nope.js')).statusCode, 404);
  assert.match(String((await get('/jellyfin/web/nope.js')).headers['content-security-policy']), /frame-src 'none'/);
});

test('config.json: this server only, safe plugins, shipped themes', async () => {
  const c = (await get('/jellyfin/web/config.json')).json();
  assert.deepEqual(c.servers, []);
  assert.equal(c.multiserver, false);
  assert.deepEqual(c.themes, [{ id: 'dark', name: 'Dark' }]);
  assert.equal(c.menuLinks[0].url, '../../'); // relative: survives a reverse-proxy path prefix
  for (const p of ['syncPlay/plugin', 'chromecastPlayer/plugin', 'sessionPlayer/plugin', 'youtubePlayer/plugin', 'pdfPlayer/plugin']) assert.ok(!c.plugins.includes(p), p);
  assert.ok(c.plugins.includes('htmlVideoPlayer/plugin'));
  assert.deepEqual(jellyfinWebConfig(null).themes, []);
});

test('traversal is 404', async () => {
  for (const u of ['/jellyfin/web/..%2f..%2fetc%2fpasswd', '/jellyfin/web/%2e%2e/index.html', '/jellyfin/web/a%5cb', '/jellyfin/web/a%00b', '/jellyfin/web/x%3a%3aDATA']) assert.equal((await get(u)).statusCode, 404, u);
  assert.equal((await get('/jellyfin/web/a..b.js')).statusCode, 200);
});

test('ConfigurationPages goes to the API router', async () => {
  assert.equal((await get('/jellyfin/web/ConfigurationPages?enableInMainMenu=true')).statusCode, 401);
  const r = await get('/jellyfin/web/configurationpages', { headers: { 'x-emby-token': tok } });
  assert.deepEqual(r.json(), []);
  assert.equal((await get('/jellyfin/web/ConfigurationPage', { headers: { 'x-emby-token': tok } })).statusCode, 404);
});

test("Vibe's own web app still serves /; a cold load from the LAN isn't rate-limited", async () => {
  assert.match((await app.inject({ url: '/', remoteAddress: '192.168.1.9' })).body, /VIBE/); // first: the limit is 5 per minute
  for (let i = 0; i < 12; i++) assert.equal((await app.inject({ url: '/jellyfin/web/index.html', remoteAddress: '192.168.1.9' })).statusCode, 200);
});
