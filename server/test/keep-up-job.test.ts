// A film's conversion that can't keep up, as a job: when it goes on with the faster setting or a smaller picture, where, and
// what the player and the dashboard see of that. The converter is a stand-in here that makes a part when the test says so, by a clock that the
// test moves, but for the first test, which runs the fake one (fake-converter.mjs). The rule by itself: keep-up.test.ts.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { smallerHeight, type DelayMeter } from '../src/services/keepUp.ts';
import type { FilmFor } from '../src/services/room.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { createRenditionManager } = await import('../src/services/abr.ts');
const { softwareTarget } = await import('../src/services/gpuSelect.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { disk } = await import('../src/services/readTest.ts');
const { getSettings } = await import('../src/services/settings.ts');
const { TranscodeJob, converterSpawn, filmNotes, filmTiming } = await import('../src/services/transcoder.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { PAUSE_WORDS, fakeConverter, option, sleep, twice, until } = await import('./film-fake.ts');
const { FILM, FMP4, ask, cleanup, filmJob, listOf, onCard, said, workerJob } = await import('./film-jobs.ts');

const NOTE = 'Faster setting used: this server could not keep up';
const STEP = /faster setting from part/;
const SMALLER = /picture lowered/;
const RUN = /: run from part/;

/* --------------------------------- the stand-in --------------------------------- */

/** The film's clock, moved by the test. It goes on from one test to the next: room.ts remembers the last minute. */
let clock = 1e7;
/** What converters have yet to say by it. */
const answers: { at: number; answer: () => void }[] = [];
/** How far the clock on the wall has jumped. */
let jumped = 0;
const wall = Date.now;
Date.now = () => wall() + jumped;
const usualDisk = { ...disk };
afterEach(() => {
  Object.assign(disk, usualDisk);
  conversionTest.pause = null;
  conversionTest.keepUp = true;
  clock += 120_000;
});

class Converter extends EventEmitter {
  readonly stderr = new EventEmitter();
  exitCode: number | null = null;
  signalCode: string | null = null;
  /** Every signal and every key that it gets. */
  readonly sent: string[] = [];
  /** It is gone as soon as it is ended, unless the test wants to say when. */
  lingers = false;
  /** How long it takes until it has read its key. */
  readsAfterMs = 0;
  /** The length of its parts. */
  readonly seconds: number;
  private readonly made: Record<number, number> = {};
  constructor(readonly args: string[]) {
    super();
    this.seconds = Number(option(this, '-hls_time'));
  }
  readonly stdin = Object.assign(new EventEmitter(), {
    write: (key: string) => {
      this.sent.push(key);
      const answer = () => this.stderr.emit('data', Buffer.from('\nTranscoding is paused. Press [u] to resume.\n'));
      if (key === 'p' && this.readsAfterMs) answers.push({ at: clock + this.readsAfterMs, answer });
      else if (key === 'p') setImmediate(answer);
      return true;
    },
  });
  get from() { return Number(option(this, '-start_number')); }
  get preset() { return option(this, '-preset'); }
  /** The height its picture is scaled to, in one filter or another. 0: it keeps the source's. */
  get height() { return Number(this.args.join(' ').match(/scale\w*=(?:w=)?-2:(?:h=)?(\d+)/)?.[1] ?? 0); }
  kill(signal: string) {
    this.sent.push(signal);
    if (signal === 'SIGKILL' && !this.lingers) setImmediate(() => this.end(null, 'SIGKILL'));
    return true;
  }
  end(code: number | null, signal: string | null = null) {
    if (this.exitCode !== null || this.signalCode !== null) return;
    [this.exitCode, this.signalCode] = [code, signal];
    this.emit('exit', code, signal);
    this.stderr.emit('close');
  }
  /** A part is finished: it gets its name, then the list has it. */
  part(job: Job, n: number) {
    fs.writeFileSync(job.segmentPath(n), `part ${n} with ${this.preset} ${this.height} `.padEnd(400, '.'));
    this.made[n] = this.seconds;
    fs.writeFileSync(this.args.at(-1)!, listOf(this.made));
  }
}
/** Until the end of the test local converters are stand-ins, and time passes only when the test says so. */
function standIns() {
  filmTiming.now = () => clock;
  const runs: Converter[] = [];
  converterSpawn.run = (_file, args) => {
    runs.push(new Converter(args));
    return runs.at(-1) as unknown as ChildProcess;
  };
  return runs;
}
/** What a player says about itself. `inHand`: how many seconds of film it has left. */
class Hand {
  startedAt = clock;
  constructor(public inHand: number | null, public reports = true) {}
  value() { return this.inHand === null ? null : this.inHand * 1000; }
}
let viewers = 0;
const filmOf = (hand: Hand) => ({ viewer: `slow-${++viewers}`, handCounts: true, midFilm: false, hand }) as unknown as FilmFor;
const watched = (hand: Hand, o: Partial<TranscodeOptions> = {}): Job => filmJob({ film: filmOf(hand), ...o });
const short = () => new Hand(5);
const allLook = () => (TranscodeJob as unknown as { stepFilms(): void }).stepFilms();
/** Time passes: every film looks at its run each half second, as with the timer that they share. */
function pass(ms: number, every = 500) {
  for (let left = ms; left > 0; left -= every) {
    clock += Math.min(every, left);
    while (answers.length && answers[0].at <= clock) answers.shift()!.answer();
    allLook();
  }
}
const from = (runs: Converter[]) => runs.map((r) => [r.from, r.preset]);
/** The latest run makes these parts at so many times the film's speed. The player asks for each before it is begun, and gets it. */
async function plays(job: Job, runs: Converter[], first: number, last: number, speed: number) {
  for (let n = first; n <= last; n++) {
    const part = job.waitForSegment(n);
    await settled(job);
    pass((1000 * runs.at(-1)!.seconds) / speed);
    runs.at(-1)!.part(job, n);
    allLook();
    await part;
  }
}
/** The same, but the player doesn't ask before it is there. */
async function makes(job: Job, run: Converter, first: number, last: number, speed: number) {
  for (let n = first; n <= last; n++) {
    pass((1000 * run.seconds) / speed);
    run.part(job, n);
    allLook();
    await job.waitForSegment(n);
  }
}
/** Until a converter that has been ended is gone. */
const settled = (job: Job) => until('the next run', () => !job.exited, 3000);
/** Ask for a part that isn't there; it is let be when the test ends. */
const asksFor = (job: Job, n: number) => void job.waitForSegment(n).catch(() => {});
const meter = (job: Job) => (job as unknown as { film: { speed: DelayMeter } }).film.speed;
const near = (a: number | null, b: number, what: string) => assert.ok(a !== null && Math.abs(a - b) < 0.01, `${what}: ${a}, not ${b}`);

/* --------------------------------- the step --------------------------------- */

test('a converter at 0.9x that is 1.3x with the faster setting: one more run with it, from a missing part on; the player gets every part once', async () => {
  // Ten seconds are over in one.
  filmTiming.now = () => performance.now() * 10;
  const fake = fakeConverter(() => ({ FAKE_PART_MS: `${400 / 0.9},superfast=${400 / 1.3}` }));
  const job = watched(short());
  let told = 0;
  job.onInfoChange = () => void told++;
  job.start(0);
  const { notes, ...before } = job.info!;
  assert.equal(notes, undefined);
  const looks = setInterval(() => job.tick(), 20);
  cleanup.push(() => clearInterval(looks));
  for (let n = 0; n <= 14; n++) await ask(job, n);
  assert.deepEqual([fake.runs.length, fake.runs[0].preset, fake.runs[1].preset, fake.runs[0].from], [2, 'veryfast', 'superfast', 0]);
  const at = fake.runs[1].from;
  assert.ok(at >= 3 && at <= 6, `from part ${at}`);
  assert.deepEqual(twice(fake.parts), []);
  assert.deepEqual(fake.parts.slice(0, 15), Array.from({ length: 15 }, (_, n) => n));
  assert.deepEqual([job.info, told], [{ ...before, notes: [NOTE] }, 1], 'the picture has the size it had');
  assert.equal(filmNotes.faster, NOTE);
  assert.equal(said(job, STEP).length, 1);
  assert.match(said(job, STEP)[0], new RegExp(`Conversion ${job.id}: faster setting from part ${at} on \\(0\\.\\d\\dx, \\d\\.\\d s behind\\)$`));
  assert.equal(said(job, RUN).length, 2);
  assert.match(said(job, RUN)[1], new RegExp(`run from part ${at} \\(faster\\)$`));
});

test('at 0.9x the fourth slow part leads to the step, and nothing more follows however slow it is then', async () => {
  const runs = standIns();
  const job = watched(short());
  job.start(0);
  await plays(job, runs, 0, 3, 0.9);
  assert.equal(runs.length, 1, 'the first part doesn\'t count, and three of them are 2.4 s behind');
  asksFor(job, 4);
  await settled(job);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [4, 'superfast']]);
  assert.match(said(job, STEP)[0], /from part 4 on \(0\.90x, 2\.4 s behind\)$/);
  assert.equal(meter(job).averageUpTo(160), null, 'measured afresh');
  await plays(job, runs, 4, 20, 0.5);
  assert.equal(runs.length, 2);
  assert.deepEqual(job.info!.notes, [NOTE]);
  assert.equal(said(job, STEP).length, 1);
});

