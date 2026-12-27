// A film's conversion as a job: skips, runs that end at finished parts and carry on after them, a fallback in between,
// qualities the player has left. The converter is a fake one (fake-converter.mjs) that makes a part in 0.1 s.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HlsRendition } from '@mediamax/shared';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { Line } from './film-fake.ts';

const { config } = await import('../src/config.ts');
const { TranscodeJob, buildArgs, converterSpawn, ffmpegAvailable } = await import('../src/services/transcoder.ts');
const { RenditionManager, createRenditionManager } = await import('../src/services/abr.ts');
const { jobLoad, softwareTarget, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const reg = await import('../src/services/workers/registry.ts');
const { FAKE, REMOVE, begins, fakeConverter, option, sleep, twice, until } = await import('./film-fake.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-job-'));
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0).reverse()) f();
});
after(() => fs.rmSync(tmp, REMOVE));

const FILM: TranscodeOptions = {
  input: path.resolve('/films/film.mkv'), startSec: 0, durationSec: 7200, mode: 'transcode', audioIndex: null, audioCopy: false, videoCopy: false,
  bitrate: 4000, maxHeight: 720, sourceHeight: 1080, sourceCodec: 'h264', hdr: false, hasVideo: true,
};

/** The plan of sound that is copied as it is, or (`bsf`) through a filter. */
const copied = (sourceCodec: string, bsf: string | null = null) => ({
  delivery: bsf ? 'dts-core' : 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec, copyOk: true,
}) as unknown as TranscodeOptions['audioPlan'];

let jobs = 0;
function filmJob(o: Partial<TranscodeOptions> = {}) {
  const job = new TranscodeJob(`film-${process.pid}-${++jobs}`, { ...FILM, ...o });
  cleanup.push(() => job.stop());
  return job;
}

/** Ask for a part as a player does; answers how long it took. */
async function ask(job: { waitForSegment(n: number, ms?: number): Promise<string> }, n: number): Promise<number> {
  const t = Date.now();
  const file = await job.waitForSegment(n, 15_000);
  assert.ok(fs.statSync(file).size > 0, `part ${n} has something in it`);
  return Date.now() - t;
}
const onDisk = (job: InstanceType<typeof TranscodeJob>, from: number, to: number) => {
  for (let n = from; n <= to; n++) if (!fs.existsSync(job.segmentPath(n))) return false;
  return true;
};
/** What a job counts as: at work, and on the processor of this server. */
const counted = (job: { busy: boolean }) => [job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)];
/** Runs a module in a server process of its own and answers what it printed. (Without this one's data folder it gets its own: setup.ts.) */
function inOwnProcess(code: string, env: Record<string, string>): string {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--import', './test/setup.ts', '--input-type=module', '-e', code],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 60_000, env: { ...process.env, MEDIAMAX_DATA: undefined, KINORA_DATA: undefined, ...env } });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

/* ------------------------------- skipping -------------------------------- */

test('skip far ahead, back to a part never made, on past the finished stretch: no long wait, no part made twice', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  const waits: Record<number, number> = {};
  job.start(0);
  for (let n = 0; n <= 10; n++) waits[n] = await ask(job, n);
  waits[100] = await ask(job, 100);
  await until('parts 100 to 139', () => onDisk(job, 100, 139));
  waits[90] = await ask(job, 90);
  await until('parts 90 to 99', () => onDisk(job, 90, 99));
  let next = 100;
  while (onDisk(job, next, next)) next++;
  assert.ok(next >= 140, `the finished stretch goes on to ${next - 1}`);
  waits[next] = await ask(job, next);
  assert.deepEqual(Object.entries(waits).filter(([, ms]) => ms > 2000), [], 'waits over 2 s');
  assert.deepEqual(twice(fake.parts), [], 'parts made twice');
  assert.ok(fake.runs.length <= 4, `${fake.runs.length} runs, from ${fake.runs.map((r) => r.from)}`);
});

test('skip ahead, back into the finished part, and play on past its end', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  for (let n = 0; n <= 10; n++) await ask(job, n);
  await ask(job, 100);
  for (let n = 5; n <= 11; n++) assert.ok((await ask(job, n)) < 2000, `part ${n}`);
  assert.ok(fake.runs.length >= 2);
});

test('the run that carries on starts by itself, and ends at the next finished stretch', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(100);
  await until('parts 100 to 105', () => onDisk(job, 100, 105));
  await ask(job, 90);
  await until('the run before the stretch to end', () => fake.ends.length === 1);
  assert.equal(option(fake.runs[1], '-t'), '40.000', 'it was told where to stop');
  assert.equal(fake.ends[0].from, 90);
  // Nobody asks for a missing part: the player gets on inside the finished stretch.
  const made = Math.max(...fake.parts);
  await ask(job, 100);
  await until('the part after the stretch', () => onDisk(job, made + 1, made + 1), 3000);
  assert.deepEqual(fake.runs.map((r) => r.from).slice(0, 3), [100, 90, made + 1]);
  assert.deepEqual(twice(fake.parts), []);
});

test('skipping again and again: at most one start in half a second, and the last place is served', async () => {
  fakeConverter();
  // Counted here: a converter that is ended at once has not written a word.
  const run = converterSpawn.run;
  const starts: { from: number; at: number }[] = [];
  converterSpawn.run = (file, args, o) => {
    starts.push({ from: Number(args[args.indexOf('-start_number') + 1]), at: performance.now() });
    return run(file, args, o);
  };
  const job = filmJob();
  job.start(0);
  await ask(job, 0);
  let last: Promise<number> = Promise.resolve(0);
  for (let skip = 1; skip <= 12; skip++) {
    last = ask(job, skip * 100);
    // The places it has left are not served any more: they are answered when the film is stopped.
    last.catch(() => {});
    if (skip < 12) await sleep(100);
  }
  assert.ok((await last) < 2000, 'the last place');
  const skips = starts.slice(1);
  assert.equal(skips.at(-1)!.from, 1200);
  assert.ok(skips.length >= 2, 'it did not wait for the end of the skipping');
  const apart = skips.slice(1).map((s, i) => Math.round(s.at - skips[i].at));
  // (Measured where the converter is started, a moment after the job has looked at the clock.)
  assert.ok(apart.every((ms) => ms >= 450), `starts from ${skips.map((s) => s.from)}, ${apart} ms apart`);
});

