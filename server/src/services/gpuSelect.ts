/**
 * Which GPU (transcoding entry) runs a transcode: Basic mode has one entry (the hwAccel + device settings), Advanced
 * mode an ordered list of entries with conditions, limits and fallbacks (ServerSettings.transcoding.targets).
 *
 * For each new transcode, buildChain() returns the entries that may run it, in the order to try them:
 *   1. entries whose conditions match (operation, output codec, HDR, source height, burn-in, user, library) and that can
 *      encode H.264 or the wanted codec (detect results), and, with softwareDecode off, can decode the source. A card that is set
 *      aside (cardsAside.ts) isn't offered, nor to a film one that it has just had to leave: in Advanced mode the processor of the
 *      card's computer stands in for it (processorStandsIn), behind the cards that are left. Nor is a worker's entry when that
 *      computer is never to help or takes no such film just now;
 *   2. entries with room (own maxJobs and the session limit of the GPU, or of the PC for NVIDIA's; see hasRoom; a worker's without
 *      maxJobs also has to be able to carry one more: isFull), ordered by the balancing mode: priority (fill in list order),
 *      least-busy (fewest running jobs), proportional (lowest share of its limit). Behind them those of a computer that is lost often
 *      or runs a full-screen program. The entry that wrote the stream header which the player already has for this quality in Auto
 *      counts as having room;
 *   3. the CPU when software fallback is allowed (always in Basic mode); without it, full entries come last, a worker's behind
 *      this server's, and so do those left out by 1. when there is nothing else. Not those on a computer that is never to help or takes
 *      no such film just now: when only such are left, this server's processor has the film, as when that computer is away. When only
 *      full ones of workers are left a new film is refused; one that is playing goes there.
 * While this server is at its limit (ChainDeps.room, which only a start says, transcoder.ts chooseMachine, a further quality in Auto, and a film that
 * goes on by what everybody has to spare, TranscodeJob.asPlaying), its own devices, the CPU too, stand behind all others that have room. A film that
 * would begin on one of them is refused, unless it was playing already or frees a place here.
 * Where films go to whoever has most to spare (placing.ts), and a film is one that another computer could convert, steps 2 and 3 are
 * that rule's instead (chainByRule): then this server's processor is one device among others, and helpers' devices stand for choice in
 * Basic mode too.
 * The job (transcoder.ts) starts on the first entry and, when it fails to start, moves along the chain unless the
 * entry says onFailure: 'stop'. Where the rule decides the chain is made anew each time (TranscodeJob.askAnew). (A quality in Auto whose
 * player already has a stream header for it starts on the entry that wrote that: TranscodeJob.fittingFirst.)
 *
 * Everything except the registry of running jobs (jobLoad, and what is counted in it) is pure and unit tested (test/gpu-select.test.ts).
 */
import { isDeepStrictEqual } from 'node:util';
import type {
  EncoderProfile, HwAccel, HwDetectReport, HwMethodResult, QsvWindowsApi, ServerSettings, TranscodeBalancing, TranscodeOperation, TranscodeTarget,
  TranscodeTargetConditions, TranscodeVideoCodec,
} from '@mediamax/shared';
import type { FilmWork } from './deviceSpeed.js';
import { takesHeaderPerPart } from './filmForm.js';
import { HW_LABELS, PRIORITY, encoderFor, maxEncoderSessions, vendorFromName } from './hwaccel.js';
import { atLeast, shareLimits } from './share.js';
import { conversionBegins } from './speedTest.js';

type Transcoding = ServerSettings['transcoding'];

const BASIC_ENTRY = 'basic';
export const SOFTWARE_ENTRY = 'software';

/** What the transcode needs, for entry conditions. */
export interface SelectionRequest {
  operation: TranscodeOperation;
  /** Output codec the client wants (HEVC/AV1 only from hardware; H.264 always possible). */
  codec: TranscodeVideoCodec;
  hdr: boolean;
  sourceHeight: number | null;
  burnIn: boolean;
  userId?: string | null;
  libraryId?: string | null;
  /** Source video codec (h264, hevc …) and whether it is 10-bit, for the decode check. */
  sourceCodec?: string | null;
  tenBit?: boolean;
  /** A remote worker can run it (a local file read over HTTP, no live input, no text-subtitle file to burn in). */
  remoteOk?: boolean;
  /** Its player takes a stream header with each part of the film (filmForm.ts takesHeaderPerPart). */
  headerPerPart?: boolean;
  /** The film's form is settled (filmForm.ts), and `codec` is what that says. */
  formSettled?: boolean;
}

/** An entry resolved to a concrete device for one transcode. */
export interface ResolvedTarget {
  entryId: string;
  label: string;
  hw: HwAccel;
  vaapiDevice: string;
  /**
   * The number for the command: on this server under Windows NVIDIA's own (HwMethodResult.cudaIndex), for a worker the card's
   * place among all of its graphics cards (it puts NVIDIA's number in itself: workers/protocol.ts withCudaIndex).
   */
  gpuIndex: number;
  qsvApi?: QsvWindowsApi;
  /** Remote worker that runs it (null: this server). */
  workerId: string | null;
  /** Identity of the physical device; entries sharing a GPU share its session limit. */
  physicalKey: string;
  /**
   * There is no result for it yet (no valid report, or one from the middle of a test), and its entry doesn't name it by a device key.
   * So `physicalKey` only says its place, and isn't the one it has in a whole report.
   */
  placeOnly?: true;
  /** Concurrent encode sessions the driver allows (null: no fixed limit). */
  physicalLimit: number | null;
  /** What `physicalLimit` is counted over, when that isn't this card alone: 'local:nvenc', 'worker:<id>:nvenc'. */
  limitKey?: string;
  maxJobs: number | null;
  encoderProfile: EncoderProfile;
  softwareDecode: boolean;
  onFailure: 'next' | 'stop';
  /** Output codec this entry produces for the request. */
  codec: TranscodeVideoCodec;
  /**
   * It is there for HEVC or AV1 alone: its settings leave H.264 out, or that has failed the hardware test. For films that go down
   * to H.264 on their way (TranscodeJob.nextEntry).
   */
  noH264?: boolean;
  /** It is a processor in the place of a card (processorInPlaceOf): its turn comes after the cards that are left (planChain). */
  standsIn?: true;
  /** Decode on the CPU from the start (the GPU's decoder failed this kind of source in the detect step). */
  cpuDecode?: boolean;
  /** Detect result for this device (null: not detected). */
  method: HwMethodResult | null;
}

