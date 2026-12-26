import type { ConverterWord, PlaybackInfo } from '@mediamax/shared';
import { t as tr } from '../i18n';
/**
 * Client-side adaptive bitrate (ABR) logic — pure, no DOM, unit-tested in web/test/abr.test.ts.
 *
 *  - BandwidthEstimator: two exponentially weighted moving averages of throughput samples (fast and slow half-life,
 *    weighted by transfer time); the estimate is the lower of the two, so drops are seen quickly and spikes ignored.
 *  - AbrController: picks a quality level from the estimate, buffer health and dropped frames with hysteresis:
 *    steps down quickly (at once when the buffer is nearly empty, after a short hold otherwise), steps up one level at
 *    a time only after the better conditions held for a while, a minimum dwell time since the last switch, and with a
 *    healthy buffer. Repeated down-after-up switches ("flapping") lengthen the dwell time.
 *
 * A film that the server converts while it plays can run short because of the converter. The server says so with each part
 * (ConverterNews): then the controller waits for the faster setting, or goes down without a hurry and stays there until the server
 * has plenty to spare.
 *
 * The same controller drives both adaptive modes: switching variants of a multi-rendition HLS stream (hls.js) and
 * restarting a stream at another bitrate (direct play ↔ transcode, single-variant transcodes) with longer dwell times.
 */

/* --------------------------------- EWMA --------------------------------- */

export class Ewma {
  private readonly alpha: number;
  private value = 0;
  private weight = 0;

  /** `halfLife` in seconds of sample weight. */
  constructor(halfLife: number) {
    this.alpha = Math.exp(Math.log(0.5) / halfLife);
  }

  sample(weight: number, value: number) {
    const adj = Math.pow(this.alpha, weight);
    this.value = value * (1 - adj) + adj * this.value;
    this.weight += weight;
  }

  /** Bias-corrected estimate (early samples aren't pulled towards 0). */
  get estimate(): number {
    const zero = 1 - Math.pow(this.alpha, this.weight);
    return zero > 0 ? this.value / zero : 0;
  }

  get totalWeight() {
    return this.weight;
  }
}

export class BandwidthEstimator {
  private fast = new Ewma(3);
  private slow = new Ewma(9);
  /** Samples smaller than this are dominated by latency, not throughput. */
  minBytes = 16 * 1024;
  samples = 0;
  /** Last long transfer (≥ 1 s): a slow one is trusted at once (the link just got worse). */
  private last: number | null = null;

  /** A transfer of `bytes` that took `ms` (time from first to last byte). */
  add(bytes: number, ms: number) {
    if (bytes < this.minBytes || !(ms > 0)) return;
    const seconds = Math.max(ms, 1) / 1000;
    const bps = (bytes * 8) / seconds;
    // Weight by duration, but let tiny fast transfers still count a little.
    const w = Math.max(seconds, 0.05);
    this.fast.sample(w, bps);
    this.slow.sample(w, bps);
    this.samples++;
    if (seconds >= 1) this.last = bps;
    else if (this.last != null && bps > this.last) this.last = null;
  }

  /** Seed with an earlier measurement (bandwidth probe / remembered value) worth `weight` seconds. */
  seed(bps: number, weight = 2) {
    if (!(bps > 0)) return;
    this.fast.sample(weight, bps);
    this.slow.sample(weight, bps);
  }

  /** bits/s, or null before any data. */
  get estimate(): number | null {
    if (this.fast.totalWeight <= 0) return null;
    const avg = Math.min(this.fast.estimate, this.slow.estimate);
    return this.last != null && this.last < avg ? this.last : avg;
  }
}

/* ------------------------------ controller ------------------------------ */

export interface AbrLevel {
  /** Peak bits/s needed for this level. */
  bitrate: number;
  height?: number | null;
  label: string;
  /** The server converts the film for this level. */
  converted?: boolean;
}

/** `connection`: whatever the converter does, just now it is the connection that holds the part up. null: nothing to say. */
export type ConverterNews = ConverterWord | 'connection' | null;
/** So long the controller waits for a converter that is being helped, from when it would have gone down. */
export const HELP_MS = 20_000;

export interface AbrConfig {
  /** Share of the estimate a level may use when choosing a level (and when deciding to step down). */
  safety: number;
  /** Stricter share for stepping up (hysteresis between up and down thresholds). */
  upSafety: number;
  /** Below this much buffer (s), step down at once to a level that fits. */
  emergencyBufferS: number;
  /** Below this much buffer (s), step down without waiting for the hold time. */
  lowBufferS: number;
  /** Down condition must hold this long (ms) when the buffer is fine. */
  downHoldMs: number;
  /** Up condition must hold this long (ms). */
  upHoldMs: number;
  /** Minimum time (ms) since the last switch before stepping up. */
  minDwellMs: number;
  /** Need at least this much buffer (s) to step up. */
  minUpBufferS: number;
  /** Dropped-frame ratio above which the level is capped one step lower for `droppedPenaltyMs`. */
  droppedRatioMax: number;
  droppedPenaltyMs: number;
  /** A down switch within this time (ms) of an up switch counts as a flap; each doubles the dwell (max ×8). */
  flapWindowMs: number;
}

