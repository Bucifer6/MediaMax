import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db, LIKES_BACKFILL } = await import('../src/db.ts');
const { createUser } = await import('../src/services/auth.ts');
const { itemsByIds } = await import('../src/services/items.ts');

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'ms-lib', 'Music', 'music', '[]', now);
const mk = (id: string, type = 'track', extra: Record<string, unknown> = {}) =>
  db.insert('items', { id, library_id: 'ms-lib', type, title: id, sort_title: id, added_at: now, updated_at: now, ...extra });

test('backfill dates existing likes by last play, else migration time', async () => {
  const u = await createUser({ username: 'ms-user', password: 'pass1234' });
  for (const t of ['ms-a', 'ms-b', 'ms-c']) mk(t);
  db.run('INSERT INTO user_data (user_id, item_id, favorite, last_played_at) VALUES (?, ?, 1, ?)', u.id, 'ms-a', '2024-01-02T03:04:05.000Z');
  db.run('INSERT INTO user_data (user_id, item_id, favorite) VALUES (?, ?, 1)', u.id, 'ms-b');
  db.run('INSERT INTO user_data (user_id, item_id, favorite, last_played_at) VALUES (?, ?, 0, ?)', u.id, 'ms-c', '2024-01-02T03:04:05.000Z');
  db.exec(LIKES_BACKFILL);
  const f = (id: string) => db.get<{ favorited_at: string | null }>('SELECT favorited_at FROM user_data WHERE item_id = ?', id)!.favorited_at;
  assert.equal(f('ms-a'), '2024-01-02T03:04:05.000Z');
  assert.match(f('ms-b')!, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.equal(f('ms-c'), null);
});

test('new columns default', async () => {
  const u = await createUser({ username: 'ms-owner', password: 'pass1234', displayName: 'Owner Name' } as any);
  mk('ms-pl', 'playlist', { owner_id: u.id });
  const row = db.get<any>('SELECT shared, generated, generated_at FROM items WHERE id = ?', 'ms-pl');
  assert.deepEqual({ ...row }, { shared: 0, generated: null, generated_at: null });
  assert.ok(db.get("SELECT 1 FROM sqlite_master WHERE name = 'music_new_releases'"));
  assert.ok(db.get("SELECT 1 FROM sqlite_master WHERE name = 'items_owner_generated'"));
  assert.ok(db.get("SELECT 1 FROM sqlite_master WHERE name = 'play_history_user_item'"));
  const [it] = itemsByIds(u, ['ms-pl']);
  assert.equal(it.shared, false);
  assert.equal(it.generated, null);
  assert.equal(it.ownerName, 'Owner Name');
});
