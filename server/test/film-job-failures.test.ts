// What a film's conversion does when things go wrong: a converter that hangs, parts that are cut short, a film that ends
// before its file says so, a source that is away, a converter that fails or can't be started. (A full disk:
// film-disk-full.test.ts.) With the fake converter (fake-converter.mjs); the limits are shortened and long waits are
// jumps of the clock (filmTiming).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { converterSpawn, filmEnd, filmEndNow, filmTiming } = await import('../src/services/transcoder.ts');
const { SOFTWARE_ENTRY, jobLoad, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { begins, fakeConverter, option, sleep, twice, until } = await import('./film-fake.ts');
const { CARD, FILM, FMP4, ask, body, counted, filmJob, from, hurry, listOf, onCard, play, refused, said, sourceFile, stuckAfter, workerJob } = await import('./film-jobs.ts');

/** How far the film jobs' clock has been put forward, in ms. */
let ahead = 0;
beforeEach(() => {
  ahead = 0;
  filmTiming.now = () => performance.now() + ahead;
});

/* ---------------------------------- stuck -------------------------------- */

test('a converter that hangs is restarted once, at the part somebody waits for', async () => {
  stuckAfter(1000);
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_HANG_AT: 4 } : {}));
  const job = filmJob();
  job.start(0);
  await play(job, 0, 3);
  // Nobody waits: a run that stands still harms nobody.
  await sleep(1500);
  assert.deepEqual(from(fake), [0]);
  const waited = await ask(job, 4);
  assert.ok(waited < 2500, `${waited} ms`);
  await play(job, 5, 12);
  assert.deepEqual(from(fake), [0, 4]);
  assert.deepEqual(twice(fake.parts), []);
  assert.equal(said(job, /ended the run .*nothing new for/).length, 1, 'said once');
});

test('slow is not stuck: a run that gets on is left alone, however long it takes for several parts', async () => {
  stuckAfter(700, 1500);
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 600, FAKE_PART_MS: 450, FAKE_SLOW_AT: '4:1100' }));
  const job = filmJob();
  job.start(0);
  // Part 4 takes longer than the limit, but not three times the slowest part before it.
  await play(job, 0, 5);
  assert.deepEqual(from(fake), [0]);
});

test('paused time does not count', async () => {
  stuckAfter(600);
  const fake = fakeConverter();
  const job = filmJob();
  job.start(10);
  job.hold(12);
  await until('its first parts', () => fs.existsSync(job.segmentPath(12)));
  await sleep(1800);
  job.release();
  await play(job, 10, 20);
  assert.deepEqual(from(fake), [10]);
});

test('a converter that hangs every time: one restart, then three failures, then the film is given up', async () => {
  hurry();
  stuckAfter(1000);
  const fake = fakeConverter(() => ({ FAKE_HANG_AT: 0 }));
  const job = filmJob();
  job.start(0);
  await refused(job, 0, 410, 'conversion_failed');
  assert.deepEqual(from(fake), [0, 0, 0, 0], 'the first, its restart, and two tries more');
});

test('a worker is only stuck when nothing at all arrives from it', async () => {
  stuckAfter(1200);
  const w = await workerJob('Slow shed');
  w.job.start(0);
  const waiting = ask(w.job, 0);
  // One part in small pieces, over more than twice the time.
  const req = w.upload(0);
  for (let i = 0; i < 9; i++) {
    req.write('x'.repeat(200));
    await sleep(300);
  }
  // What the converter there says counts too.
  for (let i = 0; i < 6; i++) {
    w.say('[libx264 @ 0x1] a word\n');
    await sleep(300);
  }
  assert.equal(w.starts().length, 1);
  req.end();
  await waiting;
});

test('a worker from which nothing arrives is started again once', async () => {
  stuckAfter(700);
  const w = await workerJob('Silent shed');
  w.job.start(0);
  const waiting = ask(w.job, 0);
  await until('the restart', () => w.starts().length === 2, 3000);
  w.upload(0).end('x'.repeat(200));
  await waiting;
  await sleep(1200);
  assert.deepEqual(w.first(), [0, 0], 'nobody waits any more');
});

