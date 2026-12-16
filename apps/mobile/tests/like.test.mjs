// Heart state shared by every LikeButton (src/state/likes.ts): optimistic flip, rollback, pending guard, clear.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { likeStore, toggleLike } from '../src/state/likes.ts';

beforeEach(() => likeStore.clear());

test('toggle flips at once, then takes the server value', async () => {
  let seenDuring;
  const end = await toggleLike('a', false, async (id, fav) => { seenDuring = likeStore.get(id); return { favorite: fav }; }, () => assert.fail());
  assert.equal(seenDuring, true);
  assert.equal(end, true);
  assert.equal(likeStore.get('a'), true);
  assert.equal(likeStore.isPending('a'), false);
});

test('a refused like rolls back and reports the error', async () => {
  const errors = [];
  const end = await toggleLike('a', false, async () => { throw new Error('nope'); }, (e) => errors.push(e.message));
  assert.equal(end, false);
  assert.equal(likeStore.get('a'), false);
  assert.deepEqual(errors, ['nope']);
  assert.equal(likeStore.isPending('a'), false);
});

test('a second tap while pending is ignored', async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const first = toggleLike('a', false, async (_id, fav) => { calls++; await gate; return { favorite: fav }; }, () => {});
  const second = await toggleLike('a', false, async () => { calls++; return { favorite: false }; }, () => {});
  assert.equal(second, true); // the optimistic value
  release();
  assert.equal(await first, true);
  assert.equal(calls, 1);
});

test('seed ignores an item with a toggle in flight; realtime updates apply otherwise', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const p = toggleLike('a', false, async (_id, fav) => { await gate; return { favorite: fav }; }, () => {});
  likeStore.seed('a', false);
  assert.equal(likeStore.get('a'), true);
  release();
  await p;
  likeStore.seed('a', false);
  assert.equal(likeStore.get('a'), false);
});

test('subscribers hear changes, not repeats; clear forgets everything', () => {
  let n = 0;
  const off = likeStore.subscribe(() => n++);
  likeStore.set('a', true);
  likeStore.set('a', true);
  assert.equal(n, 1);
  likeStore.clear();
  assert.equal(n, 2);
  assert.equal(likeStore.has('a'), false);
  off();
  likeStore.set('a', true);
  assert.equal(n, 2);
});

test('late responses cannot overwrite another profile’s heart or clear its pending toggle', async () => {
  likeStore.clear();
  const old = Promise.withResolvers();
  const next = Promise.withResolvers();
  const first = toggleLike('song', false, () => old.promise, assert.fail);
  likeStore.clear();
  const second = toggleLike('song', true, () => next.promise, assert.fail);
  old.resolve({ favorite: true });
  await first;
  assert.equal(likeStore.get('song'), false);
  assert.ok(likeStore.isPending('song'));
  next.resolve({ favorite: false });
  await second;
  likeStore.clear();
});
