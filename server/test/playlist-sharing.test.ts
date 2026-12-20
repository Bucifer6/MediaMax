// Playlist sharing: private playlists stay with their owner (no admin exception), shared plain playlists are visible to
// everyone, and each viewer only sees the songs they may play (library access, rating limit, enforced DJ restrictions).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { getChildren, getItem, listContainers, createContainer, queryItems } = await import('../src/services/items.ts');
const { setEnforced } = await import('../src/services/dj/rules.ts');
const { buildMix } = await import('../src/services/dj/mix.ts');
const { refreshFeatureMap } = await import('../src/services/music/featureMap.ts');
const { invalidateAllowed } = await import('../src/services/music/allowed.ts');
const { buildApp } = await import('../src/app.ts');

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ps-lib', 'Music', 'music', '[]', now);
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ps-lib2', 'More music', 'music', '[]', now);
const mk = (id: string, type: string, extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'ps-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });
mk('ps-artist', 'artist');
mk('ps-album', 'album', { parent_id: 'ps-artist', genres: JSON.stringify(['Pop']) });
const track = (id: string, extra: Record<string, unknown> = {}) => {
  mk(id, 'track', { parent_id: 'ps-album', grandparent_id: 'ps-artist', duration_ms: 180000, ...extra });
  db.insert('media', { id: `${id}-m`, item_id: id, path: `/music/${id}.mp3`, container: 'mp3', duration_ms: 180000, size: 1, mtime: 1 });
};
track('ps-clean');
track('ps-explicit', { title: 'Loud (Explicit)' });
track('ps-rated', { content_rating: 'R' });
track('ps-clean2');
track('ps-other-lib', { library_id: 'ps-lib2' });
refreshFeatureMap();

const app = await buildApp();
const tokenFor = (id: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: `ps-${id}`, deviceName: 'test', platform: 'web' }).token}` });
const members = (user: Parameters<typeof getChildren>[0], id: string) => getChildren(user, id, {}).items.map((i) => i.id);
const canSee = (user: Parameters<typeof getItem>[0], id: string) => {
  try {
    getItem(user, id, false);
    return true;
  } catch {
    return false;
  }
};
const ALL = ['ps-clean', 'ps-explicit', 'ps-rated', 'ps-clean2', 'ps-other-lib'];

const owner = await createUser({ username: 'ps-owner', password: 'pass1234', displayName: 'Olivia' } as any);
const other = await createUser({ username: 'ps-other', password: 'pass1234' });
const admin = await createUser({ username: 'ps-admin', password: 'pass1234', isAdmin: true } as any);

function lists(prefix: string) {
  const priv = createContainer('playlist', `${prefix} private`, owner.id, ALL);
  const shared = createContainer('playlist', `${prefix} shared`, owner.id, ALL);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', shared);
  const gen = createContainer('playlist', `${prefix} mix`, owner.id, ALL);
  db.run("UPDATE items SET generated = 'daily-mix-1', shared = 1 WHERE id = ?", gen);
  const smart = createContainer('playlist', `${prefix} smart`, owner.id);
  db.run('UPDATE items SET smart = ?, shared = 1 WHERE id = ?', JSON.stringify({ match: 'all', rules: [], sort: 'title', order: 'asc', limit: null }), smart);
  return { priv, shared, gen, smart };
}

test('visibility: owner sees all; others and admins see only shared plain playlists', async () => {
  const l = lists('vis');
  for (const id of Object.values(l)) assert.ok(canSee(owner, id), `owner sees ${id}`);
  for (const u of [other, admin]) {
    assert.ok(canSee(u, l.shared), `${u.username} sees the shared playlist`);
    for (const id of [l.priv, l.gen, l.smart]) {
      assert.ok(!canSee(u, id), `${u.username} must not see ${id}`);
      assert.throws(() => getChildren(u, id, {}), `${u.username} children of ${id}`);
      const r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}`, headers: tokenFor(u.id) });
      assert.equal(r.statusCode, 404, `${u.username} GET ${id}`);
      const c = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/children`, headers: tokenFor(u.id) });
      assert.equal(c.statusCode, 404, `${u.username} children ${id}`);
    }
    // Item queries by type list only what is visible.
    const ids = queryItems(u, { type: 'playlist', limit: 500 } as any).items.map((i) => i.id);
    assert.ok(ids.includes(l.shared) && !ids.includes(l.priv) && !ids.includes(l.gen) && !ids.includes(l.smart), `${u.username} query`);
  }
  const it = getItem(other, l.shared, false);
  assert.equal(it.shared, true);
  assert.equal(it.ownerName, 'Olivia');
  // Unsharing hides it again.
  db.run('UPDATE items SET shared = 0 WHERE id = ?', l.shared);
  assert.ok(!canSee(other, l.shared));
  assert.ok(!canSee(admin, l.shared));
});

test('GET /playlists scopes: mine, shared (with owner name), made', async () => {
  const u = await createUser({ username: 'ps-scope', password: 'pass1234' });
  const mineId = createContainer('playlist', 'Scope mine', u.id, ['ps-clean']);
  const liked = createContainer('playlist', 'Liked Songs', u.id, ['ps-clean']);
  db.run("UPDATE items SET generated = 'liked' WHERE id = ?", liked);
  const made = createContainer('playlist', 'Daily Mix 1', u.id, ['ps-clean']);
  db.run("UPDATE items SET generated = 'daily-mix-1' WHERE id = ?", made);
  const theirs = createContainer('playlist', 'Scope theirs', owner.id, ['ps-clean']);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', theirs);
  const theirsPrivate = createContainer('playlist', 'Scope theirs private', owner.id, ['ps-clean']);
  const myShared = createContainer('playlist', 'Scope my shared', u.id, ['ps-clean']);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', myShared);
  const h = tokenFor(u.id);

  let r = await app.inject({ method: 'GET', url: '/api/v1/playlists', headers: h });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().map((p: any) => p.id), [liked, mineId, myShared], 'mine: Liked Songs first, no generated, no others');
  r = await app.inject({ method: 'GET', url: '/api/v1/playlists?scope=mine', headers: h });
  assert.deepEqual(r.json().map((p: any) => p.id), [liked, mineId, myShared]);
  r = await app.inject({ method: 'GET', url: '/api/v1/playlists?scope=shared', headers: h });
  const shared = r.json();
  assert.ok(shared.some((p: any) => p.id === theirs && p.ownerName === 'Olivia' && p.shared === true));
  assert.ok(!shared.some((p: any) => [theirsPrivate, myShared, mineId].includes(p.id)), 'shared: only others’ shared playlists');
  r = await app.inject({ method: 'GET', url: '/api/v1/playlists?scope=made', headers: h });
  assert.deepEqual(r.json().map((p: any) => p.id), [made], 'made: generated except Liked Songs');
  r = await app.inject({ method: 'GET', url: '/api/v1/playlists?scope=bogus', headers: h });
  assert.equal(r.statusCode, 400);
  // The owner's made-for-you list is never anyone else's.
  const othersShared = listContainers(other, 'playlist', 'shared');
  assert.ok(!othersShared.some((p) => p.id === made), 'Made for you stays private');
  assert.ok(othersShared.some((p) => p.id === liked), "everyone's Liked Songs shows under Shared");
  // Generated and smart playlists stay out of "shared" even with shared = 1.
  const l = lists('scope');
  const sharedIds = listContainers(other, 'playlist', 'shared').map((p) => p.id);
  assert.ok(sharedIds.includes(l.shared));
  assert.ok(!sharedIds.includes(l.gen) && !sharedIds.includes(l.smart) && !sharedIds.includes(l.priv), `shared scope: ${sharedIds}`);
});

test('a kids profile sees only allowed members of a shared playlist', async () => {
  const kid = await createUser({ username: 'ps-kid', password: 'pass1234', maxContentRating: 'PG' } as any);
  setEnforced(kid.id, { cleanOnly: true });
  const id = createContainer('playlist', 'Party', owner.id, ALL);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', id);
  assert.deepEqual(members(kid, id), ['ps-clean', 'ps-clean2', 'ps-other-lib'], 'no explicit (enforced), no R (rating cap)');
  assert.equal(getChildren(kid, id, {}).total, 3);
  assert.equal(getItem(kid, id, false).childCount, 3, 'the count does not give away hidden songs');
  const r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/children`, headers: tokenFor(kid.id) });
  assert.deepEqual(r.json().items.map((i: any) => i.id), ['ps-clean', 'ps-clean2', 'ps-other-lib']);
  // Owner sees their own list filtered by access only; other adults see everything.
  assert.deepEqual(members(owner, id), ALL);
  assert.deepEqual(members(other, id), ALL);
  // An owner with enforced restrictions still sees their own playlist unfiltered by them.
  setEnforced(owner.id, { cleanOnly: true });
  try {
    assert.deepEqual(members(owner, id), ALL);
  } finally {
    setEnforced(owner.id, {});
  }
  // Radio from the shared playlist only plays what the kid may hear.
  invalidateAllowed();
  const mix = buildMix(kid, { seedItemId: id, count: 20 });
  const picked = mix.tracks.map((t) => t.item.id);
  assert.ok(picked.length > 0);
  assert.ok(!picked.includes('ps-explicit') && !picked.includes('ps-rated'), `mix ${picked}`);
  // A copy holds only the songs the kid could see.
  const c = await app.inject({ method: 'POST', url: `/api/v1/playlists/${id}/copy`, headers: tokenFor(kid.id), payload: {} });
  assert.equal(c.statusCode, 200);
  assert.deepEqual(members(kid, c.json().id), ['ps-clean', 'ps-clean2', 'ps-other-lib']);
  assert.deepEqual(db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', c.json().id).map((r) => r.item_id), ['ps-clean', 'ps-clean2', 'ps-other-lib']);
});

