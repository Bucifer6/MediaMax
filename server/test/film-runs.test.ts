// Where a conversion starts, stops and carries on (services/filmRuns.ts), and which parts are finished (services/partStore.ts).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  RetryRule, firstFinished, firstMissing, leadOf, listedParts, listedWhole, nextRun, partLimits, shortLastPart, stuckAfterMs, type Has, type RunAction, type RunView,
} from '../src/services/filmRuns.ts';
import { PartStore } from '../src/services/partStore.ts';

/** Finished parts, as ranges with both ends included. */
const on = (...ranges: [number, number][]): Has => (n) => ranges.some(([a, b]) => n >= a && n <= b);
/** A run at work from the start of a two-hour film. */
const v = (o: Partial<RunView> = {}): RunView => ({
  running: true, start: 0, stopBefore: null, made: -1, asked: 0, askedAt: 0, waiting: [], arriving: [], gapSince: null, now: 10_000, total: 1800, lastSkipAt: 0, auto: true, ...o,
});
const L = partLimits(4);
const nothing = (gapSince: number | null = null): RunAction => ({ do: 'nothing', gapSince });
const start = (from: number, stopBefore: number | null, why: 'skip' | 'next' | 'gap'): RunAction => ({ do: 'start', from, stopBefore, why });

/* ------------------------------ limits, lead ------------------------------ */

test('limits: 4 s, and the same seconds of film at another length', () => {
  assert.deepEqual(partLimits(4), { seconds: 4, pauseAbove: 45, resumeBelow: 20, waitAhead: 3, startWithin: 20, gapMs: 1000, skipEveryMs: 500, togetherMs: 200, stuckFloorMs: 20_000, firstPartMs: 40_000 });
  const ten = partLimits(10); assert.deepEqual([ten.pauseAbove, ten.resumeBelow, ten.waitAhead, ten.stuckFloorMs, ten.firstPartMs], [18, 8, 1, 50_000, 100_000]);
  assert.equal(partLimits(1).waitAhead, 12);
});
test('limits: a length that does not divide them keeps to the seconds', () => {
  for (let s = 1; s <= 10; s++) {
    const l = partLimits(s);
    for (let n = 0; n <= 200; n++) {
      const film = n * s;
      assert.equal(n > l.pauseAbove, film > 180, `pause: ${n} parts of ${s} s`);
      assert.equal(n < l.resumeBelow, film < 80, `go on: ${n} parts of ${s} s`);
      assert.equal(n <= l.waitAhead, film <= 12, `wait: ${n} parts of ${s} s`);
      assert.equal(n < l.startWithin, film < 80, `next run: ${n} parts of ${s} s`);
    }
  }
});
test('lead, first missing and first finished part', () => {
  const has = on([0, 10], [100, 110]);
  assert.equal(leadOf(has, 11, 1800), 0);
  assert.equal(leadOf(has, 105, 108), 3);
  assert.deepEqual([firstMissing(has, 0, 1800), firstMissing(has, 50, 1800), firstMissing(has, 100, 111)], [11, 50, null]);
  assert.deepEqual([firstFinished(has, 11, 1800), firstFinished(has, 100, 1800), firstFinished(has, 111, 1800)], [100, 100, null]);
});

/* -------------------------------- next run -------------------------------- */

