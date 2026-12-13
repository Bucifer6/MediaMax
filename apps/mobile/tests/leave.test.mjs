// Leaving a screen (src/utils/leavePlan.ts, used by leave.ts): back when there is somewhere to go back to, else replace
// with Home (or the given screen). A player or viewer opened first (a cold-start deep link) has nothing behind it, and a
// bare router.back() there did nothing. Also the Expo Go static profile's decode floor (src/api/decodeFloor.ts).
// Run: npm test in apps/mobile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaveVia } from '../src/utils/leavePlan.ts';
import { staticMaxWidth } from '../src/api/decodeFloor.ts';

function nav(canGoBack) {
  const calls = [];
  return { calls, canGoBack: () => canGoBack, back: () => calls.push('back'), replace: (href) => calls.push(`replace ${href}`) };
}

test('leave: back when there is a screen behind', () => {
  const n = nav(true);
  leaveVia(n);
  assert.deepEqual(n.calls, ['back']);
});

test('leave: Home when the screen was opened first', () => {
  const n = nav(false);
  leaveVia(n);
  assert.deepEqual(n.calls, ['replace /']);
});

test('leave: a fallback of its own (Wrapped goes to Settings)', () => {
  const n = nav(false);
  leaveVia(n, '/(tabs)/settings');
  assert.deepEqual(n.calls, ['replace /(tabs)/settings']);
  const m = nav(true);
  leaveVia(m, '/(tabs)/settings');
  assert.deepEqual(m.calls, ['back'], 'back still wins when there is somewhere to go');
});

test('Expo Go decode floor: at least 1920 wide (1080p), not the screen', () => {
  assert.equal(staticMaxWidth(1136, false), 1920, 'small iPhone: 1080p films were transcoded at 1280');
  assert.equal(staticMaxWidth(1334, false), 1920);
  assert.equal(staticMaxWidth(2556, false), 2556);
  assert.equal(staticMaxWidth(5120, false), 3840, 'phones and tablets up to 4K');
  assert.equal(staticMaxWidth(1280, true), 1920, 'a TV box drawing its interface at 720p');
  assert.equal(staticMaxWidth(3840, true), 3840);
});
