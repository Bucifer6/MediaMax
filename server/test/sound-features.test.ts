// Sound measurements: each feature must move the right way on synthetic audio with a known cause.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXCERPT_SECONDS, SOUND_DIM, SOUND_FEATURES, excerptFeatures, excerptWindows, rhythm, sliceExcerpts, soundVector, soundVectorAsync } from '../src/services/dj/sound.ts';
import { zeroNonFinite } from '../src/services/dj/dsp.ts';

const R = 11025;
const f = (v: number[], name: string) => v[SOUND_FEATURES.indexOf(name)];
const measure = (pcm: Float32Array) => {
  const v = soundVector([pcm], R);
  assert.ok(v, 'expected a vector');
  return v;
};
const rng = (seed = 1) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
const kick = (p: number) => (p >= 0 ? 0.7 * Math.sin(2 * Math.PI * (48 * p + 5 * (1 - Math.exp(-25 * p)))) * Math.exp(-9 * p) : 0);

/** Kick on every beat plus noise hats whose offset from the beat is `hatAt` (fraction of a beat). */
function groove(bpm: number, hatAt: number, seconds = 24) {
  const B = 60 / bpm;
  const rnd = rng(7);
  const pcm = new Float32Array(R * seconds);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / R;
    pcm[i] = kick(t % B) + 0.25 * rnd() * Math.exp(-90 * ((t - hatAt * B + B) % B));
  }
  return pcm;
}
/** Kick at random times (about 2.2 per second) and hats at random times. */
function clicks(seconds = 24) {
  const rnd = rng(11);
  const pcm = new Float32Array(R * seconds);
  const hits: number[] = [];
  for (let t = 0.3; t < seconds - 0.5; t += 0.2 + 0.5 * (rnd() + 1)) hits.push(t);
  for (const h of hits) {
    for (let i = Math.round(h * R); i < Math.min(pcm.length, Math.round((h + 0.4) * R)); i++) pcm[i] += kick(i / R - h);
  }
  return pcm;
}
const chord = (root: number, seconds = 12) => {
  const pcm = new Float32Array(R * seconds);
  const notes = [0, 4, 7].map((s) => root * Math.pow(2, s / 12));
  for (let i = 0; i < pcm.length; i++) {
    let v = 0;
    for (const n of notes) for (let h = 1; h <= 3; h++) v += (0.12 / h) * Math.sin(2 * Math.PI * n * h * (i / R));
    pcm[i] = v;
  }
  return pcm;
};
/** Band-limited (300–3400 Hz) noise-like partials, amplitude modulated at 5 Hz like syllables. */
function syllables(seconds = 20) {
  const rnd = rng(5);
  const parts = Array.from({ length: 60 }, (_, i) => ({ f: 300 + i * 51.7, ph: rnd() * Math.PI }));
  const pcm = new Float32Array(R * seconds);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / R;
    let v = 0;
    for (const p of parts) v += Math.sin(2 * Math.PI * p.f * t + p.ph);
    pcm[i] = 0.03 * v * (0.5 + 0.5 * Math.sin(2 * Math.PI * 5 * t));
  }
  return pcm;
}
function bassAndHats(seconds = 20) {
  const rnd = rng(3);
  const pcm = new Float32Array(R * seconds);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / R;
    pcm[i] = 0.5 * Math.sin(2 * Math.PI * 60 * t) + 0.1 * rnd() * Math.exp(-80 * ((t + 0.25) % 0.5));
  }
  return pcm;
}

test('SOUND_FEATURES has 58 unique names and soundVector gives 58 finite numbers', () => {
  assert.equal(SOUND_FEATURES.length, 58);
  assert.equal(SOUND_DIM, 58);
  assert.equal(new Set(SOUND_FEATURES).size, 58);
  const v = measure(groove(120, 0.5));
  assert.equal(v.length, 58);
  assert.ok(v.every(Number.isFinite));
  assert.equal(excerptFeatures(groove(120, 0.5), R)!.length, 55);
});

test('silence and audio under 5 s give null', () => {
  assert.equal(soundVector([new Float32Array(R * 20)], R), null);
  assert.equal(excerptFeatures(new Float32Array(R * 20), R), null);
  assert.equal(excerptFeatures(groove(120, 0.5, 4), R), null);
  assert.equal(soundVector([], R), null);
});

test('drums are more percussive than a sustained chord', () => {
  const drums = measure(groove(120, 0.5));
  const sustained = measure(chord(261.63));
  console.log(`percussive_share drums ${f(drums, 'percussive_share').toFixed(3)} chord ${f(sustained, 'percussive_share').toFixed(3)}`);
  assert.ok(f(drums, 'percussive_share') > f(sustained, 'percussive_share') + 0.3);
});

