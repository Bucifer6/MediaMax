// The app-wide navigation bar (src/utils/chrome.ts): which screens keep the tab bar, which only the mini player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeTab, appStack, besideRail, bottomChrome, routeChrome, stackNames, tabHref } from '../src/utils/chrome.ts';

test('the tab bar stays on the tabs and on every screen opened from them', () => {
  for (const name of ['(tabs)', 'dj', 'your-dj', 'item/[id]', 'library/[id]', 'browse/[kind]', 'radio', 'podcasts', 'settings/playback', 'admin', 'calendar', 'my-list', 'notifications', 'help/index', 'watch-party', 'tv-remote']) {
    assert.equal(routeChrome(name), 'bar', name);
  }
});

test('players, Now Playing, viewers and the sign-in gates have no bar', () => {
  for (const name of ['index', 'connect', 'login', 'profiles', 'profile-edit', 'player/[id]', 'live/[id]', 'live/multiview', 'source-player', 'music', 'photo/[id]', 'settings/wrapped', 'invite/[code]', 'set-password/[token]', '__root', '+not-found', '_sitemap', undefined]) {
    assert.equal(routeChrome(name), 'none', String(name));
  }
});


test('Android: the top screen decides; iOS looks through native modals to the screen they cover', () => {
  assert.equal(bottomChrome(['(tabs)', 'dj'], false), 'bar');
  assert.equal(bottomChrome(['(tabs)', 'player/[id]'], false), 'none');
  assert.equal(bottomChrome(['(tabs)', 'player/[id]'], true), 'bar');
  assert.equal(bottomChrome(['(tabs)', 'item/[id]', 'music'], true), 'bar');
  assert.equal(bottomChrome(['(tabs)', 'item/[id]', 'music'], false), 'none');
  // A native modal alone (a cold-start link straight into the player) has nothing under it.
  assert.equal(bottomChrome(['player/[id]'], true), 'none');
  assert.equal(bottomChrome([], true), 'none');
  assert.equal(bottomChrome(['login'], true), 'none');
});

test('screens beside the rail: every bar screen except the tabs (they place themselves)', () => {
  assert.equal(besideRail('dj'), true);
  assert.equal(besideRail('admin'), true);
  assert.equal(besideRail('(tabs)'), false);
  assert.equal(besideRail('player/[id]'), false);
  assert.equal(besideRail('login'), false);
});

test('the open tab comes from the tabs route under the stack', () => {
  const state = { routes: [{ name: '(tabs)', state: { index: 1, routes: [{ name: 'index' }, { name: 'libraries' }] } }, { name: 'dj' }] };
  assert.equal(activeTab(state), 'libraries');
  assert.equal(activeTab({ routes: [{ name: '(tabs)' }] }), 'index');
  assert.equal(activeTab({ routes: [{ name: 'login' }] }), undefined);
  assert.equal(activeTab(undefined), undefined);
});

test('tab addresses', () => {
  assert.equal(tabHref('index'), '/(tabs)');
  assert.equal(tabHref('libraries'), '/(tabs)/libraries');
});

// useRootNavigationState() gives the navigation container's state: expo-router wraps the app's root Stack in one
// '__root' route. Reading the container's routes directly would see only '__root'.
const container = (routes, index = routes.length - 1) => ({ index: 0, routes: [{ name: '__root', state: { index, routes } }] });

test('the app stack is unwrapped from the container state', () => {
  const app = appStack(container([{ name: '(tabs)' }, { name: 'dj' }]));
  assert.deepEqual(stackNames(app), ['(tabs)', 'dj']);
  assert.equal(bottomChrome(stackNames(app), true), 'bar');
  // Players, Now Playing and the gates still hide it when read through the wrapper.
  assert.equal(bottomChrome(stackNames(appStack(container([{ name: '(tabs)' }, { name: 'player/[id]' }]))), false), 'none');
  assert.equal(bottomChrome(stackNames(appStack(container([{ name: 'login' }]))), true), 'none');
  // Not rendered yet: nothing, rather than the wrapper's own name.
  assert.deepEqual(stackNames(appStack({ index: 0, routes: [{ name: '__root' }] })), []);
  // A state without the wrapper is the stack itself.
  assert.deepEqual(stackNames(appStack({ routes: [{ name: '(tabs)' }] })), ['(tabs)']);
});

test('the top route is the focused one, not a preloaded route after it', () => {
  const app = appStack(container([{ name: '(tabs)' }, { name: 'dj' }, { name: 'player/[id]' }], 1));
  assert.deepEqual(stackNames(app), ['(tabs)', 'dj']);
  assert.equal(bottomChrome(stackNames(app), false), 'bar');
});

test('the open tab is read through the wrapper too', () => {
  const app = appStack(container([{ name: '(tabs)', state: { index: 2, routes: [{ name: 'index' }, { name: 'search' }, { name: 'libraries' }] } }, { name: 'item/[id]' }]));
  assert.equal(activeTab(app), 'libraries');
});
