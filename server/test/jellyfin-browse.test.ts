/** Jellyfin apps: browsing lists. */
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
const admin = await createUser({ username: 'br-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
for (const [id, name, type] of [['lm', 'Movies', 'movies'], ['ls', 'Shows', 'shows'], ['lx', 'Secret', 'movies']] as const) {
  db.insert('libraries', { id, name, type, paths: '[]', created_at: now });
}
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
item('m1', { library_id: 'lm', type: 'movie', title: 'Alpha', year: 2020, content_rating: 'PG', genres: '["Drama"]',
  people: JSON.stringify([{ name: 'Tom Hanks', role: 'Hero', kind: 'actor', imageUrl: null }]) });
item('m2', { library_id: 'lm', type: 'movie', title: 'Beta', year: 2021, content_rating: 'PG', genres: '["Comedy"]' });
item('mr', { library_id: 'lm', type: 'movie', title: 'Gamma', content_rating: 'R', genres: '["Drama"]',
  people: JSON.stringify([{ name: 'Rita Hidden', role: 'x', kind: 'actor', imageUrl: null }]) });
item('mx', { library_id: 'lx', type: 'movie', title: 'Hidden', content_rating: 'PG' });
item('show1', { library_id: 'ls', type: 'show', title: 'The Show', content_rating: 'PG' });
item('s1', { library_id: 'ls', type: 'season', title: 'Season 1', parent_id: 'show1', idx: 1, content_rating: 'PG' });
item('s2', { library_id: 'ls', type: 'season', title: 'Season 2', parent_id: 'show1', idx: 2, content_rating: 'PG' });
item('ep1', { library_id: 'ls', type: 'episode', title: 'Pilot', parent_id: 's1', grandparent_id: 'show1', idx: 1, parent_idx: 1, content_rating: 'PG' });
item('ep2', { library_id: 'ls', type: 'episode', title: 'Two', parent_id: 's1', grandparent_id: 'show1', idx: 2, parent_idx: 1, content_rating: 'PG' });
item('ep3', { library_id: 'ls', type: 'episode', title: 'Three', parent_id: 's2', grandparent_id: 'show1', idx: 1, parent_idx: 2, content_rating: 'PG' });
item('showx', { library_id: 'lx', type: 'show', title: 'Hidden Show', content_rating: 'PG' });
item('epx', { library_id: 'lx', type: 'episode', title: 'Hidden Ep', parent_id: 'showx', grandparent_id: 'showx', idx: 1, parent_idx: 1 });
const limited = await createUser({ username: 'br-kid', password: 'pass1234', libraryIds: ['lm', 'ls'], maxContentRating: 'PG' } as any);
const tok = issueToken(limited.id, { deviceId: 'br-1', deviceName: 'TV', platform: 'androidtv' }).token;
const get = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': tok } });
const G = (id: string) => toGuid('item', id);
const names = (b: any) => b.Items.map((i: any) => i.Name);

test('library browse: Movies with sort and paging', async () => {
  const b = (await get(`/Items?ParentId=${toGuid('library', 'lm')}&IncludeItemTypes=Movie&SortBy=SortName&Limit=1`)).json();
  assert.equal(b.Items.length, 1); assert.equal(b.TotalRecordCount, 2); assert.equal(b.StartIndex, 0); assert.equal(b.Items[0].Name, 'Alpha');
  const p2 = (await get(`/Users/${toGuid('user', limited.id)}/Items?parentId=${toGuid('library', 'lm')}&includeItemTypes=Movie&sortBy=SortName&sortOrder=Descending&startIndex=1&limit=1`)).json();
  assert.equal(p2.Items[0].Name, 'Alpha'); assert.equal(p2.StartIndex, 1);
  assert.deepEqual(names((await get(`/Items?IncludeItemTypes=Series,Movie,Nonsense&Recursive=true`)).json()).sort(), ['Alpha', 'Beta', 'The Show']);
  assert.equal((await get(`/Items?IncludeItemTypes=Nonsense`)).json().TotalRecordCount, 0);
  const rec = (await get(`/Items?ParentId=${toGuid('library', 'ls')}&Recursive=true`)).json();
  assert.deepEqual(names(rec), ['The Show']);
});

test('search: recursive with searchTerm finds the episode by title', async () => {
  const b = (await get('/Items?Recursive=true&SearchTerm=pilot')).json();
  assert.deepEqual(names(b), ['Pilot']); assert.equal(b.Items[0].Type, 'Episode');
});

test('resume and next up reflect Vibe user_data', async () => {
  db.run("INSERT OR REPLACE INTO user_data (user_id, item_id, position_ms, played, play_count) VALUES (?, 'ep2', 600000, 0, 0)", limited.id);
  for (const url of ['/UserItems/Resume', `/Users/${toGuid('user', limited.id)}/Items/Resume`]) {
    assert.deepEqual(names((await get(url)).json()), ['Two']);
  }
  assert.equal((await get('/UserItems/Resume?MediaTypes=Audio')).json().TotalRecordCount, 0);
  db.run("DELETE FROM user_data WHERE user_id = ?", limited.id);
  db.run("INSERT INTO user_data (user_id, item_id, position_ms, played, play_count, last_played_at) VALUES (?, 'ep1', 0, 1, 1, ?)", limited.id, now);
  assert.deepEqual(names((await get('/Shows/NextUp')).json()), ['Two']);
  assert.deepEqual(names((await get(`/Shows/NextUp?SeriesId=${G('show1')}`)).json()), ['Two']);
  assert.equal((await get(`/Shows/NextUp?SeriesId=${G('showx')}`)).json().TotalRecordCount, 0);
  const filt = (await get('/Items?Recursive=true&Filters=IsPlayed&IncludeItemTypes=Episode')).json();
  assert.deepEqual(names(filt), ['Pilot']);
  db.run("INSERT OR REPLACE INTO user_data (user_id, item_id, position_ms, played, play_count) VALUES (?, 'ep3', 5000, 0, 0)", limited.id);
  assert.deepEqual(names((await get('/Items?Recursive=true&IncludeItemTypes=Episode&Filters=IsResumable')).json()), ['Three']);
});

test('Latest is a plain array (Review: R1)', async () => {
  const libGuid = toGuid('library', 'lm');
  const a = (await get(`/Items/Latest?ParentId=${libGuid}`)).json();
  assert.ok(Array.isArray(a)); assert.equal(a.length, 2);
  assert.ok(Array.isArray((await get('/Items/Latest')).json()));
  assert.ok(Array.isArray((await get(`/Users/${toGuid('user', limited.id)}/Items/Latest`)).json()));
  assert.equal((await get('/Items/Latest')).statusCode, 200);
  assert.deepEqual((await get(`/Items/Latest?ParentId=${toGuid('library', 'lx')}`)).json(), []);
});

test('Episodes by seasonId, by season number and all', async () => {
  const base = `/Shows/${G('show1')}/Episodes`;
  assert.deepEqual(names((await get(`${base}?SeasonId=${G('s1')}`)).json()), ['Pilot', 'Two']);
  assert.deepEqual(names((await get(`${base}?Season=2`)).json()), ['Three']);
  assert.deepEqual(names((await get(base)).json()), ['Pilot', 'Two', 'Three']);
  assert.deepEqual(names((await get(`${base}?StartItemId=${G('ep2')}`)).json()), ['Two', 'Three']);
  const paged = (await get(`${base}?StartIndex=1&Limit=1`)).json();
  assert.deepEqual(names(paged), ['Two']); assert.equal(paged.TotalRecordCount, 3);
  assert.deepEqual(names((await get(`/Shows/${G('show1')}/Seasons`)).json()), ['Season 1', 'Season 2']);
});

test('Latest with Limit=-1 or Limit=abc is clamped, not the whole library or a 500', async () => {
  for (const l of ['-1', 'abc', '0', '1000000']) {
    const r = await get(`/Items/Latest?ParentId=${toGuid('library', 'lm')}&Limit=${l}`);
    assert.equal(r.statusCode, 200, l); assert.ok(Array.isArray(r.json()) && r.json().length >= 1 && r.json().length <= 100);
  }
  assert.equal((await get(`/Items/Latest?ParentId=${toGuid('library', 'lm')}&Limit=-1`)).json().length, 1);
});

test('hidden item never appears in any list or via Similar/Episodes of a hidden show (Review Focus 3)', async () => {
  const all = (await get('/Items?Recursive=true&Limit=500')).json();
  for (const n of ['Gamma', 'Hidden', 'Hidden Show', 'Hidden Ep']) assert.ok(!names(all).includes(n), n);
  assert.equal((await get(`/Shows/${G('showx')}/Episodes`)).statusCode, 404);
  assert.equal((await get(`/Shows/${G('showx')}/Seasons`)).statusCode, 404);
  assert.equal((await get(`/Items/${G('mx')}/Similar`)).statusCode, 404);
  assert.equal((await get(`/Items/${G('mr')}/Similar`)).statusCode, 404);
  assert.equal((await get(`/Items/${G('mx')}/SpecialFeatures`)).statusCode, 404);
  const sim = (await get(`/Items/${G('m1')}/Similar`)).json();
  assert.ok(!names(sim).includes('Gamma'));
  const byIds = (await get(`/Items?Ids=${G('mx')},${G('m1')}`)).json();
  assert.deepEqual(names(byIds), ['Alpha']);
  assert.equal((await get('/Persons?SearchTerm=Rita')).json().TotalRecordCount, 0);
  assert.ok(!JSON.stringify((await get('/Genres')).json()).includes('Hidden'));
});

test('personIds and genreIds filter', async () => {
  assert.deepEqual(names((await get(`/Items?Recursive=true&PersonIds=${toGuid('person', 'Tom Hanks')}`)).json()), ['Alpha']);
  assert.deepEqual(names((await get(`/Items?Recursive=true&GenreIds=${toGuid('genre', 'Comedy')}&IncludeItemTypes=Movie`)).json()), ['Beta']);
  assert.deepEqual(names((await get(`/Items?Recursive=true&Genres=Drama&IncludeItemTypes=Movie`)).json()), ['Alpha']);
  assert.deepEqual(names((await get('/Items?Recursive=true&Years=2021&IncludeItemTypes=Movie')).json()), ['Beta']);
  assert.deepEqual(names((await get('/Items?Recursive=true&NameStartsWith=b&IncludeItemTypes=Movie')).json()), ['Beta']);
  assert.deepEqual(names((await get(`/Items?Recursive=true&IncludeItemTypes=Movie&ExcludeItemIds=${G('m1')}`)).json()), ['Beta']);
  const people = (await get('/Persons?SearchTerm=tom')).json();
  assert.deepEqual(names(people), ['Tom Hanks']); assert.equal(people.Items[0].Type, 'Person');
  assert.equal((await get('/Persons')).json().TotalRecordCount, 0);
  assert.deepEqual(names((await get('/Genres?SearchTerm=dra')).json()), ['Drama']);
});

test('small stubs', async () => {
  assert.equal((await get('/Studios')).json().TotalRecordCount, 0);
  assert.deepEqual((await get(`/Items/${G('m1')}/LocalTrailers`)).json(), []);
  assert.equal((await get(`/Items/${G('m1')}/Intros`)).json().TotalRecordCount, 0);
  assert.deepEqual((await get(`/Items/${G('m1')}/SpecialFeatures`)).json(), []);
  assert.equal((await get('/Shows/Upcoming')).json().TotalRecordCount, 0);
  assert.equal((await get(`/MediaSegments/${G('m1')}`)).json().TotalRecordCount, 0);
  const dp = (await get('/DisplayPreferences/home?client=emby')).json();
  assert.equal(dp.Id, 'home'); assert.equal(dp.ScrollDirection, 'Horizontal');
  assert.equal((await app.inject({ method: 'POST', url: '/jellyfin/DisplayPreferences/home', headers: { 'x-emby-token': tok }, payload: {} })).statusCode, 204);
  assert.ok(Array.isArray((await get('/Items/Filters')).json().Genres));
  assert.equal((await get('/Items/Filters2')).json().Genres[0].Name, 'Comedy');
});

test('PersonIds and IsResumable follow the same filter rules as plain lists', async () => {
  const hanks = JSON.stringify([{ name: 'Tom Hanks', role: 'Hero', kind: 'actor', imageUrl: null }]);
  item('m9', { library_id: 'lm', type: 'movie', title: '1917', original_title: 'Zeitgeist', content_rating: 'PG', people: hanks });
  const pid = toGuid('person', 'Tom Hanks');
  assert.deepEqual(names((await get(`/Items?Recursive=true&PersonIds=${pid}&NameStartsWith=%23`)).json()), ['1917']);
  assert.deepEqual(names((await get(`/Items?Recursive=true&PersonIds=${pid}&SearchTerm=zeitgeist`)).json()), ['1917']);
  // A show counts as played when all its episodes are; resumable and person filters must not change that.
  db.run("DELETE FROM user_data WHERE user_id = ?", limited.id);
  for (const e of ['ep1', 'ep2', 'ep3']) db.run("INSERT INTO user_data (user_id, item_id, position_ms, played, play_count) VALUES (?, ?, 0, 1, 1)", limited.id, e);
  db.run("UPDATE user_data SET position_ms = 5000, played = 1 WHERE user_id = ? AND item_id = 'ep3'", limited.id);
  assert.deepEqual(names((await get('/Items?Recursive=true&IncludeItemTypes=Series&Filters=IsPlayed')).json()), ['The Show']);
  assert.deepEqual(names((await get('/Items?Recursive=true&IncludeItemTypes=Series&Filters=IsPlayed,IsResumable')).json()), []);
  // No types: the default top-level set and the extras exclusion apply to PersonIds too.
  item('xv', { library_id: 'lm', type: 'video', title: 'Extra', parent_id: 'm1', content_rating: 'PG', people: hanks });
  assert.deepEqual(names((await get(`/Items?Recursive=true&PersonIds=${pid}`)).json()), ['1917', 'Alpha']);
  db.run("DELETE FROM user_data WHERE user_id = ?", limited.id);
  db.run("DELETE FROM items WHERE id IN ('m9','xv')");
});

test('shows sorted by DatePlayed,SortName use the date of their last watched episode', async () => {
  item('show2', { library_id: 'ls', type: 'show', title: 'Zebra Show', content_rating: 'PG' });
  db.run("INSERT OR REPLACE INTO user_data (user_id, item_id, position_ms, played, play_count, last_played_at) VALUES (?, 'ep1', 0, 1, 1, ?)", limited.id, '2026-06-01T00:00:00Z');
  try {
    assert.deepEqual(names((await get('/Items?IncludeItemTypes=Series&Recursive=true&SortBy=DatePlayed,SortName&SortOrder=Descending')).json()), ['The Show', 'Zebra Show']);
  } finally {
    db.run("DELETE FROM user_data WHERE user_id = ?", limited.id);
    db.run("DELETE FROM items WHERE id = 'show2'");
  }
});

test('MediaTypes: Photo lists photos, unknown values are ignored', async () => {
  db.insert('libraries', { id: 'lp', name: 'Photos', type: 'photos', paths: '[]', created_at: now });
  item('ph1', { library_id: 'lp', type: 'photo', title: 'Beach' });
  item('pv1', { library_id: 'lp', type: 'video', title: 'Clip' });
  const adminTok = issueToken(admin.id, { deviceId: 'br-2', deviceName: 'Web', platform: 'web' }).token;
  const aget = (url: string) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': adminTok } });
  const P = toGuid('library', 'lp');
  assert.deepEqual(names((await aget(`/Items?ParentId=${P}&Recursive=true&MediaTypes=Photo&SortBy=SortName`)).json()), ['Beach']);
  assert.deepEqual(names((await aget(`/Items?ParentId=${P}&Recursive=true&MediaTypes=Photo,Video&SortBy=SortName`)).json()), ['Beach', 'Clip']);
  assert.deepEqual(names((await aget(`/Items?ParentId=${P}&Recursive=true&MediaTypes=Book&SortBy=SortName`)).json()), ['Beach', 'Clip']);
  assert.deepEqual(names((await aget(`/Items?ParentId=${P}&Recursive=true&MediaTypes=Video,Book&SortBy=SortName`)).json()), ['Clip']);
});
