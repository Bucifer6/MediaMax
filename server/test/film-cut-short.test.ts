// A film's last parts: those that are cut short, which are made again unless they come out the same, and the end that a
// film is known to have for the next start.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { ffmpegAvailable, filmEnd, filmEndNow, filmTiming } = await import('../src/services/transcoder.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { ask, body, cleanup, filmJob, from, listOf, realFilm, refused, said, sourceFile, workerJob } = await import('./film-jobs.ts');
const { uploadGrace } = await import('../src/services/workers/registry.ts');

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
