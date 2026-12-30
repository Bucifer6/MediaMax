// How fast a device converts a kind of film (services/deviceSpeed.ts): what is worked out from the figures of a hardware test, what
// counts where there is none, where a device's figures are looked up, what films have shown instead, and when a helper that gets no films by its
// figure is measured again. Only figures: nothing is converted.
// (What a film shows while it is converted: device-speed-films.test.ts.)
import { after, afterEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HwDetectReport, HwMethodResult, HwSpeed } from '@mediamax/shared';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { db } = await import('../src/db.ts');
const { againTiming, filmShows, filmSpeed, forgetFigures, knownSpeed, workedOut, writeFigures } = await import('../src/services/deviceSpeed.ts');
type FilmWork = Parameters<typeof workedOut>[2];
const { jobLoad, resolveTarget } = await import('../src/services/gpuSelect.ts');
const { planCandidates } = await import('../src/services/hwdetect.ts');
const { inRuleOrder, noteChoice } = await import('../src/services/placing.ts');
const { getKv, getSettings, kvVersion, setKv, updateSettings } = await import('../src/services/settings.ts');
const { filmWork, getDetectReport, setDetectReport, workKind } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const made = await import('./computers.ts');
const { removeAll, until } = await import('./film-fake.ts');

const cleanup: (() => void)[] = [() => setDetectReport(null)];
after(() => cleanup.forEach((undo) => undo()));

/* ---------------------------------- kinds of film ---------------------------------- */

const FULL_HD: FilmWork = { codec: 'h264', above1080: false, hdr: false, burnIn: false, preset: 'veryfast', fast: false, size: 1080, sourceKbps: 8000 };
const film = (o: Partial<FilmWork> = {}): FilmWork => ({ ...FULL_HD, ...o });
const FOUR_K = { above1080: true };
const FOUR_K_HDR = { above1080: true, hdr: true };

const figure = (times: number) => ({ times, at: '2026-12-28T05:00:00.000Z', others: 0 });
const figures = (fullHd: number | null, hdr4k?: number | null): HwSpeed => ({
  fullHd: fullHd === null ? null : figure(fullHd), ...(hdr4k === undefined ? {} : { hdr4k: hdr4k === null ? null : figure(hdr4k) }),
});
const processor = (threads: number | null = 4) => ({ processor: true, threads, toneMapsOnCard: false });
const card = (toneMapsOnCard = true) => ({ processor: false, threads: null, toneMapsOnCard });

/** As exact as the expected figures are written. */
const isAbout = (speed: number, expected: number, what: string) => assert.ok(Math.abs(speed - expected) < 0.0051, `${what}: ${speed}, not ${expected}`);

/* ---------------------------------- worked out ---------------------------------- */

const ON_PROCESSOR: [string, Partial<FilmWork>, number][] = [
  ['1080p', {}, 2.4],
  ['720p', { size: 720 }, 3.84],
  ['480p', { size: 480 }, 3.84],
  ['1080p HDR', { hdr: true }, 1.32],
  ['4K', FOUR_K, 1.008],
  ['4K HDR', FOUR_K_HDR, 0.816],
  ['50 pictures/s', { fast: true }, 1.2],
  ['30 Mbit/s', { sourceKbps: 30_000 }, 2.4],
  ['40 Mbit/s', { sourceKbps: 40_000 }, 1.92],
  ['4K, 80 Mbit/s', { ...FOUR_K, sourceKbps: 80_000 }, 1.008],
  ['4K, 90 Mbit/s', { ...FOUR_K, sourceKbps: 90_000 }, 0.806],
  ['ultrafast', { preset: 'ultrafast' }, 3.36],
  ['superfast', { preset: 'superfast' }, 3.36],
  ['faster', { preset: 'faster' }, 1.6],
  ['fast', { preset: 'fast' }, 1.28],
  ['medium', { preset: 'medium' }, 1.011],
  // Several at once.
  ['720p from 4K', { ...FOUR_K, size: 720 }, 1.21],
  ['4K HDR to 4K', { ...FOUR_K_HDR, size: 2160 }, 0.367],
  ['4K HDR, superfast', { ...FOUR_K_HDR, preset: 'superfast' }, 0.898],
  ['4K, superfast', { ...FOUR_K, preset: 'superfast' }, 1.411],
  ['720p from 1080p HDR, 50 pictures/s, 40 Mbit/s, medium', { hdr: true, size: 720, fast: true, sourceKbps: 40_000, preset: 'medium' }, 0.356],
];
for (const [name, work, expected] of ON_PROCESSOR) {
  test(`a processor that does 1080p at 2.4 times: ${name}`, () => isAbout(workedOut(figures(2.4), processor(), film(work)), expected, name));
}

const ON_CARD: [string, HwSpeed, boolean, Partial<FilmWork>, number][] = [
  ['1080p', figures(10, 3), true, {}, 10],
  ['720p', figures(10, 3), true, { size: 720 }, 10],
  ['1080p HDR', figures(10, 3), true, { hdr: true }, 10],
  ['1080p, medium', figures(10, 3), true, { preset: 'medium' }, 10],
  ['1080p, 40 Mbit/s', figures(10, 3), true, { sourceKbps: 40_000 }, 10],
  ['1080p, 50 pictures/s', figures(10, 3), true, { fast: true }, 5],
  ['4K HDR', figures(10, 3), true, FOUR_K_HDR, 3],
  ['4K HDR, 50 pictures/s', figures(10, 3), true, { ...FOUR_K_HDR, fast: true }, 1.5],
  ['4K HDR, tone mapping on the processor', figures(10, 3), false, FOUR_K_HDR, 3],
  ['4K without HDR', figures(10, 3), true, FOUR_K, 3],
  ['4K without HDR, tone mapping on the processor', figures(10, 3), false, FOUR_K, 3],
  ['4K without HDR, slow tone mapping on the processor', figures(10, 2), false, FOUR_K, 2.5],
  ['4K HDR, not measured', figures(10), true, FOUR_K_HDR, 2.5],
  ['4K HDR, its test failed', figures(10, null), true, FOUR_K_HDR, 2.5],
  ['4K without HDR, not measured', figures(10), true, FOUR_K, 2.5],
];
for (const [name, speed, toneMapsOnCard, work, expected] of ON_CARD) {
  test(`a card that does 1080p at 10 times: ${name}`, () => isAbout(workedOut(speed, card(toneMapsOnCard), film(work)), expected, name));
}

test('no figure: a processor goes by its threads, a card counts 4, and 2 above 1080p', () => {
  for (const none of [undefined, figures(null), figures(null, null)]) {
    for (const [threads, expected] of [[8, 4], [4, 2], [6, 3], [64, 4], [null, 2], [0, 2]] as const) isAbout(workedOut(none, processor(threads), film()), expected, `${threads} threads`);
    isAbout(workedOut(none, processor(8), film(FOUR_K_HDR)), 1.36, 'the kind of film counts there as well');
    isAbout(workedOut(none, card(), film()), 4, 'a card');
    isAbout(workedOut(none, card(), film({ fast: true })), 2, '50 pictures/s');
    isAbout(workedOut(none, card(), film(FOUR_K_HDR)), 2, '4K HDR');
    for (const toneMapsOnCard of [true, false]) isAbout(workedOut(none, card(toneMapsOnCard), film(FOUR_K)), 2, '4K without HDR');
    isAbout(workedOut(none, card(), film({ ...FOUR_K_HDR, fast: true })), 1, '4K HDR, 50 pictures/s');
  }
});

test('a card with a figure for 4K HDR alone, tone mapping on the processor: 4K without HDR counts no less, and 2 at least', () => {
  for (const [hdr4k, expected] of [[3, 3], [1, 2]] as const) isAbout(workedOut(figures(null, hdr4k), card(false), film(FOUR_K)), expected, `4K HDR at ${hdr4k}`);
});

/* ---------------------------------- little known, or nonsense ---------------------------------- */

test('a film whose file says little counts as a Full HD one', () => {
  const kind = workKind({ sourceHeight: null, hdr: false } as Parameters<typeof workKind>[0], 'none', 'h264');
  const unknown: FilmWork = { ...kind, preset: 'veryfast', fast: false, size: 1080, sourceKbps: null };
  isAbout(workedOut(figures(2.4), processor(), unknown), 2.4, 'on a processor');
  isAbout(workedOut(figures(10, 3), card(), unknown), 10, 'on a card');
});

