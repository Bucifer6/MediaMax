import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import os from 'node:os';
import { test } from 'node:test';
import { Conversions, figuresHold, keptToLimit, lineFigures, nothingLeft, noticedSlower, quietMachine, watchOthers } from '../../scripts/lib/evening.mjs';

/* What scripts/sharing-evening.mjs judges by. The evening itself takes six minutes and a quiet machine, so it isn't part of the tests; here its judge gets
   evenings that never were, and lines and figures of some that were. */

const HERE = 'this server';
const CPU = 'CPU (Intel(R) Xeon(R) Processor @ 2.10GHz, 4 threads)';

/** An evening whose server says and does what the test wants. `at`: the conversions that have a converter at the server now. */
function anEvening(limit = 1) {
  const at = new Set<string>();
  const conversions = new Conversions({
    computerOf: (device: string) => ['Garage PC', 'Attic PC'].find((name) => device.startsWith(`${name} `)) ?? HERE,
    here: HERE, converters: () => [...at].map((id) => `/ffmpeg\0-i\0/films/a.mkv\0-f\0hls\0/transcodes/${id}/list.m3u8\0`),
  });
  const says = (id: string, what: string) => conversions.note(`2026-12-29T20:23:03.697Z [DEBUG] placing: Conversion ${id}: ${what}`);
  /** `begins`: its converter is there at once; else it is still to come. */
  const goesTo = (id: string, computer: string, begins = true) => {
    says(id, computer === HERE ? 'goes to Software (CPU), 4.81 to spare (comfortable)' : `goes to ${computer} · ${CPU}, 1.34 to spare (well enough)`);
    at.delete(id);
    if (computer === HERE && begins) at.add(id);
  };
  return { at, says, goesTo, conversions, kept: (most: number) => keptToLimit(conversions.choices, HERE, most, limit) };
}

test('two films that are playing come to the server in the same moment: the second one counts as above the limit, though the first has no converter yet', () => {
  const e = anEvening();
  for (const id of ['one', 'two']) e.goesTo(id, 'Garage PC');
  for (const id of ['one', 'two']) e.goesTo(id, HERE, false);
  for (const id of ['one', 'two']) e.at.add(id);
  e.goesTo('new', 'Attic PC');
  assert.deepEqual(e.kept(2), { ok: true, most: 2, newAbove: 0, placeHereAbove: 0, playingAbove: 1, foundItFull: 1 });
});

test('a film that is playing and comes on top of the limit allows itself, and no other one', () => {
  const e = anEvening();
  e.goesTo('one', HERE);
  e.goesTo('two', 'Garage PC');
  e.goesTo('two', HERE);
  assert.equal(e.kept(2).ok, true);
  assert.equal(e.kept(3).ok, false);
});

test('a new film above the limit isn\'t allowed, whether the one before it has its converter or not', () => {
  for (const begins of [true, false]) {
    const e = anEvening();
    e.goesTo('one', HERE, begins);
    e.goesTo('two', HERE);
    assert.deepEqual(e.kept(2), { ok: false, most: 2, newAbove: 1, placeHereAbove: 0, playingAbove: 0, foundItFull: 1 });
  }
});

test('a new film above the limit that the server allows because its device has a place there is no crossed limit: it allows itself, and is counted by a name of its own', () => {
  const e = anEvening();
  e.goesTo('one', HERE);
  e.says('two', 'goes to Software (CPU), 0.83 to spare (above the limit, it has a place here)');
  e.at.add('two');
  assert.equal(e.kept(2).ok, false, 'the evening has shown nothing of the limit by that');
  e.goesTo('three', 'Attic PC');
  assert.deepEqual(e.kept(2), { ok: true, most: 2, newAbove: 0, placeHereAbove: 1, playingAbove: 0, foundItFull: 1 });
  assert.equal(e.kept(3).ok, false);
  // (Another one that has none is still one too many.)
  e.goesTo('four', HERE);
  assert.deepEqual(e.kept(3), { ok: false, most: 3, newAbove: 1, placeHereAbove: 1, playingAbove: 0, foundItFull: 2 });
});

