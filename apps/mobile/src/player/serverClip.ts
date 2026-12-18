/**
 * Server-rendered DJ transitions on the phone: planning and the state machine (pure, no React Native imports; tested
 * in Node, tests/server-clip.test.mjs).
 *
 * The server renders lead (plain A) + transition + tail (plain B) as one clip (POST /dj/clip). The phone keeps its
 * normal blend running on the two song players, muted, and moves the sound onto a third (clip) player during the
 * clip's plain-A lead and back to B's player during the plain-B tail. `ClipRunner` decides every move from position
 * readings; src/state/music.tsx and src/state/dj.tsx read the players, call `step`, and apply the commands (song
 * players at cos(share·π/2), clip player at sin(share·π/2)).
 *
 * Clip timing: clip ms `c` is A ms `aStartMs + c` for c ≤ leadMs, and B ms `bStartMs + (c − leadMs) × ratio` after.
 * `ratio` is the rate B was rendered at, not the plan's tempoRatio: a blend within 0.0005 of 1 is rendered unstretched
 * (ratio 1) while B's muted player keeps the plan's rate, as the fallback blend does; the hand-out lines B up by the
 * clip's ratio (re-seeking it if it drifted more than CLIP_ALIGN_OK_MS), so the two agree where it matters.
 */
import type { DjClipResponse, DjTransition, DjTransitionPreference, Item, TrackAnalysis } from '../api/types';
import { AUTOMIX_LATE_MS, AUTOMIX_MAX_STRETCH, automixLabel, dropOutOnBeat, phonePlan, reducePlan, sanitizePlan } from './automix';
import type { PlayerCapabilities } from './automix';
import { t as tx } from '@/i18n';

/** Plain A before the transition / plain B after it that the server renders around it. */
export const CLIP_LEAD_MS = 6000;
export const CLIP_TAIL_MS = 8000;
/** The clip is requested this long (wall clock) before its lead begins. */
export const CLIP_REQUEST_LEAD_MS = 30000;
/** A player counts as lined up with the clip within this error. */
export const CLIP_ALIGN_OK_MS = 10;
/** Seeks tried to line a player up before giving up. */
export const CLIP_MAX_SEEKS = 3;
/** Equal-power hand-over between the song players and the clip. */
export const CLIP_CROSS_MS = 120;
/** A clip that is neither playing nor seeking for this long is dropped (the muted blend carries on). */
export const CLIP_STALL_MS = 500;
/** After a seek, readings are ignored until it is seen to settle (seeking true, then false) or this long has passed. */
export const CLIP_SEEK_SETTLE_MS = 400;
/** Clips never key-shift; the phone's players otherwise render everything as volume shapes. */
export const CLIP_CAPS: PlayerCapabilities = { tempo: true, eq: true, filter: true, echo: true, pitch: false };

export type ClipTimings = Pick<DjClipResponse, 'aStartMs' | 'leadMs' | 'transitionMs' | 'totalMs' | 'ratio' | 'bStartMs'>;

export function clipToA(t: ClipTimings, clipMs: number): number { return t.aStartMs + clipMs; }
export function aToClip(t: ClipTimings, aMs: number): number { return aMs - t.aStartMs; }
export function clipToB(t: ClipTimings, clipMs: number): number { return t.bStartMs + (clipMs - t.leadMs) * t.ratio; }
export function bToClip(t: ClipTimings, bMs: number): number { return t.leadMs + (bMs - t.bStartMs) / t.ratio; }

/** The bits of the API client a clip source needs (src/api/client.ts MediaMaxClient). */
export interface ClipSourceApi {
  withAuthQuery(pathOrUrl: string): string;
  headersFor(pathOrUrl: string): Record<string, string> | undefined;
}

/**
 * What the clip player loads: the response's `url` (a server path that already includes /api/v1) on this server, with
 * the app's auth, like every other stream. `withAuthQuery` makes it absolute (server address only, no API prefix).
 */
export function clipSource(api: ClipSourceApi, res: Pick<DjClipResponse, 'url'>): { uri: string; headers?: Record<string, string> } {
  return { uri: api.withAuthQuery(res.url), headers: api.headersFor(res.url) };
}

/** A plain fade gains nothing from a clip (the phone's volume fade is the same sound). */
export function clipWorthIt(tr: DjTransition | null): boolean {
  return !!tr && (tr.style === 'blend' || (tr.fx ?? 'none') !== 'none');
}