for (const [what, hand, o] of [
  ['the player has enough in hand', new Hand(12), {}],
  ['nobody knows how much it has in hand, but it does report', new Hand(null), {}],
  ['the setting is the faster one already', short(), { preset: 'superfast' }],
  ['its picture is copied', short(), { videoCopy: true }],
  ['it has no picture', short(), { hasVideo: false }],
] as [string, Hand, Partial<TranscodeOptions>][]) {
  test(`slow, but ${what}: no step`, async () => {
    const runs = standIns();
    const job = watched(hand, o);
    job.start(0);
    await plays(job, runs, 0, 7, 0.7);
    asksFor(job, 8);
    pass(1000);
    assert.equal(meter(job).behind(1.1), 7);
    assert.deepEqual([runs.length, said(job, STEP), job.info!.notes], [1, [], undefined]);
  });
}

test('a player that has never reported where it is: a request alone is enough', async () => {
  const runs = standIns();
  const job = watched(new Hand(null, false));
  job.start(0);
  await makes(job, runs[0], 0, 5, 0.7);
  pass(1000);
  assert.equal(runs.length, 1, 'nobody waits');
  asksFor(job, 6);
  await settled(job);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [6, 'superfast']]);
});

test('no step for a conversion that is nobody\'s film (a download, Play To), nor with no-keep-up', async () => {
  const runs = standIns();
  const job = filmJob();
  job.start(0);
  await plays(job, runs, 0, 6, 0.6);
  asksFor(job, 7);
  pass(1000);
  assert.equal(runs.length, 1);
  job.stop();
  conversionTest.keepUp = false;
  const other = watched(short());
  other.start(0);
  await plays(other, runs, 0, 6, 0.6);
  asksFor(other, 7);
  pass(1000);
  assert.equal(runs.length, 2);
  assert.deepEqual([said(job, STEP), said(other, STEP)], [[], []]);
});

/* ------------------------------ what doesn't count ------------------------------ */

for (const way of ['keys', 'signals'] as const) {
  test(`paused for an hour in the middle of a part: that part took as long as it was worked on (${way})`, async () => {
    const runs = standIns();
    conversionTest.pause = way;
    const job = watched(short());
    job.start(0);
    await plays(job, runs, 0, 2, 0.9);
    near(meter(job).behind(1.1), 1.62, 'behind');
    pass(1500);
    job.hold(2);
    await sleep(10);
    assert.deepEqual(runs[0].sent, [PAUSE_WORDS[way][0]]);
    for (let i = 0; i < 60; i++) pass(60_000, 60_000);
    job.release();
    assert.deepEqual(runs[0].sent, [...PAUSE_WORDS[way]]);
    pass(4000 / 1.1 - 1500);
    runs[0].part(job, 3);
    allLook();
    near(meter(job).behind(1.1), 1.62, 'behind');
    asksFor(job, 4);
    pass(1000);
    assert.deepEqual([runs.length, said(job, STEP)], [1, []]);
  });
}

test('held for another film: it is let go first, and then comes the step', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  const job = watched(new Hand(null, false));
  job.start(0);
  await makes(job, runs[0], 0, 6, 0.7);
  await job.waitForSegment(1);
  const other = watched(new Hand(null));
  other.start(0);
  await sleep(0);
  pass(1000);
  assert.deepEqual([runs[0].sent, runs.length], [['SIGSTOP'], 2], 'held, with 20 s ahead');
  asksFor(job, 7);
  await until('the step', () => runs.length === 3);
  assert.deepEqual(runs[0].sent, ['SIGSTOP', 'SIGCONT', 'SIGKILL']);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [0, 'veryfast'], [7, 'superfast']]);
});

test('the PC slept, or the server stood still: no part counts that was made in that time, or begun in it', async () => {
  for (const [what, seen] of [['in the middle of a part', false], ['until after a part was finished', true]] as const) {
    const runs = standIns();
    const job = watched(short());
    job.start(0);
    await plays(job, runs, 0, 2, 0.9);
    pass(2000);
    // The film's clock may stand still in that time, or go on. Here it does a little.
    jumped += 60_000;
    if (seen) runs[0].part(job, 3);
    pass(1000);
    pass(3000);
    runs[0].part(job, seen ? 4 : 3);
    allLook();
    near(meter(job).behind(1.1), 1.62, `${what}, behind`);
    near(meter(job).average(8), 0.9, `${what}, the average`);
    assert.equal(meter(job).average(12), null, `${what}, how many counted`);
    // The next one counts again.
    const next = seen ? 5 : 4;
    await plays(job, runs, next, next, 0.9);
    near(meter(job).behind(1.1), 2.42, `${what}, behind after the next one`);
    asksFor(job, next + 1);
    await settled(job);
    assert.deepEqual(from(runs), [[0, 'veryfast'], [next + 1, 'superfast']], what);
    job.stop();
  }
});

test('looks that are less than 5 s apart leave nothing out', async () => {
  const runs = standIns();
  const job = watched(short());
  job.start(0);
  await plays(job, runs, 0, 2, 0.9);
  jumped += 4500;
  await plays(job, runs, 3, 3, 0.9);
  near(meter(job).behind(1.1), 2.42, 'behind');
});

test('several parts in one look share its time', async () => {
  const runs = standIns();
  const job = watched(short());
  job.start(0);
  await plays(job, runs, 0, 0, 1);
  pass(9000);
  runs[0].part(job, 1);
  runs[0].part(job, 2);
  allLook();
  near(meter(job).average(8), 8 / 9, 'the average');
  near(meter(job).behind(1), 1, 'behind');
});

test('a run\'s first part and the next ones in one look: the film was being opened in that time, so none of them counts', async () => {
  const runs = standIns();
  const job = watched(short(), { segmentSeconds: 1 });
  job.start(0);
  const part = job.waitForSegment(0);
  pass(9000);
  for (const n of [0, 1, 2]) runs[0].part(job, n);
  allLook();
  await part;
  assert.deepEqual([meter(job).behind(1.1), meter(job).averageUpTo(160)], [0, null]);
  asksFor(job, 3);
  pass(500);
  assert.deepEqual([runs.length, said(job, STEP)], [1, []]);
  // The next one counts, from there on.
  pass(1500);
  runs[0].part(job, 3);
  allLook();
  near(meter(job).averageUpTo(160), 0.5, 'the average');
});

test('one stall is not enough for a step, also when a fast converter finishes two short parts before the next look', async () => {
  const runs = standIns();
  const job = watched(short(), { segmentSeconds: 1 });
  job.start(0);
  await plays(job, runs, 0, 6, 10);
  asksFor(job, 7);
  pass(12_000);
  runs[0].part(job, 7);
  runs[0].part(job, 8);
  allLook();
  assert.equal(meter(job).behind(1.1), 1);
  near(meter(job).averageUpTo(2), 1 / 6, 'the average');
  asksFor(job, 9);
  pass(500);
  assert.deepEqual([runs.length, said(job, STEP)], [1, []]);
});

test('a converter that is really slow, with two parts in every look: the step comes with the second look', async () => {
  const runs = standIns();
  const job = watched(short(), { segmentSeconds: 1 });
  job.start(0);
  await plays(job, runs, 0, 0, 1);
  for (const n of [1, 3]) {
    assert.equal(runs.length, 1);
    asksFor(job, n);
    pass(2000 / 0.4);
    runs[0].part(job, n);
    runs[0].part(job, n + 1);
    allLook();
  }
  asksFor(job, 5);
  await settled(job);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [5, 'superfast']]);
  assert.match(said(job, STEP)[0], /from part 5 on \(0\.40x, 2\.0 s behind\)$/);
});

