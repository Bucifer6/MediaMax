/**
 * Automix: the music player's "lite DJ" (mobile port of web/src/player/automix.ts — keep the two in step).
 * Albums, playlists, queues and radio blend from one track into the next like one continuous DJ set, with no
 * setup and no DJ controls.
 *
 * Pure planning only (no React Native imports), so it is unit-tested in Node (tests/automix.test.mjs). The
 * player (src/state/music.tsx) runs a plan on two expo-audio players with the scheduler and `BlendRunner` at the
 * end of this file.
 *
 * expo-audio has no EQ, filters or delay: on the phone every effect (bass swap, filter fade, echo-out) is played
 * as its volume shape (`fxGains`, shared with the advanced DJ), an equal-power crossing timed like the web effect,
 * swaps and drop-outs within a beat. Every plan goes through `phonePlan` (Automix, Your DJ and the advanced DJ):
 * blends shortened per style, a drop-out between unmatched beats a quick cut on the bar. Tempo matching uses the
 * player's pitch-corrected playback rate.
 *
 * Plans come from the server's own DJ planner when it can give one (the same per-pair logic as advanced DJ mixes),
 * else from `planAutomix` below, which uses the track analysis (BPM, beat grid, phrases, energy, cue points):
 *   - close tempos (within ±6 %, half/double time aware) and a beat grid: a beat-matched blend on bar lines,
 *     tempo matched with pitch-corrected playback, effect picked per pair
 *     (mostly a bass swap; filter fade into a calmer track; echo-out for clashing keys / energetic style);
 *   - otherwise a plain equal-power crossfade of about 6 s between the audible ends (leading/trailing silence skipped).
 * Gapless albums (the next track of the same album, audio running straight on) are never crossfaded.
 *
 * Only the Vibe server is ever contacted (track analysis and the media streams): no AI, no third parties.
 */
import { protectJoin } from './djOverlap';
import type { DjTransition, DjTransitionFx, DjTransitionPreference, Item, TrackAnalysis } from '../api/types';
import { t as tx } from '@/i18n';

/** First bar line at or after `posMs` on a grid of `bpm` anchored at `anchorMs` (4/4). Same as web djMixer.nextBarMs. */
export function nextBarMs(posMs: number, bpm: number | null | undefined, anchorMs: number | null | undefined): number | null {
  if (!bpm || anchorMs == null) return null;
  const bar = (60000 / bpm) * 4;
  return anchorMs + Math.ceil((posMs - anchorMs) / bar - 1e-9) * bar;
}

/** Echo-out: where the outgoing track drops out (fraction of the transition). Same as web djMixer.ECHO_CUT. */
export const ECHO_CUT = 0.75;

/**
 * Bass swap / echo cut points as fractions of the transition (web djMixer.transitionPoints), and `beatP`: one beat
 * of the outgoing track as a fraction of the transition (0 when unknown), both in the outgoing track's own time, so
 * the same at any playback rate. fxGains times the swap and the drop-out in beats with it.
 */
export function transitionPoints(tr: Pick<DjTransition, 'fx' | 'swapAtMs' | 'crossfadeMs' | 'beatMs'>, rate = 1) {
  const L = Math.max(1, tr.crossfadeMs);
  const kSwap = tr.swapAtMs != null ? tr.swapAtMs / L : 0.5;
  let kCut = ECHO_CUT;
  if (tr.fx === 'echo' && tr.beatMs) {
    // Cut on a beat of the outgoing track (its beat lasts beatMs / rate on the wall clock).
    const beat = tr.beatMs / (rate || 1);
    kCut = Math.max(0.3, Math.min(0.95, (Math.round((L * ECHO_CUT) / beat) * beat) / L));
  }
  const beatP = tr.beatMs && tr.crossfadeMs > 0 ? tr.beatMs / tr.crossfadeMs : 0;
  return { kSwap, kCut, beatP };
}

/**
 * Rates for both players during a tempo-matched transition (web djMixer.matchRates): the incoming one plays at
 * tempoRatio × the outgoing rate; past ±maxStretch the outgoing one moves toward its own tempo instead.
 */
export function matchRates(tempoRatio: number, outgoingRate: number, maxStretch: number): { inRate: number; outRate: number } {
  const lo = 1 - maxStretch;
  const hi = 1 + maxStretch;
  const ratio = tempoRatio || 1;
  const out = outgoingRate || 1;
  const want = ratio * out;
  if (want >= lo && want <= hi) return { inRate: want, outRate: out };
  const inRate = Math.max(lo, Math.min(hi, want));
  const outRate = Math.max(lo, Math.min(hi, inRate / ratio));
  return { inRate, outRate };
}

/** How long a tempo glide back to 1× takes: `bars` bars at `bpm` (wall clock at `rate`), 8 s when unknown. */
export function glideMs(bars: number, bpm: number | null | undefined, rate: number): number {
  if (!bpm || bars <= 0) return 8000;
  return Math.round((bars * 4 * 60000) / (bpm * (rate || 1)));
}

/**
 * Volume shape of a transition effect, 0–1 for the outgoing and incoming player at progress `p`. expo-audio has no
 * EQ, filters or delay, so each effect is played as its own volume and timing shape. Every shape stays equal power
 * (out² + in² = 1: never two songs stacked at full level, which sounded like a pile-up on a Fire TV), but they are
 * timed differently, so the transitions sound different (they used to be one and the same crossing):
 *  - 'none' (blend): an even crossing over the whole transition;
 *  - 'bassSwap' (swap): the new track creeps in underneath (about −10 dB), the two swap quickly on the swap line
 *    (`kSwap`), then the old one trails off under the new one;
 *  - 'filter' (slow fade): a long, gentle S-curve;
 *  - 'echo' (drop-out): the old track plays on with only a hint of the new one, then drops out quickly on a beat
 *    (`kCut`) and the new one takes over at full level.
 * With `beatP` (one beat as a fraction of the transition, transitionPoints) the swap takes `swapBeats` beats and the
 * old track is gone `trailBeats` beats after it (PHONE_SWAP_BEATS: one and four, Smooth a bar and four bars), and the
 * drop-out takes half a beat, at any transition length: on volume alone a handover stretched over a share of a 30 s
 * transition (10-19 s) sounded like one long crossfade whatever the effect.
 * Without it (0) the widths are shares of the transition, as before.
 * The web mixer plays the real effects. Also used by the advanced DJ.
 */
export function fxGains(fx: DjTransition['fx'], p: number, kSwap = 0.5, kCut = 0.75, beatP = 0, swapBeats = 1, trailBeats = 4): { out: number; inc: number } {
  const c = (x: number) => Math.max(0, Math.min(1, x));
  const ease = (x: number) => x * x * (3 - 2 * x);
  p = c(p);
  // Angle on the equal-power circle: 0 = all outgoing, π/2 = all incoming.
  let a: number;
  switch (fx) {
    case 'bassSwap': {
      const { k, w, trail } = swapWidths(kSwap, beatP, swapBeats, trailBeats);
      const lo = Math.asin(SWAP_UNDER);
      const hi = Math.PI / 2 - lo;
      if (p <= k - w) a = lo * ease(p / (k - w));
      else if (p < k + w) a = lo + (hi - lo) * ease((p - (k - w)) / (2 * w));
      else a = hi + (Math.PI / 2 - hi) * ease(c((p - (k + w)) / Math.max(1e-9, trail)));
      break;
    }
    case 'filter':
      a = (ease(ease(p)) * Math.PI) / 2;
      break;
    case 'echo': {
      const { k, w } = cutWidths(kCut, beatP);
      const lo = Math.asin(CUT_HINT);
      if (p <= k - w) a = lo * ease(p / (k - w));
      else if (p < k + w) a = lo + (Math.PI / 2 - lo) * ease((p - (k - w)) / (2 * w));
      else a = Math.PI / 2;
      break;
    }
    default:
      a = (p * Math.PI) / 2;
  }
  return { inc: c(Math.sin(a)), out: c(Math.cos(a)) };
}

/** One beat as a share of the transition, 0 when unknown. */
function beatOf(beatP: number): number {
  return beatP > 0 && Number.isFinite(beatP) ? beatP : 0;
}

/**
 * A swap's line `k`, half-width `w` and the old track's trail after it (fractions of the transition): with a beat,
 * `swapBeats` beats wide and a trail of `trailBeats` beats; without, a share of the transition and the rest of it.
 */