/**
 * The plan to send to the server (`clip`, null when not worth a clip) and the one to play if no clip can be had
 * (`fallback`, today's phonePlan). `musicRules: false` (the DJ screen) skips the music-player rules, which
 * sanitizePlan always applies, so the clip is built from the same steps without them; a blend past the stretch limit
 * is then no clip at all.
 */
export function clipPlans(
  raw: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference,
  opts: { musicRules?: boolean } = {},
): { clip: DjTransition | null; fallback: DjTransition } {
  const fallback = phonePlan(raw, a, aa, b, ab, style, AUTOMIX_MAX_STRETCH, opts);
  let clip: DjTransition | null;
  if (opts.musicRules !== false) {
    clip = sanitizePlan(raw, a, aa, b, ab, style, AUTOMIX_MAX_STRETCH, CLIP_CAPS);
  } else if (raw.style === 'blend' && Math.abs((raw.tempoRatio || 1) - 1) > AUTOMIX_MAX_STRETCH + 1e-9) {
    clip = null;
  } else {
    clip = dropOutOnBeat(reducePlan(raw, CLIP_CAPS), style, aa, ab);
    const durA = aa?.durationMs || a.durationMs || 0;
    if (durA > 0 && clip.mixOutMs + clip.crossfadeMs > durA + 50) {
      const len = Math.min(clip.crossfadeMs, Math.max(0, durA - clip.mixOutMs));
      clip = { ...clip, crossfadeMs: len, swapAtMs: clip.swapAtMs != null ? Math.min(clip.swapAtMs, len / 2) : undefined };
    }
  }
  return { clip: clipWorthIt(clip) ? clip : null, fallback };
}

/** Time to ask the server for the clip: not yet past the start of its lead, and within the request lead (wall clock). */
export function clipRequestDue(tr: DjTransition, posMs: number, rate: number): boolean {
  const left = tr.mixOutMs - CLIP_LEAD_MS - posMs;
  return left > 0 && left / (rate > 0 ? rate : 1) <= CLIP_REQUEST_LEAD_MS;
}

/** The clip fetched is for this very pair and plan (a stale clip must never play over a different pair). */
export function clipMatches(
  c: { from: string; to: string; transition: DjTransition } | null, fromId: string, toId: string, tr: DjTransition,
): boolean {
  if (!c || c.from !== fromId || c.to !== toId) return false;
  const p = c.transition;
  return Math.abs(p.mixOutMs - tr.mixOutMs) <= 1 && Math.abs(p.mixInMs - tr.mixInMs) <= 1
    && p.crossfadeMs === tr.crossfadeMs && (p.fx ?? 'none') === (tr.fx ?? 'none') && Math.abs(p.tempoRatio - tr.tempoRatio) < 1e-6;
}

export interface ClipReading {
  now: number;
  /** Positions of the three players (ms), null when unknown. */
  aMs: number | null;
  bMs: number | null;
  clipMs: number | null;
  clipLoaded: boolean;
  clipPlaying: boolean;
  /** A player is mid-seek (its position is not to be trusted). */
  seeking: boolean;
}

export type ClipCmd =
  | { kind: 'seekClip'; ms: number }
  | { kind: 'playClip' }
  | { kind: 'seekB'; ms: number }
  | { kind: 'stopClip' }
  | { kind: 'fallback' }
  | { kind: 'finished' };

export type ClipPhase = 'loading' | 'aligningIn' | 'crossIn' | 'onClip' | 'aligningOut' | 'crossOut' | 'done' | 'abandoned';

export class ClipRunner {
  readonly t: ClipTimings;
  phase: ClipPhase = 'loading';
  private crossStart = 0;
  private inSeeks = 0;
  private outSeeks = 0;
  private stallSince: number | null = null;
  /** The seek in flight: which player, when it was issued, and whether `seeking` has been seen since. */
  private pending: { player: 'clip' | 'b'; at: number; sawSeeking: boolean } | null = null;
  /** How long the last seek of each player took to settle: the next one aims ahead by it. */
  private clipLead = 0;
  private bLead = 0;

  constructor(t: ClipTimings) {
    this.t = t;
  }

