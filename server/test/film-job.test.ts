// A film's conversion as a job: skips, runs that end at finished parts and carry on after them, a fallback in between,
// qualities the player has left. The converter is a fake one (fake-converter.mjs) that makes a part in 0.1 s.
import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HlsRendition } from '@mediamax/shared';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

const { TranscodeJob, buildArgs, converterSpawn } = await import('../src/services/transcoder.ts');
const { RenditionManager, createRenditionManager } = await import('../src/services/abr.ts');
const { jobLoad, softwareTarget, SOFTWARE_ENTRY } = await import('../src/services/gpuSelect.ts');
const { updateSettings } = await import('../src/services/settings.ts');
const { registerSession, singleEncoders, stopSession } = await import('../src/services/playback.ts');
const { authenticate, createUser, issueToken } = await import('../src/services/auth.ts');
const reg = await import('../src/services/workers/registry.ts');

const FAKE = fileURLToPath(new URL('./fake-converter.mjs', import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-film-job-'));
const realRun = converterSpawn.run;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0).reverse()) f();
  converterSpawn.run = realRun;
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const FILM: TranscodeOptions = {
  input: path.resolve('/films/film.mkv'), startSec: 0, durationSec: 7200, mode: 'transcode', audioIndex: null, audioCopy: false, videoCopy: false,
  bitrate: 4000, maxHeight: 720, sourceHeight: 1080, sourceCodec: 'h264', hdr: false, hasVideo: true,
};

interface Line { event: 'start' | 'part' | 'end'; pid: number; from: number; at: number; part?: number; t?: number | null; preset?: string; seconds?: number; code?: number; args?: string[] }

let logs = 0;
/** Local converters are fake ones from here on. `env`: how each run behaves (see fake-converter.mjs), counted from 1. */
function fakeConverter(env: (run: number) => Record<string, string | number> = () => ({})) {
  const file = path.join(tmp, `log-${++logs}.jsonl`);
  fs.writeFileSync(file, '');
  let run = 0;
  converterSpawn.run = (_file, args, o) => spawn(process.execPath, [FAKE, ...args], { ...o, env: { ...process.env, FAKE_LOG: file, ...Object.fromEntries(Object.entries(env(++run)).map(([k, v]) => [k, String(v)])) } });
  const lines = () => fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.endsWith('}')).map((l) => JSON.parse(l) as Line);
  return {
    get runs() { return lines().filter((l) => l.event === 'start'); },
    /** Every finished part, in the order they were made. */
    get parts() { return lines().filter((l) => l.event === 'part').map((l) => l.part!); },
    get ends() { return lines().filter((l) => l.event === 'end'); },
  };
}

let jobs = 0;
function filmJob(o: Partial<TranscodeOptions> = {}) {
  const job = new TranscodeJob(`film-${process.pid}-${++jobs}`, { ...FILM, ...o });
  cleanup.push(() => job.stop());
  return job;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 10_000) {
  const t = Date.now();
  while (!ok()) {
    if (Date.now() - t > ms) assert.fail(`Waited ${ms} ms: ${what}`);
    await sleep(20);
  }
}
/** Ask for a part as a player does; answers how long it took. */
async function ask(job: { waitForSegment(n: number, ms?: number): Promise<string> }, n: number): Promise<number> {
  const t = Date.now();
  const file = await job.waitForSegment(n, 15_000);
  assert.ok(fs.statSync(file).size > 0, `part ${n} has something in it`);
  return Date.now() - t;
}
const onDisk = (job: InstanceType<typeof TranscodeJob>, from: number, to: number) => {
  for (let n = from; n <= to; n++) if (!fs.existsSync(job.segmentPath(n))) return false;
  return true;
};
const twice = (parts: number[]) => parts.filter((n, i) => parts.indexOf(n) !== i);
const option = (l: { args?: string[] }, name: string) => (l.args!.includes(name) ? l.args![l.args!.indexOf(name) + 1] : null);

/* ------------------------------- skipping -------------------------------- */