test('losing library access hides members of shared playlists', async () => {
  const u = await createUser({ username: 'ps-limited', password: 'pass1234' });
  const id = createContainer('playlist', 'Two libraries', owner.id, ALL);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', id);
  assert.deepEqual(members(u, id), ALL);
  db.run('UPDATE users SET library_ids = ? WHERE id = ?', JSON.stringify(['ps-lib']), u.id);
  const limited = { ...u, libraryIds: ['ps-lib'] };
  assert.deepEqual(members(limited, id), ALL.filter((x) => x !== 'ps-other-lib'));
  assert.equal(getItem(limited, id, false).childCount, ALL.length - 1);
  const r = await app.inject({ method: 'GET', url: `/api/v1/items/${id}/children`, headers: tokenFor(u.id) });
  assert.ok(!r.json().items.some((i: any) => i.id === 'ps-other-lib'));
  // The same holds for the owner's own playlist.
  db.run('UPDATE users SET library_ids = ? WHERE id = ?', JSON.stringify(['ps-lib']), owner.id);
  try {
    assert.deepEqual(members({ ...owner, libraryIds: ['ps-lib'] }, id), ALL.filter((x) => x !== 'ps-other-lib'));
  } finally {
    db.run('UPDATE users SET library_ids = NULL WHERE id = ?', owner.id);
  }
});

