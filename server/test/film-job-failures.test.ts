// What a film's conversion does when things go wrong: a converter that hangs, parts that are cut short, a film that ends
// before its file says so, a full disk, a source that is away, a converter that fails or can't be started. With the fake
// converter (fake-converter.mjs); the limits are shortened and long waits are jumps of the clock (filmTiming).
import { after, afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { TranscodeJob, converterSpawn, filmEnd, filmNotes, filmTiming } = await import('../src/services/transcoder.ts');
const { partLimits } = await import('../src/services/filmRuns.ts');
const { jobLoad, softwareTarget, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { freeSpace } = await import('../src/util/freeSpace.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { buildApp } = await import('../src/app.ts');
const reg = await import('../src/services/workers/registry.ts');
const { fakeConverter, option, sleep, twice, until } = await import('./film-fake.ts');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-failures-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const usual = { ...filmTiming };
const realBytes = freeSpace.bytes;
/** How far the film jobs' clock has been put forward, in ms. */
let ahead = 0;
beforeEach(() => {
  ahead = 0;
  filmTiming.now = () => performance.now() + ahead;
});
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.splice(0).reverse()) await f();
  Object.assign(filmTiming, usual);
  freeSpace.bytes = realBytes;
});
/** For tests of what happens in the end, not of when: a second is over in a fifth of one. */
const hurry = () => {
  filmTiming.now = () => performance.now() * 5;
};
/** Stuck after this many ms, and after `first` with the first part. */
const stuckAfter = (ms: number, first = ms) => {
  filmTiming.limits = (s) => ({ ...partLimits(s), stuckFloorMs: ms, firstPartMs: first });
};

const FILM: TranscodeOptions = {
  input: path.resolve('/films/film.mkv'), startSec: 0, durationSec: 7200, mode: 'transcode', audioIndex: null, audioCopy: false, videoCopy: false,
  bitrate: 4000, maxHeight: 720, sourceHeight: 1080, sourceCodec: 'h264', hdr: false, hasVideo: true, segmentSeconds: 4,
};
const FMP4: Partial<TranscodeOptions> = {
  audioCopy: true,
  audioPlan: { delivery: 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf: null, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec: 'eac3', copyOk: true } as unknown as TranscodeOptions['audioPlan'],
};
type Job = InstanceType<typeof TranscodeJob>;
let jobs = 0;
function filmJob(o: Partial<TranscodeOptions> = {}): Job {
  const job = new TranscodeJob(`fail-${process.pid}-${++jobs}`, { ...FILM, ...o });
  cleanup.push(() => job.stop());
  return job;
}
let files = 0;
/** A source that is there, for what is remembered about it (it is never read). */
function sourceFile(): string {
  const file = path.join(tmp, `film-${++files}.mkv`);
  fs.writeFileSync(file, 'a film');
  return file;
}
/** A graphics card this machine doesn't need to have: the fake converter takes any command. */
function onCard(job: Job) {
  const card = { ...softwareTarget(), entryId: 'card', label: 'Card', hw: 'nvenc' as const, physicalKey: 'local:card', softwareDecode: false };
  Object.assign(job, { chain: [card, softwareTarget()], hw: 'nvenc' });
}
/** Ask for a part as a player does, again after each "not ready yet"; answers how long it took. */
async function ask(job: Job, n: number, ms = 15_000): Promise<number> {
  const t = Date.now();
  for (;;) {
    try {
      const file = await job.waitForSegment(n);
      assert.ok(fs.statSync(file).size > 0, `part ${n} has something in it`);
      return Date.now() - t;
    } catch (e) {
      if ((e as { code?: string }).code !== 'not_ready' || Date.now() - t > ms) throw e;
    }
  }
}
const play = async (job: Job, from: number, to: number) => {
  for (let n = from; n <= to; n++) await ask(job, n);
};
const refused = (job: Job, n: number, statusCode: number, code: string) => assert.rejects(job.waitForSegment(n), { statusCode, code }, `part ${n}`);
const body = (job: Job, n: number) => fs.readFileSync(job.segmentPath(n), 'utf8').trim();
const from = (fake: { runs: { from: number }[] }) => fake.runs.map((r) => r.from);
/** What a job counts as: at work, and on the processor of this server. */
const counted = (job: { busy: boolean }) => [job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)];
/** The log's lines about one job. */
const said = (job: Job, what: RegExp) => recentLogLines(5000).filter((l) => l.includes(job.id) && what.test(l));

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

