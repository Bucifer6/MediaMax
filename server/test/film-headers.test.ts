// Which run of the converter made a part, and that run's stream header (fMP4: init.mp4). Each run keeps its own, a part waits for
// the one of its run, and what a run has made without a header is made again. With the fake converter (fake-converter.mjs), with
// stand-ins (film-stand-in.ts), and with a worker whose runs the test plays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { PartStore } = await import('../src/services/partStore.ts');
const { uploadGrace } = await import('../src/services/workers/registry.ts');
const { fakeConverter, option, sleep, until } = await import('./film-fake.ts');
const { filmTiming } = await import('../src/services/transcoder.ts');
const { FMP4, ask, body, cleanup, filmJob, from, hurry, inLibrary, listOf, play, refused, said, sourceFile, workerJob } = await import('./film-jobs.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { pass, standIns } = await import('./film-stand-in.ts');
type Job = ReturnType<typeof filmJob>;
type Shed = Awaited<ReturnType<typeof workerJob>>;

const makers = (job: Job, ...parts: number[]) => parts.map((n) => (job as unknown as { film: { parts: InstanceType<typeof PartStore> } }).film.parts.madeBy(n));
/** Every header in a job's folder, with the first words of it. */
const headers = (job: Job) => Object.fromEntries(fs.readdirSync(job.dir).filter((name) => name.includes('init')).sort().map((name) => [name, fs.readFileSync(path.join(job.dir, name), 'utf8').replace(/ \.+$/, '')]));
/** A part, list or header that says which run made it. */
const by = (run: string) => `${run} `.padEnd(300, '.');
const madeIn = (job: Job, n: number) => (job.segmentExists(n) ? body(job, n).split(' ')[0] : null);
const END = '#EXT-X-ENDLIST\n';
/** Until the end of the test: what is still on its way from a worker is waited for so long, instead of 5 s. */
function graceOf(ms: number) {
  const usual = uploadGrace.ms;
  cleanup.push(() => void (uploadGrace.ms = usual));
  uploadGrace.ms = ms;
}
/** Until the end of the test, while `fails()` says so, nothing can be found out about this file of a job: too many files are open. */
function noLookAt(job: Job, name: string, fails: () => boolean) {
  const { statSync } = fs;
  cleanup.push(() => void (fs.statSync = statSync));
  fs.statSync = ((file: string, o: object) => {
    if (file === path.join(job.dir, name) && fails()) throw Object.assign(new Error('EMFILE: too many open files, stat'), { code: 'EMFILE' });
    return statSync(file, o);
  }) as unknown as typeof fs.statSync;
}
/** Skip to a part far away, so that the run at work is ended; answers that request. */
async function skipTo(w: Shed, n: number) {
  const runs = w.starts().length;
  const waiting = ask(w.job, n);
  await until('the run after the skip', () => w.starts().length === runs + 1, 2000);
  return { waiting };
}

/* ------------------------------ whose is it ------------------------------- */

test('each run has its own header, and a part says which run made it', async () => {
  fakeConverter();
  const job = filmJob(FMP4);
  job.start(0);
  await ask(job, 0);
  const served = await job.initSegment();
  await ask(job, 300);
  assert.deepEqual(headers(job), { 'init1.mp4': 'init of the run from 0', 'init2.mp4': 'init of the run from 300' });
  assert.deepEqual(makers(job, 0, 300, 5000), [1, 2, null]);
  assert.deepEqual([path.basename(served), await job.initSegment()], ['init1.mp4', served], 'the one that went out first is the film\'s');
});

test('two runs of a worker both send init.mp4: both are kept', async () => {
  const w = await workerJob('Two headers shed', FMP4);
  w.job.start(10);
  await w.put('init', by('first'));
  await w.put(10, by('first'));
  await ask(w.job, 10);
  const { waiting } = await skipTo(w, 200);
  await w.put('init', by('second'));
  await w.put(200, by('second'));
  await waiting;
  assert.deepEqual([headers(w.job), makers(w.job, 10, 200)], [{ 'init1.mp4': 'first', 'init2.mp4': 'second' }, [1, 2]]);
  for (const { args } of w.starts()) assert.deepEqual([option({ args }, '-hls_fmp4_init_filename'), path.posix.basename(args.at(-1))], ['init.mp4', 'ff.m3u8'], 'what a worker is told stays as it was');

  // What it deletes is its own as well.
  const { args } = w.starts()[1];
  assert.equal((await fetch(args.at(-1).replace('ff.m3u8', 'init.mp4'), { method: 'DELETE' })).status, 200);
  assert.deepEqual(headers(w.job), { 'init1.mp4': 'first' });
});

test('the last part of a run that got its name after the next one began belongs to the run before', () => {
  const runs = standIns();
  const job = filmJob(FMP4);
  job.start(0);
  runs[0].part(job, 0);
  void job.waitForSegment(300).catch(() => {});
  assert.deepEqual(runs.map((r) => r.from), [0, 300]);
  runs[0].part(job, 1);
  runs[1].part(job, 300);
  assert.deepEqual(makers(job, 0, 1, 300, 301), [1, 1, 2, null]);
});

test('who made a part: an upload says it; one found when a run begins, or outside its range, is of the run before', () => {
  const { dir } = filmJob();
  const store = new PartStore(dir, 'm4s');
  const made = (...parts: number[]) => parts.forEach((n) => fs.writeFileSync(store.path(n), by('a part')));
  const of = (...parts: number[]) => parts.map((n) => store.madeBy(n));
  store.begin(1, 0, null);
  made(0);
  assert.deepEqual(of(0, 1), [1, null]);
  made(1);
  store.begin(2, 300, 310);
  assert.equal(store.run, 2);
  made(2, 299, 300, 309, 310);
  assert.deepEqual(of(0, 1, 2, 299, 300, 309, 310), [1, 1, 1, 1, 2, 2, 1]);
  made(301);
  store.arrived(301, 1);
  assert.deepEqual(of(301), [1]);
  // A folder that can't be listed for a moment takes nothing of that away.
  const { readdirSync } = fs;
  cleanup.push(() => void (fs.readdirSync = readdirSync));
  fs.readdirSync = (() => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }) as unknown as typeof fs.readdirSync;
  store.refresh();
  assert.deepEqual(of(0, 300), [1, 2]);
  fs.readdirSync = readdirSync;

  assert.deepEqual(store.dropRun(1), [0, 1, 2, 299, 301, 310]);
  assert.deepEqual([store.dropRun(1), of(0, 300, 301, 309, 310), fs.readdirSync(dir).sort()], [[], [null, 2, null, 2, null], ['seg300.m4s', 'seg309.m4s']]);
  // Made again, by another one.
  store.begin(3, 0, 300);
  made(0);
  assert.deepEqual(of(0), [3]);
});

