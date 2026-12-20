// Music video libraries (Emby parity): videos with an artist from a Kodi <musicvideo> NFO, embedded tags or the file
// name ("Artist - Title (Year)", "Artist/Title.mkv"); linked to the music library's artist (page row, detail link),
// a song's "Watch the music video", sorting by artist, and the "Recently added music videos" Home row.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Item, MusicVideosResponse, TrackMusicVideoResponse } from '@mediamax/shared';

const { db } = await import('../src/db.ts');
const { createUser, getUser, issueToken } = await import('../src/services/auth.ts');
const { scanLibrary } = await import('../src/services/scanner.ts');
const { buildHome, queryItems } = await import('../src/services/items.ts');
const { updateBranding } = await import('../src/services/branding.ts');
const { parseMusicVideoName, songKey, artistKeys } = await import('../src/services/musicVideos.ts');
const { buildApp } = await import('../src/app.ts');

const admin = getUser((await createUser({ username: 'mv-admin', password: 'pw-123456', isAdmin: true })).id);
const tok = issueToken(admin.id, { deviceId: 'mv-a', deviceName: 'test', platform: 'web' }).token;
const app = await buildApp();
after(() => app.close());
const auth = { authorization: `Bearer ${tok}` };
const get = async <T>(url: string) => {
  const r = await app.inject({ method: 'GET', url: `/api/v1${url}`, headers: auth });
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as T;
};

function write(p: string, body: string | Buffer = 'x') {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, body);
}
const now = new Date().toISOString();
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-musicvideos-'));
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;

// A music library with two artists (one with a MusicBrainz id) and a song, as a music scan leaves them.
db.insert('libraries', { id: 'mv-music', name: 'Music', type: 'music', paths: '[]', created_at: now });
const insert = (id: string, type: string, title: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'mv-music', type, title, sort_title: title.toLowerCase(), added_at: now, updated_at: now, ...extra });
insert('art-gaga', 'artist', 'Lady Gaga');
insert('alb-fame', 'album', 'The Fame Monster', { parent_id: 'art-gaga' });
insert('trk-romance', 'track', 'Bad Romance', { parent_id: 'alb-fame', grandparent_id: 'art-gaga' });
insert('trk-other', 'track', 'Dance in the Dark', { parent_id: 'alb-fame', grandparent_id: 'art-gaga' });
insert('art-acdc', 'artist', 'AC/DC', { external_ids: JSON.stringify({ musicbrainzArtist: '66c662b6-6e2f-4930-8610-912e24c63ed1' }) });
insert('art-beyonce', 'artist', 'Beyoncé');

db.insert('libraries', { id: 'mv-lib', name: 'Music Videos', type: 'musicvideos', paths: JSON.stringify([root]), fetch_metadata: 0, created_at: now });
const byPath = (name: string) => db.get<{ id: string }>("SELECT id FROM items WHERE library_id = 'mv-lib' AND path LIKE ?", `%${name}`)!.id;
const item = (id: string) => get<Item>(`/items/${id}`);

test('file names: "Artist - Title (Year)", the artist folder, and matching keys', () => {
  assert.deepEqual(parseMusicVideoName('Lady Gaga - Bad Romance (2009)', null), { artist: 'Lady Gaga', title: 'Bad Romance', year: 2009 });
  assert.deepEqual(parseMusicVideoName('Mr. Brightside', 'The Killers'), { artist: 'The Killers', title: 'Mr. Brightside', year: null });
  assert.deepEqual(parseMusicVideoName('Daft.Punk.-.Around.the.World', null), { artist: 'Daft Punk', title: 'Around the World', year: null });
  assert.equal(songKey('Bad Romance (Official Music Video)'), songKey('bad romance'));
  assert.equal(songKey('Bad Romance feat. Someone'), songKey('Bad Romance'));
  assert.ok(artistKeys('Lady Gaga & Beyoncé').includes(artistKeys('Beyonce')[0]!), 'each artist of a duet, accents ignored');
});

test('scan: NFO first, then the file name; artist, album and year are kept', async () => {
  write(path.join(root, 'Bad Romance.mp4'));
  write(path.join(root, 'Bad Romance.nfo'), `<?xml version="1.0"?><musicvideo><title>Bad Romance (Official Music Video)</title>
    <artist>Lady Gaga</artist><album>The Fame Monster</album><year>2009</year><genre>Pop</genre><plot>From the NFO.</plot></musicvideo>`);
  write(path.join(root, 'AC-DC - Thunderstruck (1990).mkv'));
  write(path.join(root, 'AC-DC - Thunderstruck (1990).nfo'), `<musicvideo><title>Thunderstruck</title><artist>ACDC</artist>
    <musicbrainzartistid>66c662b6-6e2f-4930-8610-912e24c63ed1</musicbrainzartistid></musicvideo>`);
  write(path.join(root, 'Lady Gaga - Telephone (2010).mkv'));
  write(path.join(root, 'Lady Gaga & Beyonce - Video Phone (2009).mkv'));
  write(path.join(root, 'The Killers', 'Mr. Brightside.mkv'));
  await scanLibrary('mv-lib');

  const romance = await item(byPath('Bad Romance.mp4'));
  assert.equal(romance.type, 'video');
  assert.equal(romance.title, 'Bad Romance (Official Music Video)');
  assert.equal(romance.year, 2009);
  assert.equal(romance.overview, 'From the NFO.');
  assert.deepEqual(romance.genres, ['Pop']);
  assert.deepEqual({ ...romance.musicVideo }, { artist: 'Lady Gaga', album: 'The Fame Monster', artistId: 'art-gaga' });
  assert.equal(romance.parentTitle, 'Lady Gaga', 'cards show the artist');

  const telephone = await item(byPath('Lady Gaga - Telephone (2010).mkv'));
  assert.equal(telephone.title, 'Telephone');
  assert.equal(telephone.year, 2010);
  assert.equal(telephone.musicVideo?.artist, 'Lady Gaga');
  assert.equal(telephone.musicVideo?.artistId, 'art-gaga');

  const killers = await item(byPath('Mr. Brightside.mkv'));
  assert.equal(killers.title, 'Mr. Brightside');
  assert.equal(killers.musicVideo?.artist, 'The Killers', 'the folder names the artist');
  assert.equal(killers.musicVideo?.artistId, null, 'no such artist in the music library');

  // The NFO's spelling differs ("ACDC"), the MusicBrainz id links it.
  const thunder = await item(byPath('Thunderstruck (1990).mkv'));
  assert.equal(thunder.musicVideo?.artistId, 'art-acdc');

  // A second scan leaves everything as it was (no NFO-only values lost, no duplicates).
  await scanLibrary('mv-lib');
  assert.equal((await item(byPath('Bad Romance.mp4'))).musicVideo?.album, 'The Fame Monster');
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM items WHERE library_id = 'mv-lib'")!.n, 5);
});