test('others can play and copy but not edit', async () => {
  const id = createContainer('playlist', 'Look but do not touch', owner.id, ['ps-clean', 'ps-clean2']);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', id);
  for (const u of [other, admin]) {
    const h = tokenFor(u.id);
    const edits = [
      ['PATCH', `/api/v1/playlists/${id}`, { title: 'Mine now' }],
      ['PATCH', `/api/v1/playlists/${id}`, { shared: false }],
      ['PUT', `/api/v1/playlists/${id}/order`, { itemIds: ['ps-clean2', 'ps-clean'] }],
      ['POST', `/api/v1/playlists/${id}/items`, { itemIds: ['ps-rated'] }],
      ['DELETE', `/api/v1/playlists/${id}/items/ps-clean`, undefined],
      ['DELETE', `/api/v1/playlists/${id}`, undefined],
    ] as const;
    for (const [method, url, payload] of edits) {
      const r = await app.inject({ method, url, headers: h, payload });
      assert.equal(r.statusCode, 403, `${u.username} ${method} ${url} ${JSON.stringify(payload)}`);
    }
    // Play: children and a mix.
    assert.deepEqual(members(u, id), ['ps-clean', 'ps-clean2']);
    invalidateAllowed();
    assert.ok(buildMix(u, { seedItemId: id, count: 5 }).tracks.length > 0);
    const r = await app.inject({ method: 'POST', url: `/api/v1/playlists/${id}/copy`, headers: h, payload: { title: 'My copy' } });
    assert.equal(r.statusCode, 200);
    const copy = r.json();
    assert.equal(copy.title, 'My copy');
    assert.equal(copy.shared, false);
    assert.notEqual(copy.id, id);
    assert.equal(db.get<{ owner_id: string }>('SELECT owner_id FROM items WHERE id = ?', copy.id)!.owner_id, u.id);
    assert.deepEqual(members(u, copy.id), ['ps-clean', 'ps-clean2']);
    assert.ok(!canSee(owner, copy.id), 'the copy is private');
  }
  const row = db.get<{ title: string; shared: number }>('SELECT title, shared FROM items WHERE id = ?', id)!;
  assert.equal(row.title, 'Look but do not touch');
  assert.equal(row.shared, 1);
  assert.deepEqual(members(owner, id), ['ps-clean', 'ps-clean2']);
  // A private playlist cannot be copied, changed or even found by anyone else, admins included: every route answers
  // exactly like it does for a playlist that does not exist.
  const priv = createContainer('playlist', 'Secret', owner.id, ['ps-clean']);
  for (const u of [other, admin]) {
    for (const target of [priv, 'ps-no-such-playlist']) {
      for (const [method, url, payload] of [
        ['POST', `/api/v1/playlists/${target}/copy`, {}],
        ['PATCH', `/api/v1/playlists/${target}`, { title: 'Peek' }],
        ['PATCH', `/api/v1/playlists/${target}`, { shared: true }],
        ['PUT', `/api/v1/playlists/${target}/order`, { itemIds: ['ps-clean'] }],
        ['POST', `/api/v1/playlists/${target}/items`, { itemIds: ['ps-clean2'] }],
        ['DELETE', `/api/v1/playlists/${target}/items/ps-clean`, undefined],
        ['DELETE', `/api/v1/playlists/${target}`, undefined],
      ] as const) {
        const r = await app.inject({ method, url, headers: tokenFor(u.id), payload });
        assert.equal(r.statusCode, 404, `${u.username} ${method} ${url} ${JSON.stringify(payload)}`);
      }
    }
    const m = await app.inject({ method: 'POST', url: '/api/v1/dj/mix', headers: tokenFor(u.id), payload: { seedItemId: priv, count: 5 } });
    assert.equal(m.statusCode, 404, `${u.username} radio from a private playlist`);
  }
  const p = db.get<{ title: string; shared: number }>('SELECT title, shared FROM items WHERE id = ?', priv)!;
  assert.deepEqual([p.title, p.shared], ['Secret', 0]);
  assert.deepEqual(members(owner, priv), ['ps-clean']);
});

