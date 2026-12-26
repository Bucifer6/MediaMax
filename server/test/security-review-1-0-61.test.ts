// Sidecar files next to media (what a link in a library may lead to, on every way one is read), what the server keeps of a
// refused sign-in, and which guide addresses a playlist may name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const auth = await import('../src/services/auth.ts');
const { extractSubtitle, utf8Sidecar } = await import('../src/services/subtitles.ts');
const { refreshMediaSubs, saveSubtitle } = await import('../src/services/subtitleProviders/storage.ts');
const { getMetadataSettings, updateMetadataSettings } = await import('../src/services/metadata/config.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { buildApp } = await import('../src/app.ts');

const app = await buildApp();
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sr58-')));
after(async () => {
  await app.close();
  fs.rmSync(root, { recursive: true, force: true });
});
// Lyrics must come from the files here, never from the internet.
updateMetadataSettings({ providers: { ...getMetadataSettings().providers, lrclib: { enabled: false, apiKey: null } } });

const noLinks = process.platform === 'win32'; // creating a file link needs a privilege there
const now = '2026-01-01T00:00:00.000Z';
const srt = (text: string) => `1\n00:00:01,000 --> 00:00:02,000\n${text}\n\n`;
const folder = (...parts: string[]) => {
  const dir = path.join(root, ...parts);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const addLibrary = (id: string, type: string, dir: string) =>
  db.insert('libraries', { id, name: id, type, paths: JSON.stringify([dir]), fetch_metadata: 0, created_at: now });
function addMedia(id: string, library: string, type: string, file: string) {
  fs.writeFileSync(file, 'x');
  db.insert('items', { id, library_id: library, type, title: id, sort_title: id, added_at: now, updated_at: now });
  db.insert('media', { id: `${id}-m`, item_id: id, path: file, mtime: 1, subs: '[]' });
}
const admin = await auth.createUser({ username: 'sr58-admin', password: 'pw-123456', isAdmin: true });
const viewer = await auth.createUser({ username: 'sr58-viewer', password: 'pw-123456' });
const token = auth.issueToken(viewer.id, { deviceId: 'sr58' }).token;
const get = (url: string) => app.inject({ url: `/api/v1${url}`, headers: { authorization: `Bearer ${token}` } });

const films = folder('films');
const other = folder('other-drive');
addLibrary('sr58-films', 'movies', films);
/** A file in the server's own data folder, and one of the system's: neither is a sidecar, whatever links to it. */
const inData = path.join(config.dataDir, 'sr58-private.txt');
fs.writeFileSync(inData, srt('server data'));
const SYSTEM_FILE = '/etc/passwd';

test('subtitles: a link to the server data or a system file is not served; ordinary ones and links to another drive are', { skip: noLinks }, async () => {
  addMedia('sr58-film', 'sr58-films', 'movie', path.join(films, 'Film (2020).mkv'));
  fs.writeFileSync(path.join(other, 'spanish.srt'), srt('from another drive'));
  fs.writeFileSync(path.join(films, 'Film (2020).en.srt'), srt('ordinary'));
  fs.symlinkSync(path.join(other, 'spanish.srt'), path.join(films, 'Film (2020).es.srt'));
  fs.symlinkSync(inData, path.join(films, 'Film (2020).fr.srt'));
  fs.symlinkSync(SYSTEM_FILE, path.join(films, 'Film (2020).de.srt'));
  refreshMediaSubs('sr58-film-m');
  // What Vibe downloads itself: into the data folder, and next to the video.
  const own = { mediaId: 'sr58-film-m', videoPath: path.join(films, 'Film (2020).mkv'), ext: 'srt', flag: 'std', provider: 'opensubtitles', release: null, score: null, synced: false } as const;
  saveSubtitle({ ...own, data: Buffer.from(srt('downloaded, data folder')), language: 'it', fileId: '1', mode: 'data' });
  saveSubtitle({ ...own, data: Buffer.from(srt('downloaded, next to the video')), language: 'ro', fileId: '2', mode: 'sidecar' });
  refreshMediaSubs('sr58-film-m');
  const subs = JSON.parse(db.get<{ subs: string }>("SELECT subs FROM media WHERE id = 'sr58-film-m'")!.subs) as { index: number; language: string; path: string }[];
  const index = (file: string) => subs.find((s) => path.basename(s.path) === file)!.index;

  for (const [file, text] of [['Film (2020).en.srt', 'ordinary'], ['Film (2020).es.srt', 'from another drive'], ['it.std.1.srt', 'downloaded, data folder'], ['Film (2020).ro.srt', 'downloaded, next to the video']]) {
    for (const ext of ['srt', 'vtt']) {
      const r = await get(`/stream/subtitles/sr58-film-m/${index(file)}.${ext}`);
      assert.equal(r.statusCode, 200, `${file} as ${ext}: ${r.body}`);
      assert.ok(r.body.includes(text), `${file} as ${ext}: ${r.body}`);
    }
  }
  for (const file of ['Film (2020).fr.srt', 'Film (2020).de.srt']) {
    for (const ext of ['srt', 'vtt']) {
      const r = await get(`/stream/subtitles/sr58-film-m/${index(file)}.${ext}`);
      assert.equal(r.statusCode, 404, `${file} as ${ext}: ${r.statusCode} ${r.body.slice(0, 60)}`);
    }
    // Burn-in hands the file to FFmpeg by the same helper.
    assert.throws(() => utf8Sidecar(path.join(films, file)), /Subtitle not found/);
  }
});

test('subtitles: a link made after the scan, and one converted before, are refused too', { skip: noLinks }, async () => {
  addMedia('sr58-later', 'sr58-films', 'movie', path.join(films, 'Later (2021).mkv'));
  const side = path.join(films, 'Later (2021).en.srt');
  fs.writeFileSync(side, srt('ordinary'));
  refreshMediaSubs('sr58-later-m');
  assert.equal((await get('/stream/subtitles/sr58-later-m/1000.srt')).statusCode, 200);
  fs.rmSync(side);
  fs.symlinkSync(inData, side);
  assert.equal((await get('/stream/subtitles/sr58-later-m/1000.srt')).statusCode, 404);
  // A converted copy in the cache from an earlier version is not a way around it.
  const { subtitleCacheName, sidecarStamp } = await import('../src/services/subtitles.ts');
  fs.mkdirSync(path.join(config.cacheDir, 'subs'), { recursive: true });
  fs.writeFileSync(path.join(config.cacheDir, 'subs', subtitleCacheName('sr58-later-m', 1000, 1, sidecarStamp({ external: true, path: side }), 'vtt')), 'WEBVTT\n\nserver data');
  assert.throws(() => extractSubtitle('sr58-later-m', 1000, 'vtt'), /Subtitle not found/);
});

test('subtitles: a library folder that is itself a link keeps its sidecars', { skip: noLinks }, async () => {
  const real = folder('real-library');
  fs.symlinkSync(real, path.join(root, 'alias'));
  addLibrary('sr58-alias', 'movies', path.join(root, 'alias'));
  addMedia('sr58-aliased', 'sr58-alias', 'movie', path.join(root, 'alias', 'Film.mkv'));
  fs.writeFileSync(path.join(real, 'Film.en.srt'), srt('through the alias'));
  refreshMediaSubs('sr58-aliased-m');
  const r = await get('/stream/subtitles/sr58-aliased-m/1000.srt');
  assert.equal(r.statusCode, 200, r.body);
  assert.ok(r.body.includes('through the alias'));
});

test('subtitle OCR does not read a linked image subtitle outside the library', { skip: noLinks }, async () => {
  const { processOcrJob } = await import('../src/services/subocr/queue.ts');
  const run = async (id: string, target: string) => {
    addMedia(id, 'sr58-films', 'movie', path.join(films, `${id}.mkv`));
    const file = path.join(films, `${id}.en.sup`);
    fs.symlinkSync(target, file);
    db.update('media', `${id}-m`, { subs: JSON.stringify([{ index: 1000, codec: 'hdmv_pgs_subtitle', language: 'eng', external: true, path: file }]) });
    db.insert('subtitle_ocr_jobs', { id: `${id}-j`, item_id: id, media_id: `${id}-m`, stream_index: 1000, format: 'pgs', status: 'queued', created_at: now });
    const read: string[] = [];
    await processOcrJob(`${id}-j`, { read: async (input: string) => void read.push(input), recognise: async () => [], languages: async () => ['eng'] } as never);
    return read;
  };
  assert.deepEqual(await run('sr58-ocr-data', inData), []);
  fs.writeFileSync(path.join(other, 'image.sup'), 'PG');
  assert.deepEqual(await run('sr58-ocr-drive', path.join(other, 'image.sup')), [path.join(films, 'sr58-ocr-drive.en.sup')]);
});

test('lyrics: a linked file outside the library is neither read nor written; ordinary ones are', { skip: noLinks }, async () => {
  const music = folder('music');
  addLibrary('sr58-music', 'music', music);
  for (const id of ['plain', 'drive', 'data', 'system', 'text']) addMedia(`sr58-${id}`, 'sr58-music', 'track', path.join(music, `${id}.mp3`));
  fs.writeFileSync(path.join(music, 'plain.lrc'), '[00:01.00]ordinary line');
  fs.writeFileSync(path.join(other, 'drive.lrc'), '[00:01.00]line from another drive');
  fs.writeFileSync(path.join(config.dataDir, 'sr58-private.lrc'), '[00:01.00]server data');
  fs.symlinkSync(path.join(other, 'drive.lrc'), path.join(music, 'drive.lrc'));
  fs.symlinkSync(path.join(config.dataDir, 'sr58-private.lrc'), path.join(music, 'data.lrc'));
  fs.symlinkSync(SYSTEM_FILE, path.join(music, 'system.lrc'));
  fs.symlinkSync(SYSTEM_FILE, path.join(music, 'text.txt'));
  for (const [id, line] of [['plain', 'ordinary line'], ['drive', 'line from another drive']]) {
    const r = await get(`/items/sr58-${id}/lyrics`);
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().lines[0].text, line);
  }
  for (const id of ['data', 'system', 'text']) {
    const r = await get(`/items/sr58-${id}/lyrics`);
    assert.equal(r.statusCode, 404, `${id}: ${r.body.slice(0, 80)}`);
  }
  // Saving edited lyrics next to the song never writes through such a link.
  updateSettings({ karaoke: { ...getSettings().karaoke, writeLrcSidecars: true } } as never);
  const adminToken = auth.issueToken(admin.id, { deviceId: 'sr58-a' }).token;
  const save = async (id: string) => (await app.inject({ method: 'PUT', url: `/api/v1/items/sr58-${id}/lyrics`, headers: { authorization: `Bearer ${adminToken}` }, payload: { lrc: '[00:01.00]edited', writeSidecar: true } })).json();
  assert.match((await save('data')).sidecarError, /Could not write data\.lrc/);
  assert.equal(fs.readFileSync(path.join(config.dataDir, 'sr58-private.lrc'), 'utf8'), '[00:01.00]server data');
  assert.equal((await save('plain')).sidecarError, null);
  assert.match(fs.readFileSync(path.join(music, 'plain.lrc'), 'utf8'), /edited/);
});

test('audiobook description: a linked file outside the library is not read into the overview', { skip: noLinks }, async () => {
  const { scanLibrary } = await import('../src/services/scanner.ts');
  const books = folder('books');
  for (const name of ['Plain', 'Drive', 'Data', 'System']) fs.writeFileSync(path.join(folder('books', 'Author', name), '01.mp3'), 'x');
  fs.writeFileSync(path.join(books, 'Author', 'Plain', 'desc.txt'), 'An ordinary description.');
  fs.writeFileSync(path.join(other, 'desc.txt'), 'A description on another drive.');
  fs.symlinkSync(path.join(other, 'desc.txt'), path.join(books, 'Author', 'Drive', 'desc.txt'));
  fs.symlinkSync(inData, path.join(books, 'Author', 'Data', 'desc.txt'));
  fs.symlinkSync(SYSTEM_FILE, path.join(books, 'Author', 'System', 'description.txt'));
  addLibrary('sr58-books', 'audiobooks', books);
  await scanLibrary('sr58-books');
  const overview = Object.fromEntries(db.all<{ title: string; overview: string | null }>("SELECT title, overview FROM items WHERE library_id = 'sr58-books' AND type = 'audiobook'").map((r) => [r.title, r.overview]));
  assert.deepEqual(overview, { Plain: 'An ordinary description.', Drive: 'A description on another drive.', Data: null, System: null });
});

/* ------------------------------ sign-in ------------------------------ */

const LONGEST = 'sr58-'.padEnd(64, 'n'); // the longest name an account can have
await auth.createUser({ username: LONGEST, password: 'pw-123456' });
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
setJellyfinEnabled(true, admin);

const signIn = (username: string, password: string, remoteAddress: string) =>
  app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password, deviceId: 'sr58-d' }, remoteAddress });
