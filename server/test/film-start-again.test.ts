// A film whose machine fails: it goes on at the next one where its player can take what that makes, and where it can't, the player
// starts again at the same place, as soon as it has used up what it has. With the fake converter (film-fake.ts), whose stream header
// says what the test wants, and with what the player has in hand. The rule by itself: film-away.test.ts and film-form.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { HlsRendition, HwDetectReport, HwMethodResult, TranscodeBalancing, TranscodeTarget, TranscodeVideoCodec } from '@mediamax/shared';
import type { FilmFor } from '../src/services/room.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { createRenditionManager } = await import('../src/services/abr.ts');
const { FilmInHand } = await import('../src/services/filmInHand.ts');
const { jobLoad, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { getSettings, updateSettings } = await import('../src/services/settings.ts');
const { ffmpegVersionString, filmTiming, setDetectReport } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { fakeConverter, option, sleep, until } = await import('./film-fake.ts');
const { CARD, FILM, FMP4, ask, body, cleanup, filmJob, from, hurry, listOf, onCard, pass, refused, said, workerJob } = await import('./film-jobs.ts');

/** What a run writes as its stream header. */
const HEADER = { FAKE_HEADER: 'the header' };
const OTHER = { FAKE_HEADER: 'another header' };
/** Another card of the same kind. */
const TWIN = { ...CARD, entryId: 'twin', label: 'Twin', physicalKey: 'local:twin' };

let viewers = 0;
/** Whose film it is. Nothing has gone out to this player yet, and it has told nothing. */
const player = (o: Partial<FilmFor> = {}): FilmFor => ({ viewer: `again-${++viewers}`, handCounts: true, midFilm: false, hand: new FilmInHand(4000, filmTiming.now()), ...o });
/** A film with one stream header for all its parts, on the first of these machines. */
function oneHeader(film: FilmFor, ...chain: object[]): Job {
  const job = filmJob({ ...FMP4, film });
  Object.assign(job, { chain, hw: 'nvenc' });
  return job;
}
/** The player loads these parts. */
async function take(job: Job, { hand }: FilmFor, first: number, last = first) {
  for (let n = first; n <= last; n++) {
    hand.asked(n * 4000);
    await ask(job, n);
    hand.sent(n * 4000, (n + 1) * 4000);
  }
}
/** The viewer has paused, with so many seconds left of what the player has: that ends before part `next`. */
const left = ({ hand }: FilmFor, next: number, seconds: number) => hand.position((next * 4 - seconds) * 1000, false, 1, filmTiming.now());
/** The viewer skips to this part. */
const skip = ({ hand }: FilmFor, n: number) => hand.started(filmTiming.now(), n * 4000);
/** A request that stays open, until its player closes it (`signal`); `answer`: the part it got, or how it was refused. */
function open(job: Job, n: number, signal?: AbortSignal) {
  const request = { answer: null as string | null };
  job.waitForSegment(n, undefined, signal).then((file) => (request.answer = fs.readFileSync(file, 'utf8').trim()), (e) => (request.answer = `${e.statusCode} ${e.code}`));
  return request;
}
const answered = async (request: { answer: string | null }) => {
  await until('an answer', () => request.answer !== null);
  return request.answer;
};
/** An open request looks for its part every 200 ms at least. */
const stillWaits = async (request: { answer: string | null }, why?: string) => {
  await sleep(300);
  assert.equal(request.answer, null, why);
};
/** From now on the films' clock moves with pass() only, and in whole ms: with fractions 30 half seconds can be a little under 15 s. */
const still = () => {
  const at = Math.ceil(filmTiming.now());
  filmTiming.now = () => at;
};
/** So many runs are over. */
const over = (job: Job, fake: ReturnType<typeof fakeConverter>, runs: number) => until(`the end of run ${runs}`, () => fake.runs.length > runs || (fake.runs.length === runs && job.exited));
const START_AGAIN = '410 start_again';

/* ------------------------------- one header for all parts ------------------------------- */

test('the next machine writes the same header: the film goes on', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, TWIN, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 10);
  await take(job, who, 4, 6);
  assert.deepEqual([from(fake), job.entry.entryId], [[0, 4], 'twin']);
  assert.match(body(job, 4), /^part 4 of the run from 4 /);
  assert.equal(job.info!.hwFallback, 'Card (nvenc) failed, used Twin (nvenc): Conversion failed!');
  await take(job, who, 7);
  assert.equal(said(job, /has the same header/).length, 1, 'judged once');
});

