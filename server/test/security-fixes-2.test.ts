// Follow-up fixes from the December 2026 security review (the lower-severity findings).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const { handleSyncPlay } = await import('../src/services/syncplay.ts');
const { runTool } = await import('../src/services/subtitleProviders/tools.ts');
const { isSystemPath, confinedPath } = await import('../src/util/servablePaths.ts');
const oidc = await import('../src/services/oidc.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
after(() => app.close());
const call = (token: string, method: string, url: string, payload?: unknown) =>
  app.inject({ method: method as never, url: `/api/v1${url}`, headers: token.startsWith('mmk_') ? { 'x-api-key': token } : { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as never } : {}) });

test("an admin's API key can run the server but not change accounts or credentials", async () => {
  const admin = await auth.createUser({ username: 'sf2-admin', password: 'pw-123456', isAdmin: true });
  const victim = await auth.createUser({ username: 'sf2-victim', password: 'pw-123456' });
  const key = auth.createApiKey(admin.id, 'ha').key;
  for (const [method, url, body] of [
    ['PATCH', `/users/${victim.id}`, { password: 'taken-over-1' }],
    ['PATCH', `/users/${admin.id}`, { isAdmin: true, password: 'taken-over-2' }],
    ['POST', '/users', { username: 'sf2-backdoor', password: 'pw-123456', isAdmin: true }],
    ['DELETE', `/users/${victim.id}/2fa`, undefined],
    ['DELETE', `/users/${victim.id}`, undefined],
    ['POST', '/invites', {}],
  ] as const) {
    const r = await call(key, method, url, body);
    assert.equal(r.statusCode, 403, `${method} ${url}: ${r.body}`);
    assert.equal(r.json().error, 'api_key_not_allowed');
  }
  assert.equal((await call(key, 'PATCH', `/users/${victim.id}`, { displayName: 'Vic' })).statusCode, 200, 'other edits still work');
  const device = auth.issueToken(admin.id, { deviceId: 'sf2-a' }).token;
  assert.equal((await call(device, 'PATCH', `/users/${victim.id}`, { password: 'reset-by-admin' })).statusCode, 200);
});

test("an API key can't pair a worker, and pairing one leaves a line in Activity", async () => {
  const admin = await auth.createUser({ username: 'sf2-pairs', displayName: 'Paula', password: 'pw-123456', isAdmin: true });
  const lines = () => db.all<{ user_id: string; message: string; severity: string }>("SELECT * FROM activity WHERE type = 'worker.pair' ORDER BY id DESC");
  const key = auth.createApiKey(admin.id, 'ha').key;
  const refused = await call(key, 'POST', '/admin/workers', { name: 'Shed' });
  assert.equal(refused.statusCode, 403, refused.body);
  assert.equal(refused.json().error, 'api_key_not_allowed');
  assert.deepEqual([(await call(key, 'GET', '/admin/workers')).json(), lines()], [[], []]);

  const device = auth.issueToken(admin.id, { deviceId: 'sf2-p' }).token;
  const paired = await call(device, 'POST', '/admin/workers', { name: 'Shed' });
  assert.equal(paired.statusCode, 200, paired.body);
  const made = paired.json();
  assert.match(made.key, /^vw_/);
  assert.equal(lines().length, 1);
  const [line] = lines();
  assert.deepEqual([line.user_id, line.message, line.severity], [admin.id, 'Paula paired the worker Shed', 'warning']);
  assert.ok(!JSON.stringify(db.all('SELECT * FROM activity')).includes(made.key), 'the key is only in the answer');
  assert.equal((await call(key, 'DELETE', `/admin/workers/${made.worker.id}`)).statusCode, 200, 'the rest an API key can do');
});