test('a figure that can\'t be true counts as none', () => {
  for (const times of [0, -1, NaN, Infinity, 1e9]) {
    isAbout(workedOut(figures(times, times), processor(8), film()), 4, `a processor, ${times}`);
    isAbout(workedOut(figures(times, times), card(), film()), 4, `a card, ${times}`);
    isAbout(workedOut(figures(times, times), card(), film(FOUR_K_HDR)), 2, `a card and 4K HDR, ${times}`);
    isAbout(workedOut(figures(10, times), card(), film(FOUR_K_HDR)), 2.5, `a card whose 4K HDR figure alone is ${times}`);
  }
});

test('whatever is known, the answer is a speed between 0.01 and 1000', () => {
  const presets = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'another'];
  const works = [false, true].flatMap((above1080) => [false, true].flatMap((hdr) => [false, true].flatMap((fast) => [360, 1080, 2160].flatMap((size) =>
    [null, 0, 200_000].flatMap((sourceKbps) => presets.map((preset) => film({ above1080, hdr, fast, size, sourceKbps, preset })))))));
  for (const times of [0, -1, NaN, 1e9, 0.01, 1000, null]) {
    for (const device of [processor(null), processor(0), processor(1), processor(256), card(true), card(false)]) {
      for (const work of works) {
        const speed = workedOut(figures(times, times), device, work);
        assert.ok(speed >= 0.01 && speed <= 1000, `${speed} for ${JSON.stringify({ times, device, work })}`);
      }
    }
  }
});

/* ---------------------------------- where a device's figures are ---------------------------------- */

const method = (o: Partial<HwMethodResult>): HwMethodResult => ({
  id: String(o.hwAccel), hwAccel: 'none', label: '', device: null, gpuIndex: null, deviceName: null, available: true, works: true, error: null,
  encode: { h264: { works: true, error: null, fps: 150, encoder: 'x' }, hevc: { works: false, error: null, fps: null, encoder: null }, av1: { works: false, error: null, fps: null, encoder: null } },
  decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 150, recommended: false, notes: [], ...o,
});
const report = (...methods: HwMethodResult[]): HwDetectReport => ({
  ranAt: '2026-12-28T05:00:00.000Z', durationMs: 0, platform: process.platform, arch: 'x64', ffmpeg: { path: 'ffmpeg', version: null, hwaccels: [], encoders: [], filters: [] }, devices: [], methods,
  recommendation: { id: 'none', hwAccel: 'none', device: null, gpuIndex: null, reason: '' },
});
const cpu = (deviceName: string, o: Partial<HwMethodResult> = {}) => method({ hwAccel: 'none', deviceKey: 'cpu', deviceName, ...o });
/** The device of an entry, as a film's entries name it. */
const deviceOf = (hwAccel: HwMethodResult['hwAccel'], r: HwDetectReport | null, o: { deviceKey?: string; gpuIndex?: number; workerId?: string } = {}) =>
  resolveTarget({ id: 'e', enabled: true, hwAccel, ...o }, r, getSettings().transcoding, r?.platform);

test('this server\'s processor: its own figure, else by the threads that its name tells', () => {
  const known = report(cpu('CPU (Ryzen 5, 12 threads)', { speed: figures(2.4) }));
  setDetectReport(known);
  isAbout(filmSpeed(deviceOf('none', known), film(FOUR_K_HDR)), 0.816, 'measured');
  /** The name that a hardware test gives a processor, with another number of threads. */
  const named = (threads: number) => planCandidates('linux', [], new Set()).at(-1)!.deviceName!.replace(`${os.cpus().length} threads`, `${threads} threads`);
  for (const [name, expected] of [[named(8), 4], [named(6), 3], [named(4), 2], [named(64), 4], ['CPU (Apple M2)', 2]] as const) {
    const r = report(cpu(name));
    setDetectReport(r);
    isAbout(filmSpeed(deviceOf('none', r), film()), expected, name);
  }
});

test('a card with two methods: each has its own figures, and its own way of tone mapping', () => {
  const intel = { deviceKey: 'pci:0000:00:02.0', deviceName: 'Intel UHD 770' };
  const r = report(
    cpu('CPU (Core i5, 4 threads)', { speed: figures(2.4) }),
    method({ hwAccel: 'vaapi', ...intel, speed: figures(10, 2), toneMapping: { path: 'software', tried: [] } }),
    method({ hwAccel: 'qsv', ...intel, speed: figures(14, 6), toneMapping: { path: 'qsv', tried: [] } }),
    method({ hwAccel: 'nvenc', gpuIndex: 0, deviceName: 'RTX 3060', speed: figures(20, 8), toneMapping: { path: 'libplacebo', tried: [] } }),
    method({ hwAccel: 'nvenc', gpuIndex: 1, deviceName: 'GTX 1650', speed: figures(16, 3) }),
  );
  setDetectReport(r);
  const speeds = (d: ReturnType<typeof deviceOf>) => [film(), film(FOUR_K_HDR), film(FOUR_K)].map((work) => filmSpeed(d, work));
  assert.deepEqual(speeds(deviceOf('vaapi', r, { deviceKey: intel.deviceKey })), [10, 2, 2.5]);
  assert.deepEqual(speeds(deviceOf('qsv', r, { deviceKey: intel.deviceKey })), [14, 6, 6]);
  // (Without a device key they go by their place.)
  assert.deepEqual(speeds(deviceOf('nvenc', r, { gpuIndex: 0 })), [20, 8, 8]);
  assert.deepEqual(speeds(deviceOf('nvenc', r, { gpuIndex: 1 })), [16, 3, 4], 'no way of tone mapping is known');
});

test('an entry made for a card that was replaced goes by the figures of the card that is there now', () => {
  const s = getSettings().transcoding;
  /** What the film's entry stands for, and what its card does with a Full HD film and a 4K HDR one. */
  const entry = (r: HwDetectReport, o: { hwAccel: HwMethodResult['hwAccel']; deviceKey: string; gpuIndex?: number; vaapiDevice?: string }) => {
    setDetectReport(r);
    const device = resolveTarget({ id: 'e', enabled: true, ...o }, r, s, r.platform);
    return [device.physicalKey, filmSpeed(device, film()), filmSpeed(device, film(FOUR_K_HDR))];
  };
  // Windows: the key names the card's model. It still names the old one, and the entry goes by its place.
  const windows = { ...report(
    method({ hwAccel: 'nvenc', gpuIndex: 0, deviceName: 'NVIDIA GeForce GTX 1650', deviceKey: 'pnp:1650', speed: figures(16, 5) }),
    method({ hwAccel: 'nvenc', gpuIndex: 1, deviceName: 'NVIDIA GeForce RTX 4070', deviceKey: 'pnp:4070', speed: figures(25, 8) }),
  ), platform: 'win32' };
  assert.deepEqual(entry(windows, { hwAccel: 'nvenc', deviceKey: 'pnp:2060', gpuIndex: 1 }), ['local:pnp:2060', 25, 8]);
  // Linux: the key names the slot.
  const node = '/dev/dri/renderD128';
  const linux = (deviceKey?: string) => ({ ...report(method({ hwAccel: 'vaapi', device: node, deviceKey, deviceName: 'Intel Arc A380', speed: figures(12, 4) })), platform: 'linux' });
  assert.deepEqual(entry(linux('pci:0000:03:00.0'), { hwAccel: 'vaapi', deviceKey: 'pci:0000:01:00.0', vaapiDevice: node }), ['local:pci:0000:01:00.0', 12, 4]);
  assert.deepEqual(entry(linux(), { hwAccel: 'vaapi', deviceKey: 'pci:0000:01:00.0', vaapiDevice: node }), ['local:pci:0000:01:00.0', 12, 4], 'a report without device keys');
  // The card's film can be converted by that computer's processor, in its entry: the card's method says nothing about that.
  const withProcessor = { ...windows, methods: [...windows.methods, cpu('CPU (Core i5, 4 threads)', { speed: figures(2.4) })] };
  setDetectReport(withProcessor);
  const replaced = resolveTarget({ id: 'e', enabled: true, hwAccel: 'nvenc', deviceKey: 'pnp:2060', gpuIndex: 1 }, withProcessor, s, 'win32');
  assert.equal(replaced.method?.deviceKey, 'pnp:4070');
  isAbout(filmSpeed({ ...replaced, hw: 'none', physicalKey: 'local:cpu' }, film()), 2.4, 'the processor in a card\'s entry');
  // An entry from before there was a report knows no method: its own key counts.
  setDetectReport(windows);
  const early = resolveTarget({ id: 'e', enabled: true, hwAccel: 'nvenc', deviceKey: 'pnp:4070', gpuIndex: 1 }, null, s, 'win32');
  assert.deepEqual([early.method, filmSpeed(early, film())], [null, 25]);
});

