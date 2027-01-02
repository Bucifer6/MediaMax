// Hardware tests let the converter work for a moment on each card. Such a test is over when its time is up, whatever its program
// does: one that hangs in a driver must hold up neither the tests after it nor whoever waits for them. The processor comes first, and
// what has been found is stored at once: until a card's turn comes, what is known of it still holds. At every start Vibe compares the
// cards with those of its last test, and tests only what has changed. What works is measured after that, when nothing else is converted.
import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HwDetectReport, HwDevice, HwMethodResult, SpeedFigure } from '@mediamax/shared';
import type { CardList, RunResult } from '../src/services/hwdetect.ts';
import type { WorkKind } from '../src/services/keepUp.ts';

const { lacking, removeAll, sleep, until } = await import('./film-fake.ts');
const { config } = await import('../src/config.ts');
const { untested } = await import('../src/services/gpuSelect.ts');
const { cmd, compareCards, desktopTiming, detectHardware, detectIfChanged, deviceKeyOf, hardwareTest, initHardwareDetection, lookAtSpeeds, measureAgain, measureSpeeds, onHardwareTest, parseCores, parseCpuinfo, parseRunsIn, parseWindowsAdapters, remoteDesktop, runFfmpeg, runsAs, speedTestRunning, speedWatch, testCard, testDevices, tryCards, watchHardware, watchTiming, windowsQuestion } = await import('../src/services/hwdetect.ts');
const { forgetCards, isAside, setAside } = await import('../src/services/cardsAside.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { conversionTest } = await import('../src/services/pauseControl.ts');
const { cpuTimes, speedPictures, speedTiming } = await import('../src/services/speedTest.ts');
const { getSettings, setKv, updateSettings } = await import('../src/services/settings.ts');
const { getDetectReport, hasEncoder, hasFilter, pickToneMap, setDetectReport, workerEncoderWorks } = await import('../src/services/transcoder.ts');
const { withCudaIndex } = await import('../src/services/workers/protocol.ts');
const reg = await import('../src/services/workers/registry.ts');
const { freeMemory } = await import('../src/util/freeMemory.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { startWorker } = await import('../src/worker/main.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-hardware-test-'));
after(() => removeAll(dir));
const script = (name: string, text: string) => {
  fs.writeFileSync(path.join(dir, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  return path.join(dir, name);
};

test('a test that would never end is over at its limit', async () => {
  const t = Date.now();
  const r = await runFfmpeg(['-re', '-f', 'lavfi', '-i', 'testsrc2', '-f', 'null', '-'], 1000);
  assert.deepEqual([r.ok, r.timedOut, r.error], [false, true, 'Timed out after 1s']);
  assert.ok(Date.now() - t < 4000, `after ${Date.now() - t} ms`);
  await until('it to be gone', () => !r.stillThere!());
});

/** (Windows doesn't start a script like a program.) */
const scripts = process.platform !== 'win32';

if (scripts) {
  test('also when another program keeps its output open', async () => {
    const bin = script('holds', 'sleep 15 &\nsleep 15');
    const t = Date.now();
    assert.equal((await runFfmpeg([], 500, bin)).timedOut, true);
    assert.ok(Date.now() - t < 3000, `after ${Date.now() - t} ms`);
  });
}

test('a program that can\'t be ended is known to be there, and doesn\'t keep Vibe going', async () => {
  // (Here nothing can be ended, as when it is stuck in a driver. It ends by itself after 15 s.)
  const vibe = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', `import { ChildProcess } from 'node:child_process';
    ChildProcess.prototype.kill = process.kill = () => true;
    const { askTool } = await import(${JSON.stringify(new URL('../src/util/tool.ts', import.meta.url).href)});
    const r = await askTool(process.execPath, ['-e', 'setTimeout(() => {}, 15_000)'], 500);
    process.send([r.timedOut, r.stillThere()]);`], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const ended = once(vibe, 'exit');
  assert.deepEqual((await once(vibe, 'message'))[0], [true, true]);
  const t = Date.now();
  await ended;
  assert.ok(Date.now() - t < 5000, `after ${Date.now() - t} ms`);
});

test('a program that says a great deal, as some drivers do, passes or fails as any other', async () => {
  // 2 MB, some lines for each picture.
  const r = await runFfmpeg(['-loglevel', 'info', '-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=1000', '-t', '5', '-vf', 'showinfo', '-f', 'null', '-']);
  assert.deepEqual([r.ok, r.error], [true, null]);
  if (scripts) {
    const bad = await runFfmpeg([], 10_000, script('talks', 'yes "a word from the driver" | head -c 3000000 >&2\necho >&2\necho "No such encoder" >&2\nexit 1'));
    assert.deepEqual([bad.ok, bad.timedOut, bad.error?.split(' | ').at(-1)], [false, false, 'No such encoder']);
  }
});

/** What FFmpeg 8.1.3 says of NVIDIA's encoder without the driver of its card, each with what has said it. */
const NO_DRIVER = [
  ['h264_nvenc @ 0x5574be7fc9c0', 'Cannot load libcuda.so.1'],
  ['vost#0:0/h264_nvenc @ 0x5574be7fc480] [enc:h264_nvenc @ 0x5574be7fc940', 'Error while opening encoder - maybe incorrect parameters such as bit_rate, rate, width or height.'],
  ['vf#0:0 @ 0x5574be817bc0', 'Error sending frames to consumers: Operation not permitted'],
  ['vf#0:0 @ 0x5574be817bc0', 'Task finished with error code: -1 (Operation not permitted)'],
  ['vf#0:0 @ 0x5574be817bc0', 'Terminating thread with return code -1 (Operation not permitted)'],
  ['vost#0:0/h264_nvenc @ 0x5574be7fc480] [enc:h264_nvenc @ 0x5574be7fc940', 'Could not open encoder before EOF'],
  ['vost#0:0/h264_nvenc @ 0x5574be7fc480', 'Task finished with error code: -22 (Invalid argument)'],
  ['vost#0:0/h264_nvenc @ 0x5574be7fc480', 'Terminating thread with return code -22 (Invalid argument)'],
  ['out#0/null @ 0x5574be7fc100', 'Nothing was written into output file, because at least one of its streams received no packets.'],
];

test('a test that fails says why, in the converter\'s first words: neither what only comes of that, nor what a driver has said before it, nor who has said it', { skip: lacking('h264_nvenc') }, async () => {
  if (scripts) {
    // (Like FFmpeg it marks its lines with their level when it is asked to.)
    const says = (words: string) => `case "$*" in *+level+*) l='[error] ';; esac\n${words}\nexit 1`;
    const driver = ['libva info: VA-API version 1.22.0', 'MESA: warning: something'].map((l) => `echo '${l}' >&2`);
    const bad = await runFfmpeg([], 10_000, script('no-driver', says([...driver, ...NO_DRIVER.map(([who, what]) => `echo "[${who}] \${l}${what}" >&2`)].join('\n'))));
    assert.deepEqual([bad.ok, bad.error], [false, NO_DRIVER.slice(0, 4).map(([, what]) => what).join(' | ')]);
    // One that marks none of its lines keeps its own words.
    const other = await runFfmpeg([], 10_000, script('other', 'echo "[drm] No card" >&2\necho "Aborted" >&2\nexit 1'));
    assert.equal(other.error, '[drm] No card | Aborted');
  }
  // The real one, unless this computer has such a card.
  const { ok, error } = await runFfmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-']);
  assert.ok(ok || /^(Cannot load \S+|No capable devices found|OpenEncodeSessionEx failed|dl_fn->)/.test(error!), error!);
});

const fine: RunResult = { ok: true, error: null, fps: 100, timedOut: false };
const fails: RunResult = { ok: false, error: 'Cannot load the driver', fps: null, timedOut: false };
const late = (stillThere = () => false): RunResult => ({ ok: false, error: 'Timed out after 20s', fps: null, timedOut: true, stillThere });

/** An NVIDIA card as this system lists it: `n` says which one it is, `index` where it stands in the list. */
const nvidia = (n: number, index = n, windows = process.platform === 'win32'): HwDevice => ({
  path: null, name: `NVIDIA GeForce RTX 306${n}`, vendor: 'nvidia', index,
  ...(windows ? { kind: 'windows-gpu', driver: null, pci: `PCI\\VEN_10DE&DEV_250${n}\\4&${n}` } : { kind: 'nvidia', driver: 'nvidia', pci: `0000:0${n}:00.0` }),
});

/**
 * A computer for one test: its cards, and `run` in place of the converter. That hears what is tested ("h264_nvenc", "decode",
 * "libplacebo", "clip" when a test clip is made …) and on which NVIDIA card. The first thing on card `waits` goes on only after
 * letGo(). Gives what has been tried, in order.
 */
function computer(t: TestContext, o: { cards: HwDevice[] | CardList; waits?: number; platform?: string; run?: (what: string, card: number | null, args: string[]) => RunResult }) {
  const tried: string[] = [];
  let letGo = () => {};
  const waiting = new Promise<void>((r) => (letGo = r));
  waits.push(letGo);
  if (o.platform) Object.defineProperty(process, 'platform', { value: o.platform });
  hardwareTest.cards = async () => o.cards;
  hardwareTest.run = async (args) => {
    const [all, last] = [args.join(' '), args.at(-1)!];
    const number = all.match(/cuda=cu:(\d+)/)?.[1];
    const card = number === undefined ? null : Number(number);
    const what = last.endsWith('.mp4') ? 'clip' : all.match(/libplacebo|tonemap/)?.[0] ?? (args.includes('-c:v') ? args[args.indexOf('-c:v') + 1] : 'decode');
    tried.push(card === null ? what : `${what} on ${card}`);
    if (what === 'clip') fs.writeFileSync(last, '');
    if (card !== null && card === o.waits) await waiting;
    return o.run?.(what, card, args) ?? fine;
  };
  t.after(async () => {
    // (A test that has failed can have left one waiting.)
    for (const go of waits) go();
    if (testing) await detectHardware();
    Object.assign(hardwareTest, usual);
    Object.defineProperty(process, 'platform', { value: platform });
    asNew();
  });
  return { tried, letGo };
}
/** As a server that has never been tested, and has its films converted by the processor. */
function asNew() {
  setDetectReport(null);
  updateSettings({ transcoding });
  setKv('hwAccelAutoApplied', false);
  setKv('hardwareTestedAs', null);
  runsAs.now = () => null;
}
const { transcoding } = getSettings();
const waits: (() => void)[] = [];
const usual = { ...hardwareTest };
const { platform } = process;
let testing = false;
after(onHardwareTest({ running: (on) => void (testing = on) }));

/** A test whose cards are NVIDIA's. */
const NVENC = { skip: lacking('h264_nvenc', 'hevc_nvenc', 'av1_nvenc') };

const stored = () => getDetectReport(false);
/** What the stored report says about a method's n-th device. */
const method = (hw: string, n = 0) => stored()?.methods.filter((m) => m.hwAccel === hw)[n];
const speeds = (key: string) => speedMemory.level(`local:${key}`, FILM, 1).faster;
const FILM: WorkKind = { codec: 'h264', above1080: false, hdr: false, burnIn: false };

// (macOS has no cards to choose from.)
if (process.platform !== 'darwin') {
  test('the processor is first, and its result counts while a card is still being tested', NVENC, async (t) => {
    for (const clip of ['sample-h264.mp4', 'sample-hdr10.mp4']) fs.rmSync(path.join(config.cacheDir, 'hwdetect', clip), { force: true });
    const { tried, letGo } = computer(t, { cards: [nvidia(0)], waits: 0 });
    const whole = detectHardware();
    await until('the processor', () => method('none')?.works === true);
    assert.equal(tried[0], 'libx264');
    await until('the card\'s turn', () => tried.includes('h264_nvenc on 0'));
    assert.deepEqual([stored()!.incomplete, method('nvenc')!.works, untested(method('nvenc')!)], [true, false, true]);
    assert.ok(!untested(method('none')!) && !method('none')!.incomplete, 'the processor is done');
    assert.deepEqual([tried.indexOf('clip'), tried.at(-1)], [1, 'h264_nvenc on 0'], 'its encoder needs no test clip, and everything of it comes before the card');
    assert.deepEqual(stored()!.methods.at(-1)!.hwAccel, 'none', 'the report keeps its order');
    letGo();
    assert.equal((await whole).incomplete, undefined);
    assert.equal(stored(), await whole);
    assert.deepEqual(method('nvenc')!.works, true);
  });

  test('each result is stored at once, and only the last report has a time of its own', NVENC, async (t) => {
    const { tried } = computer(t, { cards: [nvidia(0), nvidia(1)] });
    const heard: unknown[] = [];
    const times: string[] = [];
    const stop = onHardwareTest({
      running: (on) => void heard.push(on),
      stored: (r) => {
        assert.equal(stored(), r);
        heard.push([r.incomplete, r.part, r.methods.filter((m) => m.works).map((m) => m.id)]);
        times.push(r.ranAt);
      },
    });
    const from = Date.now();
    await detectHardware();
    const [cpu, one, both] = [['none:default'], ['nvenc:0', 'none:default'], ['nvenc:0', 'nvenc:1', 'none:default']];
    assert.deepEqual(heard, [true, [true, true, cpu], [true, true, cpu], [true, true, one], [undefined, undefined, both], false]);
    assert.deepEqual([times[1], times[2]], [times[0], times[0]]);
    assert.ok(Date.parse(times[0]) >= from && Date.parse(times[3]) >= Date.parse(times[0]));
    stop();
    tried.length = 0;
    await detectHardware();
    assert.deepEqual([tried.length > 0, heard.length], [true, 6], 'nobody listens any more');
  });

  test('a card that hangs costs one time limit; the next card is tested', NVENC, async (t) => {
    const { tried } = computer(t, { cards: [nvidia(0), nvidia(1)], run: (_, card) => (card === 0 ? late() : fine) });
    const r = await detectHardware();
    assert.deepEqual(tried.filter((x) => x.endsWith('on 0')), ['h264_nvenc on 0']);
    assert.deepEqual(r.methods.filter((m) => m.hwAccel === 'nvenc').map((m) => [m.works, !!m.incomplete]), [[false, true], [true, false]]);
    assert.equal(r.incomplete, true);
    assert.deepEqual([untested(method('nvenc')!), method('nvenc')!.error], [false, 'Timed out after 20s'], 'it was tried, and that is a no');
  });

  test('a card that hangs later keeps what it has shown until then, and the rest of it isn\'t tested', NVENC, async (t) => {
    const { tried } = computer(t, { cards: [nvidia(0)], run: (what) => (what === 'hevc_nvenc' ? late() : fine) });
    const r = await detectHardware();
    assert.deepEqual(tried.filter((x) => x.endsWith('on 0')), ['h264_nvenc on 0', 'hevc_nvenc on 0']);
    const { works, incomplete, encode, decode, tenBit, overlay, toneMapping, notes } = method('nvenc')!;
    assert.deepEqual([works, incomplete, encode.h264.works, encode.hevc.error, r.incomplete], [true, true, true, 'Timed out after 20s', true]);
    assert.deepEqual([encode.av1, decode, tenBit, overlay].map((x) => [x!.works, x!.skipped, x!.error]), Array(4).fill([false, true, 'not tested']));
    assert.deepEqual([toneMapping, notes], [{ path: null, tried: [] }, []], 'nothing is said about what wasn\'t tried');
    assert.equal(r.recommendation.hwAccel, 'nvenc');
  });

  const FULL = '[h264_nvenc @ 0x5566] OpenEncodeSessionEx failed: out of memory (10): (no details)';
  /** NVIDIA has no free place. (What it says of that isn't among the last lines.) */
  const full: RunResult = { ok: false, error: 'Error while opening encoder | Conversion failed!', fps: null, timedOut: false, stderr: `${FULL}\nError while opening encoder\nConversion failed!` };
  // (Tone mapping goes over whatever filter the converter has.)
  for (const [when, what, works, error] of [['H.264', /^h264_nvenc on 0/, false, full.error], ['HEVC', /^hevc_nvenc on 0/, true, null], ['tone mapping', /^(tonemap|libplacebo) on 0/, true, null]] as const) {
    test(`a card without a free place for ${when} is tested again at the next look`, NVENC, async (t) => {
      let taken = true;
      const { tried } = computer(t, { cards: [nvidia(0), nvidia(1)], run: (it, card) => (taken && what.test(`${it} on ${card}`) ? full : card === 1 ? fails : fine) });
      const r = await detectHardware();
      assert.ok(tried.some((x) => what.test(x)), tried.join());
      const said = () => (({ works, error, incomplete, timedOutAt }) => [works, error, !!incomplete, timedOutAt])(method('nvenc')!);
      assert.deepEqual([said(), r.incomplete], [[works, error, true, undefined], true], 'in the converter\'s words');
      assert.deepEqual([method('nvenc', 1)!.incomplete, untested(method('nvenc')!)], [undefined, false]);
      // What it has shown counts, also in a test of another card.
      const id = works ? 'nvenc:0' : 'none:default';
      assert.deepEqual([r.recommendation.id, (await testDevices([deviceKeyOf(nvidia(1))!])).recommendation.id], [id, id]);
      taken = false;
      tried.length = 0;
      assert.equal(await detectIfChanged(), true);
      assert.deepEqual([said(), stored()!.incomplete, stored()!.recommendation.id], [[true, null, false, undefined], undefined, 'nvenc:0']);
      assert.ok(tried.some((x) => what.test(x)) && !tried.some((x) => x.endsWith('on 1')), tried.join());
      assert.equal(await detectIfChanged(), false);
    });
  }

  /** A worker in this process, which looks once a second whether Remote Desktop is over. Its server isn't there: all of this is its own computer's business. */
  const worker = async (t: TestContext) => {
    const w = await startWorker({
      server: () => ({ url: 'http://127.0.0.1:1', found: false }),
      way: { path: '/', greet: async () => {}, refusal: () => null, reportWith: async () => null },
    });
    t.after(() => w.stop());
    return w;
  };
  /** Remote Desktop is on when `is` says so. Answers what waits until the worker has looked at that twice more. (While a hardware test runs that asks too.) */
  const remoteWhen = (t: TestContext, is: () => boolean | null) => {
    const { mock } = t.mock.method(remoteDesktop, 'now', is);
    return async () => {
      const looks = mock.callCount();
      await until('two looks', () => mock.callCount() >= looks + 2);
    };
  };
  /** Whether something of it has failed over Remote Desktop, and whether its test is incomplete. */
  const inDoubt = (hw: string) => (({ failedOverRemote, incomplete }) => [failedOverRemote, incomplete])(method(hw)!);
  /** How many hardware tests begin from now on. */
  const testsFromNow = (t: TestContext) => {
    let begun = 0;
    t.after(onHardwareTest({ running: (on) => void (on && begun++) }));
    return () => begun;
  };

  test('a card that fails over Remote Desktop isn\'t broken: once somebody sits at that computer there is one test, and it works. None after that, also when that person was away again', NVENC, async (t) => {
    const w = await worker(t);
    const looksTwice = remoteWhen(t, () => w.guest.remote);
    computer(t, { cards: [nvidia(0)], run: (_, card) => (card !== null && w.guest.remote ? fails : fine) });
    const tests = testsFromNow(t);
    const sits = (remote: boolean) => w.guest.report({ session: 1, idleMs: 0, fullScreen: false, locked: false, remote });

    sits(true);
    const { incomplete } = await detectHardware();
    assert.deepEqual([method('nvenc')!.works, method('nvenc')!.error, inDoubt('nvenc'), incomplete, inDoubt('none')], [false, fails.error, [true, undefined], undefined, [undefined, undefined]]);
    await looksTwice();
    assert.deepEqual([await detectIfChanged(), tests()], [false, 1], 'not again and again meanwhile');
    sits(false);
    await until('the test', () => method('nvenc')!.works);
    await until('its end', () => !testing);
    assert.deepEqual([inDoubt('nvenc'), stored()!.incomplete, tests()], [[undefined, undefined], undefined, 2]);
    for (const remote of [true, false]) {
      sits(remote);
      await looksTwice();
    }
    assert.equal(tests(), 2);
  });

  const INTEL_770: HwDevice = { kind: 'windows-gpu', path: null, name: 'Intel(R) UHD Graphics 770', driver: null, vendor: 'intel', index: 0, pci: 'PCI\\VEN_8086&DEV_4680\\3&11' };
  /** What fails on a card that works all the same, and what is known of that card over Remote Desktop and after the test that follows it. */
  const PARTS = [
    { name: 'a card without AV1 works', skip: NVENC.skip, cards: [nvidia(0)], hw: 'nvenc', platform: undefined, run: (what: string) => (what === 'av1_nvenc' ? fails : fine), api: [undefined, undefined] },
    {
      name: 'Quick Sync works over DXVA2 and not over D3D11', skip: lacking('h264_qsv'), cards: [INTEL_770], hw: 'qsv', platform: 'win32',
      run: (what: string, args: string[], remote: boolean) => (remote && what.endsWith('_qsv') && !args.join(' ').includes('dxva2') ? fails : fine), api: ['dxva2', 'd3d11'],
    },
  ];
  for (const { name, skip, cards, hw, platform, run, api } of PARTS) {
    test(`${name} over Remote Desktop: it is recommended, not tested again meanwhile, and once when that has ended`, { skip }, async (t) => {
      await worker(t);
      let remote = true;
      const looksTwice = remoteWhen(t, () => remote);
      computer(t, { cards, platform, run: (what, _, args) => run(what, args, remote) });
      const tests = testsFromNow(t);
      const known = () => [method(hw)!.works, inDoubt(hw), method(hw)!.qsvApi, stored()!.incomplete, stored()!.recommendation.id];
      await detectHardware();
      assert.deepEqual(known(), [true, [true, undefined], api[0], undefined, `${hw}:0`]);
      await looksTwice();
      assert.deepEqual([await detectIfChanged(), tests()], [false, 1]);
      remote = false;
      await until('the test', () => tests() === 2);
      await until('its end', () => !testing);
      assert.deepEqual(known(), [true, [undefined, undefined], api[1], undefined, `${hw}:0`]);
      for (remote of [true, false]) await looksTwice();
      assert.equal(tests(), 2);
    });
  }

  test('Remote Desktop has ended while the worker wasn\'t there: its cards are tested once at its next start', NVENC, async (t) => {
    let remote = true;
    const looksTwice = remoteWhen(t, () => remote);
    computer(t, { cards: [nvidia(0)], run: (what) => (what === 'av1_nvenc' ? fails : fine) });
    const tests = testsFromNow(t);
    await detectHardware();
    remote = false;
    await worker(t);
    await until('the test', () => tests() === 2);
    await until('its end', () => !testing);
    await looksTwice();
    assert.deepEqual([tests(), inDoubt('nvenc')], [2, [undefined, undefined]]);
  });

  test('at the worker\'s start nobody has said yet whether Remote Desktop is on: until then no card is tested, neither by itself nor when somebody asks for it', NVENC, async (t) => {
    let remote: boolean | null = true;
    const looksTwice = remoteWhen(t, () => remote);
    const { tried } = computer(t, { cards: [nvidia(0)], run: (what) => (what === 'av1_nvenc' && remote !== false ? fails : fine) });
    const tests = testsFromNow(t);
    await detectHardware();
    remote = null;
    await worker(t);
    await looksTwice();
    assert.equal(tests(), 1);
    // Somebody asks for a test: the processor's part of it needs no answer.
    tried.length = 0;
    const whole = detectHardware();
    await until('the processor', () => tried.includes('libx264'));
    await sleep(1000);
    assert.deepEqual([tried.filter((x) => x.endsWith('on 0')), testing], [[], true]);
    remote = true;
    await whole;
    assert.deepEqual([inDoubt('nvenc'), tests()], [[true, undefined], 2]);
    await looksTwice();
    assert.equal(tests(), 2);
    remote = false;
    await until('the test', () => tests() === 3);
    await until('its end', () => !testing);
    await looksTwice();
    assert.deepEqual([tests(), inDoubt('nvenc')], [3, [undefined, undefined]]);
  });

  test('Remote Desktop is over, and ffmpeg doesn\'t answer just then: the one test comes after a pause', NVENC, async (t) => {
    const [timing, { ffmpeg }] = [{ ...watchTiming }, config];
    t.after(() => {
      Object.assign(watchTiming, timing);
      config.ffmpeg = ffmpeg;
    });
    await worker(t);
    let remote = true;
    const looksTwice = remoteWhen(t, () => remote);
    computer(t, { cards: [nvidia(0)], run: (what) => (what === 'av1_nvenc' && remote ? fails : fine) });
    const tests = testsFromNow(t);
    await detectHardware();
    await looksTwice();
    watchTiming.soonMs = 3000;
    // (Node knows none of its questions.)
    config.ffmpeg = process.execPath;
    remote = false;
    await until('a test without an answer', () => tests() === 2 && !testing);
    const from = performance.now();
    config.ffmpeg = ffmpeg;
    assert.deepEqual(inDoubt('nvenc'), [true, undefined], 'nothing was tested');
    await until('the next one', () => tests() === 3);
    const ms = performance.now() - from;
    assert.ok(ms > 2500, `after ${ms} ms`);
    await until('its end', () => !testing);
    await looksTwice();
    assert.deepEqual([tests(), inDoubt('nvenc')], [3, [undefined, undefined]]);
  });

  test('Remote Desktop comes and goes while the one test runs: what has failed meanwhile is tested once more', NVENC, async (t) => {
    await worker(t);
    let remote = true;
    const looksTwice = remoteWhen(t, () => remote);
    const tests = testsFromNow(t);
    computer(t, { cards: [nvidia(0)], run: (what) => {
      // (So short that the worker's own looks miss it.)
      if (tests() === 2) remote = what === 'av1_nvenc';
      return what === 'av1_nvenc' && remote ? fails : fine;
    } });
    await detectHardware();
    await looksTwice();
    remote = false;
    await until('both tests', () => tests() === 3);
    await until('their end', () => !testing);
    await looksTwice();
    assert.deepEqual([tests(), inDoubt('nvenc')], [3, [undefined, undefined]]);
  });

  for (const [how, ends] of [['can be ended', true], ['can\'t be ended', false]] as const) {
    test(`Remote Desktop is over, and the card hangs in the one test, in a program that ${how}: what was left out of it is no reason for another one at once, but it is tested at the next look`, { skip: lacking('h264_nvenc', 'h264_qsv') }, async (t) => {
      await worker(t);
      let [remote, hangs] = [true, true];
      t.after(() => (hangs = false));
      const looksTwice = remoteWhen(t, () => remote);
      // (Only a card whose maker isn't known is tried in several ways.)
      const card: HwDevice = { kind: 'windows-gpu', path: null, name: 'A graphics card', driver: null, vendor: 'unknown', index: 0, pci: 'PCI\\VEN_0000&DEV_0002\\4&1' };
      computer(t, { platform: 'win32', cards: [card], run: (what) => (!/_(nvenc|qsv)$/.test(what) ? fine : remote ? fails : hangs && what.endsWith('_nvenc') ? late(() => hangs && !ends) : fine) });
      const tests = testsFromNow(t);
      const known = () => [inDoubt('nvenc'), inDoubt('qsv'), tests()];
      await detectHardware();
      assert.deepEqual(known(), [[true, undefined], [true, undefined], 1]);
      await looksTwice();
      remote = false;
      await until('the test', () => tests() === 2);
      await until('its end', () => !testing);
      await looksTwice();
      await until('no other one', () => !testing);
      assert.deepEqual(known(), [[undefined, true], [true, true], 2]);
      hangs = false;
      assert.equal(await detectIfChanged(), true);
      await looksTwice();
      assert.deepEqual(known(), [[undefined, undefined], [undefined, undefined], 3]);
    });
  }

  test('a card of which something failed over Remote Desktop is still recommended after a test of another card', { skip: lacking('h264_qsv', 'av1_qsv', 'h264_nvenc') }, async (t) => {
    t.mock.method(remoteDesktop, 'now', () => true);
    computer(t, { platform: 'win32', cards: [INTEL_770, nvidia(1, 1, true)], run: (what) => (what === 'av1_qsv' || what.endsWith('_nvenc') ? fails : fine) });
    const recommended = [(await detectHardware()).recommendation.id, (await testDevices([deviceKeyOf(nvidia(1, 1, true))!])).recommendation.id];
    assert.deepEqual([recommended, inDoubt('qsv')], [['qsv:0', 'qsv:0'], [true, undefined]]);
  });

  test('nobody says whether Remote Desktop is on: after a while the cards are tested all the same, and one that fails then is tried again once that is known', NVENC, async (t) => {
    const { longestMs } = desktopTiming;
    t.after(() => void (desktopTiming.longestMs = longestMs));
    assert.ok(longestMs >= 30_000 && longestMs <= 90_000, 'as long as an icon can take to say something, and not much longer');
    desktopTiming.longestMs = 1000;
    await worker(t);
    let remote: boolean | null = null;
    const looksTwice = remoteWhen(t, () => remote);
    const { tried } = computer(t, { cards: [nvidia(0)], run: (_, card) => (card !== null && remote !== false ? fails : fine) });
    const tests = testsFromNow(t);
    const from = performance.now();
    await detectHardware();
    assert.ok(performance.now() - from >= 990 && tried.some((x) => x.endsWith('on 0')));
    assert.deepEqual([method('nvenc')!.works, inDoubt('nvenc')], [false, [true, undefined]], 'nobody calls it broken by that');
    await looksTwice();
    assert.equal(tests(), 1);
    remote = false;
    await until('another test', () => tests() === 2);
    await until('its end', () => !testing);
    assert.deepEqual([method('nvenc')!.works, inDoubt('nvenc')], [true, [undefined, undefined]]);
    await looksTwice();
    assert.equal(tests(), 2);
  });

  test('a card that somebody has seen fail at the computer itself is tried again after Remote Desktop, once each time; one that fails there again is broken', NVENC, async (t) => {
    await worker(t);
    let remote = false;
    const looksTwice = remoteWhen(t, () => remote);
    computer(t, { cards: [nvidia(0)], run: (_, card) => (card !== null ? fails : fine) });
    const tests = testsFromNow(t);
    await detectHardware();
    assert.deepEqual([method('nvenc')!.works, method('nvenc')!.incomplete], [false, undefined]);
    remote = true;
    await looksTwice();
    remote = false;
    await until('another test', () => tests() === 2);
    await until('its end', () => !testing);
    await looksTwice();
    assert.deepEqual([tests(), method('nvenc')!.works, method('nvenc')!.incomplete], [2, false, undefined]);
  });

  test('it doesn\'t hang: what else the card can do is tested all the same', { skip: lacking('h264_nvenc', 'h264_qsv') }, async (t) => {
    // (Only one whose maker isn't known is tried in several ways.)
    const card: HwDevice = { kind: 'windows-gpu', path: null, name: 'A graphics card', driver: null, vendor: 'unknown', index: 0, pci: 'PCI\\VEN_0000&DEV_0001\\4&1' };
    const { tried } = computer(t, { platform: 'win32', cards: [card], run: (what) => (what.endsWith('_nvenc') ? full : fine) });
    await detectHardware();
    assert.ok(tried.includes('h264_qsv'), tried.join());
    assert.deepEqual([method('nvenc')!, method('qsv')!].map((m) => [m.works, !!m.incomplete]), [[false, true], [true, false]]);
  });

  test('until its turn comes a card keeps what the last test found, and films their speeds', NVENC, async (t) => {
    const before = computer(t, { cards: [nvidia(0), nvidia(1)], run: (_, card) => (card === 1 ? fails : fine) });
    before.letGo();
    const last = await detectHardware();
    const devices = ['cpu', ...[0, 1].map((n) => deviceKeyOf(nvidia(n))!)];
    for (const key of devices) speedMemory.learn(`local:${key}`, FILM, { faster: true }, 1, 1080);

    // The driver of the second one has been mended.
    const cards = [nvidia(0), { ...nvidia(1), driver: 'another' }];
    const { tried, letGo } = computer(t, { cards, waits: 0, run: () => ({ ...fine, fps: 50 }) });
    const reports: HwDetectReport[] = [];
    t.after(onHardwareTest({ stored: (r) => void reports.push(r) }));
    const whole = detectHardware();
    await until('the first card\'s turn', () => tried.includes('h264_nvenc on 0'));
    assert.deepEqual([method('nvenc', 0), method('nvenc', 1)], last.methods.filter((m) => m.hwAccel === 'nvenc'));
    assert.equal(method('none')!.fps, 50, 'the processor\'s is new');
    const [then, first, done] = [last, ...reports].map((r) => r.methods.find((m) => m.hwAccel === 'none')!);
    assert.ok(then.toneMapping.tried.length);
    assert.deepEqual(first, { ...then, encode: done.encode, fps: 50 }, 'at first only what it encodes');
    assert.deepEqual([stored()!.ranAt, stored()!.durationMs, stored()!.incomplete], [last.ranAt, last.durationMs, true]);
    assert.deepEqual(stored()!.devices, last.devices, 'if it is broken off here, the next look still sees the other driver');
    assert.deepEqual(devices.map(speeds), [true, true, true]);
    letGo();
    const now = await whole;
    assert.deepEqual([now.methods.filter((m) => m.hwAccel === 'nvenc').map((m) => m.fps), now.incomplete, now.devices], [[50, 50], undefined, cards]);
    assert.notEqual(now.ranAt, last.ranAt);
    assert.deepEqual(devices.map(speeds), [false, false, false]);
  });

  test('a card that waits for its turn has its number, also when it has another one than at the last test', NVENC, async (t) => {
    // Windows counts all cards, NVIDIA only its own.
    const intel: HwDevice = { kind: 'windows-gpu', path: null, name: 'Intel(R) UHD Graphics 770', driver: null, vendor: 'intel', index: 0, pci: 'PCI\\VEN_8086&DEV_4680\\3&11' };
    const card = (n: number, index: number) => nvidia(n, index, true);
    const first = computer(t, { platform: 'win32', cards: [intel, card(0, 1)], waits: 0 });
    const alone = detectHardware();
    await until('its turn', () => first.tried.includes('h264_nvenc on 0'));
    const numbers = (n = 0) => (({ id, gpuIndex, cudaIndex }) => [id, gpuIndex, cudaIndex])(method('nvenc', n)!);
    assert.deepEqual([untested(method('nvenc')!), numbers()], [true, ['nvenc:1', 1, 0]]);
    assert.deepEqual(withCudaIndex(['-init_hw_device', 'cuda=cu:1'], stored()), ['-init_hw_device', 'cuda=cu:0'], 'a worker finds it in there');
    first.letGo();
    await alone;

    // Another NVIDIA card has been put in before it.
    const second = computer(t, { platform: 'win32', cards: [intel, card(1, 1), card(0, 2)], waits: 0 });
    const both = detectHardware();
    await until('the new one\'s turn', () => second.tried.includes('h264_nvenc on 0'));
    assert.deepEqual([untested(method('nvenc', 0)!), numbers(0)], [true, ['nvenc:1', 1, 0]]);
    assert.deepEqual([method('nvenc', 1)!.works, method('nvenc', 1)!.deviceName, numbers(1)], [true, card(0, 2).name, ['nvenc:2', 2, 1]]);
    second.letGo();
    await both;
  });

  test('nothing is switched on from half a test', NVENC, async (t) => {
    const chosen = () => getSettings().transcoding.hwAccel;
    // The first test ever, and one after a test in which nothing worked: there every card has a result all the time.
    for (const last of ['none', 'nothing worked']) {
      if (last !== 'none') {
        computer(t, { cards: [nvidia(0), nvidia(1)], run: (_, card) => (card === null ? fine : fails) });
        assert.equal((await detectHardware()).recommendation.hwAccel, 'none');
      }
      const { tried, letGo } = computer(t, { cards: [nvidia(0), nvidia(1)], waits: 1 });
      const whole = detectHardware();
      await until('the second card\'s turn', () => tried.includes('h264_nvenc on 1'));
      assert.deepEqual([method('nvenc')!.works, chosen()], [true, 'none'], last);
      // As when Vibe has been stopped here and starts again.
      initHardwareDetection();
      assert.equal(chosen(), 'none', last);
      letGo();
      await whole;
      assert.equal(chosen(), 'nvenc', last);
      asNew();
    }
  });

  test('Quick Sync on Windows that hangs over D3D11 isn\'t tried again, neither in low-power mode nor over DXVA2. One that fails there is, also over Remote Desktop', { skip: lacking('h264_qsv') }, async (t) => {
    const intel: HwDevice = { kind: 'windows-gpu', path: null, name: 'Intel(R) HD Graphics 630', driver: null, vendor: 'intel', index: 0, pci: 'PCI\\VEN_8086&DEV_5912\\3&11' };
    const over = (args: string[]) => (args.join(' ').includes('dxva2') ? 'DXVA2' : 'D3D11');
    let isRemote = () => false;
    // (Once for all: of several on top of each other one would stay behind.)
    t.mock.method(remoteDesktop, 'now', () => isRemote());
    /** `remote`: whether Remote Desktop is on during a test over this one. */
    const tested = async (d3d11: RunResult, dxva2: RunResult, remote = (_: string) => false) => {
      const runs: string[] = [];
      isRemote = () => remote(runs.at(-1) ?? '');
      computer(t, { platform: 'win32', cards: [intel], run: (what, _, args) => {
        if (what !== 'h264_qsv') return fine;
        runs.push(`${over(args)}${args.includes('-low_power') ? ', low power' : ''}`);
        return over(args) === 'D3D11' ? d3d11 : dxva2;
      } });
      await detectHardware();
      const { works, error, incomplete, timedOutAt, failedOverRemote } = method('qsv')!;
      return [runs.slice(0, 3), works, error, incomplete, !!timedOutAt, !!failedOverRemote];
    };
    assert.deepEqual(await tested(late(), fine), [['D3D11'], false, 'Timed out after 20s', true, true, false]);
    // When it fails there at once, it is. If it hangs here, that isn't a complete answer either.
    const all = ['D3D11', 'D3D11, low power', 'DXVA2'];
    assert.deepEqual(await tested(fails, fine), [all, true, null, undefined, false, false]);
    assert.deepEqual(await tested(fails, late()), [all, false, fails.error, true, true, false]);
    // Over Remote Desktop too: what works there works. What fails there hasn't hung, and it is noted, whichever of the two it was.
    const during = { both: () => true, 'the first': (run: string) => run.startsWith('D3D11'), 'the second': (run: string) => run.startsWith('DXVA2') };
    for (const [which, remote] of Object.entries(during)) {
      assert.deepEqual(await tested(fails, fine, remote), [all, true, null, undefined, false, which !== 'the second'], `${which}, and DXVA2 works`);
      assert.equal(stored()!.recommendation.id, 'qsv:0');
      assert.deepEqual(await tested(fails, fails, remote), [all, false, fails.error, undefined, false, true], which);
    }
    assert.deepEqual(await tested(late(), fine, () => true), [['D3D11'], false, 'Timed out after 20s', true, true, true]);
  });
}

if (process.platform === 'linux') {
  /**
   * A hardware detection on a computer with two NVIDIA cards, on which `run` stands for the converter: it gets the card's number
   * and the encoder. Gives what was tried on each card, and what the report says about the two. With `processor`, which stands
   * for the converter in the processor's own tests, the same for the processor.
   */
  const detected = async (run: (card: number, encoder: string) => RunResult, processor?: (what: string) => RunResult) => {
    const tried: string[][] = [[], []];
    const own: string[] = [];
    hardwareTest.cards = async () => [nvidia(0), nvidia(1)];
    hardwareTest.run = async (args) => {
      const card = args.join(' ').match(/cuda=cu:(\d)/)?.[1];
      if (!card) {
        // (Without `processor` neither test clips nor the processor: that is about the cards.)
        if (!processor) return { ok: false, error: 'not here', fps: null, timedOut: false };
        const clip = args.at(-1)!;
        if (clip.endsWith('.mp4')) {
          fs.writeFileSync(clip, '');
          return fine;
        }
        const what = args.join(' ').match(/libplacebo|tonemap/)?.[0] ?? args[args.indexOf('-c:v') + 1];
        own.push(what);
        return processor(what);
      }
      const encoder = args[args.indexOf('-c:v') + 1];
      tried[Number(card)].push(encoder);
      return run(Number(card), encoder);
    };
    try {
      const report = await detectHardware();
      const by = (hw: string) => report.methods.filter((m) => m.hwAccel === hw);
      return { tried, cards: by('nvenc'), own, processor: by('none')[0], report };
    } finally {
      Object.assign(hardwareTest, usual);
    }
  };
  test('while a card\'s last program is still there, no new test starts on that card', NVENC, async () => {
    let there = true;
    const hangs = (card: number) => (card === 0 ? late(() => there) : fine);
    const first = await detected(hangs);
    assert.deepEqual([first.tried[0], first.cards.map((m) => m.error)], [['h264_nvenc'], ['Timed out after 20s', null]]);

    const second = await detected(hangs);
    assert.deepEqual([second.tried[0], second.cards.map((m) => m.error)], [[], ['Timed out after 20s', null]]);
    assert.deepEqual(second.tried[1], first.tried[1], 'the other card is tested as ever');

    there = false;
    const third = await detected(() => fine);
    assert.deepEqual([third.tried[0], third.cards.map((m) => m.works)], [first.tried[1], [true, true]]);
  });

  // An Intel card has two methods: VA-API and Quick Sync.
  const INTEL = { skip: lacking('h264_vaapi', 'hevc_vaapi', 'h264_qsv', 'hevc_qsv') };
  const intel = (n: number): HwDevice => ({ kind: 'dri', path: `/dev/dri/renderD12${8 + n}`, name: 'Intel iHD driver', driver: 'i915', vendor: 'intel', index: null, pci: `0000:0${n}:02.0` });
  /** Tests two of them, on which `run` stands for the converter: it gets the card's number and the encoder. Gives what was tried. */
  const intels = async (t: TestContext, run: (card: number, encoder: string) => RunResult) => {
    const tried: string[] = [];
    computer(t, { cards: [intel(0), intel(1)], run: (what, _, args) => {
      const card = args.join(' ').match(/renderD12(\d)/)?.[1];
      if (!card || !/_(vaapi|qsv)$/.test(what)) return fine;
      tried.push(`${what} on ${Number(card) - 8}`);
      return run(Number(card) - 8, what);
    } });
    await detectHardware();
    return tried;
  };
  /** Each method once, in the order in which they were tested. */
  const order = (tried: string[]) => [...new Set(tried.map((x) => x.replace(/^\w+_/, '')))];

  test('an Intel card is tested whole, for VA-API and for Quick Sync, before the next one', INTEL, async (t) => {
    assert.deepEqual(order(await intels(t, () => fine)), ['vaapi on 0', 'qsv on 0', 'vaapi on 1', 'qsv on 1']);
    const listed = stored()!.methods.filter((m) => m.device).map((m) => m.id);
    assert.deepEqual(listed, ['vaapi:/dev/dri/renderD128', 'vaapi:/dev/dri/renderD129', 'qsv:/dev/dri/renderD128', 'qsv:/dev/dri/renderD129'], 'the report keeps its order');
  });

  test('it costs one time limit as well when it hangs: then it isn\'t tested for Quick Sync, and the next card is tested', INTEL, async (t) => {
    const tried = await intels(t, (card) => (card === 0 ? late() : fine));
    assert.deepEqual(tried.filter((x) => x.endsWith('on 0')), ['h264_vaapi on 0']);
    assert.deepEqual(order(tried), ['vaapi on 0', 'vaapi on 1', 'qsv on 1']);
    assert.deepEqual([0, 1].map((n) => [method('vaapi', n)!, method('qsv', n)!].map((m) => [m.works, m.error, !!m.incomplete])),
      [[[false, 'Timed out after 20s', true], [false, 'not tested', true]], [[true, null, false], [true, null, false]]]);
    assert.ok(untested(method('qsv')!), 'neither a yes nor a no');
    assert.deepEqual([stored()!.incomplete, stored()!.part], [true, undefined], 'the test is over all the same');
  });

  test('when it hangs later on, what the last test found for Quick Sync still holds, and isn\'t complete', INTEL, async (t) => {
    await intels(t, () => fine);
    const before = [method('qsv', 0)!, method('qsv', 1)!];
    const tried = await intels(t, (card, encoder) => (card === 0 && encoder === 'hevc_vaapi' ? late() : { ...fine, fps: 50 }));
    assert.deepEqual(tried.filter((x) => x.endsWith('on 0')), ['h264_vaapi on 0', 'hevc_vaapi on 0']);
    assert.deepEqual([method('vaapi')!.works, method('vaapi')!.fps, method('vaapi')!.incomplete], [true, 50, true]);
    assert.deepEqual(method('qsv', 0), { ...before[0], recommended: false, incomplete: true });
    assert.deepEqual([before[1].fps, method('qsv', 1)!.fps], [100, 50]);
    // The next test has a result for both, and the one after that is as the first.
    assert.deepEqual(order(await intels(t, () => fine)), ['qsv on 0', 'vaapi on 0', 'vaapi on 1', 'qsv on 1']);
    assert.deepEqual([method('vaapi')!.incomplete, method('qsv')!.incomplete, stored()!.incomplete], [undefined, undefined, undefined]);
    assert.deepEqual(order(await intels(t, () => fine)), ['vaapi on 0', 'qsv on 0', 'vaapi on 1', 'qsv on 1']);
  });

  /** The tests of the first card, in their order. */
  const onFirst = (tried: string[]) => order(tried).filter((x) => x.endsWith('on 0'));

  test('the method at which a card hung last time comes last on it: one that always hangs over VA-API is tested for Quick Sync at the next look', INTEL, async (t) => {
    const hangs = (...encoders: string[]) => (card: number, encoder: string) => (card === 0 && encoders.includes(encoder) ? late() : fine);
    const results = () => [method('vaapi')!, method('qsv')!].map((m) => [m.works, !!m.incomplete]);
    assert.deepEqual(onFirst(await intels(t, hangs('h264_vaapi'))), ['vaapi on 0']);
    assert.deepEqual(results(), [[false, true], [false, true]]);
    const ids = () => stored()!.methods.map((m) => m.id);
    const listed = ids();
    for (const look of ['the next look', 'the one after that']) {
      const tried = await intels(t, hangs('h264_vaapi'));
      assert.deepEqual(order(tried), ['qsv on 0', 'vaapi on 0', 'vaapi on 1', 'qsv on 1'], look);
      assert.equal(tried.filter((x) => x === 'h264_vaapi on 0').length, 1, 'and still costs one time limit');
      assert.deepEqual(results(), [[false, true], [true, false]], look);
      assert.deepEqual([ids(), stored()!.recommendation.id], [listed, 'qsv:/dev/dri/renderD128'], look);
    }
    // When it hangs at both, they take turns.
    const both = hangs('h264_vaapi', 'hevc_qsv');
    assert.deepEqual([onFirst(await intels(t, both)), onFirst(await intels(t, both)), onFirst(await intels(t, both))], [['qsv on 0'], ['vaapi on 0'], ['qsv on 0']]);
  });

  test('while the program at which it hung is still there, nothing is tested on the card, and what is known of its other method still holds', INTEL, async (t) => {
    let there = true;
    t.after(() => void (there = false));
    await intels(t, () => fine);
    const before = method('qsv')!;
    const hangs = (card: number, encoder: string) => (card === 0 && encoder === 'h264_vaapi' ? late(() => there) : fine);
    assert.deepEqual(onFirst(await intels(t, hangs)), ['vaapi on 0']);
    assert.deepEqual(onFirst(await intels(t, hangs)), []);
    assert.deepEqual([method('vaapi')!.error, method('qsv')], ['Timed out after 20s', { ...before, recommended: false, incomplete: true }]);
    assert.equal(stored()!.recommendation.device, '/dev/dri/renderD129');
    there = false;
    assert.deepEqual(onFirst(await intels(t, hangs)), ['qsv on 0', 'vaapi on 0']);
  });

  test('a card that hangs isn\'t recommended for what this test hasn\'t tried on it', INTEL, async (t) => {
    const amd: HwDevice = { ...intel(1), name: 'Mesa Gallium driver for AMD Radeon RX 6600', driver: 'amdgpu', vendor: 'amd' };
    const cards = [intel(0), amd];
    // The first test ever is broken off when the Intel card is done.
    computer(t, { cards });
    const reports: HwDetectReport[] = [];
    const stop = onHardwareTest({ stored: (r) => void reports.push(r) });
    await detectHardware();
    stop();
    asNew();
    setDetectReport(reports.at(-2)!);
    assert.deepEqual([method('vaapi')!.works, method('qsv')!.works, untested(method('vaapi', 1)!)], [true, true, true]);
    const before = method('qsv')!;

    computer(t, { cards, run: (what, _, args) => (what === 'h264_vaapi' && args.join(' ').includes('renderD128') ? late() : fine) });
    const { recommendation } = await detectHardware();
    assert.deepEqual([recommendation.id, method('vaapi', 1)!.recommended], ['vaapi:/dev/dri/renderD129', true]);
    const { hwAccel, vaapiDevice } = getSettings().transcoding;
    assert.deepEqual([hwAccel, vaapiDevice], ['vaapi', '/dev/dri/renderD129'], 'and that is what is switched on');
    assert.deepEqual(method('qsv'), { ...before, recommended: false, incomplete: true }, 'what is known of it still holds');
  });

  test('nor by a test of another card after that', INTEL, async (t) => {
    const [first, second] = [0, 1].map((n) => deviceKeyOf(intel(n))!);
    const works = (card: number) => (card === 0 ? fine : fails);
    await intels(t, works);
    await intels(t, (card, encoder) => (encoder === 'h264_vaapi' && card === 0 ? late() : works(card)));
    assert.deepEqual([method('qsv')!.works, method('qsv')!.incomplete, stored()!.recommendation.id], [true, true, 'none:default']);
    assert.equal((await testDevices([second])).recommendation.id, 'none:default');
    // It is when it has been tested itself. (Now it doesn't hang.)
    computer(t, { cards: [intel(0), intel(1)] });
    assert.equal((await testDevices([first])).recommendation.id, 'qsv:/dev/dri/renderD128');
  });

  test('a program that has just been ended and takes a moment to go doesn\'t keep its card from the next test', INTEL, async (t) => {
    // It is gone a second after it was given up.
    let ended = 0;
    computer(t, { cards: [intel(0)], run: (what) => (what === 'h264_vaapi' ? ((ended = Date.now()), late(() => Date.now() - ended < 1000)) : fine) });
    await detectHardware();
    assert.equal(method('vaapi')!.error, 'Timed out after 20s');
    const { tried } = computer(t, { cards: [intel(0)] });
    await detectHardware();
    assert.ok(tried.includes('h264_vaapi'));
    assert.deepEqual([method('vaapi')!.works, method('qsv')!.works], [true, true]);
  });

  test('one that stays is waited for only once, and the log says once on which card it is', NVENC, async (t) => {
    let [looks, there] = [0, true];
    t.after(() => void (there = false));
    const cards = [{ ...nvidia(0), name: 'NVIDIA Stuck' }, nvidia(1)];
    const said = () => recentLogLines(2000).filter((l) => l.includes('[WARN] hwdetect: ') && l.includes('NVIDIA Stuck'));
    const hangs = () => computer(t, { cards, run: (_, card) => (card === 0 ? late(() => there && !!++looks) : fine) });
    hangs();
    await detectHardware();
    assert.deepEqual(said(), [], 'every test of this one was run');
    // (The next one waits for what is left of the 2 s in which it may go.)
    for (const look of ['the next test', 'the one after that']) {
      looks = 0;
      const { tried } = hangs();
      await detectHardware();
      assert.deepEqual([tried.filter((x) => x.endsWith('on 0')), said().length], [[], 1], look);
    }
    assert.ok(looks < 10, `looked for it ${looks} times`);
    assert.match(said()[0], /can't be ended.*[Rr]estarting the computer helps/);
  });

  // One of the processor's tests runs on a graphics card: tone mapping with libplacebo, on the card that Vulkan picks.
  const lacks = [...['libplacebo', 'zscale', 'tonemap'].filter((f) => !hasFilter(f)), ...['libx264', 'libx265'].filter((e) => !hasEncoder(e))][0];
  const skip = !!lacks && `no ${lacks}`;

  test('a program that is stuck on a graphics card doesn\'t count against the processor', { skip }, async () => {
    let there = true;
    const hangs = (what: string) => (what === 'libplacebo' ? late(() => there) : fine);
    const first = await detected(() => fine, hangs);
    assert.deepEqual(first.own, ['libx264', 'libplacebo', 'tonemap'], 'its own tone mapping is tried as well');
    assert.deepEqual([first.processor.toneMapping.path, pickToneMap('none', 'linux', false)], ['software', 'software']);

    const second = await detected(() => fine, hangs);
    assert.deepEqual(second.own, ['libx264', 'tonemap'], 'tested again, only no other program joins the one that is stuck');
    assert.deepEqual(second.processor.toneMapping.tried.map((t) => [t.path, t.error]), [['libplacebo', 'Timed out after 20s'], ['software', null]]);
    assert.deepEqual([second.processor.works, workerEncoderWorks('none', 'h264', second.processor, second.report)], [true, true]);

    there = false;
    const third = await detected(() => fine, () => fine);
    assert.deepEqual([third.own, third.processor.toneMapping.path], [['libx264', 'libplacebo'], 'libplacebo']);
  });

  test('while any card\'s last program is still there, the processor\'s tests start none on a card either', { skip: skip || NVENC.skip }, async () => {
    let there = true;
    const hangs = (card: number) => (card === 1 ? late(() => there) : fine);
    await detected(hangs, () => fine);
    const { own, processor } = await detected(hangs, () => fine);
    assert.deepEqual([own, processor.works, processor.toneMapping.path], [['libx264', 'tonemap'], true, 'software']);

    there = false;
    assert.deepEqual((await detected(() => fine, () => fine)).own, ['libx264', 'libplacebo']);
  });
}

/* -------------------------------- how fast ------------------------------- */

const FIGURE_AT = '2026-12-28T05:00:00.000Z';
const figure = (times: number, others = 0): SpeedFigure => ({ times, at: FIGURE_AT, others });
/** What a hardware test has found out about a device: everything works. */
const found = (hwAccel: HwMethodResult['hwAccel'], more: Partial<HwMethodResult> = {}): HwMethodResult => {
  const works = { works: true, error: null, fps: 100 };
  return {
    id: `${hwAccel}:${more.gpuIndex ?? 'default'}`, hwAccel, label: hwAccel, device: null, gpuIndex: null, deviceName: null, available: true, works: true, error: null,
    encode: { h264: { ...works, encoder: `h264_${hwAccel}` }, hevc: { ...works, encoder: null }, av1: { ...works, encoder: null } }, decode: works, tenBit: works,
    toneMapping: { path: null, tried: [] }, fps: 100, recommended: false, notes: [], ...more,
  };
};
const foundProcessor = (more: Partial<HwMethodResult> = {}) => found('none', { deviceKey: 'cpu', decode: null, tenBit: null, toneMapping: { path: 'software', tried: [] }, ...more });
/** NVIDIA's n-th card, which also maps the tones. */
const foundCard = (n: number, more: Partial<HwMethodResult> = {}) => found('nvenc', { gpuIndex: n, deviceKey: `pci:0000:0${n}:00.0`, deviceName: `RTX 306${n}`, toneMapping: { path: 'cuda', tried: [] }, ...more });
const reportOf = (...methods: HwMethodResult[]): HwDetectReport => ({
  ranAt: '2026-12-27T05:00:00.000Z', durationMs: 1000, platform: process.platform, arch: process.arch, ffmpeg: { path: 'ffmpeg', version: '8', hwaccels: [], encoders: [], filters: [] }, devices: [], methods,
  recommendation: { id: 'none:default', hwAccel: 'none', device: null, gpuIndex: null, reason: '' },
});

type SpeedRun = Awaited<ReturnType<typeof hardwareTest.speed>>;
/** This computer's converter, with a command that it refuses: what it really says of that. */
const refusedRun = () => usual.speed(['-f', 'lavfi', '-i', 'testsrc2=size=64x64:rate=24', '-pix_fmt', 'yuv444p', '-c:v', 'libx264', '-profile:v', 'baseline', '-f', 'null', '-']);
const [usualSpeeds, usualTimes, usualMemory] = [{ ...speedWatch }, { ...cpuTimes }, { ...freeMemory }];
/** This computer's clock, also where a test puts that of the server forward. */
const clock = performance.now.bind(performance);
/**
 * Other programs use this part of the processor from now on, whatever else is at work on this computer. `forMs`: and have done so for that long already. (It has so
 * many threads that what this program itself uses is next to nothing.)
 */
function othersUse(share: number, forMs = 0) {
  const [threads, since, before] = [1000, clock() - forMs, cpuTimes.busy()];
  Object.assign(cpuTimes, { threads: () => threads, busy: () => before + (clock() - since) * share * threads });
}
/**
 * Until the end of the test the speed of this computer's devices is measured, and looked at every 10 ms. `run` stands for the
 * converter: it hears what is tested ("processor", "on 0", "4K on 0") and the command. Without it each has a figure of 2. `others`: what other
 * programs use of the processor (othersUse); without it that is nothing. Gives what has been tried, in order, and when.
 */
function measuring(t: TestContext, o: { run?: (what: string, args: string[]) => Partial<SpeedRun> | void | Promise<Partial<SpeedRun> | void>; idle?: () => boolean; wanted?: () => boolean; below?: boolean; watch?: Partial<typeof speedWatch>; others?: number } = {}) {
  const tried: string[] = [];
  const times: number[] = [];
  Object.assign(speedWatch, { lookMs: 10, ...o.watch });
  othersUse(o.others ?? 0);
  // (Whatever this computer has: as on macOS, where nobody knows how much is free. Then all is measured.)
  freeMemory.bytes = () => null;
  hardwareTest.picture = async (kind) => `list of ${kind}`;
  hardwareTest.speed = async (args) => {
    const card = args.join(' ').match(/cuda=cu:(\d)/)?.[1];
    const what = `${args.includes('list of hdr4k') ? '4K ' : ''}${card === undefined ? 'processor' : `on ${card}`}`;
    tried.push(what);
    times.push(performance.now());
    return { figure: figure(2), ended: 'ok', stderr: '', maxMb: 100, ...(await o.run?.(what, args)) };
  };
  const end = measureSpeeds({ idle: o.idle ?? (() => true), wanted: o.wanted ?? (() => true), below: o.below ?? false });
  t.after(async () => {
    end();
    await until('the last speed test', () => !speedTestRunning());
    Object.assign(hardwareTest, usual);
    Object.assign(speedWatch, usualSpeeds);
    Object.assign(cpuTimes, usualTimes);
    Object.assign(freeMemory, usualMemory);
    asNew();
  });
  return { tried, times, end };
}
/** The figures that the stored report has: Full HD, and 4K HDR where that was tested. */
const figuresOf = (m: HwMethodResult | undefined) => (m?.speed && Object.fromEntries(Object.entries(m.speed).map(([kind, f]) => [kind, f && f.times])));
/** Nothing more is tested: so many looks have come to nothing. */
const LOOKS_MS = 200;
const speedLines = () => recentLogLines(2000).filter((l) => / hwdetect: The speed of /.test(l));

test('the processor is measured first, then each card, with 4K HDR where it can map the tones; each figure is stored at once, and nobody hears of a hardware test', async (t) => {
  const { methods, ...rest } = reportOf(foundCard(0), foundCard(1, { toneMapping: { path: null, tried: [] } }), foundCard(2, { works: false }), foundProcessor());
  setDetectReport({ ...rest, methods, incomplete: true, part: true });
  const heard: unknown[] = [];
  t.after(onHardwareTest({ running: (on) => void heard.push(on), stored: (r) => {
    assert.equal(stored(), r);
    heard.push(r.methods.map(figuresOf));
  } }));
  const speeds: Record<string, number> = { processor: 2.4, 'on 0': 14, '4K on 0': 5, 'on 1': 12 };
  const { tried } = measuring(t, { run: (what) => {
    assert.equal(speedTestRunning(), true);
    return { figure: figure(speeds[what]) };
  } });
  assert.equal(speedTestRunning(), false);
  await until('all four', () => heard.length === 4);
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, ['processor', 'on 0', '4K on 0', 'on 1']);
  assert.deepEqual(heard, [
    [undefined, undefined, undefined, { fullHd: 2.4 }], [{ fullHd: 14 }, undefined, undefined, { fullHd: 2.4 }],
    [{ fullHd: 14, hdr4k: 5 }, undefined, undefined, { fullHd: 2.4 }], [{ fullHd: 14, hdr4k: 5 }, { fullHd: 12 }, undefined, { fullHd: 2.4 }],
  ]);
  // Everything else in the report is as it was, its notes too.
  const now = stored()!;
  assert.deepEqual({ ...now, methods: now.methods.map(({ speed: _speed, ...m }) => m) }, { ...rest, methods, incomplete: true, part: true });
  assert.deepEqual([now.methods[3].speed, speedTestRunning()], [{ fullHd: figure(2.4) }, false]);
});

test('the command of a speed test is that of a film: Full HD on the processor and on a card, 4K HDR on a card', async (t) => {
  t.after(() => void updateSettings({ transcoding }));
  updateSettings({ transcoding: { ...transcoding, threads: 3, preset: 'medium' } });
  const film = (kbps: number) => ['-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${2 * kbps}k`, '-force_key_frames', 'expr:gte(t,n_forced*4)', '-sc_threshold', '0', '-g', '96', '-keyint_min', '96', '-f', 'null', '-'];
  const reads = (kind: string) => ['-f', 'concat', '-i', `list of ${kind}`, '-an', '-vf'];
  const onCard = ['-init_hw_device', 'cuda=cu:0', '-filter_hw_device', 'cu'];
  const decodes = ['-hwaccel', 'cuda', '-hwaccel_device', 'cu'];
  const encodes = ['-c:v', 'h264_nvenc', '-preset', 'p4', '-forced-idr', '1'];
  const x264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', '4.1'];
  const kept = 'format=nv12|p010le|cuda,hwupload';
  const commands = async (o: { below: boolean; card?: Partial<HwMethodResult> }) => {
    // (The number that NVIDIA gives it is another one than its place.)
    setDetectReport(reportOf(foundCard(1, { cudaIndex: 0, ...o.card }), foundProcessor()));
    const said: string[][] = [];
    const { end } = measuring(t, { below: o.below, run: (_, args) => void said.push(args) });
    await until('its three tests', () => said.length === 3);
    end();
    await until('the last of them', () => !speedTestRunning());
    return said;
  };
  // This server, whose processor has a limit.
  assert.deepEqual(await commands({ below: false }), [
    [...reads('fullHd'), 'format=yuv420p', ...x264, '-threads', '3', ...film(8000)],
    [...onCard, ...decodes, '-hwaccel_output_format', 'cuda', ...reads('fullHd'), `${kept},scale_cuda=format=nv12`, ...encodes, ...film(8000)],
    [...onCard, ...decodes, '-hwaccel_output_format', 'cuda', ...reads('hdr4k'), `${kept},tonemap_cuda=format=nv12:p=bt709:t=bt709:m=bt709:tonemap=bt2390,scale_cuda=format=nv12`, ...encodes, ...film(20_000)],
  ]);
  // A worker, whose card doesn't decode 10 bit: the processor does that, and maps the tones.
  const tenBit = { works: false, error: 'No', fps: null };
  const [own, card, hdr] = await commands({ below: true, card: { tenBit } });
  assert.deepEqual(own, [...reads('fullHd'), 'format=yuv420p', ...x264, ...film(8000)]);
  assert.ok(card.includes('-hwaccel'));
  assert.deepEqual([hdr.includes('-hwaccel'), /tonemap=/.test(hdr.join(' ')), /tonemap_cuda/.test(hdr.join(' ')), hdr.slice(-film(1).length)], [false, true, false, film(20_000)]);
  const [, full, hdrToo] = await commands({ below: true, card: { decode: tenBit } });
  assert.deepEqual([full.includes('-hwaccel'), hdrToo.includes('-hwaccel')], [false, true]);
});

test('a card that only works with its low-power encoder is measured with that', async (t) => {
  const works = { works: true, error: null, fps: 100, encoder: 'h264_vaapi' };
  setDetectReport(reportOf(found('vaapi', { device: '/dev/dri/renderD129', deviceKey: 'pci:0000:00:02.0', encode: { h264: { ...works, lowPower: true } as typeof works, hevc: works, av1: works } })));
  const said: string[] = [];
  measuring(t, { run: (_, args) => void said.push(args.join(' ')) });
  await until('its test', () => said.length === 1);
  assert.match(said[0], /vaapi=va:\/dev\/dri\/renderD129 .* -c:v h264_vaapi -low_power 1 /);
});

test('a speed test waits until no film is converted here, and one that a film has ended says nothing: again when it is over', async (t) => {
  setDetectReport(reportOf(foundCard(0), foundProcessor({ speed: { fullHd: figure(2.4) } })));
  let film = true;
  /** How the test ends when a film begins. (One whose program can't be ended at once doesn't say that it had to give way.) */
  let ends: SpeedRun['ended'] | null = 'stopped';
  const { tried } = measuring(t, { idle: () => !film, run: () => {
    if (!ends) return;
    film = true;
    return { figure: null, ended: ends, stderr: 'It was at work' };
  } });
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, [], 'while a film runs');
  for (ends of ['stopped', 'stillThere'] as const) {
    tried.length = 0;
    film = false;
    await until('its test', () => tried.length > 0);
    await sleep(LOOKS_MS);
    assert.deepEqual([tried, method('nvenc')!.speed], [['on 0'], undefined], ends);
  }
  tried.length = 0;
  film = false;
  ends = null;
  await until('both figures', () => method('nvenc')?.speed?.hdr4k !== undefined);
  assert.deepEqual([tried, figuresOf(method('nvenc')), speedLines()], [['on 0', '4K on 0'], { fullHd: 2, hdr4k: 2 }, []]);
});

test('the setting for the threads has changed: this server\'s processor is measured anew with the new number, also on a busy computer and after a restart, and its old figure is no better one. The encoder\'s preset changes nothing, nor do the threads at a worker', async (t) => {
  t.after(() => void updateSettings({ transcoding }));
  const set = (o: Partial<typeof transcoding>) => updateSettings({ transcoding: { ...transcoding, ...o } });
  setDetectReport(reportOf(foundCard(0, { speed: { fullHd: figure(14), hdr4k: figure(5) } }), foundProcessor({ speed: { fullHd: figure(4.8) } })));
  const threads: string[] = [];
  const run = (what: string, args: string[]) => {
    threads.push(args.includes('-threads') ? args[args.indexOf('-threads') + 1] : 'all');
    return { figure: figure(what === 'processor' ? 1.5 : 14, 0.3) };
  };
  const watch = { soonMs: 60_000, hourMs: 60_000 };
  const { tried, end } = measuring(t, { others: 0.3, run, watch });
  const fullHd = () => method('none')!.speed!.fullHd;
  set({ preset: 'medium' });
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, fullHd()], [[], figure(4.8)]);
  set({ threads: 2 });
  await until('its test', () => tried.length === 1 && !speedTestRunning());
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, threads, fullHd()], [['processor'], ['2'], { ...figure(1.5, 0.3), threads: 2 }]);
  // (All of them again: a figure from before the setting was there counts for that.)
  set({ threads: 0 });
  await until('the next one', () => tried.length === 2 && !speedTestRunning());
  assert.deepEqual([threads.at(-1), fullHd()], ['all', figure(1.5, 0.3)]);
  end();

  // While the server is started again.
  set({ threads: 4 });
  const next = measuring(t, { run });
  await until('its test', () => next.tried.length === 1 && !speedTestRunning());
  assert.deepEqual([next.tried, fullHd()!.threads], [['processor'], 4]);
  next.end();
  // A worker uses all that its processor has.
  setDetectReport(reportOf(foundProcessor({ speed: { fullHd: figure(4.8) } })));
  const worker = measuring(t, { below: true, run });
  await sleep(LOOKS_MS);
  assert.deepEqual(worker.tried, []);
  worker.end();

  // (Nothing of these is left for the next tests.)
  set({});
  const last = measuring(t);
  measureAgain();
  await until('the last test', () => last.tried.length === 1 && !speedTestRunning());
});