test('a skip right after another one: its run starts as soon as half a second is over, not at the next look', async () => {
  fakeConverter();
  const run = converterSpawn.run;
  const starts: { from: number; at: number }[] = [];
  converterSpawn.run = (file, args, o) => {
    starts.push({ from: Number(args[args.indexOf('-start_number') + 1]), at: performance.now() });
    return run(file, args, o);
  };
  // All films are looked at together, every half second: these skip at different times before that.
  await Promise.all([0, 1, 2, 3, 4].map(async (i) => {
    await sleep(100 * i);
    const at = 100 * i;
    const job = filmJob();
    job.start(at);
    await ask(job, at);
    ask(job, at + 30).catch(() => {});
    await sleep(100);
    await ask(job, at + 60);
    const [one, two] = [30, 60].map((n) => starts.find((s) => s.from === at + n)!.at);
    assert.ok(two - one >= 450 && two - one < 800, `${Math.round(two - one)} ms`);
  }));
});

test('several parts asked for at once that arrive in any order: the run that is about to make the first of them is left alone', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 500, FAKE_PART_MS: 300 }));
  const orders = [[0, 5, 1, 2, 3, 4], [0, 4, 1, 2, 3], [1, 0, 5, 4, 2, 3], [3, 5, 2, 4, 1, 0], [2, 0, 4, 1, 3]];
  // As a film's first requests, and while it plays.
  await Promise.all(orders.flatMap((order) => [{ order, plays: false }, { order, plays: true }]).map(async ({ order, plays }, i) => {
    await sleep(150 * i);
    const at = 100 * i;
    const job = filmJob();
    job.start(at);
    if (plays) await ask(job, at);
    await Promise.all(order.map(async (n, k) => {
      await sleep(30 * k);
      await ask(job, at + n + (plays ? 1 : 0));
    }));
    assert.deepEqual(fake.runs.map((r) => r.from).filter((n) => n >= at && n < at + 100), [at], `${order}${plays ? ' while it plays' : ''}`);
  }));
});

test('a short skip with the old request never closed, and the player plays on: the run started for it is not taken away again', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 1000, FAKE_PART_MS: 300 }));
  // On, and back.
  await Promise.all([[150, 155], [358, 350], [554, 550]].map(async ([old, to]) => {
    const at = old - (old % 100);
    const job = filmJob();
    job.start(at);
    await ask(job, at);
    ask(job, old).catch(() => {});
    await sleep(700);
    const waits: number[] = [];
    for (let n = to; n < to + 10; n++) waits.push(await ask(job, n));
    assert.deepEqual(fake.runs.map((r) => r.from).filter((n) => n >= at && n < at + 100), [at, old, to], `from ${old} to ${to}`);
    assert.ok(Math.max(...waits.slice(1)) < 900, `${waits}`);
  }));
});

test('two players a few parts apart: no fight for the converter, and the one that has to wait gets its turn', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 1000, FAKE_PART_MS: 200 }));
  const job = filmJob();
  job.start(50);
  await ask(job, 50);
  const plays = async (from: number) => {
    const waits: number[] = [];
    for (let n = from; n < from + 10; n++) waits.push(await ask(job, n));
    return waits;
  };
  const first = plays(100);
  await sleep(300);
  const second = plays(105);
  // The second one's run goes on until that player has a lead of four parts, and then it is the first one's turn.
  const waits = [await first, await second];
  assert.deepEqual(fake.runs.map((r) => r.from).slice(0, 4), [50, 100, 105, 100], `${waits}`);
  assert.ok(Math.max(...waits.flat()) < 8000, `${waits}`);
});

/* ------------------------------ falling back ----------------------------- */

/** A graphics card this machine doesn't need to have: the fake converter takes any command. */
function onCard(job: InstanceType<typeof TranscodeJob>, more: object = {}) {
  const card = { ...softwareTarget(), entryId: 'card', label: 'Card', hw: 'nvenc' as const, physicalKey: 'local:card', softwareDecode: false, ...more };
  Object.assign(job, { chain: [card, softwareTarget()], hw: 'nvenc' });
}

test('a fallback in the middle of a gap stops at the finished stretch too, and the job counts on its new entry only', async () => {
  const fake = fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 14, FAKE_MESSAGE: 'OpenEncodeSessionEx failed: out of memory (10)' } : {}));
  const job = filmJob();
  onCard(job);
  job.start(20);
  await until('parts 20 to 30', () => onDisk(job, 20, 30));
  const bytes = () => Array.from({ length: 11 }, (_, i) => fs.readFileSync(job.segmentPath(20 + i), 'utf8'));
  const before = bytes();
  assert.deepEqual([jobLoad.view().entry('card'), jobLoad.view().entry(SOFTWARE_ENTRY)], [1, 0]);
  await ask(job, 11);
  await until('the fallback', () => fake.runs.length === 3);
  assert.deepEqual(fake.runs.map((r) => [r.from, r.t]), [[20, null], [11, 36], [14, 24]]);
  assert.match(job.info!.hwFallback ?? '', /nvenc failed, used software: .*out of memory/);
  await until('the run to end', () => job.exited && onDisk(job, 11, 19));
  assert.deepEqual(bytes(), before, 'parts 20 to 30 keep their bytes');
  assert.deepEqual(twice(fake.parts), []);
  assert.deepEqual([jobLoad.view().entry('card'), jobLoad.view().entry(SOFTWARE_ENTRY)], [0, 1]);
  job.stop();
  assert.equal(jobLoad.view().entry(SOFTWARE_ENTRY), 0);
});

