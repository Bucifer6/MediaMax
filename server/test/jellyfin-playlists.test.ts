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

const hdr = () => ({ 'x-emby-token': tok });
const members = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);
const { vibeIdOf } = await import('../src/services/jellyfin/ids.ts');

test('create from the website and from the query form; hidden songs skipped; kind checked', async () => {
  const r = await post('/Playlists', { Name: 'New One', Ids: [G(m.t1), G(m.t2)], UserId: me, MediaType: 'Audio', IsPublic: true });
  assert.equal(r.statusCode, 200);
  const id = vibeIdOf(r.json().Id, 'item')!;
  assert.deepEqual(members(id), [m.t1, m.t2]);
  assert.equal(db.get<{ shared: number; playlist_kind: string }>('SELECT shared, playlist_kind FROM items WHERE id = ?', id)!.playlist_kind, 'music');
  assert.equal(db.get<{ shared: number }>('SELECT shared FROM items WHERE id = ?', id)!.shared, 1);
  for (const k of ['Id']) assert.ok(k in r.json(), k); // PlaylistCreationResult
  const q = vibeIdOf((await post(`/Playlists?name=Q&ids=${G(m.t1)},${G(m.t3)}&userId=${me}`, {})).json().Id, 'item')!;
  assert.deepEqual(members(q), [m.t1, m.t3]);
  const h = vibeIdOf((await post('/Playlists', { Name: 'H', Ids: [G(m.tS), G(m.tX), G(m.t1)] })).json().Id, 'item')!;
  assert.deepEqual(members(h), [m.t1]);
  assert.equal((await post('/Playlists', { Name: 'V', Ids: [G(m.t1)], MediaType: 'Video' })).statusCode, 400);
  const x = await post('/Playlists', { Name: 'X', UserId: toGuid('user', other.id) });
  assert.equal(x.statusCode, 403); assert.equal(x.json().Message, 'Manage this in Vibe: /playlists');
});
test('add, position, move and remove; odd entries ignored (Review Focus 5)', async () => {
  const p = G(road);
  assert.equal((await post(`/Playlists/${p}/Items?ids=${G(m.t3)},${G(m.t3)},${'f'.repeat(32)},${toGuid('library', m.lib)}&userId=${me}`, {})).statusCode, 204);
  assert.equal(members(road).filter((x) => x === m.t3).length, 1);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['First', 'Second', 'Third']);
  await post(`/Playlists/${p}/Items?ids=${G(m.t5)}&position=0`, {});
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Pop Song', 'First', 'Second', 'Third']);
  assert.equal((await post(`/Playlists/${p}/Items/${G(m.t3)}/Move/1`, {})).statusCode, 204);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Pop Song', 'Third', 'First', 'Second']);
  await post(`/Playlists/${p}/Items/${G(m.t5)}/Move/99`, {});
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()).at(-1), 'Pop Song');
  assert.equal((await post(`/Playlists/${p}/Items/${G(m.tS)}/Move/0`, {})).statusCode, 404);
  assert.equal((await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${p}/Items?EntryIds=${G(m.t1)}&EntryIds=${G(m.t2)}`, headers: hdr() })).statusCode, 204);
  assert.deepEqual(names((await get(`/Playlists/${p}/Items`)).json()), ['Third', 'Pop Song']);
  assert.ok(members(road).includes(m.tX)); // a member the owner can't see now stays
});
test('nobody else changes it: shared, Liked Songs, made for you, private (Review Focus 3)', async () => {
  const before = (x: string) => JSON.stringify(members(x));
  for (const x of [party, otherLiked, likedPlaylistId(owner.id)!, daily]) {
    const snap = before(x);
    const codes = [
      (await post(`/Playlists/${G(x)}/Items?ids=${G(m.t1)}`, {})).statusCode,
      (await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${G(x)}/Items?entryIds=${G(m.t3)}`, headers: hdr() })).statusCode,
      (await post(`/Playlists/${G(x)}`, { Name: 'Mine now' })).statusCode,
      (await app.inject({ method: 'DELETE', url: `/jellyfin/Items/${G(x)}`, headers: hdr() })).statusCode,
    ];
    assert.ok(codes.every((s) => s === 403), `${x} ${codes}`);
    assert.equal(before(x), snap, x);
  }
  assert.equal((await post(`/Playlists/${G(secretMix)}/Items?ids=${G(m.t1)}`, {})).statusCode, 404);
});
test('rename, share and replace members', async () => {
  assert.equal((await post(`/Playlists/${G(road)}`, { Name: 'Renamed', IsPublic: true, Users: [{ UserId: 'x', CanEdit: true }] })).statusCode, 204);
  assert.deepEqual({ ...db.get('SELECT title, shared FROM items WHERE id = ?', road) }, { title: 'Renamed', shared: 1 });
  await post(`/Playlists/${G(road)}`, { Ids: [G(m.t3)] });
  assert.deepEqual(names((await get(`/Playlists/${G(road)}/Items`)).json()), ['Third']);
  assert.ok(members(road).includes(m.tX)); // replacing keeps the member the owner can't see now
  const r = await post(`/Playlists/${G(road)}/Users/${toGuid('user', other.id)}`, { CanEdit: true });
  assert.equal(r.statusCode, 403); assert.equal(r.json().Message, 'Manage this in Vibe: /playlists');
});
test('odd bodies and indexes are 4xx, never a 500; a smart playlist is filled by its rules', async () => {
  const p = G(road);
  for (const i of ['abc', '-1', '1.5']) assert.equal((await post(`/Playlists/${p}/Items/${G(m.t3)}/Move/${i}`, {})).statusCode, 400, i);
  for (const body of [{ Name: 5 }, { Ids: {} }, { Ids: [5, null] }]) {
    const code = (await post(`/Playlists/${p}`, body)).statusCode;
    assert.ok(code >= 400 && code < 500, JSON.stringify(body));
    const c2 = (await post('/Playlists', { Name: 'Odd', ...body })).statusCode;
    assert.ok(c2 >= 400 && c2 < 500, JSON.stringify(body));
  }
  const smart = createContainer('playlist', 'Smart', owner.id, []);
  db.run('UPDATE items SET smart = ? WHERE id = ?', JSON.stringify({ rules: [] }), smart);
  for (const r of [
    await post(`/Playlists/${G(smart)}/Items?ids=${G(m.t1)}`, {}),
    await post(`/Playlists/${G(smart)}`, { Ids: [G(m.t1)] }),
    await app.inject({ method: 'DELETE', url: `/jellyfin/Playlists/${G(smart)}/Items?entryIds=${G(m.t1)}`, headers: hdr() }),
  ]) assert.equal(r.statusCode, 400);
  assert.deepEqual(members(smart), []);
});
test('MediaType Audio with podcast episodes makes a podcasts playlist', async () => {
  const pe = 'pl-pe1';
  const t = new Date().toISOString();
  db.insert('items', { id: pe, library_id: m.lib, type: 'podcastepisode', title: 'Episode', sort_title: 'episode', added_at: t, updated_at: t });
  const r = await post('/Playlists', { Name: 'Pods', Ids: [toGuid('item', pe)], MediaType: 'Audio' });
  assert.equal(r.statusCode, 200);
  assert.equal(db.get<{ playlist_kind: string }>('SELECT playlist_kind FROM items WHERE id = ?', vibeIdOf(r.json().Id, 'item')!)!.playlist_kind, 'podcasts');
});
test('DELETE /Items: own playlists only', async () => {
  const id = vibeIdOf((await post('/Playlists', { Name: 'Bin me' })).json().Id, 'item')!;
  const del = (g: string) => app.inject({ method: 'DELETE', url: `/jellyfin/Items/${g}`, headers: hdr() });
  assert.equal((await del(G(id))).statusCode, 204);
  assert.equal(db.get('SELECT 1 FROM items WHERE id = ?', id), undefined);
  const t = await del(G(m.t1));
  assert.equal(t.statusCode, 403); assert.equal(t.json().Message, 'Manage this in Vibe: /');
  for (const g of [G(m.tS), G(secretMix), 'f'.repeat(32)]) assert.equal((await del(g)).statusCode, 404, g);
  // a library the viewer can see resolves, so it is a manage-in-Vibe answer; an unknown GUID stays 404
  const lib = await del(toGuid('library', m.lib));
  assert.equal(lib.statusCode, 403); assert.equal(lib.json().Message, 'Manage this in Vibe: /');
});