for (const [who, ...chain] of [['another machine', CARD, TWIN], ['the same card in another way', { ...CARD, softwareDecode: true }]] as const) {
  test(`${who} has written the same header: from then on it isn't judged again, whatever a later run of it writes`, async () => {
    const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : run === 2 ? HEADER : OTHER));
    const viewer = player();
    const job = oneHeader(viewer, ...chain, softwareTarget());
    job.start(0);
    await job.initSegment();
    await take(job, viewer, 0, 3);
    left(viewer, 4, 10);
    await take(job, viewer, 4);
    // One part alone: newly encoded FLAC then says another length in there.
    skip(viewer, 1799);
    await take(job, viewer, 1799);
    assert.match(body(job, 1799), /^part 1799 of the run from 1799 /);
    assert.deepEqual([from(fake), job.entry.entryId, job.failed], [[0, 4, 1799], chain.at(-1)!.entryId, null]);
    assert.deepEqual([said(job, /has the same header/).length, said(job, /other bytes/).length], [1, 1]);
  });
}

test('another header: nothing of that run goes out, and 410 only when the film in hand is used up', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 5 } : OTHER));
  const who = player();
  const job = oneHeader(who, CARD, TWIN, softwareTarget());
  job.start(0);
  const header = await job.initSegment();
  await take(job, who, 0, 4);
  left(who, 5, 20);
  const request = open(job, 5);
  await over(job, fake, 1);
  pass(3000);
  await stillWaits(request, 'with 20 s in hand nothing is tried yet');
  assert.deepEqual(from(fake), [0]);
  left(who, 5, 10);
  pass(500);
  await over(job, fake, 2);
  assert.equal(job.segmentExists(5), false);
  pass(20_000);
  await stillWaits(request, 'the player still has 10 s');
  left(who, 5, 0.9);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
  assert.equal(job.busy, false, 'the new session finds the card free');
  await assert.rejects(job.waitForSegment(5), { statusCode: 410, code: 'start_again', message: 'This film has to be started again from here' });
  assert.deepEqual([from(fake), fs.readFileSync(header, 'utf8'), await job.initSegment()], [[0, 5], 'the header', header], 'no third machine is tried');
  assert.match(body(job, 4), /^part 4 of the run from 0 /);
  assert.equal(said(job, /another header/).length, 1);
  assert.equal(said(job, /has to start again/).length, 1);
});

test('nobody knows what the player has: 15 s after its first request for a missing part, a try in between included; a skip back into finished parts ends the count', async () => {
  for (const skips of [false, true]) {
    const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : OTHER));
    // A phone or a TV in Auto: what it seems to have doesn't count.
    const who = player({ handCounts: false });
    const job = oneHeader(who, CARD, TWIN, softwareTarget());
    job.start(0);
    await job.initSegment();
    await take(job, who, 0, 3);
    left(who, 4, 0);
    still();
    const request = open(job, 4);
    await over(job, fake, 1);
    pass(4500);
    await stillWaits(request);
    assert.deepEqual(from(fake), [0]);
    pass(500);
    await over(job, fake, 2);
    assert.deepEqual(from(fake), [0, 4]);
    pass(9500);
    await stillWaits(request, 'after 14.5 s');
    if (skips) {
      // (The old request stays open: a player can close it late, or never.)
      skip(who, 1);
      await take(job, who, 1, 3);
      const again = open(job, 4);
      pass(14_500);
      await stillWaits(again, '14.5 s after the new one');
      pass(500);
      assert.equal(await answered(again), START_AGAIN);
    } else pass(500);
    assert.equal(await answered(request), START_AGAIN);
    assert.equal(fake.runs.length, 2);
  }
});

test('the wait for a missing part goes on when its request is closed: many a player asks again every 10 s', async () => {
  const fake = fakeConverter(() => ({ ...HEADER, FAKE_FAIL_AT: 4 }));
  const who = player({ handCounts: false });
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 0);
  still();
  const closing = new AbortController();
  const first = open(job, 4, closing.signal);
  await over(job, fake, 1);
  pass(10_000);
  await stillWaits(first);
  closing.abort();
  await answered(first);
  pass(500);
  const again = open(job, 4);
  pass(4000);
  await stillWaits(again, '14.5 s after the first request');
  pass(500);
  assert.equal(await answered(again), START_AGAIN);
  assert.deepEqual(from(fake), [0]);
});

