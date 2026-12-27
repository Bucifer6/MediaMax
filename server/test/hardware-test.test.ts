// Hardware tests let the converter work for a moment on each card. Such a test is over when its time is up, whatever its program
// does: one that hangs in a driver must hold up neither the tests after it nor whoever waits for them. The processor comes first, and
// what has been found is stored at once: until a card's turn comes, what is known of it still holds. At every start Vibe compares the
// cards with those of its last test, and tests only what has changed.
import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HwDetectReport, HwDevice } from '@mediamax/shared';
import type { CardList, RunResult } from '../src/services/hwdetect.ts';
import type { WorkKind } from '../src/services/keepUp.ts';

const { REMOVE, lacking, sleep, until } = await import('./film-fake.ts');
const { config } = await import('../src/config.ts');
const { untested } = await import('../src/services/gpuSelect.ts');
const { compareCards, detectHardware, detectIfChanged, deviceKeyOf, hardwareTest, initHardwareDetection, onHardwareTest, runFfmpeg, testDevices, watchHardware, watchTiming } = await import('../src/services/hwdetect.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { getSettings, setKv, updateSettings } = await import('../src/services/settings.ts');
const { getDetectReport, hasEncoder, hasFilter, pickToneMap, setDetectReport, workerEncoderWorks } = await import('../src/services/transcoder.ts');
const { withCudaIndex } = await import('../src/services/workers/protocol.ts');
const { recentLogLines } = await import('../src/util/log.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-hardware-test-'));
after(() => fs.rmSync(dir, REMOVE));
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

  test('Quick Sync on Windows that hangs over D3D11 isn\'t tried again, neither in low-power mode nor over DXVA2', { skip: lacking('h264_qsv') }, async (t) => {
    const intel: HwDevice = { kind: 'windows-gpu', path: null, name: 'Intel(R) HD Graphics 630', driver: null, vendor: 'intel', index: 0, pci: 'PCI\\VEN_8086&DEV_5912\\3&11' };
    const over = (args: string[]) => (args.join(' ').includes('dxva2') ? 'DXVA2' : 'D3D11');
    const tested = async (d3d11: RunResult, dxva2: RunResult) => {
      const runs: string[] = [];
      computer(t, { platform: 'win32', cards: [intel], run: (what, _, args) => {
        if (what !== 'h264_qsv') return fine;
        runs.push(`${over(args)}${args.includes('-low_power') ? ', low power' : ''}`);
        return over(args) === 'D3D11' ? d3d11 : dxva2;
      } });
      await detectHardware();
      const { works, error, incomplete } = method('qsv')!;
      return [runs.slice(0, 3), works, error, incomplete];
    };
    assert.deepEqual(await tested(late(), fine), [['D3D11'], false, 'Timed out after 20s', true]);
    // When it fails there at once, it is. If it hangs here, that isn't a complete answer either.
    const all = ['D3D11', 'D3D11, low power', 'DXVA2'];
    assert.deepEqual(await tested(fails, fine), [all, true, null, undefined]);
    assert.deepEqual(await tested(fails, late()), [all, false, fails.error, true]);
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

/* ------------------------------- what has changed ------------------------------ */

/** An answer to the question which cards there are. */
const answer = (more: Partial<CardList>): CardList => ({ devices: [], unanswered: [], runsIn: null, ...more });
/** A card as Windows lists it, with this driver. */
const rtx = (driverVersion: string | null, index = 0): HwDevice => ({ ...nvidia(0, index, true), driverVersion });
const KEY = deviceKeyOf(rtx(null))!;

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
  // Each question by itself: nvidia-smi hasn't answered, and an Intel card has been put in.
  assert.deepEqual(now([nvidia(0, 0, false)], { devices: [intel], unanswered: ['nvidia'] }), [intel, nvidia(0, 0, false)]);
  assert.deepEqual(now([nvidia(0, 0, false)], { devices: [intel] }), [intel]);
  // An NVIDIA card is there twice on Linux, under one address. Each of the two has a driver of its own.
  const twice = [{ ...intel, vendor: 'nvidia' as const, pci: '0000:01:00.0' }, { ...nvidia(0, 0, false), pci: '0000:01:00.0', driverVersion: '560.35' }];
  assert.deepEqual(compareCards({ devices: twice }, answer({ devices: twice })), { devices: twice, runsIn: null, test: [], gone: [] });
});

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
