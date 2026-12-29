import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { HwDetectReport, HwMethodResult, ServerSettings, TranscodeTarget, TranscodeVideoCodec } from '@mediamax/shared';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';

const sel = await import('../src/services/gpuSelect.ts');
const { atWorkHere, configuredTargets, conditionsMatch, resolveTarget, entryCodec, planChain, jobLoad, SOFTWARE_ENTRY, buildChain, devicesOf, mbpsOf, otherConversion, worksOn } = sel;
const det = await import('../src/services/hwdetect.ts');
const { anotherCardFor, chainFor, encoderWorks, ffmpegVersionString, firstTarget, hasEncoder, setDetectReport, settleForm } = await import('../src/services/transcoder.ts');
const { getSettings, normaliseTargets, updateSettings } = await import('../src/services/settings.ts');
const { usesRule } = await import('../src/services/placing.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const { FULL_HD, UHD_HDR, card, helper, processor, report: madeReport, takesPlace, thisServer } = await import('./computers.ts');

type T = ServerSettings['transcoding'];
const base = (p: Partial<T> = {}): T => ({
  enabled: true, hwAccel: 'nvenc', vaapiDevice: '/dev/dri/renderD128', maxConcurrent: 4, defaultBitrate: 8000, preset: 'veryfast', threads: 0,
  segmentSeconds: 4, toneMapHdr: true, gpuIndex: 1, preferredCodecs: ['hevc', 'h264'], allowHevcEncoding: true, allowAv1Encoding: false, hardwareToneMapping: true, ...p,
});
const req = (p: Partial<Parameters<typeof conditionsMatch>[1]> = {}) => ({ operation: 'playback' as const, codec: 'h264' as const, hdr: false, sourceHeight: 1080, burnIn: false, userId: 'u1', libraryId: 'l1', ...p });
const method = (p: Partial<HwMethodResult>): HwMethodResult => ({
  id: 'x', hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex: 0, deviceName: 'RTX 3060', available: true, works: true, error: null,
  encode: { h264: { works: true, error: null, fps: 400, encoder: 'h264_nvenc' }, hevc: { works: true, error: null, fps: 300, encoder: 'hevc_nvenc' }, av1: { works: false, error: 'no', fps: null, encoder: 'av1_nvenc' } },
  decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 400, recommended: false, notes: [], ...p,
});
const report = (methods: HwMethodResult[]): HwDetectReport => ({
  ranAt: '', durationMs: 0, platform: 'linux', arch: 'x64', ffmpeg: { path: 'ffmpeg', version: null, hwaccels: [], encoders: [], filters: [] }, devices: [], methods,
  recommendation: { id: 'x', hwAccel: 'nvenc', device: null, gpuIndex: 0, reason: '' },
});

/* ------------------------------ entries ------------------------------ */

test('Basic mode is one entry from the hwAccel/device settings (none for software)', () => {
  assert.deepEqual(configuredTargets(base()).map((t) => [t.id, t.hwAccel, t.gpuIndex]), [['basic', 'nvenc', 1]]);
  assert.deepEqual(configuredTargets(base({ hwAccel: 'none' })), []);
  const adv = base({ mode: 'advanced', targets: [
    { id: 'a', enabled: true, hwAccel: 'nvenc', gpuIndex: 0 },
    { id: 'b', enabled: false, hwAccel: 'qsv', vaapiDevice: '/dev/dri/renderD129' },
    { id: 'c', enabled: true, hwAccel: 'vaapi', vaapiDevice: '/dev/dri/renderD128' },
  ] });
  assert.deepEqual(configuredTargets(adv).map((t) => t.id), ['a', 'c'], 'disabled entries are left out');
});

test('conditions: every listed condition must match; empty lists match anything', () => {
  assert.ok(conditionsMatch(undefined, req()));
  assert.ok(conditionsMatch({ operations: [] }, req()));
  assert.ok(conditionsMatch({ operations: ['live'] }, req({ operation: 'live' })));
  assert.ok(!conditionsMatch({ operations: ['live'] }, req()));
  assert.ok(conditionsMatch({ range: 'hdr' }, req({ hdr: true })));
  assert.ok(!conditionsMatch({ range: 'hdr' }, req()));
  assert.ok(!conditionsMatch({ range: 'sdr' }, req({ hdr: true })));
  assert.ok(conditionsMatch({ minSourceHeight: 1600 }, req({ sourceHeight: 2160 })));
  assert.ok(!conditionsMatch({ minSourceHeight: 1600 }, req({ sourceHeight: 1080 })));
  assert.ok(!conditionsMatch({ minSourceHeight: 1600 }, req({ sourceHeight: null })), 'unknown height does not pass a minimum');
  assert.ok(!conditionsMatch({ maxSourceHeight: 1080 }, req({ sourceHeight: 2160 })));
  assert.ok(conditionsMatch({ burnIn: 'with' }, req({ burnIn: true })));
  assert.ok(!conditionsMatch({ burnIn: 'without' }, req({ burnIn: true })));
  assert.ok(conditionsMatch({ userIds: ['u1', 'u2'] }, req()));
  assert.ok(!conditionsMatch({ userIds: ['u2'] }, req()));
  assert.ok(!conditionsMatch({ libraryIds: ['l2'] }, req()));
  assert.ok(!conditionsMatch({ libraryIds: ['l1'] }, req({ libraryId: null })), 'a library rule does not match Live TV');
});

test('an entry follows its device key when GPUs are renumbered', () => {
  const r = report([
    method({ id: 'nvenc:0', gpuIndex: 0, deviceKey: 'pci:0000:02:00.0', deviceName: 'RTX A2000' }),
    method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:0000:01:00.0', deviceName: 'RTX 3060' }),
  ]);
  const t: TranscodeTarget = { id: 'a', enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:0000:01:00.0', gpuIndex: 0 };
  const resolve = (x: TranscodeTarget, found: HwDetectReport | null) => resolveTarget(x, found, base(), 'linux');
  const rt = resolve(t, r);
  assert.equal(rt.gpuIndex, 1, 'the card moved from index 0 to 1');
  assert.equal(rt.method?.deviceName, 'RTX 3060');
  assert.equal(rt.physicalKey, 'local:pci:0000:01:00.0');
  assert.equal(rt.physicalLimit, 12, 'GeForce NVENC session cap');
  assert.equal(rt.label, 'RTX 3060');
  // Without a report (or a key) the stored index is used.
  assert.equal(resolve(t, null).gpuIndex, 0);
  // VA-API keys resolve to the current render node.
  const va = report([method({ id: 'vaapi:/dev/dri/renderD129', hwAccel: 'vaapi', device: '/dev/dri/renderD129', gpuIndex: null, deviceKey: 'pci:0000:00:02.0', deviceName: 'Intel iHD' })]);
  const v = resolve({ id: 'v', enabled: true, hwAccel: 'vaapi', deviceKey: 'pci:0000:00:02.0', vaapiDevice: '/dev/dri/renderD128' }, va);
  assert.equal(v.vaapiDevice, '/dev/dri/renderD129');
  assert.equal(v.physicalLimit, null);
  // Same GPU twice: one physical key.
  const q = resolve({ id: 'q', enabled: true, hwAccel: 'qsv', deviceKey: 'pci:0000:00:02.0' }, va);
  assert.equal(q.physicalKey, v.physicalKey);
  assert.equal(resolve({ id: 'n', enabled: true, hwAccel: 'nvenc', name: 'Live TV', gpuIndex: 0 }, null).label, 'Live TV');
});

test('entry codec: the wanted one when the entry allows and can encode it, else H.264', () => {
  const works = (c: string) => c !== 'av1';
  assert.equal(entryCodec('nvenc', 'hevc', works), 'hevc');
  assert.equal(entryCodec('nvenc', 'av1', works), 'h264');
  assert.equal(entryCodec('nvenc', 'hevc', works, ['h264']), 'h264');
  assert.equal(entryCodec('nvenc', 'hevc', works, ['hevc']), 'hevc');
  assert.equal(entryCodec('nvenc', 'h264', works, ['hevc']), null, 'only HEVC allowed, H.264 wanted');
  assert.equal(entryCodec('nvenc', 'h264', () => false), null, 'H.264 failed the hardware test');
  assert.equal(entryCodec('v4l2m2m', 'av1', () => true), 'h264', 'no AV1 encoder on V4L2');
});

test('an entry says when it may not or can\'t make H.264, for films that go down to that on their way', () => {
  const targets = [{}, { codecs: ['av1'] }, { codecs: ['h264', 'av1'] }].map((conditions, n) => ({ id: `${n}`, enabled: true, hwAccel: 'nvenc', conditions }) as TranscodeTarget);
  const list = (codec: TranscodeVideoCodec, works: (c: string) => boolean) => buildChain(
    base({ mode: 'advanced', targets }), { ...req(), codec },
    { report: null, codecWorks: (_, c) => works(c), load: jobLoad.view(), platform: 'linux' },
  ).chain.map((e) => [e.entryId, e.codec, e.noH264]);
  const last = [SOFTWARE_ENTRY, 'h264', undefined];
  assert.deepEqual(list('av1', () => true), [['0', 'av1', undefined], ['1', 'av1', true], ['2', 'av1', undefined], last]);
  assert.deepEqual(list('av1', (c) => c !== 'h264'), [['0', 'av1', true], ['1', 'av1', true], ['2', 'av1', true], last], 'it has failed the hardware test');
  assert.deepEqual(list('h264', () => true), [['0', 'h264', undefined], ['2', 'h264', undefined], last]);
});

/* ------------------------------ balancing ----------------------------- */

const E = (entryId: string, p: Record<string, unknown> = {}) => ({
  entryId, label: entryId, hw: 'nvenc' as const, vaapiDevice: '', gpuIndex: 0, workerId: null, physicalKey: `local:${entryId}`, physicalLimit: null,
  maxJobs: null, encoderProfile: 'default' as const, softwareDecode: true, onFailure: 'next' as const, codec: 'h264' as const, method: null, ...p,
});
const SW = E(SOFTWARE_ENTRY, { hw: 'none', physicalKey: 'local:cpu' });
const load = (entries: Record<string, number>, physical: Record<string, number> = {}) => ({ entry: (id: string) => entries[id] ?? 0, physical: (k: string) => physical[k] ?? 0 });

test('priority fills the first entry to its limit, then the next, then software', () => {
  const a = E('a', { maxJobs: 2 });
  const b = E('b', { maxJobs: 1 });
  const ids = (l: ReturnType<typeof load>) => planChain([a, b], l, 'priority', SW).map((x) => x.entryId);
  assert.deepEqual(ids(load({})), ['a', 'b', 'software']);
  assert.deepEqual(ids(load({ a: 2 })), ['b', 'software']);
  assert.deepEqual(ids(load({ a: 2, b: 1 })), ['software']);
  // No software fallback: full entries are still used rather than refusing the stream.
  assert.deepEqual(planChain([a, b], load({ a: 2, b: 1 }), 'priority', null).map((x) => x.entryId), ['a', 'b']);
});

test('the entry that wrote the header of a film has room for it when it is full, with the CPU as the last resort and without; it has to match like any other', () => {
  const targets = ['a', 'b', 'c'].map((id, gpuIndex) => ({ id, enabled: true, hwAccel: 'nvenc', gpuIndex, maxJobs: 1 }) as TranscodeTarget);
  const ids = (softwareFallback: boolean, full: string[], first: Partial<TranscodeTarget> = {}, wroteHeader?: (t: { entryId: string }) => boolean) => buildChain(
    base({ mode: 'advanced', softwareFallback, targets: [{ ...targets[0], ...first }, ...targets.slice(1)] }), req(),
    { report: null, codecWorks: () => true, load: load(Object.fromEntries(full.map((id) => [id, 1]))), platform: 'linux', wroteHeader },
  ).chain.map((e) => e.entryId);
  const a = (t: { entryId: string }) => t.entryId === 'a';
  assert.deepEqual(ids(true, ['a', 'b']), ['c', 'software']);
  assert.deepEqual(ids(true, ['a', 'b'], {}, a), ['a', 'c', 'software'], 'it alone');
  assert.deepEqual(ids(false, ['a', 'b']), ['c', 'a', 'b']);
  assert.deepEqual(ids(false, ['a', 'b'], {}, a), ['a', 'c', 'b']);
  assert.deepEqual(ids(true, ['a'], { enabled: false }, a), ['b', 'c', 'software']);
  assert.deepEqual(ids(true, ['a'], { conditions: { operations: ['live'] } }, a), ['b', 'c', 'software']);
});

test('a physical GPU limit is shared by every entry on that GPU', () => {
  const a = E('a', { physicalKey: 'local:pci:1', physicalLimit: 8 });
  const b = E('b', { physicalKey: 'local:pci:1', physicalLimit: 8 });
  assert.deepEqual(planChain([a, b], load({}, { 'local:pci:1': 8 }), 'priority', SW).map((x) => x.entryId), ['software']);
  assert.deepEqual(planChain([a, b], load({}, { 'local:pci:1': 7 }), 'priority', SW).map((x) => x.entryId), ['a', 'b', 'software']);
});

test('two GeForce cards share the PC\'s twelve films; a professional one beside them doesn\'t count', () => {
  const cards = [['one', 'NVIDIA GeForce RTX 3060'], ['two', 'NVIDIA GeForce RTX 4070'], ['pro', 'NVIDIA RTX A2000']];
  const found = report(cards.map(([id, deviceName], gpuIndex) => method({ id: `nvenc:${gpuIndex}`, gpuIndex, deviceName, deviceKey: `pci:${id}` })));
  /** The entries for the next film when the list has only these cards, on this server or on a worker. */
  const next = (ids: string[], workerId?: string) => buildChain(
    base({ mode: 'advanced', targets: ids.map((id) => ({ id, enabled: true, hwAccel: 'nvenc', deviceKey: `pci:${id}`, workerId })) }), { ...req(), remoteOk: true },
    { report: found, workerReport: () => found, workerOnline: () => true, codecWorks: () => true, load: jobLoad.view(), platform: 'linux' },
  ).chain;
  const films: string[] = [];
  const play = (id: string, count: number, workerId?: string) => {
    for (let n = 0; n < count; n++) {
      const { entryId, physicalKey, limitKey } = next([id], workerId)[0];
      assert.equal(entryId, id);
      films.push(`film-${films.length}`);
      jobLoad.set(films.at(-1)!, { entryId, physicalKey, limitKey });
    }
  };
  const names = (...of: Parameters<typeof next>) => next(...of).map((e) => e.entryId);
  try {
    play('pro', 13);
    play('one', 6);
    play('two', 5);
    assert.deepEqual(names(['one', 'two']), ['one', 'two', 'software'], 'one place is left, on either card');
    play('two', 1);
    assert.deepEqual(names(['one', 'two']), ['software']);
    assert.deepEqual(names(['one', 'two', 'pro']), ['pro', 'software']);
    // Another PC has twelve of its own.
    assert.deepEqual(names(['one', 'two'], 'w1'), ['one', 'two', 'software']);
    play('one', 6, 'w1');
    play('two', 6, 'w1');
    assert.deepEqual(names(['one', 'two'], 'w1'), ['software']);
    assert.deepEqual(names(['one', 'two'], 'w2'), ['one', 'two', 'software']);
  } finally {
    films.forEach((id) => jobLoad.delete(id));
  }
});

test('least-busy and proportional balancing', () => {
  const a = E('a', { maxJobs: 10 });
  const b = E('b', { maxJobs: 2 });
  assert.deepEqual(planChain([a, b], load({ a: 1, b: 0 }), 'least-busy', SW).map((x) => x.entryId), ['b', 'a', 'software']);
  assert.deepEqual(planChain([a, b], load({ a: 1, b: 1 }), 'least-busy', SW).map((x) => x.entryId), ['a', 'b', 'software'], 'ties keep the list order');
  // Proportional: a is at 3/10, b at 1/2.
  assert.deepEqual(planChain([a, b], load({ a: 3, b: 1 }), 'proportional', SW).map((x) => x.entryId), ['a', 'b', 'software']);
  assert.deepEqual(planChain([a, b], load({ a: 6, b: 1 }), 'proportional', SW).map((x) => x.entryId), ['b', 'a', 'software']);
});

test('job load registry counts running jobs per entry and per physical GPU', () => {
  jobLoad.set('j1', { entryId: 'a', physicalKey: 'local:pci:1' });
  jobLoad.set('j2', { entryId: 'b', physicalKey: 'local:pci:1' });
  jobLoad.set('j3', { entryId: 'a', physicalKey: 'local:pci:1' });
  const v = jobLoad.view();
  assert.equal(v.entry('a'), 2);
  assert.equal(v.physical('local:pci:1'), 3);
  jobLoad.delete('j1');
  jobLoad.delete('j2');
  jobLoad.delete('j3');
  assert.equal(jobLoad.view().entry('a'), 0);
});

/* ------------------------- what a device has to do ------------------------- */

/** Until the end of the test these conversions are there, on one card unless one says otherwise. Each has its number as the bitrate of its source. */
function conversions(t: TestContext, jobs: Record<number, Partial<Parameters<typeof jobLoad.set>[1]>>) {
  for (const [n, job] of Object.entries(jobs)) {
    jobLoad.set(`job-${n}`, { entryId: 'a', physicalKey: 'local:pci:1', workerId: null, work: work(Number(n)), ...job });
    t.after(() => jobLoad.delete(`job-${n}`));
  }
}
const work = (sourceKbps: number) => ({ codec: 'h264' as const, above1080: false, hdr: false, burnIn: false, preset: 'veryfast', fast: false, size: 1080, sourceKbps });
const numbers = (...of: Parameters<typeof worksOn>) => worksOn(...of).map((w) => w.sourceKbps);

test('a card that is in the list twice has the films of both entries to do', (t) => {
  conversions(t, { 1: { entryId: 'a' }, 2: { entryId: 'b' }, 3: { entryId: 'cpu', physicalKey: 'local:cpu' } });
  assert.deepEqual([numbers('local:pci:1'), numbers('local:cpu'), numbers('local:pci:2')], [[1, 2], [3], []]);
  assert.deepEqual(worksOn('local:cpu'), [work(3)]);
});

test('each quality of a film counts, also while it stands still; not one that its player has left, nor a film that waits for Play', (t) => {
  const film = {};
  let [wanted, waits] = [true, true];
  conversions(t, {
    1: { film, atWork: () => false, wanted: () => true },
    2: { film, wanted: () => wanted },
    3: { film: {}, prepared: () => waits },
    4: {},
  });
  assert.deepEqual(numbers('local:pci:1'), [1, 2, 4]);
  wanted = waits = false;
  assert.deepEqual(numbers('local:pci:1'), [1, 3, 4]);
});

test('what a start leaves behind isn\'t there for it: all of its own film, and what ends with it', (t) => {
  const film = {};
  conversions(t, { 1: { film }, 2: { film }, 3: { film: {} }, 4: {} });
  assert.deepEqual(numbers('local:pci:1', { film }), [3, 4]);
  assert.deepEqual(numbers('local:pci:1', { ending: (id) => id === 'job-3' }), [1, 2, 4]);
  assert.deepEqual(numbers('local:pci:1', { film, ending: (id) => id === 'job-4' }), [3]);
  assert.deepEqual(numbers('local:pci:1', {}), [1, 2, 3, 4], 'a channel is nobody\'s film');
});

test('a converted download and Play To have their device for as long as they run, also while they stand still', () => {
  const over = otherConversion('local:cpu', () => false, work(5));
  assert.deepEqual([numbers('local:cpu'), numbers('local:pci:1')], [[5], []]);
  over();
  assert.deepEqual(numbers('local:cpu'), []);
});

test('whether something is converted here just now: not on a helper, nor what stands still', (t) => {
  let [film, download] = [false, false];
  conversions(t, { 1: { workerId: 'one', physicalKey: 'worker:one:cpu', atWork: () => true }, 2: { atWork: () => film } });
  t.after(otherConversion('local:cpu', () => download, work(5)));
  assert.equal(atWorkHere(), false);
  film = true;
  assert.equal(atWorkHere(), true);
  [film, download] = [false, true];
  assert.equal(atWorkHere(), true);
  download = false;
  assert.equal(atWorkHere(), false);
});

test('the lines: what the films of one helper need, and those of all of them; none of this server\'s', (t) => {
  const film = {};
  conversions(t, {
    1: { workerId: 'one', physicalKey: 'worker:one:cpu', mbps: 20, film },
    2: { workerId: 'one', physicalKey: 'worker:one:pci:1', mbps: 9.5 },
    3: { workerId: 'two', physicalKey: 'worker:two:cpu', mbps: 60 },
    4: { mbps: 100 },
    5: { workerId: 'one', physicalKey: 'worker:one:cpu', mbps: 1000, prepared: () => true },
    6: { workerId: 'one', physicalKey: 'worker:one:cpu', mbps: 1000, wanted: () => false },
  });
  assert.deepEqual([mbpsOf('one'), mbpsOf('two'), mbpsOf('three'), mbpsOf(null)], [29.5, 60, 0, 89.5]);
  assert.deepEqual([mbpsOf('one', { film }), mbpsOf(null, { film, ending: (id) => id === 'job-3' })], [9.5, 9.5]);
});

/* --------------------------- device identity --------------------------- */

test('PCI addresses and Windows adapters are parsed into stable device keys', () => {
  assert.equal(det.normPci('00000000:01:00.0'), '0000:01:00.0');
  assert.equal(det.normPci('0000:00:02.0'), '0000:00:02.0');
  assert.equal(det.normPci('card0'), null);
  assert.deepEqual([...det.parseNvidiaPci('0, 00000000:01:00.0\n1, 00000000:02:00.0\n')], [[0, '0000:01:00.0'], [1, '0000:02:00.0']]);
  const w = det.parseWindowsAdapters('NVIDIA GeForce RTX 3060|PCI\\VEN_10DE&DEV_2504&SUBSYS_397D1462&REV_A1\\4&2283F6E1&0&0008\r\nMicrosoft Basic Display Adapter|ROOT\\BASICDISPLAY\\0000\r\nIntel(R) UHD Graphics 770|PCI\\VEN_8086&DEV_4680&SUBSYS_00000000&REV_0C\\3&11583659&0&10\r\n');
  assert.deepEqual(w.map((d) => [d.index, d.vendor, d.pciId]), [[0, 'nvidia', '10de:2504'], [1, 'intel', '8086:4680']]);
  assert.equal(det.deviceKeyOf(w[0]), 'pnp:PCI\\VEN_10DE&DEV_2504&SUBSYS_397D1462&REV_A1\\4&2283F6E1&0&0008');
  assert.deepEqual(det.parseWindowsAdapters('Name\r\nNVIDIA GeForce GTX 1050\r\n').map((d) => [d.name, d.pci]), [['NVIDIA GeForce GTX 1050', null]], 'wmic names only');
  assert.equal(det.deviceKeyOf({ kind: 'dri', path: '/dev/dri/renderD128', index: null, pci: '0000:00:02.0' }), 'pci:0000:00:02.0');
  assert.equal(det.deviceKeyOf({ kind: 'dri', path: '/dev/dri/renderD128', index: null, pci: null }), 'dri:/dev/dri/renderD128');
  assert.equal(det.deviceKeyOf(null, 'none'), 'cpu');
  const c = det.planCandidates('linux', [{ kind: 'nvidia', path: null, name: 'RTX 3060', driver: 'nvidia', vendor: 'nvidia', index: 0, pci: '0000:01:00.0' }], new Set(['h264_nvenc', 'libx264']));
  assert.equal(c.find((x) => x.hwAccel === 'nvenc')?.deviceKey, 'pci:0000:01:00.0');
  assert.equal(c.find((x) => x.hwAccel === 'none')?.deviceKey, 'cpu');
});

test('a card\'s driver is read beside its address, and on Windows how Vibe runs', () => {
  const three = '0, 00000000:01:00.0, 560.35.03\n1, 00000000:02:00.0, [N/A]\n';
  assert.deepEqual([...det.parseNvidiaPci(three)], [[0, '0000:01:00.0'], [1, '0000:02:00.0']]);
  assert.deepEqual([...det.parseNvidiaDrivers(three)], [[0, '560.35.03']], 'only what is known');
  assert.deepEqual([...det.parseNvidiaDrivers('0, 00000000:01:00.0\n')], []);

  const [NVIDIA, INTEL] = ['PCI\\VEN_10DE&DEV_2504&SUBSYS_397D1462&REV_A1\\4&2283F6E1&0&0008', 'PCI\\VEN_8086&DEV_4680&SUBSYS_00000000&REV_0C\\3&11583659&0&10'];
  const said = `session|0\r\nNVIDIA GeForce RTX 3060|${NVIDIA}|32.0.15.6094\r\nIntel(R) UHD Graphics 770|${INTEL}|\r\n`;
  assert.deepEqual(det.parseWindowsAdapters(said).map((d) => [d.index, d.name, d.pci, d.driverVersion]), [[0, 'NVIDIA GeForce RTX 3060', NVIDIA, '32.0.15.6094'], [1, 'Intel(R) UHD Graphics 770', INTEL, null]]);
  assert.deepEqual([said, said.replace('|0', '|2'), 'NVIDIA GeForce GTX 1050|x'].map(det.parseRunsIn), ['background', 'desktop', null]);
});

test('on Windows NVIDIA\'s number counts only its own cards', () => {
  const INTEL = 'Intel(R) UHD Graphics 770|PCI\\VEN_8086&DEV_4680&SUBSYS_00000000&REV_0C\\3&11583659&0&10';
  const NVIDIA = 'NVIDIA GeForce RTX 3060|PCI\\VEN_10DE&DEV_2504&SUBSYS_397D1462&REV_A1\\4&2283F6E1&0&0008';
  const numbers = (...adapters: string[]) => det.planCandidates('win32', det.parseWindowsAdapters(adapters.join('\r\n')), new Set(['h264_nvenc'])).filter((c) => c.hwAccel === 'nvenc');
  const [nv, ...more] = numbers(INTEL, NVIDIA);
  assert.deepEqual([nv.gpuIndex, nv.cudaIndex, more.length], [1, 0, 0]);
  // What is stored keeps its meaning: the place among all graphics cards. Only the command gets the other number.
  const n: TranscodeTarget = { id: 'n', enabled: true, hwAccel: 'nvenc', gpuIndex: 1 };
  const found = method({ id: 'nvenc:1', gpuIndex: nv.gpuIndex, cudaIndex: nv.cudaIndex, deviceKey: nv.deviceKey });
  const rt = resolveTarget(n, report([found]), base(), 'win32');
  assert.deepEqual([rt.gpuIndex, rt.physicalKey], [0, `local:${nv.deviceKey}`]);
  assert.equal(resolveTarget(n, report([{ ...found, deviceKey: null }]), base(), 'win32').physicalKey, 'local:nvidia:1');
  // A virtual display is offered as well, since its maker isn't known: after NVIDIA's own.
  const both = numbers('Parsec Virtual Display Adapter|ROOT\\DISPLAY\\0000', INTEL, NVIDIA);
  assert.deepEqual(both.map((c) => [c.deviceName, c.gpuIndex, c.cudaIndex]), [['Parsec Virtual Display Adapter', 0, 1], ['NVIDIA GeForce RTX 3060', 2, 0]]);
});

/** An NVENC method of a Windows PC. Versions that tested a card with its place among all graphics cards say no `cudaIndex`. */
const adapter = (gpuIndex: number, deviceName: string, works: boolean, cudaIndex?: number): HwMethodResult => {
  const m = method({ id: `nvenc:${gpuIndex}`, gpuIndex, deviceName, deviceKey: `pnp:${deviceName}`, ...(cudaIndex !== undefined ? { cudaIndex } : {}) });
  const failed = { works: false, error: 'Cannot load the device', fps: null };
  return works ? m : { ...m, ...failed, encode: { h264: { ...m.encode.h264, ...failed }, hevc: { ...m.encode.hevc, ...failed }, av1: m.encode.av1 } };
};
const DISPLAY = 'Parsec Virtual Display Adapter';
const GEFORCE = 'NVIDIA GeForce RTX 3060';
const BOTH = [adapter(0, DISPLAY, false, 1), adapter(1, GEFORCE, true, 0)];
const inBasic = (gpuIndex: number) => base({ mode: 'basic', gpuIndex });
const inAdvanced = (t: Partial<TranscodeTarget>) => base({ mode: 'advanced', targets: [{ id: 'a', enabled: true, hwAccel: 'nvenc', ...t }] });
/** What a film is offered when hardware detection has found `methods`: on this computer, or on a worker when the entry has one. */
const offered = (t: T, methods: HwMethodResult[], platform = 'win32', otherPlatform = platform) => {
  const found = { ...report(methods), platform };
  const { chain, skipped } = buildChain(t, req({ codec: 'hevc', remoteOk: true }), {
    report: found, workerReport: () => found, workerOnline: () => true, platform: otherPlatform, codecWorks: (rt, c) => rt.method?.encode[c].works ?? true, load: load({}),
  });
  return { chain: chain.filter((e) => e.entryId !== SOFTWARE_ENTRY), skipped };
};

test('on Windows an NVENC choice that points to a virtual display is the NVIDIA card that passed its test', () => {
  const [card] = offered(inBasic(0), BOTH).chain;
  assert.deepEqual([card.label, card.gpuIndex, card.physicalKey, card.physicalLimit, card.limitKey, card.codec], [GEFORCE, 0, `local:pnp:${GEFORCE}`, 12, 'local:nvenc', 'hevc']);
  // It is that card in everything, as if it had been chosen itself.
  assert.deepEqual(offered(inBasic(0), BOTH), offered(inBasic(1), BOTH));
  const byKey = (n: number) => inAdvanced({ deviceKey: BOTH[n].deviceKey });
  assert.equal(offered(byKey(0), BOTH).chain[0]?.physicalKey, `local:pnp:${GEFORCE}`);
  assert.deepEqual(offered(byKey(0), BOTH), offered(byKey(1), BOTH));
  // Cards whose key isn't known go by their place.
  const keyless = BOTH.map((m) => ({ ...m, deviceKey: null }));
  assert.equal(offered(inAdvanced({ deviceKey: BOTH[0].deviceKey, gpuIndex: 0 }), keyless).chain[0]?.physicalKey, 'local:nvidia:1');
  // A professional card has no limit, and the first one that passed is taken.
  const [pro] = offered(inBasic(0), [BOTH[0], adapter(1, GEFORCE, false, 0), adapter(2, 'NVIDIA RTX A2000', true, 1)]).chain;
  assert.deepEqual([pro.label, pro.gpuIndex, pro.physicalLimit, pro.limitKey], ['NVIDIA RTX A2000', 1, null, undefined]);
  // On a worker it is the worker's system that counts.
  const there = { deviceKey: BOTH[0].deviceKey, workerId: 'w1' };
  assert.equal(offered(inAdvanced(there), BOTH, 'win32', 'linux').chain[0]?.physicalKey, `worker:w1:pnp:${GEFORCE}`);
  assert.deepEqual(offered(inAdvanced(there), BOTH, 'linux', 'win32').chain, []);
});

test('an NVENC choice stays where it is when its own test passed, or when it is a card of its own', () => {
  // As an older worker finds it, which tests with the places: the virtual display's is the first NVIDIA card. With two of those
  // the next place is a card as well.
  for (const others of [[adapter(1, GEFORCE, false)], [adapter(1, GEFORCE, true), adapter(2, 'NVIDIA GeForce GTX 1050', false)]]) {
    const older = [adapter(0, DISPLAY, true), ...others];
    for (const t of [inBasic(0), inAdvanced({ deviceKey: older[0].deviceKey })]) {
      assert.deepEqual(offered(t, older).chain.map((e) => [e.label, e.gpuIndex, e.physicalKey]), [[DISPLAY, 0, `local:pnp:${DISPLAY}`]]);
    }
  }
  // A card that failed says so, whatever another one can do; so does a virtual display with nothing to go to.
  const failed = /h264_nvenc failed the hardware test/;
  for (const methods of [[adapter(0, GEFORCE, false, 0), adapter(1, 'NVIDIA GeForce GTX 1050', true, 1)], [BOTH[0], adapter(1, GEFORCE, false, 0)], [BOTH[0]]]) {
    const { chain, skipped } = offered(inBasic(0), methods);
    assert.deepEqual([chain, skipped.length], [[], 1]);
    assert.match(skipped[0], failed);
  }
});

test('on Windows an NVENC choice that names no result is the first NVIDIA card that passed its test', () => {
  const at = (t: T, methods: HwMethodResult[]) => offered(t, methods).chain.map((e) => [e.label, e.gpuIndex, e.physicalKey]);
  const [INTEL_FIRST, ALONE] = [[adapter(1, GEFORCE, true, 0)], [adapter(0, GEFORCE, true, 0)]];
  const CARD = [GEFORCE, 0, `local:pnp:${GEFORCE}`];
  // On [Intel, NVIDIA] nothing stands at place 0 for NVENC: that is NVIDIA's own number, as it was stored before there were places.
  assert.deepEqual(at(inBasic(0), INTEL_FIRST), [CARD]);
  assert.deepEqual(offered(inBasic(0), INTEL_FIRST), offered(inBasic(1), INTEL_FIRST), 'it is that card in everything');
  // Its place was stored, and Windows lists the cards in another order now, or the processor's own graphics are switched off.
  assert.deepEqual(at(inBasic(1), ALONE), [CARD]);
  // The card of an entry has been taken out.
  const TWO = [adapter(0, 'NVIDIA GeForce GTX 1050', false, 0), adapter(2, GEFORCE, true, 1)];
  assert.deepEqual(at(inAdvanced({ deviceKey: 'pnp:gone', gpuIndex: 1 }), TWO), [[GEFORCE, 1, `local:pnp:${GEFORCE}`]], 'the first one that works');
  // On a worker its system counts, and it gets the card's place.
  const there = offered(inAdvanced({ gpuIndex: 0, workerId: 'w1' }), [adapter(1, GEFORCE, true)], 'win32', 'linux').chain;
  assert.deepEqual(there.map((e) => [e.gpuIndex, e.physicalKey]), [[1, `worker:w1:pnp:${GEFORCE}`]]);

  // Nothing else is taken for it: a card that failed or hasn't been tried, a display.
  const nobody = [['NVIDIA NVENC', 0, 'local:nvidia:0']];
  for (const m of [adapter(1, GEFORCE, false, 0), waits(adapter(1, GEFORCE, true, 0)), adapter(1, DISPLAY, true, 0)]) assert.deepEqual(at(inBasic(0), [m]), nobody);
  assert.deepEqual(at(inBasic(0), []), nobody);
  // Nor is another card on Linux, where the place is NVIDIA's number, or in another way of converting.
  assert.deepEqual(offered(inBasic(0), INTEL_FIRST, 'linux').chain.map((e) => e.method), [null]);
  const amd = method({ id: 'amf:1', hwAccel: 'amf', gpuIndex: 1, deviceName: 'AMD Radeon RX 6600', deviceKey: 'pnp:amd' });
  assert.deepEqual(offered(base({ mode: 'basic', hwAccel: 'amf', gpuIndex: 0 }), [amd]).chain.map((e) => [e.physicalKey, e.method]), [['local:windows-gpu:0', null]]);
});

/** The same card before its turn in a hardware test has come. */
const waits = (m: HwMethodResult): HwMethodResult => {
  const none = { works: false, error: 'not tested', fps: null, skipped: true };
  return { ...m, works: false, error: 'not tested', incomplete: true, encode: { h264: { ...m.encode.h264, ...none }, hevc: { ...m.encode.hevc, ...none }, av1: { ...m.encode.av1, ...none } } };
};

test('a card that hasn\'t been tried yet has no result', () => {
  const card = method({ deviceKey: 'pci:0000:01:00.0' });
  const entry: TranscodeTarget = { id: 'a', enabled: true, hwAccel: 'nvenc', deviceKey: card.deviceKey, gpuIndex: 0 };
  const as = (m: HwMethodResult[] | null, platform = 'linux', t = entry) => resolveTarget(t, m && report(m), base(), platform);
  assert.equal(as([waits(card)]).method, null);
  assert.deepEqual(as([waits(card)]), as(null), 'as without a report');
  assert.equal(as([waits(card)]).physicalKey, 'local:pci:0000:01:00.0');
  // One that was tried and hung has failed; one that hung later works.
  const hung = { ...card, works: false, incomplete: true, encode: { ...card.encode, h264: { ...card.encode.h264, works: false, error: 'Timed out after 20s' } } };
  assert.equal(as([hung]).method, hung);
  const half = { ...card, incomplete: true };
  assert.equal(as([half]).method, half);

  // On Windows a choice goes from a virtual display to the NVIDIA card when the one has failed and the other has passed.
  const display: TranscodeTarget = { id: 'a', enabled: true, hwAccel: 'nvenc', deviceKey: BOTH[0].deviceKey, gpuIndex: 0 };
  const there = (methods: HwMethodResult[]) => as(methods, 'win32', display);
  assert.deepEqual([there(BOTH).label, there([{ ...BOTH[0], incomplete: true }, BOTH[1]]).label], [GEFORCE, GEFORCE]);
  assert.deepEqual(there([waits(BOTH[0]), BOTH[1]]), as(null, 'win32', display), 'the display has not failed');
  assert.equal(there([BOTH[0], waits(BOTH[1])]).method, BOTH[0], 'the card has not passed');

  // NVIDIA's own number for it is known all the same: a film that begins before its turn goes to that card, and not to the next one.
  const second = waits(adapter(1, GEFORCE, true, 0));
  for (const [deviceKey, key] of [[second.deviceKey, `local:pnp:${GEFORCE}`], [undefined, 'local:nvidia:1']]) {
    const t: TranscodeTarget = { id: 'a', enabled: true, hwAccel: 'nvenc', deviceKey, gpuIndex: 1 };
    const { gpuIndex, method: result, physicalKey } = as([second], 'win32', t);
    assert.deepEqual([gpuIndex, result, physicalKey], [0, null, key]);
    assert.equal(as(null, 'win32', t).gpuIndex, 1, 'without a report nobody knows it');
  }
});

test('in Basic too', { skip: !hasEncoder('hevc_nvenc') && 'no hevc_nvenc' }, () => {
  const before = getSettings().transcoding;
  const failed = { ...method({}), works: false, encode: { ...method({}).encode, hevc: { works: false, error: 'no', fps: null, encoder: 'hevc_nvenc' } } };
  try {
    updateSettings({ transcoding: { ...before, mode: 'basic', hwAccel: 'nvenc', gpuIndex: 0 } });
    setDetectReport(report([failed]));
    assert.equal(encoderWorks('nvenc', 'hevc'), false);
    setDetectReport(report([waits(method({}))]));
    assert.equal(encoderWorks('nvenc', 'hevc'), true, 'nobody knows better yet, so it is tried');
  } finally {
    setDetectReport(null);
    updateSettings({ transcoding: before });
  }
});

test('which codecs NVENC has in Basic follows the same card', { skip: !hasEncoder('hevc_nvenc') && 'no hevc_nvenc' }, () => {
  const before = getSettings().transcoding;
  const { platform } = process;
  try {
    updateSettings({ transcoding: { ...before, mode: 'basic', hwAccel: 'nvenc', gpuIndex: 0 } });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    setDetectReport(report(BOTH));
    assert.equal(encoderWorks('nvenc', 'hevc'), true);
    setDetectReport(report([BOTH[0], adapter(1, GEFORCE, false, 0)]));
    assert.equal(encoderWorks('nvenc', 'hevc'), false);
  } finally {
    Object.defineProperty(process, 'platform', { value: platform });
    setDetectReport(null);
    updateSettings({ transcoding: before });
  }
});

/* ------------------------------ settings ------------------------------ */

test('settings keep only valid transcoding entries', () => {
  const out = normaliseTargets([
    { id: 'a', enabled: true, hwAccel: 'nvenc', name: '  RTX  ', maxJobs: '3', encoderProfile: 'quality', onFailure: 'stop', conditions: { operations: ['live', 'bogus'], codecs: ['hevc', 'vp9'], range: 'hdr', minSourceHeight: '1600', burnIn: 'nope', userIds: ['u1', 'u1', 'bad id!'] } },
    { id: 'a', enabled: false, hwAccel: 'qsv', gpuIndex: 99, qsvApi: 'dxva2' },
    { hwAccel: 'cuda' },
    null,
  ] as any);
  assert.equal(out.length, 2);
  assert.deepEqual({ ...out[0] }, {
    id: 'a', enabled: true, hwAccel: 'nvenc', name: 'RTX', maxJobs: 3, encoderProfile: 'quality', softwareDecode: true, onFailure: 'stop',
    // No operations: Live TV is copied, never encoded, so a "Live TV only" condition would make an entry unusable.
    conditions: { codecs: ['hevc'], range: 'hdr', minSourceHeight: 1600, userIds: ['u1'] },
  });
  assert.notEqual(out[1].id, 'a', 'duplicate ids get a new one');
  assert.equal(out[1].gpuIndex, 15);
  assert.equal(out[1].qsvApi, 'dxva2');
  const prev = getSettings().transcoding;
  try {
    updateSettings({ transcoding: { ...prev, mode: 'expert' as any, balancing: 'random' as any, softwareFallback: false, targets: out } });
    const t = getSettings().transcoding;
    assert.equal(t.mode, 'basic');
    assert.equal(t.balancing, 'priority');
    assert.equal(t.softwareFallback, false);
    assert.equal(t.targets?.length, 2);
    updateSettings({ transcoding: { ...prev, balancing: 'automatic' } });
    assert.equal(getSettings().transcoding.balancing, 'automatic');
  } finally {
    updateSettings({ transcoding: prev });
  }
});

test('the server says which ways of balancing it knows, for an app that is newer or older: each of them is stored as it is, any other one as the order of the list', async (t) => {
  const { buildApp } = await import('../src/app.ts');
  const { createUser, issueToken } = await import('../src/services/auth.ts');
  const app = await buildApp();
  const prev = getSettings().transcoding;
  t.after(async () => {
    updateSettings({ transcoding: prev });
    await app.close();
  });
  const { id } = await createUser({ username: 'admin-of-the-list', password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(id, { deviceId: id, deviceName: 'Phone', platform: 'ios' });
  const answer = (await app.inject({ url: '/api/v1/admin/transcoding/load', headers: { authorization: `Bearer ${token}` } })).json();
  assert.deepEqual(answer, { counts: {}, balancings: ['automatic', 'priority', 'least-busy', 'proportional'] });
  const stored = [...answer.balancings, 'random'].map((balancing) => {
    updateSettings({ transcoding: { ...prev, balancing } });
    return getSettings().transcoding.balancing;
  });
  assert.deepEqual(stored, [...answer.balancings, 'priority']);
});

test('CPU fallback off: when no entry\'s conditions match, the entries are used rather than this server\'s CPU', () => {
  const t = base({ mode: 'advanced', softwareFallback: false, targets: [{ id: 'live', enabled: true, hwAccel: 'nvenc', gpuIndex: 0, conditions: { operations: ['live'] } }] });
  const deps = { report: null, codecWorks: () => true, load: load({}), platform: 'linux' };
  assert.deepEqual(buildChain(t, req(), deps as any).chain.map((e) => e.entryId), ['live']);
  // With CPU fallback on, unmatched transcodes still go to the CPU.
  assert.deepEqual(buildChain({ ...t, softwareFallback: true }, req(), deps as any).chain.map((e) => e.entryId), ['software']);
});

/* -------------------------- who stands for choice by the rule -------------------------- */

/** The names of a chain's entries: "server nvenc", "A none", "last resort". */
const named = (chain: ResolvedTarget[], names: Record<string, string> = {}) =>
  chain.map((e) => (e.entryId === SOFTWARE_ENTRY ? 'last resort' : `${e.workerId ? names[e.workerId] ?? e.workerId : 'server'} ${e.hw}`));
/** This server has a small card, which a helper's good one is faster than. */
const SMALL = [card({ fullHd: 4 }), processor({ fullHd: 1.2 })];
const GOOD = [card({ fullHd: 10 }), processor({ fullHd: 2.5 })];
const BASIC = { mode: 'basic', hwAccel: 'nvenc', gpuIndex: 0 } as const;
const transcoding = () => getSettings().transcoding;

test('the devices of a computer: its processor, and each card that passed its test by the best of its methods', () => {
  const its = madeReport([
    card({ key: 'pci:nvidia' }), card({ key: 'pci:broken', gpuIndex: 1, works: false }),
    card({ hw: 'vaapi', key: 'pci:intel', id: 'vaapi:/dev/dri/renderD128', device: '/dev/dri/renderD128' }), card({ hw: 'qsv', key: 'pci:intel', id: 'qsv:/dev/dri/renderD128', device: '/dev/dri/renderD128' }),
    processor(),
  ]);
  assert.deepEqual(devicesOf(its, 'w1').map((x) => [x.id, x.workerId, x.deviceKey]), [['w1:nvenc:0', 'w1', 'pci:nvidia'], ['w1:qsv:/dev/dri/renderD128', 'w1', 'pci:intel'], ['w1:none:default', 'w1', 'cpu']]);
  assert.deepEqual(devicesOf(its, null).map((x) => [x.id, x.workerId]), [['local:nvenc:0', null], ['local:qsv:/dev/dri/renderD128', null], ['local:none:default', null]]);
  assert.deepEqual(devicesOf(its, 'w1').map((x) => resolveTarget(x, its, base(), 'linux').method?.id), ['nvenc:0', 'qsv:/dev/dri/renderD128', 'none:default'], 'each names the result that it was made of');
  // One that nobody knows a key of goes by its place.
  const keyless = madeReport([{ ...card({ gpuIndex: 1 }), deviceKey: null }]);
  assert.deepEqual(devicesOf(keyless, 'w1').map((x) => resolveTarget(x, keyless, base(), 'linux').physicalKey), ['worker:w1:nvidia:1']);
  assert.deepEqual(devicesOf(null, 'w1'), []);
});

test('Basic: films go by the rule only while a computer is there that somebody has chosen for it', (t) => {
  thisServer(t, SMALL, BASIC);
  const chain = () => chainFor(FULL_HD).chain;
  const alone = chain();
  assert.deepEqual(named(alone), ['server nvenc', 'last resort']);
  const a = helper(t, 'A', GOOD);
  const now = () => [usesRule(transcoding()), named(chain(), { [a.id]: 'A' })];
  const asEver = [false, ['server nvenc', 'last resort']];
  assert.deepEqual(now(), asEver, 'nobody has chosen anything for it');
  setUse(a.id, 'never');
  assert.deepEqual(now(), asEver, 'never');
  setUse(a.id, 'auto');
  assert.deepEqual(now(), [true, ['A nvenc', 'server nvenc', 'A none', 'last resort']]);
  a.leaves();
  assert.deepEqual(now(), asEver, 'it is away');
  assert.deepEqual(chain(), alone, 'exactly as without it');
  a.comes();
  assert.equal(usesRule(transcoding()), true);
  setUse(a.id, 'busy');
  assert.deepEqual(now(), [true, ['server nvenc', 'A nvenc', 'A none', 'last resort']], 'only when nobody else does it comfortably');
});

test('Basic: while its only helper is away this server chooses as without it, also when that still has a film', (t) => {
  thisServer(t, [card({ fullHd: 4 }), processor({ fullHd: 2.5 })], BASIC);
  const a = helper(t, 'A', GOOD, { use: 'auto' });
  takesPlace(t, a.entries()[0]);
  const [own] = chainFor(FULL_HD).chain.filter((e) => e.entryId === 'basic');
  for (let n = 0; n < 2; n++) takesPlace(t, own);
  const now = () => [usesRule(transcoding()), named(chainFor(FULL_HD).chain, { [a.id]: 'A' })];
  assert.deepEqual(now(), [true, ['A nvenc', 'A none', 'last resort', 'server nvenc']], 'the rule would give the third film to this server\'s processor');
  a.leaves();
  assert.deepEqual([now(), mbpsOf(a.id) > 0], [[false, ['server nvenc', 'last resort']], true]);
});

test('Basic: a helper that is paused, in use or on battery gets nothing new', (t) => {
  thisServer(t, SMALL, BASIC);
  const a = helper(t, 'A', GOOD, { use: 'auto' });
  for (const guest of [{ paused: true }, { inUse: true, onlyWhenUnused: true }, { battery: true }]) {
    a.is(guest);
    const { chain, skipped } = chainFor(FULL_HD);
    assert.deepEqual(named(chain), ['server nvenc', 'last resort'], JSON.stringify(guest));
    assert.deepEqual(skipped, ['A · NVIDIA GeForce RTX 3060: takes no films just now', 'A · CPU (a processor, 4 threads): takes no films just now']);
  }
  a.is({});
  assert.equal(firstTarget(FULL_HD).workerId, a.id);
});

test('two films in 4K HDR at the same moment, and a helper with 2 GB free: one of them goes there', (t) => {
  thisServer(t, SMALL, BASIC);
  const a = helper(t, 'A', GOOD, { use: 'auto', guest: { freeMemory: 2e9 } });
  const first = firstTarget(UHD_HDR);
  assert.equal(first.workerId, a.id);
  takesPlace(t, first, UHD_HDR);
  const { chain, skipped } = chainFor(UHD_HDR);
  assert.deepEqual(named(chain), ['server nvenc', 'last resort']);
  assert.deepEqual(skipped, ['A · NVIDIA GeForce RTX 3060: has too little free memory', 'A · CPU (a processor, 4 threads): has too little free memory']);
});

test('another quality of a film has its machine for itself, as far as that film goes', (t) => {
  thisServer(t, [processor({ fullHd: 1.7 })], { mode: 'basic', hwAccel: 'none' });
  const a = helper(t, 'A', [processor({ fullHd: 1.6 })], { use: 'auto' });
  const film = { ...FULL_HD, film: {} as TranscodeOptions['film'] };
  takesPlace(t, firstTarget(film), film);
  assert.deepEqual([firstTarget(film).workerId, firstTarget(FULL_HD).workerId], [a.id, null], 'only another film finds one there');
});

test('what no worker could convert goes by the list, and in Basic to this server alone', (t) => {
  thisServer(t, SMALL, BASIC);
  const a = helper(t, 'A', GOOD, { use: 'auto' });
  const only = (o: Partial<TranscodeOptions>) => named(chainFor({ ...FULL_HD, ...o }).chain, { [a.id]: 'A' });
  const kinds: [string, Partial<TranscodeOptions>][] = [
    ['Live TV', { mode: 'live', durationSec: null }], ['a film from an address', { input: 'http://provider/film.mkv' }], ['repackaged', { mode: 'remux', videoCopy: true }], ['with no known end', { durationSec: null }],
    ['text subtitles drawn in', { burnSubtitle: { kind: 'external', file: '/films/film.srt' } }],
  ];
  assert.equal(only({})[0], 'A nvenc', 'any other film is for the helper');
  for (const [what, o] of kinds) assert.deepEqual(only(o), ['server nvenc', 'last resort'], what);
  // Automatic is the order of the list for them.
  const list = [{ id: 'cpu', enabled: true, hwAccel: 'none' as const }, { id: 'theirs', enabled: true, hwAccel: 'nvenc' as const, deviceKey: 'pci:1', workerId: a.id }, { id: 'card', enabled: true, hwAccel: 'nvenc' as const, deviceKey: 'pci:1' }];
  updateSettings({ transcoding: { ...transcoding(), mode: 'advanced', balancing: 'automatic', targets: list } });
  assert.deepEqual(only({}), ['A nvenc', 'server nvenc', 'server none', 'last resort']);
  for (const [what, o] of kinds) assert.deepEqual(only(o), ['server none', 'server nvenc', 'last resort'], what);
  updateSettings({ transcoding: { ...transcoding(), softwareFallback: false, targets: [list[1]] } });
  for (const [what, o] of kinds) assert.deepEqual(only(o), ['last resort'], `${what}, and only the helper is in the list`);
  // With the other ways of balancing the list is all that counts, and a film with no known end can be converted elsewhere.
  for (const balancing of ['priority', 'least-busy', 'proportional'] as const) {
    updateSettings({ transcoding: { ...transcoding(), softwareFallback: true, balancing, targets: list } });
    for (const [what, o] of kinds) assert.deepEqual(only(o), ['server none', ...(what === 'with no known end' ? ['A nvenc'] : []), 'server nvenc', 'last resort'], `${what}, ${balancing}`);
  }
});

test('Basic with a helper: a film with text subtitles drawn in stays on this server\'s card, however many it has', (t) => {
  thisServer(t, SMALL, BASIC);
  helper(t, 'A', GOOD, { use: 'auto' });
  const film = { ...FULL_HD, burnSubtitle: { kind: 'embedded-text' as const, relIndex: 0 } };
  for (let n = 0; n < 3; n++) {
    const first = firstTarget(film);
    assert.deepEqual(named([first]), ['server nvenc'], `film ${n + 1}`);
    takesPlace(t, first, film);
  }
});

const automatic = (targets: Partial<TranscodeTarget>[], o: Partial<T> = {}): Partial<T> => ({ mode: 'advanced', balancing: 'automatic', softwareFallback: true, targets: targets.map((x) => ({ enabled: true, hwAccel: 'nvenc', deviceKey: 'pci:1', ...x }) as TranscodeTarget), ...o });

test('Automatic: the entries of the list, but for those of a computer that is never to help, and this server\'s processor while CPU fallback is on', (t) => {
  const [a, b] = [helper(t, 'A', GOOD), helper(t, 'B', GOOD)];
  const names = { [a.id]: 'A', [b.id]: 'B' };
  thisServer(t, SMALL, automatic([{ id: 'here' }, { id: 'a', workerId: a.id }, { id: 'b', workerId: b.id }, { id: 'off', enabled: false, workerId: b.id }]));
  const now = () => named(chainFor(FULL_HD).chain, names);
  assert.equal(usesRule(transcoding()), true);
  assert.deepEqual(now(), ['A nvenc', 'B nvenc', 'server nvenc', 'last resort'], 'also when nobody has chosen anything for them');
  setUse(a.id, 'never');
  assert.deepEqual(now(), ['B nvenc', 'server nvenc', 'last resort']);
  setUse(a.id, 'busy');
  assert.deepEqual(now(), ['B nvenc', 'server nvenc', 'A nvenc', 'last resort']);
  updateSettings({ transcoding: { ...transcoding(), softwareFallback: false } });
  assert.deepEqual(now(), ['B nvenc', 'server nvenc', 'A nvenc']);
  assert.equal(usesRule({ ...transcoding(), balancing: 'priority' }), false);
});

test('Automatic, CPU fallback off: this server\'s processor takes a film only when no computer of the list is there', (t) => {
  const a = helper(t, 'A', [processor({ fullHd: 2.5 })]);
  const cpu = { id: 'a', hwAccel: 'none' as const, deviceKey: 'cpu', workerId: a.id };
  thisServer(t, SMALL, automatic([cpu], { softwareFallback: false }));
  const now = (o: Partial<TranscodeOptions> = {}) => {
    const { chain, refused } = chainFor({ ...FULL_HD, ...o });
    return [named(chain, { [a.id]: 'A' }), refused];
  };
  assert.deepEqual(now(), [['A none'], false]);
  a.leaves();
  assert.deepEqual(now(), [['last resort'], false], 'it is off');
  a.comes();
  // It is there and could do it, but not now. (Nobody hears of that yet, and this server's processor is put in.)
  a.is({ paused: true });
  assert.deepEqual(now(), [['last resort'], true], 'paused');
  a.is({ freeMemory: 1e8 });
  assert.deepEqual(now(), [['last resort'], true], 'too little memory');
  a.is({});
  const [its] = a.entries();
  const films = [takesPlace(t, { ...its, entryId: 'a' }), takesPlace(t, { ...its, entryId: 'a' })];
  assert.deepEqual(now(), [['last resort'], true], 'with a third film it would be too slow');
  jobLoad.delete(films[0]);
  assert.deepEqual(now(), [['A none'], false]);
  updateSettings({ transcoding: { ...transcoding(), targets: [{ ...transcoding().targets![0], maxJobs: 1 }] } });
  assert.deepEqual(now(), [['last resort'], true], 'full');
  // Nor is a film refused by those that aren't for films at all.
  setUse(a.id, 'never');
  assert.deepEqual(now(), [['last resort'], false], 'never');
});

/** The chain by a rule that takes everybody in the order in which they are offered, or whom it `takes`. */
const wholeByRule = (t: T, o: Partial<Parameters<typeof buildChain>[2]> = {}, takes: (e: ResolvedTarget) => boolean = () => true, r: Partial<Parameters<typeof conditionsMatch>[1]> = {}) => {
  const its = madeReport([card(), card({ key: 'pci:2', gpuIndex: 1 }), processor()]);
  return buildChain(t, req({ remoteOk: true, ...r }), {
    report: its, workerReport: () => its, workerOnline: () => true, workerName: () => 'A', codecWorks: (rt, c) => !!rt.method?.encode[c].works || rt.entryId === SOFTWARE_ENTRY, load: load({}), platform: 'linux',
    byRule: (offered) => offered.filter(takes), ...o,
  });
};
/** Who is in it, and whether a new film is refused. */
const byRule = (...asked: Parameters<typeof wholeByRule>) => {
  const { chain, refused } = wholeByRule(...asked);
  return [chain.map((e) => e.entryId), refused];
};
const listed = (targets: Partial<TranscodeTarget>[], softwareFallback = true) => base(automatic(targets, { softwareFallback }) as Partial<T>);

test('the rule chooses only among devices that have room, aren\'t set aside and aren\'t avoided by the film', () => {
  const t = listed([{ id: 'one' }, { id: 'two', deviceKey: 'pci:2' }, { id: 'theirs', workerId: 'w1', maxJobs: 2 }]);
  assert.deepEqual(byRule(t), [['one', 'two', 'theirs', 'software'], false]);
  assert.deepEqual(byRule(t, { load: load({ theirs: 2 }) }), [['one', 'two', 'software'], false], 'an entry\'s own limit');
  assert.deepEqual(byRule(t, { load: load({}, { 'local:nvenc': 12 }) }), [['theirs', 'software'], false], 'NVIDIA\'s limit for a PC');
  const [there, twice] = [listed([{ id: 'cpu', hwAccel: 'none', deviceKey: 'cpu' }, { id: 'one' }]), ['cpu', 'software']];
  for (const how of ['aside', 'avoided'] as const) {
    assert.deepEqual(byRule(there, { [how]: (key: string) => key === 'local:pci:1' }), [twice, false], how);
    // Its computer's processor stands in for a card, as in a list.
    assert.deepEqual(byRule(t, { [how]: (key: string) => key === 'worker:w1:pci:1' }), [['one', 'two', 'theirs', 'software'], false], how);
  }
});

test('what a film avoids it gets all the same when nobody else takes it, but never what is set aside', () => {
  const t = listed([{ id: 'one' }, { id: 'two', deviceKey: 'pci:2' }], false);
  const everywhere = { avoided: () => true };
  assert.deepEqual(byRule(t, everywhere), [['one', 'two'], false]);
  assert.deepEqual(byRule(t, { avoided: (key) => key === 'local:pci:1' }), [['two'], false]);
  assert.deepEqual(byRule(t, { avoided: (key) => key === 'local:pci:1' }, (e) => e.entryId === 'one'), [['one'], false], 'the other one has too much to do');
  assert.deepEqual(byRule(t, { ...everywhere, aside: (key) => key === 'local:pci:1' }), [['two'], false]);
  assert.deepEqual(byRule(t, { aside: () => true }), [['software'], false], 'nobody is left that could do it');
  // This server's processor is one of them.
  const both = listed([{ id: 'one' }]);
  assert.deepEqual([byRule(both, { avoided: (key) => key === 'local:cpu' }), byRule(both, everywhere)], [[['one'], false], [['one', 'software'], false]]);
});

test('where a film was only too slow it goes again when nobody else does it well enough, before it goes where it has failed', () => {
  const t = listed([{ id: 'slow' }, { id: 'failed', deviceKey: 'pci:2' }, { id: 'theirs', workerId: 'w1' }], false);
  const avoids = { avoided: (key: string) => key.startsWith('local:'), tooSlow: (key: string) => key === 'local:pci:1' };
  assert.deepEqual(byRule(t, { ...avoids, wellEnough: () => true }), [['theirs'], false]);
  assert.deepEqual(byRule(t, { ...avoids, wellEnough: () => false }), [['slow', 'theirs'], false]);
  assert.deepEqual(byRule(t, avoids, (e) => !e.workerId), [['slow'], false], 'nobody else takes it');
  assert.deepEqual(byRule(t, avoids, (e) => e.entryId === 'failed'), [['failed'], false], 'nor does that one');
});

test('a device that a film can\'t go on at isn\'t offered to it, not even when nobody else takes the film; and the others don\'t become any more fit for it by that', () => {
  const t = listed([{ id: 'one' }, { id: 'two', deviceKey: 'pci:2' }], false);
  const without = (...keys: string[]) => ({ without: (key: string) => keys.includes(key), avoided: () => true });
  assert.deepEqual(byRule(t, without('local:pci:1')), [['two'], false]);
  assert.deepEqual(byRule(t, without('local:pci:1', 'local:pci:2')), [['software'], false], 'this server\'s processor is put in');
  const forHdr = listed([{ id: 'hdr', conditions: { range: 'hdr' as const } }]);
  assert.deepEqual(byRule(forHdr, without('local:cpu')), [['software'], false], 'that entry isn\'t for this film');
  assert.deepEqual(byRule(forHdr, without('local:cpu'), undefined, { hdr: true }), [['hdr'], false]);
});

test('the rule is asked a second time only when the film avoids something that could do it', () => {
  const t = listed([{ id: 'one' }, { id: 'theirs', workerId: 'w1' }]);
  const asked = (o: Partial<Parameters<typeof buildChain>[2]> = {}) => {
    const times: string[][] = [];
    byRule(t, { ...o, byRule: (offered) => {
      times.push(offered.map((e) => `${e.entryId} ${e.hw}`));
      return [];
    } });
    return times;
  };
  const all = ['one nvenc', 'theirs nvenc', 'software none'];
  assert.deepEqual(asked(), [all]);
  // (The processor of its computer stands in for a card.)
  assert.deepEqual(asked({ avoided: (key) => key === 'worker:w1:pci:1' }), [['one nvenc', 'theirs none', 'software none'], all]);
  assert.deepEqual(asked({ aside: (key) => key === 'worker:w1:pci:1' }), [['one nvenc', 'theirs none', 'software none']], 'what is set aside doesn\'t come in');
  assert.deepEqual(asked({ avoided: (key) => key === 'local:cpu' }), [all.slice(0, 2), all]);
  assert.deepEqual(asked({ avoided: (key) => key === 'worker:w2:pci:1' }), [all], 'nor what isn\'t in the list');
});

test('conditions hold for the rule as well, and are left aside when no entry is for a film and this server\'s processor isn\'t to do it', () => {
  const targets = [{ id: 'hdr', conditions: { range: 'hdr' as const } }, { id: 'live', deviceKey: 'pci:2', conditions: { operations: ['live' as const] } }];
  assert.deepEqual(byRule(listed(targets, false), {}, undefined, { hdr: true }), [['hdr'], false]);
  assert.deepEqual(byRule(listed(targets, false)), [['hdr', 'live'], false]);
  assert.deepEqual(byRule(listed(targets)), [['software'], false]);
  // What the film avoids comes in only when nobody else is left, here too.
  assert.deepEqual(byRule(listed(targets, false), { avoided: (key) => key === 'local:pci:1' }), [['live'], false]);
  assert.deepEqual(byRule(listed(targets, false), { avoided: () => true }), [['hdr', 'live'], false]);
  // The one that is for it has no room: that is no reason to take another.
  assert.deepEqual(byRule(listed(targets.map((x) => ({ ...x, maxJobs: 1 })), false), { load: load({ hdr: 1 }) }, undefined, { hdr: true }), [['software'], true]);
});

test('the entry that wrote the header of a film gets it, whatever speaks against that, as long as it is there and not set aside', () => {
  const t = listed([{ id: 'one', maxJobs: 1 }, { id: 'theirs', workerId: 'w1', maxJobs: 1 }]);
  const wrote = (id: string) => ({ wroteHeader: (e: { entryId: string }) => e.entryId === id });
  const busy = { load: load({ one: 1, theirs: 1 }), notNow: (e: ResolvedTarget) => (e.workerId ? 'takes no films just now' : null) };
  assert.deepEqual(byRule(t, busy), [['software'], false]);
  assert.deepEqual(byRule(t, { ...busy, ...wrote('theirs') }), [['theirs', 'software'], false], 'full and paused');
  assert.deepEqual(byRule(t, { ...busy, ...wrote('one') }, () => false), [['one'], false], 'the rule gives it to nobody');
  assert.deepEqual(byRule(t, wrote('one'), (e) => e.entryId !== 'one'), [['theirs', 'software', 'one'], false], 'or to others');
  assert.deepEqual(byRule(t, { ...busy, ...wrote('theirs'), workerOnline: () => false }), [['software'], false], 'it is away');
  assert.deepEqual(byRule(listed([{ id: 'one' }], false), { ...wrote('one'), aside: () => true }), [['software'], false], 'set aside');
  // Where the film has just failed it goes on only when nobody else takes it.
  const failed = { ...wrote('one'), avoided: (key: string) => key === 'local:pci:1' };
  const two = listed([{ id: 'one' }, { id: 'two', deviceKey: 'pci:2' }], false);
  assert.deepEqual([byRule(two, failed), byRule(two, { ...failed, load: load({}, { 'local:nvenc': 12 }) })], [[['two'], false], [['one'], false]]);
});

/* ------------------------- what a worker takes by the list ------------------------- */

const WAYS = ['priority', 'least-busy', 'proportional'] as const;
const CPU = { hwAccel: 'none', deviceKey: 'cpu' } as const;
/** Until the end of the test this server has a small card, and this list. */
const byList = (t: TestContext, targets: Partial<TranscodeTarget>[], o: Partial<T> = {}) => thisServer(t, SMALL, automatic(targets, { balancing: 'priority', ...o }));
/** So many films begin one after the other: the entries that they go to. (They are all over then.) */
const inTurn = (t: TestContext, n: number, o: TranscodeOptions = FULL_HD) => {
  const films: string[] = [];
  const to = Array.from({ length: n }, () => {
    const [first] = chainFor(o).chain;
    films.push(takesPlace(t, first, o));
    return first.entryId;
  });
  for (const id of films) jobLoad.delete(id);
  return to;
};
/** The list for one more film, and whether that is refused if it is a new one. `wrote`: the entry that wrote the header its player has. */
const listFor = (o: TranscodeOptions = FULL_HD, wrote?: string) => {
  const { chain, refused } = chainFor(o, (e) => e.entryId === wrote);
  return [chain.map((e) => e.entryId), refused];
};

test('a worker\'s processor without a limit gets no film that it can\'t carry; with one, that alone counts', (t) => {
  const a = helper(t, 'A', [processor({ fullHd: 2.5 })]);
  const its = { id: 'a', workerId: a.id, ...CPU };
  byList(t, [its, { id: 'here' }]);
  assert.deepEqual(inTurn(t, 7), ['a', 'a', 'here', 'here', 'here', 'here', 'here']);
  byList(t, [{ ...its, maxJobs: 5 }, { id: 'here' }]);
  assert.deepEqual(inTurn(t, 7), ['a', 'a', 'a', 'a', 'a', 'here', 'here']);
  for (const balancing of WAYS) {
    byList(t, [its, { id: 'here' }], { balancing });
    assert.equal(inTurn(t, 12).filter((id) => id === 'a').length, 2, balancing);
  }
  // Every entry of a device has the same films there.
  byList(t, [its, { ...its, id: 'again' }, { id: 'here' }]);
  assert.deepEqual(inTurn(t, 4), ['a', 'a', 'here', 'here']);
});

test('a worker\'s device gets its first film however slow it is, and a card no more than it can carry, also below NVIDIA\'s limit', (t) => {
  const a = helper(t, 'A', [card({ fullHd: 11 }), processor({ fullHd: 0.4 })]);
  byList(t, [{ id: 'slow', workerId: a.id, ...CPU }, { id: 'card', workerId: a.id }, { id: 'here' }]);
  // (With eleven films it has 0.9999999999999998 to spare, which is enough.)
  assert.deepEqual(inTurn(t, 13), ['slow', ...Array(11).fill('card'), 'here']);
});

test('this server\'s own entries get whatever the list gives them', (t) => {
  for (const balancing of WAYS) {
    thisServer(t, [card({ fullHd: 0.3 }), processor({ fullHd: 0.3 })], automatic([{ id: 'card', maxJobs: 3 }, { id: 'cpu', ...CPU }], { balancing, softwareFallback: false }));
    const to = inTurn(t, 40);
    assert.deepEqual([to.filter((id) => id === 'cpu').length, to.filter((id) => id === 'card').length], [37, 3], balancing);
  }
});

for (const fullHd of [1.6, 0.7]) {
  test(`the next quality of a film stays at a worker that couldn't carry another film (${fullHd})`, (t) => {
    const a = helper(t, 'A', [processor({ fullHd })]);
    byList(t, [{ id: 'a', workerId: a.id, ...CPU }, { id: 'here' }]);
    const film = { ...FULL_HD, film: {} as TranscodeOptions['film'] };
    takesPlace(t, chainFor(film).chain[0], film);
    assert.deepEqual([listFor(film), listFor()], [[['a', 'here', SOFTWARE_ENTRY], false], [['here', SOFTWARE_ENTRY], false]]);
    assert.deepEqual(listFor(FULL_HD, 'a'), [['a', 'here', SOFTWARE_ENTRY], false], 'another film whose header it wrote goes on there');
  });
}

test('CPU fallback off: what is full at a worker is at the very end of the list, and a new film is refused when nothing stands before it', (t) => {
  const a = helper(t, 'A', [card({ fullHd: 100 }), processor({ fullHd: 2.5 })]);
  const [itsCard, itsCpu] = a.entries();
  const off = { softwareFallback: false };
  const cpu = { id: 'a', workerId: a.id, ...CPU };
  byList(t, [cpu], off);
  assert.deepEqual(listFor(), [['a'], false]);
  const films = [1, 2].map(() => takesPlace(t, { ...itsCpu, entryId: 'a' }));
  assert.deepEqual(listFor(), [['a'], true], 'it can\'t carry a third');
  assert.deepEqual(listFor(FULL_HD, 'a'), [['a'], false], 'it wrote the header');
  byList(t, [{ ...cpu, maxJobs: 2 }], off);
  assert.deepEqual(listFor(), [['a'], true], 'its own limit');
  byList(t, [cpu, { id: 'here', maxJobs: 1 }], off);
  assert.deepEqual(listFor(), [['here', 'a'], false], 'this server has room');
  const here = takesPlace(t, chainFor(FULL_HD).chain[0]);
  assert.deepEqual(listFor(), [['here', 'a'], false], 'this server is full as well: it takes the film as ever');
  jobLoad.delete(here);
  // With the processor of this server as the last resort nobody needs what is full.
  byList(t, [cpu]);
  assert.deepEqual(listFor(), [[SOFTWARE_ENTRY], false]);
  films.forEach((id) => jobLoad.delete(id));
  for (let n = 0; n < 12; n++) takesPlace(t, { ...itsCard, entryId: 'card' });
  byList(t, [{ id: 'card', workerId: a.id }], off);
  assert.deepEqual(listFor(), [['card'], true], 'NVIDIA\'s limit');
});

test('a computer that was lost three times within an hour, or runs a full-screen program, comes last among those that have room', (t) => {
  const [a, b, c] = ['A', 'B', 'C'].map((name) => helper(t, name, GOOD));
  const targets = [{ id: 'a', workerId: a.id }, { id: 'b', workerId: b.id }, { id: 'c', workerId: c.id }, { id: 'here' }];
  // By what they have to do C would be the first of the three.
  for (const e of [{ ...b.entries()[0], entryId: 'b' }, { ...a.entries()[0], entryId: 'a' }]) takesPlace(t, e);
  const now = () => WAYS.map((balancing) => {
    byList(t, targets, { balancing });
    return chainFor(FULL_HD).chain.map((e) => e.entryId).join(' ');
  });
  const usual = ['a b c here software', 'c here a b software', 'c here a b software'];
  assert.deepEqual(now(), usual);
  setUse(c.id, 'busy');
  assert.deepEqual(now(), usual, 'that somebody has chosen "only when the server is busy" counts with Automatic alone');
  for (let n = 0; n < 3; n++) {
    c.leaves();
    c.comes();
  }
  assert.deepEqual(now(), ['a b here c software', 'here a b c software', 'here a b c software'], 'lost three times');
  a.is({ fullScreen: true });
  assert.deepEqual(now(), ['b here a c software', 'here b a c software', 'here b a c software'], 'two of them: in the order of the list');
  a.is({});
  assert.deepEqual(now(), ['a b here c software', 'here a b c software', 'here a b c software']);
  // Before those that have no room.
  byList(t, targets.map((x) => (x.id === 'b' ? { ...x, maxJobs: 1 } : x)), { softwareFallback: false });
  assert.deepEqual(listFor(), [['a', 'here', 'c', 'b'], false]);
});

test('a computer that is never to help, takes no films just now or has too little free memory is left out of the list', (t) => {
  const a = helper(t, 'A', GOOD);
  const targets = [{ id: 'a', workerId: a.id }, { id: 'cpu', workerId: a.id, ...CPU }, { id: 'here' }];
  const cases: [string, () => void, string][] = [
    ['never', () => setUse(a.id, 'never'), 'is never to help'], ['paused', () => a.is({ paused: true }), 'paused'], ['on battery', () => a.is({ battery: true }), 'takes no films just now'],
    ['somebody uses it', () => a.is({ inUse: true, onlyWhenUnused: true }), 'takes no films just now'], ['memory', () => a.is({ freeMemory: 4e8 }), 'has too little free memory'],
  ];
  for (const [what, becomes, why] of cases) {
    setUse(a.id, 'auto');
    a.is({});
    for (const balancing of WAYS) {
      byList(t, targets, { balancing });
      assert.deepEqual(new Set(chainFor(FULL_HD).chain.map((e) => e.entryId)), new Set(['a', 'cpu', 'here', SOFTWARE_ENTRY]), `before: ${what}`);
    }
    becomes();
    for (const balancing of WAYS) {
      byList(t, targets, { balancing });
      const { chain, skipped, left, refused } = chainFor(FULL_HD);
      assert.deepEqual([chain, left].map((l) => l.map((e) => e.entryId)), [['here', SOFTWARE_ENTRY], ['here']], `${what}, ${balancing}`);
      assert.equal(anotherCardFor('cpu'), what !== 'never' && what !== 'paused', `${what}: what the pages say, whether its card gets its processor's films`);
      assert.deepEqual([skipped, refused], [[`A · NVIDIA GeForce RTX 3060: ${why}`, `A · CPU (a processor, 4 threads): ${why}`], false], `${what}, ${balancing}`);
    }
    assert.deepEqual(listFor(FULL_HD, 'a'), [['a', 'here', SOFTWARE_ENTRY], false], `${what}: the entry that wrote the header takes the film all the same`);
    // Nobody else is in the list, and CPU fallback is off: as when that computer is away.
    byList(t, targets.slice(0, 2), { softwareFallback: false });
    assert.deepEqual(listFor(), [[SOFTWARE_ENTRY], false], what);
  }
});

/* ------------------------- this server at its limit ------------------------- */

for (const [how, o] of [['a list', { byRule: undefined }], ['the rule', { byRule: (offered: ResolvedTarget[]) => offered.filter((e) => e.workerId) }]] as const) {
  test(`no room below this server's limit, by ${how}: its devices stand behind everybody who has room, and a film that would begin there is refused`, () => {
    const targets = [{ id: 'here' }, { id: 'theirs', workerId: 'w1', maxJobs: 1 }];
    const [t, off] = [listed(targets), listed(targets, false)];
    const full = { ...o, room: false };
    assert.deepEqual(byRule(t, full), [['theirs', 'here', 'software'], false]);
    assert.deepEqual(byRule(off, full), [['theirs', 'here'], false], 'CPU fallback off');
    const busy = { ...full, load: load({ theirs: 1 }) };
    assert.deepEqual(byRule(t, busy), [['here', 'software'], true], 'the other computer has none either');
    assert.equal(byRule(off, busy)[1], true);
    assert.deepEqual((byRule(off, busy)[0] as string[])[0], 'here');
    assert.deepEqual(byRule(t, { ...busy, wroteHeader: (e) => e.entryId === 'here' }), [['here', 'software'], false], 'it wrote the header');
    // Nobody in the list can be reached, or does this film at all.
    const nobody = { ...full, workerOnline: () => false };
    assert.deepEqual([byRule(listed(targets.slice(1), false), nobody), byRule(listed(targets.slice(1), false), { ...nobody, room: true })], [[['software'], true], [['software'], false]]);
    assert.deepEqual(byRule(listed(targets.slice(1)), nobody), [['software'], true]);
  });
}

test('what is out of the ordinary about the first of a chain: above the limit, full, nobody else, or only for the header', () => {
  const t = listed([{ id: 'theirs', workerId: 'w1', maxJobs: 1 }, { id: 'here', maxJobs: 1 }], false);
  const full = { load: load({ here: 1, theirs: 1 }) };
  const wroteIt = (id: string) => ({ wroteHeader: (e: ResolvedTarget) => e.entryId === id });
  const [away, wrote] = [{ workerOnline: () => false }, wroteIt('theirs')];
  const theirs = listed([{ id: 'theirs', workerId: 'w1', maxJobs: 1 }], false);
  const cases: [string, T, Partial<Parameters<typeof buildChain>[2]>, string | null, string | null][] = [
    ['room for all', t, {}, null, null],
    ['this server is at its limit, the other computer has room', t, { room: false }, null, null],
    ['neither has any', t, { room: false, load: load({ theirs: 1 }) }, 'aboveLimit', 'aboveLimit'],
    ['nobody can, and this server is at its limit', theirs, { room: false, ...away }, 'aboveLimit', 'aboveLimit'],
    // (Full ones are at the end of a list. The rule isn't asked about them.)
    ['all are full', t, full, 'full', 'nobody'],
    ['the only one is full', theirs, full, 'full', 'nobody'],
    ['nobody can', theirs, away, 'nobody', 'nobody'],
    // (Here the rule gives the film to that one all the same.)
    ['the entry that wrote the header is full', theirs, { ...full, ...wrote }, 'header', null],
    ['it is full by what its device can carry', listed([{ id: 'theirs', workerId: 'w1' }], false), { ...wrote, toSpare: () => 0.5 }, 'header', null],
    ['its computer takes no films just now', theirs, { ...wrote, notNow: () => 'takes no films just now' }, 'header', null],
    ['it is this server\'s, which is at its limit', t, { room: false, load: load({ theirs: 1 }), ...wroteIt('here') }, 'header', null],
    ['it has room as well', t, { room: true, ...wrote }, null, null],
    ['the one that wrote it isn\'t the first', t, { room: false, ...wroteIt('here') }, null, null],
  ];
  for (const [what, list, o, byList, rule] of cases) {
    assert.deepEqual([wholeByRule(list, { ...o, byRule: undefined }).odd, wholeByRule(list, o).odd], [byList, rule], what);
  }
  assert.equal(wholeByRule(theirs, { ...full, ...wrote }, () => false).odd, 'header', 'the rule gives it to nobody');
});

test('no room below this server\'s limit, by a list: the entry that wrote the header keeps its place, and the way of balancing holds among those with room and those without', () => {
  const order = (o: Partial<Parameters<typeof buildChain>[2]>, balancing: T['balancing'] = 'priority') => {
    const t = listed([{ id: 'one' }, { id: 'a', workerId: 'w1' }, { id: 'two', deviceKey: 'pci:2' }, { id: 'b', workerId: 'w2' }]);
    return byRule({ ...t, balancing }, { byRule: undefined, room: false, ...o })[0];
  };
  assert.deepEqual(order({ room: undefined }), ['one', 'a', 'two', 'b', 'software']);
  assert.deepEqual(order({}), ['a', 'b', 'one', 'two', 'software']);
  assert.deepEqual(order({ wroteHeader: (e) => e.entryId === 'two' }), ['a', 'two', 'b', 'one', 'software']);
  assert.deepEqual(order({ load: load({ one: 1, a: 1 }) }, 'least-busy'), ['b', 'a', 'two', 'one', 'software']);
  assert.deepEqual(order({ comesLast: (e) => e.workerId === 'w1' }), ['b', 'a', 'one', 'two', 'software'], 'who comes last still has room');
});

/* ------------------------------ HEVC on a worker ------------------------------ */

const HEVC = { ...FULL_HD, videoCodec: 'hevc' as const };
/** What a computer would make of a film. */
const madeAt = (id: string, o: Partial<TranscodeOptions> = {}) => chainFor({ ...HEVC, ...o }).chain.find((e) => e.workerId === id)?.codec;

test('a worker makes HEVC only while another computer can go on with it: one that is to help, with the same encoder of the same FFmpeg', (t) => {
  thisServer(t, [processor()], { mode: 'basic', hwAccel: 'none' });
  const a = helper(t, 'A', GOOD, { use: 'auto' });
  assert.equal(madeAt(a.id), 'h264', 'nobody else has such a card');
  const others: [string, Parameters<typeof helper>[2], Parameters<typeof helper>[3], TranscodeVideoCodec][] = [
    ['a twin', GOOD, {}, 'hevc'], ['another version', GOOD, { ffmpeg: 'ffmpeg version 7.1' }, 'h264'], ['a version that nobody knows', GOOD, { ffmpeg: null }, 'h264'],
    ['a card of another kind', [card({ hw: 'qsv' })], {}, 'h264'], ['one that can\'t do that', [card({ makes: [] })], {}, 'h264'], ['no card', [processor()], {}, 'h264'],
    ['a twin that nobody has chosen anything for', GOOD, { use: undefined }, 'h264'], ['one that is never to help', GOOD, { use: 'never' }, 'h264'], ['one that comes last', GOOD, { use: 'busy' }, 'hevc'],
    // That changes by the minute.
    ['one that is paused', GOOD, { guest: { paused: true } }, 'hevc'], ['one that is on battery', GOOD, { guest: { battery: true } }, 'hevc'], ['one with too little memory', GOOD, { guest: { freeMemory: 1e8 } }, 'hevc'],
  ];
  for (const [name, methods, o, codec] of others) {
    const other = helper(t, name, methods, { use: 'auto', ...o });
    assert.equal(madeAt(a.id), codec, name);
    other.leaves();
    assert.equal(madeAt(a.id), 'h264', `${name}, away`);
    other.isRemoved();
  }
  // Two whose version nobody knows can have different ones.
  a.isRemoved();
  const [one] = [1, 2].map((n) => helper(t, `Old ${n}`, GOOD, { ffmpeg: null, use: 'auto' }));
  assert.equal(madeAt(one.id), 'h264');
});

test('this server can be the other one, with a card that films go to', { skip: !hasEncoder('hevc_nvenc') && 'no hevc_nvenc' }, (t) => {
  const [same, other] = [helper(t, 'A', GOOD, { use: 'auto', ffmpeg: ffmpegVersionString() }), helper(t, 'B', GOOD, { use: 'auto', ffmpeg: 'ffmpeg version 7.1' })];
  const made = (settings: Partial<T>) => {
    thisServer(t, SMALL, settings);
    return [same, other].map(({ id }) => madeAt(id));
  };
  assert.deepEqual(made(BASIC), ['hevc', 'h264']);
  assert.equal(chainFor(HEVC).chain.find((e) => !e.workerId)!.codec, 'hevc', 'its own card makes what it always does');
  assert.deepEqual(made({ mode: 'basic', hwAccel: 'none' }), ['h264', 'h264'], 'that isn\'t switched on');
  const helpers = [same, other].map(({ id }) => ({ id, workerId: id }));
  for (const balancing of ['automatic', 'priority'] as const) {
    assert.deepEqual(made(automatic([...helpers, { id: 'own' }], { balancing })), ['hevc', 'h264'], balancing);
    assert.deepEqual(made(automatic([...helpers, { id: 'own', enabled: false }], { balancing })), ['h264', 'h264'], `${balancing}, switched off in the list`);
  }
});

test('the same in a list: the other computer has to be in it; an entry that is there for HEVC alone keeps it', (t) => {
  const [a, b] = [helper(t, 'A', GOOD), helper(t, 'B', GOOD)];
  for (const balancing of ['automatic', 'priority'] as const) {
    const made = (conditions?: TranscodeTarget['conditions'], ...others: Partial<TranscodeTarget>[]) => {
      thisServer(t, [processor()], automatic([{ id: 'a', workerId: a.id, conditions }, ...others], { balancing }));
      return madeAt(a.id);
    };
    assert.deepEqual([made(), made({ codecs: ['hevc', 'h264'] }), made({ codecs: ['hevc'] })], ['h264', 'h264', 'hevc'], balancing);
    const its = { id: 'b', workerId: b.id };
    assert.equal(made(undefined, its), 'hevc', balancing);
    setUse(b.id, 'never');
    assert.equal(made(undefined, its), 'h264', `${balancing}, never`);
    setUse(b.id, 'auto');
  }
});

test('the other computer has to be there for this film and make it in that codec; whether it takes one just now doesn\'t matter', () => {
  const its = madeReport([card(), card({ key: 'pci:2', gpuIndex: 1 }), processor()]);
  type Deps = Parameters<typeof buildChain>[2];
  const made = (other: Partial<TranscodeTarget>, o: Partial<Deps> = {}, r: Partial<ReturnType<typeof req>> & { tenBit?: boolean } = {}, conditions?: TranscodeTarget['conditions'], fallback = true) =>
    buildChain(listed([{ id: 'a', workerId: 'w1', conditions }, { id: 'b', workerId: 'w2', ...other }], fallback), { ...req({ remoteOk: true, ...r }), codec: 'hevc' }, {
      report: its, workerReport: () => its, workerOnline: () => true, codecWorks: (rt) => rt.hw !== 'none', ffmpegVersion: () => '8.1.3', load: load({}), platform: 'linux', ...o,
    }).chain.find((e) => e.entryId === 'a')?.codec;
  const theirs = (key: string) => key.startsWith('worker:w2:');
  const none = { ...its, methods: its.methods.map((m) => ({ ...m, tenBit: { works: false, error: 'no', fps: null } })) } as HwDetectReport;
  const cases: [string, TranscodeVideoCodec | undefined, ...Parameters<typeof made>][] = [
    ['it is there', 'hevc', {}],
    ['this server is', 'hevc', { workerId: undefined }],
    ['full', 'hevc', { maxJobs: 1 }, { load: load({ b: 1 }, { 'worker:w2:nvenc': 12 }) }],
    ['set aside', 'hevc', {}, { aside: theirs }],
    ['the film has just failed there', 'hevc', {}, { avoided: theirs }],
    ['paused', 'hevc', {}, { workerPaused: (id) => id === 'w2' }],
    ['another card of the same computer', 'h264', { workerId: 'w1', deviceKey: 'pci:2' }],
    ['its processor', 'h264', { hwAccel: 'none', deviceKey: 'cpu' }],
    ['it is away', 'h264', {}, { workerOnline: (id) => id === 'w1' }],
    ['with another FFmpeg', 'h264', {}, { ffmpegVersion: (id) => `8.1.${id}` }],
    ['nobody knows with which', 'h264', {}, { ffmpegVersion: () => null }],
    ['only for HDR', 'h264', { conditions: { range: 'hdr' } }],
    ['and this film is', 'hevc', { conditions: { range: 'hdr' } }, {}, { hdr: true }],
    ['only for H.264', 'h264', { conditions: { codecs: ['h264'] } }],
    ['it can\'t decode it', 'h264', { softwareDecode: false }, { workerReport: () => none }, { tenBit: true }],
    ['its processor decodes it', 'hevc', {}, { workerReport: () => none }, { tenBit: true }],
    ['nobody is for this film, so all are', 'hevc', { conditions: { range: 'hdr' } }, {}, {}, { operations: ['live'] }, false],
  ];
  for (const [what, codec, ...how] of cases) {
    for (const rule of [{}, { byRule: (offered: ResolvedTarget[]) => offered }]) {
      const [other, o, ...more] = how;
      assert.equal(made(other, { ...o, ...rule }, ...more), codec, `${what}${'byRule' in rule ? ', by the rule' : ''}`);
    }
  }
});

test('once its form is settled a film keeps its codec on every device that makes it, also when the other computer has gone', (t) => {
  thisServer(t, [processor()], { mode: 'basic', hwAccel: 'none' });
  const [a, b, other] = [helper(t, 'A', GOOD, { use: 'auto' }), helper(t, 'B', GOOD, { use: 'auto' }), helper(t, 'Other', [card({ hw: 'qsv' }), processor()], { use: 'auto' })];
  const form = settleForm(HEVC);
  assert.deepEqual(form, { codec: 'hevc', segmentType: 'fmp4' });
  a.leaves();
  assert.equal(madeAt(b.id, { form }), 'hevc');
  assert.equal(madeAt(b.id, { form, bitrate: 3000, maxHeight: 720 }), 'hevc', 'a further quality');
  assert.equal(madeAt(other.id, { form }), 'hevc', 'whether it can go on there is for the film to say');
  // A film that begins now.
  assert.deepEqual([madeAt(b.id), settleForm(HEVC).codec], ['h264', 'h264']);
  a.comes();
  assert.equal(madeAt(b.id, { form: { codec: 'h264', segmentType: 'mpegts' } }), 'h264', 'one in H.264 stays in that');
});

test('with a header for each part a film can go on anywhere: AV1 needs no other computer then, HEVC still does', (t) => {
  thisServer(t, [processor()], { mode: 'basic', hwAccel: 'none' });
  const a = helper(t, 'A', [card({ makes: ['hevc', 'av1'] })], { use: 'auto' });
  const film = (headerPerPart: boolean) => ({ film: { headerPerPart } as TranscodeOptions['film'] });
  assert.deepEqual([true, false].map((each) => madeAt(a.id, { videoCodec: 'av1', ...film(each) })), ['av1', 'h264']);
  assert.equal(madeAt(a.id, film(true)), 'h264');
});
