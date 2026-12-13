// The pinned footer the toast keeps clear of, and where the toast sits (src/utils/footerSpace.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPinnedFooter, getPinnedFooter, setPinnedFooter, subscribePinnedFooter, toastBottom } from '../src/utils/footerSpace.ts';

test('a screen that loses focus clears only its own footer', () => {
  const settings = {};
  const user = {};
  setPinnedFooter(settings, 140.4);
  assert.equal(getPinnedFooter(), 140);
  // The pushed screen reports before the one under it hears it lost focus.
  setPinnedFooter(user, 150);
  clearPinnedFooter(settings);
  assert.equal(getPinnedFooter(), 150);
  clearPinnedFooter(user);
  assert.equal(getPinnedFooter(), 0);
});

test('listeners hear only real changes', () => {
  const page = {};
  let n = 0;
  const off = subscribePinnedFooter(() => n++);
  setPinnedFooter(page, 0);
  setPinnedFooter(page, 120);
  setPinnedFooter(page, 120.2);
  clearPinnedFooter({});
  clearPinnedFooter(page);
  off();
  setPinnedFooter(page, 90);
  assert.equal(n, 3);
  clearPinnedFooter(page);
});

test('the toast sits above whatever covers the bottom', () => {
  const gap = 16;
  // Tab bar only (Face ID iPhone): above the bar.
  assert.equal(toastBottom({ bar: 83, footer: 0, keyboard: 0, inset: 34 }, gap), 99);
  // A save bar pinned on the tab bar: above the save bar, not on Save.
  assert.equal(toastBottom({ bar: 83, footer: 140, keyboard: 0, inset: 34 }, gap), 156);
  // Keyboard up (the bar's last measurement is stale): above the keyboard.
  assert.equal(toastBottom({ bar: 83, footer: 140, keyboard: 336, inset: 34 }, gap), 352);
  // Nothing at the bottom (a player): clear of the home indicator.
  assert.equal(toastBottom({ bar: 0, footer: 0, keyboard: 0, inset: 34 }, gap), 50);
});
