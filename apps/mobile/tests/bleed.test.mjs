// Full-bleed artwork around SafeSides (src/utils/bleed.ts): content inset, backgrounds edge to edge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_BLEED, bleedBesideRail, bleedFill, bleedMargins, bleedScroll, bleedWidth } from '../src/utils/bleed.ts';

// iPhone landscape: Dynamic Island on the left, home indicator side on the right (unequal insets).
const LANDSCAPE = { left: 59, right: 47 };

test('in-flow artwork widens by each side inset', () => {
  assert.deepEqual(bleedMargins(LANDSCAPE), { marginLeft: -59, marginRight: -47 });
  assert.equal(bleedWidth(852 - 59 - 47, LANDSCAPE), 852); // back to the whole window
  assert.deepEqual(bleedMargins(NO_BLEED), { marginLeft: -0, marginRight: -0 });
});

test('a scroll view hosting a backdrop spans the window and pads its content back inside the safe areas', () => {
  const { style, contentContainerStyle } = bleedScroll(LANDSCAPE);
  // Net horizontal offset of the content is zero: same place as without bleeding.
  assert.equal(style.marginLeft + contentContainerStyle.paddingLeft, 0);
  assert.equal(style.marginRight + contentContainerStyle.paddingRight, 0);
});

test('background layers fill the screen plus the side safe areas', () => {
  assert.deepEqual(bleedFill(LANDSCAPE), { position: 'absolute', top: 0, bottom: 0, left: -59, right: -47 });
});

test('tab screens beside the navigation rail do not bleed left (under the rail)', () => {
  assert.deepEqual(bleedBesideRail(LANDSCAPE, true), { left: 0, right: 47 });
  assert.deepEqual(bleedBesideRail(LANDSCAPE, false), LANDSCAPE);
});
