// Recent searches keep the searches people meant, not every debounced partial (src/utils/recentSearches.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecent } from '../src/utils/recentSearches.ts';

test('a term replaces the partial searches it grew from', () => {
  let list = [];
  for (const term of ['bre', 'breaking', 'breaking bad']) list = addRecent(list, term);
  assert.deepEqual(list, ['breaking bad']);
});

test('case-insensitive dedupe, newest first, capped', () => {
  assert.deepEqual(addRecent(['Dune', 'Alien'], 'dune'), ['dune', 'Alien']);
  const many = Array.from({ length: 10 }, (_, i) => `term ${i}x`);
  assert.equal(addRecent(many, 'new one').length, 8);
  assert.equal(addRecent(many, 'new one')[0], 'new one');
});

test('too-short terms are ignored', () => {
  assert.deepEqual(addRecent(['Dune'], ' a '), ['Dune']);
});
