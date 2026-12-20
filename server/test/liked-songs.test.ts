// Liked Songs: a stored, read-only playlist per person (others see it as "<name>'s Liked Songs") that follows their likes on songs (newest first).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { setFavorite, getChildren, getItem, listContainers, createContainer } = await import('../src/services/items.ts');
const { likedPlaylistId, rebuildLiked } = await import('../src/services/music/liked.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ls-lib', 'Music', 'music', '[]', now);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ls-mov', 'Movies', 'movies', '[]', now);
const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: type === 'movie' ? 'ls-mov' : 'ls-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
mk('ls-artist', 'artist');
mk('ls-album', 'album', { parent_id: 'ls-artist' });
for (const t of ['ls-t1', 'ls-t2', 'ls-t3', 'ls-t4', 'ls-t5']) mk(t, 'track', { parent_id: 'ls-album', grandparent_id: 'ls-artist' });
mk('ls-movie', 'movie');

const members = (user: Parameters<typeof getChildren>[0], id: string) => getChildren(user, id, {}).items.map((i) => i.id);

const app = await buildApp();
const tokenFor = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `ls-${id}`, deviceName: 'test', platform: 'web' }).token}` });

test('favorited_at is set on like', async () => {
  const u = await createUser({ username: 'ls-date', password: 'pass1234' });
  setFavorite(u, 'ls-t1', true);
  const at = () => db.get<{ favorited_at: string | null }>('SELECT favorited_at FROM user_data WHERE user_id = ? AND item_id = ?', u.id, 'ls-t1')!.favorited_at;
  const first = at();
  assert.match(first!, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  await sleep(5);
  setFavorite(u, 'ls-t1', true);
  assert.equal(at(), first, 'liking again keeps the first like date');
  setFavorite(u, 'ls-t1', false);
  assert.equal(at(), null, 'unliking clears it');
});

test('liking a track adds it to Liked Songs, newest first', async () => {
  const u = await createUser({ username: 'ls-order', password: 'pass1234' });
  assert.equal(likedPlaylistId(u.id), null, 'no playlist before the first like');
  createContainer('playlist', 'Aaa my own', u.id, ['ls-t5']);
  for (const t of ['ls-t1', 'ls-t2', 'ls-t3']) {
    setFavorite(u, t, true);
    await sleep(5);
  }
  const id = likedPlaylistId(u.id);
  assert.ok(id, 'created on the first like');
  assert.deepEqual(members(u, id!), ['ls-t3', 'ls-t2', 'ls-t1']);
  const it = getItem(u, id!, false);
  assert.equal(it.type, 'playlist');
  assert.equal(it.title, 'Liked Songs');
  assert.equal(it.titleKey, 'music.liked.title');
  assert.equal(it.generated, 'liked');
  assert.equal(it.shared, false);
  assert.equal(it.childCount, 3);
  const lists = listContainers(u, 'playlist');
  assert.deepEqual(lists.map((p) => p.title), ['Liked Songs', 'Aaa my own'], 'Liked Songs comes first');
  assert.equal(lists[1].titleKey, undefined);
  // Only one Liked Songs, however many likes.
  setFavorite(u, 'ls-t4', true);
  assert.equal(db.get<{ n: number }>("SELECT COUNT(*) n FROM items WHERE owner_id = ? AND generated = 'liked'", u.id)!.n, 1);
  assert.equal(members(u, id!)[0], 'ls-t4');
});

test('unliking removes it', async () => {
  const u = await createUser({ username: 'ls-unlike', password: 'pass1234' });
  setFavorite(u, 'ls-t1', true);
  setFavorite(u, 'ls-t2', true);
  const id = likedPlaylistId(u.id)!;
  setFavorite(u, 'ls-t1', false);
  assert.deepEqual(members(u, id), ['ls-t2']);
  setFavorite(u, 'ls-t2', false);
  assert.deepEqual(members(u, id), []);
  assert.equal(likedPlaylistId(u.id), id, 'the (empty) playlist stays');
});

test('liking an album or movie does not touch Liked Songs', async () => {
  const u = await createUser({ username: 'ls-other', password: 'pass1234' });
  setFavorite(u, 'ls-album', true);
  setFavorite(u, 'ls-movie', true);
  setFavorite(u, 'ls-artist', true);
  assert.equal(likedPlaylistId(u.id), null);
  setFavorite(u, 'ls-t1', true);
  const id = likedPlaylistId(u.id)!;
  setFavorite(u, 'ls-album', false);
  setFavorite(u, 'ls-movie', true);
  assert.deepEqual(members(u, id), ['ls-t1']);
});

test("Liked Songs is read-only for everyone and shows to others as <name>'s Liked Songs", async () => {
  const owner = await createUser({ username: 'ls-owner', password: 'pass1234' });
  const other = await createUser({ username: 'ls-stranger', password: 'pass1234' });
  const admin = await createUser({ username: 'ls-admin', password: 'pass1234', isAdmin: true } as any);
  setFavorite(owner, 'ls-t1', true);
  const id = likedPlaylistId(owner.id)!;
  const ownerH = tokenFor(owner.id);
  const msg = 'This playlist is made for you and can’t be changed';

  let r = await app.inject({ method: 'POST', url: `/api/v1/playlists/${id}/items`, headers: ownerH, payload: { itemIds: ['ls-t2'] } });
  assert.equal(r.statusCode, 403);
  assert.equal(r.json().message, msg);
  r = await app.inject({ method: 'DELETE', url: `/api/v1/playlists/${id}/items/ls-t1`, headers: ownerH });
  assert.equal(r.statusCode, 403);
  r = await app.inject({ method: 'DELETE', url: `/api/v1/playlists/${id}`, headers: ownerH });
  assert.equal(r.statusCode, 403);
  // Subsonic: no rename, no edits, no delete, no overwrite.
  const sub = (method: string, q: string) => app.inject({ method: 'GET', url: `/rest/${method}?u=ls-owner&p=pass1234&f=json&v=1.16.1&c=test&${q}` });
  for (const [m, q] of [['updatePlaylist', `playlistId=${id}&name=Renamed`], ['updatePlaylist', `playlistId=${id}&songIdToAdd=ls-t2`], ['deletePlaylist', `id=${id}`], ['createPlaylist', `playlistId=${id}&songId=ls-t3`]]) {
    r = await sub(m, q);
    assert.equal(r.json()['subsonic-response'].status, 'failed', `${m} ${q}`);
  }
  assert.equal(db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', id)!.title, 'Liked Songs');
  assert.deepEqual(members(owner, id), ['ls-t1']);

  // Everyone else sees it as "<name>'s Liked Songs", under Shared (not among their own); nobody can change it, admins included.
  for (const u of [other, admin]) {
    r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}`, headers: tokenFor(u.id) });
    assert.equal(r.statusCode, 200, u.username);
    const seen = r.json();
    assert.equal(seen.titleKey, 'music.liked.ofUser');
    assert.deepEqual(seen.titleVars, { name: owner.displayName });
    assert.equal(seen.title, `${owner.displayName}'s Liked Songs`);
    assert.equal(seen.mine, false);
    assert.ok(!listContainers(u, 'playlist').some((p) => p.id === id), 'not among their own playlists');
    assert.ok(listContainers(u, 'playlist', 'shared').some((p) => p.id === id), 'under Shared');
    assert.deepEqual(members(u, id), ['ls-t1']);
    r = await app.inject({ method: 'POST', url: `/api/v1/playlists/${id}/items`, headers: tokenFor(u.id), payload: { itemIds: ['ls-t2'] } });
    assert.ok(r.statusCode === 403 || r.statusCode === 404, `${u.username}: no writes (${r.statusCode})`);
    r = await app.inject({ method: 'DELETE', url: `/api/v1/playlists/${id}`, headers: tokenFor(u.id) });
    assert.ok(r.statusCode === 403 || r.statusCode === 404, `${u.username}: no delete (${r.statusCode})`);
  }
  assert.deepEqual(members(owner, id), ['ls-t1']);
  // Its owner sees plain "Liked Songs".
  assert.equal(getItem(owner, id, false).titleKey, 'music.liked.title');
  // A disabled owner's list is hidden until the account is back.
  db.run('UPDATE users SET disabled = 1 WHERE id = ?', owner.id);
  r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}`, headers: tokenFor(other.id) });
  assert.equal(r.statusCode, 404);
  assert.ok(!listContainers(other, 'playlist', 'shared').some((p) => p.id === id));
  db.run('UPDATE users SET disabled = 0 WHERE id = ?', owner.id);
  // Writes to someone else's ordinary playlist are owner-only (no admin exception).
  const mine = createContainer('playlist', 'Owner mix', owner.id, ['ls-t1']);
  for (const [method, url] of [['POST', `/api/v1/playlists/${mine}/items`], ['DELETE', `/api/v1/playlists/${mine}/items/ls-t1`], ['DELETE', `/api/v1/playlists/${mine}`]] as const) {
    r = await app.inject({ method, url, headers: tokenFor(admin.id), payload: method === 'POST' ? { itemIds: ['ls-t2'] } : undefined });
    assert.equal(r.statusCode, 404, `admin ${method} ${url}: a private playlist answers as if it did not exist`);
  }
  assert.deepEqual(members(owner, mine), ['ls-t1']);
  // The owner still edits their own ordinary playlist.
  r = await app.inject({ method: 'POST', url: `/api/v1/playlists/${mine}/items`, headers: ownerH, payload: { itemIds: ['ls-t2'] } });
  assert.equal(r.statusCode, 200);
  // Likes through the API keep it in step.
  r = await app.inject({ method: 'POST', url: '/api/v1/items/ls-t3/favorite', headers: ownerH });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(members(owner, id), ['ls-t3', 'ls-t1']);
});

test('a deleted track leaves Liked Songs', async () => {
  const u = await createUser({ username: 'ls-deleted', password: 'pass1234' });
  mk('ls-gone', 'track', { parent_id: 'ls-album', grandparent_id: 'ls-artist' });
  setFavorite(u, 'ls-t1', true);
  await sleep(5);
  setFavorite(u, 'ls-gone', true);
  const id = likedPlaylistId(u.id)!;
  assert.deepEqual(members(u, id), ['ls-gone', 'ls-t1']);
  db.run('DELETE FROM items WHERE id = ?', 'ls-gone');
  assert.deepEqual(members(u, id), ['ls-t1']);
  assert.equal(getItem(u, id, false).childCount, 1);
  rebuildLiked(u.id);
  assert.deepEqual(members(u, id), ['ls-t1']);
  setFavorite(u, 'ls-t2', true);
  assert.deepEqual(members(u, id), ['ls-t2', 'ls-t1']);
});

test('rebuildLiked restores the playlist from likes, newest first', async () => {
  const u = await createUser({ username: 'ls-rebuild', password: 'pass1234' });
  rebuildLiked(u.id);
  assert.equal(likedPlaylistId(u.id), null, 'no likes, no playlist');
  // Likes written behind its back (imports, older servers), plus a liked album that must stay out.
  const ins = (item: string, at: string | null) => db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', u.id, item, at);
  ins('ls-t1', '2025-01-01T00:00:00.000Z');
  ins('ls-t2', '2025-03-01T00:00:00.000Z');
  ins('ls-t3', '2025-02-01T00:00:00.000Z');
  ins('ls-album', '2025-04-01T00:00:00.000Z');
  rebuildLiked(u.id);
  const id = likedPlaylistId(u.id)!;
  assert.deepEqual(members(u, id), ['ls-t2', 'ls-t3', 'ls-t1']);
  db.run('UPDATE user_data SET favorite = 0 WHERE user_id = ? AND item_id = ?', u.id, 'ls-t3');
  db.run('INSERT INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, 0)', id, 'ls-t5');
  rebuildLiked(u.id);
  assert.deepEqual(members(u, id), ['ls-t2', 'ls-t1']);
});

test('likes from the DJ and from imports land in Liked Songs too', async () => {
  const { recordFeedback } = await import('../src/services/dj/ai.ts');
  const { applyFavorite } = await import('../src/services/import/common.ts');
  const u = await createUser({ username: 'ls-paths', password: 'pass1234' });
  recordFeedback(u, 'ls-t1', 'love');
  await sleep(5);
  applyFavorite(u.id, 'ls-t2');
  applyFavorite(u.id, 'ls-album');
  const id = likedPlaylistId(u.id)!;
  assert.deepEqual(members(u, id), ['ls-t2', 'ls-t1']);
  const dated = db.get<{ n: number }>('SELECT COUNT(*) n FROM user_data WHERE user_id = ? AND favorite = 1 AND favorited_at IS NOT NULL', u.id)!.n;
  assert.equal(dated, 3);
});

test('the first like on an upgraded server brings in the earlier likes, newest first', async () => {
  const u = await createUser({ username: 'ls-upgrade', password: 'pass1234' });
  // Likes from before Liked Songs existed (dated by the migration backfill); a liked album stays out.
  const ins = (item: string, at: string) => db.run('INSERT INTO user_data (user_id, item_id, favorite, favorited_at) VALUES (?, ?, 1, ?)', u.id, item, at);
  ins('ls-t1', '2025-01-01T00:00:00.000Z');
  ins('ls-t2', '2025-03-01T00:00:00.000Z');
  ins('ls-album', '2025-04-01T00:00:00.000Z');
  assert.equal(likedPlaylistId(u.id), null);
  setFavorite(u, 'ls-t3', true);
  const id = likedPlaylistId(u.id)!;
  assert.deepEqual(members(u, id), ['ls-t3', 'ls-t2', 'ls-t1']);
});

test('admins cannot rename or delete a generated playlist through the item endpoints', async () => {
  const owner = await createUser({ username: 'ls-adm-owner', password: 'pass1234' });
  const admin = await createUser({ username: 'ls-adm', password: 'pass1234', isAdmin: true } as any);
  setFavorite(owner, 'ls-t1', true);
  const id = likedPlaylistId(owner.id)!;
  const h = tokenFor(admin.id);
  // Someone else's: as if unseen.
  let r = await app.inject({ method: 'PATCH', url: `/api/v1/items/${id}`, headers: h, payload: { title: 'Hacked' } });
  assert.equal(r.statusCode, 404);
  r = await app.inject({ method: 'DELETE', url: `/api/v1/items/${id}`, headers: h });
  assert.equal(r.statusCode, 404);
  assert.equal(db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', id)?.title, 'Liked Songs');
  // The admin's own Liked Songs: read-only all the same.
  setFavorite(admin, 'ls-t2', true);
  const own = likedPlaylistId(admin.id)!;
  r = await app.inject({ method: 'PATCH', url: `/api/v1/items/${own}`, headers: h, payload: { title: 'Hacked' } });
  assert.equal(r.statusCode, 403);
  r = await app.inject({ method: 'DELETE', url: `/api/v1/items/${own}`, headers: h });
  assert.equal(r.statusCode, 403);
  assert.equal(db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', own)?.title, 'Liked Songs');
  assert.deepEqual(members(owner, id), ['ls-t1']);
  // Ordinary items are still the admin's to edit.
  r = await app.inject({ method: 'PATCH', url: '/api/v1/items/ls-t5', headers: h, payload: { title: 'Renamed track' } });
  assert.equal(r.statusCode, 200);
});

test('a like and Liked Songs change together or not at all', async () => {
  const u = await createUser({ username: 'ls-atomic', password: 'pass1234' });
  setFavorite(u, 'ls-t1', true);
  const id = likedPlaylistId(u.id)!;
  // Make the Liked Songs write fail: the like must not be recorded either.
  db.exec(`CREATE TEMP TRIGGER ls_fail BEFORE INSERT ON collection_items WHEN NEW.item_id = 'ls-t2' BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
  try {
    assert.throws(() => setFavorite(u, 'ls-t2', true), /boom/);
  } finally {
    db.exec('DROP TRIGGER ls_fail');
  }
  const fav = db.get<{ favorite: number }>('SELECT favorite FROM user_data WHERE user_id = ? AND item_id = ?', u.id, 'ls-t2')?.favorite ?? 0;
  assert.equal(fav, 0);
  assert.deepEqual(members(u, id), ['ls-t1']);
});

test('a DJ "love" updates open hearts live, like the heart button', async () => {
  const { recordFeedback } = await import('../src/services/dj/ai.ts');
  const { events, bus } = await import('../src/services/events.ts');
  const u = await createUser({ username: 'ls-dj-live', password: 'pass1234' });
  const got: any[] = [];
  const changed: any[] = [];
  const c = { id: 'ls-ws', userId: u.id, isAdmin: false, deviceRowId: 'ls-dev', deviceName: 'test', platform: 'web', remoteState: null, send: (ev: any) => got.push(ev) };
  const onChange = (e: any) => changed.push(e);
  events.add(c as any);
  bus.on('userdata.changed', onChange);
  try {
    recordFeedback(u, 'ls-t3', 'love');
  } finally {
    events.remove(c as any);
    bus.off('userdata.changed', onChange);
  }
  const ev = got.find((e) => e.type === 'userdata.updated' && e.itemId === 'ls-t3');
  assert.ok(ev, JSON.stringify(got));
  assert.equal(ev.userData.favorite, true);
  assert.deepEqual(changed, [{ userId: u.id, itemId: 'ls-t3' }]);
});
