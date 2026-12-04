// GET /podcasts lists every feed on the server; `canManage` tells each person which ones they may change (the
// subscriber, or an admin), so the apps can hide Auto-download / Refresh / Unsubscribe instead of failing with 403.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const { buildApp } = await import('../src/app.ts');

const admin = await createUser({ username: 'podadmin', password: 'pass1234', isAdmin: true });
const alice = await createUser({ username: 'podalice', password: 'pass1234' });
const bob = await createUser({ username: 'podbob', password: 'pass1234' });
const tok = (id: string, d: string) => ({ authorization: `Bearer ${issueToken(id, { deviceId: d, deviceName: 'test', platform: 'web' }).token}` });
const app = await buildApp();
after(() => app.close());

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'podlib', 'Podcasts', 'podcasts', '[]', now);
db.insert('items', { id: 'pod-item', library_id: 'podlib', type: 'podcast', title: 'Alice’s show', sort_title: 'alice show', added_at: now, updated_at: now });
db.insert('podcast_feeds', { id: 'feed-a', item_id: 'pod-item', feed_url: 'https://example.com/a.xml', auto_download: 0, created_by: alice.id, created_at: now });

const list = async (h: Record<string, string>) => {
  const r = await app.inject({ url: '/api/v1/podcasts', headers: h });
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { id: string; canManage: boolean }[];
};

test('the subscriber and admins may manage a feed; everyone else sees it read-only', async () => {
  assert.equal((await list(tok(alice.id, 'pa'))).find((s) => s.id === 'feed-a')?.canManage, true);
  assert.equal((await list(tok(admin.id, 'pd'))).find((s) => s.id === 'feed-a')?.canManage, true);
  assert.equal((await list(tok(bob.id, 'pb'))).find((s) => s.id === 'feed-a')?.canManage, false);
});

test('canManage matches what the server enforces', async () => {
  const denied = await app.inject({ method: 'PATCH', url: '/api/v1/podcasts/feed-a', headers: tok(bob.id, 'pb2'), payload: { autoDownload: true } });
  assert.equal(denied.statusCode, 403, denied.body);
  const ok = await app.inject({ method: 'PATCH', url: '/api/v1/podcasts/feed-a', headers: tok(alice.id, 'pa2'), payload: { autoDownload: true } });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.equal(ok.json().canManage, true);
  assert.equal(ok.json().autoDownload, true);
});
