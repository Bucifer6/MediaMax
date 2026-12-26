import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
process.env.MEDIAMAX_DATA ??= os.tmpdir() + '/mediamax-plg-' + process.pid;
const { extractTarGz } = await import('../src/util/tar.ts');
const { compareVersions } = await import('../src/services/plugins.ts');

/** Build a tar archive in memory (ustar headers) — enough to test the extractor. */
function tarOf(entries: { name: string; data?: string; type?: string }[]): Buffer {
  const blocks: Buffer[] = [];
  for (const e of entries) {
    const data = Buffer.from(e.data ?? '');
    const h = Buffer.alloc(512);
    h.write(e.name, 0, 100);
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(e.type ?? '0', 156);
    h.write('ustar\0' + '00', 257);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

test('tar extraction writes files and refuses path traversal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-tar-'));
  const files = extractTarGz(tarOf([{ name: 'plugin.json', data: '{}' }, { name: 'ui/', type: '5' }, { name: 'ui/index.html', data: '<p>hi</p>' }, { name: 'evil-link', type: '2' }]), dir);
  assert.deepEqual(files.sort(), ['plugin.json', 'ui/index.html']);
  assert.equal(fs.readFileSync(path.join(dir, 'ui/index.html'), 'utf8'), '<p>hi</p>');
  assert.throws(() => extractTarGz(tarOf([{ name: '../../escape.txt', data: 'x' }]), dir), /Unsafe path/);
  assert.throws(() => extractTarGz(tarOf([{ name: '/etc/passwd-x', data: 'x' }]), dir), /Unsafe path/);
  assert.ok(!fs.existsSync(path.join(dir, '..', '..', 'escape.txt')));
  // A bad upload is the uploader's mistake (400), not a server error.
  for (const bad of [Buffer.from('not an archive'), tarOf([{ name: '../x', data: 'x' }])]) {
    assert.throws(() => extractTarGz(bad, dir), (e: { statusCode?: number }) => e.statusCode === 400);
  }
});

test('version comparison', () => {
  assert.ok(compareVersions('1.10.0', '1.9.3') > 0);
  assert.ok(compareVersions('0.1.0', '0.1.0') === 0);
  assert.ok(compareVersions('2.0.0-beta', '2.0.1') < 0);
});

test('uninstall refuses ids that are not plugin ids (nothing outside the plugins folder is deleted)', async () => {
  const { uninstall, pluginsDir } = await import('../src/services/plugins.ts');
  const victim = path.join(pluginsDir(), '..', 'not-a-plugin');
  fs.mkdirSync(victim, { recursive: true });
  const actor = { id: 'u1', displayName: 'Admin' } as any;
  await assert.rejects(() => uninstall('../not-a-plugin', actor), /not installed/);
  await assert.rejects(() => uninstall('..', actor), /not installed/);
  assert.ok(fs.existsSync(victim));
  assert.ok(fs.existsSync(pluginsDir()));
});

test('plugin admin pages and handlers accept the scoped page token for their own plugin', async t => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken, createApiKey, deleteApiKey } = await import('../src/services/auth.ts');
  const { pluginsDir, loadAll } = await import('../src/services/plugins.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const admin = await createUser({ username: 'plugin-editor', password: 'password123', isAdmin: true });
  const device = issueToken(admin.id, { deviceId: 'plugin-device' });
  const key = createApiKey(admin.id, 'plugin-integration');
  const ids = ['example.first', 'example.second'];
  for (const id of ids) {
    const dir = path.join(pluginsDir(), id);
    fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1', main: 'index.cjs', adminPage: 'ui/index.html', capabilities: ['routes', 'adminPage'] }));
    fs.writeFileSync(path.join(dir, 'index.cjs'), "exports.activate = ctx => ctx.http.route('POST', '/check', () => ({ ok: true }), { auth: 'admin' });");
    fs.writeFileSync(path.join(dir, 'ui/index.html'), 'Plugin page');
  }
  await loadAll();
  const session = { authorization: 'Bearer ' + device.token };
  for (const id of ids) {
    const res = await app.inject({ method: 'POST', url: '/api/v1/admin/plugins/' + id + '/enable', headers: session });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().status, 'active');
  }
  for (const headers of [session, { 'x-api-key': key.key }]) {
    const list = await app.inject({ url: '/api/v1/admin/plugins', headers });
    const page = list.json().find((p: { manifest: { id: string } }) => p.manifest.id === ids[0]).adminPageUrl;
    const query = new URL(page, 'http://localhost').search;
    const route = '/api/v1/plugins/' + ids[0] + '/check';
    assert.equal((await app.inject({ url: page })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: route + query })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/plugins/' + ids[1] + '/check' + query })).statusCode, 401);
    assert.equal((await app.inject({ url: '/api/v1/admin/plugins' + query })).statusCode, 401);
    const media = (await app.inject({ url: '/api/v1/auth/url-token', headers })).json().token;
    assert.equal((await app.inject({ method: 'POST', url: route, headers: { authorization: 'Bearer ' + media } })).statusCode, 403);
    if ('x-api-key' in headers) {
      deleteApiKey(admin.id, key.id, true);
      assert.equal((await app.inject({ url: page })).statusCode, 401);
    }
  }
});