test('a helper\'s figures count as they have come from it, also for an entry whose card was replaced there', () => {
  const { id: workerId } = reg.createWorker('Measured').worker;
  cleanup.push(() => reg.deleteWorker(workerId));
  const theirs: HwDetectReport = { ...report(
    cpu('CPU (Core i3, 6 threads)', { speed: figures(1.7), cores: 3 }),
    method({ hwAccel: 'nvenc', gpuIndex: 0, deviceName: 'NVIDIA GeForce RTX 4070', deviceKey: 'pnp:4070', speed: figures(25, 8) }),
  ), platform: 'win32' };
  reg.saveReport(workerId, reg.normaliseReport(JSON.parse(JSON.stringify(theirs)))!);
  setDetectReport(report(cpu('CPU (Ryzen 5, 12 threads)', { speed: figures(2.4) })));
  const known = reg.workerReport(workerId);
  isAbout(filmSpeed(deviceOf('none', known, { workerId }), film()), 1.7, 'its processor');
  // The entry was made for the card before this one, which had the same place.
  const replaced = deviceOf('nvenc', known, { workerId, deviceKey: 'pnp:2060', gpuIndex: 0 });
  assert.equal(replaced.physicalKey, `worker:${workerId}:pnp:2060`);
  assert.deepEqual([film(), film(FOUR_K_HDR)].map((work) => filmSpeed(replaced, work)), [25, 8]);
});

test('a helper\'s device goes by its own report, and one that nothing is known of counts all the same', () => {
  const here = report(cpu('CPU (Ryzen 5, 12 threads)', { speed: figures(2.4) }), method({ hwAccel: 'nvenc', gpuIndex: 0, deviceName: 'RTX 3060', speed: figures(20, 8) }));
  setDetectReport(here);
  const { id: workerId } = reg.createWorker('Helper').worker;
  cleanup.push(() => reg.deleteWorker(workerId));
  const theirs = deviceOf('none', null, { workerId });
  isAbout(filmSpeed(theirs, film()), 2, 'it has sent no report yet');
  reg.saveReport(workerId, report(cpu('CPU (Core i3, 6 threads)')));
  isAbout(filmSpeed(theirs, film()), 3, 'by its own threads');
  isAbout(filmSpeed(deviceOf('nvenc', null, { workerId, gpuIndex: 0 }), film()), 4, 'a card that its report doesn\'t name');
  isAbout(filmSpeed(deviceOf('nvenc', here, { gpuIndex: 0 }), film()), 20, 'the card with the same number here');
  setDetectReport(null);
  isAbout(filmSpeed(deviceOf('none', here), film()), 2, 'this server without a report');
  isAbout(filmSpeed(deviceOf('nvenc', here, { gpuIndex: 0 }), film()), 4, 'its card without a report');
});

/* ---------------------------------- what films have shown ---------------------------------- */

const KV = 'deviceSpeeds';
interface Stored { format: number; films: { device: string; hw: string; work: Record<string, unknown>; values: number[]; at: string; by: Record<string, string | null> }[] }
const stored = () => getKv<Stored | null>(KV, null) ?? { format: 0, films: [] };
const RYZEN = 'CPU (Ryzen 5, 12 threads)';
/** This server's processor, which does a Full HD film at 2.4 times by its test. `ffmpeg`: the version that it was tested with. */
function serverWith(o: Partial<HwMethodResult> = {}, ffmpeg: string | null = '8.1.3') {
  const r = report(cpu(RYZEN, { speed: figures(2.4), ...o }));
  r.ffmpeg.version = ffmpeg;
  setDetectReport(r);
  return deviceOf('none', r);
}
let films = 0;
/** The file of a film that hasn't been there before. */
const another = () => `/films/${++films}.mkv`;
/** So many films, one after the other. */
const shows = (device: Parameters<typeof filmShows>[0], ...speeds: number[]) => speeds.forEach((speed) => filmShows(device, film(), speed, another()));
/** The server is started anew: nothing is left in its memory. */
let starts = 0;
const restarted = async (): Promise<typeof import('../src/services/deviceSpeed.ts')> => import(`../src/services/deviceSpeed.ts?start=${++starts}`);
afterEach(() => {
  forgetFigures('');
  setKv(KV, null);
});

test('what films have shown counts instead of the figure of the hardware test, from the first one on: the median of the last five films', () => {
  const device = serverWith();
  for (const [speed, expected] of [[2, 2], [3, 2.5], [2.2, 2.2], [9, 2.6], [2.1, 2.2], [2.3, 2.3], [2.3, 2.3], [1.1, 2.3], [1.2, 2.1], [1.3, 1.3]]) {
    shows(device, speed);
    isAbout(filmSpeed(device, film()), expected, `after ${speed}`);
  }
  assert.deepEqual(stored().films.length, 1);
});

test('a film has one value there, however often it shows something: the median of all of that, in the place of its own earlier one', () => {
  const device = serverWith();
  const [odd, usual] = ['/films/odd.mkv', '/films/usual.mkv'];
  const values = () => stored().films.at(-1)!.values;
  for (const [file, speed, expected] of [[odd, 1, [1]], [usual, 2.4, [1, 2.4]], [odd, 0.8, [2.4, 0.9]], [odd, 0.9, [2.4, 0.9]], [odd, 3, [2.4, 0.95]], [usual, 2.6, [0.95, 2.5]]] as const) {
    filmShows(device, film(), speed, file);
    writeFigures();
    assert.deepEqual(values(), expected, `${file} ${speed}`);
  }
  shows(device, 2.4, 2.5, 2.6);
  for (let i = 0; i < 20; i++) filmShows(device, film(), 0.9, odd);
  isAbout(filmSpeed(device, film()), 2.5, 'an odd film of some hours among four usual ones');
  // Whoever has shown something latest stays the longest: the fifth other film takes the place of the usual one, not of the odd one.
  shows(device, 2.7);
  writeFigures();
  assert.deepEqual(values(), [2.4, 2.5, 2.6, 0.9, 2.7]);
});

test('each film has a value for each device and each kind of film', () => {
  const device = serverWith();
  const file = another();
  for (const [size, speed] of [[1080, 2], [720, 4], [1080, 3]]) filmShows(device, film({ size }), speed, file);
  assert.deepEqual([1080, 720].map((size) => filmSpeed(device, film({ size }))), [2.5, 4]);
});

test('which films they were is only known in memory: nothing of it is stored or goes to the log, and after a restart one that goes on has a second value', async () => {
  const device = serverWith();
  const secret = 'http://user:secret@films.example/private.mkv?token=secret';
  const one = await restarted();
  for (const speed of [2, 3]) one.filmShows(device, film(), speed, secret);
  one.writeFigures();
  assert.deepEqual([stored().films[0].values, /secret|private/.test(JSON.stringify(stored()))], [[2.5], false]);
  const next = await restarted();
  next.filmShows(device, film(), 4, secret);
  assert.deepEqual([stored().films[0].values, next.filmSpeed(device, film())], [[2.5, 4], 3.25]);
  assert.deepEqual(recentLogLines(5000).filter((l) => /secret|private/.test(l)), []);
  assert.ok(recentLogLines(5000).some((l) => /A film shows 4\.00x at local:cpu/.test(l)));
});

