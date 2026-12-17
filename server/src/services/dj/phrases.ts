/**
 * Phrase (song structure) detection for DJ mode: intro / verse / build / drop / breakdown / outro sections on
 * 8/16/32-bar boundaries, found from per-bar low/mid/high energy and a multi-scale novelty curve.
 *
 * Adapted from OpenDJ (MIT, github.com/Bucifer6/OpenDJ) — public/js/audio/analysis-core.js
 * (computeWaveform, detectPhrases, mixPoints). Changes: typed, milliseconds in/out, works on Vibe's
 * 11025 Hz analysis PCM, and returns the phrase list in the shared `DjPhrase` shape.
 */
import { overlap } from './djOverlap.js';
import type { DjPhrase, DjPhraseType, TrackAnalysis, TrackCues } from '@mediamax/shared';

/** Waveform points per second. */
const WAVE_RATE = 150;
/** Low / mid / high weights for section distances. */
const BAND_W = [1.5, 1, 0.8];

interface Waveform {
  rate: number;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
}

const onePole = (fc: number, sr: number) => 1 - Math.exp((-2 * Math.PI * fc) / sr);

/** Three-band peak waveform (0–1 per band, normalised to the track's maximum). */
function bandWaveform(pcm: Float32Array, sr: number, rate = WAVE_RATE): Waveform {
  const hop = sr / rate;
  const n = Math.ceil(pcm.length / hop);
  const low = new Float32Array(n);
  const mid = new Float32Array(n);
  const high = new Float32Array(n);
  const aL = onePole(220, sr);
  const aM = onePole(2600, sr);
  let lp1 = 0, lp1b = 0, lp2 = 0, lp2b = 0;
  for (let i = 0, k = 0, next = hop; i < pcm.length; i++) {
    const x = pcm[i];
    lp1 += aL * (x - lp1);
    lp1b += aL * (lp1 - lp1b);
    lp2 += aM * (x - lp2);
    lp2b += aM * (lp2 - lp2b);
    const lo = Math.abs(lp1b), mi = Math.abs(lp2b - lp1b), hi = Math.abs(x - lp2b);
    if (lo > low[k]) low[k] = lo;
    if (mi > mid[k]) mid[k] = mi;
    if (hi > high[k]) high[k] = hi;
    if (i >= next) {
      k++;
      next += hop;
      if (k >= n) break;
    }
  }
  const norm = (a: Float32Array) => {
    let mx = 1e-9;
    for (const v of a) if (v > mx) mx = v;
    for (let i = 0; i < a.length; i++) a[i] /= mx;
    return a;
  };
  return { rate, low: norm(low), mid: norm(mid), high: norm(high) };
}

/** Mean low / mid / high level of each beat, beats starting at t0 (seconds). */
function beatBands(w: Waveform, t0: number, beat: number, nb: number): Float32Array[] {
  const n = w.low.length;
  const lo = new Float32Array(nb), mi = new Float32Array(nb), hi = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    const i0 = Math.max(0, Math.round((t0 + b * beat) * w.rate));
    const i1 = Math.min(n, Math.round((t0 + (b + 1) * beat) * w.rate));
    if (i1 <= i0) continue;
    let sl = 0, sm = 0, sh = 0;
    for (let i = i0; i < i1; i++) {
      sl += w.low[i];
      sm += w.mid[i];
      sh += w.high[i];
    }
    const c = i1 - i0;
    lo[b] = sl / c;
    mi[b] = sm / c;
    hi[b] = sh / c;
  }
  return [lo, mi, hi];
}

function prefix(a: ArrayLike<number>) {
  const p = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) p[i + 1] = p[i] + a[i];
  return p;
}

/** Weighted distance between the mean feature vectors of [a0,a1) and [b0,b1). */
function segDist(P: Float64Array[], a0: number, a1: number, b0: number, b1: number) {
  let d = 0;
  for (let j = 0; j < P.length; j++) {
    const x = (P[j][a1] - P[j][a0]) / (a1 - a0);
    const y = (P[j][b1] - P[j][b0]) / (b1 - b0);
    d += BAND_W[j] * (x - y) * (x - y);
  }
  return Math.sqrt(d);
}