test('a film takes no place any more when its viewer has gone, when all of it is made and when it is elsewhere; and it takes one again', () => {
  const leaves: Record<string, (e: ReturnType<typeof anEvening>) => void> = {
    'its viewer has gone': (e) => e.conversions.end('one'),
    'all of it is made': (e) => e.says('one', 'no longer counts as at work (finished from part 59 to the end)'),
    'it is elsewhere': (e) => e.goesTo('one', 'Garage PC'),
  };
  for (const [why, leave] of Object.entries(leaves)) {
    const e = anEvening();
    e.goesTo('one', HERE);
    leave(e);
    e.at.delete('one');
    e.goesTo('two', HERE);
    assert.deepEqual(e.conversions.choices.at(-1), { id: 'two', from: null, to: HERE, here: 0, placeHere: false }, why);
  }
  // (Its viewer has skipped back to where parts are missing.)
  const e = anEvening();
  e.goesTo('one', HERE);
  leaves['all of it is made'](e);
  e.says('one', 'run from part 3 (skip)');
  e.at.clear();
  e.goesTo('two', 'Attic PC');
  assert.equal(e.conversions.choices.at(-1)!.here, 1);
});

test('nobody watches any more: none of the films before takes a place', () => {
  const e = anEvening();
  for (const id of ['one', 'two']) e.goesTo(id, HERE, false);
  e.conversions.end();
  e.goesTo('three', HERE);
  assert.equal(e.conversions.choices.at(-1)!.here, 0);
});

test('a converter counts too when the log has said nothing of its film', () => {
  const e = anEvening();
  e.at.add('unknown');
  e.goesTo('one', HERE);
  assert.deepEqual(e.kept(2), { ok: false, most: 2, newAbove: 1, placeHereAbove: 0, playingAbove: 0, foundItFull: 1 });
});

/** What films showed of one line of 16 Mbit/s each way in eleven evenings: while it was that fast, and in the end, with half of that. */
const LINES = [
  { fast: [18.2, 19.7], half: 11.9 }, { fast: [22.3], half: 12.5 }, { fast: [20.3, 21.6, 22.9], half: 11.1 }, { fast: [20.5, 26.7, 21.8], half: 12 },
  { fast: [20.3, 21.4], half: 11.6 }, { fast: [22.2], half: 12 }, { fast: [22.2], half: 11.6 }, { fast: [19.6, 21.2, 22.6], half: 12.5 }, { fast: [20.9], half: 11.6 },
  { fast: [19.3, 30.5, 21.8, 20.2], half: 12.6 }, { fast: [20.9, 22.7], half: 11.5 },
];
const said = (mbps: number) => ({ text: `workers: The line to worker Attic PC: ${mbps} Mbit/s, as its films show` });
const TESTED = { text: 'workers: The line to worker Attic PC: 16.1 Mbit/s there, 16.0 back' };
/** Whether the line counts as slower: `before` are its films' figures until then. */
const slower = (before: number[], is: number) => noticedSlower(lineFigures([TESTED, ...before.map(said)], 'Attic PC'), is, 0.75).ok;

test('the line counts as slower when it was slowed down, in each evening that there was', () => {
  for (const { fast, half } of LINES) assert.equal(slower(fast, half), true, `${fast} -> ${half}`);
});

test('a figure that goes up and down by itself is no slower line, whenever it is looked at', () => {
  for (const { fast } of LINES) {
    for (let i = 1; i < fast.length; i++) {
      for (const later of fast.slice(i)) assert.equal(slower(fast.slice(0, i), later), false, `${fast.slice(0, i)} -> ${later}`);
    }
  }
});

test('films had shown nothing of the line before it was slowed down: the verdict says so, and doesn\'t go by what the test had said', () => {
  for (const is of [11.1, 12.6]) {
    const { ok, why, ...measured } = noticedSlower(lineFigures([TESTED], 'Attic PC'), is, 0.75) as { ok: boolean; why?: string };
    assert.deepEqual([ok, measured, typeof why], [false, { beforeMbps: null, afterMbps: is }, 'string']);
  }
});