test('each device and each kind of film has figures of its own', () => {
  const intel = { deviceKey: 'pci:0000:00:02.0', deviceName: 'Intel UHD 770', speed: figures(10, 5) };
  const { id: workerId } = reg.createWorker('Its own figures').worker;
  cleanup.push(() => reg.deleteWorker(workerId));
  const r = report(cpu(RYZEN, { speed: figures(2.4) }), method({ hwAccel: 'vaapi', ...intel }), method({ hwAccel: 'qsv', ...intel }));
  setDetectReport(r);
  reg.saveReport(workerId, r);
  const [processor, vaapi, qsv] = (['none', 'vaapi', 'qsv'] as const).map((hw) => deviceOf(hw, r, { deviceKey: hw === 'none' ? 'cpu' : intel.deviceKey }));
  const theirs = deviceOf('none', r, { workerId });
  const kinds = [{}, { codec: 'hevc' }, FOUR_K, { hdr: true }, { burnIn: true }, { preset: 'superfast' }, { fast: true }, { size: 720 }, { sourceKbps: 30_001 }, { ...FOUR_K, sourceKbps: 80_001 }] as Partial<FilmWork>[];
  const all = [processor, vaapi, qsv, theirs].flatMap((device) => kinds.map((kind) => ({ device, kind })));
  const speeds = () => all.map(({ device, kind }) => filmSpeed(device, film(kind)));
  const before = speeds();
  all.forEach(({ device, kind }, i) => {
    filmShows(device, film(kind), 100 + i, another());
    assert.deepEqual(speeds(), before.map((speed, j) => (j <= i ? 100 + j : speed)), `${device.physicalKey} ${device.hw} ${JSON.stringify(kind)}`);
  });
  // Of the source's bitrate it only counts whether that is more than the limit.
  for (const sourceKbps of [null, 0, 30_000]) assert.equal(filmSpeed(processor, film({ sourceKbps })), 100, `${sourceKbps}`);
  assert.equal(filmSpeed(processor, film({ sourceKbps: 90_000 })), filmSpeed(processor, film({ sourceKbps: 30_001 })));
  assert.equal(filmSpeed(processor, film({ ...FOUR_K, sourceKbps: 80_000 })), filmSpeed(processor, film(FOUR_K)));
});

test('a film whose speed is only known to be that at least raises a figure, and never lowers it', () => {
  const device = serverWith();
  for (const [speed, expected] of [[2, 2.4], [2.4, 2.4], [3, 3], [2.9, 3], [4, 3.5]]) {
    filmShows(device, film(), speed, another(), true);
    isAbout(filmSpeed(device, film()), expected, `after ${speed}`);
  }
});

test('nor when it has a value of its own that is higher than the figure', () => {
  const device = serverWith();
  const file = another();
  filmShows(device, film(), 3, another());
  filmShows(device, film(), 5, file);
  for (const [speed, expected] of [[4.5, 4], [6, 4.25]]) {
    filmShows(device, film(), speed, file, true);
    isAbout(filmSpeed(device, film()), expected, `after ${speed}`);
  }
});

test('a speed that can\'t be true shows nothing', () => {
  const device = serverWith();
  shows(device, 0, -1, NaN, Infinity, 1e9, 0.001);
  assert.equal(filmSpeed(device, film()), 2.4);
});

test('what films have shown is kept over a restart, and written once a minute at most', async (t) => {
  const device = serverWith({ driverVersion: null });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = await restarted();
  const begun = Date.now();
  one.filmShows(device, film(), 2, another());
  const [{ at, ...row }] = stored().films;
  assert.deepEqual([stored().format, row], [1, {
    device: 'local:cpu', hw: 'none', values: [2], by: { ffmpeg: '8.1.3', driver: null, processor: RYZEN, device: RYZEN, pciId: null, threads: '0' },
    work: { codec: 'h264', above1080: false, hdr: false, burnIn: false, preset: 'veryfast', fast: false, size: 1080, highBitrate: false },
  }]);
  assert.ok(Date.parse(at) >= begun && Date.parse(at) <= Date.now(), at);
  one.filmShows(device, film(), 3, another());
  one.filmShows(device, film({ size: 720 }), 5, another());
  assert.equal(one.filmSpeed(device, film()), 2.5, 'it counts at once');
  t.mock.timers.tick(59_000);
  assert.deepEqual(stored().films.map(({ values }) => values), [[2]]);
  t.mock.timers.tick(1000);
  assert.deepEqual(stored().films.map(({ values }) => values), [[2, 3], [5]]);
  const next = await restarted();
  assert.deepEqual([next.filmSpeed(device, film()), next.filmSpeed(device, film({ size: 720 })), next.filmSpeed(device, film(FOUR_K))], [2.5, 5, filmSpeed(device, film(FOUR_K))]);
  // Nothing new, nothing written. And after a minute without anything new the next one is written at once.
  const version = kvVersion(KV);
  t.mock.timers.tick(300_000);
  assert.equal(kvVersion(KV), version);
  one.filmShows(device, film(), 4, another());
  assert.deepEqual([kvVersion(KV), stored().films.at(-1)!.values], [version + 1, [2, 3, 4]]);
  // The server ends before that minute is over.
  one.filmShows(device, film(), 5, another());
  one.writeFigures();
  assert.deepEqual([kvVersion(KV), stored().films.at(-1)!.values], [version + 2, [2, 3, 4, 5]]);
  one.writeFigures();
  t.mock.timers.tick(300_000);
  assert.equal(kvVersion(KV), version + 2, 'and nothing twice');
});

/** The database takes nothing for these figures, as when the disk is full; everything else as ever. Until this is called. */
function diskIsFull(t: TestContext): () => void {
  db.exec(`CREATE TRIGGER disk_full BEFORE INSERT ON settings WHEN NEW.key = '${KV}' BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END`);
  const undo = () => db.exec('DROP TRIGGER IF EXISTS disk_full');
  t.after(undo);
  return undo;
}

test('a figure that can\'t be written counts in memory all the same, is tried again a minute later, and the log says so once', async (t) => {
  const device = serverWith();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = await restarted();
  const said = () => recentLogLines(5000).filter((l) => /WARN.*Could not save how fast films show the devices to be.*database or disk is full/.test(l)).length;
  const isFree = diskIsFull(t);
  one.filmShows(device, film(), 3, another());
  one.filmShows(device, film(FOUR_K), 1, another());
  assert.deepEqual([one.filmSpeed(device, film()), one.filmSpeed(device, film(FOUR_K)), stored().films, said()], [3, 1, [], 1]);
  one.writeFigures();
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(60_000);
  assert.deepEqual([stored().films, said()], [[], 1]);
  isFree();
  t.mock.timers.tick(59_000);
  assert.deepEqual(stored().films, []);
  t.mock.timers.tick(1000);
  assert.deepEqual(stored().films.map(({ values }) => values), [[3], [1]]);
  // Another time is said again.
  const isFreeAgain = diskIsFull(t);
  one.forgetFigures('local:');
  assert.deepEqual([one.filmSpeed(device, film()), said()], [2.4, 2]);
  isFreeAgain();
});

test('the server ends: what films have shown in its last minute is written', { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-figures-end-'));
  // Its own program. (Windows has no signals to send, so it tells itself.)
  const says = path.join(dir, 'says.txt');
  const start = `
    const { appendFileSync } = await import('node:fs');
    const { filmShows } = await import('./src/services/deviceSpeed.ts');
    const { softwareTarget } = await import('./src/services/gpuSelect.ts');
    const { getKv } = await import('./src/services/settings.ts');
    await import('./src/index.ts');
    const says = () => appendFileSync(${JSON.stringify(says)}, getKv('${KV}', { films: [] }).films.map(({ work }) => work.size).join() + ';');
    for (const size of [1080, 720]) filmShows(softwareTarget(), { ...${JSON.stringify(FULL_HD)}, size }, 3, '/films/' + size);
    says();
    process.on('exit', says);
    const listens = setInterval(() => process.listenerCount('SIGTERM') && (clearInterval(listens), process.emit('SIGTERM')), 50);`;
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', start], {
    cwd: path.resolve(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MEDIAMAX_DATA: dir, MEDIAMAX_PORT: '0', MEDIAMAX_HOST: '127.0.0.1', MEDIAMAX_NO_SCHEDULER: '1', MEDIAMAX_NO_HWDETECT: '1' },
  });
  const gone = once(server, 'close');
  t.after(async () => {
    server.kill('SIGKILL');
    await gone;
    await removeAll(dir);
  });
  let out = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (out += d));
  await until('its end', () => server.exitCode !== null, 40_000).catch(() => {});
  await gone;
  assert.equal(fs.existsSync(says) && fs.readFileSync(says, 'utf8'), '1080;1080,720;', out);
});

