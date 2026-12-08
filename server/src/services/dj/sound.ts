/**
 * Sound measurements: a fixed 58-number description of how a song sounds (timbre, brightness, harmony statistics,
 * rhythm feel, vocal presence, dynamics). Measured on up to three 30 s excerpts of the decoded mono PCM (11025 Hz) and
 * averaged. The order and meaning of the numbers is part of the stored format: change them only with SOUND_VERSION.
 */
import { chromaSteps, estimateKey, hann, magnitudes, melBank, mfccFrame, MFCC_COEFFS, onsetEnvelopeSteps, runSteps, runStepsAsync, type Steps } from './dsp.js';

export const SOUND_VERSION = 1;
export const EXCERPT_SECONDS = 30;

const BANDS = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'];
const BAND_EDGES_HZ = [0, 172, 344, 689, 1378, 2756, 5512];

export const SOUND_FEATURES: readonly string[] = [
  ...Array.from({ length: 12 }, (_, i) => [`mfcc${i + 1}_mean`, `mfcc${i + 1}_std`]).flat(),
  'centroid_mean', 'centroid_std', 'rolloff_mean', 'flatness_mean', 'zcr_mean',
  ...BANDS.map((b) => `contrast_${b}`),
  ...BANDS.map((b) => `band_share_${b}`),
  'chroma_peak', 'chroma_entropy', 'chroma_flux', 'key_clarity',
  'onset_rate', 'pulse_clarity', 'tempo_stability', 'swing', 'low_onset_share', 'percussive_share',
  'vocal_band_share', 'vocal_modulation', 'dynamic_range', 'crest',
  'loudness_spread', 'centroid_spread', 'onset_rate_spread',
];
export const SOUND_DIM = SOUND_FEATURES.length;
/** Values measured per excerpt; the last three of the vector (spreads) come from comparing excerpts. */
const EXCERPT_DIM = SOUND_DIM - 3;
const IDX = (name: string) => SOUND_FEATURES.indexOf(name);

/* ------------------------------ excerpts ------------------------------ */

/** Three 30 s windows centred at 20 %, 50 % and 80 % of a track of 2 min or more; a shorter track is one whole window. */
export function excerptWindows(durationMs: number): { startMs: number; lengthMs: number }[] {
  const len = EXCERPT_SECONDS * 1000;
  if (!(durationMs >= 120_000)) return [{ startMs: 0, lengthMs: Math.max(0, Math.round(durationMs) || 0) }];
  return [0.2, 0.5, 0.8].map((at) => {
    const startMs = Math.round(Math.min(Math.max(0, durationMs * at - len / 2), durationMs - len));
    return { startMs, lengthMs: len };
  });
}

/**
 * Cuts the windows out of PCM that is already in memory. The decode may be shorter than the track (15 min cap). An
 * unknown duration (0, NaN) means the decoded length.
 */
export function sliceExcerpts(pcm: Float32Array, rate: number, durationMs: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (const w of excerptWindows(durationMs > 0 ? durationMs : (pcm.length / rate) * 1000)) {
    const a = Math.min(pcm.length, Math.max(0, Math.round((w.startMs / 1000) * rate)));
    const b = Math.min(pcm.length, Math.round(((w.startMs + w.lengthMs) / 1000) * rate));
    if (b > a) out.push(pcm.subarray(a, b));
  }
  return out;
}

/* ------------------------------ helpers ------------------------------- */

const N = 2048;
const HOP = 1024;
const mean = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
};
const std = (a: ArrayLike<number>) => {
  const m = mean(a);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return a.length ? Math.sqrt(s / a.length) : 0;
};
const percentile = (sorted: Float64Array | number[], p: number) => {
  if (!sorted.length) return 0;
  const x = p * (sorted.length - 1);
  const i = Math.floor(x);
  return sorted[i] + (sorted[Math.min(sorted.length - 1, i + 1)] - sorted[i]) * (x - i);
};
const bin = (hz: number, rate: number, n = N) => Math.round((hz / rate) * n);

/** Median of buf[0..m) (small m): insertion sort in place. */
function median(buf: Float32Array, m: number) {
  for (let i = 1; i < m; i++) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = v;
  }
  return buf[m >> 1];
}

