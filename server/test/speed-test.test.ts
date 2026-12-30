// A speed test: how fast this computer makes a film with one command. It ends when it has seen enough or its time is up, gives way to
// every conversion that begins here, and says how much other programs have used meanwhile. The converter is the real one, with a
// tiny picture and short times; where its words have to be known exactly, a stand-in says them.
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { ChildProcess, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';

/** Every program that is started here, the newest last. `inPlace`: what Node runs in place of the next ones. */
const started: ChildProcess[] = [];
let inPlace: string | null = null;
const { spawn } = childProcess;
childProcess.spawn = ((file: string, args: string[], o: childProcess.SpawnOptions) => {
  const p = inPlace === null ? spawn(file, args, o) : spawn(process.execPath, ['-e', inPlace], o);
  started.push(p);
  return p;
}) as typeof spawn;
syncBuiltinESMExports();

const { config } = await import('../src/config.ts');
const { otherConversion } = await import('../src/services/gpuSelect.ts');
const { pausing } = await import('../src/services/pauseControl.ts');
const { conversionBegins, cpuTimes, firstErrors, runSpeed, speedPicture, speedPictures, speedTiming } = await import('../src/services/speedTest.ts');
const { fakeConverter, lacking, removeAll, sleep, until } = await import('./film-fake.ts');
const { filmJob, workerJob } = await import('./film-jobs.ts');
type Kind = Parameters<typeof speedPicture>[0];

const usual = { timing: { ...speedTiming }, times: { ...cpuTimes }, pictures: structuredClone(speedPictures), ffmpeg: config.ffmpeg };
const folder = path.join(config.cacheDir, 'hwdetect');
afterEach(async () => {
  Object.assign(speedTiming, usual.timing);
  Object.assign(cpuTimes, usual.times);
  Object.assign(speedPictures, structuredClone(usual.pictures));
  config.ffmpeg = usual.ffmpeg;
  inPlace = null;
  await removeAll(folder);
});
/** Longer than any test here goes on by itself. */
const LONG = 20_000;
const timing = (o: Partial<typeof speedTiming>) => Object.assign(speedTiming, { film: 1000, leastMs: 0, mostMs: LONG, endMs: LONG, ...o });

/** A film without an end, 64 × 64 (`before`: options for reading it). `-re`: it comes no faster than it plays. */
const command = (...before: string[]) => [...before, '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-f', 'null', '-'];
/** What came out of a test, and how long it took. */
async function speed(args: string[], o?: Parameters<typeof runSpeed>[1]) {
  const t = performance.now();
  const r = await runSpeed(args, o);
  return { ...r, ms: performance.now() - t };
}
const cutShort = (r: Awaited<ReturnType<typeof runSpeed>>) => r.figure?.cutShort ?? false;
const gone = (p: ChildProcess) => p.exitCode !== null || p.signalCode !== null;

/* ------------------------------- one test ------------------------------- */

test('it ends with `q` and gives its figure', async () => {
  timing({ film: 2 });
  const from = Date.now();
  const r = await speed(command());
  assert.deepEqual([r.ended, started.at(-1)!.exitCode, cutShort(r), r.stillThere], ['ok', 0, false, undefined]);
  // More than those 2 s of film, in less time than all of it took.
  assert.ok(r.figure!.times > 2000 / r.ms, `${r.figure!.times} times in ${r.ms} ms`);
  assert.ok(Date.parse(r.figure!.at) >= from && Date.parse(r.figure!.at) <= Date.now(), r.figure!.at);
  assert.ok(r.maxMb! > 5 && r.maxMb! < 2000, `${r.maxMb} MB`);
});

test('the figure is film by time up to the converter\'s last word before `q`, with its start', async () => {
  timing({ film: 10, leastMs: 700 });
  // It needs a while to begin, and says the last line in two pieces. What it says after the `q` doesn't count.
  inPlace = `setTimeout(() => {
    console.log('out_time_us=N/A\\nout_time_us=9000000');
    setTimeout(() => process.stdout.write('out_time_us=12'), 300);
    setTimeout(() => process.stdout.write('000000\\nprogress=continue\\n'), 500);
  }, 500);
  process.stdin.on('data', (d) => {
    if (String(d) !== 'q') return;
    setTimeout(() => console.log('out_time_us=90000000'), 300);
    process.stdin.destroy();
  });`;
  const r = await speed([]);
  assert.equal(r.ended, 'ok');
  assert.ok(r.figure!.times <= 12 && r.figure!.times > 12_000 / (r.ms - 300), `${r.figure!.times} times in ${r.ms} ms`);
});

test('one that ignores `q` is ended hard, and still has its figure', async () => {
  timing({ film: 1, endMs: 500 });
  const r = await speed(command('-nostdin'));
  assert.deepEqual([r.ended, started.at(-1)!.signalCode, r.figure!.others, r.maxMb, r.stillThere!()], ['ok', 'SIGKILL', 0, null, false]);
  assert.ok(r.figure!.times > 1000 / r.ms, `${r.figure!.times} times`);
  assert.ok(r.ms >= 500 && r.ms < LONG / 2, `${r.ms} ms`);
});

test('a slow one stops at its time, `cutShort`; a fast one goes on until the least', async () => {
  timing({ film: 60, mostMs: 3000 });
  const slow = await speed(command('-re'));
  assert.deepEqual([slow.ended, started.at(-1)!.exitCode, cutShort(slow)], ['ok', 0, true]);
  // (It is read a little ahead at first.)
  assert.ok(slow.figure!.times > 0.1 && slow.figure!.times < 1.4, `${slow.figure!.times} times`);
  assert.ok(slow.ms >= 3000);
  timing({ film: 1, leastMs: 2000 });
  const fast = await speed(command());
  assert.deepEqual([fast.ended, cutShort(fast)], ['ok', false]);
  assert.ok(fast.ms >= 2000, `${fast.ms} ms`);
});

test('the computer falls asleep during a test, on a system whose clock goes on meanwhile: there is no figure and the test counts as stopped, whether the converter speaks first when it wakes up or the test\'s time is over first', async (t) => {
  timing({ film: 10, leastMs: 500, mostMs: 4000, endMs: 1000 });
  const now = performance.now.bind(performance);
  let slept = 0;
  t.mock.method(performance, 'now', () => now() + slept);
  // It says something at once, again when it is awake, and then goes on until it is asked to end.
  const converter = (wakesMs: number) => `console.log('out_time_us=2000000');
    setTimeout(() => setInterval(() => console.log('out_time_us=12000000'), 50), ${wakesMs});
    process.stdin.on('data', () => process.exit());`;
  for (const [what, wakesMs, limit] of [['its word', 1000, 3900], ['the end of its time', 12_000, 7000]] as const) {
    slept = 0;
    inPlace = converter(wakesMs);
    const running = speed([]);
    await sleep(500);
    slept = 600_000;
    const r = await running;
    assert.deepEqual([r.figure, r.ended, gone(started.at(-1)!)], [null, 'stopped', true], what);
    assert.ok(r.ms - slept < limit, `${what}: after ${r.ms - slept} ms`);
  }
  slept = 0;
  inPlace = converter(600);
  assert.equal((await speed([])).ended, 'ok', 'and the next one has its figure');
});

test('one whose film is over before that has its figure as well', async () => {
  timing({});
  const r = await speed(command('-t', '3'));
  assert.deepEqual([r.ended, cutShort(r)], ['ok', false]);
  assert.ok(r.figure!.times > 2000 / r.ms, `${r.figure!.times} times`);
});

test('one that fails, makes nothing in its time or can\'t be started has no figure, and says why', async () => {
  timing({ mostMs: 1000 });
  const wrong = await runSpeed(command().map((a) => (a === 'libx264' ? 'no_such_encoder' : a)));
  assert.deepEqual([wrong.figure, wrong.ended], [null, 'failed']);
  assert.match(wrong.stderr, /no_such_encoder/);
  inPlace = `process.stdin.on('data', () => process.stdin.destroy()); console.log('out_time_us=0\\nprogress=continue'); console.error('nothing yet');`;
  const nothing = await runSpeed([]);
  assert.deepEqual([nothing.figure, nothing.ended, nothing.stderr], [null, 'failed', 'nothing yet\n']);
  inPlace = null;
  config.ffmpeg = path.join(os.tmpdir(), 'no-such-converter');
  const missing = await runSpeed(command());
  assert.deepEqual([missing.figure, missing.ended], [null, 'failed']);
  assert.match(missing.stderr, /ENOENT/);
});

/** What FFmpeg 8.1.3 says on a computer without NVIDIA's driver. */
const NO_DRIVER = `[info] Input #0, concat, from 'speed-fullhd-1.txt':
[info]   Stream #0:0(und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 10330 kb/s, 24 fps, 24 tbr, 12288 tbn
[info] Press [q] to stop, [?] for help
[h264_nvenc @ 0x5613962d6880] [error] Cannot load libcuda.so.1
[vost#0:0/h264_nvenc @ 0x56139629fac0] [enc:h264_nvenc @ 0x56139625dc80] [error] Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.
[vf#0:0 @ 0x561396299e00] [error] Error sending frames to consumers: Operation not permitted
[vf#0:0 @ 0x561396299e00] [error] Task finished with error code: -1 (Operation not permitted)
[vf#0:0 @ 0x561396299e00] [error] Terminating thread with return code -1 (Operation not permitted)
[vost#0:0/h264_nvenc @ 0x56139629fac0] [enc:h264_nvenc @ 0x56139625dc80] [error] Could not open encoder before EOF
[vost#0:0/h264_nvenc @ 0x56139629fac0] [error] Task finished with error code: -22 (Invalid argument)
[vost#0:0/h264_nvenc @ 0x56139629fac0] [error] Terminating thread with return code -22 (Invalid argument)
[out#0/null @ 0x56139625d980] [error] Nothing was written into output file, because at least one of its streams received no packets.
[info] frame=    0 fps=0.0 q=0.0 Lsize=       0KiB time=N/A bitrate=N/A speed=N/A elapsed=0:00:00.03
[info] bench: maxrss=25512KiB
[info] Conversion failed!
`;
/** And one that was at work until it was asked to end, without a picture. */
const NOTHING_MADE = `[mov,mp4,m4a,3gp,3g2,mj2 @ 0x55f3ab79bc00] [info] Auto-inserting h264_mp4toannexb bitstream filter
    Last message repeated 94 times
[info]

[q] command received. Exiting.

[vf#0:0 @ 0x55f3ab7e0980] [warning] No filtered frames for output stream, trying to initialize anyway.
[out#0/null @ 0x55f3ab79da00] [warning] Output file is empty, nothing was encoded(check -ss / -t / -frames parameters if used)
[info] frame=    0 fps=0.0 q=0.0 Lsize=N/A time=N/A bitrate=N/A speed=N/A elapsed=0:00:15.08
[info] bench: utime=27.565s stime=0.589s rtime=15.084s
[info] bench: maxrss=32932KiB
`;

test('of all that a converter says, what went wrong first is its reason: neither what came of that nor how it ended', async () => {
  // This computer's own.
  const r = await runSpeed(command().flatMap((a) => (a === 'libx264' ? [a, '-pix_fmt', 'yuv444p', '-profile:v', 'baseline'] : [a])));
  assert.equal(r.ended, 'failed');
  // (Lines end with CR and LF on Windows.)
  assert.match(r.stderr, /bench: [^]*\n[^]*Conversion failed!/);
  assert.match(firstErrors(r.stderr), /Error setting profile baseline/);
  assert.doesNotMatch(firstErrors(r.stderr), /\[info\]|bench:|Conversion failed/);

  assert.match(firstErrors(NO_DRIVER), /^Cannot load libcuda\.so\.1 \| Error while opening encoder/);
  // (On Windows an address has no 0x.)
  assert.equal(firstErrors('[AVHWDeviceContext @ 000001E2B5C0A4C0] [fatal] No device\n[error] No device\n[error] Device creation failed: -22.'), 'No device | Device creation failed: -22.');
  assert.equal(firstErrors(NOTHING_MADE), '');
  // What isn't the converter's own word: the system's, when it can't be started, and a driver's that takes it along.
  assert.equal(firstErrors('spawn ffmpeg ENOENT'), 'spawn ffmpeg ENOENT');
  assert.equal(firstErrors(`${NOTHING_MADE}terminate called after throwing an instance of 'std::bad_alloc'\n`), 'terminate called after throwing an instance of \'std::bad_alloc\'');
  // Such words come after those that a driver says at each start, however many and long: what it was at the end is there.
  const talks = ['VA-API version 1.22.0', 'Trying to open /usr/lib/dri/iHD_drv_video.so', 'Found init function __vaDriverInit_1_22', 'va_openDriver() returns 0'].map((l) => `libva info: ${l}`);
  const crash = ['terminate called after throwing an instance of \'std::bad_alloc\'', '  what():  std::bad_alloc'];
  assert.equal(firstErrors([...talks, ...crash].join('\n')), [...talks.slice(2), ...crash.map((l) => l.trim())].join(' | '));
  const why = firstErrors([...talks.map((l) => l.padEnd(300, '.')), ...crash].join('\n'));
  assert.ok(why.endsWith(`${crash[0]} | what():  std::bad_alloc`) && why.length <= 500, why);
});

test('`others` from made-up times: only FFmpeg and this process, one of four threads, never below 0 or above 1', async (t) => {
  timing({ film: 1, leastMs: 500 });
  // FFmpeg says that it has used 2 s, and this process has used half a second.
  inPlace = `const words = setInterval(() => console.log('out_time_us=12000000'), 50);
  process.stdin.on('data', () => {
    console.error('bench: utime=1.500s stime=0.500s rtime=1.000s\\nbench: maxrss=204800kB');
    clearInterval(words);
    process.stdin.destroy();
  });`;
  cpuTimes.threads = () => 4;
  /** `rest`: what the others use of one thread; `used`: what is known of, in ms. */
  const others = async (rest: number, used = 2500) => {
    let calls = 0;
    const own = t.mock.method(process, 'cpuUsage', () => ({ user: own.mock.callCount() * 400_000, system: own.mock.callCount() * 100_000 }));
    cpuTimes.busy = () => calls++ * used + performance.now() * rest;
    const r = await runSpeed([]);
    own.mock.restore();
    assert.deepEqual([r.ended, r.maxMb, calls], ['ok', 200, 2]);
    return r.figure!.others;
  };
  const [none, one, less, more] = [await others(0), await others(1), await others(0, 1000), await others(10)];
  assert.ok(Math.abs(none) < 0.001, `${none}`);
  assert.ok(Math.abs(one - 0.25) < 0.01, `${one}`);
  assert.deepEqual([less, more], [0, 1]);
});

test('the times of this computer: its threads, and what they have done so far', async () => {
  const [before, t] = [cpuTimes.busy(), performance.now()];
  assert.equal(cpuTimes.threads(), os.cpus().length);
  // (One thread is busy for all that time: this one, or on a busy computer others.)
  while (performance.now() - t < 500);
  const [used, ms] = [cpuTimes.busy() - before, performance.now() - t];
  assert.ok(used > ms / 2 && used < 1.5 * ms * cpuTimes.threads(), `${used} ms in ${ms} ms`);
});

test('`below`: it has the priority of a worker\'s films, and so has the making of its picture; else that of this program', async () => {
  timing({});
  small('fullHd', '-re');
  const own = os.getPriority();
  for (const [below, priority] of [[true, Math.max(own, os.constants.priority.PRIORITY_BELOW_NORMAL)], [false, own]] as const) {
    for (const begin of [() => runSpeed(command('-re'), { below }), () => speedPicture('fullHd', { below })]) {
      const over = begin().catch(() => null);
      assert.equal(os.getPriority(started.at(-1)!.pid), priority);
      conversionBegins();
      await over;
    }
  }
});

/* ------------------------------ it gives way ----------------------------- */

const brokenOff = async (running: ReturnType<typeof runSpeed>) => {
  const { figure, ended } = await running;
  return [figure, ended, gone(started.at(-1)!)];
};

test('a conversion begins, or whoever wanted the test calls it off: it is over at once, without a figure', async () => {
  timing({ film: 1, mostMs: 300 });
  // At its beginning, and when it has seen enough and only waits for its converter to end.
  for (const [args, ms] of [[command('-re'), 0], [command('-nostdin'), 1500]] as const) {
    const stop = new AbortController();
    for (const [o, end] of [[{}, conversionBegins], [{ stop: stop.signal }, () => stop.abort()]] as const) {
      const running = runSpeed([...args], o);
      await sleep(ms);
      const t = performance.now();
      end();
      assert.deepEqual(await brokenOff(running), [null, 'stopped', true]);
      assert.ok(performance.now() - t < 2000, `after ${performance.now() - t} ms`);
    }
    assert.deepEqual(await brokenOff(runSpeed([...args], { stop: stop.signal })), [null, 'stopped', true], 'called off before it began');
  }
  timing({ film: 1 });
  assert.equal((await runSpeed(command())).ended, 'ok', 'and the next one runs');
});

test('a converter that stood still goes on during a test: the test is over, no figure', async () => {
  timing({});
  const film = () => pausing({ kill: () => true, stdin: null }, 'signals', 'ffmpeg', () => performance.now(), { name: 'Film', atWork: () => true }).pause;
  const [still, atWork] = [film(), film()];
  still.set('ahead', true);
  let over = false;
  const running = brokenOff(runSpeed(command('-re'))).finally(() => (over = true));
  atWork.set('ahead', true);
  await sleep(300);
  assert.equal(over, false, 'one that is paused leaves it alone');
  still.set('ahead', false);
  assert.deepEqual(await running, [null, 'stopped', true]);
});

test('a film that begins on this computer ends a test; one on a worker doesn\'t, nor when it goes on there after a pause', async () => {
  timing({});
  fakeConverter();
  const w = await workerJob('Shed');
  let over = false;
  const running = runSpeed(command('-re')).finally(() => (over = true));
  const converter = started.at(-1)!;
  w.job.start(0);
  const { pause } = w.job as unknown as { pause: ReturnType<typeof pausing>['pause'] };
  pause.set('room', true);
  pause.set('room', false);
  assert.deepEqual(w.signals(), ['SIGSTOP', 'SIGCONT']);
  await sleep(300);
  assert.deepEqual([over, gone(converter)], [false, false]);
  filmJob().start(0);
  const { figure, ended } = await running;
  assert.deepEqual([figure, ended, gone(converter)], [null, 'stopped', true]);
});

test('a converted download or Play To that begins on this computer ends a test, and the making of its picture', async () => {
  timing({});
  small('fullHd', '-re');
  const begins = () => otherConversion('local:cpu', () => true, {} as Parameters<typeof otherConversion>[2])();
  const running = runSpeed(command('-re'));
  begins();
  assert.deepEqual(await brokenOff(running), [null, 'stopped', true]);
  const making = assert.rejects(speedPicture('fullHd'), { name: 'AbortError' });
  begins();
  await making;
});

test('a program that can\'t be ended: `stillThere`, which goes on telling whether it is gone after all', async (t) => {
  timing({ film: 1, endMs: 100 });
  // (Here nothing can be ended, as when it is stuck in a driver.)
  const mocks = [t.mock.method(process, 'kill', () => true), t.mock.method(ChildProcess.prototype, 'kill', () => true)];
  const programs: ChildProcess[] = [];
  const results: Awaited<ReturnType<typeof runSpeed>>[] = [];
  const there = () => results.map((r) => r.stillThere!());
  try {
    results.push(await runSpeed(command('-nostdin')));
    programs.push(started.at(-1)!);
    assert.equal(results[0].ended, 'stillThere');
    const running = runSpeed(command('-nostdin', '-re'));
    programs.push(started.at(-1)!);
    conversionBegins();
    results.push(await running);
    assert.deepEqual([results[1].figure, results[1].ended], [null, 'stillThere']);
    assert.deepEqual([programs.map(gone), there()], [[false, false], [true, true]]);
  } finally {
    for (const m of mocks) m.mock.restore();
    for (const p of programs) p.kill('SIGKILL');
  }
  await until('them to be gone', () => programs.every(gone));
  assert.deepEqual(there(), [false, false]);
});

/* ------------------------------ its pictures ----------------------------- */

/** Until the end of the test this picture is a small one. `before`: options for reading it. */
function small(kind: Kind, ...before: string[]) {
  const recipe = speedPictures[kind];
  const size = kind === 'fullHd' ? 'size=1920x1080:' : 'size=3840x2160:';
  assert.ok(recipe.make.some((a) => a.includes(size)), recipe.make.join(' '));
  recipe.make = [...before, ...recipe.make.map((a) => a.replace(size, 'size=128x72:'))];
}
const inFolder = () => fs.readdirSync(folder).sort();
/** What a picture is, by its first line of video. */
function probe(name: string) {
  const r = spawnSync(config.ffprobe, ['-v', 'error', '-select_streams', 'v', '-count_packets', '-show_entries', 'stream=codec_name,width,height,pix_fmt,color_transfer,color_primaries,color_space,avg_frame_rate,nb_read_packets,bit_rate:packet=flags', '-of', 'json', path.join(folder, name)], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const { streams: [s], packets } = JSON.parse(r.stdout) as { streams: Record<string, string | number>[]; packets: { flags: string }[] };
  return { ...s, keys: packets.filter((p) => p.flags.startsWith('K')).length } as Record<string, string | number>;
}

test('the Full HD picture: 2 s, one key picture, about 10 Mbit/s, repeated by a list', async () => {
  const list = await speedPicture('fullHd');
  assert.equal(list, path.join(folder, 'speed-fullhd-1.txt'));
  assert.deepEqual(inFolder(), ['speed-fullhd-1.mp4', 'speed-fullhd-1.txt']);
  assert.deepEqual(fs.readFileSync(list, 'utf8').trim().split('\n'), Array(200).fill('file \'speed-fullhd-1.mp4\''));
  const { bit_rate, ...is } = probe('speed-fullhd-1.mp4');
  assert.deepEqual([is.codec_name, is.width, is.height, is.pix_fmt, is.avg_frame_rate, Number(is.nb_read_packets), is.keys], ['h264', 1920, 1080, 'yuv420p', '24/1', 48, 1]);
  assert.ok(Number(bit_rate) > 8e6 && Number(bit_rate) < 14e6, `${bit_rate} bit/s`);
});

test('the 4K HDR picture has 10 bits and says that it is HDR, and a test reads it on and on', { skip: lacking('libx265') }, async () => {
  // Without these making it takes 1.8 GB of memory, twice as much. (How much it is in its real size: scripts/windows-converter-check.mjs.)
  const options = speedPictures.hdr4k.make.at(-1)!.split(':');
  for (const option of ['frame-threads=1', 'rc-lookahead=0', 'bframes=0', 'b-adapt=0']) assert.ok(options.includes(option), option);
  small('hdr4k');
  const list = await speedPicture('hdr4k');
  const is = probe('speed-4khdr-1.mp4');
  assert.deepEqual([is.codec_name, is.pix_fmt, is.color_transfer, is.color_primaries, is.color_space, Number(is.nb_read_packets), is.keys], ['hevc', 'yuv420p10le', 'smpte2084', 'bt2020', 'bt2020nc', 48, 1]);
  timing({ film: 7 });
  const r = await runSpeed(['-f', 'concat', '-i', list!, '-an', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-f', 'null', '-']);
  assert.deepEqual([r.ended, cutShort(r)], ['ok', false]);
});

test('the picture is made once, and again when half of it is there', async () => {
  small('fullHd');
  // Vibe has been ended while it was at it.
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'speed-fullhd-1.tmp.mp4'), 'half of it');
  const before = started.length;
  const lists = [await speedPicture('fullHd'), await speedPicture('fullHd')];
  assert.deepEqual(lists, Array(2).fill(path.join(folder, 'speed-fullhd-1.txt')));
  assert.equal(started.length - before, 1);
  assert.deepEqual(inFolder(), ['speed-fullhd-1.mp4', 'speed-fullhd-1.txt']);
  assert.equal(Number(probe('speed-fullhd-1.mp4').nb_read_packets), 48);
});

test('a test in a folder of its own runs the same converter, also when that is given by a path from where Vibe was started', async () => {
  // (Node in its place says that it doesn't know the first option.)
  config.ffmpeg = path.relative(process.cwd(), process.execPath);
  // (So deep that the same path leads to nothing from there.)
  const deep = path.join(folder, ...'abcdefgh');
  fs.mkdirSync(deep, { recursive: true });
  const r = await runSpeed([], { folder: deep });
  assert.deepEqual([r.ended, r.stderr.includes('bad option: -hide_banner')], ['failed', true], r.stderr);
});

test('an empty picture, as a power cut can leave one, is made anew, and a good one isn\'t; it is on the disk before it gets its name', async (t) => {
  small('fullHd');
  const done: string[] = [];
  const { open, rename } = fs.promises;
  t.mock.method(fs.promises, 'open', async (...args: Parameters<typeof open>) => {
    const f = await open(...args);
    const sync = f.sync.bind(f);
    f.sync = () => {
      done.push(`flushed ${path.basename(String(args[0]))}`);
      return sync();
    };
    return f;
  });
  t.mock.method(fs.promises, 'rename', (from: string, to: string) => {
    done.push(`named ${path.basename(to)}`);
    return rename(from, to);
  });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'speed-fullhd-1.mp4'), '');
  for (let n = 0; n < 2; n++) assert.ok(await speedPicture('fullHd'));
  assert.deepEqual(done, ['flushed speed-fullhd-1.tmp.mp4', 'named speed-fullhd-1.mp4']);
  assert.equal(Number(probe('speed-fullhd-1.mp4').nb_read_packets), 48);
});