for (const [what, now] of [
  ['another driver', () => serverWith({ driverVersion: '561' })], ['another FFmpeg', () => serverWith({ driverVersion: '560' }, '9.0')],
  ['another processor', () => serverWith({ driverVersion: '560', deviceName: 'CPU (Core i9, 24 threads)' })],
] as [string, () => ReturnType<typeof deviceOf>][]) {
  test(`${what}: what films have shown before counts no more, and when the old one is back it does again; with the next write it goes`, async (t) => {
    const before = () => serverWith({ driverVersion: '560' });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { filmShows, filmSpeed } = await restarted();
    filmShows(before(), film(), 3, another());
    filmShows(before(), film(FOUR_K), 1, another());
    const speeds = (device: ReturnType<typeof deviceOf>) => [film(), film(FOUR_K)].map((work) => filmSpeed(device, work));
    const usual = [2.4, 2.4 * 0.42];
    assert.deepEqual(speeds(before()), [3, 1]);
    assert.deepEqual(speeds(now()), usual);
    assert.deepEqual(speeds(before()), [3, 1], 'and back');
    // What isn't known speaks against nothing.
    assert.deepEqual(speeds(serverWith({ driverVersion: null, deviceName: null }, null)), [3, 1]);
    setDetectReport(null);
    assert.equal(filmSpeed(deviceOf('none', null), film()), 3, 'no report');
    // The next film begins a row of its own.
    filmShows(now(), film(), 5, another());
    assert.deepEqual(speeds(now()), [5, usual[1]]);
    t.mock.timers.tick(60_000);
    assert.deepEqual(stored().films.map(({ values }) => values), [[5]]);
    assert.deepEqual(speeds(before()), usual, 'nothing is left of the old one');
  });
}

test('another card in the same slot, with the same driver: what films have shown of the one before counts no more', () => {
  /** Linux, where the key names the slot. */
  const withCard = (deviceName: string | null) => {
    const r = report(method({ hwAccel: 'vaapi', deviceKey: 'pci:0000:03:00.0', deviceName, driverVersion: '25.2', speed: figures(12) }), cpu(RYZEN));
    setDetectReport(r);
    return deviceOf('vaapi', r, { deviceKey: 'pci:0000:03:00.0' });
  };
  shows(withCard('Intel Arc A380'), 9);
  writeFigures();
  assert.equal(stored().films[0].by.device, 'Intel Arc A380');
  assert.deepEqual([withCard('Intel Arc B580'), withCard('Intel Arc A380'), withCard(null)].map((d) => d.physicalKey), Array(3).fill('local:pci:0000:03:00.0'));
  assert.deepEqual(['Intel Arc B580', 'Intel Arc A380', null].map((name) => filmSpeed(withCard(name), film())), [12, 9, 9], 'an unknown name fits');
  shows(withCard('Intel Arc B580'), 20);
  assert.equal(filmSpeed(withCard('Intel Arc B580'), film()), 20, 'and it begins anew');
});

for (const where of ['this server', 'a helper']) {
  test(`another Intel card in the same slot of ${where}, on Linux: its name and its driver are the same, but its model isn't. What films have shown of the one before counts no more`, () => {
    const workerId = where === 'a helper' ? reg.createWorker('PC').worker.id : undefined;
    if (workerId) cleanup.push(() => reg.deleteWorker(workerId));
    /** The name of such a card is what its driver says of itself. */
    const name = 'Intel iHD driver for Intel(R) Gen Graphics - 25.2.0 ()';
    const [slot, path] = ['0000:03:00.0', '/dev/dri/renderD128'];
    /** `pciId`: the card's vendor and model; null: not known. */
    const withCard = (pciId: string | null, more: Partial<HwMethodResult> = {}) => {
      const r = { ...report(method({ hwAccel: 'vaapi', device: path, deviceKey: `pci:${slot}`, deviceName: name, driverVersion: name, speed: figures(12), ...more }), cpu(RYZEN)), platform: 'linux' };
      r.devices = [{ kind: 'dri', path, name, driver: `i915 / ${name}`, vendor: 'intel', index: null, pci: slot, pciId, driverVersion: name }];
      if (workerId) reg.saveReport(workerId, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!);
      else setDetectReport(r);
      return deviceOf('vaapi', r, { deviceKey: `pci:${slot}`, workerId });
    };
    const [A380, B580] = ['8086:56a5', '8086:e20b'];
    shows(withCard(A380), 9);
    assert.deepEqual([A380, B580, null, A380].map((id) => filmSpeed(withCard(id), film())), [9, 12, 9, 9], 'an unknown model fits');
    writeFigures();
    assert.deepEqual([stored().films[0].by.device, stored().films[0].by.pciId], [name, A380]);
    // (Its results are those of the one before until it has been tried: a helper sends reports from the middle of a test.)
    if (workerId) assert.equal(filmSpeed(withCard(B580, { incomplete: true, encode: { ...method({}).encode, h264: { works: false, error: 'not tested', fps: null, skipped: true, encoder: null } } }), film()), 4, 'not tried yet: nor does the figure of its test, so it is as fast as is assumed of any card');
    shows(withCard(B580), 20);
    assert.equal(filmSpeed(withCard(B580), film()), 20, 'and it begins anew');
  });
}

test('what wasn\'t known of a device at first counts from when it is known', () => {
  shows(serverWith({ driverVersion: null }), 3);
  shows(serverWith({ driverVersion: '560' }), 3);
  assert.equal(filmSpeed(serverWith({ driverVersion: null }), film()), 3);
  assert.equal(filmSpeed(serverWith({ driverVersion: '561' }), film()), 2.4);
  // And it stays known when it can't be found out for a while.
  shows(serverWith({ driverVersion: null }), 3);
  assert.equal(filmSpeed(serverWith({ driverVersion: '561' }), film()), 2.4);
});

test('changed settings forget nothing, nor does a new measurement of the same device', () => {
  const device = serverWith();
  shows(device, 3);
  const usual = getSettings().transcoding;
  cleanup.push(() => updateSettings({ transcoding: usual }));
  updateSettings({ transcoding: { ...usual, preset: 'medium' } });
  assert.equal(filmSpeed(device, film()), 3);
  serverWith({ speed: figures(4) });
  assert.equal(filmSpeed(device, film()), 3);
  assert.equal(filmSpeed(device, film(FOUR_K)), 4 * 0.42, 'only for the kind of film that has shown something');
});

test('another number of threads for this server\'s processor: what films have shown with the last one counts no more, but with that number it does again. A card doesn\'t go by it, nor does another computer, and a row that doesn\'t name one still fits', async () => {
  const r = report(cpu(RYZEN, { speed: figures(4.8) }), method({ hwAccel: 'nvenc', gpuIndex: 0, deviceKey: 'pci:0000:01:00.0', speed: figures(12) }));
  setDetectReport(r);
  const workerId = reg.createWorker('PC').worker.id;
  const usual = getSettings().transcoding;
  cleanup.push(() => reg.deleteWorker(workerId), () => updateSettings({ transcoding: usual }));
  const set = (threads: number) => updateSettings({ transcoding: { ...usual, threads } });
  reg.saveReport(workerId, report(cpu(RYZEN, { speed: figures(4.8) })));
  const [here, card, there] = [deviceOf('none', r), deviceOf('nvenc', r, { gpuIndex: 0 }), deviceOf('none', reg.workerReport(workerId), { workerId })];
  const speeds = () => [here, card, there].map((device) => filmSpeed(device, film()));
  for (const device of [here, card, there]) shows(device, 5);
  assert.deepEqual(speeds(), [5, 5, 5]);
  set(2);
  assert.deepEqual(speeds(), [4.8, 5, 5]);
  shows(here, 1.4);
  assert.deepEqual(speeds(), [1.4, 5, 5]);
  set(4);
  assert.deepEqual(speeds(), [4.8, 5, 5]);
  set(2);
  assert.deepEqual(speeds(), [1.4, 5, 5]);
  writeFigures();
  // From before the number was kept.
  setKv(KV, { ...stored(), films: stored().films.map(({ by: { threads: _threads, ...by }, ...row }) => ({ ...row, by })) });
  set(8);
  const { filmSpeed: afterwards } = await restarted();
  assert.equal(afterwards(here, film()), 1.4);
});

test('an entry made for a card that was replaced goes by what films have shown of the card that is there now', () => {
  const s = getSettings().transcoding;
  const place = { id: 'e', enabled: true, hwAccel: 'nvenc', deviceKey: 'pnp:2060', gpuIndex: 0 } as const;
  /** Windows, where the key names the card's model. */
  const withCard = (deviceKey: string, fullHd: number) => {
    const r = { ...report(method({ hwAccel: 'nvenc', gpuIndex: 0, deviceKey, deviceName: deviceKey, speed: figures(fullHd) })), platform: 'win32' };
    setDetectReport(r);
    return resolveTarget(place, r, s, 'win32');
  };
  shows(withCard('pnp:2060', 12), 10);
  const now = withCard('pnp:4070', 25);
  assert.deepEqual([now.physicalKey, filmSpeed(now, film())], ['local:pnp:2060', 25]);
  shows(now, 22);
  assert.deepEqual([filmSpeed(now, film()), filmSpeed(resolveTarget({ ...place, deviceKey: 'pnp:4070' }, null, s, 'win32'), film())], [22, 22], 'the same card by its own key');
  assert.equal(filmSpeed(withCard('pnp:2060', 12), film()), 10, 'the old one is back');
});