test('a worker\'s part before a finished stretch is made again when it was cut short, and kept when it is as short again', async () => {
  const w = await workerJob('Short shed');
  /** The worker's parts, and its own list of them with their lengths. */
  const upload = (parts: Record<number, number>) => {
    for (const n of Object.keys(parts)) fs.writeFileSync(w.job.segmentPath(Number(n)), `part ${n}, ${parts[Number(n)]} s`);
    fs.writeFileSync(path.join(w.job.dir, 'ff.m3u8'), listOf(parts));
  };
  w.job.start(20);
  upload({ 20: 4, 21: 4, 22: 4 });
  await ask(w.job, 22);
  const waiting = ask(w.job, 17);
  assert.deepEqual(w.first(), [20, 17]);
  // It doesn't stop by itself: it is ended as soon as it gets there, before it could say how it ended.
  upload({ 17: 4, 18: 4, 19: 2.5 });
  await waiting;
  await until('part 19 to be made again', () => w.starts().length === 3, 2000);
  assert.deepEqual([w.first(), fs.existsSync(w.job.segmentPath(19))], [[20, 17, 19], false]);
  upload({ 19: 2.5 });
  await until('the run after it', () => w.starts().length === 4, 2000);
  assert.deepEqual([w.first(), fs.existsSync(w.job.segmentPath(19))], [[20, 17, 19, 23], true]);
});

/* -------------------------------- cut short ------------------------------- */

test('a part that is cut short is made again', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_SHORT_AT: '12:1.2' } : {}));
  const job = filmJob();
  job.start(10);
  await until('the first run to end', () => fake.ends.length === 1);
  await begins('the next one', fake, 2, 1500);
  await play(job, 10, 16);
  assert.deepEqual(from(fake), [10, 12]);
  assert.match(body(job, 12), /^part 12 of the run from 12 /);
  assert.deepEqual(twice(fake.parts), [12]);
});

test('a request that waits for a part that is cut short gets the whole one, also when the run takes a moment to end', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_SHORT_AT: '12:1.2', FAKE_LINGER_MS: 400 } : {}));
  const job = filmJob();
  job.start(8);
  await play(job, 8, 13);
  assert.match(body(job, 12), /of the run from 12 /);
  assert.deepEqual(from(fake), [8, 12]);
  // Only for a moment: a run that goes on for long after such a part must not keep it from the player.
  fakeConverter(() => ({ FAKE_SHORT_AT: '12:1.2', FAKE_LINGER_MS: 5000 }));
  const slow = filmJob();
  slow.start(12);
  assert.ok((await ask(slow, 12)) < 3000);
});

test('a converter that writes its list at that moment doesn\'t get a part that is cut short to the player', async (t) => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_SHORT_AT: '12:1.2', FAKE_LINGER_MS: 400 } : {}));
  const job = filmJob();
  // On Windows a list can't be opened while the next one takes its place: here whoever reads it twice in one go finds that.
  const { readFileSync } = fs;
  let readNow = false;
  let refusals = 0;
  t.mock.method(fs, 'readFileSync', ((file: fs.PathOrFileDescriptor, ...rest: [never]) => {
    const list = typeof file === 'string' && path.dirname(file) === job.dir && file.endsWith('.m3u8') && !fake.ends.length;
    if (list && readNow) {
      refusals++;
      throw Object.assign(new Error(`EPERM: operation not permitted, open '${file}'`), { code: 'EPERM' });
    }
    const text = readFileSync(file, ...rest);
    if (list) {
      readNow = true;
      queueMicrotask(() => (readNow = false));
    }
    return text;
  }) as typeof fs.readFileSync);
  job.start(11);
  await play(job, 11, 12);
  assert.match(body(job, 12), /of the run from 12 /, 'the whole one, from the second run');
  assert.equal(refusals, 0, 'one look, one list');
});