/** Running jobs per entry, and per physical device or whatever else a limit is counted over (`limitKey`). */
export interface LoadView {
  entry: (entryId: string) => number;
  physical: (key: string) => number;
  /** For a start: those of an entry that go on beside it. Missing: all of them do. */
  goingOn?: (entryId: string) => number;
}

/* ------------------------------ entries ------------------------------ */

/** The entries in effect: Basic mode → one from hwAccel/device (none for software); Advanced → the enabled targets. */
export function configuredTargets(t: Transcoding): TranscodeTarget[] {
  if (t.mode !== 'advanced') {
    return t.hwAccel === 'none' ? [] : [{ id: BASIC_ENTRY, enabled: true, hwAccel: t.hwAccel, vaapiDevice: t.vaapiDevice, gpuIndex: t.gpuIndex ?? 0, qsvApi: t.qsvApi }];
  }
  return (t.targets ?? []).filter((x) => x.enabled);
}

/**
 * The devices of a computer as entries, for when they aren't in any list: its processor and each card that has passed its test, by the best
 * of the card's methods. `workerId` null: this server's.
 */
export function devicesOf(report: HwDetectReport | null, workerId: string | null): TranscodeTarget[] {
  const best = new Map<string, HwMethodResult>();
  for (const m of report?.methods ?? []) {
    if (m.hwAccel !== 'none' && !m.works) continue;
    const key = methodDeviceKey(m, report!.platform);
    const other = best.get(key);
    if (!other || PRIORITY[m.hwAccel] < PRIORITY[other.hwAccel]) best.set(key, m);
  }
  return [...best.values()].map(({ id, hwAccel, deviceKey, device, gpuIndex, qsvApi }) => ({
    id: `${workerId ?? 'local'}:${id}`, enabled: true, hwAccel, deviceKey, vaapiDevice: device, gpuIndex, ...(qsvApi ? { qsvApi } : {}), workerId,
  }));
}

const listed = <T>(l: T[] | undefined, v: T) => !l?.length || l.includes(v);

/** Every listed condition must match; an empty or missing list matches anything. */
export function conditionsMatch(c: TranscodeTargetConditions | undefined, r: SelectionRequest): boolean {
  if (!c) return true;
  if (!listed(c.operations, r.operation)) return false;
  if (c.range === 'hdr' && !r.hdr) return false;
  if (c.range === 'sdr' && r.hdr) return false;
  if (c.minSourceHeight != null && (r.sourceHeight == null || r.sourceHeight < c.minSourceHeight)) return false;
  if (c.maxSourceHeight != null && r.sourceHeight != null && r.sourceHeight > c.maxSourceHeight) return false;
  if (c.burnIn === 'with' && !r.burnIn) return false;
  if (c.burnIn === 'without' && r.burnIn) return false;
  if (c.userIds?.length && (!r.userId || !c.userIds.includes(r.userId))) return false;
  if (c.libraryIds?.length && (!r.libraryId || !c.libraryIds.includes(r.libraryId))) return false;
  return true;
}

/** Not tried yet: neither a yes nor a no. (One that was tried and took too long is a no.) */
export const untested = (m: Pick<HwMethodResult, 'incomplete' | 'encode'>): boolean => !!m.incomplete && !!m.encode.h264.skipped;

/** Whether these are two cards, by their model (HwDevice.pciId). One that isn't known says nothing. */
export const anotherModel = (a: { pciId?: string | null }, b: { pciId?: string | null }): boolean => !!a.pciId && !!b.pciId && a.pciId !== b.pciId;

/**
 * The model of the card that a result is about, as its report says it: a worker's beside the result, this server's in the list of its devices. null: not
 * known. (On Windows the card's key names it.)
 */
export const modelOf = (m: Pick<HwMethodResult, 'pciId' | 'deviceKey'> | null | undefined, report: Pick<HwDetectReport, 'devices'> | null): string | null =>
  m?.pciId ?? (report?.devices ?? []).find((d) => d.pciId && m?.deviceKey === `pci:${d.pci}`)?.pciId ?? null;

/**
 * A method in a new report. One that hasn't been tried yet keeps what is known of its device from `before`, but where it is and
 * its numbers are those of now. How fast another model was that had its place says nothing.
 */
export function untilTested(m: HwMethodResult, before: HwMethodResult[] = []): HwMethodResult {
  if (!untested(m)) return m;
  const known = before.find((b) => b.hwAccel === m.hwAccel && b.available && !untested(b) && (m.deviceKey ? b.deviceKey === m.deviceKey : b.id === m.id));
  if (!known) return m;
  const { speed, ...rest } = asPlacedNow(known, m);
  return speed && !anotherModel(known, m) ? { ...rest, speed } : rest;
}

/** What is known of a device, with where it is and its numbers as in `now`. (Its driver is the one it was tested with, if that is known.) */
export function asPlacedNow(known: HwMethodResult, now: HwMethodResult): HwMethodResult {
  const { cudaIndex: _cudaIndex, ...rest } = known;
  const driverVersion = known.driverVersion ?? now.driverVersion;
  return {
    ...rest, id: now.id, device: now.device, gpuIndex: now.gpuIndex, deviceName: now.deviceName,
    ...(now.cudaIndex !== undefined ? { cudaIndex: now.cudaIndex } : {}), ...(driverVersion ? { driverVersion } : {}), ...(now.pciId ? { pciId: now.pciId } : {}),
  };
}

type Choice = Pick<TranscodeTarget, 'hwAccel' | 'deviceKey' | 'vaapiDevice' | 'gpuIndex' | 'qsvApi'>;
type Defaults = Pick<Transcoding, 'vaapiDevice' | 'gpuIndex' | 'qsvApi'>;

/** The detect result of the device a choice names: by device key first (it follows the card when it is renumbered), else by node/index. */
function namedMethod(t: Choice, report: HwDetectReport | null, s: Defaults, platform: string): HwMethodResult | null {
  if (!report || t.hwAccel === 'none') return report?.methods.find((m) => m.hwAccel === 'none') ?? null;
  const same = report.methods.filter((m) => m.hwAccel === t.hwAccel && m.available);
  if (t.deviceKey) {
    const byKey = same.filter((m) => m.deviceKey === t.deviceKey);
    const pick = byKey.find((m) => !t.qsvApi || !m.qsvApi || m.qsvApi === t.qsvApi) ?? byKey[0];
    if (pick) return pick;
  }
  const dev = t.vaapiDevice ?? s.vaapiDevice;
  const idx = t.gpuIndex ?? s.gpuIndex ?? 0;
  const api = t.qsvApi ?? s.qsvApi ?? 'd3d11';
  const win = platform === 'win32';
  return same.find((m) => (m.device ? m.device === dev : m.gpuIndex == null || m.gpuIndex === idx || (!win && t.hwAccel !== 'nvenc')) && (!m.qsvApi || m.qsvApi === api)) ?? null;
}