export interface PhraseResult {
  phrases: DjPhrase[];
  downbeatMs: number;
}

/**
 * Bar / phrase structure from PCM, a tempo and a beat-grid anchor.
 * startMs/endMs bound the audible part (cue-in / cue-out); phrases outside it are not reported. downbeatMs: a known
 * downbeat (any bar) that fixes the bar phase instead of the energy vote.
 */
export function detectPhrases(pcm: Float32Array, sr: number, bpm: number | null, gridOffsetMs: number | null, opts: { startMs?: number; endMs?: number; downbeatMs?: number | null } = {}): PhraseResult {
  const duration = pcm.length / sr;
  const startTime = Math.max(0, (opts.startMs ?? 0) / 1000);
  const endTime = Math.min(duration, (opts.endMs ?? duration * 1000) / 1000);
  if (!bpm || gridOffsetMs == null || !(endTime > startTime)) return { phrases: [], downbeatMs: Math.round(startTime * 1000) };
  const waveform = bandWaveform(pcm, sr);
  const beat = 60 / bpm;
  const bar = beat * 4;
  const gridOffset = gridOffsetMs / 1000;
  const t0 = gridOffset - Math.floor(gridOffset / beat) * beat;
  const nb = Math.max(0, Math.floor((duration - t0) / beat));
  const PB = beatBands(waveform, t0, beat, nb).map(prefix);

  // 1) Downbeat phase: the bar phase where the big energy changes line up.
  const firstBeat = Math.max(0, Math.ceil((startTime - t0) / beat - 0.25));
  const lastBeat = Math.min(nb, Math.floor((endTime - t0) / beat));
  const score = [0, 0, 0, 0];
  for (let b = firstBeat + 4; b <= lastBeat - 4; b++) {
    const d = segDist(PB, b - 4, b, b, b + 4);
    score[b % 4] += d * d;
  }
  const fallback = firstBeat % 4; // prior: music starts on a downbeat
  score[fallback] *= 1.1;
  let phase = fallback;
  for (let p = 0; p < 4; p++) if (score[p] > score[phase] + 1e-9) phase = p;
  // a known downbeat (the beat model's bar phase) decides instead of the energy vote
  if (opts.downbeatMs != null && Number.isFinite(opts.downbeatMs)) phase = ((Math.round((opts.downbeatMs / 1000 - t0) / beat) % 4) + 4) % 4;
  let db = phase;
  while (db < firstBeat) db += 4;
  const downbeat = t0 + db * beat;
  const ms = (s: number) => Math.round(s * 1000);

  // 2) Per-bar features.
  const K = Math.floor((lastBeat - db) / 4);
  if (K < 4) {
    return { phrases: [{ startMs: ms(Math.min(downbeat, startTime)), endMs: ms(endTime), type: 'verse', energy: 1, bars: Math.max(0, K) }], downbeatMs: ms(downbeat) };
  }
  const F = [new Float32Array(K), new Float32Array(K), new Float32Array(K)];
  for (let j = 0; j < 3; j++) {
    const P = PB[j];
    let mx = 1e-6;
    for (let k = 0; k < K; k++) {
      F[j][k] = (P[db + 4 * k + 4] - P[db + 4 * k]) / 4;
      if (F[j][k] > mx) mx = F[j][k];
    }
    for (let k = 0; k < K; k++) F[j][k] /= mx;
  }
  const PF = F.map(prefix);

  // 3) Novelty between bars (multi-scale before/after contrast ≈ checkerboard kernel on the self-similarity matrix).
  const nov = new Float32Array(K + 1);
  let maxNov = 0;
  for (let k = 1; k < K; k++) {
    let v = 0;
    for (const [W, wt] of [[2, 0.5], [4, 1], [8, 1]] as const) {
      const w = Math.min(W, k, K - k);
      if (w < Math.min(2, W)) continue;
      v += wt * (w / W) * segDist(PF, k - w, k, k, k + w);
    }
    nov[k] = v;
    if (v > maxNov) maxNov = v;
  }
  const thr = Math.max(0.06, 0.2 * maxNov);
  // Phrase prior: sections change on 16/8/4-bar lines.
  const prior = (k: number) => (k % 16 === 0 ? 1.3 : k % 8 === 0 ? 1.2 : k % 4 === 0 ? 1.05 : 1);
  const cands: { k: number; s: number }[] = [];
  for (let k = 2; k <= K - 2; k++) {
    if (nov[k] < thr) continue;
    let isMax = true;
    for (let j = Math.max(1, k - 2); j <= Math.min(K - 1, k + 2); j++) {
      if (j !== k && (nov[j] > nov[k] || (nov[j] === nov[k] && j < k))) {
        isMax = false;
        break;
      }
    }
    if (isMax) cands.push({ k, s: nov[k] * prior(k) });
  }
  cands.sort((a, b) => b.s - a.s);
  const bounds: number[] = [];
  for (const c of cands) {
    if (c.k < 4 || K - c.k < 4) continue;
    if (bounds.every((k) => Math.abs(k - c.k) >= 8)) bounds.push(c.k);
  }
  bounds.sort((a, b) => a - b);
  const edges = [0, ...bounds, K];

  // 4) Section stats + labels.
  interface Sec { a: number; b: number; lo: number; e: number; slope: number; eRel: number; loRel: number; full: boolean; type: DjPhraseType }
  const secs: Sec[] = [];
  const m = (j: number, x: number, y: number) => (PF[j][y] - PF[j][x]) / (y - x);
  const en = (x: number, y: number) => 0.5 * m(0, x, y) + 0.3 * m(1, x, y) + 0.2 * m(2, x, y);
  for (let i = 0; i + 1 < edges.length; i++) {
    const a = edges[i], b = edges[i + 1];
    const q = Math.max(1, Math.floor((b - a) / 4));
    secs.push({ a, b, lo: m(0, a, b), e: en(a, b), slope: en(b - q, b) - en(a, a + q), eRel: 0, loRel: 0, full: false, type: 'verse' });
  }
  const maxE = Math.max(...secs.map((s) => s.e), 1e-6);
  const maxLo = Math.max(...secs.map((s) => s.lo), 1e-6);
  const secVec = (s: Sec): [number, number, number] => [m(0, s.a, s.b), m(1, s.a, s.b), m(2, s.a, s.b)];
  const secSim = (x: Sec, y: Sec) => {
    const u = secVec(x), v = secVec(y);
    const num = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
    const den = Math.hypot(u[0], u[1], u[2]) * Math.hypot(v[0], v[1], v[2]);
    return den > 0 ? num / den : 0;
  };
  for (const s of secs) {
    s.eRel = s.e / maxE;
    s.loRel = s.lo / maxLo;
    s.full = s.loRel >= 0.7 && s.eRel >= 0.75;
  }
  const n = secs.length;
  const recursWithFull = (idx: number) => secs.some((other, j) => j !== idx && other.full && secSim(secs[idx], other) >= 0.97);
  let hadDrop = false;
  secs.forEach((s, i) => {
    if (n === 1) s.type = s.full ? 'drop' : 'verse';
    else if (i === 0) s.type = s.full && s.loRel >= 0.85 && s.eRel >= 0.9 && recursWithFull(i) ? 'drop' : 'intro';
    else if (i === n - 1) s.type = s.full && s.loRel >= 0.85 && s.eRel >= 0.9 && s.slope >= -0.05 && recursWithFull(i) ? 'drop' : 'outro';
    else if (s.full) s.type = 'drop';
    else {
      const next = secs[i + 1];
      const nextDrop = i + 1 < n - 1 && next.full;
      if (nextDrop && (s.slope > 0.06 || s.b - s.a <= 8) && !(hadDrop && s.loRel < 0.35 && s.b - s.a > 8)) s.type = 'buildup';
      else if (hadDrop && s.loRel < 0.6) s.type = 'breakdown';
      else if (nextDrop) s.type = 'buildup';
      else s.type = 'verse';
    }
    if (s.type === 'drop' || s.full) hadDrop = true; // a full-energy intro counts as a drop for what follows
  });

  // 5) Phrases: sections longer than 32 bars are split into 16-bar phrases.
  const parts: { a: number; b: number; s: Sec }[] = [];
  for (const s of secs) {
    let a = s.a;
    if (s.b - a > 32) {
      while (s.b - a >= 24) {
        parts.push({ a, b: a + 16, s });
        a += 16;
      }
    }
    parts.push({ a, b: s.b, s });
  }
  const phrases = parts.map(({ a, b, s }, i): DjPhrase => ({
    startMs: ms(i === 0 ? Math.max(0, Math.min(downbeat, startTime)) : downbeat + a * bar),
    endMs: ms(i === parts.length - 1 ? Math.max(downbeat + b * bar, endTime) : downbeat + b * bar),
    type: s.type,
    energy: Math.round(s.eRel * 100) / 100,
    bars: b - a,
  }));
  return { phrases, downbeatMs: ms(downbeat) };
}

