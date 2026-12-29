// Keeping up: how far a conversion falls behind its film, and what follows from that. With real jobs: keep-up-job.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConverterWord } from '@mediamax/shared';
import { DelayMeter, cleanSize, converterWord, fits, leaving, nextStep, pictureSize, smallerHeight, tooMuch, type KeepUpView, type Step } from '../src/services/keepUp.ts';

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

test('all that was measured since the last step: how much film, and how fast that was on the whole', () => {
  const m = run(5, 12);
  run(0.8, 48, m);
  m.part(4000, 2);
  const { film, speed } = m.measured;
  assert.equal(film, 248);
  near(speed, 248 / (12 * 0.8 + 48 * 5 + 4));
  m.newRun();
  assert.deepEqual(m.measured, { film, speed });
  m.reset();
  assert.equal(m.measured.film, 0);
  run(2, 1, m);
  near(m.measured.speed, 2);
});

test('slower than the film: known after 8 s of it, whatever the length of the parts', () => {
  const slower = (speed: number, seconds: number, count: number) => {
    const m = new DelayMeter(seconds);
    for (let i = 0; i < count; i++) m.part((1000 * seconds) / speed);
    return m.slower;
  };
  assert.deepEqual([1, 2].map((n) => slower(0.9, 4, n)), [false, true]);
  assert.deepEqual([7, 8].map((n) => slower(0.9, 1, n)), [false, true]);
  assert.deepEqual([1, 2].map((n) => slower(0.9, 10, n)), [false, true], 'one part says nothing');
  assert.deepEqual([2, 3].map((n) => slower(0.95, 4, n)), [false, true], 'half a second behind is as exact as parts are timed');
  assert.deepEqual([1, 2].map((n) => run(0.95, n).seemsSlower), [false, true], 'it seems so a part sooner');
  assert.deepEqual([2, 40].map((n) => run(0.99, n).seemsSlower), [false, true]);
});

test('a converter that keeps up is never slower than the film: not timed in half seconds, nor with one stall', () => {
  for (const speed of [1, 1.05, 1.3, 3]) {
    const m = new DelayMeter(4);
    for (let n = 1, at = 0; n <= 100; n++) {
      // A part is found at the next look, every half second.
      const found = Math.ceil((n * 4000) / speed / 500) * 500;
      m.part(found - at + (n === 30 ? 5000 : 0));
      at = found;
      assert.deepEqual([m.seemsSlower, m.slower], [false, false], `${speed}x, part ${n}`);
    }
  }
});

test('slower than the film no more: once it has caught up, and after a skip until the new run has shown it', () => {
  const m = run(0.8, 5);
  assert.equal(m.slower, true);
  run(3, 3, m);
  assert.equal(m.slower, false);
  run(0.8, 5, m);
  m.newRun();
  assert.equal(m.slower, false);
  assert.equal(run(0.8, 1, m).slower, false);
  assert.equal(run(0.8, 1, m).slower, true);
  m.reset();
  assert.equal(m.slower, false);
});

/* --------------------------------- the rule ------------------------------- */

/** A film on the processor whose player runs short, 2 s behind 1.1x. */
const SLOW: KeepUpView = {
  cpu: true, worker: null, address: false, elsewhere: false, preset: 'veryfast', fmp4: false, faster: false, behind11: 2, behind10: 0, average16s: null, average160s: 1.05,
  seemsSlower: false, slower: false, helped: false, ahead: false, short: true, asksWithoutReports: false, roomTried: false, reading: 'untested', midFilm: false, adaptive: false, height: 1080, stepsDown: 0,
  learned: { faster: false, height: null },
};
const step = (o: Partial<KeepUpView>): Step => nextStep({ ...SLOW, ...o });
const LEARNED = { faster: true, height: null };