/** Who has made the card that a result is about. On Windows also a virtual display is tried, and that of a virtual machine: 'unknown'. */
export const makerOf = (m: HwMethodResult) => vendorFromName(m.deviceName ?? '');

/**
 * The detect result of the device a choice stands for, on a computer with this system: the one it names. A device that hasn't been
 * tried yet has no result.
 *
 * On Windows a choice of NVENC can point past the card, and is then the first NVIDIA card that passed: settings go on working as they
 * are. It can name a virtual display, which is offered for NVENC as well, since its maker isn't known, and could be the entry that
 * worked as long as a card's place was taken for NVIDIA's number; that counts when the display's own test has failed. Or it names
 * nothing: its number is NVIDIA's own, Windows lists the cards in another order now, or its card is gone.
 */
export function methodFor(t: Choice, report: HwDetectReport | null, s: Defaults, platform: string = process.platform): HwMethodResult | null {
  const named = namedMethod(t, report, s, platform);
  if (named && untested(named)) return null;
  if (platform !== 'win32' || t.hwAccel !== 'nvenc' || !report || (named && (named.works || makerOf(named) !== 'unknown'))) return named;
  return report.methods.find((m) => m.hwAccel === 'nvenc' && m.works && makerOf(m) === 'nvidia') ?? named;
}

/** The key of the device that a test result is about, on a computer with this system. */
export const methodDeviceKey = (m: HwMethodResult, platform: string): string => m.deviceKey ?? fallbackDeviceKey(m.hwAccel, m.device ?? '', m.gpuIndex ?? 0, platform);

/** Physical identity of a device that has no device key: where it is now. */
function fallbackDeviceKey(hw: HwAccel, dev: string, idx: number, platform: string): string {
  switch (hw) {
    case 'none': return 'cpu';
    case 'videotoolbox': return 'apple';
    case 'rkmpp': return 'rockchip';
    case 'v4l2m2m': return 'v4l2';
    case 'nvenc': return `nvidia:${idx}`;
    case 'amf': return `windows-gpu:${idx}`;
    default: return platform === 'win32' ? `windows-gpu:${idx}` : `dri:${dev}`;
  }
}

/** Resolve an entry to the device it uses now (render node / adapter index from its device key) and its limits. */
export function resolveTarget(t: TranscodeTarget, report: HwDetectReport | null, s: Defaults, platform: string = process.platform): Omit<ResolvedTarget, 'codec'> {
  const m = methodFor(t, report, s, platform);
  const named = namedMethod(t, report, s, platform);
  const vaapiDevice = m?.device ?? t.vaapiDevice ?? s.vaapiDevice;
  /** Its place among all graphics cards, which is what settings and device keys go by. */
  const place = m?.gpuIndex ?? t.gpuIndex ?? s.gpuIndex ?? 0;
  /** NVIDIA's own, which is known before the card's test. (A virtual display's is that of no card.) */
  const number = m?.cudaIndex ?? (named && makerOf(named) === 'nvidia' ? named.cudaIndex : undefined);
  const qsvApi = t.qsvApi ?? m?.qsvApi ?? s.qsvApi;
  // (An entry that stands for another card than it names has the key of the wrong one.)
  const ownKey = !m || m === named ? t.deviceKey : null;
  const key = ownKey ?? m?.deviceKey ?? fallbackDeviceKey(t.hwAccel, vaapiDevice, place, platform);
  const computer = t.workerId ? `worker:${t.workerId}` : 'local';
  const physicalLimit = maxEncoderSessions(t.hwAccel, m?.deviceName ?? null);
  return {
    entryId: t.id,
    label: t.name?.trim() || m?.deviceName || HW_LABELS[t.hwAccel],
    hw: t.hwAccel, vaapiDevice, gpuIndex: number ?? place, ...(t.hwAccel === 'qsv' ? { qsvApi } : {}),
    workerId: t.workerId ?? null,
    physicalKey: `${computer}:${key}`,
    ...(t.hwAccel !== 'none' && !m && !t.deviceKey && (!report || report.incomplete) ? { placeOnly: true as const } : {}),
    physicalLimit,
    // NVIDIA's driver counts over all its cards in the PC together.
    ...(t.hwAccel === 'nvenc' && physicalLimit !== null ? { limitKey: `${computer}:nvenc` } : {}),
    maxJobs: t.maxJobs != null && t.maxJobs > 0 ? t.maxJobs : null,
    encoderProfile: t.encoderProfile ?? 'default',
    softwareDecode: t.softwareDecode !== false,
    onFailure: t.onFailure === 'stop' ? 'stop' : 'next',
    method: m,
  };
}

/** The CPU as the last resort. */
export function softwareTarget(): ResolvedTarget {
  return {
    entryId: SOFTWARE_ENTRY, label: HW_LABELS.none, hw: 'none', vaapiDevice: '', gpuIndex: 0, workerId: null, physicalKey: 'local:cpu', physicalLimit: null,
    maxJobs: null, encoderProfile: 'default', softwareDecode: true, onFailure: 'next', codec: 'h264', method: null,
  };
}

/**
 * Output codec of an entry for a wanted codec: the wanted one when the entry allows it and can encode it, else H.264
 * (null: neither is allowed or works). `works`: this build has the encoder and it passed the detect step.
 */
export function entryCodec(hw: HwAccel, wanted: TranscodeVideoCodec, works: (c: TranscodeVideoCodec) => boolean, allowed?: TranscodeVideoCodec[]): TranscodeVideoCodec | null {
  const ok = (c: TranscodeVideoCodec) => listed(allowed, c) && !!encoderFor(hw, c) && works(c);
  if (ok(wanted)) return wanted;
  if (wanted !== 'h264' && ok('h264')) return 'h264';
  return null;
}

/** Whether the detect step saw this device's decoder fail for this kind of source (8-bit H.264 / 10-bit HEVC). */
function decodeFails(m: HwMethodResult | null, r: Pick<SelectionRequest, 'sourceCodec' | 'tenBit'>): boolean {
  const failed = (x: HwMethodResult['decode']) => !!x && !x.works && !x.skipped;
  if (!m) return false;
  if (r.tenBit && failed(m.tenBit)) return true;
  return /^(h264|avc)/i.test(r.sourceCodec ?? '') && failed(m.decode);
}

