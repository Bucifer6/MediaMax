/** Jellyfin apps: the admin API (website download state, retry, offline copy, signed-in Jellyfin devices). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Readable } from 'node:stream';

const { createUser, issueToken, createApiKey } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createJellyfinWeb, _setJellyfinWeb, offlineCopyPath } = await import('../src/services/jellyfin/webArchive.ts');
const { setJellyfinEnabled, jellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
await import('../src/routes/jellyfin/users.ts');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfadmin-'));
const src = path.join(work, 'src', 'jellyfin', 'jellyfin-web');
fs.mkdirSync(src, { recursive: true });
fs.writeFileSync(path.join(src, 'index.html'), '<html></html>');
fs.writeFileSync(path.join(src, 'main.jellyfin.bundle.js'), 'console.log(1)');
const tgzPath = path.join(work, 'jf.tgz');
execFileSync('tar', ['-czf', tgzPath, '-C', path.join(work, 'src'), 'jellyfin/jellyfin-web']);
const tgz = fs.readFileSync(tgzPath);
const sha = crypto.createHash('sha512').update(tgz).digest('hex');
const URL_ = 'https://example.invalid/jf.tgz';

const fetchServing = (calls: { n: number }, gate?: Promise<void>) =>
  (async () => {
    calls.n++;
    if (gate) await gate;
    return new Response(new Uint8Array(tgz), { status: 200, headers: { 'content-length': String(tgz.length) } });
  }) as unknown as typeof fetch;
let seq = 0;
/** The data folder of the latest `fresh()` runtime; the offline copy is read from `<dataDir>/jellyfin_12.4.tar.gz`. */
let dataDir = '';
const offlineFile = () => path.join(dataDir, 'jellyfin_12.4.tar.gz');
test('the offline copy lives at <data>/jellyfin_12.4.tar.gz', () => assert.equal(offlineCopyPath('/srv/vibe'), path.join('/srv/vibe', 'jellyfin_12.4.tar.gz')));
function fresh(calls = { n: 0 }, gate?: Promise<void>) {
  dataDir = path.join(work, `d${seq++}`);
  const rt = createJellyfinWeb({ dataDir, fetchImpl: fetchServing(calls, gate), url: URL_, sha512: sha });
  _setJellyfinWeb(rt);
  return rt;
}
const placeOffline = () => {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.copyFileSync(tgzPath, offlineFile());
};
const waitFor = async (pred: () => Promise<boolean> | boolean) => {
  for (let i = 0; i < 250; i++) {
    if (await pred()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail('waitFor timed out');
};

const app = await buildApp();
after(() => {
  _setJellyfinWeb(null);
  fs.rmSync(work, { recursive: true, force: true });
  return app.close();
});
const admin = await createUser({ username: 'jfa-admin', password: 'pass1234', isAdmin: true });
const viewer = await createUser({ username: 'jfa-viewer', password: 'pass1234' });
const dev = (id: string, uid: string) => issueToken(uid, { deviceId: id, deviceName: 'test', platform: 'web' }).token;
const adminTok = dev('jfa-a', admin.id);
const viewerTok = dev('jfa-v', viewer.id);
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const state = async () => (await app.inject({ url: '/api/v1/admin/jellyfin', headers: bearer(adminTok) })).json();
const put = (payload: unknown) => app.inject({ method: 'PUT', url: '/api/v1/admin/jellyfin', headers: bearer(adminTok), payload: payload as object });
const auth = (t: string) => (t.startsWith('mmk_') ? { 'x-api-key': t } : bearer(t));
const post = (url: string, payload?: unknown, tok = adminTok) => app.inject({ method: 'POST', url, headers: auth(tok), payload: payload as object });
const fromFile = (body?: unknown, tok = adminTok) => post('/api/v1/admin/jellyfin/web/from-file', body, tok);
function upload(body: Buffer, tok = adminTok) {
  const b = '----jfa' + crypto.randomBytes(6).toString('hex');
  const payload = Buffer.concat([
    Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="x.tgz"\r\nContent-Type: application/gzip\r\n\r\n`),
    body,
    Buffer.from(`\r\n--${b}--\r\n`),
  ]);
  return app.inject({ method: 'POST', url: '/api/v1/admin/jellyfin/web/upload', headers: { ...auth(tok), 'content-type': `multipart/form-data; boundary=${b}` }, payload });
}
const activity = () => db.all('SELECT * FROM activity').map((r: any) => ({ message: r.message, userId: r.user_id }));

before(() => setJellyfinEnabled(false, admin));

test('state: off, idle, address and website URL', async () => {
  fresh();
  const s = await state();
  assert.equal(s.enabled, false);
  assert.equal(s.webUrl, s.address + '/web/');
  assert.equal(s.web.state, 'idle');
  assert.equal(s.web.version, '12.4.0');
  assert.equal(s.offlinePath, offlineFile());
  for (const k of ['enabled', 'address', 'webUrl', 'web', 'offlinePath']) assert.ok(k in s, k);
});

test('turning on starts the download once; off and on again does not download again', async () => {
  const calls = { n: 0 };
  fresh(calls);
  const on = (await put({ enabled: true })).json();
  assert.ok(['downloading', 'ready'].includes(on.web.state));
  await waitFor(async () => (await state()).web.state === 'ready');
  await put({ enabled: false });
  await put({ enabled: true });
  assert.equal(calls.n, 1);
  assert.ok(activity().some((a) => a.message === 'Jellyfin apps turned on'));
});

test('setJellyfinEnabled alone never downloads', async () => {
  const calls = { n: 0 };
  fresh(calls);
  setJellyfinEnabled(false, admin);
  setJellyfinEnabled(true, admin);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.n, 0);
  assert.ok(jellyfinEnabled());
});

test('retry, upload and from-file need an admin on a device; API keys and normal users get 403', async () => {
  fresh();
  const key = createApiKey(admin.id, 'k').key;
  for (const url of ['/api/v1/admin/jellyfin/web/download', '/api/v1/admin/jellyfin/web/from-file']) {
    assert.equal((await post(url, { path: tgzPath }, viewerTok)).statusCode, 403, url + ' viewer');
    assert.equal((await post(url, { path: tgzPath }, key)).statusCode, 403, url + ' key');
  }
  assert.equal((await upload(tgz, viewerTok)).statusCode, 403);
  assert.equal((await upload(tgz, key)).statusCode, 403);
  assert.equal((await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(viewerTok) })).statusCode, 403);
});

test('retry route downloads', async () => {
  const calls = { n: 0 };
  fresh(calls);
  const r = await post('/api/v1/admin/jellyfin/web/download');
  assert.equal(r.statusCode, 200);
  await waitFor(async () => (await state()).web.state === 'ready');
  assert.equal(calls.n, 1);
});

test('upload: a non-archive is refused with a message naming the file; the install stays', async () => {
  fresh();
  assert.equal((await upload(tgz)).statusCode, 200);
  assert.equal((await state()).web.source, 'upload');
  assert.ok(activity().some((a) => a.message === 'Jellyfin website installed from an uploaded copy' && a.userId === admin.id));
  const r = await upload(Buffer.from('hello'));
  assert.equal(r.statusCode, 400);
  assert.match(r.json().message, /jellyfin_12\.4\.tar\.gz/);
  assert.equal((await state()).web.state, 'ready');
});

test('from-file: a missing copy is 400 and names the folder; a path in the body is ignored', async () => {
  fresh();
  const r = await fromFile();
  assert.equal(r.statusCode, 400);
  assert.equal(r.json().message, `Put jellyfin_12.4.tar.gz in ${dataDir} first`);
  // The body is never read: a real archive elsewhere on the server is not used.
  const r2 = await fromFile({ path: tgzPath });
  assert.equal(r2.statusCode, 400);
  assert.ok(r2.json().message.includes(dataDir));
  assert.equal((await state()).web.state, 'idle');
});

test('from-file: a symlink or a folder in place of the copy is 400', async () => {
  fresh();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.symlinkSync(tgzPath, offlineFile());
  assert.equal((await fromFile()).statusCode, 400);
  fs.rmSync(offlineFile());
  fs.mkdirSync(offlineFile());
  assert.equal((await fromFile()).statusCode, 400);
  assert.equal((await state()).web.state, 'idle');
});

test('from-file: the copy in the data folder installs and is logged', async () => {
  fresh();
  placeOffline();
  assert.equal((await fromFile({ path: '/etc/passwd' })).statusCode, 200);
  await waitFor(async () => (await state()).web.state === 'ready');
  assert.equal((await state()).web.source, 'file');
  await waitFor(() => activity().some((a) => a.message === 'Jellyfin website installed from a copy on the server' && a.userId === admin.id));
});

test('upload or from-file while an install runs gives 409; turning on during an offline install fetches nothing', async () => {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  fresh({ n: 0 }, gate);
  await put({ enabled: false });
  await put({ enabled: true });
  placeOffline();
  assert.equal((await upload(tgz)).statusCode, 409);
  assert.equal((await fromFile()).statusCode, 409);
  open();
  await waitFor(async () => (await state()).web.state === 'ready');

  const calls2 = { n: 0 };
  const rt = fresh(calls2);
  let push!: (b: Buffer | null) => void;
  const slow = new Readable({ read() {} });
  push = (b) => slow.push(b);
  const running = rt.installFrom(slow, 'file').catch(() => {});
  await put({ enabled: false });
  await put({ enabled: true });
  assert.equal(calls2.n, 0);
  push(tgz);
  push(null);
  await running;
});

test('signed-in Jellyfin devices are listed; Vibe devices are not; signing out removes them', async () => {
  const hdr = 'MediaBrowser Client="Jellyfin Android TV", Device="Living room", DeviceId="jfa-1", Version="0.20.2"';
  setJellyfinEnabled(true, admin);
  const signIn = await app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName', headers: { authorization: hdr, 'content-type': 'application/json' }, payload: { Username: 'jfa-viewer', Pw: 'pass1234' } });
  const jfTok = signIn.json().AccessToken;
  await app.inject({ url: '/jellyfin/Users/Me', headers: { authorization: `${hdr}, Token="${jfTok}"` } });
  const list = (await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(adminTok) })).json();
  assert.deepEqual(list.map((d: any) => [d.client, d.deviceName]), [['Jellyfin Android TV', 'Living room (Jellyfin Android TV)']]);
  for (const k of ['id', 'deviceName', 'client', 'platform', 'appVersion', 'userName', 'lastSeenAt']) assert.ok(k in list[0], k);
  await app.inject({ method: 'POST', url: '/jellyfin/Sessions/Logout', headers: { 'x-emby-token': jfTok } });
  assert.deepEqual((await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(adminTok) })).json(), []);
});

test('a long client name is cut to 64 characters', async () => {
  const hdr = `MediaBrowser Client="${'x'.repeat(100)}", Device="TV", DeviceId="jfa-2", Version="1"`;
  const signIn = await app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName', headers: { authorization: hdr, 'content-type': 'application/json' }, payload: { Username: 'jfa-viewer', Pw: 'pass1234' } });
  const jfTok = signIn.json().AccessToken;
  await app.inject({ url: '/jellyfin/Users/Me', headers: { authorization: `${hdr}, Token="${jfTok}"` } });
  const list = (await app.inject({ url: '/api/v1/admin/jellyfin/devices', headers: bearer(adminTok) })).json();
  assert.equal(list[0].client.length, 64);
});