test('admins cannot rename or delete someone else’s playlist through the item endpoints', async () => {
  const h = tokenFor(admin.id);
  const priv = createContainer('playlist', 'Owner only', owner.id, ['ps-clean']);
  const shared = createContainer('playlist', 'Owner shared', owner.id, ['ps-clean']);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', shared);
  for (const id of [priv, shared]) {
    let r = await app.inject({ method: 'PATCH', url: `/api/v1/items/${id}`, headers: h, payload: { title: 'Renamed' } });
    assert.equal(r.statusCode, 404, `PATCH ${id}`);
    r = await app.inject({ method: 'DELETE', url: `/api/v1/items/${id}`, headers: h });
    assert.equal(r.statusCode, 404, `DELETE ${id}`);
  }
  for (const id of [priv, shared]) assert.equal(db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', id)?.title, id === priv ? 'Owner only' : 'Owner shared');
  // Every admin item route answers the same for someone's playlist as for an id that does not exist (no oracle), and
  // leaves the playlist alone.
  const before = db.get('SELECT * FROM items WHERE id = ?', priv);
  for (const [method, path, payload] of [
    ['PATCH', '', { title: 'Renamed' }],
    ['DELETE', '', undefined],
    ['POST', '/refresh', undefined],
    ['POST', '/detect-intros', undefined],
    ['POST', '/images/poster', undefined],
    ['POST', '/images/bogus', undefined],
  ] as const) {
    const missing = await app.inject({ method, url: `/api/v1/items/ps-no-such-item${path}`, headers: h, payload });
    const theirs = await app.inject({ method, url: `/api/v1/items/${priv}${path}`, headers: h, payload });
    assert.equal(theirs.statusCode, missing.statusCode, `${method} ${path}: status`);
    assert.deepEqual(theirs.json(), missing.json(), `${method} ${path}: body`);
    assert.ok(theirs.statusCode >= 400, `${method} ${path}: refused`);
  }
  assert.deepEqual(db.get('SELECT * FROM items WHERE id = ?', priv), before, 'the playlist is unchanged');
  assert.deepEqual(members(owner, priv), ['ps-clean']);
  // The admin's own playlist is still theirs to edit through the item endpoints.
  const mine = createContainer('playlist', 'Admin list', admin.id, ['ps-clean']);
  const r = await app.inject({ method: 'PATCH', url: `/api/v1/items/${mine}`, headers: h, payload: { title: 'Admin list 2' } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().title, 'Admin list 2');
  // …but not their own generated playlist: no artwork upload (refused before reading the upload).
  const gen = createContainer('playlist', 'Admin mix', admin.id, ['ps-clean']);
  db.run("UPDATE items SET generated = 'daily-mix-1' WHERE id = ?", gen);
  const img = await app.inject({ method: 'POST', url: `/api/v1/items/${gen}/images/poster`, headers: h });
  assert.equal(img.statusCode, 403, img.body);
});

test('rename, reorder and share by the owner', async () => {
  const id = createContainer('playlist', 'Draft', owner.id, ['ps-clean', 'ps-clean2', 'ps-explicit']);
  const h = tokenFor(owner.id);
  let r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${id}`, headers: h, payload: { title: '  Road trip  ', overview: 'Summer' } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().title, 'Road trip');
  assert.equal(r.json().overview, 'Summer');
  assert.equal(db.get<{ sort_title: string }>('SELECT sort_title FROM items WHERE id = ?', id)!.sort_title, 'road trip');
  r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${id}`, headers: h, payload: { title: '   ' } });
  assert.equal(r.statusCode, 400);
  r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${id}`, headers: h, payload: { shared: 'yes' } });
  assert.equal(r.statusCode, 400);

  assert.ok(!canSee(other, id));
  r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${id}`, headers: h, payload: { shared: true } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().shared, true);
  assert.ok(canSee(other, id));
  r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${id}`, headers: h, payload: { shared: false } });
  assert.equal(r.json().shared, false);
  assert.ok(!canSee(other, id));

  r = await app.inject({ method: 'PUT', url: `/api/v1/playlists/${id}/order`, headers: h, payload: { itemIds: ['ps-explicit', 'ps-clean', 'ps-clean2'] } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(members(owner, id), ['ps-explicit', 'ps-clean', 'ps-clean2']);
  // Members not named (e.g. ones the owner can no longer see) keep their order after the named ones.
  r = await app.inject({ method: 'PUT', url: `/api/v1/playlists/${id}/order`, headers: h, payload: { itemIds: ['ps-clean2'] } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(members(owner, id), ['ps-clean2', 'ps-explicit', 'ps-clean']);
  for (const bad of [['ps-clean', 'ps-clean'], ['ps-rated'], 'ps-clean', [1]]) {
    r = await app.inject({ method: 'PUT', url: `/api/v1/playlists/${id}/order`, headers: h, payload: { itemIds: bad } });
    assert.equal(r.statusCode, 400, JSON.stringify(bad));
  }
  assert.deepEqual(members(owner, id), ['ps-clean2', 'ps-explicit', 'ps-clean']);
});

test('sharing a smart playlist → 400; generated playlists cannot be shared, renamed or reordered', async () => {
  const h = tokenFor(owner.id);
  const smart = createContainer('playlist', 'Smart one', owner.id);
  db.run('UPDATE items SET smart = ? WHERE id = ?', JSON.stringify({ match: 'all', rules: [], sort: 'title', order: 'asc', limit: null }), smart);
  let r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${smart}`, headers: h, payload: { shared: true } });
  assert.equal(r.statusCode, 400);
  assert.equal(r.json().message, 'Only your own playlists can be shared');
  assert.equal(db.get<{ shared: number }>('SELECT shared FROM items WHERE id = ?', smart)!.shared, 0);
  // Renaming a smart playlist is fine.
  r = await app.inject({ method: 'PATCH', url: `/api/v1/playlists/${smart}`, headers: h, payload: { title: 'Smarter' } });
  assert.equal(r.statusCode, 200);

  const gen = createContainer('playlist', 'Daily Mix 2', owner.id, ['ps-clean', 'ps-clean2']);
  db.run("UPDATE items SET generated = 'daily-mix-2' WHERE id = ?", gen);
  for (const [method, url, payload] of [
    ['PATCH', `/api/v1/playlists/${gen}`, { shared: true }],
    ['PATCH', `/api/v1/playlists/${gen}`, { title: 'Mine' }],
    ['PUT', `/api/v1/playlists/${gen}/order`, { itemIds: ['ps-clean2', 'ps-clean'] }],
  ] as const) {
    r = await app.inject({ method, url, headers: h, payload });
    assert.equal(r.statusCode, 403, `${method} ${JSON.stringify(payload)}`);
  }
  const row = db.get<{ shared: number; title: string }>('SELECT shared, title FROM items WHERE id = ?', gen)!;
  assert.deepEqual([row.shared, row.title], [0, 'Daily Mix 2']);
  // ...but the owner can save a copy of one.
  r = await app.inject({ method: 'POST', url: `/api/v1/playlists/${gen}/copy`, headers: h, payload: {} });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().generated, null);
  assert.deepEqual(members(owner, r.json().id), ['ps-clean', 'ps-clean2']);
  // Someone else's smart playlist can't be edited through /smart/:id, admins included.
  r = await app.inject({ method: 'PUT', url: `/api/v1/smart/${smart}`, headers: tokenFor(admin.id), payload: { title: 'Hijacked' } });
  assert.equal(r.statusCode, 403);
});