/* ------------------------------ balancing ----------------------------- */

/**
 * Whether an entry can take one more: by its own limit, and by that of its card or of the PC's cards together. What a start replaces isn't in its
 * way at a worker's own limit: nobody is turned away because of their own film. The driver goes on counting it until its converter has ended. (In a list
 * the entries of this server count it too, as ever: there a full one comes after the others. Where the rule decides: takingNow.)
 */
export function hasRoom(e: ResolvedTarget, load: LoadView): boolean {
  const films = (e.workerId && load.goingOn) || load.entry;
  return (e.maxJobs == null || films(e.entryId) < e.maxJobs) && (e.physicalLimit == null || load.physical(e.limitKey ?? e.physicalKey) < e.physicalLimit);
}

/**
 * Whether an entry of a list can't take one more: it has no room, or it is a worker's without a limit of its own that has films already and couldn't
 * carry this one too. The entry that wrote the header of this film never is.
 */
export function isFull(e: ResolvedTarget, { load, wroteHeader, toSpare }: Pick<ChainDeps, 'load' | 'wroteHeader' | 'toSpare'>): boolean {
  if (wroteHeader?.(e)) return false;
  return !hasRoom(e, load) || (!!e.workerId && e.maxJobs == null && !!toSpare && !atLeast(toSpare(e), shareLimits.enough));
}

/**
 * Cards come first: a processor that stands in for one goes behind the last card, so before the list's next processor, however few films
 * it has. Without a card everything stays where it is.
 */
function cardsFirst(open: ResolvedTarget[]): ResolvedTarget[] {
  const others = open.filter((e) => !e.standsIn);
  const behind = others.findLastIndex((e) => e.hw !== 'none') + 1;
  return behind ? [...others.slice(0, behind), ...open.filter((e) => e.standsIn), ...others.slice(behind)] : open;
}

/**
 * Order the matching entries for a new transcode (see the module comment). `software` is the CPU entry, or null when
 * software fallback is off. `defaultCapacity` is the share base for entries without any limit (proportional mode).
 * `wroteHeader`, `toSpare`, `comesLast`, `room`: see ChainDeps.
 */
export function planChain(
  entries: ResolvedTarget[], load: LoadView, balancing: TranscodeBalancing, software: ResolvedTarget | null, defaultCapacity = 4,
  { wroteHeader, toSpare, comesLast, room }: Pick<ChainDeps, 'wroteHeader' | 'toSpare' | 'comesLast' | 'room'> = {},
): ResolvedTarget[] {
  const full = entries.filter((e) => isFull(e, { load, wroteHeader, toSpare }));
  const last = entries.filter((e) => !full.includes(e) && comesLast?.(e));
  const open = entries.filter((e) => !full.includes(e) && !last.includes(e));
  const overLimit = (e: ResolvedTarget) => noRoomHere(e, { room, wroteHeader });
  const pos = new Map(entries.map((e, i) => [e.entryId, i]));
  const byOrder = (a: ResolvedTarget, b: ResolvedTarget) => pos.get(a.entryId)! - pos.get(b.entryId)!;
  const share = (e: ResolvedTarget) => load.entry(e.entryId) / Math.max(1, e.maxJobs ?? e.physicalLimit ?? defaultCapacity);
  if (balancing === 'least-busy') open.sort((a, b) => load.entry(a.entryId) - load.entry(b.entryId) || byOrder(a, b));
  else if (balancing === 'proportional') open.sort((a, b) => share(a) - share(b) || byOrder(a, b));
  const inOrder = [open.filter((e) => !overLimit(e)), last, open.filter(overLimit)].flatMap(cardsFirst);
  return software ? [...inOrder, software] : [...inOrder, ...full.filter((e) => !e.workerId), ...full.filter((e) => e.workerId)];
}

/* -------------------------- running-job registry ------------------------- */

/** A conversion of a picture, for conversionsOn, worksOn and mbpsOf. */
interface RunningJob {
  entryId: string;
  physicalKey: string;
  limitKey?: string;
  /** The helper that has it; null: this server. */
  workerId: string | null;
  /** The film it is for. */
  film?: object;
  /** What it is for its device, and how many Mbit/s it needs on the way to a helper and back. */
  work: FilmWork;
  mbps: number;
  /** When it came to its device (performance.now): not when its latest run there began. */
  since: number;
  /** Whether it only waits for Play, whether its player is at this quality, and whether it is at work just now. */
  prepared?: () => boolean;
  wanted?: () => boolean;
  atWork?: () => boolean;
  /** It is held to its source's speed, as a channel is: it can take a small part of its device, and never says that it waits. */
  live?: boolean;
}
const running = new Map<string, RunningJob>();
/** Whether a conversion (by job id) that is only prepared holds its place at its entry. */
type WithPrepared = (jobId: string) => boolean;

/**
 * Running transcodes by job id (TranscodeJob registers while its ffmpeg runs, a film also between two runs: TranscodeJob.busy). A film that
 * moves stands at its next machine at once, not only when it goes on there.
 */
export const jobLoad = {
  set: (jobId: string, v: Omit<RunningJob, 'since'>) => {
    const before = running.get(jobId);
    running.set(jobId, { ...v, since: before?.physicalKey === v.physicalKey ? before.since : performance.now() });
  },
  delete: (jobId: string) => void running.delete(jobId),
  /** `leaving`: whose places count as free. So do those of what is only prepared, but for those that `withPrepared` is for (by job id). */
  view: (leaving: Leaving = {}, withPrepared: WithPrepared = () => true): LoadView => {
    const held = () => staying(leaving, (id, v) => !v.prepared?.() || withPrepared(id));
    return {
      entry: (id) => held().filter((v) => v.entryId === id).length,
      physical: (k) => held().filter((v) => v.physicalKey === k || v.limitKey === k).length,
    };
  },
  /** Running jobs per entry id (admin dashboard). */
  counts: (): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const v of running.values()) out[v.entryId] = (out[v.entryId] ?? 0) + 1;
    return out;
  },
};

/** The places at the entries for a start that replaces what is `leaving` (LoadView.goingOn). `withPrepared`: as for jobLoad.view. */
export const placesAtStart = (leaving?: Leaving, withPrepared?: WithPrepared): LoadView =>
  ({ ...jobLoad.view({}, withPrepared), goingOn: jobLoad.view(leaving, withPrepared).entry });

