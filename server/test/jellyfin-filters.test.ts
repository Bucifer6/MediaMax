/** Jellyfin apps: filter values per library, studios, years and ratings, and Resume and Next Up paging. */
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
const admin = await createUser({ username: 'jff-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const id of ['jff-m', 'jff-x', 'jff-r']) db.insert('libraries', { id, name: id, type: 'movies', paths: '[]', created_at: now });
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), type: 'movie', ...o });
const movie = (id: string, lib: string, year: number, rating: string, genres: string[], studios: string[]) =>
  item(id, { library_id: lib, title: id, year, content_rating: rating, genres: JSON.stringify(genres), studios: JSON.stringify(studios) });
movie('A', 'jff-m', 2019, 'PG', ['Drama'], ['Big Studio']);
movie('B', 'jff-m', 2021, 'R', ['Action'], ['Small, Co']);
movie('C', 'jff-m', 2020, 'PG', ['Action', 'Drama'], []);
movie('D', 'jff-m', 2018, 'PG', ['Gore'], ['Gore Inc']);
movie('X', 'jff-x', 1999, 'NC-17', ['Horror'], ['Secret Studio']);
for (const id of ['R1', 'R2', 'R3']) item(id, { library_id: 'jff-r', title: id });

const viewer = await createUser({ username: 'jff-viewer', password: 'pass1234', libraryIds: ['jff-m'] } as any);
const pg = await createUser({ username: 'jff-pg', password: 'pass1234', libraryIds: ['jff-m'], maxContentRating: 'PG', blockedTags: ['Gore'] } as any);
const res = await createUser({ username: 'jff-res', password: 'pass1234', libraryIds: ['jff-r'] } as any);
['R1', 'R2', 'R3'].forEach((id, n) =>
  db.run('INSERT INTO user_data (user_id, item_id, position_ms, played, play_count, last_played_at) VALUES (?, ?, ?, 0, 0, ?)', res.id, id, (n + 1) * 1000, now));
const tokOf = (id: string, dev: string) => issueToken(id, { deviceId: dev, deviceName: 'TV', platform: 'androidtv' }).token;
const tok = tokOf(viewer.id, 'jff-1');
const pgTok = tokOf(pg.id, 'jff-2');
const resTok = tokOf(res.id, 'jff-3');
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });
const names = (b: any) => b.Items.map((i: any) => i.Name);

const L = toGuid('library', 'jff-m');
test('Filters: genres, years and ratings of this library only', async () => {
  const f = (await get(`/Items/Filters?ParentId=${L}&IncludeItemTypes=Movie`)).json();
  for (const k of ['Genres', 'Tags', 'OfficialRatings', 'Years']) assert.ok(k in f, k);
  assert.deepEqual(f, { Genres: ['Action', 'Drama', 'Gore'], Years: [2021, 2020, 2019, 2018], OfficialRatings: ['PG', 'R'], Tags: [] });
  assert.deepEqual((await get('/Items/Filters')).json().Years, [2021, 2020, 2019, 2018]); // never 1999
  const f2 = (await get(`/Items/Filters2?ParentId=${L}`)).json();
  for (const k of ['Genres', 'Tags', 'AudioLanguages', 'SubtitleLanguages']) assert.ok(k in f2, k);
  assert.deepEqual(f2.Genres.map((x: any) => x.Name), ['Action', 'Drama', 'Gore']);
  assert.deepEqual((await get(`/Items/Filters?ParentId=${toGuid('library', 'jff-x')}`)).json(), { Genres: [], Years: [], OfficialRatings: [], Tags: [] });
});
test('rating limit and blocked tag: no R, no 2021 (R only), no Gore, no studios of hidden titles (Review Focus 3)', async () => {
  assert.deepEqual((await get(`/Items/Filters?ParentId=${L}`, pgTok)).json(), { Genres: ['Action', 'Drama'], Years: [2020, 2019], OfficialRatings: ['PG'], Tags: [] });
  assert.deepEqual((await get(`/Items/Filters2?ParentId=${L}`, pgTok)).json().Genres.map((x: any) => x.Name), ['Action', 'Drama']);
  assert.deepEqual((await get('/Studios', pgTok)).json().Items.map((x: any) => x.Name), ['Big Studio']);
});
test('the website filter dialog: | lists, every year, ratings, studios', async () => {
  const q = (s: string) => get(`/Items?ParentId=${L}&IncludeItemTypes=Movie&Recursive=true&SortBy=SortName&${s}`);
  assert.deepEqual(names((await q('Genres=Drama|Action')).json()), ['A', 'B', 'C']);
  assert.deepEqual(names((await q('Years=2019,2020')).json()), ['A', 'C']);
  assert.deepEqual(names((await q('OfficialRatings=R')).json()), ['B']);
  assert.deepEqual(names((await q(`StudioIds=${toGuid('studio', 'Small, Co')}`)).json()), ['B']);
  assert.equal((await q(`StudioIds=${'f'.repeat(32)}`)).json().TotalRecordCount, 0);
});
test('Studios: visible ones only, searchable and paged', async () => {
  const s = (await get('/Studios')).json();
  assert.deepEqual(s.Items.map((x: any) => [x.Name, x.Type]), [['Big Studio', 'Studio'], ['Gore Inc', 'Studio'], ['Small, Co', 'Studio']]);
  assert.deepEqual((await get('/Studios?SearchTerm=big')).json().Items.map((x: any) => x.Name), ['Big Studio']);
  const p = (await get('/Studios?StartIndex=5&Limit=1')).json();
  assert.deepEqual([p.Items, p.TotalRecordCount], [[], 3]);
});
test('Resume and Next Up page past the first page (Review Focus 5)', async () => {
  const p1 = (await get('/UserItems/Resume?StartIndex=1&Limit=1', resTok)).json();
  assert.deepEqual([p1.Items.length, p1.StartIndex, p1.TotalRecordCount], [1, 1, 3]);
  const end = (await get('/UserItems/Resume?StartIndex=3&Limit=1', resTok)).json();
  assert.deepEqual([end.Items, end.TotalRecordCount], [[], 3]);
  for (const l of ['0', '-1']) assert.equal((await get(`/UserItems/Resume?Limit=${l}`, resTok)).statusCode, 200, l);
  assert.equal((await get('/Shows/NextUp?StartIndex=50&Limit=10', resTok)).json().Items.length, 0);
});
