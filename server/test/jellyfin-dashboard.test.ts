/** Jellyfin apps: read-only dashboard answers for the website; every write points to Vibe. */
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
const { createContainer } = await import('../src/services/items.ts');

const app = await buildApp();
after(async () => {
  stopAllSessions();
  await app.close();
});

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfdash-'));
const secret = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-jfdash-x-'));
after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(secret, { recursive: true, force: true });
});
assert.equal(spawnSync(config.ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=24:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-shortest', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path.join(root, 'Dash One (2021).mp4')]).status, 0);
fs.writeFileSync(path.join(secret, 'Dash Secret (2021).mp4'), 'x');
const now = new Date().toISOString();
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfd-movies', 'Movies', 'movies', ?, 0, ?)", JSON.stringify([root]), now);
db.run("INSERT INTO libraries (id, name, type, paths, fetch_metadata, created_at) VALUES ('jfd-secret', 'Secret', 'movies', ?, 0, ?)", JSON.stringify([secret]), now);
await scanLibrary('jfd-movies');
await scanLibrary('jfd-secret');
const itemIn = (lib: string) => db.get<{ id: string }>('SELECT id FROM items WHERE library_id = ?', lib)!.id;
const film = itemIn('jfd-movies');
const hiddenMovie = itemIn('jfd-secret');
const movieGuid = toGuid('item', film);

const admin = await createUser({ username: 'jfd-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const viewer = await createUser({ username: 'jfd-viewer', password: 'pass1234', libraryIds: ['jfd-movies'] } as any);
const adminTok = issueToken(admin.id, { deviceId: 'jfd-a', deviceName: 'Admin PC', platform: 'web' }).token;

const hdr = (t: string) => ({ 'x-emby-token': t });
// One Jellyfin sign-in by the viewer, so /Devices has a row.
const signIn = await app.inject({ method: 'POST', url: '/jellyfin/Users/AuthenticateByName', remoteAddress: '192.168.1.50',
  headers: { authorization: 'MediaBrowser Client="Jellyfin Web", Device="Chrome", DeviceId="jfd-1", Version="12.4.0"' }, payload: { Username: 'jfd-viewer', Pw: 'pass1234' } });
assert.equal(signIn.statusCode, 200, signIn.body);
const tok: string = signIn.json().AccessToken;
assert.equal((await app.inject({ url: '/jellyfin/Users/Me', headers: { ...hdr(tok), authorization: 'MediaBrowser Client="Jellyfin Web", Device="Chrome", DeviceId="jfd-1", Version="12.4.0"' } })).statusCode, 200);

const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: hdr(t) });
const post = (url: string, body: object, t = tok) =>
  app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { ...hdr(t), 'content-type': 'application/json' }, payload: JSON.stringify(body) });

