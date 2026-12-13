// The tabs navigator's bridge to the app-wide NavBar and the tab history Back uses (src/state/tabsBridge.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { backFromTab, clearTabsBridge, getTabsBridge, openedTab, setTabsBridge, subscribeTabsBridge, tabBack } from '../src/state/tabsBridge.ts';

test('the tab history keeps each tab once, the open one last', () => {
  assert.deepEqual(openedTab([], 'index'), ['index']);
  assert.deepEqual(openedTab(['index', 'more'], 'settings'), ['index', 'more', 'settings']);
  assert.deepEqual(openedTab(['index', 'settings', 'downloads'], 'settings'), ['index', 'downloads', 'settings']);
});

test('Back goes to the tab opened before, and leaves the history', () => {
  assert.deepEqual(tabBack(['index', 'settings'], 'settings'), { to: 'index', history: ['index'] });
  assert.deepEqual(tabBack(['settings'], 'settings'), { to: undefined, history: [] });
  // Not the open tab (nothing recorded for it): no target, nothing changes.
  assert.deepEqual(tabBack(['index', 'more'], 'settings'), { to: undefined, history: ['index', 'more'] });
});

test('Settings opened from Home goes back to Home, from More to More', () => {
  const press = () => undefined;
  setTabsBridge({ active: 'index', press });
  // Home's account button.
  setTabsBridge({ active: 'settings', press });
  assert.equal(backFromTab('settings'), 'index');
  setTabsBridge({ active: 'index', press });
  setTabsBridge({ active: 'more', press });
  setTabsBridge({ active: 'settings', press });
  // Settings → Downloads → Back → Settings → Back → More (no loop between the two).
  setTabsBridge({ active: 'downloads', press });
  assert.equal(backFromTab('downloads'), 'settings');
  setTabsBridge({ active: 'settings', press });
  assert.equal(backFromTab('settings'), 'more');
  setTabsBridge({ active: 'more', press });
  clearTabsBridge(press);
  assert.equal(getTabsBridge(), null);
});

test('opened first (a link), or with no bridge (TV): no origin, the caller falls back to More', () => {
  assert.equal(backFromTab('settings'), undefined);
  const press = () => undefined;
  setTabsBridge({ active: 'settings', press });
  assert.equal(backFromTab('settings'), undefined);
  clearTabsBridge(press);
});

test('a second tabs navigator going away hands the bar back to the one still on screen', () => {
  let n = 0;
  const off = subscribeTabsBridge(() => n++);
  const lower = () => undefined;
  const upper = () => undefined;
  setTabsBridge({ active: 'libraries', press: lower });
  setTabsBridge({ active: 'index', press: upper });
  assert.equal(getTabsBridge()?.press, upper);
  // The covered one changing does not take the bar from the one on top.
  setTabsBridge({ active: 'mylist', press: lower });
  assert.equal(getTabsBridge()?.press, upper);
  // Android Back pops the upper tabs: the lower one's bridge, with its open tab, is current again.
  clearTabsBridge(upper);
  assert.equal(getTabsBridge()?.press, lower);
  assert.equal(getTabsBridge()?.active, 'mylist');
  // Withdrawing twice, or a bridge that is not registered, changes nothing.
  clearTabsBridge(upper);
  assert.equal(getTabsBridge()?.press, lower);
  // Re-publishing the same tab is not a change.
  const before = n;
  setTabsBridge({ active: 'mylist', press: lower });
  assert.equal(n, before);
  clearTabsBridge(lower);
  assert.equal(getTabsBridge(), null);
  off();
});