  step(r: ClipReading): ClipCmd[] {
    const t = this.t;
    if (this.phase === 'done' || this.phase === 'abandoned') return [];
    if (this.phase === 'loading') {
      if (r.aMs == null || r.aMs < t.aStartMs) return [];
      const aClip = aToClip(t, r.aMs);
      if (aClip >= t.leadMs - CLIP_CROSS_MS - 500) return this.giveUp();
      if (!r.clipLoaded) return [];
      this.phase = 'aligningIn';
      this.inSeeks = 1;
      this.pending = { player: 'clip', at: r.now, sawSeeking: false };
      return [{ kind: 'seekClip', ms: aClip + this.clipLead }, { kind: 'playClip' }];
    }
    // A-based deadline of the lead: no dependence on the clip's own reading
    if (this.phase === 'aligningIn' && r.aMs != null && aToClip(t, r.aMs) >= t.leadMs - CLIP_CROSS_MS) return this.giveUp();
    const settling = this.settle(r);
    // crossIn … crossOut: a clip that stops without seeking is dropped and the muted blend carries on
    if (this.phase !== 'aligningIn') {
      if (!r.clipPlaying && !r.seeking) {
        this.stallSince ??= r.now;
        if (r.now - this.stallSince >= CLIP_STALL_MS) return this.abandon(r.now);
      } else this.stallSince = null;
    }
    const pos = r.clipMs ?? (r.bMs != null ? bToClip(t, r.bMs) : null);
    if (this.phase === 'onClip' && r.clipMs != null && r.bMs != null && r.clipMs >= t.totalMs - CLIP_TAIL_MS + 1000) this.phase = 'aligningOut';
    switch (this.phase) {
      case 'aligningIn': {
        if (settling || r.seeking || r.aMs == null || r.clipMs == null) return [];
        const want = aToClip(t, r.aMs);
        if (Math.abs(r.clipMs - want) <= CLIP_ALIGN_OK_MS) {
          this.phase = 'crossIn';
          this.crossStart = r.now;
          this.stallSince = null;
          return [];
        }
        if (this.inSeeks >= CLIP_MAX_SEEKS || r.clipMs >= t.leadMs - CLIP_CROSS_MS) return this.giveUp();
        this.inSeeks++;
        this.pending = { player: 'clip', at: r.now, sawSeeking: false };
        return [{ kind: 'seekClip', ms: want + this.clipLead }];
      }
      case 'crossIn':
        if (r.now - this.crossStart >= CLIP_CROSS_MS) this.phase = 'onClip';
        return [];
      case 'onClip':
        if (pos != null && pos >= t.totalMs - CLIP_CROSS_MS - 300) return this.startCrossOut(r.now);
        return [];
      case 'aligningOut': {
        if (pos != null && pos >= t.totalMs - CLIP_CROSS_MS - 300) return this.startCrossOut(r.now);
        if (settling || r.seeking || r.bMs == null || r.clipMs == null) return [];
        if (Math.abs(bToClip(t, r.bMs) - r.clipMs) <= CLIP_ALIGN_OK_MS) return this.startCrossOut(r.now);
        if (this.outSeeks >= CLIP_MAX_SEEKS) return this.startCrossOut(r.now);
        this.outSeeks++;
        this.pending = { player: 'b', at: r.now, sawSeeking: false };
        return [{ kind: 'seekB', ms: clipToB(t, r.clipMs + this.bLead) }];
      }
      case 'crossOut':
        if (r.now - this.crossStart < CLIP_CROSS_MS) return [];
        this.phase = 'done';
        return [{ kind: 'stopClip' }, { kind: 'finished' }];
      default:
        return [];
    }
  }

  /** Clip's share of the sound now, 0–1 (equal power: clip volume × sin, song players × cos of share·π/2). */
  clipShare(now: number): number {
    const ramp = Math.min(1, Math.max(0, (now - this.crossStart) / CLIP_CROSS_MS));
    switch (this.phase) {
      case 'crossIn': return ramp;
      case 'onClip': case 'aligningOut': return 1;
      case 'crossOut': return 1 - ramp;
      default: return 0;
    }
  }

  /** True from crossIn until done: the transition plays from the clip (no beat-phase nudges). */
  committed(): boolean {
    return this.phase === 'crossIn' || this.phase === 'onClip' || this.phase === 'aligningOut' || this.phase === 'crossOut';
  }

  /** The listener skipped, paused, sought or the queue changed: the clip stops at once and the share drops to 0. */
  abandon(_now: number): ClipCmd[] {
    if (this.phase === 'done' || this.phase === 'abandoned') return [];
    this.phase = 'abandoned';
    return [{ kind: 'stopClip' }];
  }

  /** True while a seek issued earlier has not settled; records how long it took once it has. */
  private settle(r: ClipReading): boolean {
    const p = this.pending;
    if (!p) return false;
    if (r.seeking) p.sawSeeking = true;
    if (!(p.sawSeeking && !r.seeking) && r.now - p.at < CLIP_SEEK_SETTLE_MS) return true;
    if (p.player === 'clip') this.clipLead = Math.max(0, r.now - p.at);
    else this.bLead = Math.max(0, r.now - p.at);
    this.pending = null;
    return false;
  }

