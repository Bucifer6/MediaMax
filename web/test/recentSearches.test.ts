// Recent searches are kept per user or profile on the device (run: npm test -w web).
// Regression: one list was shared by everyone, so a kids profile was shown a parent's search terms.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
});
const { forgetSearch, recentSearches, rememberSearch } = await import('../src/utils/recentSearches.ts');

test("a profile never sees another profile's searches", () => {
  store.clear();
  rememberSearch('parent', 'late night thriller');
  assert.deepEqual(recentSearches('parent'), ['late night thriller']);
  assert.deepEqual(recentSearches('kid'), []);
  rememberSearch('kid', 'dinosaurs');
  assert.deepEqual(recentSearches('kid'), ['dinosaurs']);
  assert.deepEqual(recentSearches('parent'), ['late night thriller']);
});

test('the old shared list is dropped, not handed to whoever searches first', () => {
  store.clear();
  store.set('vibe.search.recent', JSON.stringify(['late night thriller']));
  assert.deepEqual(recentSearches('kid'), []);
  assert.equal(store.has('vibe.search.recent'), false);
});

test('newest first, once whatever the case, at most 8, short terms skipped', () => {
  store.clear();
  for (const t of ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']) rememberSearch('u', t);
  rememberSearch('u', 'FOUR');
  rememberSearch('u', 'x');
  assert.deepEqual(recentSearches('u'), ['FOUR', 'nine', 'eight', 'seven', 'six', 'five', 'three', 'two']);
  assert.deepEqual(forgetSearch('u', 'nine'), ['FOUR', 'eight', 'seven', 'six', 'five', 'three', 'two']);
  assert.deepEqual(forgetSearch('u', null), []);
  assert.equal(store.has('vibe.search.recent.u'), false);
});