test('a paused viewer isn\'t told to start again', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 6);
  still();
  for (let i = 0; i < 2; i++) {
    const asked = refused(job, 4, 503, 'not_ready');
    await over(job, fake, 1);
    pass(31_000);
    await asked;
  }
  // The film goes on: 6 s later it is used up.
  who.hand.position(10_000, true, 1, filmTiming.now());
  const request = open(job, 4);
  pass(5000);
  await stillWaits(request);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
});

test('finished parts still go out while it waits, and no run starts', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 6 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  await over(job, fake, 1);
  // It asks for several at once. Parts 4 and 5 are finished: 8 s more.
  left(who, 4, 0.5);
  const request = open(job, 6);
  pass(5000);
  await stillWaits(request);
  await take(job, who, 4, 5);
  left(who, 6, 0.5);
  pass(500);
  assert.equal(await answered(request), START_AGAIN);
  await take(job, who, 2, 5);
  assert.deepEqual(from(fake), [0]);
});

test('when the rest of the film is finished it stays where it is, however little that is', async () => {
  const fake = fakeConverter((run) => (run === 1 ? HEADER : { ...HEADER, FAKE_FAIL_AT: 1792 }));
  const who = player();
  const job = oneHeader(who, CARD, TWIN);
  job.start(1797);
  await job.initSegment();
  await take(job, who, 1797);
  await over(job, fake, 1);
  skip(who, 1790);
  await take(job, who, 1790, 1791);
  left(who, 1792, 16);
  await over(job, fake, 2);
  // On to the last three parts: 9 s in all, and none missing after them.
  skip(who, 1797);
  await take(job, who, 1797);
  left(who, 1798, 1);
  pass(20_000);
  assert.deepEqual([from(fake), job.entry.entryId, job.failed], [[1797, 1790], 'card', null]);
});

test('the converter that is ended has gone before its player is told', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : OTHER));
  const who = player();
  const job = oneHeader(who, CARD, TWIN);
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  const state = job.film!;
  let leaving = false;
  const { giveUp } = job as unknown as { giveUp: (...o: unknown[]) => void };
  Object.assign(job, { giveUp: (...o: unknown[]) => ((leaving ||= !!state.leaving), giveUp.apply(job, o)) });
  assert.equal(await answered(open(job, 4)), START_AGAIN);
  assert.deepEqual([from(fake), leaving, job.busy], [[0, 4], false, false]);
});

test('a skip then is told at once', async () => {
  for (const handCounts of [true, false]) {
    const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : HEADER));
    const who = player({ handCounts });
    const job = oneHeader(who, CARD, softwareTarget());
    job.start(0);
    await job.initSegment();
    await take(job, who, 0, 3);
    left(who, 4, 16);
    await over(job, fake, 1);
    still();
    // And again, should the player only skip once more.
    for (const n of [300, 600]) {
      skip(who, n);
      assert.equal(await answered(open(job, n)), START_AGAIN);
    }
    skip(who, 2);
    await take(job, who, 2, 3);
    assert.deepEqual(from(fake), [0]);
  }
});

test('no machine with the same encoder: start again without another try', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  assert.equal(await answered(open(job, 4)), START_AGAIN);
  assert.equal(fake.runs.length, 1);
});

test('one part alone with FLAC on the same machine is no other header', async () => {
  // The header of newly encoded FLAC differs from run to run; the fake one's says where the run began.
  const fake = fakeConverter();
  const who = player();
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(0);
  await job.initSegment();
  await take(job, who, 0);
  skip(who, 1799);
  await take(job, who, 1799);
  assert.match(body(job, 1799), /^part 1799 of the run from 1799 /);
  assert.deepEqual([from(fake), job.failed], [[0, 1799], null]);
  assert.equal(said(job, /other bytes/).length, 1, 'said once');
});

test('the same card in another way: its header is compared too', async () => {
  for (const same of [true, false]) {
    const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : same ? HEADER : OTHER));
    const who = player();
    const job = oneHeader(who, { ...CARD, softwareDecode: true }, softwareTarget());
    job.start(0);
    await job.initSegment();
    await take(job, who, 0, 3);
    left(who, 4, 0.9);
    const answer = await answered(open(job, 4));
    assert.deepEqual(fake.runs.map((run) => [run.from, option(run, '-hwaccel')]), [[0, 'cuda'], [4, null]]);
    if (same) assert.match(answer!, /^part 4 of the run from 4 /);
    else assert.equal(answer, START_AGAIN);
  }
});