test('a run that fails after its last part has not failed', async () => {
  const fake = fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 20 } : {}));
  // The second run says no when all its parts are there (its stop point is taken out of the command).
  const run = converterSpawn.run;
  converterSpawn.run = (file, args, o) => run(file, args.filter((a, i) => a !== '-t' && args[i - 1] !== '-t'), o);
  const job = filmJob();
  job.start(20);
  await until('part 25', () => onDisk(job, 20, 25));
  await ask(job, 15);
  await until('the run to end', () => fake.ends.length === 1);
  assert.deepEqual([fake.ends[0].from, fake.ends[0].code], [15, 1]);
  assert.ok(onDisk(job, 15, 19));
  await begins('the next run, after the finished stretch', fake, 3, 2000);
  assert.deepEqual([job.failed, job.info!.hwFallback], [null, null]);
});

test('events of a run that was replaced do not touch the new one', async () => {
  class Stub extends EventEmitter {
    stderr = new EventEmitter();
    signals: unknown[] = [];
    kill(s: unknown) {
      this.signals.push(s);
      return true;
    }
  }
  const started: { p: Stub; args: string[] }[] = [];
  converterSpawn.run = (_file, args) => {
    const p = new Stub();
    started.push({ p, args });
    return p as unknown as ChildProcess;
  };
  const job = filmJob();
  job.start(0);
  const waiting = job.waitForSegment(100, 5000);
  assert.equal(started.length, 2, 'the skip started a run');
  assert.ok(started[0].p.signals.includes('SIGKILL'));
  // The old one takes its time: it says something, fails, and its end is reported late.
  started[0].p.stderr.emit('data', Buffer.from('Cannot allocate memory\n'));
  started[0].p.emit('error', new Error('kill EPERM'));
  started[0].p.emit('exit', 1, null);
  await sleep(400);
  assert.deepEqual([job.exited, job.failed, started.length], [false, null, 2]);
  assert.equal(jobLoad.view().entry(SOFTWARE_ENTRY), 1);
  // It may also still be writing: only parts have the same names in both.
  const own = (args: string[]) => [path.basename(args.at(-1)!), path.basename(args[args.indexOf('-hls_segment_filename') + 1])];
  assert.notEqual(own(started[0].args)[0], own(started[1].args)[0]);
  assert.equal(own(started[0].args)[1], own(started[1].args)[1]);
  fs.writeFileSync(job.segmentPath(100), 'part 100');
  assert.equal(await waiting, job.segmentPath(100));
});

test('a converter that will not start at all: the request fails quickly', async () => {
  converterSpawn.run = (_file, args, o) => spawn(path.join(tmp, 'no-such-converter'), args, o);
  const job = filmJob();
  job.start(0);
  const t = Date.now();
  await assert.rejects(job.waitForSegment(0, 10_000), { statusCode: 410, code: 'conversion_failed' });
  assert.ok(Date.now() - t < 2000);
  assert.match(job.failed!, /ENOENT/);
});

test('a converter that can\'t even be started, whoever starts it: tried three times, then given up, and a skip tries again', async () => {
  // What Windows does while something else holds ffmpeg.exe open: spawn itself throws.
  const fake = fakeConverter();
  const run = converterSpawn.run;
  let locked = 0;
  converterSpawn.run = (file, args, o) => {
    if (locked-- > 0) throw new Error('spawn EBUSY');
    return run(file, args, o);
  };
  const refused = async (job: InstanceType<typeof TranscodeJob>, n: number) => {
    const t = Date.now();
    await assert.rejects(job.waitForSegment(n, 10_000), { statusCode: 410, code: 'conversion_failed' });
    assert.ok(Date.now() - t < 6000, `part ${n} refused after ${Date.now() - t} ms`);
    assert.deepEqual([job.failed, job.exited], ['spawn EBUSY', true]);
  };
  // The film's first start.
  locked = Infinity;
  const first = filmJob();
  first.start(0);
  await refused(first, 0);

  // A run that carries on, started where the one before it has ended: nobody above it could catch anything.
  locked = 0;
  const job = filmJob();
  job.start(20);
  await until('parts 20 to 25', () => onDisk(job, 20, 25));
  await ask(job, 15);
  locked = Infinity;
  await until('the run to end', () => fake.ends.length === 1);
  // (Every 500 ms the job looks whether a run is due.)
  await sleep(1200);
  assert.deepEqual([job.failed, job.exited], [null, true], 'nobody waits for a part: not tried again');
  let next = 20;
  while (onDisk(job, next, next)) next++;
  await refused(job, next);
  // A skip.
  await refused(job, 300);
  locked = 0;
  assert.ok((await ask(job, 600)) < 2000);
  assert.equal(job.failed, null);

  // It isn't the graphics card's fault: the same one is tried again (and what follows then: film-job-failures.test.ts).
  locked = 1;
  const card = filmJob();
  onCard(card);
  card.start(0);
  assert.ok((await ask(card, 0)) < 2000);
  assert.deepEqual([card.info!.hwFallback, jobLoad.view().entry('card')], [null, 1]);
});

/* ----------------------------- between two runs --------------------------- */

const LADDER: HlsRendition[] = [
  { id: 0, height: 720, width: 1280, videoKbps: 4000, bandwidth: 4_500_000, label: '720p' },
  { id: 1, height: 480, width: 854, videoKbps: 1500, bandwidth: 1_800_000, label: '480p' },
];
function qualities(startSegment = 0) {
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, FILM, LADDER, 0, startSegment);
  cleanup.push(() => m.stop());
  return m;
}

test('between two runs a film keeps its place in every count', async () => {
  const fake = fakeConverter();
  const m = qualities(10);
  const job = m.activeJob as InstanceType<typeof TranscodeJob>;
  await until('parts 10 to 35', () => onDisk(job, 10, 35));
  await m.segment(0, 5);
  await until('the run to end', () => job.exited);
  await sleep(700);
  assert.equal(fake.runs.length, 2, 'nothing runs: the next missing part is far away');
  assert.ok(job.exited);
  assert.deepEqual([m.runningCount(), job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)], [1, true, 1]);
  m.stop();
  assert.deepEqual([m.runningCount(), job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)], [0, false, 0]);
});