const jfSignIn = (Username: string, Pw: string, remoteAddress: string, url = '/jellyfin/Users/AuthenticateByName') =>
  app.inject({ method: 'POST', url, remoteAddress, headers: { authorization: 'MediaBrowser Client="Test", Device="TV", DeviceId="sr58-tv", Version="1"' }, payload: { Username, Pw } });
const subsonic = (u: string, p: string, remoteAddress: string, more = '') =>
  app.inject({ method: 'POST', url: '/rest/ping.view', remoteAddress, headers: { 'content-type': 'application/x-www-form-urlencoded' }, payload: `f=json&u=${encodeURIComponent(u)}&p=${encodeURIComponent(p)}${more}` });
const failedRows = () => db.all<{ message: string }>("SELECT message FROM activity WHERE type = 'user.login.failed'").map((r) => r.message);

test('sign-in: a name longer than any account has is refused as usual and not kept', async (t) => {
  const long = 'x'.repeat(5000);
  for (const [send, ip] of [[signIn, '10.58.0.1'], [jfSignIn, '10.58.0.2']] as const) {
    auth._resetSignInLockouts();
    db.run('DELETE FROM activity');
    const compares = t.mock.method(crypto, 'scrypt');
    for (let i = 0; i < 10; i++) {
      const r = await send(long, 'wrong', ip);
      // No lockout for the name itself (its key would hold the name), only the address counts.
      assert.equal(r.statusCode, 401, `try ${i + 1}: ${r.body}`);
      assert.match(r.body, /Invalid username or password/);
    }
    assert.ok(compares.mock.callCount() >= 10 && compares.mock.callCount() <= 11, `one compare a try, as for any unknown name (${compares.mock.callCount()})`);
    compares.mock.restore();
    assert.equal((await send(long, 'wrong', ip)).statusCode, 429, 'the address is limited after ten');
    assert.equal(failedRows().length, 10);
    assert.ok(failedRows().every((m) => m.length < 150 && m.includes('x'.repeat(64))), failedRows()[0].slice(0, 200));
  }
  auth._resetSignInLockouts();
});

