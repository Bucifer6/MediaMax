// Bottom space under the app's bar (tab bar and now-playing bar) on stack screens (src/utils/stackSpace.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bottomCoverFor, getMiniPlayerCover, setBottomBarShown, setMiniPlayerCover, stackBottomSpace, subscribeMiniPlayerCover } from '../src/utils/stackSpace.ts';

test('no mini player: the screen keeps its own padding', () => {
  assert.equal(stackBottomSpace(48, 0), 48);
});

test('a showing mini player raises the padding past it', () => {
  // Face ID iPhone: 34 inset + 4 + 64 bar.
  assert.equal(stackBottomSpace(48, 102), 118);
  // Screens that already leave more keep theirs.
  assert.equal(stackBottomSpace(144, 102), 144);
});

test('listeners hear only real changes', () => {
  let n = 0;
  const off = subscribeMiniPlayerCover(() => n++);
  setMiniPlayerCover(102);
  setMiniPlayerCover(102.2);
  assert.equal(getMiniPlayerCover(), 102);
  setMiniPlayerCover(0);
  off();
  setMiniPlayerCover(50);
  assert.equal(n, 2);
  setMiniPlayerCover(0);
});

test('a player over a screen hides the bar but the screen keeps its bottom space', () => {
  setMiniPlayerCover(150);
  setBottomBarShown(false);
  // The detail page under the player keeps its padding, so it comes back scrolled where it was.
  assert.equal(bottomCoverFor('bar'), 150);
  // Screens that never have the bar (profile editing, the players) reserve nothing.
  assert.equal(bottomCoverFor('none'), 0);
  // A toast over the whole app drops to the bottom edge.
  assert.equal(bottomCoverFor(undefined), 0);
  setBottomBarShown(true);
  assert.equal(bottomCoverFor(undefined), 150);
  assert.equal(bottomCoverFor('bar'), 150);
  assert.equal(bottomCoverFor('none'), 0);
  setMiniPlayerCover(0);
});

test('hiding and showing the bar notifies once each', () => {
  let n = 0;
  const off = subscribeMiniPlayerCover(() => n++);
  setBottomBarShown(false);
  setBottomBarShown(false);
  setBottomBarShown(true);
  off();
  assert.equal(n, 2);
});