test('Subsonic: shared playlists are public and listed for everyone; private ones stay owner-only', async () => {
  const shared = createContainer('playlist', 'Sub shared', owner.id, ['ps-clean']);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', shared);
  const priv = createContainer('playlist', 'Sub private', owner.id, ['ps-clean']);
  const sub = (user: string, method: string, q = '') => app.inject({ method: 'GET', url: `/rest/${method}?u=${user}&p=pass1234&f=json&v=1.16.1&c=test&${q}` });

  let r = await sub('ps-other', 'getPlaylists');
  let pls = r.json()['subsonic-response'].playlists.playlist as any[];
  const s = pls.find((p) => p.id === shared);
  assert.ok(s, 'shared playlist listed for others');
  assert.equal(s.public, true);
  assert.equal(s.owner, 'ps-owner');
  assert.ok(!pls.some((p) => p.id === priv));
  r = await sub('ps-other', 'getPlaylist', `id=${shared}`);
  assert.equal(r.json()['subsonic-response'].playlist.owner, 'ps-owner');
  assert.equal(r.json()['subsonic-response'].playlist.public, true);
  r = await sub('ps-other', 'getPlaylist', `id=${priv}`);
  assert.equal(r.json()['subsonic-response'].status, 'failed');
  r = await sub('ps-admin', 'getPlaylist', `id=${priv}`);
  assert.equal(r.json()['subsonic-response'].status, 'failed', 'no admin exception');
  // Others can't change it.
  r = await sub('ps-other', 'updatePlaylist', `playlistId=${shared}&name=Taken`);
  assert.equal(r.json()['subsonic-response'].status, 'failed');

  r = await sub('ps-owner', 'getPlaylists');
  pls = r.json()['subsonic-response'].playlists.playlist as any[];
  assert.equal(pls.find((p) => p.id === priv).public, false);
  assert.equal(pls.find((p) => p.id === shared).public, true);
  assert.equal(pls.find((p) => p.id === priv).owner, 'ps-owner');
});