test('media URLs carry a signed, expiring token, never the session token, and it cannot change credentials', async () => {
  const u = await auth.createUser({ username: 'sf2-url', password: 'pw-123456' });
  const session = auth.issueToken(u.id, { deviceId: 'sf2-u' }).token;
  const r = await call(session, 'GET', '/auth/url-token');
  assert.equal(r.statusCode, 200);
  const { token, expiresAt } = r.json();
  assert.match(token, /^mmd_/);
  assert.ok(!token.includes(session));
  assert.ok(Date.parse(expiresAt) > Date.now() + 23 * 3600_000);
  assert.equal(auth.authenticate(session)!.token.startsWith('mmd_'), true, 'what the server puts in URLs');
  assert.equal(auth.authenticate(token)?.user.id, u.id, 'it signs media requests in');
  const me = await call(token, 'GET', '/auth/me');
  assert.equal(me.statusCode, 403, 'but it opens media only, never account answers');
  assert.equal(me.json().error, 'url_token_media_only');
  const change = await call(token, 'PATCH', '/auth/me', { password: 'pw-999999', currentPassword: 'pw-123456' });
  assert.equal(change.statusCode, 403, change.body);
  assert.equal((await call(token, 'POST', '/auth/me/2fa/setup')).statusCode, 403);
  // Tampered or expired: refused. Signed out: dead at once.
  assert.equal(auth.authenticate(token.slice(0, -2) + 'xx'), null);
  const did = auth.authenticate(session)!.deviceRowId;
  const stale = auth.deviceUrlToken(did, Date.now() - 25 * 3600_000);
  assert.ok(auth.authenticate(stale), 'past its day, but the device is playing: still valid (long live TV sessions)');
  db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', new Date(Date.now() - 3600_000).toISOString(), did);
  assert.equal(auth.authenticate(stale), null, 'unused for a while: expired');
  assert.equal(auth.authenticate(auth.deviceUrlToken(did, Date.now() - 8 * 24 * 3600_000)), null, 'never beyond a week');
  db.run('DELETE FROM devices WHERE id = ?', did);
  assert.equal(auth.authenticate(token), null);
});

test('watch-together: long room codes, and only a few wrong codes per person', () => {
  const sent: any[] = [];
  const client = { id: 'c1', userId: 'sf2-sync', isAdmin: false, deviceRowId: 'd1', deviceName: 'x', platform: 'web', send: (e: unknown) => sent.push(e) } as any;
  handleSyncPlay(client, { type: 'syncplay.create', itemId: null } as any);
  const room = sent.find((e) => e.type === 'syncplay.state' || e.room)?.room ?? sent.at(-1)?.room;
  assert.ok(room?.code?.length >= 8, JSON.stringify(sent.at(-1)));
  const guesser = { ...client, id: 'c2', userId: 'sf2-guesser', send: (e: unknown) => sent.push(e) };
  for (let i = 0; i < 10; i++) handleSyncPlay(guesser, { type: 'syncplay.join', room: `NOPE${i}` } as any);
  sent.length = 0;
  handleSyncPlay(guesser, { type: 'syncplay.join', room: room.code } as any);
  assert.match(String(sent[0]?.message), /Too many wrong room codes/, 'even the right code waits once the limit is reached');
});

test('subtitle downloads: not for Kids profiles', async () => {
  const owner = await auth.createUser({ username: 'sf2-subs', password: 'pw-123456' });
  const { createProfile } = await import('../src/services/profiles.ts');
  const kid = await createProfile(owner, owner.id, { displayName: 'Kid', isKids: true } as never);
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('sf2-lib', 'Films', 'movies', '[]', 0, '2026-01-01')");
  db.run("INSERT INTO items (id, library_id, type, title, sort_title, added_at, updated_at) VALUES ('sf2-film', 'sf2-lib', 'movie', 'Film', 'film', '2026-01-01', '2026-01-01')");
  db.run("UPDATE items SET content_rating = 'G' WHERE id = 'sf2-film'");
  const tok = auth.issueToken(kid.id, { deviceId: 'sf2-k' }).token;
  const r = await call(tok, 'POST', '/items/sf2-film/subtitles/download', { fileId: '1', language: 'en' });
  assert.equal(r.statusCode, 403, r.body);
});

test('single sign-on into the app: a one-time code bound to the app, never the token in the link', () => {
  assert.throws(() => oidc.exchangeAppCode('made-up', 'verifier'), /expired/);
  assert.throws(() => oidc.exchangeAppCode(undefined, undefined), /required/);
  assert.ok(oidc.isAppRedirect('kinora://oidc') && !oidc.isAppRedirect('https://media.example.com/login'));
});

