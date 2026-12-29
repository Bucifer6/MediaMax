// Film jobs whose converter is a stand-in: it makes a part when the test says so, by a clock that the test moves. For the tests of
// keeping up with the film (keep-up-job, keep-up-auto, keep-up-memory) and of a device's speed (device-speed-films). Also the converters of a computer that helps. The jobs themselves: film-jobs.ts.
import { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type { HwMethodResult } from '@mediamax/shared';
import type { DelayMeter, KeepUpView } from '../src/services/keepUp.ts';
import { conversionTest } from '../src/services/pauseControl.ts';
import { disk } from '../src/services/readTest.ts';
import type { FilmFor } from '../src/services/room.ts';
import { TranscodeJob, converterSpawn, filmTiming, type TranscodeOptions } from '../src/services/transcoder.ts';
import { setUse } from '../src/services/workers/helpers.ts';
import * as reg from '../src/services/workers/registry.ts';
import { report } from './computers.ts';
import { option, sleep, until } from './film-fake.ts';
import { filmJob, listOf, workerJob, type Job } from './film-jobs.ts';

/**
 * The film's clock, moved by the test. (It goes on from one test to the next: room.ts remembers the last minute.) And how far the
 * clock on the wall has jumped.
 */
export const time = { clock: 1e7, jumped: 0 };
/** What converters have yet to say by it. */
const answers: { at: number; answer: () => void }[] = [];
const wall = Date.now;
Date.now = () => wall() + time.jumped;
const usualDisk = { ...disk };
afterEach(() => {
  Object.assign(disk, usualDisk);
  conversionTest.pause = null;
  conversionTest.keepUp = true;
  time.clock += 120_000;
});

/** The height that a converter with these arguments scales its picture to, in one filter or another. 0: it keeps the source's. */
const heightOf = (args: string[]) => Number(args.join(' ').match(/scale\w*=(?:w=)?-2:(?:h=)?(\d+)/)?.[1] ?? 0);

export class Converter extends EventEmitter {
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
      if (key === 'p' && this.readsAfterMs) answers.push({ at: time.clock + this.readsAfterMs, answer });
      else if (key === 'p') setImmediate(answer);
      return true;
    },
  });
  get from() { return Number(option(this, '-start_number')); }
  get preset() { return option(this, '-preset'); }
  get height() { return heightOf(this.args); }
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
  /** A part is finished: it gets its name, then the list has it. (For fMP4 the first one comes with the run's header.) */
  part(job: Job, n: number) {
    if (option(this, '-hls_segment_type') === 'fmp4' && !Object.keys(this.made).length) fs.writeFileSync(path.join(job.dir, option(this, '-hls_fmp4_init_filename')!), 'header '.padEnd(200, '.'));
    fs.writeFileSync(job.segmentPath(n), `part ${n} with ${this.preset} ${this.height} `.padEnd(400, '.'));
    this.made[n] = this.seconds;
    fs.writeFileSync(this.args.at(-1)!, listOf(this.made));
  }
}
/** Until the end of the test local converters are stand-ins, and time passes only when the test says so. */
export function standIns() {
  filmTiming.now = () => time.clock;
  const runs: Converter[] = [];
  converterSpawn.run = (_file, args) => {
    runs.push(new Converter(args));
    return runs.at(-1) as unknown as ChildProcess;
  };
  return runs;
}
/** A computer that may help, with these devices. What its converters do, and what their runs wait for, is for the test to say as well. */
export async function helping(name: string, methods: HwMethodResult[]) {
  const { job: _none, ...w } = await workerJob(name, {}, { runs: [] });
  const { id } = w.worker;
  reg.saveReport(id, reg.normaliseReport(report(methods))!);
  setUse(id, 'auto');
  /** The film's latest run there, counted from 1. */
  const runOf = (job: Job) => w.starts().findLastIndex((m) => m.jobId.startsWith(`${job.id}.`)) + 1;
  /** The parts that each run has sent, with their lengths. */
  const made: Record<number, Record<number, number>> = {};
  return {
    ...w, id, name, methods,
    says: (job: Job, waitsFor: 'network' | 'converter') => reg.onWorkerMessage(id, { type: 'job.alive', jobId: w.starts()[runOf(job) - 1].jobId, waitsFor }),
    /** The film's runs there: where each began, with which setting, and the height of its picture (as `sizes`). */
    sizes: (job: Job) => w.starts().filter((m) => m.jobId.startsWith(`${job.id}.`)).map((m) => [Number(option(m, '-start_number')), option(m, '-preset'), heightOf(m.args)]),
    /** A part of the film is finished there, and has arrived; and then the run's list, which has it. */
    part: async (job: Job, n: number) => {
      const run = runOf(job);
      await w.put(n, `part ${n} from ${name}`.padEnd(300, '.'), run);
      (made[run] ??= {})[n] = job.segmentSeconds;
      await w.put('list', listOf(made[run]), run);
    },
  };
}
export type Computer = Awaited<ReturnType<typeof helping>>;
/** What a player says about itself. `inHand`: how many seconds of film it has left. */
export class Hand {
  startedAt = time.clock;
  constructor(public inHand: number | null, public reports = true) {}
  value() { return this.inHand === null ? null : this.inHand * 1000; }
  before() { return this.value(); }
  nothingSent = false;
  next() { return null; }
}
let viewers = 0;
export const filmOf = (hand: Hand) => ({ viewer: `slow-${++viewers}`, handCounts: true, midFilm: false, hand }) as unknown as FilmFor;
export const watched = (hand: Hand, o: Partial<TranscodeOptions> = {}): Job => filmJob({ film: filmOf(hand), ...o });
export const short = () => new Hand(5);
export const allLook = () => (TranscodeJob as unknown as { stepFilms(): void }).stepFilms();
/** Time passes: every film looks at its run each half second, as with the timer that they share. */
export function pass(ms: number, every = 500) {
  for (let left = ms; left > 0; left -= every) {
    time.clock += Math.min(every, left);
    while (answers.length && answers[0].at <= time.clock) answers.shift()!.answer();
    allLook();
  }
}
export const from = (runs: Converter[]) => runs.map((r) => [r.from, r.preset]);
/** The latest run makes these parts at so many times the film's speed. The player asks for each before it is begun, and gets it. */
export async function plays(job: Job, runs: Converter[], first: number, last: number, speed: number) {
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
export async function makes(job: Job, run: Converter, first: number, last: number, speed: number) {
  for (let n = first; n <= last; n++) {
    pass((1000 * run.seconds) / speed);
    run.part(job, n);
    allLook();
    await job.waitForSegment(n);
  }
}
/** Until a converter that has been ended is gone. */
export const settled = (job: Job) => until('the next run', () => !job.exited, 3000);
/** Ask for a part that isn't there; it is let be when the test ends. */
export const asksFor = (job: Job, n: number) => void job.waitForSegment(n).catch(() => {});
export const meter = (job: Job) => (job as unknown as { film: { speed: DelayMeter } }).film.speed;
/** The one that also counts the time in which the line to a worker holds things up. */
export const meterOfAll = (job: Job) => (job as unknown as { film: { all: DelayMeter } }).film.all;
/** The one that shows whether it has plenty to spare. */
export const spare = (job: Job) => (job as unknown as { film: { spare: DelayMeter } }).film.spare;
export const near = (a: number | null, b: number, what: string) => assert.ok(a !== null && Math.abs(a - b) < 0.01, `${what}: ${a}, not ${b}`);

/** A 1080p film whose picture keeps its size, as long as it can, in a player that can take a smaller one at any time. */
export const BIG = { maxHeight: null, bitrate: 8000 } as const;
export const midFilm = (hand: Hand, o: Partial<TranscodeOptions> = {}): Job => filmJob({ film: { ...filmOf(hand), midFilm: true }, ...BIG, ...o });
/** With nothing faster left from the start. */
export const QUICKEST = { preset: 'superfast' } as const;
export const sizes = (runs: Converter[]) => runs.map((r) => [r.from, r.preset, r.height]);
/** `learned`: what the film has passed on to the next ones on the device that has it now. */
export const state = (job: Job) => {
  const its = job as unknown as { film: object; learnedHere(film: object): KeepUpView['learned'] };
  return { learned: its.learnedHere(its.film) };
};
/**
 * The latest run makes parts at this speed until another one begins, or `most` of them; answers the next part. The player
 * asks for each once it has loaded the one before, which takes `loadMs`.
 */
export async function playsOn(job: Job, runs: Converter[], first: number, speed: number, most = 40, loadMs = 0) {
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
/** Whoever has the film has finished this part of it: this server, or one of these computers. */
export async function finishes(job: Job, runs: Converter[], pcs: Computer[], n: number) {
  const pc = pcs.find(({ id }) => id === job.entry.workerId);
  if (pc) await pc.part(job, n);
  else runs.findLast((r) => path.resolve(r.args.at(-1)!).startsWith(job.dir))!.part(job, n);
  allLook();
}
/**
 * The film gets on at this speed until it goes on elsewhere or, at another computer, another run begins; or for `most` parts. Its player asks for
 * each part before that is begun. A run on another computer says that it waits for this. Answers the next part.
 */
export async function getsOn(job: Job, runs: Converter[], pcs: Computer[], first: number, speed: number, { most = 40, waitsFor = 'converter' }: { most?: number; waitsFor?: 'network' | 'converter' } = {}) {
  const at = job.entry;
  await settled(job);
  const pc = pcs.find(({ id }) => id === at.workerId);
  pc?.says(job, waitsFor);
  const run = pc?.sizes(job).length;
  const goesOn = () => job.entry === at && pc?.sizes(job).length === run;
  for (let n = first; n < first + most; n++) {
    asksFor(job, n);
    for (let gone = 0; gone < 4000 / speed && goesOn(); gone += 500) {
      pass(Math.min(500, 4000 / speed - gone));
      await sleep(1);
    }
    if (!goesOn()) return n;
    await finishes(job, runs, pcs, n);
    if (!goesOn()) return n + 1;
  }
  return first + most;
}
/** The disk in these tests: how fast it is, and how often it was asked. */
export function sharedDisk() {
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
/** Films that are converted side by side: each makes its next `parts` parts at this speed, and its player gets them. */
export async function sideBySide(films: { job: Job; run: Converter; next: number }[], parts: number, speed: number, asks = true) {
  for (let i = 0; i < parts; i++) {
    pass(4000 / speed);
    for (const f of films) f.run.part(f.job, f.next);
    allLook();
    for (const f of films) {
      if (asks) await f.job.waitForSegment(f.next);
      f.next++;
    }
  }
}
/** A film at work, that began with these options. */
export function atWork(runs: Converter[], o: Partial<TranscodeOptions>) {
  const job = watched(new Hand(20), { maxHeight: null, bitrate: 8000, ...o });
  job.start(0);
  return { job, run: runs.at(-1)!, next: 0 };
}
/** Whoever watches such a film: `begun` is how much of the part in work is made, `asked` the next part to ask for, `at` where the viewer is (s). */
export const viewer = (runs: Converter[], o: Partial<TranscodeOptions>) => ({ ...atWork(runs, o), begun: 0, asked: 0, at: 0 });
export type Viewer = ReturnType<typeof viewer>;
/**
 * They watch for half a second. Their players keep a minute of film in hand, so each converter is paused when it is far enough ahead of its
 * player, and goes on when it is needed. `speed`: of a film, with so many at work.
 */
export async function watchOn(viewers: Viewer[], speed: (v: Viewer, working: number) => number) {
  const working = viewers.filter(({ run }) => run.sent.at(-1) !== 'SIGSTOP');
  for (const v of working) {
    v.begun += speed(v, working.length) / 2;
    for (; v.begun >= 4; v.begun -= 4) v.run.part(v.job, v.next++);
  }
  pass(500);
  for (const v of viewers) {
    if (v.at < v.next * 4) v.at += 0.5;
    if (v.asked <= v.next && v.asked * 4 < v.at + 60) asksFor(v.job, v.asked++);
  }
  await sleep(0);
}