test('the machine that is tried fails as well: the next one of that kind is tried, and the film goes on there', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : run === 2 ? { FAKE_FAIL_AT: 0 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, TWIN, softwareTarget(), { ...TWIN, entryId: 'third', label: 'Third' });
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 10);
  await take(job, who, 4);
  assert.deepEqual([from(fake), job.entry.entryId], [[0, 4, 4], 'third']);
});

test('the header of an earlier run can be read only later, and is another one: what that run has made is made again', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : run === 2 ? { ...OTHER, FAKE_FAIL_AT: 6 } : HEADER));
  const who = player();
  const job = oneHeader(who, CARD, TWIN, { ...TWIN, entryId: 'third', label: 'Third' });
  const { readFileSync } = fs;
  let unread = true;
  cleanup.push(() => void (fs.readFileSync = readFileSync));
  fs.readFileSync = ((file: string, o: object) => {
    if (unread && file === path.join(job.dir, 'init2.mp4')) throw Object.assign(new Error('EMFILE: too many open files, open'), { code: 'EMFILE' });
    return readFileSync(file, o);
  }) as unknown as typeof fs.readFileSync;
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 10);
  const request = open(job, 4);
  await until('the third machine', () => job.segmentExists(6));
  assert.equal(request.answer, null, 'nobody knows whether part 4 fits');
  unread = false;
  assert.match((await answered(request))!, /^part 4 of the run from 4 /);
  await take(job, who, 5, 6);
  assert.deepEqual([from(fake), job.entry.entryId, job.failed], [[0, 4, 6, 4], 'third', null]);
  assert.match(body(job, 5), new RegExp(` by ${fake.runs[3].pid} `));
  assert.equal(said(job, /made again \(parts 4 to 5\)/).length, 1);
});

test('a card whose settings say stop is tried again, and the film moves nowhere', async () => {
  hurry();
  const fake = fakeConverter(() => ({ ...HEADER, FAKE_FAIL_AT: 4 }));
  const who = player();
  const job = oneHeader(who, { ...CARD, onFailure: 'stop' }, TWIN);
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  assert.equal(await answered(open(job, 4)), '410 conversion_failed');
  assert.deepEqual([from(fake), job.entry.entryId], [[0, 4, 4], 'card']);
});

/** A computer in the list with a card like the first one. `comes`: it connects, and says that it has this FFmpeg. */
function shed() {
  const { worker } = reg.createWorker('Shed');
  const sent: { type: string; args?: string[] }[] = [];
  const send = (m: unknown) => void sent.push(m as { type: string });
  cleanup.push(() => {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  });
  return {
    entry: { ...CARD, entryId: 'shed', label: 'Shed', workerId: worker.id, physicalKey: 'worker:shed' },
    comes: (ffmpegVersion: string | null) => reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion, serverUrl: 'http://127.0.0.1:1' }, send, () => {}),
    /** The first parts of the runs it got. */
    runs: () => sent.filter((m) => m.type === 'job.start').map((m) => Number(option(m, '-start_number'))),
  };
}

for (const [what, version, tried] of [['another FFmpeg isn\'t tried', () => 'ffmpeg version 0.1', false], ['the same FFmpeg is tried', ffmpegVersionString, true], ['one that doesn\'t say which FFmpeg it has is tried', () => null, true]] as const) {
  test(`a computer with the same kind of card: ${what}`, async () => {
    const fake = fakeConverter(() => ({ ...HEADER, FAKE_FAIL_AT: 4 }));
    const pc = shed();
    pc.comes(version());
    const who = player();
    const job = oneHeader(who, CARD, pc.entry, softwareTarget());
    job.start(0);
    await job.initSegment();
    await take(job, who, 0, 3);
    left(who, 4, 10);
    await until('the failure', () => job.exited || pc.runs().length > 0);
    pass(500);
    assert.deepEqual([pc.runs(), fake.runs.length], [tried ? [4] : [], 1]);
  });
}