/**
 * Phrase-based mix points: mix in on the first downbeat; mix out at the start of the trailing outro (8–64 bars),
 * else the last 32 (short tracks: 16) bars on an 8-bar line.
 */
export function phraseMixPoints(phrases: DjPhrase[], downbeatMs: number, bpm: number | null, endMs: number): { mixInMs: number; mixOutMs: number; fromOutro: boolean } {
  if (!bpm || !phrases.length) return { mixInMs: downbeatMs, mixOutMs: Math.max(downbeatMs, endMs - 30000), fromOutro: false };
  const bar = 240000 / bpm;
  const K = Math.floor((endMs - downbeatMs) / bar + 1e-6);
  const last = phrases[phrases.length - 1];
  let oi = phrases.length - 1;
  while (oi > 0 && phrases[oi - 1].type === 'outro') oi--;
  const outroBars = Math.round((endMs - phrases[oi].startMs) / bar);
  let mixOut: number;
  let fromOutro = false;
  if (last.type === 'outro' && oi > 0 && outroBars >= 8 && outroBars <= 64) {
    mixOut = phrases[oi].startMs;
    fromOutro = true;
  } else {
    const L = K >= 64 ? 32 : K >= 24 ? 16 : Math.max(1, Math.floor(K / 2));
    const k = Math.max(0, L >= 8 ? Math.floor((K - L) / 8) * 8 : K - L);
    mixOut = downbeatMs + k * bar;
  }
  if (mixOut <= downbeatMs) mixOut = Math.max(downbeatMs, endMs - Math.min(30000, (endMs - downbeatMs) / 2));
  return { mixInMs: Math.round(downbeatMs), mixOutMs: Math.round(mixOut), fromOutro };
}

