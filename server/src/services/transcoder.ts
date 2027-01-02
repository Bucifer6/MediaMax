import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn, spawnSync, type ChildProcess, type SpawnOptions } from 'node:child_process';
import type { Writable } from 'node:stream';
import type { ConverterWord, EncoderProfile, HwAccel, HwDetectReport, HwMethodResult, QsvWindowsApi, ServerSettings, ToneMapAlgorithm, ToneMapPath, TranscodeOperation, TranscodeVideoCodec, VideoRangeInfo } from '@mediamax/shared';
import {
  GPU_OVERLAY_FILTER, HW_LABELS, TONEMAP_FILTERS, buildVideoPipeline, codecBitrate, overlayFrameSize, textSubtitleCanvas, encoderArgs, encoderFor, isHwToneMap, isInterlacedFieldOrder, keyframeArgs, makesFieldRate, needsFmp4, noFreePlace, outputHeight, presetWith, profileSetsPreset, rateArgs, toneMapAlgorithmFor, toneMapCandidates,
  type DeinterlaceMode, type FfmpegFeatures, type VideoPipeline,
} from './hwaccel.js';
import { doviMuxArgs, type DoviRemux } from './dovi.js';
import { config } from '../config.js';
import { getSettings, onTranscodingChange, transcodingChanges, transcodingUnchanged } from './settings.js';
import { logger } from '../util/log.js';
import { httpReconnectArgs, sleep, REMOTE_PROTOCOLS } from '../util/misc.js';
import { HttpError, retryLater } from '../util/errors.js';
import { NO_ROOM, freeSpace } from '../util/freeSpace.js';
import { lookAt } from '../util/onDisk.js';
import { redactUrl } from '../util/redact.js';
import { askTool } from '../util/tool.js';
import { audioArgs, audioNeedsFmp4, planDetail, type AudioPlan } from './audio.js';
import { avoid, avoidedIn, cardsOf, clearSuspects, deviceAside, isSuspected, keepAvoiding, onlyTooSlowIn, placeMade, reportArrived, suspect } from './cardsAside.js';
import { freesPlace, roomHere } from './conversionLimit.js';
import { figureLimits, filmShows, filmSpeed, type FilmWork } from './deviceSpeed.js';
import { SOFTWARE_ENTRY, atWorkOn, buildChain, cardTakesFilmsOf, configuredTargets, conversionsOn, isFull, jobLoad, makersOf, methodFor, modelOf, placesAtStart, processorInPlaceOf, resolveTarget, softwareTarget, takersByRule, whyNothingNew, type Chain, type ChainDeps, type Leaving, type LoadView, type ResolvedTarget, type SelectionRequest } from './gpuSelect.js';
import { betterElsewhere, candidates, comesLast, fasterByRule, fasterInList, figureAt, filmUsesRule, inPlaceOf, inRuleOrder, mayHelp, notNow, noteChoice, toSpareAt, whyThere, type FilmFacts } from './placing.js';
import { atLeast, kindOf, shareLimits, type Kind, type Place } from './share.js';
import { LAST_WORDS } from './workers/protocol.js';
import { helperNow, onHelperChange, useOf } from './workers/helpers.js';
import { releaseRuns, startRemoteJob, uploadGrace, workerFfmpegVersion, workerGuest, workerName, workerOnline, workerPaired, workerPauses, workerReport, type FilmUploads } from './workers/registry.js';
import { goneLimits, whatNow, type Gone } from './filmAway.js';
import { formOf, judgeHeader, takesHeaderPerPart, type FilmForm, type HeaderMemory } from './filmForm.js';
import { RetryRule, firstFinished, firstMissing, leadOf, listedParts, listedWhole, nextRun, partLimits, shortLastPart, stuckAfterMs, wantedPart, type PartLimits, type RunView } from './filmRuns.js';
import { DelayMeter, FASTER_PRESET, PLENTY_FOR_SIZE, PLENTY_S, SURE_FILM_S, cleanSize, converterWord, fits, isAsFast, leaving, nextStep, pictureSize, plentyForSetting, smallerHeight, speedMemory, stepBack, tooMuch, wasTooMuch, type Beginning, type KeepUpView, type Level, type WorkKind } from './keepUp.js';
import { PartStore } from './partStore.js';
import { conversionTest, converterStart, pauseWay, pausing, usableWay, type HoldReason, type PauseControl } from './pauseControl.js';
import { orFine, readingOrGone, testFilmReading, type FileReading } from './readTest.js';
import { joinRoom, littleInHand, lookAtRoom, roomTried, runningShort, wakeRoom, type FilmFor, type Gives, type RoomView } from './room.js';
import { convertedLabel } from './sessionDetails.js';
import { conversionBegins } from './speedTest.js';

const log = logger('transcoder');

/* ------------------------- capability probing ----------------------- */

let filterCache: Set<string> | null = null;
let encoderCache: Set<string> | null = null;

type CapsKind = '-filters' | '-encoders' | '-pix_fmts';
function parseCaps(out: string): Set<string> {
  const set = new Set<string>();
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^[A-Z.|]{2,8}\s+(\S+)/);
    if (m) set.add(m[1]);
  }
  return set;
}
function listCaps(kind: CapsKind): Set<string> {
  try {
    return parseCaps(spawnSync(config.ffmpeg, ['-hide_banner', kind], { encoding: 'utf8', timeout: 10000 }).stdout ?? '');
  } catch {
    return new Set();
  }
}
/**
 * The same while everything else goes on: hardware detection asks each time it runs, also while films play. `whole`: ffmpeg
 * has said it all. Else it has failed or wasn't done in time, and what isn't in the list may be there all the same. `started`: it
 * is there at all.
 */
export async function ffmpegCaps(kind: CapsKind): Promise<{ list: Set<string>; whole: boolean; started: boolean }> {
  const { status, stdout, failed } = await askTool(config.ffmpeg, ['-hide_banner', kind], 10000);
  const [list, whole] = [parseCaps(stdout), status === 0];
  // (Only a whole list is remembered: one failure would take tone mapping from every film until the next start.)
  if (kind === '-filters' && whole) filterCache ??= list;
  return { list, whole, started: failed === null };
}
export const hasFilter = (f: string) => (filterCache ??= listCaps('-filters')).has(f);
export const hasEncoder = (e: string) => (encoderCache ??= listCaps('-encoders')).has(e);

/** Whether `ffmpeg -h filter=tonemap_opencl` lists tonemap=bt2390 (jellyfin-ffmpeg; stock FFmpeg 5.1 … 7.x does not). */
export const parseOpenclBt2390 = (help: string | null | undefined) => !!help && /^\s*bt2390\b/m.test(help);

/** Whether `ffmpeg -h filter=subtitles` lists the `alpha` option (FFmpeg 5.0+). */
const parseSubtitlesAlpha = (help: string | null | undefined) => !!help && /^\s*alpha\s/m.test(help);

let featureCache: { openclBt2390: boolean; subtitlesAlpha: boolean } | null = null;
/** Build-dependent filter options (observed from this ffmpeg build, never assumed from its name). Cached per process. */
export function ffmpegFeatures(): Required<FfmpegFeatures> {
  if (!featureCache) {
    const help = (filter: string) => {
      if (!hasFilter(filter)) return '';
      try {
        return `${spawnSync(config.ffmpeg, ['-hide_banner', '-h', `filter=${filter}`], { encoding: 'utf8', timeout: 10000 }).stdout ?? ''}`;
      } catch {
        return '';
      }
    };
    featureCache = { openclBt2390: parseOpenclBt2390(help('tonemap_opencl')), subtitlesAlpha: parseSubtitlesAlpha(help('subtitles')) };
  }
  return { ...featureCache, hasFilter };
}
/**
 * Lets ffmpegFeatures() answer from memory: asks the same while everything else goes on. Hardware detection is often the
 * first to need it. The list of filters is asked for again when detection's own look at it failed. What ffmpeg hasn't said counts
 * as a no in the answer; it is only remembered as one if `anyway` says so. `known`: ffmpegFeatures() does answer from memory now.
 */
export async function askFeatures(anyway: () => boolean): Promise<{ openclBt2390: boolean; subtitlesAlpha: boolean; known: boolean }> {
  if (featureCache) return { ...featureCache, known: true };
  const { list: filters, whole } = filterCache ? { list: filterCache, whole: true } : await ffmpegCaps('-filters');
  let said = whole;
  const help = async (filter: string) => {
    if (!filters.has(filter)) return '';
    const { status, stdout } = await askTool(config.ffmpeg, ['-hide_banner', '-h', `filter=${filter}`], 10000);
    said &&= status === 0;
    return stdout;
  };
  const features = { openclBt2390: parseOpenclBt2390(await help('tonemap_opencl')), subtitlesAlpha: parseSubtitlesAlpha(await help('subtitles')) };
  if (said || anyway()) {
    filterCache ??= filters;
    featureCache ??= features;
  }
  return { ...(featureCache ?? features), known: !!featureCache };
}

let dropCache: boolean | undefined;
/** Whether `-bsf:a noise=drop=…` can leave packets out (newer ffmpeg builds only; observed, never assumed). Cached per process. */
function canDropPackets(): boolean {
  if (dropCache === undefined) {
    try {
      dropCache = /^\s*-drop\s/m.test(`${spawnSync(config.ffmpeg, ['-hide_banner', '-h', 'bsf=noise'], { encoding: 'utf8', timeout: 10000 }).stdout ?? ''}`);
    } catch {
      dropCache = false;
    }
  }
  return dropCache;
}

let versionCache: string | null | undefined;
/** First line of `ffmpeg -version` (null when ffmpeg is missing); part of the detect cache key. */
export function ffmpegVersionString(): string | null {
  if (versionCache === undefined) {
    try {
      const r = spawnSync(config.ffmpeg, ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 5000 });
      versionCache = r.status === 0 ? (r.stdout ?? '').split('\n')[0].trim() || null : null;
    } catch {
      versionCache = null;
    }
  }
  return versionCache;
}

export function ffmpegAvailable(): boolean {
  try {
    return spawnSync(config.ffmpeg, ['-version'], { timeout: 5000 }).status === 0;
  } catch {
    return false;
  }
}

/* ------------------------------ options ----------------------------- */

/**
 * Where a film has got stuck, by device (ResolvedTarget.physicalKey). In Auto there is one for all qualities of the film: a player that
 * gets nothing goes on to the next quality, long before one of them alone could show that its device hangs. `quietMs`: for how long the
 * device has brought nothing in the qualities that the player has left since (that of the run at work is FilmState.quietMs). `restarted`:
 * a run that got stuck there was started again. Both are over when the device finishes a part.
 */
export type StuckMemory = Map<string, { quietMs: number; restarted: boolean }>;

/**
 * What a film knows about the machines that it has been on, for where it goes on by what everybody has to spare (TranscodeJob.askAnew and
 * betterPlace). In Auto there is one for all its qualities, too.
 */
export interface MachineMemory {
  /** The devices on which it has failed since it last finished a part anywhere: by ResolvedTarget.physicalKey, or all of a computer (cardsOf). */
  readonly failedOn: Set<string>;
  /** The best kind of machine that it has had to leave, until it is at one of that kind again. null: none. */
  leftKind: Kind | null;
  /** Another computer has converted it, one that may help. */
  helped: boolean;
}
/** Whether a device is this one, or one of this computer (cardsOf). */
const isAt = (key: string, at: string) => (at.endsWith(':') ? key.startsWith(at) : key === at);
const hasFailedOn = ({ failedOn }: MachineMemory, key: string) => [...failedOn].some((at) => isAt(key, at));
/** Whether the computer of an entry is there. This server always is. */
const isReachable = ({ workerId }: ResolvedTarget) => !workerId || workerOnline(workerId);
const kindAt = ({ hw, workerId }: ResolvedTarget) => kindOf({ card: hw !== 'none', workerId });
/** The same entry, as it was looked up at two times. (The processor that stands in for a card has the id of the card's.) */
const sameEntry = (a: ResolvedTarget, b: ResolvedTarget) => a.entryId === b.entryId && a.physicalKey === b.physicalKey;

export interface TranscodeOptions {
  input: string;
  /** Extra input options (e.g. user agent for remote URLs). */
  inputArgs?: string[];
  startSec: number;
  durationSec: number | null;
  mode: 'transcode' | 'remux' | 'live';
  /**
   * Live channel (not a catch-up recording, which would start over): when ffmpeg stops or stops producing segments
   * (the provider dropped or stalled the connection), restart it and carry on with the next segment numbers.
   */
  liveResume?: boolean;
  /** What log lines call the job (a live channel's name); its id when omitted. */
  label?: string;
  /** Absolute ffprobe stream index for audio; null = first audio. */
  audioIndex: number | null;
  audioCopy: boolean;
  videoCopy: boolean;
  /** Target video bitrate kbps (H.264-equivalent; HEVC/AV1 are encoded at a fraction of it). */
  bitrate: number;
  maxHeight: number | null;
  sourceHeight: number | null;
  /** Source width (subtitle burn-in scales the subtitle canvas to the frame; GPU burn-in needs it). */
  sourceWidth?: number | null;
  /** The source's bitrate, sound included (null: not known). */
  sourceKbps?: number | null;
  sourceCodec: string | null;
  hdr: boolean;
  /** Burn-in subtitle: absolute stream index (embedded) or external file path. */
  burnSubtitle?: { kind: 'embedded-text' | 'embedded-image' | 'external'; streamIndex?: number; relIndex?: number; file?: string } | null;
  audioChannels?: number;
  hasVideo: boolean;
  /** Preferred output codec (chosen from the client's device profile); H.264 when omitted. */
  videoCodec?: TranscodeVideoCodec;
  /** Settled once per film, before its first part (chooseMachine); missing: the job settles it itself. */
  form?: FilmForm;
  /** The entries to try, best first, as they were chosen for this start (chooseMachine); missing: the job chooses itself. */
  chain?: ResolvedTarget[];
  /** A further quality of a film in Auto: whether this server has room for the film below its limit. The film is playing, so it is never refused. */
  room?: boolean;
  /** The same: where the film is. Where that goes by what everybody has to spare, this quality begins there (betterPlace). */
  at?: ResolvedTarget;
  /** Auto: whether one of the film's qualities stays in H.264 (TranscodeJob.staysH264). Then the others go on in that as well. */
  filmStaysH264?: () => boolean;
  /** The one stream header that the film's player has got, where it keeps that for longer than the job lasts: in Auto, one for each quality. Missing: the job makes its own. */
  headerMemory?: HeaderMemory;
  /** In Auto: what all qualities of the film know together about where it has got stuck, and about its machines. Missing: the job makes its own. */
  stuckMemory?: StuckMemory;
  machineMemory?: MachineMemory;
  /**
   * HDR → SDR tone-mapping decision from the HDR/client-capability logic (source is PQ/HLG/DV and the client
   * can't display it). When omitted, falls back to `hdr && settings.toneMapHdr`. See shouldToneMap().
   */
  toneMap?: boolean;
  /** Bitstream filter for copied video, e.g. stripping Dolby Vision RPU/EL NAL units (see hdr.ts STRIP_DOVI_BSF). */
  videoBsf?: string | null;
  /** Copied video keeps real Dolby Vision: DV configuration box + sample entry, master playlist with DV codecs (dovi.ts). */
  dolbyVision?: DoviRemux | null;
  /** Audio delivery from the audio decision (audio.ts): codec, channels, downmix and comfort filters, DTS core copy. */
  audioPlan?: AudioPlan | null;
  /**
   * The source's probed video range (media.videoRange): frame rate (GOP length, H.264 level), Dolby Vision profile
   * (profile 5 prefers libplacebo) and, for files scanned since field order was recorded, `fieldOrder` (deinterlacing).
   */
  videoRange?: (VideoRangeInfo & { fieldOrder?: string | null }) | null;
  /** ffprobe field_order of the source (overrides videoRange.fieldOrder): tt/bb/tb/bt = interlaced. */
  fieldOrder?: string | null;
  /** Source frame rate (overrides videoRange.frameRate). */
  frameRate?: number | null;
  /** Who and what the transcode is for: Advanced-mode entry conditions (operation defaults from `mode`). */
  selection?: { operation?: TranscodeOperation; userId?: string | null; libraryId?: string | null } | null;
  /**
   * The transcoding settings of a film's conversion, as they were when it began, for every run and every quality of it:
   * its playlist promises part n at n × part length, and its picture must not change where one run follows another.
   * Which device a run uses is not decided by them. Omitted: the settings of the moment.
   */
  settings?: ServerSettings['transcoding'];
  /** transcodingChanges() when `settings` were read, which can be long before this conversion begins: a further quality of a film in Auto. */
  settingsSince?: number;
  /** Whose film it is, for making room (room.ts). Omitted: the conversion takes no part in that. */
  film?: FilmFor;
  /** Part length and speed setting, instead of the ones in the settings. */
  segmentSeconds?: number;
  preset?: string;
  /** A film that begins with the faster setting: this server couldn't keep up without it (TranscodeJob.faster), or the computer with this name. */
  faster?: boolean;
  tooSlowAt?: string;
  /** A film that begins with a smaller picture than it would have had, for the same reason. */
  smaller?: Beginning;
  /** One of several qualities of a film: its player chooses the size of the picture itself. */
  adaptive?: boolean;
}

/** A film job (TranscodeJob.film): re-encodes a film of known length, one run of the converter after another. */
export const isFilm = (o: Pick<TranscodeOptions, 'mode' | 'durationSec'>) => o.mode === 'transcode' && !!o.durationSec;

export interface TranscodeInfo {
  videoCodec: string;
  audioCodec: string;
  bitrate: number | null;
  hwAccel: string;
  /** Set when the hardware transcode failed and the job fell back. */
  hwFallback?: string | null;
  toneMap?: string | null;
  /** Tone-mapping curve in use (null: none, or the driver's own curve). */
  toneMapAlgorithm?: string | null;
  /** The transcoding entry running it (Advanced mode), e.g. "RTX 3060". */
  target?: string | null;
  /** The computer that converts, by its name; absent: this server. */
  computer?: string;
  /** Where burned-in subtitles are drawn (only with burn-in). */
  subtitleOverlay?: 'gpu' | 'cpu' | null;
  /** RFC 6381 audio codec of the output (HLS CODECS), when known. */
  audioCodecString?: string | null;
  /** Audio output and why, for the dashboard (see audio.ts planDetail). */
  audioDetail?: string | null;
  /** Output frame height when encoding video. */
  height?: number | null;
  /** What else the dashboard should say about a film's conversion now (filmNotes). */
  notes?: string[];
}

export type SegmentType = 'mpegts' | 'fmp4';

/** Per-run choices the job makes (and changes when it falls back). */
export interface BuildContext {
  hw: HwAccel;
  platform?: string;
  codec?: TranscodeVideoCodec;
  /** 'auto' picks the best working path; a value forces it; null disables tone-mapping. */
  toneMap?: ToneMapPath | null | 'auto';
  /** Tone-mapping curve; default: the curve set for the source's HDR format (toneMapAlgorithmFor). */
  toneMapAlgorithm?: ToneMapAlgorithm;
  segmentType?: SegmentType;
  /** false: decode on the CPU even with a hardware encoder (fallback after a hardware decode failure). */
  decode?: boolean;
  /** false: burn subtitles in on CPU frames even when the GPU overlay works (fallback after it failed). */
  gpuOverlay?: boolean;
  /**
   * The device to run on (a transcoding entry); default: the Basic-mode device settings. `caps`: the ffmpeg build that
   * will run the command when it is not this server's (a remote worker's, from its detect report).
   */
  device?: {
    vaapiDevice: string; gpuIndex: number; qsvApi?: QsvWindowsApi; method?: HwMethodResult | null; encoderProfile?: EncoderProfile;
    caps?: { hasFilter: (f: string) => boolean; features: Required<Omit<FfmpegFeatures, 'hasFilter'>> };
  };
  /** The finished part this run ends before (default: it goes on to the end of the film). */
  stopBefore?: number | null;
  /** Speed setting of this run, instead of the film's. */
  preset?: string;
  /** No picture taller than this in this run. */
  heightLimit?: number | null;
  /** Makes this run's own names for ff.m3u8 and init.mp4: the run it takes over from may still be writing its own. */
  run?: number;
}

/**
 * What a run's list of parts and its stream header (the fMP4 init segment) are called here. A worker sends both under the same
 * names every time (`remote`): the header is kept under the run's number, because its parts need it for as long as they are here.
 */
const runFiles = (run?: number, remote = false) => ({ list: run === undefined || remote ? 'ff.m3u8' : `ff${run}.m3u8`, init: run === undefined ? 'init.mp4' : `init${run}.mp4` });
/** Sound alone (see buildArgs): how much longer than its parts a run goes on, a few frames of sound at any rate. */
const SOUND_GOES_ON = 0.5;
/** The same with an ffmpeg that can't leave packets out: how much sooner it ends, more than a frame at the lowest rate (7350 Hz). */
const SOUND_ENDS_EARLY = 0.15;

/**
 * A file name as a filter option value inside a filtergraph (e.g. `subtitles=<this>`). ffmpeg unescapes twice: first
 * the filtergraph (\ ' [ ] , ;), then the option value (\ ' :), so both levels are escaped, in that order reversed. A = is
 * escaped with the value: without it "a=b.srt" reads as an option called "a".
 * Quoting with '…' is not enough: a ' in a (downloaded) file name would end the quote. Windows paths use / instead of \.
 */
