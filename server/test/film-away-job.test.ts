// A film whose worker is gone: it goes on there when the worker is back in time, moves to the next machine before its player runs
// dry, or its player starts again. The worker is played by the test (film-jobs.ts workerJob), and this server's converter is the fake
// one. The rule by itself: film-away.test.ts; what the registry does with the runs: remote-workers.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HlsRendition } from '@mediamax/shared';
import type { FilmFor } from '../src/services/room.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { createRenditionManager } = await import('../src/services/abr.ts');
const { DelayMeter } = await import('../src/services/keepUp.ts');
const { softwareTarget, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { fakeConverter, until } = await import('./film-fake.ts');
const { CARD, FILM, FMP4, START_AGAIN, answered, ask, body, cleanup, filmJob, from, left, listOf, open, pass, player, said, skip, still, stillWaits, take, workerJob } = await import('./film-jobs.ts');

type Shed = Awaited<ReturnType<typeof workerJob>>;
const procOf = (job: object) => (job as { proc: InstanceType<typeof reg.RemoteProcess> }).proc;
/** A part that says which run at the worker made it. */
const by = (run: string, n: number) => `part ${n} by the ${run} `.padEnd(400, '.');
/** The worker sends these parts, the first one of a run in fMP4 with its header before it. */
async function gives(w: Shed, first: number, last = first, run = 'worker') {
  if (w.job.segmentExt === 'm4s' && first === w.first().at(-1)) await w.put('init', 'the header');
  for (let n = first; n <= last; n++) assert.equal(await w.put(n, by(run, n)), 200);
}
/** The viewer watches from the film's beginning, and is there now. */
const plays = ({ hand }: FilmFor) => hand.position(0, true, 1, filmTiming.now());
interface Playing extends Partial<TranscodeOptions> {
  /** So many seconds of film have gone out to the player, who has just begun to watch. */
  seconds: number;
  /** The machines after the worker; default: this server's CPU. */
  next?: object[];
  name?: string;
  who?: FilmFor;
  /** `{}`: an older worker, whose runs end with its line. */
  hello?: { runs?: string[] };
}
/** A film that a worker converts. From now on time passes only when the test says so. */
async function playing({ seconds, next = [softwareTarget()], name = 'Garage', who = player(), hello = { runs: [] }, ...o }: Playing) {
  still();
  const w = await workerJob(name, { film: who, ...o }, hello);
  (w.job as unknown as { chain: object[] }).chain.push(...next);
  const fake = fakeConverter();
  w.job.start(0);
  await gives(w, 0, seconds / 4 - 1);
  // (The header goes out first, as to every player.)
  if (w.job.segmentExt === 'm4s') await w.job.initSegment();
  await take(w.job, who, 0, seconds / 4 - 1);
  plays(who);
  return { w, fake, who };
}
/** A film with one stream header for all its parts, which can't go on at the next machine: that has another kind of encoder. */
const ONE_HEADER = { ...FMP4, next: [CARD] };
/** The film goes on at this server's CPU, with one run from here. */
async function movedTo(fake: ReturnType<typeof fakeConverter>, part: number) {
  await until('the run here', () => fake.runs.length > 0);
  assert.deepEqual(from(fake), [part]);
}
/** What the worker heard about its runs when it came back. */
const answers = (w: Shed) => w.welcomes().at(-1).runs.map((r: { do: string }) => r.do);
const MOVED = /^Garage: the worker disconnected; continued on this server's CPU$/;

/* --------------------------------- there again in time --------------------------------- */

test('a drop of 2 s: the film goes on at its worker, and nothing is made twice', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.returns();
  assert.deepEqual(answers(w), ['keep']);
  await gives(w, 6);
  await ask(w.job, 6);
  assert.deepEqual([w.starts().length, fake.runs.length], [1, 0]);
});

test('ten drops of 2 s in a row: one run, every part once', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  for (let n = 6; n < 16; n++) {
    w.leaves();
    pass(2000);
    w.returns();
    assert.deepEqual(answers(w), ['keep']);
    await gives(w, n);
    await take(w.job, who, n);
    pass(2000);
  }
  assert.deepEqual([w.starts().length, w.killed(), fake.runs.length, w.job.failed], [1, 0, 0, null]);
  assert.deepEqual(Array.from({ length: 16 }, (_, n) => body(w.job, n)), Array.from({ length: 16 }, (_, n) => by('worker', n)));
});

