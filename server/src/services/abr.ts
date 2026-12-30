/**
 * Adaptive bitrate streaming for transcodes.
 *
 * A transcode can be offered as a multi-variant HLS master playlist (a "ladder" of renditions, e.g. 1080p/720p/480p/360p).
 * Renditions are encoded lazily: only the rendition the client is fetching has an encoder running. When the player
 * switches (hls.js ABR, AVPlayer, ExoPlayer), the new rendition's encoder starts at the requested segment. Every
 * rendition uses the same segment length and forced keyframes at n × segmentSeconds (see TranscodeJob / buildArgs), and
 * a run started at segment N seeks to exactly N × segmentSeconds, so segment N of every rendition covers the same media
 * time and players switch seamlessly. Idle rendition encoders are stopped after `renditionIdleSeconds`, or two segments'
 * time once the player has settled on another rendition (see reapIdle).
 *
 * When the machine that converts has no place for a second one (gpuSelect.ts hasRoom) only one rendition runs at a time: a
 * switch stops the old encoder and restarts at the new bitrate from the current segment — the "restart" fallback, still
 * seamless for players because segment numbering and timing don't change.
 */
import fs from 'node:fs';
import type { ConverterWord, HlsRendition, StreamingSettings, TranscodeVideoCodec } from '@mediamax/shared';
import { getSettings, transcodingChanges } from './settings.js';
import { freesPlace, roomHere } from './conversionLimit.js';
import { TranscodeJob, settleForm, targetHeight, type MachineMemory, type StuckMemory, type TranscodeOptions } from './transcoder.js';
import type { HeaderMemory } from './filmForm.js';
import { hasRoom, jobLoad } from './gpuSelect.js';
import { logger } from '../util/log.js';
import { HttpError, notFound } from '../util/errors.js';

const log = logger('abr');

/* ------------------------------ settings ------------------------------ */

export const DEFAULT_STREAMING: StreamingSettings = { adaptive: true, renditionIdleSeconds: 20, remoteMaxBitrate: null, bandwidthTestMaxBytes: 20 * 1024 * 1024 };

export function streamingSettings(): StreamingSettings {
  return { ...DEFAULT_STREAMING, ...(getSettings().streaming ?? {}) };
}

/* ------------------------------- limits -------------------------------- */

/** Share of measured throughput a stream may use (headroom for bitrate peaks and other traffic). */
const BANDWIDTH_SAFETY = 0.8;

export interface BitrateCaps {
  /** Hard cap from device profile, user preference and the remote limit (kbps); Infinity = none. */
  capKbps: number;
  /** Cap used for the direct-play decision: also limited by measured bandwidth. */
  decisionKbps: number;
  /** Measured bandwidth is the tighter limit. */
  bandwidthLimited: boolean;
}

export function bitrateCaps(i: { profileMax?: number | null; userMax?: number | null; isLocal: boolean; measuredKbps?: number | null; remoteMax?: number | null }): BitrateCaps {
  const caps = [i.profileMax, i.userMax, i.isLocal ? null : i.remoteMax].filter((x): x is number => typeof x === 'number' && x > 0);
  const capKbps = caps.length ? Math.min(...caps) : Infinity;
  const measured = i.measuredKbps && i.measuredKbps > 0 ? i.measuredKbps * BANDWIDTH_SAFETY : Infinity;
  return { capKbps, decisionKbps: Math.min(capKbps, measured), bandwidthLimited: measured < capKbps };
}

/* -------------------------------- ladder -------------------------------- */

/** Rungs (H.264-equivalent video kbps), matching the clients' quality presets. */
const RUNGS: { height: number; kbps: number }[] = [
  { height: 2160, kbps: 20000 },
  { height: 1440, kbps: 10000 },
  { height: 1080, kbps: 8000 },
  { height: 720, kbps: 4000 },
  { height: 480, kbps: 1500 },
  { height: 360, kbps: 720 },
];
const MAX_RENDITIONS = 4;
const MIN_KBPS = 300;