/** Σ P² ÷ Σ (H² + P²) with H the 17-frame median along time and P the 17-bin median along frequency. Pauses every 8 frames. */
function* percussiveShare(spec: Float32Array[]): Steps<number> {
  const T = spec.length;
  const K = spec[0].length;
  const R = 8;
  const buf = new Float32Array(2 * R + 1);
  let sp = 0;
  let sh = 0;
  for (let t = 0; t < T; t++) {
    if ((t & 7) === 7) yield;
    const row = spec[t];
    const t0 = Math.max(0, t - R);
    const t1 = Math.min(T - 1, t + R);
    for (let k = 1; k < K; k++) {
      let m = 0;
      for (let u = t0; u <= t1; u++) buf[m++] = spec[u][k];
      const h = median(buf, m);
      m = 0;
      for (let j = Math.max(1, k - R); j <= Math.min(K - 1, k + R); j++) buf[m++] = row[j];
      const p = median(buf, m);
      sp += p * p;
      sh += h * h;
    }
  }
  return sp + sh > 0 ? sp / (sp + sh) : 0;
}

/**
 * Share of the modulation spectrum (0.5–20 Hz) of a band's energy envelope that lies at 3–8 Hz (syllable rate).
 * The envelope is taken at 43 frames/s so that 8 Hz is well below its Nyquist.
 */
function* vocalModulation(pcm: Float32Array, rate: number): Steps<number> {
  const n = 512;
  const hop = 256;
  const fps = rate / hop;
  const win = hann(n);
  const frame = new Float64Array(n);
  const mag = new Float64Array(n / 2);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const lo = bin(300, rate, n);
  const hi = bin(3400, rate, n);
  const env: number[] = [];
  for (let off = 0; off + n <= pcm.length; off += hop) {
    if ((env.length & 255) === 255) yield;
    for (let i = 0; i < n; i++) frame[i] = pcm[off + i] * win[i];
    magnitudes(frame, mag, re, im);
    let e = 0;
    for (let k = lo; k <= hi; k++) e += mag[k] * mag[k];
    env.push(Math.sqrt(e));
  }
  let seg = 512;
  while (seg > 128 && seg > env.length) seg >>= 1;
  if (env.length < seg) return 0;
  const w = hann(seg);
  const x = new Float64Array(seg);
  const sm = new Float64Array(seg / 2);
  const sre = new Float64Array(seg);
  const sim = new Float64Array(seg);
  const power = new Float64Array(seg / 2);
  for (let off = 0; off + seg <= env.length; off += seg / 2) {
    let m = 0;
    for (let i = 0; i < seg; i++) m += env[off + i] / seg;
    for (let i = 0; i < seg; i++) x[i] = (env[off + i] - m) * w[i];
    magnitudes(x, sm, sre, sim);
    for (let k = 0; k < seg / 2; k++) power[k] += sm[k] * sm[k];
  }
  let band = 0;
  let total = 0;
  for (let k = 1; k < seg / 2; k++) {
    const f = (k * fps) / seg;
    if (f >= 0.5 && f <= 20) total += power[k];
    if (f >= 3 && f <= 8) band += power[k];
  }
  return total > 0 ? band / total : 0;
}

/**
 * Pulse strength, beat period (frames, refined to a fraction), tempo stability and swing from the onset envelope.
 * A flat envelope (no onsets, or audio that was all NaN) has no beat: the defaults. Exported for tests.
 */
export function rhythm(env: Float64Array, fps: number) {
  return runSteps(rhythmSteps(env, fps));
}