test('that setting changes while the processor is tested: what comes out of that test doesn\'t count, and another one follows', async (t) => {
  t.after(() => void updateSettings({ transcoding }));
  setDetectReport(reportOf(foundProcessor()));
  const { tried } = measuring(t, { run: async () => {
    if (tried.length > 1) return { figure: figure(1.5) };
    updateSettings({ transcoding: { ...transcoding, threads: 2 } });
    return { figure: figure(4.8) };
  } });
  const heard: unknown[] = [];
  t.after(onHardwareTest({ stored: () => void heard.push(method('none')!.speed!.fullHd) }));
  await until('its figure', () => heard.length > 0);
  await sleep(LOOKS_MS);
  assert.deepEqual([heard, tried.length], [[{ ...figure(1.5), threads: 2 }], 2]);
});

/** Looks so far apart that none comes during a test. */
const SELDOM = { lookMs: 60_000 };

test('somebody waits for the figures: the tests begin at once instead of at the next look, once each, however often that is asked for', async (t) => {
  setDetectReport(reportOf(foundCard(0), foundProcessor()));
  const { tried, end } = measuring(t, { watch: SELDOM });
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, [], 'by themselves they wait for the look, as ever');
  lookAtSpeeds();
  lookAtSpeeds();
  await until('all three', () => figuresOf(method('nvenc'))?.hdr4k === 2);
  lookAtSpeeds();
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, ['processor', 'on 0', '4K on 0']);
  // Once nobody measures any more there is nothing to look at.
  end();
  setDetectReport(reportOf(foundProcessor()));
  lookAtSpeeds();
  await sleep(LOOKS_MS);
  assert.equal(tried.length, 3);
});