test('a film that is finished from the player\'s place to its end counts no more, until its next run', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 80 }));
  const job = filmJob({ durationSec: 80 });
  job.start(10);
  assert.deepEqual(counted(job), [true, 1]);
  await until('the run to end', () => job.exited);
  assert.ok(onDisk(job, 10, 19));
  assert.deepEqual(counted(job), [false, 0], 'finished from part 10 on');
  await ask(job, 15);
  await sleep(700);
  assert.deepEqual(counted(job), [false, 0]);
  // Back into the hole: it counts from the moment the run is chosen, before the converter has done a thing.
  const wait = ask(job, 3);
  assert.deepEqual(counted(job), [true, 1]);
  await wait;
  await until('that run to end', () => job.exited);
  assert.deepEqual(counted(job), [false, 0], 'finished from part 3 on');
  assert.deepEqual(fake.runs.map((r) => r.from), [10, 3]);
  await sleep(700);
  assert.equal(fake.runs.length, 2, 'parts 0 to 2 are behind the player');

  // The same for a film in several qualities.
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, { ...FILM, durationSec: 80 }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  const high = m.activeJob as InstanceType<typeof TranscodeJob>;
  assert.equal(m.runningCount(), 1);
  await until('the film to be finished', () => high.exited);
  assert.deepEqual([m.runningCount(), ...counted(high)], [0, false, 0]);
  const lower = m.segment(1, 12);
  assert.deepEqual([m.runningCount(), jobLoad.view().entry(SOFTWARE_ENTRY)], [1, 1], 'the other quality');
  await lower;
  const back = m.segment(0, 13);
  await back;
  assert.equal(high.busy, false, 'nothing to make there');
});

test('Auto quality: the old quality is stopped first when its machine has no second place, and only then', async () => {
  fakeConverter();
  const before = getSettings().transcoding;
  cleanup.push(() => updateSettings({ transcoding: before }));
  /** The quality that the player has left, and the entry the new one is on. */
  const switched = async (transcoding: object) => {
    updateSettings({ transcoding: transcoding as any });
    const m = qualities();
    const old = m.activeJob as InstanceType<typeof TranscodeJob>;
    await m.segment(0, 0);
    await m.segment(1, 1);
    const now = m.activeJob as InstanceType<typeof TranscodeJob>;
    assert.notEqual(now, old);
    const seen = { stopped: old.killed, entry: now.entry.entryId };
    m.stop();
    return seen;
  };
  const processor = { id: 'cpu', enabled: true, hwAccel: 'none' };
  assert.deepEqual(await switched({ mode: 'advanced', hwAccel: 'none', targets: [{ ...processor, maxJobs: 1 }] }), { stopped: true, entry: 'cpu' });
  assert.deepEqual(await switched({ mode: 'advanced', hwAccel: 'none', targets: [{ ...processor, maxJobs: 2 }] }), { stopped: false, entry: 'cpu' });
  // What was chosen in Basic before converts nothing here, so its limit doesn't count.
  assert.deepEqual(await switched({ mode: 'advanced', hwAccel: 'v4l2m2m', targets: [processor] }), { stopped: false, entry: 'cpu' });
});

test('a film on an NVIDIA card counts among those of the whole PC, until the processor has it', async () => {
  fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 14, FAKE_MESSAGE: 'OpenEncodeSessionEx failed: out of memory (10)' } : {}));
  const job = filmJob();
  onCard(job, { limitKey: 'local:nvenc' });
  const count = () => ['local:nvenc', 'local:card', 'local:cpu'].map((key) => jobLoad.view().physical(key));
  job.start(20);
  await until('parts 20 to 30', () => onDisk(job, 20, 30));
  assert.deepEqual(count(), [1, 1, 0]);
  await ask(job, 14);
  assert.deepEqual(count(), [0, 0, 1]);
});

test('the film is over before its stated end: the converter is not started again and again', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 40 }));
  const job = filmJob({ durationSec: 100 });
  job.start(0);
  await ask(job, 9);
  await sleep(2000);
  assert.ok(fake.runs.length <= 3, `${fake.runs.length} runs, from ${fake.runs.map((r) => r.from)}`);
  assert.equal(job.failed, null);
  assert.ok((await ask(job, 4)) < 500, 'what is finished stays');
});

test('a start at or past the end of the film makes its last part, and the player can go back from there', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 100 }));
  for (const from of [25, 26, 4000]) {
    const runs = fake.runs.length;
    const job = filmJob({ durationSec: 100 });
    job.start(from);
    assert.ok((await ask(job, 24)) < 2000);
    assert.ok((await ask(job, 0)) < 2000, `from ${from}`);
    assert.deepEqual(fake.runs.slice(runs).map((r) => r.from), [24, 0]);
    job.stop();
  }
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, { ...FILM, durationSec: 100 }, LADDER, 0, 25);
  cleanup.push(() => m.stop());
  const t = Date.now();
  await m.segment(0, 0);
  assert.ok(Date.now() - t < 2000);
  // Another quality, asked for at a place that isn't there.
  await assert.rejects(m.segment(1, 25), { statusCode: 404 });
  await m.segment(1, 3);
  assert.ok(Date.now() - t < 4000);
});

test('a file that is longer than it says: the converter stops at the film\'s last part', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 50 }));
  const job = filmJob({ durationSec: 40 });
  job.start(4);
  for (let n = 4; n <= 9; n++) await ask(job, n);
  await until('the run to end', () => job.exited, 2000);
  await sleep(300);
  const made = fake.parts;
  assert.ok(made.length < 20, `${made.length} parts`);
  await sleep(700);
  assert.deepEqual([fake.parts, fake.ends], [made, []], 'it is gone, and was not done by itself');
  assert.ok(onDisk(job, 4, 9));
  assert.deepEqual([job.failed, job.busy], [null, false], 'finished from part 9 on');
  // What is missing before it is still made, once, up to the finished part.
  assert.ok((await ask(job, 1)) < 2000);
  await until('parts 1 to 3', () => onDisk(job, 1, 3));
  await sleep(700);
  assert.deepEqual(fake.runs.map((r) => [r.from, r.t]), [[4, null], [1, 12]]);
  assert.deepEqual(twice(fake.parts), []);
});

