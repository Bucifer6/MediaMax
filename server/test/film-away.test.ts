// What becomes of a film whose machine can't go on with it (services/filmAway.ts): it waits, moves, or its player starts again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whatNow, type GoneView } from '../src/services/filmAway.ts';

/** Its worker has been away for half a minute, another machine can go on, and the player has half a minute left. */
const at = (o: Partial<GoneView>) => whatNow({ why: 'away', goneMs: 30_000, next: 'yes', inHandMs: 30_000, missingMs: null, ...o });

test('it can go on elsewhere: at its worker for as long as 15 s are in hand', () => {
  assert.deepEqual([at({ inHandMs: 15_000 }), at({ inHandMs: 14_999 }), at({ goneMs: 0, inHandMs: 0 })], ['wait', 'move', 'move']);
  for (const why of ['lost', 'left', 'failed', 'header'] as const) assert.equal(at({ why, goneMs: 0 }), 'move', why);
  assert.equal(at({ why: 'lost', inHandMs: Infinity }), 'wait', 'the rest of the film is there');
});

test('it can\'t: a machine of the same kind is tried, then the player starts again when its film is used up', () => {
  const compare = (o: Partial<GoneView>) => at({ next: 'compare', ...o });
  assert.deepEqual([compare({ inHandMs: 15_000 }), compare({ inHandMs: 14_999 })], ['wait', 'move']);
  // Nothing in hand and somebody asks: for either of the two answers.
  const asks = { inHandMs: 0, missingMs: 0 };
  const fixed = (o: Partial<GoneView>) => at({ next: null, ...asks, ...o });
  for (const why of ['away', 'lost'] as const) {
    assert.deepEqual([compare({ why, ...asks, goneMs: 4_999 }), compare({ why, ...asks, goneMs: 5_000 })], ['wait', 'move'], why);
    assert.deepEqual([fixed({ why, goneMs: 4_999 }), fixed({ why, goneMs: 5_000 })], ['wait', 'start-again'], why);
  }
  for (const why of ['left', 'failed', 'header'] as const) {
    assert.deepEqual([compare({ why, ...asks, goneMs: 0 }), fixed({ why, goneMs: 0 })], ['move', 'start-again'], `${why}: nothing to wait for`);
  }
  assert.deepEqual([fixed({ inHandMs: 1_000 }), fixed({ inHandMs: 999 })], ['wait', 'start-again']);
  assert.equal(fixed({ missingMs: null }), 'wait', 'nobody asks');
  assert.equal(fixed({ why: 'failed', inHandMs: Infinity }), 'wait', 'the rest of the film is there');
});

test('nobody knows what is in hand: 15 s from the first request for a missing part', () => {
  const after = (next: GoneView['next'], ...waited: (number | null)[]) => waited.map((missingMs) => at({ next, inHandMs: null, missingMs }));
  assert.deepEqual(after('yes', null, 14_999, 15_000), ['wait', 'wait', 'move']);
  assert.deepEqual(after(null, null, 14_999, 15_000), ['wait', 'wait', 'start-again']);
  assert.deepEqual(after('compare', null, 4_999, 5_000), ['wait', 'wait', 'move'], 'a try comes sooner: it can end in a start again');
});
