import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TrackAnalysis } from '@mediamax/shared';
import { analysePcm } from '../src/services/dj/analysis.ts';
import { bestKeyShift, camelotShift } from '../src/services/dj/dsp.ts';
import { planTransition, reducePlan } from '../src/services/dj/mix.ts';
import { detectPhrases } from '../src/services/dj/phrases.ts';
import { buildTransitionGraph } from '../src/services/dj/render.ts';

const baseTrack = (over: Partial<TrackAnalysis> = {}): TrackAnalysis => ({
  bpm: 124,
  bpmConfidence: 0.9,
  beatOffsetMs: 0,
  downbeatMs: 0,
  key: 'A',
  mode: 'minor',
  camelot: '8A',
  keyConfidence: 0.85,
  energy: 0.72,
  danceability: 0.8,
  loudnessDb: -10,
  cueInMs: 0,
  cueOutMs: 240_000,
  introEndMs: 32_000,
  outroStartMs: 208_000,
  durationMs: 240_000,
  version: 6,
  ...over,
});

test('camelotShift and bestKeyShift resolve ±1 and ±2 semitone shifts and refuse >2 semitones', () => {
  // +1 semitone adds 7 on the Camelot wheel (mod 12): 8A -> 3A; -1 semitone adds 5: 3A -> 8A.
  assert.equal(camelotShift('8A', 1), '3A');
  assert.equal(camelotShift('3A', -1), '8A');
  assert.equal(camelotShift('8A', 2), '10A');
  assert.equal(camelotShift('8A', 0), '8A');
  // 8A -> 3A is a clash raw, but shifting B down 1 semitone brings it to exact match 8A.
  const one = bestKeyShift('8A', '3A', 2);
  assert.equal(one.semitones, -1);
  assert.equal(one.match, 'perfect');
  assert.equal(one.shifted, '8A');
  // 8A -> 10A is +2 semitones away (energy boost raw), shifting B down 2 semitones brings it to 8A.
  const two = bestKeyShift('8A', '10A', 2);
  assert.equal(two.semitones, -2);
  assert.equal(two.match, 'perfect');
  // 8A -> 5B cannot be pulled into compatibility (7A/8A/9A/8B) within ±2 semitones.
  const far = bestKeyShift('8A', '5B', 2);
  assert.equal(far.semitones, 0);
  assert.equal(far.match, 'clash');
});

test('planTransition applies ±1..±2 semitone key shift only when allowKeyShift is enabled, and reducePlan strips it when pitch=false', () => {
  const a = baseTrack({ camelot: '8A' });
  const b = baseTrack({ camelot: '3A' });
  const plain = planTransition(a, 240_000, b);
  assert.equal(plain.pitchShiftSemitones, undefined);
  assert.equal(plain.keyMatch, 'clash');
  const shifted = planTransition(a, 240_000, b, { allowKeyShift: true });
  assert.equal(shifted.pitchShiftSemitones, -1);
  assert.equal(shifted.keyMatch, 'perfect');
  const reduced = reducePlan(shifted, { pitch: false });
  assert.equal(reduced.pitchShiftSemitones, undefined);
  assert.ok(reduced.reduced?.includes('pitch'));
});

test('buildTransitionGraph applies pitchShiftSemitones via rubberband or asetrate fallback', () => {
  const tr = planTransition(baseTrack({ camelot: '8A' }), 240_000, baseTrack({ camelot: '3A' }), { allowKeyShift: true });
  assert.equal(tr.pitchShiftSemitones, -1);
  const rb = buildTransitionGraph(tr, { rubberband: true });
  assert.match(rb.graph, /rubberband@tb=tempo=[\d.]+:pitch=0\.94387/);
  const fb = buildTransitionGraph(tr, { rubberband: false });
  assert.match(fb.graph, /asetrate=41625,aresample=44100,atempo@tb=1\.05947/);
});

test('analysePcm weights mixProfile band densities by loudness, emits per-window RMS, and detects 16th-note swing', () => {
  const sr = 11025;
  const secs = 16;
  const pcm = new Float32Array(sr * secs);
  // First 8 s: loud bass+mid body; last 8 s: very quiet outro (-30 dB).
  for (let i = 0; i < pcm.length; i++) {
    const t = i / sr;
    const amp = t < 8 ? 0.5 : 0.015;
    pcm[i] = amp * (Math.sin(2 * Math.PI * 100 * t) + 0.5 * Math.sin(2 * Math.PI * 900 * t));
  }
  const prof = analysePcm(pcm).mixProfile;
  assert.ok(prof && prof.windows.length === 8);
  assert.equal(prof.windows[0].length, 6, '6th element holds per-window RMS');
  const loud = prof.windows[1];
  const quiet = prof.windows[6];
  assert.ok(loud[0] > quiet[0] * 3, `loud low density (${loud[0]}) should far exceed quiet tail (${quiet[0]})`);
  assert.ok((loud[5] ?? 0) > (quiet[5] ?? 0) * 3, `loud RMS (${loud[5]}) should far exceed quiet tail (${quiet[5]})`);

  // Synthesize a 120 BPM kick + swung 16th-note hi-hat groove (beats at 0, swung 16ths at 0.33 and 0.83).
  const swingPcm = new Float32Array(sr * 16);
  const beatSamples = Math.round(sr * 0.5);
  for (let b = 0; b < 32; b++) {
    const kickStart = b * beatSamples;
    for (let k = 0; k < 400 && kickStart + k < swingPcm.length; k++) {
      swingPcm[kickStart + k] += 0.7 * Math.exp(-k / 90) * Math.sin(2 * Math.PI * 65 * (k / sr));
    }
    for (const frac of [0.33, 0.83]) {
      const start = Math.round((b + frac) * beatSamples);
      for (let k = 0; k < 160 && start + k < swingPcm.length; k++) {
        swingPcm[start + k] += 0.35 * Math.exp(-k / 35) * Math.sin(2 * Math.PI * 4200 * (k / sr));
      }
    }
  }
  const swung = analysePcm(swingPcm).mixProfile;
  assert.ok(swung);
  const measured = swung.windows.map((w) => w[4]).filter((s) => s >= 0);
  assert.ok(measured.length >= 2, '16th-note swing windows produced swing readings');
  assert.ok(measured.some((s) => s >= 60), `expected high swing reading on triplet 16th groove, got ${JSON.stringify(measured)}`);
});

test('detectPhrases labels a cold-start recurring drop as drop instead of fake intro', () => {
  const sr = 11025;
  const bpm = 120; // 1 bar = 2 s, 8 bars = 16 s
  const dur = 64; // 4 x 8-bar sections
  const pcm = new Float32Array(sr * dur);
  // Sections 0 (0-16s) and 2 (32-48s): identical high-energy full drop; section 1 (16-32s): quiet breakdown; section 3 (48-64s): quiet outro.
  for (let i = 0; i < pcm.length; i++) {
    const t = i / sr;
    const isDrop = t < 16 || (t >= 32 && t < 48);
    const amp = isDrop ? 0.6 : 0.08;
    pcm[i] = amp * (Math.sin(2 * Math.PI * 80 * t) + 0.5 * Math.sin(2 * Math.PI * 600 * t) + 0.3 * Math.sin(2 * Math.PI * 3000 * t));
  }
  const p = detectPhrases(pcm, sr, bpm, 0);
  assert.ok(p && p.phrases.length >= 3);
  assert.equal(p.phrases[0].type, 'drop', `cold-start recurring loud section should be 'drop', got '${p.phrases[0].type}'`);
  assert.equal(p.phrases[p.phrases.length - 1].type, 'outro');
});