test('skip ahead, back, then to the end of the converted part', () => {
  const has = on([0, 10], [100, 110]);
  assert.equal(leadOf(has, 5, 1800), 6);
  assert.deepEqual(nextRun(v({ running: false, start: 0, made: 10, asked: 5 }), has, L), { do: 'start', from: 11, stopBefore: 100, why: 'next' });
});
test('a run ends at the finished stretch; the next one starts within 20 parts, or at once when asked', () => {
  const has = on([0, 60]);
  assert.equal(nextRun(v({ running: true, start: 40, stopBefore: 61, made: 60, asked: 30 }), has, L).do, 'end');
  assert.equal(nextRun(v({ running: false, start: 40, made: 60, asked: 30 }), has, L).do, 'nothing');
  assert.equal(nextRun(v({ running: false, start: 40, made: 60, asked: 42 }), has, L).do, 'start');
  assert.deepEqual(nextRun(v({ running: false, start: 40, made: 60, asked: 61, waiting: [61] }), has, L), { do: 'start', from: 61, stopBefore: null, why: 'next' });
});
test('less than 20 parts away, not 20', () => {
  const has = on([0, 60]);
  assert.deepEqual(nextRun(v({ running: false, start: 40, made: 60, asked: 41 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ running: false, start: 40, made: 60, asked: 42 }), has, L), start(61, null, 'next'));
});
test('3 beyond the part being made waits; 4 beyond starts a run', () => {
  const has = on([0, 5]); // 6 is being made
  assert.equal(nextRun(v({ made: 5, asked: 9, waiting: [9] }), has, L).do, 'nothing');
  assert.deepEqual(nextRun(v({ made: 5, asked: 10, waiting: [10] }), has, L), { do: 'start', from: 10, stopBefore: null, why: 'skip' });
});
test('a part behind the stop point is not the run\'s to make, however near', () => {
  const has = on([0, 18], [20, 20]);
  assert.deepEqual(nextRun(v({ start: 11, stopBefore: 20, made: 18, asked: 21, waiting: [21] }), has, L), start(21, null, 'next'));
  assert.deepEqual(nextRun(v({ start: 11, stopBefore: 20, made: 18, asked: 21, waiting: [19, 21] }), has, L), nothing());
});
test('one start per half second, the latest skip wins', () => {
  const has = on([0, 5]);
  const skipped = { made: 5, asked: 300, waiting: [200, 300] };
  assert.deepEqual(nextRun(v({ ...skipped, lastSkipAt: 9_800 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...skipped, lastSkipAt: 9_400 }), has, L), start(300, null, 'skip'));
});
test('the half second also holds when the last run is over already', () => {
  const has = on([0, 5]);
  const skipped = { running: false, made: 5, asked: 300, waiting: [299, 300] };
  assert.deepEqual(nextRun(v({ ...skipped, lastSkipAt: 9_800 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...skipped, lastSkipAt: 9_500 }), has, L), start(299, null, 'skip'));
  // Nobody asked for 299: the player skipped from 298 to 300, and only has yet to close the old request.
  assert.deepEqual(nextRun(v({ ...skipped, waiting: [298, 300], lastSkipAt: 9_500 }), has, L), start(300, null, 'skip'));
});
test('an iPhone asks for 10 to 15 at once', () => {
  assert.deepEqual(nextRun(v({ start: 10, made: 9, waiting: [10, 11, 12, 13, 14, 15], asked: 15 }), on([0, 9]), L), nothing());
});
test('the same, out of order, nothing running', () => {
  assert.deepEqual(nextRun(v({ running: false, made: 9, waiting: [12, 10, 11], asked: 11 }), on([0, 9]), L), start(10, null, 'next'));
});
test('a lost part counts after more than 1 s', () => {
  const has = on([0, 6], [8, 9]);
  const lost = { start: 0, made: 9, asked: 6 };
  assert.deepEqual(nextRun(v({ ...lost, gapSince: null }), has, L), nothing(10_000));
  assert.deepEqual(nextRun(v({ ...lost, gapSince: 9_000 }), has, L), nothing(9_000));
  assert.deepEqual(nextRun(v({ ...lost, gapSince: 8_999 }), has, L), start(7, 8, 'gap'));
  assert.deepEqual(nextRun(v({ ...lost, gapSince: 8_999 }), on([0, 9]), L), nothing(), 'it came after all: the clock is cleared');
});
test('a worker\'s part that is still arriving is no gap, and the run isn\'t over before it is here', () => {
  const has = on([10, 16], [18, 18], [20, 40]);
  const reached = { start: 10, stopBefore: 20, made: 19, asked: 12, gapSince: 8_000 };
  assert.deepEqual(nextRun(v({ ...reached, arriving: [17, 19] }), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...reached, arriving: [17, 19], waiting: [17], asked: 17 }), has, L), nothing());
  // The player is further on, in the finished stretch.
  assert.deepEqual(nextRun(v({ ...reached, arriving: [19], asked: 25 }), has, L), nothing());
  // 17 was lost; 19 is on its way.
  assert.deepEqual(nextRun(v({ ...reached, arriving: [19] }), has, L), start(17, 18, 'gap'));
  assert.deepEqual(nextRun(v(reached), has, L), { do: 'end', why: 'reached' });
  // Its worker has said that it is over, and they are still arriving.
  assert.deepEqual(nextRun(v({ ...reached, running: false, arriving: [17, 19], waiting: [17], asked: 17 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...reached, running: false, made: 16, arriving: [17, 19], waiting: [17], asked: 17 }), on([10, 16]), L), nothing());
  // Somebody waits for a part elsewhere.
  assert.deepEqual(nextRun(v({ ...reached, arriving: [17, 19], waiting: [300], asked: 300 }), has, L), start(300, null, 'skip'));
});
test('still waited for, although later parts were asked', () => {
  const has = on([0, 6], [8, 12]);
  const waited = { start: 0, made: 12, waiting: [7], asked: 12 };
  assert.deepEqual(nextRun(v({ ...waited, gapSince: null }), has, L), nothing(10_000));
  assert.deepEqual(nextRun(v({ ...waited, gapSince: 8_000 }), has, L), start(7, 8, 'gap'));
  for (const gapSince of [null, 8_000]) assert.deepEqual(nextRun(v({ ...waited, asked: 40, gapSince }), has, L), nothing());
});
test('back behind a gap far away', () => {
  const has = on([0, 50], [300, 310]);
  const back = { start: 300, made: 310, asked: 0, gapSince: 8_000 };
  assert.deepEqual(nextRun(v(back), has, L), { do: 'end', why: 'gap' });
  assert.equal(nextRun(v({ ...back, running: false }), has, L).do, 'nothing');
  assert.equal(nextRun(v({ ...back, running: false, gapSince: null }), has, L).do, 'nothing');
});
test('back behind a gap close by: the run goes on there', () => {
  const has = on([0, 50], [300, 310]);
  assert.deepEqual(nextRun(v({ start: 300, made: 310, asked: 31, gapSince: 8_000 }), has, L), { do: 'end', why: 'gap' });
  assert.deepEqual(nextRun(v({ start: 300, made: 310, asked: 32, gapSince: 8_000 }), has, L), start(51, 300, 'gap'));
});
test('a request before the run\'s start', () => {
  const has = on([0, 9], [40, 45]);
  assert.deepEqual(nextRun(v({ start: 40, made: 45, asked: 10, waiting: [10] }), has, L), start(10, 40, 'next'));
});
test('two players of one account far apart', () => {
  assert.deepEqual(nextRun(v({ running: false, waiting: [10, 500], asked: 500 }), on(), L), start(500, null, 'skip'));
});
test('a request up to 8 parts from the last one still counts, on either side', () => {
  // The last one has its part already, or was closed.
  for (const [has, stopBefore] of [[on([500, 500]), 500], [on(), null]] as const) {
    assert.deepEqual(nextRun(v({ waiting: [492], asked: 500 }), has, L), start(492, stopBefore, 'skip'));
    assert.deepEqual(nextRun(v({ waiting: [491], asked: 500 }), has, L), nothing());
  }
  // While it waits itself, one before it only counts when nothing between the two is missing that nobody waits for.
  assert.deepEqual(nextRun(v({ waiting: [492, 500], asked: 500 }), on(), L), start(500, null, 'skip'));
  assert.deepEqual(nextRun(v({ waiting: [492, 494, 500], asked: 500 }), on([493, 493], [495, 499]), L), start(492, 493, 'skip'));
  for (const [waiting, action] of [[508, start(508, null, 'skip')], [509, nothing()]] as const) assert.deepEqual(nextRun(v({ waiting: [waiting], asked: 500 }), on(), L), action);
});
test('several parts asked for at once, in any order: the run that is about to make the lowest is left alone', () => {
  const orders = (parts: number[]): number[][] => (parts.length < 2 ? [parts] : parts.flatMap((n, i) => orders(parts.toSpliced(i, 1)).map((rest) => [n, ...rest])));
  const has = on([0, 100]); // 101 is being made
  for (const all of [orders([101, 102, 103, 104, 105]), orders([101, 102, 103, 104, 105, 106])]) {
    // The first of them has nothing to be compared with: one that the run doesn't reach soon is a skip.
    for (const order of all.filter(([first]) => first <= 104)) {
      // Also just before the next one comes, when that is the only pause in 150 ms.
      for (let i = 1; i <= order.length; i++) for (const later of i < order.length ? [0, 150] : [0]) {
        assert.deepEqual(nextRun(v({ made: 100, asked: order[i - 1], askedAt: 10_000 - later, waiting: order.slice(0, i) }), has, L), nothing(), `${order.slice(0, i)}, ${later} ms later`);
      }
    }
  }
});
test('a skip past a part that the run is about to make, and whose request is still open: only when 200 ms have filled no hole', () => {
  const skipped = { start: 100, made: 99, asked: 105, waiting: [100, 105] };
  assert.deepEqual(nextRun(v({ ...skipped, askedAt: 9_801 }), on(), L), nothing());
  assert.deepEqual(nextRun(v({ ...skipped, askedAt: 9_800 }), on(), L), start(105, null, 'skip'));
  // At once when the old request is closed, or the run isn't there: it was started for a skip after that.
  assert.deepEqual(nextRun(v({ ...skipped, askedAt: 10_000, waiting: [105] }), on(), L), start(105, null, 'skip'));
  assert.deepEqual(nextRun(v({ start: 104, made: 103, asked: 108, askedAt: 10_000, waiting: [100, 108] }), on(), L), start(108, null, 'skip'));
});
test('an old request that is never closed doesn\'t take the run away from the player until that has a lead of 16 s', () => {
  // The player has skipped from 100 to 105, or from 108 to 100, and has its first part.
  assert.deepEqual(nextRun(v({ start: 105, made: 105, asked: 105, waiting: [100] }), on([105, 105]), L), nothing());
  assert.deepEqual(nextRun(v({ start: 100, made: 100, asked: 100, waiting: [108] }), on([100, 100]), L), nothing());
  // Its request was dropped, to be asked again in a moment.
  assert.deepEqual(nextRun(v({ start: 105, made: 104, asked: 105, waiting: [100] }), on(), L), nothing());
  const ahead = (made: number, l = L) => nextRun(v({ start: 105, made, asked: 105, waiting: [100] }), on([105, made]), l);
  assert.deepEqual([ahead(107), ahead(108)], [nothing(), start(100, 105, 'skip')], '12 s and 16 s');
  assert.deepEqual([ahead(105, partLimits(10)), ahead(106, partLimits(10))], [nothing(), start(100, 105, 'skip')], '10 s and 20 s');
  // Also when the player has got on since: near is what lies up to 8 parts before the finished stretch it is in.
  const later = (old: number, made: number) => nextRun(v({ start: 105, made, asked: 120, waiting: [old] }), on([105, made]), L);
  assert.deepEqual([later(100, 122), later(100, 123), later(96, 123)], [nothing(), start(100, 105, 'skip'), nothing()]);
  // The run has got to the finished stretch before that.
  assert.deepEqual(nextRun(v({ running: false, start: 105, made: 107, asked: 105, waiting: [100] }), on([105, 140]), L), start(100, 105, 'skip'));
  // Not in a quality the player has left: there only what is waited for is made.
  assert.deepEqual(nextRun(v({ start: 105, made: 105, asked: 105, waiting: [100], auto: false }), on([105, 105]), L), start(100, 105, 'skip'));
});
test('a quality the player has left', () => {
  const has = on([0, 10]);
  const left = { auto: false, running: false, made: 10, asked: 5 };
  assert.deepEqual(nextRun(v(left), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...left, waiting: [11] }), has, L), start(11, null, 'next'));
});
test('a quality the player has left, with a gap', () => {
  const has = on([0, 10], [100, 139]);
  const left = { auto: false, running: false, start: 100, made: 139, asked: 5, gapSince: 8_000 };
  assert.equal(nextRun(v(left), has, L).do, 'nothing');
  assert.deepEqual(nextRun(v({ ...left, waiting: [11] }), has, L), start(11, 100, 'next'));
});
test('a quality the player has left: only the part somebody waits for is made again', () => {
  const has = on([0, 6], [8, 8], [10, 12]); // 7 and 9 are lost
  const left = { auto: false, start: 0, made: 12, asked: 5, gapSince: 8_000 };
  assert.deepEqual(nextRun(v({ ...left, waiting: [9] }), has, L), start(9, 10, 'gap'));
  assert.deepEqual(nextRun(v({ ...left, waiting: [13] }), has, L), nothing(), 'the run is making it: a gap nobody asks for must not end that');
  assert.deepEqual(nextRun(v(left), has, L), { do: 'end', why: 'gap' });
});
test('a run behind the viewer', () => {
  const has = on([0, 40], [100, 139]);
  const behind = { start: 11, stopBefore: 100, made: 40, asked: 130 };
  assert.deepEqual(nextRun(v({ ...behind, gapSince: null }), has, L), nothing(10_000));
  assert.deepEqual(nextRun(v({ ...behind, gapSince: 8_000 }), has, L), { do: 'end', why: 'gap' });
  for (const gapSince of [null, 8_000]) assert.deepEqual(nextRun(v({ ...behind, running: false, gapSince }), has, L), start(140, null, 'next'));
  assert.deepEqual(nextRun(v({ ...behind, gapSince: 8_000, waiting: [41] }), has, L), nothing());
});
test('the end of the film', () => {
  const has = on([0, 60]);
  assert.deepEqual(nextRun(v({ running: false, total: 61, made: 60, asked: 50 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ running: false, total: 61, made: 60, asked: 61, waiting: [61] }), has, L), nothing(), 'no such part');
  // The film turns out to end at part 19, before the run: there is nothing to make after it.
  assert.deepEqual(nextRun(v({ total: 20, start: 22, made: 23, asked: 15, gapSince: 8_000 }), on([10, 19], [22, 23]), L), nothing());
});

