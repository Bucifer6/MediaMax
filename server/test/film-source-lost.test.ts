// A film that its converter reads over HTTP: a provider's, or one that a worker converts and gets from this server. When
// such a source breaks off the converter often says that all went well, just as at the end of a film that is shorter than
// its file says. Only a film whose last picture is found before that place has ended there; otherwise it is tried again.
import { before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { ffmpegAvailable, filmEnd, filmTiming } = await import('../src/services/transcoder.ts');
const { db } = await import('../src/db.ts');
const { nowIso } = await import('../src/util/misc.ts');
const { fakeConverter, sleep, until } = await import('./film-fake.ts');
const { ask, cleanup, cutOff, filmJob, from, listOf, onCard, play, realFilm, refused, said, workerJob } = await import('./film-jobs.ts');

const noFfmpeg = !ffmpegAvailable() && 'ffmpeg not installed';
/** 100 s of film, and the same films cut off at about 40 s. */
let film = '';
let film41 = '';
let mp4 = '';
let mp441 = '';
before(() => {
  if (noFfmpeg) return;
  film = realFilm(100);
  film41 = cutOff(film, 0.4);
  mp4 = realFilm(100, 'film.mp4');
  mp441 = cutOff(mp4, 0.4);
});

/** How far the film jobs' clock has been put forward, in ms. */
let ahead = 0;
beforeEach(() => {
  ahead = 0;
  filmTiming.now = () => performance.now() + ahead;
});

/** A provider's server with one film, of which it gives everything, or from 40 % on nothing. */
async function provider(file: string) {
  const size = fs.statSync(file).size;
  const all = fs.readFileSync(file);
  const p = {
    away: null as null | 'refuses' | 'breaks off' | 'says nothing',
    /** Before each answer, in ms. */
    slow: 0,
    agents: [] as (string | undefined)[],
    open: 0,
    url: '',
  };
  const server = http.createServer(async (req, res) => {
    p.agents.push(req.headers['user-agent']);
    p.open++;
    res.on('close', () => p.open--);
    if (p.slow) await sleep(p.slow);
    const [, a, b] = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '') ?? [];
    const first = Number(a ?? 0);
    const last = b ? Number(b) : size - 1;
    const there = p.away ? Math.round(size * 0.4) : size;
    if (p.away === 'says nothing') return;
    if (first >= there && p.away === 'refuses') return void res.writeHead(503).end();
    if (first >= size) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    res.writeHead(206, { 'content-length': last - first + 1, 'accept-ranges': 'bytes', 'content-range': `bytes ${first}-${last}/${size}` });
    if (last < there) return void res.end(all.subarray(first, last + 1));
    res.write(all.subarray(first, Math.max(first, there)), () => setTimeout(() => res.destroy(), 20));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  cleanup.push(() => {
    server.closeAllConnections();
    server.close();
  });
  p.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/${path.basename(file)}`;
  return p;
}
const INPUT_ARGS = ['-user_agent', 'the provider asks for this'];
/** What the converter leaves of a run past the end, and of one whose source broke off without its noticing. */
const nothingFrom = (seconds: number) => ({ FAKE_SECONDS: seconds });

for (const away of ['refuses', 'breaks off', 'says nothing'] as const) {
  test(`a provider's server that ${away} in the middle of a film: that is not the film's end, and it plays on when the server is back`, { skip: noFfmpeg }, async () => {
    filmTiming.requestMs = 1500;
    filmTiming.endMs = 1000;
    const p = await provider(film);
    const fake = fakeConverter(() => (p.away ? nothingFrom(40) : {}));
    const job = filmJob({ input: p.url, inputArgs: INPUT_ARGS, durationSec: 100 });
    p.away = away;
    job.start(5);
    await play(job, 5, 9);
    for (let i = 0; i < 3; i++) await refused(job, 10, 503, 'not_ready');
    assert.ok(fake.runs.filter((r) => r.from === 10).length >= 2, `runs from ${from(fake)}`);
    assert.ok(p.agents.includes(INPUT_ARGS[1]), 'the file is asked with the film\'s own input options');
    p.away = null;
    await ask(job, 10, 8000);
    await play(job, 11, 24);
    assert.deepEqual([job.failed, filmEnd(p.url), said(job, /the film ends before/)], [null, null, []]);
  });
}

test('a provider\'s server that stays away is given up after two minutes, and a skip somewhere else tries again', { skip: noFfmpeg }, async () => {
  filmTiming.requestMs = 700;
  const p = await provider(film);
  fakeConverter(() => (p.away ? nothingFrom(40) : {}));
  const job = filmJob({ input: p.url, durationSec: 100 });
  p.away = 'refuses';
  job.start(10);
  let answer = '';
  for (let i = 0; i < 30 && answer !== 'conversion_failed'; i++) {
    answer = await job.waitForSegment(10).then(() => 'a part', (e) => e.code);
    assert.match(answer, /^(not_ready|conversion_failed)$/);
    if (answer === 'not_ready') ahead += 20_000;
  }
  assert.equal(answer, 'conversion_failed');
  assert.ok(ahead >= 80_000, `after ${ahead / 1000} s`);
  p.away = null;
  await ask(job, 20);
});

test('while the file is asked for its end no other run is started, and the requests wait', { skip: noFfmpeg }, async () => {
  const p = await provider(film);
  const fake = fakeConverter(() => (p.slow ? nothingFrom(40) : {}));
  const job = filmJob({ input: p.url, durationSec: 100 });
  p.slow = 700;
  job.start(15);
  const waiting = ask(job, 15);
  await until('the question', () => p.agents.length > 0);
  assert.equal(fake.runs.length, 2);
  await sleep(600);
  assert.deepEqual([fake.runs.length, job.busy], [2, true]);
  // Back into the film: that is made, and then the provider isn't asked at the same time.
  const back = Date.now();
  await ask(job, 3);
  assert.ok(Date.now() - back < 1500, `${Date.now() - back} ms`);
  await until('the question to be dropped', () => p.open === 0, 1000);
  p.slow = 0;
  await waiting;
});

test('a job that is stopped while the file is asked for its end leaves nothing running', { skip: noFfmpeg }, async () => {
  const p = await provider(film);
  fakeConverter(() => nothingFrom(40));
  const job = filmJob({ input: p.url, durationSec: 100 });
  p.away = 'says nothing';
  job.start(15);
  const waiting = refused(job, 15, 404, 'stream_stopped');
  await until('the question', () => p.open > 0);
  job.stop();
  await waiting;
  await until('its connection to be closed', () => p.open === 0, 1000);
});

for (const kind of ['mkv', 'mp4'] as const) {
  test(`a provider's film that really is shorter than its header says still ends (${kind})`, { skip: noFfmpeg }, async () => {
    const p = await provider(kind === 'mkv' ? film41 : mp441);
    const o = { input: p.url, inputArgs: INPUT_ARGS, durationSec: 100, bitrate: 300, maxHeight: null, sourceHeight: 90 };
    const job = filmJob(o);
    job.start(8);
    await play(job, 8, 9);
    // Its last part is not whole.
    let n = 10;
    while (await job.waitForSegment(n).then(() => true, (e) => e.code !== 'past_end' && assert.fail(e))) n++;
    assert.ok(n >= 9 && n <= 11, `it ends before part ${n}`);
    // Far past it.
    const skipped = filmJob(o);
    skipped.start(20);
    await refused(skipped, 20, 416, 'past_end');
    await refused(skipped, n, 416, 'past_end');
    await ask(skipped, n - 1);
    // A provider can put another film at the same address, and nothing would tell.
    assert.equal(filmEnd(p.url), null);
  });
}