test('sign-in: ordinary names work and lock as before, up to the longest one', async () => {
  auth._resetSignInLockouts();
  assert.equal((await signIn(`  ${LONGEST} `, 'pw-123456', '10.58.1.1')).statusCode, 200);
  assert.equal((await jfSignIn(LONGEST, 'pw-123456', '10.58.1.1')).statusCode, 200);
  assert.equal((await subsonic(LONGEST, 'pw-123456', '10.58.1.1')).json()['subsonic-response'].status, 'ok');
  for (let i = 0; i < 5; i++) assert.equal((await signIn(LONGEST, 'wrong', '10.58.1.2')).json().error, 'invalid_credentials');
  assert.equal((await signIn(LONGEST, 'pw-123456', '10.58.1.2')).json().error, 'account_locked');
  auth._resetSignInLockouts();
});

test('sign-in: only small bodies, on every route that is open without signing in', async () => {
  const big = 'x'.repeat(1024 * 1024);
  assert.equal((await signIn(big, 'wrong', '10.58.2.1')).statusCode, 413);
  for (const url of ['/jellyfin/Users/AuthenticateByName', '/Jellyfin/users/authenticatebyname/', '/jellyfin/Users/AuthenticateByName?x=1']) {
    assert.equal((await jfSignIn(big, 'wrong', '10.58.2.2', url)).statusCode, 413, url);
  }
  for (const url of ['/auth/profile-login', '/auth/oidc/exchange', '/auth/link/request']) {
    const r = await app.inject({ method: 'POST', url: `/api/v1${url}`, payload: { deviceName: big }, remoteAddress: '10.58.2.3' });
    assert.equal(r.statusCode, 413, `${url}: ${r.statusCode}`);
  }
  assert.equal((await app.inject({ method: 'POST', url: '/api/v1/auth/link/request', payload: { deviceName: 'TV' }, remoteAddress: '10.58.2.3' })).statusCode, 200);
  // Other Jellyfin calls keep the ordinary limit.
  const jf = (await jfSignIn(LONGEST, 'pw-123456', '10.58.2.4')).json().AccessToken;
  const prefs = await app.inject({ method: 'POST', url: '/jellyfin/DisplayPreferences/usersettings?client=emby', headers: { 'x-emby-token': jf }, payload: { CustomPrefs: { note: 'y'.repeat(30000) } } });
  assert.notEqual(prefs.statusCode, 413, prefs.body);
});

