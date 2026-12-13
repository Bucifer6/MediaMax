// The server's transition planner honours the Transition style: blend lengths per style (Smooth long, Auto medium,
// Energetic short, Minimal shortest), and Smooth's cut is a slow fade as long as its other fades, not 1.5 s.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DjPhrase, TrackAnalysis } from '@mediamax/shared';
import { planTransition } from '../src/services/dj/mix.ts';

const phrasesFor = (downbeat: number, bpm: number, spec: [DjPhrase['type'], number][]): DjPhrase[] => {
  const bar = 240000 / bpm;
  let t = downbeat;
  return spec.map(([type, bars]) => {
    const p = { startMs: Math.round(t), endMs: Math.round(t + bars * bar), type, bars, energy: type === 'drop' ? 1 : 0.5 };
    t += bars * bar;
    return p;
  });
};
const song = (bpm: number, spec: [DjPhrase['type'], number][], o: Partial<TrackAnalysis> = {}): TrackAnalysis => {
  const phrases = phrasesFor(180, bpm, spec);
  const end = phrases[phrases.length - 1].endMs;
  return {
    itemId: 'x', bpm, bpmConfidence: 0.9, beatOffsetMs: 180, downbeatMs: 180, key: null, camelot: '8A', energy: 0.6, loudnessDb: -9,
    cueInMs: 100, cueOutMs: end, introEndMs: phrases[0].endMs, outroStartMs: phrases[phrases.length - 1].startMs, durationMs: end + 1500,
    analyzedAt: '', timbre: null, phrases, ...o,
  };
};
const barsOf = (ms: number, bpm: number) => Math.round(ms / (240000 / bpm));
const house = { genresA: ['house'], genresB: ['house'] };

test('blend lengths follow the style: Smooth long, Auto up to 16 bars, Energetic 8, Minimal 4', () => {
  // 124 -> 126 BPM, 16-bar outro and intro (a typical house pair).
  const a = song(124, [['intro', 16], ['verse', 32], ['drop', 16], ['breakdown', 16], ['drop', 32], ['outro', 16]]);
  const b = song(126, [['intro', 16], ['verse', 32], ['drop', 16], ['breakdown', 16], ['drop', 32], ['outro', 16]], { camelot: '9A' });
  const at124 = Object.fromEntries((['smooth', 'auto', 'energetic', 'minimal'] as const).map((p) => [p, planTransition(a, a.durationMs, b, { preference: p, ...house })]));
  for (const t of Object.values(at124)) assert.equal(t.style, 'blend');
  assert.deepEqual(Object.fromEntries(Object.entries(at124).map(([p, t]) => [p, barsOf(t.crossfadeMs, 124)])), { smooth: 16, auto: 16, energetic: 8, minimal: 4 });
  assert.equal(at124.minimal.fx, 'none');
  assert.equal(at124.energetic.fx, 'bassSwap');
  // 170 BPM with 32-bar phrases (drum and bass): Smooth takes all 32 bars, Auto stops at 16.
  const spec: [DjPhrase['type'], number][] = [['intro', 32], ['verse', 32], ['drop', 32], ['breakdown', 16], ['drop', 32], ['outro', 32]];
  const da = song(170, spec);
  const db = song(170, spec, { camelot: '9A' });
  const at170 = Object.fromEntries((['smooth', 'auto', 'energetic', 'minimal'] as const).map((p) => [p, barsOf(planTransition(da, da.durationMs, db, { preference: p, genresA: ['drum and bass'], genresB: ['dnb'] }).crossfadeMs, 170)]));
  assert.deepEqual(at170, { smooth: 32, auto: 16, energetic: 8, minimal: 4 });
  // Short phrases still fit: an 8-bar outro and intro give Auto 8 bars, never less than Energetic.
  const sa = song(124, [['intro', 8], ['verse', 32], ['drop', 32], ['verse', 32], ['outro', 8]]);
  const sb = song(124, [['intro', 8], ['verse', 32], ['drop', 32], ['verse', 32], ['outro', 8]], { camelot: '9A' });
  assert.equal(barsOf(planTransition(sa, sa.durationMs, sb, house).crossfadeMs, 124), 8);
});

test('Smooth: a cut (keys clash, tempos far apart) is a slow fade as long as Smooth\'s fades, not 1.5 s', () => {
  const a = song(128, [['intro', 16], ['verse', 32], ['drop', 32], ['breakdown', 16], ['drop', 16], ['outro', 16]]);
  const b = song(90, [['intro', 16], ['verse', 32], ['drop', 32], ['outro', 16]], { camelot: '3B' });
  const smooth = planTransition(a, a.durationMs, b, { preference: 'smooth', genresA: ['pop'], genresB: ['hip-hop'] });
  assert.equal(smooth.style, 'cut');
  assert.equal(smooth.fx, 'filter');
  assert.ok(smooth.crossfadeMs >= 7000, `smooth cut ${smooth.crossfadeMs} ms`);
  assert.ok(smooth.mixOutMs + smooth.crossfadeMs <= a.cueOutMs + 1, 'inside the outgoing track');
  // Auto and Energetic still echo out (2 bars); with no beat to time an echo, Auto's cut stays a short plain one.
  for (const preference of ['auto', 'energetic'] as const) {
    const t = planTransition(a, a.durationMs, b, { preference, genresA: ['pop'], genresB: ['hip-hop'] });
    assert.deepEqual([t.style, t.fx], ['cut', 'echo'], preference);
    assert.ok(Math.abs(t.crossfadeMs - 2 * (240000 / 128)) < 2);
  }
  const noBeat = { ...a, bpm: null, bpmConfidence: 0, downbeatMs: null, beatOffsetMs: null, phrases: null };
  const autoNoBeat = planTransition(noBeat, noBeat.durationMs, b);
  assert.deepEqual([autoNoBeat.style, autoNoBeat.fx, autoNoBeat.crossfadeMs], ['cut', 'none', 1500]);
  const smoothNoBeat = planTransition(noBeat, noBeat.durationMs, b, { preference: 'smooth' });
  assert.deepEqual([smoothNoBeat.style, smoothNoBeat.fx], ['cut', 'none']);
  assert.ok(smoothNoBeat.crossfadeMs >= 7000, `smooth plain cut ${smoothNoBeat.crossfadeMs} ms`);
});
