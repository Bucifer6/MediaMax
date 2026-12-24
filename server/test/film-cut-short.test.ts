// A film's last parts: those that are cut short, which are made again unless they come out the same, and the end that a
// film is known to have for the next start.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { ffmpegAvailable, filmEnd, filmEndNow, filmTiming } = await import('../src/services/transcoder.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { ask, body, cleanup, filmJob, from, listOf, realFilm, refused, said, sourceFile, workerJob } = await import('./film-jobs.ts');
const { uploadGrace } = await import('../src/services/workers/registry.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
type Job = ReturnType<typeof filmJob>;

/** How far the film jobs' clock has been put forward, in ms. */
let ahead = 0;
beforeEach(() => {
  ahead = 0;
  filmTiming.now = () => performance.now() + ahead;
});

/* -------------------------------- cut short ------------------------------- */

const BROKEN = '[in#0/matroska,webm @ 0x5] Error during demuxing: Input/output error';

for (const [what, message] of [['says so', BROKEN], ['says nothing', '']] as const) {
  test(`a source that breaks off somewhere else each time is given up after two minutes (the converter ${what})`, async () => {
    const lengths = [1.2, 2.2, 0.6, 1.8, 2.9];
    const fake = fakeConverter((run) => ({ FAKE_PART_MS: 20, FAKE_SHORT_AT: `12:${lengths[run % 5]}`, FAKE_MESSAGE: message }));
    const job = filmJob();
    filmTiming.requestMs = 3_600_000;
    job.start(10);
    const asked = refused(job, 12, 410, 'conversion_failed');
    const first = message ? 1 : 2; // Without a word the second run is there at once: it may be as short again.
    for (let run = first; run < first + 3; run++) {
      await until(`the end of run ${run}`, () => said(job, /the run from part \d+ ended/).length === run, 5000);
      assert.equal(job.failed, null);
      ahead += 50_000;
    }
    await until('it to be given up', () => job.failed !== null, 5000);
    await asked;
    assert.equal(fake.runs.length, first + 3);
    assert.equal(fs.existsSync(job.segmentPath(12)), false);
  });
}

test('a source that breaks off again and again, but each time further on: the film plays', async () => {
  const fake = fakeConverter((run) => ({ FAKE_PART_MS: 20, FAKE_SHORT_AT: `${10 + run}:1.2`, FAKE_MESSAGE: BROKEN }));
  const job = filmJob();
  filmTiming.requestMs = 3_600_000;
  job.start(10);
  for (let n = 10; n < 18; n++) {
    await ask(job, n);
    ahead += 50_000;
  }
  assert.deepEqual([from(fake).slice(0, 8), job.failed], [[10, 11, 12, 13, 14, 15, 16, 17], null]);
});

test('a request that waits while a part is cut short again and again gets none of the short ones', async () => {
  const lengths = [1.2, 2.2, 0.6, 1.8];
  // Each time it takes a moment until the run is over.
  const fake = fakeConverter((run) => (run <= 4 ? { FAKE_PART_MS: 20, FAKE_LINGER_MS: 400, FAKE_SHORT_AT: `12:${lengths[run - 1]}` } : { FAKE_PART_MS: 20 }));
  const job = filmJob();
  job.start(12);
  await ask(job, 12, 30_000);
  assert.deepEqual(from(fake), [12, 12, 12, 12, 12]);
  assert.match(body(job, 12), /^part 12 /);
});

test('a worker\'s part that its list gives as short is held back until its run is over, and made again', async () => {
  for (const wait of [0, 300]) {
    const w = await workerJob(`Torn shed ${wait}`);
    w.job.start(0);
    await w.put('list', `${listOf({ 0: 4, 1: 1.2 })}#EXT-X-ENDLIST\n`);
    await w.put(0, 'whole'.padEnd(200));
    await ask(w.job, 0);
    let served = false;
    const waiting = ask(w.job, 1).then(() => void (served = true));
    await w.put(1, 'short'.padEnd(200));
    await sleep(wait);
    assert.equal(served, false);
    w.exit();
    await until('the next run', () => w.starts().length === 2, 2000);
    await w.put(1, 'whole'.padEnd(200));
    await waiting;
    assert.deepEqual([w.first(), body(w.job, 1)], [[0, 1], 'whole']);
  }
});

test('a worker\'s last part that was cut short is made again, also when the one before it is late or lost, or a skip ends the run first', async () => {
  const usual = uploadGrace.ms;
  cleanup.push(() => void (uploadGrace.ms = usual));
  for (const what of ['late', 'lost', 'skip'] as const) {
    uploadGrace.ms = what === 'lost' ? 500 : usual;
    const w = await workerJob(`Torn shed ${what}`);
    w.job.start(0);
    await w.put(0, 'whole'.padEnd(200));
    await w.put('list', `${listOf({ 0: 4, 1: 4, 2: 1.2 })}#EXT-X-ENDLIST\n`);
    await w.put(2, 'short'.padEnd(200));
    if (what === 'skip') await w.put(1, 'whole'.padEnd(200));
    // One of its uploads is still under way when it is over (or has been given up by the worker).
    const last = w.upload(what === 'skip' ? 'list' : 1);
    cleanup.push(() => last.destroy());
    const said = w.answer(last);
    said.catch(() => {});
    last.write('wh');
    await sleep(50);
    if (what === 'lost') last.destroy();
    w.exit();
    assert.equal(w.job.exited, false, what);
    if (what === 'skip') {
      const away = ask(w.job, 200);
      await until('the skip', () => w.starts().length === 2);
      await w.put(200, 'whole'.padEnd(200));
      await away;
    } else {
      // (Nobody gets it meanwhile.)
      let served = false;
      void ask(w.job, 2).then(() => void (served = true));
      await sleep(300);
      assert.equal(served, false, what);
      void ask(w.job, 1).catch(() => {});
      if (what === 'late') {
        // It is on its way, so no other run makes it.
        await sleep(1500);
        assert.equal(w.starts().length, 1);
        last.end('ole'.padEnd(198));
        assert.equal(await said, 200);
      } else {
        await until('the next run', () => w.starts().length === 2, 2500);
        await w.put(1, 'whole'.padEnd(200));
      }
    }
    assert.equal(w.job.segmentExists(2), false, `${what}: the short one is gone`);
    void ask(w.job, 2).catch(() => {});
    await until('the run that makes it', () => w.first().some((n) => n === 2 || (what === 'lost' && n === 1)), 2500);
    await w.put(2, 'whole'.padEnd(200));
    await ask(w.job, 2);
    assert.equal(body(w.job, 2), 'whole', what);
  }
});

test('a worker\'s part is held back for a second at most, and only when its list gives it as short', async () => {
  const w = await workerJob('Late shed');
  w.job.start(0);
  // Its list is late.
  await w.put(0, 'x'.repeat(200));
  assert.ok((await ask(w.job, 0)) < 500);
  await w.put('list', listOf({ 0: 4, 1: 4 }));
  await w.put(1, 'x'.repeat(200));
  assert.ok((await ask(w.job, 1)) < 500);
  // The part before it was the short one.
  await w.put('list', listOf({ 0: 4, 1: 1.2 }));
  await w.put(2, 'x'.repeat(200));
  assert.ok((await ask(w.job, 2)) < 500);
  await w.put('list', listOf({ 0: 4, 1: 4, 2: 4, 3: 1.2 }));
  await w.put(3, 'x'.repeat(200));
  const ms = await ask(w.job, 3);
  assert.ok(ms > 800 && ms < 2000, `${ms} ms`);
});

/* ---------------------- the last part of an earlier run ------------------- */

/** The list of the first run. */
const listFile = (job: Job) => path.join(job.dir, 'ff1.m3u8');
const listed = (job: Job, n: number) => {
  try {
    return fs.readFileSync(listFile(job), 'utf8').includes(`\nseg${n}.ts\n`);
  } catch {
    return false; // not there yet, or just being replaced (Windows)
  }
};

/**
 * Ahead in the film, where the first run makes parts 10 to 40 and is ended at part 41; then back to part 3, which is made up
 * to there. Now nothing runs, and the player is too far away for the next run: that begins behind part 40 when somebody
 * asks for it, and takes 3 s for its first part. `meanwhile`: when the first run is at part 41.
 */
async function thereAndBack(first: Record<string, string | number> = {}, meanwhile: (job: Job) => unknown = () => {}) {
  const fake = fakeConverter((run) => ({ FAKE_PART_MS: 20, ...(run === 1 ? { FAKE_SLOW_AT: '41:60000', ...first } : run === 3 ? { FAKE_FIRST_MS: 3000 } : {}) }));
  const job = filmJob();
  job.start(10);
  // (A part comes a moment before the list that has it. On a full disk no list has it.)
  await until('part 40', () => fake.parts.includes(40) && ('FAKE_HALF_AT' in first || listed(job, 40)));
  await ask(job, 30);
  await meanwhile(job);
  await ask(job, 3);
  await until('the parts from 3 to 9', () => job.exited && fs.existsSync(job.segmentPath(9)));
  return { fake, job };
}

test('a skip to the last part that an earlier run has made: it is there at once', async () => {
  // What that run was making then is half written.
  const { fake, job } = await thereAndBack({}, (j) => fs.writeFileSync(`${j.segmentPath(41)}.tmp`, 'half of part 41'));
  const ms = await ask(job, 40);
  // Not the second for which a part is held back; a slow machine may take a while to start the next run.
  assert.ok(ms < 600, `${ms} ms`);
  assert.match(body(job, 40), /^part 40 of the run from 10 /);
  // The next one is made from its beginning.
  assert.ok((await ask(job, 41)) > 1000);
  assert.match(body(job, 41), /^part 41 of the run from 41 /);
  assert.deepEqual(from(fake), [10, 3, 41]);
});

/** Change the list of the first run, which ends with part 40. */
const relist = (job: Job, part40: string) => {
  fs.writeFileSync(listFile(job), fs.readFileSync(listFile(job), 'utf8').replace(/#EXTINF:4\.0+,\nseg40\.ts\n/, part40));
};
/** Something happens between the last look at the first run and its end. */
const beforeItsEnd = (job: Job, happens: () => void) => {
  const it = job as unknown as { stopProcess: () => void };
  const stop = it.stopProcess;
  it.stopProcess = function (this: typeof it) {
    it.stopProcess = stop;
    happens();
    stop.call(this);
  };
};
for (const [what, n, how] of [
  ['its list had that part', 40, (job) => relist(job, '')],
  ['anybody had looked at that part', 41, (job) => beforeItsEnd(job, () => {
    fs.writeFileSync(job.segmentPath(41), 'x'.repeat(4096));
    relist(job, '#EXTINF:4.000000,\nseg40.ts\n#EXTINF:4.000000,\nseg41.ts\n');
  })],
  // (On Windows that can take a moment, also while the converter is being ended.)
  ['that part had its name', 41, (job) => beforeItsEnd(job, () => setTimeout(() => fs.writeFileSync(job.segmentPath(41), 'half of part 41'), 30))],
] as [string, number, (job: Job) => void][]) {
  test(`a skip to the last part of a run that was ended before ${what}: nobody can tell, so it is held back for a second`, async () => {
    const { fake, job } = await thereAndBack({}, how);
    const ms = await ask(job, n);
    assert.ok(ms > 800 && ms < 2000, `${ms} ms`);
    assert.deepEqual(from(fake), [10, 3, n + 1]);
  });
}

test('a skip to a part that a full disk has cut off: it is made again', async () => {
  const { fake, job } = await thereAndBack({ FAKE_HALF_AT: 40, FAKE_EMPTY_AT: 41, FAKE_SLOW_AT: '' }, async (j) => {
    freeSpace.bytes = () => 0;
    await until('the full disk', () => said(j, /The segment disk is full/).length > 0);
    freeSpace.bytes = () => 1e12;
  });
  assert.equal(job.segmentExists(40), false);
  assert.ok((await ask(job, 40)) > 1000);
  assert.deepEqual([from(fake).at(-1), body(job, 40).length > 300], [40, true]);
});

test('a skip to a worker\'s last part, whose upload is still on its way: only the whole one is sent', async () => {
  const w = await workerJob('Slow shed');
  w.job.start(10);
  for (let n = 10; n < 15; n++) await w.put(n, 'whole'.padEnd(200));
  await w.put('list', listOf({ 10: 4, 11: 4, 12: 4, 13: 4, 14: 4, 15: 4 }));
  const last = w.upload(15);
  const taken = w.answer(last);
  last.write('wh');
  const back = ask(w.job, 3);
  await until('the way back', () => w.starts().length === 2);
  for (let n = 3; n < 10; n++) await w.put(n, 'whole'.padEnd(200));
  await w.put('list', listOf({ 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 }));
  await back;
  let served = false;
  const waiting = ask(w.job, 15).then(() => void (served = true));
  await sleep(300);
  assert.equal(served, false);
  last.end('ole'.padEnd(198));
  assert.equal(await taken, 200);
  await waiting;
  assert.equal(body(w.job, 15), 'whole');
});

test('a skip to a worker\'s last part, whose list has never come: it is sent as it came', async () => {
  const w = await workerJob('Listless shed');
  w.job.start(10);
  for (let n = 10; n < 40; n++) await w.put(n, 'whole'.padEnd(200));
  const back = ask(w.job, 3);
  await until('the way back', () => w.starts().length === 2);
  for (let n = 3; n < 10; n++) await w.put(n, 'whole'.padEnd(200));
  await w.put('list', listOf({ 3: 4, 4: 4, 5: 4, 6: 4, 7: 4, 8: 4, 9: 4 }));
  await back;
  await until('the end of that run', () => w.job.exited);
  assert.ok((await ask(w.job, 39)) < 500);
  assert.deepEqual(w.first(), [10, 3, 40]);
});

/* ------------------------------ the known end ----------------------------- */

const END_40 = { FAKE_SECONDS: 40, FAKE_PART_MS: 20 };

test('a film whose end is known: a file that has changed is converted to its stated end again, also when its size is the same', async () => {
  fakeConverter(() => END_40);
  // The last one is what a download with its space set aside looks like.
  for (const change of [(file: string) => fs.writeFileSync(file, 'the whole film'), (file: string) => fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000))]) {
    const input = sourceFile();
    const job = filmJob({ input, durationSec: 100 });
    job.start(9);
    await ask(job, 9);
    await refused(job, 10, 416, 'past_end');
    await until('its end to be known', () => filmEnd(input) === 40);
    assert.equal(await filmEndNow(input), 40);
    change(input);
    assert.equal(await filmEndNow(input), null);
    assert.equal(filmEnd(input), null);
  }
});

test('a file that changes while its end is looked for: that end isn\'t remembered', async () => {
  const fake = fakeConverter((run) => ({ ...END_40, FAKE_FIRST_MS: run === 3 ? 400 : 0 }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(9);
  const asked = refused(job, 10, 416, 'past_end');
  await until('the second run that makes nothing', () => fake.runs.length === 3);
  await sleep(100);
  fs.utimesSync(input, new Date(), new Date(Date.now() + 60_000));
  await asked;
  await sleep(300);
  assert.equal(filmEnd(input), null);
});

test('a film whose last picture lies after what the converter could make of its last part', { skip: !ffmpegAvailable() && 'ffmpeg not installed' }, async () => {
  for (const [seconds, start, end] of [[40, 9, 39.92], [43, 9, 40], [43, 20, 42.92]]) {
    fakeConverter(() => ({ FAKE_SECONDS: 38.5, FAKE_PART_MS: 20 }));
    const input = realFilm(seconds);
    const job = filmJob({ input, durationSec: 100 });
    job.start(start);
    if (start === 9) await ask(job, 9);
    await refused(job, Math.max(start, 10), 416, 'past_end');
    await until('its end to be known', () => filmEnd(input) !== null, 2000);
    assert.ok(Math.abs(filmEnd(input)! - end) < 0.05, `${seconds} s from part ${start}: ${filmEnd(input)} s`);
    // Not past the place from which there was nothing: no start could make a part there.
    await refused(job, 10, 416, 'past_end');
    await until('the film to end before that part', () => filmEnd(input)! <= 40, 1000);
    await ask(job, 9);
  }
});
