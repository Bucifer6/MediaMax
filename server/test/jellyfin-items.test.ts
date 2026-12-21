/** Jellyfin apps: item and library DTOs, views, single items. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid, serverGuid } = await import('../src/services/jellyfin/ids.ts');
const { imageTag } = await import('../src/services/jellyfin/dto/item.ts');

const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
const admin = await createUser({ username: 'it-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const [id, name, type] of [['lm', 'Movies', 'movies'], ['ls', 'Shows', 'shows'], ['lx', 'Secret', 'movies']] as const) {
  db.insert('libraries', { id, name, type, paths: '[]', created_at: now });
}
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
item('m1', { library_id: 'lm', type: 'movie', title: 'Alpha', year: 2020, content_rating: 'PG', genres: '["Drama"]', studios: '["Acme"]', poster: null, release_date: '2020-05-01',
  people: JSON.stringify([{ name: 'Tom Hanks', role: 'Hero', kind: 'actor', imageUrl: null }]), external_ids: '{"tmdb":"11","imdb":"tt1"}' });
item('mr', { library_id: 'lm', type: 'movie', title: 'Gamma', content_rating: 'R' });
item('mx', { library_id: 'lx', type: 'movie', title: 'Hidden' });
item('show1', { library_id: 'ls', type: 'show', title: 'The Show', content_rating: 'PG' });
item('s1', { library_id: 'ls', type: 'season', title: 'Season 1', parent_id: 'show1', idx: 1, content_rating: 'PG' });
item('ep1', { library_id: 'ls', type: 'episode', title: 'Pilot', parent_id: 's1', grandparent_id: 'show1', idx: 1, parent_idx: 1, duration_ms: 1_800_000, content_rating: 'PG' });
item('ep2', { library_id: 'ls', type: 'episode', title: 'Two', parent_id: 's1', grandparent_id: 'show1', idx: 2, parent_idx: 1, duration_ms: 1_800_000, content_rating: 'PG' });
const limited = await createUser({ username: 'it-kid', password: 'pass1234', libraryIds: ['lm', 'ls'], maxContentRating: 'PG' } as any);
const tok = issueToken(limited.id, { deviceId: 'it-1', deviceName: 'TV', platform: 'androidtv' }).token;
db.run("INSERT INTO user_data (user_id, item_id, position_ms, played, play_count) VALUES (?, 'ep1', 600000, 0, 0)", limited.id);
const get = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });

test('imageTag takes the id.sig tail of a signed image url', () => {
  assert.equal(imageTag('/api/v1/images/abc.def'), 'abc.def');
  assert.equal(imageTag('https://x/y.jpg'), null);
  assert.equal(imageTag(null), null);
});

test('views list only allowed libraries, with collection types (and Live TV last)', async () => {
  for (const url of ['/UserViews', `/Users/${toGuid('user', limited.id)}/Views`]) {
    const b = (await get(url)).json();
    assert.equal(b.TotalRecordCount, 3);
    assert.deepEqual(b.Items.map((i: any) => i.CollectionType), ['movies', 'tvshows', 'livetv']);
    assert.equal(b.Items[0].Type, 'CollectionFolder');
  }
});

test('episode DTO: series/season links, ticks, user data', async () => {
  const e = (await get(`/Items/${toGuid('item', 'ep1')}`)).json();
  assert.equal(e.Type, 'Episode'); assert.equal(e.SeriesId, toGuid('item', 'show1')); assert.equal(e.SeasonId, toGuid('item', 's1'));
  assert.equal(e.SeriesName, 'The Show'); assert.equal(e.SeasonName, 'Season 1');
  assert.equal(e.RunTimeTicks, 1_800_000 * 10_000); assert.equal(e.UserData.ItemId, e.Id);
  assert.equal(e.UserData.PlaybackPositionTicks, 600_000 * 10_000);
  assert.ok(Array.isArray(e.MediaSources) && Array.isArray(e.MediaStreams));
  assert.match(e.DateCreated, /Z$/);
});

test('hidden items are 404 by GUID (Review Focus 3)', async () => {
  assert.equal((await get(`/Items/${toGuid('item', 'mx')}`)).statusCode, 404);
  assert.equal((await get(`/Items/${toGuid('item', 'mr')}`)).statusCode, 404);
  assert.equal((await get(`/Items/${'0'.repeat(32)}`)).statusCode, 404);
  assert.equal((await get('/Items/nonsense')).statusCode, 404);
  assert.equal((await get(`/Items/${toGuid('library', 'lx')}`)).statusCode, 404);
});

test('person, genre and library GUIDs resolve', async () => {
  const p = (await get(`/Items/${toGuid('person', 'Tom Hanks')}`)).json();
  assert.equal(p.Type, 'Person'); assert.equal(p.Name, 'Tom Hanks');
  assert.equal((await get(`/Items/${toGuid('genre', 'Drama')}`)).json().Type, 'Genre');
  assert.equal((await get(`/Items/${toGuid('studio', 'Acme')}`)).json().Type, 'Studio');
  const l = (await get(`/Items/${toGuid('library', 'lm')}`)).json();
  assert.equal(l.Type, 'CollectionFolder'); assert.equal(l.CollectionType, 'movies');
  const root = (await get('/Items/Root')).json();
  assert.equal(root.Id, serverGuid()); assert.equal(root.Type, 'UserRootFolder');
});

test('required BaseItemDto / UserItemDataDto keys present', async () => {
  const m = (await get(`/Users/${toGuid('user', limited.id)}/Items/${toGuid('item', 'm1')}`)).json();
  for (const k of ['Id', 'Type', 'Name', 'ServerId', 'IsFolder', 'MediaType', 'ImageTags', 'BackdropImageTags', 'UserData', 'GenreItems', 'Studios', 'People']) assert.ok(k in m, k);
  for (const k of ['PlaybackPositionTicks', 'PlayCount', 'IsFavorite', 'Played', 'Key', 'ItemId']) assert.ok(k in m.UserData, k);
  assert.equal(m.MediaType, 'Video'); assert.equal(m.ProviderIds.Tmdb, '11');
  assert.equal(m.People[0].Type, 'Actor'); assert.equal(m.People[0].Id, toGuid('person', 'Tom Hanks'));
  assert.equal(m.PremiereDate.slice(0, 10), '2020-05-01');
});

test('an item with no logo or thumb has no null in ImageTags or backdrop arrays', async () => {
  const m = (await get(`/Items/${toGuid('item', 'm1')}`)).json();
  assert.ok(!('Logo' in m.ImageTags)); assert.ok(Object.values(m.ImageTags).every((v) => typeof v === 'string'));
  assert.ok(m.BackdropImageTags.every((v: unknown) => typeof v === 'string'));
});

test('GET /Items/{id}/Ancestors: closest first, never a parent or library the viewer cannot see', async () => {
  const r = (await get(`/Items/${toGuid('item', 'ep1')}/Ancestors`));
  assert.equal(r.statusCode, 200);
  const a = r.json();
  assert.deepEqual(a.map((x: any) => x.Name), ['Season 1', 'The Show', 'Shows']);
  assert.deepEqual(a.map((x: any) => x.Id), [toGuid('item', 's1'), toGuid('item', 'show1'), toGuid('library', 'ls')]);
  for (const k of ['Id', 'Name', 'Type']) assert.ok(k in a[0], k);
  assert.deepEqual((await get(`/Items/${toGuid('item', 'm1')}/Ancestors`)).json().map((x: any) => x.Name), ['Movies']);
  // A PG episode of an R-rated show: the show stays hidden from the restricted profile.
  item('showR', { library_id: 'ls', type: 'show', title: 'Rated Show', content_rating: 'R' });
  item('sR', { library_id: 'ls', type: 'season', title: 'Season R', parent_id: 'showR', idx: 1, content_rating: 'PG' });
  item('epR', { library_id: 'ls', type: 'episode', title: 'Clean Ep', parent_id: 'sR', grandparent_id: 'showR', idx: 1, parent_idx: 1, content_rating: 'PG' });
  const hidden = (await get(`/Items/${toGuid('item', 'epR')}/Ancestors`)).json().map((x: any) => x.Name);
  assert.deepEqual(hidden, ['Season R', 'Shows']);
  // A collection whose row sits in a library the profile may not see: no parents, and never that library.
  item('colx', { library_id: 'lx', type: 'collection', title: 'Box' });
  db.insert('collection_items', { collection_id: 'colx', item_id: 'm1', sort: 0 });
  const col = await get(`/Items/${toGuid('item', 'colx')}/Ancestors`);
  assert.equal(col.statusCode, 200);
  assert.deepEqual(col.json(), []);
  assert.equal((await get(`/Items/${toGuid('item', 'mx')}/Ancestors`)).statusCode, 404);
  assert.equal((await get(`/Items/${toGuid('item', 'mr')}/Ancestors`)).statusCode, 404);
  assert.deepEqual((await get(`/Items/${toGuid('genre', 'Drama')}/Ancestors`)).json(), []);
  db.run("DELETE FROM collection_items WHERE collection_id = 'colx'");
  db.run("DELETE FROM items WHERE id IN ('colx','epR','sR','showR')");
});