test('Subsonic sign-in: a name longer than any account has is not kept, nor the request it came in', async () => {
  const answer = async (r: Promise<{ json(): any }>) => (await r).json()['subsonic-response'].error?.message;
  // From one address: a name that is kept would lock after ten.
  for (let i = 1; i <= 12; i++) assert.match(await answer(subsonic('x'.repeat(5000), 'wrong', '10.58.3.1')), /Wrong username or password/, `try ${i}`);
  // An ordinary name still locks after ten, for the address they came from only.
  for (let i = 1; i <= 10; i++) assert.match(await answer(subsonic('sr58-nobody', 'wrong', '10.58.4.1')), /Wrong username or password/);
  assert.match(await answer(subsonic('sr58-nobody', 'wrong', '10.58.4.1')), /Too many failed attempts/);
  assert.match(await answer(subsonic('sr58-nobody', 'wrong', '10.58.4.2')), /Wrong username or password/);

  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc') as () => void;
  const heap = async () => {
    await new Promise((r) => setTimeout(r, 200)); // the last request is let go
    gc();
    gc();
    return process.memoryUsage().heapUsed / 1e6;
  };
  const before = await heap();
  for (let i = 0; i < 8; i++) await subsonic(`sr58-somebody-unknown-${i}`, 'wrong', `10.58.5.${i + 1}`, `&x=${'z'.repeat(20e6)}`);
  const kept = (await heap()) - before;
  assert.ok(kept < 100, `eight refused sign-ins keep ${kept.toFixed(0)} MB`);
});

