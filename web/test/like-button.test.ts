// The heart's optimistic toggle and its shared state (run: npm test -w web).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { likeStore, toggleLike } from '../src/utils/like.ts';

test('LikeButton toggles optimistically and rolls back on error', async () => {
  likeStore.clear();
  const seen: Array<boolean | undefined> = [];
  const off = likeStore.subscribe(() => seen.push(likeStore.get('t1')));

  // Optimistic: the heart is already on while the request is still pending.
  let release!: () => void;
  const pending = toggleLike('t1', false, () => new Promise((res) => { release = () => res({ favorite: true }); }), () => assert.fail('no error expected'));
  assert.equal(likeStore.get('t1'), true);
  release();
  assert.equal(await pending, true);
  assert.equal(likeStore.get('t1'), true);

  // The server refuses: back to the previous state and the error is reported.
  const errors: unknown[] = [];
  const boom = new Error('nope');
  const end = await toggleLike('t1', true, () => Promise.reject(boom), (e) => errors.push(e));
  assert.equal(end, true);
  assert.equal(likeStore.get('t1'), true);
  assert.deepEqual(seen, [true, false, true], 'subscribers saw the optimistic flip and the rollback');
  assert.deepEqual(errors, [boom]);

  // Un-liking and failing returns to liked; failing a like returns to unliked.
  await toggleLike('t2', false, () => Promise.reject(boom), () => {});
  assert.equal(likeStore.get('t2'), false);
  off();
});

test('likeStore only notifies on change', () => {
  likeStore.clear();
  let n = 0;
  const off = likeStore.subscribe(() => n++);
  likeStore.set('a', true);
  likeStore.set('a', true);
  likeStore.set('a', false);
  assert.equal(n, 2);
  off();
});