test('the figure of a line by the server\'s log: the lower one of its test, and what films show; other lines don\'t count', () => {
  const log = [TESTED, { text: 'workers: The line to worker Garage PC: 3286.8 Mbit/s there, 3987.8 back' }, said(15), { text: 'transcoder: Conversion a: run from part 0 (first)' }];
  assert.deepEqual(lineFigures(log, 'Attic PC'), [{ mbps: 16, byFilms: false }, { mbps: 15, byFilms: true }]);
});

/** The last films of an evening, each at the computer that was asked for it. */
const lastFilms = () => [HERE, 'Garage PC', 'Attic PC'].map((computer) => ({ asked: computer, device: computer, figure: 5, toSpare: computer === 'Attic PC' ? 3 : 5, shown: 5, times: 1 }));
const hold = (changed: number, by: object) => figuresHold(lastFilms().map((film, i) => (i === changed ? { ...film, ...by } : film)), 0.25, 'Attic PC');

test('the figures hold only when each film was made by the computer that was asked for it', () => {
  assert.equal(hold(1, {}), true);
  assert.equal(hold(1, { device: 'Attic PC' }), false);
  assert.equal(hold(2, { device: HERE }), false);
});

test('each film is near its computer\'s figure, and but for the one behind the slow line near what that had to spare', () => {
  for (const [changed, by, holds] of [[0, { shown: 6.25, times: 1.25 }, true], [0, { shown: 6.4, times: 1.28 }, false], [2, { shown: 3.5, times: 0.7 }, false], [1, { toSpare: 3 }, false]] as const) {
    assert.equal(hold(changed, by), holds, JSON.stringify(by));
  }
});

test('nothing is left when no computer has a converter or a file, and each one connection', () => {
  const each = (n: number) => Object.fromEntries([HERE, 'Garage PC', 'Attic PC'].map((name) => [name, n]));
  const left = (more: object = {}) => ({ converters: each(0), files: each(0), connections: each(1), ...more });
  assert.equal(nothingLeft(left()), true);
  assert.equal(nothingLeft(left({ files: { ...each(0), 'Attic PC': 1 } })), false);
  assert.equal(nothingLeft(left({ converters: { ...each(0), [HERE]: 1 } })), false);
  for (const n of [0, 2]) assert.equal(nothingLeft(left({ connections: { ...each(1), 'Garage PC': n } })), false);
});

/** Other programs use this part of the processor at each look. `looks`: so many there were. */
const machine = (use: (look: number) => number) => {
  let looks = 0;
  return { others: () => use(looks++), looks: () => looks };
};

test('the evening waits until other programs have left the processor alone for five looks in a row', async () => {
  const { others, looks } = machine((look) => (look === 0 ? 0.45 : look === 5 ? 0.3 : 0.05));
  const { quiet, othersPercent } = await quietMachine({ lookS: 0.001, others });
  assert.deepEqual({ quiet, othersPercent, looks: looks() }, { quiet: true, othersPercent: 5, looks: 11 });
});

test('on a machine that never gets quiet it goes on after a while, and says so', async () => {
  const { others } = machine((look) => (look % 5 === 0 ? 0.4 : 0.05));
  const { quiet, othersPercent } = await quietMachine({ lookS: 0.001, mostS: 0.4, others });
  assert.deepEqual({ quiet, othersPercent }, { quiet: false, othersPercent: 40 });
});

test('what other programs use of the processor is seen', async (t) => {
  const programs = Array.from({ length: Math.ceil(os.cpus().length / 2) }, () => spawn(process.execPath, ['-e', 'process.stdout.write("on"); for (;;);']));
  t.after(() => programs.forEach((p) => p.kill('SIGKILL')));
  await Promise.all(programs.map((p) => new Promise((resolve) => p.stdout.once('data', resolve))));
  const others = watchOthers();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const used = others();
  assert.ok(used > 0.3, `${used}`);
});
