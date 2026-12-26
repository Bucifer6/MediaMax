import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const { db } = await import('../src/db.ts');
const { fetchProcessed } = await import('../src/services/subtitleProviders/index.ts');
const { refreshMediaSubs } = await import('../src/services/subtitleProviders/storage.ts');
const { extractSubtitle, extractArgs } = await import('../src/services/subtitles.ts');
const { createZip } = await import('../src/util/zip.ts');

const manifest = (url: string) => `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT10S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="text/vtt"><Representation id="1" bandwidth="1"><BaseURL>${url}</BaseURL></Representation></AdaptationSet></Period></MPD>\n`;

test('a downloaded subtitle that is really a DASH manifest is refused', async () => {
  const provider = { id: 'p', name: 'P', search: async () => [], download: async () => ({ data: createZip([{ name: 'Movie.2010.srt', data: manifest('http://127.0.0.1:9/x') }]), fileName: 'x.zip' }) };
  await assert.rejects(fetchProcessed(provider as never, { id: '1', language: 'en', release: null } as never, { season: null, episode: null, releaseName: null }), /Unsupported subtitle/);
});

test('a sidecar that is a manifest never reaches FFmpeg, and text sidecars are read with their own demuxer', async (t) => {
  const hits: string[] = [];
  const srv = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    res.end('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nINTERNAL\n');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  t.after(() => srv.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr14-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const video = path.join(dir, 'Movie.2010.mkv');
  fs.writeFileSync(video, '');
  fs.writeFileSync(path.join(dir, 'Movie.2010.en.srt'), manifest(`http://127.0.0.1:${(srv.address() as { port: number }).port}/internal`));
  db.run("INSERT INTO libraries (id, name, type, paths, created_at) VALUES ('sr14-lib', 'Films', 'movies', ?, '2026')", JSON.stringify([dir]));
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES ('sr14-item', 'movie', 'M', 'm', '2026', '2026')");
  db.run("INSERT INTO media (id, item_id, path, mtime, subs) VALUES ('sr14-media', 'sr14-item', ?, 1, '[]')", video);
  refreshMediaSubs('sr14-media');
  const subs = JSON.parse(db.get<{ subs: string }>("SELECT subs FROM media WHERE id = 'sr14-media'")!.subs) as { index: number; external?: boolean }[];
  const sidecar = subs.find((s) => s.external);
  assert.ok(sidecar, 'the sidecar is listed');
  await assert.rejects(async () => extractSubtitle('sr14-media', sidecar.index, 'vtt').done, /not a subtitle/);
  assert.deepEqual(hits, []);
  const args = extractArgs('/x/Movie.srt', null, 'vtt', 'subrip', '/tmp/out.vtt');
  assert.deepEqual(args.slice(args.indexOf('-i') - 2, args.indexOf('-i')), ['-f', 'srt']);
});

test('behind a media-URL token an administrator acts as an ordinary user, even where the handler checks admin rights', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const admin = await createUser({ username: 'sr14-admin', password: 'password123', isAdmin: true });
  const other = await createUser({ username: 'sr14-other', password: 'password123' });
  const session = issueToken(admin.id, { deviceId: 'sr14-admin-device', deviceName: 'Browser', platform: 'web' }).token;
  issueToken(other.id, { deviceId: 'sr14-other-device', deviceName: 'Other TV', platform: 'androidtv' });
  const media = (await app.inject({ url: '/api/v1/auth/url-token', headers: bearer(session) })).json().token as string;
  db.run("INSERT INTO items (id, type, title, sort_title, added_at, updated_at) VALUES ('sr14-movie', 'movie', 'M', 'm', '2026', '2026')");
  const collection = { kind: 'collection', title: 'For everyone', filter: { rules: [] } };
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/smart', headers: bearer(media), payload: collection })).statusCode, 403);
  assert.ok([403, 404].includes((await app.inject({ method: 'POST', url: '/api/v1/items/sr14-movie/markers', headers: bearer(media), payload: { type: 'intro', startMs: 0, endMs: 60000 } })).statusCode));
  const devices = await app.inject({ url: '/api/v1/auth/devices?all=true', headers: bearer(media) });
  assert.equal(devices.statusCode, 403, 'a media token never reads the device list');
  assert.ok(!devices.body.includes('Other TV'));
  // The administrator's own session still can.
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/smart', headers: bearer(session), payload: collection })).statusCode, 200);
  assert.ok(((await app.inject({ url: '/api/v1/auth/devices?all=true', headers: bearer(session) })).json() as { deviceName: string }[]).some((d) => d.deviceName === 'Other TV'));
});