test('a skip out of a scene that was 5 s behind: no step until the new run has four slow parts of its own', async () => {
  const runs = standIns();
  const hand = new Hand(20);
  const job = watched(hand);
  job.start(0);
  await plays(job, runs, 0, 5, 0.7);
  assert.equal(meter(job).behind(1.1), 5);
  // The part that was being made is finished in the same moment.
  pass(3000);
  runs[0].part(job, 6);
  hand.inHand = 0;
  asksFor(job, 200);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [200, 'veryfast']]);
  assert.equal(meter(job).behind(1.1), 0);
  await plays(job, runs, 200, 203, 0.9);
  assert.equal(runs.length, 2);
  asksFor(job, 204);
  await settled(job);
  assert.deepEqual(from(runs).slice(2), [[204, 'superfast']]);
});

for (const [what, finished, givenUp] of [['isn\'t there yet', false, false], ['isn\'t there yet, and is let be at once', false, true], ['is finished', true, false]] as const) {
  test(`a skip only seven parts on, to one that ${what}, and the old request is still open: no step for the place that was left`, async () => {
    const runs = standIns();
    const hand = new Hand(20);
    const job = watched(hand);
    if (finished) {
      job.start(13);
      await makes(job, runs[0], 13, 16, 3);
    } else job.start(0);
    await plays(job, runs, 0, 5, 0.7);
    assert.equal(meter(job).behind(1.1), 5);
    asksFor(job, 6);
    pass(1000);
    const before = from(runs);
    // What it had in hand is of no use any more.
    hand.inHand = 0;
    const gone = new AbortController();
    const part = job.waitForSegment(13, undefined, gone.signal);
    part.catch(() => {});
    if (givenUp) gone.abort();
    if (finished) await part;
    pass(500);
    assert.deepEqual([said(job, STEP), job.info!.notes], [[], undefined]);
    const next = finished ? 17 : 13;
    for (let n = 13; n < next; n++) await job.waitForSegment(n);
    await plays(job, runs, next, next + 3, 0.9);
    assert.deepEqual(from(runs), [...before, [next, 'veryfast']], 'the new run has four slow parts of its own first');
    asksFor(job, next + 4);
    await settled(job);
    assert.deepEqual(from(runs).at(-1), [next + 4, 'superfast']);
  });
}

test('200 s at 1.4x, then a skip into ten parts at 0.85x, and no faster setting left: no step at all', async () => {
  const runs = standIns();
  const job = watched(short(), { preset: 'superfast' });
  job.start(0);
  await makes(job, runs[0], 0, 50, 1.4);
  asksFor(job, 500);
  assert.equal(runs.length, 2);
  await plays(job, runs, 500, 509, 0.85);
  asksFor(job, 510);
  pass(1000);
  assert.deepEqual([runs.length, said(job, STEP), said(job, /smaller/), job.info!.height], [2, [], [], 720]);
  near(meter(job).average(16), 0.85, 'the latest 16 s');
  assert.ok(meter(job).averageUpTo(160)! > 1, 'the film as a whole is manageable: what was measured before the skip still counts there');
});

/* ------------------------ only where the next run goes on ----------------------- */

test('several parts asked for at once, and the last request arrives first: the step waits for the one that the player needs first', async () => {
  const w = await slowWorker('Shuffled shed');
  asksFor(w.job, 16);
  assert.deepEqual([w.first(), said(w.job, STEP)], [[10], []]);
  asksFor(w.job, 14);
  asksFor(w.job, 15);
  assert.deepEqual([w.first(), w.presets()], [[10, 14], ['veryfast', 'superfast']]);
  assert.match(said(w.job, RUN)[1], /run from part 14 \(faster\)$/);
  // The same on this server, where the next run has to wait a moment.
  const { job, runs } = await aboutToStep();
  for (const n of [6, 4, 5]) asksFor(job, n);
  assert.deepEqual(runs[0].sent, ['SIGKILL']);
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual(from(runs), [[0, 'veryfast'], [4, 'superfast']]);
});

for (const [what, finished] of [['', false], [', and is given finished ones behind the one it waits for', true]] as const) {
  test(`a player that asks for three parts at a time${what}: the step comes at the same part, though the latest request is further on`, async () => {
    const runs = standIns();
    const job = watched(short());
    if (finished) {
      job.start(5);
      await makes(job, runs[0], 5, 8, 3);
    } else job.start(0);
    const parts = [0, 1, 2].map((n) => job.waitForSegment(n));
    pass(500);
    const run = runs.at(-1)!;
    assert.equal(run.from, 0);
    for (let n = 0; n <= 3; n++) {
      pass(4000 / 0.9);
      run.part(job, n);
      await parts[n];
      parts.push(job.waitForSegment(n + 3));
      parts.at(-1)!.catch(() => {});
    }
    await settled(job);
    assert.deepEqual(from(runs).at(-1), [4, 'superfast']);
    assert.match(said(job, STEP)[0], /from part 4 on \(.*, 2\.4 s behind\)$/);
  });
}

test('two players of one quality: no step while the latest request is the other one\'s, for a finished part far away', async () => {
  const runs = standIns();
  const job = watched(new Hand(null, false));
  job.start(60);
  await makes(job, runs[0], 60, 95, 3);
  await plays(job, runs, 10, 12, 0.9);
  const parts = [job.waitForSegment(13), job.waitForSegment(14)];
  await job.waitForSegment(62);
  for (const [i, n] of [13, 14].entries()) {
    pass(4000 / 0.9);
    runs.at(-1)!.part(job, n);
    allLook();
    assert.match(fs.readFileSync(await parts[i], 'utf8'), /with veryfast/);
  }
  assert.deepEqual([from(runs).slice(1), said(job, STEP)], [[[10, 'veryfast']], []]);
  // Its next request is the latest one again.
  asksFor(job, 15);
  await settled(job);
  assert.deepEqual(from(runs).slice(1), [[10, 'veryfast'], [15, 'superfast']]);
});

test('the viewer has gone back to where 2 minutes are finished, and a request from before is still open: no step', async () => {
  const runs = standIns();
  const hand = new Hand(100);
  const job = watched(hand);
  job.start(0);
  await makes(job, runs[0], 0, 34, 3);
  await makes(job, runs[0], 35, 39, 0.8);
  asksFor(job, 40);
  pass(500);
  hand.inHand = 0;
  await job.waitForSegment(5);
  pass(2000);
  assert.ok(meter(job).behind(1.1) > 2);
  assert.deepEqual([runs.length, job.exited, said(job, STEP)], [1, false, []]);
});

test('two parts got lost on their way from a worker, and somebody waits for one: that comes before any step', async () => {
  standIns();
  const w = await workerJob('Leaky shed', { film: filmOf(short()) });
  w.job.start(10);
  const parts = [10, 11, 12].map((n) => w.job.waitForSegment(n));
  parts[2].catch(() => {});
  for (const [n, ms] of [[10, 1000], [11, 6000], [14, 15_000]]) {
    pass(ms);
    await w.put(n, 'by the first run'.padEnd(300));
    allLook();
  }
  await parts[1];
  assert.equal(meter(w.job).behind(1.1), 2);
  // They could still be coming for a second. The next request is the first to be told that this is over.
  pass(1000);
  clock += 100;
  asksFor(w.job, 15);
  assert.deepEqual([w.first(), said(w.job, STEP)], [[10, 12], []]);
  assert.match(said(w.job, RUN)[1], /run from part 12 to 13 \(gap\)$/);
});

/* --------------------------- from one run to the next --------------------------- */

/** A film whose next request leads to the step, at part 4. Its converter is gone only when the test says so. */
async function aboutToStep(lingers = true, o: Partial<TranscodeOptions> = {}) {
  const runs = standIns();
  const job = watched(short(), o);
  job.start(0);
  runs[0].lingers = lingers;
  await plays(job, runs, 0, 3, 0.9);
  return { job, runs };
}

