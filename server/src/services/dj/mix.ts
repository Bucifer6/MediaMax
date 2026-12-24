import path from 'node:path';
import type { DjEnergyCurve, DjMix, DjMixRequest, DjOrderRequest, DjOrderSource, DjMixTrack, DjPhraseType, DjRules, DjTransition, DjTransitionFx, DjTransitionPreference, DjTransitionsRequest, Item, TrackAnalysis, User } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { accessClause, allowedLibraryIds, assertCanSee, getItem } from '../items.js';
import { badRequest, notFound } from '../../util/errors.js';
import { parseJson } from '../../util/misc.js';
import { getAnalysis, type MixFeatures } from './analysis.js';
import { overlap, protectJoin } from './djOverlap.js';
import { SOUND_FEATURES } from './sound.js';
import { bestKeyShift, keyCompatibility } from './dsp.js';
import { bestMixPoints, firstDownbeat, firstQuarterEnd, lastQuarterStart, phraseAt, phraseMixPoints } from './phrases.js';
import { skipStats } from './ai.js';
import { effectiveRules, type EffectiveRules } from './rules.js';
import { getFeatureMap, type FeatureMap, type TrackFeatures } from '../music/featureMap.js';
import { allowedTracks } from '../music/allowed.js';
import { isChristmasTag } from '../music/genres.js';
import { withoutChristmasGenres } from '../music/occasion.js';
import { blendProfiles, ladderLevel, ladderMin, narrowByLadder, profileOf, styleSimilarity, type LadderLevel, type StyleProfile } from '../music/similarity.js';
import { artistAffinity } from '../music/artistSimilarity.js';
import { heardPenalty, isRecent, recentlyHeard } from './heard.js';
import { seededRng } from '../decide/common.js';
import { MIX_TEMPERATURE, MIX_TOP_K_SAMPLE, RADIO_TEMPERATURE, RADIO_TOP_K, sampleTop } from './sample.js';

/** Mix mode beat-matches among this many of the most similar tracks. */
const MIX_TOP_K = 40;
/** With at least this many Christmas songs available, a Christmas radio plays only Christmas songs (until they run out). */
export const CHRISTMAS_MIN = 15;
/** Weight of the anchor (seed) against the last few tracks played in the style profile a radio follows. */
const ANCHOR_WEIGHT = 0.6;
/** Most tracks an anchor keeps (and a request may send). */
const ANCHOR_MAX = 50;
/** A radio with nothing else to stay close to anchors on this many of its first songs. */
export const ANCHOR_START = 3;
/**
 * The artist rotation of Radio, Endless and typed Your DJ requests (the order of Play as mix, /dj/order, is unchanged):
 * each song an artist already had among the last ARTIST_WINDOW takes ARTIST_REPEAT off that artist's songs (at most
 * ARTIST_REPEAT_MAX times). Without it the seed's artists won again as soon as `artistGap` let them, and a radio went
 * round the same four artists until their songs ran out. It only orders songs that are as close to the seed as each
 * other (`ScoreCtx.step`), so a radio never leaves the seed's style because its artists were heard. Off when
 * `artistGap` is 0.
 */
export const ARTIST_WINDOW = 30;
export const ARTIST_REPEAT = 0.06;
const ARTIST_REPEAT_MAX = 5;
/**
 * Songs by nobody known ("Unknown Artist", a compilation song without a singer) have no artist to take turns, so they
 * take turns together, for their even share of the songs to choose from (`artistTurns`). They can fall behind that share
 * by this many songs at most: after a style or an album without such songs a radio would play one after the other to
 * make up for all of them.
 */
const NOBODY_BEHIND = 2;
/**
 * They can also be ahead of it by this many songs at most: after an album by nobody known they were kept away for the
 * next 25 songs. (With 1, songs not analysed came up more than twice their share in an analysed library.)
 */
const NOBODY_AHEAD = 1.5;
/** There, a song's score gets up to this much at random, so equal songs are not always taken in library order. */
const TIE_BREAK = 0.005;
/**
 * Music without style tags has only its artist to place it on the ladder: the seed's artist, similar ones and those of
 * the last few songs are "related", everybody else is "anything". Those few artists are only kept to when they are at
 * least this many rounds of `artistGap` + 1 (12 artists at a gap of 3). With one round the gap leaves a single artist
 * free at each pick, so the seed's artist came every fourth song, and with two its similar artists still held the
 * radio; from three on, the artists closest to the seed come more often than the others without holding it.
 */
const ARTIST_ROUNDS = 3;
/**
 * A radio from an analysed song without style tags draws from the songs that sound closest to it: this many times the
 * least a ladder level holds (`ladderMin`), and more until ARTIST_ROUNDS are among them, up to the second number. A
 * seed like few others stops there rather than reach for artists of another sound. No artist gives more than an even
 * share of the most while that is enough, or one with hundreds of songs would fill the pool and play song after song.
 */
const SOUND_POOL = [2, 4];
/**
 * How much of the library, closest first, is looked through when songs beyond an artist's share are passed over: less
 * and artists with many songs still hold the radio, more and it leaves the sound of a seed that few artists share.
 */
const SOUND_DEPTH = 0.1;
/** The share of the library, closest first, that still counts as the seed's sound when much of it was heard this week. */
const SOUND_SHARE = 0.3;

/** Lean analysis features for scoring; timbre is a view into the feature map (L2-normalised). */
type CandFeatures = Pick<MixFeatures, 'bpm' | 'camelot' | 'energy'> & { timbre: ArrayLike<number> | null };

export interface Cand {
  id: string;
  /** Its library artist; in buildMix (radio, Endless, More like this) its performer (feature map). */
  artistId: string | null;
  albumId: string | null;
  genres: string[];
  durationMs: number;
  favorite: boolean;
  rating: number | null;
  year: number | null;
  /** Canonical style ids (feature map). */
  styles: number[];
  /** Each style's share, parallel to styles (feature map); equal shares when absent. */
  styleWeights?: number[];
  christmas: boolean;
  /** The raw sound vector (stage 2), null when the song has not been measured. */
  sound: ArrayLike<number> | null;
  /** Lean analysis features for scoring (null = not analysed yet). */
  f: CandFeatures | null;
}

const CURVES: DjEnergyCurve[] = ['steady', 'build', 'peak', 'wave', 'chill'];

/** Target energy *percentile* (0–1) at position p (0–1) through the mix. */
export function curveTarget(curve: DjEnergyCurve, p: number, seedPct: number): number {
  switch (curve) {
    case 'build': return 0.25 + 0.65 * p;
    case 'peak': return p < 0.7 ? 0.35 + 0.6 * (p / 0.7) : 0.95 - 0.4 * ((p - 0.7) / 0.3);
    case 'wave': return 0.55 + 0.3 * Math.sin(2 * Math.PI * 2 * p);
    case 'chill': return 0.2;
    default: return seedPct;
  }
}

/** Tempo distance as a fraction, allowing half/double time (a 70 BPM track mixes with a 140 BPM one). */
export function tempoDistance(a: number | null, b: number | null): { d: number; ratio: number } | null {
  if (!a || !b) return null;
  let best = { d: Infinity, ratio: 1 };
  for (const m of [1, 2, 0.5]) {
    const d = Math.abs(b * m - a) / a;
    if (d < best.d) best = { d, ratio: a / (b * m) };
  }
  return best;
}

/**
 * A DJ set keeps each next track close in tempo to the one before (half/double time aware): the narrowest of these
 * changes that offers enough tracks, wider only when it doesn't; unknown or far tempos only when none fits.
 */
export const SET_TEMPO_TIERS = [0.04, 0.08, 0.12];
/** A tempo tier is used when it holds at least this many candidates (or every candidate there is). */
const TEMPO_TIER_MIN = 3;

/** Index of the tier of SET_TEMPO_TIERS `bpm` falls in after `refBpm`; tiers.length for an unknown tempo, +1 for a far one. */
export function tempoTier(refBpm: number | null | undefined, bpm: number | null | undefined): number {
  const t = tempoDistance(refBpm ?? null, bpm ?? null);
  if (!t) return SET_TEMPO_TIERS.length;
  const i = SET_TEMPO_TIERS.findIndex((limit) => t.d <= limit + 1e-9);
  return i < 0 ? SET_TEMPO_TIERS.length + 1 : i;
}

/**
 * Keep the candidates of the narrowest tempo tier (after `refBpm`) that has at least TEMPO_TIER_MIN of them (or all of
 * the list); else the widest tier that has any; else the list as it is. Order within the list is kept.
 */
export function closestTempo<T>(list: T[], refBpm: number | null | undefined, bpmOf: (x: T) => number | null | undefined): T[] {
  if (!refBpm || !list.length) return list;
  const tiers = list.map((x) => tempoTier(refBpm, bpmOf(x)));
  let lastAny: T[] | null = null;
  for (let k = 0; k < SET_TEMPO_TIERS.length; k++) {
    const within = list.filter((_, i) => tiers[i] <= k);
    if (within.length >= Math.min(TEMPO_TIER_MIN, list.length)) return within;
    if (within.length) lastAny = within;
  }
  return lastAny ?? list;
}

// The BPM difference and the required playback-rate change have different
// denominators. Both must fit, including when folding half/double time.
const tempoGap = (t: { d: number; ratio: number }) => Math.max(t.d, Math.abs(t.ratio - 1));
const fitsTempo = (t: { d: number; ratio: number }, limit: number) => tempoGap(t) <= limit + 1e-9;

/** When no tempo fits, songs up to this much further off than the closest one will do too, so artist and key still have a say. */
const TEMPO_SLACK = 0.02;

/**
 * Filter within the requested style before random sampling: the songs that can be beat-matched after `prev`, else those of
 * an unknown tempo. When there are neither, `noFit` says how to go on: 'end' (a set made for a length can finish early),
 * 'closest' (a radio or Endless goes on with the closest tempos of the style) or 'all' (an explicitly ordered queue
 * keeps every song). The planner never beat-matches those: they are joined by a plain transition.
 */
function tempoPool(list: Cand[], prev: Cand | null, limit = 0.06, noFit: 'end' | 'closest' | 'all' = 'end'): Cand[] {
  const bpm = prev?.f?.bpm;
  if (!bpm) return list;
  const matched: Cand[] = [], unknown: Cand[] = [], far: { c: Cand; gap: number }[] = [];
  let closest = Infinity;
  for (const c of list) {
    const t = tempoDistance(bpm, c.f?.bpm ?? null);
    if (!t) unknown.push(c);
    else if (fitsTempo(t, limit)) matched.push(c);
    else {
      const gap = tempoGap(t);
      far.push({ c, gap });
      closest = Math.min(closest, gap);
    }
  }
  if (matched.length) return matched;
  if (unknown.length || noFit === 'end') return unknown;
  return noFit === 'all' ? list : far.filter((x) => x.gap <= closest + TEMPO_SLACK).map((x) => x.c);
}

export interface PlanOptions {
  /** Transition feel (default auto). */
  preference?: DjTransitionPreference;
  /** Largest tempo change (fraction, default 0.06) used to beat-match. */
  maxStretch?: number;
  /** Allow ±1–2 semitone pitch shifting on the incoming track to bring clashing keys into Camelot compatibility. */
  allowKeyShift?: boolean;
  /** Genre tags of the two tracks (lower case), for the effect chooser. */
  genresA?: string[];
  genresB?: string[];
}

const DANCE = /house|techno|trance|edm|electro|dance|drum ?(and|&|n) ?bass|dnb|dubstep|garage|breaks|disco|club|hardstyle|progressive/;
const HIPHOP = /hip.?hop|rap|trap|r&b|rnb|grime/;
const ACOUSTIC = /folk|acoustic|classical|jazz|singer|ambient|soundtrack|country|blues/;

