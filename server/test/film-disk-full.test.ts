// A film's conversion on a full segment disk. The converter doesn't say a word about it: it leaves a part that is cut off,
// empty ones after it and an empty list, and ends with success. A worker's uploads can't be written then. Nothing is
// started until there is room, and what a run left on a full disk says nothing about the film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { filmEnd, filmNotes } = await import('../src/services/transcoder.ts');
const { jobLoad } = await import('../src/services/gpuSelect.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { ask, body, cleanup, counted, filmJob, from, hurry, listOf, onCard, play, refused, said, sourceFile, workerJob } = await import('./film-jobs.ts');

test('a full disk: no new run until there is room, then on from the part that was cut off', async () => {
  let room = true;
  /** Parts are finished before the disk is asked, so it is full from the moment part 2 is there. */
  freeSpace.bytes = () => (!room || (fake.runs.length === 1 && fs.existsSync(job.segmentPath(2))) ? ((room = false), 0) : 1024 ** 3);
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_HALF_AT: 3, FAKE_EMPTY_AT: 4 } : {}));
  const job = filmJob();
  onCard(job);
  let told = 0;
  job.onInfoChange = () => void told++;
  job.start(0);
  await play(job, 0, 1);
  await until('the disk to be full', () => !!job.info?.notes?.length, 5000);
  assert.deepEqual(job.info!.notes, [filmNotes.diskFull]);
  assert.equal(filmNotes.diskFull, 'The segment disk is full');
  assert.equal(told, 1, 'the dashboard is told');
  assert.ok(!fs.existsSync(job.segmentPath(3)), 'the half part is gone');
  await refused(job, 3, 503, 'segment_disk_full');
  assert.deepEqual([job.busy, jobLoad.view().entry('card')], [false, 0], 'nothing runs, so it holds no place');
  await sleep(1500);
  await refused(job, 3, 503, 'segment_disk_full');
  assert.deepEqual([from(fake), job.failed], [[0], null]);
  assert.ok((await ask(job, 0)) < 200, 'what is finished still plays');

  room = true;
  await play(job, 3, 8);
  assert.match(body(job, 3), new RegExp(`^part 3 of the run from [23] `));
  assert.ok(body(job, 3).length > 300, 'the whole part');
  assert.equal(fake.runs.length, 2);
  assert.equal(job.info!.notes?.length ?? 0, 0, 'the note goes');
  assert.deepEqual([job.busy, jobLoad.view().entry('card'), job.info!.hwFallback], [true, 1, null], 'on the same card');
  assert.equal(said(job, /WARN.*The segment disk is full/i).length, 1, 'one warning');
});

test('"No space left on device" is a full disk too, and no reason to leave the graphics card', async () => {
  let free = 1024 ** 3;
  freeSpace.bytes = () => free;
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_PART_MS: 200, FAKE_FAIL_AT: 5, FAKE_MESSAGE: 'av_interleaved_write_frame(): No space left on device' } : {}));
  // 40 MB are enough for four parts of an ordinary film, but not of this one.
  const job = filmJob({ bitrate: 60_000, maxHeight: null, sourceHeight: 2160 });
  onCard(job);
  job.start(0);
  await play(job, 0, 3);
  free = 40 * 1024 ** 2;
  await refused(job, 5, 503, 'segment_disk_full');
  assert.deepEqual([job.info!.hwFallback, job.failed], [null, null]);
  free = 1024 ** 3;
  await ask(job, 5);
  assert.deepEqual([fake.runs.length, job.info!.hwAccel], [2, 'nvenc']);
});

for (const [where, part] of [['the film\'s last part', 9], ['its first part', 0], ['a part before a finished one', 8]] as const) {
  test(`full again and again at the same place, with room for a moment in between: ${where} plays in the end`, async () => {
    let full = false;
    /** The disk has room until this many runs have begun. */
    let roomFor = Infinity;
    freeSpace.bytes = () => (fake.runs.length < roomFor ? 1024 ** 3 : 0);
    // It gets through the rest of the film in no time, so most runs are over before anybody looks at them.
    const fake = fakeConverter(() => ({ FAKE_SECONDS: 40, ...(full ? { FAKE_EMPTY_AT: part, FAKE_PART_MS: 5 } : {}) }));
    const input = sourceFile();
    const job = filmJob({ input, durationSec: 40 });
    if (part === 8) {
      job.start(9);
      await ask(job, 9);
      await until('its run to end', () => job.exited);
    }
    const before = fake.runs.length;
    full = true;
    roomFor = before + 1;
    job.start(part);
    // Four times: after three failures in a row that are the same a film is given up.
    for (let run = 1; run <= 4; run++) {
      roomFor = before + run;
      await until(`run ${run}`, () => fake.runs.length === roomFor);
      await until('its end', () => job.exited);
      await refused(job, part, 503, 'segment_disk_full');
    }
    full = false;
    roomFor = Infinity;
    await ask(job, part);
    assert.match(body(job, part), new RegExp(`^part ${part} of the run from ${part} `));
    assert.deepEqual([from(fake).slice(before), job.failed, filmEnd(input)], [Array(5).fill(part), null, null]);
    assert.equal(said(job, /the film ends|WARN.*failed/).length, 0);
  });
}

