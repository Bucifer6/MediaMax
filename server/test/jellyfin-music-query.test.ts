/** Jellyfin apps: /Items for music (album, artist and credit filters, music orders). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { createUser, issueToken, updateUser } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { setJellyfinEnabled } = await import('../src/services/jellyfin/settings.ts');
const { toGuid } = await import('../src/services/jellyfin/ids.ts');
const { musicOrder } = await import('../src/services/jellyfin/query.ts');
const { getBranding, updateBranding } = await import('../src/services/branding.ts');
const { seedMusic } = await import('./fixtures/jellyfin/music.ts');

const app = await buildApp();
after(() => app.close());

const admin = await createUser({ username: 'mq-admin', password: 'pass1234', isAdmin: true });
setJellyfinEnabled(true, admin);
const m = seedMusic('mq');
const G = (id: string) => toGuid('item', id);
const viewer = await createUser({ username: 'mq-user', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(viewer.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
const kid = await createUser({ username: 'mq-kid', password: 'pass1234', libraryIds: [m.lib] } as any);
await updateUser(kid.id, { blockedTags: ['Blockedtag'] } as any, admin.id);
db.run('UPDATE users SET hide_explicit = 1 WHERE id = ?', kid.id);
const tok = issueToken(viewer.id, { deviceId: 'mq-1', deviceName: 'TV', platform: 'androidtv' }).token;
const kidTok = issueToken(kid.id, { deviceId: 'mq-2', deviceName: 'TV', platform: 'androidtv' }).token;
const get = (url: string, t = tok) => app.inject({ url: `/jellyfin${url}`, headers: { 'x-emby-token': t } });
const post = (url: string, body: unknown, t = tok) => app.inject({ method: 'POST', url: `/jellyfin${url}`, headers: { 'x-emby-token': t }, payload: body as any });
const names = (b: any) => b.Items.map((i: any) => i.Name);

test('play album (Android TV): AlbumIds without ParentId, disc → track order, missing numbers first (Review Focus 4)', async () => {
  const u = `/Items?albumIds=${G(m.al1)}&mediaTypes=Audio&filters=IsNotFolder&recursive=true&sortBy=Album,ParentIndexNumber,IndexNumber,SortName`;
  assert.deepEqual(names((await get(u)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']);
  assert.deepEqual(names((await get(`/Items?ParentId=${G(m.al1)}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']);
  assert.deepEqual(names((await get(u, kidTok)).json()), ['Bonus', 'First', 'Second', 'Third']); // explicit hidden
});
test('artist pages: albums by ArtistIds and AlbumArtistIds, songs by recursive ParentId and by credits', async () => {
  const albums = `/Items?IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=PremiereDate,ProductionYear,SortName&SortOrder=Descending,Descending,Ascending`;
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arA)}`)).json()), ['First Album']);
  assert.deepEqual(names((await get(`${albums}&AlbumArtistIds=${G(m.arB)}`)).json()), ['Second Album']);
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arB)}`)).json()), ['Second Album', 'First Album']); // own album, then one with a credited song
  assert.equal((await get(`/Items?ParentId=${G(m.arA)}&Recursive=true&IncludeItemTypes=Audio`)).json().TotalRecordCount, 5);
  assert.deepEqual(names((await get(`/Items?ContributingArtistIds=${G(m.arB)}&IncludeItemTypes=Audio&Recursive=true`)).json()), ['Second']);
  assert.deepEqual(names((await get(`/Items?ContributingArtistIds=${G(m.arA)}&IncludeItemTypes=Audio&Recursive=true`)).json()), []);
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arC)}`)).json()), ['First Album']); // credited on Rude only
  assert.deepEqual(names((await get(`${albums}&ArtistIds=${G(m.arC)}`, kidTok)).json()), []); // Rude is hidden from the kid
  assert.deepEqual(names((await get(`/Items?ParentId=${G(m.al1)}&SortBy=SortName`)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']); // album parent, no types
});
test('songs tab: AlbumArtist, Album, SortName', async () => {
  const r = (await get(`/Items?ParentId=${toGuid('library', m.lib)}&IncludeItemTypes=Audio&Recursive=true&SortBy=AlbumArtist,Album,SortName`)).json();
  assert.deepEqual(names(r), ['Bonus', 'First', 'Second', 'Rude', 'Third', 'Pop Song']);
});
test('suggestions: most played and recently played', async () => {
  db.run('INSERT OR REPLACE INTO user_data (user_id, item_id, play_count, played, last_played_at) VALUES (?, ?, 5, 1, ?), (?, ?, 2, 1, ?)', viewer.id, m.t3, '2026-01-01T00:00:00Z', viewer.id, m.t5, '2026-02-01T00:00:00Z');
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsPlayed&SortBy=PlayCount&SortOrder=Descending')).json()), ['Third', 'Pop Song']);
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsPlayed&SortBy=DatePlayed&SortOrder=Descending')).json()), ['Pop Song', 'Third']);
});
test('favourites and several genres', async () => {
  await post(`/UserFavoriteItems/${G(m.t2)}`, {});
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&Filters=IsFavoriteOrLikes')).json()), ['First']);
  const r = (await get(`/Items?IncludeItemTypes=MusicAlbum&Recursive=true&GenreIds=${toGuid('genre', 'Rock')},${toGuid('genre', 'Pop')}&SortBy=SortName`)).json();
  assert.deepEqual(names(r), ['First Album', 'Second Album']);
});
test('odd id lists are ignored, never a 500 (Review Focus 5)', async () => {
  for (const ids of [toGuid('library', m.lib), 'zzz', 'f'.repeat(32), `${G(m.al1)}&AlbumIds=${G(m.al1)}`])
    assert.equal((await get(`/Items?AlbumIds=${ids}&IncludeItemTypes=Audio&Recursive=true`)).statusCode, 200, ids);
  assert.equal((await get(`/Items?AlbumIds=${toGuid('library', m.lib)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.equal((await get(`/Items?AlbumIds=${G(m.al1)},${G(m.al1)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 5);
});
test('Vibe rules: other library, blocked tag, music switched off', async () => {
  assert.equal((await get(`/Items?AlbumIds=${G(m.alS)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.equal((await get(`/Items?AlbumIds=${G(m.alX)}&IncludeItemTypes=Audio&Recursive=true`)).json().TotalRecordCount, 0);
  assert.ok(!names((await get(`/Items?ArtistIds=${G(m.arA)}&IncludeItemTypes=Audio&Recursive=true`)).json()).includes('Hidden Song'));
  const feats = getBranding().features;
  updateBranding({ features: { ...feats, music: false } });
  try { assert.equal((await get('/Items?IncludeItemTypes=Audio,MusicAlbum&Recursive=true')).json().TotalRecordCount, 0); }
  finally { updateBranding({ features: feats }); }
});
test('song lists wider than one album are alphabetical; one album keeps disc → track', async () => {
  assert.deepEqual(names((await get('/Items?IncludeItemTypes=Audio&Recursive=true&SortBy=SortName')).json()), ['Bonus', 'First', 'Pop Song', 'Rude', 'Second', 'Third']);
  assert.deepEqual(names((await get(`/Items?ParentId=${toGuid('library', m.lib)}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`)).json()), ['Bonus', 'First', 'Pop Song', 'Rude', 'Second', 'Third']);
  assert.deepEqual(names((await get(`/Items?ParentId=${G(m.arA)}&Recursive=true&IncludeItemTypes=Audio&SortBy=SortName`)).json()), ['Bonus', 'First', 'Rude', 'Second', 'Third']);
  assert.deepEqual(names((await get(`/Items?AlbumIds=${G(m.al1)}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`)).json()), ['Bonus', 'First', 'Second', 'Rude', 'Third']);
  assert.deepEqual(names((await get(`/Items?AlbumIds=${G(m.al1)},${G(m.al2)}&IncludeItemTypes=Audio&Recursive=true&SortBy=SortName`)).json()), ['Bonus', 'First', 'Pop Song', 'Rude', 'Second', 'Third']);
});
test('Album,SortName keeps two albums with the same title apart', async () => {
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'mq-gh', name: 'GH', type: 'music', paths: '[]', created_at: now });
  const it = (id: string, o: Record<string, unknown>) => db.insert('items', { id, library_id: 'mq-gh', added_at: now, updated_at: now, sort_title: String(o.title).toLowerCase(), ...o });
  it('mq-gh-a', { type: 'album', title: 'Greatest Hits', parent_id: m.arA });
  it('mq-gh-b', { type: 'album', title: 'Greatest Hits', parent_id: m.arB });
  it('mq-gh-a1', { type: 'track', title: 'Zed', parent_id: 'mq-gh-a', parent_idx: 1, idx: 1 });
  it('mq-gh-a2', { type: 'track', title: 'Apple', parent_id: 'mq-gh-a', parent_idx: 1, idx: 2 });
  it('mq-gh-b1', { type: 'track', title: 'Mango', parent_id: 'mq-gh-b', parent_idx: 1, idx: 1 });
  it('mq-gh-b2', { type: 'track', title: 'Banana', parent_id: 'mq-gh-b', parent_idx: 1, idx: 2 });
  const adminTok = issueToken(admin.id, { deviceId: 'mq-3', deviceName: 'TV', platform: 'androidtv' }).token;
  const r = (await get(`/Items?ParentId=${toGuid('library', 'mq-gh')}&IncludeItemTypes=Audio&Recursive=true&SortBy=Album,SortName`, adminTok)).json();
  assert.deepEqual(names(r), ['Zed', 'Apple', 'Mango', 'Banana']);
});
test('musicOrder', () => {
  assert.equal(musicOrder(['SortName'], [], false), null);
  assert.equal(musicOrder(['SortName'], [], true), 'COALESCE(i.parent_idx, 0) ASC, COALESCE(i.idx, 0) ASC, i.sort_title ASC');
  assert.equal(musicOrder(['DatePlayed', 'SortName'], ['Descending'], false), null);
  assert.equal(musicOrder(['ProductionYear', 'SortName'], ['Descending', 'Ascending'], false), 'COALESCE(i.year, 0) DESC, i.sort_title ASC');
  assert.equal(musicOrder(['PlayCount'], ['Descending'], false), 'COALESCE(ud.play_count, 0) DESC, i.sort_title ASC');
  assert.equal(musicOrder(['Album', 'SortName'], [], false), "CASE WHEN i.type = 'track' THEN p.sort_title ELSE i.sort_title END ASC, i.parent_id ASC, COALESCE(i.parent_idx, 0) ASC, COALESCE(i.idx, 0) ASC, i.sort_title ASC");
  assert.equal(musicOrder(['PlayCount', 'SortName'], ['Descending', 'Ascending'], false), 'COALESCE(ud.play_count, 0) DESC, i.sort_title ASC');
});
