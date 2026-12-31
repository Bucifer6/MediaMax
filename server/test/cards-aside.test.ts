// A graphics card that fails in a film is set aside: no new conversion is given to it until it has passed a test of its own. The other
// cards of the list get its films, and its computer's processor comes behind them. When it is tested again, what the list of entries
// makes of it, what is remembered, and what brings a card back; how a worker is asked about its own; and how a film shows that its card has failed. (Stand-ins take the
// place of the converter, and the test plays the worker's line; the first tests are about time alone.)
import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { CardAsideInfo, HlsRendition, HwDetectReport, HwDevice, HwMethodResult, PlaybackInfo, TranscodeTarget, TranscodeWorkerInfo } from '@mediamax/shared';
import type { CardRecord, CardTest, FailedCard } from '../src/services/cardsAside.ts';
import type { RunResult } from '../src/services/hwdetect.ts';
import type { ResolvedTarget } from '../src/services/gpuSelect.ts';
import type { WorkKind } from '../src/services/keepUp.ts';
import type { TranscodeOptions } from '../src/services/transcoder.ts';
import type { ServerToWorker, WorkerToServer } from '../src/services/workers/protocol.ts';
import type { FakeEnv } from './film-fake.ts';
import type { Job } from './film-jobs.ts';

// The level is read once, when the server's modules load.
process.env.MEDIAMAX_LOG_LEVEL = 'debug';
const { buildApp } = await import('../src/app.ts');
const { db } = await import('../src/db.ts');
const { createRenditionManager } = await import('../src/services/abr.ts');
const { listActivity } = await import('../src/services/activity.ts');
const { createUser, issueToken } = await import('../src/services/auth.ts');
const {
  avoid, avoidedIn, cardAtStart, cardFailed, cardTested, cardTester, cardsAside, clearSuspects, forgetCards, isAside, onCardChange, placeMade, reportArrived, setAside, suspect, suspectMs,
  watchCardsAside,
} = await import('../src/services/cardsAside.ts');
const { SOFTWARE_ENTRY, buildChain, processorInPlaceOf, processorStandsIn, softwareTarget } = await import('../src/services/gpuSelect.ts');
const { noFreePlace } = await import('../src/services/hwaccel.ts');
const { detectHardware, detectIfChanged, deviceKeyOf, hardwareTest, onHardwareTest, runFfmpeg, testCard, testDevices } = await import('../src/services/hwdetect.ts');
const { speedMemory } = await import('../src/services/keepUp.ts');
const { getSession, stopAllSessions, transcodeCodecFor, warmSlots } = await import('../src/services/playback.ts');
const { disk } = await import('../src/services/readTest.ts');
const { getKv, getSettings, setKv, updateSettings } = await import('../src/services/settings.ts');
const { converterSpawn, ffmpegVersionString, filmEnd, filmEndNow, filmTiming, firstTarget, getDetectReport, setDetectReport, settleForm } = await import('../src/services/transcoder.ts');
const { setUse } = await import('../src/services/workers/helpers.ts');
const reg = await import('../src/services/workers/registry.ts');
const { recentLogLines } = await import('../src/util/log.ts');
const { fakeConverter, lacking, option, removeAll, sleep, until } = await import('./film-fake.ts');
const {
  CARD: ON_CARD, FILM: OPTIONS, FMP4, START_AGAIN, answered, ask, cleanup, filmJob, from, hurry, left, listOf, open, pass, play, player, refused, said, sourceFile, still, take, workerJob,
} = await import('./film-jobs.ts');

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-26T18:00:00.000Z');
const RAN = '2026-12-26T10:00:00.000Z';
const YES: CardTest = { works: true, error: null };
const NO: CardTest = { works: false, error: 'Cannot load the driver' };
const film = (name: string) => path.resolve('/films', `${name}.mkv`);

const CARD: FailedCard = {
  key: 'local:pci:a', hwAccel: 'nvenc', deviceKey: 'pci:a', name: 'NVIDIA GeForce RTX 3060', driverVersion: '560.35', why: 'Generic error in an external library',
  pciId: null, film: film('one'), reportRanAt: RAN, computer: null,
};
const IN_ANOTHER: FailedCard = { ...CARD, film: film('another') };
/** Two models. */
const [A380, B580] = ['8086:56a5', '8086:e20b'];

/* ------------------------------- when it is tested ------------------------------- */

test('at once, after 1, 5 and 30 minutes, then every hour', () => {
  let c = cardFailed(undefined, CARD, T0);
  const at: number[] = [];
  for (let i = 0; i < 6; i++) { at.push((c.nextAt! - T0) / MIN); c = cardTested(c, NO, c.nextAt!); }
  assert.deepEqual(at, [0, 1, 5, 30, 90, 150]);
  assert.deepEqual([c.since, c.tests], [T0, 6]);
});

test('on a computer that can only test everything: at once, after 30 minutes, then every hour', () => {
  let c = cardFailed(undefined, CARD, T0);
  const at: number[] = [];
  for (let i = 0; i < 4; i++) { at.push((c.nextAt! - T0) / MIN); c = cardTested(c, 'byReport', c.nextAt!); }
  assert.deepEqual([at, c.since, c.tests], [[0, 30, 90, 150], T0, 4]);
});

test('fails in another film within a day of passing: 1, 2, 4 hours; never more than 24', () => {
  let c = cardFailed(undefined, CARD, T0);
  let now = T0;
  const held: number[] = [];
  for (let i = 0; i < 7; i++) {
    c = cardTested(c, YES, now);
    assert.deepEqual([c.since, c.nextAt, c.heldUntil, c.passedAt], [null, null, null, now]);
    now += 23 * HOUR;
    c = cardFailed(c, { ...CARD, film: film(`film ${i}`) }, now);
    assert.deepEqual([c.since, c.nextAt], [now, c.heldUntil], 'no test before that time is over');
    held.push((c.heldUntil! - now) / HOUR);
    now = c.nextAt!;
  }
  assert.deepEqual(held, [1, 2, 4, 8, 16, 24, 24]);
});

test('the same film failing again, or a day later: a first time again', () => {
  const passed = cardTested(cardFailed(undefined, CARD, T0), YES, T0);
  const again = (was: CardRecord, card: FailedCard, later: number) => {
    const c = cardFailed(was, card, T0 + later);
    return [c.holds, c.heldUntil === null, c.nextAt! - (T0 + later)];
  };
  const first = [0, true, 0];
  assert.deepEqual(again(passed, IN_ANOTHER, HOUR), [1, false, HOUR]);
  assert.deepEqual(again(passed, CARD, HOUR), first, 'the same film');
  assert.deepEqual(again(passed, IN_ANOTHER, DAY), first, 'a day later');
  assert.deepEqual(again(passed, { ...IN_ANOTHER, driverVersion: '570.1' }, HOUR), first, 'with a new driver');
  assert.deepEqual(again(passed, { ...IN_ANOTHER, driverVersion: null }, HOUR), [1, false, HOUR], 'that its driver isn\'t known says nothing');
  const [model, unknown] = [{ ...passed, pciId: A380 }, passed];
  assert.deepEqual([again(model, { ...IN_ANOTHER, pciId: B580 }, HOUR), again(model, { ...IN_ANOTHER, pciId: A380 }, HOUR)], [first, [1, false, HOUR]], 'another model, and the same');
  assert.deepEqual([again(model, IN_ANOTHER, HOUR), again(unknown, { ...IN_ANOTHER, pciId: B580 }, HOUR)], [[1, false, HOUR], [1, false, HOUR]], 'nor that its model isn\'t known');
  // Of two addresses nobody knows here whether they are the same (setAside does). A file is another film than an address.
  const address = cardTested(cardFailed(undefined, { ...CARD, film: null }, T0), YES, T0);
  assert.deepEqual(again(address, { ...CARD, film: null }, HOUR), first);
  assert.deepEqual([again(address, CARD, HOUR), again(passed, { ...CARD, film: null }, HOUR)], [[1, false, HOUR], [1, false, HOUR]]);
  // It is that also for a card that has been held before.
  const held = cardTested(cardFailed(passed, IN_ANOTHER, T0 + HOUR), YES, T0 + 2 * HOUR);
  assert.deepEqual(again(held, IN_ANOTHER, 3 * HOUR), first);
});

test('a start tests at once, but not while it is held; after a hold the steps that are past are skipped', () => {
  const waits = cardTested(cardFailed(undefined, CARD, T0), NO, T0 + 40 * MIN);
  assert.equal(waits.nextAt, T0 + 100 * MIN);
  assert.deepEqual(cardAtStart(waits, T0 + 45 * MIN), { ...waits, nextAt: T0 + 45 * MIN });

  const passed = cardTested(waits, YES, T0 + 100 * MIN);
  assert.deepEqual(cardAtStart(passed, T0 + 2 * HOUR), passed, 'it works: there is nothing to test');
  const held = cardFailed(passed, IN_ANOTHER, T0 + 2 * HOUR);
  assert.equal(held.heldUntil, T0 + 3 * HOUR);
  assert.deepEqual(cardAtStart(held, T0 + 2.5 * HOUR), held);
  assert.equal(cardAtStart(held, T0 + 4 * HOUR).nextAt, T0 + 4 * HOUR);

  const after = cardTested(held, NO, held.nextAt!);
  assert.equal(after.nextAt, T0 + 4 * HOUR, 'an hour after its last test, not after 1, 5 and 30 minutes');
  assert.equal(cardTested(after, NO, after.nextAt!).nextAt, T0 + 5 * HOUR);
});

test('no free place is neither a pass nor a failure', () => {
  const c = cardFailed(undefined, CARD, T0);
  const full = cardTested(c, 'busy', T0 + 10);
  assert.deepEqual(full, { ...c, nextAt: T0 + 10 + 5 * MIN });
  assert.equal(cardTested(full, NO, full.nextAt!).nextAt, T0 + 30 * MIN);
  assert.deepEqual(cardTested(c, 'unreachable', T0 + 10), c, 'its computer is offline: the test is still due');
});

test('no free place is told from everything else that NVIDIA\'s encoder can say', () => {
  const says = (reason: string) => noFreePlace(`[h264_nvenc @ 0x5566] OpenEncodeSessionEx failed: ${reason}: (no details)\n[vost#0:0/h264_nvenc @ 0x5577] Error while opening encoder\n`);
  assert.deepEqual(['out of memory (10)', 'incompatible client key (21)'].map(says), [true, true]);
  assert.deepEqual(['unsupported device (2)', 'no encode device (1)', 'invalid param (8)'].map(says), [false, false, false]);
  assert.equal(noFreePlace('[hevc_nvenc @ 0x55] cu->cuvidCreateDecoder() failed -> CUDA_ERROR_OUT_OF_MEMORY: out of memory'), false, 'the card\'s own memory');
  assert.equal(noFreePlace(''), false);
});

/* ------------------------------- the list of entries ------------------------------- */