test('a steady kick has a clearer, steadier pulse than random clicks', () => {
  const steady = measure(groove(120, 0.5));
  const random = measure(clicks());
  console.log(`pulse_clarity ${f(steady, 'pulse_clarity').toFixed(3)} vs ${f(random, 'pulse_clarity').toFixed(3)}, tempo_stability ${f(steady, 'tempo_stability').toFixed(3)} vs ${f(random, 'tempo_stability').toFixed(3)}`);
  assert.ok(f(steady, 'pulse_clarity') > f(random, 'pulse_clarity'));
  assert.ok(f(steady, 'tempo_stability') > f(random, 'tempo_stability'));
});

test('swung hats score more swing than straight hats, at every tempo', () => {
  const rows: string[] = [];
  const results = [90, 100, 110, 120, 128, 140].map((bpm) => {
    const straight = f(measure(groove(bpm, 1 / 2)), 'swing');
    const swung = f(measure(groove(bpm, 2 / 3)), 'swing');
    rows.push(`${bpm}: straight ${straight.toFixed(3)} swung ${swung.toFixed(3)}`);
    return { bpm, straight, swung };
  });
  console.log(`swing by tempo: ${rows.join('; ')}`);
  for (const r of results) assert.ok(r.swung > r.straight + 0.1, `${r.bpm} BPM: straight ${r.straight}, swung ${r.swung}`);
});

test('voice-band syllables raise vocal presence and modulation', () => {
  const voice = measure(syllables());
  const bass = measure(bassAndHats());
  console.log(`vocal_band_share ${f(voice, 'vocal_band_share').toFixed(3)} vs ${f(bass, 'vocal_band_share').toFixed(3)}, vocal_modulation ${f(voice, 'vocal_modulation').toFixed(3)} vs ${f(bass, 'vocal_modulation').toFixed(3)}`);
  assert.ok(f(voice, 'vocal_band_share') > f(bass, 'vocal_band_share'));
  assert.ok(f(voice, 'vocal_modulation') > f(bass, 'vocal_modulation'));
});

test('loud/quiet alternation has more dynamic range than a steady tone', () => {
  const tone = new Float32Array(R * 20);
  const swell = new Float32Array(R * 20);
  for (let i = 0; i < tone.length; i++) {
    const s = Math.sin(2 * Math.PI * 440 * (i / R));
    tone[i] = 0.3 * s;
    swell[i] = (Math.floor(i / R) % 2 ? 0.02 : 0.5) * s;
  }
  const a = f(measure(swell), 'dynamic_range');
  const b = f(measure(tone), 'dynamic_range');
  console.log(`dynamic_range alternating ${a.toFixed(3)} steady ${b.toFixed(3)}`);
  assert.ok(a >= b + 0.2);
});

test('chroma statistics do not depend on the key', () => {
  const c = measure(chord(261.63));
  const fs = measure(chord(261.63 * Math.pow(2, 6 / 12)));
  for (const name of ['chroma_peak', 'chroma_entropy', 'chroma_flux', 'key_clarity']) {
    console.log(`${name}: C ${f(c, name).toFixed(3)} F# ${f(fs, name).toFixed(3)}`);
    assert.ok(Math.abs(f(c, name) - f(fs, name)) <= 0.05, name);
  }
});

test('excerptWindows', () => {
  assert.deepEqual(excerptWindows(300_000), [45_000, 135_000, 225_000].map((startMs) => ({ startMs, lengthMs: 30_000 })));
  assert.deepEqual(excerptWindows(100_000), [{ startMs: 0, lengthMs: 100_000 }]);
  const w = excerptWindows(125_000);
  assert.equal(w.length, 3);
  for (const x of w) assert.ok(x.startMs >= 0 && x.startMs + x.lengthMs <= 125_000, JSON.stringify(x));
  assert.equal(EXCERPT_SECONDS, 30);
});

test('sliceExcerpts clamps to the decoded length', () => {
  const pcm = new Float32Array(R * 15 * 60);
  const slices = sliceExcerpts(pcm, R, 20 * 60_000);
  assert.ok(slices.length >= 1);
  for (const s of slices) assert.ok(s.byteOffset / 4 + s.length <= pcm.length);
  assert.equal(sliceExcerpts(pcm, R, 100_000).length, 1);
  // An unknown duration (0) is the decoded length: 15 min of PCM gives three excerpts, 40 s one whole window.
  assert.equal(sliceExcerpts(pcm, R, 0).length, 3);
  assert.equal(sliceExcerpts(new Float32Array(R * 40), R, 0)[0].length, R * 40);
});