test('a part that a broken connection cut short is made again when somebody waits for it, not at once', { skip: noFfmpeg }, async () => {
  const p = await provider(film);
  const fake = fakeConverter((run) => (run === 1 ? { FAKE_SHORT_AT: '10:1.2', FAKE_MESSAGE: '[in#0/matroska,webm @ 0x5] File ended prematurely at pos. 747 (0x2eb)' } : {}));
  const job = filmJob({ input: p.url, durationSec: 100 });
  job.start(5);
  await play(job, 5, 6);
  await until('the run to end', () => job.exited);
  await sleep(1200);
  assert.deepEqual(from(fake), [5]);
  await ask(job, 10);
  assert.deepEqual(from(fake), [5, 10]);
});

/* --------------------------------- a worker ------------------------------- */

const library = `lost-${process.pid}`;
/** The folder a film lies in is one the server serves from, as a library's is. */
function inLibrary(file: string): string {
  if (!db.get('SELECT id FROM libraries WHERE id = ?', library)) db.insert('libraries', { id: library, name: 'Films', type: 'movies', paths: JSON.stringify([path.dirname(file)]), created_at: nowIso() });
  return file;
}
/** A run of the worker that made nothing, and says that all went well. */
async function nothingMade(w: Awaited<ReturnType<typeof workerJob>>, run: number, n: number) {
  await until(`run ${run}`, () => w.starts().length === run, 6000);
  await w.put(n, '');
  await w.put('list', `${listOf({ [n]: 0 })}#EXT-X-ENDLIST\n`);
}