/** rhythm as steps: pauses between stability windows and between swing periods. */
function* rhythmSteps(env: Float64Array, fps: number): Steps<{ pulse: number; stability: number; swing: number }> {
  const out = { pulse: 0, stability: 0, swing: 0.5 };
  const minLag = Math.round(0.25 * fps);
  const maxLag = Math.round(2 * fps);
  if (env.length < maxLag * 2) return out;
  /** Best normalised autocorrelation of env[a..b) (mean removed) over the lag range. */
  const bestLag = (a: number, b: number) => {
    const len = b - a;
    const m = mean(env.subarray(a, b));
    let zero = 0;
    for (let i = a; i < b; i++) zero += (env[i] - m) ** 2;
    if (zero <= 0) return { lag: 0, r: 0 };
    const last = Math.min(maxLag, len - 2);
    const rs = new Float64Array(last + 2).fill(-Infinity);
    let best = { lag: minLag, r: -Infinity };
    for (let lag = minLag; lag <= last; lag++) {
      let s = 0;
      for (let i = a + lag; i < b; i++) s += (env[i] - m) * (env[i - lag] - m);
      rs[lag] = s / (len - lag) / (zero / len);
      if (rs[lag] > best.r) best = { lag, r: rs[lag] };
    }
    // Periodic onsets correlate about equally at every multiple of the beat: the beat is the shortest clear peak.
    let beat = best.lag;
    for (let lag = minLag; lag < best.lag; lag++) {
      if (rs[lag] >= 0.9 * best.r && rs[lag] >= rs[lag - 1] && rs[lag] >= rs[lag + 1]) {
        beat = lag;
        break;
      }
    }
    return { lag: beat, r: best.r };
  };
  const whole = bestLag(0, env.length);
  // No beat (a flat envelope gives lag 0): the swing search below needs a period of at least a frame, or it never ends.
  if (!(whole.lag >= minLag) || minLag < 2) return out;
  out.pulse = Math.max(0, Math.min(1, whole.r));
  // Stability: how much the best lag wanders between 6 s windows (3 s hop).
  const win = Math.round(6 * fps);
  const step = Math.round(3 * fps);
  const lags: number[] = [];
  for (let a = 0; a + win <= env.length; a += step) {
    lags.push(bestLag(a, a + win).lag);
    yield;
  }
  if (lags.length >= 2) {
    const m = mean(lags);
    out.stability = m > 0 ? Math.max(0, Math.min(1, 1 - std(lags) / m)) : 0;
  }
  // Swing: refine the beat period and phase on the whole envelope, then compare the envelope at 1/2 and 2/3 of a beat.
  const at = (t: number) => {
    const i = Math.floor(t);
    if (i < 0 || i + 1 >= env.length) return 0;
    return env[i] * (1 - (t - i)) + env[i + 1] * (t - i);
  };
  const grid = (phase: number, period: number, offset: number) => {
    if (!(period >= 1)) return 0;
    let s = 0;
    let c = 0;
    for (let t = phase + offset; t < env.length - 1; t += period) {
      s += at(t);
      c++;
    }
    return c ? s / c : 0;
  };
  let period = whole.lag;
  let phase = 0;
  let bestScore = -1;
  for (let p = Math.max(1, whole.lag - 1); p <= whole.lag + 1 + 1e-9; p += 0.05) {
    yield;
    for (let ph = 0; ph < p; ph += 0.5) {
      const sc = grid(ph, p, 0);
      if (sc > bestScore) {
        bestScore = sc;
        period = p;
        phase = ph;
      }
    }
  }
  const half = grid(phase, period, period / 2);
  const triplet = grid(phase, period, (2 * period) / 3);
  out.swing = half + triplet > 0 ? triplet / (half + triplet) : 0.5;
  return out;
}

/** Onset-envelope peaks above (mean + 1 std over the surrounding second) per second. */
function onsetRate(env: Float64Array, fps: number): number {
  if (env.length < 3) return 0;
  const w = Math.round(fps / 2);
  const prefix = new Float64Array(env.length + 1);
  const prefix2 = new Float64Array(env.length + 1);
  for (let i = 0; i < env.length; i++) {
    prefix[i + 1] = prefix[i] + env[i];
    prefix2[i + 1] = prefix2[i] + env[i] * env[i];
  }
  let peaks = 0;
  for (let i = 1; i < env.length - 1; i++) {
    if (!(env[i] > env[i - 1] && env[i] >= env[i + 1])) continue;
    const a = Math.max(0, i - w);
    const b = Math.min(env.length, i + w + 1);
    const m = (prefix[b] - prefix[a]) / (b - a);
    const sd = Math.sqrt(Math.max(0, (prefix2[b] - prefix2[a]) / (b - a) - m * m));
    if (env[i] > m + sd) peaks++;
  }
  return peaks / (env.length / fps);
}

/* ----------------------------- per excerpt ---------------------------- */

interface Measured {
  values: number[];
  meanDb: number;
}