test('a last part that is cut off by the full disk, with none after it: it is made again', async () => {
  let free = 0;
  freeSpace.bytes = () => free;
  const fake = fakeConverter((run) => ({ FAKE_SECONDS: 40, ...(run === 1 ? { FAKE_HALF_AT: 9 } : {}) }));
  const job = filmJob({ durationSec: 40 });
  job.start(8);
  await refused(job, 9, 503, 'segment_disk_full');
  free = 1024 ** 3;
  await ask(job, 9);
  assert.ok(body(job, 9).length > 300, 'the whole part');
  assert.equal(fake.runs.length, 2);
});

test('runs that leave an empty list have failed, also with room on the disk: they never find an end', async () => {
  const fake = fakeConverter((run) => ({ FAKE_SECONDS: 100, ...(run <= 2 ? { FAKE_EMPTY_AT: 20 } : {}) }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(20);
  await ask(job, 20);
  assert.deepEqual([from(fake), job.failed, filmEnd(input)], [[20, 20, 20], null, null]);
  await play(job, 21, 24);
});

test('with room on the disk an empty part is only made again', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_EMPTY_AT: 3, FAKE_SECONDS: 20 } : {}));
  const job = filmJob();
  job.start(0);
  await play(job, 0, 6);
  assert.deepEqual(from(fake), [0, 3]);
  assert.equal(said(job, /disk is full/).length, 0);
});

/* --------------------------------- a worker ------------------------------- */

/** Until the end of the test, or until the answer is called, what a worker uploads can't be written. */
function noRoomForUploads() {
  const real = fs.promises.writeFile;
  const again = () => void (fs.promises.writeFile = real);
  fs.promises.writeFile = () => Promise.reject(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }));
  cleanup.push(again);
  return again;
}

test('a full disk while a worker converts: its run is ended, no other is started, and the dashboard says why', async () => {
  let free = 0;
  freeSpace.bytes = () => free;
  const input = sourceFile();
  const w = await workerJob('Full shed', { input });
  const room = noRoomForUploads();
  w.job.start(103);
  const asked = refused(w.job, 103, 503, 'segment_disk_full');
  assert.equal(await w.put(103, 'x'.repeat(200)), 500);
  await asked;
  assert.deepEqual([w.job.info!.notes, w.killed(), counted(w.job)[0]], [[filmNotes.diskFull], 1, false]);
  await sleep(700);
  assert.deepEqual(w.first(), [103]);
  // Room for a moment, twice, and the converter there says that all went well.
  for (const run of [2, 3]) {
    free = 1024 ** 3;
    await until('the next run', () => w.starts().length === run, 1500);
    free = 0;
    await w.put(103, 'x'.repeat(200));
    await w.put('list', listOf({ 103: 4 }));
    w.exit();
    await refused(w.job, 103, 503, 'segment_disk_full');
  }
  free = 1024 ** 3;
  room();
  await until('the last run', () => w.starts().length === 4, 1500);
  assert.equal(await w.put(103, 'x'.repeat(200)), 200);
  await ask(w.job, 103);
  assert.equal(w.job.info!.notes?.length ?? 0, 0);
  // A place further on is there as well.
  const later = ask(w.job, 900);
  await until('the run after the skip', () => w.starts().length === 5, 1500);
  await w.put(900, 'x'.repeat(200));
  await later;
  assert.deepEqual([w.first(), filmEnd(input), w.job.failed], [[103, 103, 103, 103, 900], null, null]);
  assert.equal(said(w.job, /WARN.*The segment disk is full/i).length, 1, 'one warning');
});

test('a worker\'s run of which nothing could be written proves nothing, whatever the reason', async () => {
  hurry();
  const input = sourceFile();
  const w = await workerJob('Lossy shed', { input, durationSec: 100 });
  const room = noRoomForUploads();
  w.job.start(20);
  const waiting = ask(w.job, 20);
  for (const run of [1, 2]) {
    await until('the run', () => w.starts().length === run, 3000);
    await w.put(20, 'x'.repeat(200));
    await w.put('list', listOf({ 20: 4 }));
    w.exit();
  }
  room();
  await until('the third run', () => w.starts().length === 3, 3000);
  await w.put(20, 'x'.repeat(200));
  await waiting;
  assert.deepEqual([w.first(), filmEnd(input), w.job.failed], [[20, 20, 20], null, null]);
});