test('the next run waits until the converter before it is gone; meanwhile the film counts as at work, and nothing else starts one', async () => {
  const { job, runs } = await aboutToStep();
  asksFor(job, 4);
  assert.deepEqual([runs[0].sent, runs.length, job.exited, job.busy], [['SIGKILL'], 1, true, true]);
  assert.deepEqual(job.info!.notes, [NOTE]);
  // Neither the looks nor other requests, one of them far away.
  pass(3000);
  asksFor(job, 300);
  await sleep(100);
  assert.deepEqual([runs.length, job.busy, job.failed], [1, true, null]);
  asksFor(job, 4);
  // What the old one still finishes isn't made again.
  runs[0].part(job, 4);
  await job.waitForSegment(4);
  asksFor(job, 5);
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual(from(runs), [[0, 'veryfast'], [5, 'superfast']], 'at once');
  runs[1].part(job, 5);
  allLook();
  assert.match(fs.readFileSync(await job.waitForSegment(5), 'utf8'), /^part 5 with superfast/);
});

test('a converter that is gone already isn\'t waited for', async () => {
  const { job, runs } = await aboutToStep();
  // Its end has yet to be told: the last of what it said is still being read.
  runs[0].exitCode = 0;
  asksFor(job, 4);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [4, 'superfast']]);
});