for (const [how, breaks, seen] of [
  ['is not there', () => {
    fs.renameSync(film, `${film}.away`);
    return () => fs.renameSync(`${film}.away`, film);
  }, 404],
  ['can\'t be read from one place on', () => {
    const real = fs.createReadStream;
    (fs as { createReadStream: unknown }).createReadStream = (file: string, o: object) => {
      const s = real(file, o);
      const push = s.push.bind(s);
      let pieces = 0;
      s.push = (piece: unknown) => {
        if (file !== film || ++pieces <= 3) return push(piece);
        s.destroy(Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' }));
        return false;
      };
      return s;
    };
    return () => void ((fs as { createReadStream: unknown }).createReadStream = real);
  }, 'cut off'],
] as const) {
  test(`a worker's film that ${how}: that is not its end, nor the worker's fault`, { skip: noFfmpeg }, async () => {
    const w = await workerJob(`Shed whose film ${how}`, { input: inLibrary(film), durationSec: 100 });
    w.job.start(23);
    const waiting = ask(w.job, 23);
    const again = breaks();
    cleanup.push(again);
    for (const run of [1, 2]) {
      await until(`run ${run}`, () => w.starts().length === run, 6000);
      assert.equal(await w.read(), seen);
      await nothingMade(w, run, 23);
      w.exit();
    }
    again();
    cleanup.pop();
    await until('the third run', () => w.starts().length === 3, 6000);
    await w.put(23, 'x'.repeat(200));
    await waiting;
    assert.deepEqual([w.first(), w.job.failed, filmEnd(film), w.job.info!.hwFallback], [[23, 23, 23], null, null, null]);
  });
}

test('a worker\'s runs that make nothing although this server finds film there', { skip: noFfmpeg }, async () => {
  const w = await workerJob('Deaf shed', { input: inLibrary(film), durationSec: 100 });
  w.job.start(23);
  const waiting = ask(w.job, 23);
  for (const run of [1, 2]) {
    await nothingMade(w, run, 23);
    w.exit();
  }
  await until('the third run', () => w.starts().length === 3, 6000);
  await w.put(23, 'x'.repeat(200));
  await waiting;
  assert.deepEqual([w.first(), filmEnd(film)], [[23, 23, 23], null]);
});

test('a worker finds a film\'s real end too, also when its list arrives after the word that its run is over', { skip: noFfmpeg }, async () => {
  const w = await workerJob('Last shed', { input: cutOff(film, 0.4), durationSec: 100 });
  w.job.start(23);
  const asked = refused(w.job, 23, 416, 'past_end');
  const whole = `${listOf({ 23: 0 })}#EXT-X-ENDLIST\n`;
  for (const run of [1, 2]) {
    await until('the run', () => w.starts().length === run, 1000);
    assert.equal(await w.put(23, ''), 200);
    // On its way already, and then not even that.
    const list = run === 1 ? w.upload('list') : null;
    list?.write(whole.slice(0, 20));
    await sleep(50);
    w.exit();
    await sleep(150);
    if (list) list.end(whole.slice(20));
    else assert.equal(await w.put('list', whole), 200);
  }
  await asked;
  assert.deepEqual([w.first(), said(w.job, /failed/)], [[23, 23], []]);
});

test('a worker\'s film that really is shorter ends, also when the converter there broke off reading itself', { skip: noFfmpeg }, async () => {
  const w = await workerJob('Short film shed', { input: inLibrary(film41), durationSec: 100 });
  w.job.start(23);
  const asked = refused(w.job, 23, 416, 'past_end');
  for (const run of [1, 2]) {
    await until(`run ${run}`, () => w.starts().length === run, 6000);
    // It goes to another place in the file (the first answer isn't read to its end), and to one past the file's end.
    const { args } = w.starts().at(-1);
    await new Promise<void>((done) => http.get(args[args.indexOf('-i') + 1], (res) => res.once('data', () => res.destroy()).on('close', done)));
    assert.equal(await w.read(fs.statSync(film41).size + 100), 416);
    w.say('[in#0/matroska,webm @ 0x5] File ended prematurely at pos. 747 (0x2eb)\n');
    await nothingMade(w, run, 23);
    w.exit();
  }
  await asked;
  // (Written down a moment after the answer: nobody waits for that.)
  await until('its end to be known', () => filmEnd(film41) !== null);
  const end = filmEnd(film41)!;
  assert.ok(end > 36 && end < 44, `${end} s`);
  assert.deepEqual(w.first(), [23, 23]);
});

test('a worker that can\'t convert the film hands it over, but not when this server couldn\'t read it', { skip: noFfmpeg }, async () => {
  fakeConverter();
  const w = await workerJob('Weak shed', { input: inLibrary(film), durationSec: 100 });
  const { chain } = w.job as unknown as { chain: object[] };
  chain.push({ ...chain[0], entryId: 'software', label: 'CPU', workerId: undefined, physicalKey: 'local:cpu' });
  w.job.start(3);
  const waiting = ask(w.job, 3);
  fs.renameSync(film, `${film}.away`);
  cleanup.push(() => fs.existsSync(`${film}.away`) && fs.renameSync(`${film}.away`, film));
  assert.equal(await w.read(), 404);
  w.say('[in#0 @ 0x5] Error opening input: Server returned 404 Not Found\n');
  w.exit(1);
  await until('the next run', () => w.starts().length === 2, 4000);
  assert.equal(w.job.info!.hwFallback, null);
  fs.renameSync(`${film}.away`, film);
  assert.equal(await w.read(), 206);
  w.say('Error while opening encoder\n');
  w.exit(1);
  await waiting;
  assert.match(w.job.info!.hwFallback ?? '', /Weak shed: Error while opening encoder/);
});

test('a graphics card is not left because its film could not be read, but still when it can\'t convert it', async () => {
  const fails = [
    { FAKE_FAIL_AT: 0, FAKE_MESSAGE: '[in#0/mpeg @ 0x5] Error during demuxing: Input/output error\nConversion failed!' },
    // A damaged film isn't a source that is away: the processor may get on with it where the card doesn't.
    { FAKE_FAIL_AT: 2, FAKE_MESSAGE: '[in#0/mpeg @ 0x5] Error during demuxing: Invalid data found when processing input\nError while decoding' },
  ];
  const fake = fakeConverter((run) => ({ FAKE_PART_MS: 300, ...fails[run - 1] }));
  const job = filmJob();
  onCard(job);
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([fake.runs.length, job.info!.hwAccel, job.info!.hwFallback], [2, 'nvenc', null]);
  await ask(job, 2);
  assert.match(job.info!.hwFallback ?? '', /Error while decoding/);
  assert.deepEqual([from(fake), job.info!.hwAccel], [[0, 0, 2], 'none']);
});
