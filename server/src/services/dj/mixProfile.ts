import { WINDOW_MS, type MixProfile, type MixWindow } from './djOverlap.js';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const percent = (x: number) => Math.round(100 * clamp(x));

/** K-weighted, gated integrated loudness of the analysis downmix. This is an
 * estimate: the decoder has already folded channels and cut frequencies above 5.5 kHz. */
export function monoLufs(pcm: Float32Array, sr: number): number | null {
  const filter = (hz: number, q: number, gain: number) => {
    const k = Math.tan(Math.PI * hz / sr), k2 = k * k, norm = 1 + k / q + k2;
    const vh = 10 ** (gain / 20), vb = vh ** 0.4996667741545416;
    const b0 = gain ? (vh + vb * k / q + k2) / norm : 1;
    const b1 = gain ? 2 * (k2 - vh) / norm : -2;
    const b2 = gain ? (vh - vb * k / q + k2) / norm : 1;
    const a1 = 2 * (k2 - 1) / norm, a2 = (1 - k / q + k2) / norm;
    let s1 = 0, s2 = 0;
    return (x: number) => {
      const y = b0 * x + s1;
      s1 = b1 * x - a1 * y + s2;
      s2 = b2 * x - a2 * y;
      return y;
    };
  };
  const shelf = filter(1681.97445, 0.707175, 3.999844);
  const highPass = filter(38.13547, 0.500327, 0);
  const blocks: number[] = [], prefix = [0];
  const absolute = 10 ** ((-70 + 0.691) / 10);
  let total = 0;
  for (let i = 0, n = 1; n * sr <= pcm.length * 10; n++) {
    const end = Math.round(n * sr / 10);
    for (; i < end; i++) {
      const y = highPass(shelf(pcm[i]));
      total += y * y;
    }
    prefix.push(total);
    if (n < 4) continue;
    const power = (total - prefix[n - 4]) / (0.4 * sr);
    if (power >= absolute) blocks.push(power);
  }
  if (!blocks.length) return null;
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const gate = mean(blocks) / 10;
  return Math.round(10 * (-0.691 + 10 * Math.log10(mean(blocks.filter((p) => p >= gate))))) / 10;
}

function bucket() {
  return { low: 0, mid: 0, high: 0, voiced: 0, frames: 0, envelope: [] as number[], offbeats: [] as number[] };
}

/** Reuse each onset FFT. A lead-vocal proxy requires sustained harmonic stacks
 * in the voice register, prominent mids and syllabic modulation. It can also
 * flag a melodic instrument, so the fallback is a short join, never a mute. */