test('somebody waits for the figures: a device whose test has failed is tested again, also when that is asked for while another one is tested', async (t) => {
  setDetectReport(reportOf(foundCard(0, { toneMapping: { path: null, tried: [] } }), foundProcessor()));
  const { tried } = measuring(t, { watch: SELDOM, run: (what) => {
    if (what === 'on 0') lookAtSpeeds();
    return tried.length === 1 ? { figure: null, ended: 'failed' } : undefined;
  } });
  lookAtSpeeds();
  await until('the processor\'s figure', () => !!method('none')!.speed?.fullHd);
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, figuresOf(method('nvenc'))], [['processor', 'on 0', 'processor'], { fullHd: 2 }]);
});

test('somebody waits for the figures while a film is converted: the tests come after it', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  let film = false;
  const { tried } = measuring(t, { watch: { lookMs: 500 }, idle: () => !film, run: () => (tried.length === 1 ? { figure: null, ended: 'failed' } : undefined) });
  await until('the test that fails', () => method('none')!.speed?.fullHd === null);
  film = true;
  lookAtSpeeds();
  await sleep(1200);
  assert.equal(tried.length, 1);
  film = false;
  await until('its figure', () => !!method('none')!.speed?.fullHd);
});

test('somebody waits for the figures: one that others have disturbed waits for its time and for a quiet computer all the same', async (t) => {
  const report = () => reportOf(foundProcessor({ speed: { fullHd: figure(1.6, 0.2) } }));
  setDetectReport(report());
  const { tried } = measuring(t, { watch: { ...SELDOM, soonMs: 50 } });
  lookAtSpeeds();
  await sleep(LOOKS_MS);
  // (Its time has come. But how quiet the computer is only a whole minute shows.)
  lookAtSpeeds();
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, stored()!.methods[0].speed], [[], report().methods[0].speed]);
});