/** Conversions of a picture that no TranscodeJob makes: they hold no place on an entry, but the device has them to do. */
const others = new Set<{ physicalKey: string; atWork: () => boolean; work: FilmWork; live?: undefined }>();
/** One of those begins (a converted download, Play To), always on this computer: a speed test that runs here ends. Call what this answers when it is over. */
export function otherConversion(physicalKey: string, atWork: () => boolean, work: FilmWork): () => void {
  conversionBegins();
  const it = { physicalKey, atWork, work };
  others.add(it);
  return () => void others.delete(it);
}

/** Whether a picture is being converted on this server just now, whatever for. */
export const atWorkHere = (): boolean => [...[...running.values()].filter((job) => !job.workerId), ...others].some((it) => it.atWork?.() ?? true);

/**
 * How many conversions share a device just now, whatever they are for: those that are at work, each quality of a film by itself. `live`: one of them is held
 * to its source's speed, so they don't get equal shares.
 */
export function atWorkOn(physicalKey: string): { count: number; live: boolean } {
  const all = [...running.values(), ...others].filter((it) => it.physicalKey === physicalKey && (it.atWork?.() ?? true));
  return { count: all.length, live: all.some(({ live }) => live) };
}

/**
 * How many conversions a device has to do, whatever they are for, the asking film included: what it manages is
 * remembered by that (keepUp.ts SpeedMemory). A film counts once, however many of its qualities are at work. Not one that was
 * only prepared, nor those that `ending` (by job id) says will end with this start. `lent`: another one isn't at work just
 * now, so its share of the device will soon be gone again.
 */
export function conversionsOn(physicalKey: string, film: object, ending: (jobId: string) => boolean = () => false): { running: number; lent: boolean } {
  /** By film, or by itself: whether it is at work. */
  const all = new Map<unknown, boolean>();
  for (const [id, job] of running) {
    if (job.physicalKey !== physicalKey || job.film === film || job.prepared?.() || ending(id)) continue;
    const one = job.film ?? id;
    all.set(one, !!all.get(one) || (job.atWork?.() ?? true));
  }
  for (const it of others) if (it.physicalKey === physicalKey) all.set(it, it.atWork());
  return { running: all.size + 1, lent: [...all.values()].includes(false) };
}

/**
 * Whose work is left out when a machine is chosen for a film: all qualities of this film, the jobs (by id) that end with this start,
 * and the sessions that it replaces, for what is counted by session. Work and places aren't: worksOn, mbpsOf and jobLoad.view go by `film` and
 * `ending` alone, so `ending` has to know the jobs of those sessions as well (playback.ts endingWith). `kept`: one of the sessions has ended already,
 * or all of its film is made, and its device still has the place that it had on this server (playback.ts leftBehind).
 */
export interface Leaving { film?: object; ending?: (jobId: string) => boolean; sessions?: Set<string>; kept?: boolean }

const staying = ({ film, ending }: Leaving, counts: (jobId: string, job: RunningJob) => boolean = () => true): RunningJob[] =>
  [...running].filter(([id, job]) => !(film && job.film === film) && !ending?.(id) && counts(id, job)).map(([, job]) => job);

/**
 * The conversions that count when films are shared out. Each quality of a film is one, from the moment its machine is chosen until all of
 * it is made, also while it stands still or is between two runs. Not one that was only prepared, nor a quality that the player has left.
 */
const counting = (leaving: Leaving): RunningJob[] => staying(leaving).filter((job) => !job.prepared?.() && job.wanted?.() !== false);

/** What a device has to do: the work of each conversion that counts there, whichever entry of the list it came by. (`leaving.sessions` says nothing here: see Leaving.) */
export function worksOn(physicalKey: string, leaving: Leaving = {}): FilmWork[] {
  return [...counting(leaving), ...others].filter((it) => it.physicalKey === physicalKey).map(({ work }) => work);
}

/** The films that have their place on this server, each once however many of its qualities have one. (`leaving`: as for worksOn.) */
export const filmsHere = (leaving: Leaving = {}): Set<object> => new Set(counting(leaving).flatMap(({ workerId, film }) => (workerId === null && film ? [film] : [])));

/** How many films a helper has to do: each once however many of its qualities are there, and a muted preview, which is nobody's film, by itself. */
export const filmsAt = (workerId: string): number => new Set(counting({}).flatMap((job) => (job.workerId === workerId ? [job.film ?? job] : []))).size;

/** How many Mbit/s the films of one helper need on its line; null: those of all helpers together, on this server's own. (`leaving`: as for worksOn.) */
export function mbpsOf(workerId: string | null, leaving: Leaving = {}): number {
  return counting(leaving).filter((job) => job.workerId && (workerId === null || job.workerId === workerId)).reduce((sum, { mbps }) => sum + mbps, 0);
}

/**
 * The work of the conversions that came to a device of this helper in the last `ms`. (`leaving`: as for worksOn.) Whoever has a converter
 * there is one of them, also a film that was only prepared.
 */
export const newOn = (workerId: string, ms: number, leaving: Leaving = {}): FilmWork[] =>
  staying(leaving).filter((job) => job.workerId === workerId && performance.now() - job.since < ms).map(({ work }) => work);

/* ------------------------------ assembly ----------------------------- */

