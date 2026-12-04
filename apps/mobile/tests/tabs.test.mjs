// Bottom bar / rail tab rules (src/utils/tabs.ts): five tabs at most on phones, My List and More always there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB_ORDER, highlightedTab, tabVisible } from '../src/utils/tabs.ts';

const shown = (caps, tv) => TAB_ORDER.filter((n) => tabVisible(n, caps, tv));
const online = { offline: false, liveTv: true, requests: true };

test('phones: five tabs, My List and More always', () => {
  assert.deepEqual(shown(online, false), ['index', 'libraries', 'live', 'mylist', 'more']);
  assert.deepEqual(shown({ ...online, liveTv: false }, false), ['index', 'libraries', 'search', 'mylist', 'more']);
  assert.deepEqual(shown({ ...online, requests: false }, false), ['index', 'libraries', 'live', 'mylist', 'more']);
  for (const liveTv of [true, false]) for (const requests of [true, false]) assert.ok(shown({ offline: false, liveTv, requests }, false).length <= 5);
});

test('TV bar is unchanged', () => {
  assert.deepEqual(shown(online, true), ['index', 'libraries', 'live', 'search', 'discover', 'settings']);
  assert.deepEqual(shown({ ...online, liveTv: false, requests: false }, true), ['index', 'libraries', 'search', 'settings']);
});

test('offline: Downloads and Settings only', () => {
  const off = { ...online, offline: true };
  assert.deepEqual(shown(off, false), ['downloads', 'settings']);
  assert.deepEqual(shown(off, true), ['downloads', 'settings']);
});

test('More stays lit while a screen it lists is open', () => {
  assert.equal(highlightedTab('settings', online, false), 'more');
  assert.equal(highlightedTab('discover', online, false), 'more');
  assert.equal(highlightedTab('mylist', online, false), 'mylist');
  assert.equal(highlightedTab('settings', online, true), 'settings');
  assert.equal(highlightedTab('settings', { ...online, offline: true }, false), 'settings');
});

import { discoverTabs } from '../src/utils/discover.ts';
test('Discover tabs follow what the server can request', () => {
  assert.deepEqual(discoverTabs(null), ['all', 'movie', 'show', 'people']);
  assert.deepEqual(discoverTabs({ tmdb: true, music: true, books: true }), ['all', 'movie', 'show', 'music', 'books', 'people']);
  assert.deepEqual(discoverTabs({ tmdb: false, music: true, books: false }), ['music']);
});