test('this server\'s hardware is tested: how fast it is waits for the next look. Whoever wants to know it now gets it, also where the last speed test had failed', async (t) => {
  computer(t, { cards: [] });
  const { tried } = measuring(t, { watch: SELDOM, run: () => (tried.length === 1 ? { figure: null, ended: 'failed' } : undefined) });
  await detectHardware();
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, []);
  lookAtSpeeds();
  await until('the test that fails', () => method('none')!.speed?.fullHd === null);
  await detectHardware();
  lookAtSpeeds();
  await until('its figure', () => !!method('none')!.speed?.fullHd);
  assert.equal(tried.length, 2);
});

test('nothing is measured while nobody wants the figures', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  let wanted = false;
  const { tried } = measuring(t, { wanted: () => wanted });
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, stored()!.methods[0].speed], [[], undefined]);
  wanted = true;
  await until('its test', () => tried.length === 1);
});

test('nor with VIBE_CONVERSION_TEST=no-speed', async (t) => {
  t.after(() => void (conversionTest.speeds = true));
  conversionTest.speeds = false;
  setDetectReport(reportOf(foundProcessor()));
  const { tried } = measuring(t);
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, stored()!.methods[0].speed], [[], undefined]);
});

test('nor after whoever wanted them has gone; the test that runs then ends without a figure', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  let stop: AbortSignal | undefined;
  const { tried, end } = measuring(t);
  hardwareTest.speed = (_, o) => new Promise((done) => {
    stop = o!.stop!;
    stop.addEventListener('abort', () => done({ figure: null, ended: 'stopped', stderr: '', maxMb: null }));
  });
  await until('its test', () => !!stop);
  end();
  await until('its end', () => !speedTestRunning());
  await sleep(LOOKS_MS);
  assert.deepEqual([stop!.aborted, tried, stored()!.methods[0].speed], [true, [], undefined]);
});

test('a figure that other programs have disturbed is measured again, after 10 minutes and then every hour, until they use a tenth at most; the higher one counts meanwhile', async (t) => {
  assert.deepEqual(usualSpeeds, { lookMs: 60_000, soonMs: 600_000, hourMs: 3_600_000, quiet: 0.1, memory: 2e9 });
  const answers = [figure(1.6, 0.2), figure(1.9, 0.3), figure(1.5, 0.11), figure(1.8, 0.1)];
  setDetectReport(reportOf(foundProcessor()));
  const counted: (number | undefined)[] = [];
  t.after(onHardwareTest({ stored: (r) => void counted.push(r.methods[0].speed?.fullHd?.times) }));
  const { tried, times } = measuring(t, { watch: { soonMs: 200, hourMs: 1500 }, run: () => ({ figure: answers[tried.length - 1] }) });
  await until('four tests', () => counted.length === 4, 20_000);
  await sleep(1700);
  assert.equal(tried.length, 4, 'and not after that');
  const [soon, hour, next] = times.slice(1).map((at, i) => at - times[i]);
  assert.ok(soon >= 200 && soon < 1400 && hour >= 1500 && next >= 1500, `${[soon, hour, next].map(Math.round)}`);
  assert.deepEqual([counted, stored()!.methods[0].speed], [[1.6, 1.9, 1.9, 1.8], { fullHd: figure(1.8, 0.1) }]);
});

test('it is measured again only while the computer is quiet: however long others keep it busy, no test begins. Once it is quiet there is one, and none after that', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  const answers = [figure(1.6, 0.2), figure(1.9, 0.05)];
  const { tried } = measuring(t, { others: 0.2, watch: { soonMs: 50, hourMs: 100 }, run: () => ({ figure: answers[tried.length - 1] }) });
  await until('the first test, which waits for nothing', () => tried.length === 1);
  await sleep(1500);
  assert.equal(tried.length, 1, 'after some hours');
  othersUse(0.05);
  await until('the next one', () => tried.length === 2);
  await sleep(500);
  assert.deepEqual([tried.length, stored()!.methods[0].speed], [2, { fullHd: figure(1.9, 0.05) }]);
});

test('a first test begins on a busy computer all the same, also when its picture couldn\'t be written at first, and so does one that somebody has asked for', async (t) => {
  setDetectReport(reportOf(foundProcessor(), foundCard(0, { toneMapping: { path: null, tried: [] }, speed: { fullHd: figure(14) } })));
  const { tried } = measuring(t, { others: 0.5, watch: { soonMs: 50, hourMs: 100 } });
  let full = true;
  hardwareTest.picture = async () => {
    if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return 'list of fullHd';
  };
  await sleep(300);
  assert.deepEqual(tried, []);
  full = false;
  await until('the first test', () => tried.length === 1);
  await sleep(300);
  assert.deepEqual(tried, ['processor']);
  measureAgain(['pci:0000:00:00.0']);
  await until('that one', () => tried.length === 2);
  await sleep(300);
  assert.deepEqual(tried, ['processor', 'on 0']);
});

test('somebody begins to use the computer during the first of several repeats: the others wait until it is quiet again', async (t) => {
  setDetectReport(reportOf(foundProcessor({ speed: { fullHd: figure(1.6, 0.2) } }), foundCard(0, { speed: { fullHd: figure(9, 0.2), hdr4k: figure(3, 0.2) } })));
  const { tried } = measuring(t, { watch: { soonMs: 100, hourMs: 1000 }, run: () => {
    if (tried.length > 1) return { figure: figure(20) };
    othersUse(0.4, 10_000);
    return { figure: figure(20, 0.4) };
  } });
  await until('the first one', () => tried.length === 1);
  await sleep(500);
  assert.deepEqual(tried, ['processor']);
  othersUse(0);
  await until('the others, and an hour later that one', () => tried.length === 4);
  assert.deepEqual(tried, ['processor', 'on 0', '4K on 0', 'processor']);
});

test('a computer that has just woken up doesn\'t count as quiet for the time it was asleep', async (t) => {
  setDetectReport(reportOf(foundProcessor({ speed: { fullHd: figure(1.6, 0.2) } })));
  const { tried } = measuring(t, { others: 0.4 });
  await sleep(LOOKS_MS);
  // (As on Windows, where the clock goes on meanwhile.)
  t.mock.method(performance, 'now', () => clock() + 8 * 3_600_000);
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, [], 'somebody uses it again');
  othersUse(0);
  await until('its test', () => tried.length === 1);
});

test('a disturbed figure from before a restart is measured again as well, but not at once', async (t) => {
  setDetectReport(reportOf(foundProcessor({ speed: { fullHd: figure(1.6, 0.2) } })));
  const from = performance.now();
  const { tried, times } = measuring(t, { watch: { soonMs: 300 } });
  await until('its test', () => tried.length === 1);
  assert.ok(times[0] - from >= 300, `after ${times[0] - from} ms`);
});

test('a speed test that fails says so once, and isn\'t tried again until its device is to be measured anew; the device still works', async (t) => {
  setDetectReport(reportOf(foundCard(0), foundProcessor({ speed: { fullHd: figure(2.4) } })));
  let fails = true;
  const lines = speedLines().length;
  const { tried } = measuring(t, { run: (what) => (fails && what === '4K on 0' ? refusedRun() : undefined) });
  await until('both tests', () => tried.length === 2 && !speedTestRunning());
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, method('nvenc')!.speed, method('nvenc')!.works], [['on 0', '4K on 0'], { fullHd: figure(2), hdr4k: null }, true]);
  const said = speedLines().slice(lines);
  assert.equal(said.length, 1);
  assert.match(said[0], /RTX 3060.*4K HDR.* can't be measured: .*Error setting profile baseline/);
  fails = false;
  measureAgain(['cpu']);
  await until('the processor', () => tried.length === 3);
  await sleep(LOOKS_MS);
  assert.deepEqual(tried.slice(2), ['processor'], 'only what was named');
  measureAgain(['pci:0000:00:00.0']);
  await until('the card', () => tried.length === 5);
  await sleep(LOOKS_MS);
  assert.deepEqual([tried.slice(3), figuresOf(method('nvenc'))], [['on 0', '4K on 0'], { fullHd: 2, hdr4k: 2 }]);
  measureAgain();
  await until('all of them', () => tried.length === 8);
});