test('archive tools are stopped once they unpack too much', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf2-tool-'));
  const r = await runTool('sh', ['-c', `head -c 50000000 /dev/zero > "${dir}/big"`], 20000, { dir, maxBytes: 1024 * 1024 });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /too much data/);
  assert.equal((await runTool('sh', ['-c', `echo hi > "${dir}/small"`], 20000, { dir: path.join(dir, 'none'), maxBytes: 1024 })).ok, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a symlink in a library may lead to another drive, not to system or hidden files', () => {
  assert.ok(isSystemPath('/etc/shadow') && isSystemPath('/home/me/.ssh/id_ed25519') && isSystemPath('/proc/self/environ'));
  assert.ok(!isSystemPath('/mnt/disk2/Movies/Film.mkv') && !isSystemPath('/media/usb/a.mkv'));
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'sf2-lib-'));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('sf2-symlib', 'L', 'movies', ?, 0, '2026-01-01')", JSON.stringify([lib]));
  const { forgetServableRoots } = await_servable;
  forgetServableRoots();
  fs.symlinkSync('/etc/hostname', path.join(lib, 'Film.mkv'));
  assert.equal(confinedPath(path.join(lib, 'Film.mkv')), null);
  fs.writeFileSync(path.join(lib, 'Real.mkv'), 'x');
  assert.equal(confinedPath(path.join(lib, 'Real.mkv')), path.join(lib, 'Real.mkv'));
  fs.rmSync(lib, { recursive: true, force: true });
});

test('a data-folder file whose folder name differs only in case is still served (Windows)', { skip: process.platform !== 'win32' }, async () => {
  const { config } = await import('../src/config.ts');
  // Image shard folders come from mixed-case ids: "jQ" and "JQ" are one folder on Windows, named after whichever came first.
  const dir = path.join(config.dataDir, 'artwork', 'import', 'Zq');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'case-test.jpg'), 'x');
  const asStored = path.join(config.dataDir, 'artwork', 'import', 'zQ', 'case-test.jpg');
  assert.equal(confinedPath(asStored), asStored);
  fs.rmSync(dir, { recursive: true, force: true });
});
const await_servable = await import('../src/util/servablePaths.ts');

test('Windows path checks cover dot directories on drives and shares, including mixed separators', () => {
  for (const target of ['C:/Users/example/.ssh/key', 'D:/home/.config/settings', '//files/share/.private/item', 'C:/ProgramData/Example/settings']) {
    assert.equal(isSystemPath(target, 'win32'), true, target);
  }
  assert.equal(isSystemPath('D:/Films/Film.2026/movie.mp4', 'win32'), false);
});

test('Windows library junctions allow ordinary media and refuse hidden account folders', { skip: process.platform !== 'win32' }, t => {
  const root = fs.mkdtempSync(path.join(process.cwd(), 'junction-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const library = path.join(root, 'library');
  fs.mkdirSync(library);
  for (const [linkName, targetName, allowed] of [
    ['album', 'ordinary music', true], ['account', '.ssh', false], ['settings', '.config', false],
  ] as const) {
    const target = path.join(root, targetName);
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'sample.txt'), 'fixture');
    fs.symlinkSync(target, path.join(library, linkName), 'junction');
    const linkedFile = path.join(library, linkName, 'sample.txt');
    assert.equal(confinedPath(linkedFile, [library]), allowed ? linkedFile : null);
  }
});

test('a file reached through a differently spelled root is served; links to the server data stay refused', { skip: process.platform === 'win32' }, async t => {
  const { config } = await import('../src/config.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sf2-root-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // A library configured through a link (as Windows spells a folder under a short name): the same file, not a link.
  fs.mkdirSync(path.join(root, 'media'));
  fs.writeFileSync(path.join(root, 'media', 'Film.mkv'), 'x');
  fs.symlinkSync(path.join(root, 'media'), path.join(root, 'alias'));
  assert.equal(confinedPath(path.join(root, 'alias', 'Film.mkv'), [path.join(root, 'alias')]), path.join(root, 'alias', 'Film.mkv'));
  // A link inside a library, and one inside the data folder itself, that both lead to the database are still refused.
  const db = path.join(config.dataDir, 'vibe.db');
  fs.symlinkSync(db, path.join(root, 'media', 'Database.mkv'));
  assert.equal(confinedPath(path.join(root, 'media', 'Database.mkv'), [path.join(root, 'media')]), null);
  const inData = path.join(config.dataDir, 'sf2-link.jpg');
  fs.symlinkSync(db, inData);
  t.after(() => fs.rmSync(inData, { force: true }));
  assert.equal(confinedPath(inData), null);
});