test('while a request waits, a gap nobody asks for does not take its run away', () => {
  assert.deepEqual(nextRun(v({ start: 78, made: 77, asked: 70, waiting: [78], gapSince: 8_000 }), on([60, 73]), L), nothing());
  // The same with parts of the run finished already; without the request the gap counts.
  const has = on([60, 73], [76, 77]);
  assert.deepEqual(nextRun(v({ start: 76, made: 77, asked: 70, waiting: [78], gapSince: 8_000 }), has, L), nothing());
  assert.deepEqual(nextRun(v({ start: 76, made: 77, asked: 70, gapSince: 8_000 }), has, L), start(74, 76, 'gap'));
});
test('a hole before a finished stretch: the player gets on over the stretch while it waits for the hole', () => {
  const has = on([0, 50], [52, 60]);
  const hole = { start: 51, stopBefore: 52, made: 50, asked: 61, waiting: [51, 61] };
  assert.deepEqual(nextRun(v(hole), has, L), nothing());
  assert.deepEqual(nextRun(v({ ...hole, running: false }), has, L), start(51, 52, 'next'));
  assert.deepEqual(nextRun(v({ ...hole, waiting: [50, 51, 55, 61] }), has, L), nothing(), 'requests for finished parts do not count');
  // Several parts wide: those in between are waited for themselves. One that nobody waits for means the player has skipped.
  const wide = { start: 51, stopBefore: 53, made: 50, asked: 63 };
  assert.deepEqual(nextRun(v({ ...wide, waiting: [63, 52, 51] }), on([0, 50], [53, 62]), L), nothing());
  assert.deepEqual(nextRun(v({ ...wide, waiting: [63, 51] }), on([0, 50], [53, 62]), L), start(63, null, 'next'));
});
test('looking back for such a hole costs nothing without a request that far back, and ends at the first missing part', () => {
  let looks = 0;
  const counted = (has: Has): Has => (n) => (looks++, has(n));
  const late = { start: 1600, made: 1700, asked: 1701 };
  assert.deepEqual(nextRun(v({ ...late, waiting: [1701] }), counted(on([0, 1700])), L), nothing());
  assert.deepEqual(nextRun(v({ ...late, waiting: [10, 1701] }), counted(on([0, 9], [1690, 1700])), L), nothing());
  assert.ok(looks < 30, `${looks} looks`);
});
test('a run that has yet to finish its first part is left alone while nobody waits', () => {
  const has = on([0, 23], [900, 932]);
  // Two players far apart, both with finished parts in hand: `asked` goes to and fro.
  assert.deepEqual(nextRun(v({ start: 933, made: 932, asked: 13, gapSince: 8_000 }), has, L), nothing(8_000));
  assert.deepEqual(nextRun(v({ start: 933, made: 932, asked: 13 }), has, L), nothing(10_000));
  assert.deepEqual(nextRun(v({ start: 24, stopBefore: 900, made: 23, asked: 921, gapSince: 8_000 }), has, L), nothing(8_000));
  assert.deepEqual(nextRun(v({ start: 933, made: 932, asked: 24, waiting: [24], gapSince: 8_000 }), has, L), start(24, 900, 'next'), 'somebody waits: at once');
  const one = on([0, 23], [900, 933]);
  assert.deepEqual(nextRun(v({ start: 933, made: 933, asked: 13, gapSince: 8_000 }), one, L), start(24, 900, 'gap'), 'its first part is there');
  assert.deepEqual(nextRun(v({ running: false, start: 933, made: 932, asked: 13, gapSince: 8_000 }), has, L), start(24, 900, 'gap'), 'it is over without one');
});
test('a lost part somebody waits for is made however far from the last request (8 parts of 10 s)', () => {
  const ten = partLimits(10);
  const has = on([90, 107], [109, 120]);
  for (const running of [true, false]) {
    const lost = { running, start: 90, made: 120, asked: 100, gapSince: 8_000, total: 700 };
    assert.deepEqual(nextRun(v({ ...lost, waiting: [108] }), has, ten), start(108, 109, 'gap'));
    assert.deepEqual(nextRun(v(lost), has, ten), running ? { do: 'end', why: 'gap' } : nothing(8_000), 'nobody waits: it is 80 s away');
  }
});