/* ------------------------------ best mix points ------------------------------ */

/** Tracks merge only in the outgoing track's last quarter and the incoming track's first quarter (of their audible parts). */
const MIX_OUT_FROM = 0.75;
const MIX_IN_UNTIL = 0.25;

type MixTrack = Pick<TrackAnalysis, 'bpm' | 'downbeatMs' | 'beatOffsetMs' | 'cueInMs' | 'cueOutMs' | 'phrases' | 'mixProfile'>;

/** Where a track's last quarter starts (the earliest mix-out). */
export const lastQuarterStart = (a: Pick<TrackAnalysis, 'cueInMs' | 'cueOutMs'>): number => a.cueInMs + MIX_OUT_FROM * Math.max(0, a.cueOutMs - a.cueInMs);
/** Where a track's first quarter ends (the latest mix-in). */
export const firstQuarterEnd = (b: Pick<TrackAnalysis, 'cueInMs' | 'cueOutMs'>): number => b.cueInMs + MIX_IN_UNTIL * Math.max(0, b.cueOutMs - b.cueInMs);

type PointKind = 'outro' | 'loudness' | 'phrase' | 'eight' | 'bar' | 'loose';
interface MixPoint {
  ms: number;
  kind: PointKind;
  /** The phrase that plays from this point (null without phrases). */
  phrase: DjPhrase | null;
}