test('paused while its worker is away: nothing happens, however long that takes to be back', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  pass(4000);
  w.leaves();
  who.hand.position(4000, false, 1, filmTiming.now());
  pass(50_000);
  assert.deepEqual([from(fake), procOf(w.job).exited, w.job.failed], [[], false, null]);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['keep'], 1]);
});

test('closed while its worker is away: the worker hears at its return that the run is over', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.job.stop();
  w.returns();
  pass(1000);
  assert.deepEqual([answers(w), w.starts().length, fake.runs.length], [['end'], 1, 0]);
});

test('the next entry is the same worker\'s: the film waits for it, and goes on in its old run', async () => {
  const second = { entryId: 'second', label: 'Its second card' };
  const { w, fake } = await playing({ seconds: 24, next: [second] });
  const { chain } = w.job as unknown as { chain: object[] };
  Object.assign(second, { ...chain[0], ...second });
  w.leaves();
  pass(20_000);
  w.returns();
  assert.deepEqual([answers(w), w.job.entry.entryId, w.starts().length, fake.runs.length], [['keep'], 'Garage', 1, 0]);
  await gives(w, 6);
  await ask(w.job, 6);
});

/* ------------------------------------- it moves ------------------------------------- */

test('away for longer: it moves to the next machine when less than 15 s are in hand', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  w.leaves();
  pass(8000);
  assert.deepEqual(from(fake), []);
  pass(2000);
  await movedTo(fake, 6);
  w.returns();
  assert.deepEqual(answers(w), ['end']);
  assert.match(w.job.info!.hwFallback!, MOVED);
  await take(w.job, who, 6, 8);
  assert.match(body(w.job, 6), /^part 6 of the run from 6 /);
  // It stays there, and what the worker still sends isn't taken.
  await w.put(400, by('worker', 400));
  assert.deepEqual([w.job.entry.entryId, w.starts().length, fake.runs.length, w.job.segmentExists(400)], [SOFTWARE_ENTRY, 1, 1, false]);
  assert.equal(said(w.job, /goes on at /).length, 1);
});

test('"If it fails: Stop" is about failures: a film whose worker is away moves all the same', async () => {
  const stops = ({ w }: Awaited<ReturnType<typeof playing>>) => Object.assign((w.job as unknown as { chain: object[] }).chain[0], { onFailure: 'stop' });
  const away = await playing({ seconds: 24 });
  stops(away);
  away.w.leaves();
  pass(10_000);
  await movedTo(away.fake, 6);

  const failed = await playing({ seconds: 24 });
  stops(failed);
  const request = open(failed.w.job, 6);
  for (let i = 0; i < 20 && !failed.w.job.failed; i++) {
    if (!procOf(failed.w.job).exited) failed.w.exit(1);
    pass(1000);
  }
  assert.equal(await answered(request), '410 conversion_failed');
  assert.deepEqual([failed.w.job.entry.entryId, failed.fake.runs.length], ['Garage', 0]);
});

test('a skip while its worker is away moves it at once', async () => {
  const { w, fake, who } = await playing({ seconds: 24 });
  w.leaves();
  pass(1000);
  skip(who, 100);
  const request = open(w.job, 100);
  await movedTo(fake, 100);
  assert.match((await answered(request))!, /^part 100 of the run from 100 /);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['end'], 1]);
});

test('nobody knows what is in hand: 15 s from the first request, also when the player asks again every 10 s', async () => {
  for (const can of [true, false]) {
    // A phone or a TV in Auto: what it seems to have doesn't count.
    const { w, fake } = await playing({ seconds: 24, who: player({ handCounts: false }), ...(can ? {} : ONE_HEADER) });
    w.leaves();
    pass(20_000);
    const closing = new AbortController();
    const first = open(w.job, 6, closing.signal);
    pass(10_000);
    await stillWaits(first);
    closing.abort();
    await answered(first);
    const again = open(w.job, 6);
    pass(4500);
    await stillWaits(again, '14.5 s after the first request');
    assert.deepEqual([from(fake), procOf(w.job).exited], [[], false]);
    pass(500);
    if (can) {
      await movedTo(fake, 6);
      assert.match((await answered(again))!, /^part 6 of the run from 6 /);
    } else assert.equal(await answered(again), START_AGAIN);
  }
});