export function escapeFilterPath(p: string, win = process.platform === 'win32'): string {
  const value = (win ? p.replace(/\\/g, '/') : p).replace(/[\\':=]/g, '\\$&');
  return value.replace(/[\\'[\],;]/g, '\\$&');
}
const normCodec = (c: string | null) => (c ?? '').toLowerCase().replace('h265', 'hevc').replace('avc', 'h264');

export function targetHeight(bitrate: number, sourceHeight: number | null, maxHeight: number | null): number | null {
  const ladder: [number, number][] = [[20000, 2160], [10000, 1440], [6000, 1080], [3000, 720], [1500, 540], [800, 480], [0, 360]];
  const byBitrate = ladder.find(([b]) => bitrate >= b)![1];
  const h = Math.min(byBitrate, maxHeight ?? Infinity, sourceHeight ?? Infinity);
  return Number.isFinite(h) ? h : null;
}

/* ----------------------- detection results cache ---------------------- */

/**
 * The last hardware detect report, persisted as JSON in <cacheDir>/hwdetect/report.json so a restart does not assume
 * every encoder works. It is valid for the hwAccel/device settings and the exact ffmpeg build (`ffmpeg -version`) it
 * ran with; when those change, or no report exists, detection re-runs in the background (never in tests or without ffmpeg).
 */
const reportFile = () => path.join(config.cacheDir, 'hwdetect', 'report.json');
let detectReport: HwDetectReport | null = null;
let detectKey: string | null = null;
let reportLoaded = false;
let autoDetectFor: string | null = null;

export function detectCacheKey(): string {
  const s = getSettings().transcoding;
  // Not keyed on hwAccel: detection tests every method whichever one is selected, so switching between them must not
  // throw the report away and re-run a minute of test transcodes. `v` changes when detection itself learns something new
  // (v2: Windows QSV falls back to DXVA2; v3: GPU subtitle-overlay test and PCI device keys; v4: the QSV overlay shares one
  // QSV device, and Windows decode tests download 10-bit frames as p010le; v5: NVIDIA's own card numbers on Windows), so
  // reports made by an older version are re-run once after an upgrade.
  return JSON.stringify({ v: 5, vaapiDevice: s.vaapiDevice, gpuIndex: s.gpuIndex ?? 0, ffmpeg: ffmpegVersionString() });
}

/** Background detection is skipped under `node --test`, with KINORA_NO_HWDETECT=1 (MEDIAMAX_ alias), and without ffmpeg. */
export const autoDetectEnabled = () => !process.env.NODE_TEST_CONTEXT && process.env.MEDIAMAX_NO_HWDETECT !== '1' && ffmpegVersionString() != null;

function scheduleDetection(key: string, why: string) {
  if (autoDetectFor === key || !autoDetectEnabled()) return;
  autoDetectFor = key;
  log.info(`Hardware detection will run in the background (${why})`);
  setTimeout(() => {
    import('./hwdetect.js').then((m) => m.detectHardware(undefined, { asked: false })).catch((e) => log.warn(`Background hardware detection failed: ${(e as Error).message}`));
  }, 5000).unref();
}

/** (Re)read the persisted report from disk (startup; exported for tests). */
export function loadDetectReport() {
  reportLoaded = true;
  detectReport = null;
  detectKey = null;
  try {
    const j = JSON.parse(fs.readFileSync(reportFile(), 'utf8')) as { key?: string; report?: HwDetectReport };
    if (j?.report?.methods && typeof j.key === 'string') {
      detectReport = j.report;
      detectKey = j.key;
    }
  } catch { /* no cache yet */ }
}

/**
 * The detect report for the current settings and ffmpeg build (loads the persisted one on first use), else null.
 * Without a valid one, detection is started in the background unless `schedule` is false.
 */
export function getDetectReport(schedule = true): HwDetectReport | null {
  if (!reportLoaded) loadDetectReport();
  const key = detectCacheKey();
  if (detectReport && detectKey !== key) {
    log.info('Cached hardware detect report is stale (transcoding device settings or ffmpeg build changed)');
    detectReport = null;
    detectKey = null;
  }
  if (!detectReport && schedule) scheduleDetection(key, 'no valid cached report');
  return detectReport;
}

/** `forget`: the keys of the devices whose speeds are no longer true. Left out: all of them, those of workers too. */
export function setDetectReport(r: HwDetectReport | null, forget?: string[]) {
  // Another card or driver may be in here: what films have found out says nothing any more.
  if (!forget) forgetSpeeds('there was a new hardware test');
  for (const deviceKey of forget ?? []) forgetSpeeds('there was a new hardware test', deviceKey);
  reportLoaded = true;
  detectReport = r;
  detectKey = r ? detectCacheKey() : null;
  try {
    if (r) {
      fs.mkdirSync(path.dirname(reportFile()), { recursive: true });
      fs.writeFileSync(reportFile() + '.tmp', JSON.stringify({ key: detectKey, report: r }));
      fs.renameSync(reportFile() + '.tmp', reportFile());
    } else fs.rmSync(reportFile(), { force: true });
  } catch (e) {
    log.warn(`Could not save the hardware detect report: ${(e as Error).message}`);
  }
  if (r) reportArrived(null, r);
}

/** Load the persisted report and, when none is valid, start detection in the background. Call once at startup. */
export function initDetectReport() {
  getDetectReport();
}

/** The detect step saw libplacebo (Vulkan) tone-mapping work with any method. */
export function placeboConfirmed(): boolean {
  return !!getDetectReport()?.methods.some((m) => m.toneMapping.tried.some((t) => t.path === 'libplacebo' && t.works));
}

/** The detect result for the configured accelerator/device, if detection has run (or a valid report was cached). */
function detectedMethod(hw: HwAccel): HwMethodResult | null {
  const report = getDetectReport();
  return hw === 'none' ? null : methodFor({ hwAccel: hw }, report, getSettings().transcoding);
}

/** Whether an encoder can be used: in this ffmpeg build, and not failed in the detect step. */
export function encoderWorks(hw: HwAccel, codec: TranscodeVideoCodec): boolean {
  return encoderWorksOn(hw, codec, detectedMethod(hw));
}

/** encoderWorks for a given device's detect result (null: not detected, so only the build is checked). */
export function encoderWorksOn(hw: HwAccel, codec: TranscodeVideoCodec, m: HwMethodResult | null): boolean {
  const enc = encoderFor(hw, codec);
  if (!enc || !hasEncoder(enc)) return false;
  return m ? m.encode[codec].works : true;
}

/** The detect step found this VA-API / QSV encoder only works with -low_power 1 (VDEnc-only GPUs). */
function encoderLowPower(hw: HwAccel, codec: TranscodeVideoCodec, m: HwMethodResult | null | undefined = undefined): boolean {
  if (hw !== 'vaapi' && hw !== 'qsv') return false;
  return !!((m === undefined ? detectedMethod(hw) : m)?.encode[codec] as { lowPower?: boolean } | undefined)?.lowPower;
}

/**
 * Best tone-mapping path for an accelerator: detect results first, then whatever filters the build has.
 * `preferPlacebo` (Dolby Vision profile 5: only libplacebo applies the RPU reshaping) puts libplacebo first when the
 * detect step saw it work; otherwise the order is unchanged. `onHardware`: the admin's setting for it.
 */
export function pickToneMap(hw: HwAccel, platform: string, gpuPathsPossible: boolean, preferPlacebo = false, method: HwMethodResult | null | undefined = undefined, has: (f: string) => boolean = hasFilter, onHardware = getSettings().transcoding.hardwareToneMapping): ToneMapPath | null {
  const m = method !== undefined && hw !== 'none' ? method : hw === 'none' ? getDetectReport()?.methods.find((x) => x.hwAccel === 'none') ?? null : detectedMethod(hw);
  let cands = toneMapCandidates(hw, platform, onHardware && gpuPathsPossible);
  if (m) {
    const failed = new Set(m.toneMapping.tried.filter((t) => !t.works && !t.skipped).map((t) => t.path));
    cands = cands.filter((c) => !failed.has(c));
    if (m.toneMapping.path && cands.includes(m.toneMapping.path)) cands = [m.toneMapping.path, ...cands.filter((c) => c !== m.toneMapping.path)];
  }
  if (preferPlacebo && cands.includes('libplacebo')) cands = ['libplacebo', ...cands.filter((c) => c !== 'libplacebo')];
  // libplacebo needs a working Vulkan device: only use it once the detect step has seen it work.
  const confirmed = (c: ToneMapPath) => c !== 'libplacebo' || !!m?.toneMapping.tried.some((t) => t.path === 'libplacebo' && t.works);
  return cands.find((c) => TONEMAP_FILTERS[c].every(has) && confirmed(c)) ?? null;
}

/* ------------------------------- args -------------------------------- */

/**
 * Live segment length: 2 s (the setting when shorter), for encoded and copied channels and radio alike. One length from
 * the first segment on keeps the playlist's target duration fixed (RFC 8216 6.2.1; AVPlayer stalls when it changes),
 * and short segments let a cold channel start after two of them with some media in hand.
 */
const liveSegmentSeconds = (segmentSeconds: number) => Math.min(2, segmentSeconds);
/** Segments the job's live playlist lists at least (about 32 s), across reconnects too. */
const LIVE_LIST_SIZE = 16;
/** A segment taken off the job's live playlist stays on disk this many segments longer (RFC 8216 6.2.2: a playlist's length). */
const LIVE_KEEP_DELISTED = LIVE_LIST_SIZE + 1;
/**
 * The most segments the job's live playlist lists, even when 3 target durations would need more (a single long copied
 * segment pins a large one). ffmpeg lists this many itself (-hls_list_size), so the job never lists a segment ffmpeg
 * has taken off its own list: ffmpeg deletes those not only by count but also once the ones taken off after them cover
 * its list's duration, and when one long segment left its list that deleted nearly all of them at once.
 */
const LIVE_LIST_MAX = LIVE_LIST_SIZE + Math.floor(LIVE_KEEP_DELISTED / 2);
/**
 * Segments ffmpeg keeps on disk past its own list (-hls_delete_threshold): one the job's usual LIVE_LIST_SIZE playlist
 * drops is in ffmpeg's list for LIVE_LIST_MAX - LIVE_LIST_SIZE more, then these, LIVE_KEEP_DELISTED in all; the files
 * on disk stay at LIVE_LIST_SIZE + LIVE_KEEP_DELISTED.
 */
const LIVE_FFMPEG_KEEP = LIVE_KEEP_DELISTED - (LIVE_LIST_MAX - LIVE_LIST_SIZE);
/**
 * How far behind the end of the live playlist players start (EXT-X-START), at least 3 target durations (RFC 8216
 * 4.3.5.2). Players start 3 target durations back by default, only 6 s with 2-s segments, and a segment late by that
 * much stalls them (L29); 12 s is where viewers joining a running channel started with the 4-s segments of 1.0.24.
 */
const LIVE_START_BEHIND_SECONDS = 12;

/** Audio formats other than AAC/MP3 (E-AC-3, AC-3, DTS, TrueHD, FLAC …) go in fMP4 segments, which every HLS player demuxes. */
function planWantsFmp4(o: Pick<TranscodeOptions, 'audioPlan' | 'audioCopy' | 'hasVideo'>): boolean {
  if (!o.audioPlan || !o.hasVideo) return false;
  return audioNeedsFmp4(o.audioCopy && o.audioPlan.codec !== 'copy' ? { ...o.audioPlan, codec: 'copy' } : o.audioPlan, o.audioCopy);
}

/**
 * Whether this transcode tone-maps HDR to SDR. The explicit `opts.toneMap` decision (HDR source + client without
 * HDR support) wins; otherwise any HDR source is tone-mapped when the admin setting is on. Copying video never tone-maps.
 */
export function shouldToneMap(o: Pick<TranscodeOptions, 'hdr' | 'toneMap' | 'videoCopy' | 'hasVideo'>, toneMapHdrSetting = getSettings().transcoding.toneMapHdr): boolean {
  if (!o.hasVideo || o.videoCopy) return false;
  if (o.toneMap !== undefined) return o.toneMap && toneMapHdrSetting;
  return o.hdr && toneMapHdrSetting;
}

/** Leave the packets of sound out that `which` holds for, after the plan's own filter if it has one (see canDropPackets). */
function leaveOutSound(args: string[], which: string) {
  const drop = `noise=drop=${which}`;
  const own = args.indexOf('-bsf:a');
  if (own >= 0) args[own + 1] += `,${drop}`;
  else args.push('-bsf:a', drop);
}

/** The order of the source's fields; null: not known. */
const fieldOrderOf = (o: Pick<TranscodeOptions, 'fieldOrder' | 'videoRange'>): string | null => o.fieldOrder ?? o.videoRange?.fieldOrder ?? null;

export function buildArgs(o: TranscodeOptions, outDir: string, startNumber: number, hwOrCtx: HwAccel | BuildContext): { args: string[]; info: TranscodeInfo; segmentType: SegmentType } {
  const ctx: BuildContext = typeof hwOrCtx === 'string' ? { hw: hwOrCtx } : hwOrCtx;
  const platform = ctx.platform ?? process.platform;
  const s = o.settings ?? getSettings().transcoding;
  const seg = o.mode === 'live' ? liveSegmentSeconds(s.segmentSeconds) : o.segmentSeconds ?? s.segmentSeconds;
  const args: string[] = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
  const encodeVideo = o.hasVideo && !o.videoCopy;
  let hw: HwAccel = encodeVideo ? ctx.hw : 'none';
  let codec: TranscodeVideoCodec = hw === 'none' ? 'h264' : ctx.codec ?? o.videoCodec ?? 'h264';
  if (!encoderFor(hw, codec)) codec = 'h264';
  const segmentType: SegmentType = ctx.segmentType ?? (o.mode !== 'live' && (needsFmp4(o.videoCopy ? normCodec(o.sourceCodec) : encodeVideo ? codec : null) || planWantsFmp4(o)) ? 'fmp4' : 'mpegts');

  // Video pipeline
  const h = targetHeight(o.bitrate, o.sourceHeight, ctx.heightLimit != null ? Math.min(o.maxHeight ?? Infinity, ctx.heightLimit) : o.maxHeight);
  const overlay = o.burnSubtitle?.kind === 'embedded-image' && o.burnSubtitle.streamIndex != null;
  const swFilters: string[] = [];
  let subFilter: string | null = null;
  if (o.burnSubtitle?.kind === 'external' && o.burnSubtitle.file) subFilter = `subtitles=${escapeFilterPath(o.burnSubtitle.file)}`;
  if (o.burnSubtitle?.kind === 'embedded-text' && o.burnSubtitle.relIndex != null) subFilter = `subtitles=${escapeFilterPath(o.input)}:si=${o.burnSubtitle.relIndex}`;
  // Input seeking (-ss before -i) starts frame timestamps at 0, but the subtitles filter times cues in source time:
  // shift the frames to source time around it. These are CPU filters, so they run before any hwupload.
  const seekSec = o.startSec > 0 && o.mode !== 'live' ? o.startSec.toFixed(3) : null;
  if (subFilter) swFilters.push(...(seekSec ? [`setpts=PTS+${seekSec}/TB`, subFilter, `setpts=PTS-${seekSec}/TB`] : [subFilter]));
  let pipeline: VideoPipeline | null = null;
  const fieldOrder = fieldOrderOf(o);
  // Probed interlaced → deinterlace; live inputs with unknown field order → CPU bwdif that only touches interlaced frames.
  const deinterlace: DeinterlaceMode = isInterlacedFieldOrder(fieldOrder) ? 'interlaced' : o.mode === 'live' && !fieldOrder ? 'auto' : null;
  const srcFps = o.frameRate ?? o.videoRange?.frameRate ?? null;
  let gpuSub: { w: number; h: number; text: boolean } | null = null;
  if (encodeVideo) {
    const wantToneMap = shouldToneMap(o, s.toneMapHdr);
    const dev = ctx.device;
    // GPU burn-in: the accelerator's overlay passed the detect step, the frame size is known, and (text) libass can draw
    // on a transparent canvas. The frames then stay on the GPU; otherwise subtitles are drawn on CPU frames (hybrid).
    const method = dev ? dev.method ?? null : detectedMethod(hw);
    const has = dev?.caps?.hasFilter ?? hasFilter;
    const feats = dev?.caps ? { ...dev.caps.features, hasFilter: has } : ffmpegFeatures();
    const ovFilter = GPU_OVERLAY_FILTER[hw];
    const size = overlayFrameSize(o.sourceWidth, o.sourceHeight, h && o.sourceHeight && h < o.sourceHeight ? h : null);
    if ((overlay || subFilter) && ctx.gpuOverlay !== false && ovFilter && has(ovFilter) && method?.overlay?.works && size && (overlay || feats.subtitlesAlpha)) {
      gpuSub = { ...size, text: !overlay };
    }
    const gpuPossible = !!gpuSub || (!overlay && swFilters.length === 0);
    const dv5 = o.videoRange?.dolbyVision?.profile === 5;
    const toneMap = !wantToneMap ? null : ctx.toneMap === undefined || ctx.toneMap === 'auto' ? pickToneMap(hw, platform, gpuPossible, dv5, dev ? dev.method ?? null : undefined, has, s.hardwareToneMapping) : ctx.toneMap;
    const target = dev ? { hw, platform, vaapiDevice: dev.vaapiDevice, gpuIndex: dev.gpuIndex, qsvApi: dev.qsvApi } : { hw, platform, vaapiDevice: s.vaapiDevice, gpuIndex: s.gpuIndex ?? 0, qsvApi: s.qsvApi };
    // Image subtitles are overlaid on the CPU (hybrid pipeline): the hardware decoder still decodes, into system memory.
    const vr = o.videoRange;
    const sourceColor = vr ? { transfer: vr.colorTransfer, primaries: vr.colorPrimaries, matrix: vr.colorSpace } : null;
    const toneMapAlgorithm = ctx.toneMapAlgorithm ?? toneMapAlgorithmFor(o.videoRange, s);
    const common = { target, codec, height: h, sourceHeight: o.sourceHeight, heightIsLimit: o.mode === 'live', sourceColor, toneMap, toneMapAlgorithm, decode: ctx.decode ?? true, deinterlace, features: feats };
    if (gpuSub) {
      pipeline = buildVideoPipeline({ ...common, swFilters: [], gpuOverlay: gpuSub });
      if (!pipeline.overlay) gpuSub = null; // no full pipeline (CPU decoding, CPU deinterlacing …): burn in on CPU frames
    }
    if (!gpuSub) pipeline = buildVideoPipeline({ ...common, swFilters, cpuFrames: overlay });
  }

  if (o.mode === 'live') args.push('-fflags', '+genpts+discardcorrupt', ...httpReconnectArgs(o.input, 5), ...liveReadTimeoutArgs(o.input));
  if (pipeline) args.push(...pipeline.inputArgs);
  args.push(...(o.inputArgs ?? []));
  if (!path.isAbsolute(o.input)) args.push(...REMOTE_PROTOCOLS);
  if (seekSec) args.push('-ss', seekSec);
  args.push('-i', o.input);

  // Stream mapping
  const audioMap = o.audioIndex != null ? `0:${o.audioIndex}` : '0:a:0?';
  if (pipeline?.overlay && gpuSub) {
    // GPU burn-in: the video chain ends on the GPU at the output size; the subtitles join it there.
    const subIn = gpuSub.text
      ? `${textSubtitleCanvas(gpuSub.w, gpuSub.h, Math.min(30, Math.max(1, Math.round(srcFps ?? 24))), subFilter!, seekSec)},${pipeline.overlay.sub.filter((f) => !f.startsWith('scale=')).join(',')}`
      : `[0:${o.burnSubtitle!.streamIndex}]${pipeline.overlay.sub.join(',')}`;
    args.push('-filter_complex', `[0:v:0]${pipeline.filters.join(',')}[mv];${subIn}[sv];[mv][sv]${pipeline.overlay.filter}[v]`, '-map', '[v]');
  } else if (pipeline && overlay) {
    // Deinterlace the video before the (progressive) subtitle bitmap is drawn on it. With the source size known, the
    // subtitle canvas is scaled to the frame (a 1080p PGS track on a 4K film would otherwise fill its top-left quarter).
    const [first, ...rest] = pipeline.filters;
    const pre = first?.startsWith('bwdif=') ? `[0:v:0]${first}[dv];[dv]` : '[0:v:0]';
    const post = pre === '[0:v:0]' ? pipeline.filters : rest;
    const idx = o.burnSubtitle!.streamIndex;
    const scaled = o.sourceWidth && o.sourceHeight ? `[0:${idx}]scale=${o.sourceWidth}:${o.sourceHeight}[sub];` : '';
    args.push('-filter_complex', `${scaled}${pre}${scaled ? '[sub]' : `[0:${idx}]`}overlay=eof_action=pass${post.length ? `,${post.join(',')}` : ''}[v]`, '-map', '[v]');
  }
  else if (o.hasVideo) args.push('-map', '0:v:0');
  args.push('-map', audioMap, '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');

  let videoBitrate: number | null = null;
  if (o.hasVideo) {
    if (o.videoCopy || !pipeline) {
      args.push('-c:v', 'copy');
      if (o.videoBsf) args.push('-bsf:v', o.videoBsf);
      if (o.dolbyVision && o.videoCopy) args.push(...doviMuxArgs(o.dolbyVision.sampleEntry));
      else if (normCodec(o.sourceCodec) === 'hevc') args.push('-tag:v', 'hvc1');
    } else {
      if (!overlay && !gpuSub && pipeline.filters.length) args.push('-vf', pipeline.filters.join(','));
      videoBitrate = codecBitrate(o.bitrate, codec);
      const fps = srcFps ? srcFps * (pipeline.fieldRate ? 2 : 1) : null;
      args.push(...encoderArgs(pipeline.encoder, {
        // (How many threads is a setting for this server's processor. A worker's converter has a build of its own: `caps`.)
        bitrate: videoBitrate, preset: ctx.preset ?? o.preset ?? s.preset, threads: ctx.device?.caps ? 0 : s.threads, live: o.mode === 'live', height: outputHeight(h, o.sourceHeight), fps,
        lowPower: encoderLowPower(hw, codec, ctx.device ? ctx.device.method ?? null : undefined), profile: ctx.device?.encoderProfile,
      }), ...rateArgs(videoBitrate));
      // Time-based keyframes at segment boundaries for VOD and live alike (live used to assume 25 fps with -g seg*25).
      // Live keeps one grid from the start: a run of shorter first segments changed the target duration mid-stream.
      args.push(...keyframeArgs(seg, fps));
    }
  }
  let audioCodec = 'copy';
  if (o.audioCopy) {
    args.push('-c:a', 'copy');
    if (o.audioPlan?.codec === 'copy' && !o.audioPlan.bsf && o.audioPlan.sourceCodec === 'truehd') args.push('-strict', '-2');
  } else if (o.audioPlan && o.hasVideo) {
    args.push(...audioArgs(o.audioPlan));
    audioCodec = o.audioPlan.codec;
  } else {
    audioCodec = 'aac';
    const ch = Math.min(o.audioChannels ?? 2, 6);
    args.push('-c:a', 'aac', '-ac', String(ch > 2 ? 6 : 2), '-b:a', ch > 2 ? '384k' : '192k');
  }
  // Encoded video starts exactly at the seek point, but copied audio would start at the keyframe before it (up to a
  // few seconds earlier): ExoPlayer (Android TV / Fire TV) played the sound ~1-2 s late. Drop the audio before it. In a
  // film the DTS core, which is copied through a filter, too: it would go back that far where a run follows another.
  if (encodeVideo && seekSec && (o.audioCopy || (audioCodec === 'copy' && isFilm(o)))) args.push('-copypriorss:a', '0');
  if (ctx.stopBefore != null) {
    // Ends the run exactly at a finished part: with a picture, parts begin at key frames, and the one that would begin
    // the next part is no longer made. Sound alone is cut into parts at its own frames, and what the encoder still held
    // at the end came out as a sliver under the finished part's name. So it goes on for a moment, and the frames that
    // would begin the next part are left out: the last part is as full as in a run that goes on, however long a frame is.
    const seconds = (ctx.stopBefore - startNumber) * seg;
    const more = o.hasVideo ? 0 : canDropPackets() ? SOUND_GOES_ON : -SOUND_ENDS_EARLY;
    args.push('-t', (seconds + more).toFixed(3));
    // (Parts are cut by the time since the run's first frame. 1 ms less, as the times are rounded before that.)
    if (more > 0) leaveOutSound(args, `gte((pts-startpts)*tb\\,${(seconds - 0.001).toFixed(3)})`);
  }
  if (o.mode === 'transcode' && o.startSec > 0) args.push('-output_ts_offset', o.startSec.toFixed(3));
  if (o.mode !== 'live') args.push('-max_muxing_queue_size', '2048');
  // fMP4 fragments otherwise count time from where this ffmpeg started and keep the real position (the seek point)
  // only in the edit lists, which hls.js and ExoPlayer ignore in fragmented MP4: after a seek the web player put the
  // new segments at the start of the film and jumped back there. frag_discont stamps every fragment with its real
  // time, so all players agree with the playlist.
  const partOptions = segmentType === 'fmp4' && o.mode !== 'live' ? ['movflags=+frag_discont'] : [];
  // A run from the film's beginning is late by the pictures its encoder holds back: their first decoding times would be
  // before 0, so ffmpeg moves everything up, by how much depends on the encoder. One that ends at a finished part would
  // go on that much too long, and picture and sound would jump back there. It keeps its times instead. MPEG-TS has room
  // before 0; fMP4 has none for sound, so the packet an encoder puts before the first sound is left out there.
  if (ctx.stopBefore != null && o.hasVideo && !(o.startSec > 0) && (segmentType === 'mpegts' || canDropPackets())) {
    args.push('-avoid_negative_ts', 'disabled');
    partOptions.push('avoid_negative_ts=disabled');
    if (segmentType === 'fmp4') leaveOutSound(args, 'lt(dts\\,0)');
  }
  if (partOptions.length) args.push('-hls_segment_options', partOptions.join(':'));

  const files = runFiles(ctx.run);
  args.push('-f', 'hls', '-hls_time', String(seg));
  if (segmentType === 'fmp4') args.push('-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', files.init);
  else args.push('-hls_segment_type', 'mpegts');
  args.push('-start_number', String(startNumber), '-hls_segment_filename', path.join(outDir, segmentType === 'fmp4' ? 'seg%d.m4s' : 'seg%d.ts'));
  // A restarted live run (startNumber > 0) begins with a discontinuity: its timestamps start over. Players get the
  // job's own playlist (TranscodeJob.livePlaylist), built from this one. ffmpeg deletes a segment about a playlist's
  // length after the job's playlist drops it (its default was one segment later: a player a little behind got a 404).
  if (o.mode === 'live') {
    args.push('-hls_list_size', String(LIVE_LIST_MAX), '-hls_delete_threshold', String(LIVE_FFMPEG_KEEP),
      '-hls_flags', `delete_segments+independent_segments+omit_endlist${startNumber > 0 ? '+discont_start' : ''}`);
  } else args.push('-hls_list_size', '0', '-hls_playlist_type', 'event', '-hls_flags', 'independent_segments+temp_file');
  args.push(path.join(outDir, files.list));
  if (!pipeline) hw = 'none';
  return {
    args,
    segmentType,
    info: {
      videoCodec: pipeline?.encoder ?? 'copy', audioCodec, bitrate: videoBitrate, hwAccel: hw, toneMap: pipeline?.toneMap ?? null, toneMapAlgorithm: pipeline?.toneMapAlgorithm ?? null, hwFallback: null,
      height: pipeline ? h : null,
      ...(pipeline && (overlay || subFilter) ? { subtitleOverlay: gpuSub ? 'gpu' as const : 'cpu' as const } : {}),
      // Audio decision details (only with an audio plan, so other callers see the same info as before).
      ...(o.audioPlan && o.hasVideo ? {
        audioCodecString: o.audioCopy && o.audioPlan.codec !== 'copy' ? null : o.audioPlan.codecString,
        audioDetail: o.audioCopy ? null : planDetail(o.audioPlan),
      } : {}),
    },
  };
}

/* ----------------------------- entry choice ---------------------------- */

/**
 * Whether a remote worker can run a job: it reads a local media file through this server, and the command names no other
 * local file (an external or text subtitle file to burn in). Live TV and remote-URL inputs stay on this server.
 */
export function remoteEligible(o: Pick<TranscodeOptions, 'input' | 'mode' | 'burnSubtitle' | 'hasVideo' | 'videoCopy'>): boolean {
  return path.isAbsolute(o.input) && o.mode === 'transcode' && o.hasVideo && !o.videoCopy && (!o.burnSubtitle || o.burnSubtitle.kind === 'embedded-image');
}

/**
 * An encoder on a worker: in its ffmpeg build (its report lists the encoders) and seen to work in its detect step. Its CPU
 * is offered without that test as well, only not when it has failed it.
 */
export function workerEncoderWorks(hw: HwAccel, codec: TranscodeVideoCodec, m: HwMethodResult | null, report: HwDetectReport | null): boolean {
  const enc = encoderFor(hw, codec);
  if (!enc || !report?.ffmpeg.encoders.includes(enc)) return false;
  const test = m?.encode[codec];
  if (hw === 'none' && codec === 'h264' && (!test || test.skipped)) return true;
  return !!test?.works;
}

/** The ffmpeg build of a worker, from its detect report (filters it lists, features it recorded). */
function workerCaps(report: HwDetectReport | null): NonNullable<NonNullable<BuildContext['device']>['caps']> {
  const filters = new Set(report?.ffmpeg.filters ?? []);
  const f = (report?.ffmpeg as { features?: { openclBt2390?: boolean; subtitlesAlpha?: boolean } } | undefined)?.features;
  return { hasFilter: (x) => filters.has(x), features: { openclBt2390: !!f?.openclBt2390, subtitlesAlpha: !!f?.subtitlesAlpha } };
}

/** What is known of the devices of all entries now: this server's detect results and load, and the workers'. */
function deviceFacts() {
  const reports = new Map<string, HwDetectReport | null>();
  /** (Read from the database, and asked for once for each entry and codec.) */
  const reportOf = (id: string) => {
    if (!reports.has(id)) reports.set(id, workerReport(id));
    return reports.get(id)!;
  };
  const report = getDetectReport();
  return {
    report,
    workerReport: reportOf, workerOnline, workerName, workerPaused: (id) => !!workerGuest(id)?.paused,
    codecWorks: (rt, c) => (rt.workerId ? workerEncoderWorks(rt.hw, c, rt.method, reportOf(rt.workerId)) : encoderWorksOn(rt.hw, c, rt.method)),
    load: jobLoad.view(), aside: (_key, rt) => deviceAside(rt),
    ffmpegVersion: (id) => (id === null ? ffmpegVersionString() : workerFfmpegVersion(id)), neverHelps: (id) => useOf(id) === 'never',
  } satisfies ChainDeps;
}

/** Whether another graphics card of the list gets the films of this entry now (gpuSelect.ts cardTakesFilmsOf). */
export const anotherCardFor = (entryId: string): boolean => cardTakesFilmsOf(getSettings().transcoding, entryId, deviceFacts());

/** What is asked about a conversion besides what it is. */
interface Asked {
  /** Whose work is over when it begins, besides that of the film's own qualities. */
  leaving?: Leaving;
  /** Only for a start (chooseMachine): who holds the places at the entries. Missing: everybody (gpuSelect.ts placesAtStart). */
  load?: LoadView;
  /** For a start, a further quality in Auto and a film that goes on by the rule: it isn't to be refused. */
  playing?: boolean;
  /** Only for those as well: whether this server has room below its limit. Missing: nobody asks for the limit. */
  room?: boolean;
  /** Gets what every device that takes it has to spare, where the rule chooses. */
  places?: Map<ResolvedTarget, Place>;
  /** Only for a film that is playing, or is prepared: which computer has it now (null: this server). */
  at?: string | null;
  /** Only for one that is playing: whether another computer has converted it (placing.ts filmUsesRule), and at which devices it can't go on (gpuSelect.ts ChainDeps). */
  helped?: boolean;
  without?: (physicalKey: string) => boolean;
}

const filmFacts = (o: TranscodeOptions, { leaving, at, playing, room }: Asked): FilmFacts =>
  ({ opts: o, leaving: { film: o.film, ...leaving }, at, playing, room: room === false ? 'no' : 'yes' });

/** What decides where a film goes besides the settings (placing.ts): by the rule what everybody has to spare, by a list what its workers say and can carry. */
function placingFacts(
  t: ServerSettings['transcoding'], o: TranscodeOptions, rule: boolean, { workerReport: reportOf }: Required<Pick<ChainDeps, 'workerReport'>>, asked: Asked,
): Pick<ChainDeps, 'notNow' | 'candidates' | 'byRule' | 'wellEnough' | 'toSpare' | 'comesLast'> {
  const film = filmFacts(o, asked);
  const facts = { notNow: (e: ResolvedTarget) => notNow(e, film) };
  if (!rule) return { ...facts, toSpare: (e) => toSpareAt(e, film), comesLast };
  const { places = new Map<ResolvedTarget, Place>() } = asked;
  const byRule = (offered: ResolvedTarget[]) => inRuleOrder(offered, film).map(({ entry, place }) => {
    places.set(entry, place);
    return entry;
  });
  return { ...facts, candidates: candidates(t, reportOf), byRule, wellEnough: (e) => (places.get(e)?.step ?? 5) < 5 };
}

/**
 * What a job asks of the entries, and what is known of their devices. Where films go by what everybody has to spare, that is only for films that a
 * worker could convert. Everything else is this server's own then, in the order of the list: nobody would ask whether a helper takes it now.
 * (For the entries' limits what is `leaving` counts all the same, for its place isn't free yet; but not for a worker's own: hasRoom.)
 */
function chainFacts(o: TranscodeOptions, wroteHeader?: (t: ResolvedTarget) => boolean, asked: Asked = {}): [SelectionRequest, ChainDeps] {
  const facts = deviceFacts();
  const t = getSettings().transcoding;
  const rule = filmUsesRule(t, !!asked.helped);
  const remoteOk = remoteEligible(o) && (isFilm(o) || !rule);
  return [{
    operation: o.selection?.operation ?? (o.mode === 'live' ? 'live' : 'playback'),
    codec: o.form?.codec ?? o.videoCodec ?? 'h264', hdr: o.hdr, sourceHeight: o.sourceHeight, burnIn: !!o.burnSubtitle,
    userId: o.selection?.userId ?? null, libraryId: o.selection?.libraryId ?? null,
    sourceCodec: o.sourceCodec, tenBit: (o.videoRange?.bitDepth ?? 8) > 8,
    remoteOk, headerPerPart: o.film?.headerPerPart, formSettled: !!o.form,
  }, {
    ...facts, load: asked.load ?? placesAtStart(asked.leaving), ...(rule && !remoteOk ? {} : placingFacts(t, o, rule, facts, asked)), room: asked.room, wroteHeader, without: asked.without,
    avoided: (key) => isFilm(o) && avoidedIn(o.input, key) !== null, tooSlow: (key) => onlyTooSlowIn(o.input, key),
  }];
}

/**
 * The transcoding entries to try for a job, best first (gpuSelect.buildChain). When its form is settled as H.264, all of them make
 * that; as HEVC or AV1, those for that codec and those for H.264 stay in it.
 */
export const chainFor = (o: TranscodeOptions, wroteHeader?: (t: ResolvedTarget) => boolean, asked?: Asked): Chain =>
  buildChain(getSettings().transcoding, ...chainFacts(o, wroteHeader, asked));

type Selected = Pick<Chain, 'chain' | 'refused' | 'odd'> & { places: Map<ResolvedTarget, Place> };
/** The same for a job that is made now (`id`): the log says which ones are left out. `places`: what they have to spare, where the rule chose. */
function selectChain(id: string, o: TranscodeOptions, wroteHeader?: (t: ResolvedTarget) => boolean, asked: Asked = {}): Selected {
  const places = new Map<ResolvedTarget, Place>();
  const { chain, skipped, refused, odd } = chainFor(o, wroteHeader, { ...asked, places });
  if (skipped.length && getSettings().transcoding.mode === 'advanced') log.debug(`Conversion ${id}: Transcoding entries skipped: ${skipped.join('; ')}`);
  return { chain, places, refused, odd };
}
/** Why nobody refuses a film that is playing (whyThere). */
const WAS_PLAYING = 'it was playing';

/**
 * What makes a film that starts now: the entries to try, best first, and the form that all of them give it. `places`: what they have to spare, where the rule
 * chooses. `place` and `why` (whyThere) are about the first one.
 */
export interface Chosen { chain: ResolvedTarget[]; form: FilmForm; places: ReadonlyMap<ResolvedTarget, Place>; place: Place | null; why: string }

/**
 * Who makes a film that the first of `wished` has settled as HEVC or AV1. Then everybody was asked once more (`settled`), and whoever makes that codec does,
 * by how fast it is in that: also a helper for which only H.264 came into question before, since the film couldn't leave it again without a stop
 * (gpuSelect.ts movesOn). What films have shown there in H.264 wouldn't even count. So it doesn't begin at such a one, but where it was settled. Nor at
 * one that makes H.264 alone, which can have more to spare the second time: what kept films from it can have gone with the first question (deviceSpeed.ts
 * keptOut). The next film finds that out.
 */
function canGoOn(wished: Selected, settled: Selected): Selected {
  const [[own], [first]] = [wished.chain, settled.chain];
  if (first.codec === own.codec && (!first.workerId || wished.chain.some((e) => sameEntry(e, first) && e.codec === first.codec))) return settled;
  return { ...wished, chain: [own, ...settled.chain.filter((e) => !sameEntry(e, own))], places: new Map([...settled.places, ...wished.places]) };
}

/** Whether a film that starts goes by what everybody has to spare: only one that a worker could convert. Else its list decides. */
export const goesByRule = (o: TranscodeOptions): boolean => isFilm(o) && remoteEligible(o) && filmUsesRule(getSettings().transcoding, false);

/**
 * Who converts a picture for a player that starts now (`id`: its conversion). It is asked once, and everything goes by the answer: the form, the
 * size that it begins with, its first job. null: it is refused, for nobody who has room takes it.
 * `leaving`: what the start replaces. `playing`: this player had it a moment ago. Then it isn't refused, and neither is a start that frees a place
 * here: what this server has goes above its limit for them, when nobody else has room. A start that only frees a place here begins in that one before it goes to
 * another computer that is full, on this server's processor if need be.
 * `prepared`: it only gets ready for Play, and what is `leaving` goes on until then. So that has its places at the entries still, and frees none here. But what
 * the device had prepared before ends now: `prepared` says which conversion that is (by job id).
 * What is prepared gives its place to a film that really starts, so the first one can be full with such films: whoever asks ends them (playback.ts
 * makeRoomAt). A list goes by its entries that have room beside them, and looks past what is prepared only when it would refuse the film. But those that
 * end for this server's limit, if the film is converted here, are in nobody's way: `endsHere` says which ones (by job id). What `stays` holds its
 * place in any case: that is what the device of a muted preview has prepared itself, for Play is to find it.
 * `at`: the computer that has the film prepared already, and so the memory for it.
 * Whoever asks takes the place before anybody else can ask: no `await` until the session is there.
 */
export function chooseMachine(
  id: string, o: TranscodeOptions,
  { leaving = {}, playing, at, prepared, endsHere, stays = () => false }: Pick<Asked, 'leaving' | 'playing' | 'at'> & {
    prepared?: (jobId: string) => boolean; endsHere?: (jobId: string) => boolean; stays?: (jobId: string) => boolean;
  } = {},
): Chosen | null {
  const goesAhead = playing ? WAS_PLAYING : !prepared && freesPlace(leaving) ? 'it has a place here' : null;
  const settledBy = (first: ResolvedTarget) => formOf(first, planWantsFmp4(o));
  const ask = (load: LoadView): { refused: boolean; chosen: Chosen } => {
    const asked = { leaving, playing: !!goesAhead, room: roomHere(leaving), at, load };
    // When HEVC or AV1 is wished, the first one for that settles the form, and with the form it is asked again: that is the answer. (Settled as H.264,
    // the others make that as well, so the film can go on there; settled as HEVC, every one that makes it does, but it doesn't begin at just any: canGoOn.)
    const before = new Map<ResolvedTarget, Place>();
    const wished = (o.videoCodec ?? 'h264') === 'h264' ? null : { ...chainFor(o, undefined, { ...asked, places: before }), places: before };
    const form = wished ? settledBy(wished.chain[0]) : undefined;
    const settled = selectChain(id, { ...o, form }, undefined, asked);
    const { chain, places, refused, odd } = wished && form!.codec !== 'h264' ? canGoOn(wished, settled) : settled;
    const place = places.get(chain[0]) ?? null;
    return { refused, chosen: { chain, form: form ?? settledBy(chain[0]), places, place, why: whyThere(place, odd, refused ? goesAhead : null) } };
  };
  const byRule = goesByRule(o);
  const pastPrepared = () => placesAtStart(leaving, stays);
  let answer = ask(prepared ? jobLoad.view({ ending: prepared }) : byRule ? pastPrepared() : placesAtStart(leaving, (jobId) => !endsHere?.(jobId)));
  if (answer.refused && !prepared && !byRule) {
    const again = ask(pastPrepared());
    if (!again.refused) answer = again;
  }
  const { refused, chosen } = answer;
  if (refused && !goesAhead) return null;
  // Only computers are left that are full, or too slow for one more: they would refuse another viewer. This film begins in the place that it frees here
  // instead, and theirs keep what they have. (A film that was playing already goes there all the same, as ever.)
  const tooMuch = refused || (!!chosen.place && !atLeast(chosen.place.toSpare, shareLimits.enough));
  if (playing || !goesAhead || !tooMuch || chosen.chain.some(({ workerId }) => !workerId)) return chosen;
  const here = softwareTarget();
  const behind = chosen.chain.filter(({ noH264 }) => !noH264).map((e) => ({ ...e, codec: 'h264' as const }));
  return { chain: [here, ...behind], form: settledBy(here), places: new Map(), place: null, why: whyThere(null, 'nobody', goesAhead) };
}

/**
 * Whether Play goes on with what is prepared at `at`, where everybody was asked anew without that (`chosen`): that machine would get the film again, or it
 * still takes it and does it well enough, which is better than to begin anew at one that does more. (This server only below its limit.)
 */
export function staysAt(at: ResolvedTarget, { chain, places }: Chosen): boolean {
  const now = chain.find((e) => e.physicalKey === at.physicalKey);
  const place = now && places.get(now);
  return now === chain[0] || (!!place && !place.aboveLimit && atLeast(place.toSpare, shareLimits.enough));
}

/** What each device that a film could go to now would make of it, if this codec were wished (gpuSelect.ts makersOf). `headerPerPart`: as its player says. */
export function makersFor(codec: TranscodeVideoCodec, o: TranscodeOptions, headerPerPart: boolean): ResolvedTarget[] {
  const [request, facts] = chainFacts({ ...o, videoCodec: codec });
  return makersOf(getSettings().transcoding, { ...request, headerPerPart }, facts);
}

/** Basic mode: the card that is switched on. */
const basicCard = (t: ServerSettings['transcoding']) => (t.mode === 'advanced' ? [] : configuredTargets(t)).map((x) => resolveTarget(x, getDetectReport(), t))[0];
/** Basic mode: the card that is switched on is set aside, so this server's processor does everything. */
export function basicCardAside(t = getSettings().transcoding): boolean {
  const card = basicCard(t);
  return !!card && deviceAside(card);
}

/**
 * Basic mode: why the card that is switched on gets no film like this one. null: it could, and somebody else has been chosen, or as many as it can
 * have are at work there.
 */
function whyNotTheCard(o: TranscodeOptions): string | null {
  const card = basicCard(getSettings().transcoding);
  if (!card) return null;
  const { hw, physicalKey, method } = card;
  if (deviceAside(card)) return `${hw} is set aside until it passes its test again, used software`;
  // (An earlier session of this film has just had to leave it. Where it was only too slow nothing has failed.)
  const failed = isFilm(o) && !onlyTooSlowIn(o.input, physicalKey) ? avoidedIn(o.input, physicalKey) : null;
  if (failed !== null) return `${hw} failed, used software: ${failed}`.slice(0, 300);
  if (encoderWorksOn(hw, 'h264', method)) return null;
  const enc = encoderFor(hw, 'h264');
  return `${hw}: ${enc} ${enc && hasEncoder(enc) ? 'failed the hardware test' : 'is not in this ffmpeg build'}, used software`;
}

/** Where a job with these options would be converted, if it were made now. */
export const firstTarget = (o: TranscodeOptions): ResolvedTarget => chainFor(o).chain[0];
/** The entries that are for a job with these options and can do it, without any that is set aside or that the film avoids. */
export const entriesLeft = (o: TranscodeOptions): ResolvedTarget[] => chainFor(o).left;

/** The form of a film whose picture is encoded, by the machine that it would go to now: for all its qualities and later machines. */
export function settleForm(o: TranscodeOptions): FilmForm {
  return formOf(firstTarget(o), planWantsFmp4(o));
}

/** What kind of work a film is for a device that encodes it like this, as far as speedMemory tells them apart. */
export const workKind = (o: Pick<TranscodeOptions, 'sourceHeight' | 'sourceWidth' | 'hdr' | 'burnSubtitle'>, hw: HwAccel, codec: TranscodeVideoCodec): WorkKind => ({
  codec: hw === 'none' ? 'h264' : codec, above1080: (o.sourceHeight ?? 0) > 1080 || (o.sourceWidth ?? 0) > 1920, hdr: o.hdr, burnIn: !!o.burnSubtitle,
});

/** What the work of a conversion depends on. Without `bitrate` its picture is as large as the source and the limits allow. */
type WorkOptions = Pick<TranscodeOptions, 'sourceHeight' | 'hdr'>
  & Partial<Pick<TranscodeOptions, 'bitrate' | 'maxHeight' | 'smaller' | 'sourceWidth' | 'sourceKbps' | 'burnSubtitle' | 'frameRate' | 'videoRange' | 'fieldOrder' | 'preset' | 'settings' | 'faster'>>;

/** The size of the picture that is made (keepUp.ts pictureSize, cleanSize); 1080 when nobody knows. */
function madeSize({ bitrate, sourceWidth: width, sourceHeight: height, maxHeight, smaller }: WorkOptions): number {
  const atMost = Math.min(maxHeight ?? Infinity, smaller?.height ?? Infinity);
  const made = bitrate ? targetHeight(bitrate, height, atMost) : Math.min(height || 1080, atMost);
  return cleanSize(pictureSize(made ?? 0, { width, height })) || 1080;
}

/**
 * How many pictures a second are made of a film there; 0 when nobody knows. (An interlaced one has 25 or 30 as a rule, also when its file
 * doesn't say. On Quick Sync it counts as if the card did everything: where the processor has to help, one is made of each field there too.)
 */
function madeRate(o: WorkOptions, hw: HwAccel): number {
  const rate = (o.frameRate ?? o.videoRange?.frameRate) || 0;
  return makesFieldRate(isInterlacedFieldOrder(fieldOrderOf(o)) ? 'interlaced' : null, hw, hw === 'none' ? 'software' : 'full') ? 2 * (rate || 25) : rate;
}

/** What a film is for the device of this entry, with the command that would be built for it there. */
export function filmWork(o: WorkOptions, e: Pick<ResolvedTarget, 'hw' | 'codec' | 'workerId' | 'encoderProfile'>): FilmWork {
  const own = o.faster ? FASTER_PRESET : o.preset ?? (o.settings ?? getSettings().transcoding).preset;
  return {
    ...workKind(o, e.hw, e.codec),
    // (This server's own processor doesn't go by the entry's profile: see run.)
    preset: e.hw === 'none' && e.workerId ? presetWith(e.encoderProfile, own) : own,
    fast: madeRate(o, e.hw) > 30, size: madeSize(o), sourceKbps: o.sourceKbps || null,
  };
}

/** In Mbit/s, for a film whose bitrates aren't known: its source, and what is made of it. */
export const usualMbps = { source: { upTo1080: 20, above1080: 60 }, made: { upTo1080: 9, above1080: 20 } };

/** How many Mbit/s a film takes on the way to a helper and back: its source, and what is made of it. */
export function filmMbps(o: TranscodeOptions): number {
  const codec = o.form?.codec ?? o.videoCodec ?? 'h264';
  const { source, made } = usualMbps;
  const there = o.sourceKbps ? o.sourceKbps / 1000 : workKind(o, 'none', codec).above1080 ? source.above1080 : source.upTo1080;
  const back = o.bitrate ? codecBitrate(o.bitrate, codec) / 1000 : madeSize(o) > 1080 ? made.above1080 : made.upTo1080;
  return there + back;
}

/** Where, what kind of work and among how many, for the lines about it in the log. */
export const workText = (device: string, k: WorkKind, running: number): string =>
  [device, k.codec, k.above1080 && 'above 1080p', k.hdr && 'HDR', k.burnIn && 'burned-in subtitles', `${running} running`].filter(Boolean).join(', ');

/** Forget what films have found out about any device, or about this one of this server, and say so when there was something. */
function forgetSpeeds(why: string, deviceKey?: string) {
  // (With the bar that ends a device's key: "nvidia:1" is not "nvidia:10".)
  if (speedMemory.clear(deviceKey === undefined ? '' : `local:${deviceKey}|`)) log.debug(`What films have shown about speed${deviceKey === undefined ? '' : ` on ${deviceKey}`} is forgotten: ${why}`);
}
// (What is too slow with one speed setting, or on one card, isn't with another.)
onTranscodingChange(() => forgetSpeeds('the transcoding settings have changed'));

/* --------------------------- input failures --------------------------- */

/**
 * ffmpeg could not open its input, or lost it: an HTTP refusal (an HDHomeRun with every tuner in use answers 503,
 * which ffmpeg reports as "5XX"), a host that can't be reached, a timeout, a connection that ended. Never a hardware
 * fault: ffmpeg sets up -init_hw_device before it opens any input, and starts decoders, filters and encoders only after.
 */
export interface InputFailure {
  kind: 'http' | 'unreachable' | 'timeout' | 'ended' | 'invalid' | 'io';
  /** The HTTP status ffmpeg reported: a number, or '4XX' / '5XX' when ffmpeg only names the class. */
  status?: number | '4XX' | '5XX';
  /** ffmpeg's own words for it (may hold a URL: redact before showing it). */
  reason: string;
}

/** Network errors by kind, with the Windows builds' "Error number -N occurred" (MinGW errno and WSA codes). */
const NET_FAILURES: [RegExp, InputFailure['kind']][] = [
  [/Connection refused|Network is unreachable|No route to host|Failed to resolve hostname|Name or service not known|Temporary failure in name resolution|nodename nor servname|Error number -(?:107|110|118|10061|10065|10051|10050) occurred/i, 'unreachable'],
  [/Connection timed out|Operation timed out|Error number -(?:138|10060) occurred/i, 'timeout'],
  [/End of file|Stream ends prematurely|Connection reset by peer|Broken pipe|Error number -(?:106|108|10054|10053) occurred/i, 'ended'],
  [/Invalid data found when processing input/i, 'invalid'],
];
/** Anything a decoder, filter, encoder or GPU said: then the run did not only lose its input. */
const CODEC_OR_GPU = /_(?:qsv|vaapi|nvenc|cuvid|amf|rkmpp|v4l2m2m|videotoolbox|mediacodec)\b|hwupload|hwmap|hwaccel|\b(?:cuda|vulkan|opencl|d3d11va|dxva2|libplacebo)\b|Device creation failed|init_hw_device|Error (?:while|during) (?:de|en)coding|(?:De|En)coding error|Error initializing (?:output stream|filter)|Impossible to convert|Error while opening (?:en|de)coder|Error submitting|Error while filtering/i;
/** A protocol's or demuxer's own error line ("[http @ 0x…] …", "[in#0/mpegts @ 0x…] Error during demuxing: …"). */
const PROTOCOL_LINE = /^\[(?:https?|tcp|tls|hls|rtsp|rtp|udp|srt|in#\d+(?:\/\w+)?) @ [^\]]+\]\s*(.*)$/;

/**
 * Whether a failed ffmpeg run failed on its input (see InputFailure), from its stderr; null when it did not, or it
 * can't tell (then the hardware fallback runs as before).
 *  - "[in#0 @ …] Error opening input: <why>" (ffmpeg 6.1 and later), or "<input>: <why>" (ffmpeg 6.0 and earlier): the
 *    input never opened. Only an avformat_open_input failure prints these (a bad -hwaccel or decoder option ends with
 *    "Error opening input files: …" alone, which is not taken for one).
 *  - a remote input's run that had opened it: protocol or demuxer lines with a network or HTTP error, and nothing from
 *    a decoder, filter, encoder or GPU anywhere.
 */
export function inputFailure(stderr: string, input = ''): InputFailure | null {
  const lines = stderr.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let why = lines.map((l) => l.match(/Error opening input: (.+)$/)?.[1]).find(Boolean)
    ?? (input ? lines.find((l) => l.startsWith(`${input}: `))?.slice(input.length + 2) : undefined);
  if (!why) {
    if (!input || path.isAbsolute(input) || CODEC_OR_GPU.test(stderr)) return null;
    why = lines.map((l) => l.match(PROTOCOL_LINE)?.[1] ?? '').find((l) => /Server returned|Error during demuxing/.test(l) || NET_FAILURES.some(([re]) => re.test(l)));
    if (!why) return null;
  }
  const http = stderr.match(/Server returned (\d{3}|[45]XX)\b[^\n|]*/);
  if (http) return { kind: 'http', status: /^\d+$/.test(http[1]) ? Number(http[1]) : (http[1] as '4XX' | '5XX'), reason: http[0].trim() };
  for (const [re, kind] of NET_FAILURES) {
    // The network layer's own line names the cause best ("Failed to resolve hostname x" where the input line only
    // says "Input/output error").
    const line = lines.find((l) => re.test(l));
    if (line) return { kind, reason: line.replace(/^\[[^\]]+ @ [^\]]+\]\s*/, '').replace(/^Error opening input: /, '') };
  }
  return { kind: 'io', reason: why };
}

/** A plain English reason for an input failure (logs, the dashboard and the player's error). */
function describeInputFailure(f: InputFailure): string {
  switch (f.kind) {
    case 'http':
      if (f.status === 401 || f.status === 403) return `the source refused access (HTTP ${f.status})`;
      if (f.status === 404) return 'the source has no such stream (HTTP 404)';
      return `the source refused the stream (HTTP ${f.status})`;
    case 'unreachable':
      return `the source could not be reached (${f.reason})`;
    case 'timeout':
      return 'the source did not answer in time';
    case 'ended':
      return `the source closed the connection (${f.reason})`;
    case 'invalid':
      return 'the source sent nothing that can be played (invalid data)';
    default:
      return `the stream could not be read (${f.reason})`;
  }
}

/** ffmpeg's last error lines, for logs and the dashboard. */
const lastLines = (stderr: string) => stderr.trim().split('\n').slice(-3).join(' | ');

/* ------------------------------- jobs ------------------------------- */

/** What a job needs from its ffmpeg: a local child process, or a RemoteProcess on a worker. */
interface ProcLike {
  stderr: { on(ev: 'data', fn: (d: Buffer) => void): unknown } | null;
  on(ev: 'error', fn: (e: Error) => void): unknown;
  on(ev: 'exit', fn: (code: number | null, signal: string | null) => void): unknown;
  /** A worker's: `away` has changed. */
  on(ev: 'line', fn: () => void): unknown;
  kill(signal?: NodeJS.Signals | number): boolean;
  /** Open only for a converter that is paused with keys (pauseControl.ts). */
  readonly stdin?: Writable | null;
  /**
   * A worker's: when something new last arrived from it, the parts whose uploads are under way, whether something of it could
   * not be written (the disk is full), whether this server could not read the film for it, and whether its header won't come
   * any more, when that isn't here. (Of a run on this server lookForHeaders knows that by itself.)
   */
  readonly heardAt?: number;
  readonly arriving?: number[];
  readonly noRoom?: boolean;
  readonly sourceLost?: boolean;
  readonly headerLost?: boolean;
  /**
   * A worker's as well: the worker is gone for now, and the run goes on there; the run is over because its worker is gone or no longer
   * has it, which is nobody's failure; it is over like that, though its worker was there all the time; its converter hasn't failed, for the
   * worker refused the command or couldn't start it, or its relay has ended the run, which can have been at work by then; and what it waits
   * for, as far as its worker says.
   */
  readonly away?: 'line' | 'goodbye' | null;
  readonly lost?: boolean;
  readonly lostThere?: boolean;
  readonly notRun?: boolean;
  readonly waitsFor?: 'network' | 'converter' | null;
}

/** Starts every local converter. Tests replace `run` to start the fake one (test/fake-converter.mjs) with process.execPath. */
export const converterSpawn: { run(file: string, args: string[], o: SpawnOptions): ChildProcess } = { run: spawn };

/** Polling interval while waiting for output: tight for the first seconds (playback start), relaxed after. */
export const pollDelay = (waitedMs: number) => (waitedMs < 3000 ? 40 : waitedMs < 10000 ? 100 : 200);

/** Where a film can go on (nextMachine): the place in its list, how, and the places before it that were passed over only for now (moveToNext). */
interface NextMachine { pos: number; how: 'yes' | 'compare'; passed: number[] }

/** A film job (see step()): its fixed values, what the players ask of it, and the run at work or the last one. */
interface FilmState {
  /** As they were when the film began, and transcodingChanges() then (undefined: it was given its settings without that). */
  readonly settings: ServerSettings['transcoding'];
  readonly settingsSince: number | undefined;
  readonly limits: PartLimits;
  readonly parts: PartStore;
  /** Parts in the whole film as its file says (its playlist), and up to its real end once that is known (filmEnd). */
  readonly planned: number;
  total: number;
  /** Its real end was known when it began, so the length it was given can be that one instead of its file's (playback.ts withRealEnd). */
  readonly endKnown: boolean;
  /** The part last asked for, and when; and the requests still open. */
  asked: number;
  askedAt: number;
  readonly waiting: Set<{ n: number; readonly since: number }>;
  /** false: a quality the player has left. */
  wanted: boolean;
  /** Its player is back at this quality, which had no run at work then, and none has begun since: that one is asked about as after a skip (chooseRun). */
  isBack: boolean;
  /** Back to this quality, but no part asked for yet: `asked` is where the player left it, not where it is now. */
  placeUnknown: boolean;
  /** It has been started. */
  begun: boolean;
  /** No run can follow for now, so it has left its place to others (see giveUpPlace). */
  done: boolean;
  /** How many runs it has had: the number of the one at work, or of the last one. */
  runs: number;
  /** The run is a worker's. */
  remote: boolean;
  files: { list: string; init: string };
  /** fMP4: the runs, by number, whose stream header has been seen here. It stays, so nobody looks for it again (hasHeader). */
  readonly headers: Set<number>;
  /** The workers' runs whose header isn't here but can still come (lookForHeaders). */
  readonly headerToCome: Map<number, ProcLike>;
  /** The run whose header went out first: that one does for the whole film. */
  headerOf: number | null;
  /** Who made each run, by its number (TranscodeJob.maker), and whether its parts fit the header that the player has, once that is known (fitsHeader). */
  readonly makers: Map<number, string>;
  readonly fits: Map<number, boolean>;
  /** The finished part it stops before, and the newest one it has made (the one before its first until then). */
  stopBefore: number | null;
  made: number;
  /** For nextRun: since when a part is missing, and when the last run that a skip started began. */
  gapSince: number | null;
  lastSkipAt: number;
  /** The converter has ended by itself; step() has yet to look at it. */
  over: { code: number | null; signal: string | null } | null;
  /**
   * How long the run has worked on the part it is making, without paused time: in all, and since something was last heard
   * of it. As of `lookedAt`; and its slowest part so far.
   */
  partMs: number;
  quietMs: number;
  slowestMs: number;
  lookedAt: number;
  /** How long it has worked since its first part was here, without paused time: by then its header is due (lookForHeaders). */
  sinceFirstMs: number;
  /** How long the run had stood still by then (PauseControl.pausedMs). */
  stoodMs: number;
  heardAt: number | undefined;
  /** Where it has got stuck, in this quality or another one, and what it knows about its machines. */
  readonly stuck: StuckMemory;
  readonly machines: MachineMemory;
  /** A run got stuck on a card for the second time, and now the film's file is being read (stuckAgain): nothing starts meanwhile. This ends it. */
  fileTest: AbortController | null;
  /**
   * A run that had worked for a while has failed on this device: the next one that does so counts like one that fails at its start.
   * (Not one that has only lost its connection, or couldn't read its film.)
   */
  failedLate: boolean;
  /** How many runs its worker has lost in a row without having been gone, and without a finished part in between (goneLimits.runsLostThere). */
  lostThere: number;
  /** What a run without its header had made is made again, and no run has had one since. */
  headerMissed: boolean;
  /** Whether to try again after failed runs. */
  readonly rule: RetryRule;
  /** The last run that counts as failed (tryLater). One that has lost its header as well hasn't failed twice. */
  failedRun: number;
  /** Parts that were cut short: how long they were the last time, and whether they have stayed (cutShort). */
  readonly short: Map<number, { seconds: number; kept: boolean }>;
  /** Last parts of earlier runs that are known to be whole (beginRun, endRunToMove). Of any other nobody can tell any more. */
  readonly whole: Set<number>;
  /** The device of the latest run, and up to which part that has shown what it can make (partsStay). */
  device: string;
  shown: number;
  /** The last run ended well, but made nothing from part `n` on. And its file as it was then: see rememberEnd. */
  nothingFrom: { readonly n: number; readonly file: Promise<fs.Stats | null> } | null;
  /**
   * The film seems to end before part `n`, and its file is being asked (filmEndsBefore): requests from there on wait, and
   * nothing is made for them.
   */
  asking: { readonly n: number; readonly stop: AbortController } | null;
  /** The segment disk is full: nothing is started. How many bytes were thrown away then. Said in the log once. */
  full: boolean;
  freed: number;
  /** Since when there is an empty part that the run's list doesn't explain (checkDisk). */
  emptySince: number | null;
  fullLogged: boolean;
  /** See TranscodeInfo.notes: one about each thing there is something to say about. */
  readonly notes: Map<'speed' | 'disk' | 'moved', string>;
  /** The computer that the note `moved` names; null: this server. */
  movedFrom: string | null;
  /** How far its runs fall behind the film, as long as they work in one way: TranscodeJob.way of the latest one. */
  readonly speed: DelayMeter;
  /** The same, but the time in which its line holds things up counts as well: how the film gets on there, whatever the converter could do. */
  readonly all: DelayMeter;
  way: string;
  /**
   * The PC has slept, the server stood still, or its worker was gone or waited for the network, since the part now being made was
   * begun: how long the converter takes for it, nobody knows. `untimedAll`: the same for `all`, so not because of the network.
   */
  untimed: boolean;
  untimedAll: boolean;
  /**
   * Its worker is back, and what it made meanwhile still comes in, one part after the other: how long each of those took nobody knows
   * either. It is the time when the last of them came, or when the worker was seen to be gone. null: that is over.
   */
  comingIn: number | null;
  /**
   * Whether it has plenty to spare (lookForPlenty): its speed since `among` has been the same: how many are at work beside it, its
   * own way, and the last thing that was learned there. `lent`: the part now being made isn't measured, for `among` changed in the
   * middle of it, or another film stood still for some of it. `gaveBack`: that something can be forgotten was found out.
   */
  readonly spare: DelayMeter;
  among: string;
  lent: boolean;
  gaveBack: boolean;
  /**
   * How fast it is made, for the figure of its device (measureDevice, takeShown), and what that is about: which device, what work, and who was at work
   * there (atWorkOn). null: not known yet. `mixed`: the part now being made isn't measured, for that changed in the middle of it. `sure`: that it wasn't
   * a connection that was slow.
   */
  readonly shows: DelayMeter;
  showsOf: { readonly at: ResolvedTarget; readonly work: FilmWork; readonly atWork: Readonly<ReturnType<typeof atWorkOn>>; mixed: boolean; sure: boolean } | null;
  /**
   * It goes on with the faster setting, and with no taller picture than this: to the film's end, whatever run comes next (keepUp). `tooSlowAt`: the
   * computer that couldn't keep up without that setting; undefined: this server.
   */
  faster: boolean;
  tooSlowAt: string | undefined;
  heightLimit: number | null;
  /** How often the picture was made smaller. */
  stepsDown: number;
  /**
   * Making room, for as long as it is too slow and asks for that (chooseStep): since when, since when nobody could (null:
   * just now somebody did), and when it last asked. `smallerAfter`: that has been tried, and the picture gets smaller, or the film
   * goes on elsewhere, when this part is finished (keepUp).
   */
  room: { readonly since: number; readonly nobodySince: number | null; readonly askedAt: number; readonly smallerAfter: number | null } | null;
  /** Whether somebody would take it from here, as it was when that was last asked (goesElsewhere). null: nobody has been asked. */
  elsewhere: { readonly is: boolean; readonly askedAt: number } | null;
  /**
   * For leaveIfUnwelcome: when it was last looked whether the film leaves its computer, which it didn't. null: not since something about the computers that
   * help has changed. `leavesAfter`: it leaves after this part, which is here, once the run's list has that too.
   */
  stayedAt: number | null;
  leavesAfter: number | null;
  /**
   * Whether the film's file can be read fast enough (testReading): since when that is known, and what ends the test. `tested`: some of it was read for that,
   * and it doesn't only count as fine.
   */
  reading: { readonly is: KeepUpView['reading']; readonly tested: boolean; readonly at: number; readonly stop: AbortController | null };
  /** What the next films should begin with, as far as this one has found out, by device (TranscodeJob.device): learnedHere. */
  readonly learned: Map<string, KeepUpView['learned']>;
  /** A step has ended the run (keepUp). Why the next one begins; and the converter before it, for as long as that has to be waited for. */
  nextWhy: 'faster' | 'smaller' | 'move' | null;
  leaving: ProcLike | null;
  /** Its machine can't go on with it (lookAtMachine): why, for how long, and the first part somebody has asked for since that isn't there. */
  gone: { why: Gone; ms: number; lookedAt: number; missing: { n: number; ms: number } | null } | null;
  /** What `gone` was, while another machine is tried whose header may not fit: the player goes on waiting all that time. */
  trying: FilmState['gone'];
  /** What the machine said that failed. */
  lastWords: string;
  /** It was given up because its player has to start again from here (refusal). */
  startAgain: boolean;
}

/** How often every film job looks at its run (step()), besides at each request and at a run's end. */
const FILM_STEP_MS = 500;
/** Two of these looks that are further apart than this by the clock on the wall: the PC slept, or the server stood still. */
const STOOD_STILL_MS = 5000;
/** How long to wait for a converter that was ended to be gone, before the next one begins with the part that it was making. */
const GONE_MS = 2000;
/**
 * Making room was tried when nobody has been able to for this long on end: it can also look so for a moment, until the other
 * film's converter has answered, or while that is left alone (room.ts roomTried).
 */
const NO_ROOM_MS = 4000;
/**
 * Or when the film has gone on asking for this long and is still too slow. Others give 20 s of that at most (room.ts). When its
 * player takes a while to load each part they give them bit by bit, and there may never be NO_ROOM_MS without anybody.
 */
const LONG_ROOM_MS = 60_000;
/**
 * A film that hasn't asked for room for up to this long still needs it: its player asks for the next part only when it has
 * loaded the last one, and until it reports again (every 10 s) it can seem to have more in hand than it has.
 */
const ASKS_AGAIN_MS = 30_000;
/** How far past a run's newest part a film's file is tested: what the converter has just read, or is about to, would come out of memory. */
const READ_AHEAD_S = 60;
/** Whether somebody would take a film that is too slow is asked again after this long at the earliest: that takes a look at all devices. */
const ELSEWHERE_AGAIN_MS = 5000;
/**
 * A film leaves a computer that takes none just now with this much in hand at least, so that its viewer doesn't notice; and when nobody else takes it,
 * that is asked again after so long.
 */
const LEAVES_WITH_MS = 15_000;
const LEAVES_AGAIN_MS = 30_000;
/** A file that was read too slowly is tested again after this long at the earliest. */
const READ_AGAIN_MS = 5 * 60_000;
/** How far past a run's newest part to look for new ones, again from each one found. */
const NEW_PARTS = 5;
/** Other programs leave less than this part of a helper's processor: then its converter can stand still without any fault of the card. */
const TOO_BUSY = 0.1;
/** The segment disk is full with less than this, or less than four parts' worth. */
const DISK_FULL_BYTES = 32 * 1024 ** 2;
/** Disks give out their room in blocks of this size, or of a multiple of it. */
const DISK_BLOCK = 4096;
/** Two lengths of a part that was cut short are the same length: runs differ by a picture or a frame of sound. */
const SAME_LENGTH_SECONDS = 0.1;
/** A part that may have been cut short is kept from the player this long: the run ends right after it, if it was. */
const DOUBT_MS = 1000;
/** A part gets its name just before the list that says how long it is: an empty one may be the end of the film while it isn't in there, for this long. */
const LISTED_MS = 500;
/** The converter could not go on reading its file. It ends "well" all the same. */
const SOURCE_LOST = /Error during demuxing|Read error/;
/** That, and not only something damaged in the film, which a graphics card may be less able to put up with than the processor. */
const UNREADABLE = /Error during demuxing: (?!Invalid data)|Read error/;
/** The same over HTTP: whatever the connection itself says, but for a look past the end of the file (416) and a cookie. */
const CONNECTION_LOST = /^\[(?:https?|tcp|tls) @ [^\]]*\] (?!HTTP error 416|Unable to parse)/m;
/** Something in the film can't be read, which a card may be less able to put up with than a processor. That isn't the card's fault. */
const DAMAGED = /Invalid data found when processing input/;
/** The film's file no longer has a track that it had when the film was started: it has changed since. No machine can make up for that. */
const TRACK_GONE = /matches no streams|Unable to locate subtitle stream/;
/** The film stopped in the middle of something: a connection that broke, or a file that was cut off itself. */
const BROKE_OFF = /File ended prematurely|partial file/;
/** A part was cut short twice, at different places: said when there is no more to say. */
const ENDS_ELSEWHERE = 'the source ends somewhere else each time';
/** The film broke off, and the converter had nothing to say about it. */
const NOT_READ = 'the film could not be read to its end';

/** Folders of stopped jobs that are about to be removed. */
const removing = new Set<string>();
export const dirsBeingRemoved = (): string[] => [...removing];

export class TranscodeJob {
  readonly dir: string;
  private proc: ProcLike | null = null;
  private startNumber = 0;
  /** Highest complete segment seen in the current run (segments only appear, so later scans resume here). */
  private latestKnown = -1;
  /** The pausing of the latest run. */
  private pause: PauseControl | null = null;
  private lastRequested = 0;
  private stderr = '';
  private hw: HwAccel;
  private codec: TranscodeVideoCodec;
  /** Transcoding entries to try, in order (gpuSelect.buildChain), and the one in use. */
  private chain: ResolvedTarget[];
  private chainPos = 0;
  /** Those of the list that a film has passed over because they were full, or took no new film (moveToNext). */
  private readonly passedOver = new Set<ResolvedTarget>();
  /** What those in the list have to spare, as of when the film last looked for another machine by that. */
  private places: ReadonlyMap<ResolvedTarget, Place> = new Map();
  /** What was out of the ordinary then about the first of them (gpuSelect.ts Chain). */
  private oddFirst: { readonly entry: ResolvedTarget; readonly odd: Chain['odd'] } | null = null;
  private toneMapOverride: ToneMapPath | null | 'auto' = 'auto';
  /** 'auto' after the chosen tone-mapping curve failed: the path's default curve. */
  private toneMapAlgorithmOverride: ToneMapAlgorithm | undefined;
  /** false after the GPU subtitle overlay failed: burn in on CPU frames. */
  private gpuOverlayOverride: boolean | undefined;
  /** false after a failure with hardware decoding: keep the hardware encoder, decode on the CPU. */
  private decodeOverride: boolean | undefined;
  /** The last run's command used hardware decoding (-hwaccel). */
  private usedHwDecode = false;
  private runStartedAt = 0;
  private initServed = false;
  /** Instant-play warm job: pause ffmpeg once segments up to this number exist, until released (see hold()). */
  private holdUntil: number | null = null;
  /** It takes part in making room, until this is called; and what it is held for, as long as its run's pausing has that reason. */
  private leaveRoom: (() => void) | null = null;
  private givesFor: readonly Gives[] = [];
  /** Why this job is no longer on the configured hardware path (shown on the admin dashboard). */
  private fallbackReason: string | null = null;
  /** Settled before the first part. None for Live TV and for a picture that isn't encoded. */
  private readonly form: FilmForm | undefined;
  readonly segmentType: SegmentType;
  /** See TranscodeOptions. Only for a film with one header for all its parts. */
  private readonly headerMemory: HeaderMemory;
  info: TranscodeInfo | null = null;
  failed: string | null = null;
  /** The last run failed on its input (refused, unreachable, ended), not on the hardware: see inputFailure(). */
  inputFailure: InputFailure | null = null;
  exited = false;
  killed = false;
  /** Live reconnects so far (for the dashboard and tests). */
  restarts = 0;
  private liveWatch: ReturnType<typeof setInterval> | null = null;
  private liveRestartTimer: ReturnType<typeof setTimeout> | null = null;
  private liveProgressAt = 0;
  private liveSeen = -1;
  private liveRestarts = 0;
  /** Live: video made since `since` in run `run` (segments up to `counted`), and whether a "can't keep up" warning is out. */
  private liveRate = { since: 0, madeSec: 0, run: -1, counted: -1, slow: false };
  /** The watchdog killed the current run (a stall, not a failure of the command). */
  private stallKilled = false;
  /**
   * Live: what players get (livePlaylist), kept across ffmpeg's runs (each reconnect starts a fresh ff.m3u8): the
   * listed segments, the last one taken in, the target duration (only ever goes up), discontinuities scrolled off,
   * ffmpeg's playlist version, the ff.m3u8 text last read, and the number below which earlier runs' files are gone.
   */
  private live = { list: [] as LiveEntry[], tail: null as LiveEntry | null, td: 0, discSeq: 0, version: 3, text: '', sweptBelow: 0 };
  /** Called when `info` changes after start (e.g. a hardware → software fallback). */
  onInfoChange: (() => void) | null = null;
  /** A film job (isFilm), whose runs step() decides on. null: any other job. */
  private readonly film: FilmState | null;
  /** The film jobs between their first start and their stop, and the timer that has each of them look at its run. */
  private static readonly films = new Set<TranscodeJob>();
  private static filmTimer: ReturnType<typeof setInterval> | null = null;
  /** Hears when something about the computers that help has changed, from the first film on (not while the modules load: helpers.ts). */
  private static hearsOfHelpers: (() => void) | null = null;
  /** When that was last, by the clock on the wall: the films' own (filmTiming.now) can stand still while the PC sleeps. */
  private static tickedAt = 0;

  constructor(readonly id: string, readonly opts: TranscodeOptions) {
    this.dir = path.join(config.transcodeDir, id);
    fs.mkdirSync(this.dir, { recursive: true });
    const t = getSettings().transcoding;
    const encodes = opts.hasVideo && !opts.videoCopy;
    // (Live TV is always MPEG-TS, and a copied picture stays what it is.)
    const form = (this.form = encodes && opts.mode !== 'live' ? opts.form ?? settleForm(opts) : undefined);
    this.segmentType = form?.segmentType ?? (opts.mode !== 'live' && (needsFmp4(opts.videoCopy ? normCodec(opts.sourceCodec) : null) || planWantsFmp4(opts)) ? 'fmp4' : 'mpegts');
    this.headerMemory = opts.headerMemory ?? { sent: null };
    // Saving the settings makes a new object, so this one stays as it is.
    const settings = opts.settings ?? t;
    const seconds = opts.segmentSeconds ?? settings.segmentSeconds;
    const partsIn = (length: number) => Math.max(1, Math.ceil((length - opts.startSec) / seconds));
    const end = filmEnd(opts.input);
    this.film = isFilm(opts) ? {
      settings, settingsSince: opts.settings ? opts.settingsSince : transcodingChanges(), limits: filmTiming.limits(seconds), parts: new PartStore(this.dir, this.segmentExt),
      planned: partsIn(opts.durationSec!), total: partsIn(Math.min(opts.durationSec!, end ?? Infinity)), endKnown: end !== null,
      asked: 0, askedAt: -Infinity, waiting: new Set(), wanted: true, isBack: false, placeUnknown: false, begun: false, done: false, runs: 0, remote: false, files: runFiles(),
      headers: new Set(), headerToCome: new Map(), headerOf: null, lostThere: 0, headerMissed: false, makers: new Map(), fits: new Map(),
      stopBefore: null, made: -1, gapSince: null, lastSkipAt: -Infinity, over: null,
      partMs: 0, quietMs: 0, slowestMs: 0, lookedAt: 0, sinceFirstMs: 0, stoodMs: 0, heardAt: undefined, stuck: opts.stuckMemory ?? new Map(), machines: opts.machineMemory ?? { failedOn: new Set(), leftKind: null, helped: false }, fileTest: null, failedLate: false,
      rule: new RetryRule(), failedRun: 0, short: new Map(), whole: new Set(), device: '', shown: -1, nothingFrom: null, asking: null, full: false, freed: 0, emptySince: null, fullLogged: false, notes: new Map(), movedFrom: null,
      speed: new DelayMeter(seconds), all: new DelayMeter(seconds), way: '', untimed: false, untimedAll: false, comingIn: null, faster: !!opts.faster, tooSlowAt: opts.tooSlowAt, heightLimit: opts.smaller?.height ?? null, stepsDown: opts.smaller?.stepsDown ?? 0,
      spare: new DelayMeter(seconds), among: '', lent: true, gaveBack: false, shows: new DelayMeter(seconds), showsOf: null,
      room: null, elsewhere: null, stayedAt: null, leavesAfter: null, reading: { is: 'untested', tested: false, at: 0, stop: null }, learned: new Map(), nextWhy: null, leaving: null,
      gone: null, trying: null, lastWords: '', startAgain: false,
    } : null;
    if (opts.faster) this.film?.notes.set('speed', filmNotes.faster(opts.tooSlowAt));
    // Unless somebody has chosen for this start, the job does it. (Only now: wroteHeader has to know what kind of film it is.)
    const { room, at } = opts;
    this.codec = form?.codec ?? 'h264';
    /** Where the film is, for a further quality that goes by what everybody has to spare. */
    const from = at && this.byRule ? at : null;
    const own = encodes && !opts.chain ? selectChain(id, { ...opts, form }, (e) => this.wroteHeader(e), from ? this.asPlaying(from) : { room, playing: room !== undefined }) : null;
    // (In a copy: it changes on its way.)
    this.chain = own?.chain ?? (encodes && opts.chain ? [...opts.chain] : [softwareTarget()]);
    let why = own ? whyThere(own.places.get(this.chain[0]) ?? null, own.odd, own.refused && room !== undefined ? WAS_PLAYING : null) : '';
    if (from && this.worksAt(from)) {
      const next = this.betterPlace(from);
      const goesTo = next?.entry ?? from;
      this.chain = [this.chain.find((e) => sameEntry(e, goesTo)) ?? goesTo, ...this.chain.filter((e) => !sameEntry(e, goesTo))];
      why = next ? `${whyThere(next.place, null)}, for another quality` : 'where the film is';
    }
    const first = this.chain[0];
    if (encodes && first.entryId === SOFTWARE_ENTRY) {
      this.fallbackReason = whyNotTheCard(opts);
      if (this.fallbackReason) log.warn(`Hardware transcoding (${t.hwAccel}) unavailable: ${this.fallbackReason}`);
    }
    this.hw = first.hw;
    this.codec = encodes && first.hw !== 'none' ? first.codec : 'h264';
    if (first.cpuDecode) this.decodeOverride = false;
    this.fittingFirst();
    if (own && this.entry === first) noteChoice(id, first, opts, why, own.places.get(first) ?? null);
    else if (own) noteChoice(id, this.entry, opts, whyThere(null, 'header'));
  }

  /** Segment length: a film's own; otherwise the setting, at most 2 s for live (liveSegmentSeconds). */
  get segmentSeconds() {
    if (this.film) return this.film.limits.seconds;
    const s = getSettings().transcoding.segmentSeconds;
    return this.opts.mode === 'live' ? liveSegmentSeconds(s) : s;
  }

  /** Whether each part of the film has its own stream header in the list, instead of one for all of them. */
  get headerPerPart(): boolean {
    return !!this.form && takesHeaderPerPart(this.form, !!this.opts.film?.headerPerPart);
  }

  /**
   * With a header for each part the codec can change at any time, but only down: once such a film is in H.264 it stays in that,
   * on every machine (codecAt) and in all its qualities (abr.ts createRenditionManager).
   */
  get staysH264(): boolean {
    return this.headerPerPart && this.codec === 'h264';
  }

  /** A film in fMP4 with one stream header for all its parts: the player keeps the first one that it gets. */
  private get oneHeader(): boolean {
    return !!this.film && this.segmentType === 'fmp4' && !this.headerPerPart;
  }

  /**
   * The encoder that wrote the one header which the player has, the FFmpeg that it is part of, and the entry of the list. null: it
   * has none yet. (In Auto that is asked of this quality, not of this job: the player keeps the header of an earlier one.)
   */
  private get sentBy(): { encoder: string | null; version: string | null; entryId: string | null } | null {
    const { sent } = this.headerMemory;
    if (!sent) return null;
    const [encoder, version, , entryId] = JSON.parse(sent.maker) as (string | null)[];
    return { encoder, version, entryId };
  }

  /**
   * So the film goes on in H.264 whatever comes next: this quality has gone down to it, or another one has; or the one header that
   * its player has is one for H.264.
   */
  private get filmStaysH264(): boolean {
    return this.staysH264 || (this.headerPerPart && !!this.opts.filmStaysH264?.()) || /264/.test(this.sentBy?.encoder ?? '');
  }

  /** A film that goes on with the faster setting (keepUp), and the computer that couldn't keep up without it (FilmState.tooSlowAt). */
  get faster() {
    return !!this.film?.faster;
  }
  get tooSlowAt() {
    return this.film?.tooSlowAt;
  }

  /** The transcoding entry in use. */
  get entry(): ResolvedTarget {
    return this.chain[this.chainPos];
  }

  /** The latest run is this server's processor's, also when a card's entry fell back to that. */
  private get onCpuHere(): boolean {
    return this.info?.hwAccel === 'none' && !this.entry.workerId;
  }

  /** The latest run is a graphics card's. */
  private get onCard(): boolean {
    return this.hw !== 'none' && !!this.info && this.info.hwAccel !== 'none';
  }

  /** The device that has the work, whichever entries it stands in. */
  private get device(): string {
    return this.onCpuHere ? 'local:cpu' : this.entry.physicalKey;
  }

  /**
   * Who makes the run that has just begun, as far as its stream header can depend on that: the encoder and its FFmpeg, the machine
   * and its entry in the list (in this order: see sentBy), the size, and the ways round what has failed there. Not the faster
   * setting, which changes nothing about the header.
   */
  private get maker(): string {
    const { entry: { entryId, workerId }, info, film } = this;
    return JSON.stringify([
      info?.videoCodec, workerId ? workerFfmpegVersion(workerId) : ffmpegVersionString(), this.device, entryId,
      film?.heightLimit, this.toneMapOverride, this.toneMapAlgorithmOverride, this.gpuOverlayOverride, this.decodeOverride,
    ]);
  }

  /** The system of the computer that has the work: a worker says its own in its hardware report. */
  private get platform(): string {
    const { workerId } = this.entry;
    return (workerId ? workerReport(workerId)?.platform : null) ?? process.platform;
  }

  get segmentExt() {
    return this.segmentType === 'fmp4' ? 'm4s' : 'ts';
  }

  start(fromSegment = 0) {
    const film = this.film;
    if (film) return this.startFilm(film, fromSegment);
    this.stopProcess();
    // Live: take in the last segments the run that ended listed, before the numbering moves on; then clear out what
    // earlier runs left behind (a fallback restart included).
    if (this.opts.mode === 'live') this.liveSync();
    this.startNumber = fromSegment;
    if (this.opts.mode === 'live' && fromSegment > 0) this.sweepLiveSegments();
    // The player asks for this segment next: don't let the throttle see a far-ahead encoder before it does.
    this.lastRequested = fromSegment;
    this.latestKnown = fromSegment - 1;
    this.run(fromSegment);
    if (this.opts.mode === 'live' && this.opts.liveResume) this.watchLive();
  }

  /** What the dashboard says of who has the work: its computer and its entry of the list, and why it has gone on there, if something has failed. */
  private whoConverts(hwAccel: string): Pick<TranscodeInfo, 'hwFallback' | 'computer' | 'target'> {
    const { workerId, label } = this.entry;
    return {
      hwFallback: this.fallbackReason, ...(workerId ? { computer: workerName(workerId) } : {}),
      ...(getSettings().transcoding.mode === 'advanced' && (hwAccel !== 'none' || workerId) ? { target: label } : {}),
    };
  }

  /** Start the converter at a part (the run before it has been stopped). */
  private run(fromSegment: number) {
    const film = this.film;
    this.exited = false;
    this.failed = null;
    this.inputFailure = null;
    this.stderr = '';
    this.runStartedAt = Date.now();
    const seg = this.segmentSeconds;
    const opts = {
      ...this.opts, startSec: this.opts.mode === 'transcode' ? this.opts.startSec + fromSegment * seg : this.opts.startSec,
      ...(film ? { settings: film.settings } : {}),
    };
    const e = this.entry;
    const { args, info } = buildArgs(opts, this.dir, this.opts.mode !== 'remux' ? fromSegment : 0, {
      hw: this.hw, codec: this.codec, toneMap: this.toneMapOverride, toneMapAlgorithm: this.toneMapAlgorithmOverride, segmentType: this.segmentType, decode: this.decodeOverride,
      gpuOverlay: this.gpuOverlayOverride,
      // A worker takes only the options it knows: its run is ended from here (step()), and its uploads have fixed names.
      ...(film && !e.workerId ? { stopBefore: film.stopBefore, run: film.runs } : {}),
      ...(film?.faster ? { preset: FASTER_PRESET } : {}),
      ...(film ? { heightLimit: film.heightLimit } : {}),
      ...(e.entryId !== SOFTWARE_ENTRY && (this.hw !== 'none' || e.workerId) ? {
        device: {
          vaapiDevice: e.vaapiDevice, gpuIndex: e.gpuIndex, qsvApi: e.qsvApi, method: e.method, encoderProfile: e.encoderProfile,
          ...(e.workerId ? { caps: workerCaps(workerReport(e.workerId)) } : {}),
        },
        platform: this.platform,
      } : {}),
    });
    this.usedHwDecode = args.includes('-hwaccel');
    const last = this.info;
    this.info = { ...info, ...this.whoConverts(info.hwAccel), ...(film?.notes.size ? { notes: [...film.notes.values()] } : {}) };
    if (last && (['videoCodec', 'toneMap', 'toneMapAlgorithm', 'height', 'computer'] as const).some((what) => last[what] !== this.info![what])) this.onInfoChange?.();
    if (info.hwAccel !== 'none' || this.opts.hasVideo && !this.opts.videoCopy) {
      this.takePlace(this.onCpuHere ? { ...softwareTarget(), entryId: e.hw === 'none' ? e.entryId : SOFTWARE_ENTRY } : e);
    }
    const remote = e.workerId ?? null;
    const { mode } = this.opts;
    const way = usableWay(config.ffmpeg, (!remote && mode !== 'live' && conversionTest.pause) || pauseWay({ platform: process.platform, remote: !!remote, mode }));
    const start = converterStart(args, way);
    // The input URL can carry provider credentials (user:pass@, Xtream paths, tokens): scheme and host only.
    log.debug(`ffmpeg ${redactUrl(start.args.join(' '))}`);
    if (!remote) conversionBegins();
    // Run in the session folder: ffmpeg writes the fMP4 init segment (-hls_fmp4_init_filename) relative to its working
    // directory when the playlist path uses backslashes (Windows), so it landed in the program folder (Permission
    // denied, or a stream that never starts) instead of next to the segments.
    const p: ProcLike = remote
      ? startRemoteJob(remote, this.id, args, { input: this.opts.input, outDir: this.dir, film: film ? this.uploads(film) : undefined })
      : converterSpawn.run(config.ffmpeg, start.args, { stdio: [start.stdin, 'ignore', 'pipe'], cwd: this.dir });
    this.proc = p;
    const { pause, said } = pausing(p, way, config.ffmpeg, () => filmTiming.now(), {
      name: `${film ? 'Conversion' : 'Transcode'} ${this.id}`, atWork: () => this.segmentExists(fromSegment), remote: !!remote,
    });
    this.pause = pause;
    p.stderr?.on('data', (d) => {
      const words = said(d.toString());
      // A run that was replaced (stopped, restarted) must not add its last words to the next run's.
      if (this.proc === p) this.stderr = (this.stderr + words).slice(-LAST_WORDS);
    });
    p.on('error', (e) => {
      if ((p as ChildProcess).pid === undefined) pause.end();
      if (film) {
        // (With a process id it has started: only a signal didn't get through.)
        if (this.proc === p && (p as ChildProcess).pid === undefined) this.notStarted(film, fromSegment, e);
        return;
      }
      this.failed = e.message;
      this.exited = true;
      // A process that never started emits no exit: release its slot here.
      if (this.proc === p) jobLoad.delete(this.id);
    });
    // (Who tells it catches what goes wrong here: every film of that worker is told.)
    p.on('line', () => {
      if (this.proc === p) this.step();
    });
    p.on('exit', (code, signal) => {
      pause.end();
      if (this.proc !== p) return;
      const ended = () => {
        if (!film) return this.runEnded(p, code, signal, fromSegment);
        if (this.proc !== p) return;
        film.over = { code, signal };
        this.step();
      };
      // Node can report the exit before the last of stderr is read, and a failed run is judged by what it said (a film's
      // also when it ends well): wait for the end of stderr (briefly) first.
      const err = !remote && (code !== 0 || film) && !this.killed ? (p as ChildProcess).stderr : null;
      if (err && !err.readableEnded && !err.destroyed) {
        let done = false;
        const go = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          ended();
        };
        const timer = setTimeout(go, 250);
        err.once('end', go);
        err.once('close', go);
        return;
      }
      ended();
    });
  }

  /**
   * From now on the device of this entry has the job to do (jobLoad): with each run, for its work can have changed since the last one,
   * and as soon as a film has moved. (What `info` says of its picture is still what the last machine made, until the next run.)
   */
  private takePlace(at: ResolvedTarget) {
    const { film: f, codec } = this;
    const o = this.optionsNow();
    jobLoad.set(this.id, {
      entryId: at.entryId, physicalKey: at.physicalKey, limitKey: at.limitKey, workerId: at.workerId, work: filmWork(o, { ...at, codec }), mbps: filmMbps(o),
      film: this.opts.film, prepared: () => this.holdUntil !== null, wanted: () => f?.wanted ?? true, atWork: () => !this.exited && !this.pause?.paused,
      live: this.opts.mode === 'live',
    });
  }

  /**
   * What the job is asked for, as it is now: in the codec in use, and a film with the settings that it began with, but no larger than it has
   * become, and with the faster setting if it has got that. What its device has to do goes by this (takePlace), and whether the next one can
   * take it (factsNow).
   */
  private optionsNow(): TranscodeOptions {
    const { film: f, form, codec, opts } = this;
    return {
      ...opts, form: form && { ...form, codec },
      ...(f ? { settings: f.settings, maxHeight: Math.min(opts.maxHeight ?? Infinity, f.heightLimit ?? Infinity), faster: f.faster } : {}),
    };
  }

  /** An ffmpeg run ended (a film's: filmRunEnded): fall back to the next hardware path, reconnect a live channel, or end the job. */
  private runEnded(p: ProcLike, code: number | null, signal: string | null, fromSegment: number) {
    if (this.proc !== p) return;
    this.exited = true;
    jobLoad.delete(this.id);
    const stalled = this.stallKilled;
    this.stallKilled = false;
    const failedRun = code !== 0 && !this.killed && !stalled && signal !== 'SIGKILL' && signal !== 'SIGTERM';
    // A run that could not open its input (or lost it) never got to the GPU: no hardware fallback (each step would ask
    // the source again, and the job would end up on the CPU), and the job stays on its entry. A worker reads its input
    // from this server, so a worker that can't still hands over to the next entry.
    const upstream = failedRun && !this.entry.workerId ? inputFailure(this.stderr, this.opts.input) : null;
    this.inputFailure = upstream;
    // ffmpeg's words can hold the input URL with provider credentials: logs, the dashboard and players get scheme + host.
    const msg = redactUrl(upstream ? describeInputFailure(upstream) : lastLines(this.stderr) || `ffmpeg exited with ${code}`);
    if (failedRun && !upstream && this.tryFallback(fromSegment, msg)) return;
    const live = this.opts.mode === 'live';
    if (upstream && live && this.latestSegment() < 0) {
      // A channel that never started: fail at once with the reason (the caller says why, or tries another tuner),
      // rather than reconnecting a moment later to a source that just refused.
      this.failed = msg;
      this.clearLiveTimers();
      log.debug(`Live ${this.logName}: did not start: ${msg}`);
      return;
    }
    // A live channel whose connection ended or stalled: reconnect instead of leaving viewers on a frozen picture.
    if (!this.killed && live && this.opts.liveResume && this.scheduleLiveRestart(stalled ? 'the channel stopped sending video' : code === 0 ? 'the provider ended the stream' : msg, upstream?.kind === 'http')) return;
    if (code !== 0 && !this.killed && signal !== 'SIGKILL' && signal !== 'SIGTERM') {
      this.failed = msg;
      // A live channel that gave up reconnecting has said so already.
      if (!(live && this.opts.liveResume)) log.warn(`Transcode ${this.logName} failed: ${msg}`);
    } else if (stalled && !this.killed) {
      this.failed = 'The channel stopped sending video';
    }
  }

  /** Live: no new segment for this long while ffmpeg runs = a stalled connection (ffmpeg would wait on it for ever). */
  private get liveStallMs() {
    return liveTiming.stallMs || Math.max(liveTiming.stallMinMs, this.segmentSeconds * 1000 * 5);
  }

  /** Live: notice a run that stopped producing segments, and kill it so the exit handler reconnects. */
  private watchLive() {
    if (this.liveWatch) return;
    this.liveProgressAt = Date.now();
    this.liveSeen = this.latestSegment();
    this.liveWatch = setInterval(() => {
      if (this.killed) return this.clearLiveTimers();
      const latest = this.latestSegment();
      if (latest > this.liveSeen) {
        this.trackLiveRate();
        this.liveSeen = latest;
        this.liveProgressAt = Date.now();
        this.liveRestarts = 0;
        return;
      }
      // Only a running process that has had its chance (a fresh run gets the same time to produce its first segment).
      if (!this.proc || this.exited || this.liveRestartTimer) return;
      if (Date.now() - Math.max(this.liveProgressAt, this.runStartedAt) < this.liveStallMs) return;
      log.warn(`Live ${this.logName}: no new video for ${Math.round(this.liveStallMs / 1000)}s, reconnecting`);
      this.stallKilled = true;
      try {
        this.proc.kill('SIGKILL');
      } catch {
        /* the exit handler still runs */
      }
    }, liveTiming.watchMs);
    this.liveWatch.unref?.();
  }

  private get logName() {
    return this.opts.label ? `"${this.opts.label}"` : this.id;
  }

  private get kind() {
    return this.opts.hasVideo ? 'video' : 'audio';
  }

  /**
   * Live: seconds of video made per second of clock time, over liveTiming.rateWindowMs. Below 0.9 every viewer's player
   * runs dry and stops to load every few seconds, and nothing else would say why: warn once, and say when it recovers.
   * Counted per run (a reconnect's gap is the stall watchdog's business) from the playlist, which has each finished
   * segment's real length. A window closes only once the playlist lists the newest segment file, so one seen a moment
   * before its playlist entry is not left out of the sum.
   */
  private trackLiveRate() {
    const r = this.liveRate;
    const now = Date.now();
    const lengths = this.liveSegmentLengths();
    const newest = Math.max(-1, ...lengths.keys());
    if (r.run !== this.runStartedAt) {
      Object.assign(r, { since: now, madeSec: 0, run: this.runStartedAt, counted: newest });
      return;
    }
    for (const [n, len] of lengths) if (n > r.counted) r.madeSec += len;
    r.counted = Math.max(r.counted, newest);
    const secs = (now - r.since) / 1000;
    if (secs * 1000 < liveTiming.rateWindowMs || newest < this.latestSegment()) return;
    const rate = r.madeSec / secs;
    Object.assign(r, { since: now, madeSec: 0 });
    if (rate < 0.9 && !r.slow) {
      r.slow = true;
      const hint = this.opts.videoCopy
        ? "check the tuner's signal or the provider"
        : this.info?.hwAccel === 'none'
          ? "turn on hardware transcoding (Admin → Server settings → Transcoding) or check the tuner's signal"
          : "check the tuner's signal, and what else the server's hardware encoder is busy with";
      log.warn(`Live ${this.logName}: only ${rate.toFixed(2)} s of ${this.kind} per second over the last ${Math.round(secs)}s, so players keep stopping to load; ${hint}`);
    } else if (rate >= 0.97 && r.slow) {
      r.slow = false;
      log.info(`Live ${this.logName}: keeping up again (${rate.toFixed(2)} s of ${this.kind} per second)`);
    }
  }

  /** Live: segment number → length in seconds, from the job's live playlist. */
  private liveSegmentLengths(): Map<number, number> {
    this.liveSync();
    return new Map(this.live.list.map((e) => [e.n, e.dur]));
  }

  /**
   * Live: take newly finished segments from ffmpeg's playlist into the job's own list, then move its window on: only
   * segments still on disk, the last LIVE_LIST_SIZE (more when that is under 3 target durations, RFC 8216 6.2.2, up to
   * LIVE_LIST_MAX).
   */
  private liveSync() {
    const l = this.live;
    let txt = '';
    try {
      txt = fs.readFileSync(path.join(this.dir, 'ff.m3u8'), 'utf8');
    } catch { /* not written yet */ }
    if (txt !== l.text) {
      l.text = txt;
      l.version = Number(txt.match(/#EXT-X-VERSION:(\d+)/)?.[1]) || l.version;
      for (const { n, seconds } of listedParts(txt)) {
        const last = l.tail;
        if (last && n <= last.n) continue;
        // A reconnected run starts its timestamps over; a skipped number is a segment never listed (a run killed while
        // writing it). Sequence numbers count on without a hole, so a segment keeps its number in every version.
        const e: LiveEntry = { n, seq: last ? last.seq + 1 : n, dur: seconds, disc: !!last && (n === this.startNumber || n !== last.n + 1) };
        l.list.push(e);
        l.tail = e;
        // The target duration covers every segment ever listed and never goes back down (players size their reloads
        // and their distance from the live edge on it).
        l.td = Math.max(l.td, Math.round(e.dur));
      }
    }
    l.td = Math.max(l.td, this.segmentSeconds);
    let drop = 0;
    for (let i = l.list.length - 1; i >= 0; i--) {
      if (!this.segmentExists(l.list[i].n)) {
        drop = i + 1;
        break;
      }
    }
    let total = l.list.slice(drop).reduce((a, e) => a + e.dur, 0);
    // Past LIVE_LIST_MAX the oldest listed segment would be one ffmpeg has taken off its list and may delete at any
    // moment: a player starting there got a 404.
    while (l.list.length - drop > LIVE_LIST_MAX || (l.list.length - drop > LIVE_LIST_SIZE && total - l.list[drop].dur >= 3 * l.td)) {
      total -= l.list[drop++].dur;
    }
    if (!drop) return;
    // Taking a discontinuity off the playlist moves the discontinuity sequence on (RFC 8216 6.2.2).
    l.discSeq += l.list.slice(0, drop).filter((e) => e.disc).length;
    l.list.splice(0, drop);
    this.sweepLiveSegments();
  }

  /**
   * Live: delete the segment files of earlier runs once they are a playlist's length behind it. ffmpeg's delete_segments
   * only removes its own run's, so every reconnect used to leave its last segments on disk until the channel stopped.
   */
  private sweepLiveSegments() {
    const below = Math.min(this.startNumber, (this.live.list[0]?.n ?? this.startNumber) - LIVE_KEEP_DELISTED);
    if (below <= this.live.sweptBelow) return;
    this.live.sweptBelow = below;
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    for (const f of names) {
      const m = f.match(/^seg(\d+)\.(?:ts|m4s)$/);
      if (!m || Number(m[1]) >= below) continue;
      try {
        fs.rmSync(path.join(this.dir, f), { force: true });
      } catch { /* still being sent (Windows): the folder goes when the job stops */ }
    }
  }

  /**
   * Live: restart ffmpeg after its connection ended, with a growing pause between attempts (one request to the source
   * each). Gives up (false) once the channel has produced nothing new for liveTiming.giveUpMs, so players get a clear
   * "stream ended" instead of a spinner; sooner (liveTiming.refusedGiveUpMs) when the source refuses it (`refused`: an
   * HTTP error, such as a tuner whose tuners are all taken), so players reconnect and can be sent to another tuner.
   */
  private scheduleLiveRestart(reason: string, refused = false): boolean {
    if (this.liveRestartTimer) return true;
    const latest = this.latestSegment();
    if (latest > this.liveSeen) {
      this.liveSeen = latest;
      this.liveProgressAt = Date.now();
      this.liveRestarts = 0;
    }
    const limit = refused ? Math.min(liveTiming.refusedGiveUpMs, liveTiming.giveUpMs) : liveTiming.giveUpMs;
    if (Date.now() - this.liveProgressAt > limit) {
      this.clearLiveTimers();
      log.warn(`Live ${this.logName}: giving up after ${Math.round(limit / 1000)}s without video (${reason})`);
      return false;
    }
    const delay = Math.min(liveTiming.restartMaxDelayMs, liveTiming.firstDelayMs * 2 ** this.liveRestarts);
    this.liveRestarts++;
    this.restarts++;
    log.info(`Live ${this.logName}: ${reason}; reconnecting in ${Math.round(delay / 1000)}s`);
    this.liveRestartTimer = setTimeout(() => {
      this.liveRestartTimer = null;
      if (this.killed) return;
      this.start(Math.max(this.latestSegment() + 1, this.startNumber));
    }, delay);
    this.liveRestartTimer.unref?.();
    return true;
  }

  private clearLiveTimers() {
    if (this.liveWatch) clearInterval(this.liveWatch);
    if (this.liveRestartTimer) clearTimeout(this.liveRestartTimer);
    this.liveWatch = null;
    this.liveRestartTimer = null;
  }

  /** Live: ffmpeg is down but reconnecting; the job still serves its viewers. */
  get reconnecting(): boolean {
    return !!this.liveRestartTimer;
  }

  /**
   * Counts as a conversion at work. A film job keeps its place from its first start on, also while it waits between two
   * runs, until it is stopped or no run can follow (giveUpPlace); any other job is done when its converter is.
   */
  get busy(): boolean {
    return this.film ? this.film.begun && !this.film.done && !this.killed : !this.exited;
  }

  /** The job will produce nothing more: stopped, failed, or (not reconnecting) ffmpeg has exited. */
  get ended(): boolean {
    return this.killed || !!this.failed || (this.exited && !this.reconnecting);
  }

  /**
   * Transcodes that fail to start (or die in the first seconds) are retried, one step at a time, staying on the hardware
   * as long as possible:
   *  0. a chosen tone-mapping curve → the path's default curve (also for CPU transcodes);
   *  1. subtitles burned in on the GPU → on the CPU;
   *  2. GPU tone-mapping → CPU tone-mapping;
   *  3. hardware decoding → CPU decoding with the same hardware encoder (same codec, so also after segments were served);
   *  4. HEVC/AV1 → H.264 on the same hardware (only while nothing of the stream has been served, or with a header for each
   *     part), with its own decoder again, so that step 3 can follow once more;
   *  5. the next entry of the list (moveOn).
   * A film goes straight on to that when NVIDIA has no free place for it, and when its card is set aside by now or it had to leave that
   * in another session. `unread`: the run couldn't read its film, or lost its connection, so no card is to blame; when it had worked
   * for a while the same device goes on, however often that happens. Returns true when restarted.
   */
  private tryFallback(fromSegment: number, msg: string, unread = false): boolean {
    if (!this.info) return false;
    const { film: f, proc, entry, onCard } = this;
    // (A converter that couldn't be started has shown nothing, nor has one whose run the worker's relay has ended.)
    if (f && !onCard && proc && !proc.notRun) clearSuspects(this.opts.input, cardsOf(entry.workerId), this.id);
    // A film's folder also holds the parts of earlier runs: only what this run made counts.
    const latest = this.film ? this.film.made : this.latestSegment();
    const produced = latest >= fromSegment;
    // What a film's run has worked: it can have stood still for longer than that before it failed.
    const early = Date.now() - this.runStartedAt - (this.film ? this.pause?.pausedMs() ?? 0 : 0) < 10000;
    // A remote worker that went away (or was never there): nothing is wrong with the command, so carry on with the next
    // entry from the next segment, however far the stream got.
    const workerLost = !!entry.workerId && /worker disconnected|is offline/.test(msg);
    if (produced && !early && !workerLost && (unread || !(f?.failedLate && onCard))) {
      if (f && !unread) f.failedLate = true;
      return false;
    }
    const resumeAt = produced ? latest + 1 : fromSegment;
    const retry = (reason: string) => {
      this.fallbackReason = `${reason}: ${msg}`.slice(0, 300);
      log.warn(`Transcode ${this.logName}: ${this.fallbackReason}`);
      this.start(this.dropUnsent() ? this.film!.asked : resumeAt);
      return true;
    };
    // Switching codec mid-stream would not match the one init that the player already has for all segments. (Of a film in Auto it can
    // have it from an earlier job of this quality. As long as it has none, what a film's runs have made is thrown away: dropUnsent.)
    const codecSwitchOk = this.headerPerPart || (f ? !this.headerMemory.sent : !produced && !this.initServed);
    const noPlace = noFreePlace(this.stderr);
    const cardFailed = this.canBeTheCard(proc, unread);
    // (When the film began there may have been nobody else.)
    if (onCard) this.askAnew();
    if (f && onCard && (noPlace || (this.hasOthers(f) && (deviceAside(entry) || avoidedIn(this.opts.input, entry.physicalKey) !== null)))) {
      return this.moveOn(resumeAt, msg, codecSwitchOk, cardFailed);
    }
    // A curve the filter build doesn't accept (e.g. an older libplacebo without the ST 2094 curves).
    if (!workerLost && this.info.toneMap && this.toneMapAlgorithmOverride === undefined && toneMapAlgorithmFor(this.opts.videoRange, this.film?.settings ?? getSettings().transcoding) !== 'auto') {
      this.toneMapAlgorithmOverride = 'auto';
      return retry(`${this.info.toneMap} tone-mapping curve ${this.info.toneMapAlgorithm ?? ''} failed, used the default curve`);
    }
    // The other ways are a graphics card's. A CPU has none of them, and a worker that is gone can't try any.
    if (workerLost || !onCard) return this.moveOn(resumeAt, msg, codecSwitchOk);
    if (this.info.subtitleOverlay === 'gpu' && this.gpuOverlayOverride === undefined) {
      this.gpuOverlayOverride = false;
      return retry(`${this.hw} subtitle overlay failed, burned in on the CPU`);
    }
    const gpuToneMap = isHwToneMap((this.info.toneMap ?? null) as ToneMapPath | null, this.hw, this.platform);
    if (gpuToneMap && this.toneMapOverride === 'auto') {
      this.toneMapOverride = 'software';
      return retry(`${this.hw} ${this.info.toneMap} tone-mapping failed, used CPU tone-mapping`);
    }
    if (this.usedHwDecode && this.decodeOverride !== false && this.entry.softwareDecode) {
      this.decodeOverride = false;
      return retry(`${this.hw} hardware decoding failed, decoded on the CPU and encoded with ${this.hw}`);
    }
    // (Every card that makes HEVC or AV1 makes H.264, so that is tried also where the entry's settings leave it out.) It may have
    // been the codec alone that failed, so the card's own decoder gets another try: otherwise the CPU would read the whole film.
    // Tone mapping and subtitles stay as they were found.
    if (this.codec !== 'h264' && codecSwitchOk) {
      const failedCodec = this.codec;
      this.codec = 'h264';
      this.decodeOverride = this.entry.cpuDecode ? false : undefined;
      fs.rmSync(path.join(this.dir, 'init.mp4'), { force: true });
      return retry(`${this.hw} ${failedCodec.toUpperCase()} encoding failed, used ${this.hw} H.264`);
    }
    return this.moveOn(resumeAt, msg, codecSwitchOk, cardFailed);
  }

  /** Whether the run that has just failed can have failed because of its card: it worked on one, and nothing that it has said gives another reason. */
  private canBeTheCard(proc: ProcLike | null, unread: boolean): boolean {
    return this.onCard && !!proc && !proc.notRun && !unread && !noFreePlace(this.stderr) && !DAMAGED.test(this.stderr);
  }

  /** The latest run reads its film over HTTP: from a provider, or on a worker, which gets it from this server. */
  private overHttp(f: FilmState): boolean {
    return f.remote || !path.isAbsolute(this.opts.input);
  }

  /** The run couldn't read its film to the end, or lost its connection, as far as it or its worker has said so. */
  private lostItsFilm(f: FilmState, proc: ProcLike | null): boolean {
    return SOURCE_LOST.test(this.stderr) || !!proc?.sourceLost || (this.overHttp(f) && CONNECTION_LOST.test(this.stderr));
  }

  /**
   * On to the next transcoding entry (another GPU, the same GPU with other settings, or a CPU), unless this one says stop.
   * `cardFailed`: as far as anybody knows it was this film's card, and nothing else.
   */
  private moveOn(resumeAt: number, msg: string, codecSwitchOk: boolean, cardFailed = false): boolean {
    if (this.film) return this.moveFilm(this.film, resumeAt, msg, cardFailed);
    if (this.entry.onFailure === 'stop') return false;
    const next = this.nextEntry(codecSwitchOk);
    if (next < 0) return false;
    this.moveTo(next, msg);
    this.start(resumeAt);
    return true;
  }

  /**
   * moveOn for a film. Where it can simply go on it does so at once. When there is another machine, but not such a one, what is in
   * hand decides what becomes of it (lookAtMachine). false: there is none, so the same device is tried again. `lastTry`: not any more, it
   * has had all its tries.
   */
  private moveFilm(f: FilmState, resumeAt: number, msg: string, cardFailed: boolean, lastTry = f.rule.isLast(msg)): boolean {
    this.askAnew();
    if (!this.hasOthers(f, lastTry)) return false;
    f.machines.failedOn.add(this.entry.physicalKey);
    // (Before anything is moved: it is about the machine in use.)
    if (cardFailed) this.suspectCard(f, msg);
    this.listItsProcessor();
    const next = this.nextMachine(f);
    if (next?.how === 'yes') {
      this.moveToNext(next, msg);
      // What has failed before says nothing about that machine: it gets all of its tries.
      f.rule.ok();
      // With one header it begins anew there (dropUnsent).
      this.start(this.oneHeader ? f.asked : resumeAt);
      return true;
    }
    f.lastWords = msg;
    this.leaveMachine(f, 'failed');
    return true;
  }

  /** The film leaves this card, which failed at the part after its newest one. Whoever makes that part shows that it was the card (cardsAside.ts). */
  private suspectCard(f: FilmState, why: string) {
    const { entry: { label, physicalKey: key, workerId, hw, method, placeOnly }, opts: { input } } = this;
    const part = f.made + 1;
    const report = workerId ? workerReport(workerId) : getDetectReport(false);
    const suspected = suspect({
      key, hwAccel: hw, name: method?.deviceName ?? HW_LABELS[hw], driverVersion: method?.driverVersion ?? null, pciId: modelOf(method, report), why, film: input,
      // (An entry can name a card that no report says anything about.)
      deviceKey: method ? method.deviceKey ?? null : placeOnly ? null : key.slice(cardsOf(workerId).length),
      reportRanAt: report?.ranAt ?? null, computer: workerId && workerName(workerId),
    }, input, this.secondOf(f, part), this.id);
    const what = suspected ? `is suspected, until another device has made part ${part}` : 'isn\'t suspected, for the processor of its computer has failed in this film as well';
    log.debug(`Conversion ${this.id}: ${label} (${key}) ${what}: ${why}`);
  }

  /**
   * The processor that goes on when the worker's card in use has failed, and that the list hasn't got yet. null: there is none, or the film
   * has had to leave it a moment ago. (Nor when the list has just been made anew: askAnew. What isn't in it takes no film now.)
   */
  private itsProcessor(): ResolvedTarget | null {
    const { entryId, workerId, hw } = this.entry;
    if (!workerId || hw === 'none' || this.byRule) return null;
    const processor = processorInPlaceOf(getSettings().transcoding, entryId, ...chainFacts({ ...this.opts, form: this.form }));
    if (!processor || this.chain.some((t) => t.physicalKey === processor.physicalKey) || avoidedIn(this.opts.input, processor.physicalKey) !== null) return null;
    return processor;
  }

  /** A worker's card has failed: its processor goes on before any other processor does. */
  private listItsProcessor() {
    const processor = this.itsProcessor();
    if (!processor) return;
    const before = this.chain.findIndex((t, i) => i > this.chainPos && t.hw === 'none');
    this.chain.splice(before < 0 ? this.chain.length : before, 0, processor);
  }

  /**
   * Before a run that is made in another way or elsewhere: with one header for all parts, and as long as this quality's player has none,
   * the new run's will be the one, and what has been made so far doesn't go with it. So that is thrown away, and the film begins anew,
   * at the part that the player will ask for (FilmState.asked). false: nothing of that holds, and the film goes on where it was.
   */
  private dropUnsent(): boolean {
    const { film: f } = this;
    if (!f || !this.oneHeader || this.headerMemory.sent) return false;
    // (What that device can make is known all the same.)
    this.partsStay(f);
    for (const run of f.parts.runs()) this.dropRun(f, run);
    return true;
  }

  /**
   * moveTo for the machine that nextMachine has found. The search never goes back (furtherDown), so those that it passed over because they are
   * full, or on a computer that takes no new film just now, stand behind all others from now on: when the film has to go on once more that can
   * be over. (Whether one of them counts then: hasOthers.)
   */
  private moveToNext({ pos, passed }: NextMachine, msg: string): void {
    for (const i of passed) this.passedOver.add(this.chain[i]);
    this.chain = [...this.chain.filter((_, i) => !passed.includes(i)), ...passed.map((i) => this.chain[i])];
    this.moveTo(pos - passed.length, msg);
  }

  /** On to this entry of the list, for the reason that the last one gave: that is said in the log and on the dashboard. Starts nothing. */
  private moveTo(pos: number, msg: string): void {
    const from = this.entry;
    const next = this.chain[pos];
    const toOwnCpu = next.hw === 'none' && !next.workerId;
    if (from.workerId || from.hw === 'none' || (next.workerId && next.hw === 'none')) {
      // (When it is too long, the failure's words are cut, not where the job went on.)
      const goesOn = `; continued on ${toOwnCpu ? "this server's CPU" : next.label}`;
      this.fallbackReason = `${from.label}: ${msg.trim()}`.slice(0, 300 - goesOn.length) + goesOn;
      log.warn(`Transcode ${this.logName}: ${this.fallbackReason}`);
    } else if (toOwnCpu) {
      log.warn(`Hardware transcode (${this.hw}) of ${this.logName} failed, retrying in software: ${msg}`);
      this.fallbackReason = `${this.hw} failed, used software: ${msg}`.slice(0, 300);
    } else {
      this.fallbackReason = `${from.label} (${this.hw}) failed, used ${next.label} (${next.hw}): ${msg}`.slice(0, 300);
      log.warn(`Transcode ${this.logName}: ${this.fallbackReason}`);
    }
    const place = this.places.get(next) ?? null;
    const odd = this.oddFirst?.entry === next ? this.oddFirst.odd : null;
    noteChoice(this.id, next, this.optionsNow(), `${whyThere(place, odd)}, in the place of ${from.label}`, place);
    this.hadToLeave(from);
    this.dropUnsent();
    this.switchTo(pos);
  }

  /**
   * On to this machine since the film does better there, not since anything has failed: nobody is warned, and what the dashboard said of a failure
   * before that is over. `why` and `place` (what the film has to spare there) are for the log. `note`: the film had to leave its machine, which a skip
   * never says. The dashboard gets that only when the film goes to another computer: it names the one that has it no more. Starts nothing.
   */
  private goTo(e: ResolvedTarget, why: string, note?: string, place: Pick<Place, 'toSpare'> | null = this.places.get(e) ?? null): void {
    noteChoice(this.id, e, this.optionsNow(), why, place);
    this.fallbackReason = null;
    if (note && this.film) {
      const { workerId } = this.entry;
      this.hadToLeave(this.entry);
      if (e.workerId !== workerId) {
        this.film.movedFrom = workerId;
        this.note(this.film, 'moved', note);
      }
    }
    this.dropUnsent();
    // (Those that it has left behind in a list stay behind: furtherDown. The same entry can be there as it was looked up at another time.)
    const before = this.chain.slice(0, this.chainPos);
    this.chain = [...before, e, ...this.chain.slice(before.length).filter((t) => !sameEntry(t, e))];
    this.switchTo(before.length);
  }

  /** The film is at this computer, or was a moment ago: that it has moved from there (goTo) is over. */
  private isBackAt({ workerId }: ResolvedTarget) {
    if (this.film?.notes.has('moved') && this.film.movedFrom === workerId) this.note(this.film, 'moved', null);
  }

  /** The film has had to leave this machine. A skip takes it back to one of such a kind, when that does it comfortably. */
  private hadToLeave(from: ResolvedTarget) {
    if (this.film) this.film.machines.leftKind = Math.min(this.film.machines.leftKind ?? 2, kindAt(from)) as Kind;
  }

  /**
   * The player goes on in this quality, and until now the film was at `from`, in another one. If it can't go on there it has had to leave that
   * machine, and nobody else says so: the job of the quality before only waited for it, and moves no more once its player has left it (lookAtMachine).
   */
  tookOver(from: ResolvedTarget) {
    this.isBackAt(from);
    if (this.film && !this.worksAt(from) && kindAt(from) < kindAt(this.entry)) this.hadToLeave(from);
  }

  /** Go on with this entry of the list: device and codec, and nothing left of the ways tried on the last one. Starts nothing. */
  private switchTo(pos: number): void {
    const { hw, cpuDecode } = this.chain[pos];
    const nextCodec = this.codecAt(this.chain[pos]);
    if ((nextCodec !== this.codec || hw === 'none') && !this.initServed) fs.rmSync(path.join(this.dir, 'init.mp4'), { force: true });
    this.chainPos = pos;
    this.hw = hw;
    this.codec = nextCodec;
    this.toneMapOverride = 'auto';
    this.toneMapAlgorithmOverride = undefined;
    this.gpuOverlayOverride = undefined;
    this.decodeOverride = cpuDecode ? false : undefined;
    if (this.film) {
      this.film.headerMissed = this.film.failedLate = this.film.isBack = false;
      this.film.lostThere = 0;
      this.isBackAt(this.entry);
    }
    if (!this.info) return;
    // (Its next run can be hours away, when its viewer has paused. The dashboard doesn't name a computer until then that has it no more.)
    const { computer: _computer, target: _target, ...info } = this.info;
    this.info = { ...info, hwAccel: hw, ...this.whoConverts(hw) };
    this.onInfoChange?.();
  }

  /** What an entry of the list would go on in. (Not every one may and can make H.264: nextEntry.) */
  private codecAt({ hw, codec }: ResolvedTarget): TranscodeVideoCodec {
    return hw === 'none' || this.filmStaysH264 ? 'h264' : codec;
  }

  /** Whether the film goes on by what everybody has to spare, whatever it began with: only one that a worker could convert. Else its list decides. */
  private get byRule(): boolean {
    return !!this.film && remoteEligible(this.opts) && filmUsesRule(getSettings().transcoding, this.film.machines.helped);
  }

  /** What is asked for this film where it goes by that: it is playing, and has its own work, place and memory already. `at`: where it is. */
  private asPlaying({ workerId }: ResolvedTarget): Asked {
    const { machines } = this.film!;
    return { leaving: this.itself, playing: true, room: roomHere(this.itself), helped: machines.helped, at: workerId, without: (key) => hasFailedOn(machines, key) };
  }

  /**
   * Whenever a film looks for its next machine by what everybody has to spare, the rest of its list is made anew first: what was second when it
   * began can have the most to do by now. Never in it are the device that the film is on, and those where it has failed since it last finished a
   * part, not even when nobody else takes it: a film with a damaged place would go round among them without end. (Any other list stays in the
   * order that it had when the film began.)
   */
  private askAnew(): void {
    // (Somebody can have gone over to a list since that was asked last: what everybody had to spare then isn't why the film goes anywhere now.)
    this.places = new Map();
    this.oddFirst = null;
    if (!this.byRule) return;
    const { entry } = this;
    const asked = this.asPlaying(entry);
    const without = (key: string) => key === entry.physicalKey || asked.without!(key);
    const places = new Map<ResolvedTarget, Place>();
    const { chain, odd } = buildChain(getSettings().transcoding, ...this.factsNow({ ...asked, without, places }));
    // (This server's processor is put in when nobody takes a film, wherever that has failed.)
    this.chain = [entry, ...chain.filter((e) => !without(e.physicalKey))];
    this.chainPos = 0;
    this.places = places;
    this.oddFirst = { entry: chain[0], odd };
  }

  /**
   * It can go on elsewhere without a stop, whoever that is: not with one header for all parts. In Auto such a quality can as long as its player has no
   * header of it.
   */
  private get movesFreely(): boolean {
    return !this.oneHeader || (!!this.opts.adaptive && !this.sentBy);
  }

  /**
   * The converter begins anew, after a skip or for another quality, and the film is at `own`: where it goes on instead, by what everybody has to
   * spare (share.ts atSkip). null: there. Never at a machine that it avoids.
   */
  private betterPlace(own: ResolvedTarget): { entry: ResolvedTarget; place: Place } | null {
    const { movesFreely } = this;
    const { leftKind } = this.film!.machines;
    const asked = this.asPlaying(own);
    const [request, facts] = this.factsNow(asked);
    // (That it has had to leave its own machine once says nothing against it now.)
    const avoided = (key: string) => key !== own.physicalKey && facts.avoided!(key);
    const takers = takersByRule(getSettings().transcoding, request, { ...facts, avoided });
    const takesNew = takers.some((e) => sameEntry(e, own)) && (own.workerId !== null || !!asked.room);
    const movedAway = leftKind !== null && leftKind < kindAt(own);
    return inPlaceOf(own, takers.filter((e) => !sameEntry(e, own) && this.canTakeOver(e)), { takesNew, movedAway, movesFreely }, filmFacts(this.optionsNow(), asked));
  }

  /**
   * Before the run that begins after a skip, or when the player is back at this quality (`when`, for the log): whether the film goes on elsewhere from now
   * on. Then what has been made can be gone (dropUnsent).
   */
  private moveAtSkip(when: string): boolean {
    if (!this.byRule || !this.movesFreely) return false;
    const next = this.betterPlace(this.entry);
    if (!next) return false;
    this.places = new Map([[next.entry, next.place]]);
    this.goTo(next.entry, `${whyThere(next.place, null)}, ${when}`);
    return true;
  }

  /** The places further down the list. Not the last resort after this server's CPU as an entry of its own: that is the same one again. */
  private *furtherDown(): Generator<number> {
    for (let i = this.chainPos + 1; i < this.chain.length; i++) {
      if (this.chain[i].entryId !== SOFTWARE_ENTRY || this.entry.physicalKey !== 'local:cpu') yield i;
    }
  }

  /**
   * Whether an entry can make what the job is about. Never HEVC/AV1 into MPEG-TS segments: the segment type is fixed when the job
   * starts. Nor one that is there for HEVC or AV1 alone, for a film that stays in H.264.
   */
  private canTakeOver(t: ResolvedTarget): boolean {
    return !(this.filmStaysH264 && t.noH264) && !(this.segmentType === 'mpegts' && needsFmp4(this.codecAt(t)));
  }

  /**
   * Whether an entry counts as another machine for this film. Not one that can't make what a film in H.264 or MPEG-TS needs: a new
   * session couldn't use it either. With one header for all parts it may be that header alone which is in the way, and a new session
   * begins without it.
   */
  private couldTake(t: ResolvedTarget): boolean {
    return this.oneHeader || this.canTakeOver(t);
  }

  /**
   * A film that has failed here can go on at another machine, if need be in a new session. A worker's entry that it has passed over stands
   * behind the machine that would have been the last one, which must not lose its tries by that. So such an entry counts only while the
   * film could go on there just as well: the worker is there, takes it (offered) and has room, no other header is in the way, and its card
   * isn't set aside. After the last try here (`lastTry`) it is enough that the worker is there and takes it: better a full machine than none.
   * Any other entry counts also while its worker is away, but not while that is there and takes no new film. And a worker's card has its
   * computer's processor behind it, whether the list has got that yet or not.
   */
  private hasOthers(f: FilmState, lastTry = false): boolean {
    if (this.entry.onFailure === 'stop') return false;
    const others = [...this.furtherDown()].filter((i) => this.couldTake(this.chain[i]));
    const there = others.filter((i) => this.isThere(f, this.chain[i]));
    const offered = this.offered(there);
    const count = others.filter((i) => offered.includes(i) || !there.includes(i));
    if (count.some((i) => !this.passedOver.has(this.chain[i])) || this.itsProcessor()) return true;
    if (lastTry) return offered.length > 0;
    const full = this.fullThere(offered);
    return offered.some((i) => !full.includes(i) && this.goesOnAt(this.chain[i]) !== 'no' && !deviceAside(this.chain[i]));
  }

  /**
   * The next entry the job may move to after a failure: one producing the same codec (or any codec while nothing of the
   * stream was served, or with a header for each part), on a computer that is there and takes it (offered). -1 when there is none. (A film's:
   * nextMachine.)
   */
  private nextEntry(codecSwitchOk: boolean): number {
    const there = [...this.furtherDown()].filter((i) => isReachable(this.chain[i]));
    return this.offered(there).find((i) => this.canTakeOver(this.chain[i]) && (codecSwitchOk || this.codecAt(this.chain[i]) === this.codec)) ?? -1;
  }

  /**
   * Whether the film can go on at this entry of its list. It simply can in MPEG-TS and with a header for each part; and with one
   * header as long as this quality's player hasn't got that. Afterwards only a machine that writes the same one will do. That is
   * found out by trying ('compare', fitsHeader), and only where it is likely: the same encoder of the same FFmpeg, or of one that
   * nobody knows the version of.
   */
  private goesOnAt(t: ResolvedTarget): 'yes' | 'compare' | 'no' {
    if (!this.canTakeOver(t)) return 'no';
    const { sentBy } = this;
    if (!this.oneHeader || !sentBy) return 'yes';
    const version = t.workerId ? workerFfmpegVersion(t.workerId) : ffmpegVersionString();
    return encoderFor(t.hw, this.codecAt(t)) === sentBy.encoder && (!version || !sentBy.version || version === sentBy.version) ? 'compare' : 'no';
  }

  /** This entry wrote the one header that this quality's player has. (By now it can stand for another card, which wouldn't write the same.) */
  private wroteHeader(t: ResolvedTarget): boolean {
    return t.entryId === this.sentBy?.entryId && this.goesOnAt(t) !== 'no';
  }

  /**
   * In Auto the player comes back to a quality whose header it already has, and the list of the new job is in the order of now: by
   * load, or a card has room again. So the machine that wrote the header is put first, or without it the first one that may write
   * the same. Any other would only end in a start again, though nothing has failed. That is also why the machine that wrote it is in
   * the list when it is full (gpuSelect.ts planChain): it converts one film more than its limit for a while. The rest stays behind it
   * in its order, for when it fails (nextMachine looks further down only). When none seems to fit, the list stays as it is.
   */
  private fittingFirst(): void {
    if (!this.oneHeader || !this.sentBy) return;
    const wroteIt = this.chain.find((t) => this.wroteHeader(t));
    const first = wroteIt ?? this.chain.find((t) => this.goesOnAt(t) !== 'no');
    if (!first || first === this.entry) return;
    log.debug(`Conversion ${this.id}: begins at ${first.label}, which ${wroteIt ? 'wrote the header that its player has' : 'may write the header that its player has'}, not at ${this.entry.label}`);
    this.chain = [first, ...this.chain.filter((t) => t !== first)];
    this.switchTo(0);
  }

  /**
   * The one place that chooses where a film goes on: the first machine further down the list that is there, takes it (offered) and where it
   * simply can, else the first that may write the same header. None after one that wrote another: a second try would only cost time. A card
   * that was set aside since the film began counts only when there is no other machine, and a worker's entry that is full by now comes after
   * all others (fullThere), those where the film was too slow right before them (tooSlowThere). (It changes nothing in the list: while a film waits
   * for its worker it is asked every half second.)
   */
  private nextMachine(f: FilmState): NextMachine | null {
    if (f.gone?.why === 'header') return null;
    let maybe: NextMachine | null = null;
    const there = [...this.furtherDown()].filter((i) => this.isThere(f, this.chain[i]));
    const offered = this.offered(there);
    const inUse = offered.filter((pos) => !deviceAside(this.chain[pos]));
    const among = inUse.some((i) => this.couldTake(this.chain[i])) ? inUse : offered;
    const full = this.fullThere(among);
    const open = among.filter((i) => !full.includes(i));
    const slow = this.tooSlowThere(open);
    const later = there.filter((i) => full.includes(i) || slow.includes(i) || !offered.includes(i));
    for (const pos of [...open.filter((i) => !slow.includes(i)), ...slow, ...full]) {
      const how = this.goesOnAt(this.chain[pos]);
      if (how === 'no') continue;
      const next = { pos, how, passed: later.filter((i) => i < pos && this.goesOnAt(this.chain[i]) !== 'no') };
      if (how === 'yes') return next;
      maybe ??= next;
    }
    return maybe;
  }

  /**
   * These places in the list without those on another computer that takes no new film by now: never to help, paused, on battery, short of memory
   * (whyNothingNew, as at a start). The computer that the film is on isn't asked: it has the film already.
   */
  private offered(places: number[]): number[] {
    const theirs = places.filter((pos) => this.chain[pos].workerId && this.chain[pos].workerId !== this.entry.workerId);
    if (!theirs.length) return places;
    const [, facts] = this.factsNow();
    return places.filter((pos) => !theirs.includes(pos) || !whyNothingNew(this.chain[pos], facts));
  }

  /** Which of these places in the list are a worker's that is full by now, without this film. */
  private fullThere(places: number[]): number[] {
    const theirs = places.filter((pos) => this.chain[pos].workerId);
    if (!theirs.length) return [];
    const [, facts] = this.factsNow();
    return theirs.filter((pos) => isFull(this.chain[pos], facts));
  }

  /**
   * Which of these places in the list the film avoids since it was too slow there: as long as another one does it well enough. (Where films go by what
   * everybody has to spare the list is made like that already: gpuSelect.ts chainByRule.)
   */
  private tooSlowThere(places: number[]): number[] {
    const slow = places.filter((pos) => onlyTooSlowIn(this.opts.input, this.chain[pos].physicalKey));
    if (!slow.length || this.byRule) return [];
    const others = places.filter((pos) => !slow.includes(pos)).map((pos) => this.chain[pos]);
    return fasterInList(others, 0, filmFacts(this.optionsNow(), this.asPlaying(this.entry))) ? slow : [];
  }

  /** Whose work and place don't count when this film looks for its next machine. (By its id too: a film that nobody watches has no `film`.) */
  private get itself(): Leaving {
    return { film: this.opts.film, ending: (id) => id === this.id };
  }

  /**
   * What this film asks for when it looks for its next machine, and what is known of the devices: by what it is now, and without its own place, which
   * will be free. (The limit that it holds can be that of the next machine as well: a worker's processor in the place of its card, another NVIDIA
   * card of the same computer.)
   */
  private factsNow(asked: Asked = { leaving: this.itself }): [SelectionRequest, ChainDeps] {
    const [request, facts] = chainFacts(this.optionsNow(), (t) => this.wroteHeader(t), asked);
    return [request, { ...facts, load: jobLoad.view(this.itself) }];
  }

  /** A paused one is ended by this too, on every system: it doesn't have to go on first. */
  private stopProcess() {
    this.pause?.end();
    if (this.proc && !this.exited) {
      const p = this.proc;
      this.proc = null;
      try {
        p.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }
  }

  segmentPath(n: number) {
    return path.join(this.dir, `seg${n}.${this.segmentExt}`);
  }

  segmentExists(n: number) {
    return fs.existsSync(this.segmentPath(n));
  }

  /** Highest segment number fully written (ffmpeg writes seg N+1 only after N is complete, temp_file renames on completion). */
  latestSegment(): number {
    // Resume from the last segment found in this run instead of re-checking every file from the start of it
    // (late in a film that was thousands of synchronous stat calls per segment request).
    let n = Math.max(this.startNumber - 1, this.latestKnown);
    while (fs.existsSync(this.segmentPath(n + 1))) n++;
    this.latestKnown = n;
    return n;
  }

  /**
   * fMP4 init segment. ffmpeg rewrites init.mp4 on every (re)start, so once the first media segment of a run
   * exists (the init is complete by then) it is copied to a stable file that later requests get. (A film's runs have one each.)
   */
  async initSegment(ms?: number, signal?: AbortSignal): Promise<string> {
    if (this.film) return this.filmInit(this.film, ms ?? filmTiming.requestMs, signal);
    const stable = path.join(this.dir, 'init.served.mp4');
    const timeoutMs = ms ?? 45000;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (this.killed) throw streamStopped();
      if (fs.existsSync(stable)) {
        this.initServed = true;
        return stable;
      }
      const raw = path.join(this.dir, 'init.mp4');
      if (fs.existsSync(raw) && (this.latestSegment() >= this.startNumber || this.exited)) {
        fs.copyFileSync(raw, stable + '.tmp');
        fs.renameSync(stable + '.tmp', stable);
        continue;
      }
      if (this.failed) throw new Error(this.failed);
      if (this.exited && !this.killed && this.opts.mode === 'transcode' && !fs.existsSync(raw)) this.start(this.startNumber);
      await sleep(pollDelay(timeoutMs - (deadline - Date.now())));
    }
    throw new Error('Timed out waiting for stream to start');
  }

  /**
   * Wait for segment n, (re)starting the encoder when the request is outside the encoded window (a film: when step() says
   * so) for up to `ms`. `signal`: the player has given the request up.
   */
  async waitForSegment(n: number, ms?: number, signal?: AbortSignal): Promise<string> {
    if (this.holdUntil != null) this.release();
    if (this.film) return this.filmPart(this.film, n, ms ?? filmTiming.requestMs, signal);
    const timeoutMs = ms ?? 45000;
    this.lastRequested = n;
    this.throttle();
    const latest = this.latestSegment();
    const outside = n < this.startNumber || n > latest + 4;
    if (this.opts.mode === 'transcode' && outside && !this.segmentExists(n)) {
      // A stopped job never restarts (a late segment request after stop would leave a stray ffmpeg).
      if (this.killed) throw streamStopped();
      log.debug(`Seek: restarting transcode ${this.id} at segment ${n} (window ${this.startNumber}-${latest})`);
      this.start(n);
    }
    const deadline = Date.now() + timeoutMs;
    const t0 = Date.now();
    // VOD runs write segments with hls_flags temp_file (renamed into place once complete), so an existing segment is
    // a finished one; waiting for the next segment as well only added a whole segment of encoding to every start/seek.
    const ready = (k: number) => this.segmentExists(k) && (this.opts.mode !== 'live' || this.segmentExists(k + 1) || this.exited);
    while (Date.now() < deadline) {
      if (ready(n)) return this.segmentPath(n);
      if (this.killed) throw streamStopped();
      if (this.failed) throw new Error(this.failed);
      if (this.exited && !this.segmentExists(n)) {
        // The player has moved on (sought elsewhere) since this request: restarting here would encode from an old
        // position and pull the run away from where it is watching now.
        if (Math.abs(this.lastRequested - n) > SUPERSEDED_SEGMENTS) throw new HttpError(404, 'Segment no longer requested', 'segment_superseded');
        if (this.opts.mode === 'transcode' && !this.failed) {
          this.start(n);
        } else throw streamStopped();
      }
      await sleep(pollDelay(Date.now() - t0));
    }
    throw new Error('Timed out waiting for segment');
  }

  /** Pause ffmpeg when it is far ahead of the player, resume when the player catches up. */
  private throttle() {
    if (this.film) return this.step();
    const { pause } = this;
    if (!this.proc || this.exited || !pause?.works) return;
    if (this.holdUntil != null) {
      if (this.latestSegment() >= this.holdUntil) pause.set('prepared', true);
      return;
    }
    // On Windows copied video in play runs on to its end at full speed, as it always has.
    if (this.opts.mode === 'remux' && pause.way === 'keys') return;
    const ahead = this.latestSegment() - this.lastRequested;
    if (ahead > 45) pause.set('ahead', true);
    else if (ahead < 20) pause.set('ahead', false);
  }

  tick() {
    this.throttle();
  }

  /** The player fetched segment `n` (remux / live: served straight from disk), for the throttle. */
  requested(n: number) {
    this.lastRequested = n;
    this.throttle();
  }

  /**
   * Instant play (playback.ts warm jobs): encode up to segment `segment`, then pause until `release()` — the first
   * segments are ready when the user presses Play, without encoding a film nobody may watch. Polled through tick().
   */
  hold(segment: number) {
    this.holdUntil = segment;
    this.throttle();
  }

  /** End a hold(): the job belongs to a playback session now and runs (and is throttled) normally. */
  release() {
    this.holdUntil = null;
    this.setHold('prepared', false, 'Play has taken it over');
    if (this.leaveRoom) wakeRoom();
  }

  /**
   * Wait until ffmpeg's playlist lists a segment. Live: until the job's playlist lists two segments and `minSeconds` of
   * media (a player that starts on the only segment listed has nothing in hand when the next one is a moment late, and
   * AVPlayer has no hold to cover it; a copied channel's first segment can be 4 s or more on its own), or whatever there
   * is once the channel can make no more or the time is up.
   */
  async waitForPlaylist(timeoutMs = 30000, minSeconds = 0): Promise<string> {
    const p = path.join(this.dir, 'ff.m3u8');
    const deadline = Date.now() + timeoutMs;
    const t0 = Date.now();
    while (Date.now() < deadline) {
      if (this.opts.mode === 'live') {
        this.liveSync();
        const { list } = this.live;
        if (list.length && ((list.length >= 2 && list.reduce((a, e) => a + e.dur, 0) >= minSeconds) || this.ended)) return p;
      } else if (fs.existsSync(p) && fs.readFileSync(p, 'utf8').includes('#EXTINF')) return p;
      if (this.killed) throw streamStopped();
      if (this.failed) throw new Error(this.failed);
      if (this.exited && !fs.existsSync(p)) throw new Error('Transcoder stopped before producing output');
      await sleep(pollDelay(Date.now() - t0));
    }
    // A copied channel whose keyframes are 15 s or more apart (a radio station's still picture) makes no second segment
    // in time: it starts on the one it has rather than failing.
    if (this.opts.mode === 'live' && !this.killed) {
      this.liveSync();
      if (this.live.list.length) return p;
    }
    throw new Error('Timed out waiting for stream to start');
  }

  /* ------------------------------ film jobs ----------------------------- */

  /**
   * A film's run from `fromSegment`: the job's first start, or a fallback in the middle of a run. It ends before the
   * next finished part.
   */
  private startFilm(f: FilmState, fromSegment: number) {
    const has = (n: number) => f.parts.has(n);
    // A start at the very end of the film, or past it (a position in a longer copy), is one at its last part.
    const from = firstMissing(has, Math.min(fromSegment, f.total - 1), f.total);
    if (this.killed || from === null) return;
    // The player asks for this part next.
    if (!f.begun) f.asked = from;
    this.beginRun(f, from, firstFinished(has, from, f.total), f.begun ? 'fallback' : 'first');
    if (this.opts.film) this.leaveRoom ??= joinRoom({ view: (now) => this.roomView(now), hold: (why) => this.holdForRoom(why) });
  }

  /** The one place a film's run begins. */
  private beginRun(f: FilmState, from: number, stopBefore: number | null, why: 'first' | 'fallback' | 'skip' | 'next' | 'gap' | 'stuck' | 'retry' | 'faster' | 'smaller' | 'move') {
    // (A run that ended was looked at then.)
    if (f.begun && !this.exited) this.cutShort(f);
    this.partsStay(f);
    this.stopProcess();
    // The player is back at this quality, and the film went down to H.264 in another one meanwhile.
    if (this.filmStaysH264) this.codec = 'h264';
    log.debug(`Conversion ${this.id}: run from part ${from}${stopBefore !== null ? ` to ${stopBefore - 1}` : ''} (${why})`);
    f.begun = true;
    f.done = f.isBack = false;
    f.lookedAt = filmTiming.now();
    if (why === 'skip') f.lastSkipAt = f.lookedAt;
    // A provider may allow one connection at a time.
    if (!path.isAbsolute(this.opts.input)) this.stopAsking(f);
    f.parts.begin(++f.runs, from, stopBefore);
    // The last part of the run before is whole when it was there at the last look (checkDisk) and that run's list says so. Not
    // one that has got its name since, or gets it only after this: a run that is being ended can still be at that.
    if (f.parts.has(f.made) && listedWhole(this.listOf(f), f.made, f.limits.seconds, f.total)) f.whole.add(f.made);
    f.parts.emptyAt = f.emptySince = null;
    f.over = f.gapSince = null;
    f.partMs = f.quietMs = f.slowestMs = f.sinceFirstMs = f.stoodMs = 0;
    f.untimed = f.untimedAll = false;
    f.comingIn = null;
    f.nextWhy = null;
    // How fast it was on another device, or with another setting, says nothing about this run.
    if (f.way !== this.way) {
      this.takeShown(f);
      f.showsOf = null;
    }
    for (const meter of [f.speed, f.all]) if (f.way === this.way) meter.newRun(); else meter.reset();
    f.way = this.way;
    f.stopBefore = stopBefore;
    f.made = f.shown = from - 1;
    f.remote = !!this.entry.workerId;
    f.machines.helped ||= f.remote && mayHelp(getSettings().transcoding, this.entry.workerId!);
    // (It is back at such a kind of machine.)
    if (f.machines.leftKind !== null && kindAt(this.entry) <= f.machines.leftKind) f.machines.leftKind = null;
    f.files = runFiles(f.runs, f.remote);
    this.startNumber = from;
    this.latestKnown = from - 1;
    TranscodeJob.films.add(this);
    if (!TranscodeJob.filmTimer) TranscodeJob.tickedAt = Date.now();
    TranscodeJob.filmTimer ??= setInterval(TranscodeJob.stepFilms, FILM_STEP_MS);
    TranscodeJob.filmTimer.unref?.();
    TranscodeJob.hearsOfHelpers ??= onHelperChange(() => {
      for (const { film } of TranscodeJob.films) if (film) film.stayedAt = null;
    });
    try {
      if (f.remote) this.clearList(f);
      this.run(from);
      f.device = this.device;
      f.makers.set(f.runs, this.maker);
      if (f.remote && this.segmentType === 'fmp4') f.headerToCome.set(f.runs, this.proc!);
    } catch (e) {
      // On Windows spawn itself throws while something else holds the converter's file, or without memory. Often nobody
      // above could catch it: the end of the run before starts this one.
      this.notStarted(f, from, e as Error);
    }
  }

  /** A worker's list has the same name every time: what an earlier run left says nothing about the next. */
  private clearList(f: FilmState) {
    try {
      fs.rmSync(path.join(this.dir, f.files.list), { force: true });
    } catch (e) {
      // On Windows something else can hold it for a moment. Without its code: "not permitted" would mean the converter (notStarted).
      throw new Error((e as Error).message, { cause: e });
    }
  }

  private static stepFilms(this: void) {
    for (const job of TranscodeJob.films) {
      try {
        job.step();
      } catch (e) {
        // One film's trouble must not keep the others from being looked after.
        job.failed = (e as Error).message;
        log.warn(`Transcode ${job.logName} failed: ${job.failed}`);
      }
    }
    TranscodeJob.tickedAt = Date.now();
  }

  /**
   * A film's converter: everything about it is decided here, on every request, when a run ends and every 500 ms, in this
   * order: which parts are new; what they show of its device's speed; whether it has plenty to spare; whether the disk is full;
   * whether each run's header fits; what the end of a run means; whether a run has lost its header; what becomes of the film when its
   * machine can't go on with it; whether it leaves a computer that takes no films just now; whether the run is stuck; whether it keeps
   * up with the film; which run there should be; who makes room for whom (that is decided for all films at once); whether it should
   * pause.
   */
  private step() {
    const f = this.film;
    if (!f?.begun || this.killed) return;
    keepAvoiding(this.opts.input);
    this.takeInParts(f);
    this.measureDevice(f);
    this.lookForPlenty(f);
    this.checkDisk(f);
    if (this.oneHeader) for (const run of f.parts.runs()) if (this.hasHeader(run)) this.fitsHeader(f, run);
    if (f.over) this.filmRunEnded(f, f.over);
    this.partsStay(f);
    // Given up: until the player asks for a part somewhere else (filmPart). A full disk: until there is room.
    if (!this.failed && !f.full) {
      this.lookForHeaders(f);
      this.lookAtMachine(f);
      // While its machine can't go on with it nobody can judge its run, and nothing starts.
      if (!f.gone) {
        this.leaveIfUnwelcome(f);
        this.restartStuck(f);
        this.keepUp(f);
      }
      this.chooseRun(f);
    }
    if (this.leaveRoom) lookAtRoom();
    if (!this.failed && !f.full) this.pace(f);
    this.giveUpPlace(f);
  }

  /**
   * When no run can follow the job leaves its place on the card (jobLoad) and in the counts (busy) to others: every part is
   * there from the player's place to the film's end, the film was given up, the disk is full, or the player has left this
   * quality. It takes one again with its next run: the player can go back to where parts are missing.
   */
  private giveUpPlace(f: FilmState) {
    if (f.done || !this.exited || f.leaving) return;
    const has = (n: number) => f.parts.has(n);
    const why = this.failed ? 'given up'
      : f.full ? 'the segment disk is full'
      : [...f.waiting].some((r) => r.n < f.total && !has(r.n)) ? null
      : firstMissing(has, f.asked, f.total) === null ? `finished from part ${f.asked} to the end`
      : !f.wanted ? 'the player has left this quality' : null;
    if (!why) return;
    f.done = true;
    jobLoad.delete(this.id);
    log.debug(`Conversion ${this.id}: no longer counts as at work (${why})`);
  }

  private runView(f: FilmState): RunView {
    const mine = (n: number) => n >= this.startNumber && n < (f.stopBefore ?? f.total) && !f.parts.has(n);
    return {
      running: !this.exited, start: this.startNumber, stopBefore: f.stopBefore, made: f.made, asked: f.asked, askedAt: f.askedAt, waiting: [...f.waiting].map((r) => r.n),
      arriving: this.proc?.arriving?.filter(mine) ?? [], gapSince: f.gapSince, now: filmTiming.now(), total: Math.min(f.total, f.asking?.n ?? Infinity), lastSkipAt: f.lastSkipAt, auto: f.wanted && !f.placeUnknown,
    };
  }

  /** Which parts the run has made since the last look, and how long it has been at the next. */
  private takeInParts(f: FilmState) {
    const now = filmTiming.now();
    // While the PC sleeps, or the server is held up, the converter doesn't get on either: no more than two looks count. And while its
    // worker is gone nobody knows what it does. (The look at the worker's return is still about the time before it.)
    const away = !!this.proc?.away || !!f.gone;
    const stood = this.pause?.pausedMs() ?? 0;
    const worked = this.exited || away ? 0 : Math.max(0, Math.min(now - f.lookedAt - (stood - f.stoodMs), 2 * FILM_STEP_MS));
    f.lookedAt = now;
    f.stoodMs = stood;
    f.partMs += worked;
    f.quietMs += worked;
    if (f.made >= this.startNumber) f.sinceFirstMs += worked;
    const lost = away || Date.now() - TranscodeJob.tickedAt > STOOD_STILL_MS;
    const unknown = lost || this.slowLine;
    f.untimed ||= unknown;
    f.untimedAll ||= lost;
    if (away) f.comingIn = now;
    if (f.over) f.parts.refresh();
    const first = f.made + 1;
    // On from the newest one: a part much further on is not this run's, but the last one of the run it took over from.
    for (let before = -Infinity; f.made > before; ) {
      before = f.made;
      f.made = f.parts.newest(before + 1, Math.min(f.stopBefore ?? f.total, before + 1 + NEW_PARTS));
    }
    // A worker doesn't stop by itself, and the upload of its last part can get lost: a part at or past the stop point in
    // its own list says that it got there.
    if (f.remote && f.stopBefore !== null && f.made < f.stopBefore - 1 && this.newestListed(f) >= f.stopBefore) f.made = f.stopBefore - 1;
    if (f.made >= first) {
      const count = f.made + 1 - first;
      f.slowestMs = Math.max(f.slowestMs, f.partMs / count);
      // (Not the run's first one, nor those found with it: opening the film is in that time.)
      if (!f.untimed && first > this.startNumber) {
        f.speed.part(f.partMs, count);
        if (!f.lent) f.spare.part(f.partMs, count);
        if (f.showsOf && !f.showsOf.mixed) {
          f.shows.part(f.partMs, count);
          f.showsOf.sure ||= path.isAbsolute(this.opts.input) && (!f.remote || !!this.proc?.waitsFor);
        }
      }
      if (!f.untimedAll && first > this.startNumber) f.all.part(f.partMs, count);
      if (f.comingIn !== null) f.comingIn = now;
      // The one being made now was begun in that time as well.
      f.untimed = unknown || f.comingIn !== null;
      f.untimedAll = lost || f.comingIn !== null;
      f.lent = false;
      if (f.showsOf) f.showsOf.mixed = false;
      f.partMs = f.quietMs = 0;
      f.stuck.delete(this.entry.physicalKey);
      f.lostThere = 0;
      f.nothingFrom = null;
    } else if (this.proc?.heardAt !== f.heardAt) {
      f.heardAt = this.proc?.heardAt;
      f.quietMs = 0;
    }
    // Nothing more waits there when nothing is on its way. (The worker can need a moment to try again.) And a part that takes this long
    // to arrive needn't have waited: a slow line would never count otherwise.
    if (f.comingIn !== null && now - f.comingIn >= (this.proc?.arriving?.length ? f.limits.seconds * 500 : 2 * FILM_STEP_MS)) f.comingIn = null;
    // Only a part that stays is progress, and the newest one may yet turn out to have been cut short (cutShort).
    if (!this.exited && (f.rule.failing || f.machines.failedOn.size) && (f.made > this.startNumber || (f.made === this.startNumber && this.listedAsWhole(f)))) this.progress(f);
  }

  /**
   * What the latest run has made whole shows who was to blame when another device failed there (cardsAside.ts placeMade). Its newest part may
   * have been cut short, so that one only counts when the run's own list has it at full length, also when the run is over. Full length is what
   * the file's own length leaves for it. The film's real end doesn't do, for a damaged film ends where it breaks off: that it is there at all
   * (cutShort leaves it, however short) shows nothing. So once that end is known only a part as long as the others is whole. A run that has
   * ended is judged first (filmRunEnded): when a processor has failed as well, nothing it has made since the last look counts against a card
   * of its computer.
   */
  private partsStay(f: FilmState) {
    if (f.over || f.made <= f.shown) return;
    const { input, durationSec } = this.opts;
    let last = f.made;
    if (isSuspected(input)) {
      const seconds = f.endKnown ? f.limits.seconds : Math.min(f.limits.seconds, durationSec! - this.secondOf(f, last));
      if (!listedWhole(this.listOf(f), last, seconds, Infinity)) last--;
      if (last > f.shown) placeMade(input, f.device, this.secondOf(f, f.shown + 1), this.secondOf(f, last + 1));
    }
    f.shown = last;
  }

  /** Where a part begins in the film, in seconds. */
  private secondOf(f: FilmState, part: number): number {
    return this.opts.startSec + part * f.limits.seconds;
  }

  /** The run has finished a part, so a row of failures is over, here and elsewhere; but not with one whose header isn't here (lookForHeaders). */
  private progress(f: FilmState) {
    if (!this.hasHeader(f.runs)) return;
    f.rule.ok();
    // (What the next machine would throw away is none: dropUnsent.)
    if (!this.oneHeader || this.headerMemory.sent) f.machines.failedOn.clear();
  }

  /** The run's own list so far, '' without one. A list that begins elsewhere is an earlier run's last upload. */
  private listOf(f: FilmState): string {
    try {
      const list = fs.readFileSync(path.join(this.dir, f.files.list), 'utf8');
      return Number(list.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/)?.[1]) === this.startNumber ? list : '';
    } catch {
      return ''; // nothing finished yet
    }
  }

  /** What tryFallback and keepUp can change about the converter. A part that comes late from a run of another way isn't taken any more. */
  private get way(): string {
    const { entryId, physicalKey } = this.entry;
    return [entryId, physicalKey, this.codec, this.toneMapOverride, this.toneMapAlgorithmOverride, this.gpuOverlayOverride, this.decodeOverride, this.film?.faster, this.film?.heightLimit].join();
  }

  /** What becomes of the uploads of a worker's run, the one that starts now (RemoteProcess.unwanted). */
  private uploads(f: FilmState): FilmUploads {
    const { way } = this;
    const { runs: run, files } = f;
    return {
      complete: () => this.listOf(f).includes('#EXT-X-ENDLIST'),
      has: (n) => f.parts.has(n),
      nameFor: (file) => (file === 'init.mp4' ? files.init : file),
      arrived: (n) => f.parts.arrived(n, run),
      tooLate: (n, list) => {
        if (this.killed) return 'the film was stopped';
        if (this.way !== way) return 'the film is converted in another way now';
        if (!this.hasHeader(run) && !f.headerToCome.has(run)) return 'its run has lost its header';
        if (f.fits.get(run) === false) return 'the player has another header';
        // The run at work gets there by itself. A finished part in its way would make it stop, and start again behind it.
        if (!this.exited && n > f.made + 1 && (f.stopBefore === null || n < f.stopBefore)) return 'the run at work makes it';
        return listedWhole(list, n, f.limits.seconds, f.total) ? null : 'its run\'s list doesn\'t give it as whole';
      },
    };
  }

  /** The size of a file of this job, null when it isn't there. undefined: that can't be told now (too many open files, a disk that is away). */
  private sizeOf(name: string): number | null | undefined {
    try {
      return fs.statSync(path.join(this.dir, name), { throwIfNoEntry: false })?.size ?? null;
    } catch {
      return undefined;
    }
  }

  /** Whether the stream header of a run is here; null: that can't be told now. (MPEG-TS has none; an empty one had no room on the disk.) */
  private hasHeader(run: number): boolean | null {
    if (this.segmentType !== 'fmp4' || this.film?.headers.has(run)) return true;
    const size = this.sizeOf(runFiles(run).init);
    if (size) this.film?.headers.add(run);
    return size === undefined ? null : !!size;
  }

  /** The newest part in the run's own list, -1 without one. */
  private newestListed(f: FilmState, list = this.listOf(f)): number {
    return listedParts(list).at(-1)?.n ?? -1;
  }

  /** Whether the run's own list has its newest part, and with the length it should have. */
  private listedAsWhole(f: FilmState): boolean {
    const list = this.listOf(f);
    return this.newestListed(f, list) >= f.made && !this.shortPart(f, list);
  }

  /**
   * The empty part with which a run ends past the end of the film: its list has it, 0 s long. null without one. (When the
   * disk was full the list is empty or gives the part a length, and a worker's may never have arrived.)
   */
  private pastEnd(f: FilmState, list = this.listOf(f)): number | null {
    const last = listedParts(list).at(-1);
    return last?.seconds === 0 ? last.n : null;
  }

  /**
   * The converter says nothing when the segment disk fills up. It leaves a part that is cut off, empty ones after it and
   * an empty list, and ends well. (Of a worker's run nothing is there at all: its uploads fail.) So the disk is asked when
   * there is a sign of that. When it is full, what was cut off is thrown away and nothing is started until there is room
   * again. The room that this has made doesn't count: a run would only fill it up once more.
   */
  private checkDisk(f: FilmState) {
    // (The list gets its name when it is complete, so one with nothing in it had no room. When only the list had none, the part
    // before it is whole: then the next one shows what is cut off.)
    // (One look at the list for all of this: it can come between two.)
    const list = f.parts.sawEmpty ? this.listOf(f) : '';
    const empty = f.parts.sawEmpty && f.parts.emptyAt !== this.pastEnd(f, list);
    if (!empty) f.emptySince = null;
    // Only the first part of a run can be past the end of the film, and never with a length in the list.
    const unlisted = empty && f.parts.emptyAt === this.startNumber && !this.exited && !f.over && this.newestListed(f, list) < f.parts.emptyAt && filmTiming.now() - (f.emptySince ??= filmTiming.now()) < LISTED_MS;
    const sign = (empty && !unlisted) || !!this.proc?.noRoom || NO_ROOM.test(this.stderr)
      || (!f.remote && ((this.sizeOf(f.files.list) === 0 && f.parts.size(f.made) % DISK_BLOCK === 0) || (f.over?.code === 0 && !this.listOf(f))));
    if (!sign && !f.full) return;
    const full = freeSpace.bytes(this.dir) < Math.max(DISK_FULL_BYTES, 4 * f.limits.seconds * (this.info?.bitrate ?? 0) * 125) + f.freed;
    if (full && !f.full) {
      f.full = true;
      // Once a run has been looked through for that, all of its parts are whole.
      const unseen = !this.exited || !!f.over;
      // What becomes of a run on a full disk says nothing about the film, nor about the converter.
      f.over = f.nothingFrom = null;
      this.endRun(f, 'the segment disk is full');
      f.freed = this.dropCutOff(f, unseen);
      if (!f.fullLogged) log.warn(`Transcode ${this.logName}: ${filmNotes.diskFull} (${this.dir}); it goes on when there is room`);
      f.fullLogged = true;
      this.note(f, 'disk', filmNotes.diskFull);
    } else if (!full && f.full) {
      f.full = false;
      f.freed = 0;
      log.debug(`Conversion ${this.id}: there is room on the segment disk again`);
      this.note(f, 'disk', null);
    } else if (!full && !this.listOf(f)) this.dropCutOff(f, false); // it was full a moment ago, or the system can't tell
    f.parts.emptyAt = f.emptySince = null;
  }

  /**
   * Throw away what a full disk has cut off, and answer how many bytes that was. Such a part ends where a block of the disk
   * does, as good as never a whole one. There can be two in a row: the list is written after each part, and when that comes
   * out empty the old one makes room for the beginning of the next part. With `sure` the last part that has anything in it
   * goes whatever its size.
   */
  private dropCutOff(f: FilmState, sure: boolean): number {
    // (A worker's part is written by this server, as a whole or not at all.)
    if (f.remote) return 0;
    const empty = f.parts.emptyAt ?? Infinity;
    let bytes = 0;
    let newest = this.startNumber - 1;
    for (let n = f.made, last = sure; n >= this.startNumber; n--) {
      const size = f.parts.size(n);
      if (size % DISK_BLOCK && !last) {
        newest = Math.max(newest, n);
        // Those before it are whole as well, unless there was room again for a moment.
        if (n < empty) break;
        continue;
      }
      if (size) last = false;
      bytes += size;
      f.parts.drop(n);
    }
    f.made = newest;
    return bytes;
  }

  /** Put a note on the dashboard, in the place of the last one about the same thing, or take that off (`info` is new with every run). */
  private note(f: FilmState, about: 'speed' | 'disk' | 'moved', text: string | null) {
    if (text === null) f.notes.delete(about);
    else f.notes.set(about, text);
    if (this.info) this.info = { ...this.info, notes: [...f.notes.values()] };
    this.onInfoChange?.();
  }

  /** The converter has ended by itself: it was done, the film is over, its source dropped out, or the run failed. */
  private filmRunEnded(f: FilmState, over: { code: number | null; signal: string | null }) {
    const from = this.startNumber;
    f.over = null;
    this.exited = true;
    log.debug(`Conversion ${this.id}: the run from part ${from} ended after part ${f.made} (${over.signal ?? over.code})`);
    const nothing = f.made < from;
    const nothingBefore = f.nothingFrom;
    f.nothingFrom = null;
    const short = this.cutShort(f);
    if (f.made >= from) this.progress(f);
    // With all its parts there, what the converter says on its way out doesn't matter.
    if (f.made >= (f.stopBefore ?? f.total) - 1) return;

    // Its worker is gone, or was when it came back without this run. (One that has said goodbye may end its converters first.) Nothing
    // has failed there: the film waits for it, or moves (lookAtMachine), and when it is there the next run begins at once.
    if (this.proc?.lost || this.workerGone(f)) {
      if (this.proc?.lostThere) f.lostThere++;
      return this.nextAtOnce(f);
    }

    // Something else ended it: that is no failure, but not to be repeated without end either.
    if (over.signal === 'SIGKILL' || over.signal === 'SIGTERM') {
      if (nothing) this.tryLater(f, `the converter was ended from outside (${over.signal})`);
      return;
    }
    const lost = this.lostItsFilm(f, this.proc);
    if (over.code !== 0) {
      const upstream = inputFailure(this.stderr, this.opts.input);
      // A worker reads its input from this server, so one that can't still hands over to the next entry.
      const judged = this.entry.workerId ? null : upstream;
      this.inputFailure = judged;
      // The converter's words can hold the input URL with provider credentials: logs and the dashboard get scheme + host.
      const msg = redactUrl(judged ? describeInputFailure(judged) : lastLines(this.stderr) || `ffmpeg exited with ${over.code}`);
      const unread = TRACK_GONE.test(this.stderr) || (this.entry.workerId ? !!this.proc?.sourceLost : UNREADABLE.test(this.stderr));
      // Neither the film nor the disk is the graphics card's fault.
      if (!judged && !unread && !this.proc?.noRoom && !NO_ROOM.test(this.stderr) && this.tryFallback(from, msg, lost || !!upstream)) return;
      return this.tryLater(f, msg, lost || (!!upstream && upstream.kind !== 'invalid'));
    }
    // It says that all went well. The next run shows whether the film goes on where this one stopped.
    if (short === 'kept' || (short === 'again' && !lost && !(this.overHttp(f) && BROKE_OFF.test(this.stderr)))) return;
    if (lost || short) return this.tryLater(f, short === 'differs' && !lost ? ENDS_ELSEWHERE : redactUrl(lastLines(this.stderr)) || NOT_READ, true);
    if (!nothing) return;
    // Nothing else shows that the film is over.
    if (from === 0 || f.stopBefore !== null || this.pastEnd(f) !== from) return this.tryLater(f, `the converter made nothing from part ${from} on`);
    if (nothingBefore?.n === from) return void this.filmEndsBefore(f, from, nothingBefore.file);
    // (Nothing can be said about a provider's file: another one may be there the next time.)
    f.nothingFrom = { n: from, file: path.isAbsolute(this.opts.input) ? lookAt(this.opts.input) : Promise.resolve(null) };
    // Once more, and at once: the half second between two starts is for skips.
    f.lastSkipAt = -Infinity;
  }

  /** The newest part in the run's own list, when it is shorter than planned. */
  private shortPart(f: FilmState, list = this.listOf(f)): { n: number; seconds: number } | null {
    return shortLastPart(list, f.limits.seconds, f.total);
  }

  /**
   * The run's last part, when it is shorter than planned: its source dropped out, so it is thrown away and made again
   * ('differs': not for the first time). As short as the last time means that there is no more to be had, and it stays.
   * (A worker's can be there before the one that comes before it.)
   */
  private cutShort(f: FilmState): 'again' | 'differs' | 'kept' | null {
    const last = this.shortPart(f);
    if (!last || last.n < this.startNumber || (last.n > f.made && (last.n >= (f.stopBefore ?? f.total) || !f.parts.has(last.n)))) return null;
    const before = f.short.get(last.n);
    const kept = !!before && Math.abs(before.seconds - last.seconds) < SAME_LENGTH_SECONDS;
    f.short.set(last.n, { seconds: last.seconds, kept });
    log.debug(`Conversion ${this.id}: part ${last.n} is only ${last.seconds} s long, ${kept ? 'as before: it stays' : 'made again'}`);
    if (kept) return 'kept';
    f.parts.drop(last.n);
    f.made = Math.min(f.made, last.n - 1);
    return before ? 'differs' : 'again';
  }

  /**
   * Twice in a row there was nothing from part `n` on: the film is over before it, whatever its file says. The file is
   * asked where exactly: a skip can go far past the end, and the next start should know (rememberEnd). Over HTTP a source
   * can break off without the converter's noticing, so there the film has only ended when the file says so too, and
   * otherwise the runs have failed.
   */
  private async filmEndsBefore(f: FilmState, n: number, before: Promise<fs.Stats | null>) {
    const { startSec, input } = this.opts;
    const { seconds } = f.limits;
    const at = (part: number) => startSec + part * seconds;
    const file = path.isAbsolute(input);
    const sure = file && !f.remote;
    if (sure) f.total = n;
    this.stopAsking(f);
    const asking = { n, stop: new AbortController() };
    f.asking = asking;
    log.debug(`Conversion ${this.id}: twice nothing from part ${n} on, asking the file where the film ends`);
    const last = await lastPacketAt(this.opts, at(n - 1), asking.stop.signal);
    if (f.asking !== asking) return;
    f.asking = null;
    if (!sure && (last === null || last >= at(n))) {
      if (this.exited) this.tryLater(f, last === null ? NOT_READ : `there is film at ${last.toFixed(3)} s, but the converter made nothing from ${at(n)} s on`, true);
      return;
    }
    f.total = n;
    const whole = f.parts.has(n - 1);
    const short = f.short.get(n - 1);
    // Up to its last picture, which can lie after what the converter could make of a file that breaks off (the sound of that
    // place is missing). But not past the place where there was nothing: no start could make a part there.
    let end = last !== null && last >= startSec ? Math.min(last + 0.001, at(n)) : null;
    // Its last part may have been thrown away for being short while the player was already waiting for the one after it. (A
    // part can have sound and yet no length.)
    if (whole || short) end = Math.max(end ?? 0, at(n - 1) + (short && (short.kept || !whole) ? Math.max(short.seconds, SAME_LENGTH_SECONDS) : seconds));
    // The part that holds the last picture is the last one, also when that is its first.
    else if (end !== null) f.total = Math.ceil((end - startSec) / seconds);
    log.debug(`Conversion ${this.id}: the film ends before part ${f.total}, not after part ${f.planned - 1} (its last ${this.kind}: ${last?.toFixed(3) ?? 'unknown'} s)`);
    if (end !== null && file) void rememberEnd(input, end, before);
  }

  /** The answer to the question of filmEndsBefore isn't waited for any more. */
  private stopAsking(f: FilmState) {
    f.asking?.stop.abort();
    f.asking = null;
  }

  /** A run failed: the next try is for a request that waits (chooseRun), unless it has failed too often in the same way. */
  private tryLater(f: FilmState, msg: string, source = false) {
    const now = filmTiming.now();
    f.failedRun = f.runs;
    f.rule.failed(msg, now, source);
    if (f.rule.state(now) === 'given-up') return this.giveUp(msg);
    log.debug(`Conversion ${this.id}: the run from part ${this.startNumber} failed, to be tried again when somebody waits for a part (${msg})`);
  }

  /** `startAgain`: not with the film, only with this session of it. Its player can go on at the same place in a new one. */
  private giveUp(msg: string, startAgain = false) {
    this.failed = msg;
    if (this.film) this.film.startAgain = startAgain;
    log.warn(startAgain ? `Transcode ${this.logName}: its player has to start again from here: ${msg}` : `Transcode ${this.logName} failed: ${msg}`);
  }

  /**
   * The converter could not even be started. If its file isn't there, or may not be run, that won't change. Everything else
   * passes (on Windows a virus scanner holds the file; there is no memory) and is not the graphics card's fault: the same
   * device is tried again first, and only then the next one.
   */
  private notStarted(f: FilmState, from: number, e: NodeJS.ErrnoException) {
    this.proc = null;
    this.exited = true;
    // Nobody makes room for this one now.
    if (this.leaveRoom) wakeRoom();
    if (e.code === 'ENOENT' || e.code === 'EACCES') return this.giveUp(e.message);
    const now = filmTiming.now();
    f.rule.failed(e.message, now);
    if (f.rule.state(now) !== 'given-up') return log.debug(`Conversion ${this.id}: the converter could not be started, to be tried again (${e.message})`);
    f.rule.ok();
    if (this.tryFallback(from, e.message)) return;
    // (Those were all its tries here, so one that was passed over will do now, full or not.)
    if (!this.passedOver.size || !this.moveFilm(f, from, e.message, false, true)) this.giveUp(e.message);
  }

  /**
   * fMP4: a part is of no use without the stream header of its run, and that can get lost on its way from a worker, or come out
   * empty. Each converter writes it before its first part, so one rule holds for all of them: when that part has been here for
   * 5 s (uploadGrace) and the header hasn't, it is lost; a run on this server that is over writes nothing more at all. Then
   * everything the run has made is thrown away, and the next run (chooseRun) begins at the part that is asked for, on the same
   * machine. The second run in a row to lose its header has failed, unless it counts as that already: twice, in other words
   * each time, would begin a new row of failures with every run, and there would be no end to it.
   */
  private lookForHeaders(f: FilmState) {
    if (this.segmentType !== 'fmp4') return;
    for (const run of f.parts.runs()) {
      const latest = run === f.runs;
      const here = this.hasHeader(run);
      if (here) {
        f.headerToCome.delete(run);
        if (latest) f.headerMissed = false;
        continue;
      }
      // It can't be told now: the next look will show it.
      if (here === null) continue;
      const worker = f.headerToCome.get(run);
      if (worker ? !worker.headerLost : latest && !this.exited && f.sinceFirstMs < uploadGrace.ms) continue;
      if (latest && !this.exited) this.endRun(f, 'its header has not come');
      f.headerToCome.delete(run);
      const parts = this.dropRun(f, run);
      if (parts.length) log.debug(`Conversion ${this.id}: the header of run ${run} is lost, so what it has made is made again (parts ${parts[0]} to ${parts.at(-1)})`);
      if (!latest) continue;
      if (f.headerMissed && f.failedRun !== run) this.tryLater(f, 'the header of its parts was lost');
      f.headerMissed = true;
    }
  }

  /** Throw away everything that a run has made; answers which parts that was. */
  private dropRun(f: FilmState, run: number): number[] {
    const parts = f.parts.dropRun(run);
    for (const n of parts) f.whole.delete(n);
    while (f.made >= this.startNumber && !f.parts.has(f.made)) f.made--;
    return parts;
  }

  /** The stream header of a run, null when it can't be read now. */
  private headerBytes(run: number): Buffer | null {
    try {
      const bytes = fs.readFileSync(path.join(this.dir, runFiles(run).init));
      return bytes.length ? bytes : null;
    } catch {
      return null;
    }
  }

  /**
   * Whether the parts of a run fit the one header that the player has, asked once per run and before its first part goes out. null:
   * the player has none yet, or that can't be told now. If they don't, all of them are thrown away. For the run at work it also
   * means that its machine can't go on with the film. (What an earlier one had made that never went out is made again there.)
   */
  private fitsHeader(f: FilmState, run: number): boolean | null {
    const known = f.fits.get(run);
    const { sent } = this.headerMemory;
    if (known !== undefined || !sent || !this.oneHeader) return known ?? null;
    const bytes = this.headerBytes(run);
    if (!bytes) return null;
    const verdict = judgeHeader(sent, bytes, f.makers.get(run)!);
    const fits = verdict !== 'different';
    f.fits.set(run, fits);
    const say = (what: string) => log.debug(`Conversion ${this.id}: ${what}`);
    if (verdict === 'same') {
      (sent.alike ??= []).push(f.makers.get(run)!);
      say(`run ${run} has the same header as its player, so the film goes on with it`);
    }
    // Nothing is wrong with that: newly encoded FLAC says in there how long it is. How graphics cards behave is only seen here.
    else if (fits && !sent.bytes.equals(bytes)) say(`the header of run ${run} has other bytes than the one that its player has, from ${f.makers.get(run) === sent.maker ? 'the same machine' : 'a machine that has written the same one before'}`);
    if (run === f.runs) {
      if (fits) f.trying = null;
      else this.leaveMachine(f, 'header');
    }
    if (!fits) {
      const parts = this.dropRun(f, run);
      if (run !== f.runs) say(`run ${run} has another header than its player, so what it has made is made again (parts ${parts[0]} to ${parts.at(-1)})`);
    }
    return fits;
  }

  /**
   * Something of this run is asked for and there: whether it may go out. What goes out first, the header or a part, settles which
   * header is the one for the whole film.
   */
  private mayGoOut(f: FilmState, run: number): boolean {
    if (!this.oneHeader) return true;
    if (!this.headerMemory.sent) {
      const bytes = this.headerBytes(run);
      if (!bytes) return false;
      this.headerMemory.sent = { bytes, maker: f.makers.get(run)! };
    }
    if (!this.fitsHeader(f, run)) return false;
    f.headerOf ??= run;
    return true;
  }

  /**
   * Part n is finished, and its header is here and fits. (A part that has just come may not have been compared yet: see step. And while
   * its worker is gone one that may have been cut short waits: filmPart.)
   */
  private canGoOut(f: FilmState, n: number): boolean {
    const run = f.parts.madeBy(n);
    return run !== null && !!this.hasHeader(run) && (!this.oneHeader || !this.headerMemory.sent || !!f.fits.get(run)) && !(f.gone && this.maybeShort(f, n));
  }

  /** Its machine can't go on with the film: its run ends, and lookAtMachine decides what comes next. */
  private leaveMachine(f: FilmState, why: 'failed' | 'header') {
    const { proc, exited } = this;
    if (!exited) {
      this.endRun(f, 'its machine can\'t go on with the film');
      f.over = null;
      this.waitUntilGone(f, proc!);
    }
    log.debug(`Conversion ${this.id}: ${this.entry.label} can't go on with it: ${why === 'header' ? 'its player has another header' : f.lastWords}`);
    // (Its player may have to start again, and that new session must not begin here.)
    if (why === 'failed') avoid(this.opts.input, this.entry.physicalKey, f.lastWords);
    // (After a try the player has waited since before that.)
    f.gone = { why, ms: 0, lookedAt: f.trying?.lookedAt ?? filmTiming.now(), missing: f.trying?.missing ?? null };
    f.trying = null;
  }

  /** The next run begins without a pause: what has failed before says nothing about it, and there was no skip, nor a part that is only late. */
  private nextAtOnce(f: FilmState) {
    f.rule.ok();
    f.lastSkipAt = f.gapSince = -Infinity;
  }

  /**
   * Whether this worker can go on with the film. Not one that loses one run after the other although it is there: two programs with the same
   * key do that, for each takes the other one's line, and has none of its runs. For the film that worker is as good as gone.
   */
  private workerThere(f: FilmState, workerId: string): boolean {
    return workerOnline(workerId) && !(workerId === this.entry.workerId && f.lostThere >= goneLimits.runsLostThere);
  }

  /** The same for an entry of the list. This server is always there. */
  private isThere(f: FilmState, { workerId }: ResolvedTarget): boolean {
    return !workerId || this.workerThere(f, workerId);
  }

  /** Whether a further quality can begin at this machine, where the film is. */
  private worksAt(e: ResolvedTarget): boolean {
    return isReachable(e) && !deviceAside(e) && !hasFailedOn(this.film!.machines, e.physicalKey);
  }

  /**
   * Whether the worker that converts the film is gone, and how. null: it is there, or the film is converted here. `lost` is for a run
   * that ended because its worker went, or that was away for too long (lookAtMachine). A film that had none at work is only `away`,
   * however long that takes.
   */
  private workerGone(f: FilmState): 'away' | 'lost' | 'left' | null {
    const { proc, entry: { workerId } } = this;
    if (!workerId) return null;
    if (!this.exited) return proc?.away ? (proc.away === 'line' ? 'away' : 'left') : null;
    if (this.workerThere(f, workerId)) return null;
    // (After a goodbye also when its run is over by now.)
    if (f.gone?.why === 'left' || !workerPaired(workerId)) return 'left';
    return f.gone?.why === 'lost' || proc?.lost ? 'lost' : 'away';
  }

  /** The film's worker goes or is back: `gone` begins or ends. (Not when the film can't stay there anyway.) */
  private lookForWorker(f: FilmState) {
    if (f.gone?.why === 'failed' || f.gone?.why === 'header') return;
    const { proc, entry } = this;
    const why = this.workerGone(f);
    // (Its worker is there. A run that was lost before says nothing about the next time that it goes.)
    if (!why && proc?.lost) this.proc = null;
    if (why && f.gone) f.gone.why = why;
    else if (why) {
      // (Of a run that was at work the registry says so.)
      if (this.exited && !proc?.lost) log.debug(`Conversion ${this.id}: ${entry.label} is gone, and no run was at work there`);
      f.lastWords = 'the worker disconnected';
      if (f.lostThere >= goneLimits.runsLostThere) {
        log.debug(`Conversion ${this.id}: ${entry.label} has lost ${f.lostThere} runs in a row while it was there, so the film goes on as if it were gone`);
        // (Nor may its next quality, or a new session, begin at a device of that computer.)
        avoid(this.opts.input, cardsOf(entry.workerId), f.lastWords);
        f.machines.failedOn.add(cardsOf(entry.workerId));
      }
      f.gone = { why, ms: 0, lookedAt: filmTiming.now(), missing: f.trying?.missing ?? null };
    } else if (f.gone) {
      f.gone = null;
      if (!this.exited) return;
      log.debug(`Conversion ${this.id}: ${entry.label} is there again`);
      this.nextAtOnce(f);
    }
  }

  /**
   * The film's machine can't go on with it: whether it waits, goes on at the next one, or its player has to start again from here
   * (filmAway.ts). What is finished goes out all the same. How long its player has waited for a missing part also counts while
   * another machine is tried.
   */
  private lookAtMachine(f: FilmState) {
    this.lookForWorker(f);
    const gone = f.gone ?? f.trying;
    if (!gone) return;
    const now = filmTiming.now();
    const { lookedAt } = gone;
    // (Not the time in which the server stood still: see takeInParts.)
    const passed = Math.max(0, Math.min(now - lookedAt, 2 * FILM_STEP_MS));
    gone.lookedAt = now;
    gone.ms += passed;
    if (gone.missing) gone.missing.ms += passed;
    // A part that can go out now isn't missing any more. After a skip only what has been asked for since counts, though the request
    // from before that can still be open. When that was, the session has told the film in hand.
    const startedAt = this.opts.film?.hand.startedAt ?? -Infinity;
    if (gone.missing && (startedAt >= lookedAt || this.canGoOut(f, gone.missing.n))) gone.missing = null;
    const [first] = [...f.waiting].filter((r) => r.n < f.total && r.since >= startedAt && !this.canGoOut(f, r.n)).sort((a, b) => a.since - b.since);
    if (first) gone.missing ??= { n: first.n, ms: now - first.since };
    if (f.gone && !this.exited && gone.ms >= goneLimits.lostMs) {
      this.endRun(f, `its worker has been away for ${goneLimits.lostMs / 1000} s`);
      // (After a goodbye it stays with that.)
      if (gone.why === 'away') gone.why = 'lost';
    }
    // The converter that was ended has to be gone first: until then the card isn't free, neither for the next machine's run nor for others.
    if (!f.gone || f.leaving) return;
    // The film never goes on there. (It has no place anywhere then, until it has another machine.)
    if (gone.why === 'failed' || gone.why === 'header' || f.lostThere >= goneLimits.runsLostThere) jobLoad.delete(this.id);
    // (A quality that the player has left waits until it comes back.)
    if (!f.wanted) return;
    this.askAnew();
    const next = this.nextMachine(f);
    const inHandMs = this.inHandMs(f);
    const what = whatNow({ why: gone.why, goneMs: gone.ms, next: next?.how ?? null, inHandMs, missingMs: gone.missing?.ms ?? null });
    const inHand = inHandMs === null ? `unknown in hand, waiting for ${Math.round((gone.missing?.ms ?? 0) / 1000)} s` : `${(inHandMs / 1000).toFixed(1)} s in hand`;
    if (what === 'wait') return;
    // (The worker that is away hears of it when it is back.)
    if (!this.exited) this.endRun(f, 'it doesn\'t wait for its worker any more');
    if (what === 'start-again') this.giveUp(`${gone.why === 'header' ? 'no machine is left for the header that it has' : f.lastWords} (${inHand})`, true);
    if (what !== 'move' || !next) return;
    const { label } = this.chain[next.pos];
    log.debug(`Conversion ${this.id}: goes on at ${label}${next.how === 'compare' ? ', if that writes the same header' : ''} (${inHand})`);
    this.moveToNext(next, f.lastWords);
    // With enough in hand its next run can be a long time away. Its place is there already, so that whoever is looked at next sees it.
    // (Not when it had given its place up, for whatever reason of giveUpPlace: then it takes one with its next run.)
    if (!f.done) this.takePlace(this.entry);
    f.trying = next.how === 'compare' ? gone : null;
    f.gone = null;
    // (Its run is over. That it was lost there says nothing about the next one, whose line may go before a run has begun: workerGone.)
    this.proc = null;
    this.nextAtOnce(f);
  }

  /**
   * The computer that converts the film takes none just now: it is paused, runs on battery, or somebody uses it. Then the film goes on elsewhere, if it can
   * do that without a stop and somebody does it comfortably, or at least well enough (placing.ts betterElsewhere). Any other finishes there. It leaves with
   * enough in hand, right after a part or while nothing is being made. (Nothing has failed there, and its run goes on until then: so this isn't `gone`.)
   * One that is only prepared stays: no converter begins elsewhere for a film that nobody watches.
   */
  private leaveIfUnwelcome(f: FilmState) {
    const { entry: { workerId } } = this;
    const now = filmTiming.now();
    const partIsHere = f.made >= this.startNumber && (f.partMs === 0 || f.leavesAfter === f.made);
    f.leavesAfter = null;
    if (!workerId || this.holdUntil !== null || f.leaving || f.fileTest || !f.wanted || f.done || !this.movesFreely) return;
    if (f.stayedAt !== null && now - f.stayedAt < LEAVES_AGAIN_MS) return;
    if (helperNow(workerId).takesNew) return void (f.stayedAt = now);
    if (!this.exited && !this.pause?.paused && !partIsHere) return;
    if (!this.exited && this.newestMayBeShort(f)) return void (f.leavesAfter = f.made);
    const inHandMs = this.inHandMs(f);
    // Nothing is left to be made.
    if (inHandMs === Infinity) return;
    // With one header, which its player hasn't got yet, all that has been made here would be thrown away (dropUnsent). Then only what the player has counts:
    // that is of a quality before this one.
    const { film: who } = this.opts;
    const playerHasMs = who?.handCounts ? who.hand.value(now) : null;
    const staysInHandMs = this.oneHeader ? playerHasMs ?? 0 : inHandMs ?? this.lead(f) * f.limits.seconds * 1000;
    if (staysInHandMs < LEAVES_WITH_MS) return;
    const asked = this.asPlaying(this.entry);
    const film = filmFacts(this.optionsNow(), asked);
    const next = betterElsewhere(this.takersNow(asked, cardsOf(workerId)), film, this.byRule);
    if (!next) return void (f.stayedAt = now);
    const computer = workerName(workerId);
    const why = `${computer} takes no films just now`;
    if (!this.exited) this.endRunToMove(f, why);
    this.goTo(next, why, filmNotes.movedPaused(computer), { toSpare: figureAt(next, film) });
    // (As in lookAtMachine: its place is there already, and nothing of the run before says anything about the next one, which can be a long time away.)
    this.takePlace(this.entry);
    this.proc = null;
    this.nextAtOnce(f);
  }

  /**
   * What the player still has, plus the finished parts after that; Infinity: up to the film's end. null: nobody knows. (Of this
   * quality's parts alone. What the player has can be of several.)
   */
  private inHandMs(f: FilmState): number | null {
    const { film: who } = this.opts;
    const has = (n: number) => this.canGoOut(f, n);
    // Nothing has to be made any more (see giveUpPlace): then it doesn't matter what the player has.
    if (![...f.waiting].some((r) => r.n < f.total && !has(r.n)) && firstMissing(has, f.asked, f.total) === null) return Infinity;
    // Nobody plays it, or not yet.
    if (!who || this.holdUntil !== null) return null;
    const finished = (from: number) => (firstMissing(has, from, f.total) === null ? Infinity : leadOf(has, from, f.total) * f.limits.seconds * 1000);
    // After a start or a skip it has nothing: that is certain for every player.
    if (who.hand.nothingSent) return finished(f.asked);
    const value = who.handCounts ? who.hand.value(filmTiming.now()) : null;
    const next = who.hand.next();
    return value === null || next === null ? null : value + finished(next);
  }

  /**
   * A run that has made nothing for too long, while somebody waits for a part it should make, is started again at that
   * part, once. When that one gets stuck as well, its device has failed (stuckAgain). A worker is only stuck when nothing
   * at all arrives from it. In Auto it doesn't matter in which quality that was (StuckMemory).
   */
  private restartStuck(f: FilmState) {
    const { proc } = this;
    const here = this.stuckHere(f);
    const quietMs = here.quietMs + f.quietMs;
    if (this.exited || quietMs <= stuckAfterMs(f.limits, f.made < this.startNumber, f.slowestMs)) return;
    const has = (n: number) => f.parts.has(n);
    const wanted = wantedPart(this.runView(f), has, f.limits);
    if (wanted === null || wanted <= f.made || (f.stopBefore !== null && wanted >= f.stopBefore)) return;
    this.endRun(f, `nothing new for ${Math.round(quietMs / 1000)} s`);
    // It got there at the last moment.
    if (has(wanted)) return;
    const { restarted } = here;
    f.stuck.set(this.entry.physicalKey, { quietMs: 0, restarted: true });
    if (restarted) return this.stuckAgain(f, proc!, wanted);
    this.beginRun(f, wanted, firstFinished(has, wanted, f.total), 'stuck');
  }

  /** What is remembered of the device in use since it last finished a part of the film. */
  private stuckHere(f: FilmState) {
    return f.stuck.get(this.entry.physicalKey) ?? { quietMs: 0, restarted: false };
  }

  /**
   * The player leaves this quality while its run is at work: for how long nothing has come of that counts in the next quality as well, or a
   * device that hangs would have all its time again there. This run begins to count anew: while both are at work it is the next one's time
   * that counts for the film.
   */
  private quietCountsOn(f: FilmState) {
    if (!f.wanted || this.exited) return;
    const here = this.stuckHere(f);
    f.stuck.set(this.entry.physicalKey, { ...here, quietMs: here.quietMs + f.quietMs });
    f.quietMs = 0;
  }

  /**
   * A second run in a row (`proc`) got stuck on this device. That took so long that no easier way is tried: the film goes on at the
   * next machine. A card has failed then, but only if the film can be read at that place, so that is tried first, for 1.5 s at most. If
   * that is slow, the same card gets another try. Of a film at an address nobody knows that; a file can be gone, or damaged there; and a
   * worker can have waited for its network, or its computer be too busy with other programs (TOO_BUSY): then the film goes on elsewhere all
   * the same, and the card isn't to blame.
   */
  private stuckAgain(f: FilmState, proc: ProcLike, wanted: number) {
    const { entry, onCard, opts: { input, durationSec } } = this;
    const why = 'the converter stopped working';
    const goOn = (from: number, cardFailed: boolean) => {
      if (!this.moveFilm(f, from, why, cardFailed)) this.tryLater(f, why);
    };
    if (!onCard) clearSuspects(input, cardsOf(entry.workerId), this.id);
    if (!onCard || !path.isAbsolute(input)) return goOn(wanted, false);
    const tooBusy = !!entry.workerId && helperNow(entry.workerId).free < TOO_BUSY;
    const cardFailed = !tooBusy && this.canBeTheCard(proc, this.lostItsFilm(f, proc) || proc.waitsFor === 'network');
    const stop = (f.fileTest = new AbortController());
    void readingOrGone(input, this.secondOf(f, f.made + 1), durationSec!, stop.signal).then((is) => {
      f.fileTest = null;
      // (In the meantime its worker can have gone, and the film has moved or waits for that: lookAtMachine. Or the disk is full.)
      if (!this.killed && !this.failed && !f.full && this.entry === entry && !this.workerGone(f)) {
        if (is === 'slow') this.tryLater(f, why);
        // (The viewer can be somewhere else by now.)
        else goOn(wantedPart(this.runView(f), (n) => f.parts.has(n), f.limits) ?? wanted, cardFailed && is !== 'gone');
      }
      this.step();
    });
  }

  /**
   * The run is slower than the film plays, and its player feels that: end it, and let the next one go on with the faster
   * setting, or then at another machine or with a smaller picture, at the first missing part (chooseRun). Not when there will be another run
   * anyway: the player is somewhere else then, and may have more in hand in a moment. Nor when the next run would not begin
   * right after this one's newest part, or when a part between that and the latest request is missing and nobody waits for
   * it: that request can be another player's, one of several whose first is still on its way here, or for a place the player
   * has gone to while its old request is still open. Nor for a quality it has left, or a conversion that nobody watches (a
   * download, Play To).
   */
  private keepUp(f: FilmState) {
    const { proc, opts: { film: who } } = this;
    if (!who || !proc || !f.wanted || this.exited || this.pause?.paused || !conversionTest.keepUp) return;
    const step = this.chooseStep(f, who);
    if (step.do === 'nothing') return;
    const has = (n: number) => f.parts.has(n);
    const view = this.runView(f);
    if (nextRun(view, has, f.limits).do !== 'nothing') return;
    const next = nextRun({ ...view, running: false, arriving: [] }, has, f.limits);
    if (next.do !== 'start' || next.from !== f.made + 1) return;
    if (firstMissing((n) => has(n) || view.waiting.includes(n), f.made + 1, f.asked) !== null) return;
    // A smaller picture or another machine can be decided in the middle of a part (NO_ROOM_MS, the disk's answer). One that is more
    // than half done is there sooner than one begun again, and its player may be standing still for it. The step comes right after it
    // then: by the time that the player asks for the next one, that can be more than half done as well.
    // Its newest part has to be known to be whole when the film leaves its machine or a worker made it, whichever step ends the run.
    const pace = this.paceOf(f);
    const partTakesMs = (f.limits.seconds * 1000) / pace.averageUpTo(16)!;
    const finishesPart = step.do === 'smaller' || step.do === 'move';
    const endsRun = finishesPart || step.do === 'faster';
    const after = finishesPart && f.partMs > partTakesMs / 2 ? f.made + 1
      : endsRun && (step.do === 'move' || f.remote) && this.newestMayBeShort(f, Math.min(DOUBT_MS, partTakesMs / 4)) ? f.made : null;
    if (after !== null) {
      if (f.room) f.room = { ...f.room, smallerAfter: after };
      return;
    }
    const over16s = `${pace.averageUpTo(16)?.toFixed(2)}x`;
    const measured = step.do === 'faster' || step.do === 'faster-next-film' ? `${over16s}, ${pace.behind(1.1).toFixed(1)} s behind`
      : `${over16s} over 16 s, ${pace.averageUpTo(160)?.toFixed(2)}x in all, ${pace.behind(1).toFixed(1)} s behind`;
    const say = (what: string, more = '') => log.debug(`Conversion ${this.id}: ${what} (${measured})${more}`);
    switch (step.do) {
      case 'test-reading': return this.testReading(f);
      case 'faster-next-film':
        this.learnsHere(f, { faster: true });
        say('faster setting from the next film on', ': this one can\'t change its stream header');
        return this.remember(who, { faster: true });
      case 'smaller-next-film':
        this.learnsHere(f, { height: step.height });
        say(`smaller picture (${step.height}p) from the next film on`, this.opts.adaptive ? ': this player chooses the size itself' : ': not in the middle of this one');
        return this.remember(who, this.smallerNext(f));
      case 'reading-is-slow':
        say('reading the file is slower than playback');
        return this.note(f, 'speed', filmNotes.slowReading);
      case 'too-much':
        say('4K HDR is too much for this processor, and there is no smaller picture left');
        return this.note(f, 'speed', filmNotes.tooMuch);
      case 'move': {
        const next = this.fasterMachine(f);
        // (In the last seconds another film can have got that place.)
        if (!next) return void (f.elsewhere = { is: false, askedAt: filmTiming.now() });
        say(`goes on elsewhere from part ${f.made + 1} on`);
        return this.leaveTooSlow(f, proc, next);
      }
      case 'faster':
        f.faster = true;
        f.tooSlowAt = this.info?.computer;
        say(`faster setting from part ${f.made + 1} on`);
        this.remember(who, { faster: true });
        this.note(f, 'speed', filmNotes.faster(f.tooSlowAt));
        break;
      case 'smaller':
        f.heightLimit = step.height;
        f.stepsDown++;
        say(`picture lowered to ${step.height}p from part ${f.made + 1} on`);
        this.remember(who, this.smallerNext(f));
        this.note(f, 'speed', filmNotes.smaller(this.info!.height!, step.height, { width: this.opts.sourceWidth, height: this.opts.sourceHeight }, this.info!.computer));
    }
    f.nextWhy = step.do;
    this.endRun(f, step.do === 'faster' ? 'for the faster setting' : 'for a smaller picture');
    this.waitUntilGone(f, proc);
  }

  /**
   * Before the run is ended since the film goes on elsewhere, or at a worker in another way (keepUp): whether its newest part can still turn out to have
   * been cut short. Its converter can have ended in the middle of it, and the list that says so comes right after the part. Once the run is over nothing
   * of a worker's list is taken any more. After `ms` that list is lost, and as the run goes on the part is whole.
   */
  private newestMayBeShort(f: FilmState, ms = DOUBT_MS): boolean {
    return f.made >= this.startNumber && f.partMs < ms && this.newestListed(f) < f.made;
  }

  /** End the run since the film goes on elsewhere, once newestMayBeShort says no: its newest part is whole then, unless its list has said that it isn't. */
  private endRunToMove(f: FilmState, why: string) {
    if (!this.endRun(f, why) && f.made >= this.startNumber) f.whole.add(f.made);
  }

  /** What holds the run up most of the time is the line to its worker, as that says. */
  private get slowLine(): boolean {
    return this.proc?.waitsFor === 'network';
  }

  /** What shows how the film gets on: with a slow line that is how fast its parts come, not how fast the converter is. */
  private paceOf(f: FilmState): DelayMeter {
    return this.slowLine ? f.all : f.speed;
  }

  /** Where a film is that gets on too slowly: at this device, or with a slow line at any of that computer (cardsOf). */
  private get slowPlace(): string {
    const { workerId, physicalKey } = this.entry;
    return this.slowLine ? cardsOf(workerId) : physicalKey;
  }

  /**
   * The film goes by what everybody has to spare, or its list has an entry on another computer. So without *Automatic* a server alone does what it always
   * did, also with two cards; with it a film can go from one card to the other.
   */
  private get sharesWork(): boolean {
    return this.byRule || this.chain.some(({ workerId }) => workerId);
  }

  /**
   * Whether anybody asks if a film that is too slow could go on elsewhere. Not with one header for all parts, for then the player would have to start
   * again.
   */
  private get asksElsewhere(): boolean {
    return !this.oneHeader && this.sharesWork;
  }

  /** Whether somebody would take the film now, as of some seconds ago at most (fasterMachine). */
  private goesElsewhere(f: FilmState): boolean {
    const now = filmTiming.now();
    if (!f.elsewhere || now - f.elsewhere.askedAt >= ELSEWHERE_AGAIN_MS) f.elsewhere = { is: !!this.fasterMachine(f), askedAt: now };
    return f.elsewhere.is;
  }

  /**
   * Who could take the film now, without a stop, from the place that it leaves (as in slowPlace): by what everybody has to spare, or those further down its
   * list that have room, in that order. Nobody that it avoids. (That this server is at its limit is for the caller to say.)
   */
  private takersNow(asked: Asked, leaves: string): ResolvedTarget[] {
    const [request, facts] = this.factsNow(asked);
    const could = (e: ResolvedTarget) => !isAt(e.physicalKey, leaves) && this.canTakeOver(e);
    if (this.byRule) return takersByRule(getSettings().transcoding, request, facts).filter(could);
    const further = this.offered([...this.furtherDown()]).map((i) => this.chain[i]);
    return further.filter((e) => could(e) && !isFull(e, facts) && !deviceAside(e) && !facts.avoided!(e.physicalKey));
  }

  /**
   * Who takes the film from the place where it gets on too slowly: somebody that does it well enough, and so much faster than it gets on now (share.ts
   * shareLimits.move). By what everybody has to spare, or the next one of its list. Nobody that it avoids, nor another device behind the same slow line.
   * Whether this server is below its limit isn't asked. `why`: as for whyThere.
   */
  private fasterMachine(f: FilmState): { entry: ResolvedTarget; place: Pick<Place, 'toSpare'>; why: string } | null {
    const now = this.paceOf(f).averageUpTo(16);
    if (now === null) return null;
    const asked = this.asPlaying(this.entry);
    const film = filmFacts(this.optionsNow(), asked);
    const others = this.takersNow(asked, this.slowPlace);
    if (this.byRule) {
      const next = fasterByRule(others, now, film);
      return next && { ...next, why: whyThere(next.place, null) };
    }
    const entry = fasterInList(others, now, film);
    return entry && { entry, place: { toSpare: figureAt(entry, film) }, why: whyThere(null, null) };
  }

  /**
   * The film goes on at this machine, for its own is too slow. Nothing has failed there, but the film avoids that place from now on, and the next ones
   * know how slow it was. And the films that
   * stay there have more of it for themselves: what was measured before says nothing about that, so none of them follows before it has shown it anew.
   */
  private leaveTooSlow(f: FilmState, proc: ProcLike, { entry, place, why }: NonNullable<ReturnType<TranscodeJob['fasterMachine']>>) {
    const { entry: from, slowPlace, slowLine } = this;
    const computer = from.workerId && workerName(from.workerId);
    // (With a slow line it isn't the device that was too slow.)
    if (!slowLine) this.takeShown(f, true);
    f.nextWhy = 'move';
    f.elsewhere = null;
    this.endRunToMove(f, 'for a faster machine');
    this.waitUntilGone(f, proc);
    avoid(this.opts.input, slowPlace, 'it was too slow there', { slow: true });
    for (const job of TranscodeJob.films) if (job !== this && isAt(job.entry.physicalKey, slowPlace)) job.measureAnew();
    this.goTo(entry, `${why}, ${slowLine ? `the line to ${computer}` : from.label} is too slow`, computer ? filmNotes.movedTooSlow(computer) : filmNotes.movedTooSlowHere, place);
    // (Its next run can be some moments away. Whoever is looked at next sees its place there.)
    this.takePlace(this.entry);
  }

  /** From now on the film has more of its machine than before: only what it makes from the next part on shows how it gets on. */
  private measureAnew() {
    const { film: f } = this;
    if (!f) return;
    f.speed.reset();
    f.all.reset();
    f.untimed = f.untimedAll = true;
  }

  /**
   * What a player in Auto is told with a part of this size (keepUp.ts converterWord). `larger`: how high the picture is in the next
   * larger one, null when there is none.
   */
  converterWord(larger: number | null): ConverterWord | null {
    const { film: f, device, opts: { film: who, sourceWidth: width, sourceHeight: height } } = this;
    if (!f || !who || !this.info || !conversionTest.keepUp) return null;
    // The film goes on at another machine, whose first run is still to come (as in leftForSmaller). When it is only the faster setting that comes, its
    // player hears that.
    if (f.way !== this.way && f.nextWhy !== 'faster') return null;
    const mayGrow = () => {
      const size = pictureSize(larger!, { width, height });
      const { running } = conversionsOn(device, who);
      return fits(size, who.largest ?? null) && fits(size, speedMemory.level(device, workKind(this.opts, this.hw, this.codec), running).height);
    };
    const view = this.keepUpView(f, who);
    const grows = larger !== null && mayGrow();
    const word = (elsewhere: boolean) => converterWord({ ...view, elsewhere }, grows);
    // Whether it goes on elsewhere is asked as soon as it seems too slow: its player has to know that before it runs short.
    const asks = word(true) !== word(false) && this.paceOf(f).seemsSlower && this.asksElsewhere;
    return word(asks && this.goesElsewhere(f));
  }

  /**
   * The player in Auto goes on with a smaller size, and this converter may be the reason: then the next films learn from it (keepUp.ts
   * leaving). It can be stopped right after this, for the new size to have its encoder, so the disk is asked for the next films
   * alone, whatever becomes of this job. (With an answer after 1.5 s at the latest.)
   */
  leftForSmaller() {
    const { film: f, opts: { film: who, input, startSec, durationSec } } = this;
    if (!f || !who || !this.info || !conversionTest.keepUp) return;
    // The film goes on at another machine, whose first run is still to come: what was measured until now says nothing about that one.
    if (f.way !== this.way) return;
    const view = { ...this.keepUpView(f, who), short: littleInHand(who.hand.before(filmTiming.now())) };
    // Also when the next films learn nothing of it, or only the faster setting.
    const { largest } = who;
    if (wasTooMuch(view)) who.largest = smallerHeight(this.size) ?? this.size;
    const step = leaving(view);
    if (step.do !== 'faster-next-film' && step.do !== 'smaller-next-film') return;
    const { film, speed } = f.speed.measured;
    const say = (what: string) => log.debug(`Conversion ${this.id}: its player left this size while the converter was slower than the film (${speed.toFixed(2)}x over ${Math.round(film)} s): ${what}`);
    if (step.do === 'faster-next-film') {
      this.learnsHere(f, { faster: true });
      say('faster setting from the next film on');
      return this.remember(who, { faster: true });
    }
    const learn = () => {
      this.learnsHere(f, { height: step.height });
      say(`smaller picture (${step.height}p) from the next film on`);
      this.remember(who, this.smallerNext(f));
    };
    if (view.reading === 'fine') return learn();
    const slow = () => {
      who.largest = largest;
      say('nothing for the next films, for reading the file is slower than playback');
    };
    if (view.reading === 'slow') return slow();
    void testFilmReading(input, startSec + (f.made + 1) * f.limits.seconds + READ_AHEAD_S, durationSec!).then((is) => (is === 'fine' ? learn() : slow()));
  }

  /**
   * What the film has already passed on to the next ones on the device in use (remember). What another one has shown says nothing about this one, which
   * may be too slow as well. (Only on a server alone it counts for all of its devices, as ever: sharesWork.)
   */
  private learnedHere(f: FilmState): KeepUpView['learned'] {
    const lessons = [...f.learned].filter(([device]) => device === this.device || !this.sharesWork).map(([, learned]) => learned);
    return { faster: lessons.some(({ faster }) => faster), height: lessons.find(({ height }) => height !== null)?.height ?? null };
  }

  private learnsHere(f: FilmState, what: Partial<KeepUpView['learned']>) {
    f.learned.set(this.device, { faster: false, height: null, ...f.learned.get(this.device), ...what });
  }

  /**
   * What the next film needs once the size is what helps: the faster setting as well, for that alone wasn't enough. (Of a picture that
   * is hardly higher than the least one, that is the size.)
   */
  private smallerNext(f: FilmState): Level {
    return { height: smallerHeight(this.size) ?? this.size, faster: f.faster && this.presetCounts && !isAsFast(this.preset) };
  }

  /** The size of the picture that the latest run makes, as it is remembered (pictureSize, cleanSize). */
  private get size(): number {
    return cleanSize(pictureSize(this.info?.height ?? 0, { width: this.opts.sourceWidth, height: this.opts.sourceHeight }));
  }

  /**
   * What this film has just shown that it needs here: the next ones begin with it. Not when somebody has changed the transcoding
   * settings since it began, for it goes on with its own: that forgot everything (onTranscodingChange), and what it would
   * teach is no longer true. (When only this server has changed the list of Advanced mode, as devices come in or go, nothing was
   * forgotten, and it teaches as ever.) Nor from an address: a provider that sends its film slowly looks just like a slow converter.
   */
  private remember(who: FilmFor, level: Partial<Level>) {
    const notPassedOn = (why: string) => log.debug(`Conversion ${this.id}: not passed on to the next films: ${why}`);
    if (!path.isAbsolute(this.opts.input)) return notPassedOn('it comes from an address, which may be what is slow');
    if (!transcodingUnchanged(this.film!.settings, this.film!.settingsSince)) return notPassedOn('the transcoding settings have changed since it began');
    const { device, size } = this;
    const kind = workKind(this.opts, this.hw, this.codec);
    const { running } = conversionsOn(device, who);
    speedMemory.learn(device, kind, level, running, size);
    if (level.height) who.lowered = true;
    const what = [level.faster && `${FASTER_PRESET}, needed at ${size}`, level.height && `no larger than ${level.height}`].filter(Boolean).join(', and ');
    log.debug(`Conversion ${this.id}: remembered for the next films: ${what} (${workText(device, kind, running)})`);
  }

  /**
   * Whether it is so fast with what was remembered that the next films can go one step back. That only counts among as many
   * as before, all of them at work: what another one leaves to this film while it stands still is gone when that goes on, so no
   * part made then is measured. (What was measured before it stood still stays: quick films are paused so often that they are
   * hardly ever at work side by side for all of PLENTY_S on end.) And what it measured before something was learned there
   * doesn't say that this is wrong.
   * One thing at a time: with both the next film would be too slow again. And only with the settings of the next ones (remember).
   */
  private lookForPlenty(f: FilmState) {
    const { film: who, smaller, adaptive } = this.opts;
    if (!who || !this.info || !conversionTest.keepUp) return;
    const { device, size } = this;
    const kind = workKind(this.opts, this.hw, this.codec);
    const { running, lent } = conversionsOn(device, who);
    const among = [running, this.way, speedMemory.latest(device, kind)].join();
    if (f.among !== among) {
      f.spare.reset();
      f.among = among;
      f.lent = true;
    }
    f.lent ||= lent;
    const { film, speed } = f.spare.measured;
    if (who.largest && f.wanted && film >= PLENTY_S && speed >= PLENTY_FOR_SIZE) who.largest = Math.max(who.largest, stepBack(size));
    if (f.gaveBack || film < PLENTY_S || !transcodingUnchanged(f.settings, f.settingsSince)) return;
    const setting = f.faster && this.presetCounts ? plentyForSetting(this.preset) : null;
    let what: string;
    // (Not one that has been lowered once more since. In Auto it can be in this film that a larger size was too much, and the player
    // has gone on with this one.)
    if ((smaller ? f.heightLimit === smaller.height : adaptive && who.lowered) && speed >= PLENTY_FOR_SIZE) {
      const { height } = speedMemory.level(device, kind, running);
      if (!speedMemory.plenty(device, kind, running, 'height', size)) return;
      what = `may begin larger than ${height}: ${speedMemory.level(device, kind, running).height}`;
    } else {
      if (setting === null || speed < setting || !speedMemory.plenty(device, kind, running, 'faster', size)) return;
      what = `needn't begin with ${FASTER_PRESET}`;
    }
    f.gaveBack = true;
    log.debug(`Conversion ${this.id}: plenty to spare (${speed.toFixed(2)}x over ${Math.round(film)} s), so the next films ${what} (${workText(device, kind, running)})`);
  }

  /**
   * The film shows how fast its device is, for the next choices (deviceSpeed.ts). Whatever is at work there gets an equal share of it, but for a channel, so what
   * is measured counts by itself for as long as the same are at work. (While this one stands still it doesn't matter how many go on.)
   */
  private measureDevice(f: FilmState) {
    if (!this.form || this.exited || f.gone || this.pause?.paused) return;
    const atWork = atWorkOn(this.device);
    if (f.showsOf?.atWork.count === atWork.count && f.showsOf.atWork.live === atWork.live) {
      if (f.shows.measured.film >= figureLimits.upFilmS) this.takeShown(f);
      return;
    }
    this.takeShown(f);
    const at = this.onCpuHere ? softwareTarget() : this.entry;
    f.showsOf = { at, work: filmWork(this.optionsNow(), { ...at, codec: this.codec }), atWork, mixed: true, sure: false };
  }

  /**
   * What was measured until now counts for the device that it was measured on, whether or not the film is still there. From now on it is measured anew.
   * Whatever goes wrong with that, the film goes on, or is stopped: it is only a figure. `leaves`: it goes on elsewhere, for its device is too slow.
   */
  private takeShown(f: FilmState, leaves = false) {
    void this.countShown(f, leaves).catch((e: Error) => log.warn(`Conversion ${this.id}: what it has shown of its device's speed doesn't count: ${e.message}`));
  }

  /**
   * From when on it counts: deviceSpeed.ts figureLimits. It may only raise the figure where it can have been a connection that was slow, and beside a channel: how
   * much of the device that takes nobody knows, but the film alone would have been at least as fast. (It counts at once, unless the disk has to be asked.)
   * One that `leaves` has shown it sooner: its player ran short over that, and others have made room if they could. What counts then is what it was found too
   * slow by (keepUp.ts nextStep), and not how quick it was before somebody used that computer.
   */
  private async countShown(f: FilmState, leaves: boolean) {
    const { film, speed: onTheWhole } = f.shows.measured;
    if (!f.showsOf) return;
    const { at, work, atWork, sure } = f.showsOf;
    const speed = (leaves ? f.shows.averageUpTo(160) : null) ?? onTheWhole;
    f.shows.reset();
    f.showsOf.sure = false;
    if (film < (leaves ? figureLimits.leavesS : figureLimits.filmS)) return;
    // (It goes on with the settings with which it began. With another number of threads this server's processor isn't the one that the next films get.)
    if (at.hw === 'none' && !at.workerId && f.settings.threads !== getSettings().transcoding.threads) return;
    const free = at.workerId && at.hw === 'none' ? helperNow(at.workerId).free : 1;
    const shown = (atWork.live ? speed : speed * atWork.count) / free;
    const figure = filmSpeed(at, work);
    if (shown > figure && film < figureLimits.upFilmS) return;
    const { input, startSec, durationSec } = this.opts;
    const upwardsOnly = !sure || atWork.live;
    const counts = () => filmShows(at, work, shown, input, upwardsOnly);
    if (upwardsOnly || shown >= figureLimits.diskBelow * figure) return counts();
    // It may be the disk. What the film has found out about that itself does when it was made no faster than it plays, and when that isn't long ago.
    const { is, tested, at: knownAt } = f.reading;
    const reading = speed > 1 || (is !== 'testing' && (!tested || filmTiming.now() - knownAt >= READ_AGAIN_MS)) ? 'untested' : is;
    if (reading === 'fine') return counts();
    if (reading !== 'untested') return;
    // Whether it gives the film clearly faster than that was made: as if that was how fast it plays. (When the file is gone that was no fast disk either. And
    // at the film's end nothing is left to ask for: nobody knows then.)
    const next = startSec + (f.made + 1) * f.limits.seconds + READ_AHEAD_S;
    if (await readingOrGone(input, next / speed, durationSec! / speed) === 'fine') counts();
  }

  /** The film's own speed setting. */
  private get preset(): string {
    return this.opts.preset ?? this.film!.settings.preset;
  }

  /** A processor converts the picture with that, or with FASTER_PRESET. (A worker's entry can have a speed of its own.) */
  private get presetCounts(): boolean {
    const { info, entry } = this;
    return info?.hwAccel === 'none' && info.videoCodec !== 'copy' && !(entry.workerId && profileSetsPreset(entry.encoderProfile));
  }

  /** What is to be done about it now (keepUp.ts). What has been said on the dashboard already isn't said again. */
  private chooseStep(f: FilmState, who: FilmFor): ReturnType<typeof tooMuch> {
    const { info, opts: { sourceHeight, sourceWidth } } = this;
    const hdr4k = !!info?.toneMap && ((sourceHeight ?? 0) > 1080 || (sourceWidth ?? 0) > 1920);
    const choose = (v: KeepUpView): ReturnType<typeof tooMuch> => {
      const step = nextStep(v);
      const it = step.do === 'nothing' && hdr4k ? tooMuch(v) : step;
      const text = it.do === 'reading-is-slow' ? filmNotes.slowReading : it.do === 'too-much' ? filmNotes.tooMuch : null;
      return text && f.notes.get('speed') === text ? { do: 'nothing' } : it;
    };
    const view = this.keepUpView(f, who);
    // Whether others have made room is only asked when everything depends on that, for it takes a look at all films. (Between
    // two parts nobody runs short for a moment. And while the file is being tested the time goes on. That somebody takes the film is
    // taken for granted until then, or one on a slow line would never ask for room.)
    const { asksElsewhere } = this;
    const otherwise = { ...view, short: true, elsewhere: asksElsewhere, reading: view.reading === 'testing' ? 'fine' as const : view.reading };
    const depends = choose({ ...otherwise, roomTried: true }).do !== choose(otherwise).do;
    const now = filmTiming.now();
    const { room } = f;
    const nobody = depends ? roomTried(this.id, now) : null;
    if (nobody !== null) {
      f.room = { since: room?.since ?? now, nobodySince: nobody ? room?.nobodySince ?? now : null, askedAt: now, smallerAfter: room?.smallerAfter ?? null };
    } else if (!depends || (room && now - room.askedAt > ASKS_AGAIN_MS)) f.room = null;
    const { since = now, nobodySince = null, smallerAfter = null } = f.room ?? {};
    // The step was put off until this part is done, whether or not somebody waits for the next one then, or could make room
    // again. (But not for a viewer who has gone back since.)
    const due = smallerAfter !== null && f.asked >= smallerAfter;
    const tried = now - (nobodySince ?? now) >= NO_ROOM_MS || now - since >= LONG_ROOM_MS;
    const found = { ...view, short: view.short || due, roomTried: tried || due };
    const [stays, goes] = [choose(found), choose({ ...found, elsewhere: asksElsewhere })];
    // Last of all: only when everything else speaks for it somebody is asked to take the film.
    return goes.do !== stays.do && this.goesElsewhere(f) ? goes : stays;
  }

  /** Ask the disk whether it is fast enough for this film. The next looks go on without the answer. */
  private testReading(f: FilmState) {
    const { input, startSec, durationSec } = this.opts;
    const known = (answer: FileReading) => {
      const is = orFine(answer);
      f.reading = { is, tested: is === answer, at: filmTiming.now(), stop: null };
      // What was said before that holds again, whatever comes now: for many players only the next film gets a smaller picture.
      if (is === 'fine' && !this.killed && f.notes.get('speed') === filmNotes.slowReading) this.note(f, 'speed', f.faster ? filmNotes.faster(f.tooSlowAt) : null);
    };
    const stop = new AbortController();
    f.reading = { is: 'testing', tested: false, at: 0, stop };
    void readingOrGone(input, startSec + (f.made + 1) * f.limits.seconds + READ_AHEAD_S, durationSec!, stop.signal).then(known);
  }

  /** What is known of that now: a slow disk can have become faster. */
  private readingNow({ reading: { is, at } }: FilmState): KeepUpView['reading'] {
    return is === 'slow' && filmTiming.now() - at >= READ_AGAIN_MS ? 'untested' : is;
  }

  private keepUpView(f: FilmState, who: FilmFor): KeepUpView {
    const { info, opts: { adaptive, input } } = this;
    const waitedOn = this.open(f).length > 0;
    const now = filmTiming.now();
    const pace = this.paceOf(f);
    return {
      cpu: this.presetCounts, worker: f.remote ? this.proc?.waitsFor ?? 'unknown' : null, address: !path.isAbsolute(input),
      preset: this.preset, fmp4: this.segmentType === 'fmp4', faster: f.faster,
      behind11: f.speed.behind(1.1), behind10: pace.behind(1), average16s: pace.average(16), average160s: pace.averageUpTo(160),
      seemsSlower: f.speed.seemsSlower, slower: f.speed.slower,
      helped: f.nextWhy === 'faster' || (f.faster && !this.opts.faster && f.speed.measured.film < SURE_FILM_S),
      ahead: this.lead(f) > 1, short: runningShort(waitedOn, who.hand.value(now)), asksWithoutReports: waitedOn && !who.hand.reports,
      height: info?.height ?? 0, stepsDown: f.stepsDown, learned: this.learnedHere(f), adaptive: !!adaptive,
      // (fMP4 has one stream header for the whole film, and the size is in that.)
      midFilm: who.midFilm && this.segmentType === 'mpegts',
      reading: this.readingNow(f),
      // (Asked only when it matters: see chooseStep, and converterWord.)
      roomTried: false, elsewhere: false,
    };
  }

  /**
   * The next run begins with the part that this converter was making, which may still have that open: on Windows the new
   * one couldn't give the part its name then. So nothing is started before it is gone, or some time is over. (A worker's
   * writes nothing here, and what still comes from it isn't taken: see uploads.)
   */
  private waitUntilGone(f: FilmState, p: ProcLike) {
    const { exitCode, signalCode } = p as ChildProcess;
    if (f.remote || exitCode !== null || signalCode !== null) return;
    f.leaving = p;
    const goOn = () => {
      clearTimeout(late);
      if (f.leaving !== p) return;
      f.leaving = null;
      this.step();
      // (When nothing is to be made now, the next run has reasons of its own.)
      f.nextWhy = null;
    };
    const late = setTimeout(() => {
      if (!this.killed) log.debug(`Conversion ${this.id}: the run before isn't gone after ${GONE_MS / 1000} s, so the next one starts all the same`);
      goOn();
    }, GONE_MS);
    late.unref();
    p.on('exit', goOn);
  }

  /**
   * End the run now. The parts it has finished stay, except the last one of a run that was over already, when that was cut
   * short: a worker's word that it has ended can be waiting for its last uploads (RemoteProcess.ended).
   */
  private endRun(f: FilmState, why: string) {
    log.debug(`Conversion ${this.id}: ended the run from part ${this.startNumber} after part ${f.made} (${why})`);
    this.stopProcess();
    this.exited = true;
    f.parts.refresh();
    return this.cutShort(f);
  }

  /**
   * Start the run there should be now, or end the one that is no longer of use (filmRuns.nextRun). While its machine can't go on with
   * the film nothing starts, and a run is only ended that has nothing more to do: a gap may be parts that the worker still has.
   */
  private chooseRun(f: FilmState) {
    if (f.leaving || f.fileTest) return;
    const has = (n: number) => f.parts.has(n);
    // After a step the next run takes the place of the one before, as if that were still at work: what has been asked for
    // while it was on its way out only counts when that run would be ended for it now.
    if (!f.gone && f.nextWhy && this.awaited(f) && nextRun({ ...this.runView(f), running: true }, has, f.limits).do === 'nothing') {
      return this.beginRun(f, f.made + 1, firstFinished(has, f.made + 1, f.total), f.nextWhy);
    }
    let asked = false;
    for (;;) {
      const view = this.runView(f);
      const wanted = wantedPart(view, has, f.limits);
      if (view.running && !f.wanted && wanted === null) {
        this.endRun(f, 'the player has left this quality');
        continue;
      }
      // It has made the film's last part. It ends by itself there, unless the file is longer than it says: then it would
      // go on with parts nobody can ask for. Its own list has to say so: that part can also come from an earlier run.
      // (A worker's last parts can still be on their way.)
      if (view.running && f.stopBefore === null && f.made >= f.total - 1 && !view.arriving.length && this.newestListed(f) >= f.total - 1) {
        this.endRun(f, 'it has made the last part');
        continue;
      }
      const next = nextRun(view, has, f.limits);
      f.gapSince = next.do === 'nothing' && !f.gone ? next.gapSince : null;
      if (next.do === 'nothing' || (f.gone && !(next.do === 'end' && next.why === 'reached'))) return;
      if (next.do === 'end' && next.why === 'reached') {
        // A run on this server was told where to stop and ends by itself. A worker's has to be ended, once its list says
        // how long its last part is.
        if (!f.remote || this.newestListed(f) < f.stopBefore! - 1) return;
        const short = this.endRun(f, 'it has come to a finished part');
        if (f.made >= this.startNumber) this.progress(f);
        if (short === 'differs') this.tryLater(f, ENDS_ELSEWHERE, true);
        if (this.failed) return;
        continue;
      }
      if (next.do === 'end') {
        this.endRun(f, 'the player is somewhere else');
        continue;
      }
      // The last run failed: only a part somebody waits for is worth another try, and not without a break.
      if (f.rule.failing && (wanted !== next.from || f.rule.state(view.now) !== 'try')) return;
      // (A skip is one after a step too: others that follow count from it.)
      const why = f.rule.failing ? 'retry' : next.why === 'skip' ? 'skip' : f.nextWhy ?? next.why;
      // (Once: when the film has moved, what is there now is looked at again. After a failure it is moveFilm that says who goes on.)
      if (!asked && why !== 'retry' && (why === 'skip' || f.isBack)) {
        asked = true;
        if (this.moveAtSkip(why === 'skip' ? 'after a skip' : 'for another quality')) continue;
      }
      this.beginRun(f, next.from, next.stopBefore, why);
      return;
    }
  }

  /** Pause a run that is far ahead of the player, or a prepared one that has its first parts; let it go on in time. */
  private pace(f: FilmState) {
    if (!this.proc || this.exited || !this.pause?.works) return;
    if (this.madeAll(f)) return this.goOn('only its end is left', ['ahead', 'prepared', 'room']);
    // (Not `room`: a player with enough film in hand can wait.)
    if (this.awaited(f)) return this.goOn('somebody waits for a part it has yet to make', ['ahead', 'prepared']);
    if (this.holdUntil !== null) {
      if (f.made >= this.holdUntil) this.setHold('prepared', true, 'its first parts are ready');
      return;
    }
    // Parts without a header are none in hand, and only while the run goes on is that found to be lost (lookForHeaders).
    if (f.made >= this.startNumber && this.hasHeader(f.runs) === false) return this.goOn('its header isn\'t here yet', ['ahead']);
    const lead = this.lead(f);
    if (lead < f.limits.resumeBelow) this.setHold('ahead', false, `${lead} parts ahead`);
    else if (lead > f.limits.pauseAbove) {
      if (f.made >= this.startNumber) this.setHold('ahead', true, `${lead} parts ahead`);
      // It would only make one more that nobody needs. When the player gets near there is a new run.
      else if (!this.runView(f).arriving.length) this.endRun(f, `nothing made yet, and ${lead} parts ahead`);
    }
  }

  /** The run has nothing left to make but its end. (`made` is as of the last look, which room.ts doesn't wait for.) */
  private madeAll(f: FilmState): boolean {
    return firstMissing((n) => f.parts.has(n), f.made + 1, f.stopBefore ?? f.total) === null;
  }

  /** Somebody waits for a part that the run has yet to make. */
  private awaited(f: FilmState): boolean {
    return [...f.waiting].some(({ n }) => n > f.made && n < (f.stopBefore ?? f.total) && !f.parts.has(n));
  }

  /** How many parts are finished ahead of the player. */
  private lead(f: FilmState): number {
    const has = (n: number) => f.parts.has(n);
    return leadOf(has, Math.min(f.asked, wantedPart(this.runView(f), has, f.limits) ?? f.asked), f.total);
  }

  /** The open requests for parts that aren't finished. */
  private open(f: FilmState): { since: number }[] {
    return [...f.waiting].filter(({ n }) => n < f.total && !f.parts.has(n));
  }

  /** For room.ts: how the film is getting on. null: no run is at work on it. (Between two runs that a step makes it still is.) */
  private roomView(now: number): RoomView | null {
    const { film: f, pause, entry: { workerId } } = this;
    const { film: who } = this.opts;
    if (!f || !who || !pause || !this.busy || (this.exited && !f.leaving) || this.failed || f.gone || this.madeAll(f)) return null;
    const lead = this.lead(f);
    const open = this.open(f).map(({ since }) => since);
    const inHandMs = who.hand.value(now);
    // As pace() is about to decide: it would go on now, but for the others.
    const farAhead = pause.reasons.has('ahead') && lead >= f.limits.resumeBelow && !this.awaited(f);
    return {
      id: this.id, film: who, machine: this.device, viewer: who.viewer,
      leadMs: lead * f.limits.seconds * 1000, handMs: who.handCounts ? inHandMs : null, sinceStartMs: now - who.hand.startedAt,
      short: runningShort(open.length > 0, inHandMs), waitedOn: open.length > 0, waitingMs: open.length ? now - Math.min(...open) : 0,
      spare: this.holdUntil !== null || !f.wanted, held: pause.reasons.has('room') ? this.givesFor : [], stillSince: pause.stillSince,
      canPause: pause.works && !f.leaving && !farAhead && !pause.reasons.has('prepared') && (!workerId || workerPauses(workerId)),
    };
  }

  /** From room.ts, which also says so in the log: stand still for others, because of what it can give, or go on. */
  private holdForRoom(why: readonly Gives[]) {
    this.givesFor = why;
    this.setHold('room', why.length > 0, 'room');
  }

  private goOn(why: string, reasons: HoldReason[]) {
    for (const reason of reasons) this.setHold(reason, false, why);
  }

  /** A reason to pause the run begins or ends. */
  private setHold(reason: HoldReason, on: boolean, why: string) {
    const { pause } = this;
    if (!pause) return;
    const before = pause.paused;
    pause.set(reason, on);
    if (this.film && reason !== 'room' && pause.paused !== before) log.debug(`Conversion ${this.id}: ${on ? 'paused' : 'goes on'} after part ${this.film.made} (${why})`);
  }

  /** Whether the player is watching this quality. One it has left makes only what is still being waited for. */
  setWanted(on: boolean) {
    const { film: f } = this;
    if (!f || f.wanted === on) return;
    if (!on) this.quietCountsOn(f);
    f.wanted = on;
    if (!on) return this.step();
    // Back to it: the first request for a part says where to go on. (The one for the init segment comes before that.)
    f.placeUnknown = true;
    f.isBack = this.exited;
    // (What has passed since it was left has counted in the other quality.)
    f.quietMs = 0;
  }

  /**
   * With a header for each part: the one that part n belongs to, which is that of the run that made it. A request for it is one
   * for the part, and is answered when that would be.
   */
  async partHeader(n: number, ms = filmTiming.requestMs, signal?: AbortSignal): Promise<string> {
    if (!this.film || !this.headerPerPart) throw new HttpError(404, 'Segment not available', 'not_found');
    if (this.holdUntil != null) this.release();
    return this.filmPart(this.film, n, ms, signal, true);
  }

  /** What a request for a part that isn't there is told at once, instead of waiting; null: wait. */
  private refusal(f: FilmState, n: number): HttpError | null {
    if (this.killed) return streamStopped();
    if (n >= f.total && !f.asking) return new HttpError(416, 'The film has ended before this part', 'past_end');
    if (f.full) return new HttpError(503, filmNotes.diskFull, 'segment_disk_full');
    if (this.failed && f.startAgain) return new HttpError(410, 'This film has to be started again from here', 'start_again');
    if (this.failed) return new HttpError(410, 'This film could not be converted', 'conversion_failed');
    return null;
  }

  /** waitForSegment for a film: put the request where step() sees it and wait for the part. `header`: it is for the header of that part. */
  private async filmPart(f: FilmState, n: number, timeoutMs: number, signal?: AbortSignal, header = false): Promise<string> {
    if (this.killed) throw streamStopped();
    if (n >= f.planned) throw new HttpError(404, 'Segment not available', 'not_found');
    if (signal?.aborted) throw noLongerAsked();
    // Past the real end: the player's place stays where there is film.
    if (n >= f.total && !f.asking) throw this.refusal(f, n);
    f.asked = n;
    const askedAt = (f.askedAt = filmTiming.now());
    f.placeUnknown = false;
    // A film that was given up stays so for the parts the last run was to make; somewhere else it gets another try. (Also when
    // the part is there without the header of its run: nobody looks whether that is lost while the film is given up. And when its
    // player has to start again, that is looked at anew: lookAtMachine.)
    if (this.failed && !this.canGoOut(f, n) && (n < this.startNumber || n > f.made + 1 + f.limits.waitAhead)) {
      this.failed = null;
      f.startAgain = false;
      f.rule.ok();
    }
    let doubtSince: number | null = null;
    let justAsked = true;
    return this.whileWaiting(f, { n, since: askedAt }, timeoutMs, signal, () => {
      // One look says whether it is there. A part that gets its name between two of them would go out without step() having
      // taken it in as the run's newest: nobody would ask then whether it was cut short.
      const there = f.parts.has(n);
      if (there && n > f.made) this.step();
      if (there && f.parts.has(n)) {
        if (this.maybeShort(f, n)) {
          // (While its worker is gone the word that its run has ended can't come.)
          doubtSince = f.gone ? filmTiming.now() : doubtSince ?? filmTiming.now();
          if (filmTiming.now() - doubtSince < DOUBT_MS) return null;
        }
        // (A worker's part can arrive before its header: lookForHeaders.)
        const run = f.parts.madeBy(n)!;
        if (!this.hasHeader(run) || !this.mayGoOut(f, run)) return null;
        this.partsStay(f);
        return header ? path.join(this.dir, runFiles(run).init) : f.parts.path(n);
      }
      doubtSince = null;
      // The player has moved on since, and nothing is going that could still come by here.
      if (!this.refusal(f, n) && this.exited && !f.leaving && Math.abs(f.asked - n) > SUPERSEDED_SEGMENTS && wantedPart(this.runView(f), (k) => f.parts.has(k), f.limits) !== n) throw noLongerAsked();
      // It can be held back, for others that come with it (wantedPart) or after another skip (nextRun): not until the next
      // look, only until that is clear.
      if (justAsked) {
        justAsked = filmTiming.now() - askedAt < f.limits.skipEveryMs;
        this.step();
      }
      return null;
    });
  }

  /**
   * Whether this part, the last of the run at work, was cut short, or cut off by a full disk, or its list doesn't say yet.
   * Such a part is thrown away when the run ends, a moment later; a player that got it before would leave a hole there. (A
   * worker's list can come late, or not at all: its parts are served as they come, unless the list says that they are short.)
   * The part right before the run's first is the last one of an earlier run: in doubt as well, unless it is known to be whole.
   */
  private maybeShort(f: FilmState, n: number): boolean {
    if (this.exited || n < f.made) return false;
    if (n < this.startNumber) return !f.remote && !f.whole.has(n);
    // (One look for both: on Windows a list can't be read while the next one takes its place, and what isn't in it is in doubt.)
    const list = this.listOf(f);
    return (!f.remote && n === f.made && this.newestListed(f, list) < n) || this.shortPart(f, list)?.n === n;
  }

  /**
   * initSegment for a film: it comes with a run's first part, so wait for that like a request for it. The one that goes out first
   * does for the whole film.
   */
  private async filmInit(f: FilmState, timeoutMs: number, signal?: AbortSignal): Promise<string> {
    // Nothing of this job has gone out, and its player asks for the header: so it takes the one that it gets now, whatever it had for this
    // quality before (in Auto, from an earlier job). Android's player asks again whenever it comes back to a quality. One in a browser asks
    // only while it has none, and never again: there the parts of a new job have to fit the header of the old one (fitsHeader).
    if (f.headerOf === null) this.headerMemory.sent = null;
    const request = { n: this.startNumber, since: filmTiming.now() };
    const served = () => {
      if (this.killed) throw streamStopped();
      const init = f.headerOf !== null && runFiles(f.headerOf).init;
      return init && this.sizeOf(init) ? path.join(this.dir, init) : null;
    };
    return served() ?? this.whileWaiting(f, request, timeoutMs, signal, () => {
      // (An empty one had no room on the disk.)
      if (f.headerOf === null && f.parts.has(this.startNumber) && this.sizeOf(f.files.init) && this.mayGoOut(f, f.runs)) f.headerOf = f.runs;
      // A skip meanwhile: the new run's first part is the one that counts.
      request.n = this.startNumber;
      return served();
    });
  }

  /** Keep a request among those that wait until `ready` has a file for it, or there is a reason to refuse it. */
  private async whileWaiting(f: FilmState, request: { n: number; readonly since: number }, timeoutMs: number, signal: AbortSignal | undefined, ready: () => string | null): Promise<string> {
    const leave = () => void f.waiting.delete(request);
    if (signal?.aborted) throw noLongerAsked();
    f.waiting.add(request);
    signal?.addEventListener('abort', leave, { once: true });
    try {
      this.step();
      for (let t0 = filmTiming.now(), waited = 0; waited < timeoutMs; waited = filmTiming.now() - t0) {
        const file = ready();
        if (file) return file;
        const no = this.refusal(f, request.n);
        if (no) throw no;
        if (signal?.aborted) throw noLongerAsked();
        await sleep(pollDelay(waited));
        // The next try after a failed run is due at its time, not at the next look.
        if (this.exited && f.rule.failing) this.step();
      }
      throw retryLater(503, 'This part is not ready yet, ask again', 'not_ready', 1);
    } finally {
      leave();
      signal?.removeEventListener('abort', leave);
    }
  }

  /* ------------------------------ playlists ----------------------------- */

  /** Full VOD playlist for transcode mode so players can seek anywhere immediately. */
  vodPlaylist(query: string): string {
    const seg = this.segmentSeconds;
    const dur = Math.max(0, (this.opts.durationSec ?? 0) - this.opts.startSec);
    const count = Math.max(1, Math.ceil(dur / seg));
    const fmp4 = this.segmentType === 'fmp4';
    const lines = ['#EXTM3U', `#EXT-X-VERSION:${fmp4 ? 7 : 3}`, `#EXT-X-TARGETDURATION:${seg}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'];
    const { headerPerPart } = this;
    if (fmp4 && !headerPerPart) lines.push(`#EXT-X-MAP:URI="init.mp4${query}"`);
    for (let i = 0; i < count; i++) {
      const d = i === count - 1 ? dur - i * seg || seg : seg;
      if (headerPerPart) lines.push(`#EXT-X-MAP:URI="seg${i}_init.mp4${query}"`);
      lines.push(`#EXTINF:${d.toFixed(3)},`, `seg${i}.${this.segmentExt}${query}`);
    }
    lines.push('#EXT-X-ENDLIST');
    return lines.join('\n') + '\n';
  }

  /** ffmpeg's own (event) playlist with tokenised segment URLs; live: the job's own (livePlaylist). */
  rewrittenPlaylist(query: string): string {
    if (this.opts.mode === 'live') return this.livePlaylist(query);
    const p = path.join(this.dir, 'ff.m3u8');
    const txt = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '#EXTM3U\n';
    // A movie remux can be minutes ahead by the time the player joins. Without
    // a start hint, an unfinished EVENT looks like a live stream. Segment zero
    // is already the requested point for a remux resumed by ffmpeg.
    const anchored = txt.replace(/^#EXTM3U\r?\n/, '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0.000,PRECISE=YES\n');
    return anchored.split(/\r?\n/).map((l) => {
      if (l.startsWith('#EXT-X-MAP:')) return l.replace(/URI="([^"]+)"/, (_m, u: string) => `URI="${path.basename(u)}${query}"`);
      return (l.endsWith('.ts') || l.endsWith('.m4s')) && !l.startsWith('#') ? path.basename(l) + query : l;
    }).join('\n');
  }

  /**
   * Live: the media playlist players get, built from the job's list rather than passed on from ffmpeg, whose playlist
   * changed its target duration with the segments in its window and started over, one segment long, on every
   * reconnect. This one keeps one target duration, keeps the earlier run's segments listed across a reconnect (with
   * EXT-X-DISCONTINUITY, counted in EXT-X-DISCONTINUITY-SEQUENCE once it scrolls off), never ends while running, and
   * has players start LIVE_START_BEHIND_SECONDS back (a cold channel's first, shorter playlist: at its start).
   */
  private livePlaylist(query: string): string {
    this.liveSync();
    const { list, tail, td, discSeq, version } = this.live;
    const lines = ['#EXTM3U', `#EXT-X-VERSION:${version}`, `#EXT-X-TARGETDURATION:${td}`, `#EXT-X-MEDIA-SEQUENCE:${list[0]?.seq ?? (tail ? tail.seq + 1 : 0)}`,
      `#EXT-X-DISCONTINUITY-SEQUENCE:${discSeq}`, '#EXT-X-INDEPENDENT-SEGMENTS', `#EXT-X-START:TIME-OFFSET=-${Math.max(LIVE_START_BEHIND_SECONDS, 3 * td).toFixed(1)}`];
    for (const e of list) {
      if (e.disc) lines.push('#EXT-X-DISCONTINUITY');
      lines.push(`#EXTINF:${e.dur.toFixed(6)},`, `seg${e.n}.${this.segmentExt}${query}`);
    }
    return lines.join('\n') + '\n';
  }

  /**
   * Live: segment `n` is not on disk and will not be again: older than the playlist (a player that fell behind or came
   * back from a pause) or skipped past. Answered with a 404 at once, so the player reloads the playlist instead of
   * waiting 20 s for it.
   */
  liveSegmentGone(n: number): boolean {
    if (this.segmentExists(n)) return false;
    this.liveSync();
    const first = this.live.list[0]?.n;
    // Looked at again last: ffmpeg may have just written the segment asked for, which makes it the newest one.
    return ((first !== undefined && n < first) || n <= this.latestSegment()) && !this.segmentExists(n);
  }

  stop() {
    // (In Auto a quality can be stopped for the next one to begin at all: RenditionManager ensure.)
    if (this.film) this.quietCountsOn(this.film);
    this.killed = true;
    this.clearLiveTimers();
    jobLoad.delete(this.id);
    this.stopProcess();
    this.leaveRoom?.();
    this.leaveRoom = null;
    releaseRuns(this.id);
    if (this.film) {
      this.stopAsking(this.film);
      this.film.reading.stop?.abort();
      this.film.fileTest?.abort();
    }
    TranscodeJob.films.delete(this);
    if (!TranscodeJob.films.size && TranscodeJob.filmTimer) {
      clearInterval(TranscodeJob.filmTimer);
      TranscodeJob.filmTimer = null;
    }
    removing.add(this.dir);
    setTimeout(() => {
      // A segment still being sent keeps its file open on Windows (EBUSY): never let that crash the server.
      fs.promises.rm(this.dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 }).catch((e) => log.debug(`Could not remove ${this.dir}: ${(e as Error).message}`))
        .finally(() => removing.delete(this.dir));
    }, 2000);
    // (Last of all: nothing of the film is left by now.)
    if (this.film) this.takeShown(this.film);
  }
}

/** A finished live segment: its file number, the media sequence number players know it by, its length, and whether a discontinuity comes before it. */
interface LiveEntry { n: number; seq: number; dur: number; disc: boolean }

/** A request still waiting when its job was stopped (session ended or replaced, rendition dropped): a 404, not a 500. */
export const streamStopped = () => new HttpError(404, 'The stream has stopped', 'stream_stopped');
/** A request that was given up, or for a place in the film the player has left. */
const noLongerAsked = () => new HttpError(404, 'Segment no longer requested', 'segment_superseded');
/**
 * Live watchdog timing: how often it looks, the shortest stall it acts on (stallMs fixes it, for tests), the first and
 * longest pause before reconnecting, how long without any new video before it gives up (refusedGiveUpMs when the
 * source refuses the stream with an HTTP error), and the window over which it checks that a channel keeps up with real time.
 */
export const liveTiming = {
  watchMs: 5000, stallMinMs: 30000, stallMs: 0, firstDelayMs: 1000, restartMaxDelayMs: 30000, giveUpMs: 5 * 60_000, refusedGiveUpMs: 60_000, rateWindowMs: 120_000,
};
/**
 * Film jobs: how long a request waits for its part, how long a file may take to say where the film ends, the limits for
 * parts of a length (filmRuns.ts), and the clock. Tests replace them.
 */
export const filmTiming = { requestMs: 30_000, endMs: 10_000, limits: partLimits, now: () => performance.now() };

/** Two heights as the dashboard writes them (sessionDetails.ts withJob); where it would write the same twice, as they are. */
function twoHeights(a: number, b: number, source: { width?: number | null; height?: number | null }): string[] {
  const names = [a, b].map((h) => convertedLabel(h, source));
  return names[0] === names[1] ? [`${a}p`, `${b}p`] : names;
}

const THIS_SERVER = 'this server';
/**
 * The notes a film's conversion can have on the dashboard (TranscodeInfo.notes, and why it is converted: startsSmaller). `who`: the name of the computer
 * that was too slow, when it wasn't this server.
 */
export const filmNotes = {
  diskFull: 'The segment disk is full',
  faster: (who = THIS_SERVER) => `Faster setting used: ${who} could not keep up`,
  /** The heights before and after. */
  smaller: (from: number, to: number, source: { width?: number | null; height?: number | null }, who = THIS_SERVER) => {
    const [before, after] = twoHeights(from, to, source);
    return `Picture lowered to ${after}: ${who} could not convert ${before} as fast as it plays`;
  },
  /**
   * For the viewer as well: a film that begins smaller than it would have, since an earlier one couldn't keep up (keepUp.ts). In
   * Auto with the names of the two sizes in its player's list (`before`, `now`).
   */
  startsSmaller: ({ tooMuch, size }: Beginning, who = THIS_SERVER, [before, now] = twoHeights(tooMuch, size, {})) => `Starting at ${now}: ${who} could not keep up at ${before}`,
  slowReading: 'Reading the file is slower than playback: check the disk or network share',
  tooMuch: '4K HDR is too much for this server\'s processor: turn on hardware conversion',
  /** The film goes on elsewhere: it has left a computer that helps, or this server. */
  movedTooSlow: (computer: string) => `Moved from ${computer}: it was too slow for this film`,
  movedTooSlowHere: 'Moved from this server: it was too slow for this film',
  movedPaused: (computer: string) => `Moved from ${computer}: it takes no films just now`,
} as const;

/**
 * Films that end sooner than their file says, by path: found by converting them, and right for as long as the file stays as
 * it is. (Its size alone doesn't tell: a download can have its whole size from the start.)
 */
const filmEnds = new Map<string, { size: number; mtimeMs: number; seconds: number }>();
const sameFile = (a: { size: number; mtimeMs: number }, b: { size: number; mtimeMs: number }) => a.size === b.size && a.mtimeMs === b.mtimeMs;
/** Where a film really ends, in seconds, when a conversion has found out that its file gives a wrong length. */
export const filmEnd = (input: string): number | null => filmEnds.get(input)?.seconds ?? null;
/**
 * filmEnd for a new start: another file may have taken the place of the one that was converted. A share that is away or
 * doesn't answer can't say, so what is known stays.
 */
export async function filmEndNow(input: string): Promise<number | null> {
  const known = filmEnds.get(input);
  const file = known && await lookAt(input);
  // (Unless it has been found out again meanwhile.)
  if (file && !sameFile(file, known) && filmEnds.get(input) === known) filmEnds.delete(input);
  return filmEnd(input);
}
/**
 * Not for what isn't a file on this server, is gone, or is no longer as it was when the end was found (`before`): a later
 * start finds out again.
 */
async function rememberEnd(input: string, seconds: number, before: Promise<fs.Stats | null>) {
  const [then, file] = [await before, await lookAt(input)];
  if (!then || !file || !sameFile(then, file)) return;
  filmEnds.set(input, { size: file.size, mtimeMs: file.mtimeMs, seconds });
  log.debug(`${redactUrl(input)} really ends at ${seconds.toFixed(3)} s`);
}

/**
 * The time of a film's last picture (or sound), counted from its start and looked for from `from` seconds on. null when
 * there is none, the file could not be read to its end, that took too long, or `stop` came first.
 */
async function lastPacketAt(o: TranscodeOptions, from: number, stop: AbortSignal): Promise<number | null> {
  const http = !path.isAbsolute(o.input);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(filmTiming.endMs)]);
  /** The time at which the file begins: its own times count on from there. */
  let start = 0;
  /** The times of the pictures in these places (ffprobe's -read_intervals); null: they could not be read. */
  const look = (...places: string[]) => new Promise<number[] | null>((resolve) => {
    const args = ['-v', 'warning', '-select_streams', o.hasVideo ? 'v:0' : 'a:0', '-show_entries', 'packet=pts_time:format=start_time', '-of', 'csv', '-read_intervals', places.join(','),
      ...(http ? [...(o.inputArgs ?? []), ...REMOTE_PROTOCOLS] : []), o.input];
    execFile(config.ffprobe, args, { signal, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 ** 2 }, (e, out, said) => {
      // It ends well when the source breaks off, and with an error past the end of some films: what it says is what counts.
      const cut = signal.aborted || (e as NodeJS.ErrnoException | null)?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      if (cut || SOURCE_LOST.test(said) || (http && CONNECTION_LOST.test(said))) return resolve(null);
      const times = (kind: string) => [...out.matchAll(new RegExp(`^${kind},(-?[\\d.]+)`, 'gm'))].map((m) => Number(m[1]));
      start = times('format')[0] ?? 0;
      resolve(times('packet').map((t) => t - start));
    });
  });
  const latest = (times: number[]) => times.reduce((a, b) => Math.max(a, b), -Infinity);
  /**
   * From here to the end of the file. It needs an end, one that no film reaches: ffprobe 8.0 (Ubuntu 26.04) names no
   * picture at all for a place without one when it is asked for the start time as well.
   */
  const onFrom = (place: string) => `${place}%+#99999999`;
  let times = await look(onFrom(`+${from}`));
  if (times && !times.length) {
    // An MP4 file that was cut off has its index at the front, for the whole film, and gives nothing at all past its last
    // picture. So look back: for the last place that has one, in twenty steps, then in twenty smaller ones from there.
    let place = 0;
    for (const step of [from / 20, from / 400]) {
      const first = start + place;
      times = await look(...Array.from({ length: 20 }, (_, i) => `${(first + i * step).toFixed(3)}%+#1`));
      if (!times?.length) return null;
      place = latest(times);
    }
    times = await look(onFrom(`+${place.toFixed(3)}`));
  }
  return times?.length ? latest(times) : null;
}
/**
 * Live HTTP inputs: fail a read that gets no data for 20 s (ffmpeg's default is to wait for ever), so a stalled
 * provider connection ends and is reconnected.
 */
const liveReadTimeoutArgs = (input: string | null | undefined): string[] => (input && /^https?:/i.test(input.trim()) ? ['-rw_timeout', '20000000'] : []);
/** A waiting request this far from the player's latest one belongs to a position the player has left. */
const SUPERSEDED_SEGMENTS = 8;

export function cleanupTranscodeDir() {
  try {
    for (const d of fs.readdirSync(config.transcodeDir)) fs.rmSync(path.join(config.transcodeDir, d), { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}