function swapWidths(kSwap: number, beatP: number, swapBeats: number, trailBeats: number): { k: number; w: number; trail: number } {
  const beat = beatOf(beatP);
  const k = Math.max(0.1, Math.min(0.9, kSwap));
  const w = beat ? Math.min((Math.max(1, swapBeats) * beat) / 2, k / 2, (1 - k) / 2) : Math.min(0.06, k / 2, (1 - k) / 2);
  // After the swap the old track trails off under the new one: over `trailBeats` beats, else the rest of the transition.
  const trail = beat ? Math.min(1 - (k + w), Math.max(1, trailBeats) * beat) : 1 - (k + w);
  return { k, w, trail };
}

/** A drop-out's line `k` and half-width `w` (fractions of the transition): half a beat with a beat, else a share. */
function cutWidths(kCut: number, beatP: number): { k: number; w: number } {
  const beat = beatOf(beatP);
  const k = Math.max(0.3, Math.min(0.95, kCut));
  return { k, w: beat ? Math.min(beat / 4, (1 - k) / 2) : Math.min(0.03, (1 - k) / 2) };
}

/**
 * Where the old track is silent for good (progress 0-1) in fxGains' shape: a beat-timed swap after its trail, a
 * beat-timed drop-out after its drop; anything else at the end (1). BlendRunner completes the blend there, so the
 * player doesn't go on treating the silent old track as the current one (a pause then brought it back).
 */
export function fxDoneP(fx: DjTransition['fx'], kSwap = 0.5, kCut = 0.75, beatP = 0, swapBeats = 1, trailBeats = 4): number {
  if (!beatOf(beatP)) return 1;
  if (fx === 'bassSwap') {
    const { k, w, trail } = swapWidths(kSwap, beatP, swapBeats, trailBeats);
    return Math.min(1, k + w + trail);
  }
  if (fx === 'echo') {
    const { k, w } = cutWidths(kCut, beatP);
    return Math.min(1, k + w);
  }
  return 1;
}

/**
 * How wide a beat-timed swap is on the phone, per Transition style: `cross` beats to swap and `trail` beats for the old
 * track to leave after it. Smooth ("long, gentle blends") swaps over a bar and trails off over four, about as gently as
 * Minimal's plain blend; the others hand over within a beat.
 */
export const PHONE_SWAP_BEATS: Record<DjTransitionPreference, { cross: number; trail: number }> = {
  auto: { cross: 1, trail: 4 }, energetic: { cross: 1, trail: 4 }, minimal: { cross: 1, trail: 4 }, smooth: { cross: 4, trail: 16 },
};

/** Swap: the incoming track's level under the outgoing one before the swap line (about −10 dB). */
export const SWAP_UNDER = 0.32;
/** Drop-out: the incoming track's level before the old one drops out (a hint of its beat, about −14 dB). */
export const CUT_HINT = 0.2;