test('the film\'s last part, left by an earlier run, does not end the run that makes the one before it', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 100 }));
  // Counted here: a converter that is ended at once has not written a word.
  const run = converterSpawn.run;
  let started = 0;
  converterSpawn.run = (file, args, o) => {
    started++;
    return run(file, args, o);
  };
  const job = filmJob({ durationSec: 100 });
  job.start(23);
  // The converter it took over from finished its last part a moment too late.
  fs.writeFileSync(job.segmentPath(24), 'part 24 of an earlier run');
  await ask(job, 23);
  assert.equal(started, 1);
});

/* --------------------------- a quality that was left ---------------------- */

test('a quality the player has left makes nothing more, except what somebody still waits for', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 5);
  job.setWanted(false);
  const made = fake.parts.length;
  assert.ok(job.exited, 'its run is over at once');
  await sleep(1000);
  assert.ok(fake.parts.length <= made + 1, 'at most the part that was being written');
  assert.equal(fake.runs.length, 1);
  const next = Math.max(...fake.parts) + 1;
  await ask(job, next - 1);
  await sleep(700);
  assert.equal(fake.runs.length, 1, 'a finished part starts nothing');
  assert.ok((await ask(job, next)) < 2000, 'an open request is still served');
  await until('that run to end', () => job.exited, 2000);
  const then = fake.parts.length;
  await sleep(700);
  assert.ok(fake.parts.length <= then + 1);
  assert.equal(fake.runs.length, 2);
  // Back to it: where it was left says nothing about where the player is now. From its first request on (here for a
  // finished part) it carries on by itself again.
  job.setWanted(true);
  await sleep(700);
  assert.equal(fake.runs.length, 2);
  // (One more than that has been begun: the run from part 0 was over before its program was there.)
  const { begun } = fake;
  await ask(job, next);
  await until('the next run', () => fake.begun === begun + 1, 2000);
  await until('its program', () => fake.runs.length === 3);
  assert.deepEqual(twice(fake.parts), []);
});

test('the rendition manager says which quality is wanted, and counts a job that is between two runs', async () => {
  const said: string[] = [];
  const made: { exited: boolean; busy?: boolean }[] = [];
  const m = new RenditionManager({
    sessionId: 's', ladder: LADDER, startRendition: 0, startSegment: 0, durationSec: 600, segmentSeconds: 4, maxActive: 2, idleMs: 20_000,
    createJob: (_id, r) => {
      const job = {
        segmentType: 'mpegts' as const, segmentExt: 'ts', exited: false, busy: true, info: null, start() {}, stop() {}, tick() {},
        waitForSegment: async (n: number) => `seg${n}.ts`, initSegment: async () => 'init.mp4', setWanted: (on: boolean) => void said.push(`${r.label} ${on}`),
      };
      made.push(job);
      return job;
    },
  });
  cleanup.push(() => m.stop());
  await m.segment(0, 1);
  assert.deepEqual(said, []);
  await m.segment(1, 2);
  assert.deepEqual(said, ['720p false', '480p true']);
  await m.segment(0, 3);
  assert.deepEqual(said.slice(2), ['480p false', '720p true']);
  made[0].exited = true;
  assert.equal(m.runningCount(), 2);
  made[0].busy = false;
  assert.equal(m.runningCount(), 1);
});

test('a request that was given up does not hold a left quality\'s run', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 0);
  const gone = new AbortController();
  const waiting = job.waitForSegment(500, 15_000, gone.signal);
  const refused = assert.rejects(waiting, { statusCode: 404 });
  await until('the run from 500', () => fake.runs.length === 2);
  gone.abort();
  await refused;
  job.setWanted(false);
  assert.ok(job.exited);
  await assert.rejects(job.waitForSegment(600, 15_000, gone.signal), { statusCode: 404 });
  await sleep(700);
  assert.equal(fake.runs.length, 2, 'a request that is already gone starts nothing');
});

/* --------------------------------- settings ------------------------------- */

