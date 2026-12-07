/**
 * Imported resume points and the Continue watching row: an imported resume point keeps its place by the date the
 * source server last played it, and one the source sent no date for goes to the back of the row (not to the front, as
 * if it had just been watched).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { db } = await import('../src/db.ts');
const auth = await import('../src/services/auth.ts');
const items = await import('../src/services/items.ts');
const { applyResume } = await import('../src/services/import/common.ts');

const now = new Date().toISOString();
const user = await auth.createUser({ username: 'viewer', password: 'pass1234' });
db.insert('libraries', { id: 'lib-m', name: 'Movies', type: 'movies', paths: '[]', created_at: now });
for (const id of ['m-recent', 'm-old', 'm-undated']) {
  db.insert('items', { id, library_id: 'lib-m', type: 'movie', title: id, sort_title: id, added_at: now, updated_at: now });
}
const row = () => items.continueWatching(auth.getUser(user.id)).map((i) => i.id);
const lastPlayed = (id: string) => db.get<{ last_played_at: string | null }>('SELECT last_played_at FROM user_data WHERE user_id = ? AND item_id = ?', user.id, id)?.last_played_at;

test('an imported resume point without a date goes behind dated ones', () => {
  const lastWeek = new Date(Date.now() - 7 * 86400000).toISOString();
  assert.equal(applyResume(user.id, 'm-recent', { positionMs: 600000, lastPlayed: lastWeek }), true);
  assert.equal(applyResume(user.id, 'm-old', { positionMs: 600000, lastPlayed: '2019-03-04T20:11:22.0000000Z' }), true);
  assert.equal(applyResume(user.id, 'm-undated', { positionMs: 600000, lastPlayed: null }), true);
  assert.deepEqual(row(), ['m-recent', 'm-old', 'm-undated']);
  assert.equal(lastPlayed('m-undated'), null);
});

test('running the import again does not move an undated resume point to the front', () => {
  assert.equal(applyResume(user.id, 'm-undated', { positionMs: 700000, lastPlayed: null }), true);
  assert.deepEqual(row(), ['m-recent', 'm-old', 'm-undated']);
  assert.equal(lastPlayed('m-undated'), null);
});

test('an undated resume point never replaces a position that has a date', () => {
  assert.equal(applyResume(user.id, 'm-old', { positionMs: 100000, lastPlayed: null }), false);
  assert.equal(db.get<{ position_ms: number }>('SELECT position_ms FROM user_data WHERE user_id = ? AND item_id = ?', user.id, 'm-old')?.position_ms, 600000);
});
