// DLNA SystemUpdateID moves on when items change, not only when their number does: renderers that cache by it
// (many TVs, Kodi) re-read titles and art.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const { systemUpdateId } = await import('../src/services/dlna.ts');

const now = new Date().toISOString();
db.run('INSERT INTO libraries (id, name, type, paths, created_at) VALUES (?, ?, ?, ?, ?)', 'du-lib', 'Movies', 'movies', '[]', now);
const add = (id: string) => db.insert('items', { id, library_id: 'du-lib', type: 'movie', title: id, sort_title: id, added_at: now, updated_at: now });

test('SystemUpdateID changes on a retitle, new art and a swap that keeps the count', () => {
  add('du-a');
  add('du-b');
  const seen = new Set([systemUpdateId()]);
  const changed = (what: string) => {
    const id = systemUpdateId();
    assert.ok(Number.isInteger(id) && id >= 0 && id < 2 ** 32, `${what}: a ui4`);
    assert.ok(!seen.has(id), `${what}: a new SystemUpdateID`);
    seen.add(id);
  };
  db.run('UPDATE items SET title = ?, sort_title = ? WHERE id = ?', 'Better title', 'better title', 'du-a');
  changed('retitle');
  db.run('UPDATE items SET poster = ? WHERE id = ?', '/img/x.jpg', 'du-a');
  changed('new poster');
  db.run('DELETE FROM items WHERE id = ?', 'du-b');
  add('du-c');
  changed('one file replaced by another');
  const before = systemUpdateId();
  assert.equal(systemUpdateId(), before, 'stable while nothing changes');
});