test('part length and speed setting stay as they were when the film began, in every quality', async () => {
  updateSettings({ transcoding: { segmentSeconds: 4, preset: 'veryfast' } as any });
  cleanup.push(() => updateSettings({ transcoding: { segmentSeconds: 4, preset: 'veryfast' } as any }));
  const fake = fakeConverter();
  const m = qualities();
  const single = filmJob();
  const playlist = [m.media(0, ''), single.vodPlaylist('')];
  await m.segment(0, 0);
  updateSettings({ transcoding: { segmentSeconds: 6, preset: 'medium' } as any });
  await m.segment(0, 100);
  await m.segment(1, 101); // a quality not used before
  single.start(50);
  await ask(single, 50);
  assert.deepEqual([m.media(0, ''), single.vodPlaylist('')], playlist);
  assert.match(m.media(1, ''), /#EXT-X-TARGETDURATION:4\n/);
  assert.equal(single.segmentSeconds, 4);
  assert.deepEqual(fake.runs.map((r) => [r.from, option(r, '-hls_time'), option(r, '-preset'), option(r, '-ss')]),
    [[0, '4', 'veryfast', null], [100, '4', 'veryfast', '400.000'], [101, '4', 'veryfast', '404.000'], [50, '4', 'veryfast', '200.000']]);
  const later = filmJob();
  assert.equal(later.segmentSeconds, 6, 'the next film takes the new ones');
  assert.match(later.vodPlaylist(''), /#EXT-X-TARGETDURATION:6\n/);
});

test('nothing that is changed in the transcoding settings touches a film that is open: its picture stays the same in every run and quality', async () => {
  const before = getSettings().transcoding;
  cleanup.push(() => updateSettings({ transcoding: before }));
  updateSettings({ transcoding: { segmentSeconds: 4, preset: 'veryfast', threads: 2, toneMapHdr: true, toneMapAlgorithm: 'mobius', hardwareToneMapping: true } as any });
  const fake = fakeConverter();
  const hdr = { hdr: true, sourceCodec: 'hevc' };
  const single = filmJob(hdr);
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, { ...FILM, ...hdr }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  single.start(0);
  await ask(single, 0);
  await m.segment(0, 0);
  const curve = single.info!.toneMapAlgorithm;
  const toneMap = single.info!.toneMap;
  for (const [i, change] of [{ toneMapAlgorithm: 'reinhard', threads: 1, preset: 'medium', segmentSeconds: 6 }, { toneMapHdr: false }].entries()) {
    updateSettings({ transcoding: change as any });
    await ask(single, 100 * (i + 1));
    await m.segment(0, 100 * (i + 1));
    assert.deepEqual([single.info!.toneMap, single.info!.toneMapAlgorithm], [toneMap, curve]);
  }
  await m.segment(1, 201); // a quality not used before
  // The lower quality has another size and bitrate, and that is all.
  const shape = (r: Line) => [option(r, '-threads'), option(r, '-preset'), option(r, '-hls_time'), option(r, '-vf')!.replace(/\b(1280|854|720|480)\b/g, 'size')];
  const runs = fake.runs;
  assert.equal(runs.length, 7);
  for (const r of runs) assert.deepEqual(shape(r), shape(runs[0]), `run from ${r.from}`);
  assert.deepEqual(shape(runs[0]).slice(0, 3), ['2', 'veryfast', '4']);
  if (toneMap) assert.match(shape(runs[0])[3]!, /mobius/);
  // The next film takes the new ones.
  const later = filmJob(hdr);
  later.start(0);
  await ask(later, 0);
  assert.deepEqual(shape(fake.runs.at(-1)!).slice(0, 3), ['1', 'medium', '6']);
  assert.equal(later.info!.toneMap, null);
});

test('a film on a graphics card keeps its way of tone mapping too, and other conversions read the settings at every run', () => {
  const before = getSettings().transcoding;
  cleanup.push(() => updateSettings({ transcoding: before }));
  updateSettings({ transcoding: { toneMapHdr: true, hardwareToneMapping: true } as any });
  const began = getSettings().transcoding;
  updateSettings({ transcoding: { hardwareToneMapping: false } as any });
  // A card with every filter there is, whatever this machine has.
  const device = { vaapiDevice: '', gpuIndex: 0, method: null, caps: { hasFilter: () => true, features: { openclBt2390: true, subtitlesAlpha: true } } };
  const toneMap = (o: Partial<TranscodeOptions>) => buildArgs({ ...FILM, hdr: true, ...o }, '/t', 0, { hw: 'nvenc', device }).info.toneMap;
  assert.deepEqual([toneMap({ settings: began }), toneMap({})], ['cuda', 'software']);
});

/* --------------------------------- command -------------------------------- */

test('the command of a run that ends at a finished part', () => {
  const args = (o: Partial<TranscodeOptions>, ctx: object) => buildArgs({ ...FILM, ...o }, '/t', 11, { hw: 'none', ...ctx }).args;
  const a = args({ startSec: 44 }, { stopBefore: 20 });
  assert.deepEqual(a.slice(a.indexOf('-t'), a.indexOf('-t') + 4), ['-t', '36.000', '-output_ts_offset', '44.000']);
  assert.ok(a.indexOf('-t') > a.indexOf('-i'), 'what comes out is limited, not what is read');
  for (const stopBefore of [null, undefined]) assert.ok(!args({ startSec: 44 }, { stopBefore }).includes('-t'));
  // One from the film's beginning would be late by the pictures its encoder holds back, and the next one begins on time.
  const onTime = (o: Partial<TranscodeOptions>, ctx: object) => args(o, ctx).filter((x, i, all) => /avoid_negative_ts/.test(x) || all[i - 1] === '-avoid_negative_ts');
  if (ffmpegAvailable()) for (const stopBefore of [20, null]) assert.deepEqual(onTime({}, { run: 1, stopBefore }), ['-avoid_negative_ts', 'disabled', 'avoid_negative_ts=disabled'], `up to ${stopBefore}`);
  assert.deepEqual([onTime({ startSec: 44 }, { run: 1, stopBefore: 20 }), onTime({ hasVideo: false }, { run: 1, stopBefore: 20 })], [[], []], 'every other run as it was');
  // A worker takes none of these options, so its run (which has no number here) must not get them.
  assert.deepEqual(onTime({}, {}), []);
  // Sound alone is cut into parts at its own frames. It goes on past the end, and what would begin the next part is left out.
  const sound = args({ startSec: 44, hasVideo: false }, { stopBefore: 20 });
  if (ffmpegAvailable()) assert.deepEqual(sound.slice(sound.indexOf('-t'), sound.indexOf('-t') + 4), ['-t', '36.500', '-bsf:a', 'noise=drop=gte((pts-startpts)*tb\\,35.999)']);
  const other = args({ segmentSeconds: 6, preset: 'fast' }, { stopBefore: 13 });
  assert.deepEqual(['-t', '-hls_time', '-preset'].map((k) => other[other.indexOf(k) + 1]), ['12.000', '6', 'fast']);
  const one = args({ preset: 'fast' }, { preset: 'superfast', heightLimit: 480 });
  assert.equal(one[one.indexOf('-preset') + 1], 'superfast', 'the run\'s own setting wins');
  assert.match(one[one.indexOf('-vf') + 1], /480/);
});

test('an ffmpeg from before 5.0 doesn\'t get the option for parts, which it would stop at', { skip: process.platform === 'win32' && 'the stand-ins are shell scripts' }, async () => {
  const real = config.ffmpeg;
  cleanup.push(() => (config.ffmpeg = real));
  /** The commands of films in MPEG-TS from their beginning with an ffmpeg that has these options for its parts, and what it was asked. */
  const commands = async (name: string, options: string[]) => {
    config.ffmpeg = path.join(tmp, name);
    fs.writeFileSync(config.ffmpeg, `#!/bin/sh\necho "$*" >> "$0.log"\ncat <<'END'\n${options.join('\n')}\nEND\n`, { mode: 0o755 });
    // (What an ffmpeg can do is asked once: a fresh copy of the module for each.)
    const fresh: typeof import('../src/services/transcoder.ts') = await import(`../src/services/transcoder.ts?${name}`);
    const args = [null, 20, null].map((stopBefore) => fresh.buildArgs(FILM, '/t', 0, { hw: 'none', run: 1, stopBefore }));
    assert.deepEqual(args.map((a) => a.segmentType), ['mpegts', 'mpegts', 'mpegts']);
    return { args: args.map((a) => a.args), asked: fs.readFileSync(`${config.ffmpeg}.log`, 'utf8').split('\n').filter((l) => l.includes('muxer=hls')) };
  };
  const old = [
    '  -hls_segment_filename <string>     E.......... filename template for segment files',
    '  -hls_segment_size  <int>        E.......... maximum size per segment file, (in bytes) (from 0 to INT_MAX) (default 0)',
  ];
  const before = await commands('ffmpeg-4.4', old);
  const now = await commands('ffmpeg-5.0', [old[0], '  -hls_segment_options <dictionary> E.......... set segments files format options of hls', old[1]]);
  const ON_TIME = ['-avoid_negative_ts', 'disabled', '-hls_segment_options', 'avoid_negative_ts=disabled'];
  for (const [i, args] of now.args.entries()) {
    const at = args.indexOf(ON_TIME[0]);
    assert.deepEqual(args.slice(at, at + 4), ON_TIME);
    assert.deepEqual(before.args[i], args.toSpliced(at, 4), 'the same without these');
  }
  assert.deepEqual([before.asked, now.asked], [['-hide_banner -h muxer=hls'], ['-hide_banner -h muxer=hls']], 'asked once');
});

test('subtitles drawn into a picture that was made smaller keep their place in it', () => {
  const filters = (burnSubtitle: TranscodeOptions['burnSubtitle'], name: string) => {
    const a = buildArgs({ ...FILM, maxHeight: null, bitrate: 8000, burnSubtitle }, '/t', 11, { hw: 'none', heightLimit: 720 }).args;
    return a[a.indexOf(name) + 1];
  };
  // Text is drawn for the size it comes out in; pictures of subtitles are made for the size of the film.
  assert.match(filters({ kind: 'external', file: '/m/a.srt' }, '-vf'), /scale=-2:720.*,subtitles=/);
  assert.match(filters({ kind: 'embedded-image', streamIndex: 3 }, '-filter_complex'), /^\[0:v:0\]\[0:3\]overlay=[^,]+,scale=-2:720/);
});

test('sound alone with an ffmpeg that can\'t leave packets out ends sooner, by more than one frame at any rate', () => {
  const out = inOwnProcess(`
    const { buildArgs } = await import('./src/services/transcoder.ts');
    const o = ${JSON.stringify({ ...FILM, hasVideo: false, startSec: 44 })};
    console.log(JSON.stringify(buildArgs(o, '/t', 11, { hw: 'none', stopBefore: 20 }).args));
    process.exit(0);
  `, { MEDIAMAX_FFMPEG: path.join(tmp, 'no-such-converter') });
  const args = JSON.parse(out.trim().split('\n').at(-1)!) as string[];
  const early = 36 - Number(args[args.indexOf('-t') + 1]);
  assert.ok(early > 1024 / 7350 && early < 0.2, `${early} s`);
  assert.ok(!args.includes('-bsf:a'));
});

test('copied sound begins with the picture after a skip, the DTS core of a film too', () => {
  const prior = (o: Partial<TranscodeOptions>) => {
    const a = buildArgs({ ...FILM, startSec: 44, ...o }, '/t', 11, { hw: 'none' }).args;
    return a.includes('-copypriorss:a') ? a[a.indexOf('-copypriorss:a') + 1] : null;
  };
  const core = { audioPlan: copied('dts', 'dca_core') };
  assert.equal(prior(core), '0');
  assert.equal(prior({ audioCopy: true, audioPlan: copied('eac3') }), '0');
  assert.deepEqual([prior({ ...core, startSec: 0 }), prior({})], [null, null]);
  // Everything that is not a film job has the command it had.
  assert.deepEqual([prior({ ...core, durationSec: null }), prior({ ...core, mode: 'remux', videoCopy: true }), prior({ ...core, mode: 'live' })], [null, null, null]);
});

/* ---------------------------------- pausing ------------------------------- */

test('a run far ahead of the player pauses, but not while somebody waits for a part it has yet to make', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 300 }));
  const job = filmJob();
  for (let n = 0; n < 46; n++) fs.writeFileSync(job.segmentPath(n), `part ${n}`);
  job.start(46);
  // (One that has made nothing yet would be ended.)
  await ask(job, 46);
  assert.ok((await ask(job, 0)) < 500);
  await sleep(1000);
  const made = fake.parts.length;
  await sleep(1000);
  assert.equal(fake.parts.length, made, 'paused: more than 45 finished parts ahead');
  const wait = ask(job, 48);
  await ask(job, 0);
  assert.ok((await wait) < 3000, 'made although the last request was for part 0');
  await sleep(1000);
  const then = fake.parts.length;
  await sleep(1000);
  assert.equal(fake.parts.length, then, 'paused again');
  await ask(job, 40);
  await until('it goes on', () => fake.parts.length > then, 2000);
  assert.equal(fake.runs.length, 1);
});