test('home-network sign-in refuses rebound names, and a fresh server cannot be claimed by another website', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser } = await import('../src/services/auth.ts');
  const { updateSettings } = await import('../src/services/settings.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const setup = await app.inject({ method: 'POST', url: '/api/v1/setup', headers: { origin: 'http://evil.example', 'sec-fetch-site': 'cross-site' }, payload: { username: 'x', password: 'password123' } });
  assert.equal(setup.statusCode, 403);
  assert.match(setup.body, /other websites/);
  await createUser({ username: 'sr14-kid', displayName: 'Kid', showOnSignIn: true });
  const lan = '192.168.1.50';
  const at = (host: string) => ({ host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' });
  // A page whose name an attacker re-pointed at the server: same origin, from the LAN, but not this server's name.
  const rebound = at('rebind.evil.example:8096');
  assert.deepEqual((await app.inject({ url: '/api/v1/auth/profiles', remoteAddress: lan, headers: rebound })).json(), []);
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: lan, headers: rebound, payload: { username: 'sr14-kid' } })).statusCode, 401);
  // The server's own addresses and home-network names still work, and so does the configured public address.
  for (const host of ['192.168.1.10:8096', 'nas.local:8096', 'media:8096']) {
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: lan, headers: at(host), payload: { username: 'sr14-kid' } })).statusCode, 200, host);
  }
  updateSettings({ publicUrl: 'https://media.example.com' });
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/login', remoteAddress: lan, headers: at('media.example.com'), payload: { username: 'sr14-kid' } })).statusCode, 200);
});

test('a podcast feed keeps only its newest episodes', async () => {
  const { parseFeed, MAX_FEED_EPISODES } = await import('../src/services/podcasts.ts');
  const day = 86400000;
  const items = Array.from({ length: MAX_FEED_EPISODES + 50 }, (_, n) =>
    `<item><guid>g${n}</guid><pubDate>${new Date(Date.UTC(2000, 0, 1) + n * day).toUTCString()}</pubDate><enclosure url="http://a.example/${n}.mp3"/></item>`).join('');
  const feed = parseFeed(`<rss><channel><title>T</title>${items}</channel></rss>`);
  assert.equal(feed.episodes.length, MAX_FEED_EPISODES);
  assert.ok(!feed.episodes.some((e) => e.guid === 'g0'), 'the oldest are dropped');
  assert.ok(feed.episodes.some((e) => e.guid === `g${MAX_FEED_EPISODES + 49}`), 'the newest are kept');
});

test('an import has a read budget across all its requests', async () => {
  const { withReadBudget, importText } = await import('../src/services/import/common.ts');
  assert.equal(await importText(new Response('x'.repeat(1000))), 'x'.repeat(1000));
  await withReadBudget(1500, async () => {
    assert.equal((await importText(new Response('x'.repeat(1000)))).length, 1000);
    await assert.rejects(importText(new Response('x'.repeat(1000))), /more data than an import may read/);
  });
});

test('library links may not lead to macOS system or account folders, or to Windows administrative shares', async () => {
  const { isSystemPath } = await import('../src/util/servablePaths.ts');
  for (const p of ['/private/etc/master.passwd', '/Users/a/Library/Keychains/login.keychain-db', '/System/Library/x', '/Library/Preferences/x']) assert.ok(isSystemPath(p, 'darwin'), p);
  assert.ok(!isSystemPath('/Users/a/Movies/Film.mkv', 'darwin') && !isSystemPath('/Volumes/Media/Film.mkv', 'darwin'));
  for (const p of ['\\\\localhost\\C$\\ProgramData\\Vibe\\vibe.db', '\\\\server\\d$\\x', '\\\\?\\C:\\x', '\\\\.\\PhysicalDrive0']) assert.ok(isSystemPath(p, 'win32'), p);
  assert.ok(!isSystemPath('\\\\nas\\media\\Film.mkv', 'win32') && !isSystemPath('D:\\Films\\Film.mkv', 'win32'));
  assert.ok(!isSystemPath('/private/x', 'linux'), 'other systems are unchanged');
});