test('plugin route parameters arrive decoded once: a literal % is a value, not a server error', async t => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { pluginsDir, loadAll } = await import('../src/services/plugins.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const admin = await createUser({ username: 'plugin-echo', password: 'password123', isAdmin: true });
  const session = { authorization: 'Bearer ' + issueToken(admin.id, { deviceId: 'plugin-echo-device' }).token };
  const id = 'example.echo';
  const dir = path.join(pluginsDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1', main: 'index.cjs', capabilities: ['routes'] }));
  fs.writeFileSync(path.join(dir, 'index.cjs'), "exports.activate = ctx => ctx.http.route('GET', '/echo/:v', (r) => ({ v: r.params.v }), { auth: 'user' });");
  await loadAll();
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/admin/plugins/${id}/enable`, headers: session })).statusCode, 200);
  const echo = (v: string) => app.inject({ url: `/api/v1/plugins/${id}/echo/${v}`, headers: session });
  assert.deepEqual((await echo('a%25')).json(), { v: 'a%' });
  assert.deepEqual((await echo('%2541')).json(), { v: '%41' });
  assert.deepEqual((await echo('caf%C3%A9')).json(), { v: 'café' });
});

test('plugin routes see an administrator behind a media token as an ordinary user', async t => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const { pluginsDir, loadAll } = await import('../src/services/plugins.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const admin = await createUser({ username: 'plugin-acting', password: 'password123', isAdmin: true });
  const session = { authorization: 'Bearer ' + issueToken(admin.id, { deviceId: 'plugin-acting-device' }).token };
  const id = 'example.acting';
  const dir = path.join(pluginsDir(), id);
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'ui/index.html'), 'Plugin page');
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1', main: 'index.cjs', adminPage: 'ui/index.html', capabilities: ['routes', 'adminPage'] }));
  fs.writeFileSync(path.join(dir, 'index.cjs'), `exports.activate = ctx => {
    for (const auth of ['user', 'public', 'admin']) ctx.http.route('GET', '/' + auth, (r) => (r.user ? r.user.username + ' ' + r.user.isAdmin : 'nobody'), { auth });
  };`);
  await loadAll();
  assert.equal((await app.inject({ method: 'POST', url: `/api/v1/admin/plugins/${id}/enable`, headers: session })).statusCode, 200);
  const get = (route: string, headers = {}) => app.inject({ url: `/api/v1/plugins/${id}/${route}`, headers });
  const media = (await app.inject({ url: '/api/v1/auth/url-token', headers: session })).json().token;
  for (const route of ['user', 'public', 'admin']) assert.equal((await get(route, session)).body, 'plugin-acting true', route);
  assert.equal((await get('public')).body, 'nobody');
  assert.equal((await get(`user?token=${media}`)).body, 'plugin-acting false');
  assert.equal((await get(`public?token=${media}`)).body, 'plugin-acting false');
  assert.equal((await get(`admin?token=${media}`)).statusCode, 403);
  // The page token of the plugin's own admin page keeps its administrator.
  const list = await app.inject({ url: '/api/v1/admin/plugins', headers: session });
  const page = new URL(list.json().find((p: { manifest: { id: string } }) => p.manifest.id === id).adminPageUrl, 'http://localhost').search;
  for (const route of ['user', 'admin']) assert.equal((await get(route + page)).body, 'plugin-acting true', route);
});

test('uninstalling a plugin keeps the stored data of a plugin whose id differs only where the first has "_"', async () => {
  const { uninstall, pluginsDir } = await import('../src/services/plugins.ts');
  const { getKv, setKv } = await import('../src/services/settings.ts');
  const actor = { id: 'u1', displayName: 'Admin' } as any;
  for (const id of ['my_tool', 'my-tool']) {
    fs.mkdirSync(path.join(pluginsDir(), id), { recursive: true });
    setKv(`plugin:${id}`, { enabled: false, source: 'local', repository: null, installedAt: '', settings: {} });
    setKv(`pluginkv:${id}:token`, `${id}-secret`);
  }
  await uninstall('my_tool', actor);
  assert.equal(getKv('pluginkv:my_tool:token', null), null);
  assert.equal(getKv('plugin:my_tool', null), null);
  assert.equal(getKv('pluginkv:my-tool:token', null), 'my-tool-secret');
  assert.ok(getKv('plugin:my-tool', null));
});

test('a plugin whose activate() timed out registers nothing afterwards (no listeners or sources from a failed plugin)', async (t) => {
  const { pluginsDir, loadAll, setEnabled } = await import('../src/services/plugins.ts');
  const { bus } = await import('../src/services/events.ts');
  const { hasSourcePlugins } = await import('../src/services/sources.ts');
  const id = 'example.slow';
  const dir = path.join(pluginsDir(), id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id, name: id, version: '1', main: 'index.cjs' }));
  // Starts, then waits (a slow network call) until the test lets it go on, and only then registers.
  fs.writeFileSync(path.join(dir, 'index.cjs'), [
    'exports.activate = async (ctx) => {',
    '  globalThis.__slowStarted = true;',
    '  await new Promise((r) => { globalThis.__slowRelease = r; });',
    "  ctx.events.on('test.late', () => { globalThis.__lateCalls = (globalThis.__lateCalls || 0) + 1; });",
    "  ctx.sources.registerStreamProvider({ id: 'late', name: 'Late', streams: async () => [] });",
    '};',
  ].join('\n'));
  await loadAll();
  const g = globalThis as any;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const enabling = setEnabled(id, true, { id: 'u1', displayName: 'Admin' } as any, () => 'page');
  while (!g.__slowStarted) await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(15000);
  const info = await enabling;
  t.mock.timers.reset();
  assert.equal(info.status, 'error');
  assert.match(info.error ?? '', /timed out/);
  g.__slowRelease();
  await new Promise((r) => setImmediate(r));
  bus.emit('test.late', {});
  assert.equal(g.__lateCalls ?? 0, 0, 'the late listener is not called');
  assert.equal(hasSourcePlugins(), false, 'the late source is not registered');
});