export function measureWindows() {
  const bins: ReturnType<typeof bucket>[] = [];
  const lows: number[] = [], mids: number[] = [], highs: number[] = [], times: number[] = [];
  const observe = (seconds: number, mag: Float64Array, hz: number) => {
    const index = Math.floor(seconds * 1000 / WINDOW_MS);
    const b = bins[index] ??= bucket();
    let lo = 0, mid = 0, hi = 0, peak = 0;
    for (let k = 1; k < mag.length; k++) {
      const power = mag[k] ** 2;
      if (k * hz < 180) lo += power;
      else if (k * hz < 3000) mid += power;
      else hi += power;
      if (k * hz >= 100 && k * hz <= 480 && mag[k] > mag[peak]) peak = k;
    }
    times.push(seconds * 1000);
    lows.push(Math.sqrt(lo));
    mids.push(Math.sqrt(mid));
    highs.push(Math.sqrt(hi));
    b.frames++;
    const level = Math.sqrt(lo + mid + hi);
    b.envelope.push(Math.sqrt(mid));
    if (!level) return;
    b.low += Math.sqrt(lo) / level;
    b.mid += Math.sqrt(mid) / level;
    b.high += Math.sqrt(hi) / level;
    if (!peak || Math.sqrt(mid) < 0.48 * level || mag[peak] < 0.12 * level) return;
    let harmonics = 0;
    for (let h = 2; h <= 6; h++) {
      const k = h * peak, r = Math.ceil(h / 2);
      for (let j = k - r; j <= k + r; j++) {
        if (mag[j] >= level * 0.055 && mag[j] > mag[j - 1] && mag[j] >= mag[j + 1]) {
          harmonics++;
          break;
        }
      }
    }
    if (harmonics >= 2) b.voiced++;
  };

  function attacks(level: number[]) {
    const rise = level.map((v, i) => Math.max(0, v - (level[i - 1] ?? v)));
    const threshold = 2.5 * rise.reduce((s, v) => s + v, 0) / Math.max(1, rise.length);
    const peaks: number[] = [];
    for (let i = 1; i < rise.length - 1; i++) {
      if (rise[i] > threshold && rise[i] >= rise[i - 1] && rise[i] > rise[i + 1]) peaks.push(i);
    }
    return peaks;
  }

  // Strong swung hats can win the broadband phase search. Accept a bass
  // reference only when repeated low attacks agree over most of the track.
  function kickOffset(bpm: number, fallback: number) {
    const period = 60000 / bpm;
    const kicks = attacks(lows);
    const beats = (times.at(-1) ?? 0) / period;
    if (kicks.length < Math.max(6, beats * 0.65) || kicks.length > beats * 1.4) return fallback;
    let x = 0, y = 0;
    for (const i of kicks) {
      const angle = times[i] * 2 * Math.PI / period;
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    if (Math.hypot(x, y) < 0.85 * kicks.length) return fallback;
    return Math.round((Math.atan2(y, x) * period / (2 * Math.PI) + period) % period);
  }

  function finish(pcm: Float32Array, sr: number, fps: number, bpm: number | null, offset: number | null): MixProfile {
    if (bpm && offset != null) {
      const recordOffbeats = (peaks: number[], leadMs: number) => {
        for (const i of peaks) {
          const ms = times[i] + leadMs;
          const beat = (ms - offset) * bpm / 60000;
          const phase = beat - Math.floor(beat);
          const target = bins[Math.floor(ms / WINDOW_MS)];
          if (!target) continue;
          // 8th-note offbeats (0.50 straight -> 0.667 triplet) and 16th-note subdivisions
          // (0.25 -> 0.333, 0.75 -> 0.833) capture both house/breakbeat 8th and hip-hop/garage 16th shuffle.
          if (phase >= 0.42 && phase <= 0.71) target.offbeats.push(clamp((phase - 0.5) * 6));
          else if (phase >= 0.21 && phase <= 0.37) target.offbeats.push(clamp((phase - 0.25) * 12));
          else if (phase >= 0.72 && phase <= 0.87) target.offbeats.push(clamp((phase - 0.75) * 12));
        }
      };
      // The short high-frequency transient peaks earlier in a Hann frame than a kick.
      recordOffbeats(attacks(highs), 10);
      // Fall back to mid-band (snare/percussion) transients for windows without hi-hat evidence.
      const midPeaks = attacks(mids);
      for (const i of midPeaks) {
        const ms = times[i] + 5;
        const target = bins[Math.floor(ms / WINDOW_MS)];
        if (!target || target.offbeats.length >= 3) continue;
        const beat = (ms - offset) * bpm / 60000;
        const phase = beat - Math.floor(beat);
        if (phase >= 0.42 && phase <= 0.71) target.offbeats.push(clamp((phase - 0.5) * 6));
        else if (phase >= 0.21 && phase <= 0.37) target.offbeats.push(clamp((phase - 0.25) * 12));
        else if (phase >= 0.72 && phase <= 0.87) target.offbeats.push(clamp((phase - 0.75) * 12));
      }
    }
    const lufs = monoLufs(pcm, sr);
    const winSamples = Math.max(1, Math.round(sr * WINDOW_MS / 1000));
    const windowDb = bins.map((_, idx) => {
      const start = idx * winSamples;
      const end = Math.min(pcm.length, start + winSamples);
      if (end <= start) return -120;
      let sumSq = 0;
      for (let i = start; i < end; i++) sumSq += pcm[i] * pcm[i];
      return 10 * Math.log10(sumSq / (end - start) + 1e-12);
    });
    const maxDb = windowDb.reduce((m, d) => Math.max(m, d), -120);
    const refDb = lufs != null ? Math.max(lufs, maxDb - 6) : maxDb;
    const windows = bins.map((b, idx): MixWindow => {
      let sum = 0, diff = 0;
      const lag = Math.round(0.125 * fps);
      for (let i = lag; i < b.frames; i++) {
        sum += b.envelope[i] + b.envelope[i - lag];
        diff += Math.abs(b.envelope[i] - b.envelope[i - lag]);
      }
      const modulation = diff / (sum || 1);
      const vocal = clamp(b.voiced / (0.55 * b.frames)) * clamp((modulation - 0.035) / 0.16);
      const swing = b.offbeats.length < 3 ? -1 : percent(b.offbeats.reduce((s, x) => s + x, 0) / b.offbeats.length);
      // Scale band shares by window loudness relative to the track's body so quiet intros/outros
      // report low density instead of looking as busy as a full-level drop.
      const rms = maxDb <= -90 ? 0 : clamp((windowDb[idx] - (refDb - 24)) / 24);
      const weight = 0.2 + 0.8 * rms;
      const scale = rms <= 0 ? 0 : weight;
      return [
        percent((b.low / b.frames) * scale),
        percent((b.mid / b.frames) * scale),
        percent((b.high / b.frames) * scale),
        percent(vocal * (rms > 0.05 ? 1 : 0)),
        swing,
        percent(rms),
      ];
    });
    return { windows, lufs };
  }
  return { observe, finish, kickOffset };
}