test('a computer that writes another header: its run is ended, and nothing that still comes from it is taken', async () => {
  const fake = fakeConverter(() => ({ ...HEADER, FAKE_FAIL_AT: 4 }));
  const who = player();
  const { job, ...pc } = await workerJob('Other shed', { ...FMP4, film: who });
  Object.assign(job, { chain: [CARD, { ...job.entry, hw: 'nvenc' }], hw: 'nvenc' });
  job.start(0);
  await job.initSegment();
  await take(job, who, 0, 3);
  left(who, 4, 10);
  await until('its run', () => pc.starts().length === 1);
  // Part 5 is finished there as well, and on its way.
  await pc.put('list', listOf({ 4: 4, 5: 4 }));
  await pc.put('init', 'another header');
  await pc.put(4, 'by the computer '.padEnd(400, '.'));
  await until('the end of its run', () => job.exited);
  await pc.put(5, 'by the computer '.padEnd(400, '.'));
  assert.deepEqual([4, 5].map((n) => job.segmentExists(n)), [false, false]);
  left(who, 4, 0.9);
  assert.equal(await answered(open(job, 4)), START_AGAIN);
  assert.deepEqual([from(fake), pc.first(), pc.killed()], [[0], [4], 1]);
});

const LADDER: HlsRendition[] = [720, 480, 360].map((height, id) => ({ id, height, width: Math.round((height * 16) / 9), videoKbps: 4000 - id * 1500, bandwidth: 4_500_000 - id * 1_500_000, label: `${height}p` }));
const encoders = (fake: ReturnType<typeof fakeConverter>) => fake.runs.map((run) => option(run, '-c:v'));

test('Auto: a quality that is made again on another machine is compared with what the player has', async () => {
  for (const same of [true, false]) {
    const fake = fakeConverter((run) => (run < 4 || same ? HEADER : OTHER));
    const who = player();
    const m = createRenditionManager(`film-${process.pid}-again-${same}`, { ...FILM, ...FMP4, film: who }, LADDER, 0, 0);
    cleanup.push(() => m.stop());
    // Only two are there at a time: the third one ends the first, which is made anew then, and its header isn't asked for again.
    for (const quality of [0, 1, 2]) {
      await m.init(quality);
      await m.segment(quality, quality);
      who.hand.sent(quality * 4000, (quality + 1) * 4000);
    }
    // The machine that wrote the header isn't in the list any more, nor one like it.
    const { createJob } = m.o;
    Object.assign(m.o, { createJob: (...o: Parameters<typeof createJob>) => Object.assign(createJob(...o), { chain: [TWIN], hw: 'nvenc' }) });
    left(who, 3, 0.9);
    const asked = m.segment(0, 3);
    if (same) assert.match(fs.readFileSync(await asked, 'utf8'), /^part 3 of the run from 3 /);
    else await assert.rejects(asked, { statusCode: 410, code: 'start_again' });
    assert.deepEqual(encoders(fake), ['libx264', 'libx264', 'libx264', 'h264_nvenc']);
  }
});

/** Which of NVIDIA's cards made each run. */
const places = (fake: ReturnType<typeof fakeConverter>) => fake.runs.map((run) => option(run, '-init_hw_device'));
/** Every kind of encoder writes a header of its own. */
const byEncoder = (_run: number, args: string[]) => ({ FAKE_HEADER: `the header of ${option({ args }, '-c:v')}` });
/** A graphics card that has passed the hardware test, by its place in the computer. */
function card(place: number, hw: 'nvenc' | 'qsv'): HwMethodResult {
  const encode = (codec: TranscodeVideoCodec) => ({ works: codec === 'h264', error: null, fps: 200, encoder: `${codec}_${hw}` });
  return {
    id: `${hw}:${place}`, hwAccel: hw, label: hw, device: null, gpuIndex: place, deviceName: hw === 'nvenc' ? 'NVIDIA GeForce RTX 4070' : 'Intel UHD Graphics 770', deviceKey: `pci:${place}`, available: true, works: true, error: null,
    encode: { h264: encode('h264'), hevc: encode('hevc'), av1: encode('av1') }, decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: false, notes: [],
  };
}
/**
 * Until the end of the test this server has these cards, in the admin's list in this order, each for no more than `maxJobs` conversions.
 * Its processor converts nothing, unless `cpu` says so.
 */
