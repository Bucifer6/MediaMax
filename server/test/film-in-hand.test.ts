// How much film a player has in hand (filmInHand.ts): from where the viewer is now to the end of what the player was sent.
// First the reckoning by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { FilmInHand, isSkip } = await import('../src/services/filmInHand.ts');
const { partLimits } = await import('../src/services/filmRuns.ts');

/* ------------------------------- the reckoning ------------------------------ */

/** Parts of 4 s; times in seconds. */
function player(partSeconds = 4) {
  const hand = new FilmInHand(partSeconds * 1000, 0);
  return {
    hand,
    sent: (...parts: number[]) => parts.forEach((n) => hand.sent(n * partSeconds * 1000, (n + 1) * partSeconds * 1000)),
    at: (position: number, now: number, rate: unknown = 1) => hand.position(position * 1000, true, rate, now * 1000),
    pausedAt: (position: number, now: number) => hand.position(position * 1000, false, 1, now * 1000),
    started: (now: number) => hand.started(now * 1000),
    has: (now: number) => {
      const ms = hand.value(now * 1000);
      return ms === null ? null : ms / 1000;
    },
  };
}
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

test('parts sent to 60 s and the viewer at 20 s: 40 s, and less as the film plays; nothing goes on while it is paused', () => {
  const p = player();
  p.sent(...upTo(15));
  assert.equal(p.has(100), null, 'nobody has said where the viewer is');
  assert.equal(p.hand.reports, false);
  p.at(20, 100);
  assert.equal(p.hand.reports, true);
  assert.equal(p.has(100), 40);
  assert.equal(p.has(110), 30);
  p.sent(15);
  assert.equal(p.has(110), 34);
  p.pausedAt(30, 110);
  assert.equal(p.has(110), 34);
  assert.equal(p.has(500), 34);
  p.at(30, 500);
  assert.equal(p.has(510), 24);
  // It stands still at the end of what it has, whatever the clock says.
  assert.equal(p.has(600), 0);
});

test('at twice the speed 40 s last for 20; a speed that no player has counts as the normal one', () => {
  const p = player();
  p.sent(...upTo(15));
  const after10 = (rate: unknown) => {
    p.at(20, 100, rate);
    return p.has(110);
  };
  assert.equal(after10(2), 20);
  assert.equal(after10(0.25), 37.5);
  assert.equal(after10(4), 0);
  assert.equal(after10(1.03), 29.7);
  for (const odd of [undefined, null, 0, 0.2, 4.1, -1, 1000, NaN, Infinity, '2', 'x', {}, [2], true]) assert.equal(after10(odd), 30, String(odd));
});

test('a clock that goes back gives nobody more than was sent', () => {
  const p = player();
  p.sent(...upTo(15));
  p.at(20, 100);
  assert.equal(p.has(90), 40);
});

test('a start forgets the position and the parts, but not that this player reports', () => {
  const p = player();
  p.sent(...upTo(15));
  p.at(20, 100);
  assert.equal(p.hand.startedAt, 0);
  p.started(105);
  assert.equal(p.hand.startedAt, 105_000);
  assert.equal(p.has(105), null);
  assert.equal(p.hand.reports, true);
  p.sent(250, 251);
  assert.equal(p.has(106), null, 'until the next report');
  p.at(1000, 107);
  assert.equal(p.has(107), 8);
});

test('a report that was on its way while the viewer skipped still says the old position: nobody knows what is in hand', () => {
  const p = player();
  p.sent(...upTo(33));
  p.at(90, 100);
  assert.equal(p.has(100), 42);
  p.started(105);
  p.at(100, 105.1);
  assert.equal(p.has(105.1), null, 'before the first part');
  p.sent(250, 251);
  assert.equal(p.has(106), null, 'not a quarter of an hour');
  p.at(1000, 107);
  assert.equal(p.has(107), 8);
  // Back again, and the same the other way round.
  p.started(110);
  p.sent(25);
  p.at(1003, 110.1);
  assert.equal(p.has(110.1), null);
});

test('a part that is still on its way is not in hand, nor is what comes after it', () => {
  // Also with parts of one second, which are no longer than the gap that two of them may have between them.
  for (const seconds of [4, 1]) {
    const p = player(seconds);
    p.sent(0, 1, 3, 4, 5);
    p.at(0, 100);
    assert.equal(p.has(100), 2 * seconds);
    p.sent(2);
    assert.equal(p.has(100), 6 * seconds);
    // Sent twice, and in any order.
    p.sent(3, 8, 7, 6, 0);
    assert.equal(p.has(100), 9 * seconds);
  }
});

test('stretches less than a second apart are one, whichever is sent last', () => {
  const p = player();
  p.hand.sent(0, 4000);
  p.hand.sent(8000, 12_000);
  p.at(0, 0);
  assert.equal(p.has(0), 4);
  p.hand.sent(4900, 7100);
  assert.equal(p.has(0), 12);
  p.hand.sent(13_000, 16_000);
  assert.equal(p.has(0), 12, 'a whole second apart');
});

test('the position is up to a part beside what was sent: it counts as its edge; further away it belongs to another place', () => {
  const p = player();
  p.sent(10, 11, 12);
  const at = (seconds: number) => {
    p.at(seconds, 100);
    return p.has(100);
  };
  assert.equal(at(52), 0, 'run dry: a player reports the very end');
  assert.equal(at(52.3), 0);
  assert.equal(at(56), 0);
  assert.equal(at(56.1), null);
  assert.equal(at(39.9), 12);
  assert.equal(at(36), 12);
  assert.equal(at(35.9), null);
  assert.equal(at(Infinity), null);
  // It stands at that edge from then on.
  p.at(38, 100);
  assert.equal(p.has(105), 7);
  // Before a part that is still on its way it has run dry too, however much came after that.
  p.sent(14, 15);
  assert.equal(at(52), 0);
  assert.equal(at(54), 0);
  assert.equal(at(56), 8);
});

/* --------------------------------- skipping --------------------------------- */

test('which request is a skip: more than two parts back, or more than one beyond those that wait for the run', () => {
  const of4 = partLimits(4);
  const skips = (last: number | null, parts: number[], l = of4) => parts.filter((n) => isSkip(last, n, l));
  assert.deepEqual(skips(null, [0, 5, 300]), [], 'the first one');
  assert.deepEqual(skips(20, upTo(40)), [...upTo(18), ...upTo(40).slice(25)]);
  assert.deepEqual(skips(20, [300]), [300]);
  // Limits are seconds of film: 12 s and one part more.
  assert.deepEqual(skips(20, [17, 18, 33, 34], partLimits(1)), [17, 34]);
  assert.deepEqual(skips(20, [17, 18, 22, 23], partLimits(10)), [17, 23]);
});