/* ------------------------------ runs over time ----------------------------- */

/**
 * A converter in numbers, driven by the rules: a run's first part takes `first` ms, each later one 700. The rules are
 * asked every 500 ms, at every finished part and at every request ([ms, part], in order), as TranscodeJob does.
 */
function play(o: { finished: [number, number][]; run?: Partial<RunView>; requests: [number, number][]; first: number; ms: number }) {
  const done = new Set(o.finished.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)));
  const has: Has = (n) => done.has(n);
  const requests = [...o.requests];
  const view = v({ running: false, ...o.run });
  const answered = new Map<number, number>();
  const starts: number[] = [];
  let made = 0;
  let partAt = 10_000 + o.first;
  for (let t = 0; t <= o.ms; t += 50) {
    view.now = 10_000 + t;
    let due = t % 500 === 0;
    if (view.running && view.now >= partAt) {
      done.add(++view.made);
      made++;
      partAt = view.now + 700;
      due = true;
    }
    while (requests.length && requests[0][0] <= t) {
      view.asked = requests.shift()![1];
      view.waiting.push(view.asked);
      due = true;
    }
    for (const n of view.waiting) if (has(n)) answered.set(n, t);
    view.waiting = view.waiting.filter((n) => !has(n));
    while (due) {
      const a = nextRun(view, has, L);
      view.gapSince = a.do === 'nothing' ? a.gapSince : null;
      if (a.do === 'end') view.running = false;
      if (a.do === 'start') {
        starts.push(a.from);
        Object.assign(view, { running: true, start: a.from, stopBefore: a.stopBefore, made: a.from - 1 });
        if (a.why === 'skip') view.lastSkipAt = view.now;
        partAt = view.now + o.first;
      }
      due = a.do === 'end';
    }
  }
  return { has, answered, starts, made };
}