test('skip far ahead, back to a part never made, on past the finished stretch: no long wait, no part made twice', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  const waits: Record<number, number> = {};
  job.start(0);
  for (let n = 0; n <= 10; n++) waits[n] = await ask(job, n);
  waits[100] = await ask(job, 100);
  await until('parts 100 to 139', () => onDisk(job, 100, 139));
  waits[90] = await ask(job, 90);
  await until('parts 90 to 99', () => onDisk(job, 90, 99));
  let next = 100;
  while (onDisk(job, next, next)) next++;
  assert.ok(next >= 140, `the finished stretch goes on to ${next - 1}`);
  waits[next] = await ask(job, next);
  assert.deepEqual(Object.entries(waits).filter(([, ms]) => ms > 2000), [], 'waits over 2 s');
  assert.deepEqual(twice(fake.parts), [], 'parts made twice');
  assert.ok(fake.runs.length <= 4, `${fake.runs.length} runs, from ${fake.runs.map((r) => r.from)}`);
});

test('skip ahead, back into the finished part, and play on past its end', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  for (let n = 0; n <= 10; n++) await ask(job, n);
  await ask(job, 100);
  for (let n = 5; n <= 11; n++) assert.ok((await ask(job, n)) < 2000, `part ${n}`);
  assert.ok(fake.runs.length >= 2);
});

test('the run that carries on starts by itself, and ends at the next finished stretch', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(100);
  await until('parts 100 to 105', () => onDisk(job, 100, 105));
  await ask(job, 90);
  await until('the run before the stretch to end', () => fake.ends.length === 1);
  assert.equal(option(fake.runs[1], '-t'), '40.000', 'it was told where to stop');
  assert.equal(fake.ends[0].from, 90);
  // Nobody asks for a missing part: the player gets on inside the finished stretch.
  const made = Math.max(...fake.parts);
  await ask(job, 100);
  await until('the part after the stretch', () => onDisk(job, made + 1, made + 1), 3000);
  assert.deepEqual(fake.runs.map((r) => r.from).slice(0, 3), [100, 90, made + 1]);
  assert.deepEqual(twice(fake.parts), []);
});

/* ------------------------------ falling back ----------------------------- */

/** A graphics card this machine doesn't need to have: the fake converter takes any command. */
function onCard(job: InstanceType<typeof TranscodeJob>) {
  const card = { ...softwareTarget(), entryId: 'card', label: 'Card', hw: 'nvenc' as const, physicalKey: 'local:card', softwareDecode: false };
  Object.assign(job, { chain: [card, softwareTarget()], hw: 'nvenc' });
}

test('a fallback in the middle of a gap stops at the finished stretch too, and the job counts on its new entry only', async () => {
  const fake = fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 14, FAKE_MESSAGE: 'OpenEncodeSessionEx failed: out of memory (10)' } : {}));
  const job = filmJob();
  onCard(job);
  job.start(20);
  await until('parts 20 to 30', () => onDisk(job, 20, 30));
  const bytes = () => Array.from({ length: 11 }, (_, i) => fs.readFileSync(job.segmentPath(20 + i), 'utf8'));
  const before = bytes();
  assert.deepEqual([jobLoad.view().entry('card'), jobLoad.view().entry(SOFTWARE_ENTRY)], [1, 0]);
  await ask(job, 11);
  await until('the fallback', () => fake.runs.length === 3);
  assert.deepEqual(fake.runs.map((r) => [r.from, r.t]), [[20, null], [11, 36], [14, 24]]);
  assert.match(job.info!.hwFallback ?? '', /nvenc failed, used software: .*out of memory/);
  await until('the run to end', () => job.exited && onDisk(job, 11, 19));
  assert.deepEqual(bytes(), before, 'parts 20 to 30 keep their bytes');
  assert.deepEqual(twice(fake.parts), []);
  assert.deepEqual([jobLoad.view().entry('card'), jobLoad.view().entry(SOFTWARE_ENTRY)], [0, 1]);
  job.stop();
  assert.equal(jobLoad.view().entry(SOFTWARE_ENTRY), 0);
});

test('a run that fails after its last part has not failed', async () => {
  const fake = fakeConverter((run) => (run === 2 ? { FAKE_FAIL_AT: 20 } : {}));
  // The second run says no when all its parts are there (its stop point is taken out of the command).
  const run = converterSpawn.run;
  converterSpawn.run = (file, args, o) => run(file, args.filter((a, i) => a !== '-t' && args[i - 1] !== '-t'), o);
  const job = filmJob();
  job.start(20);
  await until('part 25', () => onDisk(job, 20, 25));
  await ask(job, 15);
  await until('the run to end', () => fake.ends.length === 1);
  assert.deepEqual([fake.ends[0].from, fake.ends[0].code], [15, 1]);
  assert.ok(onDisk(job, 15, 19));
  await until('the next run, after the finished stretch', () => fake.runs.length === 3, 2000);
  assert.deepEqual([job.failed, job.info!.hwFallback], [null, null]);
});

