// Keeping up: how far a conversion falls behind its film, and what follows from that. With real jobs: keep-up-job.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DelayMeter, nextStep, type KeepUpView, type Step } from '../src/services/keepUp.ts';

const run = (speed: number, parts: number, m = new DelayMeter(4)) => {
  for (let i = 0; i < parts; i++) m.part(4000 / speed);
  return m;
};
const near = (a: number | null, b: number, what?: string) => assert.ok(a !== null && Math.abs(a - b) < 1e-6, `${what ?? 'value'}: ${a}, not ${b}`);

/* -------------------------------- measuring ------------------------------- */

test('an hour of fast converting is no credit for a slowdown', () => {
  const m = run(5, 900);
  assert.equal(m.behind(1), 0);
  run(0.9, 6, m);
  assert.ok(m.behind(1) >= 2);
});

test('one hiccup is not enough for a step', () => {
  const m = run(1.3, 10);
  m.part(60_000);
  assert.ok(m.behind(1.1) < 2);
  assert.equal(m.behind(1), 1, 'it counts for a second');
});

test('nor when several parts are found finished after it: together they count for a second', () => {
  const m = new DelayMeter(1);
  for (let i = 0; i < 10; i++) m.part(100);
  m.part(12_000, 2);
  assert.deepEqual([m.behind(1.1), m.behind(1)], [1, 1]);
  near(m.averageUpTo(2), 2 / 12, 'the average of the two');
  near(m.average(12), 12 / 13, 'both are among the twelve');
});

test('parts of a slow converter that are always found in pairs: far enough behind for a step all the same, a little later at most', () => {
  for (const [speed, alone, inPairs] of [[0.4, 2, 4], [0.6, 3, 4], [0.8, 6, 6], [0.9, 10, 10]]) {
    const parts = (together: number) => {
      const m = new DelayMeter(1);
      let n = 0;
      for (; m.behind(1.1) < 2 && n < 100; n += together) m.part((1000 * together) / speed, together);
      near(m.averageUpTo(160), speed, 'the average');
      return n;
    };
    assert.deepEqual([parts(1), parts(2)], [alone, inPairs], `${speed}x`);
  }
});

test('1.05x for ten minutes is never behind the film', () => assert.equal(run(1.05, 150).behind(1), 0));

test('a faster part makes good what was lost before', () => {
  const m = run(0.8, 3);
  near(m.behind(1), 3);
  m.part(2500);
  near(m.behind(1), 1.5);
  // (At 1.1x a part of 4 s takes 3.636 s.)
  near(m.behind(1.1), 3 - (4 / 1.1 - 2.5));
  m.part(1000);
  assert.equal(m.behind(1), 0);
});

test('the same seconds of film at every part length', () => {
  for (const [sec, need] of [[1, 16], [10, 2]] as const) {
    const m = new DelayMeter(sec);
    for (let i = 0; i < need - 1; i++) m.part(sec * 1000);
    assert.equal(m.average(16), null);
    m.part(sec * 1000);
    assert.equal(m.average(16), 1);
  }
});

test('the average is that of the latest parts', () => {
  const m = run(2, 20);
  run(0.8, 4, m);
  near(m.average(16), 0.8);
  near(m.average(32), 32 / (4 * 5 + 4 * 2));
  assert.equal(m.average(160), null, 'there are only 24 parts');
  near(m.averageUpTo(160), 96 / (4 * 5 + 20 * 2));
  assert.equal(new DelayMeter(4).averageUpTo(160), null);
});

test('a new run begins again, but for the average over as much as there is; a step begins all of it again', () => {
  const m = run(0.8, 5);
  m.newRun();
  assert.deepEqual([m.behind(1), m.behind(1.1), m.average(16)], [0, 0, null]);
  near(m.averageUpTo(160), 0.8);
  run(1.6, 3, m);
  assert.equal(m.average(16), null, 'only its own parts count');
  near(m.averageUpTo(16), 16 / (5 + 3 * 2.5));
  run(1.6, 1, m);
  near(m.average(16), 1.6);
  m.reset();
  assert.deepEqual([m.behind(1.1), m.average(4), m.averageUpTo(160)], [0, null, null]);
});

/* --------------------------------- the rule ------------------------------- */

/** A film on the processor whose player runs short, 2 s behind 1.1x. */
const SLOW: KeepUpView = {
  cpu: true, remote: false, preset: 'veryfast', fmp4: false, faster: false, behind11: 2, behind10: 0, average16s: null, average160s: 1.05,
  short: true, asksWithoutReports: false, roomTried: false, reading: 'untested', midFilm: false, adaptive: false, height: 1080, stepsDown: 0,
  learned: { faster: false, height: null },
};
const step = (o: Partial<KeepUpView>): Step => nextStep({ ...SLOW, ...o });
const LEARNED = { faster: true, height: null };

for (const [what, view, expected] of [
  ['a player runs short, and the run is 2 s behind 1.1x', {}, 'faster'],
  ['nobody runs short', { short: false }, 'nothing'],
  ['less than 2 s behind', { behind11: 1.9 }, 'nothing'],
  ['a graphics card', { cpu: false }, 'nothing'],
  ['on a worker', { remote: true }, 'faster'],
  ['a player that never reports where it is asks for a part', { short: false, asksWithoutReports: true }, 'faster'],
  ['the same, on the faster setting already', { short: false, asksWithoutReports: true, faster: true, behind11: 30, behind10: 30 }, 'nothing'],
  ['a slower setting of the admin\'s', { preset: 'medium' }, 'faster'],
  ['fMP4: the stream header is the same with veryfast', { fmp4: true }, 'faster'],
  ['fMP4 with a slower setting: another stream header', { fmp4: true, preset: 'medium' }, 'faster-next-film'],
  ['the same, with "faster"', { fmp4: true, preset: 'faster' }, 'faster-next-film'],
  ['the next film knows already', { fmp4: true, preset: 'medium', learned: LEARNED }, 'nothing'],
  ['the same, and further behind', { fmp4: true, preset: 'medium', learned: LEARNED, behind11: 30, behind10: 30, average16s: 0.5, average160s: 0.5 }, 'nothing'],
  ['superfast is the admin\'s setting', { preset: 'superfast' }, 'nothing'],
  ['ultrafast is', { preset: 'ultrafast' }, 'nothing'],
] as [string, Partial<KeepUpView>, Step['do']][]) {
  test(`${what}: ${expected}`, () => assert.deepEqual(step(view), { do: expected }));
}

test('ten minutes at 1.05x, and no faster setting left: never a smaller picture', () => {
  const m = new DelayMeter(4);
  for (let i = 0; i < 150; i++) {
    m.part(4000 / 1.05);
    const view = {
      preset: 'superfast', behind11: m.behind(1.1), behind10: m.behind(1), average16s: m.average(16), average160s: m.averageUpTo(160),
      roomTried: true, reading: 'fine', midFilm: true,
    } as const;
    assert.deepEqual(step(view), { do: 'nothing' }, `after part ${i}`);
  }
  assert.ok(m.behind(1.1) > 20, 'it is far behind 1.1x');
});
