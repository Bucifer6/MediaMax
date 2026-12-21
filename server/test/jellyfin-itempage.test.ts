/** Jellyfin apps: item page stand-ins (intros, theme media, recommendations, genre/person/studio by name). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');

const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
const admin = await createUser({ username: 'ip-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const [id, name] of [['lv', 'Movies'], ['lh', 'Hidden']] as const) {
  db.insert('libraries', { id, name, type: 'movies', paths: '[]', created_at: now });
}
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, type: 'movie', sort_title: String(o.title).toLowerCase(), ...o });
item('a', { library_id: 'lv', title: 'A', genres: '["Drama"]', studios: '["Big Studio"]',
  people: JSON.stringify([{ name: 'Ann Lee', role: 'x', kind: 'actor', imageUrl: null }]) });
item('b', { library_id: 'lv', title: 'B', genres: '["Drama"]' });
item('h', { library_id: 'lh', title: 'H', genres: '["Secretgenre"]', studios: '["Hidden Studio"]',
  people: JSON.stringify([{ name: 'Hidden Person', role: 'x', kind: 'actor', imageUrl: null }]) });
const user = await createUser({ username: 'ip-user', password: 'pass1234', libraryIds: ['lv'] } as any);
const tok = issueToken(user.id, { deviceId: 'ip-1', deviceName: 'Web', platform: 'web' }).token;
const uid = toGuid('user', user.id);
const get = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });
const post = (url: string, payload: unknown) => app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': tok }, payload: payload as any });

test('intros alias and theme media', async () => {
  assert.deepEqual((await get(`/Users/${uid}/Items/${toGuid('item', 'a')}/Intros`)).json(), { Items: [], TotalRecordCount: 0, StartIndex: 0 });
  const t = (await get(`/Items/${toGuid('item', 'a')}/ThemeMedia?inheritFromParent=true`)).json();
  assert.equal(t.ThemeSongsResult.OwnerId, toGuid('item', 'a'));
  assert.equal((await get(`/Items/${toGuid('item', 'h')}/ThemeMedia`)).statusCode, 404);
  assert.equal((await get(`/Items/${toGuid('item', 'h')}/ThemeVideos`)).statusCode, 404);
});

test('recommendations: none before anything is watched, then similar to the last watched', async () => {
  assert.deepEqual((await get('/Movies/Recommendations?categoryLimit=6&ItemLimit=8')).json(), []);
  await post(`/UserPlayedItems/${toGuid('item', 'a')}`, {});
  const [r] = (await get('/Movies/Recommendations?categoryLimit=6&ItemLimit=8')).json();
  assert.equal(r.RecommendationType, 'SimilarToRecentlyPlayed');
  assert.equal(r.BaselineItemName, 'A');
  assert.equal(r.CategoryId, toGuid('item', 'a'));
  assert.ok(r.Items.length > 0);
  assert.ok(r.Items.every((i: any) => i.Id !== toGuid('item', 'h')));
  for (const k of ['Items', 'RecommendationType', 'BaselineItemName', 'CategoryId']) assert.ok(k in r, k); // RecommendationDto
  assert.deepEqual((await get(`/Movies/Recommendations?ParentId=${toGuid('library', 'lh')}`)).json(), []);
});

test('response shapes (OpenAPI field names)', async () => {
  const t = (await get(`/Items/${toGuid('item', 'a')}/ThemeMedia`)).json();
  for (const k of ['ThemeVideosResult', 'ThemeSongsResult', 'SoundtrackSongsResult']) assert.ok(k in t, k); // AllThemeMediaResult
  for (const r of [t.ThemeVideosResult, (await get(`/Items/${toGuid('item', 'a')}/ThemeSongs`)).json()])
    for (const k of ['Items', 'TotalRecordCount', 'StartIndex', 'OwnerId']) assert.ok(k in r, k); // ThemeMediaResult
});

test('genre, person and studio by name: only when visible', async () => {
  assert.equal((await get('/Genres/drama')).json().Name, 'Drama');
  assert.equal((await get('/Genres/Secretgenre')).statusCode, 404);
  assert.equal((await get('/Persons/Ann%20Lee')).json().Type, 'Person');
  assert.equal((await get('/Persons/Hidden%20Person')).statusCode, 404);
  assert.equal((await get('/Studios/Big%20Studio')).json().Type, 'Studio');
  assert.equal((await get('/Studios/Hidden%20Studio')).statusCode, 404);
  assert.equal((await get('/Studios/Nope')).statusCode, 404);
});