test('events of a run that was replaced do not touch the new one', async () => {
  class Stub extends EventEmitter {
    stderr = new EventEmitter();
    signals: unknown[] = [];
    kill(s: unknown) {
      this.signals.push(s);
      return true;
    }
  }
  const started: { p: Stub; args: string[] }[] = [];
  converterSpawn.run = (_file, args) => {
    const p = new Stub();
    started.push({ p, args });
    return p as unknown as ChildProcess;
  };
  const job = filmJob();
  job.start(0);
  const waiting = job.waitForSegment(100, 5000);
  assert.equal(started.length, 2, 'the skip started a run');
  assert.ok(started[0].p.signals.includes('SIGKILL'));
  // The old one takes its time: it says something, fails, and its end is reported late.
  started[0].p.stderr.emit('data', Buffer.from('Cannot allocate memory\n'));
  started[0].p.emit('error', new Error('kill EPERM'));
  started[0].p.emit('exit', 1, null);
  await sleep(400);
  assert.deepEqual([job.exited, job.failed, started.length], [false, null, 2]);
  assert.equal(jobLoad.view().entry(SOFTWARE_ENTRY), 1);
  // It may also still be writing: only parts have the same names in both.
  const own = (args: string[]) => [path.basename(args.at(-1)!), path.basename(args[args.indexOf('-hls_segment_filename') + 1])];
  assert.notEqual(own(started[0].args)[0], own(started[1].args)[0]);
  assert.equal(own(started[0].args)[1], own(started[1].args)[1]);
  fs.writeFileSync(job.segmentPath(100), 'part 100');
  assert.equal(await waiting, job.segmentPath(100));
});

test('a converter that will not start at all: the request fails quickly', async () => {
  converterSpawn.run = (_file, args, o) => spawn(path.join(tmp, 'no-such-converter'), args, o);
  const job = filmJob();
  job.start(0);
  const t = Date.now();
  await assert.rejects(job.waitForSegment(0, 10_000), /ENOENT/);
  assert.ok(Date.now() - t < 2000);
});

/* ----------------------------- between two runs --------------------------- */

const LADDER: HlsRendition[] = [
  { id: 0, height: 720, width: 1280, videoKbps: 4000, bandwidth: 4_500_000, label: '720p' },
  { id: 1, height: 480, width: 854, videoKbps: 1500, bandwidth: 1_800_000, label: '480p' },
];
function qualities(startSegment = 0) {
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, FILM, LADDER, 0, startSegment, { otherEncoders: () => 0 });
  cleanup.push(() => m.stop());
  return m;
}

test('between two runs a film keeps its place in every count', async () => {
  const fake = fakeConverter();
  const m = qualities(10);
  const job = m.activeJob as InstanceType<typeof TranscodeJob>;
  await until('parts 10 to 35', () => onDisk(job, 10, 35));
  await m.segment(0, 5);
  await until('the run to end', () => job.exited);
  await sleep(700);
  assert.equal(fake.runs.length, 2, 'nothing runs: the next missing part is far away');
  assert.ok(job.exited);
  assert.deepEqual([m.runningCount(), job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)], [1, true, 1]);
  m.stop();
  assert.deepEqual([m.runningCount(), job.busy, jobLoad.view().entry(SOFTWARE_ENTRY)], [0, false, 0]);
});