/** One excerpt's measurements as steps (runSteps/runStepsAsync): pauses every 16 frames and between the passes. */
function* measure(pcm: Float32Array, rate: number): Steps<Measured | null> {
  if (pcm.length < 5 * rate) return null;
  const win = hann(N);
  const frame = new Float64Array(N);
  const mag = new Float64Array(N / 2);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const bank = melBank(N, rate);
  const energies = new Float64Array(bank.length);
  const coef = new Float64Array(MFCC_COEFFS);
  const mSum = new Float64Array(MFCC_COEFFS);
  const mSq = new Float64Array(MFCC_COEFFS);
  const edges = BAND_EDGES_HZ.map((hz, i) => (i === 0 ? 0 : Math.min(N / 2, bin(hz, rate))));
  const vLo = bin(300, rate);
  const vHi = bin(3400, rate);
  // Pitch class of each bin close to a semitone centre (100–2000 Hz); chroma takes spectral peaks only.
  const pc = new Int8Array(N / 2).fill(-1);
  const cLo = Math.ceil((100 / rate) * N);
  const cHi = Math.min(N / 2 - 2, Math.floor((2000 / rate) * N));
  for (let k = cLo; k <= cHi; k++) {
    const midi = 69 + 12 * Math.log2(((k * rate) / N) / 440);
    if (Math.abs(midi - Math.round(midi)) < 0.35) pc[k] = ((Math.round(midi) % 12) + 12) % 12;
  }

  const spec: Float32Array[] = [];
  const centroids: number[] = [];
  const rmsDb: number[] = [];
  const contrast = new Float64Array(6);
  const share = new Float64Array(6);
  const dbBuf = new Float64Array(N / 2);
  let rolloff = 0;
  let flat = 0;
  let zcr = 0;
  let vocal = 0;
  let crest = 0;
  let cPeak = 0;
  let cEntropy = 0;
  let cFlux = 0;
  let cFrames = 0;
  let prevChroma: Float64Array | null = null;
  let frames = 0;
  const ch = new Float64Array(12);

  for (let off = 0; off + N <= pcm.length; off += HOP) {
    if (((off / HOP) & 15) === 15) yield;
    let e = 0;
    let raw = 0;
    let peak = 0;
    let cross = 0;
    for (let i = 0; i < N; i++) {
      const v = pcm[off + i];
      frame[i] = v * win[i];
      e += frame[i] * frame[i];
      raw += v * v;
      peak = Math.max(peak, Math.abs(v));
      if (i && (v >= 0) !== (pcm[off + i - 1] >= 0)) cross++;
    }
    if (!(e >= 1e-5 && e < Infinity)) continue; // silent frame, or NaN/Inf samples
    magnitudes(frame, mag, re, im);
    mfccFrame(mag, bank, energies, coef);
    for (let c = 1; c < MFCC_COEFFS; c++) {
      mSum[c] += coef[c];
      mSq[c] += coef[c] * coef[c];
    }
    let num = 0;
    let den = 0;
    let logSum = 0;
    for (let k = 1; k < mag.length; k++) {
      num += k * mag[k];
      den += mag[k];
      logSum += Math.log(mag[k] + 1e-10);
    }
    centroids.push(den ? num / den / mag.length : 0);
    flat += Math.exp(logSum / (mag.length - 1)) / (den / (mag.length - 1) + 1e-10);
    let acc = 0;
    let k85 = mag.length - 1;
    for (let k = 1; k < mag.length; k++) {
      acc += mag[k];
      if (acc >= 0.85 * den) {
        k85 = k;
        break;
      }
    }
    rolloff += k85 / mag.length;
    zcr += cross / N;
    const rms = Math.sqrt(raw / N);
    rmsDb.push(20 * Math.log10(rms + 1e-9));
    crest += (20 * Math.log10((peak + 1e-9) / (rms + 1e-9))) / 20;

    // Band contrast (dB spread between the loudest and quietest fifth of each band's bins) and energy share.
    let total = 0;
    const bandE = new Float64Array(6);
    for (let b = 0; b < 6; b++) {
      const lo = edges[b];
      const hi = Math.max(lo + 1, edges[b + 1]);
      let be = 0;
      for (let k = lo; k < hi; k++) {
        be += mag[k] * mag[k];
        dbBuf[k - lo] = 20 * Math.log10(mag[k] + 1e-3);
      }
      bandE[b] = be;
      total += be;
      const vals = dbBuf.subarray(0, hi - lo).sort();
      const q = Math.max(1, Math.floor(vals.length * 0.2));
      let top = 0;
      let bottom = 0;
      for (let i = 0; i < q; i++) {
        top += vals[vals.length - 1 - i];
        bottom += vals[i];
      }
      contrast[b] += (top - bottom) / q / 40;
    }
    for (let b = 0; b < 6; b++) share[b] += total > 0 ? bandE[b] / total : 0;
    let all = 0;
    let voc = 0;
    for (let k = 0; k < mag.length; k++) {
      const p = mag[k] * mag[k];
      all += p;
      if (k >= vLo && k <= vHi) voc += p;
    }
    vocal += all > 0 ? voc / all : 0;

    // Chroma statistics of this frame.
    ch.fill(0);
    for (let k = cLo; k <= cHi; k++) if (pc[k] >= 0 && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) ch[pc[k]] += Math.sqrt(mag[k]);
    const cs = ch.reduce((a, v) => a + v, 0);
    if (cs > 0) {
      const norm = new Float64Array(12);
      let ent = 0;
      let mx = 0;
      for (let i = 0; i < 12; i++) {
        norm[i] = ch[i] / cs;
        mx = Math.max(mx, norm[i]);
        if (norm[i] > 0) ent -= norm[i] * Math.log(norm[i]);
      }
      cPeak += mx;
      cEntropy += ent / Math.log(12);
      if (prevChroma) {
        let d = 0;
        for (let i = 0; i < 12; i++) d += Math.abs(norm[i] - prevChroma[i]);
        cFlux += d;
      }
      cFrames++;
      prevChroma = norm;
    }
    spec.push(Float32Array.from(mag));
    frames++;
  }
  if (frames < 10) return null;

  const v: number[] = [];
  for (let c = 1; c < MFCC_COEFFS; c++) {
    const m = mSum[c] / frames;
    v.push(m, Math.sqrt(Math.max(0, mSq[c] / frames - m * m)));
  }
  v.push(mean(centroids), std(centroids), rolloff / frames, flat / frames, zcr / frames);
  for (let b = 0; b < 6; b++) v.push(contrast[b] / frames);
  for (let b = 0; b < 6; b++) v.push(share[b] / frames);
  v.push(cFrames ? cPeak / cFrames : 0, cFrames ? cEntropy / cFrames : 0, cFrames > 1 ? cFlux / (cFrames - 1) : 0);
  yield;
  v.push(estimateKey(yield* chromaSteps(pcm, rate)).confidence);

  const { env, fps, low } = yield* onsetEnvelopeSteps(pcm, rate);
  const r = yield* rhythmSteps(env, fps);
  let sEnv = 0;
  let sLow = 0;
  for (let i = 0; i < env.length; i++) {
    sEnv += env[i];
    sLow += low[i];
  }
  v.push(onsetRate(env, fps) / 10, r.pulse, r.stability, r.swing, sEnv > 0 ? sLow / sEnv : 0);
  v.push(yield* percussiveShare(spec));
  v.push(vocal / frames, yield* vocalModulation(pcm, rate));
  const sorted = Float64Array.from(rmsDb).sort();
  v.push((percentile(sorted, 0.95) - percentile(sorted, 0.1)) / 40, crest / frames);
  return { values: v.map((x) => (Number.isFinite(x) ? x : 0)), meanDb: mean(rmsDb) };
}