test('a finished picture that something still holds gets its name a little later; when it can\'t have it, nothing of it is left and the error is handed on', async (t) => {
  small('fullHd');
  /** What the next tries to rename it end with. */
  let refused: string[] = [];
  const { rename } = fs.promises;
  t.mock.method(fs.promises, 'rename', async (from: string, to: string) => {
    const code = refused.shift();
    if (code) throw Object.assign(new Error(code), { code });
    return rename(from, to);
  });
  const [picture, list] = ['speed-fullhd-1.mp4', 'speed-fullhd-1.txt'];
  refused = ['EIO'];
  await assert.rejects(speedPicture('fullHd'), { code: 'EIO' });
  assert.deepEqual(inFolder(), [list]);
  // As an antivirus on Windows does with a file that has just been written.
  refused = ['EPERM'];
  assert.equal(await speedPicture('fullHd'), path.join(folder, list));
  assert.deepEqual([refused, inFolder()], [[], [picture, list]]);
  // A conversion that begins meanwhile: no test may follow now, but the picture is there for the next one.
  fs.rmSync(path.join(folder, picture));
  refused = ['EPERM'];
  const ended = assert.rejects(speedPicture('fullHd'), { name: 'AbortError' });
  await until('the first try', () => !refused.length);
  conversionBegins();
  await ended;
  const before = started.length;
  assert.deepEqual([await speedPicture('fullHd'), started.length - before, inFolder()], [path.join(folder, list), 0, [picture, list]]);
});