  private giveUp(): ClipCmd[] {
    return [...this.abandon(0), { kind: 'fallback' }];
  }

  private startCrossOut(now: number): ClipCmd[] {
    this.phase = 'crossOut';
    this.crossStart = now;
    return [];
  }
}

/* ------------------------------- Host helpers (src/state/music.tsx, dj.tsx) ------------------------------- */

/** Levels at clip share `share` (equal power): the song players × `song`, the clip player × `clip`. */
export function clipMix(share: number): { song: number; clip: number } {
  const s = Math.max(0, Math.min(1, share));
  if (s === 0) return { song: 1, clip: 0 };
  return { song: Math.max(0, Math.cos((s * Math.PI) / 2)), clip: Math.min(1, Math.sin((s * Math.PI) / 2)) };
}

/**
 * The clip's ReplayGain: A's in the lead, B's in the tail, crossing over the transition on the render's equal-power
 * curve. At share p of the transition the clip is A × cos(pπ/2) + B × sin(pπ/2); the fallback blend would play those
 * at A's and B's own gains, so the clip gets the gain of the same power: √(gainA² cos² + gainB² sin²). No step, and
 * the level the song players have at the hand-in (A's gain) and hand-out (B's) is the clip's there too.
 * No clip reading yet (null): A's.
 */
export function clipGain(t: Pick<ClipTimings, 'leadMs' | 'transitionMs'>, clipMs: number | null, gainA: number, gainB: number): number {
  const c = clipMs ?? 0;
  if (c <= t.leadMs) return gainA;
  if (t.transitionMs <= 0 || c >= t.leadMs + t.transitionMs) return gainB;
  const th = ((c - t.leadMs) / t.transitionMs) * (Math.PI / 2);
  return Math.sqrt(gainA * gainA * Math.cos(th) ** 2 + gainB * gainB * Math.sin(th) ** 2);
}

/** "Mixing into" label while a clip plays: it is the web's real effect, so the web's name for it (else automixLabel). */
export function clipLabel(tr: Pick<DjTransition, 'fx' | 'style'> & { crossfadeMs?: number }): string {
  switch (tr.fx) {
    case 'bassSwap': return tx('web.automix.bassSwap');
    case 'filter': return tx('web.automix.filterFade');
    case 'echo': return tx('web.automix.echoOut');
    default: return automixLabel(tr);
  }
}

/**
 * A song player that moves against the clip by more than this between two readings was sought by the listener (lock
 * screen, Control Center, CarPlay, the Android notification: expo-audio seeks those natively without telling JS).
 */
export const CLIP_JUMP_MS = 1000;

/** Where the song player carrying the sound (A before the hand-over, B after) is against the clip, in clip ms (ahead > 0). */
export function songOffset(t: ClipTimings, clipMs: number, songMs: number, onA: boolean): number {
  return (onA ? aToClip(t, songMs) : bToClip(t, songMs)) - clipMs;
}

/**
 * Watches the song player's offset against a committed clip for jumps. Steady offsets and slow drift are not jumps
 * (the runner's hand-out lines B up); a jump between two readings is a seek the app did not make. The runner's own
 * seeks of B are not counted: quiet while one is on its way and for CLIP_SEEK_SETTLE_MS after it settles, then a new
 * baseline. A reading of the other player (the hand-over) also starts a new baseline.
 */
export class ClipJumpWatch {
  private last: { who: 'a' | 'b'; off: number } | null = null;
  private seekPending = false;
  private quietUntil = 0;

  /** True when the song player jumped. `off` null: no reading (the baseline is kept). `ownSeek`: the runner's seek of it is on its way. */
  check(now: number, who: 'a' | 'b', off: number | null, ownSeek: boolean): boolean {
    if (ownSeek) {
      this.last = null;
      this.seekPending = true;
      return false;
    }
    if (this.seekPending) {
      this.seekPending = false;
      this.quietUntil = now + CLIP_SEEK_SETTLE_MS;
    }
    if (now < this.quietUntil) {
      this.last = null;
      return false;
    }
    if (off == null) return false;
    const prev = this.last;
    this.last = { who, off };
    return !!prev && prev.who === who && Math.abs(off - prev.off) > CLIP_JUMP_MS;
  }

  reset(): void {
    this.last = null;
    this.seekPending = false;
    this.quietUntil = 0;
  }
}