test('the oldest go first when there are too many', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { figureLimits, filmShows, filmSpeed } = await restarted();
  assert.equal(figureLimits.rows, 500);
  figureLimits.rows = 3;
  const device = serverWith();
  for (const size of [360, 480, 720, 1080]) filmShows(device, film({ size }), 7, another());
  // (This one has shown something once more since.)
  filmShows(device, film({ size: 360 }), 7, another());
  filmShows(device, film({ size: 2160 }), 7, another());
  t.mock.timers.tick(60_000);
  assert.deepEqual(stored().films.map(({ work }) => work.size), [1080, 360, 2160]);
  assert.deepEqual([360, 480, 720, 1080, 2160].map((size) => filmSpeed(device, film({ size })) === 7), [true, false, false, true, true]);
});

test('a computer is removed: nothing is left of what films have shown there, and a film that says it only then brings nothing back', () => {
  const r = report(cpu(RYZEN, { speed: figures(2.4) }));
  const at = (name: string) => {
    const { id } = reg.createWorker(name).worker;
    cleanup.push(() => reg.deleteWorker(id));
    reg.saveReport(id, r);
    return deviceOf('none', r, { workerId: id });
  };
  const [stays, goes] = [at('Stays'), at('Goes')];
  for (const device of [serverWith(), stays, goes]) shows(device, 3);
  assert.equal(filmSpeed(goes, film()), 3);
  reg.deleteWorker(goes.workerId!);
  assert.deepEqual(stored().films.map(({ device }) => device), ['local:cpu', stays.physicalKey], 'at once');
  shows(goes, 3);
  assert.deepEqual([filmSpeed(goes, film()), filmSpeed(stays, film())], [2, 3], 'as any processor that nothing is known of');
  forgetFigures('local:');
  assert.deepEqual(stored().films.map(({ device }) => device), [stays.physicalKey]);
});

test('whatever is stored there instead, films begin anew; and what a later version keeps there stays', async () => {
  const device = serverWith();
  (await restarted()).filmShows(device, film(), 3, another());
  const [good] = stored().films;
  for (const odd of [null, 'x', 7, [], {}, { films: null }, { films: 'x' }, { films: [null, 7, 'x', [], {}] }, ...([
    { device: 7 }, { hw: null }, { work: null }, { work: 'x' }, { values: null }, { values: 'x' }, { values: [] }, { values: [null, 'x', 0, -1, 1e9] }, { by: null }, { by: 'x' },
  ] as object[]).map((more) => ({ format: 1, films: [{ ...good, ...more }] }))]) {
    setKv(KV, odd);
    const { filmShows, filmSpeed } = await restarted();
    assert.equal(filmSpeed(device, film()), 2.4, JSON.stringify(odd));
    filmShows(device, film(), 2, another());
    assert.deepEqual([filmSpeed(device, film()), stored().format, stored().films.map(({ values }) => values)], [2, 1, [[2]]], JSON.stringify(odd));
  }
  setKv(KV, { format: 1, films: [{ ...good, seen: 5 }], lines: ['x'] });
  (await restarted()).filmShows(device, film(), 3, another());
  assert.deepEqual(stored(), { format: 1, films: [{ ...good, values: [3, 3], at: stored().films[0].at, seen: 5 }], lines: ['x'] });
});

/* ---------------------------------- nobody is left out for good ---------------------------------- */

/** When the computers of computers.ts were measured. */
const MEASURED = Date.parse(made.processor({ fullHd: 1 }).speed!.fullHd!.at);
const DAY = 86_400_000;
/** The clock: what this answers puts it so many days after that. */
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date'], now: MEASURED });
  return (days: number) => t.mock.timers.setTime(MEASURED + days * DAY);
}
type Helper = ReturnType<typeof made.helper>;
/** Somebody starts a film: who converts it, best first, this server or one of these. */
const filmStarts = (helpers: Helper[], opts = made.FULL_HD) =>
  inRuleOrder([...made.entriesOf(getDetectReport(false)!), ...helpers.flatMap((pc) => pc.entries())], { opts, room: 'yes' }).map(({ entry }) => entry);
/** Eight threads, so without a figure it counts 4. */
const EIGHT = (fullHd: number) => made.processor({ threads: 8, fullHd });
/** From now on that computer has only this device, which was tested so many days after the others. */
const testedOn = (pc: Helper, days: number, its: HwMethodResult) =>
  reg.saveReport(pc.id, made.report([{ ...its, speed: { fullHd: { ...its.speed!.fullHd!, at: new Date(MEASURED + days * DAY).toISOString() } } }]));
/** Made into a small picture, which is another kind of film. */
const SMALL = { ...made.FULL_HD, maxHeight: 720, bitrate: 3000 };

test('a helper gets no films by its figure alone: after 6 days nothing, after 7 it is asked once to measure that device again', (t) => {
  assert.equal(againTiming.speedMs, 7 * DAY);
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [made.card({ fullHd: 10 }), EIGHT(0.6)]);
  day(6);
  filmStarts([pc]);
  assert.deepEqual(pc.toMeasure, []);
  for (const d of [7, 7, 8, 13.9]) {
    day(d);
    filmStarts([pc]);
    assert.deepEqual(pc.toMeasure, [['cpu']], `day ${d}`);
  }
  // It was measured then, and is no faster.
  reg.saveReport(pc.id, made.report([made.card({ fullHd: 10 }), { ...EIGHT(0.6), speed: { fullHd: { times: 0.6, at: new Date(MEASURED + 7.5 * DAY).toISOString(), others: 0 } } }]));
  day(14.4);
  filmStarts([pc]);
  assert.equal(pc.toMeasure.length, 1);
  day(14.5);
  filmStarts([pc]);
  assert.equal(pc.toMeasure.length, 2);
});

for (const [what, guest] of [['a helper', {}], ['an older one, which doesn\'t know the question', null]] as const) {
  test(`what films have shown keeps ${what} from getting films: after a week that goes, for this kind of film, and its test counts again`, (t) => {
    const day = clock(t);
    made.thisServer(t, [made.processor({ fullHd: 4 })]);
    const pc = made.helper(t, 'PC', [EIGHT(3)], { guest });
    const [[here], [its]] = [made.entriesOf(getDetectReport(false)!), pc.entries()];
    const [work, small] = [made.FULL_HD, SMALL].map((o) => filmWork(o, its));
    day(3);
    for (const [device, kind, speed] of [[its, work, 0.8], [its, small, 0.9]] as const) filmShows(device, kind, speed, another());
    day(4);
    filmShows(here, work, 1.2, another());
    const figures = () => [filmSpeed(its, work), filmSpeed(its, small), filmSpeed(here, work)];
    day(9.9);
    assert.equal(filmStarts([pc])[0].workerId, null);
    assert.deepEqual([pc.toMeasure, figures()], [[], [0.8, 0.9, 1.2]]);
    day(10);
    filmStarts([pc]);
    assert.deepEqual([pc.toMeasure, figures()], [[['cpu']], [3, 0.9, 1.2]]);
    assert.equal(filmStarts([pc])[0].workerId, pc.id, 'the next film goes there');
    writeFigures();
    assert.deepEqual(stored().films.map(({ device, work: { size } }) => [device, size]), [[its.physicalKey, 720], ['local:cpu', 1080]]);
  });
}

/** The same with the setting that a film goes over to when it can't keep up. */
const FASTER = { ...made.FULL_HD, faster: true };