test('three 30 s excerpts are measured in under 3 s', () => {
  const ex = [groove(120, 0.5, 30), groove(100, 2 / 3, 30), chord(220, 30)];
  const t0 = performance.now();
  const v = soundVector(ex, R);
  const ms = performance.now() - t0;
  console.log(`soundVector of three 30 s excerpts: ${ms.toFixed(0)} ms`);
  assert.ok(v && v.length === 58);
  assert.ok(ms < 3000, `${ms.toFixed(0)} ms`);
});

test('soundVectorAsync gives the same vector and lets other work run between excerpts', async () => {
  const ex = [groove(120, 0.5, 30), groove(100, 2 / 3, 30), chord(220, 30)];
  let ticks = 0;
  let on = true;
  const tick = () => {
    if (!on) return;
    ticks++;
    setImmediate(tick);
  };
  setImmediate(tick);
  const v = await soundVectorAsync(ex, R);
  on = false;
  assert.deepEqual(v, soundVector(ex, R));
  assert.ok(ticks >= 3, `other work ran ${ticks} time(s) during the measurement`);
  assert.equal(await soundVectorAsync([], R), null);
});

/* Security: corrupt or crafted float audio (NaN/Inf samples) must never hang the measurement (it froze the server). */

test('a flat onset envelope gives the default rhythm at once', () => {
  const t0 = performance.now();
  for (const len of [2000, 5168]) {
    assert.deepEqual(rhythm(new Float64Array(len), 11025 / 256), { pulse: 0, stability: 0, swing: 0.5 });
    assert.deepEqual(rhythm(new Float64Array(len).fill(3), 11025 / 256), { pulse: 0, stability: 0, swing: 0.5 });
  }
  assert.ok(performance.now() - t0 < 1000);
});

test('NaN and Inf samples give null or a finite vector, quickly', async () => {
  const tone = (i: number) => 0.5 * Math.sin(i / 7);
  const cases: [string, (i: number) => number][] = [
    ['all NaN', () => NaN],
    ['all Inf', () => Infinity],
    ['NaN every 1024 samples', (i) => (i % 1024 ? tone(i) : NaN)],
    ['NaN every 4096 samples', (i) => (i % 4096 ? tone(i) : NaN)],
    ['one Inf', (i) => (i === 50_000 ? Infinity : tone(i))],
    ['-Inf every 3000 samples', (i) => (i % 3000 ? tone(i) : -Infinity)],
  ];
  for (const [name, gen] of cases) {
    const pcm = Float32Array.from({ length: R * 30 }, (_, i) => gen(i));
    const t0 = performance.now();
    const v = soundVector([pcm], R);
    const va = await soundVectorAsync([pcm], R);
    const ms = performance.now() - t0;
    assert.ok(ms < 5000, `${name}: ${ms.toFixed(0)} ms`);
    if (v) assert.ok(v.length === SOUND_DIM && v.every(Number.isFinite), name);
    assert.deepEqual(va, v, name);
  }
});

test('zeroNonFinite replaces NaN and Inf samples with 0 and counts them', () => {
  const pcm = Float32Array.from([0.5, NaN, -Infinity, 0.25, Infinity, -0.5]);
  assert.equal(zeroNonFinite(pcm), 3);
  assert.deepEqual([...pcm], [0.5, 0, 0, 0.25, 0, -0.5]);
  assert.equal(zeroNonFinite(new Float32Array(0)), 0);
});

test('a 2-minute song measured as one window: the same vector, with the event loop let in every few tens of ms', async () => {
  const ex = [groove(126, 0.5, 119)];
  let last = performance.now();
  let longest = 0;
  let ticks = 0;
  let on = true;
  const tick = () => {
    const t = performance.now();
    longest = Math.max(longest, t - last);
    last = t;
    ticks++;
    if (on) setImmediate(tick);
  };
  setImmediate(tick);
  const v = await soundVectorAsync(ex, R);
  await new Promise((r) => setImmediate(r));
  on = false;
  console.log(`one 119 s window: longest block ${longest.toFixed(0)} ms, ${ticks} turns of the event loop`);
  assert.deepEqual(v, soundVector(ex, R));
  assert.ok(ticks >= 10, `other work ran ${ticks} time(s)`);
  assert.ok(longest < 250, `longest block ${longest.toFixed(0)} ms`);
});
