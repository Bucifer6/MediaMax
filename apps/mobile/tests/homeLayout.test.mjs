import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutEntries, layoutOf, moveEntry } from '../src/utils/homeLayout.ts';

test('hidden rows come back from the saved layout, in the saved order', () => {
  const shown = [
    { id: 'continue', title: 'Continue' },
    { id: 'recent', title: '' },
  ];
  const list = layoutEntries(shown, { hidden: ['top10'], order: ['recent', 'top10', 'continue'] }, (id) => `T:${id}`);
  assert.deepEqual(list.map((e) => e.id), ['recent', 'top10', 'continue']);
  assert.equal(list[0].title, 'T:recent');
  assert.equal(list[1].hidden, true);
  assert.deepEqual(layoutOf(list), { hidden: ['top10'], order: ['recent', 'top10', 'continue'] });
});

test('rows missing from the saved order keep their place after the ordered ones', () => {
  const list = layoutEntries([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }], { hidden: [], order: ['c'] }, (x) => x);
  assert.deepEqual(list.map((e) => e.id), ['c', 'a', 'b']);
  assert.deepEqual(layoutEntries([{ id: 'a', title: 'A' }], undefined, (x) => x).map((e) => e.id), ['a']);
});

test('moving rows stops at the ends', () => {
  assert.deepEqual(moveEntry([1, 2, 3], 0, -1), [1, 2, 3]);
  assert.deepEqual(moveEntry([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(moveEntry([1, 2, 3], 2, 1), [1, 2, 3]);
});