export interface ChainDeps {
  /** This server's detect report. */
  report: HwDetectReport | null;
  /** A remote worker's detect report, whether it is connected, and its name (entries with a workerId). */
  workerReport?: (workerId: string) => HwDetectReport | null;
  workerOnline?: (workerId: string) => boolean;
  workerName?: (workerId: string) => string;
  /** Whether somebody has paused a worker: it takes no new films then. */
  workerPaused?: (workerId: string) => boolean;
  /** This build has the encoder and it passed the detect step, for this resolved device. */
  codecWorks: (t: Omit<ResolvedTarget, 'codec'>, codec: TranscodeVideoCodec) => boolean;
  load: LoadView;
  platform?: string;
  /**
   * Whether this entry wrote the stream header that the player already has. Elsewhere such a film would have to start again, so the
   * entry takes it also when it is full: one more than its limit for a while.
   */
  wroteHeader?: (t: ResolvedTarget) => boolean;
  /** Whether the card with this key is set aside until it passes its test (cardsAside.ts). `t`: all that is known of it, for when the key says too little. */
  aside?: (physicalKey: string, t: Omit<ResolvedTarget, 'codec'>) => boolean;
  /** Whether the film avoids the device with this key, since it has just had to leave it: also a processor (cardsAside.ts avoidedIn). */
  avoided?: (physicalKey: string) => boolean;
  /** Of a device that it avoids: whether nothing has failed there, and it was only too slow for the film (cardsAside.ts onlyTooSlowIn). */
  tooSlow?: (physicalKey: string) => boolean;
  /** The devices that a film which is playing can't go on at: they aren't offered to it, not even when nobody else takes it (TranscodeJob.askAnew). */
  without?: (physicalKey: string) => boolean;
  /** The FFmpeg that a computer has (null: this server), as it says it itself; null: nobody knows. */
  ffmpegVersion?: (workerId: string | null) => string | null;
  /** Whether somebody has chosen that a computer is never to help: then it gets no film, and none counts on it (movesOn). */
  neverHelps?: (workerId: string) => boolean;
  /**
   * Which of these take the film, best first, where that goes by what everybody has to spare (placing.ts inRuleOrder); none: nobody does.
   * Handed over only for a film that a worker could convert. Missing: the order of the list and its balancing decide.
   */
  byRule?: (offered: ResolvedTarget[]) => ResolvedTarget[];
  /** With `byRule`: whether this one, which it has just put first, does the film well enough (share.ts Place.step). */
  wellEnough?: (t: ResolvedTarget) => boolean;
  /** With `byRule`: what stands for choice, besides this server's processor (placing.ts candidates). Missing: the entries of the settings. */
  candidates?: TranscodeTarget[];
  /** Why the computer of this device takes no such film just now; null: it does (placing.ts notNow). */
  notNow?: (t: ResolvedTarget) => string | null;
  /** Without `byRule`: what a worker's device would have to spare with this film on it too; Infinity when it has none yet (placing.ts toSpareAt). */
  toSpare?: (t: ResolvedTarget) => number;
  /** Without `byRule`: whether this one comes behind all others that have room (placing.ts comesLast). */
  comesLast?: (t: ResolvedTarget) => boolean;
  /**
   * Whether this server has room below its limit (conversionLimit.ts). false: its devices and its processor stand behind everything that has
   * room, but for the one that wrote the header. Missing: nobody asks for the limit.
   */
  room?: boolean;
}

/** Whether this is a device of this server while that is at its limit. (Not for a film whose header it wrote.) */
const noRoomHere = (e: ResolvedTarget, { room, wroteHeader }: Pick<ChainDeps, 'room' | 'wroteHeader'>): boolean => room === false && !e.workerId && !wroteHeader?.(e);

/** Why a device isn't offered now, although it could do this one; null: it is. */
function leftOut(rt: Omit<ResolvedTarget, 'codec'>, { aside, avoided, tooSlow, without }: ChainDeps): string | null {
  if (aside?.(rt.physicalKey, rt)) return 'set aside until it passes its test again';
  if (without?.(rt.physicalKey)) return 'this film can\'t go on there';
  if (!avoided?.(rt.physicalKey)) return null;
  return tooSlow?.(rt.physicalKey) ? 'this film was too slow there' : 'this film has just failed there';
}

/**
 * Why a worker's entry gets nothing new just now, neither at a start nor from another machine (TranscodeJob.offered); null: it does. The film whose
 * header it wrote goes on there (ChainDeps.wroteHeader).
 */
export function whyNothingNew(t: ResolvedTarget, { neverHelps, workerPaused, notNow, wroteHeader }: ChainDeps): string | null {
  if (!t.workerId || wroteHeader?.(t)) return null;
  if (neverHelps?.(t.workerId)) return 'is never to help';
  return workerPaused?.(t.workerId) ? 'paused' : notNow?.(t) ?? null;
}

/** Whether this entry of a list takes the film only since it wrote the header that the player has: it is full, at this server's limit, or gets nothing new. */
function onlyForHeader(e: ResolvedTarget, deps: ChainDeps): boolean {
  const others = { ...deps, wroteHeader: undefined };
  return !!deps.wroteHeader?.(e) && (isFull(e, others) || noRoomHere(e, others) || whyNothingNew(e, others) !== null);
}

/**
 * The entries to try for a new transcode, in order (Basic mode: the configured method, then the CPU). `left`: those that are for it and
 * can do it, without any that is set aside or avoided. When there are none and CPU fallback is off, others are in `chain` all the same.
 * `refused`: a new film has to be refused, for nobody who has room takes it. By the rule, when every device that could convert it has no room, too
 * little memory, or takes no films just now. By a list, when only full entries of workers are left, with CPU fallback off. And both ways when it
 * would begin on this server while that is at its limit (ChainDeps.room). What is in `chain` then, at least this server's processor, is for a film
 * that isn't refused all the same (transcoder.ts chooseMachine).
 */
export function buildChain(t: Transcoding, r: SelectionRequest, deps: ChainDeps): Chain {
  if (deps.byRule) return chainByRule(t, r, deps, deps.byRule);
  const skipped: string[] = [];
  const advanced = t.mode === 'advanced';
  const software = lastResort(t);
  const entries = matchingEntries(t, r, deps, skipped, true);
  const left = [...entries];
  // CPU fallback off, and all matching entries are left out or no entry's conditions match: use them anyway (as when they are
  // all full) rather than this server's CPU, which the admin asked to keep free. (Never those on a computer that is never to help or
  // takes no such film just now: whyNothingNew. When only such are left, this server's CPU has it all the same.)
  const anyCard = { ...deps, aside: undefined, avoided: undefined };
  for (const [d, withConditions] of [[anyCard, true], [deps, false], [anyCard, false]] as const) {
    if (!entries.length && !software) entries.push(...matchingEntries(t, r, d, [], withConditions));
  }
  const chain = planChain(entries, deps.load, advanced ? t.balancing ?? 'priority' : 'priority', software, t.maxConcurrent, deps);
  // (A worker's full ones are the last of all.)
  const [first] = chain;
  const above = first ? noRoomHere(first, deps) : deps.room === false;
  const full = !!first && isFull(first, deps);
  return {
    chain: first ? chain : [softwareTarget()], skipped, left, refused: above || (full && !!first.workerId),
    odd: above ? 'aboveLimit' : !first ? 'nobody' : full ? 'full' : onlyForHeader(first, deps) ? 'header' : null,
  };
}

/**
 * What each device that stands for choice would make of a film for which this codec is wished, for the plan of its codec. Whatever its entry's
 * conditions say, and whether it is set aside or not; but only those on computers that take such a film now.
 */
export const makersOf = (t: Transcoding, r: SelectionRequest, deps: ChainDeps): ResolvedTarget[] =>
  matchingEntries(t, { ...r, sourceCodec: null, tenBit: false }, { ...deps, aside: undefined, avoided: undefined }, [], false);

