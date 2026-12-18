import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixHistory } from '../src/player/history.ts';

test('mixHistory keeps the last 2000 ids in order', () => {
  const ids = Array.from({ length: 2500 }, (_, i) => `id${i}`);
  const out = mixHistory(ids);
  assert.equal(out.length, 2000);
  assert.equal(out[0], 'id500');
  assert.equal(out[1999], 'id2499');
});

test('mixHistory leaves a short list alone', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepEqual(mixHistory(ids), ['a', 'b', 'c']);
});