/* ---------------------------- waiting for it ------------------------------ */

test('a part that arrives before its header waits for it', async () => {
  const w = await workerJob('Late header shed', FMP4);
  w.job.start(0);
  let served = false;
  const waiting = ask(w.job, 0).then(() => void (served = true));
  await w.put(0, by('first'));
  await sleep(300);
  assert.equal(served, false);
  await w.put('init', by('first'));
  await waiting;
  assert.deepEqual([w.first(), w.killed()], [[0], 0]);
});

test('a header that takes long to arrive is waited for as long as it gets on', async () => {
  graceOf(600);
  const w = await workerJob('Slow header shed', FMP4);
  w.job.start(0);
  const waiting = ask(w.job, 0);
  const header = w.upload('init');
  cleanup.push(() => header.destroy());
  const answer = w.answer(header);
  header.write('first ');
  await w.put(0, by('first'));
  for (let i = 0; i < 7; i++) {
    await sleep(200);
    header.write('.');
  }
  assert.deepEqual([w.first(), w.killed()], [[0], 0]);
  header.end();
  assert.equal(await answer, 200);
  await waiting;
  assert.deepEqual([w.first(), w.killed(), headers(w.job)], [[0], 0, { 'init1.mp4': 'first' }]);
});

test('a late header of a run that is over is kept, a late list is not', async () => {
  const w = await workerJob('Overtaken shed', FMP4);
  w.job.start(10);
  await w.put(10, by('first'));
  const { waiting } = await skipTo(w, 200);
  for (const what of ['init', 'list'] as const) assert.equal(await w.put(what, by('first'), 1), 200);
  assert.deepEqual([headers(w.job), fs.existsSync(path.join(w.job.dir, 'ff.m3u8'))], [{ 'init1.mp4': 'first' }, false]);
  for (const what of ['init', 200] as const) await w.put(what, by('second'));
  await waiting;
  // Its part is as good as any other.
  await ask(w.job, 10);
  assert.deepEqual([w.first(), madeIn(w.job, 10)], [[10, 200], 'first']);
});