/**
 * Pick the mixer effect for a transition (adapted from OpenDJ's automix styles — phrase/EQ bass swap, filter fade,
 * echo-out, plain crossfade — OpenDJ lets the user pick one; here it is chosen per pair). Rules of thumb:
 *  - beat-matched dance music: swap the basslines on a phrase line (two basslines together sound muddy);
 *  - energy falling away, or harmonically awkward but tempo-close: filter the outgoing track out (HPF) so its
 *    harmony and low end leave first;
 *  - tempos too far apart to beat-match (or a key clash): echo the outgoing track out on its beat and drop the
 *    new one in, which hides the change of groove;
 *  - acoustic / no steady beat, or "minimal": a plain crossfade.
 */
export function chooseFx(input: {
  style: DjTransition['style'];
  preference: DjTransitionPreference;
  energyDelta: number;
  tempoGap: number | null;
  maxStretch?: number;
  keyMatch: DjTransition['keyMatch'];
  outPhrase: DjPhraseType | null;
  inPhrase: DjPhraseType | null;
  hasBeat: boolean;
  genres: string[];
}): { fx: DjTransitionFx; reason: string } {
  const { style, preference: pref, energyDelta: dE, tempoGap, keyMatch, outPhrase, inPhrase, hasBeat, genres } = input;
  const maxStretch = input.maxStretch ?? 0.06;
  const g = genres.join(' ');
  const dance = DANCE.test(g);
  const acoustic = !dance && ACOUSTIC.test(g);
  const hiphop = HIPHOP.test(g);
  if (pref === 'minimal') return { fx: 'none', reason: 'Minimal transitions' };
  const farTempo = tempoGap != null && tempoGap > maxStretch;
  if (style === 'cut' || (style === 'fade' && farTempo)) {
    // Can't beat-match: echo the old groove out (needs a beat to time the echo).
    if (hasBeat && pref !== 'smooth' && !acoustic) return { fx: 'echo', reason: farTempo ? 'Tempos too far apart to blend: echo out' : 'Keys clash: echo out' };
    if (pref === 'smooth' && hasBeat) return { fx: 'filter', reason: 'Tempos differ: filter the old track out' };
    return { fx: 'none', reason: 'No common groove: plain crossfade' };
  }
  if (style === 'fade') {
    if (acoustic || !hasBeat) return { fx: 'none', reason: 'No steady beat: gentle crossfade' };
    if (keyMatch === 'clash') return { fx: 'filter', reason: 'Keys clash: high-pass the old track out' };
    return pref === 'energetic' ? { fx: 'echo', reason: 'Energetic: echo out' } : { fx: 'filter', reason: 'Filter fade' };
  }
  // Beat-matched blend.
  if (acoustic) return { fx: dE < -0.15 ? 'filter' : 'none', reason: 'Acoustic: long crossfade' };
  if (pref === 'energetic') {
    if (outPhrase === 'drop' && dE < -0.1) return { fx: 'echo', reason: 'Out of a drop into calmer music: echo out' };
    return { fx: 'bassSwap', reason: 'Energetic: bass swap on the phrase' };
  }
  if (dE < -0.15 || outPhrase === 'breakdown') return { fx: 'filter', reason: 'Energy falls: filter fade' };
  if (pref === 'smooth' && !dance && !hiphop) return { fx: 'filter', reason: 'Smooth: filter fade' };
  if (dE > 0.15) return { fx: 'bassSwap', reason: 'Energy rises: bass swap on the phrase' };
  if (inPhrase === 'drop' || inPhrase === 'buildup') return { fx: 'bassSwap', reason: 'Into a drop: bass swap on the phrase' };
  return { fx: 'bassSwap', reason: 'Bass swap on the phrase' };
}

const snapBars = (bars: number) => (bars >= 30 ? 32 : bars >= 14 ? 16 : bars >= 7 ? 8 : 4);

/** What a client's player can render (DjTransitionsRequest.capabilities); unset fields = yes (except pitch, opt-in), junk = null (no reduction). */
export type PlayerCapabilities = NonNullable<DjTransitionsRequest['capabilities']>;
export function playerCapabilities(v: unknown): PlayerCapabilities | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const caps: PlayerCapabilities = {};
  for (const k of ['tempo', 'eq', 'filter', 'echo', 'pitch'] as const) if (typeof o[k] === 'boolean') caps[k] = o[k] as boolean;
  return Object.keys(caps).length ? caps : null;
}

/**
 * The plan a player with `caps` can play (the same rules as the clients' automix.ts reducePlan): a blend it cannot
 * tempo-match becomes a crossfade of at most 8 s; an effect it cannot render becomes a plain crossfade (a bass swap
 * kept to 4 bars, since both basslines then play at full; an echo to 3 s). `reduced` lists what was dropped.
 */
export function reducePlan<T extends DjTransition | null>(tr: T, caps: PlayerCapabilities | null | undefined): T {
  if (!tr || !caps) return tr;
  const reduced: string[] = [];
  let out: DjTransition = tr;
  if (caps.pitch === false && out.pitchShiftSemitones) {
    out = {
      ...out,
      pitchShiftSemitones: undefined,
      ...(out.style === 'blend' ? { style: 'fade' as const, tempoRatio: 1, crossfadeMs: Math.min(out.crossfadeMs, 8000), swapAtMs: undefined } : {}),
    };
    reduced.push('pitch');
  }
  if (caps.tempo === false && out.style === 'blend' && Math.abs((out.tempoRatio || 1) - 1) > 0.005) {
    out = { ...out, style: 'fade', tempoRatio: 1, pitchShiftSemitones: undefined, crossfadeMs: Math.min(out.crossfadeMs, 8000), swapAtMs: undefined };
    reduced.push('tempo');
  }
  const fx = out.fx ?? 'none';
  if ((fx === 'bassSwap' && caps.eq === false) || (fx === 'filter' && caps.filter === false) || (fx === 'echo' && caps.echo === false)) {
    const len = fx === 'echo' ? Math.min(out.crossfadeMs, 3000) : fx === 'bassSwap' ? Math.min(out.crossfadeMs, out.beatMs ? out.beatMs * 16 : 8000) : out.crossfadeMs;
    out = { ...out, fx: 'none', swapAtMs: undefined, crossfadeMs: Math.round(len) };
    reduced.push(fx === 'bassSwap' ? 'eq' : fx);
  }
  return (reduced.length ? { ...out, reduced: [...(tr.reduced ?? []), ...reduced] } : tr) as T;
}

/** How to get from track A into track B: mix points on phrases (falling back to bars), length, tempo and effect. */
export function planTransition(a: TrackAnalysis | null, aDur: number, b: TrackAnalysis | null, opts: PlanOptions = {}): DjTransition {
  const pref: DjTransitionPreference = opts.preference ?? 'auto';
  const maxStretch = Math.max(0.01, Math.min(0.16, opts.maxStretch ?? 0.06));
  const rawKeyMatch = keyCompatibility(a?.camelot ?? null, b?.camelot ?? null);
  const shift = opts.allowKeyShift ? bestKeyShift(a?.camelot ?? null, b?.camelot ?? null, 2) : { semitones: 0, match: rawKeyMatch, shifted: b?.camelot ?? null };
  const keyMatch = shift.match;
  const tempo = tempoDistance(a?.bpm ?? null, b?.bpm ?? null);
  if (!a || !b) {
    // Unanalysed: a plain fade over the last few seconds.
    const len = pref === 'minimal' ? 4000 : 6000;
    const cueOut = a?.cueOutMs ?? aDur;
    return { mixOutMs: Math.max(0, cueOut - len), mixInMs: b?.cueInMs ?? 0, crossfadeMs: len, tempoRatio: 1, style: 'fade', keyMatch: rawKeyMatch, bpmDelta: null, fx: 'none', reason: 'Not analysed yet: plain fade' };
  }
  const bpmDelta = tempo ? Math.round(tempo.d * 1000) / 10 : null;
  const hasBeat = !!a.bpm && (a.bpmConfidence ?? 0) >= 0.35;
  const beatable = !!tempo && fitsTempo(tempo, maxStretch) && hasBeat && (b.bpmConfidence ?? 0) >= 0.35;
  const clash = keyMatch === 'clash';
  let style: DjTransition['style'] = beatable && !clash ? 'blend' : clash && (!tempo || tempo.d > maxStretch) ? 'cut' : 'fade';
  const beatMs = a.bpm ? 60000 / a.bpm : 500;
  const barA = beatMs * 4;
  const gridA = a.downbeatMs ?? a.beatOffsetMs;
  const gridB = b.downbeatMs ?? b.beatOffsetMs;

  // A blend needs both beat grids.
  if (style === 'blend' && (!a.bpm || gridA == null || b.bpm == null || gridB == null)) style = 'fade';
  const tempoRatio = style === 'blend' && tempo ? Math.round(tempo.ratio * 1e5) / 1e5 : 1; // 5 decimals: 0.1 % off drifts 60 ms a minute
  const pitchShiftSemitones = style === 'blend' && shift.semitones ? shift.semitones : undefined;
  const effectiveKeyMatch = pitchShiftSemitones ? keyMatch : rawKeyMatch;

  // The tracks merge only in A's last quarter and B's first quarter (of their audible parts).
  const outFrom = lastQuarterStart(a);
  const room = Math.max(0, a.cueOutMs - outFrom);
  const firstIn = firstDownbeat(b);

  // Length: whole phrases (4/8/16/32 bars) shaped by the outro/intro and the preference.
  let crossfade: number;
  if (style === 'blend') {
    const ph = a.phrases?.length && a.downbeatMs != null && a.bpm ? phraseMixPoints(a.phrases, a.downbeatMs, a.bpm, a.cueOutMs) : null;
    const outroStart = Math.max(outFrom, ph?.fromOutro ? ph.mixOutMs : a.outroStartMs ?? outFrom);
    const outroLen = Math.max(0, a.cueOutMs - outroStart);
    const introPhrase = b.phrases?.[0];
    const introLen = introPhrase ? introPhrase.endMs - firstIn : b.introEndMs != null ? b.introEndMs - b.cueInMs : 0;
    // Per style, like the clients' local planner (automix.ts BLEND_BARS): Smooth long (16-32 bars, as the phrases
    // allow), Auto 8-16, Energetic 8 ("short blends and quick swaps"), Minimal 4 ("short, plain crossfades"). Energetic
    // used to reach 16 bars and Auto 32, as long as Smooth. Phones shorten them further (automix.ts phonePlan).
    let bars = snapBars(Math.max(outroLen, introLen) / barA);
    if (pref === 'minimal') bars = 4;
    else if (pref === 'energetic') bars = 8;
    else if (pref === 'smooth') bars = Math.max(bars, 16);
    else bars = Math.max(8, Math.min(bars, 16));
    crossfade = Math.min(Math.max(bars * barA, 6000), pref === 'smooth' ? 48000 : 36000);
    // Whole phrases (32 → 16 → 8 → 4 bars) that fit in A's last quarter, and in B's first quarter when they can.
    const inRoom = Math.max(0, firstQuarterEnd(b) - firstIn) / (tempoRatio || 1);
    const lens = [32, 16, 8, 4].map((n) => n * barA).filter((len) => len <= crossfade + 1);
    const fitsA = (len: number) => len <= room + 0.25 * barA;
    const fit = lens.find((len) => fitsA(len) && len <= inRoom + 0.25 * barA) ?? lens.find(fitsA);
    crossfade = fit != null ? Math.min(fit, Math.max(1000, room)) : Math.max(1000, Math.min(crossfade, room));
  } else {
    // A cut (keys clash and tempos too far apart) is short, except in Smooth, where it is a filter fade (or a plain
    // one without a beat) as long as Smooth's other fades: it used to be a 1.5 s "slow fade", the style's shortest.
    crossfade = style === 'fade' || pref === 'smooth' ? (pref === 'minimal' ? 3500 : pref === 'smooth' ? 8000 : 5000) : 1500;
    crossfade = Math.max(Math.min(1000, crossfade), Math.min(crossfade, room));
  }

  // The best moment in those windows: phrase lines, an outro into an intro, B's drop landing as A leaves (bestMixPoints).
  const best = bestMixPoints(a, b, crossfade, tempoRatio, a.outroStartMs != null ? [{ ms: a.outroStartMs, kind: 'loudness' }] : []);
  let mixOut = best.mixOutMs;
  const mixIn = best.mixInMs;
  let phraseAligned = best.phraseAligned;
  if (mixOut + crossfade > a.cueOutMs) crossfade = Math.max(1, a.cueOutMs - mixOut);
  let outPhrase = best.outPhrase;
  const inPhrase = best.inPhrase;

  const { fx, reason: baseReason } = chooseFx({
    style, preference: pref, energyDelta: (b.energy ?? 0.5) - (a.energy ?? 0.5), tempoGap: tempo?.d ?? null, maxStretch, keyMatch: effectiveKeyMatch, outPhrase, inPhrase,
    hasBeat, genres: [...(opts.genresA ?? []), ...(opts.genresB ?? [])],
  });
  const reason = pitchShiftSemitones ? `${baseReason} (key shifted ${pitchShiftSemitones > 0 ? '+' : ''}${pitchShiftSemitones} st)` : baseReason;

  // Echo-out: short (2 bars, timed on A's beat); the new track drops in on the bar.
  if (fx === 'echo') {
    crossfade = Math.max(2000, Math.min(6000, barA * 2));
    // Longer than planned: start whole bars earlier (still in A's last quarter), else trim it to A's end.
    if (mixOut + crossfade > a.cueOutMs) {
      const step = a.bpm && gridA != null ? barA : 1;
      const earlier = mixOut - Math.ceil((mixOut + crossfade - a.cueOutMs) / step - 1e-6) * step;
      if (earlier >= outFrom - 1) {
        mixOut = earlier;
        phraseAligned = false;
        outPhrase = phraseAt(a.phrases, mixOut + 1)?.type ?? null;
      } else crossfade = Math.max(1, a.cueOutMs - mixOut);
    }
  }

  // Echo shaping can move both the start and end. Re-check the actual overlap.
  if (b.cueOutMs > mixIn) crossfade = Math.min(crossfade, Math.max(1, Math.floor((b.cueOutMs - mixIn) / tempoRatio)));
  const swapAtMs = fx === 'bassSwap' ? Math.round(bassSwapPoint(b, mixIn, crossfade, tempoRatio, barA)) : undefined;
  return protectJoin<DjTransition>({
    mixOutMs: Math.round(Math.max(0, mixOut)), mixInMs: Math.round(Math.max(0, mixIn)), crossfadeMs: Math.round(crossfade), tempoRatio,
    ...(pitchShiftSemitones ? { pitchShiftSemitones } : {}), style, keyMatch: effectiveKeyMatch, bpmDelta,
    fx, ...(swapAtMs != null ? { swapAtMs } : {}), phraseAligned: phraseAligned && !!a.phrases?.length, outPhrase, inPhrase,
    beatMs: a.bpm ? Math.round(beatMs * 100) / 100 : null, reason,
  }, a, b);
}