test('finished parts on the server count as in hand', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  await gives(w, 6, 8);
  w.leaves();
  pass(20_000);
  assert.deepEqual(from(fake), [], '4 s with the player, and 12 s here');
  pass(1500);
  await movedTo(fake, 9);
});

test('two films on one worker: each goes by its own film in hand', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  const who = player();
  const second = filmJob({ film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 9);
  await take(second, who, 0, 9);
  plays(who);
  const [run, other] = [procOf(w.job).jobId, procOf(second).jobId];
  w.leaves();
  pass(10_000);
  await movedTo(fake, 6);
  pass(5000);
  assert.deepEqual([w.job.entry.entryId, second.entry.entryId, procOf(second).exited], [SOFTWARE_ENTRY, 'Garage', false], '25 s are left to the second one');
  w.returns([run, other]);
  assert.deepEqual(answers(w), ['end', 'keep']);
  await gives(w, 10);
  await ask(second, 10);
  assert.deepEqual([w.starts().length, fake.runs.length], [2, 1]);
});

test('a worker that says goodbye: a film that can move does so at once', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.goodbye();
  await movedTo(fake, 6);
  assert.match(w.job.info!.hwFallback!, MOVED);
  w.leaves();
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['end'], 1]);

  // Also right after a skip: the pause between two of them isn't for this.
  const skipped = await playing({ seconds: 24 });
  skip(skipped.who, 100);
  void open(skipped.w.job, 100);
  assert.deepEqual(skipped.w.first(), [0, 100]);
  skipped.w.goodbye();
  await movedTo(skipped.fake, 100);
});

test('a worker that ends its converters after its goodbye: nothing has failed there', async () => {
  for (const [code, signal] of [[null, 'SIGTERM'], [255, null]] as const) {
    const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
    w.goodbye();
    const run = procOf(w.job);
    reg.onWorkerMessage(w.worker.id, { type: 'job.exit', jobId: run.jobId, code, signal });
    assert.deepEqual([run.exited, run.lost], [true, false]);
    pass(5000);
    w.leaves();
    w.returns([]);
    pass(500);
    assert.deepEqual([w.first(), w.job.entry.entryId, w.job.failed, w.job.info!.hwFallback ?? null, fake.runs.length], [[0, 6], 'Garage', null, null, 0]);
    assert.equal(said(w.job, /to be tried again/).length, 0);
  }
});

test('an older worker: a film that can move does so at once, one with a single header isn\'t given up', async () => {
  const can = await playing({ seconds: 24, hello: {} });
  can.w.leaves();
  await movedTo(can.fake, 6);
  assert.match(can.w.job.info!.hwFallback!, MOVED);

  const { w, fake } = await playing({ seconds: 24, hello: {}, ...ONE_HEADER });
  w.leaves();
  pass(10_000);
  assert.deepEqual([w.starts().length, w.job.failed, fake.runs.length], [1, null, 0]);
  w.returns();
  pass(500);
  assert.deepEqual([w.first(), w.job.entry.entryId], [[0, 6], 'Garage']);
  await gives(w, 6);
  await ask(w.job, 6);
});

test('a worker that is removed while it is away: a film that can move does so at once, and one that can\'t uses up what it has', async () => {
  for (const can of [true, false]) {
    const { w, fake } = await playing({ seconds: 24, ...(can ? {} : ONE_HEADER) });
    w.leaves();
    pass(1000);
    reg.deleteWorker(w.worker.id);
    if (can) {
      await movedTo(fake, 6);
      continue;
    }
    const request = open(w.job, 6);
    pass(21_500);
    await stillWaits(request);
    pass(1000);
    assert.equal(await answered(request), START_AGAIN);
  }
});

