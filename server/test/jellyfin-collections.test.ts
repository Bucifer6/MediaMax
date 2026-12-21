/** Jellyfin apps: collections (BoxSets) and the Collections view. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid, fromGuid, pruneJellyfinIds } = await import('../src/services/jellyfin/ids.ts');
const { createContainer } = await import('../src/services/items.ts');

const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
const admin = await createUser({ username: 'jfc-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const [id, name] of [['jfc-movies', 'Movies'], ['jfc-secret', 'Secret']] as const) {
  db.insert('libraries', { id, name, type: 'movies', paths: '[]', created_at: now });
}
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
item('m1', { library_id: 'jfc-movies', type: 'movie', title: 'M1' });
item('m2', { library_id: 'jfc-movies', type: 'movie', title: 'M2' });
item('s1', { library_id: 'jfc-secret', type: 'movie', title: 'S1' });
const trilogy = createContainer('collection', 'Trilogy', null, ['m1', 'm2']);
const secretSet = createContainer('collection', 'Secret set', null, ['s1']);

const viewer = await createUser({ username: 'jfc-viewer', password: 'pass1234', libraryIds: ['jfc-movies'] } as any);
const nobody = await createUser({ username: 'jfc-nobody', password: 'pass1234', libraryIds: [] } as any);
const tok = issueToken(viewer.id, { deviceId: 'jfc-1', deviceName: 'TV', platform: 'androidtv' }).token;
const nobodyTok = issueToken(nobody.id, { deviceId: 'jfc-2', deviceName: 'TV', platform: 'androidtv' }).token;
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });

test('a collection lists its members', async () => {
  const r = (await get(`/Items?ParentId=${toGuid('item', trilogy)}`)).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name).sort(), ['M1', 'M2']);
  assert.equal(r.TotalRecordCount, 2);
});
test("a library's BoxSet tab shows collections with a visible member there", async () => {
  const r = (await get(`/Items?ParentId=${toGuid('library', 'jfc-movies')}&IncludeItemTypes=BoxSet&Recursive=true`)).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name), ['Trilogy']);
});
test('collections with no visible member are never listed by name, with or without a parent', async () => {
  const all = (await get('/Items?IncludeItemTypes=BoxSet&Recursive=true')).json();
  assert.deepEqual(all.Items.map((i: any) => i.Name), ['Trilogy']);
  assert.equal(all.TotalRecordCount, 1);
  assert.deepEqual((await get('/Items?IncludeItemTypes=BoxSet&Recursive=true&SearchTerm=secret')).json().Items, []);
  assert.deepEqual((await get('/Items?IncludeItemTypes=BoxSet&Recursive=true&SearchTerm=TRIL')).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.deepEqual((await get('/Items?IncludeItemTypes=BoxSet&Recursive=true', nobodyTok)).json().Items, []);
});
test('mixed-type and untyped queries never list a hidden collection', async () => {
  for (const url of ['/Items?IncludeItemTypes=Movie,BoxSet&Recursive=true&SearchTerm=secret', '/Items?Recursive=true&SearchTerm=secret']) {
    assert.deepEqual((await get(url)).json().Items, [], url);
  }
  assert.deepEqual((await get('/Items?IncludeItemTypes=Movie,BoxSet&Recursive=true&SearchTerm=TRIL')).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.deepEqual((await get('/Items?Recursive=true&SearchTerm=TRIL')).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.deepEqual((await get('/Items?Recursive=true&SearchTerm=secret', nobodyTok)).json().Items, []);
});
test('BoxSet and Collections-view lists honour the usual filters', async () => {
  const names = async (url: string) => (await get(url)).json().Items.map((i: any) => i.Name);
  assert.deepEqual(await names('/Items?IncludeItemTypes=BoxSet&Recursive=true&Filters=IsFavorite'), []);
  assert.deepEqual(await names(`/Items?ParentId=${toGuid('view', 'collections')}&IsFavorite=true`), []);
  assert.deepEqual(await names(`/Items?ParentId=${toGuid('view', 'collections')}&NameStartsWith=Z`), []);
  assert.deepEqual(await names('/Items?IncludeItemTypes=BoxSet&Recursive=true&NameStartsWith=T'), ['Trilogy']);
  assert.deepEqual(await names(`/Items?IncludeItemTypes=BoxSet&Recursive=true&ExcludeItemIds=${toGuid('item', trilogy)}`), []);
  db.run('INSERT OR REPLACE INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', viewer.id, trilogy);
  assert.deepEqual(await names('/Items?IncludeItemTypes=BoxSet&Recursive=true&Filters=IsFavorite'), ['Trilogy']);
  assert.deepEqual(await names(`/Items?ParentId=${toGuid('view', 'collections')}&IsFavorite=true`), ['Trilogy']);
  db.run('DELETE FROM user_data WHERE user_id = ? AND item_id = ?', viewer.id, trilogy);
});
test('the Collections view: listed when there is something to show, browsable, resolvable', async () => {
  const v = (await get('/UserViews')).json().Items.find((i: any) => i.CollectionType === 'boxsets');
  assert.equal(v.Id, toGuid('view', 'collections'));
  for (const k of ['Id', 'ServerId', 'Name', 'Type', 'CollectionType', 'IsFolder', 'ImageTags', 'BackdropImageTags']) assert.ok(k in v, k);
  assert.equal(v.Type, 'CollectionFolder');
  assert.deepEqual((await get(`/Items?ParentId=${v.Id}`)).json().Items.map((i: any) => i.Name), ['Trilogy']);
  assert.equal((await get(`/Items/${v.Id}`)).json().Name, 'Collections');
  assert.ok(!(await get('/UserViews', nobodyTok)).json().Items.some((i: any) => i.CollectionType === 'boxsets'));
  assert.ok((await get(`/Users/${toGuid('user', viewer.id)}/Views`)).json().Items.some((i: any) => i.CollectionType === 'boxsets'));
});
test('a hidden collection shows nothing; Items/{id}/Collections; hidden item 404', async () => {
  assert.equal((await get(`/Items?ParentId=${toGuid('item', secretSet)}`)).json().TotalRecordCount, 0);
  const r = (await get(`/Items/${toGuid('item', 'm1')}/Collections`)).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name), ['Trilogy']);
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in r, k);
  assert.equal((await get(`/Items/${toGuid('item', 's1')}/Collections`)).statusCode, 404);
});
test('prune never removes the view GUID', () => {
  const g = toGuid('view', 'collections');
  pruneJellyfinIds();
  assert.deepEqual(fromGuid(g), { kind: 'view', vibeId: 'collections' });
});