test('a part that is cut short and gets its name between two looks for it doesn\'t get to the player', async (t) => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_SHORT_AT: '12:1.2', FAKE_LINGER_MS: 400 } : {}));
  const job = filmJob();
  // The request's own look comes a moment too early, and the next one, right after that, finds it. Its list doesn't have it yet
  // then. (Until that has happened step() doesn't see the part: it would take it in, and there would be nothing between two looks.)
  const { statSync, readFileSync } = fs;
  const looks = job as unknown as { step(): void };
  const step = looks.step.bind(job);
  let inStep = 0;
  looks.step = () => {
    inStep++;
    try {
      step();
    } finally {
      inStep--;
    }
  };
  let missed = 0;
  let justMissed = false;
  t.mock.method(fs, 'statSync', ((file: fs.PathLike, o?: fs.StatSyncOptions) => {
    const found = statSync(file, o);
    if (!found || file !== job.segmentPath(12) || missed) return found;
    if (inStep) return undefined;
    missed++;
    justMissed = true;
    queueMicrotask(() => (justMissed = false));
    return undefined;
  }) as typeof fs.statSync);
  t.mock.method(fs, 'readFileSync', ((file: fs.PathOrFileDescriptor, ...rest: [never]) => {
    const text: unknown = readFileSync(file, ...rest);
    return justMissed && typeof text === 'string' && String(file).endsWith('.m3u8') ? text.replace(/#EXTINF:[^\n]*\nseg12\.ts\n(#EXT-X-ENDLIST\n)?/, '') : text;
  }) as typeof fs.readFileSync);
  job.start(11);
  await play(job, 11, 12);
  assert.equal(missed, 1, 'the request\'s look missed it');
  assert.match(body(job, 12), /of the run from 12 /);
  assert.deepEqual(from(fake), [11, 12]);
});

test('a part before a finished stretch that is as short the second time is kept', async () => {
  const fake = fakeConverter((run) => (run === 1 ? {} : { FAKE_SHORT_AT: '19:2.5' }));
  const job = filmJob();
  job.start(20);
  await until('parts 20 to 25', () => fs.existsSync(job.segmentPath(25)));
  await play(job, 15, 26);
  await sleep(700);
  assert.deepEqual(from(fake).filter((n) => n < 20), [15, 19], 'one run more than without it');
  assert.equal(filmEnd(FILM.input), null);
});

test('a place where the file can never be read: that part stays short, and the film goes on after it', async () => {
  const fake = fakeConverter(() => ({ FAKE_SHORT_AT: '12:1.2', FAKE_MESSAGE: 'Read error at pos. 123456 (0x1e240)' }));
  const job = filmJob();
  job.start(8);
  await play(job, 8, 20);
  assert.deepEqual(from(fake), [8, 12, 13]);
});

/* ------------------------------- the real end ----------------------------- */

test('a film that ends at 81 s although its file says 100: the parts after it are past the end, and that is remembered', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 81 }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(0);
  await play(job, 0, 20);
  const t = Date.now();
  await refused(job, 21, 416, 'past_end');
  assert.ok(Date.now() - t < 1000, `${Date.now() - t} ms`);
  await refused(job, 24, 416, 'past_end');
  await refused(job, 25, 404, 'not_found');
  assert.ok(fake.runs.length <= 5, `runs from ${from(fake)}`);
  await until('its end to be known', () => filmEnd(input) === 81);
  assert.deepEqual([job.failed, ...counted(job)], [null, false, 0], 'and it is done');
  const runs = fake.runs.length;
  await sleep(700);
  assert.equal(fake.runs.length, runs);
  // Another quality of it, or the next start.
  const next = filmJob({ input, durationSec: 100 });
  next.start(24);
  await ask(next, 20);
  await refused(next, 21, 416, 'past_end');
  assert.deepEqual(from(fake).slice(runs), [20], 'its last part is what is made');
  // The file is replaced by another one.
  assert.equal(await filmEndNow(input), 81);
  fs.writeFileSync(input, 'the whole film');
  assert.equal(await filmEndNow(input), null);
  assert.equal(filmEnd(input), null);
});

