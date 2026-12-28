import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { HwDetectReport, HwMethodResult, ServerSettings, TranscodeTarget, TranscodeVideoCodec } from '@mediamax/shared';

const sel = await import('../src/services/gpuSelect.ts');
const { atWorkHere, configuredTargets, conditionsMatch, resolveTarget, entryCodec, planChain, jobLoad, SOFTWARE_ENTRY, buildChain, mbpsOf, otherConversion, worksOn } = sel;
const det = await import('../src/services/hwdetect.ts');
const { encoderWorks, hasEncoder, setDetectReport } = await import('../src/services/transcoder.ts');
const { getSettings, normaliseTargets, updateSettings } = await import('../src/services/settings.ts');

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
  } finally {
    updateSettings({ transcoding: prev });
  }
});

test('CPU fallback off: when no entry\'s conditions match, the entries are used rather than this server\'s CPU', () => {
  const t = base({ mode: 'advanced', softwareFallback: false, targets: [{ id: 'live', enabled: true, hwAccel: 'nvenc', gpuIndex: 0, conditions: { operations: ['live'] } }] });
  const deps = { report: null, codecWorks: () => true, load: load({}), platform: 'linux' };
  assert.deepEqual(buildChain(t, req(), deps as any).chain.map((e) => e.entryId), ['live']);
  // With CPU fallback on, unmatched transcodes still go to the CPU.
  assert.deepEqual(buildChain({ ...t, softwareFallback: true }, req(), deps as any).chain.map((e) => e.entryId), ['software']);
});
