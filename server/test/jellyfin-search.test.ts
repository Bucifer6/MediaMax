/** Jellyfin apps: search (the People, Videos and Live TV rows, excluded types, /Search/Hints, /Persons paging). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createContainer } = await import('../src/services/items.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { liveFixture } = await import('./fixtures/jellyfin/live.ts');

const app = await buildApp();
after(() => app.close());

// The fixture also turns the Jellyfin layer on.
const fx = await liveFixture(app, 'jfq');

const now = new Date().toISOString();
for (const [id, name] of [['jfq-lib', 'Search'], ['jfq-secret', 'Search Secret']] as const) {
  db.insert('libraries', { id, name, type: 'movies', paths: '[]', created_at: now });
}
const person = (name: string) => JSON.stringify([{ name, role: 'x', kind: 'actor', imageUrl: null }]);
const item = (id: string, o: Record<string, unknown>) =>
  db.insert('items', { id, added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
item('jfq-film', { library_id: 'jfq-lib', type: 'movie', title: 'Alpha Film', people: person('Ann Lee') });
item('jfq-show', { library_id: 'jfq-lib', type: 'show', title: 'Alpha Show', people: person('Anna Ray') });
item('jfq-clip', { library_id: 'jfq-lib', type: 'video', title: 'Alpha Clip' });
item('jfq-hidden', { library_id: 'jfq-secret', type: 'movie', title: 'Alpha Secret', people: person('Hidden Person') });
item('jfq-rated', { library_id: 'jfq-lib', type: 'movie', title: 'Beta Rated', content_rating: 'R', people: person('Rex Only') });
item('jfq-gore', { library_id: 'jfq-lib', type: 'movie', title: 'Beta Gore', genres: '["Gore"]', people: person('Gina Gore') });
// item_people rows: the items trigger fills them for movies and shows; add any it did not.
for (const [id, name] of [['jfq-film', 'Ann Lee'], ['jfq-show', 'Anna Ray'], ['jfq-hidden', 'Hidden Person'], ['jfq-rated', 'Rex Only'], ['jfq-gore', 'Gina Gore']]) {
  if (!db.get('SELECT 1 FROM item_people WHERE item_id = ? AND name = ?', id, name)) {
    db.insert('item_people', { item_id: id, name, kind: 'actor', ord: 0 });
  }
}
createContainer('collection', 'Alpha Set', null, ['jfq-hidden']);

// The fixture owns the names jfq-viewer and the like, so these two have their own.
const viewer = await createUser({ username: 'jfq-search', password: 'pass1234', libraryIds: ['jfq-lib'], allowLiveTv: true } as any);
const tok = issueToken(viewer.id, { deviceId: 'jfq-1', deviceName: 'TV', platform: 'androidtv' }).token;
const pg = await createUser({ username: 'jfq-search-pg', password: 'pass1234', libraryIds: ['jfq-lib'], maxContentRating: 'PG', blockedTags: ['Gore'] } as any);
const pgTok = issueToken(pg.id, { deviceId: 'jfq-2', deviceName: 'TV', platform: 'androidtv' }).token;
const noLiveTok = fx.tok.noLive;
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });

test('the People row (Android TV): includeItemTypes=Person', async () => {
  const r = (await get('/Items?searchTerm=ann&includeItemTypes=Person&recursive=true&limit=25')).json();
  assert.deepEqual(r.Items.map((i: any) => [i.Name, i.Type]), [['Ann Lee', 'Person'], ['Anna Ray', 'Person']]);
  assert.deepEqual((await get('/Items?searchTerm=hidden&includeItemTypes=Person')).json().Items, []);
});
test('the Videos row: mediaTypes=Video minus Movie, Episode, TvChannel', async () => {
  const r = (await get('/Items?searchTerm=alpha&mediaTypes=Video&excludeItemTypes=Movie,Episode,TvChannel&recursive=true')).json();
  assert.deepEqual(r.Items.map((i: any) => i.Name), ['Alpha Clip']);
  assert.deepEqual((await get('/Items?searchTerm=alpha&includeItemTypes=Movie&excludeItemTypes=Movie')).json().Items, []);
});
test('Live TV rows: channels and programmes, only with Live TV', async () => {
  const ch = (await get('/Items?searchTerm=one&includeItemTypes=TvChannel')).json().Items;
  assert.deepEqual([ch.map((i: any) => i.Name).sort(), [...new Set(ch.map((i: any) => i.Type))]], [['One', 'Radio One'], ['TvChannel']]);
  assert.deepEqual((await get('/Items?searchTerm=evening&includeItemTypes=LiveTvProgram')).json().Items.map((i: any) => i.Name), ['Evening News']);
  assert.deepEqual((await get('/Items?searchTerm=secret&includeItemTypes=TvChannel')).json().Items, []); // hidden category
  assert.deepEqual((await get('/Items?searchTerm=one&includeItemTypes=TvChannel', noLiveTok)).json().Items, []);
});
test('Live TV programme rows honour IsMovie, IsSeries, IsNews, IsKids and IsSports, as the website search page asks', async () => {
  const names = async (flags: string) =>
    (await get(`/Items?searchTerm=i&includeItemTypes=LiveTvProgram${flags}`)).json().Items.map((i: any) => i.Name).sort();
  const all = await names('');
  for (const n of ['Big Film', 'Cartoon Time', 'Detective', 'Evening News']) assert.ok(all.includes(n), n);
  assert.deepEqual(await names('&isMovie=true'), ['Big Film']);
  assert.ok(!(await names('&isMovie=false')).includes('Big Film'));
  assert.deepEqual(await names('&isNews=true'), ['Evening News']);
  assert.deepEqual(await names('&isKids=true'), ['Cartoon Time']);
  assert.deepEqual([...new Set(await names('&isSeries=true&isMovie=false&isNews=false&isKids=false&isSports=false'))], ['Detective']);
  // The website's Programs row: every flag false.
  const plain = await names('&isMovie=false&isSeries=false&isNews=false&isKids=false&isSports=false');
  for (const n of ['Big Film', 'Cartoon Time', 'Detective', 'Evening News']) assert.ok(!plain.includes(n), n);
});
test('/Search/Hints: shape, people, types, paging', async () => {
  const r = (await get('/Search/Hints?searchTerm=alpha')).json();
  for (const k of ['SearchHints', 'TotalRecordCount']) assert.ok(k in r, k);
  for (const k of ['Id', 'ItemId', 'Name', 'Type', 'MediaType', 'Artists']) assert.ok(k in r.SearchHints[0], k);
  assert.deepEqual(r.SearchHints.map((h: any) => h.Name).sort(), ['Alpha Clip', 'Alpha Film', 'Alpha Show']);
  assert.deepEqual((await get('/Search/Hints?searchTerm=ann')).json().SearchHints.map((h: any) => [h.Name, h.Type]),
    [['Alpha Film', 'Movie'], ['Alpha Show', 'Series'], ['Ann Lee', 'Person'], ['Anna Ray', 'Person']]); // items (searchItems' order), then people
  assert.deepEqual((await get('/Search/Hints?searchTerm=ann&includePeople=false')).json().SearchHints.map((h: any) => h.Type), ['Movie', 'Series']);
  assert.deepEqual((await get('/Search/Hints?searchTerm=alpha&includeItemTypes=Series')).json().SearchHints.map((h: any) => h.Name), ['Alpha Show']);
  const p = (await get('/Search/Hints?searchTerm=alpha&startIndex=1&limit=1')).json();
  assert.equal(p.SearchHints.length, 1);
  assert.equal(p.TotalRecordCount, 3);
  assert.deepEqual((await get('/Search/Hints?searchTerm=')).json(), { SearchHints: [], TotalRecordCount: 0 });
  assert.deepEqual((await get(`/Search/Hints?searchTerm=ann&ParentId=${toGuid('library', 'jfq-secret')}`)).json(), { SearchHints: [], TotalRecordCount: 0 });
});
test('nothing hidden leaks through any search (Review Focus 3)', async () => {
  for (const u of ['/Search/Hints?searchTerm=secret', '/Search/Hints?searchTerm=alpha%20set', '/Search/Hints?searchTerm=hidden',
    '/Items?searchTerm=alpha%20set&includeItemTypes=BoxSet&recursive=true', '/Items?searchTerm=secret&recursive=true',
    '/Items?searchTerm=hidden&includeItemTypes=Person', '/Persons?searchTerm=hidden']) {
    const body = JSON.stringify((await get(u)).json());
    for (const bad of ['Alpha Secret', 'Alpha Set', 'Hidden Person']) assert.ok(!body.includes(bad), `${u}: ${bad}`);
  }
});
test('rating limits and blocked tags hold in every search (Review Focus 3)', async () => {
  // The viewer (no limits) sees both, so the PG user's empty answers are the rules at work.
  assert.deepEqual((await get('/Search/Hints?searchTerm=beta')).json().SearchHints.map((h: any) => h.Name).sort(), ['Beta Gore', 'Beta Rated']);
  for (const u of ['/Search/Hints?searchTerm=beta', '/Search/Hints?searchTerm=rex', '/Search/Hints?searchTerm=gina',
    '/Items?searchTerm=beta&recursive=true', '/Items?searchTerm=rex&includeItemTypes=Person', '/Items?searchTerm=gina&includeItemTypes=Person',
    '/Persons?searchTerm=rex', '/Persons?searchTerm=gina']) {
    const body = JSON.stringify((await get(u, pgTok)).json());
    for (const bad of ['Beta Rated', 'Beta Gore', 'Rex Only', 'Gina Gore']) assert.ok(!body.includes(bad), `${u}: ${bad}`);
  }
});
test('/Persons pages (Review Focus 5)', async () => {
  const r = (await get('/Persons?searchTerm=ann&startIndex=1&limit=1')).json();
  assert.deepEqual([r.Items.map((i: any) => i.Name), r.TotalRecordCount, r.StartIndex], [['Anna Ray'], 2, 1]);
  assert.deepEqual((await get('/Persons?searchTerm=ann&startIndex=9')).json().Items, []);
});