test('embedded tags are read when there is no NFO', { skip: !ffmpeg && 'ffmpeg not installed' }, async () => {
  const file = path.join(root, 'clip0001.mkv');
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:d=1', '-metadata', 'artist=Beyoncé', '-metadata', 'title=Halo',
    '-metadata', 'date=2008', '-c:v', 'mpeg4', '-y', file]);
  assert.equal(r.status, 0, String(r.stderr));
  await scanLibrary('mv-lib');
  const halo = await item(byPath('clip0001.mkv'));
  assert.equal(halo.title, 'Halo');
  assert.equal(halo.year, 2008);
  assert.equal(halo.musicVideo?.artistId, 'art-beyonce');
  // Unchanged file, not probed again: the tags are still used.
  await scanLibrary('mv-lib');
  assert.equal((await item(byPath('clip0001.mkv'))).musicVideo?.artist, 'Beyoncé');
});

test('the artist page lists their music videos (duets included), and a song finds its video', async () => {
  const gaga = await get<MusicVideosResponse>('/items/art-gaga/music-videos');
  assert.deepEqual(gaga.items.map((i) => i.title).sort(), ['Bad Romance (Official Music Video)', 'Telephone', 'Video Phone']);
  const acdc = await get<MusicVideosResponse>('/items/art-acdc/music-videos');
  assert.deepEqual(acdc.items.map((i) => i.title), ['Thunderstruck']);

  const song = await get<TrackMusicVideoResponse>('/items/trk-romance/music-video');
  assert.equal(song.item?.id, byPath('Bad Romance.mp4'), 'title matched ignoring "(Official Music Video)" and case');
  assert.equal((await get<TrackMusicVideoResponse>('/items/trk-other/music-video')).item, null);
});

test('a viewer without the music video library sees no videos on the artist page', async () => {
  const viewer = getUser((await createUser({ username: 'mv-viewer', password: 'pw-123456', libraryIds: ['mv-music'] })).id);
  const vt = issueToken(viewer.id, { deviceId: 'mv-v', deviceName: 'test', platform: 'web' }).token;
  const r = await app.inject({ method: 'GET', url: '/api/v1/items/art-gaga/music-videos', headers: { authorization: `Bearer ${vt}` } });
  assert.deepEqual(r.json().items, []);
  const s = await app.inject({ method: 'GET', url: '/api/v1/items/trk-romance/music-video', headers: { authorization: `Bearer ${vt}` } });
  assert.equal(s.json().item, null);
});

test('library browsing sorts by artist', () => {
  const list = queryItems(admin, { libraryId: 'mv-lib', type: 'video', sort: 'artist', limit: 50 }).items.map((i) => i.musicVideo?.artist);
  const key = (a: string | undefined) => (a ?? '').toLowerCase();
  const sorted = [...list].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  assert.deepEqual(list, sorted);
  assert.equal(list[0], 'ACDC');
  assert.equal(list[list.length - 1], 'The Killers');
});

test('Home: "Recently added music videos", newest first, and the per-library row', () => {
  db.run("UPDATE items SET added_at = '2030-01-01T00:00:00.000Z' WHERE id = ?", byPath('Mr. Brightside.mkv'));
  updateBranding({
    homeRows: [
      { id: 'mv', type: 'musicvideos', enabled: true, title: '', limit: 20 },
      { id: 'recent', type: 'library-recent', enabled: true, title: '', limit: 20 },
    ],
  });
  const rows = buildHome(admin);
  const mv = rows.find((r) => r.id === 'mv');
  assert.ok(mv, 'row present');
  assert.equal(mv.items[0]!.title, 'Mr. Brightside');
  assert.equal(mv.titleKey, 'home.row.musicVideos');
  assert.deepEqual(mv.link, { libraryId: 'mv-lib', sort: 'addedAt' });
  const perLib = rows.find((r) => r.id === 'recent:mv-lib');
  assert.ok(perLib?.items.every((i) => i.type === 'video'));
  assert.ok(buildHome(admin, 'tv').some((r) => r.id === 'recent:mv-lib'), 'TVs show the library\'s row');
});
