// Tab screens' bottom padding (src/utils/stackSpace.ts) and the foldable activity config (plugins/withFoldables.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { getTabBarCover, setTabBarCover, subscribeTabBarCover, tabBarBottomSpace } from '../src/utils/stackSpace.ts';

const require = createRequire(import.meta.url);

test('tab screens pad by what the bar really covers', () => {
  // Bottom bar only (no mini player): 86 measured on a Face ID iPhone.
  assert.equal(tabBarBottomSpace(86, 86, 34), 102);
  // Bar + mini player.
  assert.equal(tabBarBottomSpace(158, 86, 34), 174);
  // Side rail with nothing playing: only the home indicator area plus the gap (no fixed 72 pt for a hidden player).
  assert.equal(tabBarBottomSpace(0, 0, 21), 37);
  // Not measured yet: the estimate.
  assert.equal(tabBarBottomSpace(-1, 86, 34), 102);
});

test('the cover store only notifies on real changes', () => {
  let n = 0;
  const off = subscribeTabBarCover(() => n++);
  setTabBarCover(120.2);
  setTabBarCover(120);
  assert.equal(getTabBarCover(), 120);
  setTabBarCover(0);
  off();
  setTabBarCover(50);
  assert.equal(n, 2);
});

test('MainActivity handles fold / unfold itself (configChanges, but not density)', () => {
  const { mergeConfigChanges, REQUIRED } = require('../plugins/withFoldables.js');
  const expo = 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|smallestScreenSize';
  const merged = mergeConfigChanges(expo).split('|');
  for (const r of ['screenSize', 'smallestScreenSize', 'screenLayout', 'orientation']) assert.ok(merged.includes(r), r);
  // RN does not refresh DisplayMetrics on a density change: the activity must be recreated for it.
  assert.ok(!merged.includes('density'));
  assert.ok(!mergeConfigChanges('orientation|density|screenSize').split('|').includes('density'));
  assert.equal(new Set(merged).size, merged.length, 'no duplicates');
  assert.ok(merged.join('|').startsWith(expo), 'keeps the template order');
  assert.deepEqual(mergeConfigChanges(undefined).split('|').sort(), [...REQUIRED].sort());
});