export const SEGMENT_ABR: AbrConfig = {
  safety: 0.8, upSafety: 0.65, emergencyBufferS: 2.5, lowBufferS: 8, downHoldMs: 3000, upHoldMs: 8000, minDwellMs: 15000, minUpBufferS: 12,
  droppedRatioMax: 0.15, droppedPenaltyMs: 60000, flapWindowMs: 120000,
};

/** Restart-based switching (direct play ↔ transcode, single-variant streams): each switch costs a reload, so be calmer. */
export const RESTART_ABR: AbrConfig = {
  ...SEGMENT_ABR, emergencyBufferS: 1.5, lowBufferS: 4, downHoldMs: 6000, upHoldMs: 20000, minDwellMs: 45000, minUpBufferS: 15,
};

export interface AbrInput {
  now: number;
  /** Estimated throughput, bits/s (null = unknown: no switching on bandwidth). */
  bandwidth: number | null;
  /** Seconds buffered ahead of the playhead. */
  bufferS: number;
  /** Dropped / total frames over the recent window, if known. */
  droppedRatio?: number | null;
  /** Playback is running (not paused / seeking). */
  playing: boolean;
  /** About the current level (converterNews). */
  converter?: ConverterNews;
}

export interface AbrDecision {
  level: number;
  direction: 'up' | 'down';
  reason: 'bandwidth' | 'buffer' | 'dropped-frames' | 'converter';
  /**
   * Switch now (abort the fragment in flight) instead of at the next fragment: the buffer is about to run dry. (Not because of the
   * converter: what is loaded, and on its way, is all there is until it has made more.)
   */
  immediate?: boolean;
}

export class AbrController {
  readonly levels: AbrLevel[];
  current: number;
  /** The level that the latest step was made from. */
  steppedFrom: number;
  private lastSwitch = -Infinity;
  private downSince: number | null = null;
  private upSince: number | null = null;
  private lastUpAt = -Infinity;
  private capUntil = 0;
  private cap = Infinity;
  private lastFlapAt = -Infinity;
  private lowSince: number | null = null;
  /** When the converter was being helped last, and since when the controller has waited for that instead of going down. */
  private helpedAt = -Infinity;
  private waitsSince: number | null = null;
  /** The converter was too slow for a level: one that it converts needs the server's word (`free`) from then on. */
  private needsWord = false;
  flaps = 0;

  /** `levels` in any order; they are sorted by bitrate (index 0 = lowest). `start` is an index into the sorted list. */
  constructor(levels: AbrLevel[], start: number, readonly cfg: AbrConfig = SEGMENT_ABR, now = 0) {
    this.levels = [...levels].sort((a, b) => a.bitrate - b.bitrate);
    this.current = this.steppedFrom = Math.max(0, Math.min(this.levels.length - 1, start));
    this.lastSwitch = now;
  }

  /** Highest level that fits `bps × share`. */
  fit(bps: number, share = this.cfg.safety): number {
    let best = 0;
    for (let i = 0; i < this.levels.length; i++) if (this.levels[i].bitrate <= bps * share) best = i;
    return best;
  }

  /** Penalty factor after flapping: ×2 per flap, at most ×8; forgotten after 10 quiet minutes. */
  private flapFactor(now: number) {
    if (this.flaps && now - this.lastFlapAt > 600000) this.flaps = 0;
    return Math.pow(2, Math.min(this.flaps, 3));
  }

  get dwellMs() {
    return this.cfg.minDwellMs * Math.pow(2, Math.min(this.flaps, 3));
  }

  /** Tell the controller the player switched by itself (or the user did). */
  setCurrent(level: number, now: number) {
    if (level === this.current) return;
    this.current = level;
    this.lastSwitch = now;
    this.downSince = this.upSince = null;
    this.forgetHelp();
  }

  private forgetHelp() {
    this.helpedAt = -Infinity;
    this.waitsSince = null;
  }

  /** The buffer stays nearly empty, but the faster setting is on its way, or has only just come. */
  private waitsForHelp(now: number): boolean {
    if (now - this.helpedAt >= HELP_MS) return false;
    this.waitsSince ??= now;
    return now - this.waitsSince < HELP_MS;
  }