test('MPEG-TS parts wait for no header', async () => {
  graceOf(300);
  const w = await workerJob('MPEG-TS shed');
  assert.equal(w.job.segmentType, 'mpegts');
  w.job.start(0);
  await w.put(0, by('first'));
  await ask(w.job, 0);
  await sleep(1000);
  assert.deepEqual([w.first(), w.killed(), makers(w.job, 0), madeIn(w.job, 0)], [[0], 0, [1], 'first']);
});

test('a header that has been here is not lost because one look at it fails, or because it is away for a moment', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 10, FAKE_SECONDS: 100 }));
  const job = filmJob({ ...FMP4, durationSec: 100 });
  job.start(0);
  await play(job, 0, 24);
  await until('its end', () => job.exited);
  let failed = 0;
  noLookAt(job, 'init1.mp4', () => !failed++);
  await sleep(700);
  const [header, away] = ['init1.mp4', 'away'].map((name) => path.join(job.dir, name));
  fs.renameSync(header, away);
  await sleep(700);
  fs.renameSync(away, header);
  await play(job, 0, 24);
  assert.deepEqual([from(fake), makers(job, 0, 24), said(job, /is lost/)], [[0], [1, 1], []]);
});

test('whether a header is here can\'t be told for a while: its parts wait, and nothing is thrown away', async () => {
  graceOf(300);
  const w = await workerJob('Crowded shed', { ...FMP4, durationSec: 100 });
  let failing = true;
  noLookAt(w.job, 'init1.mp4', () => failing);
  w.job.start(23);
  for (const what of ['init', 23, 24] as const) await w.put(what, by('first'));
  await w.put('list', listOf({ 23: 4, 24: 4 }) + END);
  w.exit();
  let served = false;
  const waiting = ask(w.job, 23).then(() => void (served = true));
  // Nothing more of the run is taken by then, so its header would be lost if it weren't here.
  await sleep(1500);
  assert.deepEqual([served, w.first(), madeIn(w.job, 23), madeIn(w.job, 24)], [false, [23], 'first', 'first']);
  failing = false;
  await waiting;
  await ask(w.job, 24);
  assert.deepEqual([w.first(), makers(w.job, 23, 24)], [[23], [1, 1]]);
});

/* -------------------------------- it is lost ------------------------------ */

test('a run that ended without its header: one new run makes its parts again', async () => {
  // Here: it has nothing in it. (A film of 20 s, so that the run comes to its end.)
  const fake = fakeConverter((run) => ({ FAKE_PART_MS: 20, FAKE_SECONDS: 20, ...(run === 1 ? { FAKE_HEADER: '' } : {}) }));
  const job = filmJob({ ...FMP4, durationSec: 20 });
  job.start(0);
  await play(job, 0, 4);
  assert.deepEqual([from(fake), fake.parts, makers(job, 0, 4), job.failed], [[0, 0], [0, 1, 2, 3, 4, 0, 1, 2, 3, 4], [2, 2], null]);

  // On a worker: it never came. That is known when nothing of the run can come any more.
  graceOf(600);
  const w = await workerJob('Lost header shed', { ...FMP4, durationSec: 100 });
  w.job.start(23);
  const waiting = ask(w.job, 23);
  for (const n of [23, 24]) await w.put(n, by('first'));
  await w.put('list', listOf({ 23: 4, 24: 4 }) + END);
  const t = Date.now();
  w.exit();
  await until('the run that makes them again', () => w.starts().length === 2, 3000);
  assert.ok(Date.now() - t >= 550, `${Date.now() - t} ms`);
  for (const what of ['init', 23, 24] as const) await w.put(what, by('second'));
  await waiting;
  await w.put('list', listOf({ 23: 4, 24: 4 }) + END);
  w.exit();
  await play(w.job, 23, 24);
  await sleep(1500);
  assert.deepEqual([w.first(), madeIn(w.job, 23), madeIn(w.job, 24), headers(w.job), w.job.failed], [[23, 23], 'second', 'second', { 'init2.mp4': 'second' }, null]);
});