test('a converter that isn\'t gone after 2 s isn\'t waited for any longer', async () => {
  const { job, runs } = await aboutToStep();
  const t = performance.now();
  asksFor(job, 4);
  await until('the next run', () => runs.length === 2);
  assert.ok(performance.now() - t > 1900);
  assert.equal(said(job, /isn't gone after 2 s/).length, 1);
  // Its end comes later, and changes nothing.
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual([from(runs), job.exited], [[[0, 'veryfast'], [4, 'superfast']], false]);
});

test('the player skips while it waits for that: the next run begins there, with the faster setting, and as a skip', async () => {
  const { job, runs } = await aboutToStep();
  asksFor(job, 4);
  asksFor(job, 300);
  assert.equal(runs.length, 1);
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual(from(runs), [[0, 'veryfast'], [300, 'superfast']]);
  // Back again, where it left off: that run has nothing to do with the step.
  pass(1000);
  asksFor(job, 4);
  assert.deepEqual(from(runs).slice(2), [[4, 'superfast']]);
  assert.deepEqual(said(job, RUN).slice(1).map((l) => /run from (.*)$/.exec(l)![1]), ['part 300 (skip)', 'part 4 (next)']);
});

test('requests that arrive while it waits for that: it still begins where the run before was', async () => {
  const { job, runs } = await aboutToStep();
  // The first of three that belong together, and the last one; the one in between comes a moment later.
  asksFor(job, 4);
  asksFor(job, 6);
  runs[0].end(null, 'SIGKILL');
  asksFor(job, 5);
  assert.deepEqual(from(runs), [[0, 'veryfast'], [4, 'superfast']]);
});

test('another player is given a finished part far away while it waits for that: the one who waits is not forgotten', async () => {
  const runs = standIns();
  const job = watched(new Hand(null, false));
  job.start(60);
  await makes(job, runs[0], 60, 95, 3);
  await plays(job, runs, 10, 13, 0.9);
  runs[1].lingers = true;
  const part = job.waitForSegment(14);
  await job.waitForSegment(62);
  assert.deepEqual([runs[1].sent, runs.length], [['SIGKILL'], 2]);
  await sleep(150);
  runs[1].end(null, 'SIGKILL');
  assert.deepEqual(from(runs).slice(1), [[10, 'veryfast'], [14, 'superfast']]);
  runs[2].part(job, 14);
  allLook();
  assert.match(fs.readFileSync(await part, 'utf8'), /^part 14 with superfast/);
});

test('stopped while it waits for that: nothing is started any more', async () => {
  const { job, runs } = await aboutToStep();
  const part = assert.rejects(job.waitForSegment(4), { statusCode: 404 });
  job.stop();
  await part;
  await sleep(2200);
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual([runs.length, job.busy, said(job, /isn't gone/)], [1, false, []]);
});

test('the player leaves this quality meanwhile: it keeps its place until then, and nothing is started', async () => {
  const { job, runs } = await aboutToStep();
  const gone = new AbortController();
  const part = assert.rejects(job.waitForSegment(4, undefined, gone.signal), { statusCode: 404 });
  gone.abort();
  await part;
  job.setWanted(false);
  assert.deepEqual([runs.length, job.busy], [1, true]);
  runs[0].end(null, 'SIGKILL');
  assert.deepEqual([runs.length, job.busy], [1, false]);
  // Back to it, one part further on: that run has nothing to do with the step.
  job.setWanted(true);
  asksFor(job, 5);
  assert.deepEqual(from(runs).slice(1), [[5, 'superfast']]);
  assert.match(said(job, RUN)[1], /run from part 5 \(skip\)$/);
});

test('no step for a quality that the player has left, while something is still waited for there', async () => {
  const runs = standIns();
  const job = watched(short());
  job.start(0);
  await plays(job, runs, 0, 2, 0.9);
  asksFor(job, 3);
  asksFor(job, 4);
  job.setWanted(false);
  pass(4000 / 0.9);
  runs[0].part(job, 3);
  allLook();
  near(meter(job).behind(1.1), 2.42, 'behind');
  assert.deepEqual([runs.length, runs[0].sent, said(job, STEP)], [1, [], []]);
});

test('a film that stands still for this one doesn\'t go on because of the step', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  const job = watched(short());
  job.start(0);
  runs[0].lingers = true;
  await plays(job, runs, 0, 2, 0.9);
  const far = watched(new Hand(60));
  far.start(0);
  await makes(far, runs[1], 0, 4, 8);
  const part = job.waitForSegment(3);
  await sleep(0);
  assert.deepEqual(runs[1].sent, ['SIGSTOP']);
  pass(4000 / 0.9 - 5 * 500);
  runs[0].part(job, 3);
  allLook();
  await part;
  asksFor(job, 4);
  assert.deepEqual([runs[0].sent, job.exited], [['SIGKILL'], true], 'between its two runs');
  pass(1000);
  runs[0].end(null, 'SIGKILL');
  pass(1000);
  assert.deepEqual([from(runs).at(-1), runs[1].sent], [[4, 'superfast'], ['SIGSTOP']]);
});

test('the part before the new run\'s first one is sent at once: it was finished and is known to be whole', async () => {
  const { job, runs } = await aboutToStep(false);
  asksFor(job, 4);
  await settled(job);
  assert.equal(runs.length, 2);
  // (By this clock the second for which a doubtful one is held back never ends.)
  const file = await Promise.race([job.waitForSegment(3), sleep(500).then(() => 'held back')]);
  assert.equal(file, job.segmentPath(3));
});

/* ------------------------------- it stays for the film ------------------------------- */

test('it stays with a skip, and when a run has failed and is tried again', async () => {
  const { job, runs } = await aboutToStep(false);
  asksFor(job, 4);
  await settled(job);
  await plays(job, runs, 4, 5, 1.3);
  asksFor(job, 300);
  await plays(job, runs, 300, 302, 1.3);
  near(meter(job).averageUpTo(160), 1.3, 'what was measured before the skip');
  runs.at(-1)!.stderr.emit('data', Buffer.from('Conversion failed!\n'));
  runs.at(-1)!.end(1);
  asksFor(job, 303);
  await until('the next try', () => {
    pass(500);
    return runs.length === 4;
  });
  assert.deepEqual(from(runs), [[0, 'veryfast'], [4, 'superfast'], [300, 'superfast'], [303, 'superfast']]);
  assert.match(said(job, RUN)[3], /\(retry\)$/);
  near(meter(job).averageUpTo(160), 1.3, 'on the same device that still counts');
  assert.deepEqual(job.info!.notes, [NOTE]);
  assert.equal(said(job, STEP).length, 1);
});

test('a graphics card has no faster setting; what was measured there says nothing about the processor that takes over', async () => {
  const runs = standIns();
  const job = watched(short());
  onCard(job);
  job.start(0);
  await plays(job, runs, 0, 6, 0.6);
  asksFor(job, 7);
  pass(1000);
  assert.deepEqual([job.info!.hwAccel, runs.length, said(job, STEP)], ['nvenc', 1, []]);
  runs[0].part(job, 7);
  await job.waitForSegment(7);
  // It fails at once in its next run.
  const far = 100;
  asksFor(job, far);
  runs[1].stderr.emit('data', Buffer.from('No capable devices found\n'));
  runs[1].end(1);
  await until('the processor', () => runs.length === 3);
  assert.equal(job.info!.hwAccel, 'none');
  assert.deepEqual([meter(job).behind(1.1), meter(job).averageUpTo(160)], [0, null]);
  await plays(job, runs, far, far + 3, 0.9);
  assert.equal(runs.length, 3);
  asksFor(job, far + 4);
  await settled(job);
  assert.deepEqual(from(runs).slice(2), [[far, 'veryfast'], [far + 4, 'superfast']]);
});

const LADDER = [720, 480, 360].map((height, id) => ({ id, height, width: height * 2, videoKbps: 4000 - 1500 * id, bandwidth: 5e6 - 2e6 * id, label: `${height}p` }));
for (const why of ['the player has settled on another one', 'a third one is asked for']) {
  test(`in Auto it stays with the quality, also when that is stopped because ${why}`, async () => {
    const runs = standIns();
    const m = createRenditionManager(`film-${process.pid}-auto-${++viewers}`, { ...FILM, film: filmOf(short()) }, LADDER, 0, 0, { otherEncoders: () => 0 });
    cleanup.push(() => m.stop());
    /** The player gets these parts in this quality. */
    const gets = async (id: number, ...parts: number[]) => {
      for (const n of parts) {
        const part = m.segment(id, n);
        runs.at(-1)!.part(m.activeJob as Job, n);
        allLook();
        await part;
      }
    };
    /** Time passes, but no film's clock: the qualities that the player has left are stopped. */
    const settles = () => {
      jumped += 9000;
      m.reapIdle();
    };
    const first = m.activeJob as Job;
    await plays(first, runs, 0, 3, 0.9);
    void m.segment(0, 4).catch(() => {});
    await settled(first);
    assert.deepEqual([from(runs), first.info!.notes], [[[0, 'veryfast'], [4, 'superfast']], [NOTE]]);
    await gets(0, 4);
    await gets(1, 5, 6, 7);
    assert.deepEqual([from(runs)[2], m.activeJob!.info!.notes], [[5, 'veryfast'], undefined], 'the other quality has its own');
    if (why === 'a third one is asked for') await gets(2, 8);
    else settles();
    assert.equal(first.killed, true);
    await gets(0, 9);
    const again = m.activeJob as Job;
    assert.notEqual(again, first);
    assert.deepEqual([from(runs).at(-1), again.info!.notes, said(again, STEP)], [[9, 'superfast'], [NOTE], []]);
    // The other one, also in a new job by now, can't keep up either.
    await gets(1, 10, 11);
    const lower = m.activeJob as Job;
    await plays(lower, runs, 12, 14, 0.9);
    void m.segment(1, 15).catch(() => {});
    await settled(lower);
    assert.deepEqual(from(runs).slice(-2), [[10, 'veryfast'], [15, 'superfast']]);
    settles();
    await gets(0, 16, 17, 18);
    settles();
    await gets(1, 19);
    assert.deepEqual([again.killed, lower.killed, from(runs).slice(-2)], [true, true, [[16, 'superfast'], [19, 'superfast']]]);
  });
}

/** A film on a worker's processor that this server's would take over, 2.4 s behind. */
async function slowWorker(name: string, encoderProfile: 'default' | 'speed' = 'default', { midFilm = false, ...o }: Partial<TranscodeOptions> & { midFilm?: boolean } = {}) {
  const runs = standIns();
  const w = await workerJob(name, { film: { viewer: name, handCounts: true, midFilm, hand: short() } as unknown as FilmFor, ...o });
  const [entry] = (w.job as unknown as { chain: ReturnType<typeof softwareTarget>[] }).chain;
  Object.assign(w.job, { chain: [{ ...entry, encoderProfile }, softwareTarget()] });
  w.job.start(10);
  for (let n = 10; n <= 13; n++) {
    const part = w.job.waitForSegment(n);
    pass(4000 / 0.9);
    await w.put(n, 'by the first run'.padEnd(300));
    allLook();
    await part;
  }
  near(meter(w.job).behind(1.1), 2.42, 'behind');
  const presets = () => w.starts().map((m) => option(m, '-preset'));
  return { ...w, runs, presets };
}

test('on a worker: the next run starts at once, a late part of the one before is refused, and the setting stays when this server takes over', async () => {
  const w = await slowWorker('Slow shed');
  const late = w.upload(14);
  const answer = w.answer(late);
  late.write('by the ');
  await until('it to arrive', () => !!(w.job as unknown as { proc: { arriving: number[] } }).proc.arriving.length);
  asksFor(w.job, 14);
  assert.deepEqual([w.first(), w.presets(), w.killed()], [[10, 14], ['veryfast', 'superfast'], 1]);
  late.end('first run'.padEnd(300));
  await answer;
  assert.equal(w.job.segmentExists(14), false);
  assert.equal(said(w.job, /seg14\.ts of run .* thrown away: the film is converted in another way now/).length, 1);
  await w.put(14, 'by the second run'.padEnd(300));
  assert.match(fs.readFileSync(await w.job.waitForSegment(14), 'utf8'), /^by the second run/);
  // That worker goes away.
  asksFor(w.job, 15);
  w.say('Conversion failed!\n');
  w.exit(1);
  await until('this server', () => w.runs.length === 1);
  assert.deepEqual(from(w.runs), [[15, 'superfast']]);
});

test('a worker\'s entry with a speed of its own: nothing to make faster', async () => {
  const w = await slowWorker('Quick shed', 'speed');
  asksFor(w.job, 14);
  pass(1000);
  assert.deepEqual([w.presets(), said(w.job, STEP)], [['superfast'], []]);
});

/* -------------------------------- fMP4, and the notes ------------------------------- */

const fmp4 = (preset: string) => ({ ...FMP4, preset });

test('fMP4: from veryfast it goes on with the faster setting; from a slower one the next film does, said once', async () => {
  const quick = await aboutToStep(false, fmp4('veryfast'));
  asksFor(quick.job, 4);
  await settled(quick.job);
  assert.deepEqual([quick.job.segmentType, from(quick.runs)], ['fmp4', [[0, 'veryfast'], [4, 'superfast']]]);
  quick.job.stop();
  const { job, runs } = await aboutToStep(false, fmp4('medium'));
  await plays(job, runs, 4, 9, 0.7);
  assert.deepEqual([from(runs), job.info!.notes], [[[0, 'medium']], undefined]);
  assert.deepEqual((job as unknown as { film: { learned: unknown } }).film.learned, { faster: true, height: null });
  const lines = said(job, /faster setting/);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /: faster setting from the next film on \(0\.90x, 2\.4 s behind\): this one can't change/);
});

test('the note stands beside the one about a full disk, and stays when that one goes', async () => {
  const { job, runs } = await aboutToStep(false);
  asksFor(job, 4);
  await settled(job);
  assert.equal(runs.length, 2);
  freeSpace.bytes = () => 0;
  runs[1].stderr.emit('data', Buffer.from('No space left on device\n'));
  allLook();
  assert.deepEqual(job.info!.notes, [NOTE, filmNotes.diskFull]);
  freeSpace.bytes = () => 1e12;
  allLook();
  assert.deepEqual(job.info!.notes, [NOTE]);
});

test('the settings of the moment don\'t matter: the film\'s own speed setting does', async () => {
  assert.equal(getSettings().transcoding.preset, 'veryfast');
  const settings = { ...getSettings().transcoding, preset: 'superfast' as const };
  const { job, runs } = await aboutToStep(false, { settings });
  asksFor(job, 4);
  pass(1000);
  assert.deepEqual([from(runs), said(job, STEP)], [[[0, 'superfast']], []]);
});

/* ------------------------------ a smaller picture ------------------------------ */

/** A 1080p film whose picture keeps its size, as long as it can, in a player that can take a smaller one at any time. */
const BIG = { maxHeight: null, bitrate: 8000 } as const;
const TO_720 = 'Picture lowered to 720p: this server could not convert 1080p as fast as it plays';
const TO_480 = 'Picture lowered to 480p: this server could not convert 720p as fast as it plays';
const SLOW_READING = 'Reading the file is slower than playback: check the disk or network share';
const TOO_MUCH = '4K HDR is too much for this server\'s processor: turn on hardware conversion';
const midFilm = (hand: Hand, o: Partial<TranscodeOptions> = {}): Job => filmJob({ film: { ...filmOf(hand), midFilm: true }, ...BIG, ...o });
/** With nothing faster left from the start. */
const QUICKEST = { preset: 'superfast' } as const;
const sizes = (runs: Converter[]) => runs.map((r) => [r.from, r.preset, r.height]);
const state = (job: Job) => (job as unknown as { film: { learned: { faster: boolean; height: number | null } } }).film;
/**
 * The latest run makes parts at this speed until another one begins, or `most` of them; answers the next part. The player
 * asks for each once it has loaded the one before, which takes `loadMs`.
 */
async function playsOn(job: Job, runs: Converter[], first: number, speed: number, most = 40, loadMs = 0) {
  const before = runs.length;
  let n = first;
  for (; n < first + most; n++) {
    let part: Promise<string> | undefined;
    const asks = () => {
      part = job.waitForSegment(n);
      part.catch(() => {});
    };
    const run = runs.at(-1)!;
    const ms = (1000 * run.seconds) / speed;
    for (let gone = 0; gone < ms && runs.length === before; gone += 500) {
      if (!part && gone >= (n && loadMs)) asks();
      pass(Math.min(500, ms - gone));
      await sleep(1);
    }
    if (!part) asks();
    await settled(job);
    if (runs.length > before) return n;
    run.part(job, n);
    allLook();
    await part;
  }
  return n;
}
/** The disk in these tests: how fast it is, and how often it was asked. */
function sharedDisk() {
  const it = { mbps: 1000, asked: 0, open: 0, at: [] as number[], hang: null as Promise<void> | null };
  let time = 0;
  disk.now = () => time;
  disk.open = async () => {
    it.asked++;
    it.open++;
    return {
      stat: async () => ({ size: 7200 * 1024 ** 2 }),
      read: async (_into: Uint8Array, _offset: number, length: number, at: number) => {
        if (it.hang) await it.hang;
        it.at.push(at);
        time += (length / 1024 ** 2 / it.mbps) * 1000;
        return { bytesRead: length };
      },
      close: async () => void it.open--,
    };
  };
  return it;
}

test('still at 0.9x with the faster setting: the picture goes on in 720p, once, from a missing part on', async () => {
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short());
  job.start(0);
  await plays(job, runs, 0, 3, 0.9);
  asksFor(job, 4);
  await settled(job);
  const at = 4;
  assert.deepEqual(sizes(runs), [[0, 'veryfast', 0], [at, 'superfast', 0]]);
  assert.deepEqual([job.info!.height, job.info!.notes], [1080, [NOTE]]);
  const heights: unknown[] = [];
  job.onInfoChange = () => void heights.push([job.info!.height, job.info!.notes]);
  const next = await playsOn(job, runs, at, 0.9);
  assert.deepEqual(sizes(runs).slice(2), [[next, 'superfast', 720]]);
  // Five slow parts after the first, then 4 s in which nobody could make room, and the disk is asked.
  assert.ok(next - at >= 6 && next - at <= 8, `from part ${next}`);
  assert.deepEqual([files.asked, files.open], [1, 0]);
  // (The part that was almost done by then was made first.)
  assert.equal(files.at[0], ((next - 1) * 4 + 60) * 1024 ** 2, 'a minute past what was made');
  assert.deepEqual(job.info!.notes, [TO_720], 'the only note about the speed');
  assert.deepEqual(heights, [[1080, [TO_720]], [720, [TO_720]]]);
  assert.equal(said(job, SMALLER).length, 1);
  assert.match(said(job, SMALLER)[0], new RegExp(`Conversion ${job.id}: picture lowered to 720p from part ${next} on \\(0\\.90x over 16 s, 0\\.90x in all, \\d\\.\\d s behind\\)$`));
  assert.match(said(job, RUN).at(-1)!, new RegExp(`run from part ${next} \\(smaller\\)$`));
  // What was made before is still there, in the size it had.
  assert.match(fs.readFileSync(await job.waitForSegment(next - 1), 'utf8'), /superfast 0/);
  assert.match(fs.readFileSync(await job.waitForSegment(1), 'utf8'), /veryfast 0/);
  // And from now on it is fast enough: nothing makes the picture bigger again.
  await plays(job, runs, next, next + 60, 3);
  assert.match(fs.readFileSync(job.segmentPath(next + 60), 'utf8'), /superfast 720/);
  assert.deepEqual([runs.length, job.info!.height, job.info!.notes, files.asked], [3, 720, [TO_720], 1]);
});

for (const [what, into, expected] of [['almost done with a part: the player gets that first', 4000, 7], ['only just at it: at once', 1000, 6]] as const) {
  test(`the picture could be smaller when the converter is ${what}`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    let wake = () => {};
    files.hang = new Promise((resolve) => (wake = resolve));
    disk.ms = 60_000;
    const job = midFilm(short(), QUICKEST);
    job.start(0);
    // The disk is being asked meanwhile, and answers so far into part 6.
    await plays(job, runs, 0, 5, 0.8);
    assert.equal(files.asked, 1);
    asksFor(job, 6);
    pass(into);
    wake();
    await sleep(20);
    pass(500);
    if (expected === 7) {
      assert.deepEqual([runs.length, said(job, SMALLER)], [1, []]);
      runs[0].part(job, 6);
      allLook();
      assert.match(fs.readFileSync(await job.waitForSegment(6), 'utf8'), /superfast 0/);
      asksFor(job, 7);
    }
    await settled(job);
    assert.deepEqual(sizes(runs), [[0, 'superfast', 0], [expected, 'superfast', 720]]);
  });
}

for (const [seconds, speed, load] of [[4, 0.9, 2.5], [4, 0.6, 2.5], [10, 0.9, 2.5], [10, 0.7, 8.5]]) {
  test(`parts of ${seconds} s at ${speed}x that take ${load} s to reach the player, who asks for the next one only then: a smaller picture all the same`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    const job = midFilm(short(), { ...QUICKEST, segmentSeconds: seconds });
    job.start(0);
    const began = clock;
    const at = await playsOn(job, runs, 0, speed, 40, load * 1000);
    assert.deepEqual([sizes(runs), files.asked, job.info!.notes], [[[0, 'superfast', 0], [at, 'superfast', 720]], 1, [TO_720]]);
    // 16 s of film are measured, after the first part; then come the 4 s, the disk, and the part that is in work by then.
    const parts = Math.ceil(16 / seconds) + 4;
    assert.ok(at <= parts, `from part ${at}, not ${parts}`);
    assert.ok(clock - began <= (parts * seconds * 1000) / speed);
    // It was decided too late in a part to give that up: the player got it first, and nothing was made in vain.
    assert.match(fs.readFileSync(await job.waitForSegment(at - 1), 'utf8'), /superfast 0/);
  });
}

test('a player like that which can\'t change the size now: the next film learns of it', async () => {
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, film: filmOf(short()) });
  job.start(0);
  await playsOn(job, runs, 0, 0.9, 12, 2500);
  assert.deepEqual([runs.length, files.asked, state(job).learned.height], [1, 1, 720]);
});