test('the count of sessions with one encoder: a film between two runs is in it, a finished remux is not', async () => {
  const user = await createUser({ username: 'film-job', password: 'test-password', allowRemote: true });
  const session = (job: InstanceType<typeof TranscodeJob>, device: string, method: 'transcode' | 'remux') => {
    const ctx = authenticate(issueToken(user.id, { deviceId: device, deviceName: device, platform: 'web' }).token)!;
    const s = registerSession({ ctx, method, job, itemId: null, channelId: null, mediaId: null, title: device, subtitle: null, posterUrl: null, durationMs: null, remoteAddr: '127.0.0.1' });
    cleanup.push(() => stopSession(s.id));
  };
  fakeConverter(() => ({ FAKE_SECONDS: 80 }));
  const remux = filmJob({ mode: 'remux', videoCopy: true });
  remux.start(0);
  session(remux, 'remux', 'remux');
  assert.equal(singleEncoders(), 1, 'while it runs');
  await until('the remux to end', () => remux.exited);
  assert.equal(singleEncoders(), 0);
  const film = filmJob();
  film.start(10);
  session(film, 'film', 'transcode');
  await until('parts 10 to 19', () => onDisk(film, 10, 19));
  await ask(film, 5);
  await until('the run to end', () => film.exited);
  assert.equal(singleEncoders(), 1);
});

test('the film is over before its stated end: the converter is not started again and again', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 40 }));
  const job = filmJob({ durationSec: 100 });
  job.start(0);
  await ask(job, 9);
  await sleep(2000);
  assert.ok(fake.runs.length <= 3, `${fake.runs.length} runs, from ${fake.runs.map((r) => r.from)}`);
  assert.equal(job.failed, null);
  assert.ok((await ask(job, 4)) < 500, 'what is finished stays');
});

test('a start at or past the end of the film makes its last part, and the player can go back from there', async () => {
  const fake = fakeConverter(() => ({ FAKE_SECONDS: 100 }));
  for (const from of [25, 26, 4000]) {
    const runs = fake.runs.length;
    const job = filmJob({ durationSec: 100 });
    job.start(from);
    assert.ok((await ask(job, 24)) < 2000);
    assert.ok((await ask(job, 0)) < 2000, `from ${from}`);
    assert.deepEqual(fake.runs.slice(runs).map((r) => r.from), [24, 0]);
    job.stop();
  }
  const m = createRenditionManager(`film-${process.pid}-m${++jobs}`, { ...FILM, durationSec: 100 }, LADDER, 0, 25, { otherEncoders: () => 0 });
  cleanup.push(() => m.stop());
  const t = Date.now();
  await m.segment(0, 0);
  assert.ok(Date.now() - t < 2000);
  // Another quality, asked for at a place that isn't there.
  await assert.rejects(m.segment(1, 25), { statusCode: 404 });
  await m.segment(1, 3);
  assert.ok(Date.now() - t < 4000);
});

test('a file that is longer than it says: the converter stops at the film\'s last part', async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 50 }));
  const job = filmJob({ durationSec: 40 });
  job.start(4);
  for (let n = 4; n <= 9; n++) await ask(job, n);
  await until('the run to end', () => job.exited, 2000);
  await sleep(300);
  const made = fake.parts;
  assert.ok(made.length < 20, `${made.length} parts`);
  await sleep(700);
  assert.deepEqual([fake.parts, fake.ends], [made, []], 'it is gone, and was not done by itself');
  assert.ok(onDisk(job, 4, 9));
  assert.deepEqual([job.failed, job.busy], [null, true]);
  // What is missing before it is still made, once, up to the finished part.
  assert.ok((await ask(job, 1)) < 2000);
  await until('parts 1 to 3', () => onDisk(job, 1, 3));
  await sleep(700);
  assert.deepEqual(fake.runs.map((r) => [r.from, r.t]), [[4, null], [1, 12]]);
  assert.deepEqual(twice(fake.parts), []);
});

test('the film\'s last part, left by an earlier run, does not end the run that makes the one before it', async () => {
  fakeConverter(() => ({ FAKE_SECONDS: 100 }));
  // Counted here: a converter that is ended at once has not written a word.
  const run = converterSpawn.run;
  let started = 0;
  converterSpawn.run = (file, args, o) => {
    started++;
    return run(file, args, o);
  };
  const job = filmJob({ durationSec: 100 });
  job.start(23);
  // The converter it took over from finished its last part a moment too late.
  fs.writeFileSync(job.segmentPath(24), 'part 24 of an earlier run');
  await ask(job, 23);
  assert.equal(started, 1);
});

/* --------------------------- a quality that was left ---------------------- */