test('the next machine may write the same header: it is tried when less than 15 s are in hand', async () => {
  const { w, who } = await playing({ seconds: 24, ...FMP4 });
  const fake = fakeConverter(() => ({ FAKE_HEADER: 'the header' }));
  w.leaves();
  pass(9000);
  assert.deepEqual(from(fake), []);
  pass(500);
  await movedTo(fake, 6);
  await take(w.job, who, 6);
  assert.match(body(w.job, 6), /^part 6 of the run from 6 /);
});

/* ------------------------------------ start again ------------------------------------ */

test('one header: the player starts again only when its film is used up, and not in the first 5 s', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  w.leaves();
  pass(20_000);
  const waits = open(w.job, 6);
  pass(3000);
  await stillWaits(waits);
  await ask(w.job, 5);
  pass(2000);
  assert.equal(await answered(waits), START_AGAIN);
  assert.equal(said(w.job, /has to start again from here: the worker disconnected \(/).length, 1);
  assert.equal(w.job.busy, false, 'the new session finds the place free');
  w.returns();
  assert.deepEqual([answers(w), fake.runs.length], [['end'], 0]);

  // Nothing at all in hand.
  const empty = await playing({ seconds: 24, ...ONE_HEADER });
  empty.w.leaves();
  skip(empty.who, 100);
  const request = open(empty.w.job, 100);
  pass(4500);
  await stillWaits(request);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
});

test('one header: a worker that has left isn\'t waited for when nothing is in hand', async () => {
  const ways: ((w: Shed) => void)[] = [
    (w) => w.goodbye(),
    (w) => {
      w.goodbye();
      w.exit(255);
    },
    (w) => {
      w.leaves();
      reg.deleteWorker(w.worker.id);
    },
  ];
  for (const leaves of ways) {
    const { w, who } = await playing({ seconds: 24, ...ONE_HEADER });
    leaves(w);
    skip(who, 100);
    const request = open(w.job, 100);
    pass(500);
    assert.equal(await answered(request), START_AGAIN);
  }
});

test('nowhere to go: as with one header', async () => {
  const { w } = await playing({ seconds: 24, next: [] });
  w.leaves();
  pass(20_000);
  const waits = open(w.job, 6);
  pass(3000);
  await stillWaits(waits);
  pass(1000);
  assert.equal(await answered(waits), START_AGAIN);

  const back = await playing({ seconds: 24, next: [] });
  back.w.leaves();
  pass(22_000);
  back.w.returns();
  assert.deepEqual([answers(back.w), back.w.starts().length, back.w.job.failed], [['keep'], 1, null]);
});

/* ---------------------------------- the run is over ---------------------------------- */

test('after 60 s the run is lost; a film with one header still goes on there when the worker is back', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6, 19);
  // Part 20 may be on its way.
  await gives(w, 21);
  const run = procOf(w.job);
  w.leaves();
  pass(59_500);
  assert.equal(run.exited, false);
  pass(500);
  assert.equal(run.exited, true);
  assert.equal(said(w.job, /ended the run from part 0 after part 21 \(its worker has been away for 60 s\)/).length, 1);
  pass(5000);
  assert.deepEqual([w.job.failed, w.starts().length], [null, 1]);
  // The worker doesn't know that yet.
  w.returns();
  assert.deepEqual(answers(w), ['end']);
  // At the next look, and not a second later as for a part that is only late.
  pass(500);
  assert.deepEqual([w.first(), w.job.entry.entryId, fake.runs.length], [[0, 20], 'Garage', 0]);
  await gives(w, 20, 20, 'next run');
  await ask(w.job, 20);
});

test('time in which the server stood still doesn\'t count for the 60 s', async () => {
  const { w } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6, 19);
  const run = procOf(w.job);
  w.leaves();
  pass(50_000);
  const { now } = filmTiming;
  filmTiming.now = () => now() + 3_600_000;
  // (Nor does its player watch on without it: that is another matter.)
  w.job.opts.film!.hand.position(0, false, 1, filmTiming.now());
  pass(8500);
  assert.equal(run.exited, false);
  pass(1000);
  assert.equal(run.exited, true);
});