for (const [what, comes] of [['another film could make room by then: it comes', true], ['the viewer has gone back by then: not yet', false]] as const) {
  test(`a smaller picture is due when the part in work is done, and ${what}`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    let wake = () => {};
    files.hang = new Promise((resolve) => (wake = resolve));
    disk.ms = 60_000;
    conversionTest.pause = 'signals';
    const job = midFilm(short(), QUICKEST);
    job.start(0);
    const hand = new Hand(20);
    const other = watched(hand);
    other.start(0);
    await makes(other, runs[1], 0, 0, 8);
    const part = async (n: number, ms: number) => {
      pass(ms);
      runs[0].part(job, n);
      allLook();
      await job.waitForSegment(n);
    };
    for (let n = 0; n <= 5; n++) {
      asksFor(job, n);
      await part(n, 5000);
    }
    asksFor(job, 6);
    pass(4000);
    wake();
    await sleep(20);
    pass(500);
    assert.deepEqual([files.asked, runs.length, runs[1].sent], [1, 2, []]);
    if (comes) hand.inHand = 60;
    else await job.waitForSegment(2);
    pass(500);
    runs[0].part(job, 6);
    allLook();
    await sleep(20);
    pass(500);
    assert.deepEqual([runs[1].sent, sizes(runs).slice(2)], comes ? [['SIGSTOP'], [[7, 'superfast', 720]]] : [[], []]);
  });
}