function cards(balancing: TranscodeBalancing, methods: HwMethodResult[], maxJobs?: number, cpu = false) {
  const { transcoding } = getSettings();
  cleanup.push(() => {
    setDetectReport(null);
    updateSettings({ transcoding });
  });
  updateSettings({ transcoding: {
    ...transcoding, mode: 'advanced', balancing, softwareFallback: cpu,
    targets: methods.map(({ hwAccel, deviceKey, gpuIndex }) => ({ id: `card-${gpuIndex}`, enabled: true, hwAccel, deviceKey: deviceKey!, gpuIndex: gpuIndex!, softwareDecode: false, maxJobs })),
  } });
  setDetectReport({
    ranAt: '', durationMs: 0, platform: process.platform, arch: 'x64', ffmpeg: { path: '', version: null, hwaccels: [], encoders: [], filters: [] }, devices: [], methods,
    recommendation: { id: '', hwAccel: 'none', device: null, gpuIndex: null, reason: '' },
  } satisfies HwDetectReport);
}
let films = 0;
/** So many films of others are on the first card, until the end of the test. */
function others(count: number) {
  for (let n = 0; n < count; n++) {
    jobLoad.set(`other-${n}`, { entryId: 'card-1', physicalKey: 'local:pci:1' });
    cleanup.push(() => jobLoad.delete(`other-${n}`));
  }
}
/** A film in Auto. Its player has next to nothing in hand, and asks for the next part in one quality after the other, each time with its header. */
function inAuto() {
  const who = player();
  const m = createRenditionManager(`film-${process.pid}-cards-${++films}`, { ...FILM, ...FMP4, film: who }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  let n = 0;
  return async (...qualities: number[]) => {
    for (const quality of qualities) {
      left(who, n, 0.9);
      await m.init(quality);
      await m.segment(quality, n);
      who.hand.sent(n * 4000, (n + 1) * 4000);
      n++;
    }
  };
}

for (const balancing of ['priority', 'least-busy', 'proportional'] as const) {
  test(`Auto, two unlike cards, ${balancing}: a quality that is made again begins at the card that wrote its header`, async () => {
    cards(balancing, [card(1, 'nvenc'), card(2, 'qsv')]);
    const fake = fakeConverter(byEncoder);
    // Only two are there at a time, so each is made again when its turn comes. By load the other card would then be next.
    await inAuto()(0, 1, 2, 0, 1, 2);
    const second = balancing === 'priority' ? 'h264_nvenc' : 'h264_qsv';
    assert.deepEqual(encoders(fake), ['h264_nvenc', second, 'h264_nvenc', 'h264_nvenc', second, 'h264_nvenc']);
  });
}

test('Auto: the first card had no room when the film began, and has it again: what the second one began it goes on with', async () => {
  cards('priority', [card(1, 'nvenc'), card(2, 'qsv')], 2);
  const fake = fakeConverter(byEncoder);
  cleanup.push(() => ['a', 'b'].forEach(jobLoad.delete));
  for (const other of ['a', 'b']) jobLoad.set(other, { entryId: 'card-1', physicalKey: 'local:pci:1' });
  const play = inAuto();
  await play(0);
  for (const other of ['a', 'b']) jobLoad.delete(other);
  await play(1, 2, 0);
  assert.deepEqual(encoders(fake), ['h264_qsv', 'h264_nvenc', 'h264_nvenc', 'h264_qsv']);
});

for (const cpu of [true, false]) {
  test(`Auto: the card that wrote the header is full by now, and takes the quality that is made again all the same${cpu ? ', though the processor may convert' : ''}`, async () => {
    cards('priority', [card(1, 'nvenc'), card(2, 'qsv')], 2, cpu);
    const fake = fakeConverter(byEncoder);
    const play = inAuto();
    await play(0, 1, 2);
    others(2);
    await play(0);
    assert.deepEqual([places(fake), jobLoad.view().entry('card-1')], [Array(4).fill('cuda=cu:1'), 3], 'one more than its limit');
    // A quality that the player hasn't had yet goes where there is room.
    await inAuto()(0);
    assert.equal(encoders(fake).at(-1), 'h264_qsv');
  });
}

/** Until the end of the test: which entry of the list each run is on, as far as its place there counts. */
function entries() {
  const used: string[] = [];
  const { set } = jobLoad;
  cleanup.push(() => void (jobLoad.set = set));
  jobLoad.set = (id, job) => {
    if (job.film) used.push(job.entryId);
    set(id, job);
  };
  return used;
}
/** The admin changes the first entry of the list. */
function change(o: Partial<TranscodeTarget>) {
  const { transcoding } = getSettings();
  updateSettings({ transcoding: { ...transcoding, targets: transcoding.targets.map((t, i) => (i === 0 ? { ...t, ...o } : t)) } });
}
for (const [what, now, goesOn] of [
  ['its entry is off', () => change({ enabled: false }), true],
  ['its entry isn\'t for such a film any more', () => change({ conditions: { range: 'hdr' } }), true],
  ['its entry stands for a card of another kind', () => cards('priority', [card(1, 'qsv'), card(2, 'qsv')], 2, true), false],
] as const) {
  test(`Auto: the card that wrote the header is full by now, and ${what}: the next one is tried`, async () => {
    cards('priority', [card(1, 'nvenc'), card(2, 'nvenc')], 2, true);
    fakeConverter(byEncoder);
    const used = entries();
    const play = inAuto();
    await play(0, 1, 2);
    others(2);
    now();
    if (goesOn) await play(0);
    else await assert.rejects(play(0), { statusCode: 410, code: 'start_again' });
    assert.deepEqual(used, ['card-1', 'card-1', 'card-1', 'card-2']);
  });
}

test('Auto: no entry of the list may write the header that the player has: it starts again', async () => {
  cards('priority', [card(1, 'nvenc')]);
  const fake = fakeConverter(byEncoder);
  const play = inAuto();
  await play(0, 1, 2);
  cards('priority', [card(2, 'qsv')]);
  await assert.rejects(play(0), { statusCode: 410, code: 'start_again' });
  assert.deepEqual(encoders(fake), ['h264_nvenc', 'h264_nvenc', 'h264_nvenc', 'h264_qsv']);
});

test('Auto: the card that wrote the header is gone, and a quality that is made again begins at the next one of its kind', async () => {
  cards('priority', [card(1, 'nvenc'), card(2, 'qsv'), card(3, 'nvenc')]);
  const fake = fakeConverter(byEncoder);
  const play = inAuto();
  await play(0, 1, 2);
  cards('priority', [card(2, 'qsv'), card(3, 'nvenc')]);
  await play(0);
  assert.deepEqual(places(fake), ['cuda=cu:1', 'cuda=cu:1', 'cuda=cu:1', 'cuda=cu:3']);
});

test('Auto: the card that wrote the header fails when its quality is made again, and the one that the list began with still counts', async () => {
  for (const kind of ['qsv', 'nvenc'] as const) {
    cards('least-busy', [card(1, 'nvenc'), card(2, kind)]);
    const fake = fakeConverter((run, args) => ({ ...byEncoder(run, args), ...(run === 4 ? { FAKE_FAIL_AT: 0 } : {}) }));
    const play = inAuto();
    await play(0, 1, 2);
    // A new session can use the other card, whatever that writes; and one of the same kind goes on with the film.
    if (kind === 'qsv') await assert.rejects(play(0), { statusCode: 410, code: 'start_again' });
    else await play(0);
    assert.deepEqual(places(fake).slice(3), kind === 'qsv' ? ['cuda=cu:1'] : ['cuda=cu:1', 'cuda=cu:2']);
  }
});

/* ------------------------------ films that go on anywhere ------------------------------- */

test('a film with a header per part goes on instead', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 4 } : OTHER));
  const who = player({ headerPerPart: true });
  const job = oneHeader(who, CARD, softwareTarget());
  const header = async (n: number) => fs.readFileSync(await job.partHeader(n), 'utf8');
  job.start(0);
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  await take(job, who, 4, 5);
  assert.deepEqual([await header(3), await header(4)], ['the header', 'another header']);
  assert.deepEqual([from(fake), job.entry.entryId], [[0, 4], 'software']);
});