test('over time: a request beyond a gap and the gap itself are both made, one after the other', () => {
  // 107 is waited for, then a finished part is asked for again; 101 to 106 are missing and nobody asks for them.
  const p = play({ finished: [[0, 100]], requests: [[0, 107], [200, 100]], first: 3_000, ms: 30_000 });
  assert.equal(p.answered.get(107), 3_000);
  assert.deepEqual(p.starts.slice(0, 2), [107, 101]);
  assert.ok(p.starts.length <= 3, `starts: ${p.starts}`);
  assert.equal(firstMissing(p.has, 0, 108), null);
});
test('over time: two requests at once over a hole', () => {
  // One connection waits for 51 while the other is given 52 to 60 at once and then waits for 61.
  const p = play({ finished: [[0, 50], [52, 60]], requests: [[0, 51], ...Array.from({ length: 10 }, (_, i): [number, number] => [50 * i, 52 + i])], first: 6_000, ms: 20_000 });
  assert.deepEqual([p.answered.get(51), p.answered.get(61)], [6_000, 12_000]);
  assert.deepEqual(p.starts, [51, 61]);
});
test('over time: two players far apart, nobody waiting', () => {
  // Both have finished parts in hand and fetch one every 4 s, by turns; a run's first part takes as long.
  const requests = Array.from({ length: 9 }, (_, i): [number, number][] => [[4_000 * i, 12 + i], [4_000 * i + 1_600, 920 + i]]).flat();
  const p = play({ finished: [[0, 23], [900, 932]], run: { running: true, start: 900, made: 932, asked: 920 }, requests, first: 4_000, ms: 36_000 });
  assert.ok(p.made >= p.starts.length, `${p.made} parts from ${p.starts.length} starts`);
  assert.deepEqual([p.has(24), p.has(933)], [true, true], 'both get on');
});