test('paused time does not count', { skip: process.platform === 'win32' && 'no signals on Windows' }, async () => {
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

/** A server on a port, and a worker connected to it whose runs a test plays. */
async function workerJob(name: string) {
  const app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  cleanup.push(() => app.close());
  const { port } = app.server.address() as AddressInfo;
  const { worker } = reg.createWorker(name);
  const sent: any[] = [];
  const send = (m: any) => void sent.push(m);
  reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: `http://127.0.0.1:${port}` }, send, () => {});
  cleanup.push(() => {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  });
  const job = filmJob();
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: name, label: name, workerId: worker.id, physicalKey: `worker:${name}` }] });
  const starts = () => sent.filter((m) => m.type === 'job.start');
  /** An upload of the latest run, in pieces. */
  const upload = (n: number) => {
    const { args } = starts().at(-1);
    const url = args[args.indexOf('-hls_segment_filename') + 1].replace('%d', String(n));
    const req = http.request(url, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' } });
    req.on('error', () => {});
    return req;
  };
  const say = (data: string) => reg.onWorkerMessage(worker.id, { type: 'job.stderr', jobId: starts().at(-1).jobId, data });
  return { job, starts, upload, say, first: () => starts().map((m) => Number(m.args[m.args.indexOf('-start_number') + 1])) };
}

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
    const entries = Object.entries(parts).map(([n, s]) => `#EXTINF:${s},\nseg${n}.ts\n`).join('');
    fs.writeFileSync(path.join(w.job.dir, 'ff.m3u8'), `#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${Object.keys(parts)[0]}\n${entries}`);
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
  await until('the next one', () => fake.runs.length === 2, 1500);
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
  assert.equal(filmEnd(input), 81);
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
  fs.writeFileSync(input, 'the whole film');
  assert.equal(filmEnd(input), null);
});

test('a film that ends exactly where a part ends, and one that is skipped past its end', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 80 }));
  const input = sourceFile();
  const job = filmJob({ input, durationSec: 100 });
  job.start(15);
  await play(job, 15, 19);
  await refused(job, 20, 416, 'past_end');
  assert.equal(filmEnd(input), 80);
  assert.deepEqual(from(fake), [15, 20, 20]);

  // Nothing says where the end is (this source isn't a film): only this conversion knows that it is before part 23.
  const other = sourceFile();
  const skipped = filmJob({ input: other, durationSec: 100 });
  skipped.start(2);
  await ask(skipped, 2);
  await refused(skipped, 23, 416, 'past_end');
  assert.equal(filmEnd(other), null);
  assert.ok((await ask(skipped, 5)) < 2000, 'back into the film');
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

/* -------------------------------- full disk ------------------------------- */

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

test('with room on the disk an empty part is only made again', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_EMPTY_AT: 3, FAKE_SECONDS: 20 } : {}));
  const job = filmJob();
  job.start(0);
  await play(job, 0, 6);
  assert.deepEqual(from(fake), [0, 3]);
  assert.equal(said(job, /disk is full/).length, 0);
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

test('a converter that is ended from outside has not failed: it is started again', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 2);
  process.kill(fake.runs[0].pid, 'SIGKILL');
  await until('the next run', () => fake.runs.length === 2, 1500);
  await play(job, 3, 12);
  assert.equal(job.failed, null);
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