test('a film that moves freely and fails on the last machine is tried there again, and then ends with `conversion_failed`', async () => {
  hurry();
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 4 }));
  const who = player();
  const job = filmJob({ film: who });
  onCard(job);
  job.start(0);
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  assert.equal(await answered(open(job, 4)), '410 conversion_failed');
  assert.deepEqual(fake.runs.map((run) => [run.from, option(run, '-c:v')]), [[0, 'h264_nvenc'], [4, 'libx264'], [4, 'libx264'], [4, 'libx264']]);
});

test('a film that moves freely in H.264, with only a card for AV1 behind its own: tried again on its own, and then `conversion_failed`', async () => {
  hurry();
  const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 4 }));
  const who = player({ headerPerPart: true });
  const job = oneHeader(who, CARD, { ...TWIN, codec: 'av1', noH264: true });
  job.start(0);
  await take(job, who, 0, 3);
  left(who, 4, 0.9);
  assert.equal(await answered(open(job, 4)), '410 conversion_failed');
  assert.deepEqual([from(fake), job.entry.entryId], [[0, 4, 4], 'card']);
});

test('a film that moves freely waits for a computer that isn\'t there, and goes on when it comes, or starts again when its film is used up', async () => {
  for (const comes of [true, false]) {
    const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 4 }));
    const pc = shed();
    const who = player();
    const job = filmJob({ film: who });
    Object.assign(job, { chain: [CARD, pc.entry], hw: 'nvenc' });
    job.start(0);
    await take(job, who, 0, 3);
    left(who, 4, 5);
    const request = open(job, 4);
    await over(job, fake, 1);
    pass(20_000);
    await stillWaits(request);
    if (comes) {
      pc.comes(null);
      pass(500);
      assert.deepEqual([pc.runs(), job.entry.entryId], [[4], 'shed']);
      job.stop();
      continue;
    }
    left(who, 4, 0.9);
    pass(500);
    assert.equal(await answered(request), START_AGAIN);
    assert.equal(fake.runs.length, 1);
  }
});