export interface LadderInput {
  sourceWidth: number | null;
  sourceHeight: number | null;
  /** Source total bitrate (kbps), if known. */
  sourceKbps: number | null;
  /** Hard cap (kbps, Infinity = none). Measured bandwidth is NOT applied here: the ladder lets players step up later. */
  capKbps: number;
  /** Device max output height. */
  maxHeight: number | null;
  /** Audio bitrate per rendition (kbps). */
  audioKbps: number;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const rungs0 = (maxH: number) => RUNGS.filter((r) => r.height <= maxH);

/**
 * Renditions for a source: rungs no taller than the source/device, bitrates capped by the source bitrate and the hard
 * cap, rungs too close in bitrate to the one above dropped, at most MAX_RENDITIONS, highest first.
 */
export function buildLadder(i: LadderInput): HlsRendition[] {
  const srcH = i.sourceHeight ?? 1080;
  const maxH = Math.min(srcH, i.maxHeight ?? Infinity);
  const aspect = i.sourceWidth && i.sourceHeight ? i.sourceWidth / i.sourceHeight : 16 / 9;
  if (!rungs0(maxH).length) return [{ id: 0, height: srcH, width: even(srcH * aspect), videoKbps: Math.max(MIN_KBPS, Math.min((i.sourceKbps ?? 912) - i.audioKbps, Number.isFinite(i.capKbps) ? i.capKbps - i.audioKbps : 720)), bandwidth: 0, label: `${srcH}p` }].map((r) => ({ ...r, bandwidth: Math.round((r.videoKbps + i.audioKbps) * 1000 * 1.08) }));
  // Video share of the source bitrate: no point encoding above what the source carries.
  const srcVideo = i.sourceKbps ? Math.max(MIN_KBPS, i.sourceKbps - i.audioKbps) : Infinity;
  const cap = Number.isFinite(i.capKbps) ? Math.max(MIN_KBPS, i.capKbps - i.audioKbps) : Infinity;
  // (A source between rungs, e.g. 800p, starts at the next rung down: the transcoder picks output height by bitrate.)
  const rungs = RUNGS.filter((r) => r.height <= maxH);
  const out: { height: number; kbps: number }[] = [];
  for (const r of rungs) {
    const kbps = Math.round(Math.min(r.kbps, srcVideo, cap));
    // The bitrate has to be worth the height: targetHeight() is what the transcoder will actually output.
    const h = Math.min(r.height, targetHeight(kbps, srcH, r.height) ?? r.height);
    const prev = out[out.length - 1];
    if (prev && (kbps >= prev.kbps * 0.85 || h >= prev.height)) continue;
    out.push({ height: h, kbps });
  }
  if (!out.length) out.push({ height: Math.min(360, srcH), kbps: Math.max(MIN_KBPS, Math.min(cap, 720)) });
  return out.slice(0, MAX_RENDITIONS).map((r, idx) => ({
    id: idx,
    height: r.height,
    width: even(r.height * aspect),
    videoKbps: r.kbps,
    // Peak: rate control allows maxrate = target; add audio and ~8% container overhead.
    bandwidth: Math.round((r.kbps + i.audioKbps) * 1000 * 1.08),
    label: `${r.height}p`,
  }));
}

/** Best rendition for a measured bandwidth: the highest whose BANDWIDTH fits within the safety share, else the lowest. */
export function pickStartRendition(ladder: HlsRendition[], measuredKbps: number | null | undefined): number {
  if (!ladder.length) return 0;
  if (!measuredKbps || measuredKbps <= 0) return ladder[0].id;
  const budget = measuredKbps * 1000 * BANDWIDTH_SAFETY;
  const fit = ladder.find((r) => r.bandwidth <= budget);
  return (fit ?? ladder[ladder.length - 1]).id;
}

/** RFC 6381 codec string for a rendition, or null when unknown (CODECS is then omitted). */
export function codecsAttr(codec: TranscodeVideoCodec, height: number | null, audio: 'aac' | 'copy' | string | null): string | null {
  const big = (height ?? 1080) > 1080;
  const v = codec === 'hevc' ? (big ? 'hvc1.1.6.L153.90' : 'hvc1.1.6.L120.90') : codec === 'av1' ? 'av01.0.08M.08' : big ? 'avc1.640033' : 'avc1.640028';
  if (audio === 'aac') return `${v},mp4a.40.2`;
  if (audio == null) return v;
  // Audio given as an RFC 6381 string (audio.ts audioCodecString) or a codec name: E-AC-3 must be listed as "ec-3"
  // or hls.js / AVPlayer reject the variant.
  const a = AUDIO_CODEC_STRINGS[audio] ?? (/^(mp4a\.40\.\d+|ec-3|ac-3|fLaC|Opus|alac|mlpa|dts[chle])$/.test(audio) ? audio : null);
  return a ? `${v},${a}` : null;
}

const AUDIO_CODEC_STRINGS: Record<string, string> = { eac3: 'ec-3', ac3: 'ac-3', flac: 'fLaC', opus: 'Opus', mp3: 'mp4a.40.34', truehd: 'mlpa' };

/**
 * Muxed audio described by an EXT-X-MEDIA tag without URI (RFC 8216 §4.3.4.1: the audio is in the variant itself).
 * Used for E-AC-3 so players see the channel count, and `CHANNELS="16/JOC"` when Dolby Atmos (JOC) is copied.
 */
export interface MasterAudio {
  channels: string;
  name: string;
  language?: string | null;
}

/** Multi-variant master playlist. The start rendition is listed first (players without their own estimate start there). */
export function masterPlaylist(ladder: HlsRendition[], startId: number, query: string, codecs: (r: HlsRendition) => string | null, audio?: MasterAudio | null): string {
  const ordered = [...ladder.filter((r) => r.id === startId), ...ladder.filter((r) => r.id !== startId)];
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-INDEPENDENT-SEGMENTS'];
  if (audio) {
    const lang = audio.language ? `,LANGUAGE="${audio.language.replace(/"/g, '')}"` : '';
    lines.push(`#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="${audio.name.replace(/"/g, '')}"${lang},DEFAULT=YES,AUTOSELECT=YES,CHANNELS="${audio.channels}"`);
  }
  for (const r of ordered) {
    const c = codecs(r);
    const attrs = [`BANDWIDTH=${r.bandwidth}`, `AVERAGE-BANDWIDTH=${Math.round(r.bandwidth * 0.85)}`];
    if (r.width && r.height) attrs.push(`RESOLUTION=${r.width}x${r.height}`);
    if (c) attrs.push(`CODECS="${c}"`);
    if (audio) attrs.push('AUDIO="aud"');
    attrs.push(`NAME="${r.label}"`);
    lines.push(`#EXT-X-STREAM-INF:${attrs.join(',')}`, `r${r.id}.m3u8${query}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * VOD media playlist of one rendition: every segment listed up front (segments are produced on demand). `headerPerPart`: in
 * fMP4 each of them has its own header there, instead of one for all.
 */
export function renditionPlaylist(prefix: string, durationSec: number, seg: number, segExt: string, fmp4: boolean, query: string, headerPerPart = false): string {
  const count = Math.max(1, Math.ceil(durationSec / seg));
  const lines = ['#EXTM3U', `#EXT-X-VERSION:${fmp4 ? 7 : 3}`, `#EXT-X-TARGETDURATION:${seg}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD', '#EXT-X-INDEPENDENT-SEGMENTS'];
  if (fmp4 && !headerPerPart) lines.push(`#EXT-X-MAP:URI="${prefix}init.mp4${query}"`);
  for (let n = 0; n < count; n++) {
    const d = n === count - 1 ? durationSec - n * seg || seg : seg;
    if (fmp4 && headerPerPart) lines.push(`#EXT-X-MAP:URI="${prefix}seg${n}_init.mp4${query}"`);
    lines.push(`#EXTINF:${d.toFixed(3)},`, `${prefix}seg${n}.${segExt}${query}`);
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

/* --------------------------- rendition manager --------------------------- */

/** Minimal job surface the manager needs (TranscodeJob; a fake in tests). */
export interface RenditionJob {
  readonly segmentType: 'mpegts' | 'fmp4';
  readonly segmentExt: string;
  readonly exited: boolean;
  /** Counts as an encoder at work, also between two runs (TranscodeJob.busy); default: until it has exited. */
  readonly busy?: boolean;
  info: TranscodeJob['info'];
  start(fromSegment?: number): void;
  stop(): void;
  tick(): void;
  /** Whether this is the rendition the player is on. */
  setWanted?(on: boolean): void;
  /** What the player is told of its converter, for it chooses the size itself. `larger`: the height of the next larger rendition. */
  converterWord?(larger: number | null): ConverterWord | null;
  /** The player goes on with a smaller rendition. This one may be stopped next. */
  leftForSmaller?(): void;
  /** `ms`: the longest wait; `signal`: the player has given the request up. */
  waitForSegment(n: number, ms?: number, signal?: AbortSignal): Promise<string>;
  initSegment(ms?: number, signal?: AbortSignal): Promise<string>;
  /** Whether each segment has its own init segment (the same for all renditions of a film), and that one. */
  readonly headerPerPart?: boolean;
  partHeader?(n: number, ms?: number, signal?: AbortSignal): Promise<string>;
}

export interface RenditionManagerOptions {
  sessionId: string;
  ladder: HlsRendition[];
  startRendition: number;
  startSegment: number;
  durationSec: number;
  segmentSeconds: number;
  /** Encoders this session may run at once (1 = restart-style switching). */
  maxActive: number;
  idleMs: number;
  /** `room`: what `roomHere` said. */
  createJob: (id: string, r: HlsRendition, room?: boolean) => RenditionJob;
  /** Whether this server has room for the film below its limit. Asked before an earlier rendition ends for the new one: the film's place can go with it. */
  roomHere?: () => boolean;
  /** May one more encoder start now, beside those at work? Asked while the manager is being made, too. */
  canStartExtra?: () => boolean;
  codecs?: (r: HlsRendition) => string | null;
  /** EXT-X-MEDIA description of the muxed audio (E-AC-3 / Atmos), see MasterAudio. */
  masterAudio?: MasterAudio | null;
  onActiveChange?: (job: RenditionJob) => void;
  now?: () => number;
}

/** `served`: segments it has served since it last became the active rendition. */
interface Entry { job: RenditionJob; lastUsed: number; started: boolean; served: number }
/** A switch has settled once the new rendition has served this many segments. */
const SETTLED_SEGMENTS = 2;

let incarnation = 0;

export class RenditionManager {
  private readonly entries = new Map<number, Entry>();
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  /** Rendition most recently requested by the player. */
  activeId: number;
  /** Rendition switches seen (for the dashboard / tests). */
  switches = 0;
  /** The segment the player asked for last: a new rendition starts there (players fetch its init segment first). */
  private lastSegment = 0;

  constructor(readonly o: RenditionManagerOptions) {
    this.activeId = o.startRendition;
    // Warm up the expected first rendition so the first segment is ready sooner.
    this.ensure(o.startRendition, o.startSegment);
    this.timer = setInterval(() => this.reapIdle(), Math.min(5000, Math.max(250, o.idleMs / 4)));
    this.timer.unref?.();
  }

  private now() {
    return this.o.now?.() ?? Date.now();
  }

  get ladder() {
    return this.o.ladder;
  }

  rendition(id: number): HlsRendition | undefined {
    return this.o.ladder.find((r) => r.id === id);
  }

  runningCount() {
    return [...this.entries.values()].filter((e) => e.started && (e.job.busy ?? !e.job.exited)).length;
  }

  /** Job ids currently held (running or finished but not reaped). */
  heldRenditions(): number[] {
    return [...this.entries.keys()].sort((a, b) => a - b);
  }

  get activeJob(): RenditionJob | null {
    return this.entries.get(this.activeId)?.job ?? null;
  }

  /** Get (creating and starting at `segment` if needed) the job for a rendition, enforcing the encoder budget. */
  private ensure(id: number, segment: number): Entry {
    const r = this.rendition(id);
    if (!r) throw notFound(`Unknown rendition ${id}`);
    if ((r.height ?? 0) < (this.rendition(this.activeId)?.height ?? 0)) this.activeJob?.leftForSmaller?.();
    let e = this.entries.get(id);
    if (!e) {
      const room = this.o.roomHere?.();
      // Budget: stop least-recently-used renditions first.
      const extraAllowed = this.o.canStartExtra ? this.o.canStartExtra() : true;
      const limit = extraAllowed ? this.o.maxActive : 1;
      const others = [...this.entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      while (others.length && others.length >= limit) {
        const [oid, old] = others.shift()!;
        old.job.stop();
        this.entries.delete(oid);
      }
      e = { job: this.o.createJob(`${this.o.sessionId}-r${id}-${++incarnation}`, r, room), lastUsed: this.now(), started: false, served: 0 };
      this.entries.set(id, e);
    }
    if (!e.started) {
      e.job.start(segment);
      e.started = true;
    }
    e.lastUsed = this.now();
    if (this.activeId !== id) {
      log.debug(`Session ${this.o.sessionId}: rendition ${this.activeId} → ${id} at segment ${segment}`);
      this.activeJob?.setWanted?.(false);
      e.job.setWanted?.(true);
      this.activeId = id;
      this.switches++;
      e.served = 0;
      this.o.onActiveChange?.(e.job);
    }
    return e;
  }

  master(query: string): string {
    // CODECS from the encoder the running job actually uses (a hardware → software fallback can change it).
    const info = this.activeJob?.info;
    const codec = codecOfEncoder(info?.videoCodec);
    const audio = info?.audioCodecString ?? (info?.audioCodec === 'aac' ? 'aac' : 'unknown');
    const codecs = this.o.codecs ?? ((r: HlsRendition) => (codec ? codecsAttr(codec, r.height, audio) : null));
    return masterPlaylist(this.o.ladder, this.o.startRendition, query, codecs, this.o.masterAudio ?? null);
  }

  media(id: number, query: string): string {
    const r = this.rendition(id);
    if (!r) throw notFound(`Unknown rendition ${id}`);
    // Every rendition has the same container (TranscodeOptions.form): ask any job.
    const sample = this.entries.get(id)?.job ?? this.activeJob ?? [...this.entries.values()][0]?.job;
    const ext = sample?.segmentExt ?? 'ts';
    return renditionPlaylist(`r${id}_`, this.o.durationSec, this.o.segmentSeconds, ext, sample?.segmentType === 'fmp4', query, sample?.headerPerPart);
  }

  /**
   * `ext`: the file extension asked for; a .m4s name for an MPEG-TS job (or the other way round) is a 404. `signal`: the
   * player has given the request up.
   */
  async segment(id: number, n: number, ext?: string, signal?: AbortSignal): Promise<string> {
    const e = this.ensure(id, n);
    if (ext && ext !== e.job.segmentExt) throw notFound();
    this.lastSegment = n;
    const p = await e.job.waitForSegment(n, undefined, signal);
    if (id === this.activeId) e.served++;
    this.reapIdle();
    return p;
  }

  /** The init segment of segment n, where each has its own. It comes with the segment, which is the one that counts as served. */
  async partHeader(id: number, n: number, signal?: AbortSignal): Promise<string> {
    if (!this.activeJob?.headerPerPart) throw notFound();
    const e = this.ensure(id, n);
    this.lastSegment = n;
    return e.job.partHeader!(n, undefined, signal);
  }

  async init(id: number, signal?: AbortSignal): Promise<string> {
    // A switch to another rendition: encode from where the player is, not from the start of the film.
    const e = this.ensure(id, this.lastSegment);
    return e.job.initSegment(undefined, signal);
  }

  /** The word that goes with a part of this rendition (TranscodeJob.converterWord). */
  converterWord(id: number): ConverterWord | null {
    const height = this.rendition(id)?.height ?? Infinity;
    const larger = Math.min(...this.o.ladder.map((r) => r.height ?? 0).filter((h) => h > height));
    return this.entries.get(id)?.job.converterWord?.(Number.isFinite(larger) ? larger : null) ?? null;
  }

  tick() {
    for (const e of this.entries.values()) e.job.tick();
  }

  /**
   * Stop encoders of renditions the player hasn't asked for in `idleMs` (the active one stays until the session ends).
   * Once a switch has settled, within two segments' time: a rendition the player left kept encoding for the full idle
   * time, holding the encoder while the new one's first segments were made (AVPlayer reads that wait as a slow network).
   * Stopped, not paused: a paused one would still hold its encoder.
   */
  reapIdle() {
    const now = this.now();
    const settled = (this.entries.get(this.activeId)?.served ?? 0) >= SETTLED_SEGMENTS;
    const idleMs = settled ? Math.min(this.o.idleMs, 2 * this.o.segmentSeconds * 1000) : this.o.idleMs;
    for (const [id, e] of [...this.entries.entries()]) {
      if (id === this.activeId) continue;
      if (now - e.lastUsed > idleMs) {
        log.debug(`Session ${this.o.sessionId}: stopping idle rendition ${id}`);
        e.job.stop();
        this.entries.delete(id);
      }
    }
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    // The one that is played last: whoever stands still for that must not go on just before its own end.
    const { activeJob } = this;
    for (const e of this.entries.values()) if (e.job !== activeJob) e.job.stop();
    activeJob?.stop();
    this.entries.clear();
  }
}

/** What the name of a segment says, or that of the header that goes with one segment (segmentName). */
export interface SegmentName {
  /** The quality it is of. null: the name gives none; NaN: what stands there is none, so there is no such segment. */
  quality: number | null;
  n: number;
  /** The kind of segment, or the header of one. */
  kind: 'ts' | 'm4s' | 'header';
}

/** `seg5.m4s` or its header `seg5_init.mp4`, and in Auto `r0_seg5.m4s` and `r0_seg5_init.mp4`. null: another file's name. */
export function segmentName(file: string): SegmentName | null {
  const m = /^(?:([^]*)_)?seg(\d+)(?:\.(ts|m4s)|_init\.mp4)$/.exec(file);
  if (!m) return null;
  return { quality: m[1] === undefined ? null : Number(/^r(\d+)$/.exec(m[1])?.[1]), n: Number(m[2]), kind: (m[3] as 'ts' | 'm4s' | undefined) ?? 'header' };
}

/**
 * Handle a rendition request inside a session's HLS directory: `r<id>.m3u8`, `r<id>_seg<n>.<ts|m4s>`, `r<id>_init.mp4`,
 * `r<id>_seg<n>_init.mp4`.
 * Returns null when `file` isn't a rendition path. `signal`: the player has given the request up.
 */
export async function renditionRequest(m: RenditionManager, file: string, query: string, signal?: AbortSignal): Promise<{ kind: 'playlist'; body: string } | { kind: 'file'; path: string; type: string } | null> {
  let x = file.match(/^r(\d+)\.m3u8$/);
  if (x) return { kind: 'playlist', body: m.media(Number(x[1]), query) };
  x = file.match(/^r(\d+)_init\.mp4$/);
  if (x) return { kind: 'file', path: await m.init(Number(x[1]), signal), type: 'video/mp4' };
  const name = segmentName(file);
  if (!name || name.quality === null || Number.isNaN(name.quality)) return null;
  const { quality, n, kind } = name;
  if (kind === 'header') return { kind: 'file', path: await m.partHeader(quality, n, signal), type: 'video/mp4' };
  const p = await m.segment(quality, n, kind, signal);
  if (!fs.existsSync(p)) throw new HttpError(404, 'Segment not available', 'not_found');
  return { kind: 'file', path: p, type: kind === 'm4s' ? 'video/mp4' : 'video/mp2t' };
}

/* ------------------------- wiring for playback.ts ------------------------- */

/**
 * `base.chain`: who was chosen for this start (transcoder.ts chooseMachine). It is for the first quality; each further one chooses when it begins: by
 * what everybody has to spare it begins where the film is, unless a skip would take the film from there as well. By a list it asks for the limit
 * (`roomHere`): the film would come back here otherwise, from the computer that it went to since this server was full.
 */
export function createRenditionManager(sessionId: string, base: TranscodeOptions, ladder: HlsRendition[], startRendition: number, startSegment: number, hooks: { onActiveChange?: (job: RenditionJob) => void; masterAudio?: MasterAudio | null } = {}): RenditionManager {
  const s = getSettings().transcoding;
  const settingsSince = transcodingChanges();
  const st = streamingSettings();
  const durationSec = base.durationSec ?? 0;
  let { chain } = base;
  const { film } = base;
  const form = base.form ?? settleForm(base);
  /**
   * The latest job of each rendition, also when it was stopped because the player had left it: whether it had to take the
   * faster setting holds for the next one as well. (That would only have to fall behind first, once more.)
   */
  const latest = new Map<number, TranscodeJob>();
  /**
   * Whether the film has gone down to H.264, which holds for all its qualities: a card whose AV1 has failed would otherwise fail
   * once more at every change of quality. Only with a header for each part: other films keep the form that their lists go by.
   */
  const filmStaysH264 = () => [...latest.values()].some((job) => job.staysH264);
  /**
   * The stream header of each quality that the player has got. One in a browser asks for it once and keeps it for the whole film, whatever
   * becomes of the job. One that asks for it again, as Android's does when it comes back to a quality, goes on with the new one (filmInit).
   */
  const headers = new Map<number, HeaderMemory>(ladder.map((r) => [r.id, { sent: null }]));
  /** Where the film has got stuck: one for all qualities, for the player changes them sooner than a single one could show that its device hangs. */
  const stuckMemory: StuckMemory = new Map();
  /** The same for what it knows about its machines, and the job of the quality that plays: where that is the film is. */
  const machineMemory: MachineMemory = { failedOn: new Set(), leftKind: null, helped: false };
  let playing: TranscodeJob | null = null;
  return new RenditionManager({
    sessionId, ladder, startRendition, startSegment, durationSec, segmentSeconds: s.segmentSeconds,
    // The old quality and the new one, while the player changes over.
    maxActive: 2,
    idleMs: Math.max(5, st.renditionIdleSeconds) * 1000,
    // (Without the film itself: where it has its place here already it keeps that.)
    roomHere: film && (() => freesPlace({ film }) || roomHere({ film })),
    // The same settings for the playlists and for every rendition, also one that is started after they were changed.
    createJob: (id, r, room) => {
      const { faster, tooSlowAt } = latest.get(r.id) ?? base;
      const job = new TranscodeJob(id, {
        ...base, chain, room: latest.size ? room : undefined, form: filmStaysH264() ? { ...form, codec: 'h264' } : form, filmStaysH264, headerMemory: headers.get(r.id), stuckMemory, machineMemory, at: playing?.entry,
        bitrate: r.videoKbps, maxHeight: r.height, settings: s, settingsSince, adaptive: true, faster, tooSlowAt,
        smaller: base.smaller && { ...base.smaller, height: r.height! },
      });
      chain = undefined;
      playing ??= job;
      latest.set(r.id, job);
      return job;
    },
    canStartExtra: () => {
      const load = jobLoad.view();
      return [...latest.values()].filter((job) => job.busy).every((job) => hasRoom(job.entry, load));
    },
    onActiveChange: (job) => {
      const before = playing;
      playing = job as TranscodeJob;
      if (before) playing.tookOver(before.entry);
      hooks.onActiveChange?.(job);
    },
    masterAudio: hooks.masterAudio ?? null,
  });
}

/** Output codec from the encoder name a job reports (libx264, hevc_vaapi, av1_nvenc …). */
export function codecOfEncoder(encoder: string | null | undefined): TranscodeVideoCodec | null {
  if (!encoder) return null;
  if (/264/.test(encoder)) return 'h264';
  if (/hevc|265/.test(encoder)) return 'hevc';
  if (/av1/.test(encoder)) return 'av1';
  return null;
}