/**
 * When to swap the basslines, in ms after the transition starts: a phrase boundary of the incoming track inside
 * the middle of the window (closest to its centre), else an 8/4/2/1-bar line counted from the mix-in point
 * (adapted from OpenDJ phraseSwapPoint).
 */
export function bassSwapPoint(b: TrackAnalysis, mixInMs: number, crossfadeMs: number, tempoRatio: number, barMs: number): number {
  const r = tempoRatio || 1;
  const lenIn = crossfadeMs * r; // incoming-track time covered by the transition
  const lo = mixInMs + 0.2 * lenIn, hi = mixInMs + 0.85 * lenIn, mid = mixInMs + 0.5 * lenIn;
  const pick = (c: number[]) => c.filter((x) => x >= lo && x <= hi).sort((x, y) => Math.abs(x - mid) - Math.abs(y - mid))[0];
  const fromPhrases = pick((b.phrases ?? []).map((p) => p.startMs));
  if (fromPhrases != null) return (fromPhrases - mixInMs) / r;
  const barIn = b.bpm ? 240000 / b.bpm : barMs * r;
  for (const bars of [8, 4, 2, 1]) {
    const step = bars * barIn;
    const c: number[] = [];
    for (let k = Math.ceil((lo - mixInMs) / step - 1e-6); mixInMs + k * step <= hi + 1e-6; k++) c.push(mixInMs + k * step);
    const p = pick(c);
    if (p != null) return (p - mixInMs) / r;
  }
  return crossfadeMs / 2;
}

const lc = (s: string) => s.toLowerCase();

/** The listener's own rule sets (their preset); admin-enforced restrictions are always applied by allowedTracks. */
const personalSets = (rules: EffectiveRules) => rules.sets.filter((r) => r !== rules.enforced);

type Taste = Map<string, { favorite: boolean; rating: number | null }>;
/** The person's likes and ratings (one query; only rows that carry either). */
function userTaste(userId: string): Taste {
  const out: Taste = new Map();
  for (const r of db.iterate<{ item_id: string; favorite: number | null; rating: number | null }>(
    'SELECT item_id, favorite, rating FROM user_data WHERE user_id = ? AND (favorite = 1 OR rating IS NOT NULL)', userId)) {
    out.set(r.item_id, { favorite: !!r.favorite, rating: r.rating ?? null });
  }
  return out;
}

/** A scoring candidate from the feature map, by `artistId`. */
function toCand(map: FeatureMap, t: TrackFeatures, taste: Taste, artistId = t.artistId): Cand {
  const ud = taste.get(t.id);
  const analysed = t.energy != null || t.bpm != null || t.camelot != null || t.hasTimbre;
  return {
    id: t.id, artistId, albumId: t.albumId, genres: t.genres.map((g) => map.genreName(g)), durationMs: t.durationMs,
    favorite: !!ud?.favorite, rating: ud?.rating ?? null, year: t.year, styles: t.styles, styleWeights: t.styleWeights, christmas: t.christmas,
    sound: map.sound(t.idx),
    f: analysed ? { bpm: t.bpm, camelot: t.camelot, energy: t.energy ?? 0.5, timbre: map.timbre(t.idx) } : null,
  };
}

/** Candidates for these ids (in order, deduplicated, at most `max`) that are in the map and allowed. */
function candsForIds(user: User, ids: Iterable<string>, allowed: Uint8Array, max = Infinity, taste?: Taste): Cand[] {
  const map = getFeatureMap();
  const picked = new Map<string, TrackFeatures>();
  for (const id of ids) {
    if (picked.size >= max) break;
    const t = map.byId(id);
    if (t && allowed[t.idx]) picked.set(id, t);
  }
  if (!picked.size) return [];
  const ud = taste ?? userTaste(user.id);
  return [...picked.values()].map((t) => toCand(map, t, ud));
}

/**
 * A requested energy band (percentiles 0–1 of the analysed tracks' energy) as raw energy bounds; null when no band was
 * asked for, or it covers everything. Percentiles, because raw energy depends on the library (mastering, genres).
 */
function energyBand(map: FeatureMap, min: unknown, max: unknown): { lo: number; hi: number } | null {
  const q = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);
  const a = q(min, 0);
  const b = q(max, 1);
  if (a <= 0 && b >= 1) return null;
  const all: number[] = [];
  for (let i = 0; i < map.size; i++) {
    const e = map.at(i).energy;
    if (e != null) all.push(e);
  }
  if (!all.length) return null;
  all.sort((x, y) => x - y);
  const at = (p: number) => all[Math.min(all.length - 1, Math.max(0, Math.round(p * (all.length - 1))))];
  return { lo: a <= 0 ? -Infinity : at(Math.min(a, b)), hi: b >= 1 ? Infinity : at(Math.max(a, b)) };
}

/**
 * Every track of the whole library the person may hear (access, rating cap, enforced restrictions and their play
 * rules) that matches the request's filters (library, genres, years, BPM, track length), with their features.
 */
function candidatesFor(user: User, request: DjMixRequest, rules: EffectiveRules): Cand[] {
  // With the Christmas occasion, genres that are all Christmas tags are dropped (the occasion asks for it and hands over; see buildMix).
  const req = withoutChristmasGenres(request);
  // A Christmas tag ("Xmas") among the genres, asked for or in a play rule, means Christmas music whatever the library
  // calls it: the list's other genres or any Christmas song. It still filters when nothing else is listed (only
  // Christmas songs, and nothing once they are used up). A play rule's genre list is matched here, on the feature map
  // like the request's genres, and taken out of the set given to allowedTracks, so the rule SQL (which treats a
  // Christmas tag the same way, for Play as mix and Your DJ) does not apply it a second time.
  const sets: DjRules[] = [];
  const ruleNames: string[][] = [];
  for (const r of personalSets(rules)) {
    if (!r.includeGenres?.some(isChristmasTag)) sets.push(r);
    else {
      const { includeGenres, ...rest } = r;
      sets.push(rest);
      ruleNames.push(includeGenres.filter((g) => !isChristmasTag(g)).map(lc));
    }
  }
  const allowed = allowedTracks(user, { rules: sets });
  const map = getFeatureMap(); // after allowedTracks, which may reload it
  const taste = userTaste(user.id);
  const genreIds = (names: string[]) => new Set(names.map((g) => map.genreId(g)).filter((g): g is number => g !== undefined));
  const xmas = (req.genres ?? []).some(isChristmasTag);
  const wantNames = (req.genres ?? []).filter((g) => !isChristmasTag(g)).map(lc);
  const want = genreIds(wantNames);
  const wantFamilies = new Set(req.families ?? []);
  // Big genres are OR-ed with genres: with only unknown genres and no family asked, nothing exists to play.
  if (wantNames.length && !want.size && !xmas && !wantFamilies.size) return []; // none of the asked genres exists
  const ruleWant = ruleNames.map(genreIds);
  const maxMs = req.maxTrackMinutes != null ? req.maxTrackMinutes * 60000 : null;
  const band = energyBand(map, req.energyMin, req.energyMax);
  const out: Cand[] = [];
  for (let i = 0; i < map.size; i++) {
    if (!allowed[i]) continue;
    const t = map.at(i);
    if (req.libraryId && t.libraryId !== req.libraryId) continue;
    if (wantFamilies.size || wantNames.length || xmas) {
      const ok = (xmas && t.christmas) || t.genres.some((g) => want.has(g)) || t.families.some((f) => wantFamilies.has(f));
      if (!ok) continue;
    }
    if (!t.christmas && ruleWant.some((w) => !t.genres.some((g) => w.has(g)))) continue;
    if (req.yearFrom != null && (t.year == null || t.year < req.yearFrom)) continue;
    if (req.yearTo != null && (t.year == null || t.year > req.yearTo)) continue;
    if (maxMs != null && t.durationMs && t.durationMs > maxMs) continue;
    if (band && (t.energy == null || t.energy < band.lo || t.energy > band.hi)) continue;
    if (req.bpmMin != null || req.bpmMax != null) {
      const b = t.bpm;
      if (!b) continue;
      // Half/double time counts as in range.
      if (![b, b * 2, b / 2].some((x) => (req.bpmMin == null || x >= req.bpmMin) && (req.bpmMax == null || x <= req.bpmMax))) continue;
    }
    out.push(toCand(map, t, taste, t.performer));
  }
  return out;
}