test('a wanted run that the worker no longer has starts at once', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  w.leaves();
  pass(2000);
  w.returns([]);
  // Neither a failed try nor another way there, and no reason to leave.
  assert.deepEqual([w.first(), w.job.entry.entryId, w.job.info!.hwFallback ?? null, fake.runs.length], [[0, 6], 'Garage', null, 0]);
  assert.equal(said(w.job, /to be tried again/).length, 0);
  await gives(w, 6, 6, 'next run');
  await ask(w.job, 6);

  // Nor does it wait like after a skip a moment ago, or for a part that may only be late.
  const other = await playing({ seconds: 24 });
  skip(other.who, 100);
  void open(other.w.job, 100);
  other.w.returns([]);
  assert.deepEqual(other.w.first(), [0, 100, 100]);
  const gap = await playing({ seconds: 24 });
  await gives(gap.w, 7);
  pass(500);
  gap.w.leaves();
  gap.w.returns([]);
  assert.deepEqual(gap.w.first(), [0, 6]);
});

test('a run that had failed there before its worker went: the next one starts at once as well when that is back', async () => {
  const { w } = await playing({ seconds: 24, next: [] });
  w.exit(1);
  pass(5000);
  assert.deepEqual(w.first(), [0], 'nobody waits for a part');
  w.leaves();
  pass(1000);
  assert.equal(said(w.job, /: run from part /).length, 1);
  w.returns([]);
  pass(500);
  assert.deepEqual(w.first(), [0, 6]);
});

test('while its worker is gone no run is started, not even one that was to be made in another way', async () => {
  const { w } = await playing({ seconds: 24, hello: {}, ...ONE_HEADER });
  w.leaves();
  Object.assign((w.job as unknown as { film: object }).film, { nextWhy: 'faster' });
  void open(w.job, 6);
  pass(4000);
  assert.equal(said(w.job, /: run from part /).length, 1);
});

test('ten times in a row the worker no longer has the run: the film isn\'t given up', async () => {
  const { w, fake } = await playing({ seconds: 24 });
  for (let i = 0; i < 10; i++) {
    w.leaves();
    pass(500);
    w.returns([]);
  }
  assert.deepEqual([w.first(), w.job.failed, fake.runs.length], [[0, ...Array(10).fill(6)], null, 0]);
});

test('a card that failed on a worker that is still there isn\'t started again', async () => {
  const { w, fake } = await playing({ seconds: 24, ...ONE_HEADER });
  w.exit(1);
  pass(10_000);
  assert.equal(w.starts().length, 1);
  // Nor when its worker goes, and is back.
  w.leaves();
  pass(2000);
  w.returns();
  pass(8000);
  const request = open(w.job, 6);
  await stillWaits(request);
  pass(4000);
  assert.equal(await answered(request), START_AGAIN);
  assert.deepEqual([w.starts().length, fake.runs.length], [1, 0]);
});

test('its last part was made just before the drop: nothing is made any more, and the worker hears that the run is over', async () => {
  const { w, fake } = await playing({ seconds: 24, durationSec: 40 });
  await gives(w, 6, 9);
  const run = procOf(w.job);
  w.leaves();
  await w.put('list', listOf(Object.fromEntries(Array.from({ length: 10 }, (_, n) => [n, 4]))));
  pass(500);
  assert.deepEqual([run.exited, w.job.busy], [true, false]);
  pass(80_000);
  w.returns();
  pass(500);
  assert.deepEqual([answers(w), w.starts().length, fake.runs.length, w.job.failed], [['end'], 1, 0, null]);
  await ask(w.job, 9);
});

test('it came to parts that are finished already just before the drop: its run ends, and none begins while the worker is away', async () => {
  const { w, who } = await playing({ seconds: 24, ...ONE_HEADER });
  skip(who, 100);
  void open(w.job, 100);
  await gives(w, 100, 109);
  skip(who, 97);
  void open(w.job, 97);
  pass(500);
  await gives(w, 97, 99);
  assert.deepEqual(w.first(), [0, 100, 97]);
  const run = procOf(w.job);
  w.leaves();
  await w.put('list', listOf({ 97: 4, 98: 4, 99: 4 }));
  pass(500);
  assert.equal(run.exited, true);
  assert.equal(said(w.job, /it has come to a finished part/).length, 1);
  pass(10_000);
  assert.equal(said(w.job, /: run from part /).length, 3);
  // It goes on behind them.
  w.returns([run.jobId]);
  pass(500);
  assert.deepEqual([answers(w), w.first()], [['end'], [0, 100, 97, 110]]);
});

