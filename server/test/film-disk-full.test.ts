// A film's conversion on a full segment disk. The converter doesn't say a word about it: it leaves a part that is cut off,
// empty ones after it and an empty list, and ends with success. A worker's uploads can't be written then. Nothing is
// started until there is room, and what a run left on a full disk says nothing about the film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { filmEnd, filmNotes } = await import('../src/services/transcoder.ts');
const { jobLoad } = await import('../src/services/gpuSelect.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { begins, fakeConverter, sleep, until, untilUnseen } = await import('./film-fake.ts');
const { FMP4, QUOTA_USED_UP, ask, body, cleanup, counted, filmJob, from, hurry, listOf, onCard, play, refused, said, sourceFile, workerJob } = await import('./film-jobs.ts');

test('a full disk: no new run until there is room, then on from the part that was cut off', async () => {
  let room = true;
  /** Parts are finished before the disk is asked, so it is full from the moment part 2 is there. */
  let filled = false;
  freeSpace.bytes = () => {
    if (!filled && fs.existsSync(job.segmentPath(2))) [filled, room] = [true, false];
    return room ? 1024 ** 3 : 0;
  };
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
  assert.deepEqual([2, 3].map((n) => fs.existsSync(job.segmentPath(n))), [true, false], 'the half part is gone');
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

for (const missed of [false, true]) {
  test(`the end of a film on a disk with little room left: its empty part is no sign of a full disk${missed ? ', also when the list comes while it is looked for' : ''}`, async () => {
    freeSpace.bytes = () => 20 * 1024 ** 2;
    // Somebody looks for the empty part all the time, also before the list says that it is 0 s long.
    const fake = fakeConverter(() => ({ FAKE_SECONDS: 40, ...(missed ? { FAKE_LINGER_MS: 700 } : { FAKE_LIST_MS: 100 }) }));
    const job = filmJob({ durationSec: 100, input: sourceFile() });
    const seen = new Set<unknown>();
    if (missed) {
      // The first look at each list with that part sees nothing yet, as on Windows while a list takes the place of the last one. (The
      // run stays for longer than the half second between two looks, so there is one.)
      const real = fs.readFileSync;
      const overNow = () => job.exited || !!(job as unknown as { film: { over: unknown } }).film.over;
      cleanup.push(() => void (fs.readFileSync = real));
      fs.readFileSync = ((file: string, ...o: []) => {
        const text = real(file, ...o);
        if (!String(file).endsWith('.m3u8') || !String(text).includes('seg10.') || seen.has(file) || overNow()) return text;
        seen.add(file);
        throw Object.assign(new Error('not there yet'), { code: 'ENOENT' });
      }) as typeof fs.readFileSync;
    }
    job.start(7);
    await play(job, 7, 9);
    await refused(job, 10, 416, 'past_end');
    await ask(job, 9);
    assert.deepEqual([from(fake), said(job, /disk is full/), seen.size > 0], [[7, 10, 10], [], missed]);
  });
}

/* ---------------------------- a disk that fills up ------------------------- */

const BLOCK = 4096;
/** The finished parts of a job and their sizes. */
const partsOf = (job: { dir: string }) => new Map(fs.readdirSync(job.dir).filter((name) => /^seg\d+\.(ts|m4s)$/.test(name)).map((name) => [Number(name.match(/\d+/)![0]), fs.statSync(path.join(job.dir, name)).size]));
/** What a disk of so many bytes has left with these parts on it. */
const left = (disk: number, dir: string) => disk - [...partsOf({ dir }).values()].reduce((sum, size) => sum + Math.ceil(size / BLOCK) * BLOCK, 0);
const numbers = (count: number, first = 0) => Array.from({ length: count }, (_, i) => first + i);

// 26 parts and the list fit exactly; of the 27th nothing, one block or two do. (Three are a whole part.)
for (const [where, blocks] of [['between two parts', 0], ['in the middle of a part', 1], ['near the end of a part', 2]] as const) {
  test(`a disk that fills up ${where}: only what was cut off is made again, and only when there is room`, async () => {
    let disk = (26 * 3 + 1 + blocks) * BLOCK;
    /** So that the smallest free space for a start is room for eight parts. */
    freeSpace.bytes = (dir) => (left(disk, dir) / (8 * 3 * BLOCK)) * 32 * 1024 ** 2;
    // The part after it takes its time, and only then comes an empty one.
    const fake = fakeConverter(() => ({ FAKE_DISK: disk, FAKE_PART_MS: 20, FAKE_SLOW_AT: '27:2000' }));
    const job = filmJob();
    job.start(0);
    await play(job, 0, 25);
    // Somebody waits for it all the time, and must not get what there is of it.
    await refused(job, 26, 503, 'segment_disk_full');
    assert.deepEqual(job.info!.notes, [filmNotes.diskFull]);
    // Nothing changes on the disk, so nothing is started.
    await sleep(1500);
    await refused(job, 26, 503, 'segment_disk_full');
    assert.deepEqual([[...partsOf(job).keys()].sort((a, b) => a - b), from(fake)], [numbers(26), [0]]);
    for (const [n, size] of partsOf(job)) assert.equal(size, 10_000, `part ${n}`);
    // A little room is not enough: it would be full again in a moment.
    disk += 3 * 3 * BLOCK;
    await sleep(700);
    assert.equal(fake.runs.length, 1);
    disk += 40 * 3 * BLOCK;
    await play(job, 24, 30);
    assert.deepEqual(from(fake), [0, 26]);
  });
}

test('a disk without room for the list any more: the part before it is whole, and stays', async () => {
  const disk = (26 * 3 + 1) * BLOCK;
  freeSpace.bytes = (dir) => left(disk, dir);
  // It is looked at several times before the next part comes, of which only a beginning has room.
  const fake = fakeConverter(() => ({ FAKE_DISK: disk, FAKE_PART_MS: 20, FAKE_SLOW_AT: '26:1500' }));
  const job = filmJob();
  job.start(0);
  await play(job, 0, 25);
  await refused(job, 26, 503, 'segment_disk_full');
  assert.deepEqual([[...partsOf(job).keys()].sort((a, b) => a - b), from(fake)], [numbers(26), [0]]);
});

// The list has a whole length for what was cut off, and for the empty part after it: nothing else shows that the disk is full.
for (const [what, next] of [['is asked for', 5], ['is left by a skip', 100]] as const) for (const unread of [false, true]) {
  test(`a full disk that still has room for the list${unread ? ', which can\'t be read just then' : ''}: the part that was cut off ${what}, and is made again`, async () => {
    let disk = (5 * 3 + 1 + 2) * BLOCK;
    freeSpace.bytes = (dir) => left(disk, dir) * 1000;
    // (Every half second the server looks at a run: it has seen part 4 before the next one is there.)
    const fake = fakeConverter((run) => ({ FAKE_DISK: disk, FAKE_SMALL_FITS: 1, ...(run === 1 ? { FAKE_SLOW_AT: '5:900' } : {}) }));
    const job = filmJob();
    job.start(0);
    await play(job, 0, 4);
    // With the seventh there, the list has the sixth, which is empty. The server would end the run as soon as it saw that.
    untilUnseen('two parts after it', () => fake.parts.includes(7));
    if (unread) {
      const real = fs.readFileSync;
      cleanup.push(() => void (fs.readFileSync = real));
      fs.readFileSync = ((file: string, ...o: []) => {
        if (!String(file).endsWith('.m3u8')) return real(file, ...o);
        fs.readFileSync = real;
        throw Object.assign(new Error('another one takes its place'), { code: 'EBUSY' });
      }) as typeof fs.readFileSync;
    }
    await refused(job, next, 503, 'segment_disk_full');
    disk += 1000 * 3 * BLOCK;
    await ask(job, next);
    await ask(job, 5);
    assert.equal(partsOf(job).get(5), 10_000);
    assert.deepEqual(from(fake), [...new Set([0, next, 5])]);
  });
}

test('room on a full disk alone is no reason to start: the viewer has enough film', async () => {
  let disk = (26 * 3 + 2) * BLOCK;
  freeSpace.bytes = (dir) => left(disk, dir) * 1000;
  const fake = fakeConverter(() => ({ FAKE_DISK: disk, FAKE_PART_MS: 20 }));
  const job = filmJob();
  job.start(0);
  await ask(job, 0);
  await until('the disk to be full', () => !!job.info?.notes?.length, 5000);
  disk = 1024 ** 2;
  await until('the disk to have room', () => !job.info!.notes!.length, 1500);
  await sleep(1200);
  assert.equal(fake.runs.length, 1);
  await ask(job, 7);
  await begins('the next run', fake, 2, 1500);
  assert.deepEqual(from(fake), [0, 26]);
});

test('a full disk whose free space the system can\'t tell: the runs have failed, and find no end', async () => {
  freeSpace.bytes = () => Infinity;
  const fake = fakeConverter((run) => ({ FAKE_SECONDS: 100, ...(run <= 3 ? { FAKE_DISK: 6 * 3 * BLOCK + BLOCK + 2 * BLOCK } : {}) }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(10);
  await play(job, 10, 15);
  await ask(job, 16);
  await play(job, 17, 24);
  for (const [n, size] of partsOf(job)) assert.ok(size === 400 || size === 10_000, `part ${n}: ${size} bytes, not what the full disk had left of it`);
  assert.deepEqual([from(fake).slice(0, 4), job.failed, filmEnd(input)], [[10, 16, 16, 16], null, null]);
  assert.equal(said(job, /the film ends/).length, 0);
});

/* --------------------------------- a worker ------------------------------- */

/** Until the end of the test, or until the answer is called, what a worker uploads can't be written. */
function noRoomForUploads(why: { code: string; errno?: number } = { code: 'ENOSPC' }) {
  const real = fs.promises.writeFile;
  const again = () => void (fs.promises.writeFile = real);
  fs.promises.writeFile = () => Promise.reject(Object.assign(new Error('the upload can\'t be written'), why));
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
  assert.equal(await w.put(103, 'x'.repeat(200)), 507);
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

test('a quota that is used up is a full disk too', async () => {
  let free = 0;
  freeSpace.bytes = () => free;
  const w = await workerJob('Quota shed');
  noRoomForUploads(QUOTA_USED_UP);
  w.job.start(20);
  const asked = refused(w.job, 20, 503, 'segment_disk_full');
  await w.put(20, 'x'.repeat(200));
  await asked;

  free = 1024 ** 3;
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_FAIL_AT: 2, FAKE_MESSAGE: 'av_interleaved_write_frame(): Disk quota exceeded' } : {}));
  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 1);
  free = 0;
  await refused(job, 5, 503, 'segment_disk_full');
  assert.deepEqual([job.info!.hwFallback, job.failed, fake.runs.length], [null, null, 1]);
});

test('the header of a film on a full disk is one file, which is served as it is; one with nothing in it is not: 503', async () => {
  freeSpace.bytes = () => 0;
  fakeConverter(() => ({ FAKE_PART_MS: 20, FAKE_EMPTY_AT: 6 }));
  const job = filmJob(FMP4);
  job.start(3);
  assert.match(fs.readFileSync(await job.initSegment(), 'utf8'), /^init of the run from 3 .*\.$/);
  const inits = () => fs.readdirSync(job.dir).filter((name) => name.includes('init'));
  assert.deepEqual(inits(), ['init1.mp4']);
  await refused(job, 6, 503, 'segment_disk_full');
  await ask(job, 3);
  fs.truncateSync(path.join(job.dir, inits()[0]));
  await assert.rejects(job.initSegment(), { statusCode: 503, code: 'segment_disk_full' });
});

test('a remux serves a copy of its header: when there is no room for that, no half of it goes out, and once there is room the whole one does', async () => {
  const real = fs.copyFileSync;
  cleanup.push(() => void (fs.copyFileSync = real));
  fs.copyFileSync = (_from, to) => {
    fs.writeFileSync(to, 'init of');
    throw Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' });
  };
  fakeConverter(() => ({ FAKE_PART_MS: 20 }));
  const job = filmJob({ ...FMP4, mode: 'remux', videoCopy: true });
  job.start(0);
  for (let i = 0; i < 2; i++) await assert.rejects(job.initSegment(), { code: 'ENOSPC' });
  fs.copyFileSync = real;
  const served = await job.initSegment();
  assert.equal(path.basename(served), 'init.served.mp4');
  assert.match(fs.readFileSync(served, 'utf8'), /^init of the run from 0 .*\.$/);
});
