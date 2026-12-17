import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TrackAnalysis } from '@mediamax/shared';
import { overlap, type MixWindow } from '../src/services/dj/djOverlap.ts';
import { compatibilityScore, planTransition, transitionOptions } from '../src/services/dj/mix.ts';
import { analysePcm } from '../src/services/dj/analysis.ts';
import { monoLufs } from '../src/services/dj/mixProfile.ts';

const track = (vocal = 0, swing = -1): TrackAnalysis => ({
  itemId: 'x', bpm: 120, bpmConfidence: 0.95, beatOffsetMs: 0, downbeatMs: 0,
  cueInMs: 0, cueOutMs: 160000, durationMs: 160000, camelot: '8A', key: 'A minor', timbre: null,
  energy: 0.5, introEndMs: 32000, outroStartMs: 128000, loudnessDb: -15, analyzedAt: '',
  mixProfile: { lufs: -15, windows: Array.from({ length: 80 }, (): MixWindow => [35, 55, 30, vocal, swing]) },
});

test('a delayed vocal enters during the overlap in incoming source time', () => {
  const a = track(95), b = track();
  b.mixProfile!.windows[4][3] = 90;
  assert.equal(overlap(a, b, 128000, 0, 8000, 1)?.vocals, false);
  assert.equal(overlap(a, b, 128000, 0, 8000, 1.05)?.vocals, true);
  assert.equal(overlap(a, b, 128000, 0, 8000, 0.95)?.vocals, false);
  assert.equal(overlap(a, null, 0, 0, 8000, 1), null);
});

test('select clean bars first, then a short cut when both leads or incompatible grooves persist', () => {
  const a = track(95), b = track(95);
  const cut = planTransition(a, 160000, b, { preference: 'smooth' });
  assert.deepEqual([cut.style, cut.crossfadeMs, cut.tempoRatio, cut.fx], ['cut', 400, 1, 'none']);
  assert.equal(planTransition(track(0, 5), 160000, track(0, 96)).style, 'cut');
  for (let i = 8; i < 24; i++) b.mixProfile!.windows[i][3] = 0;
  const clean = planTransition(a, 160000, b);
  assert.equal(clean.style, 'blend');
  assert.equal(clean.mixInMs, 16000);
  assert.equal(clean.crossfadeMs, 32000);
  assert.equal(clean.mixOutMs % 2000, 0);
  assert.equal(planTransition(a, 160000, { ...b, mixProfile: null }).style, 'blend');
});

test('BPM and actual playback speed both fit, with half/double and explicit overrides', () => {
  const join = (a: number, b: number, maxStretch?: number) =>
    planTransition({ ...track(), bpm: a }, 160000, { ...track(), bpm: b }, { maxStretch });
  assert.equal(transitionOptions(null, undefined).maxStretch, 0.06);
  assert.notEqual(join(100, 94).style, 'blend');
  assert.notEqual(join(100, 106.1).style, 'blend');
  assert.equal(join(100, 106).style, 'blend');
  assert.equal(join(100, 94, 0.08).style, 'blend');
  assert.equal(join(140, 70).tempoRatio, 1);
  assert.equal(join(70, 140).style, 'blend');
});

test('musical score weights and harmonic opt-out', () => {
  assert.equal(compatibilityScore(1, 1, 1, 1, 1), 100);
  assert.equal(compatibilityScore(0, 1, 1, 1, 1, false), 100);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => compatibilityScore(+(i === 0), +(i === 1), +(i === 2), +(i === 3), +(i === 4))), [30, 25, 20, 15, 10]);
});

test('analysis separates modulated harmonic leads from steady tones, bass and silence', () => {
  const rate = 11025;
  const pcm = Float32Array.from({ length: rate * 8 }, (_, i) => {
    const t = i / rate, w = 2 * Math.PI * t;
    const tone = Math.sin(220 * w) + 0.5 * Math.sin(440 * w) + 0.3 * Math.sin(660 * w);
    return t < 2 ? 0.1 * tone * (1 + 0.8 * Math.sin(4 * w)) : t < 4 ? 0.1 * tone : t < 6 ? 0.1 * Math.sin(55 * w) : 0;
  });
  const [lead, steady, bass, silence] = analysePcm(pcm).mixProfile.windows;
  assert.ok(lead[3] >= 65 && steady[3] < 65 && bass[3] < 65 && silence[3] < 65);
  assert.ok(bass[0] > bass[1] && steady[1] > steady[0]);
  assert.equal(monoLufs(new Float32Array(rate), rate), null);
  const ref = Float32Array.from({ length: rate * 2 }, (_, i) => 0.1 * Math.sin(2 * Math.PI * 1000 * i / rate));
  assert.ok(Math.abs(monoLufs(ref, rate)! + 23) < 0.3);
});

test('loud swung hats do not become the kick grid or blend against straight drums', () => {
  const sr = 11025;
  for (const bpm of [95, 120, 140]) {
    const beat = 60 / bpm;
    const pair = [0.5, 2 / 3].map((swing) => {
      let seed = 42;
      const pcm = Float32Array.from({ length: sr * 40 }, (_, i) => {
        const t = i / sr, kick = t % beat, hat = (t + beat * (1 - swing)) % beat;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return 0.58 * Math.sin(2 * Math.PI * 62 * kick) * Math.exp(-20 * kick) + 0.25 * (seed / 2 ** 31 - 1) * Math.exp(-62 * hat);
      });
      const a = analysePcm(pcm);
      const phase = a.beatOffsetMs! % (1000 * beat);
      assert.ok(Math.min(phase, 1000 * beat - phase) < 35, String(phase));
      return { ...track(), ...a, camelot: '8A' };
    });
    assert.equal(planTransition(pair[0], 40000, pair[1]).style, 'cut');
    assert.equal(planTransition(pair[0], 40000, pair[0]).style, 'blend');
  }
});