const directProfile = {
  DirectPlayProfiles: [{ Type: 'Video', Container: 'mp4,m4v', VideoCodec: 'h264', AudioCodec: 'aac' }],
  TranscodingProfiles: [{ Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac' }],
  SubtitleProfiles: [{ Format: 'srt', Method: 'External' }, { Format: 'subrip', Method: 'External' }],
};

test('item counts follow the access rules (Review Focus 4)', async () => {
  const c = (await get('/Items/Counts')).json();
  for (const k of ['MovieCount', 'SeriesCount', 'EpisodeCount', 'ArtistCount', 'ProgramCount', 'TrailerCount', 'SongCount', 'AlbumCount', 'MusicVideoCount', 'BoxSetCount', 'BookCount', 'ItemCount']) assert.equal(typeof c[k], 'number', k); // ItemCounts
  assert.equal(c.MovieCount, 1);
  assert.equal((await get('/Items/Counts', adminTok)).json().MovieCount, 2);
  createContainer('collection', 'Hidden only', null, [hiddenMovie]);
  assert.equal((await get('/Items/Counts')).json().BoxSetCount, 0);
});

test('admin-only reads: 403 for others; admins get read-only data', async () => {
  for (const u of ['/Library/VirtualFolders', '/Library/MediaFolders', '/Devices', '/System/Info/Storage', '/ScheduledTasks', '/System/ActivityLog/Entries'])
    assert.equal((await get(u)).statusCode, 403, u);
  const vf = (await get('/Library/VirtualFolders', adminTok)).json();
  assert.ok(vf.some((f: any) => f.CollectionType === 'movies' && /^[0-9a-f]{32}$/.test(f.ItemId)));
  for (const k of ['Name', 'Locations', 'CollectionType', 'LibraryOptions', 'ItemId', 'RefreshStatus']) assert.ok(k in vf[0], k); // VirtualFolderInfo
  const st = (await get('/System/Info/Storage', adminTok)).json();
  for (const k of ['ProgramDataFolder', 'WebFolder', 'ImageCacheFolder', 'CacheFolder', 'LogFolder', 'InternalMetadataFolder', 'TranscodingTempFolder', 'Libraries']) assert.ok(k in st, k); // SystemStorageDto
  for (const k of ['Path', 'FreeSpace', 'UsedSpace', 'StorageType', 'DeviceId']) assert.ok(k in st.ProgramDataFolder, k); // FolderStorageDto
  const dv = (await get('/Devices', adminTok)).json();
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in dv, k); // DeviceInfoDtoQueryResult
  for (const k of ['Id', 'Name', 'AppName', 'AppVersion', 'LastUserName', 'DateLastActivity', 'Capabilities']) assert.ok(k in dv.Items[0], k);
  assert.deepEqual((await get('/ScheduledTasks', adminTok)).json(), []);
  assert.equal((await get('/System/ActivityLog/Entries', adminTok)).json().TotalRecordCount, 0);
  assert.equal(typeof (await get('/System/Info/Storage', adminTok)).json().ProgramDataFolder.FreeSpace, 'number');
  const mf = (await get('/Library/MediaFolders', adminTok)).json();
  assert.equal(mf.TotalRecordCount, mf.Items.length);
});

test('sessions: admins see who is playing; others an empty list', async () => {
  await post(`/Items/${movieGuid}/PlaybackInfo`, { DeviceProfile: directProfile });
  assert.deepEqual((await get('/Sessions')).json(), []);
  const s = (await get('/Sessions', adminTok)).json().find((x: any) => x.NowPlayingItem?.Id === movieGuid);
  assert.ok(s);
  for (const k of ['PlayableMediaTypes', 'UserId', 'LastActivityDate', 'LastPlaybackCheckIn', 'IsActive', 'SupportsMediaControl', 'SupportsRemoteControl', 'HasCustomDeviceName', 'SupportedCommands', 'Id', 'UserName', 'Client', 'DeviceName', 'DeviceId', 'ServerId', 'PlayState']) assert.ok(k in s, k); // SessionInfoDto
  for (const k of ['CanSeek', 'IsPaused', 'IsMuted', 'RepeatMode', 'PlaybackOrder']) assert.ok(k in s.PlayState, k); // PlayerStateInfo
});

test('server configuration reads; every write says Manage this in Vibe', async () => {
  assert.equal((await get('/System/Configuration', adminTok)).json().IsStartupWizardCompleted, true);
  assert.deepEqual((await get('/System/Configuration/branding', adminTok)).json(), {});
  for (const [m, u, where] of [['POST', '/System/Configuration', '/admin'], ['POST', '/Users/New', '/admin/users'], ['DELETE', `/Users/${toGuid('user', viewer.id)}`, '/admin/users'],
    ['POST', '/Library/Refresh', '/admin/libraries'], ['POST', '/System/Restart', '/admin'], ['DELETE', '/Devices?id=x', '/admin/devices']] as const) {
    const r = await app.inject({ method: m, url: `/jellyfin${u}`, headers: hdr(adminTok) });
    assert.equal(r.statusCode, 403, u);
    assert.equal(r.json().Message, `Manage this in Vibe: ${where}`);
  }
});