test('a film that ends exactly where a part ends, and one that is skipped past its end', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 80 }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(15);
  await play(job, 15, 19);
  await refused(job, 20, 416, 'past_end');
  await until('its end to be known', () => filmEnd(input) === 80);
  assert.deepEqual(from(fake), [15, 20, 20]);

  // Nothing says where the end is (this source isn't a film): only this conversion knows that it is before part 23.
  const other = sourceFile();
  const skipped = filmJob({ input: other, durationSec: 100 });
  skipped.start(2);
  await ask(skipped, 2);
  await refused(skipped, 23, 416, 'past_end');
  assert.ok((await ask(skipped, 5)) < 2000, 'back into the film');
  assert.equal(filmEnd(other), null);
  assert.equal(said(job, /disk/).length + said(skipped, /disk/).length, 0);
});

test('fMP4: the init segment of a start past the end answers the same', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 80 }));
  const job = filmJob({ ...FMP4, input: sourceFile(), durationSec: 100 });
  assert.equal(job.segmentType, 'fmp4');
  job.start(23);
  await assert.rejects(job.initSegment(), { statusCode: 416, code: 'past_end' });
});

test('a last part of six hundredths of a second is served', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 40.06 }));
  const job = filmJob({ durationSec: 40.06 });
  job.start(5);
  await play(job, 5, 10);
  await until('the run to end', () => job.exited);
  await sleep(700);
  assert.deepEqual([from(fake), job.failed, job.busy], [[5], null, false]);
});

test('runs that make nothing because the file can\'t be read never find an end', async () => {
  filmTiming.requestMs = 2500;
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 40, FAKE_MESSAGE: '[in#0/matroska,webm @ 0x55d] Error during demuxing: Input/output error' }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(5);
  await play(job, 5, 9);
  await refused(job, 10, 503, 'not_ready');
  await refused(job, 10, 503, 'not_ready');
  assert.ok(fake.runs.filter((r) => r.from === 10).length >= 2, `runs from ${from(fake)}`);
  assert.deepEqual([filmEnd(input), job.failed], [null, null]);
});

test('nothing at all in the file: it could not be converted, rather than a film without a length', async () => {
  hurry();
  fakeConverter(() => ({ FAKE_SECONDS: 0 }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(0);
  await refused(job, 0, 410, 'conversion_failed');
  assert.equal(filmEnd(input), null);
});

/* ------------------------------- trying again ----------------------------- */

test('a converter that fails three times in the same way: the film is given up within 6 s', async () => {
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'Error while opening encoder - maybe incorrect parameters' }));
  const job = filmJob();
  job.start(0);
  const t = Date.now();
  await refused(job, 0, 410, 'conversion_failed');
  assert.ok(Date.now() - t < 6000, `${Date.now() - t} ms`);
  assert.equal(fake.runs.length, 3);
  assert.deepEqual(counted(job), [false, 0], 'it holds no place any more');
  const again = Date.now();
  await refused(job, 0, 410, 'conversion_failed');
  assert.ok(Date.now() - again < 200, 'at once from now on');
  assert.equal(said(job, /WARN.*failed: Error while opening encoder/i).length, 1);
});

test('an init segment is refused like a part', async () => {
  hurry();
  fakeConverter(() => ({ FAKE_FAIL_AT: 0 }));
  const job = filmJob(FMP4);
  job.start(0);
  await assert.rejects(job.initSegment(), { statusCode: 410, code: 'conversion_failed' });
});

const AWAY = `[in#0 @ 0x55d4c0] Error opening input: No such file or directory\nError opening input file ${FILM.input}.`;