export interface Chain {
  chain: ResolvedTarget[]; skipped: string[]; left: ResolvedTarget[]; refused: boolean;
  /**
   * What is out of the ordinary about the first one (for the log: placing.ts whyThere): this server goes above its limit with it; it is full; nobody
   * takes the film, so this server's processor was put in; or only the entry that wrote its header takes it, which it would do for no other film.
   * null: nothing.
   */
  odd: 'aboveLimit' | 'full' | 'nobody' | 'header' | null;
}

/** This server's processor, where it may take what nobody else takes. */
const lastResort = (t: Transcoding): ResolvedTarget | null => (t.mode !== 'advanced' || t.softwareFallback !== false ? softwareTarget() : null);

/**
 * Those that have room and take films now, for the rule. The one that wrote the header which the player has does so whatever speaks against it. A full one
 * isn't offered at all, so at an entry of this server too what a start replaces isn't in its way: the film would have to leave its card for a slower machine.
 */
function takingNow(among: ResolvedTarget[], deps: ChainDeps, whyNot: string[] = []): ResolvedTarget[] {
  const load = { ...deps.load, entry: deps.load.goingOn ?? deps.load.entry };
  return among.filter((e) => {
    if (deps.wroteHeader?.(e)) return true;
    const why = deps.notNow?.(e);
    if (why) whyNot.push(`${e.label}: ${why}`);
    return !why && hasRoom(e, load);
  });
}

/**
 * Who could convert a film, where the rule decides: what stands for choice, and this server's processor where that is the last resort. `among`:
 * without those that the film avoids for one reason or another (ChainDeps.avoided), or with all of them (undefined). Whether they take films just
 * now is for takingNow to say.
 */
function ableByRule(t: Transcoding, r: SelectionRequest, deps: ChainDeps) {
  const software = lastResort(t);
  const able = (o: Pick<ChainDeps, 'avoided' | 'without'>, withConditions: boolean, why: string[] = []) => {
    const d = { ...deps, workerPaused: undefined, notNow: undefined, ...o };
    return [...matchingEntries(t, r, d, why, withConditions), ...(software && !leftOut(software, d) ? [software] : [])];
  };
  // Conditions are left aside when nobody is left with them, as in a list. (With CPU fallback on this server's processor always is.)
  const withConditions = able({ avoided: undefined, without: undefined }, true).length > 0;
  return { software, among: (avoided: ChainDeps['avoided'], why?: string[]) => able({ avoided, without: deps.without }, withConditions, why) };
}

/** Who could take a film now that is playing elsewhere, where the rule decides: without any that it avoids. */
export const takersByRule = (t: Transcoding, r: SelectionRequest, deps: ChainDeps): ResolvedTarget[] => takingNow(ableByRule(t, r, deps).among(deps.avoided), deps);

/**
 * The same as buildChain where the rule decides (ChainDeps.byRule). It chooses among those that have room and take films now, without what the film
 * avoids. When nobody of them does it well enough it is asked once more, with those that were only too slow for the film, and when it finds nobody
 * at all, with those where the film has failed too. Never among those that are set aside. The entry that wrote the header which
 * the player has takes the film whatever speaks against it, and is in the chain also when the rule gives the film to others or to nobody.
 * (Not where the film has just failed: that one comes in with everything else that it avoids.) While this server is at its limit the rule gives a
 * new film to none of its devices. They are at the end of the chain all the same, for when the film has to go on elsewhere.
 */
function chainByRule(t: Transcoding, r: SelectionRequest, deps: ChainDeps, byRule: NonNullable<ChainDeps['byRule']>): Chain {
  const skipped: string[] = [];
  const { avoided, tooSlow, wellEnough } = deps;
  const { software, among } = ableByRule(t, r, deps);
  /** Who takes the film, best first; `behind`: this server's devices, when it is at its limit. */
  const ask = (devices: ResolvedTarget[], whyNot?: string[]) => {
    const offered = takingNow(devices, deps, whyNot);
    const order = byRule(offered);
    const takes = [...order, ...offered.filter((e) => deps.wroteHeader?.(e) && !order.includes(e))];
    return { devices, order, takes, behind: offered.filter((e) => noRoomHere(e, deps) && !takes.includes(e)) };
  };
  const all = among(undefined);
  const unavoided = among(avoided, skipped);
  let answer = ask(unavoided, skipped);
  const askAgain = (devices: ResolvedTarget[]) => {
    // (About the same devices the rule would say the same.)
    if (devices.some((e) => !answer.devices.some((x) => x.entryId === e.entryId && x.physicalKey === e.physicalKey))) answer = ask(devices);
  };
  if (tooSlow && !(answer.takes.length && wellEnough?.(answer.takes[0]))) askAgain(among((key) => !!avoided?.(key) && !tooSlow(key)));
  if (!answer.takes.length) askAgain(all);
  const { order, takes, behind } = answer;
  const chain = [...takes, ...behind];
  const above = takes.length ? noRoomHere(takes[0], deps) : deps.room === false;
  return {
    chain: chain.length ? chain : [softwareTarget()], skipped, left: unavoided.filter((e) => e !== software),
    refused: above || (!takes.length && all.length > 0), odd: above ? 'aboveLimit' : !takes.length ? 'nobody' : !order.length ? 'header' : null,
  };
}

/** The entries that can run this transcode (conditions checked unless \`withConditions\` is false), resolved. */
function matchingEntries(t: Transcoding, r: SelectionRequest, deps: ChainDeps, skipped: string[], withConditions: boolean): ResolvedTarget[] {
  const entries: ResolvedTarget[] = [];
  /** The computers whose processor stands in for a card. */
  const standsIn = new Set<string | null>();
  const forIt = (deps.candidates ?? configuredTargets(t)).filter((x) => !withConditions || conditionsMatch(x.conditions, r));
  for (const target of forIt) {
    const rt = deviceOf(target, t, r, deps);
    const why = rt && typeof rt !== 'string' && leftOut(rt, deps);
    if (why) {
      skipped.push(`${rt.label}: ${why}`);
      const processor = standsIn.has(rt.workerId) ? null : processorInPlaceOf(t, target.id, r, deps);
      if (processor && !leftOut(processor, deps) && !whyNothingNew(processor, deps)) {
        standsIn.add(rt.workerId);
        entries.push(processor);
      }
      continue;
    }
    const found = rt && typeof rt !== 'string' ? ableTo(rt, target, r, deps) : rt;
    if (!found) continue;
    if (typeof found === 'string') {
      skipped.push(found);
      continue;
    }
    const nothing = whyNothingNew(found, deps);
    if (nothing) skipped.push(`${found.label}: ${nothing}`);
    else entries.push(found.noH264 || movesOn(found, forIt, t, r, deps) ? found : { ...found, codec: 'h264' });
  }
  return entries;
}