  private commit(level: number, now: number, reason: AbrDecision['reason'], immediate = false): AbrDecision {
    const direction = level > this.current ? 'up' : 'down';
    if (direction === 'down' && now - this.lastUpAt < this.cfg.flapWindowMs) {
      this.flaps++;
      this.lastFlapAt = now;
    }
    if (direction === 'up') this.lastUpAt = now;
    this.steppedFrom = this.current;
    this.current = level;
    this.lastSwitch = now;
    this.downSince = this.upSince = this.lowSince = null;
    this.forgetHelp();
    return { level, direction, reason, ...(immediate ? { immediate: true } : {}) };
  }

  update(i: AbrInput): AbrDecision | null {
    const { now } = i;
    if (this.levels.length < 2) return null;
    if (i.converter === 'helping') this.helpedAt = now;
    else if (i.converter === 'slow' || i.converter === 'connection') this.helpedAt = -Infinity;
    if (i.bufferS >= this.cfg.lowBufferS) this.waitsSince = null;
    // Decoder can't keep up: cap one level below the current one for a while.
    if (i.droppedRatio != null && i.droppedRatio > this.cfg.droppedRatioMax && this.current > 0 && i.playing) {
      this.cap = this.current - 1;
      this.capUntil = now + this.cfg.droppedPenaltyMs;
      return this.commit(this.cap, now, 'dropped-frames');
    }
    if (now > this.capUntil) this.cap = Infinity;
    const maxLevel = Math.min(this.levels.length - 1, this.cap);
    if (i.bandwidth == null || !i.playing) {
      this.downSince = this.upSince = null;
      return null;
    }
    const target = Math.min(this.fit(i.bandwidth), maxLevel);
    const empty = i.bufferS < this.cfg.emergencyBufferS;

    if (target < this.current) {
      this.upSince = null;
      if (empty) return this.commit(target, now, 'buffer', true);
      this.downSince ??= now;
      if (i.bufferS < this.cfg.lowBufferS || now - this.downSince >= this.cfg.downHoldMs) return this.commit(target, now, i.bufferS < this.cfg.lowBufferS ? 'buffer' : 'bandwidth');
      return null;
    }
    this.downSince = null;

    // Buffer-based safety net: the buffer stays nearly empty although the (lagging) estimate says this level fits —
    // e.g. the link just dropped while a big segment is still downloading. Step down one level, now.
    // Give a level we just switched to time to deliver its first fragment (a rendition encoder may have to start) before stepping again.
    if (empty && this.current > 0) {
      this.lowSince ??= now;
      if (now - this.lowSince < 2000 || now - this.lastSwitch < 10000 || this.waitsForHelp(now)) return null;
      if (i.converter !== 'slow') return this.commit(this.current - 1, now, 'buffer', true);
      this.needsWord = true;
      return this.commit(this.current - 1, now, 'converter');
    }
    this.lowSince = null;

    // (The original above the converted sizes needs no converter.)
    const next = this.levels.findIndex((l, n) => n > this.current && !(l.converted && this.needsWord && i.converter !== 'free'));
    const upOk = next > 0 && next <= maxLevel && this.levels[next].bitrate <= i.bandwidth * this.cfg.upSafety && i.bufferS >= this.cfg.minUpBufferS;
    if (!upOk) {
      this.upSince = null;
      return null;
    }
    this.upSince ??= now;
    // Both the hold and the dwell grow after flaps, so oscillating links settle on the lower level.
    const f = this.flapFactor(now);
    if (now - this.upSince >= this.cfg.upHoldMs * f && now - this.lastSwitch >= this.cfg.minDwellMs * f) return this.commit(next, now, 'bandwidth');
    return null;
  }
}

/* ------------------------------ quality ladder ------------------------------ */

/** Bitrate steps (kbps) for restart-based switching, matching the server's rendition rungs. */
export const RESTART_STEPS: { kbps: number; label: string }[] = [
  { kbps: 720, label: '360p' },
  { kbps: 1500, label: '480p' },
  { kbps: 4000, label: '720p' },
  { kbps: 8000, label: '1080p' },
  { kbps: 20000, label: '4K' },
];

/** 'variant': a quality of the stream itself. The others need another stream: 'main' is the main file, while a copy plays in its place. */
export type StreamLevel = AbrLevel & { kind: 'variant' | 'step' | 'original' | 'main'; index?: number };

const mainLevel = (kbps: number): StreamLevel => ({ bitrate: kbps * 1000 * 1.1, get label() { return tr('web.abr.original'); }, kind: 'main' });

/**
 * Levels for restart mode: the steps below the source bitrate, plus the source itself ("Original", direct play) on top,
 * and above that the main file (`mainKbps`) when a copy plays only because the connection was too slow for it.
 * `kbps: null` marks what isn't a step.
 */