test('a source that is there again at the second try plays on', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: AWAY } : {}));
  const job = filmJob();
  job.start(0);
  const t = await ask(job, 0);
  assert.ok(t < 3000, `${t} ms`);
  assert.equal(fake.runs.length, 2);
});

for (const [how, env] of [['fails', { FAKE_FAIL_AT: 10, FAKE_MESSAGE: AWAY }], ['is cut short', { FAKE_SHORT_AT: '10:1.2', FAKE_MESSAGE: '[in#0/matroska,webm @ 0x5] Error during demuxing: Input/output error' }]] as const) {
  test(`a source that is away for a minute while the viewer has enough film or has paused (the run ${how}): nobody asks it`, async () => {
    let away = true;
    const fake = fakeConverter((run) => (run === 1 ? env : away ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: AWAY } : {}));
    const job = filmJob();
    job.start(0);
    await play(job, 0, 3);
    await until('the run to end', () => job.exited);
    for (let s = 0; s < 60; s += 10) {
      ahead += 10_000;
      await ask(job, 4 + s / 10);
      job.tick();
      await sleep(150);
    }
    await sleep(700);
    assert.deepEqual([from(fake), job.failed], [[0], null]);
    away = false;
    assert.ok((await ask(job, 10)) < 2000);
    assert.deepEqual(from(fake), [0, 10]);
    // And it carries on by itself again.
    await until('the parts after it', () => fs.existsSync(job.segmentPath(14)), 3000);
  });
}

test('a source that is away for a minute while a request waits: it is not given up, and plays soon after the source is back', async () => {
  let away = true;
  const fake = fakeConverter((run) => (run > 1 && away ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: AWAY } : run === 1 ? { FAKE_FAIL_AT: 3, FAKE_MESSAGE: AWAY } : {}));
  const job = filmJob();
  job.start(0);
  await play(job, 0, 2);
  let notReady = 0;
  let done = false;
  const waiting = (async () => {
    while (!done) {
      try {
        await job.waitForSegment(3);
        return;
      } catch (e) {
        assert.equal((e as { code?: string }).code, 'not_ready');
        notReady++;
      }
    }
  })();
  const t0 = filmTiming.now();
  let runs = fake.runs.length;
  while (filmTiming.now() - t0 < 60_000) {
    // Each time a try has failed, on to the next one.
    await until('the next try', () => fake.ends.length > runs, 5000);
    runs = fake.ends.length;
    await sleep(60);
    ahead += 2900;
  }
  assert.ok(notReady >= 1, 'the requests were told to ask again');
  assert.ok(fake.runs.length <= 26, `${fake.runs.length} runs in a minute`);
  assert.equal(job.failed, null);
  away = false;
  const back = filmTiming.now();
  await Promise.race([waiting, sleep(10_000).then(() => assert.fail('no part 3'))]);
  done = true;
  assert.ok(filmTiming.now() - back < 5000, `${Math.round(filmTiming.now() - back)} ms`);
});

test('after giving up, a skip to somewhere else tries again', async () => {
  hurry();
  let broken = true;
  fakeConverter(() => (broken ? { FAKE_FAIL_AT: 0 } : {}));
  const job = filmJob();
  job.start(0);
  await refused(job, 0, 410, 'conversion_failed');
  broken = false;
  assert.ok((await ask(job, 300)) < 2000);
  assert.deepEqual([job.failed, ...counted(job)], [null, true, 1]);
});

