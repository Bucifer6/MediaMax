/** Jellyfin apps: artists, similar songs and instant mix (Vibe's radio). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { seedMusic } = await import('./fixtures/jellyfin/music.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'ma-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const m = seedMusic('ma');
const G = (id: string) => toGuid('item', id);
const viewer = await createUser({ username: 'ma-user', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(viewer.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
const kid = await createUser({ username: 'ma-kid', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(kid.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
db.run('UPDATE users SET hide_explicit = 1 WHERE id = ?', kid.id);
const tok = issueToken(viewer.id, { deviceId: 'ma-1', deviceName: 'TV', platform: 'androidtv' }).token;
const kidTok = issueToken(kid.id, { deviceId: 'ma-2', deviceName: 'TV', platform: 'androidtv' }).token;
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });
const names = (b: any) => b.Items.map((i: any) => i.Name);

test('album artists and artists of a music library', async () => {
  const L = toGuid('library', m.lib);
  for (const p of ['/Artists/AlbumArtists', '/Artists']) {
    const r = (await get(`${p}?ParentId=${L}&SortBy=SortName`)).json();
    assert.deepEqual(names(r), ['Alpha Band', 'Beta Singer', 'Charlie Feature']);
    assert.ok(r.Items.every((i: any) => i.Type === 'MusicArtist'));
  }
  assert.deepEqual(names((await get(`/Artists?ParentId=${L}&SearchTerm=alp`)).json()), ['Alpha Band']);
  assert.deepEqual(names((await get(`/Artists?ParentId=${L}&NameStartsWith=B`)).json()), ['Beta Singer']);
  const p2 = (await get(`/Artists/AlbumArtists?ParentId=${L}&SortBy=SortName&StartIndex=1&Limit=1`)).json();
  assert.deepEqual([names(p2), p2.TotalRecordCount, p2.StartIndex], [['Beta Singer'], 3, 1]);
  assert.ok(!names((await get('/Artists')).json()).includes('Secret Artist'));
  assert.deepEqual(names((await get(`/Artists?ParentId=${L}&NameStartsWithOrGreater=b&NameLessThan=c`)).json()), ['Beta Singer']);
  assert.deepEqual(names((await get(`/Artists?ParentId=${G(m.al1)}`)).json()), []);
});
test('artist by name, any case; hidden or unknown is 404', async () => {
  const a = (await get('/Artists/alpha%20band')).json();
  assert.equal(a.Id, G(m.arA)); assert.equal(a.Type, 'MusicArtist');
  for (const n of ['Secret%20Artist', 'Nobody']) assert.equal((await get(`/Artists/${n}`)).statusCode, 404);
  assert.equal((await get('/Artists/Secret%20Artist/Images/Primary/0')).statusCode, 404);
});
test('instant mix from a song, album, artist and genre; the song seed comes first', async () => {
  const s = (await get(`/Items/${G(m.t1)}/InstantMix?Limit=10`)).json();
  assert.equal(s.Items[0].Id, G(m.t1));
  assert.ok(s.Items.length <= 10 && s.Items.every((i: any) => i.Type === 'Audio'));
  for (const u of [`/Albums/${G(m.al1)}/InstantMix`, `/Artists/${G(m.arA)}/InstantMix`, '/MusicGenres/Rock/InstantMix', `/MusicGenres/InstantMix?id=${toGuid('genre', 'Rock')}`])
    assert.ok((await get(u)).json().TotalRecordCount > 0, u);
  for (const k of ['Items', 'TotalRecordCount', 'StartIndex']) assert.ok(k in s, k); // BaseItemDtoQueryResult
});
test("instant mix keeps to Vibe's rules", async () => {
  const banned = new Set([G(m.tX), G(m.tS)]);
  for (const u of [`/Items/${G(m.t1)}/InstantMix?Limit=200`, `/Artists/${G(m.arA)}/InstantMix`, '/MusicGenres/Rock/InstantMix'])
    assert.ok((await get(u)).json().Items.every((i: any) => !banned.has(i.Id)), u);
  assert.ok((await get(`/Albums/${G(m.al1)}/InstantMix`, kidTok)).json().Items.every((i: any) => i.Id !== G(m.tE)));
  assert.equal((await get(`/Items/${G(m.tS)}/InstantMix`)).statusCode, 404);
  assert.deepEqual((await get('/MusicGenres/Secretgenre/InstantMix')).json().Items, []);
  assert.ok((await get(`/Items/${G(m.t1)}/InstantMix?Limit=500`)).json().Items.length <= 200);
});
test('similar songs for a song; albums and artists answer too', async () => {
  const r = (await get(`/Items/${G(m.t1)}/Similar?Limit=5`)).json();
  assert.ok(r.Items.every((i: any) => i.Id !== G(m.t1) && i.Id !== G(m.tX) && i.Id !== G(m.tS)));
  for (const u of [`/Albums/${G(m.al1)}/Similar`, `/Artists/${G(m.arA)}/Similar`]) assert.equal((await get(u)).statusCode, 200, u);
  assert.equal((await get(`/Albums/${G(m.alS)}/Similar`)).statusCode, 404);
});