test('a worker\'s header is lost while its run goes on: the run is ended after 5 s, and one new run makes its parts again', async () => {
  assert.equal(uploadGrace.ms, 5000);
  graceOf(600);
  const w = await workerJob('Headless shed', FMP4);
  w.job.start(0);
  await w.put(0, by('first'));
  const t = Date.now();
  await w.put('list', listOf({ 0: 4, 1: 4 }));
  // The player is further on than the first part, and that is where the next run begins.
  const waiting = ask(w.job, 1);
  await until('the next run', () => w.starts().length === 2, 3000);
  assert.ok(Date.now() - t >= 550, `${Date.now() - t} ms`);
  assert.deepEqual([w.first(), w.killed(), madeIn(w.job, 0)], [[0, 1], 1, null]);
  // What still comes of the first one is of no use without a header.
  assert.equal(await w.put(1, by('first'), 1), 200);
  assert.equal(madeIn(w.job, 1), null);
  for (const what of ['init', 1] as const) await w.put(what, by('second'));
  await waiting;
  await sleep(1300);
  assert.deepEqual([w.first(), w.killed(), madeIn(w.job, 1), makers(w.job, 1)], [[0, 1], 1, 'second', [2]]);
  assert.deepEqual(said(w.job, /Conversion .*header/).map((l) => l.replace(/^.*Conversion \S+: /, '')), ['ended the run from part 0 after part 0 (its header has not come)', 'the header of run 1 is lost, so what it has made is made again (parts 0 to 0)']);
});

/** A run on this server (a stand-in) makes these parts, and its header has so far come out empty. */
function headless(job: Job, run: ReturnType<typeof standIns>[number], ...parts: number[]) {
  for (const n of parts) run.part(job, n);
  fs.writeFileSync(path.join(job.dir, 'init1.mp4'), '');
}

test('the same on this server, with a header that has nothing in it, while the run goes on and on', async () => {
  const runs = standIns();
  const job = filmJob(FMP4);
  job.start(0);
  const waiting = ask(job, 1);
  // Nothing can be said about its header while it hasn't made a part.
  pass(20_000);
  headless(job, runs[0], 0);
  pass(4500);
  runs[0].part(job, 1);
  assert.deepEqual(runs.map((r) => r.from), [0]);
  pass(1000);
  assert.deepEqual([runs.map((r) => r.from), runs[0].sent, madeIn(job, 0), madeIn(job, 1)], [[0, 1], ['SIGKILL'], null, null]);
  runs[1].part(job, 1);
  await waiting;
  pass(10_000);
  assert.deepEqual([runs.length, makers(job, 1), headers(job)], [2, [2], { 'init1.mp4': '', 'init2.mp4': 'header' }]);
  assert.deepEqual(said(job, /Conversion .*header/).map((l) => l.replace(/^.*Conversion \S+: /, '')), ['ended the run from part 0 after part 1 (its header has not come)', 'the header of run 1 is lost, so what it has made is made again (parts 0 to 1)']);
});

test('a header on this server that is written in those 5 s is the run\'s', async () => {
  const runs = standIns();
  const job = filmJob(FMP4);
  job.start(0);
  const waiting = ask(job, 0);
  headless(job, runs[0], 0);
  pass(4500);
  fs.writeFileSync(path.join(job.dir, 'init1.mp4'), by('late'));
  await waiting;
  pass(10_000);
  assert.deepEqual([runs.length, makers(job, 0), headers(job)], [1, [1], { 'init1.mp4': 'late' }]);
});

test('time in which a run on this server stands still doesn\'t count for its header', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  const job = filmJob(FMP4);
  job.start(0);
  job.hold(1);
  headless(job, runs[0], 0, 1);
  pass(2000);
  assert.deepEqual(runs[0].sent, ['SIGSTOP']);
  pass(60_000);
  assert.equal(runs.length, 1);
  // Play.
  const waiting = ask(job, 0);
  assert.deepEqual(runs[0].sent, ['SIGSTOP', 'SIGCONT']);
  pass(3000);
  assert.equal(runs.length, 1);
  pass(3000);
  assert.deepEqual(runs.map((r) => r.from), [0, 0]);
  runs[1].part(job, 0);
  await waiting;
});

test('parts without a header are none in hand: a fast run isn\'t paused with them while the player waits, so its header is found to be lost', async () => {
  const runs = standIns();
  conversionTest.pause = 'signals';
  const job = filmJob(FMP4);
  job.start(0);
  const waiting = ask(job, 0);
  headless(job, runs[0], ...Array(60).keys());
  pass(4500);
  assert.deepEqual([runs[0].sent, runs.length], [[], 1]);
  pass(1000);
  assert.deepEqual(runs.map((r) => r.from), [0, 0]);
  runs[1].part(job, 0);
  await waiting;
});

