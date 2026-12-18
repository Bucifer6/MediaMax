/**
 * The plain music player's fades and joins (pure: no React Native imports, tested in Node, tests/crossfade.test.mjs).
 * Playback keeps two things: an optional equal-power fade between songs (`musicCrossfadeSec`, read through
 * `effectiveFadeSec`: 5 s on a phone until the listener picks a value there) and gapless joins for albums played in
 * order. src/state/music.tsx runs a plan on two expo-audio players with the scheduler (`handoverAction`) and
 * `FadeRunner` below.
 */
import type { DjTransition, Item, TrackAnalysis } from '../api/types';

/** The phone's fade length (s) until the listener picks one on this phone (effectiveFadeSec). */
export const DEFAULT_FADE_SEC = 5;
/** Longest fade the setting offers (s). */
export const MAX_FADE_SEC = 12;

/**
 * A stored fade setting as seconds: rounded and clamped to 0–MAX_FADE_SEC; a missing or junk value → DEFAULT_FADE_SEC.
 * The server never sends it missing (it fills in 0), so playback and Settings read it through effectiveFadeSec.
 */
export function fadeSecOf(pref: number | null | undefined): number {
  if (pref == null || !Number.isFinite(pref)) return DEFAULT_FADE_SEC;
  return Math.max(0, Math.min(MAX_FADE_SEC, Math.round(pref)));
}

/**
 * The fade the phone plays (owner's decision, 2026-12-18). The server sends `musicCrossfadeSec` 0 both for "never
 * chose" and for "chose Off", so until the listener picks a value in this phone's Crossfade sheet (`chosenOnPhone`,
 * player/fadeChoice.ts) a 0 (or nothing) plays DEFAULT_FADE_SEC. From then on the stored value is followed, Off
 * included. A non-zero value (for example 8 s set on the web) is always played as it is.
 */
export function effectiveFadeSec(pref: number | undefined, chosenOnPhone: boolean): number {
  if (chosenOnPhone) return fadeSecOf(pref);
  if (pref == null || pref === 0) return DEFAULT_FADE_SEC;
  return fadeSecOf(pref);
}

/** Does a fade apply to this pair at all? Music tracks only (never audiobooks, podcasts or videos). */
export function fadeApplies(a: Item | null | undefined, b: Item | null | undefined): boolean {
  return a?.type === 'track' && b?.type === 'track';
}

/** Audio closer than this to the file's edge counts as running straight on (gapless). */
const CONTINUOUS_MS = 500;

/**
 * `b` is the next track of `a`'s album, played in order (shuffle off; track numbers unknown count as in order, and
 * a disc's first track follows the previous disc, and the album starting over at its first track is in order).
 * Any
 * other pair, an out-of-order pair from one album included, follows the Fade setting like songs from different albums.
 */
export function albumInOrder(a: Item, b: Item, shuffle: boolean): boolean {
  if (shuffle || !a.parentId || a.parentId !== b.parentId) return false;
  if (a.index == null || b.index == null || b.index === a.index + 1) return true;
  // The album starting over (a one-album Repeat All wraps like an album: no fade).
  if (b.index === 1 && (b.parentIndex ?? 1) === 1) return true;
  // Into the next disc: its first track follows the previous disc's last (index is the track number on its disc).
  return a.parentIndex != null && b.parentIndex != null && b.parentIndex === a.parentIndex + 1 && b.index === 1;
}

/**
 * The next track of the same album, played in order, with the audio running straight on (or unknown): a gapless
 * join, never a crossfade. Same-album tracks with real silence between them (both analysed) are no gapless join:
 * joinPlan starts the next one when this one ends, keeping the album's own pause.
 */
export function isGaplessJoin(a: Item, b: Item, aa: TrackAnalysis | null, ab: TrackAnalysis | null, shuffle: boolean): boolean {
  if (!albumInOrder(a, b, shuffle)) return false;
  if (!aa || !ab) return true;
  const durA = aa.durationMs || a.durationMs || 0;
  const tail = durA - aa.cueOutMs;
  return tail < CONTINUOUS_MS || ab.cueInMs < CONTINUOUS_MS;
}

/**
 * The Crossfade setting (musicCrossfadeSec): a plain equal-power fade of `sec` seconds between the audible ends
 * (leading / trailing silence skipped), at most a third of the shorter track.
 * Consecutive tracks of one album played in order never crossfade (null: a gapless join or the album's own pause),
 * nor anything at 0 s.
 */