/**
 * The plan to time B's preload from while a clip is loaded for the pair: the fallback (`tr`, which shares B's mix-in,
 * so the cue is the same) with the earlier of the two mix-outs. Phone blends are shorter, so the fallback's mix-out
 * can be 16-48 s after the clip's; timed from it, B would only start loading when the clip takes over.
 */
export function clipPreloadPlan(tr: DjTransition, clipTr: DjTransition | null): DjTransition {
  return clipTr && clipTr.mixOutMs < tr.mixOutMs ? { ...tr, mixOutMs: clipTr.mixOutMs } : tr;
}

/* ----------------------------------------- DJ screen host (src/state/dj.tsx) ----------------------------------------- */

/** A server transition kept as it came (before shapeDjTracks reshapes it), with the track it was planned from. */
export interface RawJoin { from: string; tr: DjTransition }

/**
 * The server's own transitions of a batch of DJ tracks, keyed by the incoming track's item id, paired the way
 * shapeDjTracks pairs them: each from the track before it, the first from `before` (the last one already listed, on a
 * top-up). Tracks without a server transition have none.
 */
export function rawJoins<T extends { item: Pick<Item, 'id'>; transition: DjTransition | null }>(tracks: T[], before: T | null | undefined): Array<[string, RawJoin]> {
  const out: Array<[string, RawJoin]> = [];
  let prev = before ?? null;
  for (const x of tracks) {
    if (prev && x.transition) out.push([x.item.id, { from: prev.item.id, tr: x.transition }]);
    prev = x;
  }
  return out;
}

/**
 * The clip plan for the DJ screen's pair a → b (clipPlans without the music-player rules, in the mix's style), from
 * the server's transition into b; null when there is none or it was planned from another track (one was dropped in
 * between: the decks then play a local plan). Its fallback is what shapeDjTracks gave the decks.
 */
export function djClipPlan(
  raw: RawJoin | undefined, a: { item: Item; analysis: TrackAnalysis | null }, b: { item: Item; analysis: TrackAnalysis | null }, style: DjTransitionPreference,
): DjTransition | null {
  if (!raw || raw.from !== a.item.id) return null;
  return clipPlans(raw.tr, a.item, a.analysis, b.item, b.analysis, style, { musicRules: false }).clip;
}

/**
 * Whether a clip still fits what the DJ screen's decks play (checked every step, before the runner):
 *  - `pairOk`: the live track and the next one are still the clip's pair with the same plan (after the hand-over: B is
 *    the live track);
 *  - `fade`: the decks' blend, none / begun under this clip / any other (Mix now, the track ended, a fallback fade that
 *    started first, the next transition during the tail): only the clip's own may run with it;
 *  - committed on A with no blend more than AUTOMIX_LATE_MS past the clip plan's mix-out: B's deck never got ready,
 *    so the sound goes back to A before the clip plays B over nothing;
 *  - the hand-out (aligningOut, crossOut) needs B's player playing or buffering, else the sound would cross to silence.
 */
export function clipHostVerdict(s: {
  phase: ClipPhase; committed: boolean; onA: boolean; pairOk: boolean; fade: 'none' | 'clip' | 'other';
  aMs: number | null; mixOutMs: number; bOn: boolean;
}): 'ok' | 'abandon' {
  if (!s.pairOk || s.fade === 'other') return 'abandon';
  if (s.committed && s.onA && s.fade === 'none' && s.aMs != null && s.aMs > s.mixOutMs + AUTOMIX_LATE_MS) return 'abandon';
  if ((s.phase === 'aligningOut' || s.phase === 'crossOut') && !s.bOn) return 'abandon';
  return 'ok';
}

/** A lock-screen pause while a server clip carries the sound is followed this fast (the clip is not the lock-screen player). */
export const CLIP_PAUSE_HOLD_MS = 300;

/**
 * How long the DJ screen's lock-screen deck must be seen stopped (not playing, not buffering) before the whole mix
 * pauses as paused from outside: `normalMs`, or CLIP_PAUSE_HOLD_MS while a clip is committed (it carries the sound, so
 * the pause would otherwise go unheard for long). Null: that deck's "not playing" is not counted at all, because a
 * runner seek of it is on its way (`ownSeek`) or settled less than CLIP_SEEK_SETTLE_MS ago (`settledAt`).
 */
export function outsidePauseHold(s: { committed: boolean; ownSeek: boolean; settledAt: number | null; now: number }, normalMs: number): number | null {
  if (s.ownSeek || (s.settledAt != null && s.now - s.settledAt < CLIP_SEEK_SETTLE_MS)) return null;
  return s.committed ? CLIP_PAUSE_HOLD_MS : normalMs;
}