test('the header of an earlier run is lost: only its parts are made again, when the player comes back to them', async () => {
  graceOf(500);
  const w = await workerJob('Forgetful shed', FMP4);
  w.job.start(10);
  for (const n of [10, 11]) await w.put(n, by('first'));
  const { waiting } = await skipTo(w, 200);
  for (const what of ['init', 200] as const) await w.put(what, by('second'));
  await waiting;
  await until('its parts to go', () => madeIn(w.job, 10) === null && madeIn(w.job, 11) === null, 2000);
  assert.deepEqual([w.first(), w.killed(), madeIn(w.job, 200)], [[10, 200], 1, 'second'], 'the run at work goes on');
  const back = await skipTo(w, 10);
  for (const what of ['init', 10] as const) await w.put(what, by('third'));
  await back.waiting;
  assert.deepEqual([w.first(), makers(w.job, 10, 200)], [[10, 200, 10], [3, 2]]);
});

// (Parts without a header are no progress, whether the run goes on after them or has made the film's last one.)
for (const ends of [false, true]) {
  test(`one run after the other without its header${ends ? ', each to the end of the film' : ''}: from the second on they have failed, and the film is given up`, async () => {
    graceOf(60_000);
    hurry();
    const w = await workerJob(`Hopeless shed ${ends}`, { ...FMP4, durationSec: 100 });
    w.job.start(22);
    const waiting = assert.rejects(ask(w.job, 22), { statusCode: 410, code: 'conversion_failed' });
    for (let run = 1; run <= 4; run++) {
      await until(`run ${run}`, () => w.starts().length === run);
      // The header is due when all of this has arrived, and not a moment before: how long that takes here is no matter.
      uploadGrace.ms = 60_000;
      for (const n of ends ? [22, 23, 24] : [22, 23]) await w.put(n, by(`run-${run}`));
      if (ends) {
        await w.put('list', listOf({ 22: 4, 23: 4, 24: 4 }) + END);
        w.exit();
        await until(`the end of run ${run}`, () => w.job.exited);
      }
      uploadGrace.ms = 0;
    }
    await waiting;
    assert.deepEqual([w.first(), madeIn(w.job, 22)], [[22, 22, 22, 22], null]);
    // (With `ends` the server may end a run too, but only because it has the film's last part, right before the run is over by itself.)
    assert.equal(said(w.job, /ended the run .*its header has not come/).length, ends ? 0 : 4);
    if (!ends) assert.equal(w.killed(), 4);
  });
}

test('a film that was given up gets another try at parts that are there without a header, too', async () => {
  // Nothing is known about the header until long after that.
  graceOf(60_000);
  hurry();
  const w = await workerJob('Returning shed', FMP4);
  w.job.start(10);
  for (const n of [10, 11]) await w.put(n, by('first'));
  const waiting = refused(w.job, 200, 410, 'conversion_failed');
  for (let run = 2; run <= 4; run++) {
    await until(`run ${run}`, () => w.starts().length === run);
    w.say('Conversion failed!\n');
    w.exit(1);
  }
  await waiting;
  // Still not where the last run failed.
  await refused(w.job, 200, 410, 'conversion_failed');
  assert.deepEqual([w.first(), madeIn(w.job, 10), madeIn(w.job, 11)], [[10, 200, 200, 200], 'first', 'first']);
  const back = ask(w.job, 10);
  uploadGrace.ms = 0;
  await until('the run that makes them again', () => w.starts().length === 5);
  for (const what of ['init', 10] as const) await w.put(what, by('fifth'));
  await back;
  assert.deepEqual([w.first().at(-1), makers(w.job, 10), w.job.failed], [10, [5], null]);
});

for (const source of [false, true]) {
  test(`a run that fails and has lost its header as well has failed once: the film is given up after as many tries as without that${source ? ' (its film can\'t be read)' : ''}`, async () => {
    graceOf(200);
    let later = 0;
    filmTiming.now = () => performance.now() * 5 + later;
    const input = inLibrary(sourceFile());
    const w = await workerJob(`Failing shed ${source}`, { ...FMP4, durationSec: 100, input });
    if (source) fs.rmSync(input);
    w.job.start(22);
    const waiting = assert.rejects(ask(w.job, 22), { statusCode: 410, code: 'conversion_failed' });
    for (let run = 1; run <= 3; run++) {
      await until(`run ${run}`, () => w.starts().length === run, 5000);
      // A source gets two minutes to come back.
      if (source && run > 1) later += 65_000;
      for (const n of [22, 23]) await w.put(n, by(`run-${run}`));
      if (source) assert.equal(await w.read(), 404);
      w.say(source ? 'Error during demuxing: Input/output error\n' : 'Conversion failed!\n');
      w.exit(1);
    }
    await until('it to be given up', () => !!w.job.failed, 3000);
    await waiting;
    assert.deepEqual([w.first(), headers(w.job)], [[22, 22, 22], {}]);
  });
}
