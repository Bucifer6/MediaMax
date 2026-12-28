// How fast a device converts a kind of film (services/deviceSpeed.ts): what is worked out from the figures of a hardware test, what
// counts where there is none, and where a device's figures are looked up. Only figures: nothing is converted.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import type { HwDetectReport, HwMethodResult, HwSpeed } from '@mediamax/shared';

const { filmSpeed, workedOut } = await import('../src/services/deviceSpeed.ts');
type FilmWork = Parameters<typeof workedOut>[2];
const { resolveTarget } = await import('../src/services/gpuSelect.ts');
const { planCandidates } = await import('../src/services/hwdetect.ts');
const { getSettings } = await import('../src/services/settings.ts');
const { setDetectReport, workKind } = await import('../src/services/transcoder.ts');
const reg = await import('../src/services/workers/registry.ts');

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
