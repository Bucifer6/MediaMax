import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createUser, issueToken, createApiKey } = await import('../src/services/auth.ts');
const { createProfile } = await import('../src/services/profiles.ts');
const { nextItem, reportProgress } = await import('../src/services/items.ts');

const app = await buildApp();
after(() => app.close());

test('media URL token cannot switch profiles, start pairing, log out, or revoke devices', async () => {
  const owner = await createUser({ username: 'qa-urltok-owner', displayName: 'Owner', password: 'password123', isAdmin: true });
  const { token: sessionToken } = issueToken(owner.id, { deviceId: 'qa-dev-1', deviceName: 'Browser', platform: 'web' });
  const urlTokRes = await app.inject({ method: 'GET', url: '/api/v1/auth/url-token', headers: { authorization: `Bearer ${sessionToken}` } });
  assert.equal(urlTokRes.statusCode, 200);
  const urlToken = urlTokRes.json().token as string;
  assert.ok(urlToken.startsWith('mmd_'));

  const sw = await app.inject({ method: 'POST', url: `/api/v1/auth/profiles/${owner.id}/switch`, headers: { authorization: `Bearer ${urlToken}` }, payload: {} });
  assert.equal(sw.statusCode, 403, 'URL token must not mint a full device session via profile switch');

  const pair = await app.inject({ method: 'POST', url: '/api/v1/pair/start', headers: { authorization: `Bearer ${urlToken}` } });
  assert.equal(pair.statusCode, 403, 'URL token must not start TV pairing');

  const out = await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { authorization: `Bearer ${urlToken}` } });
  assert.equal(out.statusCode, 403, 'URL token must not log out the device session');

  const prof = await app.inject({ method: 'POST', url: '/api/v1/profiles', headers: { authorization: `Bearer ${urlToken}` }, payload: { displayName: 'Evil' } });
  assert.equal(prof.statusCode, 403, 'URL token must not create profiles');
});

test('admin API keys cannot install plugins, restore backups, or install server updates', async () => {
  const admin = await createUser({ username: 'qa-apikey-admin', displayName: 'Admin', password: 'password123', isAdmin: true });
  const { key } = createApiKey(admin.id, 'automation');

  const plug = await app.inject({ method: 'POST', url: '/api/v1/admin/plugins/install', headers: { 'x-api-key': key }, payload: { id: 'foo' } });
  assert.equal(plug.statusCode, 403);

  const rest = await app.inject({ method: 'POST', url: '/api/v1/admin/backups/nonexistent/restore', headers: { 'x-api-key': key } });
  assert.equal(rest.statusCode, 403);

  const upd = await app.inject({ method: 'POST', url: '/api/v1/admin/updates/install', headers: { 'x-api-key': key } });
  assert.equal(upd.statusCode, 403);
});

test('kids profiles cannot subscribe to or import podcasts', async () => {
  const parent = await createUser({ username: 'qa-kids-parent', displayName: 'Parent', password: 'password123' });
  const kid = await createProfile(parent, parent.id, { displayName: 'Kid', isKids: true });
  const { token } = issueToken(kid.id, { deviceId: 'qa-kid-dev', deviceName: 'Tablet', platform: 'web' });

  const sub = await app.inject({ method: 'POST', url: '/api/v1/podcasts', headers: { authorization: `Bearer ${token}` }, payload: { feedUrl: 'https://example.com/feed.xml' } });
  assert.equal(sub.statusCode, 403);

  const imp = await app.inject({ method: 'POST', url: '/api/v1/podcasts/import', headers: { authorization: `Bearer ${token}` }, payload: { opml: '<opml/>' } });
  assert.equal(imp.statusCode, 403);
});

test('nextItem resumes an already-played episode that is being re-watched', async () => {
  const u = await createUser({ username: 'qa-rewatch-user', displayName: 'Viewer', password: 'password123' });
  const now = new Date().toISOString();
  db.insert('libraries', { id: 'qa-rw-lib', name: 'Shows', type: 'shows', paths: '["/tmp"]', created_at: now });
  db.insert('items', { id: 'qa-rw-show', library_id: 'qa-rw-lib', type: 'show', title: 'Test Show', sort_title: 'test show', added_at: now, updated_at: now });
  db.insert('items', { id: 'qa-rw-ep1', library_id: 'qa-rw-lib', type: 'episode', title: 'Ep 1', sort_title: 'ep 1', grandparent_id: 'qa-rw-show', parent_idx: 1, idx: 1, duration_ms: 3600000, added_at: now, updated_at: now });
  db.insert('items', { id: 'qa-rw-ep2', library_id: 'qa-rw-lib', type: 'episode', title: 'Ep 2', sort_title: 'ep 2', grandparent_id: 'qa-rw-show', parent_idx: 1, idx: 2, duration_ms: 3600000, added_at: now, updated_at: now });
  // Mark ep1 as watched, then pause halfway through a re-watch.
  db.run('INSERT INTO user_data (user_id, item_id, played, play_count, position_ms, last_played_at) VALUES (?, ?, 1, 1, 0, ?)', u.id, 'qa-rw-ep1', now);
  reportProgress(u, 'qa-rw-ep1', 1200000, 3600000, 'paused');
  const next = nextItem(u, 'qa-rw-show');
  assert.equal(next?.id, 'qa-rw-ep1');
  assert.equal(next?.userData.positionMs, 1200000);
});
