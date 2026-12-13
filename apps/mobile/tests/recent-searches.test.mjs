// Recent searches keep the searches people meant, not every debounced partial (src/utils/recentSearches.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRecent, readRecent, recentSearchesKey, recentSearchesPrefix, SHARED_RECENT_SEARCHES_KEY } from '../src/utils/recentSearches.ts';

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

test('kept per server and per user or profile, never in the old shared list', () => {
  const parent = recentSearchesKey('srv1', 'u-parent');
  const kids = recentSearchesKey('srv1', 'u-kids');
  const elsewhere = recentSearchesKey('srv2', 'u-parent');
  assert.equal(new Set([parent, kids, elsewhere, SHARED_RECENT_SEARCHES_KEY]).size, 4);
  // Signing out of srv1 sweeps everyone's list there (session.tsx), and nothing of srv2's.
  assert.ok(parent.startsWith(recentSearchesPrefix('srv1')) && kids.startsWith(recentSearchesPrefix('srv1')));
  assert.ok(!elsewhere.startsWith(recentSearchesPrefix('srv1')));
  assert.ok(!SHARED_RECENT_SEARCHES_KEY.startsWith(recentSearchesPrefix('srv1')));
});

test('a stored list is read back as terms only', () => {
  assert.deepEqual(readRecent(['Dune', 3, null, 'Alien']), ['Dune', 'Alien']);
  assert.deepEqual(readRecent(null), [], 'nothing stored, or a cleared value');
  assert.deepEqual(readRecent({ 0: 'Dune' }), []);
  assert.equal(readRecent(Array.from({ length: 12 }, (_, i) => `t${i}`)).length, 8);
});
