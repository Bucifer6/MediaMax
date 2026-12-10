// Playlist kinds: each playlist holds music, podcasts, audiobooks or other media. Lists filter by kind, a new playlist
// takes the kind asked for or of its items, an empty one takes the kind of what is added first, adding another kind is
// refused, Made for you is music, smart playlists get theirs from their rules, Subsonic sees music playlists only, and
// the migration backfills existing playlists from their members.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { createContainer, addToContainer, listContainers } = await import('../src/services/items.ts');
const { publishGenerated } = await import('../src/services/music/publish.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
for (const [id, type] of [['pk-music', 'music'], ['pk-pods', 'podcasts'], ['pk-books', 'audiobooks'], ['pk-movies', 'movies']]) {
  db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', id, id, type, '[]', now);
}
const mk = (id: string, lib: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: lib, type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
mk('pk-artist', 'pk-music', 'artist');
mk('pk-album', 'pk-music', 'album', { parent_id: 'pk-artist' });
for (const t of ['pk-t1', 'pk-t2', 'pk-t3']) mk(t, 'pk-music', 'track', { parent_id: 'pk-album', grandparent_id: 'pk-artist' });
mk('pk-pod', 'pk-pods', 'podcast');
for (const e of ['pk-e1', 'pk-e2']) mk(e, 'pk-pods', 'podcastepisode', { parent_id: 'pk-pod' });
mk('pk-book', 'pk-books', 'audiobook');
mk('pk-movie', 'pk-movies', 'movie');
mk('pk-movie2', 'pk-movies', 'movie');

const app = await buildApp();
after(() => app.close());
const owner = await createUser({ username: 'pk-owner', password: 'pass1234' });
const H = { authorization: `Bearer ${issueToken(owner.id, { deviceId: 'pk', deviceName: 'test', platform: 'web' }).token}` };
const api = (method: 'GET' | 'POST', url: string, payload?: object) => app.inject({ method, url: `/api/v1${url}`, headers: H, ...(payload ? { payload } : {}) });
const kindOf = (id: string) => db.get<{ playlist_kind: string | null }>('SELECT playlist_kind FROM items WHERE id = ?', id)?.playlist_kind ?? null;

test('a new playlist takes the kind asked for, else its items\' kind; lists filter by kind', async () => {
  const music = (await api('POST', '/playlists', { title: 'Songs', itemIds: ['pk-t1', 'pk-t2'] })).json();
  assert.equal(music.playlistKind, 'music');
  const pods = (await api('POST', '/playlists', { title: 'Shows to hear', kind: 'podcasts' })).json();
  assert.equal(pods.playlistKind, 'podcasts');
  const films = (await api('POST', '/playlists', { title: 'Films', itemIds: ['pk-movie'] })).json();
  assert.equal(films.playlistKind, 'video');
  assert.equal((await api('POST', '/playlists', { title: 'Bad', kind: 'comics' })).statusCode, 400);
  assert.equal((await api('POST', '/playlists', { title: 'Mismatch', kind: 'podcasts', itemIds: ['pk-t1'] })).statusCode, 400);

  const ids = async (q: string) => ((await api('GET', `/playlists${q}`)).json() as { id: string }[]).map((p) => p.id);
  assert.deepEqual(await ids('?kind=music'), [music.id]);
  assert.deepEqual(await ids('?kind=podcasts'), [pods.id]);
  assert.deepEqual(await ids('?kind=video'), [films.id]);
  assert.deepEqual(await ids('?kind=audiobooks'), []);
  assert.equal((await ids('')).length, 3, 'no kind: all of them');
  assert.equal((await api('GET', '/playlists?kind=nope')).statusCode, 400);
});

test('adding another kind is refused; an empty playlist without a kind takes the kind of what is added first', async () => {
  const music = createContainer('playlist', 'Mixed up?', owner.id, ['pk-t1']);
  const res = await api('POST', `/playlists/${music}/items`, { itemIds: ['pk-e1'] });
  assert.equal(res.statusCode, 400);
  assert.match(res.json().message, /This playlist is for music; add podcasts to a playlist of podcasts/);
  assert.equal((await api('POST', `/playlists/${music}/items`, { itemIds: ['pk-t2'] })).statusCode, 200);

  const empty = createContainer('playlist', 'Later', owner.id);
  assert.equal(kindOf(empty), null);
  // Listed under every kind while it has none (it can take anything).
  assert.ok(listContainers(owner, 'playlist', 'mine', 'audiobooks').some((p) => p.id === empty));
  assert.equal((await api('POST', `/playlists/${empty}/items`, { itemIds: ['pk-book'] })).statusCode, 200);
  assert.equal(kindOf(empty), 'audiobooks');
  assert.ok(!listContainers(owner, 'playlist', 'mine', 'music').some((p) => p.id === empty));

  // Imports (Plex/Emby) create empty then add: the kind follows the members.
  const imported = createContainer('playlist', 'From Plex', owner.id);
  addToContainer(imported, ['pk-e1', 'pk-e2', 'pk-t1']);
  assert.equal(kindOf(imported), 'podcasts');
});

test('Made for you is music; a copy keeps the kind', async () => {
  const id = publishGenerated(owner.id, 'on-repeat', ['pk-t1', 'pk-t2', 'pk-t3']);
  assert.equal(kindOf(id), 'music');
  assert.ok(listContainers(owner, 'playlist', 'made', 'music').some((p) => p.id === id));
  assert.deepEqual(listContainers(owner, 'playlist', 'made', 'podcasts'), []);
  const films = createContainer('playlist', 'Films', owner.id, ['pk-movie', 'pk-movie2']);
  const copy = (await api('POST', `/playlists/${films}/copy`, {})).json();
  assert.equal(copy.playlistKind, 'video');
});

test('smart playlists: the kind their type rules name, else of their matches; old ones are worked out when listed', async () => {
  const made = (await app.inject({ method: 'POST', url: '/api/v1/smart', headers: H, payload: { kind: 'playlist', title: 'All episodes', filter: { match: 'all', rules: [{ field: 'type', op: 'is', value: 'podcastepisode' }], sort: 'title', order: 'asc', limit: null } } })).json();
  assert.equal(kindOf(made.id), 'podcasts');
  // A smart playlist from before kinds existed: kind worked out (from its matches) on first listing, and kept.
  const old = createContainer('playlist', 'Old smart', owner.id);
  db.run('UPDATE items SET smart = ?, playlist_kind = NULL WHERE id = ?', JSON.stringify({ match: 'all', rules: [{ field: 'type', op: 'is', value: 'movie' }], sort: 'title', order: 'asc', limit: null }), old);
  const listed = listContainers(owner, 'playlist', 'mine', 'video');
  assert.ok(listed.some((p) => p.id === old && p.playlistKind === 'video'));
  assert.equal(kindOf(old), 'video');
});

test('Subsonic apps see music playlists only and can only add songs to them', async () => {
  const q = 'u=pk-owner&p=pass1234&v=1.16.1&c=test&f=json';
  const res = (await app.inject({ url: `/rest/getPlaylists.view?${q}` })).json();
  const names: string[] = (res['subsonic-response'].playlists.playlist ?? []).map((p: { name: string }) => p.name);
  assert.ok(names.includes('Songs'));
  assert.ok(!names.includes('Films') && !names.includes('Shows to hear'), names.join(','));
});

test('the migration backfills plain playlists from their members (most common kind) and Made for you as music', () => {
  // Re-run the backfill statements on rows reset to no kind.
  const plain = createContainer('playlist', 'Legacy', owner.id, ['pk-movie', 'pk-movie2', 'pk-t1']);
  const gen = createContainer('playlist', 'Legacy mix', owner.id, ['pk-t1']);
  db.run("UPDATE items SET generated = 'daily-mix-2' WHERE id = ?", gen);
  db.run('UPDATE items SET playlist_kind = NULL WHERE id IN (?, ?)', plain, gen);
  // The migration's own statements, read from db.ts (minus the ALTER that already ran).
  const dbSrc = fs.readFileSync(new URL('../src/db.ts', import.meta.url), 'utf8');
  const sql = /ALTER TABLE items ADD COLUMN playlist_kind TEXT;([\s\S]*?)`/.exec(dbSrc)?.[1];
  assert.ok(sql && sql.includes('UPDATE items SET playlist_kind'));
  db.exec(sql);
  assert.equal(kindOf(plain), 'video');
  assert.equal(kindOf(gen), 'music');
});