const fits = { works: true, error: null, fps: 200 };
const failed = { works: false, error: 'Cannot load the driver', fps: null };
/** What a hardware test says about a device. */
const method = (o: Partial<HwMethodResult> = {}, h264: object = fits): HwMethodResult => ({
  id: 'nvenc:0', hwAccel: 'nvenc', label: 'NVIDIA NVENC', device: null, gpuIndex: 0, deviceName: 'NVIDIA GeForce RTX 3060', deviceKey: 'pci:a', available: true, works: h264 === fits, error: null,
  encode: { h264: { ...fits, ...h264, encoder: 'h264_nvenc' }, hevc: { ...fits, ...h264, encoder: 'hevc_nvenc' }, av1: { ...failed, encoder: 'av1_nvenc' } },
  decode: null, tenBit: null, overlay: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: false, notes: [], ...o,
});
const PROCESSOR = method({
  id: 'none:default', hwAccel: 'none', label: 'Software (CPU)', gpuIndex: null, deviceName: 'CPU (a processor)', deviceKey: 'cpu',
  encode: { h264: { ...fits, encoder: 'libx264' }, hevc: { ...failed, skipped: true, encoder: 'libx265' }, av1: { ...failed, skipped: true, encoder: 'libsvtav1' } },
});
const report = (methods: HwMethodResult[], o: Partial<HwDetectReport> = {}): HwDetectReport => ({
  ranAt: RAN, durationMs: 1, platform: process.platform, arch: 'x64', devices: [], methods: [...methods, PROCESSOR],
  ffmpeg: { path: 'ffmpeg', version: '8.1.3', hwaccels: ['cuda'], encoders: ['h264_nvenc', 'hevc_nvenc', 'libx264'], filters: [] },
  recommendation: { id: 'none:default', hwAccel: 'none', device: null, gpuIndex: null, reason: '' }, ...o,
});
const usualSettings = getSettings().transcoding;
const advanced = (targets: Partial<TranscodeTarget>[], o: object = {}) => ({ ...usualSettings, mode: 'advanced' as const, balancing: 'priority' as const, softwareFallback: true, targets: targets as TranscodeTarget[], ...o });
const entry = (id: string, o: Partial<TranscodeTarget> = {}): Partial<TranscodeTarget> => ({ id, enabled: true, hwAccel: 'nvenc', deviceKey: `pci:${id}`, ...o });
/** An entry of the computer in the garage, which has two cards; this server has one, "b". */
const garage = (id: string, o: Partial<TranscodeTarget> = {}) => entry(id, { workerId: 'w1', ...o });
const THERE = report([method({ deviceKey: 'pci:gpu' }), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:gpu2' })]);
const HERE = report([method({ deviceKey: 'pci:b' })]);
const wants = (o: object = {}) => ({ operation: 'playback' as const, codec: 'hevc' as const, hdr: false, sourceHeight: 1080, burnIn: false, remoteOk: true, ...o });
const facts = (aside: string[], full: string[] = [], avoided: string[] = []) => ({
  report: HERE, workerReport: () => THERE, workerOnline: () => true, workerName: () => 'Garage', platform: 'linux', aside: (key: string) => aside.includes(key), avoided: (key: string) => avoided.includes(key),
  codecWorks: (rt: { method: HwMethodResult | null }, c: 'h264' | 'hevc' | 'av1') => rt.method?.encode[c].works ?? true, load: { entry: (id: string) => (full.includes(id) ? 2 : 0), physical: () => 0 },
});
const list = (t: ReturnType<typeof advanced>, aside: string[], o: { full?: string[]; avoided?: string[]; request?: object } = {}) => buildChain(t, wants(o.request), facts(aside, o.full, o.avoided)).chain.map((e) => [e.entryId, e.hw, e.physicalKey]);
const LAST = ['software', 'none', 'local:cpu'];
const ON_B = ['b', 'nvenc', 'local:pci:b'];

test('a card set aside is offered to nobody; its computer\'s processor stands in for it, behind the cards that are left', () => {
  const t = advanced([garage('gpu', { maxJobs: 2, name: 'The fast one', conditions: { range: 'sdr' } }), entry('b')]);
  assert.deepEqual(list(t, []), [['gpu', 'nvenc', 'worker:w1:pci:gpu'], ON_B, LAST]);
  const { chain, skipped } = buildChain(t, wants(), facts(['worker:w1:pci:gpu']));
  assert.deepEqual(chain.map((e) => [e.entryId, e.hw, e.physicalKey]), [ON_B, ['gpu', 'none', 'worker:w1:cpu'], LAST]);
  const [own, inPlace] = chain;
  assert.equal(own.codec, 'hevc', 'this server\'s own card gets the film');
  assert.deepEqual([inPlace.maxJobs, inPlace.workerId, inPlace.label, inPlace.codec, inPlace.method], [2, 'w1', 'Garage · CPU (a processor)', 'h264', PROCESSOR]);
  assert.deepEqual(skipped, ['Garage · The fast one: set aside until it passes its test again']);
  // The entry's limit and conditions are as ever.
  assert.deepEqual(list(t, ['worker:w1:pci:gpu'], { full: ['gpu'] }), [ON_B, LAST]);
  assert.deepEqual(list(t, ['worker:w1:pci:gpu'], { request: { hdr: true } }), [ON_B, LAST]);
  // A card whose last hardware test has failed as well is replaced all the same.
  const broken = { ...facts(['worker:w1:pci:gpu']), workerReport: () => report([method({ deviceKey: 'pci:gpu' }, failed)]) };
  assert.deepEqual(buildChain(t, wants(), broken).chain.map((e) => [e.entryId, e.hw]), [['b', 'nvenc'], ['gpu', 'none'], ['software', 'none']]);
  // This server's processor does so as well, and so does it for one card of a computer that has two.
  assert.deepEqual(list(t, ['local:pci:b']), [['gpu', 'nvenc', 'worker:w1:pci:gpu'], ['b', 'none', 'local:cpu'], LAST]);
  const two = advanced([garage('gpu'), entry('b'), garage('gpu2')]);
  assert.deepEqual(list(two, ['worker:w1:pci:gpu', 'worker:w1:pci:gpu2']), [ON_B, ['gpu', 'none', 'worker:w1:cpu'], LAST]);
  // The first one's entry isn't for this film: then it is the second's place.
  const sdrFirst = advanced([garage('gpu', { conditions: { range: 'sdr' } }), garage('gpu2')]);
  assert.deepEqual(list(sdrFirst, ['worker:w1:pci:gpu', 'worker:w1:pci:gpu2'], { request: { hdr: true } }), [['gpu2', 'none', 'worker:w1:cpu'], LAST]);
});

const TWO = report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' })]);

for (const balancing of ['priority', 'least-busy', 'proportional'] as const) {
  test(`the processor that stands in comes after the last card that is left and before the list's other processors: ${balancing}`, () => {
    const CPU: Partial<TranscodeTarget> = { id: 'cpu', enabled: true, hwAccel: 'none', workerId: 'w1' };
    /** This server's card "a" is set aside. `films`: how many there are on each entry. */
    const order = (targets: Partial<TranscodeTarget>[], films: Record<string, number> = {}) =>
      buildChain(advanced(targets, { balancing }), wants(), { ...facts([CARD.key]), report: TWO, load: { entry: (id) => films[id] ?? 0, physical: () => 0 } }).chain.map((e) => [e.entryId, e.physicalKey, e.codec]);
    const [B, ITS_CPU, THEIR_CPU, OWN_CPU] = [['b', 'local:pci:b', 'hevc'], ['a', 'local:cpu', 'h264'], ['cpu', 'worker:w1:cpu', 'h264'], ['software', 'local:cpu', 'h264']];
    // However busy the card that works is, and although the one that is set aside has no films.
    for (const films of [{}, { a: 1 }, { b: 3 }]) assert.deepEqual(order([entry('a'), entry('b')], films), [B, ITS_CPU, OWN_CPU]);
    for (const targets of [[entry('a'), entry('b'), CPU], [entry('b'), CPU, entry('a')]]) assert.deepEqual(order(targets), [B, ITS_CPU, THEIR_CPU, OWN_CPU]);
    assert.deepEqual(order([CPU, entry('a'), entry('b')]), [THEIR_CPU, B, ITS_CPU, OWN_CPU]);
    // With no other card left, or none that has room, it is where its card was.
    assert.deepEqual(order([entry('a'), CPU]), [ITS_CPU, THEIR_CPU, OWN_CPU]);
    assert.deepEqual(order([CPU, entry('a')]), [THEIR_CPU, ITS_CPU, OWN_CPU]);
    assert.deepEqual(order([entry('a'), CPU], { a: 1 }), balancing === 'priority' ? [ITS_CPU, THEIR_CPU, OWN_CPU] : [THEIR_CPU, ITS_CPU, OWN_CPU]);
    assert.deepEqual(order([entry('a'), entry('b', { maxJobs: 1 }), CPU], { b: 1 }), [ITS_CPU, THEIR_CPU, OWN_CPU]);
  });
}

test('not when CPU fallback is off, nor when the processor has an entry of its own', () => {
  const targets = [garage('gpu'), entry('b')];
  const processor = (o: Partial<TranscodeTarget> = {}) => ({ id: 'cpu', enabled: true, hwAccel: 'none' as const, workerId: 'w1', ...o });
  const aside = ['worker:w1:pci:gpu'];
  assert.deepEqual(list(advanced(targets, { softwareFallback: false }), aside), [ON_B]);
  assert.deepEqual(list(advanced([...targets, processor()]), aside), [ON_B, ['cpu', 'none', 'worker:w1:cpu'], LAST]);
  // One that is switched off, or another computer's, says nothing about this one.
  for (const other of [processor({ enabled: false }), processor({ workerId: null })]) assert.deepEqual(list(advanced([...targets, other]), aside).slice(0, 2), [ON_B, ['gpu', 'none', 'worker:w1:cpu']]);
  const standsIn = [advanced(targets), advanced(targets, { softwareFallback: false }), advanced([...targets, processor()]), { ...advanced(targets), mode: 'basic' as const }].map((t) => processorStandsIn(t, 'w1'));
  assert.deepEqual(standsIn, [true, false, false, false]);
  assert.equal(processorStandsIn(advanced([...targets, processor()]), null), true);
});

test('the processor in the place of one entry, for a film that has to leave its card', () => {
  const t = advanced([garage('gpu', { maxJobs: 2, onFailure: 'stop', encoderProfile: 'quality', conditions: { range: 'sdr' } }), entry('b')]);
  const inPlace = processorInPlaceOf(t, 'gpu', wants(), facts([]))!;
  assert.deepEqual([inPlace.entryId, inPlace.hw, inPlace.physicalKey, inPlace.maxJobs, inPlace.onFailure, inPlace.encoderProfile], ['gpu', 'none', 'worker:w1:cpu', 2, 'stop', 'default']);
  assert.equal(processorInPlaceOf(t, 'gpu', wants({ hdr: true }), facts([])), null, 'the entry isn\'t for this film');
  assert.equal(processorInPlaceOf(t, 'gpu', wants(), { ...facts([]), workerOnline: () => false }), null);
  assert.equal(processorInPlaceOf({ ...t, softwareFallback: false }, 'gpu', wants(), facts([])), null);
  assert.equal(processorInPlaceOf(t, SOFTWARE_ENTRY, wants(), facts([])), null, 'there is no such entry');
});

test('CPU fallback off and every card aside: they are used rather than this server\'s processor', () => {
  const only = (targets: Partial<TranscodeTarget>[]) => advanced(targets, { softwareFallback: false });
  const ALL = ['worker:w1:pci:gpu', 'local:pci:b'];
  const GPU = ['gpu', 'nvenc', 'worker:w1:pci:gpu'];
  assert.deepEqual(list(only([garage('gpu'), entry('b')]), ALL), [GPU, ON_B]);
  // What the entries are for still counts, as it does for full ones. When none is for this film, a card that works comes first.
  const forHdr = { conditions: { range: 'hdr' as const } };
  assert.deepEqual(list(only([garage('gpu'), entry('b', forHdr)]), ALL), [GPU]);
  assert.deepEqual(list(only([garage('gpu', forHdr), entry('b', forHdr)]), ALL.slice(0, 1)), [ON_B]);
  assert.deepEqual(list(only([garage('gpu', forHdr), entry('b', forHdr)]), ALL), [GPU, ON_B]);
});

test('what a film has just had to leave is left out in the same way, also a processor in the place of a card', () => {
  const t = advanced([garage('gpu'), entry('b')]);
  const [GPU, ITS_CPU] = ['worker:w1:pci:gpu', 'worker:w1:cpu'];
  assert.deepEqual(list(t, [], { avoided: [GPU] }), [ON_B, ['gpu', 'none', ITS_CPU], LAST]);
  assert.deepEqual(buildChain(t, wants(), facts([], [], [GPU])).skipped, ['Garage · NVIDIA GeForce RTX 3060: this film has just failed there']);
  assert.deepEqual(buildChain(t, wants(), { ...facts([], [], [GPU]), tooSlow: () => true }).skipped, ['Garage · NVIDIA GeForce RTX 3060: this film was too slow there']);
  for (const [aside, avoided] of [[[], [GPU, ITS_CPU]], [[GPU], [ITS_CPU]]]) assert.deepEqual(list(t, aside, { avoided }), [ON_B, LAST]);
  // As long as there is another one: the last resort always is.
  const all = [GPU, ITS_CPU, 'local:pci:b', 'local:cpu'];
  assert.deepEqual(list(t, [], { avoided: all }), [LAST]);
  assert.deepEqual(list({ ...t, softwareFallback: false }, [], { avoided: all }), [['gpu', 'nvenc', GPU], ON_B]);
});

/* ------------------------------- on this server ------------------------------- */

const NVENC = { skip: lacking('h264_nvenc', 'hevc_nvenc') };
/** These cards are set aside until the end of the test. */
function failedIn(t: TestContext, ...cards: FailedCard[]) {
  t.after(() => forgetCards(''));
  return cards.map((c) => setAside(c));
}
/** These settings and this result of a hardware test hold until the end of the test. */
function set(t: TestContext, transcoding: object, r: HwDetectReport | null = report([method()])) {
  t.after(() => {
    updateSettings({ transcoding: usualSettings });
    setDetectReport(null);
  });
  updateSettings({ transcoding: { ...usualSettings, ...transcoding } });
  setDetectReport(r);
}
/** What this server has stored of a card. */
const kept = (key = CARD.key) => getKv<CardRecord[]>('transcodeCardsAside', []).find((c) => c.key === key);
const lines = (what: RegExp) => recentLogLines(5000).filter((l) => what.test(l));

test('Basic: this server\'s processor alone, and the dashboard says why', NVENC, (t) => {
  set(t, { mode: 'basic', hwAccel: 'nvenc' });
  fakeConverter();
  const where = (job: ReturnType<typeof filmJob>) => [job.entry.entryId, job.entry.physicalKey];
  assert.deepEqual(where(filmJob()), ['basic', 'local:pci:a']);
  failedIn(t, CARD);
  const job = filmJob();
  assert.deepEqual(where(job), [SOFTWARE_ENTRY, 'local:cpu']);
  job.start(0);
  assert.deepEqual([job.info!.hwAccel, job.info!.hwFallback], ['none', 'nvenc is set aside until it passes its test again, used software']);
  // One that has failed its hardware test is told as ever.
  forgetCards('local:');
  setDetectReport(report([method({}, failed)]));
  const another = filmJob();
  another.start(0);
  assert.equal(another.info!.hwFallback, 'nvenc: h264_nvenc failed the hardware test, used software');
});

test('one of two cards is set aside: the other one gets the films, in HEVC', NVENC, (t) => {
  set(t, { ...advanced([entry('a'), entry('b')]), ...HEVC }, TWO);
  const begins = () => {
    const videoCodec = transcodeCodecFor(TAKES_HEVC, OPTIONS);
    const { entry: at, codec } = filmJob({ videoCodec });
    return [videoCodec, at.physicalKey, codec, settleForm({ ...OPTIONS, videoCodec }).codec];
  };
  assert.deepEqual(begins(), ['hevc', CARD.key, 'hevc', 'hevc']);
  failedIn(t, CARD);
  assert.deepEqual(begins(), ['hevc', 'local:pci:b', 'hevc', 'hevc']);
  failedIn(t, { ...CARD, key: 'local:pci:b', deviceKey: 'pci:b' });
  assert.deepEqual(begins(), ['h264', 'local:cpu', 'h264', 'h264']);
});

/** What nobody has tried yet, in a report from the middle of a hardware test. */
const TO_COME = { works: false, incomplete: true, encode: Object.fromEntries((['h264', 'hevc', 'av1'] as const).map((c) => [c, { ...failed, skipped: true, encoder: `${c}_nvenc` }])) as unknown as HwMethodResult['encode'] };
const HEVC = { allowHevcEncoding: true, preferredCodecs: ['hevc' as const, 'h264' as const] };
const TAKES_HEVC = { videoCodecs: ['h264', 'hevc'], containers: ['mp4'], audioCodecs: ['aac'] };

test('while nobody knows which card an entry means, one that is set aside counts as this one', NVENC, (t) => {
  fakeConverter();
  const where = () => {
    const { entry } = filmJob();
    return [entry.hw, entry.physicalKey, transcodeCodecFor(TAKES_HEVC, OPTIONS)];
  };
  const HERE_CPU = ['none', 'local:cpu', 'h264'];
  const part = (o: Partial<HwDetectReport> = { incomplete: true, part: true }) => report([method(TO_COME)], o);
  for (const settings of [{ mode: 'basic', hwAccel: 'nvenc' }, advanced([{ id: 'a', enabled: true, hwAccel: 'nvenc', gpuIndex: 0 }])]) {
    set(t, { ...settings, ...HEVC });
    assert.deepEqual(where(), ['nvenc', 'local:pci:a', 'hevc'], settings.mode);
    failedIn(t, CARD);
    assert.deepEqual(where(), HERE_CPU);
    setDetectReport(null);
    assert.deepEqual(where(), HERE_CPU, 'without a report');
    setDetectReport(part(), []);
    assert.deepEqual(where(), HERE_CPU, 'its turn hasn\'t come yet');
    // One that is known to work comes first again as soon as everything has been tested, whatever has become of the other.
    setDetectReport(report([method({ deviceKey: 'pci:b' }), method({ id: 'nvenc:1', gpuIndex: 1 }, failed)]));
    assert.equal(isAside(CARD.key), true);
    assert.deepEqual(where(), ['nvenc', 'local:pci:b', 'hevc'], 'it is another card');
    // One that failed in another way, or in another computer, says nothing about this one.
    forgetCards('');
    setDetectReport(null);
    failedIn(t, { ...CARD, hwAccel: 'vaapi' }, { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' });
    assert.deepEqual(where(), ['nvenc', 'local:nvidia:0', 'hevc']);
    forgetCards('');
  }
  // An entry that names its card means that one alone.
  set(t, { ...advanced([entry('b')]), ...HEVC }, null);
  failedIn(t, CARD);
  assert.deepEqual(where(), ['nvenc', 'local:pci:b', 'hevc']);
  // The dashboard says why.
  set(t, { mode: 'basic', hwAccel: 'nvenc' }, null);
  const job = filmJob();
  job.start(0);
  assert.equal(job.info!.hwFallback, 'nvenc is set aside until it passes its test again, used software');
});

test('the same for a card of another computer that hasn\'t sent its report yet', () => {
  const t = advanced([{ id: 'gpu', enabled: true, hwAccel: 'nvenc', workerId: 'w1' }, entry('b')]);
  const first = (r: HwDetectReport | null) => {
    const asked: [string, boolean][] = [];
    const aside = (key: string, rt: { placeOnly?: true }) => {
      asked.push([key, !!rt.placeOnly]);
      return false;
    };
    buildChain(t, wants(), { ...facts([]), workerReport: () => r, aside });
    return asked[0];
  };
  assert.deepEqual(first(null), ['worker:w1:nvidia:0', true]);
  assert.deepEqual(first(report([method(TO_COME)], { incomplete: true })), ['worker:w1:nvidia:0', true]);
  assert.deepEqual(first(THERE), ['worker:w1:pci:gpu', false]);
  assert.deepEqual(first(report([])), ['worker:w1:nvidia:0', false], 'its report is complete, and has no such card');
});

test('CPU fallback off and nothing else left: the plan takes the card that is set aside as it is, like the list', NVENC, (t) => {
  const both = report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' })]);
  const plays = (o: Partial<TranscodeOptions> = {}) => {
    const videoCodec = transcodeCodecFor(TAKES_HEVC, { ...OPTIONS, ...o });
    const { entryId, hw, codec } = firstTarget({ ...OPTIONS, ...o, videoCodec });
    return [videoCodec, entryId, hw, codec];
  };
  const only = (codecs: ('hevc' | 'h264')[]) => ({ conditions: { codecs } });
  const off = { softwareFallback: false };
  const sets = (targets: Partial<TranscodeTarget>[], o: object = {}) => set(t, { ...advanced(targets, o), ...HEVC }, both);
  failedIn(t, CARD);
  sets([entry('a', only(['hevc']))], off);
  assert.deepEqual(plays(), ['hevc', 'a', 'nvenc', 'hevc'], 'the card, and not this server\'s processor');
  sets([entry('a')], off);
  assert.deepEqual(plays(), ['hevc', 'a', 'nvenc', 'hevc']);
  sets([entry('a', only(['hevc']))]);
  assert.deepEqual(plays(), ['h264', SOFTWARE_ENTRY, 'none', 'h264'], 'CPU fallback is on');
  // Something else is left: a card for H.264 alone.
  sets([entry('a', only(['hevc'])), entry('b', only(['h264']))], off);
  assert.deepEqual(plays(), ['h264', 'b', 'nvenc', 'h264']);
  // That one is for films in HDR alone: for this one nothing else is left.
  sets([entry('a', { conditions: { codecs: ['hevc'], range: 'sdr' } }), entry('b', { conditions: { codecs: ['h264'], range: 'hdr' } })], off);
  assert.deepEqual([plays(), plays({ hdr: true })], [['hevc', 'a', 'nvenc', 'hevc'], ['h264', 'b', 'nvenc', 'h264']]);
});

test('CPU fallback off: a card that works gets the film, whatever codec it is there for, before one that is set aside', { skip: lacking('h264_nvenc', 'hevc_nvenc', 'av1_nvenc') }, (t) => {
  const card = (id: string, gpuIndex: number) => method({ id: `nvenc:${gpuIndex}`, gpuIndex, deviceKey: `pci:${id}`, encode: { ...method().encode, av1: { ...fits, encoder: 'av1_nvenc' } } });
  const cards = report([card('a', 0), card('b', 1), card('c', 2)]);
  const plays = (o: Partial<TranscodeOptions> = {}, videoCodecs = ['h264', 'hevc', 'av1']) => {
    const videoCodec = transcodeCodecFor({ videoCodecs }, { ...OPTIONS, ...o });
    const { entryId, hw, codec } = firstTarget({ ...OPTIONS, ...o, videoCodec });
    return [videoCodec, entryId, hw, codec];
  };
  type Codec = 'h264' | 'hevc' | 'av1';
  const only = (codec: Codec, range?: 'hdr') => ({ conditions: { codecs: [codec], ...(range ? { range } : {}) } });
  const sets = (preferredCodecs: Codec[], ...targets: Partial<TranscodeTarget>[]) =>
    set(t, { ...advanced(targets, { softwareFallback: false }), allowHevcEncoding: true, allowAv1Encoding: true, preferredCodecs }, cards);
  failedIn(t, CARD);
  // The card that is set aside is there for another codec, which would be planned if it were not.
  sets(['av1', 'hevc', 'h264'], entry('a'), entry('b', only('hevc')));
  assert.deepEqual(plays(), ['hevc', 'b', 'nvenc', 'hevc'], 'for every codec');
  assert.deepEqual(plays({}, ['h264', 'av1']), ['av1', 'a', 'nvenc', 'av1'], 'a player that takes nothing of what is left');
  sets(['av1', 'hevc', 'h264'], entry('a', only('av1')), entry('b', only('hevc')));
  assert.deepEqual(plays(), ['hevc', 'b', 'nvenc', 'hevc'], 'for AV1 alone');
  sets(['hevc', 'av1', 'h264'], entry('a', only('hevc')), entry('b', only('av1')));
  assert.deepEqual(plays(), ['av1', 'b', 'nvenc', 'av1'], 'for HEVC alone');
  // Only what is there for this film counts as left, and it counts also when another one that isn't would be asked first.
  sets(['av1', 'hevc', 'h264'], entry('a'), entry('b', only('hevc', 'hdr')));
  assert.deepEqual([plays(), plays({ hdr: true })], [['av1', 'a', 'nvenc', 'av1'], ['hevc', 'b', 'nvenc', 'hevc']]);
  sets(['av1', 'hevc', 'h264'], entry('a'), entry('b', only('hevc')), entry('c', only('av1', 'hdr')));
  assert.deepEqual([plays(), plays({ hdr: true })], [['hevc', 'b', 'nvenc', 'hevc'], ['av1', 'c', 'nvenc', 'av1']]);
});

/** Admin → Transcoding → Detect hardware, as an admin's browser asks for it. */
async function detectPage(t: TestContext) {
  const { detect } = await adminPages(t);
  return detect;
}

/** That, and the cards of a worker as the same page shows them. */
async function adminPages(t: TestContext) {
  const app = await buildApp();
  t.after(() => app.close());
  const user = await createUser({ username: `admin-${Math.random().toString(36).slice(2)}`, password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(user.id, { deviceId: user.id, deviceName: 'Cards', platform: 'web' } as Parameters<typeof issueToken>[1]);
  const ask = async (method: 'GET' | 'POST', page: string) => {
    const r = await app.inject({ method, url: `/api/v1/admin/${page}`, headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.statusCode, 200, r.body);
    return r.json();
  };
  return {
    detect: async (method: 'GET' | 'POST') => (await ask(method, 'transcoding/detect')) as { report: HwDetectReport | null; cardsAside: CardAsideInfo[] },
    cardsOf: async (id: string) => ((await ask('GET', 'workers')) as TranscodeWorkerInfo[]).find((w) => w.id === id)!.cardsAside!,
  };
}

test('Detect hardware names this server\'s cards that are set aside, and whether its processor goes on', async (t) => {
  const page = await detectPage(t);
  const processor = async (transcoding: object, r?: HwDetectReport | null) => {
    set(t, transcoding, r);
    return (await page('GET')).cardsAside.map((c) => c.processor);
  };
  const BASIC = { mode: 'basic', hwAccel: 'nvenc' };
  assert.deepEqual(await processor(BASIC), []);
  failedIn(t, CARD, { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' });
  assert.deepEqual(await page('GET'), {
    report: JSON.parse(JSON.stringify(getDetectReport())),
    cardsAside: [{ deviceKey: 'pci:a', name: 'NVIDIA GeForce RTX 3060', since: new Date(kept()!.since!).toISOString(), processor: true }],
  });
  assert.deepEqual(await processor(BASIC, null), [true], 'also without a report');
  const two = report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' })]);
  assert.deepEqual(await processor({ ...BASIC, gpuIndex: 1 }, two), [false], 'its other card is switched on');
  assert.deepEqual(await processor({ ...BASIC, hwAccel: 'none' }), [true], 'the admin has switched to software');
  assert.deepEqual(await processor(advanced([entry('a')])), [true]);
  assert.deepEqual(await processor(advanced([entry('a')], { softwareFallback: false })), [false]);
  assert.deepEqual(await processor(advanced([entry('a'), { id: 'cpu', enabled: true, hwAccel: 'none' }], { softwareFallback: false })), [true]);
  // Its processor is the last resort for every film, whatever codec the entries are for. With CPU fallback off it has only its own entry.
  const HEVC = { conditions: { codecs: ['hevc' as const] } };
  const own = { id: 'cpu', enabled: true, hwAccel: 'none' as const, ...HEVC };
  assert.deepEqual(await processor(advanced([entry('a', HEVC)])), [true]);
  assert.deepEqual(await processor(advanced([entry('a'), own])), [true]);
  assert.deepEqual(await processor(advanced([entry('a'), own], { softwareFallback: false })), [false], 'a processor makes no HEVC');
});

test('nothing is said of the processor while another card of the list takes the films', NVENC, async (t) => {
  const { detect, cardsOf } = await adminPages(t);
  const w = computer(t);
  reg.saveReport(w.id, report([method({ deviceKey: 'pci:a' })]));
  let line = w.comes();
  /** What the page says of this server's card "a" and of the worker's, when the list is this one: does the processor go on? */
  const goOn = async (targets: Partial<TranscodeTarget>[], o: object = {}) => {
    set(t, advanced(targets, o), TWO);
    return [(await detect('GET')).cardsAside, await cardsOf(w.id)].map((cards) => cards.map((c) => c.processor));
  };
  const [A, B, THEIRS] = [entry('a'), entry('b'), entry('a', { id: 'theirs', workerId: w.id })];
  failedIn(t, CARD);
  assert.deepEqual(await goOn([A]), [[true], []]);
  assert.deepEqual(await goOn([A, B]), [[false], []], 'its second card');
  assert.deepEqual(await goOn([A, THEIRS]), [[false], []], 'a card of another computer');
  line.goes();
  assert.deepEqual(await goOn([A, THEIRS]), [[true], []], 'that is offline');
  line = w.comes();
  // One that isn't there for all of its films leaves the others to the processor, unless the card that failed was there for no other ones.
  const only = (x: Partial<TranscodeTarget>, conditions: TranscodeTarget['conditions']) => ({ ...x, conditions });
  assert.deepEqual(await goOn([A, only(B, { range: 'hdr' })]), [[true], []]);
  assert.deepEqual(await goOn([A, only(B, { codecs: ['hevc'] })]), [[true], []]);
  assert.deepEqual(await goOn([A, only(B, { codecs: ['hevc', 'h264'] })]), [[false], []]);
  assert.deepEqual(await goOn([only(A, { range: 'hdr', minSourceHeight: 2000 }), only(B, { range: 'hdr' })]), [[false], []]);
  assert.deepEqual(await goOn([only(A, { range: 'sdr' }), only(B, { range: 'hdr' })]), [[true], []]);
  // A processor with an entry of its own gets films when that comes before the card's.
  const CPU: Partial<TranscodeTarget> = { id: 'cpu', enabled: true, hwAccel: 'none' };
  assert.deepEqual([await goOn([A, CPU, B]), await goOn([A, B, CPU])], [[[true], []], [[false], []]]);
  // A card that has failed its hardware test, or is set aside as well, takes none.
  set(t, advanced([A, B]), report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' }, failed)]));
  assert.deepEqual((await detect('GET')).cardsAside.map((c) => c.processor), [true]);
  failedIn(t, w.card);
  assert.deepEqual(await goOn([A, THEIRS]), [[true], [true]]);
  // For the worker's card this server's is another one.
  assert.deepEqual(await goOn([A, B, THEIRS]), [[false], [false]]);
});

test('a worker\'s card is set aside: that its processor goes on is said only when films can go to that computer at all', async (t) => {
  const { cardsOf } = await adminPages(t);
  const w = computer(t);
  reg.saveReport(w.id, report([method()]));
  const line = w.comes();
  failedIn(t, w.card);
  const theirs = [entry('a', { workerId: w.id })];
  /** In Basic mode, with Automatic and by a list. */
  const goesOn = async () => {
    const said: boolean[] = [];
    for (const settings of [{ mode: 'basic', hwAccel: 'none' }, advanced(theirs, { balancing: 'automatic' }), advanced(theirs)]) {
      set(t, settings);
      said.push(...(await cardsOf(w.id)).map((c) => c.processor));
    }
    return said;
  };
  assert.deepEqual(await goesOn(), [false, true, true], 'nobody has chosen yet whether it is to help');
  for (const [use, expected] of [['auto', true], ['busy', true], ['never', false]] as const) {
    setUse(w.id, use);
    assert.deepEqual(await goesOn(), [expected, expected, expected], use);
  }
  setUse(w.id, 'auto');
  line.goes();
  assert.deepEqual(await goesOn(), [false, false, false], 'it is offline');
});

/** Films in a library of their own, so many ms long as their files say, and a user who plays them in a browser: `plays` gives the new session's job. */
async function withFilms(t: TestContext, durationMs: number, deviceProfile: object, ...films: string[]) {
  const app = await buildApp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-cards-aside-'));
  const endAll = () => {
    stopAllSessions();
    warmSlots.clear();
  };
  t.after(async () => {
    endAll();
    await app.close();
    await removeAll(dir);
  });
  const [id] = films;
  const user = await createUser({ username: id, password: 'pw-123456', isAdmin: true });
  const { token } = issueToken(user.id, { deviceId: id, deviceName: 'Cards', platform: 'web' } as Parameters<typeof issueToken>[1]);
  const now = new Date().toISOString();
  db.insert('libraries', { id: `${id}-lib`, name: 'Films', type: 'movies', paths: JSON.stringify([dir]), created_at: now });
  const fileOf = (name: string) => path.join(dir, `${name}.mkv`);
  for (const name of films) {
    fs.writeFileSync(fileOf(name), 'a film');
    db.insert('items', { id: name, library_id: `${id}-lib`, type: 'movie', title: name, sort_title: name, duration_ms: durationMs, added_at: now, updated_at: now });
    db.insert('media', {
      id: `${name}-media`, item_id: name, path: fileOf(name), duration_ms: durationMs, size: 6, mtime: 1, probed_at: now, container: 'mkv', bitrate: 12_000, hdr: 0, video_range: 'null', subs: '[]',
      width: 1920, height: 1080, video_codec: 'vp9', audio: JSON.stringify([{ index: 1, codec: 'dts', language: 'eng', title: null, channels: 2, default: true, formatLabel: 'DTS' }]),
    });
  }
  const plays = async (name: string, adaptive = false) => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/playback/${name}`, headers: { authorization: `Bearer ${token}` }, payload: { startMs: 0, deviceProfile, adaptive } });
    assert.equal(r.statusCode, 200, r.body);
    return getSession((r.json() as PlaybackInfo).sessionId)!.job! as Job;
  };
  return { fileOf, plays, endAll };
}

test('no HEVC is planned for a card that is set aside, also not from a kept plan', NVENC, async (t) => {
  const profile = { videoCodecs: ['h264', 'hevc'], containers: ['mp4'], audioCodecs: ['aac'] };
  const planned = () => transcodeCodecFor(profile, OPTIONS);
  const both = report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' })]);
  set(t, { ...advanced([entry('a'), entry('b')]), ...HEVC }, both);
  assert.equal(planned(), 'hevc');
  failedIn(t, CARD);
  assert.equal(planned(), 'hevc', 'the other card can');
  failedIn(t, { ...CARD, key: 'local:pci:b', deviceKey: 'pci:b' });
  assert.equal(planned(), 'h264');
  set(t, { mode: 'basic', hwAccel: 'nvenc', ...HEVC }, both);
  assert.equal(planned(), 'h264');
  forgetCards('');
  assert.equal(planned(), 'hevc');

  // Play keeps its decision for a minute.
  fakeConverter();
  const vibe = await withFilms(t, 7_200_000, profile, 'cards-film');
  const plays = async () => {
    const { opts } = await vibe.plays('cards-film');
    vibe.endAll();
    return opts.videoCodec;
  };
  assert.equal(await plays(), 'hevc');
  failedIn(t, CARD);
  assert.equal(await plays(), 'h264');
  forgetCards('');
  assert.equal(await plays(), 'hevc', 'as soon as it is back');
});

test('it is still aside after a restart, and through the old report a worker sends when it connects', async (t) => {
  const { id } = reg.createWorker('Office').worker;
  t.after(() => reg.deleteWorker(id));
  const there: FailedCard = { ...CARD, key: `worker:${id}:pci:a`, computer: 'Office' };
  const old = report([method({ driverVersion: '560.35' })]);
  /** As it comes in from the worker. */
  const sends = (r: HwDetectReport) => reg.saveReport(id, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!);
  sends(old);
  failedIn(t, CARD, there);
  // (A fresh copy of the module, with the same database.)
  const restarted: typeof import('../src/services/cardsAside.ts') = await import('../src/services/cardsAside.ts?restart');
  assert.notEqual(restarted.isAside, isAside);
  assert.deepEqual([CARD.key, there.key, 'local:pci:b'].map(restarted.isAside), [true, true, false]);
  assert.deepEqual([restarted.cardsAside(null), restarted.cardsAside(id)], [cardsAside(null), cardsAside(id)]);

  sends(old);
  assert.equal(isAside(there.key), true, 'that isn\'t a new test');
  const later = { ranAt: '2026-12-26T09:00:00.000Z' }; // (Its clock is slow.)
  sends(report([method({ incomplete: true, works: false, encode: { ...method().encode, h264: { ...failed, skipped: true, encoder: 'h264_nvenc' } } })], { ...later, incomplete: true }));
  assert.equal(isAside(there.key), true, 'its turn hasn\'t come yet');
  sends(report([method({ incomplete: true })], { ...later, incomplete: true }));
  assert.equal(isAside(there.key), true, 'it hangs, and was left out: that it works is from an earlier test');
  sends(report([method({}, failed)], later));
  assert.equal(isAside(there.key), true, 'it doesn\'t work');
  sends(report([method()], later));
  assert.deepEqual([isAside(there.key), isAside(CARD.key)], [false, true]);
  assert.deepEqual([kept(there.key)!.since, kept(there.key)!.passedAt! > 0], [null, true], 'it is remembered for a day');
});

test('with another driver than the one it failed with, a report in which it works brings it back', (t) => {
  failedIn(t, CARD);
  const sends = (driverVersion?: string, works = true) => reportArrived(null, report([method({ ...(driverVersion ? { driverVersion } : {}) }, works ? fits : failed)]));
  sends('560.35');
  sends(undefined);
  sends('570.1', false);
  assert.equal(isAside(CARD.key), true);
  sends('570.1');
  assert.deepEqual([isAside(CARD.key), kept()], [false, undefined]);
  // What was before the new driver doesn't count any more.
  failedIn(t, { ...IN_ANOTHER, driverVersion: '570.1' });
  assert.equal(kept()!.holds, 0);
});

/** A report's list of devices: the card in the place "a" is this model (null: nobody knows). */
const inItsPlace = (pciId: string | null): Pick<HwDetectReport, 'devices'> =>
  ({ devices: [{ kind: 'dri', path: '/dev/dri/renderD128', name: 'Intel Graphics', driver: 'xe', vendor: 'intel', index: 0, pci: 'a', pciId }] });

test('another model in the place of a card is another card, also with the same driver: what was known of the last one is over, here and at a worker', (t) => {
  const { id } = reg.createWorker('Den').worker;
  t.after(() => reg.deleteWorker(id));
  const here = { ...CARD, pciId: A380 };
  const there = { ...here, key: `worker:${id}:pci:a`, computer: 'Den' };
  /** Unless `later` is set the time is that of the test before they failed: a new card alone is tested, and the time of the whole test stays. */
  const both = (pciId: string | null, { h264 = fits, later = {} }: { h264?: object; later?: object } = {}) => {
    const r = report([method({ driverVersion: '560.35' }, h264)], { ...inItsPlace(pciId), ...later });
    reportArrived(null, r);
    reg.saveReport(id, reg.normaliseReport(JSON.parse(JSON.stringify(r)))!);
  };
  const aside = () => [here, there].map(({ key }) => isAside(key));
  const records = () => [here, there].map(({ key }) => kept(key));
  failedIn(t, here, there);
  for (const [pciId, what] of [[A380, 'the same'], [null, 'nobody knows which one']] as const) {
    both(pciId);
    assert.deepEqual(aside(), [true, true], what);
  }
  both(B580);
  assert.deepEqual([aside(), records()], [[false, false], [undefined, undefined]]);
  // That this one fails its test as well is in its report, and says nothing about films.
  failedIn(t, here, there);
  both(B580, { h264: failed });
  assert.deepEqual(aside(), [false, false]);
  // The last one was back in use, and remembered for a day.
  failedIn(t, here, there);
  both(A380, { later: { ranAt: '2026-12-26T12:00:00.000Z' } });
  assert.deepEqual(records().map((c) => c && [c.since, c.pciId]), [[null, A380], [null, A380]]);
  both(B580);
  assert.deepEqual(records(), [undefined, undefined]);
  // What an older version has stored doesn't say which one it was.
  for (const { pciId: _pciId, ...older } of [here, there]) failedIn(t, older as FailedCard);
  both(B580);
  assert.deepEqual(aside(), [true, true]);
  // One that was only suspected, before another device had made the place.
  for (const [pciId, proved] of [[A380, true], [B580, false]] as const) {
    forgetCards('');
    for (const card of [here, there]) suspect(card, film('suspected'), 40);
    both(pciId);
    placeMade(film('suspected'), 'worker:w2:cpu', 40, 44);
    assert.deepEqual(aside(), [proved, proved], pciId);
  }
});

test('which model it was is kept over a restart', async (t) => {
  failedIn(t, { ...CARD, pciId: A380 });
  const restarted: typeof import('../src/services/cardsAside.ts') = await import('../src/services/cardsAside.ts?model');
  assert.equal(restarted.cardsAside(null)[0].pciId, A380);
  restarted.reportArrived(null, report([method()], inItsPlace(B580)));
  assert.equal(restarted.isAside(CARD.key), false);
});

test('what can\'t be read of the stored list counts as empty', async (t) => {
  failedIn(t, CARD);
  const [good] = getKv<CardRecord[]>('transcodeCardsAside', []);
  const read = async (stored: unknown, name: string) => {
    setKv('transcodeCardsAside', stored);
    const { cardsAside: all }: typeof import('../src/services/cardsAside.ts') = await import(`../src/services/cardsAside.ts?${name}`);
    return all(null);
  };
  assert.deepEqual(await read('no list', 'text'), []);
  assert.deepEqual(await read({ key: 'local:pci:a' }, 'object'), []);
  assert.deepEqual(await read([null, 7, { key: 'local:pci:x' }, { ...good, hwAccel: 'a new kind' }, good], 'broken'), [good]);
  const [mended] = await read([{ ...good, nextAt: 'soon', tests: null }], 'half');
  assert.deepEqual([mended.nextAt, mended.tests], [good.since, 0], 'it is tested');
});

test('a card is set aside also when that can\'t be stored', (t) => {
  t.after(() => forgetCards(''));
  const full = () => { throw new Error('database or disk is full'); };
  const [upsert, insert] = [t.mock.method(db, 'upsert', full), t.mock.method(db, 'insert', full)];
  assert.equal(setAside(CARD), true);
  assert.deepEqual([isAside(CARD.key), upsert.mock.callCount(), insert.mock.callCount()], [true, 1, 1]);
  t.mock.restoreAll();
  assert.equal(kept(), undefined);
});

test('a processor is never set aside, and an address is never kept', (t) => {
  assert.deepEqual(failedIn(t, { ...CARD, key: 'local:cpu', hwAccel: 'none', deviceKey: 'cpu' }, { ...CARD, key: 'worker:w1:cpu', deviceKey: 'cpu' }), [false, false]);
  assert.deepEqual([cardsAside(null), cardsAside('w1')], [[], []]);
  failedIn(t, { ...CARD, film: 'http://user:secret@films.example/one.mkv', why: 'http://user:secret@films.example/one.mkv?token=secret: Input/output error' });
  assert.deepEqual([kept()!.film, /secret/.test(JSON.stringify(kept()))], [null, false]);
  assert.match(kept()!.why, /Input\/output error/);
  assert.deepEqual(lines(/secret/), []);
});

/* ------------------------------- its own test ------------------------------- */

const usualTest = { ...hardwareTest };
const fine: RunResult = { ok: true, error: null, fps: 100, timedOut: false };
/** `run` stands for the converter until the end of the test. Gives the commands that it got. */
function converter(t: TestContext, run: (args: string[]) => RunResult | Promise<RunResult> = () => fine, cards: HwDevice[] = []) {
  const commands: string[] = [];
  t.after(() => void Object.assign(hardwareTest, usualTest));
  hardwareTest.cards = () => cards;
  hardwareTest.run = async (args) => {
    if (args.at(-1)!.endsWith('.mp4')) fs.writeFileSync(args.at(-1)!, '');
    else commands.push(args.join(' '));
    return run(args);
  };
  return commands;
}

test('one conversion, on that card, the way it is known to work', async (t) => {
  const intel = method({ id: 'vaapi:/dev/dri/renderD129', hwAccel: 'vaapi', device: '/dev/dri/renderD129', gpuIndex: null, deviceKey: 'pci:i' });
  Object.assign(intel.encode.h264, { encoder: 'h264_vaapi', lowPower: true });
  set(t, {}, report([method(), method({ id: 'nvenc:1', gpuIndex: 2, cudaIndex: 1, deviceKey: 'pci:b' }), intel]));
  const before = getDetectReport(false);
  const heard: unknown[] = [];
  t.after(onHardwareTest({ running: (on) => void heard.push(on), stored: () => void heard.push('a report') }));
  const commands = converter(t);
  assert.deepEqual(await testCard({ hwAccel: 'nvenc', deviceKey: 'pci:b' }), YES);
  assert.deepEqual(await testCard({ hwAccel: 'vaapi', deviceKey: 'pci:i' }), YES);
  assert.equal(commands.length, 2);
  assert.match(commands[0], /cuda=cu:1\b.* -t 2 .*-c:v h264_nvenc /);
  assert.match(commands[1], /renderD129.* -t 2 .*-c:v h264_vaapi .*-low_power 1/);
  assert.deepEqual([getDetectReport(false) === before, heard], [true, []], 'the report stays, and nobody is told of a hardware test');
  // One that isn't there any more can't pass.
  const { works, error } = await testCard({ hwAccel: 'nvenc', deviceKey: 'pci:gone' }) as Exclude<CardTest, string>;
  assert.deepEqual([works, typeof error, commands.length], [false, 'string', 2]);
  // Without a report nobody knows where a card is. One that never had a key is the one in the settings.
  set(t, { gpuIndex: 3 }, null);
  assert.deepEqual([await testCard({ hwAccel: 'nvenc', deviceKey: 'pci:b' }), commands.length], ['busy', 2]);
  assert.deepEqual([await testCard({ hwAccel: 'nvenc', deviceKey: null }), commands.length], [YES, 3]);
  assert.match(commands[2], /cuda=cu:3\b/);
});

test('a card that no result names is tried as its entry means it, and only as long as there is such an entry', async (t) => {
  // The number of the entry is NVIDIA's own, and the report has the card in another place. (There it has failed its test.)
  const elsewhere = report([method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' }, failed)]);
  const byNumber = { key: 'local:nvidia:0', hwAccel: 'nvenc' as const, deviceKey: 'nvidia:0' };
  let answer = fine;
  const commands = converter(t, () => answer);
  for (const settings of [{ mode: 'basic', hwAccel: 'nvenc', gpuIndex: 0 }, advanced([{ id: 'x', enabled: true, hwAccel: 'nvenc', gpuIndex: 0, workerId: 'w1' }, { id: 'a', enabled: true, hwAccel: 'nvenc', gpuIndex: 0 }], { hwAccel: 'none', gpuIndex: 3 })]) {
    set(t, settings, elsewhere);
    commands.length = 0;
    answer = fine;
    assert.deepEqual([await testCard(byNumber), commands.length], [YES, 1], settings.mode);
    assert.match(commands[0], /cuda=cu:0\b.* -c:v h264_nvenc /);
    answer = { ...fine, ok: false, error: 'Cannot load the driver', fps: null };
    assert.deepEqual([await testCard(byNumber), commands.length], [NO, 2]);
  }
  assert.equal(getDetectReport(false), elsewhere, 'the report stays');
  set(t, { mode: 'basic', hwAccel: 'nvenc', gpuIndex: 2 }, elsewhere);
  const { works } = await testCard(byNumber) as Exclude<CardTest, string>;
  assert.deepEqual([works, commands.length], [false, 2], 'no entry means it any more');
  if (process.platform !== 'linux') return;
  // The same for a render device by another of its names.
  const device = '/dev/dri/by-path/pci-0000:00:02.0-render';
  const intel = method({ id: 'vaapi:/dev/dri/renderD128', hwAccel: 'vaapi', device: '/dev/dri/renderD128', gpuIndex: null, deviceKey: 'pci:0000:00:02.0' });
  set(t, { mode: 'basic', hwAccel: 'vaapi', vaapiDevice: device }, report([intel]));
  answer = fine;
  assert.deepEqual([await testCard({ key: `local:dri:${device}`, hwAccel: 'vaapi', deviceKey: `dri:${device}` }), commands.length], [YES, 3]);
  assert.ok(commands[2].includes(device), commands[2]);
});

test('its test says what the converter says, and knows a card that has no free place', async (t) => {
  set(t, {});
  let answer: RunResult = { ok: false, error: 'No capable devices found', fps: null, timedOut: false };
  converter(t, () => answer);
  const tested = () => testCard({ hwAccel: 'nvenc', deviceKey: 'pci:a' });
  assert.deepEqual(await tested(), { works: false, error: 'No capable devices found' });
  answer = { ...answer, stderr: '[h264_nvenc @ 0x55] OpenEncodeSessionEx failed: incompatible client key (21): (no details)\nConversion failed!' };
  assert.equal(await tested(), 'busy');
  // (Windows doesn't start a script like a program.)
  if (process.platform !== 'win32') {
    // The words that matter are far from the end of what it says.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-cards-aside-'));
    t.after(() => removeAll(dir));
    const bin = path.join(dir, 'full');
    fs.writeFileSync(bin, '#!/bin/sh\necho "[h264_nvenc @ 0x55] OpenEncodeSessionEx failed: out of memory (10): (no details)" >&2\nfor n in 1 2 3 4 5 6 7 8 9; do echo "Error $n" >&2; done\nexit 1\n', { mode: 0o755 });
    hardwareTest.run = () => runFfmpeg([], 10_000, bin);
    assert.equal(await tested(), 'busy');
  }
});

/** NVIDIA cards as this system lists them, each with its driver. */
const nvidia = (n: number, driverVersion = '560.35'): HwDevice => ({
  path: null, name: `NVIDIA GeForce RTX 306${n}`, vendor: 'nvidia', index: n, driverVersion,
  ...(process.platform === 'win32' ? { kind: 'windows-gpu', driver: null, pci: `PCI\\VEN_10DE&DEV_250${n}\\4&${n}` } : { kind: 'nvidia', driver: 'nvidia', pci: `0000:0${n}:00.0` }),
});
const onCard = (commands: string[], n: number) => commands.filter((c) => c.includes(`cuda=cu:${n}`)).length;
/** The n-th of them, as a film that has failed on it says it. */
const asFailed = (n: number): FailedCard => {
  const deviceKey = deviceKeyOf(nvidia(n))!;
  return { ...CARD, key: `local:${deviceKey}`, deviceKey, name: nvidia(n).name, reportRanAt: getDetectReport(false)?.ranAt ?? null };
};

// (macOS has no cards to choose from.)
if (process.platform !== 'darwin') {
  test('it waits for a hardware test that is running, and no look at the cards takes it for one', NVENC, async (t) => {
    set(t, {}, null);
    let letGo = () => {};
    const waiting = new Promise<void>((r) => (letGo = r));
    let whole: Promise<HwDetectReport> | undefined;
    // (A test that has failed can have left one waiting.)
    t.after(async () => {
      letGo();
      await whole;
    });
    let held = true;
    const commands = converter(t, async () => {
      if (held) await waiting;
      return fine;
    }, [nvidia(0)]);
    whole = detectHardware();
    await until('the first conversion', () => commands.length > 0);
    const one = testCard(asFailed(0));
    letGo();
    const report = await whole;
    assert.equal(report.methods.filter((m) => m.hwAccel === 'nvenc' && m.works).length, 1);
    const before = commands.length;
    assert.deepEqual([await one, commands.length - before], [YES, 1], 'one more, after all the others');

    // Meanwhile somebody looks whether the cards are the same.
    held = false;
    let goOn = () => {};
    const stands = new Promise<void>((r) => (goOn = r));
    const usual = hardwareTest.run;
    hardwareTest.run = async (args) => {
      await stands;
      return usual(args);
    };
    const another = testCard(asFailed(0));
    assert.equal(await detectIfChanged(), false, 'nothing has changed, and that is known at once');
    goOn();
    assert.deepEqual(await another, YES);
  });

  test('a card that its last hardware test says doesn\'t work is tested with everything once it has passed', NVENC, async (t) => {
    set(t, {}, null);
    const cards = [nvidia(0), nvidia(1)];
    let broken = true;
    const commands = converter(t, (args) => (broken && args.join(' ').includes('cuda=cu:0') ? { ...fine, ok: false, error: 'Cannot load the driver', fps: null } : fine), cards);
    await detectHardware();
    const works = () => getDetectReport(false)!.methods.filter((m) => m.hwAccel === 'nvenc').map((m) => m.works);
    assert.deepEqual(works(), [false, true]);
    commands.length = 0;
    assert.deepEqual(await testCard(asFailed(0)), { works: false, error: 'Cannot load the driver' });
    assert.deepEqual([commands.length, works()], [1, [false, true]]);
    broken = false;
    assert.deepEqual(await testCard(asFailed(0)), YES);
    await until('its result', () => works()[0]);
    assert.ok(onCard(commands, 0) > 3);
    assert.equal(onCard(commands, 1), 0);
  });

  test('the answer to Detect hardware names those that are still set aside after it', NVENC, async (t) => {
    set(t, {}, null);
    let broken = true;
    converter(t, (args) => (broken && args.join(' ').includes('cuda=cu:0') ? { ...fine, ok: false, error: 'Cannot load the driver', fps: null } : fine), [nvidia(0), nvidia(1)]);
    const page = await detectPage(t);
    assert.deepEqual((await page('POST')).cardsAside, []);
    failedIn(t, asFailed(0), asFailed(1));
    const names = async (method: 'GET' | 'POST') => (await page(method)).cardsAside.map((c) => c.name);
    assert.deepEqual(await names('GET'), [nvidia(0).name, nvidia(1).name]);
    assert.deepEqual(await names('POST'), [nvidia(0).name]);
    broken = false;
    assert.deepEqual(await names('POST'), []);
  });

  test('a test of another card alone doesn\'t bring it back', NVENC, async (t) => {
    set(t, {}, null);
    let cards = [nvidia(0), nvidia(1)];
    converter(t);
    hardwareTest.cards = () => cards;
    await detectHardware();
    const [one, other] = [asFailed(0), asFailed(1)];
    failedIn(t, one, other);
    const aside = () => [one, other].map((c) => isAside(c.key));
    await testDevices([other.deviceKey!]);
    assert.deepEqual(aside(), [true, true]);
    // With another driver it does, and that is for the one that has it.
    cards = [nvidia(0), nvidia(1, '570.1')];
    await testDevices([other.deviceKey!]);
    assert.deepEqual(aside(), [true, false]);
    // A test of everything does.
    await detectHardware();
    assert.deepEqual(aside(), [false, false]);
  });
}

/* ------------------------------- until it is back ------------------------------- */

const FILM: WorkKind = { codec: 'h264', above1080: false, hdr: false, burnIn: false };
const flush = () => new Promise((r) => setImmediate(r));

/** Vibe is running, by a clock that the test moves on. `answers`: what comes out when a card is tested, if that isn't done as ever. */
function running(t: TestContext, answers?: (c: CardRecord) => CardTest | Promise<CardTest>) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 });
  const usual = { ...cardTester };
  const tested: [string, number][] = [];
  const asks = async (c: CardRecord) => {
    tested.push([c.key, (Date.now() - T0) / MIN]);
    return answers!(c);
  };
  if (answers) Object.assign(cardTester, { here: asks, there: (_: string, c: CardRecord) => asks(c) });
  let stop = watchCardsAside();
  t.after(() => {
    stop();
    Object.assign(cardTester, usual);
  });
  return {
    tested,
    pass: async (minutes: number) => {
      for (let i = 0; i < minutes * 4; i++) {
        t.mock.timers.tick(MIN / 4);
        await flush();
      }
    },
    restart: async () => {
      stop();
      stop = watchCardsAside();
      await flush();
    },
  };
}

test('the server has them tested from its start on', { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-cards-start-'));
  // Its own program, on a data folder that knows of one.
  const start = `const { setKv } = await import('./src/services/settings.ts'); setKv('transcodeCardsAside', ${JSON.stringify([cardFailed(undefined, CARD, Date.now())])}); await import('./src/index.ts');`;
  const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '-e', start], {
    cwd: path.resolve(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MEDIAMAX_DATA: dir, MEDIAMAX_PORT: '0', MEDIAMAX_HOST: '127.0.0.1', MEDIAMAX_NO_SCHEDULER: '1', MEDIAMAX_NO_HWDETECT: '1', MEDIAMAX_LOG_LEVEL: 'debug' },
  });
  const gone = once(server, 'close');
  t.after(async () => {
    server.kill('SIGKILL');
    await gone;
    await removeAll(dir);
  });
  let out = '';
  for (const s of [server.stdout, server.stderr]) s.on('data', (d) => (out += d));
  // (Without a hardware test nobody knows where that card is, so its test is over at once.)
  const tested = () => out.includes(`${CARD.name} (${CARD.key}) stays set aside: it couldn't be tried just now`);
  await until('its test', () => tested() || server.exitCode !== null, 40_000).catch(() => {});
  assert.ok(tested(), out);
});

test('a card is offered again when it has passed, and only its own figures are forgotten', async (t) => {
  const devices = ['local:pci:a', 'local:pci:ab', 'local:cpu', 'worker:w1:pci:a'];
  const learned = () => devices.map((d) => speedMemory.level(d, FILM, 1).faster);
  for (const d of devices) speedMemory.learn(d, FILM, { faster: true }, 1, 1080);
  t.after(() => speedMemory.clear());
  let answer: CardTest = NO;
  const { tested, pass } = running(t, () => answer);
  const changes: boolean[] = [];
  t.after(onCardChange(() => void changes.push(isAside(CARD.key))));
  failedIn(t, CARD);
  await flush();
  assert.deepEqual([tested, learned(), changes], [[[CARD.key, 0]], [true, true, true, true], [true]]);
  await pass(29);
  assert.deepEqual([tested.map(([, at]) => at), isAside(CARD.key)], [[0, 1, 5], true]);
  answer = YES;
  await pass(1);
  assert.deepEqual([tested.map(([, at]) => at), isAside(CARD.key), cardsAside(null)], [[0, 1, 5, 30], false, []]);
  assert.deepEqual([learned(), changes], [[false, true, true, true], [true, false]]);
  assert.equal(lines(/NVIDIA GeForce RTX 3060 \(local:pci:a\) is used again: it has passed its test/).length, 1);
  await pass(120);
  assert.equal(tested.length, 4, 'nothing is left to test');
});

test('two films fail on it at the same time: one line, one test', async (t) => {
  let done = (_: CardTest) => {};
  const { tested, pass } = running(t, () => new Promise<CardTest>((r) => (done = r)));
  const [before, logged] = [listActivity(1, 0).total, lines(/is set aside/).length];
  assert.deepEqual(failedIn(t, { ...CARD, name: 'Card 7' }, { ...IN_ANOTHER, name: 'Card 7' }), [true, false]);
  await pass(10);
  assert.equal(tested.length, 1, 'its test takes a while, and there is only one');
  assert.equal(kept()!.film, CARD.film);
  const { items, total } = listActivity(5, 0);
  assert.deepEqual([total - before, items[0].type, items[0].severity, items[0].message], [1, 'transcoding', 'warning', 'Card 7 failed in a film and is set aside until it passes its test']);
  const said = lines(/is set aside/).slice(logged);
  assert.equal(said.length, 1);
  assert.match(said[0], /Card 7 \(local:pci:a\).*Generic error in an external library/, 'the converter\'s words are in the log');
  done(YES);
  await flush();
  assert.equal(isAside(CARD.key), false);
  // The computer is named when it is another one.
  failedIn(t, { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' });
  assert.equal(listActivity(1, 0).items[0].message, 'Garage: NVIDIA GeForce RTX 3060 failed in a film and is set aside until it passes its test');
});

test('a film at an address that fails again and again doesn\'t lengthen the time aside, another one does', async (t) => {
  running(t, () => YES);
  t.after(() => forgetCards(''));
  const held = (setsAside: typeof setAside, address: string) => {
    assert.equal(setsAside({ ...CARD, film: address }), true);
    return [kept()!.film, kept()!.holds];
  };
  const passes = async (hours = 0) => {
    t.mock.timers.tick(hours * HOUR);
    await flush();
    assert.equal(isAside(CARD.key), false);
  };
  const [one, other] = ['one', 'other'].map((name) => `http://user:secret@cinema.example/${name}.mkv`);
  for (let i = 0; i < 6; i++) {
    assert.deepEqual(held(setAside, one), [null, 0], `time ${i + 1}`);
    await passes();
  }
  assert.deepEqual(held(setAside, other), [null, 1]);
  await passes(1);
  assert.deepEqual(held(setAside, other), [null, 0], 'that one again');
  await passes();
  assert.deepEqual(held(setAside, CARD.film!), [CARD.film, 1], 'a file');
  await passes(1);
  assert.deepEqual(held(setAside, one), [null, 2], 'and an address after it');
  await passes(2);
  // After a restart nobody knows any more which one it was. From then on they are told apart again.
  const restarted: typeof import('../src/services/cardsAside.ts') = await import('../src/services/cardsAside.ts?addresses');
  restarted.cardTester.here = async () => YES;
  t.after(restarted.watchCardsAside());
  assert.deepEqual(held(restarted.setAside, other), [null, 0]);
  await flush();
  assert.equal(restarted.isAside(CARD.key), false);
  assert.deepEqual(held(restarted.setAside, one), [null, 1]);
  assert.doesNotMatch(JSON.stringify(getKv('transcodeCardsAside', [])), /cinema\.example/);
  assert.deepEqual(lines(/cinema\.example/), []);
});

test('at a start this server\'s cards are tested at once, a card that is held when its time is over', async (t) => {
  let answer: CardTest = NO;
  const { tested, pass, restart } = running(t, () => answer);
  failedIn(t, CARD);
  await pass(40);
  assert.deepEqual(tested.splice(0).map(([, at]) => at), [0, 1, 5, 30]);
  await restart();
  assert.deepEqual(tested.splice(0).map(([, at]) => at), [40]);
  answer = YES;
  await pass(60);
  assert.deepEqual([tested.splice(0).map(([, at]) => at), isAside(CARD.key)], [[100], false]);
  failedIn(t, IN_ANOTHER);
  await pass(10);
  await restart();
  await pass(49);
  assert.deepEqual([tested, isAside(CARD.key)], [[], true]);
  await pass(1);
  assert.deepEqual([tested.map(([, at]) => at), isAside(CARD.key)], [[160], false]);
});

test('the test of a worker\'s card is due until its computer is back', async (t) => {
  let answer: CardTest = 'unreachable';
  const { tested, pass, restart } = running(t, () => answer);
  const there = { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' };
  failedIn(t, there);
  await pass(60);
  assert.ok(tested.length > 10 && tested.length <= 62, `asked ${tested.length} times in an hour`);
  answer = NO;
  await pass(1);
  const [, last] = tested.at(-1)!;
  assert.equal(kept(there.key)!.nextAt, T0 + (last + 60) * MIN);
  const count = tested.length;
  // A start of this server is none of the worker's.
  await restart();
  assert.equal(tested.length, count);
});

test('what a test finds out about a card that has failed anew in the meantime doesn\'t count', async (t) => {
  const answers: ((r: CardTest) => void)[] = [];
  const { tested, pass } = running(t, () => new Promise<CardTest>((r) => answers.push(r)));
  failedIn(t, CARD);
  await pass(1);
  forgetCards('local:');
  failedIn(t, IN_ANOTHER);
  answers[0](YES);
  await flush();
  assert.deepEqual([isAside(CARD.key), tested.length], [true, 2], 'it gets a test of its own');
  answers[1](YES);
  await flush();
  assert.equal(isAside(CARD.key), false);
});

test('a card that was replaced leaves nothing behind, and its entry uses the new one', (t) => {
  const settings = advanced([entry('a', { gpuIndex: 0 })]);
  set(t, settings);
  failedIn(t, CARD, { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' });
  const first = () => buildChain(getSettings().transcoding, wants(), { ...facts([]), report: getDetectReport(false), aside: isAside }).chain[0];
  assert.equal(first().hw, 'none');
  const now = [method({ deviceKey: 'pci:new', deviceName: 'NVIDIA GeForce RTX 4070' })];
  setDetectReport(report(now, { incomplete: true, part: true }), []);
  assert.equal(isAside(CARD.key), true, 'a report from the middle of a test needn\'t name every card');
  setDetectReport(report(now), []);
  assert.deepEqual([cardsAside(null), kept(), first().hw, first().label], [[], undefined, 'nvenc', 'NVIDIA GeForce RTX 4070']);
  assert.equal(cardsAside('w1').length, 1, 'that says nothing about another computer');
});

test('a removed computer leaves nothing behind', (t) => {
  const [gone, stays] = ['Attic', 'Cellar'].map((name) => reg.createWorker(name).worker.id);
  t.after(() => reg.deleteWorker(stays));
  failedIn(t, CARD, ...[gone, stays].map((id) => ({ ...CARD, key: `worker:${id}:pci:a`, computer: 'A computer' })));
  assert.ok(reg.deleteWorker(gone));
  assert.deepEqual([cardsAside(gone), kept(`worker:${gone}:pci:a`)], [[], undefined]);
  assert.deepEqual([cardsAside(stays).length, cardsAside(null).length], [1, 1]);
});

/* ------------------------------- a worker's cards ------------------------------- */

const NAMED = { hwAccel: 'nvenc' as const, deviceKey: 'pci:a' };
const ASKED = { type: 'detect', card: NAMED };
const YES_THERE = { result: 'works' as const, error: null };
const NO_THERE = { result: 'fails' as const, error: 'Cannot load the driver' };
type Told = Pick<Extract<WorkerToServer, { type: 'card.tested' }>, 'result' | 'error'>;

/** A worker with a card that fails, whose line the test plays. `hello`: what its hello says of tests; that of an older one, nothing. */
function computer(t: TestContext, hello: { startId?: string; cardTests?: boolean } = { startId: 'one', cardTests: true }) {
  const { id } = reg.createWorker('Attic').worker;
  t.after(() => reg.deleteWorker(id));
  /** All that the server has asked it about its cards, on whichever line. */
  const asked: ServerToWorker[] = [];
  const w = {
    id, asked, card: { ...CARD, key: `worker:${id}:pci:a`, computer: 'Attic' } as FailedCard,
    /** What it says of each card as soon as it is asked about it. null: nothing. */
    answers: null as Told | null,
    says: (m: object, line?: (m: ServerToWorker) => void) => reg.onWorkerMessage(id, { type: 'card.tested', card: NAMED, ...m } as WorkerToServer, line),
    /** It connects, for the first time or again. Gives its line, and what ends that. */
    comes: (more = hello, registry = reg) => {
      const line = (m: ServerToWorker) => {
        // (That its line is to be tested has nothing to do with its cards.)
        if (m.type === 'welcome' || m.type === 'line.test') return;
        asked.push(m);
        if (w.answers) queueMicrotask(() => registry.onWorkerMessage(id, { type: 'card.tested', card: NAMED, ...w.answers! }, line));
      };
      registry.attach(id, { type: 'hello', version: 't', host: 'h', platform: 'linux', arch: 'x64', ffmpegVersion: null, serverUrl: 'http://127.0.0.1:1', ...more }, line, () => {});
      return { line, goes: () => registry.detach(id, line) };
    },
    detecting: () => reg.listWorkers().find((x) => x.id === id)!.detecting,
  };
  return w;
}

test('a worker is asked about that card alone, and its answer brings the card back', async (t) => {
  const { pass } = running(t);
  const w = computer(t);
  w.comes();
  const devices = [w.card.key, `worker:${w.id}:cpu`, `worker:${w.id}:pci:b`, 'local:pci:a'];
  const learned = () => devices.map((d) => speedMemory.level(d, FILM, 1).faster);
  for (const d of devices) speedMemory.learn(d, FILM, { faster: true }, 1, 1080);
  t.after(() => speedMemory.clear());
  failedIn(t, w.card);
  assert.deepEqual([w.asked, w.detecting()], [[ASKED], false], 'nobody is told of a hardware test');
  const state = () => [isAside(w.card.key), kept(w.card.key)!.tests, (kept(w.card.key)!.nextAt! - T0) / MIN];
  w.says(NO_THERE);
  await flush();
  assert.deepEqual(state(), [true, 1, 1]);
  await pass(1);
  w.says({ result: 'busy', error: null });
  await flush();
  assert.deepEqual([w.asked.length, state()], [2, [true, 1, 6]], 'it couldn\'t be tried just now');
  await pass(5);
  assert.deepEqual([w.asked, learned()], [[ASKED, ASKED, ASKED], [true, true, true, true]]);
  w.says(YES_THERE);
  await flush();
  assert.deepEqual([isAside(w.card.key), learned()], [false, [false, true, true, true]], 'the figures of the others stay');
});

test('a new start tests at once, a new connection doesn\'t', async (t) => {
  const { pass } = running(t);
  const w = computer(t);
  w.answers = NO_THERE;
  const first = w.comes();
  failedIn(t, w.card);
  await pass(40);
  assert.equal(w.asked.splice(0).length, 4, 'at once, after 1, 5 and 30 minutes');
  first.goes();
  w.comes();
  w.comes();
  await pass(2);
  assert.deepEqual(w.asked, []);
  // This server starts again: nothing has started on the worker. (A fresh copy of the module, with the same database.)
  const restarted: typeof reg = await import('../src/services/workers/registry.ts?restart');
  w.comes(undefined, restarted);
  await pass(2);
  assert.deepEqual(w.asked, []);
  w.comes({ startId: 'two', cardTests: true }, restarted);
  assert.deepEqual(w.asked.splice(0), [ASKED]);
  await flush();
  // One that is held has to wait all the same.
  w.answers = YES_THERE;
  await pass(60);
  assert.deepEqual([w.asked.splice(0).length, isAside(w.card.key)], [1, false]);
  failedIn(t, { ...w.card, film: IN_ANOTHER.film });
  w.comes({ startId: 'three', cardTests: true }, restarted);
  await pass(59);
  assert.deepEqual(w.asked, []);
  await pass(1);
  assert.deepEqual([w.asked.length, isAside(w.card.key)], [1, false]);
});

test('a start is not forgotten when the worker is gone again before it could answer, and this server starts anew meanwhile', async (t) => {
  const { pass } = running(t);
  const w = computer(t);
  w.answers = NO_THERE;
  const first = w.comes();
  failedIn(t, w.card);
  await pass(40);
  first.goes();
  assert.equal(kept(w.card.key)!.nextAt, T0 + 90 * MIN);
  w.answers = null;
  w.comes({ startId: 'two', cardTests: true }).goes();
  await flush();
  assert.equal(kept(w.card.key)!.nextAt, T0 + 40 * MIN, 'what is stored says that the test is due');
});

test('a new start in the place of a line on which a card is just being asked about: it is asked about again at once', async (t) => {
  running(t);
  const w = computer(t);
  w.comes();
  failedIn(t, w.card);
  assert.deepEqual(w.asked.splice(0), [ASKED]);
  const two = { startId: 'two', cardTests: true };
  w.comes(two);
  await flush();
  assert.deepEqual(w.asked.splice(0), [ASKED]);
  // The same start on another line: that is asked at the next look, as after any line that is gone.
  w.comes(two);
  await flush();
  assert.deepEqual([w.asked, isAside(w.card.key)], [[], true]);
});

test('a startId that isn\'t text says nothing, and no more than 300 characters of one are kept', async (t) => {
  running(t);
  const w = computer(t);
  w.comes().goes();
  failedIn(t, w.card);
  /** How often it has been asked by the time that it is connected. */
  const comesAs = async (startId: unknown) => {
    const { goes } = w.comes({ startId: startId as string, cardTests: true });
    goes();
    await flush();
    return w.asked.splice(0).length;
  };
  const long = 'x'.repeat(5000);
  assert.deepEqual([await comesAs({ a: 1 }), await comesAs(7), await comesAs(''), await comesAs(long), await comesAs(long)], [0, 0, 0, 1, 0]);
  const { hello } = getKv<{ id: string; hello: { startId: string } }[]>('transcodeWorkers', []).find((x) => x.id === w.id)!;
  assert.equal(hello.startId.length, 300);
});

test('offline: nothing is sent and nothing counts; due when it is back', async (t) => {
  const { pass } = running(t);
  const w = computer(t);
  w.comes().goes();
  failedIn(t, w.card);
  const untouched = kept(w.card.key);
  assert.deepEqual([untouched!.tests, untouched!.nextAt], [0, T0]);
  await pass(120);
  assert.deepEqual([w.asked, kept(w.card.key)], [[], untouched]);
  const line = w.comes();
  await pass(1);
  assert.equal(w.asked.splice(0).length, 1);
  // Its line closes in the middle of the test.
  line.goes();
  await pass(10);
  assert.deepEqual([w.asked, kept(w.card.key)], [[], untouched]);
  w.answers = YES_THERE;
  w.comes();
  await pass(1);
  assert.deepEqual([w.asked.length, isAside(w.card.key)], [1, false]);
});

test('what a worker says of a card, and when it says nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = computer(t);
  const asks = () => reg.requestCardTest(w.id, NAMED);
  assert.deepEqual([await asks(), w.asked], ['unreachable', []]);
  const { goes } = w.comes();
  const told = (m: object) => {
    const answer = asks();
    w.says(m);
    return answer;
  };
  assert.deepEqual([await told(YES_THERE), await told(NO_THERE), await told({ result: 'busy', error: null })], [YES, NO, 'busy']);
  assert.deepEqual(await told({ result: 'fails', error: 'x'.repeat(5000) }), { works: false, error: 'x'.repeat(300) });
  assert.deepEqual(await told({ result: 'fails', error: { a: 1 } }), { works: false, error: null });

  let silent: CardTest | null = null;
  void asks().then((r) => (silent = r));
  t.mock.timers.tick(reg.cardTestTiming.answerMs - 1);
  await flush();
  assert.deepEqual([silent, reg.cardTestTiming.answerMs], [null, MIN]);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(silent, 'busy');

  // Whatever ends its line.
  const ended = async (end: () => void) => {
    const answer = asks();
    end();
    return answer;
  };
  assert.equal(await ended(goes), 'unreachable');
  w.comes();
  assert.equal(await ended(() => w.comes()), 'unreachable', 'it has a new one');
  assert.equal(await ended(() => reg.onWorkerMessage(w.id, { type: 'goodbye' })), 'unreachable');
  assert.equal(await asks(), 'unreachable', 'it is about to leave');
  w.comes();
  assert.equal(await ended(() => reg.deleteWorker(w.id)), 'unreachable');
});

test('an answer nobody asked for changes nothing', async (t) => {
  const { pass } = running(t);
  const [w, other] = [computer(t), computer(t)];
  other.comes();
  const old = w.comes();
  const { line } = w.comes();
  failedIn(t, w.card);
  assert.equal(w.asked.length, 1);
  const before = kept(w.card.key);
  const unchanged = async (what: string) => {
    await flush();
    assert.deepEqual([kept(w.card.key), isAside(w.card.key)], [before, true], what);
  };
  for (const card of [{ ...NAMED, deviceKey: 'pci:b' }, { ...NAMED, hwAccel: 'vaapi' }, { ...NAMED, hwAccel: 'a new kind' }, { hwAccel: 'nvenc' }, null, 'nvenc', undefined]) {
    w.says({ ...YES_THERE, card }, line);
    await unchanged(`about ${JSON.stringify(card)}`);
  }
  for (const result of ['fine', 'unreachable', 'byReport', true, null, undefined]) {
    w.says({ result }, line);
    await unchanged(`that it is ${result}`);
  }
  other.says(YES_THERE);
  await unchanged('from another computer');
  w.says(YES_THERE, old.line);
  await unchanged('on a line that has been replaced');
  // The question is still open.
  w.says(YES_THERE, line);
  await flush();
  assert.equal(isAside(w.card.key), false);

  // Nobody asks while a card is held, and an answer that comes too late is none.
  failedIn(t, { ...w.card, film: IN_ANOTHER.film });
  w.says(YES_THERE, line);
  await flush();
  assert.equal(isAside(w.card.key), true);
  await pass(62);
  assert.equal(w.asked.length, 2);
  w.says(YES_THERE, line);
  await flush();
  assert.equal(isAside(w.card.key), true);
});

test('an older worker runs its whole test, and its report counts for the card', async (t) => {
  const { pass } = running(t);
  const w = computer(t, {});
  const line = w.comes();
  failedIn(t, w.card);
  const WHOLE = { type: 'detect' };
  assert.deepEqual([w.asked, w.detecting()], [[WHOLE], false]);
  const sends = (h264: object, at: string) => reg.saveReport(w.id, report([method({}, h264)], { ranAt: `2026-12-26T${at}:00.000Z` }));
  await pass(3);
  sends(failed, '18:03');
  // Whether it has been started or has only connected again nobody can tell.
  line.goes();
  w.comes();
  await pass(26);
  assert.deepEqual([w.asked.length, isAside(w.card.key)], [1, true], 'not after 1 and 5 minutes');
  await pass(1);
  assert.equal(w.asked.length, 2);
  await pass(59);
  assert.equal(w.asked.length, 2);
  await pass(1);
  assert.deepEqual(w.asked, [WHOLE, WHOLE, WHOLE]);
  assert.equal(isAside(w.card.key), true);
  sends(fits, '19:31');
  assert.equal(isAside(w.card.key), false);
});

test('a card without a name in its computer\'s report: that can only test everything, also when it is a newer one', (t) => {
  running(t);
  const w = computer(t);
  w.comes();
  failedIn(t, { ...w.card, key: `worker:${w.id}:nvidia:0`, deviceKey: null });
  assert.deepEqual(w.asked, [{ type: 'detect' }]);
});

/* ------------------------------- how a film shows it ------------------------------- */

const OPENS = 'Error while opening encoder';
const DAMAGED = '[vist#0:0/h264 @ 0x55d4c0] Error submitting packet to decoder: Invalid data found when processing input';
const NO_PLACE = `[h264_nvenc @ 0x5566] OpenEncodeSessionEx failed: out of memory (10): (no details)\n[vost#0:0/h264_nvenc @ 0x5577] ${OPENS}`;
const RESET = '[http @ 0x55d4] Connection reset by peer';
const FAILS = { FAKE_FAIL_AT: 0, FAKE_MESSAGE: OPENS };
const [ONE, ANOTHER] = [film('one'), film('another')];
/** This server's cards in the films below: two that aren't in its settings, and "a", which is. */
const [FIRST, SECOND, LISTED] = ['local:card', 'local:twin', CARD.key];
const TWIN = { ...ON_CARD, entryId: 'twin', label: 'Twin', physicalKey: SECOND };

/** The job has these machines, whatever the settings say. */
function on(job: Job, ...chain: ResolvedTarget[]) {
  Object.assign(job, { chain, hw: chain[0].hw });
  return job;
}
const encoders = (fake: ReturnType<typeof fakeConverter>) => fake.runs.map((run) => option(run, '-c:v'));
/** So do the runs of cards behave; the processor makes every part. */
const cardsDo = (env: FakeEnv) => (_run: number, args: string[]) => (args.includes('h264_nvenc') ? env : {});
/** The clock on the wall, by which the cards go: it is put forward by so many ms, until the end of the test. */
function wall(t: TestContext) {
  const { now } = Date;
  let ahead = 0;
  t.mock.method(Date, 'now', () => now() + ahead);
  return (ms: number) => void (ahead += ms);
}
/** Vibe is running, and a card that is set aside passes its test at once. Gives what has become of this card: true each time that it was set aside. */
function passesAtOnce(t: TestContext, key: string) {
  const usual = { ...cardTester };
  Object.assign(cardTester, { here: async () => YES });
  const changes: boolean[] = [];
  const ends = [onCardChange(() => void changes.push(isAside(key))), watchCardsAside(), () => Object.assign(cardTester, usual)];
  t.after(() => ends.forEach((end) => end()));
  return changes;
}
/** The disk answers when the test says so, and not before: it gives the film as fast as anybody can want, or fails with `error`. Gives which files it was asked for. */
function waitingDisk(t: TestContext) {
  const { ms } = disk;
  t.after(() => void (disk.ms = ms));
  const asked: string[] = [];
  let answer = (_?: Error) => {};
  const film = { stat: async () => ({ size: 4e9 }), read: async (_into: Uint8Array, _offset: number, bytesRead: number) => ({ bytesRead }), close: async () => {} };
  t.mock.method(disk, 'open', (file: string) => {
    asked.push(file);
    return new Promise((yes, no) => (answer = (error) => (error ? no(error) : yes(film))));
  });
  return { asked, answers: (error?: Error) => answer(error) };
}
/** As soon as these runs are there, the latest one (the n-th) has made nothing for so long that it counts as stuck. */
async function hangs(n: number, runs: () => unknown[]) {
  await until(`run ${n}`, () => runs().length === n);
  pass(41_000);
}
/** A worker whose card gets the film, with this server's processor as the last resort. */
async function workersCard(name: string, hello?: { runs?: string[] }) {
  const w = await workerJob(name, {}, hello);
  const key = `worker:${w.worker.id}:pci:a`;
  on(w.job, { ...ON_CARD, workerId: w.worker.id, physicalKey: key }, softwareTarget());
  return { ...w, key };
}

test('only who makes the very place proves it, and never the card itself', (t) => {
  t.after(() => forgetCards(''));
  suspect(CARD, ONE, 40);
  placeMade(ONE, CARD.key, 0, 100);
  placeMade(ONE, 'local:cpu', 0, 40);
  placeMade(ONE, 'local:cpu', 44, 80);
  placeMade(ANOTHER, 'local:cpu', 0, 100);
  assert.equal(isAside(CARD.key), false);
  placeMade(ONE, 'local:cpu', 40, 44);
  assert.equal(isAside(CARD.key), true);
  assert.equal(kept()!.why, CARD.why);
});

test('when the processor of its own computer fails as well it wasn\'t the card, but the film goes on avoiding it', (t) => {
  t.after(() => forgetCards(''));
  const there = { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' };
  for (const card of [CARD, there]) suspect(card, ONE, 40);
  suspect(CARD, ANOTHER, 40);
  clearSuspects(ONE, 'local:');
  placeMade(ONE, 'worker:w2:cpu', 40, 44);
  assert.deepEqual([isAside(CARD.key), isAside(there.key)], [false, true]);
  assert.deepEqual([avoidedIn(ONE, CARD.key), avoidedIn(ONE, there.key)], [CARD.why, CARD.why]);
  placeMade(ANOTHER, 'worker:w2:cpu', 40, 44);
  assert.equal(isAside(CARD.key), true, 'in the other film it is still suspected');
});

test('when that processor has failed in the film before the card does it wasn\'t the card either, for ten minutes', (t) => {
  t.after(() => forgetCards(''));
  const later = wall(t);
  const there = { ...CARD, key: 'worker:w1:pci:a', computer: 'Garage' };
  const both = () => [CARD, there].map((c) => isAside(c.key));
  /** Both cards fail at a place that a third computer makes. */
  const fail = (input = ONE) => {
    for (const card of [CARD, there]) suspect(card, input, 40);
    placeMade(input, 'worker:w2:cpu', 40, 44);
  };
  clearSuspects(ONE, 'local:');
  fail();
  assert.deepEqual(both(), [false, true], 'the other one is of another computer');
  assert.deepEqual([avoidedIn(ONE, CARD.key), avoidedIn(ONE, there.key)], [CARD.why, CARD.why]);
  forgetCards('worker:w1:');
  later(suspectMs - 1000);
  fail();
  assert.deepEqual(both(), [false, true]);
  later(1000);
  fail();
  assert.deepEqual(both(), [true, true], 'that is too long ago by now');
  forgetCards('');
  clearSuspects(ONE, 'local:');
  fail(ANOTHER);
  assert.deepEqual(both(), [true, true], 'in another film');
  // What is forgotten of a computer's cards is forgotten of its processor as well.
  for (const [forgotten, aside] of [['worker:w1:', false], ['local:', true]] as const) {
    forgetCards('');
    clearSuspects(ONE, 'local:');
    forgetCards(forgotten);
    fail();
    assert.deepEqual(both(), [aside, true], forgotten);
  }
});

test('a newer hardware test that the card passes while it is only suspected ends that, but the film goes on avoiding it', (t) => {
  t.after(() => forgetCards(''));
  const LATER = { ranAt: '2026-12-26T12:00:00.000Z' };
  const other = method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' });
  for (const [what, workerId, r, aside] of [
    ['the one from before', null, report([method()]), true],
    ['a newer one, in which it fails', null, report([method({}, failed)], LATER), true],
    ['a newer one, in which it hasn\'t been tried yet', null, report([method({ incomplete: true })], LATER), true],
    ['a newer one, of another card', null, report([other], LATER), true],
    ['a newer one, of another computer', 'w1', report([method()], LATER), true],
    ['a newer one', null, report([method(), other], LATER), false],
  ] as const) {
    forgetCards('');
    suspect(CARD, ONE, 40, 'job-10');
    reportArrived(workerId, r);
    placeMade(ONE, 'local:cpu', 40, 44);
    assert.deepEqual([isAside(CARD.key), avoidedIn(ONE, CARD.key)], [aside, CARD.why], what);
  }
  assert.equal(lines(/Conversion job-10: NVIDIA GeForce RTX 3060 \(local:pci:a\) isn't suspected any more: it has passed a new hardware test/).length, 1);
});

test('a film avoids a machine for ten minutes, whoever is to blame, and after that nothing is proved any more', (t) => {
  t.after(() => forgetCards(''));
  const later = wall(t);
  const avoids = () => [CARD.key, 'local:cpu', FIRST].map((key) => avoidedIn(ONE, key));
  assert.deepEqual(avoids(), [null, null, null]);
  suspect(CARD, ONE, 40);
  avoid(ONE, CARD.key, 'The same again');
  avoid(ONE, 'local:cpu', 'Conversion failed!');
  assert.deepEqual(avoids(), ['The same again', 'Conversion failed!', null]);
  assert.equal(avoidedIn(ANOTHER, CARD.key), null, 'other films may use it');
  later(suspectMs - 1000);
  assert.deepEqual(avoids(), ['The same again', 'Conversion failed!', null]);
  later(1000);
  assert.deepEqual(avoids(), [null, null, null]);
  placeMade(ONE, 'local:cpu', 40, 44);
  assert.equal(isAside(CARD.key), false);
  // A card that is forgotten is so by the films as well, also when it isn't set aside.
  for (const forgotten of ['worker:w1:', 'local:']) {
    suspect(CARD, ONE, 40);
    forgetCards(forgotten);
    placeMade(ONE, 'local:cpu', 40, 44);
    assert.deepEqual([isAside(CARD.key), avoidedIn(ONE, CARD.key)], forgotten === 'local:' ? [false, null] : [true, CARD.why]);
  }
});

test('a card that fails is set aside once another device has made the part it failed at', async () => {
  fakeConverter((run) => (run === 1 ? FAILS : { FAKE_FIRST_MS: 500 }));
  const job = on(filmJob(), ON_CARD, softwareTarget());
  job.start(0);
  await until('the processor', () => job.info!.hwAccel === 'none');
  assert.equal(isAside(FIRST), false, 'no proof yet');
  assert.equal(said(job, /suspected.*Error while opening encoder/).length, 1);
  await ask(job, 0);
  await until('it is set aside', () => isAside(FIRST));
  assert.equal(said(job, /\(local:card\) failed in a film and is set aside until it passes its test: Error while opening encoder/).length, 1);
  const { why, film: at, hwAccel, deviceKey } = kept(FIRST)!;
  assert.deepEqual([why, at, hwAccel, deviceKey], [OPENS, OPTIONS.input, 'nvenc', 'card']);
});

test('a card of this server fails: which model it is goes with it, as the list of devices says', async (t) => {
  set(t, {}, report([method()], inItsPlace(A380)));
  fakeConverter((run) => (run === 1 ? FAILS : {}));
  const job = on(filmJob(), { ...ON_CARD, physicalKey: CARD.key, method: method() }, softwareTarget());
  job.start(0);
  await ask(job, 0);
  await until('it is set aside', () => isAside(CARD.key));
  assert.equal(kept()!.pciId, A380);
});

for (const [ends, code] of [['with an error', 1], ['well, as where the film breaks off', 0]] as const) {
  test(`not when the processor makes only the beginning of that part, and its run ends ${ends}`, async () => {
    hurry();
    const fake = fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { ...FAILS, FAKE_FAIL_AT: 2 } : { FAKE_SHORT_AT: '2:1.2', FAKE_SHORT_CODE: code }));
    const job = on(filmJob(), ON_CARD, softwareTarget());
    job.start(0);
    // As short the second time: there is no more of the film, and that much is played.
    await play(job, 0, 2);
    pass(1000);
    // (After a run that ended well the next one goes on behind it.)
    assert.deepEqual([from(fake).slice(0, 3), encoders(fake).slice(0, 3), said(job, /part 2 is only 1\.2 s long/).length], [[0, 2, 2], ['h264_nvenc', 'libx264', 'libx264'], 2]);
    assert.deepEqual([isAside(FIRST), avoidedIn(OPTIONS.input, FIRST)], [false, OPENS]);
  });
}

/** Nothing is at work any more, and nothing will be: every part is there up to the film's end. */
const allMade = (job: Job) => until('the film\'s end', () => !job.busy);

for (const [what, env, aside] of [
  ['only the beginning of it, and its run ends with an error', { FAKE_SHORT_AT: '2:1.2', FAKE_SHORT_CODE: 1 }, false],
  ['only the beginning of it, and its run ends well', { FAKE_SHORT_AT: '2:1.2' }, false],
  ['all of it', { FAKE_SECONDS: 10 }, true],
] as const) {
  test(`a card fails at the film's last part, 2 s long, and the processor makes ${what}: ${aside ? 'that proves it' : 'that proves nothing'}`, async () => {
    const fake = fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { ...FAILS, FAKE_FAIL_AT: 2 } : env));
    const job = on(filmJob({ durationSec: 10 }), ON_CARD, softwareTarget());
    job.start(0);
    await play(job, 0, 2);
    await allMade(job);
    // (However long it is, nobody makes the last part again.)
    assert.deepEqual([from(fake), encoders(fake), said(job, /\(local:card\) is suspected.*part 2/).length], [[0, 2], ['h264_nvenc', 'libx264'], 1]);
    assert.deepEqual([isAside(FIRST), avoidedIn(OPTIONS.input, FIRST)], [aside, OPENS]);
  });
}

test('not when the film breaks off in that part, however often it is played: from the second time on its real end is known', async (t) => {
  hurry();
  const later = wall(t);
  const changes = passesAtOnce(t, FIRST);
  const input = sourceFile();
  for (const [time, end, suspected] of [['for the first time', null, 1], ['again right away', 9.2, 0], ['again when it no longer avoids the card', 9.2, 1]] as const) {
    if (end && suspected) later(suspectMs);
    assert.equal(filmEnd(input), end, time);
    fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { ...FAILS, FAKE_FAIL_AT: 2 } : { FAKE_SECONDS: 9.2 }));
    const job = on(filmJob({ input }), ...(avoidedIn(input, FIRST) ? [] : [ON_CARD]), softwareTarget());
    job.start(0);
    await play(job, 0, 2);
    await refused(job, 3, 416, 'past_end');
    await until('its end to be known', () => filmEnd(input) !== null);
    await allMade(job);
    pass(1000);
    assert.deepEqual([said(job, /\(local:card\) is suspected.*part 2/).length, changes, isAside(FIRST), kept(FIRST)], [suspected, [], false, undefined], time);
    job.stop();
  }
});

test('nor when it is Play that starts such films, which gives them their real end as their length once that is known', NVENC, async (t) => {
  hurry();
  const later = wall(t);
  const changes = passesAtOnce(t, LISTED);
  set(t, advanced([entry('a', { softwareDecode: false })]));
  const { fileOf, plays, endAll } = await withFilms(t, 100_000, { videoCodecs: ['h264'], containers: ['mp4'], audioCodecs: ['aac'] }, 'broken-one', 'broken-two');
  const breaksOff = (at: number) => fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { ...FAILS, FAKE_FAIL_AT: at } : { FAKE_SECONDS: 9.2 }));
  for (const [name, adaptive] of [['broken-one', false], ['broken-two', true]] as const) {
    for (const [time, seconds, begins] of [['for the first time', 100, LISTED], ['again right away', 9.2, 'local:cpu'], ['again when it no longer avoids the card', 9.2, LISTED]] as const) {
      const what = `${name}, ${time}`;
      if (seconds < 100 && begins === LISTED) later(suspectMs);
      breaksOff(2);
      const job = await plays(name, adaptive);
      assert.deepEqual([job.opts.durationSec, job.entry.physicalKey], [seconds, begins], what);
      await play(job, 0, 2);
      if (seconds === 100) await refused(job, 3, 416, 'past_end');
      await until('its end to be known', () => filmEnd(fileOf(name)) !== null);
      await allMade(job);
      pass(1000);
      assert.deepEqual([said(job, /\(local:pci:a\) is suspected.*part 2/).length, changes, kept(LISTED)], [begins === LISTED ? 1 : 0, [], undefined], what);
      endAll();
    }
  }
  // Where such a film still goes on it shows as ever that the card has failed.
  later(suspectMs);
  breaksOff(1);
  await play(await plays('broken-one'), 0, 2);
  await until('the card to be back', () => changes.length === 2);
  assert.equal(kept(LISTED)!.holds, 0);
});

test('nor when the file changes while such a film is played, and its end is forgotten: that session still has the old one', async () => {
  hurry();
  const input = sourceFile();
  fakeConverter((_run, args) => (args.includes('h264_nvenc') ? { ...FAILS, FAKE_FAIL_AT: 2 } : { FAKE_SECONDS: 9.2 }));
  const first = on(filmJob({ input }), ON_CARD, softwareTarget());
  first.start(0);
  await play(first, 0, 2);
  await refused(first, 3, 416, 'past_end');
  await until('its end to be known', () => filmEnd(input) !== null);
  first.stop();
  const job = on(filmJob({ input, durationSec: 9.2 }), softwareTarget());
  fs.appendFileSync(input, ', and more of it');
  assert.equal(await filmEndNow(input), null);
  job.start(0);
  await play(job, 0, 2);
  await allMade(job);
  pass(1000);
  assert.equal(isAside(FIRST), false);
});

for (const [what, others, aside] of [
  ['the processor of its computer: that comes first, and it wasn\'t the card', [{ ...softwareTarget(), entryId: 'cpu' }, TWIN], false],
  ['another card: that one has made the place', [TWIN, softwareTarget()], true],
] as const) {
  test(`a run makes that part and fails two parts later, all of it between two looks, on ${what}`, async () => {
    const fake = fakeConverter((run) => (run <= 2 ? { ...FAILS, FAKE_FAIL_AT: 2 * run, FAKE_PART_MS: 20 } : {}));
    const job = on(filmJob(), ON_CARD, ...others);
    job.start(0);
    // Nobody looks at its runs before each one's end does.
    const films = job.constructor as unknown as { filmTimer: NodeJS.Timeout };
    clearInterval(films.filmTimer);
    await until('the third run', () => fake.runs.length === 3);
    assert.deepEqual([from(fake), isAside(FIRST), said(job, /isn't suspected any more: the processor of its computer has failed/).length], [[0, 2, 4], aside, aside ? 0 : 1]);
  });
}

test('the newest part of a run proves it when the run\'s list has it at full length, not before', async () => {
  fakeConverter(cardsDo(FAILS));
  const w = await workerJob('Shed with a processor');
  on(w.job, ON_CARD, w.job.chain[0]);
  w.job.start(0);
  await until('the worker', () => w.starts().length === 1);
  await w.put(0, 'made there');
  await ask(w.job, 0);
  pass(1000);
  assert.equal(isAside(FIRST), false, 'nobody knows yet whether it is whole');
  await w.put('list', listOf({ 0: 4 }));
  pass(500);
  assert.equal(isAside(FIRST), true);
});

test('nor when that run is over and its list has never come: nobody can tell whether its newest part is whole', async (t) => {
  const { ms } = reg.uploadGrace;
  t.after(() => void (reg.uploadGrace.ms = ms));
  reg.uploadGrace.ms = 300;
  fakeConverter(cardsDo(FAILS));
  const w = await workerJob('Shed that loses its lists');
  on(w.job, ON_CARD, w.job.chain[0]);
  w.job.start(0);
  await until('the worker', () => w.starts().length === 1);
  await w.put(0, 'made there');
  w.exit();
  await until('the next run', () => w.starts().length === 2);
  await ask(w.job, 0);
  pass(1000);
  assert.deepEqual([w.first(), said(w.job, /\(local:card\) is suspected.*part 0/).length, isAside(FIRST)], [[0, 1], 1, false]);
});

/** A film with one header, whose player has to start again at part 4. Gives the session that it begins then. */
async function startsAgain() {
  const who = player();
  const first = filmJob({ ...FMP4, film: who });
  first.start(0);
  await first.initSegment();
  await take(first, who, 0, 3);
  left(who, 4, 0.9);
  assert.equal(await answered(open(first, 4)), START_AGAIN);
  first.stop();
  const second = filmJob({ ...FMP4, film: player() });
  second.start(4);
  return second;
}

test('a film with one header starts again without the card that failed, and its new session is the proof', NVENC, async (t) => {
  set(t, { mode: 'basic', hwAccel: 'nvenc' }, report([method({ driverVersion: '560.35' })]));
  fakeConverter(cardsDo({ FAKE_FAIL_AT: 4, FAKE_MESSAGE: OPENS, FAKE_HEADER: 'the card\'s header' }));
  const second = await startsAgain();
  assert.equal(isAside(LISTED), false, 'no proof yet');
  assert.deepEqual([second.entry.entryId, second.info!.hwFallback], [SOFTWARE_ENTRY, `nvenc failed, used software: ${OPENS}`]);
  assert.equal(filmJob({ input: ANOTHER }).entry.entryId, 'basic', 'other films may still use it');
  await play(second, 4, 5);
  assert.equal(isAside(LISTED), true);
  const { name, deviceKey, driverVersion, reportRanAt } = kept(LISTED)!;
  assert.deepEqual([name, deviceKey, driverVersion, reportRanAt], ['NVIDIA GeForce RTX 3060', 'pci:a', '560.35', RAN]);
});

for (const [how, env] of [['fails', FAILS], ['hangs', { FAKE_HANG_AT: 0 }]] as const) {
  test(`not when the processor ${how} at the same place`, async () => {
    hurry();
    let broken = true;
    const fake = fakeConverter((run) => (run === 1 ? FAILS : broken ? env : {}));
    const job = on(filmJob(), ON_CARD, softwareTarget());
    job.start(0);
    const givenUp = assert.rejects(ask(job, 0), { statusCode: 410, code: 'conversion_failed' });
    if (how === 'hangs') for (const run of [2, 3, 4, 5]) await hangs(run, () => fake.runs);
    await givenUp;
    broken = false;
    const next = filmJob();
    next.start(0);
    await ask(next, 0);
    assert.deepEqual([isAside(FIRST), avoidedIn(OPTIONS.input, FIRST)], [false, OPENS], 'the film goes on avoiding it');
  });
}

for (const [order, at] of [['before', 0], ['after', 1]] as const) {
  test(`not when the processor of its computer has failed there ${order} it, and another card makes the part`, async () => {
    const fake = fakeConverter((run) => (run <= 2 ? FAILS : {}));
    const chain: ResolvedTarget[] = [ON_CARD, TWIN];
    chain.splice(at, 0, { ...softwareTarget(), entryId: 'cpu' });
    const job = on(filmJob(), ...chain);
    job.start(0);
    await play(job, 0, 1);
    assert.deepEqual([fake.runs.length, job.entry.entryId, isAside(FIRST), avoidedIn(OPTIONS.input, FIRST)], [3, 'twin', false, OPENS]);
    assert.deepEqual([said(job, /\(local:card\) is suspected/).length, said(job, /\(local:card\) isn't suspected.*the processor of its computer has failed/).length], [at, 1]);
  });
}

test('not when NVIDIA has no free place, and no easier way is tried', async () => {
  const fake = fakeConverter(cardsDo({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: NO_PLACE }));
  const job = on(filmJob(), { ...ON_CARD, softwareDecode: true }, softwareTarget());
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([encoders(fake), isAside(FIRST)], [['h264_nvenc', 'libx264'], false]);
});

test('not for a damaged film, a locked converter, a full disk or a worker that went away', async () => {
  hurry();
  const aside = () => cardsAside(null).length;
  fakeConverter(cardsDo({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: DAMAGED }));
  const damaged = on(filmJob(), ON_CARD, softwareTarget());
  damaged.start(0);
  await ask(damaged, 0);
  assert.deepEqual([damaged.info!.hwAccel, aside()], ['none', 0], 'a damaged film');

  fakeConverter();
  const { run } = converterSpawn;
  converterSpawn.run = (file, args, o) => {
    if (args.includes('h264_nvenc')) throw Object.assign(new Error('spawn EBUSY'), { code: 'EBUSY' });
    return run(file, args, o);
  };
  const locked = on(filmJob({ input: ONE }), ON_CARD, softwareTarget());
  locked.start(0);
  await ask(locked, 0);
  assert.deepEqual([locked.info!.hwAccel, aside()], ['none', 0], 'a locked converter');

  fakeConverter((n) => (n === 1 ? { FAKE_FAIL_AT: 0, FAKE_MESSAGE: 'av_interleaved_write_frame(): No space left on device' } : {}));
  const full = on(filmJob({ input: ANOTHER }), ON_CARD, softwareTarget());
  full.start(0);
  await ask(full, 0);
  assert.deepEqual([full.info!.hwAccel, avoidedIn(ANOTHER, FIRST)], ['nvenc', null], 'a full disk: it stays there');

  fakeConverter();
  const w = await workersCard('Leaving shed');
  w.job.start(0);
  w.leaves();
  await ask(w.job, 0);
  assert.deepEqual([w.job.info!.hwAccel, isAside(w.key), avoidedIn(OPTIONS.input, w.key)], ['none', false, null], 'a worker that went away');
});

test('not for a track that the film no longer has, for its file has changed: no other machine is tried, and none is avoided', async () => {
  hurry();
  // The converter's words for a track of its own, and for a picture and a text subtitle that is burned in.
  for (const words of ["Stream map '0:3' matches no streams.", "Stream specifier ':3' in filtergraph description [0:3]null matches no streams.",
    'Unable to locate subtitle stream in /films/one.mkv']) {
    const fake = fakeConverter(() => ({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: words }));
    const job = on(filmJob({ input: ONE }), ON_CARD, softwareTarget());
    job.start(0);
    await assert.rejects(ask(job, 0));
    assert.deepEqual([new Set(encoders(fake)), avoidedIn(ONE, FIRST), avoidedIn(ONE, 'local:cpu'), cardsAside(null)], [new Set(['h264_nvenc']), null, null, []], words);
  }

  fakeConverter();
  const w = await workersCard('Shed with a changed film');
  w.job.start(0);
  const request = ask(w.job, 0);
  w.say("Stream map '0:3' matches no streams.\n");
  w.exit(1);
  await until('its next run', () => w.starts().length === 2);
  assert.deepEqual([isAside(w.key), avoidedIn(OPTIONS.input, w.key), w.job.entry.physicalKey], [false, null, w.key]);
  await w.put(0, 'made there');
  await w.put('list', listOf({ 0: 4 }));
  await request;
});

for (const [what, words, blamed] of [
  ['fails: set aside', `${OPENS}\n`, true],
  ['loses its connection: not set aside', '[http @ 0x55d4] Connection reset by peer\n', false],
  ['is refused by its worker: not set aside', null, false],
] as const) {
  test(`a worker's card, when its run ${what}`, async () => {
    fakeConverter();
    const w = await workersCard(`Shed: ${what}`);
    w.job.start(0);
    if (words) {
      w.say(words);
      w.exit(1);
    } else reg.onWorkerMessage(w.worker.id, { type: 'job.error', jobId: w.starts()[0].jobId, message: 'The worker refused the command: an option it does not know' });
    await ask(w.job, 0);
    assert.deepEqual([w.job.info!.hwAccel, w.starts().length, isAside(w.key)], ['none', 1, blamed]);
  });
}

test('a film with one header whose listed processor fails, or whose card fails on a damaged place, starts again once, on the next machine', NVENC, async (t) => {
  const card = entry('a', { softwareDecode: false });
  const cpu = { id: 'cpu', enabled: true, hwAccel: 'none' as const };
  for (const [targets, fails, next, env] of [[[cpu, card], 'libx264', LISTED, FAILS], [[card], 'h264_nvenc', 'local:cpu', { FAKE_MESSAGE: DAMAGED }]] as const) {
    forgetCards('');
    set(t, advanced([...targets]));
    fakeConverter((_run, args) => (args.includes(fails) ? { ...env, FAKE_FAIL_AT: 4 } : {}));
    const second = await startsAgain();
    assert.equal(second.entry.physicalKey, next);
    await play(second, 4, 8);
    assert.deepEqual([second.entry.physicalKey, second.failed, cardsAside(null)], [next, null, []]);
  }
});

test('not when the film couldn\'t be read while the card hung', async (t) => {
  hurry();
  // (In a folder of its own: nobody asks that one again before it has answered.)
  const input = path.resolve('/a share that is away', 'film.mkv');
  const { asked } = waitingDisk(t);
  disk.ms = 300;
  const fake = fakeConverter(() => ({ FAKE_HANG_AT: 0 }));
  const job = on(filmJob({ input }), ON_CARD, softwareTarget());
  job.start(0);
  const givenUp = assert.rejects(ask(job, 0), { statusCode: 410, code: 'conversion_failed' });
  for (const run of [1, 2, 3, 4]) await hangs(run, () => fake.runs);
  await givenUp;
  assert.deepEqual([from(fake), new Set(encoders(fake))], [[0, 0, 0, 0], new Set(['h264_nvenc'])]);
  assert.deepEqual([asked, isAside(FIRST), avoidedIn(input, FIRST)], [[input], false, null]);
});

test('a card that hangs twice is left, and the next device gets its own second try', async (t) => {
  const { asked, answers } = waitingDisk(t);
  const fake = fakeConverter((run) => (run <= 3 ? { FAKE_HANG_AT: 0 } : {}));
  const job = on(filmJob(), { ...ON_CARD, softwareDecode: true }, softwareTarget());
  job.start(0);
  const request = ask(job, 0);
  for (const run of [1, 2]) await hangs(run, () => fake.runs);
  assert.deepEqual(asked, [OPTIONS.input]);
  await sleep(700);
  assert.deepEqual([fake.begun, job.busy], [2, true], 'nothing starts meanwhile');
  answers();
  await hangs(3, () => fake.runs);
  await request;
  assert.deepEqual([from(fake), encoders(fake), job.info!.hwAccel], [[0, 0, 0, 0], ['h264_nvenc', 'h264_nvenc', 'libx264', 'libx264'], 'none']);
  assert.deepEqual([isAside(FIRST), job.info!.hwFallback], [true, 'nvenc failed, used software: the converter stopped working']);
});

const LADDER: HlsRendition[] = [720, 480, 360].map((height, id) => ({ id, height, width: Math.round((height * 16) / 9), videoKbps: 4000 - id * 1500, bandwidth: 4_500_000 - id * 1_500_000, label: `${height}p` }));
let autos = 0;
/**
 * A film in Auto. Its player tries these qualities one after the other, again and again, as long as nothing comes. A turn: it asks the
 * next one for part n, and gives up after 10 s. (`begins`: the run has been started.)
 */
function inAuto(order: number[], begins = () => {}) {
  still();
  const m = createRenditionManager(`film-${process.pid}-hangs-${++autos}`, { ...OPTIONS, film: player() }, LADDER, order[0], 0);
  cleanup.push(() => m.stop());
  let turns = 0;
  let stop = new AbortController();
  return {
    async turn(n: number) {
      stop.abort();
      stop = new AbortController();
      const part = m.segment(order[turns++ % order.length], n, undefined, stop.signal);
      part.catch(() => {});
      begins();
      pass(10_000);
      await sleep(20);
      return { part };
    },
  };
}

for (const [what, order, there, maxJobs] of [
  ['its player tries three qualities one after the other', [0, 1, 2], false],
  ['its player goes to and fro between two', [0, 1], false],
  ['the card has room for one, so each quality is stopped before the next one begins', [0, 1, 2], false, 1],
  ['it is a worker\'s, and each run there shows at its start that it is at work', [0, 1, 2], true],
] as const) {
  test(`Auto: a card that hangs is left and set aside, though no quality is asked for longer than 10 s: ${what}`, NVENC, async (t) => {
    const { asked, answers } = waitingDisk(t);
    const used: string[] = [];
    fakeConverter((_run, args) => {
      used.push(option({ args }, '-c:v')!);
      return cardsDo({ FAKE_HANG_AT: 0 })(0, args);
    });
    set(t, maxJobs ? advanced([entry('a', { softwareDecode: false, maxJobs })]) : { mode: 'basic', hwAccel: 'nvenc' });
    const w = there ? await workerJob('Shed in Auto', {}, { runs: [] }) : null;
    if (w) {
      reg.saveReport(w.worker.id, report([method()]));
      set(t, advanced([entry('a', { workerId: w.worker.id, softwareDecode: false })]), HERE);
    }
    const key = w ? `worker:${w.worker.id}:pci:a` : LISTED;
    const { turn } = inAuto([...order], () => {
      pass(1000);
      w?.say('Press [q] to stop\n');
    });
    let last: { part: Promise<string> } | null = null;
    for (let turns = 1; !asked.length; turns++) {
      assert.ok(turns <= 10, 'after 100 s it is still on the card');
      last = await turn(0);
    }
    assert.equal(isAside(key), false);
    answers();
    if (w) {
      // (That worker's processor comes first.)
      await until('its processor', () => option(w.starts().at(-1), '-c:v') === 'libx264');
      await w.put(0, 'made there');
      await w.put('list', listOf({ 0: 4 }));
    }
    await last!.part;
    pass(500);
    assert.equal(isAside(key), true);
    if (!w) assert.deepEqual([new Set(used.slice(0, -1)), used.at(-1), filmJob({ input: ANOTHER }).entry.hw], [new Set(['h264_nvenc']), 'libx264', 'none']);
  });
}

test('Auto: a card that finishes a part in between isn\'t left for the time before that', NVENC, async (t) => {
  const { asked, answers } = waitingDisk(t);
  let hangsAt = 0;
  fakeConverter(() => ({ FAKE_HANG_AT: hangsAt }));
  set(t, { mode: 'basic', hwAccel: 'nvenc' });
  const { turn } = inAuto([0, 1, 2]);
  for (let turns = 0; turns < 7; turns++) await turn(0);
  hangsAt = 1;
  await (await turn(0)).part;
  for (let turns = 0; turns < 7; turns++) await turn(1);
  assert.deepEqual([asked, avoidedIn(OPTIONS.input, LISTED)], [[], null]);
  // From there on it counts as ever.
  await turn(1);
  const { part } = await turn(1);
  assert.deepEqual(asked, [OPTIONS.input]);
  hangsAt = 2;
  answers();
  await part;
  assert.notEqual(avoidedIn(OPTIONS.input, LISTED), null);
});

test('Auto: time in which two qualities are at work on one device counts once', () => {
  still();
  const fake = fakeConverter(() => ({ FAKE_HANG_AT: 0 }));
  const m = createRenditionManager(`film-${process.pid}-both`, { ...OPTIONS, film: player() }, LADDER, 0, 0);
  cleanup.push(() => m.stop());
  // Its player closes none of its requests, and comes back to the first quality while that is still at work.
  for (const quality of [0, 1, 0]) {
    m.segment(quality, 0).catch(() => {});
    pass(10_000);
  }
  pass(9500);
  assert.equal(fake.begun, 2, 'so long a first part may take');
  pass(1500);
  assert.ok(fake.begun > 2);
});

for (const [what, words, gone] of [
  ['on a damaged film', DAMAGED, false],
  ['with no free place at NVIDIA', NO_PLACE, false],
  ['when the file is gone', '', true],
] as const) {
  test(`a card that hangs twice ${what}: the film goes on elsewhere, and the card isn't to blame`, async (t) => {
    const { asked, answers } = waitingDisk(t);
    const fake = fakeConverter(cardsDo({ FAKE_HANG_AT: 0, FAKE_MESSAGE: words }));
    const job = on(filmJob(), ON_CARD, softwareTarget());
    job.start(0);
    const request = ask(job, 0);
    for (const run of [1, 2]) {
      await until('its words', () => !words || (fake.runs.length === run && !!(job as unknown as { stderr: string }).stderr));
      await hangs(run, () => fake.runs);
    }
    assert.equal(asked.length, 1);
    answers(gone ? Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' }) : undefined);
    await request;
    await ask(job, 1);
    assert.deepEqual([encoders(fake), isAside(FIRST), said(job, /is suspected/)], [['h264_nvenc', 'h264_nvenc', 'libx264'], false, []]);
  });
}

test('while the file is tested the viewer skips, or closes the film', async (t) => {
  const { asked, answers } = waitingDisk(t);
  for (const [name, closes] of [['skips', false], ['closes', true]] as const) {
    asked.length = 0;
    const fake = fakeConverter(cardsDo({ FAKE_HANG_AT: 0 }));
    const job = on(filmJob({ input: path.resolve(`/films of one who ${name}`, 'film.mkv') }), ON_CARD, softwareTarget());
    job.start(0);
    for (const run of [1, 2]) {
      open(job, 0);
      await hangs(run, () => fake.runs);
    }
    assert.equal(asked.length, 1);
    // (Its requests from before have had their answer by now: a player is told to ask again after 30 s.)
    await until('nobody to wait', () => job.film!.waiting.size === 0);
    if (closes) job.stop();
    const skipped = closes ? null : ask(job, 300);
    answers();
    await skipped;
    await sleep(300);
    // (Of a run that is ended right after its start only `begun` tells.)
    assert.deepEqual([from(fake), fake.begun, job.failed, isAside(FIRST)], [...(closes ? [[0, 0], 2] : [[0, 0, 300], 3]), null, false], name);
  }
});

for (const [what, moves] of [['the film waits for it', false], ['the film has moved by the time that the disk answers', true]] as const) {
  test(`a worker goes while the file is tested: ${what}, and nobody is to blame`, async (t) => {
    const { asked, answers } = waitingDisk(t);
    fakeConverter();
    const w = await workersCard(`Shed: ${what}`);
    const [card, last] = w.job.chain;
    on(w.job, card, { ...last, entryId: 'cpu' }, TWIN);
    w.job.start(0);
    const request = ask(w.job, 0);
    request.catch(() => {});
    for (const run of [1, 2]) await hangs(run, w.starts);
    assert.equal(asked.length, 1);
    await until('the player to ask again', () => [...w.job.film!.waiting].some((r) => filmTiming.now() - r.since < 5000));
    w.leaves();
    // (So long after a request a film moves, when nobody knows what its player has in hand.)
    if (moves) pass(16_000);
    answers();
    if (!moves) {
      await sleep(300);
      assert.deepEqual([w.job.entry.entryId, w.starts().length], ['card', 2]);
      w.returns();
      await until('the next run there', () => w.starts().length === 3);
    } else {
      await request;
      assert.equal(w.job.entry.entryId, 'cpu');
    }
    assert.deepEqual([isAside(w.key), avoidedIn(OPTIONS.input, w.key)], [false, null]);
  });
}

test('a film at an address hangs on the card twice: it goes on elsewhere, and nobody is to blame', async () => {
  const fake = fakeConverter(cardsDo({ FAKE_HANG_AT: 0 }));
  const job = on(filmJob({ input: 'http://user:secret@cinema.example/film.mkv' }), ON_CARD, softwareTarget());
  job.start(0);
  const request = ask(job, 0);
  for (const run of [1, 2]) await hangs(run, () => fake.runs);
  await request;
  assert.deepEqual([encoders(fake), isAside(FIRST)], [['h264_nvenc', 'h264_nvenc', 'libx264'], false]);
  assert.deepEqual(lines(/secret/), []);
});

for (const waits of [true, false]) {
  test(`a worker's card hangs twice${waits ? ' while it waits for its network: the film goes on elsewhere, and nobody is to blame' : ': set aside'}`, async (t) => {
    const { asked, answers } = waitingDisk(t);
    fakeConverter();
    const w = await workersCard(`Quiet shed ${waits}`);
    w.job.start(0);
    const request = ask(w.job, 0);
    await hangs(1, w.starts);
    if (waits) reg.onWorkerMessage(w.worker.id, { type: 'job.alive', jobId: w.starts()[1].jobId, waitsFor: 'network' });
    await hangs(2, w.starts);
    assert.equal(asked.length, 1);
    answers();
    await request;
    assert.deepEqual([w.starts().length, w.job.info!.hwAccel, isAside(w.key)], [2, 'none', !waits]);
  });
}

for (const [free, aside] of [[0.05, false], [0.6, true], [null, true]] as const) {
  test(`a worker's card hangs twice on a ${aside ? `PC that has time for it, as far as that is known (${free}): set aside` : 'busy PC: the film goes on elsewhere, and nobody is to blame'}`, async (t) => {
    const { asked, answers } = waitingDisk(t);
    fakeConverter();
    const w = await workersCard(`Shed with ${free} left`);
    reg.onWorkerMessage(w.worker.id, { type: 'guest', guest: { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free, freeMemory: null } });
    w.job.start(0);
    const request = ask(w.job, 0);
    for (const run of [1, 2]) await hangs(run, w.starts);
    assert.equal(asked.length, 1);
    answers();
    await request;
    assert.deepEqual([w.starts().length, w.job.info!.hwAccel, isAside(w.key)], [2, 'none', aside]);
  });
}

test('a worker\'s card hangs twice while it waits for its network, the second time on two lines: it says again what it waits for, and nobody is to blame', async (t) => {
  const { asked, answers } = waitingDisk(t);
  fakeConverter();
  const w = await workersCard('Quiet shed with a new line', { runs: [] });
  w.job.start(0);
  const request = ask(w.job, 0);
  await hangs(1, w.starts);
  await until('run 2', () => w.starts().length === 2);
  reg.onWorkerMessage(w.worker.id, { type: 'job.alive', jobId: w.starts()[1].jobId, waitsFor: 'network' });
  pass(10_000);
  // (Before anybody here has noticed that the old one is dead: the film would go on elsewhere at once.)
  w.returns();
  w.saysAgain('', 'network');
  // The 10 s before that count as well.
  pass(31_000);
  assert.equal(asked.length, 1);
  answers();
  await request;
  assert.deepEqual([w.starts().length, w.job.info!.hwAccel, isAside(w.key)], [2, 'none', false]);
});

test('a worker\'s card hangs twice after it has lost its connection: the film goes on elsewhere, and nobody is to blame', async (t) => {
  const { asked, answers } = waitingDisk(t);
  fakeConverter();
  const w = await workersCard('Shed with a weak line');
  w.job.start(0);
  const request = ask(w.job, 0);
  for (const run of [1, 2]) {
    await until(`run ${run}`, () => w.starts().length === run);
    w.say(`${RESET}\n`);
    await hangs(run, w.starts);
  }
  assert.equal(asked.length, 1);
  answers();
  await request;
  await ask(w.job, 1);
  assert.deepEqual([w.starts().length, w.job.info!.hwAccel, isAside(w.key)], [2, 'none', false]);
});

test('lost connections, however many, change nothing for a worker\'s card: only what fails late there itself counts', async () => {
  hurry();
  fakeConverter();
  const w = await workersCard('Shed with a bad line');
  const [card, last] = w.job.chain;
  on(w.job, { ...card, softwareDecode: true }, last);
  w.job.start(0);
  const ends = [RESET, RESET, RESET, OPENS, RESET, RESET, OPENS];
  for (const [n, words] of ends.entries()) {
    const request = ask(w.job, n);
    await until(`run ${n + 1}`, () => w.starts().length === n + 1);
    // It has worked for a minute, and made one part.
    (w.job as unknown as { runStartedAt: number }).runStartedAt -= MIN;
    await w.put(n, 'made there');
    await w.put('list', listOf({ [n]: 4 }));
    await request;
    w.say(`${words}\n`);
    w.exit(1);
  }
  open(w.job, ends.length);
  await until('the run after the second failure', () => w.starts().length === ends.length + 1);
  // (The easier way that comes first there.)
  assert.deepEqual(w.starts().map((m) => option(m, '-hwaccel')), [...ends.map(() => 'cuda'), null]);
  assert.deepEqual([w.first(), w.job.entry.entryId, avoidedIn(OPTIONS.input, w.key)], [[0, 1, 2, 3, 4, 5, 6, 7], 'card', null]);
});

test('a card that fails late twice in one film is left the second time', async () => {
  const fake = fakeConverter((run) => (run <= 3 ? { ...FAILS, FAKE_FAIL_AT: 2 * run, FAKE_PART_MS: 300 } : {}));
  const job = on(filmJob(), ON_CARD, TWIN, softwareTarget());
  // Each run has already worked for ten seconds.
  const { run } = converterSpawn;
  converterSpawn.run = (...o) => {
    (job as unknown as { runStartedAt: number }).runStartedAt -= 10_000;
    return run(...o);
  };
  job.start(0);
  await play(job, 0, 2);
  assert.equal(avoidedIn(OPTIONS.input, FIRST), null, 'the first time it is tried again there');
  await play(job, 3, 4);
  assert.deepEqual([from(fake), job.entry.entryId, isAside(FIRST)], [[0, 2, 4], 'twin', true]);
  await play(job, 5, 7);
  assert.deepEqual([from(fake), job.entry.entryId, avoidedIn(OPTIONS.input, SECOND)], [[0, 2, 4, 6], 'twin', null], 'the next one gets a second try of its own');
});

for (const [here, limit] of [[[], {}], [[entry('b', { softwareDecode: false })], {}], [[], { maxJobs: 1 }]] as [Partial<TranscodeTarget>[], Partial<TranscodeTarget>][]) {
  test(`a worker's card${limit.maxJobs ? ', whose entry takes one film,' : ''} fails: ${here.length ? 'the next card is tried, then ' : ''}its processor goes on, then this server`, NVENC, async (t) => {
    const fake = fakeConverter(cardsDo(FAILS));
    const w = computer(t);
    w.comes();
    reg.saveReport(w.id, report([method({ pciId: A380 })]));
    set(t, advanced([entry('a', { workerId: w.id, softwareDecode: false, ...limit }), ...here]), HERE);
    const job = filmJob();
    const starts = () => w.asked.filter((m) => m.type === 'job.start');
    const fails = () => {
      const { jobId } = starts().at(-1)!;
      reg.onWorkerMessage(w.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
      reg.onWorkerMessage(w.id, { type: 'job.exit', jobId, code: 1, signal: null });
    };
    job.start(0);
    assert.equal(job.entry.physicalKey, w.card.key);
    const first = ask(job, 0);
    fails();
    await until('its processor', () => starts().length === 2);
    assert.deepEqual([starts().map((m) => option(m, '-c:v')), job.entry.physicalKey, isAside(w.card.key)], [['h264_nvenc', 'libx264'], `worker:${w.id}:cpu`, false]);
    // (Its list comes after the part. Here it is there already, so that the first look at the part shows that it is whole.)
    fs.writeFileSync(path.join(job.dir, job.film!.files.list), listOf({ 0: 4 }));
    fs.writeFileSync(job.segmentPath(0), 'made there');
    await first;
    assert.deepEqual([isAside(w.card.key), isAside('local:pci:b')], [true, here.length > 0]);
    assert.equal(kept(w.card.key)!.pciId, A380, 'which model it is, as its report says');
    assert.ok(listActivity(2, 0).items.some((x) => x.message === 'Attic: NVIDIA GeForce RTX 3060 failed in a film and is set aside until it passes its test'));
    fails();
    await ask(job, 1);
    assert.deepEqual([encoders(fake), job.entry.entryId, starts().length], [[...here.map(() => 'h264_nvenc'), 'libx264'], SOFTWARE_ENTRY, 2]);
  });
}

test('a worker\'s card fails, and the film has had to leave its processor a moment ago: it goes on at this server at once', NVENC, async (t) => {
  const fake = fakeConverter();
  const w = computer(t);
  w.comes();
  reg.saveReport(w.id, report([method()]));
  set(t, advanced([entry('a', { workerId: w.id, softwareDecode: false })]), HERE);
  avoid(OPTIONS.input, `worker:${w.id}:cpu`, OPENS);
  const job = filmJob();
  job.start(0);
  const [{ jobId }] = w.asked.filter((m) => m.type === 'job.start');
  reg.onWorkerMessage(w.id, { type: 'job.stderr', jobId, data: `${OPENS}\n` });
  reg.onWorkerMessage(w.id, { type: 'job.exit', jobId, code: 1, signal: null });
  await ask(job, 0);
  assert.deepEqual([w.asked.filter((m) => m.type === 'job.start').length, encoders(fake), job.chain.map((e) => e.physicalKey)], [1, ['libx264'], [w.card.key, 'local:cpu']]);
});

test('two cards that fail one after the other are both set aside', async () => {
  const fake = fakeConverter(cardsDo(FAILS));
  const job = on(filmJob(), ON_CARD, TWIN, softwareTarget());
  job.start(0);
  await ask(job, 0);
  assert.deepEqual([encoders(fake), isAside(FIRST), isAside(SECOND)], [['h264_nvenc', 'h264_nvenc', 'libx264'], true, true]);
});

test('two films fail on it at the same time, and the second proof comes after the card has passed: it stays in use', async (t) => {
  const changes = passesAtOnce(t, FIRST);
  fakeConverter((_run, args) => (args.includes('h264_nvenc') ? FAILS : { FAKE_FIRST_MS: args.includes(ONE) ? 1500 : 4000 }));
  const [one, two] = [ONE, ANOTHER].map((input) => on(filmJob({ input }), ON_CARD, softwareTarget()));
  for (const job of [one, two]) job.start(0);
  await until('both on the processor', () => [one, two].every((job) => job.info!.hwAccel === 'none'));
  assert.deepEqual(changes, []);
  await ask(one, 0);
  await until('its test', () => changes.length === 2);
  await ask(two, 0);
  assert.deepEqual([changes, isAside(FIRST), kept(FIRST)!.holds, avoidedIn(ANOTHER, FIRST)], [[true, false], false, 0, OPENS]);
});

for (const [what, happens, runs] of [
  ['whose card was set aside meanwhile', (job: Job) => void setAside({ ...CARD, key: job.entry.physicalKey }), ['cuda', null]],
  ['that had to leave its card in another session', (job: Job) => avoid(job.opts.input, job.entry.physicalKey, OPENS), ['cuda', null]],
  ['whose card is as ever', () => {}, ['cuda', null, null]],
] as const) {
  test(`a film ${what} ${runs.length === 2 ? 'skips' : 'tries'} the easier ways`, async () => {
    const fake = fakeConverter(cardsDo({ ...FAILS, FAKE_FAIL_AT: 4, FAKE_PART_MS: 300 }));
    const job = on(filmJob(), { ...ON_CARD, softwareDecode: true }, softwareTarget());
    job.start(0);
    await ask(job, 0);
    happens(job);
    await play(job, 1, 5);
    // It has stayed on the card for as long as that worked.
    assert.deepEqual([fake.runs[1].from, fake.runs.map((run) => option(run, '-hwaccel'))], [4, runs]);
    assert.equal(encoders(fake).at(-1), 'libx264');
  });
}

test('a card that was set aside since the film began isn\'t the next machine for it, unless there is no other', async (t) => {
  for (const last of [softwareTarget(), null]) {
    forgetCards('');
    failedIn(t, { ...CARD, key: SECOND });
    const fake = fakeConverter((run) => (run === 1 ? FAILS : {}));
    const job = on(filmJob(), ON_CARD, TWIN, ...(last ? [last] : []));
    job.start(0);
    await ask(job, 0);
    assert.deepEqual([fake.runs.length, job.entry.entryId], [2, last ? SOFTWARE_ENTRY : 'twin']);
  }
});

test('Auto: a quality that is made again doesn\'t begin at the card that wrote its header when the film has just failed on that', NVENC, (t) => {
  set(t, advanced([entry('a'), entry('b')]), report([method(), method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' })]));
  const maker = JSON.stringify(['h264_nvenc', ffmpegVersionString(), LISTED, 'a', 720, 'auto', null, null, null]);
  const again = () => filmJob({ ...FMP4, film: player(), headerMemory: { sent: { bytes: Buffer.from('the header'), maker } } }).chain.map((e) => e.physicalKey);
  assert.deepEqual(again(), [LISTED, 'local:pci:b', 'local:cpu']);
  avoid(OPTIONS.input, LISTED, OPENS);
  // (The processor that stands in for it is behind that one, and writes another header.)
  assert.deepEqual(again(), ['local:pci:b', 'local:cpu', 'local:cpu']);
});

// (A report stays incomplete as long as any card of the computer hangs in its test.)
for (const [what, incomplete] of [['', {}], [', while the hardware test isn\'t complete', { incomplete: true }]] as const) {
  test(`a card that no result names fails in a film${what}: it is back when it has passed its test, also after a restart`, NVENC, async (t) => {
    set(t, { mode: 'basic', hwAccel: 'nvenc', gpuIndex: 0 }, report([method({ id: 'nvenc:1', gpuIndex: 1, deviceKey: 'pci:b' }, failed)], incomplete));
    const key = 'local:nvidia:0';
    let answer: RunResult = { ...fine, ok: false, error: 'Cannot load the driver', fps: null };
    const commands = converter(t, () => answer);
    let end = watchCardsAside();
    t.after(() => end());
    fakeConverter(cardsDo(FAILS));
    const job = filmJob();
    assert.equal(job.entry.physicalKey, key);
    job.start(0);
    await ask(job, 0);
    await until('its first test', () => kept(key)?.tests === 1);
    assert.deepEqual([isAside(key), commands.length, filmJob({ input: ANOTHER }).entry.physicalKey], [true, 1, 'local:cpu']);
    // Whatever was wrong is over.
    answer = fine;
    end();
    end = watchCardsAside();
    await until('the card to be back', () => !isAside(key));
    assert.deepEqual([commands.length, filmJob({ input: ANOTHER }).entry.physicalKey], [2, key]);
  });
}

test('Live TV falls back as ever, blames nobody and avoids nothing', NVENC, async (t) => {
  const fake = fakeConverter(cardsDo({ FAKE_FAIL_AT: 0, FAKE_MESSAGE: NO_PLACE }));
  const input = 'http://tv.example/channel';
  const job = on(filmJob({ input, mode: 'live', durationSec: null }), { ...ON_CARD, softwareDecode: true }, softwareTarget());
  job.start(0);
  await job.waitForPlaylist();
  assert.deepEqual(encoders(fake), ['h264_nvenc', 'h264_nvenc', 'libx264']);
  assert.deepEqual([avoidedIn(input, FIRST), cardsAside(null)], [null, []]);
  set(t, { mode: 'basic', hwAccel: 'nvenc' });
  avoid(input, LISTED, OPENS);
  assert.deepEqual([{ mode: 'live' as const, durationSec: null }, {}].map((o) => filmJob({ input, ...o }).entry.entryId), ['basic', SOFTWARE_ENTRY]);
});

test('a film no card can do, played five times: the card is back for other films each time', NVENC, async (t) => {
  const later = wall(t);
  const changes = passesAtOnce(t, LISTED);
  set(t, advanced([entry('a', { softwareDecode: false })]));
  fakeConverter(cardsDo(FAILS));
  const beginsAt = (input = OPTIONS.input) => filmJob({ input }).entry.physicalKey;
  for (let times = 1; times <= 5; times++) {
    const job = filmJob();
    assert.equal(job.entry.physicalKey, LISTED);
    job.start(0);
    await ask(job, 0);
    await until('the card to be back', () => changes.length === 2 * times);
    assert.deepEqual([isAside(LISTED), kept(LISTED)!.holds, beginsAt(ANOTHER)], [false, 0, LISTED]);
    assert.equal(beginsAt(), 'local:cpu', 'played again right away, it goes elsewhere');
    job.stop();
    later(suspectMs);
  }
});

after(() => void Object.assign(hardwareTest, usualTest));