/** How good a phrase is to leave a track in, and to come into one in (a drop is the worst place to leave). */
const OUT_TYPE: Record<DjPhraseType, number> = { outro: 1, breakdown: 0.8, verse: 0.55, intro: 0.5, buildup: 0.35, drop: 0.15 };
const IN_TYPE: Record<DjPhraseType, number> = { intro: 1, breakdown: 0.75, verse: 0.6, buildup: 0.55, drop: 0.3, outro: 0.1 };
/** A phrase line beats an 8-bar line beats a bar line. */
const ALIGN: Record<PointKind, number> = { outro: 1, loudness: 0.8, phrase: 1, eight: 0.65, bar: 0.35, loose: 0.2 };
/** Above this many bar lines in a window only every 4th is a candidate (phrase starts always are). */
const MAX_BAR_POINTS = 64;

/**
 * Candidate mix points of a track inside [lo, hi]: its phrase starts, then its bar lines (8-bar lines counted from the
 * first downbeat), and `extra` points (snapped down to a bar). Without a beat grid: lo, hi and the extras.
 */
function mixPoints(t: MixTrack, lo: number, hi: number, extra: { ms: number; kind: PointKind }[] = []): MixPoint[] {
  if (!(hi >= lo)) return [];
  const out: MixPoint[] = [];
  const phrases = t.phrases ?? [];
  const at = (ms: number) => phraseAt(phrases, ms + 1);
  const grid = t.downbeatMs ?? t.beatOffsetMs;
  const bar = t.bpm && grid != null ? 240000 / t.bpm : null;
  const tol = bar ? bar / 4 : 250;
  for (const p of phrases) if (p.startMs >= lo - 1 && p.startMs <= hi + 1) out.push({ ms: p.startMs, kind: p.type === 'outro' ? 'outro' : 'phrase', phrase: p });
  const near = (ms: number) => out.some((x) => Math.abs(x.ms - ms) < tol);
  for (const e of extra) {
    let ms = bar && grid != null ? grid + Math.floor((e.ms - grid) / bar + 1e-6) * bar : e.ms;
    if (ms < lo) ms = e.ms;
    if (ms >= lo - 1 && ms <= hi + 1 && !near(ms)) out.push({ ms, kind: e.kind, phrase: at(ms) });
  }
  if (bar && grid != null) {
    const first = Math.ceil((lo - grid) / bar - 1e-6);
    const last = Math.floor((hi - grid) / bar + 1e-6);
    const step = last - first + 1 > MAX_BAR_POINTS ? 4 : 1;
    // grid is the first downbeat when one is known, so 8-bar lines are every 8th bar from it.
    for (let k = first; k <= last; k++) {
      const ms = grid + k * bar;
      const eight = ((k % 8) + 8) % 8 === 0;
      if ((k - first) % step && !eight) continue;
      if (!near(ms)) out.push({ ms, kind: eight ? 'eight' : 'bar', phrase: at(ms) });
    }
  } else {
    for (const ms of [lo, hi]) if (!near(ms)) out.push({ ms, kind: 'loose', phrase: at(ms) });
  }
  return out;
}

/** A phrase line of `t` within half a bar (250 ms without a grid) of `ms`, and the phrase that starts there. */
function lineAt(t: MixTrack, ms: number): { hit: boolean; next: DjPhrase | null } {
  const tol = t.bpm ? 120000 / t.bpm : 250;
  for (const p of t.phrases ?? []) if (Math.abs(p.startMs - ms) <= tol) return { hit: true, next: p };
  return { hit: false, next: null };
}

export interface BestMixPoints {
  mixOutMs: number;
  mixInMs: number;
  /** The mix-out sits on a phrase line (an outro or another phrase start). */
  phraseAligned: boolean;
  outKind: PointKind;
  outPhrase: DjPhraseType | null;
  inPhrase: DjPhraseType | null;
}