test('films have shown how fast a device is with the faster setting: with a slower one it counts for no more than that, until newer films in that one have shown better', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 2.5 })]);
  const pc = made.helper(t, 'PC', [EIGHT(5), made.card({ fullHd: 12 })]);
  for (const its of pc.entries()) {
    const speeds = (...kinds: TranscodeOptions[]) => kinds.map((o) => Number(filmSpeed(its, filmWork(o, its)).toFixed(2)));
    const medium = { ...made.FULL_HD, preset: 'medium' };
    const others = [SMALL, { ...FASTER, hdr: true }, { ...made.FULL_HD, preset: 'ultrafast' }];
    const before = speeds(...others);
    day(1);
    for (let i = 0; i < 3; i++) filmShows(its, filmWork(FASTER, its), 1.05, another());
    assert.deepEqual(speeds(made.FULL_HD, medium, FASTER), [1.05, 1.05, 1.05], its.hw);
    assert.deepEqual(speeds(...others), before, 'other kinds of film');
    // (An older value in that setting itself.)
    day(0);
    filmShows(its, filmWork(made.FULL_HD, its), 2, another());
    day(1);
    assert.deepEqual(speeds(made.FULL_HD), [1.05], its.hw);
    day(2);
    for (let i = 0; i < 5; i++) filmShows(its, filmWork(made.FULL_HD, its), 2.2, another());
    assert.deepEqual(speeds(made.FULL_HD, FASTER, medium), [2.2, 1.05, 1.05], its.hw);
  }
});

test('the pages know of a computer without a speed test what films have shown there with the faster setting, when that is what counts; what is only assumed they never say', (t) => {
  made.thisServer(t, [made.processor({ fullHd: 2.5 })]);
  const [its] = made.helper(t, 'PC', [made.processor()]).entries();
  const speeds = (o = made.FULL_HD) => [knownSpeed, filmSpeed].map((speed) => speed(its, filmWork(o, its)));
  assert.deepEqual(speeds(), [null, 2]);
  // (With the film's own setting it is no faster than that. So it can still be what is assumed.)
  filmShows(its, filmWork(FASTER, its), 5, another());
  assert.deepEqual(speeds(), [null, 2]);
  for (let i = 0; i < 3; i++) filmShows(its, filmWork(FASTER, its), 0.84, another());
  assert.deepEqual(speeds(), [0.84, 0.84]);
  assert.equal(speeds(SMALL)[0], null, 'another kind of film');
});

for (const later of ['the faster setting', 'its own setting'] as const) {
  test(`what films have shown with the faster setting keeps a helper from getting films: a week after the latest value, which was in ${later}, both go, and the next film goes there`, (t) => {
    const day = clock(t);
    made.thisServer(t, [made.processor({ fullHd: 2.5 })]);
    const pc = made.helper(t, 'PC', [EIGHT(5)]);
    const [its] = pc.entries();
    const [own, faster] = [made.FULL_HD, FASTER].map((o) => filmWork(o, its));
    const figures = () => [filmSpeed(its, own), filmSpeed(its, faster)];
    assert.equal(filmStarts([pc])[0].workerId, pc.id);
    const [first, second] = later === 'the faster setting' ? [[own, 0.75], [faster, 1.05]] as const : [[faster, 1.05], [own, 0.75]] as const;
    day(1);
    filmShows(its, first[0], first[1], another());
    day(3);
    filmShows(its, second[0], second[1], another());
    for (const d of [3, 8, 9.9]) {
      day(d);
      assert.equal(filmStarts([pc])[0].workerId, null, `day ${d}`);
      assert.deepEqual([pc.toMeasure, figures()], [[], [0.75, 1.05]], `day ${d}`);
    }
    day(10);
    filmStarts([pc]);
    assert.deepEqual([pc.toMeasure, figures()], [[['cpu']], [5, 7]]);
    assert.equal(filmStarts([pc])[0].workerId, pc.id);
    writeFigures();
    assert.deepEqual(stored().films, []);
  });
}

for (const [what, shows] of [['in their own setting', ['own']], ['with the faster setting alone', ['faster']], ['in both, the faster one last', ['own', 'faster']], ['in both, their own last', ['faster', 'own']]] as const) {
  test(`films have shown too little of this server, ${what}: a slower computer gets the next ones until that is a week old, then it goes, and they begin here again by this server's own test`, (t) => {
    const day = clock(t);
    made.thisServer(t, [made.processor({ fullHd: 9 })]);
    const pc = made.helper(t, 'PC', [made.processor({ fullHd: 1.8 })]);
    const [here] = made.entriesOf(getDetectReport(false)!);
    const works = { own: filmWork(made.FULL_HD, here), faster: filmWork(FASTER, here), small: filmWork(SMALL, here) };
    const goes = () => (filmStarts([pc])[0].workerId ? 'PC' : 'here');
    assert.equal(goes(), 'here');
    filmShows(here, works.small, 0.7, another());
    shows.forEach((kind, i) => {
      day(1 + i);
      filmShows(here, works[kind], 0.6, another());
    });
    const last = shows.length;
    for (const d of [0, 1, 6.9]) {
      day(last + d);
      assert.deepEqual([goes(), filmSpeed(here, works.own)], ['PC', 0.6], `${d} days later`);
    }
    // (One that began here since, and was over before it had shown anything, puts nothing off.)
    noteChoice('film', here, made.FULL_HD, 'the best that is left');
    day(last + 7);
    assert.deepEqual([goes(), goes()], ['PC', 'here'], 'the first one brings it out');
    assert.deepEqual([filmSpeed(here, works.own), filmSpeed(here, works.faster).toFixed(2), filmSpeed(here, works.small)], [9, '12.60', 0.7], 'only what films of that kind have shown');
    writeFigures();
    assert.deepEqual([stored().films.map(({ work: { size } }) => size), pc.toMeasure], [[720], []]);
  });
}

test('a figure from a time to come, for that computer\'s clock is wrong: it is asked as well, and not again for a week', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [EIGHT(0.6)]);
  for (const [d, asked] of [[-300, 1], [-293.1, 1], [-293, 2]]) {
    day(d);
    filmStarts([pc]);
    assert.equal(pc.toMeasure.length, asked, `day ${d}`);
  }
});

test('a film that it gets begins the week anew for its kind; one of another kind doesn\'t, nor does one that another device of that computer gets', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [made.card({ fullHd: 10 }), EIGHT(0.6)]);
  const [graphics, cpu] = pc.entries();
  for (const [d, gets, opts, asked] of [[6, cpu, made.FULL_HD, 0], [12.8, graphics, made.FULL_HD, 0], [12.9, cpu, SMALL, 0], [13, cpu, made.FULL_HD, 1]] as const) {
    day(d);
    filmStarts([pc]);
    assert.equal(pc.toMeasure.length, asked, `day ${d}`);
    noteChoice(`film-${d}`, gets, opts, 'by the settings');
  }
});

test('a card gets a Full HD film every day, and one film in 4K HDR has shown too little: after a week that goes, its test is asked for once, and what the others have shown stays', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [made.card({ fullHd: 10, hdr4k: 4 })]);
  const [its] = pc.entries();
  const [work, hdr] = [made.FULL_HD, made.UHD_HDR].map((o) => filmWork(o, its));
  filmShows(its, hdr, 0.9, another());
  for (let d = 0; d < 10; d++) {
    day(d);
    const [first] = filmStarts([pc]);
    assert.equal(first.workerId, pc.id);
    noteChoice(`film-${d}`, first, made.FULL_HD, 'comfortable');
    filmShows(its, work, 8, another());
    filmStarts([pc], made.UHD_HDR);
    assert.deepEqual([pc.toMeasure, filmSpeed(its, hdr), filmSpeed(its, work)], d < 7 ? [[], 0.9, 8] : [[['pci:1']], 4, 8], `day ${d}`);
  }
});

test('a device has a test, or was asked for one, since its films have shown something: what they have shown goes after a week, and the newer test stands. Without that nothing happens', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [EIGHT(3)]);
  const [its] = pc.entries();
  const kinds = [made.FULL_HD, SMALL, { ...made.FULL_HD, sourceKbps: 40_000 }];
  const works = kinds.map((o) => filmWork(o, its));
  works.forEach((work, i) => {
    day(i);
    filmShows(its, work, 0.8, another());
  });
  testedOn(pc, 2.5, EIGHT(3));
  /** All three kinds are started on this day: which of them count by the test, and how often that was asked for. */
  const on = (d: number) => {
    day(d);
    for (const opts of kinds) filmStarts([pc], opts);
    return [works.map((work) => filmSpeed(its, work) > 0.8), pc.toMeasure.length];
  };
  assert.deepEqual([6.9, 7, 8, 8.9, 9].map(on), [[[false, false, false], 0], [[true, false, false], 0], [[true, true, false], 0], [[true, true, false], 0], [[true, true, true], 0]]);
  // Another one is asked for with the first of two kinds that are old enough, and not once more with the second one.
  works.forEach((work, i) => {
    day(10 + i);
    filmShows(its, work, 0.8, another());
  });
  assert.deepEqual([16.9, 17, 18, 19].map(on), [[[false, false, false], 0], [[true, false, false], 1], [[true, true, false], 1], [[true, true, true], 1]]);
  // By its test alone it is too slow for one kind: nothing happens before that is a week old, and that somebody has looked meanwhile puts nothing off.
  testedOn(pc, 20, EIGHT(1.2));
  assert.deepEqual([26.9, 27].map((d) => {
    day(d);
    filmStarts([pc]);
    return pc.toMeasure.length;
  }), [1, 2]);
});

