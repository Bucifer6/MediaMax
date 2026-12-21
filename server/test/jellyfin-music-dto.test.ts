/** Jellyfin apps: music fields on items, and music genres. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { itemDto } = await import('../src/services/jellyfin/dto/item.ts');
const { getItem } = await import('../src/services/items.ts');
const { seedMusic } = await import('./fixtures/jellyfin/music.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'md-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const m = seedMusic('md');
const G = (id: string) => toGuid('item', id);
const viewer = await createUser({ username: 'md-user', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(viewer.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
const kid = await createUser({ username: 'md-kid', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(kid.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
db.run('UPDATE users SET hide_explicit = 1 WHERE id = ?', kid.id);
const tok = issueToken(viewer.id, { deviceId: 'md-1', deviceName: 'TV', platform: 'androidtv' }).token;
const kidTok = issueToken(kid.id, { deviceId: 'md-2', deviceName: 'TV', platform: 'androidtv' }).token;
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });

const minimal = (type: string) => {
  const id = `md-min-${type}`;
  const now = new Date().toISOString();
  db.insert('items', { id, library_id: m.lib, type, title: type, sort_title: type, added_at: now, updated_at: now });
  return getItem(admin, id, false);
};

test('a track carries its album, album artist, performers and disc/track sort name (Review Focus 4)', async () => {
  const t = (await get(`/Items/${G(m.t1)}`)).json();
  assert.equal(t.Type, 'Audio'); assert.equal(t.MediaType, 'Audio');
  assert.equal(t.Album, 'First Album'); assert.equal(t.AlbumId, G(m.al1));
  assert.equal(t.AlbumArtist, 'Alpha Band');
  assert.deepEqual(t.AlbumArtists, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.deepEqual(t.ArtistItems, [{ Name: 'Alpha Band', Id: G(m.arA) }, { Name: 'Beta Singer', Id: G(m.arB) }]);
  assert.deepEqual(t.Artists, ['Alpha Band', 'Beta Singer', 'Gamma Guest']);
  assert.equal(t.IndexNumber, 2); assert.equal(t.ParentIndexNumber, 1);
  assert.equal(t.SortName, '0001-0002 - second');
  assert.equal(t.NormalizationGain, -6.5);
  assert.equal(t.HasLyrics, false);
  assert.equal((await get(`/Items/${G(m.t0)}`)).json().SortName, '0000-0000 - bonus');
});
test('an artist the viewer cannot open is a name, never an ArtistItems entry', async () => {
  const t = (await get(`/Items/${G(m.t2)}`)).json();
  assert.deepEqual(t.ArtistItems, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.deepEqual(t.Artists, ['Alpha Band', 'Secret Artist']);
});
test('album and artist counts are what this viewer can see', async () => {
  const a = (await get(`/Items/${G(m.al1)}`)).json();
  assert.equal(a.Type, 'MusicAlbum'); assert.equal(a.IsFolder, true);
  assert.equal(a.AlbumArtist, 'Alpha Band'); assert.deepEqual(a.Artists, ['Alpha Band']);
  assert.deepEqual(a.AlbumArtists, [{ Name: 'Alpha Band', Id: G(m.arA) }]);
  assert.equal(a.SongCount, 5); assert.equal(a.CumulativeRunTimeTicks, 6_000_000_000);
  assert.equal((await get(`/Items/${G(m.al1)}`, kidTok)).json().SongCount, 4);
  assert.equal((await get(`/Items/${G(m.arA)}`)).json().AlbumCount, 1);
});
test('list pages carry performers (credits loaded once per page)', async () => {
  const r = (await get(`/Items?ParentId=${G(m.al1)}`)).json();
  assert.equal(r.Items.find((i: any) => i.Id === G(m.t1)).ArtistItems.length, 2);
});
test('music genres', async () => {
  const g = (await get(`/Genres?ParentId=${toGuid('library', m.lib)}`)).json();
  assert.ok(g.Items.length && g.Items.every((x: any) => x.Type === 'MusicGenre'));
  assert.ok(g.Items.some((x: any) => x.Name === 'Rock'));
  const one = (await get('/MusicGenres/rock')).json();
  assert.equal(one.Name, 'Rock'); assert.equal(one.Type, 'MusicGenre'); assert.equal(one.Id, toGuid('genre', 'Rock'));
  assert.equal((await get('/MusicGenres/Secretgenre')).statusCode, 404);
  assert.equal((await get('/MusicGenres/Blockedtag')).statusCode, 404);
});
test('every Type, CollectionType and MediaType we send is one Jellyfin 12.4 knows (Swiftfin rejects unknown values)', async () => {
  const KINDS = ['AggregateFolder', 'Audio', 'AudioBook', 'BasePluginFolder', 'Book', 'BoxSet', 'Channel', 'ChannelFolderItem', 'CollectionFolder', 'Episode', 'Folder', 'Genre', 'ManualPlaylistsFolder', 'Movie', 'LiveTvChannel', 'LiveTvProgram', 'MusicAlbum', 'MusicArtist', 'MusicGenre', 'MusicVideo', 'Person', 'Photo', 'PhotoAlbum', 'Playlist', 'PlaylistsFolder', 'Program', 'Recording', 'Season', 'Series', 'Studio', 'Trailer', 'TvChannel', 'TvProgram', 'UserRootFolder', 'UserView', 'Video', 'Year'];
  const COLLECTIONS = ['unknown', 'movies', 'tvshows', 'music', 'musicvideos', 'trailers', 'homevideos', 'boxsets', 'books', 'photos', 'livetv', 'playlists', 'folders'];
  const MEDIA = ['Unknown', 'Video', 'Audio', 'Photo', 'Book'];
  const all = [...(await get('/UserViews')).json().Items,
    ...(await get(`/Items?ParentId=${toGuid('library', m.lib)}&Recursive=true&IncludeItemTypes=MusicArtist,MusicAlbum,Audio`)).json().Items,
    ...(await get(`/Genres?ParentId=${toGuid('library', m.lib)}`)).json().Items];
  assert.ok(all.length > 3);
  for (const x of all) {
    assert.ok(KINDS.includes(x.Type), x.Type);
    if (x.CollectionType) assert.ok(COLLECTIONS.includes(x.CollectionType), x.CollectionType);
    if (x.MediaType) assert.ok(MEDIA.includes(x.MediaType), x.MediaType);
  }
});
test('podcast episodes and audiobook parts are Audio media', () => {
  for (const type of ['podcastepisode', 'bookpart'] as const) assert.equal((itemDto(minimal(type)) as any).MediaType, 'Audio', type);
});
test('NameGuidPair shape', async () => {
  for (const k of ['Name', 'Id']) assert.ok(k in (await get(`/Items/${G(m.t1)}`)).json().AlbumArtists[0], k);
});
