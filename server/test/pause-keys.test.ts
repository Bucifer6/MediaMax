// A film that is paused with the keys the FFmpeg that comes with Vibe reads, as on Windows, by that very program:
// VIBE_PAUSE_FFMPEG names it. Any other one doesn't know them. Everything around it: pause-control.test.ts.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream';
import v8 from 'node:v8';
import vm from 'node:vm';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const converter = process.env.VIBE_PAUSE_FFMPEG;
if (converter) process.env.MEDIAMAX_FFMPEG = converter;
const { config } = await import('../src/config.ts');
const { answerTiming, conversionTest } = await import('../src/services/pauseControl.ts');
const { converterSpawn, filmTiming } = await import('../src/services/transcoder.ts');
const { partLimits } = await import('../src/services/filmRuns.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { REMOVE, sleep, until } = await import('./film-fake.ts');
const { cleanup, filmJob, play } = await import('./film-jobs.ts');
type Control = import('../src/services/pauseControl.ts').PauseControl;

const skip = !converter && 'VIBE_PAUSE_FFMPEG names no converter that has the keys';
const spawnIt = converterSpawn.run;
const usualAnswer = { ...answerTiming };
afterEach(() => {
  Object.assign(answerTiming, usualAnswer);
  conversionTest.pause = null;
  converterSpawn.run = spawnIt;
});

const SECONDS = 1800;
let dir = '';
let film = '';
after(() => dir && fs.rmSync(dir, REMOVE));
/** Half an hour of film, so that no run gets to its end by itself: made once, of 20 s that are repeated. */
function source(): string {
  if (film) return film;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-pause-keys-'));
  const run = (...args: string[]) => {
    const r = spawnSync(config.ffmpeg, ['-v', 'error', '-nostdin', '-y', ...args], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const piece = path.join(dir, 'piece.mkv');
  run('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '20', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '35', '-g', '24', '-pix_fmt', 'yuv420p', '-c:a', 'aac', piece);
  run('-stream_loop', String(SECONDS / 20 - 1), '-i', piece, '-c', 'copy', '-t', String(SECONDS), path.join(dir, 'film.mkv'));
  return (film = path.join(dir, 'film.mkv'));
}

/** The same film on a server that takes so long to answer for the first time. */
async function lateSource(ms: number): Promise<string> {
  const file = source();
  const { size } = fs.statSync(file);
  let wait = ms;
  const server = http.createServer((req, res) => {
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    setTimeout(() => {
      res.writeHead(206, { 'content-length': size - from, 'content-range': `bytes ${from}-${size - 1}/${size}` });
      pipeline(fs.createReadStream(file, { start: from }), res, () => {});
    }, wait);
    wait = 0;
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  cleanup.push(() => {
    server.close();
    server.closeAllConnections();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/film.mkv`;
}

/** A film of which the converter is paused with keys, and what the test sees of it. */
function paused(from = 0, input = source()) {
  conversionTest.pause = 'keys';
  const runs: ChildProcess[] = [];
  let words = '';
  converterSpawn.run = (file, args, o) => {
    assert.deepEqual([file, args.includes('-nostdin'), (o.stdio as string[])[0]], [config.ffmpeg, false, 'pipe']);
    runs.push(spawnIt(file, args, o));
    runs.at(-1)!.stderr!.on('data', (d) => (words += d));
    return runs.at(-1)!;
  };
  const job = filmJob({ input, durationSec: SECONDS, maxHeight: null, sourceHeight: 360, bitrate: 1000 });
  job.start(from);
  const inside = job as unknown as { pause: Control; stderr: string };
  return {
    job, runs,
    get pause() { return inside.pause; },
    /** How many `p` it has read: it answers each of them. */
    pauses: () => words.split('Transcoding is paused').length - 1,
    /** What the converter has written so far, unfinished parts too. */
    files: () => Object.fromEntries(fs.readdirSync(job.dir).map((name) => [name, fs.statSync(path.join(job.dir, name), { throwIfNoEntry: false })?.size])),
    /** Its answer to the key is no error, and in no log. */
    quiet: () => {
      assert.deepEqual([inside.stderr, job.failed, job.info!.hwFallback], ['', null, null]);
      assert.deepEqual(recentLogLines(5000).filter((l) => /Transcoding is|can't be paused/.test(l)), []);
    },
  };
}
type Paused = ReturnType<typeof paused>;
/** Nothing is written any more for so long. (What it had begun when it stopped is finished first.) */
async function standsStill(f: Paused, ms: number) {
  await until('its answer', () => f.pause.pausedMs() > 0, 5000);
  await sleep(1000);
  const files = f.files();
  await sleep(ms);
  assert.deepEqual(f.files(), files);
  assert.deepEqual([f.pause.paused, f.job.exited], [true, false]);
}
const goesOn = async (f: Paused) => {
  const files = JSON.stringify(f.files());
  await until('new film', () => JSON.stringify(f.files()) !== files, 5000);
};

test('it pauses, stays paused, goes on, and is ended while it is paused', { skip }, async () => {
  const f = paused();
  f.job.hold(2);
  await until('the pause', () => f.pause.paused);
  // Nothing may close its input while nobody writes to it: that would let it go on, or never go on again.
  v8.setFlagsFromString('--expose_gc');
  (vm.runInNewContext('gc') as () => void)();
  await standsStill(f, 5000);
  f.quiet();
  f.job.release();
  await goesOn(f);
  await play(f.job, 0, 12);
  assert.ok(f.pause.pausedMs() > 5000 && f.pause.works);

  f.job.hold(0);
  await until('the next pause', () => f.pause.paused);
  await standsStill(f, 500);
  const t = Date.now();
  const over = new Promise((r) => f.runs[0].on('exit', (_code, signal) => r(signal)));
  f.job.stop();
  assert.equal(await over, 'SIGKILL');
  assert.ok(Date.now() - t < 2000, `${Date.now() - t} ms`);
  f.quiet();
  assert.equal(f.runs.length, 1);
  await until('its folder to be removed', () => !fs.existsSync(f.job.dir), 8000);
});

test('a key sent before its source is open is obeyed once it is', { skip }, async () => {
  const f = paused(10);
  f.pause.set('room', true);
  await standsStill(f, 2000);
  f.pause.set('room', false);
  await play(f.job, 10, 14);
  f.quiet();
  assert.equal(f.runs.length, 1);
});

test('its source opens so late that Vibe has given up: the key to go on is waiting for it then, and it ends up as it should be', { skip }, async () => {
  // Without the 40 s from the start on, so after 2 s.
  answerTiming.afterStartMs = 0;
  for (const held of [true, false]) {
    const f = paused(0, await lateSource(4000));
    f.pause.set('room', true);
    await until('Vibe to give up', () => !f.pause.works);
    assert.deepEqual([f.pauses(), f.pause.paused], [0, false], 'it has read nothing yet');
    if (!held) f.pause.set('room', false);
    await until('its answer', () => f.pauses() > 0);
    // Half a second after that it reads the key to go on; if it is to stand still, then the next one to pause.
    if (held) await standsStill(f, 3000);
    f.pause.set('room', false);
    await play(f.job, 0, 4);
    assert.deepEqual([f.pauses(), f.pause.works, f.pause.paused, f.runs.length], [held ? 2 : 1, true, false, 1]);
    f.quiet();
  }
});

test('paused and let go again in quick succession: it always goes on in the end', { skip }, async () => {
  // (However far it gets ahead of its player.)
  filmTiming.limits = (s) => ({ ...partLimits(s), pauseAbove: Infinity });
  const f = paused();
  await play(f.job, 0, 0);
  // It reads a key every half a second, however many are waiting. The `u` comes as soon as possible, about when the `p` is
  // read, and after that.
  let sent = 0;
  for (const wait of [0, 5, 100, 250, 400, 600]) {
    for (let i = 0; i < 2; i++) {
      f.pause.set('room', true);
      sent++;
      if (wait) await sleep(wait);
      f.pause.set('room', false);
    }
    // New film proves nothing before the last `u` is read, too: an earlier one may have let it go on. That is the next key after
    // the last `p`. And a second more, for what it would still finish if it stood still.
    await until('every pause to be read', () => f.pauses() === sent);
    await sleep(500 + 1000);
    await goesOn(f);
  }
  // There is no key left to read: this is how it stays.
  await sleep(2000);
  await goesOn(f);
  assert.deepEqual([f.pause.works, f.pause.paused, f.runs.length], [true, false, 1]);
  f.quiet();
});