/* ------------------------------ TV guides ------------------------------ */

test("a playlist's guide address is used only when it is http(s); a guide file is only what an admin set as one", async (t) => {
  const live = await import('../src/services/livetv/livetv.ts');
  const epg = await import('../src/services/livetv/epg/epg.ts');
  const http = await import('node:http');
  const xmltv = (id: string) => `<?xml version="1.0"?><tv><channel id="${id}"><display-name>${id}</display-name></channel></tv>`;
  const guideFile = path.join(root, 'guide.xml');
  fs.writeFileSync(guideFile, xmltv('from-a-file'));
  let header = '';
  const srv = http.createServer((req, res) =>
    res.end(req.url === '/guide.xml' ? xmltv('from-the-web') : `#EXTM3U ${header}\n#EXTINF:-1 tvg-id="one",One\nhttp://127.0.0.1:9/one.ts\n`));
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const src = live.createSource({ name: 'Playlist', type: 'm3u', url: `${base}/list.m3u` });
  await live.refreshSource(src.id); // the refresh createSource started
  const provider = () => db.get<{ id: string; config: string }>("SELECT id, config FROM epg_sources WHERE owner_source_id = ? AND managed_by = 'provider'", src.id);
  const channels = (id: string) => db.all<{ id: string }>('SELECT id FROM epg_channels WHERE epg_source_id = ?', id).map((r) => r.id);
  const error = () => live.listSources().find((s) => s.id === src.id)!.lastError;
  const stored = (urls: string[]) => db.insert('epg_sources', {
    id: 'sr58-stored', name: 'Stored', kind: 'provider', config: JSON.stringify({ urls }), state: '{}', priority: 0, enabled: 1,
    owner_source_id: src.id, managed_by: 'provider', refresh_hours: 12, created_at: now,
  });

  for (const local of [guideFile, `file://${guideFile}`, '\\\\host\\share\\g.xml', 'C:\\guides\\g.xml']) {
    header = `url-tvg="${local}"`;
    await live.refreshSource(src.id);
    assert.equal(provider(), undefined, local);
    assert.equal(error(), null, local);
  }
  // One an earlier version stored: read by neither kind of refresh nor on its own, and gone after the next one.
  for (const epgOnly of [true, false]) {
    stored([guideFile]);
    await epg.refreshEpgSource('sr58-stored');
    assert.deepEqual(channels('sr58-stored'), []);
    await live.refreshSource(src.id, { epgOnly });
    assert.equal(provider(), undefined, `epgOnly ${epgOnly}`);
    assert.equal(error(), null);
  }

  header = `x-tvg-url="${base}/guide.xml"`;
  for (const epgOnly of [false, true]) {
    await live.refreshSource(src.id, { epgOnly });
    assert.deepEqual(channels(provider()!.id), ['from-the-web'], `epgOnly ${epgOnly}`);
  }
  // The admin's own guide file, as a path and as a file: address.
  for (const file of [guideFile, `file://${guideFile}`]) {
    const g = await epg.createEpgSource({ name: 'My file', kind: 'xmltv', config: { path: file } });
    await epg.refreshEpgSource(g.id);
    assert.deepEqual(channels(g.id), ['from-a-file'], file);
  }
});