test('a repeat that fails leaves the figure that is there, and comes again after 10 minutes and then every hour; a first test that fails leaves none and isn\'t tried again', async (t) => {
  // (A game that has filled the card's memory.)
  const full: Partial<SpeedRun> = { figure: null, ended: 'failed', stderr: '[AVHWDeviceContext @ 0x5566] [error] cu->cuCtxCreate failed -> CUDA_ERROR_OUT_OF_MEMORY: out of memory\n' };
  const card = (n: number, last: SpeedFigure) => foundCard(n, { toneMapping: { path: null, tried: [] }, speed: { fullHd: last } });
  setDetectReport(reportOf(foundProcessor(), card(0, figure(12, 0.2)), card(1, figure(9))));
  const fullHd = () => stored()!.methods.map((m) => m.speed && figuresOf(m)!.fullHd);
  const counted: unknown[][] = [];
  t.after(onHardwareTest({ stored: () => void counted.push(fullHd()) }));
  const { tried, times } = measuring(t, { watch: { soonMs: 200, hourMs: 1500 }, run: (what) => (tried.filter((x) => x === what).length < 3 ? full : { figure: figure(13) }) });
  // Somebody has asked for the second card's, whose figure nobody has disturbed.
  measureAgain(['pci:0000:01:00.0']);
  await until('their new figures', () => fullHd().slice(1).join() === '13,13', 10_000);
  await sleep(1700);
  assert.deepEqual([fullHd(), tried.length], [[null, 13, 13], 7], 'and no more of them');
  assert.ok(counted.every(([processor, first, second]) => !processor && [12, 13].includes(first as number) && [9, 13].includes(second as number)), JSON.stringify(counted));
  const pauses = (what: string) => times.filter((_, i) => tried[i] === what).map((at, i, all) => at - all[i - 1]).slice(1);
  const [soon, ...hours] = [...pauses('on 1'), ...pauses('on 0')];
  assert.ok(soon >= 200 && soon < 1400 && hours.length === 3 && hours.every((ms) => ms >= 1500), `${[soon, ...hours].map(Math.round)}`);

  // The same when its picture can't be made.
  hardwareTest.picture = async () => null;
  measureAgain();
  await sleep(LOOKS_MS);
  assert.deepEqual([fullHd(), tried.length], [[null, 13, 13], 7]);
});

test('the converter can\'t make the picture for it: that is a failed test. Broken off it says nothing', async (t) => {
  const { tried } = measuring(t);
  let asked = 0;
  const gives = (picture: () => Promise<string | null>) => {
    hardwareTest.picture = () => {
      asked++;
      return picture();
    };
    asked = 0;
    setDetectReport(reportOf(foundProcessor()));
    measureAgain();
  };
  const figureNow = () => stored()!.methods[0].speed;
  const lines = speedLines().length;
  gives(async () => null);
  await until('its end', () => figureNow() !== undefined);
  await sleep(LOOKS_MS);
  // (The one who made it has said why.)
  assert.deepEqual([figureNow(), asked, speedLines().length - lines], [{ fullHd: null }, 1, 0]);
  gives(async () => Promise.reject(new DOMException('The making of the picture was broken off', 'AbortError')));
  await until('some looks', () => asked > 2);
  assert.deepEqual([figureNow(), tried, speedLines().length - lines], [undefined, [], 0]);
  gives(async () => 'list of fullHd');
  await until('its test', () => tried.length === 1);
});

test('the picture can\'t be written, or something holds it: that says nothing about the device, whose figure stays. It is tried again after 10 minutes and then every hour', async (t) => {
  const lines = speedLines().length;
  setDetectReport(reportOf(foundProcessor(), foundCard(0, { toneMapping: { path: null, tried: [] }, speed: { fullHd: figure(14) } })));
  const { tried } = measuring(t, { watch: { soonMs: 200, hourMs: 1500 } });
  const asked: number[] = [];
  let full = true;
  hardwareTest.picture = async () => {
    asked.push(performance.now());
    if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' });
    return 'list of fullHd';
  };
  const speeds = () => stored()!.methods.map(figuresOf);
  measureAgain();
  await until('three tries for both', () => asked.length === 6, 10_000);
  const [soon, hour] = [asked[2] - asked[0], asked[4] - asked[2]];
  assert.ok(soon >= 200 && soon < 1400 && hour >= 1500, `${[soon, hour].map(Math.round)}`);
  assert.deepEqual([tried, speeds()], [[], [undefined, { fullHd: 14 }]]);
  const said = speedLines().slice(lines);
  assert.equal(said.length, 6);
  for (const line of said) assert.match(line, /Full HD.*ENOSPC: no space left on device/);
  full = false;
  await until('both tests', () => speeds().every((speed) => speed?.fullHd === 2), 5000);
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, asked.length], [['processor', 'on 0'], 8]);
});

test('the computer hasn\'t so much memory free as a film in 4K takes: its picture isn\'t made and its test doesn\'t begin, but Full HD is measured, and 4K has no figure. Later, when there is enough, it is measured', async (t) => {
  setDetectReport(reportOf(foundProcessor(), foundCard(0)));
  const { tried } = measuring(t, { watch: { soonMs: 300, hourMs: 600 } });
  const said = () => recentLogLines(2000).filter((l) => l.includes(' hwdetect: The speed of ') && l.includes('memory')).length;
  const before = said();
  let free = 1.9e9;
  const asked: number[] = [];
  freeMemory.bytes = () => {
    asked.push(performance.now());
    return free;
  };
  const pictures: string[] = [];
  hardwareTest.picture = async (kind) => {
    pictures.push(kind);
    // (Something else takes it while the picture is made.)
    if (kind === 'hdr4k') free = 1.9e9;
    return `list of ${kind}`;
  };
  const speeds = () => stored()!.methods.map(figuresOf);
  await until('two looks for the memory', () => asked.length === 2);
  assert.ok(asked[1] - asked[0] >= 300, `after ${Math.round(asked[1] - asked[0])} ms`);
  assert.deepEqual([tried, pictures, speeds(), Object.keys(notes())], [['processor', 'on 0'], ['fullHd', 'fullHd'], [{ fullHd: 2 }, { fullHd: 2 }], []]);
  free = 2e9;
  await until('the picture', () => pictures.length === 3);
  await sleep(LOOKS_MS);
  assert.deepEqual([tried.length, speeds()[1]], [2, { fullHd: 2 }]);
  assert.equal(said() - before, 1, 'that is said once');
  hardwareTest.picture = async (kind) => `list of ${kind}`;
  free = 2e9;
  await until('its figure', () => speeds()[1]?.hdr4k === 2);
  assert.deepEqual(tried, ['processor', 'on 0', '4K on 0']);
});

test('the data folder has # or ? in its path, which ends an address: the speed test there has its figure all the same', async (t) => {
  const { cacheDir } = config;
  const [make, timing] = [speedPictures.fullHd.make, { ...speedTiming }];
  t.after(() => {
    config.cacheDir = cacheDir;
    speedPictures.fullHd.make = make;
    Object.assign(speedTiming, timing);
  });
  speedPictures.fullHd.make = make.map((a) => a.replace('size=1920x1080', 'size=128x72'));
  Object.assign(speedTiming, { film: 1, leastMs: 0 });
  measuring(t);
  // The real ones, with the processor.
  Object.assign(hardwareTest, { picture: usual.picture, speed: usual.speed });
  // (Windows has no ? in a name.)
  for (const name of ['a #1 dir', ...(process.platform === 'win32' ? [] : ['q?dir'])]) {
    config.cacheDir = path.join(dir, name);
    setDetectReport(reportOf(foundProcessor()));
    measureAgain();
    await until(`its figure in ${name}`, () => (method('none')!.speed?.fullHd?.times ?? 0) > 0, 15_000);
  }
});

test('one that has made nothing, and one that was given up, say that', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  const lines = speedLines().length;
  const stillThere = () => false;
  const runs: Partial<SpeedRun>[] = [{ stderr: '[info] bench: maxrss=32932KiB\n' }, { stillThere }, { stillThere, stderr: '[error] No answer from the driver\n[info] Press [q] to stop\n' }];
  const { tried } = measuring(t, { run: () => (tried.length > runs.length ? undefined : { figure: null, ended: 'failed', ...runs[tried.length - 1] }) });
  for (const i of runs.keys()) {
    await until('its line', () => speedLines().length > lines + i);
    measureAgain();
  }
  await until('its figure', () => !!method('none')!.speed!.fullHd);
  assert.deepEqual(speedLines().slice(lines).map((l) => l.split('can\'t be measured: ')[1]), ['the test made nothing', 'Timed out after 18s', 'Timed out after 18s | No answer from the driver']);
});

/** The notes of speed tests that haven't come to their end, by the names of their files. */
const notes = () => Object.fromEntries(fs.readdirSync(config.dataDir).filter((f) => f.startsWith('speed-test-')).map((f) => [f, fs.readFileSync(path.join(config.dataDir, f), 'utf8')]));
/** The computer went down in the middle of a test: it has just started, the program starts, and these are still there. */
function wentDown(t: TestContext, left: ReturnType<typeof notes>) {
  t.mock.method(os, 'uptime', () => 0);
  Object.entries(left).forEach(([f, text]) => fs.writeFileSync(path.join(config.dataDir, f), text));
}
const aboutThat = () => recentLogLines(2000).filter((l) => l.includes('This computer went down'));

test('the computer goes down during a speed test: at the next start that device isn\'t tested by itself, whoever asks for its figure, and the log says so once. The others are, and so is this one with another driver', async (t) => {
  const report = (driverVersion: string) => reportOf(foundProcessor(), foundCard(0, { driverVersion }), foundCard(1, { driverVersion: '1' }));
  setDetectReport(report('1'));
  let left: ReturnType<typeof notes> = {};
  const first = measuring(t, { run: (what) => {
    if (what === 'on 0') left = notes();
  } });
  await until('all tests', () => first.tried.length === 5 && !speedTestRunning());
  first.end();
  assert.deepEqual([Object.keys(left).length, notes()], [1, {}], 'it is there only during the test');

  for (let start = 0; start < 2; start++) {
    // (It is still there after a second start.)
    if (!start) wentDown(t, left);
    setDetectReport(report('1'));
    const lines = aboutThat().length;
    const { tried, end } = measuring(t);
    await until('the others', () => tried.length === 3);
    measureAgain(['pci:0000:00:00.0']);
    await sleep(LOOKS_MS);
    assert.deepEqual([tried, method('nvenc')!.speed, notes()], [['processor', 'on 1', '4K on 1'], undefined, left]);
    const said = aboutThat().slice(lines);
    assert.equal(said.length, 1);
    assert.match(said[0], /RTX 3060/);
    end();
  }
  setDetectReport(report('2'));
  const lines = aboutThat().length;
  const { tried } = measuring(t);
  await until('all tests', () => tried.length === 5 && !speedTestRunning());
  assert.deepEqual([figuresOf(method('nvenc')), notes(), aboutThat().length], [{ fullHd: 2, hdr4k: 2 }, {}, lines]);
});

test('such a device is tested again when somebody has the hardware tested, not after a test of everything that begins by itself', async (t) => {
  computer(t, { cards: [] });
  await detectHardware(undefined, { asked: false });
  let left: ReturnType<typeof notes> = {};
  const first = measuring(t, { run: () => void (left = notes()) });
  await until('its test', () => first.tried.length === 1 && !speedTestRunning());
  first.end();
  wentDown(t, left);
  const { tried } = measuring(t);
  await detectHardware(undefined, { asked: false });
  await sleep(LOOKS_MS);
  assert.deepEqual([tried, notes()], [[], left]);
  await detectHardware();
  await until('its test', () => tried.length === 1 && !speedTestRunning());
  assert.deepEqual(notes(), {});
});

for (const [what, { up, ago }, counts] of [
  ['the computer has started since', { up: 60, ago: 90 }, true],
  ['the computer has been on all the time, so only the program was ended hard', { up: 3600, ago: 90 }, false],
  ['it had been on for a minute then, and its clock was set forward by some seconds meanwhile', { up: 160, ago: 120 }, false],
  ['a build that didn\'t write the time has left it', { up: 3600, ago: null }, true],
  ['the computer has started since, and its clock was set back by some seconds', { up: 60, ago: 55 }, true],
  ['the clock was set back to before it was written, so nobody can tell', { up: 3600, ago: -600 }, true],
] as [string, { up: number; ago: number | null }, boolean][]) {
  test(`a note of a speed test is there at the start, and ${what}: that device ${counts ? 'isn\'t tested by itself' : 'is tested like any other, and the note is gone'}`, async (t) => {
    setDetectReport(reportOf(foundProcessor()));
    let left: ReturnType<typeof notes> = {};
    const first = measuring(t, { run: () => void (left = notes()) });
    measureAgain();
    await until('its test', () => first.tried.length === 1 && !speedTestRunning());
    first.end();
    const [[file, text]] = Object.entries(left);
    const { at, ...device } = JSON.parse(text) as { at: string };
    assert.ok(Math.abs(Date.now() - Date.parse(at)) < 60_000, at);
    t.mock.method(os, 'uptime', () => up);
    fs.writeFileSync(path.join(config.dataDir, file), JSON.stringify({ ...device, ...(ago === null ? {} : { at: new Date(Date.now() - ago * 1000).toISOString() }) }));
    t.after(() => removeAll(path.join(config.dataDir, file)));

    const lines = aboutThat().length;
    const { tried } = measuring(t);
    measureAgain();
    if (!counts) await until('its test', () => tried.length === 1 && !speedTestRunning());
    await sleep(LOOKS_MS);
    assert.deepEqual([tried.length, Object.keys(notes()).length, aboutThat().length - lines], counts ? [0, 1, 1] : [1, 0, 0]);
  });
}

/**
 * The program starts, on a computer that has been on for so many seconds, and its processor is to be tested. `what`: what becomes of that test: the program is
 * ended hard in the middle (its note is still there then), it ends by itself like this, or a film is playing or begins. Answers how often it was tested. `none`: no
 * test may come, which shows after a while; else that is waited for.
 */
async function aStart(t: TestContext, what: 'ended hard' | 'a film is playing' | 'a film begins' | Partial<SpeedRun>, { up = 3600, none = false } = {}): Promise<number> {
  const uptime = t.mock.method(os, 'uptime', () => up);
  let film = what === 'a film is playing';
  let left: ReturnType<typeof notes> = {};
  const { tried, end } = measuring(t, { idle: () => !film, run: () => {
    left = notes();
    if (typeof what === 'object') return what;
    film = what === 'a film begins';
    return film ? { figure: null, ended: 'stopped' } : undefined;
  } });
  uptime.mock.restore();
  measureAgain();
  if (none) await sleep(LOOKS_MS);
  else await until('its test', () => tried.length === 1 && !speedTestRunning());
  end();
  await until('the end of its test', () => !speedTestRunning());
  if (what === 'ended hard') Object.entries(left).forEach(([f, text]) => fs.writeFileSync(path.join(config.dataDir, f), text));
  return tried.length;
}
const twiceInARow = () => recentLogLines(2000).filter((l) => l.includes('Vibe was ended hard twice in a row'));

test('Vibe is ended hard in the middle of a speed test, and the computer stays on: the device is tested at the next start. The second time in a row it isn\'t any more, also when the computer is started anew, and the log says so once at each start; until somebody has the hardware tested', async (t) => {
  computer(t, { cards: [] });
  await detectHardware(undefined, { asked: false });
  const [down, twice] = [aboutThat().length, twiceInARow().length];
  assert.deepEqual([await aStart(t, 'ended hard'), await aStart(t, 'ended hard'), twiceInARow().length - twice], [1, 1, 0]);
  const left = Object.keys(notes());
  assert.equal(left.length, 1);
  for (const [n, up] of [3600, 0, 3600].entries()) {
    assert.deepEqual([await aStart(t, {}, { up, none: true }), Object.keys(notes()), twiceInARow().length - twice, aboutThat().length - down], [0, left, n + 1, 0], `start ${n + 1}`);
  }
  // Not a test of everything that begins by itself.
  const { tried } = measuring(t);
  await detectHardware(undefined, { asked: false });
  await sleep(LOOKS_MS);
  assert.deepEqual(tried, []);
  await detectHardware();
  await until('its test', () => tried.length === 1 && !speedTestRunning());
  assert.deepEqual(notes(), {});
});

for (const [what, ends] of [['has a figure', {}], ['fails', { figure: null, ended: 'failed', stderr: '[error] No' }], ['gives way to a film', 'a film begins']] as [string, Partial<SpeedRun> | 'a film begins'][]) {
  test(`Vibe is ended hard in the middle of a speed test, the next one ${what}, and then it is ended hard again: that isn't twice in a row, so the device is tested`, async (t) => {
    setDetectReport(reportOf(foundProcessor()));
    assert.deepEqual([await aStart(t, 'ended hard'), await aStart(t, ends), Object.keys(notes()).length], [1, 1, 0]);
    assert.deepEqual([await aStart(t, 'ended hard'), await aStart(t, {}), Object.keys(notes()).length], [1, 1, 0]);
  });
}

test('Vibe is ended hard in the middle of a speed test. What comes before the next test counts for nothing: neither that Vibe or the computer is started again, nor another driver', async (t) => {
  const report = (driverVersion: string) => reportOf(foundProcessor({ driverVersion }));
  setDetectReport(report('1'));
  assert.equal(await aStart(t, 'ended hard'), 1);
  for (const up of [3600, 0]) assert.deepEqual([await aStart(t, 'a film is playing', { up, none: true }), Object.keys(notes()).length], [0, 1]);
  setDetectReport(report('2'));
  assert.deepEqual([await aStart(t, 'ended hard'), await aStart(t, 'ended hard')], [1, 1], 'it is another device now');
  assert.deepEqual([await aStart(t, {}, { none: true }), Object.keys(notes()).length], [0, 1]);
  t.after(() => Object.keys(notes()).forEach((f) => fs.rmSync(path.join(config.dataDir, f))));
});

test('no note is left of a speed test, however it ends', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  let film = false;
  const during: number[] = [];
  const ways: [string, () => Partial<SpeedRun> | Promise<never>][] = [
    ['it has a figure', () => ({})], ['it fails', () => ({ figure: null, ended: 'failed', stderr: '[error] No' })], ['its program is stuck', () => ({ figure: null, ended: 'stillThere', stillThere: () => false })],
    ['a film begins', () => ((film = true), { figure: null, ended: 'stopped' })], ['something goes wrong', () => Promise.reject(new Error('Something is wrong'))],
  ];
  for (const [way, ends] of ways) {
    film = false;
    const { tried, end } = measuring(t, { idle: () => !film, watch: { lookMs: 50 }, run: () => {
      during.push(Object.keys(notes()).length);
      return ends();
    } });
    measureAgain();
    // (Where nothing comes of it the next one can follow before this sees the first.)
    await until('its test', () => tried.length > 0);
    end();
    await until('its end', () => !speedTestRunning());
    assert.deepEqual([[...new Set(during.splice(0))], notes()], [[1], {}], way);
  }
  // Its picture is made with all the processor has as well.
  film = false;
  for (const picture of [async () => null, async () => Promise.reject(new DOMException('It was broken off', 'AbortError')), async () => Promise.reject(new Error('ENOSPC'))]) {
    const { end } = measuring(t, { watch: { lookMs: 50 } });
    hardwareTest.picture = async () => {
      during.push(Object.keys(notes()).length);
      return picture();
    };
    measureAgain();
    await until('its picture', () => during.length > 0);
    end();
    await until('its end', () => !speedTestRunning());
    assert.deepEqual([[...new Set(during.splice(0))], notes()], [[1], {}], String(picture));
  }
});

test('a speed test is over as soon as its figure is there: whoever hears of it can begin another test right away', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  const after: unknown[] = [];
  t.after(onHardwareTest({ stored: () => void setImmediate(() => after.push(speedTestRunning(), Object.keys(notes()))) }));
  measuring(t);
  measureAgain();
  await until('its figure', () => after.length > 0);
  assert.deepEqual(after, [false, []]);
});