/**
 * The seed's tracks (null without a seed). Seed tracks outside the rules or filters are added to `byId` (so they shape
 * the anchor and can be continued from) but not to the candidates: of them only the start track plays. On a top-up
 * (the history's last track is known) a seed that has gone away is ignored instead of an error.
 */
function resolveSeed(user: User, req: DjMixRequest, cands: Cand[], byId: Map<string, Cand>): Cand[] | null {
  if (!req.seedItemId) return null;
  const history = req.history ?? [];
  try {
    return seedPool(user, req.seedItemId, cands, byId);
  } catch (e) {
    if (history.length && byId.has(history[history.length - 1])) return null;
    throw e;
  }
}

function seedPool(user: User, seedItemId: string, cands: Cand[], byId: Map<string, Cand>): Cand[] {
  const seed = db.get<{ id: string; type: string }>('SELECT id, type FROM items WHERE id = ?', seedItemId);
  if (!seed) throw notFound('Seed item not found');
  getItem(user, seed.id, false); // access check
  let match: (t: TrackFeatures) => boolean;
  if (seed.type === 'track') match = (t) => t.id === seed.id;
  else if (seed.type === 'album') match = (t) => t.albumId === seed.id;
  else if (seed.type === 'artist') match = (t) => t.artistId === seed.id;
  else if (seed.type === 'playlist' || seed.type === 'collection') {
    const ids = new Set(db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', seed.id).map((r) => r.item_id));
    match = (t) => ids.has(t.id);
  } else throw badRequest('Seed must be a track, album, artist or playlist');
  const inMap = getFeatureMap();
  let pool = cands.filter((c) => {
    const t = inMap.byId(c.id);
    return !!t && match(t);
  });
  if (!pool.length) {
    // The seed is outside the play rules or the request's filters ("start radio" from the song that is playing): it
    // still starts the radio, as chosen, within what the person may hear (access and enforced restrictions), and its
    // tracks still say what the radio sounds like; what follows keeps to the rules.
    const allowed = allowedTracks(user);
    const map = getFeatureMap();
    const ids: string[] = [];
    if (seed.type === 'track') ids.push(seed.id);
    else for (let i = 0; i < map.size && ids.length < 500; i++) if (allowed[i] && match(map.at(i))) ids.push(map.at(i).id);
    pool = candsForIds(user, ids, allowed).map((c) => ({ ...c, artistId: map.byId(c.id)?.performer ?? null }));
    for (const c of pool) if (!byId.has(c.id)) byId.set(c.id, c);
  }
  if (!pool.length) throw badRequest('No playable tracks for that seed');
  return pool;
}

/** Up to n items spread evenly over the list (in order). */
const spread = <T>(list: T[], n: number): T[] => (list.length <= n ? list : Array.from({ length: n }, (_, i) => list[Math.floor((i * list.length) / n)]));

/**
 * What a radio stays close to, the first that applies: the request's anchorIds (a top-up), the seed's tracks, the
 * radio's first ANCHOR_START songs in the history (older apps' top-ups), nothing (buildMix then anchors on the first
 * songs it picks).
 */
function resolveAnchor(user: User, req: DjMixRequest, seedTracks: Cand[] | null, history: string[], anchorOnHistory: boolean): string[] {
  const visible = (list: unknown[]) => {
    const allowed = allowedTracks(user);
    const map = getFeatureMap();
    return list.filter((id): id is string => {
      const t = typeof id === 'string' ? map.byId(id) : undefined;
      return !!t && !!allowed[t.idx];
    });
  };
  if (Array.isArray(req.anchorIds) && req.anchorIds.length) {
    const ids = visible(req.anchorIds.slice(0, ANCHOR_MAX));
    if (ids.length) return ids;
  }
  if (seedTracks?.length) return spread(seedTracks.map((c) => c.id), ANCHOR_MAX);
  return anchorOnHistory ? visible(history.slice(0, ANCHOR_START)) : [];
}

/** Christmas music was asked for: the occasion, or a Christmas tag among the genres (request or play rule). */
function christmasAsked(req: DjMixRequest, rules: EffectiveRules): boolean {
  return req.occasion === 'christmas' || !!req.genres?.some(isChristmasTag) || personalSets(rules).some((r) => !!r.includeGenres?.some(isChristmasTag));
}

function percentile(sorted: number[], q: number) {
  if (!sorted.length) return 0.5;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
}

/* ------------------------------ scoring ------------------------------ */

export interface ScoreCtx {
  map: FeatureMap;
  harmonic: boolean;
  options?: PlanOptions;
  full?: (c: Cand) => TrackAnalysis | null;
  /** Unit-length z-scored timbre vectors by track id (cosine similarity = dot product); empty below 5 tracks. */
  z: VecIndex;
  /** The same for the sound vectors (stage 2); empty below 5 tracks. */
  sound: VecIndex;
  skips: { tracks: Map<string, number>; artists: Map<string, number> };
  preferFavorites: boolean;
  /** Tie-break randomness (default Math.random); a seeded one makes the order reproducible. */
  random?: () => number;
  /** Library artist id -> similarity (0-1) to the request's seed artists (ListenBrainz similar artists). */
  artistAffinity?: Map<string, number>;
  /** What the listener's last play of a song takes off its score (heardPenalty); none when absent. */
  heard?: (id: string) => number;
  /** The artists of the last ARTIST_WINDOW songs, in order (null: nobody known), for the artist rotation; off when absent. */
  lastArtists?: (string | null)[];
  /** How far a song's style is from the seed's (ladder level); the artist rotation only orders songs on the same step. */
  step?: (c: Cand) => LadderLevel;
}

/** Unit-length z-scored vectors by track id (cosine similarity = dot product). */
interface VecIndex {
  get(id: string): Float64Array | undefined;
}
const EMPTY_INDEX: VecIndex = { get: () => undefined };

/**
 * z-score every vector `vec` gives against the candidates' statistics (one pass), so each comparison is a dot
 * product. A track's normalised vector is only built the first time it is asked for (most candidates are never scored).
 */
function zIndex(cands: Cand[], vec: (c: Cand) => ArrayLike<number> | null | undefined): VecIndex {
  let dims = 0;
  const raw = new Map<string, ArrayLike<number>>();
  for (const c of cands) {
    const v = vec(c);
    if (!v?.length) continue;
    if (!dims) dims = v.length;
    if (v.length === dims) raw.set(c.id, v);
  }
  if (raw.size < 5) return EMPTY_INDEX;
  const n = raw.size;
  const sum = new Float64Array(dims);
  const sq = new Float64Array(dims);
  for (const v of raw.values()) {
    for (let i = 0; i < dims; i++) {
      const x = v[i];
      sum[i] += x;
      sq[i] += x * x;
    }
  }
  const mean = new Float64Array(dims);
  const inv = new Float64Array(dims);
  for (let i = 0; i < dims; i++) {
    mean[i] = sum[i] / n;
    inv[i] = 1 / (Math.sqrt(Math.max(0, sq[i] / n - mean[i] * mean[i])) || 1);
  }
  const done = new Map<string, Float64Array | null>();
  return {
    get(id) {
      let out = done.get(id);
      if (out === undefined) {
        out = null;
        const v = raw.get(id);
        if (v) {
          const z = new Float64Array(dims);
          let len = 0;
          for (let i = 0; i < dims; i++) {
            const x = (v[i] - mean[i]) * inv[i];
            z[i] = x;
            len += x * x;
          }
          if (len > 0) {
            len = Math.sqrt(len);
            for (let i = 0; i < dims; i++) z[i] /= len;
            out = z;
          }
        }
        done.set(id, out);
      }
      return out ?? undefined;
    },
  };
}
const timbreOf = (c: Cand) => c.f?.timbre;
const soundOf = (c: Cand) => c.sound;
const dot = (a: Float64Array, b: Float64Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const keyMemo = new Map<string, ReturnType<typeof keyCompatibility>>();
const keyCompat = (a: string | null, b: string | null) => {
  const k = `${a}|${b}`;
  let v = keyMemo.get(k);
  if (!v) keyMemo.set(k, (v = keyCompatibility(a, b)));
  return v;
};

// Follow the requested arc without asking for a sudden jump across the library.
function stepTarget(prev: Cand | null, desired: number, curve?: DjEnergyCurve) {
  const energy = prev?.f?.energy;
  if (energy == null) return desired;
  const clamped = Math.max(energy - 0.15, Math.min(energy + 0.15, desired));
  // On rising legs, favour a natural +5% to +15% energy step instead of plateauing.
  if ((curve === 'build' || curve === 'peak' || curve === 'wave') && desired > energy + 0.01) {
    return Math.min(1, Math.max(clamped, Math.min(desired + 0.03, energy + 0.05)));
  }
  return clamped;
}

const energyFit = (energy: number, target: number) => Math.max(0, 1 - Math.abs(energy - target) * 3);

const SWING = SOUND_FEATURES.indexOf('swing');
const PULSE = SOUND_FEATURES.indexOf('pulse_clarity');
const bounded = (x: number) => Math.min(1, Math.max(0, x));

/** 0-100 musical compatibility. Taste, novelty and occasion are separate. */
export function compatibilityScore(key: number, rhythm: number, energy: number, timbre: number, genre: number, harmonic = true) {
  const sum = 25 * bounded(rhythm) + 20 * bounded(energy) + 15 * bounded(timbre) + 10 * bounded(genre);
  return harmonic ? sum + 30 * bounded(key) : sum * 100 / 70;
}

function mixability(ctx: ScoreCtx, prev: Cand | null, c: Cand, target: number): number | null {
  if (!prev?.f || !c.f) return null;
  const k = keyCompat(prev.f.camelot, c.f.camelot);
  let key = k === 'perfect' ? 1 : k === 'compatible' ? 0.95 : k === 'energy' ? 0.55 : k === 'unknown' ? 0.45 : 0;
  if (key < 0.8 && ctx.options?.allowKeyShift) {
    const shift = bestKeyShift(prev.f.camelot, c.f.camelot, 2);
    if (shift && shift.semitones !== 0) {
      const shiftedScore = Math.abs(shift.semitones) === 1 ? 0.8 : 0.65;
      if (shiftedScore > key) key = shiftedScore;
    }
  }
  const t = tempoDistance(prev.f.bpm, c.f.bpm);
  const gap = t ? tempoGap(t) : null;
  let rhythm = gap == null ? 0.35 : Math.exp(-Math.pow(gap / 0.045, 2));
  const x = prev.sound, y = c.sound;
  if (x && y && x[PULSE] > 0.2 && y[PULSE] > 0.2) rhythm *= 1 - 0.6 * Math.abs(x[SWING] - y[SWING]);
  const u = ctx.z.get(prev.id), v = ctx.z.get(c.id);
  let texture = 0.5;
  if (u && v) texture = bounded((1 + dot(u, v)) / 2);
  else if (prev.f.timbre && c.f.timbre && prev.f.timbre.length === c.f.timbre.length) {
    // The feature map stores unit vectors, also available in tiny pools; map [-1, 1] -> [0, 1].
    let rawDot = 0;
    for (let i = 0; i < c.f.timbre.length; i++) rawDot += prev.f.timbre[i] * c.f.timbre[i];
    texture = bounded((1 + rawDot) / 2);
  }
  const tagOverlap = (a: readonly (string | number)[], b: readonly (string | number)[]) => {
    if (!a.length || !b.length) return null;
    let shared = 0;
    for (const s of b) if (a.includes(s)) shared++;
    return shared / Math.min(a.length, b.length);
  };
  const tag = tagOverlap(prev.styles, c.styles) ?? tagOverlap(prev.genres, c.genres);
  const su = ctx.sound.get(prev.id), sv = ctx.sound.get(c.id);
  const emb = su && sv && su.length === sv.length ? bounded((1 + dot(su, sv)) / 2) : null;
  const genre = tag != null && emb != null ? 0.6 * tag + 0.4 * emb : tag ?? emb ?? 0.5;
  return compatibilityScore(key, rhythm, energyFit(c.f.energy, target), texture, genre, ctx.harmonic) / 100;
}

/** Only load the finalists' full analyses. Flag unavoidable short cuts (e.g. dual vocals)
 * and penalise competition in the exact windows the transition planner would use. */
function overlapEval(ctx: ScoreCtx, prev: Cand | null, c: Cand): { cost: number; hardCut: boolean } {
  if (!prev || !ctx.full) return { cost: 0, hardCut: false };
  const a = ctx.full(prev);
  if (!a?.mixProfile) return { cost: 0, hardCut: false };
  const b = ctx.full(c);
  if (!b?.mixProfile) return { cost: 0, hardCut: false };
  const tr = planTransition(a, prev.durationMs, b, { ...ctx.options, genresA: prev.genres, genresB: c.genres });
  const risk = overlap(a, b, tr.mixOutMs, tr.mixInMs, tr.crossfadeMs, tr.tempoRatio);
  if (tr.style === 'cut' && tr.crossfadeMs <= 400) {
    return { cost: 0.4, hardCut: ctx.options?.preference !== 'minimal' };
  }
  return { cost: risk ? 0.16 * risk.density + 0.12 * risk.groove : 0, hardCut: false };
}

function tasteScore(ctx: ScoreCtx, c: Cand): number {
  let s = -(Math.min(0.5, 0.25 * (ctx.skips.tracks.get(c.id) ?? 0)) + Math.min(0.2, 0.04 * (c.artistId ? ctx.skips.artists.get(c.artistId) ?? 0 : 0)));
  if (ctx.preferFavorites) s += (c.favorite ? 0.06 : 0) + ((c.rating ?? 0) / 10) * 0.04;
  if (ctx.heard) s -= ctx.heard(c.id);
  return s;
}

/**
 * How much `c` sounds like a profile: the cosine of the sound vectors when both have one, else of the timbres (1 = the
 * same, 0 = unrelated, below 0 = different); null when there is nothing to compare.
 */
function soundCosine(ctx: ScoreCtx, p: StyleProfile, c: Cand): number | null {
  const sv = ctx.sound.get(c.id);
  if (p.sound && sv && p.sound.length === sv.length) return dot(p.sound, sv);
  const z = ctx.z.get(c.id);
  return p.z && z && p.z.length === z.length ? dot(p.z, z) : null;
}

/**
 * soundCosine for every one of `songs`, with a guess for those not analysed yet: the average of its artist's analysed
 * songs, else of its styles', else 0, which is behind the songs that sound like the profile and before those that sound
 * different.
 */
function soundLikeness(ctx: ScoreCtx, p: StyleProfile, songs: Cand[]): (c: Cand) => number {
  const sums = new Map<string | number, { sum: number; n: number }>(); // by artist (a string) and by style (a number)
  for (const c of songs) {
    const cosine = soundCosine(ctx, p, c);
    if (cosine == null) continue;
    for (const key of c.artistId ? [c.artistId, ...c.styles] : c.styles) {
      const known = sums.get(key);
      if (known) {
        known.sum += cosine;
        known.n++;
      } else sums.set(key, { sum: cosine, n: 1 });
    }
  }
  const average = (keys: readonly (string | number)[]): number | null => {
    let sum = 0, n = 0;
    for (const key of keys) {
      const known = sums.get(key);
      if (known) {
        sum += known.sum;
        n += known.n;
      }
    }
    return n ? sum / n : null;
  };
  return (c) => soundCosine(ctx, p, c) ?? (c.artistId ? average([c.artistId]) : null) ?? average(c.styles) ?? 0;
}

/**
 * How close `c` is to a profile by style, sound and artist (the part of similarityScore that is the same all through a
 * radio). `sound`: how much it sounds like the profile, 1 = the same.
 */
function closeness(ctx: ScoreCtx, p: StyleProfile, c: Cand, sound: number): number {
  let s = 0.45 * styleSimilarity(ctx.map, p, c);
  s += 0.25 * sound;
  if (c.artistId && p.artistIds.has(c.artistId)) s += 0.1;
  else if (c.artistId) s += 0.08 * (ctx.artistAffinity?.get(c.artistId) ?? 0);
  return s;
}

/**
 * How close `c` is to the profile a radio follows: style, sound, artist, era and taste, less for the same album as
 * `prev`. Higher is better (about 0–0.9).
 */
export function similarityScore(ctx: ScoreCtx, p: StyleProfile, c: Cand, prev: Cand | null): number {
  const sound = soundCosine(ctx, p, c);
  let s = closeness(ctx, p, c, sound == null ? 0.5 : Math.max(0, sound)); // neutral when it cannot be compared
  s += 0.05 * (prev?.year != null && c.year != null ? 1 - Math.min(1, Math.abs(prev.year - c.year) / 30) : 0.5);
  s += tasteScore(ctx, c);
  if (prev && c.albumId && c.albumId === prev.albumId) s -= 0.1;
  return s;
}

/** How well `c` flows on from `prev` for a radio (energy target and tempo, loosely); 0.5 for an unanalysed side. */
function flowScore(prev: Cand | null, c: Cand, target: number): number {
  const t = prev?.f && c.f ? tempoDistance(prev.f.bpm, c.f.bpm) : null;
  return 0.5 * (c.f ? energyFit(c.f.energy, target) : 0.5) + 0.5 * (t ? Math.exp(-Math.pow(t.d / 0.12, 2)) : 0.5);
}

/** Above this many candidates each step scores a random sample instead of everything. */
const SAMPLE_OVER = 4000;

const PREFS: DjTransitionPreference[] = ['auto', 'smooth', 'energetic', 'minimal'];
/** Planner options from a request (preference and the clamped tempo-stretch limit). */
export function transitionOptions(transitions: unknown, maxStretchPct: unknown): Pick<PlanOptions, 'preference' | 'maxStretch'> {
  const pct = typeof maxStretchPct === 'number' ? maxStretchPct : typeof maxStretchPct === 'string' && maxStretchPct.trim() ? Number(maxStretchPct) : NaN;
  return {
    preference: PREFS.includes(transitions as DjTransitionPreference) ? (transitions as DjTransitionPreference) : 'auto',
    maxStretch: Number.isFinite(pct) && pct > 0 ? Math.max(1, Math.min(16, pct)) / 100 : 0.06,
  };
}

/**
 * Length of a mix as played: each track runs from its mix-in point until the next track starts at its mix-out
 * point (the tail after that is faded or skipped); the last track plays to its end.
 */
class MixClock {
  private committed = 0;
  private lastIn = 0;
  private lastDur = 0;
  private any = false;
  /** Add a track; `t` is the transition into it (null: a plain gap-less follow-on). The first track starts at `firstInMs`. */
  add(durationMs: number, t: DjTransition | null, firstInMs = 0) {
    if (!this.any) this.lastIn = firstInMs;
    else if (t) {
      this.committed += Math.max(0, t.mixOutMs - this.lastIn);
      this.lastIn = t.mixInMs;
    } else {
      this.committed += Math.max(0, this.lastDur - this.lastIn);
      this.lastIn = 0;
    }
    this.lastDur = durationMs;
    this.any = true;
  }
  get totalMs() {
    return this.any ? this.committed + Math.max(0, this.lastDur - this.lastIn) : 0;
  }
}

/**
 * Ladder level of a candidate against p (memoised per style: a track is as close as its closest style); a track
 * without styles by one of p's artists or a similar artist (`affinity`) is on the related level.
 */
function ladderOf(map: FeatureMap, p: StyleProfile, affinity?: Map<string, number>): (c: Cand) => LadderLevel {
  const memo = new Map<number, LadderLevel>();
  return (c) => {
    if (!c.styles.length) return ladderLevel(map, p, c, c.artistId ? (p.artistIds.has(c.artistId) ? 1 : affinity?.get(c.artistId)) : undefined);
    if (!p.styles.size) return 3;
    let best: LadderLevel = 3;
    for (const s of c.styles) {
      let l = memo.get(s);
      if (l === undefined) memo.set(s, (l = ladderLevel(map, p, { styles: [s] })));
      if (l < best) best = l;
    }
    return best;
  };
}

/**
 * The artist rotation (ARTIST_WINDOW): what a song loses for the songs its artist had among the last ones. `songs` are
 * those to choose from, `blocked` the artists the gap keeps out.
 * Songs by nobody known would never lose anything, and come up far more often than their share. They lose what the
 * songs they compete with lose on average, and ARTIST_REPEAT more (or less) for each song they are above (or below) their
 * even share of `songs`. That can be less than nothing: a song that is due comes before artists not heard lately.
 */
function artistTurns(last: (string | null)[], songs: Cand[], blocked: Set<string | null>): (artistId: string | null) => number {
  const plays = new Map<string, number>();
  for (const a of last) if (a) plays.set(a, (plays.get(a) ?? 0) + 1);
  const loss = (artistId: string) => ARTIST_REPEAT * Math.min(ARTIST_REPEAT_MAX, plays.get(artistId) ?? 0);
  let nobody = 0, free = 0, lost = 0;
  for (const { artistId } of songs) {
    if (!artistId) nobody++;
    else if (!blocked.has(artistId)) {
      free++;
      lost += loss(artistId);
    }
  }
  let nobodyLoss = 0;
  if (nobody) {
    let ahead = 0; // songs above the share, counted song by song
    for (const a of last) ahead = Math.min(NOBODY_AHEAD, Math.max(-NOBODY_BEHIND, ahead + (a ? 0 : 1) - nobody / songs.length));
    nobodyLoss = (free ? lost / free : 0) + ARTIST_REPEAT * ahead;
  }
  return (artistId) => (artistId ? loss(artistId) : nobodyLoss);
}

/**
 * The next track among `near` (unused, already narrowed to the closest styles), scored by similarity with a loose
 * energy/tempo flow, or in mix mode by beat-match among the MIX_TOP_K most similar (clean joins first). Artists played
 * in the last `artistGap` tracks only when nothing else is left; large lists are sampled. With `carolsHeard` (Christmas
 * first and every carol left was heard this week) a carol's heard penalty is given back, so the carols still come first;
 * so is the most an artist can lose for having been heard, always.
 * `choose`: 'sample' (Radio, buildMix) draws by sampleTop from the best few, so the same seed varies; 'greedy'
 * (/dj/order, orderTracks) takes the best score after a small random tie-break, as Play as mix always has.
 * Radio's artists take turns (`artistTurns`) only among songs on the same step: a draw without it says which step the next
 * song is on, a second one with it picks the song.
 */
function pickSimilar(ctx: ScoreCtx, p: StyleProfile, near: Cand[], blocked: Set<string | null>, prev: Cand | null, target: number,
  mode: 'radio' | 'mix', christmasFirst: boolean, carolsHeard = false, choose: 'sample' | 'greedy' = 'sample'): Cand | null {
  const random = ctx.random ?? Math.random;
  const sample = near.length > SAMPLE_OVER ? Array.from({ length: SAMPLE_OVER }, () => near[Math.floor(random() * near.length)]) : near;
  const free = sample.filter((c) => !c.artistId || !blocked.has(c.artistId));
  const group = free.length ? free : sample;
  if (!group.length) return null;
  const carolBonus = 0.5 + (ctx.lastArtists ? ARTIST_REPEAT * ARTIST_REPEAT_MAX : 0);
  const bonus = (c: Cand) => (christmasFirst && c.christmas ? carolBonus + (carolsHeard ? ctx.heard?.(c.id) ?? 0 : 0) : 0);
  const pick = (scored: { x: Cand; s: number }[], k: number, temperature: number): Cand | null => {
    if (choose === 'sample') return sampleTop(scored, k, temperature, random);
    let best: Cand | null = null;
    let bestScore = -Infinity;
    for (const { x, s } of scored) {
      const score = s + random() * 0.04; // tie-break, so an order from the same source varies
      if (score > bestScore) {
        bestScore = score;
        best = x;
      }
    }
    return best;
  };
  const similar = group.map((c) => ({ c, s: similarityScore(ctx, p, c, prev) }));
  /** One song from `list`; `turn` is added to each score. */
  const draw = (list: typeof similar, turn: (c: Cand) => number): Cand | null => {
    if (mode !== 'mix') {
      return pick(list.map(({ c, s }) => ({ x: c, s: s + bonus(c) + 0.2 * flowScore(prev, c, target) + turn(c) })),
        RADIO_TOP_K, RADIO_TEMPERATURE);
    }
    // The most similar tracks, kept to the closest tempo after the previous track (looking a little deeper into the
    // similarity ranking for them), so a set never jumps in tempo.
    const ranked = list.map(({ c, s }) => ({ c, s, turn: turn(c) }))
      .sort((x, y) => y.s + bonus(y.c) + y.turn - (x.s + bonus(x.c) + x.turn));
    const top = closestTempo(ranked.slice(0, MIX_TOP_K * 4), prev?.f?.bpm, (x) => x.c.f?.bpm).slice(0, MIX_TOP_K);
    const m = top.map((x) => mixability(ctx, prev, x.c, target));
    // An unanalysed track is assumed to mix like the typical analysed one of the group: no free pass, no penalty.
    const known = m.filter((v): v is number => v != null).sort((x, y) => x - y);
    const typical = known.length ? (known.length % 2 ? known[known.length >> 1] : (known[known.length / 2 - 1] + known[known.length / 2]) / 2) : 0.15;
    // Similarity counts at a tenth here, but the heard penalty inside it counts in full (the other nine tenths), so a
    // song heard lately loses as much as in radio mode and a heard carol's give-back (bonus) cancels it exactly.
    const finalists = top.map((x, i) => ({ c: x.c, score: (m[i] ?? typical) + 0.1 * x.s - 0.9 * (ctx.heard?.(x.c.id) ?? 0) + bonus(x.c) + x.turn }))
      .sort((a, b) => b.score - a.score).slice(0, 16);
    const evals = finalists.map((x) => ({ ...x, ev: overlapEval(ctx, prev, x.c) }));
    const clean = evals.filter((x) => !x.ev.hardCut);
    return pick((clean.length ? clean : evals).map((x) => ({ x: x.c, s: x.score - x.ev.cost })), MIX_TOP_K_SAMPLE, MIX_TEMPERATURE);
  };
  if (choose !== 'sample') return draw(similar, () => 0);
  // Songs that score the same are taken in any order.
  const { step, lastArtists } = ctx;
  if (!step || !lastArtists) return draw(similar, () => random() * TIE_BREAK);
  let list = similar;
  if (group.some((c) => step(c) !== step(group[0]))) {
    const next = draw(similar, () => 0);
    if (next) list = similar.filter(({ c }) => step(c) === step(next));
  }
  // Artists heard often lately come later. While carols come first, they take turns among themselves.
  const onStep = sample.filter((c) => step(c) === step(list[0].c));
  const carols = christmasFirst ? onStep.filter((c) => c.christmas) : [];
  const loss = artistTurns(lastArtists, carols.length ? carols : onStep, free.length ? blocked : new Set());
  return draw(list, (c) => random() * TIE_BREAK - loss(c.artistId));
}

export interface MixOptions {
  /** Randomness for every choice buildMix makes (default Math.random); a seeded one makes a radio reproducible. */
  random?: () => number;
  /** The time the listener's recent plays are measured from (ms, default Date.now()). */
  now?: number;
  /**
   * Whether the first songs of `history` may anchor the radio when no anchorIds or seed do (default true: older apps'
   * top-ups). False when the history belongs to something else, e.g. an earlier request in a DJ session.
   */
  anchorOnHistory?: boolean;
  /**
   * Radio's variety (default true): songs heard this week kept out, older plays counted against a song, and each pick
   * drawn among the best few. False ("More like this") lists the closest matches: no play history, the best pick
   * each time (the greedy path /dj/order uses).
   */
  variety?: boolean;
}

/**
 * Build an ordered DJ mix (or the next `count` tracks of a continuous mix): radio and Endless. Similarity first: each
 * next track comes from the closest styles to the anchor (blended with the last few tracks played) that hold enough
 * tracks, then by style, sound, artist and era; mix mode then beat-matches among the most similar.
 * Christmas music only when asked for or when the anchor is Christmas music. Songs the listener played in the last
 * HEARD_EXCLUDE_DAYS days stay out while enough else fits (then least recently played first); older plays count
 * against a song.
 */
export function buildMix(user: User, request: DjMixRequest, rules: EffectiveRules = effectiveRules(user, request), opts: MixOptions = {}): DjMix {
  const random = opts.random ?? Math.random;
  const now = opts.now ?? Date.now();
  // "Christmas music" in a library with a genre called Christmas (or Holiday) comes as that genre plus the occasion; the
  // genre alone would be a hard filter (carols only), so the occasion's hand-over to other music once they run out
  // would never come. The occasion already says Christmas: drop such a list. With another genre listed it stays
  // ("Christmas, Rock" is Rock or any Christmas song, so the carols still come first).
  const req = withoutChristmasGenres(request);
  const curve: DjEnergyCurve = CURVES.includes(req.curve as DjEnergyCurve) ? (req.curve as DjEnergyCurve) : 'steady';
  const artistGap = Math.max(0, Math.min(20, req.artistGap ?? 3));
  const mode = req.mode === 'mix' ? 'mix' : 'radio';
  const cands = candidatesFor(user, req, rules);
  if (!cands.length) throw badRequest('No music matches those filters');
  const byId = new Map(cands.map((c) => [c.id, c]));
  const seedTracks = resolveSeed(user, req, cands, byId);
  const history = (req.history ?? []).filter((id) => byId.has(id) || db.get('SELECT 1 FROM items WHERE id = ?', id));
  const occasion = christmasAsked(req, rules);
  const anchor = resolveAnchor(user, req, seedTracks, history, opts.anchorOnHistory !== false);
  const map = getFeatureMap(); // after allowedTracks (in resolveAnchor), which may reload it
  const energies = cands.filter((c) => c.f).map((c) => c.f!.energy).sort((x, y) => x - y);
  const indexed = [...byId.values()]; // candidates and seed tracks outside the rules (for the anchor's sound)
  const z = zIndex(indexed, timbreOf);
  const sound = zIndex(indexed, soundOf);
  const zOf = (id: string) => z.get(id);
  const soundZ = (id: string) => sound.get(id);
  // By performer. Several songs filed under a placeholder have no artist in common, so they name none: a radio from the
  // page of Various Artists would otherwise prefer nearly every compilation as "the same artist".
  const profile = (ids: string[]): StyleProfile => ({
    ...profileOf(map, ids, zOf, soundZ),
    artistIds: new Set(ids.flatMap((id) => {
      const t = map.byId(id);
      return t?.performer && (ids.length === 1 || t.performer === t.artistId) ? t.performer : [];
    })),
  });
  let anchorP = anchor.length ? profile(anchor) : null;
  // Nothing to stay close to (a new genre or occasion radio): the radio's own first songs become its anchor.
  const selfAnchored = !anchor.length;

  // Christmas music only when asked for (or the anchor is Christmas music); otherwise just a seed song itself. Asked
  // for with enough Christmas songs available: only those until they run out; with fewer, they come first. When the
  // filters leave nothing but Christmas songs, they play (Christmas first) rather than nothing.
  let allowChristmas = occasion || (anchorP?.christmas ?? 0) >= 0.5;
  let playable = allowChristmas ? cands : cands.filter((c) => !c.christmas || c.id === req.seedItemId);
  if (!playable.length) {
    allowChristmas = true;
    playable = cands;
  }
  const christmasOnly = allowChristmas && playable.filter((c) => c.christmas).length >= CHRISTMAS_MIN;
  const ctx: ScoreCtx = {
    map, harmonic: req.harmonic !== false, z, sound,
    // Listener feedback: recently skipped tracks and artists are played less.
    skips: skipStats(user.id), preferFavorites: req.preferFavorites !== false,
    // Songs by artists similar to the anchor's (ListenBrainz) come a little closer.
    artistAffinity: artistAffinity(anchorP?.artistIds ?? new Set()),
    random,
  };
  const analyzedShare = cands.length ? energies.length / cands.length : 0;
  // The listener's plays (one query): songs heard this week stay out while enough else fits, older plays count against a song.
  const variety = opts.variety !== false;
  const heard = variety ? recentlyHeard(user.id, now) : new Map<string, number>();
  if (variety) ctx.heard = (id) => heardPenalty(heard.get(id), now);
  const heardThisWeek = (c: Cand) => isRecent(heard.get(c.id), now);
  const leastRecentFirst = (list: Cand[]) => list.slice().sort((x, y) => (heard.get(x.id) ?? 0) - (heard.get(y.id) ?? 0));
  const minLevel = ladderMin(cands.length);

  const used = new Set(history);
  // Where each song last sits in the history (0 = played longest ago), for when the whole pool was played.
  const historyAt = new Map<string, number>();
  history.forEach((id, i) => historyAt.set(id, i));
  const picked = new Set<string>();
  const recentArtists: (string | null)[] = (artistGap ? history.slice(-Math.max(artistGap, ARTIST_WINDOW)) : []).map((id) => map.byId(id)?.performer ?? null);
  const played = [...history];
  let prev: Cand | null = history.length ? byId.get(history[history.length - 1]) ?? null : null;
  let start: Cand | null = null;
  if (!prev) {
    // A new radio starts with the seed (its favourite / best-rated track), else a favourite or anything that may play
    // (a Christmas song when Christmas music was asked for and there is one).
    const fromSeed = seedTracks?.filter((c) => allowChristmas || !c.christmas || c.id === req.seedItemId);
    const byTaste = (list: Cand[]) => list.slice().sort((x, y) => Number(y.favorite) - Number(x.favorite) || (y.rating ?? 0) - (x.rating ?? 0));
    // The seed song itself, even when heard this week; else the seed's best-liked track not heard this week, else its
    // least recently played.
    const unheard = fromSeed?.filter((c) => !heardThisWeek(c));
    if (fromSeed?.length) start = fromSeed.find((c) => c.id === req.seedItemId) ?? (unheard?.length ? byTaste(unheard)[0] : leastRecentFirst(fromSeed)[0]);
    else if (!seedTracks) {
      const xmas = allowChristmas ? playable.filter((c) => c.christmas) : [];
      const open = xmas.length ? xmas : playable;
      // A song not heard this week when there is one, else one of the least recently played.
      const fresh = open.filter((c) => !heardThisWeek(c));
      const pool = fresh.length ? fresh : leastRecentFirst(open).slice(0, minLevel);
      const liked = pool.filter((c) => c.favorite || (c.rating ?? 0) >= 8);
      const from = req.preferFavorites !== false && liked.length ? liked : pool;
      start = from[Math.floor(random() * from.length)] ?? null;
    }
  }
  const seedEnergy = (start ?? prev)?.f?.energy;
  // A top-up sends back the energy its radio started at, so a steady radio keeps its level.
  const seedPct = typeof req.energyPct === 'number' && Number.isFinite(req.energyPct) && req.energyPct >= 0 && req.energyPct <= 1 ? req.energyPct
    : seedEnergy != null && energies.length ? Math.max(0, energies.findIndex((e) => e >= seedEnergy)) / energies.length : 0.55;

  const options: PlanOptions = { ...transitionOptions(req.transitions, req.maxStretchPct), allowKeyShift: !!req.allowKeyShift };
  const planOpts = (x: Cand, y: Cand): PlanOptions => ({ ...options, genresA: x.genres, genresB: y.genres });
  const full = analysisLoader();
  ctx.full = full;
  ctx.options = options;
  const targetMs = (req.durationMin ?? 60) * 60000;
  const maxCount = req.count != null ? Math.max(1, Math.min(100, req.count)) : 200;
  const out: Cand[] = [];
  // The mix's length as played (mix-in to mix-out of each track), so "1 hour" means an hour of mix.
  const clock = new MixClock();
  const add = (c: Cand) => {
    clock.add(c.durationMs, out.length ? planTransition(full(out[out.length - 1]), out[out.length - 1].durationMs, full(c), planOpts(out[out.length - 1], c)) : null);
    out.push(c);
    used.add(c.id);
    picked.add(c.id);
    played.push(c.id);
    recentArtists.push(c.artistId);
    prev = c;
  };
  if (start && !used.has(start.id)) add(start);
  // Continuous mode keeps the curve moving with the history length (≈ 30-track arc).
  const position = () => (req.count != null ? ((history.length + out.length) % 30) / 30 : Math.min(1, clock.totalMs / targetMs));
  const enoughArtists = ARTIST_ROUNDS * (artistGap + 1);
  let bySound: { ref: StyleProfile; songs: Cand[] } | null = null;
  /**
   * Every song that may play, the closest to `ref` by sound and artist first (sorted once for a radio's anchor); equal
   * ones in any order. Here a song that was not analysed is guessed (soundLikeness): the neutral value it gets in
   * similarityScore is more than most real matches have, so a radio would go round the songs nobody has analysed.
   */
  const closestTo = (ref: StyleProfile): Cand[] => {
    if (bySound?.ref !== ref) {
      const likeness = soundLikeness(ctx, ref, playable);
      const scored = playable.map((c) => ({ c, s: closeness(ctx, ref, c, likeness(c)) + random() * TIE_BREAK }));
      bySound = { ref, songs: scored.sort((x, y) => y.s - x.s).map((x) => x.c) };
    }
    return bySound.songs;
  };
  /** The songs of `left` that sound closest to `ref` (SOUND_POOL), and those passed over because they were heard this week. */
  const soundPool = (left: Cand[], ref: StyleProfile): { fresh: Cand[]; heardLately: Cand[] } => {
    const open = new Set(left);
    const fresh: Cand[] = [], heardLately: Cand[] = [];
    const beyondShare: { c: Cand; nth: number }[] = []; // nth: how many closer songs its artist has
    const songsBy = new Map<string | null, number>();
    const [enough, most] = SOUND_POOL.map((x) => x * minLevel);
    const share = Math.ceil(most / enoughArtists);
    const depth = Math.max(most, SOUND_DEPTH * playable.length);
    const reach = Math.max(most, SOUND_SHARE * playable.length);
    for (const c of closestTo(ref)) {
      if (!open.has(c)) continue;
      if (fresh.length >= most || (fresh.length >= enough && songsBy.size >= enoughArtists)
        || fresh.length + beyondShare.length >= depth || fresh.length + heardLately.length >= reach) break;
      if (heardThisWeek(c)) {
        heardLately.push(c);
        continue;
      }
      const nth = songsBy.get(c.artistId) ?? 0;
      songsBy.set(c.artistId, nth + 1);
      if (c.artistId && nth >= share) beyondShare.push({ c, nth });
      else fresh.push(c);
    }
    // So few artists have this sound that their shares are not enough to choose from (a mix needs a fitting tempo): more
    // songs of all of them alike.
    if (fresh.length < enough) {
      beyondShare.sort((x, y) => x.nth - y.nth);
      for (const x of beyondShare.slice(0, most - fresh.length)) fresh.push(x.c);
    }
    return { fresh, heardLately };
  };
  /** `fresh`, topped up to minLevel with the songs heard this week, least recently played first. */
  const toppedUp = (fresh: Cand[], heardLately: Cand[]): Cand[] =>
    fresh.length < minLevel ? fresh.concat(leastRecentFirst(heardLately).slice(0, minLevel - fresh.length)) : fresh;
  /**
   * The songs of `left` at the closest ladder level that holds enough of them, keeping out songs heard this week: the
   * fresh songs when they reach the same level, else the fresh songs at that level topped up to minLevel with its
   * songs heard this week, least recently played first. Without style tags the ladder knows only artists: a level they
   * alone fill is passed over unless they are enough artists (ARTIST_ROUNDS).
   * When `ref`, what the radio stays close to, has no style but its sound is known, the sound decides and not the ladder
   * (soundPool): there the ladder would follow the style of the last songs, and after one song of another style the
   * radio stayed with that one.
   * One pass (this runs for every pick over the whole library): narrowByLadder's choice of level, made from counts
   * per level for all songs and for the fresh ones. Fresh songs are a subset of all of them, so their level is never
   * closer than the level of all. "Fresh reaches the same level" is their level being that level or a closer one, not
   * the two being equal: the level can have been raised from 2 to 3 above.
   */
  const nearAndFresh = (left: Cand[], ladder: (c: Cand) => LadderLevel, ref: StyleProfile): Cand[] => {
    if (variety && !ref.styles.size && (ref.sound || ref.z)) {
      const { fresh, heardLately } = soundPool(left, ref);
      return toppedUp(fresh, heardLately);
    }
    const levels = new Uint8Array(left.length);
    const isFresh = new Uint8Array(left.length);
    const allAt = [0, 0, 0, 0], freshAtLevel = [0, 0, 0, 0];
    for (let i = 0; i < left.length; i++) {
      const l = (levels[i] = ladder(left[i]));
      allAt[l]++;
      if (!heardThisWeek(left[i])) {
        isFresh[i] = 1;
        freshAtLevel[l]++;
      }
    }
    // The closest level whose songs (cumulative) reach minLevel, else 3 (everything), as narrowByLadder chooses.
    const levelFor = (counts: number[]): LadderLevel => {
      let n = 0;
      for (const L of [0, 1, 2] as const) if ((n += counts[L]) >= minLevel) return L;
      return 3;
    };
    let level = levelFor(allAt);
    if (variety && level === 2) {
      let withStyle = 0;
      const artists = new Set<string | null>();
      for (let i = 0; i < left.length; i++) {
        if (levels[i] > 2) continue;
        if (left[i].styles.length) withStyle++;
        if (isFresh[i]) artists.add(left[i].artistId);
      }
      // Songs left in the seed's own style, or enough of the style the radio has moved to, are a better reason than an artist.
      const style = ref.styles.size ? withStyle > 0 : withStyle >= minLevel;
      if (!style && artists.size < enoughArtists) level = 3;
    }
    const freshAt: Cand[] = [], heardAt: Cand[] = [];
    for (let i = 0; i < left.length; i++) if (levels[i] <= level) (isFresh[i] ? freshAt : heardAt).push(left[i]);
    return freshAt.length && levelFor(freshAtLevel) <= level ? freshAt : toppedUp(freshAt, heardAt);
  };

  while (out.length < maxCount && (req.count != null || clock.totalMs < targetMs)) {
    const desired = percentile(energies, curveTarget(curve, position(), seedPct));
    const target = stepTarget(prev, desired, curve);
    let left = playable.filter((c) => !used.has(c.id));
    // Every song was played in this session (clients send up to 2,000): the ones played longest ago come back, the
    // oldest minLevel at a time, never one already in this answer or the seed. The last few played (artistGap, at
    // least 1, at most all but one) stay out, so even a small pool never plays the song just played again.
    if (!left.length) {
      const pool = playable.filter((c) => historyAt.has(c.id) && c.id !== req.seedItemId);
      const inPool = new Set(pool.map((c) => c.id));
      const keepOut = Math.min(Math.max(artistGap, 1), pool.length - 1);
      const justPlayed = new Set<string>();
      for (let i = played.length - 1; i >= 0 && justPlayed.size < keepOut; i--) if (inPool.has(played[i])) justPlayed.add(played[i]);
      left = pool.filter((c) => !picked.has(c.id) && !justPlayed.has(c.id))
        .sort((x, y) => historyAt.get(x.id)! - historyAt.get(y.id)!).slice(0, minLevel);
    }
    if (christmasOnly) {
      const xmas = left.filter((c) => c.christmas);
      if (xmas.length) left = xmas;
    }
    const blocked = new Set(artistGap ? recentArtists.slice(-artistGap).filter(Boolean) : []);
    if (selfAnchored && !anchorP && out.length >= ANCHOR_START) anchorP = profile(out.slice(0, ANCHOR_START).map((c) => c.id));
    // Follow the anchor, blended with the last three tracks so the radio can move a little.
    const recent = profile(played.slice(-3));
    const p = anchorP ? blendProfiles(anchorP, recent, ANCHOR_WEIGHT) : recent;
    if (variety && artistGap) {
      ctx.lastArtists = recentArtists.slice(-ARTIST_WINDOW);
      // From the anchor alone, not from p: after one song of another style, that style would be as close as the seed's.
      // A song without a style is on the last step whoever sings it: ladderOf puts the seed's artist closer, and an
      // untagged radio would go round that artist again.
      const level = ladderOf(map, anchorP ?? p);
      ctx.step = (c) => (c.styles.length ? level(c) : 3);
    }
    let near = nearAndFresh(left, ladderOf(map, p, ctx.artistAffinity), anchorP ?? p);
    // Christmas music first, whatever its style (those not heard this week when there are any).
    const carolsHeard = allowChristmas && !left.some((c) => c.christmas && !heardThisWeek(c));
    if (allowChristmas) {
      const inNear = new Set(near);
      const xmas = left.filter((c) => c.christmas && !inNear.has(c));
      const carols = carolsHeard ? xmas : xmas.filter((c) => !heardThisWeek(c));
      if (carols.length) near = near.concat(carols);
    }
    if (mode === 'mix') near = tempoPool(near, prev, options.maxStretch, req.count != null ? 'closest' : 'end');
    const best = pickSimilar(ctx, p, near, blocked, prev, target, mode, allowChristmas, carolsHeard, variety ? 'sample' : 'greedy');
    if (!best) break;
    add(best);
  }

  // Materialise items and transitions.
  const tracks: DjMixTrack[] = [];
  let before: Cand | null = history.length ? byId.get(history[history.length - 1]) ?? null : null;
  const asPlayed = new MixClock();
  for (const c of out) {
    let item;
    try {
      item = getItem(user, c.id, false);
    } catch {
      continue;
    }
    const transition = before ? planTransition(full(before), before.durationMs, full(c), planOpts(before, c)) : null;
    tracks.push({ item, analysis: full(c), transition });
    // Continuing from the history: count from the first new track's mix-in.
    asPlayed.add(c.durationMs, transition, transition?.mixInMs ?? 0);
    before = c;
  }
  const anchorIds = selfAnchored ? out.slice(0, ANCHOR_START).map((c) => c.id) : anchor;
  return {
    tracks, durationMs: Math.max(0, asPlayed.totalMs), curve, analyzedShare: Math.round(analyzedShare * 100) / 100, anchorIds,
    energyPct: Math.round(seedPct * 1000) / 1000,
  };
}

/**
 * "More like this" (and Subsonic getSimilarSongs): the radio picker's closest songs for a track, album or artist seed,
 * without the seed itself (the track, or the album's / artist's own songs). No Radio variety: songs heard lately are
 * listed too, and the list is the same between views. Throws what buildMix throws (not found, no playable tracks).
 */
export function similarSongs(user: User, seedItemId: string, count: number): Item[] {
  const seed = db.get<{ id: string; type: string }>('SELECT id, type FROM items WHERE id = ?', seedItemId);
  const own = seed && seed.type !== 'track'; // an album's or artist's own songs are not "similar"
  // The closest matches, the same on every view: no Radio variety, and the tie-break seeded by the seed's id.
  const mix = buildMix(user, { seedItemId, count: own ? Math.min(500, count * 2 + 1) : count + 1, mode: 'radio' }, undefined,
    { variety: false, random: seededRng(hashId(seedItemId)) });
  const map = getFeatureMap();
  return mix.tracks.map((t) => t.item).filter((i) => {
    if (i.id === seedItemId) return false;
    const f = own ? map.byId(i.id) : null;
    return !f || !(seed!.type === 'album' ? f.albumId === seedItemId : f.artistId === seedItemId);
  }).slice(0, count);
}

/** A 32-bit FNV-1a hash of an id, to seed a reproducible random. */
function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Full analyses, loaded only for the tracks a mix actually uses (scoring needs just the lean features). */
function analysisLoader() {
  const cache = new Map<string, TrackAnalysis | null>();
  return (c: Cand): TrackAnalysis | null => {
    if (!c.f) return null;
    let a = cache.get(c.id);
    if (a === undefined) cache.set(c.id, (a = getAnalysis(c.id)));
    return a;
  };
}

/* --------------------------- order as a mix --------------------------- */

const MAX_ORDER_IDS = 5000;
/** Play as mix narrows to the closest style that has any track left (min 1), so a run lasts until it is used up. */
const ORDER_LADDER_MIN = 1;
/** Play as mix follows the style of this many last tracks. */
const ORDER_RUN_TRACKS = 8;

/** SQL (on alias i) selecting the tracks of a source, after checking the user may see it. */
export function sourceWhere(user: User, src: DjOrderSource): { where: string[]; params: Param[] } {
  if (!src || typeof src !== 'object' || typeof src.id !== 'string' || !src.id) throw badRequest('source needs a type and an id');
  switch (src.type) {
    case 'library':
    case 'folder': {
      if (!allowedLibraryIds(user).includes(src.id)) throw notFound('Library not found');
      if (src.type === 'library') return { where: ['i.library_id = ?'], params: [src.id] };
      if (typeof src.path !== 'string' || !src.path.trim()) throw badRequest('A folder source needs a path');
      const lib = db.get<{ paths: string }>('SELECT paths FROM libraries WHERE id = ?', src.id);
      const roots = parseJson<string[]>(lib?.paths ?? '[]', []).map((r) => path.resolve(r));
      const want = src.path.trim();
      const dir = path.isAbsolute(want) ? path.resolve(want) : null;
      const inLib = (d: string) => roots.some((r) => d === r || d.startsWith(r.endsWith(path.sep) ? r : r + path.sep));
      const dirs = dir ? (inLib(dir) ? [dir] : []) : roots.map((r) => path.resolve(r, want)).filter(inLib);
      if (!dirs.length) throw badRequest('That folder is not inside the library');
      const esc = (d: string) => (d.endsWith(path.sep) ? d : d + path.sep).replace(/[\\%_]/g, (c) => `\\${c}`) + '%';
      return {
        where: ['i.library_id = ?', `EXISTS (SELECT 1 FROM media fm WHERE fm.item_id = i.id AND (${dirs.map(() => "fm.path LIKE ? ESCAPE '\\'").join(' OR ')}))`],
        params: [src.id, ...dirs.map(esc)],
      };
    }
    case 'genre': {
      const g = src.id.trim().toLowerCase();
      const where = [`(EXISTS (SELECT 1 FROM json_each(i.genres) j WHERE LOWER(j.value) = ?)
        OR (COALESCE(i.genres, '[]') = '[]' AND EXISTS (SELECT 1 FROM items ga, json_each(ga.genres) j WHERE ga.id = i.parent_id AND LOWER(j.value) = ?)))`];
      const params: Param[] = [g, g];
      if (src.libraryId) {
        where.push('i.library_id = ?');
        params.push(src.libraryId);
      }
      return { where, params };
    }
    case 'artist':
      assertCanSee(user, src.id);
      return { where: ['(i.grandparent_id = ? OR i.id IN (SELECT track_id FROM track_artists WHERE artist_id = ?))'], params: [src.id, src.id] };
    case 'album':
      assertCanSee(user, src.id);
      return { where: ['i.parent_id = ?'], params: [src.id] };
    case 'playlist':
      assertCanSee(user, src.id);
      return { where: ['i.id IN (SELECT item_id FROM collection_items WHERE collection_id = ?)'], params: [src.id] };
    default:
      throw badRequest('source.type must be library, genre, artist, album, playlist or folder');
  }
}

/** Explicit ids (a queue): tracks as is; albums, artists and playlists expand to their tracks. */
function idsCandidates(user: User, ids: string[], allowed: Uint8Array, taste: Taste): Cand[] {
  // The ids go in as one JSON parameter: a `?` per id made a new statement for every list length (a DJ top-up orders a
  // pool of a different size each time), each kept for as long as the server runs.
  const q = 'SELECT value FROM json_each(?)';
  const list = JSON.stringify(ids);
  const pl = accessClause(user, 'pl');
  const found = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.type = 'track' AND (i.id IN (${q}) OR i.parent_id IN (${q}) OR i.grandparent_id IN (${q}) OR i.id IN (SELECT ci.item_id FROM collection_items ci WHERE ci.collection_id IN (SELECT pl.id FROM items pl WHERE pl.id IN (${q}) AND pl.type IN ('playlist','collection') AND ${pl.sql})))`,
    list, list, list, list, ...pl.params).map((r) => r.id);
  return candsForIds(user, found, allowed, MAX_ORDER_IDS, taste);
}

/**
 * Put a source's tracks (or a list of ids) in a mix-friendly order: each next track is the best by key (Camelot),
 * tempo (half/double aware), timbre and an energy arc across the whole source, never repeating, artists spread out.
 * Local and deterministic apart from a small random tie-break (`opts.random`, default Math.random); no AI, no network.
 * Pages with `history`.
 */
export function orderTracks(user: User, req: DjOrderRequest, rules: EffectiveRules = effectiveRules(user, req), opts: { random?: () => number } = {}): { ids: string[]; total: number; remaining: number } {
  const random = opts.random ?? Math.random;
  if (req.itemIds != null && (!Array.isArray(req.itemIds) || req.itemIds.length > MAX_ORDER_IDS || req.itemIds.some((x) => typeof x !== 'string'))) {
    throw badRequest(`itemIds must be a list of up to ${MAX_ORDER_IDS} ids`);
  }
  if (req.history != null && (!Array.isArray(req.history) || req.history.length > 5000 || req.history.some((x) => typeof x !== 'string'))) throw badRequest('history must be a list of up to 5000 ids');
  if (!req.itemIds?.length && !req.source) throw badRequest('Send itemIds or a source');
  const limit = Math.max(1, Math.min(500, Math.floor(Number(req.limit) || 100)));
  // Everything the person may hear within their play rules (and admin-enforced restrictions).
  const allowed = allowedTracks(user, { rules: personalSets(rules) });
  const taste = userTaste(user.id);
  let cands = req.itemIds?.length ? idsCandidates(user, req.itemIds, allowed, taste) : [];
  if (req.source) {
    const { where, params } = sourceWhere(user, req.source);
    const ids = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.type = 'track' AND ${where.join(' AND ')}`, ...params).map((r) => r.id);
    const fromSource = candsForIds(user, ids, allowed, Infinity, taste);
    if (req.itemIds?.length) {
      const keep = new Set(fromSource.map((c) => c.id));
      cands = cands.filter((c) => keep.has(c.id));
    } else cands = fromSource;
  }
  // A broad source (a library, folder, artist or non-Christmas genre) leaves carols out unless at least half of it is
  // Christmas music (like the album rule), so an all-Christmas artist or folder still plays; a list, album, playlist
  // or Christmas genre keeps them, and so does a play rule that asks for Christmas music.
  const src = req.source;
  const ruleAsksChristmas = personalSets(rules).some((r) => !!r.includeGenres?.some(isChristmasTag));
  if (src && !ruleAsksChristmas && (src.type === 'library' || src.type === 'folder' || src.type === 'artist' || (src.type === 'genre' && !isChristmasTag(src.id)))) {
    const ordinary = cands.filter((c) => !c.christmas);
    if (ordinary.length > cands.length / 2) cands = ordinary;
  }
  const total = cands.length;
  const byId = new Map(cands.map((c) => [c.id, c]));
  const history = req.history ?? [];
  const used = new Set(history);
  const left = cands.filter((c) => !used.has(c.id));
  if (!left.length) return { ids: [], total, remaining: 0 };
  // Continue from the last played track, even when it is not part of this source.
  const lastId = history[history.length - 1];
  let prev: Cand | null = lastId ? byId.get(lastId) ?? null : null;
  if (lastId && !prev) prev = candsForIds(user, [lastId], allowedTracks(user), 1, taste)[0] ?? null;
  const energies = cands.filter((c) => c.f).map((c) => c.f!.energy).sort((x, y) => x - y);
  const indexed = prev && !byId.has(prev.id) ? [...cands, prev] : cands;
  const z = zIndex(indexed, timbreOf);
  const sound = zIndex(indexed, soundOf);
  const curve: DjEnergyCurve = CURVES.includes(req.curve as DjEnergyCurve) ? (req.curve as DjEnergyCurve) : 'peak';
  const map = getFeatureMap();
  const ctx: ScoreCtx = { map, full: analysisLoader(), harmonic: req.harmonic !== false, z, sound, skips: skipStats(user.id), preferFavorites: false, random };
  const recentArtists: (string | null)[] = history.slice(-2).map((id) => byId.get(id)?.artistId ?? null);
  const played = history.slice(-ORDER_RUN_TRACKS);
  const out: Cand[] = [];
  const take = (c: Cand) => {
    out.push(c);
    used.add(c.id);
    recentArtists.push(c.artistId);
    played.push(c.id);
    prev = c;
  };
  if (!prev) {
    // Open gently: the requested track, else one from the lower-middle of the source's energy range.
    const asked = req.startItemId ? left.find((c) => c.id === req.startItemId) : undefined;
    const lo = percentile(energies, 0.15), hi = percentile(energies, 0.4);
    const openers = left.filter((c) => c.f && c.f.energy >= lo && c.f.energy <= hi);
    take(asked ?? (openers.length ? openers : left)[Math.floor(random() * (openers.length || left.length))]);
  }
  // Songs by artists similar to those the order starts from (ListenBrainz) come a little closer.
  ctx.artistAffinity = artistAffinity(profileOf(map, played).artistIds);
  const seed = out[0] ?? prev;
  const seedPct = seed?.f && energies.length ? energies.filter((e) => e < seed.f!.energy).length / energies.length : 0.5;
  while (out.length < limit) {
    const desired = percentile(energies, curveTarget(curve, Math.min(1, (history.length + out.length) / Math.max(1, total)), seedPct));
    // Style runs: the closest styles to the last few tracks that still have tracks left, then the family, then related.
    const target = stepTarget(prev, desired, curve);
    const p = profileOf(map, played.slice(-ORDER_RUN_TRACKS), (id) => z.get(id), (id) => sound.get(id));
    const remaining = cands.filter((c) => !used.has(c.id));
    const near = narrowByLadder(remaining, ladderOf(map, p, ctx.artistAffinity), ORDER_LADDER_MIN).items;
    const next = pickSimilar(ctx, p, tempoPool(near, prev, 0.06, 'all'), new Set(recentArtists.slice(-2).filter(Boolean)), prev, target, 'mix', false, false, 'greedy');
    if (!next) break;
    take(next);
  }
  return { ids: out.map((c) => c.id), total, remaining: Math.max(0, left.length - out.length) };
}