/** Small, stable hash of a pair (the same pair always gets the same variation). */
function pairHash(a: string, b: string): number {
  let h = 2166136261;
  for (const ch of `${a}>${b}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  // Finalise: FNV's low bits barely change between similar ids.
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Variety for the Auto style: the planners pick the effect from energy and key, which made most pairs a swap (beat-
 * matched) or a plain crossfade (not), so a set sounded like one transition over and over. Some pairs (stable per
 * pair) get another fitting effect: a beat-matched swap may become a drop-out (rising energy) or a long blend, a long
 * blend a swap; a plain crossfade may become a slow fade; a drop-out between unmatched beats (which dropOutOnBeat
 * plays as a quick cut) may become a short slow fade, so not every far-tempo pair cuts. Other styles keep exactly
 * what was planned.
 */
export function varyFx(tr: DjTransition, a: Pick<Item, 'id'>, b: Pick<Item, 'id'>, style: DjTransitionPreference, energyDelta = 0): DjTransition {
  if (style !== 'auto' || tr.crossfadeMs < 1500) return tr;
  const h = pairHash(a.id, b.id) % 6;
  const fx = tr.fx ?? 'none';
  let next: DjTransitionFx = fx;
  let crossfadeMs = tr.crossfadeMs;
  if (tr.style === 'blend') {
    if (fx === 'bassSwap' && h === 0 && energyDelta >= -0.05) next = 'echo';
    else if (fx === 'bassSwap' && h === 1) next = 'none';
    else if (fx === 'none' && h <= 1) next = 'bassSwap';
  } else if (tr.style === 'fade' && fx === 'filter' && h >= 2) {
    // The server often sends only filter fades when there is tempo data
    // but no common grid. Vary them like plain fades in Auto.
    next = 'none';
  } else if (fx === 'none' && h <= 1) next = 'filter';
  else if (fx === 'echo' && h <= 1) {
    next = 'filter';
    crossfadeMs = Math.min(crossfadeMs, OFF_BEAT_FADE_MS);
  }
  if (next === fx) return tr;
  const swapAtMs = next === 'bassSwap' ? tr.swapAtMs ?? Math.round(tr.crossfadeMs / 2) : undefined;
  return { ...tr, fx: next, swapAtMs, crossfadeMs };
}

/** Longest plain crossfade a drop-out off the beat becomes (dropOutOnBeat), and a varied one's slow fade (varyFx). */
export const OFF_BEAT_FADE_MS = 4000;
/** A drop-out between unmatched beats on the phone: a crossing this short on the outgoing track's bar line. */
export const QUICK_CUT_MS = 200;
/** A quick cut that starts later than this (ms) would miss the bar line: it plays as a short plain fade (prepareBlend). */
export const QUICK_CUT_LATE_MS = 40;
/** A beat grid is trusted from this BPM confidence on (planAutomix, and the server's echo-out: mix.ts hasBeat). */
export const MIN_BEAT_CONFIDENCE = 0.35;

/**
 * A drop-out (echo) between tracks whose beats aren't matched (a fade or cut plan): its volume shape would play the
 * new track as a hint under the old one, where the two grooves clash, and hand over on the old track's beat, off
 * the new one's. Instead:
 *  - Auto and Energetic (and a style not given): a quick cut. The old track's bar line nearest its planned drop
 *    becomes a QUICK_CUT_MS equal-power crossing with the new track's mix-in point in the middle (moved back to its
 *    bar line when `ab` has a beat grid: the music-player rules may have moved it off), so nothing overlaps for
 *    longer than a blink and the beats need not match. Needs A's beat grid (`aa`) with a confident BPM
 *    (MIN_BEAT_CONFIDENCE, as the server's echo-out); B's mix-in moves to its bar line only when B's BPM is confident;
 *  - Smooth and Minimal, or no (confident) beat grid: a plain crossfade of at most OFF_BEAT_FADE_MS.
 * A drop-out inside a beat-matched blend stays. Used by phonePlan (Automix, Your DJ and the advanced DJ).
 */
export function dropOutOnBeat(tr: DjTransition, style: DjTransitionPreference = 'auto', aa: TrackAnalysis | null = null, ab: TrackAnalysis | null = null): DjTransition {
  if (tr.fx !== 'echo' || tr.style === 'blend') return tr;
  const grid = aa ? gridOf(aa) : null;
  if (style === 'smooth' || style === 'minimal' || !tr.beatMs || !aa?.bpm || grid == null || (aa.bpmConfidence ?? 0) < MIN_BEAT_CONFIDENCE) {
    return { ...tr, fx: 'none', swapAtMs: undefined, crossfadeMs: Math.min(tr.crossfadeMs, OFF_BEAT_FADE_MS) };
  }
  const bar = 240000 / aa.bpm;
  const end = tr.mixOutMs + tr.crossfadeMs;
  // The bar line nearest the planned drop (ECHO_CUT of the way in), inside the planned transition.
  let at = nextBarMs(tr.mixOutMs + ECHO_CUT * tr.crossfadeMs - bar / 2, aa.bpm, grid) ?? tr.mixOutMs + ECHO_CUT * tr.crossfadeMs;
  if (at > end + 1) at -= bar;
  at = Math.max(at, QUICK_CUT_MS / 2);
  // The incoming track enters on its own bar line: the last one at or before the planned mix-in, never in its leading silence.
  let mixIn = tr.mixInMs;
  const gridB = ab ? gridOf(ab) : null;
  if (ab?.bpm && gridB != null && (ab.bpmConfidence ?? 0) >= MIN_BEAT_CONFIDENCE) {
    const barB = 240000 / ab.bpm;
    let lineB = nextBarMs(mixIn - barB + 1, ab.bpm, gridB) ?? mixIn;
    if (lineB < (ab.cueInMs ?? 0) - 1) lineB += barB;
    if (lineB >= 0 && lineB <= mixIn + 1) mixIn = lineB;
  }
  return {
    ...tr, style: 'cut', fx: 'none', swapAtMs: undefined, crossfadeMs: QUICK_CUT_MS,
    mixOutMs: Math.round(at - QUICK_CUT_MS / 2), mixInMs: Math.max(0, Math.round(mixIn - QUICK_CUT_MS / 2)),
  };
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Phone shaping: the phone plays every plan on volume alone, so it needs shorter blends and quicker handovers.  */
/* ------------------------------------------------------------------------------------------------------------ */

/**
 * Longest beat-matched blend the phone plays, in bars of the outgoing track, per transition style. The server plans
 * 16-32 bar blends for a mixer with EQ, filters and echo (the web); on volume alone two whole songs then overlap for
 * 15-30 s and every style sounds like the same long crossfade.
 */
export const PHONE_BLEND_BARS: Record<DjTransitionPreference, number> = { auto: 8, smooth: 32, energetic: 4, minimal: 4 };
/** …and in time: halved (down to 2 bars) while longer than this, so slow songs don't overlap longer. */
export const PHONE_BLEND_MAX_MS: Record<DjTransitionPreference, number> = { auto: 18000, smooth: 48000, energetic: 9000, minimal: 9000 };
/** A beat-matched drop-out (echo) on the phone: this many bars. */
export const PHONE_ECHO_BARS = 2;

/**
 * Shorten a beat-matched blend to the phone's length for the style (PHONE_BLEND_BARS / PHONE_BLEND_MAX_MS,
 * PHONE_ECHO_BARS for a drop-out), keeping its END: the outgoing track starts the blend whole bars later (still on its
 * bar line), the incoming one still starts at its mix-in point (its first downbeat or intro), so A's outro still
 * finishes where it was planned. A bass swap keeps its line when it lies in the middle half of the new length (it is
 * counted from the incoming track's start), else swaps on the middle bar. Phrase alignment holds only for whole
 * 8-bar shifts. Fades and cuts are unchanged.
 */
export function shortenForPhone(tr: DjTransition, style: DjTransitionPreference): DjTransition {
  if (tr.style !== 'blend' || !tr.beatMs || !(tr.crossfadeMs > 0)) return tr;
  const bar = tr.beatMs * 4;
  const bars = Math.floor(tr.crossfadeMs / bar + 0.05);
  let max = tr.fx === 'echo' ? PHONE_ECHO_BARS : PHONE_BLEND_BARS[style] ?? PHONE_BLEND_BARS.auto;
  const maxMs = PHONE_BLEND_MAX_MS[style] ?? PHONE_BLEND_MAX_MS.auto;
  while (max > 2 && max * bar > maxMs) max /= 2;
  if (bars <= max) return tr;
  const len = max * bar;
  const shift = (bars - max) * bar;
  let swapAtMs = tr.swapAtMs;
  if (tr.fx === 'bassSwap') swapAtMs = swapAtMs != null && swapAtMs >= 0.25 * len - 1 && swapAtMs <= 0.75 * len + 1 ? swapAtMs : Math.round(Math.round(max / 2) * bar);
  return { ...tr, mixOutMs: Math.round(tr.mixOutMs + shift), crossfadeMs: Math.round(len), swapAtMs, phraseAligned: !!tr.phraseAligned && (bars - max) % 8 === 0 };
}

/** The advanced DJ's largest tempo change (its decks' rate is held within ±6 %, state/dj.tsx). */
export const DJ_MAX_STRETCH = 0.06;

/**
 * The one way a plan (the server's or planAutomix's) is made ready for the phone's players, for Automix, Your DJ and
 * the advanced DJ alike, in this order:
 *  1. a blend past `maxStretch` becomes a plain crossfade (fixedFade);
 *  2. what the phone can't render is dropped (reducePlan with PHONE_CAPS: today nothing);
 *  3. the Auto style's per-pair variety (varyFx);
 *  4. blends shortened for the style (shortenForPhone), keeping their end;
 *  5. the music-player rules (applyMusicRules), unless `opts.musicRules` is false (the advanced DJ);
 *  6. a drop-out between unmatched beats becomes a quick cut or a short fade (dropOutOnBeat);
 *  7. the transition fits before the end of the outgoing track;
 *  8. vary plain fades without relying on a beat grid, preserving the planned end.
 * Swaps and drop-outs then hand over within a beat (fxGains with BlendPlan.beatP), so each style sounds like itself
 * on volume alone: Smooth long blends and slow fades, Auto 8-bar blends with quick swaps and cuts, Energetic short
 * blends and quick cuts, Minimal short plain crossfades.
 */
export function phonePlan(
  tr: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference,
  maxStretch = AUTOMIX_MAX_STRETCH, opts: { musicRules?: boolean } = {},
): DjTransition {
  if (tr.style === 'blend' && Math.abs((tr.tempoRatio || 1) - 1) > maxStretch + 1e-9) tr = fixedFade(a, aa, b, ab, style);
  tr = reducePlan(tr, PHONE_CAPS);
  tr = varyFx(tr, a, b, style, (ab?.energy ?? 0.5) - (aa?.energy ?? 0.5));
  tr = shortenForPhone(tr, style);
  if (opts.musicRules !== false) tr = applyMusicRules(tr, a, aa, b, ab);
  tr = dropOutOnBeat(tr, style, aa, ab);
  const durA = aa?.durationMs || a.durationMs || 0;
  if (durA > 0 && tr.mixOutMs + tr.crossfadeMs > durA + 50) {
    const len = Math.min(tr.crossfadeMs, Math.max(0, durA - tr.mixOutMs));
    tr = { ...tr, crossfadeMs: len, swapAtMs: tr.swapAtMs != null ? Math.min(tr.swapAtMs, len / 2) : undefined };
  }
  return protectJoin(shapePlainFade(tr, a, b, style), aa, ab);
}

/** Both players can hand over by level alone. A BPM tag doesn't guarantee a usable
 * grid, so use the actual plan after beat checks. Leave timed cuts, matched
 * blends, deliberately shaped effects and very short joins intact. */
function shapePlainFade(tr: DjTransition, a: Item, b: Item, style: DjTransitionPreference): DjTransition {
  if (tr.style !== 'fade' || tr.crossfadeMs < 1500 || (tr.fx && tr.fx !== 'none')) return tr;
  // varyFx already assigns slow fades to buckets 0–1. Keep 2–3 as ordinary
  // crossfades, and use a shorter, centred handover for 4–5.
  if (style !== 'energetic' && !(style === 'auto' && pairHash(a.id, b.id) % 6 >= 4)) return tr;
  const len = Math.min(tr.crossfadeMs, style === 'energetic' ? 1600 : 2400);
  return { ...tr, mixOutMs: tr.mixOutMs + tr.crossfadeMs - len, crossfadeMs: len,
    fx: 'bassSwap', swapAtMs: len / 2, beatMs: null, tempoRatio: 1, phraseAligned: false, reason: tx('app.automix.swap') };
}

/** An audio callback can stand in for a throttled JS timer. Both decks can
 * report the same instant, so claim the tick before invoking the scheduler. */
export function djClock(step: () => void, interval: number, now = Date.now) {
  let last = -Infinity;
  return (audioEvent: boolean) => {
    const t = now();
    if (audioEvent && t >= last && t - last < interval) return;
    last = t;
    step();
  };
}

/** Re-plan after a skip, when the previous transition is for a different pair.
 * With no usable analysis, vary the contour without claiming to know a beat. */
export function djJoin(
  a: { item: Item; analysis: TrackAnalysis | null },
  b: { item: Item; analysis: TrackAnalysis | null; transition: DjTransition | null },
  style: DjTransitionPreference,
): DjTransition {
  const raw = b.transition ?? planAutomix(a.item, a.analysis, b.item, b.analysis, style, DJ_MAX_STRETCH);
  return phonePlan(raw, a.item, a.analysis, b.item, b.analysis, style, DJ_MAX_STRETCH, { musicRules: false });
}

/** Keep a valid beat cue intact. Moving a 200 ms cut back by a fixed safety
 * margin can put it more than a second before the intended bar. */
export function djMixOut(tr: DjTransition, durationMs: number): number {
  const latest = durationMs > 0 ? durationMs - tr.crossfadeMs : Infinity;
  return Math.max(0, Math.min(tr.mixOutMs, latest));
}

/** A manual or late handover can shorten a plan. Keep a cut short, and
 * put the swap inside the time actually available to the players. */
export function fitDjJoin(tr: DjTransition, availableMs: number): DjTransition {
  const len = Math.max(0, Math.min(tr.crossfadeMs, availableMs));
  if (len === tr.crossfadeMs) return tr;
  const swapAtMs = tr.swapAtMs != null && tr.swapAtMs > len * 0.75 ? len / 2 : tr.swapAtMs;
  return { ...tr, crossfadeMs: len, swapAtMs };
}

/**
 * The advanced DJ's tracks with each transition shaped by phonePlan (no music-player rules: a DJ set may trim intros
 * and outros) for `style`. `before` is the track already in the mix ahead of the first one (a top-up), else null.
 */
export function shapeDjTracks<T extends { item: Item; analysis: TrackAnalysis | null; transition: DjTransition | null }>(
  tracks: T[], before: T | null | undefined, style: DjTransitionPreference,
): T[] {
  let prev = before ?? null;
  return tracks.map((x) => {
    const shaped = prev ? { ...x, transition: djJoin(prev, x, style) } : x;
    prev = x;
    return shaped;
  });
}

/** Automix default for music when the listener hasn't chosen (audiobooks and podcasts never automix). */
export const AUTOMIX_DEFAULT = true;
/** Largest tempo change Automix uses to beat-match (fraction). */
export const AUTOMIX_MAX_STRETCH = 0.06;
/** Plain crossfade length (ms) when tracks can't be beat-matched, per transition style. */
export const FIXED_FADE_MS: Record<DjTransitionPreference, number> = { auto: 6000, smooth: 8000, energetic: 5000, minimal: 3500 };
/** Beat-matched blend length in bars, per transition style. */
export const BLEND_BARS: Record<DjTransitionPreference, number> = { auto: 16, smooth: 32, energetic: 8, minimal: 4 };
/** Audio closer than this to the file's edge counts as running straight on (gapless). */
const CONTINUOUS_MS = 500;

/** Does Automix apply to this pair at all? Music tracks only (never audiobooks, podcasts or videos). */
export function automixApplies(a: Item | null | undefined, b: Item | null | undefined): boolean {
  return a?.type === 'track' && b?.type === 'track';
}

/**
 * The next track of the same album, played in order, with the audio running straight on (or unknown): a gapless
 * join, never a crossfade. Same-album tracks with real silence between them (both analysed) may blend.
 */
export function isGaplessJoin(a: Item, b: Item, aa: TrackAnalysis | null, ab: TrackAnalysis | null, shuffle: boolean): boolean {
  if (shuffle || !a.parentId || a.parentId !== b.parentId) return false;
  if (a.index != null && b.index != null && b.index !== a.index + 1) return false;
  if (!aa || !ab) return true;
  const durA = aa.durationMs || a.durationMs || 0;
  const tail = durA - aa.cueOutMs;
  return tail < CONTINUOUS_MS || ab.cueInMs < CONTINUOUS_MS;
}

/** bpmA / bpmB folded to the nearest of ×½, ×1, ×2 (half/double time mixes fine). */
export function foldTempo(bpmA: number, bpmB: number): number {
  let r = bpmA / bpmB;
  while (r > Math.SQRT2) r /= 2;
  while (r < Math.SQRT1_2) r *= 2;
  return r;
}

/** Camelot wheel relation of two keys ("8A", "9B"). */
export function camelotMatch(a: string | null | undefined, b: string | null | undefined): DjTransition['keyMatch'] {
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

/** The effect for a beat-matched pair, the way the advanced DJ's 'auto' thinks about it: energy, key and style. */
export function pickFx(style: DjTransitionPreference, energyDelta: number, keyMatch: DjTransition['keyMatch'], beatMatched: boolean): DjTransitionFx {
  if (style === 'minimal') return 'none';
  if (!beatMatched) return style === 'energetic' ? 'echo' : style === 'smooth' ? 'filter' : 'none';
  if (keyMatch === 'clash') return style === 'smooth' ? 'filter' : 'echo';
  if (style === 'smooth') return energyDelta < 0 ? 'filter' : 'bassSwap';
  if (style === 'energetic') return energyDelta < -0.1 ? 'echo' : 'bassSwap';
  return energyDelta < -0.2 ? 'filter' : 'bassSwap';
}

const gridOf = (x: TrackAnalysis) => x.downbeatMs ?? x.beatOffsetMs;
/** Where the outgoing track's last quarter starts (the earliest mix-out) and the incoming one's first quarter ends (the latest mix-in), as on the server. */
export const lastQuarterStart = (cueInMs: number, cueOutMs: number) => cueInMs + 0.75 * Math.max(0, cueOutMs - cueInMs);
export const firstQuarterEnd = (cueInMs: number, cueOutMs: number) => cueInMs + 0.25 * Math.max(0, cueOutMs - cueInMs);

/** Plain crossfade between the audible ends of two tracks. */
export function fixedFade(a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference = 'auto'): DjTransition {
  const durA = aa?.durationMs || a.durationMs || 0;
  const durB = ab?.durationMs || b.durationMs || 0;
  const end = aa?.cues?.endMs ?? aa?.cueOutMs;
  const cueOut = end && end > 0 ? Math.min(end, durA || Infinity) : durA;
  // the style's length for alike tracks, shorter for different ones (fadeLengthMs)
  let len = fadeLengthMs(aa, ab, style);
  // Inside A's last quarter and B's first quarter: never more than a quarter of either track.
  if (durA > 0) len = Math.min(len, durA / 4);
  if (durB > 0) len = Math.min(len, durB / 4);
  len = Math.max(0, Math.round(len));
  const beatMs = aa?.bpm ? 60000 / aa.bpm : null;
  const fx = pickFx(style, (ab?.energy ?? 0.5) - (aa?.energy ?? 0.5), camelotMatch(aa?.camelot, ab?.camelot), false);
  return {
    mixOutMs: Math.max(0, Math.round(cueOut - len)), mixInMs: Math.round(ab?.cues?.mixInMs ?? ab?.cueInMs ?? 0), crossfadeMs: len, tempoRatio: 1,
    style: 'fade', keyMatch: camelotMatch(aa?.camelot, ab?.camelot), bpmDelta: null, fx: fx === 'echo' && !beatMs ? 'none' : fx, beatMs,
    reason: aa && ab ? tx('web.automix.temposTooFarApart') : tx('web.automix.notAnalysedYetCrossfade'),
  };
}

/**
 * Plan the transition from `a` into `b`. Beat-matched blend on bar lines when the tempos are within `maxStretch`
 * (half/double aware) and both tracks have a beat grid; otherwise `fixedFade`.
 */
export function planAutomix(
  a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null,
  style: DjTransitionPreference = 'auto', maxStretch = AUTOMIX_MAX_STRETCH,
): DjTransition {
  if (!aa?.bpm || !ab?.bpm || gridOf(aa) == null || gridOf(ab) == null || (ab.bpmConfidence ?? 0) < 0.35 || (aa.bpmConfidence ?? 0) < 0.35) {
    return fixedFade(a, aa, b, ab, style);
  }
  const ratio = foldTempo(aa.bpm, ab.bpm);
  if (Math.max(Math.abs(ratio - 1), Math.abs(1 / ratio - 1)) > maxStretch + 1e-9) return fixedFade(a, aa, b, ab, style);
  const durA = aa.durationMs || a.durationMs || 0;
  const durB = ab.durationMs || b.durationMs || 0;
  const beatA = 60000 / aa.bpm;
  const barA = beatA * 4;
  const gridA = gridOf(aa)!;
  const cueOutA = Math.min(aa.cues?.endMs ?? (aa.cueOutMs || durA), durA || Infinity);
  // Tracks merge only in A's last quarter and B's first quarter (of their audible parts).
  const outFrom = lastQuarterStart(aa.cueInMs, cueOutA);
  const inUntil = firstQuarterEnd(ab.cueInMs, ab.cues?.endMs ?? (ab.cueOutMs || durB));
  // Incoming: the server's mix-in cue (first downbeat after the leading silence), else the intro phrase / first bar line.
  const introB = ab.phrases?.find((p) => p.type === 'intro');
  const mixIn = ab.cues?.mixInMs ?? (introB && introB.startMs >= ab.cueInMs - 50 ? introB.startMs : nextBarMs(ab.cueInMs - 1, ab.bpm, gridOf(ab)) ?? ab.cueInMs);
  if (mixIn > inUntil + 1) return fixedFade(a, aa, b, ab, style);
  let bars = BLEND_BARS[style];
  const fits = (n: number) => {
    const len = n * barA;
    // At most ~34 s (16 bars down to ~113 BPM), inside A's last quarter, and 40 % of B (it covers len × ratio of its own time).
    return len <= 34000 && len <= cueOutA - outFrom && (durB <= 0 || len * ratio <= (durB - mixIn) * 0.4);
  };
  while (bars > 2 && !fits(bars)) bars /= 2;
  if (!fits(bars)) return fixedFade(a, aa, b, ab, style);
  const len = bars * barA;
  // Outgoing: the outro phrase when it leaves room for the blend; else the last bar line that still fits.
  const room = (ms: number | null | undefined) => ms != null && ms + len <= cueOutA + barA;
  const outro = aa.phrases?.find((p) => p.type === 'outro' && room(p.startMs)) ?? null;
  // The server's phrase-based mix-out cue, then the outro phrase, then the loudness outro.
  const cueOut = aa.cues && (aa.cues.source === 'outro' || aa.cues.source === 'phrase') && room(aa.cues.mixOutMs) ? aa.cues.mixOutMs : null;
  const outroStart = cueOut ?? outro?.startMs ?? (room(aa.outroStartMs) ? aa.outroStartMs : null);
  let mixOut: number;
  let phraseAligned = false;
  if (outroStart != null && outroStart >= outFrom - 1) {
    mixOut = nextBarMs(outroStart - 1, aa.bpm, gridA) ?? outroStart;
    phraseAligned = cueOut != null || !!outro;
  } else {
    const latest = cueOutA - len;
    const bar = nextBarMs(latest, aa.bpm, gridA) ?? latest;
    mixOut = bar > latest + 1 ? bar - barA : bar;
  }
  if (mixOut < outFrom - 1) mixOut += barA; // the last bar line that fits fell just before the last quarter
  if (mixOut < 0 || mixOut < outFrom - 1 || mixOut + len > cueOutA + barA) return fixedFade(a, aa, b, ab, style);
  const keyMatch = camelotMatch(aa.camelot, ab.camelot);
  if (keyMatch === 'clash') {
    const fade = fixedFade(a, aa, b, ab, style);
    return { ...fade, fx: pickFx(style, 0, keyMatch, true), crossfadeMs: Math.min(fade.crossfadeMs, 2 * beatA) };
  }
  const fx = pickFx(style, (ab.energy ?? 0.5) - (aa.energy ?? 0.5), keyMatch, true);
  return {
    mixOutMs: Math.round(mixOut), mixInMs: Math.round(mixIn), crossfadeMs: Math.round(len),
    tempoRatio: Math.round(ratio * 1e5) / 1e5, style: 'blend', keyMatch, bpmDelta: Math.round(Math.abs(ratio - 1) * 1000) / 10,
    fx, swapAtMs: fx === 'bassSwap' ? Math.round(Math.round(bars / 2) * barA) : undefined,
    phraseAligned, outPhrase: outro ? 'outro' : null, inPhrase: introB ? 'intro' : null, beatMs: beatA,
    reason: tx('web.automix.beatMatchedOverBars', { bars }),
  };
}

/**
 * Make a plan (server's or local) safe for the player: Automix never stretches past its own limit (it then
 * becomes a plain crossfade), the music-player rules hold (applyMusicRules), the plan is reduced to what the player
 * can render (`caps`, reducePlan), a drop-out needs matched beats (dropOutOnBeat), and the crossfade fits before
 * the end of the outgoing track. Kept in step with the web copy; the app's players use phonePlan, which also
 * shortens blends and varies the Auto style.
 */
export function sanitizePlan(
  tr: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference, maxStretch = AUTOMIX_MAX_STRETCH,
  caps: PlayerCapabilities | null = null,
): DjTransition {
  if (tr.style === 'blend' && Math.abs((tr.tempoRatio || 1) - 1) > maxStretch + 1e-9) return dropOutOnBeat(reducePlan(applyMusicRules(fixedFade(a, aa, b, ab, style), a, aa, b, ab), caps), style, aa, ab);
  tr = dropOutOnBeat(reducePlan(applyMusicRules(tr, a, aa, b, ab), caps), style, aa, ab);
  const durA = aa?.durationMs || a.durationMs || 0;
  if (durA > 0 && tr.mixOutMs + tr.crossfadeMs > durA + 50) {
    const len = Math.min(tr.crossfadeMs, Math.max(0, durA - tr.mixOutMs));
    return { ...tr, crossfadeMs: len, swapAtMs: tr.swapAtMs != null ? Math.min(tr.swapAtMs, len / 2) : undefined };
  }
  return tr;
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Music-player rules (after the music-player mode of Crate's Smart Mix): a music player keeps the songs whole.   */
/* ------------------------------------------------------------------------------------------------------------ */

/** At most this much of the incoming track's intro (after its leading silence) is skipped. */
export const MAX_INTRO_SKIP_MS = 10000;
/** At most this much of the outgoing track (before its trailing silence) is left unplayed after the transition. */
export const MAX_OUTRO_CUT_MS = 20000;
/** The outgoing track plays at least min(half of it, this long) before the transition starts. */
export const MIN_OUT_BODY_MS = 30000;
/** At least this much of the incoming track plays after the transition. */
export const MIN_IN_BODY_MS = 10000;

/**
 * How alike two analysed tracks are for a plain crossfade, 0–1 (null when either is not analysed): key relation,
 * energy, tempo and loudness. Alike tracks get the style's full crossfade, others a shorter one.
 */
export function fadeSimilarity(aa: TrackAnalysis | null, ab: TrackAnalysis | null): number | null {
  if (!aa || !ab) return null;
  const parts: number[] = [];
  const key = camelotMatch(aa.camelot, ab.camelot);
  if (key !== 'unknown') parts.push(key === 'perfect' ? 1 : key === 'compatible' ? 0.8 : key === 'energy' ? 0.5 : 0);
  if (Number.isFinite(aa.energy) && Number.isFinite(ab.energy)) parts.push(1 - Math.min(1, Math.abs(ab.energy - aa.energy) / 0.4));
  if (aa.bpm && ab.bpm) parts.push(1 - Math.min(1, Math.max(0, Math.abs(foldTempo(aa.bpm, ab.bpm) - 1) - 0.03) / 0.12));
  if (aa.loudnessDb != null && ab.loudnessDb != null) parts.push(1 - Math.min(1, Math.max(0, Math.abs(ab.loudnessDb - aa.loudnessDb) - 2) / 8));
  return parts.length ? parts.reduce((s, x) => s + x, 0) / parts.length : null;
}

/** Plain crossfade length (ms) for a pair: the style's length when alike, two thirds of it when somewhat, a third when not (auto: 6 / 4 / 2 s). */
export function fadeLengthMs(aa: TrackAnalysis | null, ab: TrackAnalysis | null, style: DjTransitionPreference = 'auto'): number {
  const base = FIXED_FADE_MS[style];
  const s = fadeSimilarity(aa, ab);
  if (s == null) return base;
  return Math.round(base * (s >= 0.65 ? 1 : s >= 0.4 ? 2 / 3 : 1 / 3));
}

/**
 * Apply the music-player rules to a plan (moves are whole bars of a beat-matched blend, so it stays on the grid):
 * the incoming intro skip is at most MAX_INTRO_SKIP_MS, the outgoing outro cut at most MAX_OUTRO_CUT_MS, the
 * outgoing track has played min(half, MIN_OUT_BODY_MS) first, and MIN_IN_BODY_MS of the incoming one is left after.
 */
export function applyMusicRules(tr: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null): DjTransition {
  const out = { ...tr };
  const durA = aa?.durationMs || a.durationMs || 0;
  const durB = ab?.durationMs || b.durationMs || 0;
  const blend = out.style === 'blend';
  const barA = blend && out.beatMs ? out.beatMs * 4 : 0;
  const barB = blend && ab?.bpm ? 240000 / ab.bpm : 0;
  const ratio = blend ? out.tempoRatio || 1 : 1;
  // intro skip
  const cueIn = Math.max(0, ab?.cueInMs ?? 0);
  if (out.mixInMs - cueIn > MAX_INTRO_SKIP_MS) {
    const over = out.mixInMs - cueIn - MAX_INTRO_SKIP_MS;
    out.mixInMs = barB ? out.mixInMs - Math.ceil(over / barB - 1e-9) * barB : cueIn + MAX_INTRO_SKIP_MS;
    if (out.mixInMs < cueIn - 1) out.mixInMs = cueIn;
    out.inPhrase = null;
  }
  // outro cut and the outgoing body
  if (durA > 0) {
    const endA = Math.min(durA, aa?.cues?.endMs ?? aa?.cueOutMs ?? durA) || durA;
    const latest = durA - out.crossfadeMs;
    const minStart = (aa?.cueInMs ?? 0) + Math.min(durA / 2, MIN_OUT_BODY_MS);
    const later = (target: number) => {
      if (target <= out.mixOutMs) return;
      const want = barA ? out.mixOutMs + Math.ceil((target - out.mixOutMs) / barA - 1e-9) * barA : target;
      const fit = barA ? out.mixOutMs + Math.floor((latest - out.mixOutMs) / barA + 1e-9) * barA : latest;
      const next = Math.min(want, fit);
      if (next > out.mixOutMs) { out.mixOutMs = next; out.phraseAligned = false; out.outPhrase = null; }
    };
    later(endA - out.crossfadeMs - MAX_OUTRO_CUT_MS);
    later(minStart);
  }
  // the incoming body
  if (durB > 0 && out.mixInMs + out.crossfadeMs * ratio > durB - MIN_IN_BODY_MS) {
    let len = Math.max(0, (durB - MIN_IN_BODY_MS - out.mixInMs) / ratio);
    if (barA) len = Math.floor(len / barA + 1e-9) * barA;
    if (len < (barA || 1000)) len = Math.max(0, Math.min(out.crossfadeMs, (durB - out.mixInMs) / ratio / 3));
    if (len < out.crossfadeMs) {
      out.crossfadeMs = Math.round(len);
      if (out.swapAtMs != null) out.swapAtMs = Math.min(out.swapAtMs, Math.round(len / 2));
    }
  }
  out.mixOutMs = Math.round(Math.max(0, out.mixOutMs));
  out.mixInMs = Math.round(Math.max(0, out.mixInMs));
  return protectJoin(out, aa, ab);
}

/** What a player can render: tempo changes, the EQ bass swap, the filter sweeps, the echo, real-time pitch shift. Unset = yes. */
export interface PlayerCapabilities {
  tempo?: boolean;
  eq?: boolean;
  filter?: boolean;
  echo?: boolean;
  pitch?: boolean;
}

/**
 * The plan a player with `caps` can play: a blend it cannot tempo-match becomes a crossfade of at most 8 s (beats
 * that drift apart for half a minute flam); an effect it cannot render becomes a plain crossfade (a bass swap
 * played on volume alone would bring the new bassline in at full under the old one, so it is kept to 4 bars), echo
 * of at most 3 s. `reduced` lists what was dropped.
 */
export function reducePlan(tr: DjTransition, caps: PlayerCapabilities | null | undefined): DjTransition {
  if (!caps) return tr;
  const reduced: string[] = [];
  let out = tr;
  if (caps.tempo === false && out.style === 'blend' && Math.abs((out.tempoRatio || 1) - 1) > 0.005) {
    out = { ...out, style: 'fade', tempoRatio: 1, crossfadeMs: Math.min(out.crossfadeMs, 8000), swapAtMs: undefined };
    reduced.push('tempo');
  }
  if (caps.pitch === false && out.pitchShiftSemitones) {
    out = { ...out, pitchShiftSemitones: undefined };
    reduced.push('pitch');
  }
  const fx = out.fx ?? 'none';
  const lacks = (fx === 'bassSwap' && caps.eq === false) || (fx === 'filter' && caps.filter === false) || (fx === 'echo' && caps.echo === false);
  if (lacks) {
    // a plain fade of two full basslines: kept to 4 bars (8 s without a beat)
    const len = fx === 'echo' ? Math.min(out.crossfadeMs, 3000) : fx === 'bassSwap' ? Math.min(out.crossfadeMs, out.beatMs ? out.beatMs * 16 : 8000) : out.crossfadeMs;
    out = { ...out, fx: 'none', swapAtMs: undefined, crossfadeMs: Math.round(len) };
    reduced.push(fx === 'bassSwap' ? 'eq' : fx);
  }
  return reduced.length ? { ...out, reduced: [...(tr.reduced ?? []), ...reduced] } : tr;
}

/**
 * The phone's players change volume and tempo only (expo-audio), but every effect has its own volume shape there
 * (`fxGains`), so plans keep their effect: dropping them all to a plain crossfade made every transition sound alike.
 * Real-time independent pitch shifting is not supported on expo-audio (`pitch: false`).
 */
export const PHONE_CAPS: PlayerCapabilities = { tempo: true, eq: true, filter: true, echo: true, pitch: false };

/**
 * The Crossfade setting (musicCrossfadeSec) while Automix is off, as on the web: a plain equal-power fade of `sec`
 * seconds between the audible ends (leading / trailing silence skipped), at most a third of the shorter track.
 * Consecutive tracks of one album played in order never crossfade (null: a gapless join), nor anything at 0 s.
 */
export function crossfadePlan(a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, sec: number, shuffle: boolean): DjTransition | null {
  if (!(sec > 0) || !automixApplies(a, b)) return null;
  if (!shuffle && a.parentId && a.parentId === b.parentId) return null;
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

/** Wall-clock length of a transition (the plan is in the outgoing track's own time). */
export function blendWallMs(tr: Pick<DjTransition, 'crossfadeMs'>, outRate = 1): number {
  return Math.max(0, tr.crossfadeMs / (outRate || 1));
}

/**
 * Largest beat-phase error a rate nudge removes (ms): at most 2 % faster or slower, so 60 ms takes 3 s. Past it the
 * incoming track is cued again (BlendRunner.checkPhase): a bigger nudge would flam for most of the blend.
 */
export const PHASE_NUDGE_MAX_MS = 60;
/** Re-cues of the incoming track per blend before it finishes as a short fade instead (BlendRunner.hurry). */
export const MAX_RECUES = 2;
/** The first beat-phase check runs this long after the incoming track starts, and again this long after a re-cue. */
export const PHASE_CHECK_MS = 1000;
/** A blend that can't be brought onto the beat finishes as a plain fade this long (BlendRunner.hurry). */
export const HURRY_MS = 2000;

/**
 * Beat-phase correction for the incoming deck after it started: playback can start a few tens of ms off the
 * planned beat (timer jitter, output start-up). Returns a short rate nudge (like a DJ touching the platter) that
 * removes `errMs` (incoming ahead > 0) within `windowMs`, or null when it's already tight.
 */
export function phaseNudge(errMs: number, rate: number, windowMs = 2000, maxNudge = 0.02): { rate: number; holdMs: number } | null {
  if (!Number.isFinite(errMs) || Math.abs(errMs) < 12 || Math.abs(errMs) > PHASE_NUDGE_MAX_MS) return null;
  // Removing e ms of media time at rate r × (1 ± n) takes e / (r × n) ms.
  const n = Math.min(maxNudge, Math.abs(errMs) / (rate * windowMs));
  const holdMs = Math.abs(errMs) / (rate * n);
  return { rate: rate * (errMs > 0 ? 1 - n : 1 + n), holdMs: Math.round(holdMs) };
}

/** The longest 'cut' still named a quick cut (automixLabel; web djMixer.transitionLabel). */
export const QUICK_CUT_LABEL_MS = 2000;

/**
 * "Mixing into" label for Now Playing. On the phone the EQ effects play as their volume shape, so they're named
 * for what you hear rather than the web effect. A 'cut' is a "Quick cut" only when it is one (QUICK_CUT_LABEL_MS at
 * most: the phone's 200 ms cut, the server's 1.5 s one); Smooth's 8 s "cut" is a crossfade.
 */
export function automixLabel(tr: Pick<DjTransition, 'fx' | 'style'> & { crossfadeMs?: number }): string {
  const beat = tr.style === 'blend';
  switch (tr.fx) {
    case 'bassSwap': return beat ? tx('app.automix.beatMatchedSwap') : tx('app.automix.swap');
    case 'filter': return tx('app.automix.slowFade');
    case 'echo': return tx('app.automix.dropOut');
    default: return beat ? tx('web.automix.beatMatchedBlend') : tr.style === 'cut' && (tr.crossfadeMs ?? 0) <= QUICK_CUT_LABEL_MS ? tx('web.djMixer.quickCut') : tx('web.djMixer.crossfade');
  }
}

/* ------------------------------------------------------------------------------------------------------------ */
/* Scheduling and running a blend on two players (pure; src/state/music.tsx supplies the players and the clock). */
/* ------------------------------------------------------------------------------------------------------------ */

/** Prepare the next track on the standby player this long (wall clock) before the planned mix-out point. */
export const AUTOMIX_PRELOAD_LEAD_MS = 15000;
/** Within this long of the mix-out point, a one-shot timer starts the blend exactly on time. */
export const AUTOMIX_ARM_MS = 600;
/** Further past the planned mix-out than this (a seek, a late load), a blend becomes a short plain fade. */
export const AUTOMIX_LATE_MS = 4000;
/** The short fade used then (ms). */
export const AUTOMIX_LATE_FADE_MS = 3000;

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

export type AutomixAction =
  /** Nothing to do yet. */
  | { kind: 'none' }
  /** Load the next track on the standby player, cued at `startMs`. */
  | { kind: 'preload'; startMs: number }
  /** Start the blend in `waitMs` (wall clock): arm a one-shot timer. */
  | { kind: 'arm'; waitMs: number }
  /** Start the blend now. */
  | { kind: 'start' };

export interface AutomixTick {
  /** Outgoing (live) position and duration in media ms (duration 0 = unknown). */
  posMs: number;
  durMs: number;
  /** Outgoing playback rate. */
  rate: number;
  playing: boolean;
  /** The plan into the next track: undefined = not planned yet, null = gapless join (no blend). */
  tr: DjTransition | null | undefined;
  /** The standby player: nothing for the next track, loading it, or ready (cued). */
  standby: 'none' | 'loading' | 'ready';
  /** The standby is cued somewhere the plan doesn't want (re-cue it). */
  standbyStale?: boolean;
}

/** What the scheduler should do on this tick (called every ~50 ms and on every player status update). */
export function automixAction(s: AutomixTick): AutomixAction {
  if (s.tr === undefined) return { kind: 'none' };
  const rate = s.rate || 1;
  if (s.tr === null) {
    // Gapless join: the next track waits on the standby player from its very start; the player swaps at the end.
    const left = s.durMs > 0 ? (s.durMs - s.posMs) / rate : Infinity;
    return (s.standby === 'none' || s.standbyStale) && left <= AUTOMIX_PRELOAD_LEAD_MS ? { kind: 'preload', startMs: 0 } : { kind: 'none' };
  }
  const until = (s.tr.mixOutMs - s.posMs) / rate;
  if (s.standby === 'none' || s.standbyStale) return until <= AUTOMIX_PRELOAD_LEAD_MS ? { kind: 'preload', startMs: s.tr.mixInMs } : { kind: 'none' };
  if (s.standby !== 'ready' || !s.playing) return { kind: 'none' };
  // Not enough of the outgoing track left for anything but a cut: let it end (the player swaps at the end).
  if (s.durMs > 0 && s.durMs - s.posMs < 400) return { kind: 'none' };
  if (until <= 0) return { kind: 'start' };
  if (until <= AUTOMIX_ARM_MS) return { kind: 'arm', waitMs: until };
  return { kind: 'none' };
}

/** A plan made ready to run from where the outgoing track actually is. */
export interface BlendPlan {
  tr: DjTransition;
  /** Wall-clock length (ms). */
  durMs: number;
  inRate: number;
  outRate: number;
  /** The outgoing rate before the blend (restored when it is cut). */
  prevOutRate: number;
  /** Where the incoming track should be when it starts (media ms): the mix-in point, plus how late we start. */
  startInMs: number;
  kSwap: number;
  kCut: number;
  /** One beat of the outgoing track as a fraction of the transition (transitionPoints; 0 = unknown): fxGains times swaps and drop-outs in beats. */
  beatP: number;
  /** A swap's width and the old track's trail after it, in beats (PHONE_SWAP_BEATS for the style). */
  swapBeats: number;
  trailBeats: number;
  /** Progress at which the old track is silent for good (fxDoneP): the blend completes there. */
  doneP: number;
  /** Tempo-matched (beats meant to line up). */
  beat: boolean;
  label: string;
}

/**
 * Turn a plan into what to run now (as web music.tsx startBlend): far past the mix-out point → a short plain fade;
 * a beat-matched blend starts the incoming track as far into it as we are late (so the beats still meet), at
 * matched rates; the length never passes the end of the outgoing track.
 * A quick cut (dropOutOnBeat) only works on the bar: started more than QUICK_CUT_LATE_MS late, or on a coarse clock
 * (`opts.coarseClock`: Android in the background, where only the player's status updates, about every 250 ms, step
 * the blend), it would land off the beat in one or two hard volume steps with the new track's downbeat at volume
 * 0, so it plays as a short plain fade (at most OFF_BEAT_FADE_MS) instead. `opts.style` sets the swap's width
 * (PHONE_SWAP_BEATS).
 */
export function prepareBlend(
  planned: DjTransition,
  at: { posMs: number; durMs: number; rate: number },
  maxStretch = AUTOMIX_MAX_STRETCH,
  opts: { coarseClock?: boolean; style?: DjTransitionPreference } = {},
): BlendPlan {
  let tr = planned;
  const rate0 = at.rate || 1;
  const endMs = at.durMs > 0 ? at.durMs : at.posMs + tr.crossfadeMs;
  const leftWall = Math.max(0, (endMs - at.posMs) / rate0);
  const late = (at.posMs - tr.mixOutMs) / rate0;
  if (late > AUTOMIX_LATE_MS) tr = { ...tr, style: 'fade', tempoRatio: 1, fx: 'none', crossfadeMs: Math.min(AUTOMIX_LATE_FADE_MS, leftWall * rate0) };
  else if (tr.style === 'cut' && tr.crossfadeMs <= QUICK_CUT_MS && (late > QUICK_CUT_LATE_MS || opts.coarseClock)) {
    tr = { ...tr, style: 'fade', tempoRatio: 1, fx: 'none', swapAtMs: undefined, crossfadeMs: Math.min(OFF_BEAT_FADE_MS, leftWall * rate0) };
  }
  const beat = tr.style === 'blend' && Math.abs((tr.tempoRatio || 1) - 1) <= maxStretch + 1e-9;
  const rates = beat ? matchRates(tr.tempoRatio, rate0, maxStretch) : { inRate: 1, outRate: rate0 };
  // Late: as far into the incoming track as the beats are apart by now (the same sum as BlendRunner.inPosFor).
  const startInMs = tr.mixInMs + (beat && late > 0 ? ((at.posMs - tr.mixOutMs) * rates.inRate) / rates.outRate : 0);
  const durMs = Math.max(200, Math.min(tr.crossfadeMs / rates.outRate, leftWall));
  const { kSwap, kCut, beatP } = transitionPoints(tr, rates.outRate);
  const sw = PHONE_SWAP_BEATS[opts.style ?? 'auto'] ?? PHONE_SWAP_BEATS.auto;
  const doneP = fxDoneP(tr.fx ?? 'none', kSwap, kCut, beatP, sw.cross, sw.trail);
  return {
    tr, durMs, inRate: rates.inRate, outRate: rates.outRate, prevOutRate: rate0, startInMs: Math.max(0, startInMs), kSwap, kCut, beatP,
    swapBeats: sw.cross, trailBeats: sw.trail, doneP, beat, label: automixLabel(tr),
  };
}

/**
 * Seek a mix player exactly (both tolerances 0). expo-audio's iOS seekTo(s) lets AVPlayer land wherever is quickest,
 * often hundreds of ms away, and the beats flam; Android ignores the tolerances and seeks exactly anyway. Every mix
 * cue goes through here (tests/automix.test.mjs checks no other seek was added).
 */
export function seekExact(p: { seekTo(seconds: number, toleranceMillisBefore?: number, toleranceMillisAfter?: number): Promise<void> }, ms: number): Promise<void> {
  return p.seekTo(Math.max(0, ms) / 1000, 0, 0);
}

/** One player as the blend sees it. */
export interface MixDeck {
  setVolume(v: number): void;
  setRate(r: number): void;
  play(): void;
  pause(): void;
}

export type BlendState = 'idle' | 'running' | 'done' | 'cut';

/**
 * Runs one blend: both volumes follow the effect's shape (`fxGains`) over the plan's length, on whatever clock
 * the host steps it with (a 50 ms timer in the foreground, player status updates in the background, where
 * Android pauses JS timers). `levels()` is each player's full level (volume × ReplayGain × sleep fade).
 *  - complete(): the incoming track takes over (the blend ran its course, or the listener skipped);
 *  - cut(): pause / seek / track change: the outgoing track is back at full level, the incoming one dropped;
 *  - hurry(): the beats can't be lined up: the rest becomes a short plain fade.
 */
export class BlendRunner {
  state: BlendState = 'idle';
  startedAt = 0;
  /** Beat-phase nudge in progress: back to the matched rate at this time. */
  private nudgeUntil: number | null = null;
  /** Set by hurry(): the fade runs from this progress and angle on the equal-power circle, over `ms` from `at`. */
  private hurried: { at: number; ms: number; p0: number; a0: number } | null = null;
  /** Times the incoming track was cued again to bring it onto the beat (checkPhase). */
  private recues = 0;
  readonly plan: BlendPlan;
  private readonly out: MixDeck;
  private readonly inc: MixDeck;
  private readonly host: { now: () => number; levels: () => { out: number; inc: number } };

  // Plain fields (no parameter properties): Node's type stripping runs this file in the tests.
  constructor(plan: BlendPlan, out: MixDeck, inc: MixDeck, host: { now: () => number; levels: () => { out: number; inc: number } }) {
    this.plan = plan;
    this.out = out;
    this.inc = inc;
    this.host = host;
  }

  start(): void {
    if (this.state !== 'idle') return;
    this.inc.setVolume(0);
    this.inc.setRate(this.plan.inRate);
    if (Math.abs(this.plan.outRate - this.plan.prevOutRate) > 1e-4) this.out.setRate(this.plan.outRate);
    this.inc.play();
    this.startedAt = this.host.now();
    this.state = 'running';
    this.step();
  }

  progress(): number {
    if (this.state === 'done') return 1;
    if (this.state !== 'running') return 0;
    const h = this.hurried;
    if (h) return h.p0 + (1 - h.p0) * this.hurryShare();
    return Math.max(0, Math.min(1, (this.host.now() - this.startedAt) / Math.max(1, this.plan.durMs)));
  }

  private hurryShare(): number {
    const h = this.hurried!;
    return Math.max(0, Math.min(1, (this.host.now() - h.at) / h.ms));
  }

  /** The hurried fade's levels: on along the equal-power circle from where it was to all incoming. */
  private hurryGains(): { out: number; inc: number } {
    const a = this.hurried!.a0 + (Math.PI / 2 - this.hurried!.a0) * this.hurryShare();
    return { out: Math.max(0, Math.cos(a)), inc: Math.min(1, Math.sin(a)) };
  }

  /** Advance the volumes; completes the blend at its end. Returns the state after the step. */
  step(): BlendState {
    if (this.state !== 'running') return this.state;
    const now = this.host.now();
    if (this.nudgeUntil != null && now >= this.nudgeUntil) {
      this.nudgeUntil = null;
      this.inc.setRate(this.plan.inRate);
    }
    const p = this.progress();
    const g = this.hurried ? this.hurryGains() : this.gains(p);
    const lv = this.host.levels();
    this.out.setVolume(lv.out * g.out);
    this.inc.setVolume(lv.inc * g.inc);
    // Done at the end, or as soon as the old track is silent for good (a beat-timed swap or drop-out): until then the
    // player treats the old track as current, and a pause would bring it back over the new one.
    if (p >= 1 || (!this.hurried && p >= this.plan.doneP - 1e-6)) this.complete();
    return this.state;
  }

  /** How far the incoming track is off the outgoing one's beat (ms, incoming ahead > 0); null unless beat-matched. */
  phaseError(outPosMs: number, inPosMs: number): number | null {
    if (!this.plan.beat || this.state !== 'running' || this.hurried) return null;
    return inPosMs - this.inPosFor(outPosMs);
  }

  /** Where the incoming track is on the beat while the outgoing one is at `outPosMs`. */
  inPosFor(outPosMs: number): number {
    const { tr, inRate, outRate } = this.plan;
    return tr.mixInMs + (outPosMs - tr.mixOutMs) * (inRate / outRate);
  }

  /**
   * Beat-phase check: 'ok' when on the beat or a nudge brings it back quickly; 'recue' when it's further off (the
   * host cues the incoming track at inPosFor() and checks again); 'hurried' when it still is after MAX_RECUES, so the
   * rest of the blend became a short plain fade rather than two tracks out of time.
   */
  checkPhase(outPosMs: number, inPosMs: number): 'ok' | 'recue' | 'hurried' {
    const err = this.phaseError(outPosMs, inPosMs);
    if (err == null || Math.abs(err) <= PHASE_NUDGE_MAX_MS) {
      if (err != null) this.nudge(err);
      return 'ok';
    }
    if (this.recues < MAX_RECUES) {
      this.recues++;
      return 'recue';
    }
    return this.hurry() ? 'hurried' : 'ok';
  }

  /** Finish within `ms` as a plain equal-power fade from the levels playing now. False when not running or already that close. */
  hurry(ms = HURRY_MS): boolean {
    if (this.state !== 'running' || this.hurried) return false;
    const p = this.progress();
    if (this.plan.durMs * (1 - p) <= ms) return false;
    const g = this.gains(p);
    this.hurried = { at: this.host.now(), ms, p0: p, a0: Math.atan2(g.inc, g.out) };
    return true;
  }

  /** The effect's levels at progress `p` (fxGains with the plan's points, beat and swap width). */
  private gains(p: number): { out: number; inc: number } {
    const pl = this.plan;
    return fxGains(pl.tr.fx ?? 'none', p, pl.kSwap, pl.kCut, pl.beatP, pl.swapBeats, pl.trailBeats);
  }

  /** Nudge the incoming rate briefly to remove a phase error (like touching the platter). True when applied. */
  nudge(errMs: number): boolean {
    if (this.state !== 'running' || this.nudgeUntil != null) return false;
    const n = phaseNudge(errMs, this.plan.inRate);
    if (!n) return false;
    this.inc.setRate(n.rate);
    this.nudgeUntil = this.host.now() + n.holdMs;
    return true;
  }

  /** The incoming track takes over now. False when the blend wasn't running. */
  complete(): boolean {
    if (this.state !== 'running') return false;
    this.state = 'done';
    if (this.nudgeUntil != null) {
      this.nudgeUntil = null;
      this.inc.setRate(this.plan.inRate);
    }
    this.inc.setVolume(this.host.levels().inc);
    this.out.pause();
    this.out.setVolume(0);
    return true;
  }

  /** Cut the blend: the outgoing track stays (full level, its own rate), the incoming one stops. */
  cut(): boolean {
    if (this.state !== 'running') return false;
    this.state = 'cut';
    this.nudgeUntil = null;
    this.inc.pause();
    this.inc.setVolume(0);
    this.inc.setRate(1);
    if (Math.abs(this.plan.outRate - this.plan.prevOutRate) > 1e-4) this.out.setRate(this.plan.prevOutRate);
    this.out.setVolume(this.host.levels().out);
    return true;
  }
}

/** Previous restarts the song once it has played this long (from where it started); before that it goes back a track. */
export const PREVIOUS_RESTART_MS = 4000;

/**
 * What Previous does: go back a track while the current one has played less than PREVIOUS_RESTART_MS since it started
 * (`startPosMs`: 0, or its mix-in point after a blend), else restart it. The first track (no Repeat All) restarts
 * instead of wrapping round to the end of the queue.
 */
export function previousAction(o: { posMs: number; startPosMs: number; index: number; repeat: 'off' | 'all' | 'one' }): 'back' | 'restart' {
  const played = o.posMs - Math.max(0, Math.min(o.startPosMs, o.posMs));
  if (played > PREVIOUS_RESTART_MS) return 'restart';
  if (o.index <= 0 && o.repeat !== 'all') return 'restart';
  return 'back';
}

/**
 * Tempo glides back to 1× change the rate in steps of at least this much, at most once per GLIDE_MIN_INTERVAL_MS: on
 * iOS every rate change of a playing item is a tiny hitch, and the old 0.2 % steps (~30 changes after every
 * beat-matched blend) were heard as stutter after a while of mixing. 1 % steps are below what ears notice as tempo.
 */
export const GLIDE_MIN_STEP = 0.01;
export const GLIDE_MIN_INTERVAL_MS = 1500;

/** Rate of a tempo glide back to 1× (`from` at t = 0, 1× after `ms`, at least 0.5 s). */
export function glideRate(from: number, elapsedMs: number, ms: number): number {
  const x = Math.max(0, Math.min(1, elapsedMs / Math.max(500, ms)));
  return from + (1 - from) * x;
}

/**
 * Has the outgoing player been paused from outside during a blend (lock screen, headset, a call)? Only once it
 * has been stopped (not buffering) for `holdMs`, and not when it simply reached its end.
 */
export function pausedFromOutside(s: { playing: boolean; buffering: boolean; posMs: number; durMs: number; stoppedSinceMs: number | null; now: number }, holdMs = 300): boolean {
  if (s.playing || s.buffering || s.stoppedSinceMs == null) return false;
  if (s.durMs > 0 && s.posMs >= s.durMs - 500) return false;
  return s.now - s.stoppedSinceMs >= holdMs;
}