test('a quality the player has left makes nothing more, except what somebody still waits for', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 5);
  job.setWanted(false);
  const made = fake.parts.length;
  assert.ok(job.exited, 'its run is over at once');
  await sleep(1000);
  assert.ok(fake.parts.length <= made + 1, 'at most the part that was being written');
  assert.equal(fake.runs.length, 1);
  const next = Math.max(...fake.parts) + 1;
  await ask(job, next - 1);
  await sleep(700);
  assert.equal(fake.runs.length, 1, 'a finished part starts nothing');
  assert.ok((await ask(job, next)) < 2000, 'an open request is still served');
  await until('that run to end', () => job.exited, 2000);
  const then = fake.parts.length;
  await sleep(700);
  assert.ok(fake.parts.length <= then + 1);
  assert.equal(fake.runs.length, 2);
  // Back to it: it carries on by itself again.
  job.setWanted(true);
  await until('the next run', () => fake.runs.length === 3, 2000);
  assert.deepEqual(twice(fake.parts), []);
});

test('the rendition manager says which quality is wanted, and counts a job that is between two runs', async () => {
  const said: string[] = [];
  const made: { exited: boolean; busy?: boolean }[] = [];
  const m = new RenditionManager({
    sessionId: 's', ladder: LADDER, startRendition: 0, startSegment: 0, durationSec: 600, segmentSeconds: 4, maxActive: 2, idleMs: 20_000,
    createJob: (_id, r) => {
      const job = {
        segmentType: 'mpegts' as const, segmentExt: 'ts', exited: false, busy: true, info: null, start() {}, stop() {}, tick() {},
        waitForSegment: async (n: number) => `seg${n}.ts`, initSegment: async () => 'init.mp4', setWanted: (on: boolean) => void said.push(`${r.label} ${on}`),
      };
      made.push(job);
      return job;
    },
  });
  cleanup.push(() => m.stop());
  await m.segment(0, 1);
  assert.deepEqual(said, []);
  await m.segment(1, 2);
  assert.deepEqual(said, ['720p false', '480p true']);
  await m.segment(0, 3);
  assert.deepEqual(said.slice(2), ['480p false', '720p true']);
  made[0].exited = true;
  assert.equal(m.runningCount(), 2);
  made[0].busy = false;
  assert.equal(m.runningCount(), 1);
});

test('a request that was given up does not hold a left quality\'s run', async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(0);
  await ask(job, 0);
  const gone = new AbortController();
  const waiting = job.waitForSegment(500, 15_000, gone.signal);
  const refused = assert.rejects(waiting, { statusCode: 404 });
  await until('the run from 500', () => fake.runs.length === 2);
  gone.abort();
  await refused;
  job.setWanted(false);
  assert.ok(job.exited);
  await assert.rejects(job.waitForSegment(600, 15_000, gone.signal), { statusCode: 404 });
  await sleep(700);
  assert.equal(fake.runs.length, 2, 'a request that is already gone starts nothing');
});

/* --------------------------------- settings ------------------------------- */