/** The device of an entry, on its computer. A string says why that can't be asked now; null: the entry isn't for this transcode. */
function deviceOf(target: TranscodeTarget, t: Transcoding, r: SelectionRequest, deps: ChainDeps): Omit<ResolvedTarget, 'codec'> | string | null {
  if (!target.workerId) return resolveTarget(target, deps.report, t, deps.platform);
  if (!r.remoteOk) return null; // live input, text-subtitle file, remote URL: only this server can run it
  const name = deps.workerName?.(target.workerId) ?? 'Remote worker';
  if (!deps.workerOnline?.(target.workerId)) return `${name}: offline`;
  const report = deps.workerReport?.(target.workerId) ?? null;
  const rt = resolveTarget(target, report, t, report?.platform ?? deps.platform);
  return { ...rt, label: `${name} · ${rt.label}` };
}

/** What the device of an entry makes of this transcode. A string says why it can't. */
function ableTo(rt: Omit<ResolvedTarget, 'codec'>, target: TranscodeTarget, r: SelectionRequest, deps: ChainDeps): ResolvedTarget | string {
  const codecFor = (wanted: TranscodeVideoCodec) => entryCodec(rt.hw, wanted, (c) => deps.codecWorks(rt, c), target.conditions?.codecs);
  const codec = codecFor(r.codec);
  if (!codec) return `${rt.label}: ${encoderFor(rt.hw, 'h264')} ${deps.codecWorks(rt, 'h264') ? 'is not allowed for this stream' : 'failed the hardware test or is not in this ffmpeg build'}`;
  const cpuDecode = decodeFails(rt.method, r);
  if (cpuDecode && !rt.softwareDecode) return `${rt.label}: can't decode this source`;
  return { ...rt, codec, ...(codecFor('h264') ? {} : { noH264: true }), ...(cpuDecode ? { cpuDecode } : {}) };
}

/**
 * Whether a film that begins at this entry could go on elsewhere without a stop. A worker can be gone at any time, so without that it makes
 * H.264. In HEVC and AV1 a film can when every part brings its own header, or while another computer that is there writes the same one: with the
 * same encoder of the same FFmpeg, on a device that is for this film as well (`forIt`). Whether that one has room, takes films just now or is set
 * aside isn't asked: it changes by the minute.
 *
 * Once a film's form is settled it keeps its codec: its player has been told that, and in H.264 with one header it would move no more freely.
 */
function movesOn({ workerId, hw, codec }: ResolvedTarget, forIt: TranscodeTarget[], t: Transcoding, r: SelectionRequest, deps: ChainDeps): boolean {
  if (!workerId || codec === 'h264' || r.formSettled || takesHeaderPerPart({ codec, segmentType: 'fmp4' }, !!r.headerPerPart)) return true;
  const { ffmpegVersion = () => null, neverHelps } = deps;
  const version = ffmpegVersion(workerId);
  // (Of two that don't say their version nobody knows whether it is the same.)
  return !!version && forIt.some((target) => {
    const id = target.workerId ?? null;
    if (id === workerId || ffmpegVersion(id) !== version) return false;
    const rt = deviceOf(target, t, r, deps);
    const other = rt && typeof rt !== 'string' ? ableTo(rt, target, r, deps) : null;
    return !!other && typeof other !== 'string' && other.codec === codec && encoderFor(other.hw, codec) === encoderFor(hw, codec) && !(id && neverHelps?.(id));
  });
}

/**
 * Whether the films of an entry go to a graphics card of the list, if this entry's own card is set aside or it is a processor: to one that
 * isn't set aside, passed its test and is on a computer that is there, not paused, and may help. It has to be there for all of them (each of
 * its conditions is one of this entry's too), and for a processor's it has to come first in the list. How many films it has just now doesn't
 * matter.
 */
export function cardTakesFilmsOf(t: Transcoding, entryId: string, deps: ChainDeps): boolean {
  const all = configuredTargets(t);
  const at = all.findIndex((x) => x.id === entryId);
  // (Every film can be had in H.264, so a condition about codecs leaves none out: a card that must not make H.264 isn't among these.)
  const any: SelectionRequest = { operation: 'playback', codec: 'h264', hdr: false, sourceHeight: null, burnIn: false, remoteOk: true };
  const cards = new Set(matchingEntries(t, any, deps, [], false).filter((e) => e.hw !== 'none').map((e) => e.entryId));
  const own: Record<string, unknown> = { ...all[at]?.conditions };
  return all.some((x, i) => cards.has(x.id) && (all[at]?.hwAccel !== 'none' || i < at)
    && Object.entries(x.conditions ?? {}).every(([what, value]) => what === 'codecs' || isDeepStrictEqual(value, own[what])));
}

/**
 * Whether a computer's processor stands in for its cards that are set aside (null: this server's): in Advanced mode, unless the
 * admin has said where processors work, with CPU fallback off or with an entry for this one.
 */
export function processorStandsIn(t: Transcoding, workerId: string | null): boolean {
  return t.mode === 'advanced' && t.softwareFallback !== false && !configuredTargets(t).some((x) => x.hwAccel === 'none' && (x.workerId ?? null) === workerId);
}

/** Whether a processor gets films from an entry, its own or that of a card for which it stands in: it makes H.264 alone, so not when the entry leaves that out. */
export const processorGetsFilms = (x: Pick<TranscodeTarget, 'conditions'>): boolean => entryCodec('none', 'h264', () => true, x.conditions?.codecs) !== null;

/** The processor that stands in for an entry's card, with that entry's limit and conditions. null: it may not, or can't do this one. */
export function processorInPlaceOf(t: Transcoding, entryId: string, r: SelectionRequest, deps: ChainDeps): ResolvedTarget | null {
  const card = configuredTargets(t).find((x) => x.id === entryId);
  if (!card || !processorStandsIn(t, card.workerId ?? null) || !conditionsMatch(card.conditions, r)) return null;
  // (Its name and its encoder's settings are the card's.)
  const target: TranscodeTarget = { ...card, hwAccel: 'none', deviceKey: undefined, name: undefined, encoderProfile: undefined };
  const rt = deviceOf(target, t, r, deps);
  const found = rt && typeof rt !== 'string' ? ableTo(rt, target, r, deps) : null;
  return !found || typeof found === 'string' ? null : { ...found, standsIn: true };
}