for (const [what, view, expected] of [
  ['a player runs short, and the run is 2 s behind 1.1x', {}, 'faster'],
  ['nobody runs short', { short: false }, 'nothing'],
  ['less than 2 s behind', { behind11: 1.9 }, 'nothing'],
  ['a graphics card', { cpu: false }, 'nothing'],
  ['on a worker', { worker: 'unknown' }, 'faster'],
  ['from an address', { address: true }, 'faster'],
  ['the line to its worker is slow', { worker: 'network' }, 'nothing'],
  ['its worker\'s converter is slow', { worker: 'converter' }, 'faster'],
  ['another machine would take the film: the faster setting comes first', { elsewhere: true }, 'faster'],
  ['the same on a worker whose converter is slow', { worker: 'converter', elsewhere: true }, 'faster'],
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

/* ----------------------------- a smaller picture ----------------------------- */

test('the size of a picture is the height of a 16:9 one as wide', () => {
  const sizes = (width: number | null, height: number | null, ...made: number[]) => made.map((h) => pictureSize(h, { width, height }));
  assert.deepEqual(sizes(1920, 1080, 1080, 720, 480, 360), [1080, 720, 480, 360]);
  // A wide film: 1920, 1728, 1282 and 854 wide.
  assert.deepEqual(sizes(1920, 800, 800, 720, 534, 356), [1080, 972, 721, 481]);
  assert.deepEqual(sizes(3840, 1600, 1600, 960), [2160, 1296]);
  // Narrower than 16:9: the height counts.
  assert.deepEqual([...sizes(1440, 1080, 1080, 720), ...sizes(720, 576, 576, 384), ...sizes(1080, 1920, 1920)], [1080, 720, 576, 384, 1920]);
  // Its width or height isn't known.
  assert.deepEqual([...sizes(null, 800, 800), ...sizes(1920, null, 534), ...sizes(null, null, 720)], [800, 534, 720]);
});

test('sizes are remembered as the usual ones that they are as good as', () => {
  // Rounded widths, a wide film's least height, and 1.85:1.
  assert.deepEqual([721, 481, 1081, 486, 749, 499, 375, 2154].map(cleanSize), [720, 480, 1080, 480, 720, 480, 360, 2160]);
  assert.deepEqual([1080, 1440, 960, 640, 360].map(cleanSize), [1080, 1440, 960, 640, 360]);
  // Steps from those stay clean.
  for (const size of [2160, 1440, 1080, 720]) assert.equal(cleanSize(smallerHeight(size)!), smallerHeight(size));
  assert.deepEqual([810, 540, 405, 1215, 240, 0].map(cleanSize), [810, 540, 405, 1215, 240, 0]);
});

test('a smaller picture has two thirds of the height, an even number, and never less than 360', () => {
  const down = (h: number) => {
    const all: number[] = [];
    for (let next = smallerHeight(h); next !== null; next = smallerHeight(next)) all.push(next);
    return all;
  };
  assert.deepEqual(down(1080), [720, 480, 360]);
  assert.deepEqual(down(2160), [1440, 960, 640, 426, 360]);
  assert.deepEqual([smallerHeight(800), smallerHeight(576), smallerHeight(480), smallerHeight(362)], [534, 384, 360, 360]);
  assert.deepEqual([smallerHeight(360), smallerHeight(240), smallerHeight(0)], [null, null, null]);
});

/** The faster setting is in use, and the film's player still runs short: at 0.9x, and nobody can make room for it. */
const STILL_SLOW: KeepUpView = {
  ...SLOW, faster: true, behind10: 2, average16s: 0.9, average160s: 0.9, roomTried: true, reading: 'fine', midFilm: true,
};
const TO_720 = { do: 'smaller', height: 720 } as const;
const NEXT_720 = { do: 'smaller-next-film', height: 720 } as const;
const NOTHING = { do: 'nothing' } as const;
const ON_720 = { faster: false, height: 720 };

for (const [what, view, expected] of [
  ['still at 0.9x with the faster setting', {}, TO_720],
  ['as fast as the film over the last 16 s', { average16s: 1 }, NOTHING],
  ['fewer than 16 s made yet', { average16s: null }, NOTHING],
  ['as fast as the film on the whole', { average160s: 1 }, NOTHING],
  ['less than 2 s behind the film', { behind10: 1.9 }, NOTHING],
  ['its player doesn\'t run short', { short: false }, NOTHING],
  ['a player that never reports where it is waits for a part', { short: false, asksWithoutReports: true, behind11: 30, behind10: 30 }, NOTHING],
  ['others can still make room', { roomTried: false }, NOTHING],
  ['the picture was made smaller twice', { stepsDown: 2 }, NOTHING],
  ['once', { stepsDown: 1, height: 720 }, { do: 'smaller', height: 480 }],
  ['it is as small as it gets', { height: 360 }, NOTHING],
  ['there is no picture', { height: 0 }, NOTHING],
  ['a worker converts it that doesn\'t say what it waits for', { worker: 'unknown' }, NOTHING],
  ['it comes from an address', { address: true }, NOTHING],
  ['the line to its worker is slow, and there is no faster setting left', { worker: 'network' }, NOTHING],
  ['a worker with a speed setting of its own', { worker: 'unknown', cpu: false }, NOTHING],
  ['its worker\'s converter is slow, and nobody would do better', { worker: 'converter' }, TO_720],
  ['the same on a card there', { worker: 'converter', cpu: false, faster: false }, TO_720],
  ['the same, and the file\'s reading hasn\'t been tested', { worker: 'converter', reading: 'untested' }, { do: 'test-reading' }],
  ['the same, and the file is read too slowly', { worker: 'converter', reading: 'slow' }, { do: 'reading-is-slow' }],
  ['the same, and the player can\'t take a smaller picture now', { worker: 'converter', midFilm: false }, NEXT_720],
  ['the same, and it chooses the size itself', { worker: 'converter', adaptive: true }, NEXT_720],
  ['the same, and there is a faster setting left', { worker: 'converter', faster: false }, { do: 'faster' }],
  ['from an address, on a graphics card', { address: true, cpu: false }, NOTHING],
  ['the file\'s reading hasn\'t been tested', { reading: 'untested' }, { do: 'test-reading' }],
  ['it is being tested', { reading: 'testing' }, NOTHING],
  ['the file is read too slowly', { reading: 'slow' }, { do: 'reading-is-slow' }],
  ['nor is it tested when there is no smaller picture', { reading: 'untested', height: 360 }, NOTHING],
  ['the player can\'t take a smaller picture now', { midFilm: false }, NEXT_720],
  ['it chooses the size itself', { adaptive: true }, NEXT_720],
  ['the same, and the next film knows already', { adaptive: true, learned: ON_720 }, NOTHING],
  ['this one can, whatever the next film knows', { learned: ON_720 }, TO_720],
  ['the reading comes first for the next film, too', { midFilm: false, reading: 'untested' }, { do: 'test-reading' }],
  ['there is a faster setting left', { faster: false }, { do: 'faster' }],
  ['there is one that only the next film can use', { faster: false, fmp4: true, preset: 'medium', learned: LEARNED }, NOTHING],
  ['superfast from the start', { faster: false, preset: 'superfast' }, TO_720],
  ['ultrafast from the start', { faster: false, preset: 'ultrafast' }, TO_720],
  ['a graphics card, which has no faster setting', { cpu: false }, TO_720],
  ['the same from the start', { cpu: false, faster: false }, TO_720],
] as [string, Partial<KeepUpView>, Step][]) {
  test(`${what}: ${expected.do}`, () => assert.deepEqual(nextStep({ ...STILL_SLOW, ...view }), expected));
}

/* ------------------------------ another machine ------------------------------ */

const MOVE = { do: 'move' } as const;
for (const [what, view, expected] of [
  ['its worker\'s converter is slow', { worker: 'converter' }, MOVE],
  ['the same on a card there', { worker: 'converter', cpu: false }, MOVE],
  ['the line to its worker is slow', { worker: 'network' }, MOVE],
  ['the line is slow, and the faster setting that is left wouldn\'t help', { worker: 'network', faster: false }, MOVE],
  ['this server is too slow for it', {}, MOVE],
  ['the same, and its picture is as small as it gets', { height: 360 }, MOVE],
  ['its player can\'t take a smaller picture now', { midFilm: false }, MOVE],
  ['its player is in Auto', { adaptive: true }, MOVE],
  ['only the next film can have the faster setting, and will', { faster: false, fmp4: true, preset: 'medium', learned: LEARNED }, MOVE],
  ['the same, and the next film doesn\'t know yet', { faster: false, fmp4: true, preset: 'medium', behind11: 3 }, { do: 'faster-next-film' }],
  ['there is a faster setting left', { worker: 'converter', faster: false }, { do: 'faster' }],
  ['its player doesn\'t run short', { worker: 'network', short: false }, NOTHING],
  ['a player that never says where it is waits for a part', { worker: 'network', short: false, asksWithoutReports: true }, NOTHING],
  ['others can still make room', { worker: 'network', roomTried: false }, NOTHING],
  ['less than 2 s behind the film', { worker: 'network', behind10: 1.9 }, NOTHING],
  ['as fast as the film over the last 16 s', { worker: 'converter', average16s: 1 }, NOTHING],
  ['fewer than 16 s made yet', { worker: 'converter', average16s: null }, NOTHING],
  ['as fast as the film on the whole', { worker: 'converter', average160s: 1 }, NOTHING],
  ['the file\'s reading hasn\'t been tested', { worker: 'converter', reading: 'untested' }, { do: 'test-reading' }],
  ['it is being tested', { worker: 'network', reading: 'testing' }, NOTHING],
  ['the file is read too slowly', { worker: 'network', reading: 'slow' }, { do: 'reading-is-slow' }],
  ['the same here', { reading: 'slow' }, { do: 'reading-is-slow' }],
  ['a worker that doesn\'t say what it waits for', { worker: 'unknown' }, NOTHING],
  ['the same with the faster setting still to come', { worker: 'unknown', faster: false }, { do: 'faster' }],
  ['it comes from an address', { address: true }, NOTHING],
] as [string, Partial<KeepUpView>, Step][]) {
  test(`another machine would take the film, and ${what}: ${expected.do}`, () => assert.deepEqual(nextStep({ ...STILL_SLOW, elsewhere: true, ...view }), expected));
}

/** After how many parts at these speeds the picture is made smaller, with superfast from the start. null: never. */
function lowersAfter(speeds: number[]): number | null {
  const m = new DelayMeter(4);
  for (const [i, speed] of speeds.entries()) {
    m.part(4000 / speed);
    const step = nextStep({ ...STILL_SLOW, behind11: m.behind(1.1), behind10: m.behind(1), average16s: m.average(16), average160s: m.averageUpTo(160) });
    if (step.do === 'smaller') return i + 1;
    assert.equal(step.do, 'nothing');
  }
  return null;
}
const parts = (speed: number, count: number) => Array.from({ length: count }, () => speed);

test('a film with hard and easy scenes that is fast enough on the whole keeps its size', () => {
  assert.equal(lowersAfter(Array.from({ length: 15 }, () => [...parts(1.26, 5), ...parts(0.9, 5)]).flat()), null);
});
test('one that gets hard and stays so doesn\'t', () => {
  const after = lowersAfter([...parts(1.26, 5), ...parts(0.9, 60)]);
  assert.ok(after !== null && after > 10, `after ${after} parts`);
});
test('nor does one that is only a little too slow, but always', () => {
  assert.equal(lowersAfter(parts(0.98, 60)), 25);
});

/* ------------------------------ 4K HDR on a processor ----------------------------- */

const TOO_MUCH = { do: 'too-much' } as const;
for (const [what, view, expected] of [
  ['made smaller twice', { stepsDown: 2, height: 960 }, TOO_MUCH],
  ['as small as it gets', { height: 360 }, TOO_MUCH],
  ['only the next film can be smaller, and will be', { midFilm: false, learned: { faster: false, height: 1440 } }, TOO_MUCH],
  ['the same in Auto', { adaptive: true, learned: { faster: false, height: 1440 } }, TOO_MUCH],
  ['there is a smaller picture', {}, NOTHING],
  ['the next film can be smaller', { midFilm: false }, NOTHING],
  ['there is a faster setting', { stepsDown: 2, faster: false }, NOTHING],
  ['fast enough on the whole', { stepsDown: 2, average160s: 1 }, NOTHING],
  ['nobody runs short', { stepsDown: 2, short: false }, NOTHING],
  ['others can still make room', { stepsDown: 2, roomTried: false }, NOTHING],
  ['a graphics card', { stepsDown: 2, cpu: false }, NOTHING],
  ['a worker that doesn\'t say what it waits for', { stepsDown: 2, worker: 'unknown' }, NOTHING],
  ['a worker whose converter is slow: it isn\'t this server\'s processor', { stepsDown: 2, worker: 'converter' }, NOTHING],
  ['from an address', { stepsDown: 2, address: true }, NOTHING],
  ['the file\'s reading hasn\'t been tested', { height: 360, reading: 'untested' }, { do: 'test-reading' }],
  ['it is being tested', { height: 360, reading: 'testing' }, NOTHING],
  ['the file is read too slowly', { height: 360, reading: 'slow' }, { do: 'reading-is-slow' }],
] as [string, Partial<KeepUpView>, ReturnType<typeof tooMuch>][]) {
  test(`4K HDR, ${what}: ${expected.do}`, () => assert.deepEqual(tooMuch({ ...STILL_SLOW, height: 1440, ...view }), expected));
}

/* ------------------------------ Auto: the word and the lesson ----------------------------- */

/** In Auto, slower than the film, and with the faster setting already. */
const AUTO: KeepUpView = { ...SLOW, adaptive: true, seemsSlower: true, slower: true, faster: true };

for (const [what, view, mayGrow, expected] of [
  ['nothing is faster than this', {}, true, 'slow'],
  ['the same, not for sure yet', { slower: false }, true, 'slow'],
  ['not for sure yet, and the faster setting is still to come', { slower: false, faster: false }, true, 'helping'],
  ['the faster setting is still to come', { faster: false }, true, 'helping'],
  ['the same in fMP4', { faster: false, fmp4: true }, true, 'helping'],
  ['only the next film can have it', { faster: false, fmp4: true, preset: 'medium' }, true, 'slow'],
  ['a graphics card', { cpu: false, faster: false }, true, 'slow'],
  ['the faster setting has only just come', { seemsSlower: false, slower: false, helped: true }, true, 'helping'],
  ['the same, on a worker', { seemsSlower: false, slower: false, helped: true, worker: 'unknown' }, true, 'helping'],
  ['the same, from an address', { seemsSlower: false, slower: false, helped: true, address: true }, true, 'helping'],
  ['the player has finished parts to fetch, so it doesn\'t wait for the converter', { ahead: true }, true, null],
  ['the same, with the faster setting still to come', { ahead: true, preset: 'veryfast' }, true, null],
  ['the same, with the faster setting just coming', { ahead: true, helped: true }, true, null],
  ['the converter keeps up and is well ahead', { ahead: true, seemsSlower: false, slower: false }, true, 'free'],
  ['a worker with the faster setting still to come', { faster: false, worker: 'unknown' }, true, 'helping'],
  ['an address, with the faster setting still to come', { faster: false, address: true }, true, 'helping'],
  ['a worker that doesn\'t say what it waits for: it can be a connection', { worker: 'unknown' }, true, null],
  ['an address: the same', { address: true }, true, null],
  ['the line to its worker is slow, so the faster setting that is left won\'t come', { faster: false, worker: 'network' }, true, null],
  ['the same, and that setting had only just come', { seemsSlower: false, slower: false, helped: true, worker: 'network' }, true, null],
  ['the same, and nothing shows how fast the converter is', { seemsSlower: false, slower: false, worker: 'network' }, true, null],
  ['its worker mostly waits for the line, but is well ahead all the same', { ahead: true, seemsSlower: false, slower: false, worker: 'network' }, true, 'free'],
  ['its worker\'s converter is slow, and nobody would do better', { worker: 'converter' }, true, 'slow'],
  ['the same, and the faster setting is still to come', { worker: 'converter', faster: false }, true, 'helping'],
  ['the same, and the file is read too slowly', { worker: 'converter', reading: 'slow' }, true, null],
  ['the line to its worker is slow, and nothing is left that would help', { worker: 'network' }, true, null],
  ['another machine takes the film', { elsewhere: true }, true, 'helping'],
  ['another machine takes it from a worker whose converter is slow', { worker: 'converter', elsewhere: true }, true, 'helping'],
  ['another machine takes it, for the line to its worker is slow', { seemsSlower: false, slower: false, worker: 'network', elsewhere: true }, true, 'helping'],
  ['the same, and it is well ahead', { ahead: true, seemsSlower: false, slower: false, worker: 'network', elsewhere: true }, true, 'free'],
  ['another machine would take it, but it is well ahead', { ahead: true, elsewhere: true }, true, null],
  ['another machine would take it, but the converter keeps up', { seemsSlower: false, slower: false, elsewhere: true }, true, 'free'],
  ['another machine would take it, but the file is read too slowly', { reading: 'slow', elsewhere: true }, true, null],
  ['the same with a slow line', { worker: 'network', reading: 'slow', elsewhere: true }, true, null],
  ['another machine would take it from a worker that doesn\'t say what it waits for', { worker: 'unknown', elsewhere: true }, true, null],
  ['the same from an address', { address: true, elsewhere: true }, true, null],
  ['the file is read too slowly', { reading: 'slow' }, true, null],
  ['the file\'s reading hasn\'t been tested', { reading: 'untested' }, false, 'slow'],
  ['it keeps up, and a larger size may be tried', { seemsSlower: false, slower: false }, true, 'free'],
  ['it keeps up, and a larger size was too much', { seemsSlower: false, slower: false }, false, null],
] as [string, Partial<KeepUpView>, boolean, ConverterWord | null][]) {
  test(`the word for a player in Auto, ${what}: ${expected}`, () => assert.equal(converterWord({ ...AUTO, ...view }, mayGrow), expected));
}

for (const [what, view, expected] of [
  ['nothing is faster than this', {}, NEXT_720],
  ['the faster setting is still to come', { faster: false }, { do: 'faster-next-film' }],
  ['the next film has that already', { faster: false, learned: LEARNED }, NOTHING],
  ['a graphics card', { cpu: false, faster: false }, NEXT_720],
  ['the faster setting is just coming, and may be enough', { helped: true }, NOTHING],
  ['the player had finished parts to fetch, so it is the connection', { ahead: true }, NOTHING],
  ['the converter keeps up', { seemsSlower: false, slower: false }, NOTHING],
  ['the converter seems to be slower than the film, but not for sure', { slower: false }, NOTHING],
  ['the player has enough in hand', { short: false }, NOTHING],
  ['a worker that doesn\'t say what it waits for', { worker: 'unknown' }, NOTHING],
  ['the same with the faster setting still to come', { worker: 'unknown', faster: false }, NOTHING],
  ['a worker whose converter is slow', { worker: 'converter' }, NEXT_720],
  ['the same, and the faster setting is still to come', { worker: 'converter', faster: false }, { do: 'faster-next-film' }],
  ['a worker whose line is slow', { worker: 'network' }, NOTHING],
  ['an address', { address: true }, NOTHING],
  ['an address, with the faster setting still to come', { address: true, faster: false }, NOTHING],
  ['the next film begins smaller already', { learned: ON_720 }, NOTHING],
  ['it began two steps down', { stepsDown: 2 }, NOTHING],
  ['it is as small as it gets', { height: 360 }, NOTHING],
] as [string, Partial<KeepUpView>, Step][]) {
  test(`the player leaves this size, ${what}: ${expected.do}`, () => assert.deepEqual(leaving({ ...AUTO, ...view }), expected));
}

test('a size fits what is remembered when it is no larger, or as good as the same', () => {
  assert.deepEqual([720, 749, 960, 1080].map((size) => fits(size, 720)), [true, true, false, false]);
  assert.equal(fits(2160, null), true, 'nothing is remembered');
});