/* ---------------------------- stuck, cut short ---------------------------- */

test('stuck', () => {
  assert.deepEqual([stuckAfterMs(L, true, 0), stuckAfterMs(L, false, 3_000), stuckAfterMs(L, false, 9_000)], [40_000, 20_000, 27_000]);
});

/** The list the converter keeps of one run (`-hls_playlist_type event`), 4 s parts from `from`, the last one `last` s long. */
const list = (from: number, to: number, last: string, ext = 'ts', eol = '\n') => [
  '#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:4', `#EXT-X-MEDIA-SEQUENCE:${from}`, '#EXT-X-PLAYLIST-TYPE:EVENT', '#EXT-X-INDEPENDENT-SEGMENTS',
  ...Array.from({ length: to - from + 1 }, (_, i) => [`#EXTINF:${from + i === to ? last : '4.000000'},`, `seg${from + i}.${ext}`]).flat(), '#EXT-X-ENDLIST', '',
].join(eol);

test('a cut-short last part', () => {
  assert.deepEqual(shortLastPart(list(10, 17, '1.200000'), 4, 1800), { n: 17, seconds: 1.2 });
  assert.equal(shortLastPart(list(10, 17, '4.004000'), 4, 1800), null);
  assert.equal(shortLastPart(list(10, 17, '2.100000'), 4, 18), null);
});
test('a cut-short last part: how much, fMP4, Windows line ends, an empty list', () => {
  assert.equal(shortLastPart(list(10, 17, '3.750000'), 4, 1800), null);
  assert.deepEqual(shortLastPart(list(10, 17, '3.700000'), 4, 1800), { n: 17, seconds: 3.7 });
  assert.deepEqual(shortLastPart(list(17, 17, '0.000000', 'm4s', '\r\n'), 4, 1800), { n: 17, seconds: 0 });
  for (const none of ['', '#EXTM3U\n']) assert.equal(shortLastPart(none, 4, 1800), null);
});

test('a list is read line by line: an entry is a length and, after any other tags, the name of its part', () => {
  const lines = ['#EXTM3U', '#EXT-X-MEDIA-SEQUENCE:0', '#EXTINF:4.000000,', '#EXT-X-DISCONTINUITY', 'http://server:8096/api/v1/workers/out/token/seg0.m4s', '#EXTINF:3.5,', '', '#EXTINF:,', 'seg1.ts',
    '#EXTINF:1.200000,a title', 'seg2.ts', 'seg3.ts', '#EXTINF:4,', 'other.ts', '#EXTINF:2,', 'seg4.t'];
  for (const eol of ['\n', '\r\n']) assert.deepEqual(listedParts(lines.join(eol)), [{ n: 0, seconds: 4 }, { n: 2, seconds: 1.2 }]);
  assert.deepEqual(listedParts(list(0, 2699, '4.000000')).map((e) => e.n), Array.from({ length: 2700 }, (_, n) => n));
});
test('how long it takes to read a list goes by its length alone, whatever is in it', () => {
  const lists = { 'lengths without a name': '#EXTINF:1\n'.repeat(16_000), 'one long length': `#EXTINF:${'1'.repeat(80_000)}\n`, 'one long name': `#EXTINF:4,\n${'seg1'.repeat(40_000)}\n` };
  for (const [what, text] of Object.entries(lists)) {
    const t = performance.now();
    assert.equal(shortLastPart(`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:0\n${text}`, 4, 1800), null);
    const ms = performance.now() - t;
    assert.ok(ms < 500, `${what}: ${Math.round(ms)} ms`);
  }
});