test('a speed test that can\'t be noted doesn\'t begin just now, as when the disk is full, but later', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  const lines = speedLines().length;
  const { tried } = measuring(t, { watch: { soonMs: 500, hourMs: 500 } });
  // (Nothing can be written where a folder is.)
  const note = path.join(config.dataDir, 'speed-test-cpu.json');
  fs.mkdirSync(note);
  t.after(() => removeAll(note));
  measureAgain();
  await until('its word', () => speedLines().length > lines);
  assert.match(speedLines().at(-1)!, /can't be measured now: EISDIR|EPERM|EACCES/);
  assert.deepEqual(tried, []);
  await removeAll(note);
  await until('its test', () => tried.length === 1);
  assert.equal(speedLines().length, lines + 1);
});

test('while a speed test\'s program is stuck on a card, no other test begins there; the others go on', async (t) => {
  const lines = speedLines().length;
  let there = true;
  t.after(() => void (there = false));
  setDetectReport(reportOf(foundCard(5, { deviceName: 'RTX Stuck' }), foundCard(1), foundProcessor()));
  const said = () => recentLogLines(2000).filter((l) => l.includes('RTX Stuck is stuck'));
  const { tried } = measuring(t, { run: (what) => (there && what === 'on 5' ? { figure: null, ended: 'stillThere', stillThere: () => there } : undefined) });
  await until('the other card', () => method('nvenc', 1)?.speed?.hdr4k !== undefined);
  assert.deepEqual([tried, said().length], [['processor', 'on 5', 'on 1', '4K on 1'], 1]);
  assert.deepEqual(method('nvenc')!.speed, { fullHd: null });
  assert.deepEqual(speedLines().slice(lines).map((l) => l.split('speed of ')[1]), ['RTX Stuck with a Full HD film can\'t be measured: Timed out after 18s']);
  // A test of that card for something else doesn't join it either.
  hardwareTest.run = async () => assert.fail('it has begun');
  assert.deepEqual(await testCard({ hwAccel: 'nvenc', deviceKey: 'pci:0000:05:00.0' }), { works: false, error: 'Timed out after 18s' });
  there = false;
  await until('its turn', () => method('nvenc')?.speed?.hdr4k !== undefined);
  assert.deepEqual([tried.slice(4), method('nvenc')!.speed], [['4K on 5'], { fullHd: null, hdr4k: figure(2) }]);
});

test('NVIDIA has no free place: that is no fault of the card, and it is tried again', async (t) => {
  setDetectReport(reportOf(foundCard(0, { toneMapping: { path: null, tried: [] } })));
  const lines = speedLines().length;
  let taken = true;
  const { tried } = measuring(t, { run: () => (taken ? { figure: null, ended: 'failed', stderr: '[h264_nvenc @ 0x5566] OpenEncodeSessionEx failed: out of memory (10): (no details)\nConversion failed!' } : undefined) });
  await until('some tests', () => tried.length > 2);
  assert.deepEqual([method('nvenc')!.speed, speedLines().length - lines], [undefined, 0]);
  taken = false;
  await until('its figure', () => method('nvenc')!.speed !== undefined);
  assert.deepEqual(method('nvenc')!.speed, { fullHd: figure(2) });
});

test('a card that is set aside is tried between two speed tests, not after all of them', async (t) => {
  setDetectReport(reportOf(foundCard(0), foundProcessor()));
  const order: string[] = [];
  let letGo = () => {};
  const waiting = new Promise<void>((r) => (letGo = r));
  t.after(() => letGo());
  measuring(t, { run: async (what) => {
    order.push(what);
    if (what === 'processor') await waiting;
  } });
  hardwareTest.run = async () => {
    order.push('the card');
    return fine;
  };
  await until('the first test', () => order.length === 1);
  const asked = testCard({ hwAccel: 'nvenc', deviceKey: 'pci:0000:00:00.0' });
  await sleep(50);
  assert.deepEqual(order, ['processor'], 'one after the other');
  letGo();
  assert.deepEqual(await asked, { works: true, error: null });
  await until('the others', () => order.length === 4);
  assert.deepEqual(order, ['processor', 'the card', 'on 0', '4K on 0']);
});

test('a new figure of this server\'s processor forgets nothing that films have shown, here or on a worker', async (t) => {
  setDetectReport(reportOf(foundProcessor()));
  const keys = ['local:cpu', 'worker:a:cpu'];
  t.after(() => keys.forEach((key) => speedMemory.clear(`${key}|`)));
  const known = () => keys.map((key) => speedMemory.level(key, FILM, 1).faster);
  for (const key of keys) speedMemory.learn(key, FILM, { faster: true }, 1, 1080);
  const { tried } = measuring(t);
  await until('its figure', () => !!stored()!.methods[0].speed);
  measureAgain();
  await until('the next one', () => tried.length === 2 && !speedTestRunning());
  assert.deepEqual(known(), [true, true]);
  setDetectReport(stored());
  assert.deepEqual(known(), [false, false], 'a new hardware test does');
});

test('the cores of a processor come with its first figure, and a line about them is no card', async (t) => {
  assert.deepEqual([parseCores('session|0\r\nNVIDIA GeForce RTX 3060|PCI\\X|1\r\ncores|6\r\n'), parseCores('cores|\r\n'), parseCores('NVIDIA GeForce RTX 3060\r\n')], [6, null, null]);
  const cards = 'Intel(R) UHD Graphics 770|PCI\\VEN_8086&DEV_4680\\3&11|1\r\nNVIDIA GeForce RTX 3060|PCI\\VEN_10DE&DEV_2504\\4&22|2\r\n';
  assert.deepEqual(parseWindowsAdapters(`session|1\r\ncores|6\r\n${cards}cores|\r\n`), parseWindowsAdapters(cards));
  assert.deepEqual(parseWindowsAdapters(cards).map((d) => d.index), [0, 1]);

  // Two processors with two cores of two threads each, one with a core less, and a computer that doesn't say.
  const thread = (processor: number, core: number) => `processor\t: 0\nphysical id\t: ${processor}\nsiblings\t: 4\ncore id\t\t: ${core}\ncpu cores\t: 2\n`;
  const all = [[0, 0], [0, 1], [1, 0], [1, 1]].map(([processor, core]) => thread(processor, core));
  assert.deepEqual([parseCpuinfo([...all, ...all].join('\n')), parseCpuinfo(all.slice(1).join('\n')), parseCpuinfo('processor\t: 0\nBogoMIPS\t: 50.00\n\nprocessor\t: 1\n')], [4, 3, null]);

  setDetectReport(reportOf(foundProcessor({ deviceName: null }), foundCard(0)));
  hardwareTest.cards = async () => answer({ cores: 6 });
  assert.equal(await detectIfChanged(), false);
  assert.equal('cores' in method('none')!, false, 'the report is as it was');
  measuring(t);
  await until('all figures', () => method('nvenc')?.speed?.hdr4k !== undefined);
  assert.deepEqual([method('none')!.cores, 'cores' in method('nvenc')!], [6, false]);
  // Nobody says it this time: it stays, also in a new test of the processor.
  hardwareTest.cards = async () => answer({});
  hardwareTest.run = async (args) => {
    if (args.at(-1)!.endsWith('.mp4')) fs.writeFileSync(args.at(-1)!, '');
    return fine;
  };
  assert.deepEqual([(await testDevices(['cpu'])).methods.find((m) => m.hwAccel === 'none')!.cores], [6]);
});

if (process.platform === 'win32') {
  test('Windows says how many cores there are; when that question fails, what it has said of its cards still counts', async () => {
    const said = (await cmd('powershell', windowsQuestion(), 60_000)) ?? '';
    assert.ok(parseCores(said)! >= 1, said);
    const without = (await cmd('powershell', windowsQuestion(undefined, 'Win32_NoSuchClass'), 60_000)) ?? '';
    assert.deepEqual([parseCores(without), parseRunsIn(without), parseWindowsAdapters(without)], [null, parseRunsIn(said), parseWindowsAdapters(said)]);
  });
}

/* ------------------------------- what has changed ------------------------------ */