test('still too slow after that: once more, and then no more', async () => {
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  const a = await playsOn(job, runs, 0, 0.9);
  const b = await playsOn(job, runs, a, 0.8);
  assert.deepEqual([sizes(runs), job.info!.notes], [[[0, 'superfast', 0], [a, 'superfast', 720], [b, 'superfast', 480]], [TO_480]]);
  assert.equal(b - a, 6, 'five parts to measure, and the one in which the 4 s are over: all that begins again');
  await playsOn(job, runs, b, 0.7);
  assert.deepEqual([runs.length, job.info!.notes, said(job, SMALLER).length, files.asked], [3, [TO_480], 2, 1], 'the disk was found fast enough already');
});

test('the smaller picture is measured anew: how slow the taller one was doesn\'t count against it', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  const at = await playsOn(job, runs, 0, 0.5);
  // Fast enough on the whole, with one hard scene: for the film that was made at 0.5x before that it wouldn't be.
  assert.equal(await playsOn(job, runs, at, 1.3, 10), at + 10);
  assert.equal(await playsOn(job, runs, at + 10, 0.9, 6), at + 16);
  assert.deepEqual([runs.length, job.info!.height, job.info!.notes], [2, 720, [TO_720]]);
  assert.ok(await playsOn(job, runs, at + 16, 0.9) > at + 16);
  assert.deepEqual(sizes(runs).at(-1)!.slice(1), ['superfast', 480]);
});

test('it stays that small after a skip, a failed run and on another device', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short());
  onCard(job);
  job.start(0);
  const at = await playsOn(job, runs, 0, 0.9);
  assert.deepEqual(runs.map((r) => r.height), [0, 720], 'a graphics card has no faster setting');
  assert.deepEqual([job.info!.hwAccel, job.info!.height], ['nvenc', 720]);
  await plays(job, runs, at, at + 1, 2);
  asksFor(job, 300);
  await plays(job, runs, 300, 301, 2);
  runs.at(-1)!.stderr.emit('data', Buffer.from('No capable devices found\n'));
  runs.at(-1)!.end(1);
  asksFor(job, 302);
  await until('the processor', () => {
    pass(500);
    return job.info!.hwAccel === 'none';
  });
  runs.at(-1)!.stderr.emit('data', Buffer.from('Conversion failed!\n'));
  const tries = runs.length;
  runs.at(-1)!.end(1);
  await until('the next try', () => {
    pass(500);
    return runs.length > tries;
  });
  assert.match(said(job, RUN).at(-1)!, /\(retry\)$/);
  assert.deepEqual([job.info!.height, new Set(runs.slice(1).map((r) => r.height)), job.info!.notes], [720, new Set([720]), [TO_720]]);
});

test('in the same state it says and asks everything once, however often it looks', async () => {
  const runs = standIns();
  const files = sharedDisk();
  let wake = () => {};
  files.hang = new Promise((resolve) => (wake = resolve));
  disk.ms = 60_000;
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  await plays(job, runs, 0, 6, 0.9);
  asksFor(job, 7);
  const looks = async () => {
    for (let i = 0; i < 100; i++) {
      job.tick();
      if (i % 10 === 0) await sleep(1);
    }
  };
  pass(4500);
  await looks();
  assert.deepEqual([files.asked, runs.length, said(job, SMALLER)], [1, 1, []], 'while the disk is being asked');
  wake();
  await sleep(20);
  await looks();
  assert.deepEqual([files.asked, runs.length, said(job, SMALLER)], [1, 1, []], 'and until the part in work is done');
  runs[0].part(job, 7);
  asksFor(job, 8);
  await looks();
  await settled(job);
  await looks();
  assert.deepEqual([files.asked, runs.length, said(job, SMALLER).length], [1, 2, 1]);
});

test('a film that is read too slowly: said once, no smaller picture, and asked again after five minutes', async () => {
  const runs = standIns();
  const files = sharedDisk();
  files.mbps = 1.5;
  const job = midFilm(short(), QUICKEST);
  let told = 0;
  job.onInfoChange = () => void told++;
  job.start(0);
  const line = /reading the file is/;
  let n = await playsOn(job, runs, 0, 0.9, 20);
  assert.deepEqual([runs.length, job.info!.notes, told, files.asked, files.open], [1, [SLOW_READING], 1, 1, 0]);
  assert.equal(said(job, line).length, 1);
  assert.match(said(job, line)[0], /reading the file is slower than playback \(0\.90x over 16 s, 0\.90x in all, \d\.\d s behind\)$/);
  n = await playsOn(job, runs, n, 0.9, 70);
  assert.deepEqual([runs.length, job.info!.notes, told, files.asked], [1, [SLOW_READING], 1, 2], 'as slow as before');
  files.mbps = 100;
  n = await playsOn(job, runs, n, 0.9, 45);
  assert.deepEqual([runs.length, files.asked], [1, 2], 'not five minutes yet');
  n = await playsOn(job, runs, n, 0.9, 20);
  assert.deepEqual([sizes(runs).slice(1), files.asked, job.info!.notes], [[[n, 'superfast', 720]], 3, [TO_720]], 'the share is fast again');
  assert.equal(said(job, line).length, 1);
});

test('a share that doesn\'t answer holds nothing up; a stopped film leaves nothing open and hears no more of it', async () => {
  const runs = standIns();
  const files = sharedDisk();
  let wake = () => {};
  files.hang = new Promise((resolve) => (wake = resolve));
  const job = midFilm(short(), { ...QUICKEST, input: path.resolve('/dead/share/film.mkv') });
  job.start(0);
  await playsOn(job, runs, 0, 0.9, 9);
  assert.deepEqual([files.asked, files.open, runs.length], [1, 1, 1]);
  asksFor(job, 9);
  job.stop();
  const { notes } = job.info!;
  wake();
  await until('the file to be closed', () => files.open === 0);
  await sleep(20);
  pass(1000);
  assert.deepEqual([runs.length, job.info!.notes, files.at.length, said(job, SMALLER)], [1, notes, 1, []]);
});

test('stopped while a slow disk is asked again, which is fast by now: the note stays as it is', async () => {
  const runs = standIns();
  const files = sharedDisk();
  files.mbps = 1.5;
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  const n = await playsOn(job, runs, 0, 0.9, 12);
  assert.deepEqual(job.info!.notes, [SLOW_READING]);
  files.mbps = 100;
  disk.ms = 60_000;
  // It has read enough to say so, and then hangs.
  let wake = () => {};
  const hang = new Promise<void>((resolve) => (wake = resolve));
  const { open } = disk;
  disk.open = async (file) => {
    const { read, ...rest } = await open(file);
    let pieces = 0;
    return { ...rest, read: async (...what) => {
      if (pieces++) await hang;
      return read(...what);
    } };
  };
  await playsOn(job, runs, n, 0.9, 70);
  assert.deepEqual([files.asked, runs.length], [2, 1]);
  let told = 0;
  job.onInfoChange = () => void told++;
  job.stop();
  wake();
  await until('the file to be closed', () => files.open === 0);
  assert.deepEqual([job.info!.notes, told], [[SLOW_READING], 0]);
});

test('a film from an address has no disk to ask', async () => {
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, input: 'http://127.0.0.1:9/film.mkv' });
  job.start(0);
  const at = await playsOn(job, runs, 0, 0.9);
  assert.deepEqual([files.asked, sizes(runs).slice(1)], [0, [[at, 'superfast', 720]]]);
});

for (const [what, o] of [
  ['the player can\'t take another size now', { film: filmOf(short()) }],
  ['its parts are fMP4', FMP4],
  ['it is one of several qualities', { adaptive: true }],
] as [string, Partial<TranscodeOptions>][]) {
  test(`${what}: only the next film gets a smaller picture, said once`, async () => {
    const runs = standIns();
    sharedDisk();
    const job = midFilm(short(), { ...QUICKEST, ...o });
    job.start(0);
    await playsOn(job, runs, 0, 0.8, 30);
    assert.deepEqual([runs.length, job.info!.height, job.info!.notes, state(job).learned], [1, 1080, undefined, { faster: false, height: 720 }]);
    const lines = said(job, /smaller picture/);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /: smaller picture \(720p\) from the next film on \(0\.80x over 16 s, 0\.80x in all, \d\.\d s behind\)/);
    assert.match(lines[0], o.adaptive ? /: this player chooses the size itself$/ : /: not in the middle of this one$/);
  });

  test(`${what}, and its file was read too slowly for a while: that note goes, and the one before it is back`, async () => {
    for (const [preset, usual] of [['superfast', []], ['veryfast', [NOTE]]] as [string, string[]][]) {
      const runs = standIns();
      const files = sharedDisk();
      files.mbps = 1.5;
      const job = midFilm(short(), { ...o, preset });
      job.start(0);
      let n = 0;
      if (usual.length) n = await playsOn(job, runs, n, 0.9);
      n = await playsOn(job, runs, n, 0.9, 12);
      assert.deepEqual([job.info!.notes, files.asked], [[SLOW_READING], 1]);
      files.mbps = 100;
      let told = 0;
      job.onInfoChange = () => void told++;
      n = await playsOn(job, runs, n, 0.9, 70);
      assert.deepEqual([files.asked, state(job).learned.height, job.info!.notes, told], [2, 720, usual, 1], preset);
      job.stop();
    }
  });
}