/**
 * The best moment to merge A into B: a mix-out in A's last quarter (the whole blend of `lenMs` fitting before A's
 * cue-out) and a mix-in in B's first quarter, chosen by score among their phrase starts and bar lines:
 *  - leave A at an outro or breakdown on a phrase line, never in the middle of a drop;
 *  - come into B at its intro (or another calm phrase) on a phrase line;
 *  - B's next phrase (its drop or verse) lands as the blend ends, and A's blend ends at its end or on a phrase line;
 *  - the two sides' phrase energies are alike;
 *  - little of A is cut after the blend, little of B's intro is skipped, and the blend stays in B's first quarter.
 * `ratio` is B's playback rate during the blend (B covers lenMs × ratio of its own time). Without B only A's side is
 * scored (the lite automix cue points); `extraOut` adds outgoing candidates (the loudness outro).
 */
export function bestMixPoints(a: MixTrack, b: MixTrack | null, lenMs: number, ratio = 1, extraOut: { ms: number; kind: PointKind }[] = []): BestMixPoints {
  const loA = lastQuarterStart(a);
  // Up to a quarter bar past the latest start still counts (the blend is then trimmed to end at A's cue-out), so an
  // outro line just short of the planned blend is kept rather than left.
  const hiA = Math.max(loA, a.cueOutMs - lenMs + (a.bpm && (a.downbeatMs ?? a.beatOffsetMs) != null ? 60000 / a.bpm : 0));
  const quarterA = Math.max(1, a.cueOutMs - loA);
  let outs = mixPoints(a, loA, hiA, extraOut);
  if (!outs.length) outs = [{ ms: hiA, kind: 'loose', phrase: phraseAt(a.phrases, hiA + 1) }];
  // B: from its first downbeat (bar 1 after the leading silence) to the end of its first quarter.
  const inLo = b ? firstDownbeat(b) : 0;
  const quarterEndB = b ? firstQuarterEnd(b) : 0;
  let ins: MixPoint[] = b ? mixPoints(b, inLo, Math.max(inLo, quarterEndB)) : [{ ms: 0, kind: 'loose', phrase: null }];
  if (b && b.bpm && (b.downbeatMs ?? b.beatOffsetMs) != null) ins = ins.filter((p) => p.kind !== 'loose');
  if (!ins.length) ins = [{ ms: inLo, kind: 'loose', phrase: b ? phraseAt(b.phrases, inLo + 1) : null }];
  const r = ratio || 1;
  const quarterB = b ? Math.max(1, quarterEndB - b.cueInMs) : 1;

  // Per-point parts (pairs only add what needs both sides).
  const outScore = outs.map((o) => {
    const end = o.ms + lenMs;
    const endsWell = end >= a.cueOutMs - (a.bpm ? 120000 / a.bpm : 500) || lineAt(a, end).hit;
    const tail = Math.max(0, a.cueOutMs - end) / quarterA;
    // Without phrases, the loudness outro (energy falling away) is the outro.
    return (o.phrase ? OUT_TYPE[o.phrase.type] : o.kind === 'loudness' ? OUT_TYPE.outro : 0.5) + 0.6 * ALIGN[o.kind] + (endsWell ? 0.4 : 0) - 0.5 * tail;
  });
  let best = { s: -Infinity, o: outs[0], i: ins[0] };
  for (let oi = 0; oi < outs.length; oi++) {
    const o = outs[oi];
    for (const i of ins) {
      let s = outScore[oi];
      if (b) {
        s += (i.phrase ? IN_TYPE[i.phrase.type] : 0.5) + 0.6 * ALIGN[i.kind];
        const landB = i.ms + lenMs * r;
        const risk = overlap(a, b, o.ms, i.ms, lenMs, r);
        // A clean pair always beats a double vocal, even on less ideal phrase lines.
        if (risk) s -= (risk.vocals ? 20 : 0) + (risk.groove >= 0.7 ? 10 : risk.groove) + 1.5 * risk.density;
        if (landB > b.cueOutMs + 1) s -= 40;
        const land = lineAt(b, landB);
        if (land.hit) s += land.next && (land.next.type === 'drop' || land.next.type === 'verse') ? 0.6 : 0.4;
        s += o.phrase && i.phrase ? 0.5 * (1 - Math.min(1, Math.abs(o.phrase.energy - i.phrase.energy))) : 0.25;
        s -= 0.3 * Math.max(0, i.ms - inLo) / quarterB;
        s -= 0.6 * Math.min(1, Math.max(0, landB - quarterEndB) / Math.max(1, lenMs * r));
      }
      if (s > best.s + 1e-9) best = { s, o, i };
    }
  }
  return {
    mixOutMs: Math.round(best.o.ms), mixInMs: Math.round(b ? best.i.ms : 0),
    phraseAligned: best.o.kind === 'outro' || best.o.kind === 'phrase', outKind: best.o.kind,
    outPhrase: best.o.phrase?.type ?? null, inPhrase: best.i.phrase?.type ?? null,
  };
}