test('a prepared start pauses after its first parts and goes on with Play', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(10);
  job.hold(12);
  await until('its first parts', () => onDisk(job, 10, 12));
  await sleep(800);
  const made = fake.parts.length;
  await sleep(800);
  assert.equal(fake.parts.length, made);
  assert.ok(made < 12, `${made} parts`);
  assert.deepEqual(counted(job), [true, 1], 'it keeps its place while it waits for Play');
  job.release();
  await until('it goes on', () => fake.parts.length > made + 2, 2000);
  assert.equal(fake.runs.length, 1);
});

test('the log says why a prepared film pauses, and that it goes on when Play takes it over', () => {
  const out = inOwnProcess(`
    import { spawn } from 'node:child_process';
    import fs from 'node:fs';
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const { TranscodeJob, converterSpawn } = await import('./src/services/transcoder.ts');
    converterSpawn.run = (_file, args, o) => spawn(process.execPath, [${JSON.stringify(FAKE)}, ...args], o);
    const job = new TranscodeJob('prepared', ${JSON.stringify(FILM)});
    job.start(10);
    job.hold(12);
    for (let i = 0; i < 100 && !fs.existsSync(job.segmentPath(12)); i++) await sleep(100);
    await sleep(700);
    job.release();
    await job.waitForSegment(20, 5000);
    job.stop();
    process.exit(0);
  `, { MEDIAMAX_LOG_LEVEL: 'debug' });
  const said = out.split('\n').flatMap((l) => l.match(/Conversion prepared: ((?:paused|goes on) .*)/)?.[1] ?? []);
  assert.equal(said.length, 2, said.join(' | '));
  assert.match(said[0], /^paused after part 1\d \(its first parts are ready\)$/);
  assert.match(said[1], /^goes on after part 1\d \(Play has taken it over\)$/);
});

