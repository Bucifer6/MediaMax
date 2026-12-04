// Bottom space under the floating mini player on stack screens (src/utils/stackSpace.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getMiniPlayerCover, setMiniPlayerCover, stackBottomSpace, subscribeMiniPlayerCover } from '../src/utils/stackSpace.ts';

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