export function crossfadePlan(a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, sec: number, shuffle: boolean): DjTransition | null {
  if (!(sec > 0) || !fadeApplies(a, b)) return null;
  if (albumInOrder(a, b, shuffle)) return null;
  const durA = aa?.durationMs || a.durationMs || 0;
  const durB = ab?.durationMs || b.durationMs || 0;
  const shortest = Math.min(durA || Infinity, durB || Infinity);
  const len = Math.round(Math.max(0, Math.min(Math.min(12, sec) * 1000, shortest / 3)));
  if (!len) return null;
  const end = aa?.cues?.endMs ?? aa?.cueOutMs;
  const cueOut = end && end > 0 ? Math.min(end, durA || Infinity) : durA;
  return {
    mixOutMs: Math.max(0, Math.round(cueOut - len)), mixInMs: Math.round(ab?.cueInMs ?? 0), crossfadeMs: len, tempoRatio: 1,
    style: 'fade', keyMatch: camelotMatch(aa?.camelot, ab?.camelot), bpmDelta: null, fx: 'none', beatMs: null,
  };
}

/** Camelot wheel relation of two keys ("8A", "9B"). */
function camelotMatch(a: string | null | undefined, b: string | null | undefined): DjTransition['keyMatch'] {
  const pa = /^(\d{1,2})([AB])$/.exec(a ?? '');
  const pb = /^(\d{1,2})([AB])$/.exec(b ?? '');
  if (!pa || !pb) return 'unknown';
  const na = Number(pa[1]);
  const nb = Number(pb[1]);
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  if (step === 0 && pa[2] === pb[2]) return 'perfect';
  if ((step === 1 && pa[2] === pb[2]) || (step === 0 && pa[2] !== pb[2])) return 'compatible';
  if (step === 2 && pa[2] === pb[2]) return 'energy';
  return 'clash';
}

/** How one song joins the next: audio runs straight on, the next starts when this ends, or a fade. */
export type Join = { kind: 'gapless' } | { kind: 'end' } | { kind: 'fade'; tr: DjTransition };

/**
 * The join from `a` into `b` for a fade of `fadeSec` seconds (0 = Off). Not music → end; an album played in order
 * with the audio running straight on → gapless; an album in order with real silence between → end; else (an
 * out-of-order pair from one album included) a fade, or end when
 * Off, when `a` has no known duration (nowhere to place the fade), or when the fade would be empty.
 */