test('image addresses are signed: a photo cannot be fetched by computing its id from a guessed path', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { registerImage, imageUrl } = await import('../src/services/images.ts');
  const { stableId } = await import('../src/util/ids.ts');
  const app = await buildApp();
  t.after(() => app.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sr14-photos-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const photo = path.join(dir, 'IMG_0001.jpg');
  fs.writeFileSync(photo, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1), Buffer.from([0xff, 0xd9])]));
  db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('sr14-photos', 'Photos', 'photos', ?, 0, '2026-01-01')", JSON.stringify([dir]));
  const { forgetServableRoots } = await import('../src/util/servablePaths.ts');
  forgetServableRoots();
  const id = registerImage(photo)!;
  assert.equal(id, stableId('img', photo), 'ids are still derived from the path');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await app.inject({ url: `/api/v1/images/${id}` })).statusCode, 404, 'the bare id is refused');
  assert.equal((await app.inject({ url: `/api/v1/images/${id}.${'A'.repeat(22)}` })).statusCode, 404, 'a made-up signature is refused');
  const url = imageUrl(id)!;
  assert.match(url, /^\/api\/v1\/images\/[\w-]{16}\.[\w-]{22}$/);
  assert.equal(imageUrl(id), url, 'the same address every time');
  const ok = await app.inject({ url });
  assert.equal(ok.statusCode, 200);
  assert.equal((await app.inject({ url: `${url}?w=64` })).statusCode, 200, 'resizing still works');
  // Artwork downloaded from the web is public anyway: older clients holding a bare id keep working.
  const cached = path.join(dir, 'remote.jpg');
  fs.copyFileSync(photo, cached);
  db.run("INSERT INTO images (id, source, cached, created_at) VALUES ('sr14-remote', 'https://image.example/p.jpg', ?, '2026')", cached);
  assert.equal((await app.inject({ url: '/api/v1/images/sr14-remote' })).statusCode, 200);
});

test('a PIN can only be set or removed with the current password, and a set-password link clears it', async () => {
  const auth = await import('../src/services/auth.ts');
  const user = await auth.createUser({ username: 'sr14-pin', password: 'password123', showOnSignIn: true });
  await assert.rejects(auth.updateMe(user.id, { pin: '4321' }), /current password/);
  await assert.rejects(auth.updateMe(user.id, { pin: '4321', currentPassword: 'wrong-password' }), /current password/);
  assert.equal((await auth.updateMe(user.id, { pin: '4321', currentPassword: 'password123' })).hasPin, true);
  await assert.rejects(auth.updateMe(user.id, { pin: '' }), /current password/);
  // Accounts without a password have nothing to type: a sign-in made on this device a moment ago stands in for it.
  const open = await auth.createUser({ username: 'sr14-nopass' });
  await assert.rejects(auth.updateMe(open.id, { pin: '1234' }), /sign in again/);
  const fresh = auth.authenticate(auth.issueToken(open.id, { deviceId: 'sr14-nopass-dev' }, undefined, { signedInWith: 'passwordless' }).token)!;
  assert.equal((await auth.updateMe(open.id, { pin: '1234' }, fresh.deviceRowId)).hasPin, true);
  const { createPasswordLink, usePasswordLink } = await import('../src/services/passwordLinks.ts');
  const { token } = createPasswordLink(user.id, 'reset', null);
  await usePasswordLink(token, { password: 'brand-new-pass' } as never);
  assert.equal(db.get<{ pin_hash: string | null }>('SELECT pin_hash FROM users WHERE id = ?', user.id)!.pin_hash, null);
});

test('the database, its journal and backups are readable by the server account only', { skip: process.platform === 'win32' }, async () => {
  const { config } = await import('../src/config.ts');
  const { ownerOnly } = await import('../src/util/ownerOnly.ts');
  const dbFile = process.env.MEDIAMAX_DB ?? config.dbPath;
  for (const f of [dbFile, `${dbFile}-wal`]) if (fs.existsSync(f)) assert.equal(fs.statSync(f).mode & 0o777, 0o600, f);
  const { createBackup } = await import('../src/services/backup.ts');
  const b = await createBackup('manual');
  const dir = path.join(config.dataDir, 'backups');
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, b.id)).mode & 0o777, 0o600);
  // Never widens: a file already stricter stays as it is.
  const f = path.join(config.dataDir, 'sr14-perm');
  fs.writeFileSync(f, 'x', { mode: 0o400 });
  ownerOnly(f, 0o600);
  assert.equal(fs.statSync(f).mode & 0o777, 0o400);
});
