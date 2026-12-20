// Bottom bar / rail tab rules (src/utils/tabs.ts): five tabs at most on phones, My List and More always there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB_ORDER, highlightedTab, tabVisible } from '../src/utils/tabs.ts';

const shown = (caps, tv) => TAB_ORDER.filter((n) => tabVisible(n, caps, tv));
const online = { offline: false, liveTv: true, requests: true };

test('phones: five tabs, My List and More always', () => {
  assert.deepEqual(shown(online, false), ['index', 'libraries', 'live', 'mylist', 'more']);
  // With music on the server, Music takes My List's place (My List is in More).
  assert.deepEqual(shown({ ...online, music: true }, false), ['index', 'libraries', 'live', 'listen', 'more']);
  assert.deepEqual(shown({ ...online, music: true, liveTv: false }, false), ['index', 'libraries', 'search', 'listen', 'more']);
  assert.equal(highlightedTab('mylist', { ...online, music: true }, false), 'more');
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
  // A music plugin adds the Music tab (once, beside Lidarr), and is all of Discover when requests are off.
  assert.deepEqual(discoverTabs(null, ['track']), ['all', 'movie', 'show', 'music', 'people']);
  assert.deepEqual(discoverTabs({ tmdb: true, music: true }, ['track']), ['all', 'movie', 'show', 'music', 'people']);
  assert.deepEqual(discoverTabs({ tmdb: true, music: true }, ['track'], false), ['music']);
  // A debrid-style plugin (films, episodes) fills Movies and TV, with or without requests.
  assert.deepEqual(discoverTabs(null, ['movie', 'episode', 'track'], false), ['movie', 'show', 'music']);
  assert.deepEqual(discoverTabs({ tmdb: false, music: true }, ['movie', 'episode']), ['movie', 'show', 'music']);
  assert.deepEqual(discoverTabs(null, ['movie', 'episode']), ['all', 'movie', 'show', 'people']);
  assert.deepEqual(discoverTabs({ tmdb: true }, [], false), []);
});

test('TV: the Discover tab shows for a music plugin even with requests off', () => {
  const caps = { offline: false, liveTv: false, requests: false };
  assert.equal(tabVisible('discover', caps, true), false);
  assert.equal(tabVisible('discover', { ...caps, discover: true }, true), true);
  assert.equal(tabVisible('discover', { ...caps, requests: true }, true), true);
});

import { requestActions, toggleSeason, seasonsBody, canRemoveFromArr } from '../src/utils/requests.ts';
test('request actions follow the viewer (manager, requester, others)', () => {
  const r = (status, by = 'u1', itemId = null) => ({ status, mediaType: 'movie', requestedBy: { id: by }, itemId });
  const mine = requestActions(r('pending'), { id: 'u1', manager: false });
  assert.equal(mine.withdraw, true);
  assert.equal(mine.remove, true);
  assert.equal(mine.quickApprove, false);
  assert.equal(requestActions(r('approved'), { id: 'u1', manager: false }).remove, false);
  assert.equal(requestActions(r('pending', 'u2'), { id: 'u1', manager: false }).remove, false);
  const m = requestActions(r('failed', 'u2'), { id: 'u1', manager: true });
  assert.equal(m.retry, true);
  assert.equal(m.review, true);
  assert.equal(m.decline, true);
  assert.equal(m.withdraw, false);
  assert.equal(requestActions(r('available', 'u2', 'i1'), { id: 'u1', manager: false }).open, true);
});
test('review sheet seasons', () => {
  assert.deepEqual(toggleSeason(null, [1, 2, 3], 2, false), [1, 3]);
  assert.deepEqual(toggleSeason([3], [1, 2, 3], 1, true), [1, 3]);
  assert.deepEqual(toggleSeason([1], [1, 2], 1, true), [1]);
  assert.deepEqual(seasonsBody({ mediaType: 'show', seasonMode: 'specific' }, null), { seasonMode: 'all' });
  assert.deepEqual(seasonsBody({ mediaType: 'show', seasonMode: 'latest' }, null), { seasonMode: 'latest' });
  assert.deepEqual(seasonsBody({ mediaType: 'show', seasonMode: 'all' }, [2]), { seasonMode: 'specific', seasons: [2] });
  assert.deepEqual(seasonsBody({ mediaType: 'movie', seasonMode: 'all' }, null), {});
  assert.equal(canRemoveFromArr([{ mediaType: 'movie', status: 'pending', requestedBy: { id: 'x' } }]), false);
  assert.equal(canRemoveFromArr([{ mediaType: 'show', status: 'available', requestedBy: { id: 'x' } }]), true);
});