/* ----------------------------------- before Play ---------------------------------------- */

test('a prepared film with one header whose card fails before Play: the next machine makes it from its first part, no 410', async () => {
  const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 12 } : OTHER));
  const who = player();
  const job = oneHeader(who, CARD, softwareTarget());
  job.start(10);
  job.hold(12);
  await until('the parts of the second one', () => job.segmentExists(12));
  assert.deepEqual([from(fake), job.entry.entryId], [[10, 10], 'software']);
  job.release();
  who.hand.started(filmTiming.now());
  assert.equal(fs.readFileSync(await job.initSegment(), 'utf8'), 'another header');
  await take(job, who, 10, 13);
  const { pid } = fake.runs[1];
  for (const n of [10, 11, 12, 13]) assert.match(body(job, n), new RegExp(`^part ${n} of the run from 10 by ${pid} `));
  assert.equal(job.failed, null);
});

for (const [asksFor, partFirst] of [['the header', false], ['a part', true]] as const) {
  test(`a prepared film with one header whose card goes on in another way before Play, and its player asks for ${asksFor} first: all of it is ready, no 410`, async () => {
    const fake = fakeConverter((run) => (run === 1 ? { ...HEADER, FAKE_FAIL_AT: 12 } : OTHER));
    const who = player();
    const job = oneHeader(who, { ...CARD, softwareDecode: true }, softwareTarget());
    job.start(10);
    job.hold(12);
    await until('the parts of the second run', () => job.segmentExists(12));
    assert.deepEqual(fake.runs.map((run) => [run.from, option(run, '-hwaccel')]), [[10, 'cuda'], [10, null]]);
    job.release();
    who.hand.started(filmTiming.now());
    if (partFirst) await take(job, who, 10);
    assert.equal(fs.readFileSync(await job.initSegment(), 'utf8'), 'another header');
    await take(job, who, 10, 13);
    const { pid } = fake.runs[1];
    for (const n of [10, 11, 12, 13]) assert.match(body(job, n), new RegExp(`^part ${n} of the run from 10 by ${pid} `));
    assert.deepEqual([from(fake), job.failed], [[10, 10], null]);
  });
}

test('a prepared HEVC film whose card fails each time after some parts: it still tries H.264 there, and begins anew with that', async () => {
  const fake = fakeConverter((run) => (run < 3 ? { ...HEADER, FAKE_FAIL_AT: 12 } : OTHER));
  const who = player();
  const job = oneHeader(who, { ...CARD, codec: 'hevc', softwareDecode: true }, softwareTarget());
  Object.assign(job, { codec: 'hevc' });
  job.start(10);
  job.hold(12);
  await until('the parts of the last run', () => job.segmentExists(12));
  assert.deepEqual(fake.runs.map((run) => [run.from, option(run, '-c:v'), option(run, '-hwaccel')]), [[10, 'hevc_nvenc', 'cuda'], [10, 'hevc_nvenc', null], [10, 'h264_nvenc', 'cuda']]);
  job.release();
  who.hand.started(filmTiming.now());
  await take(job, who, 10, 12);
  assert.equal(fs.readFileSync(await job.initSegment(), 'utf8'), 'another header');
  assert.deepEqual([fake.runs.length, job.entry.entryId, job.failed], [3, 'card', null]);
});
