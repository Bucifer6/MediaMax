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

test('a second click while a toggle is pending is ignored', async () => {
  likeStore.clear();
  let calls = 0;
  let release!: () => void;
  const api = () => { calls++; return new Promise<{ favorite: boolean }>((res) => { release = () => res({ favorite: true }); }); };
  const first = toggleLike('p1', false, api, () => {});
  assert.equal(likeStore.isPending('p1'), true);
  assert.equal(await toggleLike('p1', true, api, () => {}), true, 'ignored, reports the optimistic state');
  assert.equal(calls, 1);
  release();
  await first;
  assert.equal(likeStore.isPending('p1'), false);
  assert.equal(likeStore.get('p1'), true);
});

test('store is cleared on user change and fresh data replaces a stored value unless a toggle is pending', async () => {
  likeStore.clear();
  likeStore.set('x', true);
  let n = 0;
  const off = likeStore.subscribe(() => n++);
  likeStore.clear();
  assert.equal(likeStore.get('x'), undefined);
  assert.equal(n, 1, 'hearts are told to re-read');
  likeStore.seed('x', true);
  likeStore.seed('x', false);
  assert.equal(likeStore.get('x'), false, 'a fresh fetch replaces what was stored');
  let release!: () => void;
  const pend = toggleLike('x', false, () => new Promise((res) => { release = () => res({ favorite: true }); }), () => {});
  likeStore.seed('x', false);
  assert.equal(likeStore.get('x'), true, 'a pending toggle is not overwritten');
  release();
  await pend;
  off();
});