// Windows doesn't say that a program was ended from outside: there it looks like one that failed.
const TOLD = process.platform !== 'win32';
test(`a converter that is ended from outside ${TOLD ? 'has not failed: it is started again at once' : 'is started again when somebody waits for a part, as after a failure'}`, async () => {
  let started = 0;
  const fake = fakeConverter((run) => ((started = run) === 1 ? { FAKE_HANG_AT: 3 } : {}));
  const job = filmJob();
  job.start(0);
  await ask(job, 2);
  process.kill(fake.runs[0].pid, 'SIGKILL');
  if (TOLD) await until('the next run', () => started === 2, 1500);
  else {
    await until('its end to be noticed', () => job.exited);
    // Well past the time after which a run that failed may be tried again.
    await sleep(3000);
    assert.equal(started, 1, 'not by itself');
  }
  await ask(job, 3);
  assert.deepEqual([from(fake), started], [[0, 3], 2]);
  await play(job, 4, 12);
  assert.deepEqual([started, job.failed], [2, null]);
});

/* ----------------------------- the next machine --------------------------- */

/** This server's processor, as an entry of the list. */
const PROCESSOR = { ...softwareTarget(), entryId: 'cpu', label: 'My processor' };

test('a processor that stands in the list counts at its entry', async () => {
  fakeConverter();
  const job = filmJob();
  Object.assign(job, { chain: [PROCESSOR] });
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([jobLoad.view().entry('cpu'), jobLoad.view().entry(SOFTWARE_ENTRY)], [1, 0]);
});

test('after this server\'s processor the next machine in the list is tried', async () => {
  // (The converter can say more than fits; where the film went on is said all the same.)
  const words = ['[libx264 @ 0x55d4c0] ', '[vost#0:0/libx264 @ 0x55d4c1] ', '[out#0/hls @ 0x55d4c2] '].map((who) => who + 'it would not open '.repeat(6)).join('\n');
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: words } : {}));
  const job = filmJob();
  Object.assign(job, { chain: [PROCESSOR, CARD] });
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([job.entry.entryId, fake.runs.length], ['card', 2]);
  assert.match(job.info!.hwFallback!, /^My processor: .*; continued on Card$/);
});

test('a card of this server that hands over to a worker\'s processor names that one; "used software" is this server\'s own', async () => {
  const fake = fakeConverter((run) => (run <= 2 ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'Error while opening encoder' } : {}));
  const w = await workerJob('Shed');
  const { chain } = w.job as unknown as { chain: object[] };
  Object.assign(w.job, { chain: [CARD, ...chain], hw: 'nvenc' });
  w.job.start(0);
  const waiting = ask(w.job, 0);
  await until('the run on the worker', () => w.starts().length === 1);
  await w.put(0, 'made there');
  await waiting;
  assert.deepEqual([w.job.entry.entryId, w.job.info!.hwFallback], ['Shed', 'Card: Error while opening encoder; continued on Shed']);
  assert.deepEqual([said(w.job, /; continued on Shed$/).length, said(w.job, /software/).length], [1, 0]);

  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([job.entry.entryId, job.info!.hwFallback, fake.runs.length], [SOFTWARE_ENTRY, 'nvenc failed, used software: Error while opening encoder', 3]);
});

test('the last resort is no other machine than the listed processor of this server', async () => {
  hurry();
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'Error while opening encoder' }));
  const job = filmJob();
  Object.assign(job, { chain: [PROCESSOR, softwareTarget()] });
  job.start(0);
  await refused(job, 0, 410, 'conversion_failed');
  assert.deepEqual([fake.runs.length, job.entry.entryId], [3, 'cpu']);
});

test('the next machine gets a restart of its own when it hangs', async () => {
  stuckAfter(1500);
  fakeConverter((run) => (run === 1 || run === 3 ? { FAKE_HANG_AT: 0 } : run === 2 ? { FAKE_FAIL_AT: 0 } : {}));
  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 0);
  assert.deepEqual(said(job, /: run from part/).map((l) => l.match(/\((\w+)\)$/)?.[1]), ['first', 'stuck', 'fallback', 'stuck']);
});