/* ------------------------------- what nobody does meanwhile ------------------------------- */

test('while its worker is away it isn\'t stuck, and has no gap', async () => {
  const stuck = await playing({ seconds: 80, ...ONE_HEADER });
  const run = procOf(stuck.w.job);
  void open(stuck.w.job, 20);
  pass(1000);
  stuck.w.leaves();
  pass(25_000);
  assert.equal(run.exited, false, 'somebody has waited for more than 20 s');
  stuck.w.returns();
  void open(stuck.w.job, 20);
  // From here on it counts again, and the time before that as well.
  pass(18_500);
  assert.equal(run.exited, false);
  pass(1500);
  assert.deepEqual([said(stuck.w.job, /nothing new for 2\d s/).length, stuck.w.first()], [1, [0, 20]]);

  // It had made nothing for long before that, but nobody waited.
  const idle = await playing({ seconds: 80, ...ONE_HEADER });
  pass(25_000);
  const quiet = procOf(idle.w.job);
  idle.w.leaves();
  void open(idle.w.job, 20);
  pass(4000);
  assert.equal(quiet.exited, false);

  const { w } = await playing({ seconds: 80, ...ONE_HEADER });
  w.leaves();
  await gives(w, 21);
  pass(25_500);
  assert.deepEqual([procOf(w.job).exited, said(w.job, /: run from part /).length], [false, 1]);
  w.returns();
  pass(500);
  assert.deepEqual(w.first(), [0]);
  pass(1000);
  assert.deepEqual(w.first(), [0, 20]);
});

test('a film that its worker converts too slowly gets the faster setting when the worker is back, not while it is away', async () => {
  const { w } = await playing({ seconds: 80, next: [] });
  const run = procOf(w.job);
  for (let n = 20; n < 28; n++) {
    pass(6000);
    await gives(w, n);
  }
  w.leaves();
  pass(25_000);
  void open(w.job, 28);
  pass(1000);
  assert.deepEqual([run.exited, said(w.job, /faster setting/).length], [false, 0]);
  w.returns();
  pass(500);
  assert.deepEqual([w.first(), said(w.job, /faster setting from part 28 on/).length], [[0, 28], 1]);
});

