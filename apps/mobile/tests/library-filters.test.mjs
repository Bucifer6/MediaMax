import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LETTERS, libraryYears, showLetterJump } from '../src/utils/library.ts';

test('A-Z letters and when the jump bar shows', () => {
  assert.equal(LETTERS.length, 27);
  assert.equal(LETTERS[0], '#');
  assert.equal(showLetterJump('title', 'asc'), true);
  assert.equal(showLetterJump('title', 'desc'), false);
  assert.equal(showLetterJump('year', 'asc'), false);
});

test('year choices run from next year back to 1920', () => {
  const ys = libraryYears(new Date('2026-06-01T00:00:00Z'));
  assert.equal(ys[0], 2027);
  assert.equal(ys.at(-1), 1920);
  assert.equal(ys.length, 108);
});