test('a part that arrives after its run: whole only when the list says so', () => {
  const short = list(10, 17, '1.200000');
  assert.deepEqual([9, 10, 16, 17, 18].map((n) => listedWhole(short, n, 4, 1800)), [false, true, true, false, false]);
  assert.deepEqual(['3.750000', '3.700000', '4.004000'].map((last) => listedWhole(list(10, 17, last, 'm4s', '\r\n'), 17, 4, 1800)), [true, false, true]);
  // The film's last part is as long as it is, but not empty; after it there is none.
  assert.deepEqual([listedWhole(short, 17, 4, 18), listedWhole(list(10, 17, '0.000000'), 17, 4, 18), listedWhole(short, 16, 4, 16)], [true, false, false]);
  assert.equal(listedWhole('', 0, 4, 1800), false);
});

/* ------------------------------- trying again ------------------------------ */

test('retry rule', () => {
  const same = () => {
    const r = new RetryRule();
    r.failed('No such device', 0);
    return r;
  };
  const r = same();
  assert.deepEqual([r.state(0), r.state(999), r.state(1_000)], ['wait', 'wait', 'try']);
  r.failed('No such device', 1_000);
  assert.deepEqual([r.state(1_000), r.state(3_999), r.state(4_000)], ['wait', 'wait', 'try']);
  r.failed('No such device', 4_000);
  assert.deepEqual([r.state(4_000), r.state(1_000_000)], ['given-up', 'given-up']);
  r.ok();
  assert.equal(r.state(4_000), 'try');

  const other = same();
  other.failed('Out of memory', 1_000);
  assert.deepEqual([other.state(1_999), other.state(2_000)], ['wait', 'try'], 'starts over');
  other.failed('No such device', 2_000);
  other.failed('No such device', 3_000);
  assert.deepEqual([other.state(5_999), other.state(6_000)], ['wait', 'try']);

  const worked = same();
  worked.failed('No such device', 1_000);
  worked.ok();
  assert.equal(worked.state(1_000), 'try');
  worked.failed('No such device', 4_000);
  assert.deepEqual([worked.state(4_999), worked.state(5_000)], ['wait', 'try'], 'starts over');
});
test('retry rule: whether one more failure like this would be the last', () => {
  const r = new RetryRule();
  const last = () => [r.isLast('No such device 7'), r.isLast('Out of memory')];
  assert.deepEqual(last(), [false, false]);
  r.failed('No such device 1', 0);
  assert.deepEqual(last(), [false, false]);
  r.failed('No such device 2', 1_000);
  assert.deepEqual(last(), [true, false]);
  assert.equal(r.state(4_000), 'try', 'to ask changes nothing');
  r.ok();
  assert.deepEqual(last(), [false, false]);
  // (How long a source is waited for goes by the clock.)
  for (const t of [0, 1_000, 2_000]) r.failed('No such device 3', t, true);
  assert.deepEqual(last(), [false, false]);
});
test('retry rule, real messages', () => {
  const linux = ['0x56007e374600', '0x564e2125e600', '0x55959cd47600'];
  // The Windows builds write addresses without 0x.
  const windows = ['0000013a11fe3140', '000001f2c8b5e0c0', '0000020f3a5cbb00'];
  for (const addresses of [linux, windows]) {
    const r = new RetryRule();
    addresses.forEach((a, i) => {
      assert.notEqual(r.state(i * 10_000), 'given-up');
      r.failed(`[in#0 @ ${a}] Invalid data`, i * 10_000);
    });
    assert.equal(r.state(20_000), 'given-up', addresses[0]);
  }
  const r = new RetryRule();
  for (const [i, why] of ['Invalid data', 'Out of memory', 'Invalid data'].entries()) r.failed(`[in#0 @ ${linux[i]}] ${why}`, i * 10_000);
  assert.equal(r.state(30_000), 'try', 'other words are another failure');
});
test('retry rule, source failures', () => {
  const r = new RetryRule();
  r.failed('Input/output error', 0, true);
  assert.deepEqual([r.state(999), r.state(1_000)], ['wait', 'try']);
  for (let t = 3_000; t < 120_000; t += 3_000) {
    r.failed('Input/output error', t, true);
    assert.deepEqual([r.state(t), r.state(t + 2_999), r.state(t + 3_000)], ['wait', 'wait', 'try'], `at ${t}`);
  }
  r.failed('Input/output error', 120_000, true);
  assert.equal(r.state(120_000), 'given-up');
});
test('retry rule: a source that fails in other words is still the same outage, and the time without a try does not count', () => {
  const r = new RetryRule();
  for (let t = 0; t <= 120_000; t += 3_000) r.failed(t % 2 ? 'Connection timed out' : 'No such file or directory', t, true);
  assert.equal(r.state(120_000), 'given-up');

  const paused = new RetryRule();
  paused.failed('Input/output error', 0, true);
  assert.equal(paused.state(3_600_000), 'try', 'nobody asked for an hour');
  paused.failed('Input/output error', 3_600_000, true);
  assert.deepEqual([paused.state(3_600_999), paused.state(3_601_000)], ['wait', 'try']);
});