test('while its worker is away a film makes no room, and asks for none', async () => {
  const { w } = await playing({ seconds: 80, ...ONE_HEADER });
  const who = player();
  const second = filmJob({ ...FMP4, film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 19);
  await second.initSegment();
  await take(second, who, 0, 19);
  plays(who);
  const runs = [procOf(w.job), procOf(second)];
  const standing = () => runs.map((run) => run.toStandStill);
  pass(500);
  assert.deepEqual(standing(), [false, false]);
  w.leaves();
  // Its player has nothing any more, and waits.
  skip(who, 100);
  void open(second, 100);
  pass(4000);
  assert.deepEqual(standing(), [false, false]);
  w.returns(runs.map((run) => run.jobId));
  pass(500);
  assert.deepEqual([standing()[0], w.first()], [true, [0, 0, 100]]);
});

test('the part that was being made when its worker went isn\'t timed', async () => {
  const { w } = await playing({ seconds: 24 });
  const speed = (w.job as unknown as { film: { speed: InstanceType<typeof DelayMeter> } }).film.speed;
  for (let n = 6; n < 11; n++) {
    pass(2000);
    await gives(w, n);
    pass(0);
    await ask(w.job, n);
  }
  const before = speed.averageUpTo(16);
  assert.equal(before, 2);
  w.leaves();
  pass(4000);
  w.returns();
  pass(4000);
  await gives(w, 11);
  await ask(w.job, 11);
  assert.equal(speed.averageUpTo(16), before);
  pass(1000);
  await gives(w, 12);
  await ask(w.job, 12);
  assert.ok(speed.averageUpTo(16)! > before, 'the next one is');
});

test('a part that the worker\'s list calls short waits for the word that the run has ended there', async () => {
  const short = listOf({ 0: 4, 1: 4, 2: 4, 3: 4, 4: 4, 5: 4, 6: 1.5 });
  const { w } = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(w, 6);
  await w.put('list', short);
  w.leaves();
  const request = open(w.job, 6);
  pass(4000);
  await stillWaits(request);
  // Its source had dropped out there.
  w.returns([]);
  await until('the next run', () => w.starts().length === 2);
  assert.deepEqual([w.first(), w.job.segmentExists(6)], [[0, 6], false]);
  await gives(w, 6, 6, 'next run');
  assert.match((await answered(request))!, /^part 6 by the next run /);

  // Nor does it count as in hand.
  const dry = await playing({ seconds: 24, ...ONE_HEADER });
  await gives(dry.w, 6);
  await dry.w.put('list', short);
  left(dry.who, 6, 0.5);
  dry.w.leaves();
  const last = open(dry.w.job, 6);
  pass(4500);
  await stillWaits(last);
  pass(500);
  assert.equal(await answered(last), START_AGAIN);
});

test('a prepared film waits for its worker', async () => {
  const w = await workerJob('Prepared', { film: player() }, { runs: [] });
  still();
  (w.job as unknown as { chain: object[] }).chain.push(softwareTarget());
  const fake = fakeConverter();
  w.job.hold(2);
  w.job.start(0);
  w.leaves();
  pass(20_000);
  assert.deepEqual([from(fake), w.job.failed], [[], null]);
  w.returns();
  assert.deepEqual([answers(w), w.starts().length], [['keep'], 1]);
});

const LADDER: HlsRendition[] = [720, 480].map((height, id) => ({ id, height, width: Math.round((height * 16) / 9), videoKbps: 4000 - id * 1500, bandwidth: 4_500_000 - id * 1_500_000, label: `${height}p` }));

test('Auto: a quality that its player leaves while the worker is away ends, and moves nowhere', async () => {
  still();
  const w = await workerJob('Both', {}, { runs: [] });
  const [entry] = (w.job as unknown as { chain: object[] }).chain;
  const who = player();
  const fake = fakeConverter();
  const m = createRenditionManager(`film-${process.pid}-left`, { ...FILM, film: who }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  // (The list is made with the job, and a worker without a report isn't on it.)
  const first = m.activeJob as unknown as typeof w.job;
  const { createJob } = m.o;
  Object.assign(m.o, { createJob: (...o: Parameters<typeof createJob>) => Object.assign(createJob(...o), { chain: [entry, softwareTarget()] }) });
  Object.assign(first, { chain: [entry, softwareTarget()] });
  await until('the run here', () => fake.runs.length === 1);
  // From part 100 on the worker converts it.
  skip(who, 100);
  void m.segment(0, 100).catch(() => {});
  await until('its run', () => w.starts().length === 1);
  await gives(w, 100, 105);
  for (let n = 100; n < 106; n++) {
    await m.segment(0, n);
    who.hand.sent(n * 4000, (n + 1) * 4000);
  }
  who.hand.position(400_000, true, 1, filmTiming.now());
  const run = procOf(first);
  w.leaves();
  pass(2000);
  void m.segment(1, 106).catch(() => {});
  assert.equal(run.exited, true);
  assert.equal(said(first, /the player has left this quality/).length > 0, true);
  pass(500);
  assert.equal(first.busy, false);
  w.returns([run.jobId]);
  assert.equal(answers(w)[0], 'end');
  pass(80_000);
  assert.equal(first.entry.entryId, 'Both');
});

test('an error in one film doesn\'t keep the others from moving when their worker goes', async () => {
  const { w } = await playing({ seconds: 24 });
  const who = player();
  const second = filmJob({ film: who });
  Object.assign(second, { chain: [...(w.job as unknown as { chain: object[] }).chain] });
  second.start(0);
  await gives(w, 0, 5);
  await take(second, who, 0, 5);
  plays(who);
  const fake = fakeConverter();
  const { hand } = w.job.opts.film!;
  hand.next = () => {
    throw new Error('this film is in trouble');
  };
  w.goodbye();
  await movedTo(fake, 6);
  assert.deepEqual([second.entry.entryId, second.failed], [SOFTWARE_ENTRY, null]);
  assert.equal(recentLogLines(5000).filter((l) => l.includes(w.job.id) && l.includes('this film is in trouble')).length, 1);
  assert.equal(w.job.entry.entryId, 'Garage');
});