export function joinPlan(a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, fadeSec: number, shuffle: boolean): Join {
  if (!fadeApplies(a, b)) return { kind: 'end' };
  if (isGaplessJoin(a, b, aa, ab, shuffle)) return { kind: 'gapless' };
  if (albumInOrder(a, b, shuffle)) return { kind: 'end' };
  if (!(aa?.durationMs || a.durationMs)) return { kind: 'end' };
  const tr = crossfadePlan(a, aa, b, ab, fadeSec, shuffle);
  return tr ? { kind: 'fade', tr } : { kind: 'end' };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Scheduling and running a fade on two players (pure; src/state/music.tsx supplies the players and the clock). */
/* ------------------------------------------------------------------------------------------------------------ */

/** Prepare the next track on the standby player this long (wall clock) before the planned mix-out point. */
export const PRELOAD_LEAD_MS = 15000;
/**
 * A standby holding a server stream session is prepared again once it is this old (wall clock): the server ends a
 * session with no activity after 2 minutes (transcoded; 5 direct), so one prepared before a long pause would be dead.
 */
export const STANDBY_MAX_AGE_MS = 90000;

/** The standby must be dropped and prepared again (a server session prepared over STANDBY_MAX_AGE_MS ago). */
export function standbyExpired(hasSession: boolean, preparedAtMs: number, nowMs: number): boolean {
  return hasSession && nowMs - preparedAtMs > STANDBY_MAX_AGE_MS;
}

/** Within this long of the mix-out point, a one-shot timer starts the fade exactly on time. */
export const ARM_MS = 600;
/** Further past the planned mix-out than this (a seek, a late load), a fade becomes a short one. */
export const LATE_MS = 4000;
/** The short fade used then (ms). */
export const LATE_FADE_MS = 3000;
/** Previous restarts the song once it has played this long (from where it started); before that it goes back a track. */
export const PREVIOUS_RESTART_MS = 4000;

/** Next queue position after `index` (-1 at the end), the way the player advances. */
export function nextQueueIndex(length: number, index: number, repeat: 'off' | 'all' | 'one'): number {
  if (length <= 0 || index < 0) return -1;
  if (index + 1 < length) return index + 1;
  return repeat === 'all' ? 0 : -1;
}

/**
 * Does the end of the track at `index` load something (the next track, the queue again, or the same track for Repeat
 * One)? The sleep timer "end of this track" loads it paused only then: at the end of the queue nothing loads, and a
 * "load paused" flag left behind made the next Play start paused.
 */
export function trackEndLoadsNext(length: number, index: number, repeat: 'off' | 'all' | 'one'): boolean {
  if (length <= 0) return false;
  return repeat === 'one' || nextQueueIndex(length, index, repeat) >= 0;
}

export type HandoverAction =
  /** Nothing to do yet. */
  | { kind: 'none' }
  /** Load the next track on the standby player, cued at `startMs`. */
  | { kind: 'preload'; startMs: number }
  /** Start the fade in `waitMs` (wall clock): arm a one-shot timer. */
  | { kind: 'arm'; waitMs: number }
  /** Start the fade now. */
  | { kind: 'start' };

export interface HandoverTick {
  /** Outgoing (live) position and duration in media ms (duration 0 = unknown). */
  posMs: number;
  durMs: number;
  /** Outgoing playback rate. */
  rate: number;
  playing: boolean;
  /** The join into the next track: undefined = not planned yet. */
  join: Join | undefined;
  /** The standby player: nothing for the next track, loading it, or ready (cued). */
  standby: 'none' | 'loading' | 'ready';
  /** The standby is cued somewhere the plan doesn't want (re-cue it). */
  standbyStale?: boolean;
}

/** What the scheduler should do on this tick (called every ~50 ms and on every player status update). */
export function handoverAction(s: HandoverTick): HandoverAction {
  if (s.join === undefined) return { kind: 'none' };
  const rate = s.rate || 1;
  if (s.join.kind !== 'fade') {
    // Gapless or end: the next track waits on the standby player from its very start; the player swaps at the end.
    const left = s.durMs > 0 ? (s.durMs - s.posMs) / rate : Infinity;
    return (s.standby === 'none' || s.standbyStale) && left <= PRELOAD_LEAD_MS ? { kind: 'preload', startMs: 0 } : { kind: 'none' };
  }
  const tr = s.join.tr;
  const until = (tr.mixOutMs - s.posMs) / rate;
  if (s.standby === 'none' || s.standbyStale) return until <= PRELOAD_LEAD_MS ? { kind: 'preload', startMs: tr.mixInMs } : { kind: 'none' };
  if (s.standby !== 'ready' || !s.playing) return { kind: 'none' };
  // Not enough of the outgoing track left for anything but a cut: let it end (the player swaps at the end).
  if (s.durMs > 0 && s.durMs - s.posMs < 400) return { kind: 'none' };
  if (until <= 0) return { kind: 'start' };
  if (until <= ARM_MS) return { kind: 'arm', waitMs: until };
  return { kind: 'none' };
}

/** A plan made ready to run from where the outgoing track actually is. */
export interface FadePlan {
  tr: DjTransition;
  /** Wall-clock length (ms). */
  durMs: number;
  /** Where the incoming track should be when it starts (media ms): its mix-in point. */
  startInMs: number;
}

/**
 * Turn a plan into what to run now: far past the mix-out point (LATE_MS) → a short fade of LATE_FADE_MS; the length
 * never passes the end of the outgoing track (200 ms at least).
 */
export function prepareFade(planned: DjTransition, at: { posMs: number; durMs: number; rate: number }): FadePlan {
  let tr = planned;
  const rate = at.rate || 1;
  const endMs = at.durMs > 0 ? at.durMs : at.posMs + tr.crossfadeMs;
  const leftWall = Math.max(0, (endMs - at.posMs) / rate);
  const late = (at.posMs - tr.mixOutMs) / rate;
  if (late > LATE_MS) tr = { ...tr, crossfadeMs: Math.min(LATE_FADE_MS, leftWall * rate) };
  const durMs = Math.max(200, Math.min(tr.crossfadeMs / rate, leftWall));
  return { tr, durMs, startInMs: Math.max(0, tr.mixInMs) };
}

/** Equal-power levels (0–1) for the outgoing and incoming player at progress `p` (out² + inc² = 1). */
export function equalPower(p: number): { out: number; inc: number } {
  const c = Math.max(0, Math.min(1, p));
  const a = (c * Math.PI) / 2;
  return { inc: Math.max(0, Math.min(1, Math.sin(a))), out: Math.max(0, Math.min(1, Math.cos(a))) };
}

/**
 * Seek a music player exactly (both tolerances 0). expo-audio's iOS seekTo(s) lets AVPlayer land wherever is quickest,
 * often hundreds of ms away; Android ignores the tolerances and seeks exactly anyway. Every seek of a music player
 * goes through here: the test "music.tsx seeks through seekExact; the only direct seekTo calls are listed here" in
 * tests/crossfade.test.mjs scans src/state/music.tsx and lists the only direct seekTo calls left (the listener's own
 * seek and a spoken item's resume position).
 */
export function seekExact(p: { seekTo(seconds: number, toleranceMillisBefore?: number, toleranceMillisAfter?: number): Promise<void> }, ms: number): Promise<void> {
  return p.seekTo(Math.max(0, ms) / 1000, 0, 0);
}

/** One player as the fade sees it. */
export interface FadeDeck {
  setVolume(v: number): void;
  play(): void;
  pause(): void;
}

export type FadeState = 'idle' | 'running' | 'done' | 'cut';

/**
 * Runs one fade: both volumes follow `equalPower` over the plan's length, on whatever clock the host steps it with
 * (a 50 ms timer in the foreground, player status updates in the background). `levels()` is each player's full level
 * (volume × ReplayGain × sleep fade). The host cues the incoming track before `start()`: loaded on its player, paused,
 * and positioned at the plan's `startInMs` (with `seekExact`); start() only sets its volume to 0 and plays it.
 *  - complete(): the incoming track takes over (the fade ran its course, or the listener skipped);
 *  - cut(): pause / seek / track change: the outgoing track is back at full level, the incoming one dropped.
 */
export class FadeRunner {
  state: FadeState = 'idle';
  startedAt = 0;
  readonly plan: FadePlan;
  private readonly out: FadeDeck;
  private readonly inc: FadeDeck;
  private readonly host: { now(): number; levels(): { out: number; inc: number } };

  // Plain fields (no parameter properties): Node's type stripping runs this file in the tests.
  constructor(plan: FadePlan, out: FadeDeck, inc: FadeDeck, host: { now(): number; levels(): { out: number; inc: number } }) {
    this.plan = plan;
    this.out = out;
    this.inc = inc;
    this.host = host;
  }

  start(): void {
    if (this.state !== 'idle') return;
    this.inc.setVolume(0);
    this.inc.play();
    this.startedAt = this.host.now();
    this.state = 'running';
    this.step();
  }

  progress(): number {
    if (this.state === 'done') return 1;
    if (this.state !== 'running') return 0;
    return Math.max(0, Math.min(1, (this.host.now() - this.startedAt) / Math.max(1, this.plan.durMs)));
  }

  /** Advance the volumes; completes the fade at its end. */
  step(): void {
    if (this.state !== 'running') return;
    const p = this.progress();
    const g = equalPower(p);
    const lv = this.host.levels();
    this.out.setVolume(lv.out * g.out);
    this.inc.setVolume(lv.inc * g.inc);
    if (p >= 1) this.complete();
  }

  /** The incoming track takes over now. */
  complete(): void {
    if (this.state !== 'running') return;
    this.state = 'done';
    this.inc.setVolume(this.host.levels().inc);
    this.out.pause();
    this.out.setVolume(0);
  }

  /** Cut the fade: the outgoing track stays (full level), the incoming one stops. */
  cut(): void {
    if (this.state !== 'running') return;
    this.state = 'cut';
    this.inc.pause();
    this.inc.setVolume(0);
    this.out.setVolume(this.host.levels().out);
  }
}

/**
 * What Previous does: go back a track while the current one has played less than PREVIOUS_RESTART_MS since it started
 * (`startPosMs`: 0, or its mix-in point after a fade), else restart it. The first track (no Repeat All) restarts
 * instead of wrapping round to the end of the queue.
 */
export function previousAction(o: { posMs: number; startPosMs: number; index: number; repeat: 'off' | 'all' | 'one' }): 'back' | 'restart' {
  const played = o.posMs - Math.max(0, Math.min(o.startPosMs, o.posMs));
  if (played > PREVIOUS_RESTART_MS) return 'restart';
  if (o.index <= 0 && o.repeat !== 'all') return 'restart';
  return 'back';
}

/**
 * Has the outgoing player been paused from outside during a fade (lock screen, headset, a call)? Only once it
 * has been stopped (not buffering) for `holdMs`, and not when it simply reached its end.
 */
export function pausedFromOutside(s: { playing: boolean; buffering: boolean; posMs: number; durMs: number; stoppedSinceMs: number | null; now: number }, holdMs = 300): boolean {
  if (s.playing || s.buffering || s.stoppedSinceMs == null) return false;
  if (s.durMs > 0 && s.posMs >= s.durMs - 500) return false;
  return s.now - s.stoppedSinceMs >= holdMs;
}