/* Only which cards work, for whoever chooses how Vibe Worker is to run. */
{
  const [WORKS, BROKEN] = [nvidia(0, 0, true), nvidia(1, 1, true)];
  const intel = (n: number, index: number): HwDevice => ({ kind: 'windows-gpu', path: null, name: `Intel(R) UHD Graphics 77${n}`, driver: null, vendor: 'intel', index, pci: `PCI\\VEN_8086&DEV_468${n}\\3&1${n}` });
  const VIRTUAL: HwDevice = { kind: 'windows-gpu', path: null, name: 'Virtual Display', driver: null, vendor: 'unknown', index: 9, pci: 'PCI\\VEN_0000&DEV_0009\\4&9' };
  const said = (d: HwDevice, works = true, error: string | null = null) => ({ key: deviceKeyOf(d)!, name: d.name, works, error });
  const QSV = { skip: lacking('h264_nvenc', 'h264_qsv') };

  test('the cards are tried by themselves: each is named with whether it works, neither the processor nor what is no card, and no report is read or stored', QSV, async (t) => {
    computer(t, { platform: 'win32', cards: [WORKS], run: () => fine });
    await detectHardware();
    const before = JSON.stringify(stored());
    const { tried } = computer(t, { platform: 'win32', cards: [WORKS, BROKEN, VIRTUAL], run: (_, card) => (card === 1 ? fails : fine) });
    let tests = 0;
    t.after(onHardwareTest({ running: () => void tests++, stored: () => void tests++ }));
    assert.deepEqual(await tryCards(), [said(WORKS), said(BROKEN, false, fails.error)]);
    assert.ok(!tried.includes('libx264') && !tried.includes('clip') && !tried.includes('decode'), `what a film needs beside that isn't tried: ${tried}`);
    assert.deepEqual([JSON.stringify(stored()), tests], [before, 0], 'nor is it a hardware test for anybody');
  });

  for (const [how, works] of [
    ['with its low-power encoder', (args: string) => args.includes('-low_power 1')],
    ['over DXVA2', (args: string) => args.includes('dxva2')],
  ] as const) {
    test(`a card that only works ${how} works`, QSV, async (t) => {
      const card = intel(0, 0);
      const { tried } = computer(t, { platform: 'win32', cards: [card], run: (_what, _card, args) => (works(args.join(' ')) ? fine : fails) });
      assert.deepEqual(await tryCards(), [said(card)]);
      assert.ok(tried.length > 1, 'it had failed the usual way');
    });
  }

  test('where there is no card there is nothing to say, also without a report', async (t) => {
    computer(t, { platform: 'win32', cards: [] });
    assert.deepEqual([await tryCards(), stored()], [[], null]);
    computer(t, { platform: 'win32', cards: [VIRTUAL] });
    assert.deepEqual([await tryCards(), stored()], [[], null]);
  });

  // (Only Linux has two.)
  if (process.platform === 'linux') test('a card with two ways to it is named once, and works when one of them does', { skip: lacking('h264_vaapi', 'h264_qsv') }, async (t) => {
    const card: HwDevice = { kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel iHD driver 25.2', driver: 'i915', vendor: 'intel', index: null, pci: '0000:00:02.0' };
    computer(t, { platform: 'linux', cards: [card], run: (what) => (what.endsWith('_vaapi') ? fails : fine) });
    assert.deepEqual(await tryCards(), [said(card)]);
    computer(t, { platform: 'linux', cards: [card], run: (what) => (what.endsWith('_vaapi') ? fails : { ...fails, error: 'Another reason' }) });
    assert.deepEqual(await tryCards(), [said(card, false, fails.error)]);
  });
}

/** An answer to the question which cards there are. */
const answer = (more: Partial<CardList>): CardList => ({ devices: [], unanswered: [], runsIn: null, ...more });
/** A card as Windows lists it, with this driver. */
const rtx = (driverVersion: string | null, index = 0): HwDevice => ({ ...nvidia(0, index, true), driverVersion });
const KEY = deviceKeyOf(rtx(null))!;
/** An Intel card as Linux lists it: its name is what its driver says of itself, so another model in the same slot has the same one. */
const arc = (pciId: string | null, more: Partial<HwDevice> = {}): HwDevice => ({
  kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel iHD driver 25.2', driver: 'i915 / Intel iHD driver 25.2', vendor: 'intel', index: null, pci: '0000:03:00.0', pciId, driverVersion: 'Intel iHD driver 25.2', ...more,
});
const [A380, B580] = ['8086:56a5', '8086:e20b'];

test('compareCards', () => {
  const diff = (before: HwDevice[], now: HwDevice[] | Partial<CardList>) => {
    const { test, gone } = compareCards({ devices: before }, answer(Array.isArray(now) ? { devices: now } : now));
    return { test, gone };
  };
  assert.deepEqual(diff([rtx('1')], [rtx('1')]), { test: [], gone: [] });
  assert.deepEqual(diff([rtx('1')], [rtx('2')]).test, [KEY], 'another driver');
  assert.deepEqual(diff([rtx(null)], [rtx('2')]).test, [], 'it wasn\'t known before');
  assert.deepEqual(diff([rtx('1')], { devices: [], unanswered: ['windows-gpu'] }), { test: [], gone: [] }, 'no answer');
  assert.deepEqual(diff([rtx('1')], []).gone, [KEY], 'the answer is that there is none');
  assert.deepEqual(diff([rtx('1')], [{ ...rtx('1'), pci: null }]), { test: [], gone: [] }, 'names only');
  assert.deepEqual(diff([rtx('1')], [{ ...rtx('1'), name: 'NVIDIA GeForce RTX 3060 Ti' }]), { test: [], gone: [] }, 'only its name');
  assert.deepEqual(diff([rtx('1')], [nvidia(1, 0, true), rtx('1', 1)]), { test: [deviceKeyOf(nvidia(1, 0, true))], gone: [] }, 'a second one');
  assert.deepEqual(diff([rtx('1')], [nvidia(1, 0, true)]), { test: [deviceKeyOf(nvidia(1, 0, true))], gone: [KEY] }, 'another one in its place');
  assert.deepEqual(diff([arc(A380)], [arc(A380)]), { test: [], gone: [] });
  assert.deepEqual(diff([arc(A380)], [arc(B580)]), { test: [deviceKeyOf(arc(null))], gone: [] }, 'another model in the same slot, with the same driver');
  assert.deepEqual([diff([arc(null)], [arc(B580)]), diff([arc(A380)], [arc(null)])], Array(2).fill({ test: [], gone: [] }), 'a model that isn\'t known says nothing');
  // Another driver, and this time nobody has said the address: it is to be tested under the key that the list has.
  const { test, devices } = compareCards({ devices: [rtx('1')] }, answer({ devices: [{ ...rtx('2'), pci: null }] }));
  assert.deepEqual([test, devices], [[KEY], [rtx('2')]]);
});

test('what nobody has said of a card this time is as it was', () => {
  const now = (before: HwDevice[], more: Partial<CardList>) => compareCards({ devices: before }, answer(more)).devices;
  // Only its name and its place: two of the same kind are still two.
  const twins = [rtx('1'), { ...nvidia(1, 1, true), name: rtx(null).name, driverVersion: '1' }];
  const names = (...cards: HwDevice[]) => cards.map((d, index) => ({ ...d, index, pci: null, pciId: null, driverVersion: null }));
  assert.deepEqual(now(twins, { devices: names(...twins) }).map((d) => [d.index, d.pci, d.driverVersion]), twins.map((d, i) => [i, d.pci, '1']));
  // On Linux the name of an Intel or AMD card is what its driver says of itself.
  const intel: HwDevice = { kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel iHD driver 24.1', driver: 'i915 / Intel iHD driver 24.1', vendor: 'intel', index: null, pci: '0000:00:02.0', pciId: '8086:4680', driverVersion: 'Intel iHD driver 24.1' };
  assert.deepEqual(now([intel], { devices: [{ ...intel, name: 'INTEL (i915)', driver: 'i915', driverVersion: null }] }), [intel]);
  // Its model too: so another one is noticed also when nobody could say it in between. (Of that one the last list says nothing.)
  assert.deepEqual(now([arc(A380)], { devices: [arc(null)] }), [arc(A380)]);
  const another = arc(B580, { name: 'INTEL (xe)', driver: 'xe', driverVersion: null });
  assert.deepEqual(now([arc(A380)], { devices: [another] }), [another]);
  // Each question by itself: nvidia-smi hasn't answered, and an Intel card has been put in.
  assert.deepEqual(now([nvidia(0, 0, false)], { devices: [intel], unanswered: ['nvidia'] }), [intel, nvidia(0, 0, false)]);
  assert.deepEqual(now([nvidia(0, 0, false)], { devices: [intel] }), [intel]);
  // An NVIDIA card is there twice on Linux, under one address. Each of the two has a driver of its own.
  const twice = [{ ...intel, vendor: 'nvidia' as const, pci: '0000:01:00.0' }, { ...nvidia(0, 0, false), pci: '0000:01:00.0', driverVersion: '560.35' }];
  assert.deepEqual(compareCards({ devices: twice }, answer({ devices: twice })), { devices: twice, runsIn: null, test: [], gone: [] });
});

// (On Windows a card's key names its model as well.)
if (process.platform === 'linux') {
  test('another Intel card in the same slot, with the same driver and so with the same name: it is tested and measured anew, and what was known of the last one\'s speed says nothing about it, here or at the server that this computer helps', { skip: lacking('h264_vaapi', 'h264_qsv') }, async (t) => {
    /** Two cards; the second one is this model. */
    const cards = (pciId: string | null) => [arc('8086:4680', { path: '/dev/dri/renderD128', pci: '0000:00:02.0' }), arc(pciId, { path: '/dev/dri/renderD129' })];
    const keys = cards(null).map((d) => deviceKeyOf(d)!);
    const cardIn = (args: string[]) => args.join(' ').match(/renderD\d+/)?.[0];
    /** On which cards something is tested, and by which method. */
    const tested = new Set<string>();
    const has = (pciId: string | null) => {
      tested.clear();
      computer(t, { cards: cards(pciId), run: (what, _, args) => {
        const by = what.match(/_(vaapi|qsv)$/)?.[1];
        if (by && cardIn(args)) tested.add(`${by} on ${cardIn(args)}`);
        return fine;
      } });
    };
    // The same computer as a worker: its server gets each report that it stores, as it comes there.
    const { worker: { id } } = reg.createWorker('This one');
    const reports: HwDetectReport[] = [];
    const deaf = onHardwareTest({ stored: (r) => {
      reports.push(r);
      reg.saveReport(id, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!);
    } });
    t.after(() => {
      deaf();
      reg.deleteWorker(id);
    });
    const computers = ['local', `worker:${id}`];
    const learn = () => computers.forEach((computer) => keys.forEach((key) => speedMemory.learn(`${computer}:${key}`, FILM, { faster: true }, 1, 1080)));
    /** The figure of each method, VA-API of both cards first, and whether films have shown something about the speed of each card: here, and at the server. */
    const known = () => [stored()!, reg.workerReport(id)!].map((r, i) => [
      r.methods.filter((m) => m.works && m.hwAccel !== 'none').map((m) => m.speed?.fullHd?.times), keys.map((key) => speedMemory.level(`${computers[i]}:${key}`, FILM, 1).faster),
    ]);

    has(A380);
    await detectHardware();
    const run = (figures: Record<string, number>) => measuring(t, { run: (_, args) => ({ figure: figure(figures[cardIn(args) ?? ''] ?? 2.4) }) });
    const measured = run({ renderD128: 14, renderD129: 9 });
    await until('the first figures', () => stored()!.methods.every((m) => !m.works || (m.speed?.fullHd && (m.speed.hdr4k || !m.toneMapping.path || m.hwAccel === 'none'))) && !speedTestRunning());
    measured.end();
    learn();
    const before = known();
    assert.deepEqual(before, Array(2).fill([[14, 9, 14, 9], [true, true]]));

    // Both cards have failed in a film, here and at the server.
    for (const computer of computers) for (const [i, key] of keys.entries()) {
      setAside({
        key: `${computer}:${key}`, hwAccel: 'vaapi', deviceKey: key, name: 'Intel Graphics', driverVersion: null, pciId: ['8086:4680', A380][i], why: 'It hangs', film: path.resolve('/films/one.mkv'),
        reportRanAt: stored()!.ranAt, computer: null,
      });
    }
    t.after(() => forgetCards(''));
    const aside = () => computers.map((computer) => keys.map((key) => isAside(`${computer}:${key}`)));

    // Nobody knows its model this time: that says nothing.
    has(null);
    assert.deepEqual([await detectIfChanged(), [...tested], known(), aside()], [false, [], before, Array(2).fill([true, true])]);

    has(B580);
    reports.length = 0;
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([[...tested], stored()!.devices], [['vaapi on renderD129', 'qsv on renderD129'], cards(B580)]);
    assert.deepEqual(known(), Array(2).fill([[14, undefined, 14, undefined], [true, false]]));
    assert.deepEqual(aside(), Array(2).fill([true, false]), 'it was the last one that failed');
    forgetCards('');
    // (One that is broken off there must not leave the last one's figure for this one.)
    assert.ok(reports.length > 1 && reports.every((r) => !r.methods.some((m) => m.deviceKey === keys[1] && m.speed)));
    tested.clear();
    assert.deepEqual([await detectIfChanged(), [...tested]], [false, []], 'that was all');
    const again = run({ renderD128: 15, renderD129: 20 });
    await until('its figures', () => known()[0][0].join() === '14,20,14,20' && !speedTestRunning());
    again.end();
    assert.deepEqual(known()[1][0], [14, 20, 14, 20]);

    // Somebody presses Detect before Vibe has seen that the first one is back.
    has(A380);
    await detectHardware();
    assert.deepEqual(known()[0][0], [14, undefined, 14, undefined]);
  });
}

// (macOS has no cards to choose from.)
if (process.platform !== 'darwin') {
  /** Two cards; the second one has this driver. */
  const cards = (driverVersion: string | null = '1') => [{ ...nvidia(0), driverVersion: '1' }, { ...nvidia(1), driverVersion }];
  const keys = ['cpu', ...cards().map((d) => deviceKeyOf(d)!)];
  /** Films have shown how fast each of these devices is. */
  const learnAll = () => keys.forEach((key) => speedMemory.learn(`local:${key}`, FILM, { faster: true }, 1, 1080));
  /** On which cards something was tried, and whether anything of the processor's own was. */
  const triedOn = (tried: string[]) => [...new Set(tried.map((x) => (x === 'libx264' ? 'processor' : x.match(/ on \d$/)?.[0].trim())).filter(Boolean))];
  const devices = () => stored()!.devices;

  test('another way of running tests every card, not the processor', NVENC, async (t) => {
    const runs = (runsIn: CardList['runsIn']) => computer(t, { cards: answer({ devices: cards(), runsIn }) });
    runs('background');
    await detectHardware();
    assert.equal(stored()!.runsIn, 'background');
    assert.deepEqual([await detectIfChanged(), stored()!.runsIn], [false, 'background']);
    const { tried } = runs('desktop');
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([triedOn(tried), stored()!.runsIn], [['on 0', 'on 1'], 'desktop']);
    // Nobody has said how: it is still as it was.
    const again = runs(null);
    assert.deepEqual([await detectIfChanged(), again.tried, stored()!.runsIn], [false, [], 'desktop']);
  });

  test('another account tests every card by itself, once, also one that has failed', NVENC, async (t) => {
    // Windows lets only this one have the second card.
    let as: string | null = 'LOCAL SERVICE';
    runsAs.now = () => as;
    const { tried } = computer(t, { cards: answer({ devices: cards(), runsIn: 'background' }), run: (_, card) => (card === 1 && as !== 'SYSTEM' ? fails : fine) });
    await detectHardware();
    const works = () => [0, 1].map((n) => method('nvenc', n)!.works);
    assert.deepEqual(works(), [true, false]);
    // (null: nobody says which it is.)
    for (const same of ['LOCAL SERVICE', null]) {
      as = same;
      tried.length = 0;
      assert.deepEqual([await detectIfChanged(), tried], [false, []]);
    }
    as = 'SYSTEM';
    t.after(watchHardware({ firstMs: 0 }));
    await until('its cards to be tested anew', () => works()[1] && !testing);
    assert.deepEqual(triedOn(tried), ['on 0', 'on 1']);
    tried.length = 0;
    assert.deepEqual([await detectIfChanged(), tried], [false, []], 'that was all');
  });

  test('a new driver: only that card is tested, the other\'s result and figures stay', NVENC, async (t) => {
    computer(t, { cards: cards() });
    const last = await detectHardware();
    learnAll();
    const { tried } = computer(t, { cards: cards('2'), run: () => ({ ...fine, fps: 50 }) });
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual(triedOn(tried), ['on 1']);
    assert.ok(tried.includes('hevc_nvenc on 1') && tried.includes('decode on 1'), 'with everything');
    const now = stored()!;
    assert.deepEqual([now.ranAt, now.durationMs, now.incomplete, now.part, now.devices], [last.ranAt, last.durationMs, undefined, undefined, cards('2')]);
    assert.deepEqual([method('nvenc', 0), method('none')], [last.methods.find((m) => m.hwAccel === 'nvenc'), last.methods.at(-1)]);
    assert.deepEqual([method('nvenc', 1)!.fps, method('nvenc', 1)!.driverVersion, method('nvenc', 0)!.driverVersion], [50, '2', '1']);
    assert.deepEqual(keys.map(speeds), [true, true, false]);
    tried.length = 0;
    assert.deepEqual([await detectIfChanged(), tried], [false, []], 'that was all');
  });

  test('while it is tested its last result counts, and one that is broken off there is made up for by a whole one', NVENC, async (t) => {
    computer(t, { cards: cards() });
    const last = await detectHardware();
    const { tried, letGo } = computer(t, { cards: cards('2'), waits: 1 });
    const reports: HwDetectReport[] = [];
    t.after(onHardwareTest({ stored: (r) => void reports.push(r) }));
    const look = detectIfChanged();
    await until('the card\'s turn', () => tried.includes('h264_nvenc on 1'));
    assert.deepEqual([method('nvenc', 1), stored()!.incomplete, stored()!.part, stored()!.devices], [last.methods.filter((m) => m.hwAccel === 'nvenc')[1], true, true, cards()]);
    letGo();
    await look;
    assert.deepEqual(reports.map((r) => r.part), [true, undefined]);
    // As when Vibe has been stopped in the middle of it and starts again.
    setDetectReport(reports[0]);
    tried.length = 0;
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([triedOn(tried), stored()!.incomplete, stored()!.ranAt === last.ranAt], [['processor', 'on 0', 'on 1'], undefined, false]);
  });

  test('a second card takes number 0: the first keeps its result under its new number', NVENC, async (t) => {
    // (Windows counts all cards and NVIDIA its own. With only these in it, that is the same.)
    const added = nvidia(1, 0, true);
    const on = (list: HwDevice[], waits?: number) => computer(t, { platform: 'win32', cards: list, waits });
    const numbers = (n = 0) => (({ id, gpuIndex, cudaIndex }) => [id, gpuIndex, cudaIndex])(method('nvenc', n)!);
    on([rtx('1')]);
    await detectHardware();
    const before = method('nvenc')!;
    speedMemory.learn(`local:${KEY}`, FILM, { faster: true }, 1, 1080);
    assert.deepEqual(numbers(), ['nvenc:0', 0, 0]);

    const two = on([added, rtx('1', 1)], 0);
    const look = detectIfChanged();
    await until('the new one\'s turn', () => two.tried.includes('h264_nvenc on 0'));
    assert.deepEqual(numbers(1), ['nvenc:1', 1, 1], 'at once');
    assert.deepEqual(withCudaIndex(['-init_hw_device', 'cuda=cu:1'], stored()), ['-init_hw_device', 'cuda=cu:1']);
    two.letGo();
    assert.equal(await look, true);
    assert.deepEqual([triedOn(two.tried), numbers(0), method('nvenc', 0)!.works], [['on 0'], ['nvenc:0', 0, 0], true]);
    assert.deepEqual({ ...method('nvenc', 1), recommended: true }, { ...before, id: 'nvenc:1', gpuIndex: 1, cudaIndex: 1 });

    // And back when that card is gone.
    speedMemory.learn(`local:${deviceKeyOf(added)}`, FILM, { faster: true }, 1, 1080);
    const one = on([rtx('1')]);
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([one.tried, method('nvenc'), method('nvenc', 1), devices()], [[], before, undefined, [rtx('1')]]);
    assert.deepEqual([KEY, deviceKeyOf(added)!].map(speeds), [true, false]);
    assert.equal(await detectIfChanged(), false);
  });

  test('a version that is learned later is stored without a test', NVENC, async (t) => {
    computer(t, { cards: cards(null) });
    await detectHardware();
    learnAll();
    assert.equal('driverVersion' in method('nvenc', 1)!, false);
    const { tried } = computer(t, { cards: cards('1') });
    assert.deepEqual([await detectIfChanged(), tried], [false, []]);
    assert.deepEqual([devices(), method('nvenc', 1)!.driverVersion], [cards('1'), '1']);
    assert.deepEqual(keys.map(speeds), [true, true, true]);
    assert.deepEqual([stored()!.incomplete, stored()!.part], [undefined, undefined]);
    // From now on another one is news.
    const next = computer(t, { cards: cards('2') });
    assert.deepEqual([await detectIfChanged(), triedOn(next.tried)], [true, ['on 1']]);
  });


  test('another model with the same name and driver in the same place is in the stored list at once', NVENC, async (t) => {
    const card = (pciId: string) => [{ ...nvidia(0), driverVersion: '1', pciId }];
    computer(t, { cards: card('10de:2504') });
    await detectHardware();
    computer(t, { cards: card('10de:2487') });
    await detectIfChanged();
    assert.deepEqual(devices(), card('10de:2487'));
  });

  test('no answer is no "none": the last list still holds, in a whole test too', NVENC, async (t) => {
    computer(t, { cards: cards() });
    await detectHardware();
    const { tried } = computer(t, { cards: answer({ unanswered: [nvidia(0).kind] }) });
    assert.deepEqual([await detectIfChanged(), tried, devices()], [false, [], cards()]);
    await detectHardware();
    assert.deepEqual([triedOn(tried), devices(), method('nvenc', 1)!.works], [['processor', 'on 0', 'on 1'], cards(), true]);
  });

  test('somebody presses Detect during such a test: a whole one follows', NVENC, async (t) => {
    computer(t, { cards: cards() });
    const last = await detectHardware();
    const { tried, letGo } = computer(t, { cards: cards('2'), waits: 1 });
    const heard: boolean[] = [];
    t.after(onHardwareTest({ running: (on) => void heard.push(on) }));
    const look = detectIfChanged();
    await until('the card\'s turn', () => tried.includes('h264_nvenc on 1'));
    const whole = detectHardware();
    assert.equal(detectHardware(), whole, 'whoever else presses it shares that one');
    assert.equal(testDevices([keys[1]]), whole, 'and so does a test of single cards: they are all in it');
    await sleep(50);
    assert.deepEqual([triedOn(tried), heard], [['on 1'], [true]], 'one after the other');
    letGo();
    assert.equal(await look, true);
    tried.length = 0;
    const report = await whole;
    assert.deepEqual([triedOn(tried), report.ranAt === last.ranAt, stored()], [['processor', 'on 0', 'on 1'], false, report]);
    assert.deepEqual(heard, [true, false], 'until the last of them is over');
  });

  test('a test of single cards shares one of everything only until that has begun: it can be past those cards', NVENC, async (t) => {
    const { tried, letGo } = computer(t, { cards: cards(), waits: 1 });
    const whole = detectHardware();
    await until('the second card\'s turn', () => tried.includes('h264_nvenc on 1'));
    const again = testDevices([keys[1]]);
    assert.equal(detectHardware(), whole, 'whoever presses Detect still shares it');
    letGo();
    const { ranAt } = await whole;
    tried.length = 0;
    assert.deepEqual([(await again).ranAt, triedOn(tried)], [ranAt, ['on 0']]);
  });

  test('two looks at once: what has changed is tested once, also when both have waited for another test', NVENC, async (t) => {
    computer(t, { cards: cards() });
    await detectHardware();
    const { tried } = computer(t, { cards: cards('2') });
    const times = (list: string[]) => list.filter((x) => x === 'hevc_nvenc on 1').length;
    assert.deepEqual([await Promise.all([detectIfChanged(), detectIfChanged()]), times(tried)], [[true, false], 1]);

    // Both know the cards already, and wait for a test that hasn't seen the next driver.
    const first = computer(t, { cards: cards('2'), waits: 0 });
    let say = () => {};
    const list = new Promise<HwDevice[]>((r) => (say = () => r(cards('3'))));
    const looks = Promise.all([1, 2].map(() => detectIfChanged(undefined, false, () => list)));
    await sleep(10);
    const other = testDevices([keys[1]]);
    await until('its turn', () => first.tried.includes('h264_nvenc on 0'));
    say();
    await sleep(10);
    hardwareTest.cards = async () => cards('3');
    first.letGo();
    await other;
    assert.deepEqual([await looks, times(first.tried), method('nvenc', 1)!.driverVersion], [[true, false], 1, '3']);
  });

  test('a test of single cards tests those, and a card that is left out on purpose still counts', NVENC, async (t) => {
    computer(t, { cards: cards(), run: (_, card) => ({ ...fine, fps: card === 0 ? 200 : 100 }) });
    await detectHardware();
    // It hangs: its result from before doesn't count now, but that of the other one does.
    const { tried } = computer(t, { cards: cards(), run: () => late() });
    const report = await testDevices([keys[2]]);
    assert.deepEqual([tried, report.incomplete, report.recommendation.id], [['h264_nvenc on 1'], true, 'nvenc:0']);
    assert.deepEqual([method('nvenc', 1)!.works, method('nvenc', 1)!.incomplete, method('nvenc', 0)!.works], [false, true, true]);
    // Without a report there is nothing to keep.
    setDetectReport(null);
    tried.length = 0;
    await testDevices([keys[2]]);
    assert.deepEqual(triedOn(tried), ['processor', 'on 0', 'on 1']);
  });

  /** The converter, but it fails when it is asked this. (Windows doesn't start a script like a program: there it is one that knows none of the questions.) */
  const failsAt = (question: string) => (scripts ? script(`fails${question}`, `case "$*" in *${question}) echo ' V....D libx264  x'; exit 1;; esac\nexec '${ffmpeg}' "$@"`) : process.execPath);
  /** (That one fails at all of them each time.) */
  const each = (...questions: string[]) => (scripts ? questions : questions.slice(0, 1));
  const { ffmpeg } = config;
  /** How often the log has said that a look found an ffmpeg that didn't answer. */
  const unsaid = () => recentLogLines(2000).filter((l) => /\[WARN\] hwdetect: .*ffmpeg hasn't said/.test(l)).length;
  /** The last report as it is when its test was broken off: the next look makes up for that with a whole one. */
  const brokenOff = (r: HwDetectReport): HwDetectReport => ({ ...r, incomplete: true, part: true });

  test('ffmpeg doesn\'t say what it can do while one card has a new driver: nothing is stored, and the next look tests that card', NVENC, async (t) => {
    t.after(() => void (config.ffmpeg = ffmpeg));
    computer(t, { cards: cards() });
    const last = await detectHardware();
    learnAll();
    const { tried } = computer(t, { cards: cards('2') });
    for (const question of each('-version', '-encoders', '-filters', '-pix_fmts')) {
      config.ffmpeg = failsAt(question);
      const lines = unsaid();
      // (Nothing has gone wrong with the look: it says so in the log, and there will be another one.)
      assert.equal(await detectIfChanged(), true, question);
      assert.deepEqual([tried, stored(), unsaid() - lines], [[], last, 1], question);
      await assert.rejects(testDevices([keys[2]]), /ffmpeg hasn't said/, question);
      assert.deepEqual([tried, stored(), unsaid() - lines], [[], last, 1], question);
    }
    // (A worker's films go by its report alone.)
    const usable = () => [method('nvenc', 0)!, method('nvenc', 1)!, method('none')!].map((m) => workerEncoderWorks(m.hwAccel, 'h264', m, stored()));
    assert.deepEqual([usable(), keys.map(speeds), testing], [[true, true, true], [true, true, true], false]);

    config.ffmpeg = ffmpeg;
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([triedOn(tried), method('nvenc', 1)!.driverVersion, usable()], [['on 1'], '2', [true, true, true]]);
    assert.deepEqual([stored()!.ffmpeg, stored()!.incomplete], [last.ffmpeg, undefined]);

    // Whatever else goes wrong is a failure.
    computer(t, { cards: cards('3'), run: () => {
      throw new Error('no more room');
    } });
    await assert.rejects(detectIfChanged(), /no more room/);
  });

  test('nor does a test of everything that nobody has asked for store half a list, with an earlier report or without one; the next look makes up for it', NVENC, async (t) => {
    t.after(() => void (config.ffmpeg = ffmpeg));
    computer(t, { cards: cards() });
    const last = await detectHardware();
    for (const before of [brokenOff(last), null]) {
      const { tried } = computer(t, { cards: cards() });
      setDetectReport(before);
      learnAll();
      for (const question of each('-version', '-hwaccels', '-encoders', '-filters', '-pix_fmts')) {
        config.ffmpeg = failsAt(question);
        const lines = unsaid();
        assert.equal(await detectIfChanged(), true, question);
        await assert.rejects(detectHardware(undefined, { asked: false }), /ffmpeg hasn't said/, question);
        assert.deepEqual([tried, stored(), keys.map(speeds), unsaid() - lines], [[], before, [true, true, true], 1], question);
      }
      config.ffmpeg = ffmpeg;
      assert.equal(await detectIfChanged(), true);
      assert.deepEqual([triedOn(tried), stored()!.incomplete, stored()!.ffmpeg, stored()!.methods.filter((m) => m.works).length], [['processor', 'on 0', 'on 1'], undefined, last.ffmpeg, 3]);
    }
  });

  test('somebody who presses Detect gets a test with what ffmpeg has said, also while one that nobody asked for is at it', NVENC, async (t) => {
    t.after(() => void (config.ffmpeg = ffmpeg));
    computer(t, { cards: cards() });
    const last = await detectHardware();
    config.ffmpeg = failsAt('-encoders');
    /** The new report, which knows of no encoder for the cards. */
    const half = (r: HwDetectReport | null) => [r === stored(), r!.ranAt !== last.ranAt, r!.ffmpeg.encoders.includes('h264_nvenc'), !!method('nvenc')!.works, r!.incomplete];
    const goesOn = [true, true, false, false, undefined];
    assert.deepEqual(half(await detectHardware()), goesOn, 'as ever');
    setDetectReport(last);
    assert.deepEqual([await detectIfChanged(undefined, true), half(stored())], [true, goesOn], 'and with Run now');
    for (const before of [brokenOff(last), null]) {
      setDetectReport(before);
      let say: (() => void) | undefined;
      hardwareTest.cards = () => new Promise((r) => (say = () => r(cards())));
      const look = detectIfChanged(undefined, false, () => cards());
      await until('the last question of its test', () => !!say);
      const pressed = detectHardware();
      say!();
      assert.deepEqual([half(await pressed), await look], [goesOn, true]);
    }
  });

  test('an ffmpeg that isn\'t there is an answer: also a test that nobody asked for says so', NVENC, async (t) => {
    t.after(() => void (config.ffmpeg = ffmpeg));
    const { tried } = computer(t, { cards: cards() });
    const last = await detectHardware();
    tried.length = 0;
    config.ffmpeg = path.join(dir, 'gone');
    for (const before of [brokenOff(last), null]) {
      setDetectReport(before);
      assert.equal(await detectIfChanged(), true);
      const { methods, incomplete, ffmpeg: { version, encoders } } = stored()!;
      assert.deepEqual([tried, incomplete, version, encoders], [[], undefined, null, []]);
      assert.deepEqual(methods.filter((m) => m.deviceKey).map((m) => [m.available, m.error]), Array(3).fill([false, `ffmpeg not found at ${config.ffmpeg}`]));
      assert.equal(await detectIfChanged(), false, 'that was all');
    }
  });

  test('a look that ffmpeg hasn\'t answered is made up for by a watch, whoever has looked', NVENC, async (t) => {
    const timing = { ...watchTiming };
    t.after(() => {
      Object.assign(watchTiming, timing);
      config.ffmpeg = ffmpeg;
    });
    computer(t, { cards: cards() });
    await detectHardware();
    let [driver, looks] = ['1', 0];
    const { tried } = computer(t, { cards: [] });
    hardwareTest.cards = async () => (looks++, cards(driver));
    /** From now on there is another driver, and ffmpeg doesn't answer. */
    const update = (version: string) => {
      driver = version;
      config.ffmpeg = failsAt('-encoders');
    };
    const tested = () => until('that card to be tested', () => !testing && method('nvenc', 1)!.driverVersion === driver);
    Object.assign(watchTiming, { soonMs: 300, hourMs: 1000 });
    t.after(watchHardware({ firstMs: 0 }));
    await until('its first look', () => looks === 1);
    await sleep(50);
    // Nothing is open, so it wouldn't look again by itself. The scheduled task does.
    update('2');
    const [last, lines] = [stored(), unsaid()];
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([stored(), unsaid() - lines], [last, 1]);
    config.ffmpeg = ffmpeg;
    await tested();
    // Now it is the watch that looks.
    const before = unsaid();
    update('3');
    await until('its look', () => unsaid() > before);
    assert.equal(method('nvenc', 1)!.driverVersion, '2');
    config.ffmpeg = ffmpeg;
    await tested();
    assert.deepEqual(triedOn(tried), ['on 1']);
  });

  test('so is a test of everything, and not at once by a look that has only waited for it', NVENC, async (t) => {
    const timing = { ...watchTiming };
    t.after(() => {
      Object.assign(watchTiming, timing);
      config.ffmpeg = ffmpeg;
    });
    const { tried } = computer(t, { cards: cards() });
    let asked = 0;
    hardwareTest.cards = async () => (asked++, cards());
    Object.assign(watchTiming, { soonMs: 1500, hourMs: 60_000 });
    config.ffmpeg = failsAt('-encoders');
    // As at a start without a report: a test begins by itself, and the watch looks for the first time.
    const alone = detectHardware(undefined, { asked: false });
    t.after(watchHardware({ firstMs: 0 }));
    await assert.rejects(alone, /ffmpeg hasn't said/);
    const from = performance.now();
    await sleep(700);
    assert.deepEqual([asked, testing, stored()], [2, false, null], 'once for the test, once for the look');
    config.ffmpeg = ffmpeg;
    await until('its next look', () => !testing && stored()?.incomplete === undefined && !!method('nvenc', 1)?.works);
    const ms = performance.now() - from;
    assert.ok(ms > 1400, `after ${ms} ms`);
    assert.deepEqual(triedOn(tried), ['processor', 'on 0', 'on 1']);
  });

  test('hardware that works after a test of its card alone is switched on by itself', NVENC, async (t) => {
    const chosen = () => getSettings().transcoding.hwAccel;
    computer(t, { cards: cards(), run: (_, card) => (card === null ? fine : fails) });
    await detectHardware();
    assert.equal(chosen(), 'none');
    const { tried, letGo } = computer(t, { cards: cards('2'), waits: 1 });
    const look = detectIfChanged();
    await until('its turn', () => tried.includes('h264_nvenc on 1'));
    assert.equal(chosen(), 'none');
    letGo();
    await look;
    assert.deepEqual([chosen(), getSettings().transcoding.gpuIndex], ['nvenc', 1]);
  });

  test('what is incomplete is tested again at the next look, not at the one that has waited for its test', NVENC, async (t) => {
    const { tried } = computer(t, { cards: cards(), run: (_, card) => (card === 1 ? late() : fine) });
    const whole = detectHardware();
    assert.equal(await detectIfChanged(), false);
    assert.equal(stored(), await whole);
    assert.equal(tried.filter((x) => x.endsWith('on 1')).length, 1);
    const next = computer(t, { cards: cards() });
    assert.deepEqual([await detectIfChanged(), triedOn(next.tried), stored()!.incomplete, method('nvenc', 1)!.works], [true, ['on 1'], undefined, true]);
    // The processor can be, too.
    setDetectReport({ ...stored()!, incomplete: true, methods: stored()!.methods.map((m) => (m.hwAccel === 'none' ? { ...m, incomplete: true } : m)) });
    next.tried.length = 0;
    assert.deepEqual([await detectIfChanged(), triedOn(next.tried), stored()!.incomplete], [true, ['processor'], undefined]);
  });

  test('a look that meets a test waits for it, and goes by what that has found', NVENC, async (t) => {
    computer(t, { cards: cards() });
    await detectHardware();
    // The new driver is in, and somebody has pressed Detect.
    const { tried, letGo } = computer(t, { cards: cards('2'), waits: 0 });
    const whole = detectHardware();
    let asked = 0;
    const look = detectIfChanged(undefined, false, () => (asked++, cards('2')));
    await until('the first card\'s turn', () => tried.includes('h264_nvenc on 0'));
    letGo();
    await whole;
    tried.length = 0;
    assert.deepEqual([await look, asked, tried], [false, 1, []]);
  });

  test('what is stuck on a card that has gone keeps no other one from its test', NVENC, async (t) => {
    // Two programs that can't be ended: on the first card, and the processor's on whichever card Vulkan has picked.
    const stuck = late(() => true);
    computer(t, { cards: cards(), run: (what, card) => (card === 0 || (card === null && what === 'libplacebo') ? stuck : fine) });
    await detectHardware();
    const placebo = hasFilter('libplacebo') ? ['libplacebo'] : [];
    const own = (tried: string[]) => tried.filter((x) => x === 'libplacebo');
    const while0 = computer(t, { cards: cards() });
    await detectHardware();
    assert.deepEqual([own(while0.tried), triedOn(while0.tried)], [[], ['processor', 'on 1']], 'as long as it is there');

    const without = computer(t, { cards: [cards()[1]] });
    await detectIfChanged();
    assert.deepEqual(own(without.tried), placebo);
    const back = computer(t, { cards: cards() });
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual([triedOn(back.tried), method('nvenc', 0)!.works], [['on 0'], true], 'also when it is the same one again');
  });

  /** The last report, but with these figures for each device. */
  const withFigures = (processor: number, card: number) => setDetectReport({
    ...stored()!, methods: stored()!.methods.map((m) => ({ ...m, speed: { fullHd: figure(m.hwAccel === 'none' ? processor : card) }, ...(m.hwAccel === 'none' ? { cores: 4 } : {}) })),
  });
  const fullHd = () => [method('nvenc', 0)!, method('nvenc', 1)!, method('none')!].map((m) => m.speed?.fullHd?.times);
  /** What was measured, whatever the film. */
  const measuredOn = (tried: string[]) => [...new Set(tried.map((x) => x.replace('4K ', '')))];

  test('while a card is tested again its figures stay, and they hold after that; after a test of everything all are measured anew, and with another driver they are gone at once', NVENC, async (t) => {
    computer(t, { cards: answer({ devices: cards(), cores: 4 }) });
    await detectHardware();
    const before = measuring(t, { run: (what) => ({ figure: figure(what === 'processor' ? 2.4 : 14) }) });
    // (The second card's film in 4K comes after them.)
    await until('the first figures', () => fullHd().join() === '14,14,2.4' && !speedTestRunning());
    await sleep(LOOKS_MS);
    before.end();
    const one = computer(t, { cards: cards(), waits: 1 });
    const test = testDevices([keys[2]]);
    await until('its turn', () => one.tried.includes('h264_nvenc on 1'));
    assert.deepEqual(fullHd(), [14, 14, 2.4]);
    one.letGo();
    await test;
    assert.deepEqual(fullHd(), [14, 14, 2.4]);
    const first = measuring(t, { run: () => ({ figure: figure(15) }) });
    await sleep(LOOKS_MS);
    assert.deepEqual([first.tried, fullHd()], [[], [14, 14, 2.4]]);
    first.end();

    // A test of everything.
    await detectHardware();
    assert.deepEqual([fullHd(), method('none')!.cores], [[14, 14, 2.4], 4]);
    const all = measuring(t, { run: () => ({ figure: figure(16) }) });
    await until('all of them', () => fullHd().join() === '16,16,16' && !speedTestRunning());
    await sleep(LOOKS_MS);
    assert.deepEqual(measuredOn(all.tried), ['processor', 'on 0', 'on 1']);
    all.end();

    computer(t, { cards: cards('2') });
    assert.equal(await detectIfChanged(), true);
    assert.deepEqual(fullHd(), [16, undefined, 16]);
    // One that can't map the tones any more keeps what is about something else.
    setDetectReport({ ...stored()!, methods: stored()!.methods.map((m) => (m.gpuIndex === 0 ? { ...m, speed: { fullHd: figure(16), hdr4k: figure(6) } } : m)) });
    computer(t, { cards: cards('2'), run: (what, card) => (card === 0 && /tonemap|libplacebo/.test(what) ? fails : fine) });
    await testDevices([keys[1]]);
    assert.deepEqual(method('nvenc')!.speed, { fullHd: figure(16) });
    // And a card that doesn't work has none.
    computer(t, { cards: cards('2'), run: (_, card) => (card === 0 ? fails : fine) });
    await testDevices([keys[1]]);
    assert.deepEqual(fullHd(), [undefined, undefined, 16]);
  });

  test('a card that never gets through its hardware test is tested again at each look, but its speed isn\'t: neither a good figure nor one that can\'t be had. That comes when it gets through, or with another driver', NVENC, async (t) => {
    let hangs = true;
    const has = (list: HwDevice[]) => computer(t, { cards: list, run: (what, card) => (hangs && card === 1 && what === 'decode' ? late() : fine) });
    has(cards());
    await detectHardware();
    assert.deepEqual([method('nvenc', 1)!.works, method('nvenc', 1)!.incomplete], [true, true]);
    for (const good of [true, false]) {
      const { tried, end } = measuring(t, { run: (what) => (what === 'on 1' ? { figure: good ? figure(9) : null, ended: good ? 'ok' : 'failed', stderr: '[error] No such thing' } : { figure: figure(14) }) });
      measureAgain();
      const its = () => method('nvenc', 1)!.speed?.fullHd;
      await until('all tests', () => its() !== undefined && !speedTestRunning());
      await sleep(LOOKS_MS);
      tried.length = 0;
      for (let n = 0; n < 2; n++) assert.equal(await detectIfChanged(), true, 'it is incomplete');
      await sleep(LOOKS_MS);
      assert.deepEqual([tried, its()], [[], good ? figure(9) : null]);
      end();
      // (What the first of the two has shown is no figure for the second.)
      if (good) setDetectReport({ ...stored()!, methods: stored()!.methods.map((m) => (m.gpuIndex === 1 ? { ...m, speed: undefined } : m)) });
    }
    const { tried } = measuring(t, { run: () => ({ figure: figure(15) }) });
    hangs = false;
    assert.equal(await detectIfChanged(), true);
    await until('its figure', () => fullHd()[1] === 15 && !speedTestRunning());
    has(cards('2'));
    assert.equal(await detectIfChanged(), true);
    await until('the new driver\'s', () => tried.filter((x) => x === 'on 1').length === 2 && fullHd()[1] === 15 && !speedTestRunning());
    assert.deepEqual([measuredOn(tried), fullHd()], [['on 1'], [14, 15, 14]]);
  });

  test('a card has a good figure from when its decoding test hung, so that the processor decoded for it: as soon as that test passes it is measured once more, as it converts from then on', NVENC, async (t) => {
    let hangs = true;
    computer(t, { cards: cards(), run: (what, card) => (hangs && card === 1 && what === 'decode' ? late() : fine) });
    await detectHardware();
    const { tried } = measuring(t, { run: (what, args) => ({ figure: figure(what === 'on 1' && !args.includes('-hwaccel') ? 4 : 12) }) });
    const settled = async () => {
      await until('all tests', () => fullHd().every((times) => times !== undefined) && !speedTestRunning());
      await sleep(LOOKS_MS);
    };
    await settled();
    assert.deepEqual(fullHd(), [12, 4, 12]);
    tried.length = 0;
    assert.equal(await detectIfChanged(), true, 'it is incomplete');
    await sleep(LOOKS_MS);
    assert.deepEqual([tried, fullHd()], [[], [12, 4, 12]], 'as incomplete as before');
    hangs = false;
    assert.equal(await detectIfChanged(), true);
    await settled();
    assert.deepEqual([measuredOn(tried), tried.filter((x) => x === 'on 1').length, fullHd()], [['on 1'], 1, [12, 12, 12]]);
    tried.length = 0;
    await testDevices([keys[2]]);
    await sleep(LOOKS_MS);
    assert.deepEqual(tried, []);
  });

  test('a test of one card finds that it converts in another way by now: a figure from before doesn\'t hold any more, neither until it is measured nor when that fails; what only concerns 4K leaves the one for Full HD', NVENC, async (t) => {
    computer(t, { cards: cards() });
    await detectHardware();
    const all = stored()!;
    const another = method('nvenc', 1)!.toneMapping.path === 'software' ? 'libplacebo' : 'software';
    const no = { works: false, error: 'No', fps: null };
    const before = (more: (m: HwMethodResult) => Partial<HwMethodResult>, speed = { fullHd: figure(14), hdr4k: figure(5) }) =>
      setDetectReport({ ...all, methods: all.methods.map((m) => (m.gpuIndex === 1 ? { ...m, speed, ...more(m) } : { ...m, speed: { fullHd: figure(14) } })) });
    const holds = async () => {
      await testDevices([keys[2]]);
      return figuresOf(method('nvenc', 1));
    };
    // (An NVIDIA card has only some of these ways. Every card is looked at alike.)
    for (const [what, more, expected] of [
      ['nothing', () => ({}), { fullHd: 14, hdr4k: 5 }],
      ['what a film isn\'t converted by', () => ({ fps: 1, notes: ['Another'], overlay: no }), { fullHd: 14, hdr4k: 5 }],
      ['decoding', () => ({ decode: no }), undefined],
      ['decoding of 10 bit', () => ({ tenBit: no }), { fullHd: 14 }],
      ['the way of tone mapping', () => ({ toneMapping: { path: another, tried: [] } }), { fullHd: 14 }],
      ['the interface', () => ({ qsvApi: 'dxva2' }), undefined],
      ['the encoder\'s low-power mode', (m) => ({ encode: { ...m.encode, h264: { ...m.encode.h264, lowPower: true } } }), undefined],
    ] as [string, (m: HwMethodResult) => Partial<HwMethodResult>, object | undefined][]) {
      before(more);
      assert.deepEqual(await holds(), expected, what);
    }
    // It can't be measured in its new way: how fast it was in the old one says nothing.
    before(() => ({ decode: no }));
    await holds();
    measuring(t, { run: (what) => (what === 'on 1' ? { figure: null, ended: 'failed', stderr: '[error] No such thing' } : undefined) });
    await until('its tests', () => method('nvenc', 1)!.speed?.hdr4k?.times === 2);
    assert.deepEqual(figuresOf(method('nvenc', 1)), { fullHd: null, hdr4k: 2 });
  });

  test('another processor than in the last report is tested and measured anew, whichever device is tested; a report that names none says nothing', NVENC, async (t) => {
    const { tried } = computer(t, { cards: cards() });
    await detectHardware();
    const { deviceName } = method('none')!;
    const before = (name: string | null | undefined) => {
      withFigures(2.4, 14);
      setDetectReport({ ...stored()!, methods: stored()!.methods.map((m) => (m.hwAccel === 'none' ? { ...m, deviceName: name as string | null } : m)) });
      learnAll();
      tried.length = 0;
    };
    for (const name of [deviceName, null, undefined]) {
      before(name);
      assert.deepEqual([await detectIfChanged(), tried, fullHd()], [false, [], [14, 14, 2.4]], String(name));
    }
    const all = stored()!;
    setDetectReport({ ...all, methods: all.methods.filter((m) => m.hwAccel !== 'none') });
    assert.deepEqual([await detectIfChanged(), tried], [false, []], 'no processor in it');
    setDetectReport(all);

    const reports: HwDetectReport[] = [];
    t.after(onHardwareTest({ stored: (r) => void reports.push(r) }));
    for (const [what, look] of [['a look', () => detectIfChanged()], ['a test of a card', () => testDevices([keys[1]])]] as const) {
      before('CPU (Another one, 2 threads)');
      reports.length = 0;
      await look();
      assert.deepEqual(triedOn(tried), what === 'a look' ? ['processor'] : ['processor', 'on 0'], what);
      assert.deepEqual([method('none')!.deviceName, method('none')!.cores, fullHd()], [deviceName, undefined, [14, 14, undefined]], what);
      assert.deepEqual(keys.map(speeds), [false, what === 'a look', true], what);
      // (One that is broken off there must not leave the old one's figure under the new one's name.)
      assert.ok(reports.length > 1 && reports.every((r) => !r.methods.some((m) => m.hwAccel === 'none' && m.speed)), what);
    }
    const speed = measuring(t);
    await until('its figure', () => fullHd()[2] === 2);
    assert.equal(speed.tried[0], 'processor');
  });

  test('looking again: after 10 minutes and then every hour, for as long as something is open; then as often as asked', NVENC, async (t) => {
    const timing = { ...watchTiming };
    t.after(() => Object.assign(watchTiming, timing));
    assert.deepEqual(timing, { firstMs: 5000, soonMs: 600_000, hourMs: 3_600_000 });
    computer(t, { cards: cards() });
    await detectHardware();
    const { tried } = computer(t, { cards: cards() });
    const looks: number[] = [];
    /** What is answered, one after the other; the last one for ever. */
    const says = [answer({ unanswered: [nvidia(0).kind] }), answer({ unanswered: [nvidia(0).kind] }), cards('2'), cards('2')];
    hardwareTest.cards = async () => says[Math.min(looks.push(performance.now()) - 1, says.length - 1)];
    Object.assign(watchTiming, { firstMs: 100, soonMs: 200, hourMs: 2000 });
    const from = performance.now();
    const end = watchHardware({ restMs: 600 });
    t.after(end);
    // (The third look finds another driver, and the test asks once more.)
    await until('six looks', () => looks.length >= 7, 20_000);
    const pauses = looks.map((at, i) => Math.round(at - (i ? looks[i - 1] : from)));
    const [first, soon, hour, , still, rest, more] = pauses;
    assert.ok(first > 95 && soon > 195 && hour > 1995 && still > 1995 && rest > 595 && more > 595, `${pauses}`);
    assert.ok([first, soon, rest, more].every((ms) => ms < 1900), `${pauses}`);
    assert.deepEqual(triedOn(tried), ['on 1']);
    end();
    const { length } = looks;
    await sleep(900);
    assert.equal(looks.length, length, 'nobody looks any more');
  });

  test('without a pause of its own a watch is over when nothing is open, until a test leaves something', NVENC, async (t) => {
    const timing = { ...watchTiming };
    t.after(() => Object.assign(watchTiming, timing));
    let hangs = false;
    const { tried } = computer(t, { cards: cards(), run: (_, card) => (hangs && card === 1 ? late() : fine) });
    await detectHardware();
    let looks = 0;
    hardwareTest.cards = async () => (looks++, cards());
    Object.assign(watchTiming, { firstMs: 1, soonMs: 300, hourMs: 300 });
    t.after(watchHardware());
    await until('the first look', () => looks === 1);
    await sleep(700);
    assert.equal(looks, 1);
    // Somebody presses Detect, and a card hangs.
    hangs = true;
    await detectHardware();
    hangs = false;
    tried.length = 0;
    await until('that card to be tested again', () => stored()?.incomplete === undefined && method('nvenc', 1)!.works);
    assert.deepEqual(triedOn(tried), ['on 1']);
  });

  test('a watch that is ended while it asks for the cards tests nothing', NVENC, async (t) => {
    computer(t, { cards: cards() });
    await detectHardware();
    const { tried } = computer(t, { cards: cards('2') });
    let say: ((list: HwDevice[]) => void) | undefined;
    hardwareTest.cards = () => new Promise((r) => (say = r));
    const end = watchHardware({ firstMs: 0 });
    await until('the question', () => !!say);
    end();
    say!(cards('2'));
    await sleep(100);
    assert.deepEqual([tried, testing, devices()], [[], false, cards()]);
  });
}
