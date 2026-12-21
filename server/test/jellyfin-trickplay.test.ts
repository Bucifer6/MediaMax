/** Jellyfin apps: scrub previews (trickplay) from Vibe's own sprite sheets. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { config } = await import('../src/config.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { stopAllSessions } = await import('../src/services/playback.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');

const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});

/* Two tiny real films in a library the viewer can open, one in a library they can't. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jftp-'));
const secret = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jftp-x-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(secret, { recursive: true, force: true });
});
const mk = (file: string) => assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=4', '-f', 'lavfi', '-i', 'sine=d=4', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', file]).status, 0);
mk(path.join(root, 'Trick One (2021).mp4'));
mk(path.join(root, 'Trick Bare (2022).mp4'));
mk(path.join(secret, 'Trick Secret (2021).mp4'));
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jft-movies', 'Movies', 'movies', ?, 0, ?)", JSON.stringify([root]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jft-secret', 'Secret', 'movies', ?, 0, ?)", JSON.stringify([secret]), now);
await scanLibrary('jft-movies');
await scanLibrary('jft-secret');
const itemNamed = (lib: string, title: string) => db.get<{ id: string }>('SELECT id FROM items WHERE library_id = ? AND title = ?', lib, title)!.id;
const mediaOf = (item: string) => db.get<{ id: string }>('SELECT id FROM media WHERE item_id = ?', item)!.id;
const film = itemNamed('jft-movies', 'Trick One');
const bare = itemNamed('jft-movies', 'Trick Bare');
const hiddenFilm = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'jft-secret'")!.id;
const mid = mediaOf(film);
const hiddenMid = mediaOf(hiddenFilm);

/* A series with one episode (the trickplay code reads only the manifest, so the media row needs no file). */
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
const show = 'jft-show';
item(show, { library_id: 'jft-movies', type: 'show', title: 'Show' });
item('jft-s1', { library_id: 'jft-movies', type: 'season', title: 'Season 1', parent_id: show, idx: 1 });
item('jft-ep', { library_id: 'jft-movies', type: 'episode', title: 'Pilot', parent_id: 'jft-s1', grandparent_id: show, idx: 1, parent_idx: 1 });
const epMid = 'jft-ep-m';
db.insert('media', { id: epMid, item_id: 'jft-ep', path: '/nowhere/jft-ep.mkv', container: 'mkv', duration_ms: 1_500_000, size: 1, mtime: 1 });

const manifest = { intervalMs: 10000, width: 320, height: 180, columns: 10, rows: 10, count: 150, sheets: 2, mtime: 0 };
for (const m of [mid, hiddenMid, epMid]) {
  const dir = path.join(config.dataDir, 'trickplay', m);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  for (const n of [0, 1]) fs.writeFileSync(path.join(dir, `${n}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
}

const admin = await createUser({ username: 'jft-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jft-viewer', password: 'pass1234', libraryIds: ['jft-movies'] } as any);
const tok = issueToken(viewer.id, { deviceId: 'jft-1', deviceName: 'TV', platform: 'androidtv' }).token;
db.run('INSERT INTO user_data (user_id, item_id, position_ms, played, play_count, last_played_at) VALUES (?, ?, 5000, 0, 0, ?)', viewer.id, film, now);

const get = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });
const g = toGuid('item', film);

test('the full item carries Trickplay keyed by MediaSource.Id', async () => {
  const it = (await get(`/Items/${g}`)).json();
  const ms = it.MediaSources[0].Id;
  const info = it.Trickplay[ms]['320'];
  for (const k of ['Width', 'Height', 'TileWidth', 'TileHeight', 'ThumbnailCount', 'Interval', 'Bandwidth']) assert.ok(k in info, k);
  assert.deepEqual(info, { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 150, Interval: 10000, Bandwidth: 0 });
  assert.equal((await get(`/Items/${toGuid('item', bare)}`)).json().Trickplay, undefined);
});

test('lists carry it only when Fields asks', async () => {
  assert.equal((await get(`/Items?Ids=${g}`)).json().Items[0].Trickplay, undefined);
  assert.ok((await get(`/Items?Ids=${g}&Fields=Chapters,Trickplay`)).json().Items[0].Trickplay[toGuid('media', mid)]);
  const eps = (await get(`/Shows/${toGuid('item', show)}/Episodes?Fields=Trickplay`)).json().Items; // Android TV auto-next
  assert.ok(eps[0].Trickplay[toGuid('media', epMid)]);
  assert.ok((await get('/UserItems/Resume?Fields=TRICKPLAY')).json().Items.find((i: any) => i.Id === g).Trickplay);
});

test('tiles: header token (Android TV) and ApiKey in the address (website)', async () => {
  const a = await get(`/Videos/${g}/Trickplay/320/1.jpg?MediaSourceId=${toGuid('media', mid)}`);
  assert.equal(a.statusCode, 200);
  assert.match(String(a.headers['content-type']), /image\/jpeg/);
  assert.equal(a.headers['cache-control'], 'private, max-age=604800');
  const b = await app.inject(`/jellyfin/Videos/${g}/Trickplay/320/0.jpg?ApiKey=${tok}`);
  assert.equal(b.statusCode, 200);
  assert.equal((await app.inject(`/jellyfin/Videos/${g}/Trickplay/320/0.jpg`)).statusCode, 401);
});

test('requests that do not fit are 404, never another file (Review Focus 2)', async () => {
  for (const u of [`/Videos/${g}/Trickplay/320/2.jpg`, `/Videos/${g}/Trickplay/320/-1.jpg`, `/Videos/${g}/Trickplay/320/x.jpg`,
    `/Videos/${g}/Trickplay/480/0.jpg`, `/Videos/${g}/Trickplay/320/..%2F..%2Fmanifest.jpg`,
    `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=${toGuid('media', hiddenMid)}`, `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=${'f'.repeat(32)}`,
    `/Videos/${g}/Trickplay/320/0.jpg?MediaSourceId=nonsense`, `/Videos/${toGuid('item', bare)}/Trickplay/320/0.jpg`,
    `/Videos/${toGuid('item', hiddenFilm)}/Trickplay/320/0.jpg`, `/Videos/${'f'.repeat(32)}/Trickplay/320/0.jpg`])
    assert.equal((await get(u)).statusCode, 404, u);
});

test('a media GUID in the path works like the item GUID', async () => {
  assert.equal((await get(`/Videos/${toGuid('media', mid)}/Trickplay/320/0.jpg`)).statusCode, 200);
});
