// The library's A–Z rail (src/utils/letterRail.ts): decided once the area is laid out, not by the mini player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RAIL_ROWS, railFits, railRowHeight } from '../src/utils/letterRail.ts';

// A 393×852 iPhone: 684 pt under the chips; the tab bar keeps 104 of it, with the mini player 172.
const areaH = 684;
const row = 19;

test('the rail fits only when all of it is above the bottom bar', () => {
  assert.equal(RAIL_ROWS, 28);
  assert.equal(railFits(0, row, 8), false, 'not laid out yet');
  assert.equal(railFits(areaH - 104, row, 8), true);
  assert.equal(railFits(areaH - 172, row, 8), false, 'laid out with the mini player showing: the letter sheet instead');
  assert.equal(railFits(393 - 200, row, 8), false, 'phone landscape');
});

test('a mini player that comes after the rail closes its rows up, keeping every letter above it', () => {
  assert.equal(railRowHeight(row, areaH, 104), row);
  const squeezed = railRowHeight(row, areaH, 172);
  assert.ok(squeezed < row && squeezed > row - 1);
  assert.ok(RAIL_ROWS * squeezed <= areaH - 172);
  assert.equal(railRowHeight(row, 0, 104), 0, 'never negative');
});

test('wiring: the rail is decided against the room left when the area was laid out', () => {
  const screen = readFileSync(new URL('../src/screens/Library.tsx', import.meta.url), 'utf8');
  assert.match(screen, /const rail = railWanted && railFits\(area\.free, railEntry, t\.space\.sm\);/);
  assert.match(screen, /setArea\(\{ h, free: h - bottomSpace \}\)/);
  assert.match(screen, /cardGrid\(t\.width - t\.space\.gutter \* 2 - \(rail \? railW : 0\)/);
  assert.doesNotMatch(screen, /bottomSpace - t\.space\.sm/, 'no fit check against the bar as it is now');
});