test('in Auto each quality is one of several', () => {
  const runs = standIns();
  const m = createRenditionManager(`film-${process.pid}-auto-${++viewers}`, { ...FILM, film: filmOf(short()) }, LADDER, 0, 0, { otherEncoders: () => 0 });
  cleanup.push(() => m.stop());
  assert.deepEqual([(m.activeJob as Job).opts.adaptive, runs.length], [true, 1]);
});

for (const [what, hand, o] of [
  ['a player that has never reported where it is', new Hand(null, false), {}],
  ['the player has enough in hand', new Hand(12), {}],
  ['nobody\'s film', short(), { film: undefined }],
  ['it is small enough', short(), { maxHeight: 360 }],
] as [string, Hand, Partial<TranscodeOptions>][]) {
  test(`slow with the faster setting, but ${what}: no smaller picture, and the disk is let be`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    const job = midFilm(hand, { ...QUICKEST, ...o });
    job.start(0);
    await playsOn(job, runs, 0, 0.8, 12);
    assert.deepEqual([runs.length, files.asked, job.info!.notes, state(job).learned.height], [1, 0, undefined, null]);
  });
}

test('with no-keep-up neither', async () => {
  conversionTest.keepUp = false;
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  await playsOn(job, runs, 0, 0.8, 12);
  assert.deepEqual([runs.length, files.asked, job.info!.notes], [1, 0, undefined]);
});

test('on a worker neither, and nothing is held against it', async () => {
  const w = await slowWorker('Small shed', 'speed', { ...BIG, midFilm: true });
  const files = sharedDisk();
  for (let n = 14; n <= 24; n++) {
    const part = w.job.waitForSegment(n);
    pass(4000 / 0.8);
    await w.put(n, 'by the first run'.padEnd(300));
    allLook();
    await part;
  }
  assert.ok(meter(w.job).behind(1) > 5);
  assert.deepEqual([w.first(), files.asked, w.job.info!.notes, state(w.job).learned], [[10], 0, undefined, { faster: false, height: null }]);
});

test('another film can still make room: that comes first, and nobody must have been able to for 4 s before the picture gets smaller', async () => {
  const runs = standIns();
  sharedDisk();
  conversionTest.pause = 'signals';
  const hand = new Hand(20);
  const other = watched(hand);
  other.start(0);
  await makes(other, runs[0], 0, 0, 8);
  /** When the other one was held, and let go. */
  const at: Record<string, number> = {};
  const kill = runs[0].kill.bind(runs[0]);
  runs[0].kill = (signal) => {
    at[signal] ??= clock;
    return kill(signal);
  };
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  await plays(job, runs, 0, 3, 0.8);
  assert.deepEqual(runs[0].sent, [], 'it has too little in hand itself');
  hand.inHand = 60;
  await playsOn(job, runs, 4, 0.8);
  assert.deepEqual(sizes(runs).slice(1).map(([, , height]) => height), [0, 720]);
  // Of each minute others give 20 s.
  const stood = at.SIGCONT - at.SIGSTOP;
  assert.ok(stood >= 20_000 && stood < 22_000, `it stood still for ${stood} ms`);
  const after = clock - at.SIGCONT;
  assert.ok(after >= 4000 && after < 6000, `${after} ms after that`);
});

test('the same when the other film only stands still while the player loads a part: that is room too', async () => {
  const runs = standIns();
  const files = sharedDisk();
  conversionTest.pause = 'keys';
  const hand = new Hand(20);
  const other = watched(hand);
  other.start(0);
  await makes(other, runs[0], 0, 0, 8);
  // It has been let go for 2 s when it is held again, and reads the key when the next part is finished.
  runs[0].readsAfterMs = 750;
  let heldAt = Infinity;
  const { write } = runs[0].stdin;
  runs[0].stdin.write = (key) => {
    heldAt = Math.min(heldAt, clock);
    return write(key);
  };
  let testedAt = 0;
  const { open } = disk;
  disk.open = (file) => {
    testedAt = clock;
    return open(file);
  };
  const job = midFilm(short(), QUICKEST);
  job.start(0);
  await plays(job, runs, 0, 3, 0.9);
  hand.inHand = 60;
  await playsOn(job, runs, 4, 0.9, 40, 2500);
  assert.deepEqual([sizes(runs).slice(1).map(([, , height]) => height), files.asked], [[0, 720], 1]);
  // Given bit by bit the 20 s of a minute never run out for long. So after a minute that has been tried.
  const after = testedAt - heldAt;
  assert.ok(after > 55_000 && after < 70_000, `${after} ms after the first time`);
});

for (const [what, last, asked] of [['seems to have enough for a moment: the 4 s go on', 6, 1], ['has enough for more than 30 s: they begin again', 11, 0]] as const) {
  test(`nobody could make room, then the player ${what}`, async () => {
    const runs = standIns();
    const files = sharedDisk();
    const hand = short();
    const job = midFilm(hand, QUICKEST);
    job.start(0);
    await plays(job, runs, 0, 4, 0.8);
    assert.equal(files.asked, 0, 'only now it is known to be too slow');
    pass(500);
    hand.inHand = 20;
    await makes(job, runs[0], 5, last, 0.8);
    hand.inHand = 5;
    asksFor(job, last + 1);
    pass(3500);
    assert.equal(files.asked, asked);
    pass(1000);
    assert.equal(files.asked, 1);
  });
}

test('4K HDR on the processor that is still too slow after two steps: that is said, once', async () => {
  const runs = standIns();
  const files = sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, bitrate: 30_000, sourceHeight: 2160, sourceWidth: 3840, hdr: true, toneMap: true });
  job.start(0);
  assert.ok(job.info!.toneMap);
  const a = await playsOn(job, runs, 0, 0.5);
  assert.deepEqual(job.info!.notes, ['Picture lowered to 1440p: this server could not convert 4K as fast as it plays']);
  const b = await playsOn(job, runs, a, 0.5);
  assert.deepEqual([runs.map((r) => r.height), job.info!.notes], [[0, 1440, 960], ['Picture lowered to 720p: this server could not convert 1440p as fast as it plays']]);
  await playsOn(job, runs, b, 0.5, 20);
  assert.deepEqual([runs.length, job.info!.notes, files.asked], [3, [TOO_MUCH], 1]);
  assert.equal(said(job, /4K HDR is too much/).length, 1);
});

test('a wide film: the note names both sizes by the width, as the dashboard does', async () => {
  const runs = standIns();
  sharedDisk();
  const job = midFilm(short(), { ...QUICKEST, sourceWidth: 1920, sourceHeight: 800 });
  job.start(0);
  await playsOn(job, runs, 0, 0.8);
  assert.deepEqual([runs.map((r) => r.height), job.info!.height, job.info!.notes], [[0, 534], 534, [TO_720]]);
});

test('the numbers in the note are those of the dashboard, and never the same twice', () => {
  const { smaller, slowReading, tooMuch } = filmNotes;
  const hd = { width: 1920, height: 1080 };
  assert.deepEqual([smaller(1080, 720, hd), smaller(720, 480, hd), slowReading, tooMuch], [TO_720, TO_480, SLOW_READING, TOO_MUCH]);
  // Of a source whose width isn't known. (With one: session-details.test.ts.)
  const numbers = (from: number) => smaller(from, smallerHeight(from)!, { width: null, height: from }).match(/\d\w+/g);
  assert.deepEqual([2160, 1080, 800, 576, 4320].map(numbers), [['1440p', '4K'], ['720p', '1080p'], ['480p', '720p'], ['384p', '576p'], ['2880p', '4320p']]);
});