/* -------------------------------- first segment --------------------------- */

test('fMP4: the init segment waits for the run\'s first part and starts no run itself', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 300 }));
  const fmp4 = { audioCopy: true, audioPlan: copied('eac3') };
  const job = filmJob(fmp4);
  assert.equal(job.segmentType, 'fmp4');
  job.start(30);
  const init = await job.initSegment(5000);
  assert.ok(onDisk(job, 30, 30));
  const body = fs.readFileSync(init, 'utf8');
  assert.match(body, /^init of the run from 30 /);
  await ask(job, 300);
  assert.equal(fs.readFileSync(await job.initSegment(5000), 'utf8'), body, 'the same one for the whole film');
  assert.deepEqual(fake.runs.map((r) => r.from), [30, 300]);
  const never = filmJob(fmp4);
  await assert.rejects(never.initSegment(300), { statusCode: 503, code: 'not_ready' });
  assert.equal(fake.runs.length, 2, 'a job that was never started stays so');
});

test('fMP4: back to a quality it had left, the player\'s first part says where the next run starts, not the init segment', async () => {
  const fake = fakeConverter();
  const job = filmJob({ audioCopy: true, audioPlan: copied('eac3') });
  job.start(0);
  const init = await job.initSegment(5000);
  for (let n = 0; n <= 5; n++) await ask(job, n);
  job.setWanted(false);
  assert.ok(job.exited);
  // hls.js asks for the init segment first, and for the part when it has that.
  job.setWanted(true);
  assert.equal(await job.initSegment(5000), init);
  await sleep(700);
  assert.deepEqual(fake.runs.map((r) => r.from), [0]);
  await ask(job, 500);
  assert.deepEqual(fake.runs.map((r) => r.from), [0, 500]);
});

/* ----------------------------------- worker ------------------------------- */

test('a worker\'s run is ended when it gets past its stop point, also when the last part before it is lost', async () => {
  const { worker } = reg.createWorker('Shed');
  const sent: any[] = [];
  const send = (m: any) => void sent.push(m);
  reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://server.test' }, send, () => {});
  cleanup.push(() => {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  });
  const job = filmJob();
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'shed', label: 'Shed', workerId: worker.id, physicalKey: 'worker:shed' }] });
  const starts = () => sent.filter((m) => m.type === 'job.start');
  const killed = () => sent.filter((m) => m.type === 'job.signal' && m.signal === 'SIGKILL').map((m) => m.jobId);
  /** Uploads: parts, and the worker's own list from `from` to `to`. */
  const upload = (...parts: number[]) => parts.forEach((n) => fs.writeFileSync(job.segmentPath(n), `part ${n}`));
  const list = (from: number, to: number) => fs.writeFileSync(path.join(job.dir, 'ff.m3u8'), [`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${from}`, ...Array.from({ length: to - from + 1 }, (_, i) => `#EXTINF:4.000000,\nseg${from + i}.ts`), ''].join('\n'));
  job.start(20);
  upload(20, 21, 22);
  list(20, 22);
  const wait = ask(job, 15);
  await until('the run from 15', () => starts().length === 2);
  assert.ok(!starts()[1].args.includes('-t'), 'an older worker refuses a command with -t');
  await sleep(700);
  assert.equal(killed().length, 1, 'only the first run is over: the list of the first run says nothing about the second');
  upload(15, 16, 17, 18);
  list(15, 18);
  await wait;
  await sleep(700);
  assert.equal(killed().length, 1);
  // Part 19 never arrives, and 20 is made again.
  list(15, 20);
  await until('the run to be ended', () => killed().length === 2, 2000);
  assert.equal(killed()[1], starts()[1].jobId);
  assert.ok((await ask(job, 18)) < 500);
  await until('a run for the lost part', () => starts().length === 3, 4000);
  assert.equal(starts()[2].args[starts()[2].args.indexOf('-start_number') + 1], '19');
});

/* ---------------------------------- stopping ------------------------------ */

test('a stopped film answers its open requests at once and starts nothing more', async () => {
  const fake = fakeConverter(() => ({ FAKE_HANG_AT: 0 }));
  const job = filmJob();
  job.start(0);
  await until('the run', () => fake.runs.length === 1);
  const waiting = assert.rejects(job.waitForSegment(3, 15_000), { statusCode: 404, code: 'stream_stopped' });
  const t = Date.now();
  job.stop();
  await waiting;
  assert.ok(Date.now() - t < 500);
  await assert.rejects(job.waitForSegment(200, 15_000), { statusCode: 404 });
  job.start(5);
  await sleep(700);
  assert.equal(fake.runs.length, 1);
  assert.equal(job.busy, false);
});

test('films share one timer, and it goes with the last of them', (t) => {
  const all = TranscodeJob as unknown as { films: Set<unknown>; filmTimer: NodeJS.Timeout | null };
  assert.deepEqual([all.films.size, all.filmTimer], [0, null], 'the films of the tests before');
  fakeConverter();
  const cleared = t.mock.method(globalThis, 'clearInterval').mock;
  const [a, b] = [filmJob(), filmJob()];
  a.start(0);
  const timer = all.filmTimer;
  assert.ok(timer);
  b.start(0);
  assert.deepEqual([all.films.size, all.filmTimer], [2, timer]);
  a.stop();
  assert.deepEqual([all.films.size, all.filmTimer], [1, timer]);
  b.stop();
  assert.deepEqual([all.films.size, all.filmTimer], [0, null]);
  assert.ok(cleared.calls.some((c) => c.arguments[0] === timer), 'and does not go on');
});