/* ----------------------------- finished parts ----------------------------- */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vibe parts-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
/** A folder with these files: name → bytes. */
function folder(files: Record<string, number>): { dir: string; add(name: string, bytes: number): void; there(name: string): boolean } {
  const dir = fs.mkdtempSync(path.join(root, 'job '));
  const add = (name: string, bytes: number) => fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes, 1));
  for (const [name, bytes] of Object.entries(files)) add(name, bytes);
  return { dir, add, there: (name) => fs.existsSync(path.join(dir, name)) };
}
const five = [0, 1, 2, 3, 4];

test('PartStore: only a finished file with something in it counts', () => {
  for (const refresh of [true, false]) {
    const f = folder({ 'seg0.ts': 10, 'seg1.ts': 0, 'seg2.ts.part': 10, 'seg3.ts.tmp': 10, 'seg4.m4s': 200 });
    const parts = new PartStore(f.dir, 'ts');
    assert.equal(parts.sawEmpty, false);
    if (refresh) parts.refresh();
    assert.deepEqual(five.filter((n) => parts.has(n)), [0]);
    assert.equal(f.there('seg1.ts'), false);
    assert.equal(parts.sawEmpty, true);
    assert.deepEqual([f.there('seg2.ts.part'), f.there('seg3.ts.tmp'), f.there('seg4.m4s')], [true, true, true]);
  }
});
test('PartStore: an fMP4 part under 100 bytes holds no film', () => {
  const f = folder({ 'seg0.m4s': 99, 'seg1.m4s': 100, 'seg2.ts': 200 });
  const parts = new PartStore(f.dir, 'm4s');
  assert.deepEqual(five.filter((n) => parts.has(n)), [1]);
  assert.deepEqual([f.there('seg0.m4s'), parts.sawEmpty], [false, true]);
  assert.equal(parts.path(7), path.join(f.dir, 'seg7.m4s'));
});
test('PartStore: the newest part of a run', () => {
  const f = folder({ 'seg3.ts': 10, 'seg100.ts': 10 });
  const parts = new PartStore(f.dir, 'ts');
  parts.refresh();
  assert.deepEqual([parts.newest(0, 100), parts.newest(4, 100), parts.newest(100, null)], [3, 3, 100]);
  for (const n of [4, 5, 7]) f.add(`seg${n}.ts`, 10);
  assert.equal(parts.newest(4, 100), 7, 'past a lost part');
  assert.equal(parts.newest(4, 6), 5, 'not past the stop point');
  f.add('seg12.ts', 10);
  assert.equal(parts.newest(4, 100), 7, 'five on: too far to look');
  parts.refresh();
  assert.equal(parts.newest(4, 100), 12);
});
test('PartStore: a dropped part is gone until it is made again; one deleted from outside at the next listing', () => {
  const f = folder({ 'seg0.ts': 10, 'seg1.ts': 10 });
  const parts = new PartStore(f.dir, 'ts');
  parts.refresh();
  parts.drop(1);
  assert.deepEqual([parts.has(1), f.there('seg1.ts'), parts.newest(0, null), parts.sawEmpty], [false, false, 0, false]);
  f.add('seg1.ts', 10);
  assert.equal(parts.has(1), true);
  fs.rmSync(parts.path(0));
  parts.refresh();
  assert.deepEqual([parts.has(0), parts.has(1)], [false, true]);
  fs.rmSync(f.dir, { recursive: true });
  parts.refresh();
  assert.equal(parts.has(1), false);
  parts.drop(1);
});
test('PartStore: a part that is still being sent may refuse to go (Windows): it does not count all the same', (t) => {
  const f = folder({ 'seg0.ts': 10, 'seg1.ts': 10, 'seg2.ts': 0 });
  const parts = new PartStore(f.dir, 'ts');
  parts.refresh();
  f.add('seg2.ts', 0);
  const rm = t.mock.method(fs, 'rmSync', () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
  });
  parts.drop(1);
  assert.deepEqual([parts.has(0), parts.has(1), parts.has(2)], [true, false, false]);
  parts.refresh();
  assert.deepEqual([parts.has(1), parts.newest(0, null)], [false, 0]);
  assert.deepEqual([f.there('seg1.ts'), f.there('seg2.ts')], [true, true], 'the files are still there');
  assert.ok(rm.mock.callCount() > 0);
  // The new run writes the part again over the old file.
  f.add('seg1.ts', 20);
  fs.utimesSync(parts.path(1), new Date(), new Date(Date.now() + 5000));
  assert.equal(parts.has(1), true);
  rm.mock.restore();
});