test('mine: true only for the owner, even when another user has the same display name', () => {
  const twin = createUser as any;
  return (async () => {
    const same = await twin({ username: 'ps-twin', password: 'pass1234', displayName: 'Olivia' });
    const l = lists('mine');
    assert.equal(getItem(owner, l.shared, false).mine, true);
    assert.equal(getItem(owner, l.priv, false).mine, true);
    for (const u of [other, admin, same]) assert.equal(getItem(u, l.shared, false).mine, false, `${u.username} is not the owner`);
    assert.equal(getItem(same, l.shared, false).ownerName, 'Olivia');
    const listed = listContainers(other, 'playlist', 'shared').find((i) => i.id === l.shared);
    assert.equal(listed?.mine, false);
    assert.equal(listContainers(owner, 'playlist', 'mine').find((i) => i.id === l.priv)?.mine, true);
  })();
});

test('deleting a user or profile removes their playlists (shared ones too) and Made-for-you state', async () => {
  const { deleteUser } = await import('../src/services/auth.ts');
  const { createProfile, deleteProfile } = await import('../src/services/profiles.ts');
  const { setKv } = await import('../src/services/settings.ts');
  const gone = await createUser({ username: 'ps-gone', password: 'pass1234' });
  const prof = await createProfile(admin, gone.id, { displayName: 'Gone kid' } as any);
  const shared = createContainer('playlist', 'Gone shared', gone.id, ALL);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', shared);
  const profShared = createContainer('playlist', 'Gone kid shared', prof.id, ALL);
  db.run('UPDATE items SET shared = 1 WHERE id = ?', profShared);
  const gen = createContainer('playlist', 'Gone mix', gone.id, ALL);
  db.run("UPDATE items SET generated = 'on-repeat' WHERE id = ?", gen);
  db.run('INSERT INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', other.id, shared);
  setKv(`mfy:${gone.id}:on-repeat`, '2026-12-03');
  setKv(`mfy:${prof.id}:liked`, '2026-12-03');
  assert.ok(canSee(other, shared) && canSee(other, profShared));

  // A disabled owner's shared playlists are hidden while the account is off.
  db.run('UPDATE users SET disabled = 1 WHERE id = ?', gone.id);
  assert.ok(!canSee(other, shared), 'disabled owner: hidden');
  assert.ok(!listContainers(other, 'playlist', 'shared').some((p) => p.id === shared), 'disabled owner: not listed');
  db.run('UPDATE users SET disabled = 0 WHERE id = ?', gone.id);
  assert.ok(canSee(other, shared));

  // Deleting a profile removes its playlists.
  deleteProfile(admin, prof.id);
  assert.equal(db.get('SELECT 1 FROM items WHERE id = ?', profShared), undefined);
  assert.equal(db.get("SELECT 1 FROM settings WHERE key LIKE ?", `mfy:${prof.id}:%`), undefined);
  assert.ok(canSee(other, shared), 'the account’s own playlists stay');

  deleteUser(gone.id, admin.id);
  for (const id of [shared, gen]) {
    assert.equal(db.get('SELECT 1 FROM items WHERE id = ?', id), undefined, `${id} deleted`);
    assert.equal(db.get('SELECT 1 FROM collection_items WHERE collection_id = ?', id), undefined, `${id} members deleted`);
    assert.equal(db.get('SELECT 1 FROM user_data WHERE item_id = ?', id), undefined, `${id} user data deleted`);
  }
  assert.equal(db.get("SELECT 1 FROM settings WHERE key LIKE ?", `mfy:${gone.id}:%`), undefined);
  const r = await app.inject({ method: 'GET', url: `/api/v1/items/${shared}`, headers: tokenFor(other.id) });
  assert.equal(r.statusCode, 404);
  assert.ok(!listContainers(other, 'playlist', 'shared').some((p) => p.id === shared));
});

