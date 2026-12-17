/**
 * Automix: the music player's "lite DJ". Albums, playlists, queues and radio blend from one track into the next
 * like one continuous DJ set, with no setup and no DJ controls.
 *
 * Pure planning only (no DOM / Web Audio), so it is unit-tested in Node. The player (music.tsx) executes a plan
 * with the same effect code as the advanced DJ (djStrip.ts + djMixer.ts), so both sound the same.
 *
 * Plans come from the server's own DJ planner when it can give one (the same per-pair logic as advanced DJ mixes),
 * else from `planAutomix` below, which uses the track analysis (BPM, beat grid, phrases, energy, cue points):
 *   - close tempos (within ±6 %, half/double time aware) and a beat grid: a beat-matched blend on bar lines,
 *     tempo matched with the browser's own pitch-preserving playback (no worklet), effect picked per pair
 *     (mostly an EQ bass swap; filter fade into a calmer track; echo-out for clashing keys / energetic style);
 *   - otherwise a plain equal-power crossfade of about 6 s between the audible ends (leading/trailing silence skipped).
 * Gapless albums (the next track of the same album, audio running straight on) are never crossfaded.
 *
 * Only the Vibe server is ever contacted (track analysis and the media streams): no AI, no third parties.
 */
import { protectJoin } from './djOverlap';
import type { DjTransition, DjTransitionFx, DjTransitionPreference, Item, TrackAnalysis } from '@mediamax/shared';
import { nextBarMs } from './djMixer';
import { t as tx } from '../i18n';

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
 * can render (`caps`, reducePlan), and the crossfade fits before the end of the outgoing track.
 */
export function sanitizePlan(
  tr: DjTransition, a: Item, aa: TrackAnalysis | null, b: Item, ab: TrackAnalysis | null, style: DjTransitionPreference, maxStretch = AUTOMIX_MAX_STRETCH,
  caps: PlayerCapabilities | null = null,
): DjTransition {
  if (tr.style === 'blend' && Math.abs((tr.tempoRatio || 1) - 1) > maxStretch + 1e-9) return reducePlan(applyMusicRules(fixedFade(a, aa, b, ab, style), a, aa, b, ab), caps);
  tr = reducePlan(applyMusicRules(tr, a, aa, b, ab), caps);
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

/** What a player can render: tempo changes, the EQ bass swap, the filter sweeps, the echo. Unset = yes. */
export interface PlayerCapabilities {
  tempo?: boolean;
  eq?: boolean;
  filter?: boolean;
  echo?: boolean;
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

/** Wall-clock length of a transition (the plan is in the outgoing track's own time). */
export function blendWallMs(tr: Pick<DjTransition, 'crossfadeMs'>, outRate = 1): number {
  return Math.max(0, tr.crossfadeMs / (outRate || 1));
}

/**
 * Beat-phase correction for the incoming deck after it started: playback can start a few tens of ms off the
 * planned beat (timer jitter, output start-up). Returns a short rate nudge (like a DJ touching the platter) that
 * removes `errMs` (incoming ahead > 0) within `windowMs`, or null when it's already tight.
 */
export function phaseNudge(errMs: number, rate: number, windowMs = 2000, maxNudge = 0.02): { rate: number; holdMs: number } | null {
  if (!Number.isFinite(errMs) || Math.abs(errMs) < 12 || Math.abs(errMs) > 400) return null;
  // Removing e ms of media time at rate r × (1 ± n) takes e / (r × n) ms.
  const n = Math.min(maxNudge, Math.abs(errMs) / (rate * windowMs));
  const holdMs = Math.abs(errMs) / (rate * n);
  return { rate: rate * (errMs > 0 ? 1 - n : 1 + n), holdMs: Math.round(holdMs) };
}

/** "Mixing into" label for Now Playing. */
export function automixLabel(tr: Pick<DjTransition, 'fx' | 'style'>): string {
  switch (tr.fx) {
    case 'bassSwap': return tx('web.automix.bassSwap');
    case 'filter': return tx('web.automix.filterFade');
    case 'echo': return tx('web.automix.echoOut');
    default: return tr.style === 'blend' ? tx('web.automix.beatMatchedBlend') : tx('web.djMixer.crossfade');
  }
}