export function restartLevels(sourceKbps: number | null, capKbps: number | null, mainKbps?: number | null): (StreamLevel & { kbps: number | null })[] {
  const src = sourceKbps && sourceKbps > 0 ? sourceKbps : null;
  const steps = RESTART_STEPS.filter((s) => (!src || s.kbps < src * 0.9) && (!capKbps || s.kbps <= capKbps));
  const out: (StreamLevel & { kbps: number | null })[] = steps.map((s) => ({ bitrate: s.kbps * 1000 * 1.1, label: s.label, kind: 'step', kbps: s.kbps }));
  if (src && (!capKbps || src <= capKbps)) out.push({ bitrate: src * 1000 * 1.1, get label() { return tr('web.abr.original'); }, kind: 'original', kbps: null });
  if (mainKbps && (!capKbps || mainKbps <= capKbps)) out.push(Object.assign(mainLevel(mainKbps), { kbps: null }));
  return out;
}

/** Restart mode: its levels and the one that plays now (`est`: bits/s), or null when there is nothing to choose from. */
export function restartMode(info: Pick<PlaybackInfo, 'method' | 'sourceBitrate' | 'maxBitrate'>, mainKbps: number | null, est: number | null): { levels: StreamLevel[]; current: number } | null {
  const levels = restartLevels(info.sourceBitrate ?? null, info.maxBitrate ?? null, mainKbps);
  if (levels.length < 2) return null;
  // The playing file as it is; a conversion counts as the level that fits, never as the main file.
  const original = Math.max(0, levels.filter((l) => l.kind !== 'main').length - 1);
  const current = info.method === 'transcode' ? (est ? Math.min(original, new AbrController(levels, 0).fit(est)) : 0) : original;
  return { levels, current };
}

/** Renditions mode: the stream's own qualities; above them the original when only bandwidth made the server convert, and the main file. */
export function renditionLevels(variants: { bitrate: number; height: number }[], info: Pick<PlaybackInfo, 'bandwidthLimited' | 'sourceBitrate'>, mainKbps: number | null): StreamLevel[] {
  const levels: StreamLevel[] = variants.map((l, i) => ({ bitrate: l.bitrate, height: l.height, label: l.height ? `${l.height}p` : tr('web.useAdaptive.kbps', { value: Math.round(l.bitrate / 1000) }), kind: 'variant', index: i, converted: true }));
  if (info.bandwidthLimited && info.sourceBitrate) levels.push({ bitrate: info.sourceBitrate * 1000 * 1.15, label: tr('web.abr.original'), kind: 'original' });
  if (mainKbps) levels.push(mainLevel(mainKbps));
  return levels;
}

/**
 * What the server says about its converter, for the level that plays. `said`: the latest part's word, and which variant that part was
 * of. `inflight`: the part that is being loaded (from its first byte on, so without the time that the server took to make it).
 */
export function converterNews(said: { level: number; word: ConverterWord | null } | null, level: StreamLevel | undefined, inflight: { bytes: number; ms: number } | null): ConverterNews {
  if (level?.kind !== 'variant') return null;
  if (inflight && inflight.ms > 1000 && (inflight.bytes * 8000) / inflight.ms < level.bitrate) return 'connection';
  return said?.level === level.index ? said!.word : null;
}

/**
 * The same once the playlist is read, or null when there is nothing to choose from. A single quality can have those above
 * it as well: that is what the server leaves when it can't manage more.
 */
export function renditionMode(...args: Parameters<typeof renditionLevels>): StreamLevel[] | null {
  const levels = renditionLevels(...args);
  return args[0].length && levels.length > 1 ? levels : null;
}

/**
 * Whether a step to another stream decided now, from level `before`, comes too soon after the last restart, and isn't made.
 * With the main file on top the way there can take two steps in less than a minute: a step up that wasn't made is taken
 * back, to be decided again. Otherwise the way up would end here. And among a stream's own qualities the one that plays goes on.
 */
export function restartTooSoon(m: { c: AbrController; levels: StreamLevel[] }, before: number, d: AbrDecision, now: number, lastRestart: number): boolean {
  const up = d.direction === 'up';
  if (now - lastRestart >= (up ? 60000 : 15000)) return false;
  if (up && m.levels.some((l) => l.kind === 'main' || l.kind === 'variant')) m.c.setCurrent(before, now);
  return true;
}

/**
 * The main file was refused in passing and what played before plays on: the step up is taken back, to be decided again after
 * the same waiting time as after any other.
 */
export function stepRefused(m: { c: AbrController; levels: StreamLevel[] }, now: number): void {
  if (m.levels[m.c.current]?.kind === 'main') m.c.setCurrent(m.c.steppedFrom, now);
}

export function formatBps(bps: number | null | undefined): string {
  if (!bps || !Number.isFinite(bps)) return '—';
  return bps >= 1e6 ? `${(bps / 1e6).toFixed(bps >= 1e8 ? 0 : 1)} Mbps` : `${Math.round(bps / 1000)} kbps`;
}