test('the next machine gets three tries of its own, whatever has failed before in the same way', async () => {
  hurry();
  // The card makes parts 0 to 3, and nothing at the second try; the processor fails at once each time.
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 4 }));
  const job = filmJob();
  onCard(job);
  job.start(0);
  // It has worked for so long that it hasn't failed at its start: then the card is tried once more.
  (job as unknown as { runStartedAt: number }).runStartedAt -= 10_000;
  await play(job, 0, 3);
  await refused(job, 4, 410, 'conversion_failed');
  assert.deepEqual(fake.runs.map((r) => [r.from, option(r, '-c:v')]), [[0, 'h264_nvenc'], [4, 'h264_nvenc'], [4, 'libx264'], [4, 'libx264'], [4, 'libx264']]);
});

/* --------------------------- can't even be started ------------------------ */

/** The converter's file is held by something else while `locked()`: on Windows spawn itself throws then. */
function lockable(locked: (args: string[]) => boolean) {
  const run = converterSpawn.run;
  const tries: string[] = [];
  converterSpawn.run = (file, args, o) => {
    const card = args.includes('h264_nvenc') ? 'card' : 'cpu';
    tries.push(card);
    if (locked(args)) throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
    return run(file, args, o);
  };
  return tries;
}

test('a converter that is locked for a moment is tried again on the same graphics card', async () => {
  fakeConverter();
  let n = 0;
  const tries = lockable(() => ++n <= 2);
  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 0);
  assert.deepEqual(tries, ['card', 'card', 'card']);
  assert.deepEqual([job.info!.hwFallback, jobLoad.view().entry('card')], [null, 1]);
});

test('one that stays locked goes down the fallback order after its three tries, and is given up at its end', async () => {
  hurry();
  fakeConverter();
  const tries = lockable((args) => args.includes('h264_nvenc'));
  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 0);
  assert.deepEqual(tries, ['card', 'card', 'card', 'cpu']);
  assert.match(job.info!.hwFallback ?? '', /nvenc failed, used software: spawn EBUSY/);

  lockable(() => true);
  const never = filmJob();
  never.start(0);
  await refused(never, 0, 410, 'conversion_failed');
  assert.equal(never.busy, false);
});

test('what a worker\'s run before left behind can\'t be deleted for a moment: the next run starts a little later', async (t) => {
  const rmSync = fs.rmSync;
  t.after(() => void (fs.rmSync = rmSync));
  // "Not permitted" is said of the old list here, not of the converter: that would be the end of the film.
  for (const code of ['EBUSY', 'EPERM', 'EACCES']) {
    const w = await workerJob(`Held shed ${code}`);
    w.job.start(0);
    assert.equal(await w.put(0, 'x'.repeat(200)), 200);
    await ask(w.job, 0);
    let refusals = 0;
    fs.rmSync = (file, o) => {
      if (!refusals && path.basename(String(file)) === 'ff.m3u8') {
        refusals++;
        throw Object.assign(new Error(`${code}: held by something else, unlink '${file}'`), { code, syscall: 'unlink' });
      }
      rmSync(file, o);
    };
    const waiting = ask(w.job, 300);
    await until('the next run', () => w.starts().length === 2, 3000);
    assert.deepEqual([refusals, w.first(), w.job.failed], [1, [0, 300], null]);
    assert.equal(await w.put(300, 'x'.repeat(200)), 200);
    await waiting;
    assert.equal(w.job.info!.hwFallback, null, 'the worker is not to blame');
  }
});

/* ------------------------- what counts as at work ------------------------- */

test('a quality the player has left holds no place while nothing runs and nobody waits', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 2);
  assert.deepEqual(counted(job), [true, 1]);
  const wait = ask(job, 6);
  job.setWanted(false);
  assert.deepEqual(counted(job), [true, 1], 'somebody waits');
  await wait;
  await until('its run to be ended', () => job.exited, 2000);
  await until('its place to be free', () => !job.busy, 1000);
  assert.deepEqual(counted(job), [false, 0]);
  job.setWanted(true);
  await ask(job, 100);
  assert.deepEqual(counted(job), [true, 1]);
  assert.equal(option(fake.runs.at(-1)!, '-start_number'), '100');
});