test('enforced restrictions apply to the owner’s own generated playlists, Liked Songs included', async () => {
  const me = await createUser({ username: 'ps-gen-owner', password: 'pass1234' });
  const onRepeat = createContainer('playlist', 'On Repeat', me.id, ['ps-clean', 'ps-explicit']);
  db.run("UPDATE items SET generated = 'on-repeat' WHERE id = ?", onRepeat);
  const liked = createContainer('playlist', 'Liked Songs', me.id, ['ps-clean', 'ps-explicit']);
  db.run("UPDATE items SET generated = 'liked' WHERE id = ?", liked);
  const plain = createContainer('playlist', 'Mine', me.id, ['ps-clean', 'ps-explicit']);
  assert.deepEqual(members(me, onRepeat), ['ps-clean', 'ps-explicit']);
  setEnforced(me.id, { cleanOnly: true });
  try {
    assert.deepEqual(members(me, onRepeat), ['ps-clean']);
    assert.equal(getItem(me, onRepeat, false).childCount, 1);
    assert.deepEqual(members(me, liked), ['ps-clean'], 'a like from before the restriction is not playable through Liked Songs');
    assert.deepEqual(members(me, plain), ['ps-clean', 'ps-explicit'], 'their own plain playlist is unchanged');
  } finally {
    setEnforced(me.id, {});
  }
});