/** The 55 per-excerpt measurements, or null for audio under 5 s or with fewer than 10 non-silent frames. */
export function excerptFeatures(pcm: Float32Array, rate: number): number[] | null {
  return runSteps(measure(pcm, rate))?.values ?? null;
}

/** The 58-number vector of a song: excerpt means plus how much loudness, brightness and onset rate vary between excerpts. */
export function soundVector(excerpts: Float32Array[], rate: number): number[] | null {
  return combine(excerpts.map((e) => runSteps(measure(e, rate))));
}

/**
 * soundVector for background work, with the same result: yields to the event loop before each excerpt and about every
 * 25 ms inside one (a 2-minute song measured as one window would otherwise block for over a second).
 */
export async function soundVectorAsync(excerpts: Float32Array[], rate: number): Promise<number[] | null> {
  const ms: (Measured | null)[] = [];
  for (const e of excerpts) {
    await new Promise((r) => setImmediate(r));
    ms.push(await runStepsAsync(measure(e, rate)));
  }
  return combine(ms);
}

function combine(measured: (Measured | null)[]): number[] | null {
  const ms = measured.filter((m): m is Measured => m !== null);
  if (!ms.length) return null;
  const out: number[] = [];
  for (let i = 0; i < EXCERPT_DIM; i++) out.push(mean(ms.map((m) => m.values[i])));
  const multi = ms.length > 1;
  out.push(
    multi ? std(ms.map((m) => m.meanDb)) / 10 : 0,
    multi ? std(ms.map((m) => m.values[IDX('centroid_mean')])) : 0,
    multi ? std(ms.map((m) => m.values[IDX('onset_rate')])) : 0,
  );
  return out.map((x) => (Number.isFinite(x) ? x : 0));
}