test('what films have shown goes, and the test that stands is too low for that kind as well: a week later that is asked for, not as soon as the test is a week old', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [EIGHT(1.2)]);
  const [its] = pc.entries();
  const work = filmWork(made.FULL_HD, its);
  day(1);
  filmShows(its, work, 0.8, another());
  testedOn(pc, 5, EIGHT(1.2));
  assert.deepEqual([7.9, 8, 12, 14.9, 15].map((d) => {
    day(d);
    filmStarts([pc]);
    return [filmSpeed(its, work), pc.toMeasure.length];
  }), [[0.8, 0], [1.2, 0], [1.2, 0], [1.2, 0], [1.2, 1]]);
});

test('a processor of 24 threads that does Full HD at 14 times, and one film in 4K HDR at 60 pictures a second has shown 0.9: it counts by its test again, for which the assumed speed isn\'t enough', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.card({ fullHd: 10, hdr4k: 3 })]);
  const sport = { ...made.UHD_HDR, frameRate: 60 };
  // By its test it does that 2.38 times, and without any figure 0.68 times. The other one has 0.68 by its test as well.
  const [fast, slow] = [14, 4].map((fullHd) => made.helper(t, 'PC', [made.processor({ threads: 24, fullHd })]));
  const [work] = fast.entries().map((e) => filmWork(sport, e));
  const speeds = () => [fast, slow].map((pc) => filmSpeed(pc.entries()[0], work));
  filmShows(fast.entries()[0], work, 0.9, another());
  filmShows(slow.entries()[0], work, 0.5, another());
  for (const [d, asked, counts] of [[6.9, [], 0.9], [7, [['cpu']], 14 * 0.34 * 0.5]] as const) {
    day(d);
    filmStarts([fast, slow], sport);
    assert.deepEqual([fast.toMeasure, slow.toMeasure], [asked, []], `day ${d}`);
    isAbout(speeds()[0], counts, `day ${d}`);
    assert.equal(speeds()[1], 0.5, 'it wouldn\'t be enough by either');
  }
});

test('a computer is removed: nothing is left of when it got its last film or was asked, and of the others it is', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const [goes, stays, plays] = ['Goes', 'Stays', 'Plays'].map((name) => made.helper(t, name, [EIGHT(0.6)]));
  day(7);
  for (const pc of [plays, plays, goes]) noteChoice('film', pc.entries()[0], pc === goes ? SMALL : made.FULL_HD, 'by the settings');
  const asked = () => {
    filmStarts([goes, stays, plays]);
    return [goes, stays, plays].map((pc) => pc.toMeasure.length);
  };
  assert.deepEqual([asked(), asked()], [[1, 1, 0], [1, 1, 0]]);
  for (const pc of [goes, plays]) forgetFigures(`worker:${pc.id}:`);
  assert.deepEqual(asked(), [2, 1, 1]);
});

test('a helper that is full every evening is never asked: what its films leave is no fault of its figure', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const [full, idle] = [made.helper(t, 'Full', [EIGHT(2.4)]), made.helper(t, 'Idle', [EIGHT(1.2)])];
  for (let evening = 0.6; evening < 30; evening++) {
    day(evening);
    // (Only its place says here that a film is there, not that it has been chosen for one.)
    const film = made.takesPlace(t, full.entries()[0]);
    filmStarts([full]);
    jobLoad.delete(film);
    filmStarts([full]);
  }
  assert.deepEqual(full.toMeasure, []);
  // One that has as little by its figure is asked.
  filmStarts([idle]);
  assert.deepEqual(idle.toMeasure, [['cpu']]);
});

test('a helper with plenty to spare, but this server\'s card takes every film: it is never asked, and what films have shown there stays', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.card({ fullHd: 10 }), made.processor()]);
  const pc = made.helper(t, 'PC', [EIGHT(3)]);
  const [its] = pc.entries();
  const work = filmWork(made.FULL_HD, its);
  filmShows(its, work, 2, another());
  for (let d = 0; d < 30; d++) {
    day(d);
    assert.deepEqual(filmStarts([pc]).map((e) => [e.workerId, e.hw]).slice(0, 2), [[null, 'nvenc'], [pc.id, 'none']]);
  }
  assert.deepEqual([pc.toMeasure, filmSpeed(its, work)], [[], 2]);
});

test('a device that wouldn\'t do it well enough either way is never asked, one that would be just good enough is; above 1080p a processor needs more for that', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.card({ fullHd: 10, hdr4k: 3 })]);
  // Without a figure they count 0.68 and 1.36.
  const [four, eight] = [made.processor({ fullHd: 0.5 }), EIGHT(0.5)].map((processor) => made.helper(t, 'PC', [processor]));
  const [works, shown] = [[four, eight].map((pc) => filmWork(made.UHD_HDR, pc.entries()[0])), [0.4, 1.1]];
  [four, eight].forEach((pc, i) => filmShows(pc.entries()[0], works[i], shown[i], another()));
  day(30);
  filmStarts([four, eight], made.UHD_HDR);
  assert.deepEqual([four.toMeasure, eight.toMeasure], [[], [['cpu']]]);
  assert.deepEqual([four, eight].map((pc, i) => filmSpeed(pc.entries()[0], works[i])), [0.4, 0.5 * 0.34]);
});

test('a device whose test has failed, as with a full disk, is asked as well when something else keeps it out', (t) => {
  const day = clock(t);
  made.thisServer(t, [made.card({ fullHd: 20, hdr4k: 6 })]);
  const failed = (o: HwMethodResult, speed: HwSpeed): HwMethodResult => ({ ...o, speed });
  // For 4K HDR the first card counts 0.75 by its Full HD figure, and the second one has a figure; without any they count 2. The processor counts 4, and films
  // have shown less.
  const pcs = [failed(made.card(), figures(3, null)), failed(made.card(), figures(null, 0.8)), failed(EIGHT(1), figures(null))].map((device) => made.helper(t, 'PC', [device]));
  const [its] = pcs[2].entries();
  const work = filmWork(made.FULL_HD, its);
  filmShows(its, work, 0.6, another());
  for (const [d, asked] of [[6, []], [7, [['pci:1'], ['pci:1'], ['cpu']]]] as const) {
    day(d);
    filmStarts(pcs.slice(0, 2), made.UHD_HDR);
    filmStarts(pcs.slice(2));
    assert.deepEqual(pcs.flatMap((pc) => pc.toMeasure), asked, `day ${d}`);
  }
  assert.equal(filmSpeed(its, work), 4);
});

test('after a restart the week counts from the figure\'s own time', async (t) => {
  const day = clock(t);
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const pc = made.helper(t, 'PC', [EIGHT(3)]);
  const [its] = pc.entries();
  const work = filmWork(made.FULL_HD, its);
  day(3);
  const one = await restarted();
  one.filmShows(its, work, 0.8, another());
  one.writeFigures();
  for (const [d, asked, speed] of [[9.9, 0, 0.8], [10, 1, 3]]) {
    day(d);
    const next = await restarted();
    next.keptOut(its, work, 'speed');
    assert.deepEqual([pc.toMeasure.length, next.filmSpeed(its, work)], [asked, speed], `day ${d}`);
  }
});

test('that a figure has gone can\'t be written: it is gone all the same, and it is tried again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: MEASURED });
  made.thisServer(t, [made.processor({ fullHd: 4 })]);
  const [its] = made.helper(t, 'PC', [EIGHT(3)]).entries();
  const work = filmWork(made.FULL_HD, its);
  const one = await restarted();
  one.filmShows(its, work, 0.8, another());
  t.mock.timers.tick(7 * DAY);
  const isFree = diskIsFull(t);
  one.keptOut(its, work, 'speed');
  assert.deepEqual([one.filmSpeed(its, work), stored().films.length], [3, 1]);
  isFree();
  t.mock.timers.tick(60_000);
  assert.deepEqual(stored().films, []);
});
