/** Jellyfin apps: the Playlists view, playlist members and edit permissions, Liked Songs. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid, fromGuid, pruneJellyfinIds } = await import('../src/services/jellyfin/ids.ts');
const { createContainer, updatePlaylist, setFavorite } = await import('../src/services/items.ts');
const { likedPlaylistId } = await import('../src/services/music/liked.ts');
const { seedMusic } = await import('./fixtures/jellyfin/music.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'pl-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const m = seedMusic('pl');
const G = (id: string) => toGuid('item', id);
const owner = await createUser({ username: 'pl-owner', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(owner.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
const other = await createUser({ username: 'pl-other', password: 'pass1234', libraryIds: [m.lib] } as any);
const loner = await createUser({ username: 'pl-loner', password: 'pass1234', libraryIds: [] } as any);
const tok = issueToken(owner.id, { deviceId: 'pl-1', deviceName: 'TV', platform: 'androidtv' }).token;
const lonerTok = issueToken(loner.id, { deviceId: 'pl-2', deviceName: 'TV', platform: 'androidtv' }).token;
const me = toGuid('user', owner.id);
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });
const post = (url: string, body: unknown, t = tok) => app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': t }, payload: body as any });
const names = (b: any) => b.Items.map((i: any) => i.Name);

const road = createContainer('playlist', 'Road Trip', owner.id, [m.t2, m.t1, m.tX]);
const secretMix = createContainer('playlist', 'Secret Mix', other.id, [m.t3]);
const party = createContainer('playlist', 'Party', other.id, [m.t3, m.tS]);
updatePlaylist(other, party, { shared: true });
setFavorite(other, m.t2, true);
const otherLiked = likedPlaylistId(other.id)!;
const now = new Date().toISOString();
const daily = 'pl-daily';
db.insert('items', { id: daily, library_id: null, type: 'playlist', title: 'Daily Mix 1', sort_title: 'daily mix 1', added_at: now, updated_at: now, owner_id: owner.id, generated: 'daily-mix-1', playlist_kind: 'music' });
const films = createContainer('playlist', 'Films', owner.id, [], undefined, undefined, 'video');

test("the Playlists view lists own, made-for-you and shared playlists, never someone else's private one", async () => {
  const view = (await get('/UserViews')).json().Items.find((i: any) => i.CollectionType === 'playlists');
  assert.equal(view.Id, toGuid('view', 'playlists'));
  for (const u of [`/Items?ParentId=${view.Id}`, '/Items?IncludeItemTypes=Playlist&Recursive=true&SortBy=DateCreated&SortOrder=Descending']) {
    const ids = (await get(u)).json().Items.map((i: any) => i.Id);
    for (const x of [road, party, otherLiked, daily, films]) assert.ok(ids.includes(G(x)), `${u} ${x}`);
    assert.ok(!ids.includes(G(secretMix)), u);
  }
  const music = (await get(`/Items?ParentId=${toGuid('library', m.lib)}&IncludeItemTypes=Playlist`)).json().Items.map((i: any) => i.Id);
  assert.ok(music.includes(G(road)) && !music.includes(G(films)));
  assert.equal((await get(`/Items/${view.Id}`)).json().Name, 'Playlists');
  assert.ok(!(await get('/UserViews', lonerTok)).json().Items.some((i: any) => i.CollectionType === 'playlists'));
  assert.equal((await get('/Items?IncludeItemTypes=Playlist&Recursive=true', lonerTok)).json().TotalRecordCount, 0);
  // an untyped or mixed query never lists a playlist with nothing the viewer may see
  assert.deepEqual((await get('/Items?Recursive=true&SearchTerm=Secret%20Mix')).json().Items, []);
  assert.deepEqual((await get('/Items?IncludeItemTypes=Playlist,Audio&Recursive=true&SearchTerm=Party', lonerTok)).json().Items, []);
  assert.deepEqual(names((await get('/Items?Recursive=true&SearchTerm=Party')).json()), ['Party']);
});
test('members in playlist order, hidden ones left out, PlaylistItemId set', async () => {
  const r = (await get(`/Playlists/${G(road)}/Items`)).json();
  assert.deepEqual(names(r), ['First', 'Second']);
  assert.equal(r.TotalRecordCount, 2);
  assert.ok(r.Items.every((i: any) => i.PlaylistItemId === i.Id));
  assert.deepEqual(names((await get(`/Items?ParentId=${G(road)}`)).json()), ['First', 'Second']);
  assert.deepEqual((await get(`/Playlists/${G(party)}`)).json(), { OpenAccess: true, Shares: [], ItemIds: [G(m.t3)] });
  for (const u of [`/Playlists/${G(secretMix)}`, `/Playlists/${G(secretMix)}/Items`, `/Playlists/${G(m.t1)}`]) assert.equal((await get(u)).statusCode, 404, u);
});
test('who may edit: the website offers only these in Add to playlist', async () => {
  assert.deepEqual((await get(`/Playlists/${G(road)}/Users/${me}`)).json(), { UserId: me, CanEdit: true });
  for (const x of [party, otherLiked, daily]) assert.equal((await get(`/Playlists/${G(x)}/Users/${me}`)).json().CanEdit, false, x);
  assert.equal((await get(`/Playlists/${G(road)}/Users/${toGuid('user', other.id)}`)).statusCode, 404);
  assert.deepEqual((await get(`/Playlists/${G(road)}/Users`)).json(), []);
});
test('Liked Songs: a heart in a Jellyfin app is a Liked Song in Vibe', async () => {
  assert.equal((await post(`/UserFavoriteItems/${G(m.t3)}`, {})).statusCode, 200);
  const liked = likedPlaylistId(owner.id)!;
  assert.ok(names((await get(`/Playlists/${G(liked)}/Items`)).json()).includes('Third'));
  assert.ok(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsFavoriteOrLikes')).json()).includes('Third'));
  const dto = (await get(`/Items/${G(liked)}`)).json();
  assert.equal(dto.CanDelete, false); assert.equal(dto.MediaType, 'Audio');
});
test('playlist DTO and shapes (OpenAPI field names)', async () => {
  const p = (await get(`/Items/${G(road)}`)).json();
  assert.deepEqual([p.Type, p.IsFolder, p.MediaType, p.CanDelete], ['Playlist', true, 'Audio', true]);
  assert.equal((await get(`/Items/${G(party)}`)).json().CanDelete, false);
  for (const k of ['OpenAccess', 'Shares', 'ItemIds']) assert.ok(k in (await get(`/Playlists/${G(road)}`)).json(), k);
  for (const k of ['UserId', 'CanEdit']) assert.ok(k in (await get(`/Playlists/${G(road)}/Users/${me}`)).json(), k);
});
test('prune never removes the Playlists view GUID', () => {
  const g = toGuid('view', 'playlists');
  pruneJellyfinIds();
  assert.deepEqual(fromGuid(g), { kind: 'view', vibeId: 'playlists' });
});