/** The phrase that contains `ms` (or null). */
export function phraseAt(phrases: DjPhrase[] | null | undefined, ms: number): DjPhrase | null {
  if (!phrases?.length) return null;
  for (const p of phrases) if (ms >= p.startMs - 50 && ms < p.endMs - 50) return p;
  return null;
}

/** Where to start a track when mixing into it: its first downbeat (else beat) at/after the cue-in, else the cue-in. */
export function firstDownbeat(b: Pick<TrackAnalysis, 'bpm' | 'downbeatMs' | 'beatOffsetMs' | 'cueInMs'>): number {
  const grid = b.downbeatMs ?? b.beatOffsetMs;
  if (!b.bpm || grid == null) return b.cueInMs;
  const unit = (60000 / b.bpm) * (b.downbeatMs != null ? 4 : 1);
  let mixIn = grid + Math.ceil((b.cueInMs - grid - 30) / unit) * unit;
  while (mixIn < 0) mixIn += unit;
  return mixIn;
}

/**
 * Automix cue points (lite DJ / smart crossfade) from a stored analysis: start at the first downbeat (inside the first
 * quarter), blend out at the best point of the last quarter (bestMixPoints without a next track: the outro phrase,
 * another phrase line, the loudness outro snapped to a bar, else a bar line near the end; ~10 s before the end
 * without a beat). The same rules as planTransition, without needing the next track.
 */
export function trackCues(a: Omit<TrackAnalysis, 'cues'>): TrackCues {
  const endMs = Math.max(0, a.cueOutMs || a.durationMs);
  const span = { ...a, cueOutMs: endMs };
  const mixInMs = Math.round(Math.max(Math.min(a.cueInMs, endMs), Math.min(firstDownbeat(a), firstQuarterEnd(span), endMs - 1000)));
  const bar = a.bpm && (a.downbeatMs ?? a.beatOffsetMs) != null ? 240000 / a.bpm : null;
  // A short nominal blend: the player picks its own length and moves the point earlier when it needs more room.
  const len = Math.min(bar ? 4 * bar : 10000, Math.max(0, endMs - lastQuarterStart(span)));
  const extra = a.outroStartMs != null && a.outroStartMs < endMs ? [{ ms: a.outroStartMs, kind: 'loudness' as const }] : [];
  const p = bestMixPoints(span, null, len, 1, extra);
  const mixOutMs = Math.max(mixInMs, Math.min(p.mixOutMs, endMs));
  const source: TrackCues['source'] = p.outKind === 'outro' ? 'outro' : p.outKind === 'phrase' ? 'phrase' : p.outKind === 'loudness' ? 'loudness' : 'fallback';
  let introEndMs: number | null = a.phrases && a.phrases.length > 1 ? a.phrases[0].endMs : a.introEndMs ?? null;
  if (introEndMs != null && (introEndMs <= mixInMs || introEndMs > mixOutMs)) introEndMs = null;
  return { mixInMs, introEndMs: introEndMs != null ? Math.round(introEndMs) : null, mixOutMs: Math.round(mixOutMs), endMs: Math.round(endMs), source };
}