test('the check for the shipped converter on Windows makes the same pictures, by a copy of their recipes, and begins a speed test with the same words', async () => {
  const script = fs.readFileSync(new URL('../../scripts/windows-converter-check.mjs', import.meta.url), 'utf8');
  const copy = /^const PICTURES = (\{.*?^\});/ms.exec(script)![1];
  assert.deepEqual(new Function(`return ${copy}`)(), Object.fromEntries(Object.values(usual.pictures).map(({ name, make }) => [name, make])));
  timing({ film: 1 });
  await runSpeed(command());
  const words = started.at(-1)!.spawnargs.slice(1, -command().length);
  const its = /spawn\(ffmpeg, (\[[^\]]*?), '-f', 'concat'/.exec(script)![1];
  assert.deepEqual(new Function(`return ${its}]`)(), words);
});

test('a conversion begins while the picture is made, or it is called off: nothing of it is left, that is no `null`, and it is made the next time', async () => {
  small('fullHd', '-re');
  const half = path.join(folder, 'speed-fullhd-1.tmp.mp4');
  const stop = new AbortController();
  for (const [o, end] of [[{}, conversionBegins], [{ stop: stop.signal }, () => stop.abort()]] as const) {
    const making = speedPicture('fullHd', o);
    const refused = assert.rejects(making, { name: 'AbortError' });
    await until('the first of it', () => fs.existsSync(half));
    end();
    await refused;
    assert.deepEqual([inFolder(), gone(started.at(-1)!)], [['speed-fullhd-1.txt'], true]);
  }
  assert.ok(await speedPicture('fullHd'));
  assert.ok(inFolder().includes('speed-fullhd-1.mp4'));
});

test('an ffmpeg without libx265: null for `hdr4k`', async () => {
  small('hdr4k');
  const { hdr4k } = speedPictures;
  hdr4k.make = hdr4k.make.map((a) => (a === 'libx265' ? 'no_libx265' : a));
  assert.equal(await speedPicture('hdr4k'), null);
  assert.deepEqual(inFolder().filter((f) => f.endsWith('.mp4')), []);
});