test('part length and speed setting stay as they were when the film began, in every quality', async () => {
  updateSettings({ transcoding: { segmentSeconds: 4, preset: 'veryfast' } as any });
  cleanup.push(() => updateSettings({ transcoding: { segmentSeconds: 4, preset: 'veryfast' } as any }));
  const fake = fakeConverter();
  const m = qualities();
  const single = filmJob();
  const playlist = [m.media(0, ''), single.vodPlaylist('')];
  await m.segment(0, 0);
  updateSettings({ transcoding: { segmentSeconds: 6, preset: 'medium' } as any });
  await m.segment(0, 100);
  await m.segment(1, 101); // a quality not used before
  single.start(50);
  await ask(single, 50);
  assert.deepEqual([m.media(0, ''), single.vodPlaylist('')], playlist);
  assert.match(m.media(1, ''), /#EXT-X-TARGETDURATION:4\n/);
  assert.equal(single.segmentSeconds, 4);
  assert.deepEqual(fake.runs.map((r) => [r.from, option(r, '-hls_time'), option(r, '-preset'), option(r, '-ss')]),
    [[0, '4', 'veryfast', null], [100, '4', 'veryfast', '400.000'], [101, '4', 'veryfast', '404.000'], [50, '4', 'veryfast', '200.000']]);
  const later = filmJob();
  assert.equal(later.segmentSeconds, 6, 'the next film takes the new ones');
  assert.match(later.vodPlaylist(''), /#EXT-X-TARGETDURATION:6\n/);
});

/* --------------------------------- command -------------------------------- */

test('the command of a run that ends at a finished part', () => {
  const args = (o: Partial<TranscodeOptions>, ctx: object) => buildArgs({ ...FILM, ...o }, '/t', 11, { hw: 'none', ...ctx }).args;
  const a = args({ startSec: 44 }, { stopBefore: 20 });
  assert.deepEqual(a.slice(a.indexOf('-t'), a.indexOf('-t') + 4), ['-t', '36.000', '-output_ts_offset', '44.000']);
  assert.ok(a.indexOf('-t') > a.indexOf('-i'), 'what comes out is limited, not what is read');
  for (const stopBefore of [null, undefined]) assert.ok(!args({ startSec: 44 }, { stopBefore }).includes('-t'));
  // One from the film's beginning would be late by the pictures its encoder holds back, and end that much too late.
  const onTime = (o: Partial<TranscodeOptions>, ctx: object) => args(o, ctx).filter((x, i, all) => /avoid_negative_ts/.test(x) || all[i - 1] === '-avoid_negative_ts');
  assert.deepEqual(onTime({}, { stopBefore: 20 }), ['-avoid_negative_ts', 'disabled', 'avoid_negative_ts=disabled']);
  assert.deepEqual([onTime({}, {}), onTime({ startSec: 44 }, { stopBefore: 20 }), onTime({ hasVideo: false }, { stopBefore: 20 })], [[], [], []], 'every other run as it was');
  // Sound alone is cut into parts at its own frames: without this a run left a sliver under the finished part's name.
  const sound = args({ startSec: 44, hasVideo: false }, { stopBefore: 20 });
  assert.equal(sound[sound.indexOf('-t') + 1], '35.900');
  const other = args({ segmentSeconds: 6, preset: 'fast' }, { stopBefore: 13 });
  assert.deepEqual(['-t', '-hls_time', '-preset'].map((k) => other[other.indexOf(k) + 1]), ['12.000', '6', 'fast']);
  const one = args({ preset: 'fast' }, { preset: 'superfast', heightLimit: 480 });
  assert.equal(one[one.indexOf('-preset') + 1], 'superfast', 'the run\'s own setting wins');
  assert.match(one[one.indexOf('-vf') + 1], /480/);
});

/* ---------------------------------- pausing ------------------------------- */

test('a run far ahead of the player pauses, but not while somebody waits for a part it has yet to make', { skip: process.platform === 'win32' && 'no signals on Windows' }, async () => {
  const fake = fakeConverter(() => ({ FAKE_PART_MS: 300 }));
  const job = filmJob();
  for (let n = 0; n < 46; n++) fs.writeFileSync(job.segmentPath(n), `part ${n}`);
  job.start(46);
  assert.ok((await ask(job, 0)) < 500);
  await sleep(1000);
  const made = fake.parts.length;
  await sleep(1000);
  assert.equal(fake.parts.length, made, 'paused: more than 45 finished parts ahead');
  const wait = ask(job, 48);
  await ask(job, 0);
  assert.ok((await wait) < 3000, 'made although the last request was for part 0');
  await sleep(1000);
  const then = fake.parts.length;
  await sleep(1000);
  assert.equal(fake.parts.length, then, 'paused again');
  await ask(job, 40);
  await until('it goes on', () => fake.parts.length > then, 2000);
  assert.equal(fake.runs.length, 1);
});

test('a prepared start pauses after its first parts and goes on with Play', { skip: process.platform === 'win32' && 'no signals on Windows' }, async () => {
  const fake = fakeConverter();
  const job = filmJob();
  job.start(10);
  job.hold(12);
  await until('its first parts', () => onDisk(job, 10, 12));
  await sleep(800);
  const made = fake.parts.length;
  await sleep(800);
  assert.equal(fake.parts.length, made);
  assert.ok(made < 12, `${made} parts`);
  job.release();
  await until('it goes on', () => fake.parts.length > made + 2, 2000);
  assert.equal(fake.runs.length, 1);
});

/* -------------------------------- first segment --------------------------- */

test('fMP4: the init segment waits for the run\'s first part and starts no run itself', async () => {
  const fake = fakeConverter(() => ({ FAKE_FIRST_MS: 300 }));
  const audioPlan = { delivery: 'copy', codec: 'copy', channels: null, bitrateKbps: null, filters: [], bsf: null, reason: null, objects: null, applied: [], source: '', output: '', codecString: null, sourceCodec: 'eac3', copyOk: true } as const;
  const job = filmJob({ audioCopy: true, audioPlan: audioPlan as unknown as TranscodeOptions['audioPlan'] });
  assert.equal(job.segmentType, 'fmp4');
  job.start(30);
  const init = await job.initSegment(5000);
  assert.ok(onDisk(job, 30, 30));
  const body = fs.readFileSync(init, 'utf8');
  assert.match(body, /^init of the run from 30 /);
  await ask(job, 300);
  assert.equal(fs.readFileSync(await job.initSegment(5000), 'utf8'), body, 'the same one for the whole film');
  assert.deepEqual(fake.runs.map((r) => r.from), [30, 300]);
  const never = filmJob({ audioCopy: true, audioPlan: audioPlan as unknown as TranscodeOptions['audioPlan'] });
  await assert.rejects(never.initSegment(300), /Timed out/);
  assert.equal(fake.runs.length, 2, 'a job that was never started stays so');
});

/* ----------------------------------- worker ------------------------------- */

test('a worker\'s run is ended when it gets past its stop point, also when the last part before it is lost', async () => {
  const { worker } = reg.createWorker('Shed');
  const sent: any[] = [];
  const send = (m: any) => void sent.push(m);
  reg.attach(worker.id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://server.test' }, send, () => {});
  cleanup.push(() => {
    reg.detach(worker.id, send);
    reg.deleteWorker(worker.id);
  });
  const job = filmJob();
  Object.assign(job, { chain: [{ ...softwareTarget(), entryId: 'shed', label: 'Shed', workerId: worker.id, physicalKey: 'worker:shed' }] });
  const starts = () => sent.filter((m) => m.type === 'job.start');
  const killed = () => sent.filter((m) => m.type === 'job.signal' && m.signal === 'SIGKILL').map((m) => m.jobId);
  /** Uploads: parts, and the worker's own list from `from` to `to`. */
  const upload = (...parts: number[]) => parts.forEach((n) => fs.writeFileSync(job.segmentPath(n), `part ${n}`));
  const list = (from: number, to: number) => fs.writeFileSync(path.join(job.dir, 'ff.m3u8'), [`#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:${from}`, ...Array.from({ length: to - from + 1 }, (_, i) => `#EXTINF:4.000000,\nseg${from + i}.ts`), ''].join('\n'));
  job.start(20);
  upload(20, 21, 22);
  list(20, 22);
  const wait = ask(job, 15);
  await until('the run from 15', () => starts().length === 2);
  assert.ok(!starts()[1].args.includes('-t'), 'an older worker refuses a command with -t');
  await sleep(700);
  assert.equal(killed().length, 1, 'only the first run is over: the list of the first run says nothing about the second');
  upload(15, 16, 17, 18);
  list(15, 18);
  await wait;
  await sleep(700);
  assert.equal(killed().length, 1);
  // Part 19 never arrives, and 20 is made again.
  list(15, 20);
  await until('the run to be ended', () => killed().length === 2, 2000);
  assert.equal(killed()[1], starts()[1].jobId);
  assert.ok((await ask(job, 18)) < 500);
  await until('a run for the lost part', () => starts().length === 3, 4000);
  assert.equal(starts()[2].args[starts()[2].args.indexOf('-start_number') + 1], '19');
});

/* ---------------------------------- stopping ------------------------------ */

test('a stopped film answers its open requests at once and starts nothing more', async () => {
  const fake = fakeConverter(() => ({ FAKE_HANG_AT: 0 }));
  const job = filmJob();
  job.start(0);
  await until('the run', () => fake.runs.length === 1);
  const waiting = assert.rejects(job.waitForSegment(3, 15_000), { statusCode: 404, code: 'stream_stopped' });
  const t = Date.now();
  job.stop();
  await waiting;
  assert.ok(Date.now() - t < 500);
  await assert.rejects(job.waitForSegment(200, 15_000), { statusCode: 404 });
  job.start(5);
  await sleep(700);
  assert.equal(fake.runs.length, 1);
  assert.equal(job.busy, false);
});
