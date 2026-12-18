// Server-rendered DJ transitions: clip planning and the ClipRunner state machine (src/player/serverClip.ts, pure).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  aToClip, bToClip, CLIP_JUMP_MS, ClipJumpWatch, clipGain, clipLabel, clipSource, clipMatches, clipMix, clipPlans, clipRequestDue, clipPreloadPlan, clipToA, clipToB, clipWorthIt, songOffset, ClipRunner, CLIP_CAPS, CLIP_CROSS_MS, CLIP_SEEK_SETTLE_MS, CLIP_STALL_MS,
} from '../src/player/serverClip.ts';
import { AUTOMIX_MAX_STRETCH, automixAction, automixLabel, phonePlan } from '../src/player/automix.ts';
import { t as tx } from '../src/i18n/index.ts';

const item = (id) => ({ id, type: 'track', title: id, durationMs: 240000, parentId: null, index: null });
const ana = (id, bpm, extra = {}) => ({
  itemId: id, bpm, bpmConfidence: 0.9, beatOffsetMs: 120, downbeatMs: 120, timbre: null, key: null, camelot: '8A', energy: 0.6, loudnessDb: -9,
  cueInMs: 120, cueOutMs: 238000, introEndMs: null, outroStartMs: null, durationMs: 240000, analyzedAt: '', phrases: null, ...extra,
});
const fade = (extra = {}) => ({ mixOutMs: 200000, mixInMs: 500, crossfadeMs: 6000, tempoRatio: 1, style: 'fade', keyMatch: 'unknown', bpmDelta: null, ...extra });
const blend = (extra = {}) => fade({ style: 'blend', crossfadeMs: 16000, tempoRatio: 1.04, fx: 'bassSwap', swapAtMs: 8000, beatMs: 480, ...extra });

const T = { aStartMs: 194000, leadMs: 6000, transitionMs: 12000, totalMs: 26000, ratio: 1.04, bStartMs: 500 };

test('clip time maps to A and B and back (ratio 1.04)', () => {
  assert.equal(clipToA(T, 1000), 195000);
  assert.equal(aToClip(T, 195000), 1000);
  assert.equal(clipToB(T, 6000), 500);
  assert.equal(clipToB(T, 16000), 500 + 10000 * 1.04);
  for (const c of [6000, 9000, 20000]) assert.ok(Math.abs(bToClip(T, clipToB(T, c)) - c) < 1e-6);
  for (const a of [194000, 197000]) assert.equal(clipToA(T, aToClip(T, a)), a);
});

test('clipWorthIt: plain fades are not, blends and effects are', () => {
  assert.equal(clipWorthIt(null), false);
  assert.equal(clipWorthIt(fade()), false);
  assert.equal(clipWorthIt(fade({ fx: 'none' })), false);
  assert.equal(clipWorthIt(blend()), true);
  assert.equal(clipWorthIt(fade({ style: 'cut', fx: 'echo' })), true);
});

test('clipPlans: a key-shifted blend gives a clip without pitch shift, the fallback is today\'s phonePlan', () => {
  const a = item('a'), b = item('b'), aa = ana('a', 124), ab = ana('b', 126);
  const raw = blend({ pitchShiftSemitones: 1 });
  const { clip, fallback } = clipPlans(raw, a, aa, b, ab, 'auto');
  assert.ok(clip);
  assert.equal(clip.pitchShiftSemitones, undefined);
  assert.equal(clip.style, 'blend');
  assert.deepEqual(fallback, phonePlan(raw, a, aa, b, ab, 'auto'));
  assert.deepEqual(CLIP_CAPS, { tempo: true, eq: true, filter: true, echo: true, pitch: false });
});

test('clipPlans: a plain fade needs no clip, but still has a fallback', () => {
  const { clip, fallback } = clipPlans(fade(), item('a'), ana('a', 124), item('b'), ana('b', 126), 'auto');
  assert.equal(clip, null);
  assert.ok(fallback);
});

test('clipPlans, DJ screen (musicRules false): no music rules, stretch past the limit is no clip', () => {
  const a = item('a'), b = item('b'), aa = ana('a', 124), ab = ana('b', 126);
  const raw = blend({ pitchShiftSemitones: 2, mixInMs: 90000 });
  const dj = clipPlans(raw, a, aa, b, ab, 'auto', { musicRules: false });
  assert.ok(dj.clip);
  assert.equal(dj.clip.pitchShiftSemitones, undefined);
  assert.equal(dj.clip.mixInMs, 90000, 'the DJ screen\'s own mix-in point is kept (no intro-skip rule)');
  assert.deepEqual(dj.fallback, phonePlan(raw, a, aa, b, ab, 'auto', AUTOMIX_MAX_STRETCH, { musicRules: false }));
  assert.equal(clipPlans(blend({ tempoRatio: 1.1 }), a, aa, b, ab, 'auto', { musicRules: false }).clip, null);
  // trimmed to the end of A
  const late = clipPlans(blend({ mixOutMs: 235000 }), a, aa, b, ab, 'auto', { musicRules: false }).clip;
  assert.ok(late.mixOutMs + late.crossfadeMs <= 240050);
});

test('clipRequestDue: from 30 s before the lead begins, never after it', () => {
  const tr = fade({ mixOutMs: 100000 }); // lead begins at 94 s
  assert.equal(clipRequestDue(tr, 60000, 1), false); // 34 s to go
  assert.equal(clipRequestDue(tr, 65000, 1), true); // 29 s to go
  assert.equal(clipRequestDue(tr, 64000, 1), true); // 30 s: boundary
  assert.equal(clipRequestDue(tr, 94000, 1), false); // lead has begun
  assert.equal(clipRequestDue(tr, 99000, 1), false);
  assert.equal(clipRequestDue(tr, 60000, 1.06), false); // 34 s of music is 32 s of wall time at 1.06
  assert.equal(clipRequestDue(tr, 63000, 1.06), true); // 31 s of music is 29.2 s
});

test('clipMatches: same pair and plan only', () => {
  const tr = blend();
  const c = { from: 'a', to: 'b', transition: { ...tr, mixOutMs: tr.mixOutMs + 0.4 } };
  assert.equal(clipMatches(c, 'a', 'b', tr), true);
  assert.equal(clipMatches(null, 'a', 'b', tr), false);
  assert.equal(clipMatches(c, 'a', 'x', tr), false);
  assert.equal(clipMatches(c, 'x', 'b', tr), false);
  assert.equal(clipMatches(c, 'a', 'b', { ...tr, mixOutMs: tr.mixOutMs + 5000 }), false);
  assert.equal(clipMatches(c, 'a', 'b', { ...tr, mixInMs: tr.mixInMs + 5 }), false);
  assert.equal(clipMatches(c, 'a', 'b', { ...tr, crossfadeMs: 8000 }), false);
  assert.equal(clipMatches(c, 'a', 'b', { ...tr, fx: 'filter' }), false);
  assert.equal(clipMatches(c, 'a', 'b', { ...tr, tempoRatio: 1.02 }), false);
});

/* ------------------------------------------ ClipRunner ------------------------------------------ */

const read = (now, o = {}) => ({ now, aMs: null, bMs: null, clipMs: null, clipLoaded: true, clipPlaying: true, seeking: false, ...o });

test('ClipRunner happy path: loading → aligningIn → crossIn → onClip → aligningOut → crossOut → done', () => {
  const r = new ClipRunner(T);
  assert.equal(r.phase, 'loading');
  assert.deepEqual(r.step(read(0, { aMs: 193000, clipLoaded: true })), [], 'A has not reached the clip yet');
  assert.deepEqual(r.step(read(1000, { aMs: 194500, clipLoaded: false })), [], 'not loaded yet');
  assert.deepEqual(r.step(read(2000, { aMs: 194800 })), [{ kind: 'seekClip', ms: 800 }, { kind: 'playClip' }]);
  assert.equal(r.phase, 'aligningIn');
  assert.deepEqual(r.step(read(2100, { aMs: 194900, clipMs: 800, seeking: true })), []);
  assert.deepEqual(r.step(read(2200, { aMs: 195000, clipMs: 1004 })), [], 'seek settled, within 10 ms');
  assert.equal(r.phase, 'crossIn');
  assert.equal(r.committed(), true);
  assert.deepEqual(r.step(read(2250, { aMs: 195050, clipMs: 1054 })), []);
  assert.equal(r.phase, 'crossIn');
  assert.deepEqual(r.step(read(2200 + CLIP_CROSS_MS, { aMs: 195120, clipMs: 1124 })), []);
  assert.equal(r.phase, 'onClip');
  assert.deepEqual(r.step(read(5000, { aMs: 198000, clipMs: 4000, bMs: 0 })), []);
  // 26000 − 8000 + 1000 = 19000: B's player lines up
  assert.deepEqual(r.step(read(9000, { clipMs: 19000, bMs: 0 })), [{ kind: 'seekB', ms: clipToB(T, 19000) }]);
  assert.equal(r.phase, 'aligningOut');
  assert.deepEqual(r.step(read(9500, { clipMs: 19500, bMs: clipToB(T, 19500) + 3 })), [], 'seek settled (400 ms window), within 10 ms');
  assert.equal(r.phase, 'crossOut');
  assert.deepEqual(r.step(read(9550, { clipMs: 19550, bMs: clipToB(T, 19550) })), []);
  assert.deepEqual(r.step(read(9500 + CLIP_CROSS_MS, { clipMs: 19220, bMs: clipToB(T, 19220) })), [{ kind: 'stopClip' }, { kind: 'finished' }]);
  assert.equal(r.phase, 'done');
  assert.equal(r.committed(), false);
  assert.deepEqual(r.step(read(20000, { clipMs: 20000 })), []);
});

test('ClipRunner: aligningIn re-seeks, then gives up with [stopClip, fallback] after 3 seeks', () => {
  const r = new ClipRunner(T);
  assert.deepEqual(r.step(read(0, { aMs: 194500 })), [{ kind: 'seekClip', ms: 500 }, { kind: 'playClip' }]);
  // each seek settles after 500 ms (the settle window), so the next aims 500 ms ahead
  assert.deepEqual(r.step(read(500, { aMs: 194700, clipMs: 900 })), [{ kind: 'seekClip', ms: 700 + 500 }]);
  assert.deepEqual(r.step(read(1000, { aMs: 194900, clipMs: 1100 })), [{ kind: 'seekClip', ms: 900 + 500 }]);
  assert.deepEqual(r.step(read(1500, { aMs: 195100, clipMs: 1300 })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
  assert.equal(r.phase, 'abandoned');
  assert.equal(r.clipShare(1500), 0);
  assert.equal(r.committed(), false);
});

test('ClipRunner: aligningIn gives up near the end of the lead', () => {
  const r = new ClipRunner(T);
  r.step(read(0, { aMs: 194500 }));
  assert.deepEqual(r.step(read(500, { aMs: 199800, clipMs: 5900 })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
});

test('ClipRunner: a clip that loads too late falls back', () => {
  const r = new ClipRunner(T);
  assert.deepEqual(r.step(read(0, { aMs: 199500, clipLoaded: false })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
  const loaded = new ClipRunner(T);
  assert.deepEqual(loaded.step(read(0, { aMs: 199500, clipLoaded: true })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
  assert.equal(loaded.phase, 'abandoned');
});

test('clipShare: 0 before, ramps over 120 ms, 1 on the clip, ramps back out', () => {
  const r = new ClipRunner(T);
  assert.equal(r.clipShare(0), 0);
  r.step(read(0, { aMs: 194500 }));
  assert.equal(r.clipShare(10), 0);
  r.step(read(1000, { aMs: 195000, clipMs: 1000 })); // settled long ago
  assert.equal(r.clipShare(1000), 0);
  assert.ok(Math.abs(r.clipShare(1000 + CLIP_CROSS_MS / 2) - 0.5) < 0.05);
  assert.equal(r.clipShare(1000 + CLIP_CROSS_MS), 1);
  r.step(read(1000 + CLIP_CROSS_MS, { aMs: 195120, clipMs: 1120 }));
  assert.equal(r.clipShare(5000), 1);
  r.step(read(8000, { clipMs: 25600, bMs: 3000 })); // past the forced cross-out point
  assert.equal(r.phase, 'crossOut');
  assert.ok(Math.abs(r.clipShare(8000 + CLIP_CROSS_MS / 2) - 0.5) < 0.05);
  assert.equal(r.clipShare(8000 + CLIP_CROSS_MS), 0);
});

function onClipRunner() {
  const r = new ClipRunner(T);
  r.step(read(0, { aMs: 194500 }));
  r.step(read(500, { aMs: 195000, clipMs: 1000 }));
  r.step(read(500 + CLIP_CROSS_MS, { aMs: 195120, clipMs: 1120 }));
  assert.equal(r.phase, 'onClip');
  return r;
}

test('ClipRunner: a stalled clip hands back (no fallback), share 0 at once', () => {
  const r = onClipRunner();
  assert.deepEqual(r.step(read(1000, { clipMs: 3000, clipPlaying: false })), []);
  assert.equal(r.phase, 'onClip');
  assert.deepEqual(r.step(read(1000 + CLIP_STALL_MS, { clipMs: 3000, clipPlaying: false })), [{ kind: 'stopClip' }]);
  assert.equal(r.phase, 'abandoned');
  assert.equal(r.clipShare(1000 + CLIP_STALL_MS), 0);
});

test('ClipRunner: a stall that recovers, or a seek in progress, is not a stall', () => {
  const r = onClipRunner();
  r.step(read(1000, { clipMs: 3000, clipPlaying: false }));
  r.step(read(1300, { clipMs: 3300, clipPlaying: true }));
  assert.deepEqual(r.step(read(1900, { clipMs: 3400, clipPlaying: false })), []);
  assert.equal(r.phase, 'onClip');
  const s = onClipRunner();
  s.step(read(1000, { clipMs: 3000, clipPlaying: false, seeking: true }));
  assert.deepEqual(s.step(read(2000, { clipMs: 3000, clipPlaying: false, seeking: true })), []);
});

test('ClipRunner: B lined up late is forced across at the deadline; seekB is tried at most 3 times', () => {
  const r = onClipRunner();
  assert.deepEqual(r.step(read(1000, { clipMs: 19000, bMs: 0 })), [{ kind: 'seekB', ms: clipToB(T, 19000) }]);
  assert.deepEqual(r.step(read(1500, { clipMs: 19500, bMs: 10 })), [{ kind: 'seekB', ms: clipToB(T, 19500 + 500) }]);
  assert.deepEqual(r.step(read(2000, { clipMs: 20000, bMs: 10 })), [{ kind: 'seekB', ms: clipToB(T, 20000 + 500) }]);
  assert.equal(r.phase, 'aligningOut');
  assert.deepEqual(r.step(read(2500, { clipMs: 20500, bMs: 10 })), []);
  assert.equal(r.phase, 'crossOut', 'out of seeks: cross out regardless');
  const d = onClipRunner();
  d.step(read(1000, { clipMs: 19000, bMs: 0, seeking: true }));
  assert.equal(d.phase, 'aligningOut');
  assert.deepEqual(d.step(read(1100, { clipMs: 26000 - CLIP_CROSS_MS - 300, bMs: 0, seeking: true })), []);
  assert.equal(d.phase, 'crossOut', 'forced at the deadline even while B is still seeking');
});

test('a near-1 blend rendered unstretched (server ratio 1, plan 1.0003): B is lined up by the clip\'s ratio, and the clip still matches the plan', () => {
  // The server renders B at 1 when |tempoRatio − 1| ≤ 0.0005 and says so in `ratio`; the plan keeps its tempoRatio.
  const plan = blend({ tempoRatio: 1.0003, crossfadeMs: 48000 });
  assert.equal(clipMatches({ from: 'a', to: 'b', transition: plan }, 'a', 'b', plan), true);
  const Tu = { aStartMs: 194000, leadMs: 6000, transitionMs: 48000, totalMs: 62000, ratio: 1, bStartMs: 500 };
  assert.equal(clipToB(Tu, 55000), 49500, 'the clip\'s tail is B at rate 1');
  const r = new ClipRunner(Tu);
  r.step(read(0, { aMs: 194500 }));
  r.step(read(500, { aMs: 195000, clipMs: 1000 }));
  r.step(read(500 + CLIP_CROSS_MS, { aMs: 195120, clipMs: 1120 }));
  assert.equal(r.phase, 'onClip');
  // B's muted player ran the plan's 1.0003 since the mix-out: 14.7 ms ahead of the clip by the hand-out
  const bMuted = (c) => 500 + (c - 6000) * 1.0003;
  assert.deepEqual(r.step(read(50000, { clipMs: 55000, bMs: bMuted(55000) })), [{ kind: 'seekB', ms: 49500 }]);
  assert.equal(r.phase, 'aligningOut');
  assert.deepEqual(r.step(read(50500, { clipMs: 55500, bMs: clipToB(Tu, 55500) + 0.15 })), []);
  assert.equal(r.phase, 'crossOut', 'lined up by the clip\'s ratio');
});

test('ClipRunner: with no reading of B the cross-out still comes at the deadline', () => {
  const r = onClipRunner();
  assert.deepEqual(r.step(read(1000, { clipMs: 20000, bMs: null })), []);
  assert.equal(r.phase, 'onClip');
  r.step(read(2000, { clipMs: 25600, bMs: null }));
  assert.equal(r.phase, 'crossOut');
});

test('ClipRunner.abandon: from onClip → [stopClip], share 0, not committed; twice is a no-op', () => {
  const r = onClipRunner();
  assert.equal(r.clipShare(2000), 1);
  assert.deepEqual(r.abandon(2000), [{ kind: 'stopClip' }]);
  assert.equal(r.phase, 'abandoned');
  assert.equal(r.clipShare(2000), 0);
  assert.equal(r.committed(), false);
  assert.deepEqual(r.abandon(2001), []);
  assert.deepEqual(r.step(read(2002, { clipMs: 5000 })), []);
  const l = new ClipRunner(T);
  assert.deepEqual(l.abandon(0), [{ kind: 'stopClip' }]);
});

test('ClipRunner: a seek that has not settled yet is not counted as a miss (stale position, seeking false)', () => {
  const r = new ClipRunner(T);
  r.step(read(0, { aMs: 194500 }));
  for (const now of [50, 100, 200, 399]) assert.deepEqual(r.step(read(now, { aMs: 194500 + now, clipMs: 5 })), []);
  assert.equal(r.phase, 'aligningIn');
  assert.deepEqual(r.step(read(CLIP_SEEK_SETTLE_MS, { aMs: 194900, clipMs: 5 })), [{ kind: 'seekClip', ms: 900 + CLIP_SEEK_SETTLE_MS }], 'window over: the second seek');
  // settling as seen (seeking true, then false) ends the wait early and measures the lead
  const q = new ClipRunner(T);
  q.step(read(0, { aMs: 194500 }));
  assert.deepEqual(q.step(read(50, { aMs: 194550, clipMs: 5, seeking: true })), []);
  assert.deepEqual(q.step(read(150, { aMs: 194650, clipMs: 700 })), [{ kind: 'seekClip', ms: 650 + 150 }], 'aims ahead by the 150 ms the seek took');
});

test('ClipRunner: aligningIn gives up at the end of the lead even with no clip reading or a stuck seek', () => {
  const nul = new ClipRunner(T);
  nul.step(read(0, { aMs: 194500 }));
  assert.deepEqual(nul.step(read(1000, { aMs: 199900, clipMs: null })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
  const stuck = new ClipRunner(T);
  stuck.step(read(0, { aMs: 194500 }));
  assert.deepEqual(stuck.step(read(100, { aMs: 195000, clipMs: 0, seeking: true })), []);
  assert.deepEqual(stuck.step(read(5000, { aMs: 199900, clipMs: 0, seeking: true })), [{ kind: 'stopClip' }, { kind: 'fallback' }]);
});

test('ClipRunner: forced cross-out at the deadline without a clip reading (B position used) or while seeking', () => {
  const r = onClipRunner();
  r.step(read(1000, { clipMs: null, bMs: clipToB(T, 25000) }));
  assert.equal(r.phase, 'onClip');
  r.step(read(1100, { clipMs: null, bMs: clipToB(T, 25700) }));
  assert.equal(r.phase, 'crossOut');
  const a = onClipRunner();
  a.step(read(1000, { clipMs: 19000, bMs: 0 }));
  assert.equal(a.phase, 'aligningOut');
  a.step(read(1100, { clipMs: null, bMs: clipToB(T, 25700), seeking: true }));
  assert.equal(a.phase, 'crossOut');
});

test('ClipRunner: re-seeks of B aim ahead by the measured seek time', () => {
  const r = onClipRunner();
  assert.deepEqual(r.step(read(1000, { clipMs: 19000, bMs: 0 })), [{ kind: 'seekB', ms: clipToB(T, 19000) }]);
  r.step(read(1100, { clipMs: 19100, bMs: 0, seeking: true }));
  assert.deepEqual(r.step(read(1300, { clipMs: 19300, bMs: 10 })), [{ kind: 'seekB', ms: clipToB(T, 19300 + 300) }]);
});

/* ------------------------------------------ Host helpers ------------------------------------------ */

test('clipMix: equal power, song players full with no clip, silent on the clip', () => {
  assert.deepEqual(clipMix(0), { song: 1, clip: 0 });
  const one = clipMix(1);
  assert.ok(one.song < 1e-9 && one.song >= 0);
  assert.equal(one.clip, 1);
  const half = clipMix(0.5);
  assert.ok(Math.abs(half.song ** 2 + half.clip ** 2 - 1) < 1e-9);
  assert.ok(Math.abs(half.song - half.clip) < 1e-9);
  assert.deepEqual(clipMix(-1), { song: 1, clip: 0 }, 'clamped');
  assert.deepEqual(clipMix(2), clipMix(1));
});

test('clipGain: A\'s ReplayGain in the lead, B\'s in the tail, crossing smoothly over the transition (equal power)', () => {
  const T = { leadMs: 6000, transitionMs: 12000 };
  const gA = 0.5, gB = 0.8;
  assert.equal(clipGain(T, 0, gA, gB), gA);
  assert.equal(clipGain(T, 6000, gA, gB), gA, 'the hand-in point: A\'s level, as the song players have it');
  assert.equal(clipGain(T, 18000, gA, gB), gB);
  assert.equal(clipGain(T, 25000, gA, gB), gB, 'the hand-out: B\'s level');
  assert.equal(clipGain(T, null, gA, gB), gA, 'no reading yet: still A');
  // the midpoint: the power mean, between the two
  assert.ok(Math.abs(clipGain(T, 12000, gA, gB) - Math.sqrt((gA * gA + gB * gB) / 2)) < 1e-12);
  // the transition at 50 ms steps (the hosts' tick): monotone, and no step bigger than 0.5 dB (a 4 dB gap: 0.63 → 1)
  for (const [a, b] of [[gA, gB], [gB, gA], [Math.pow(10, -4 / 20), 1]]) {
    let prev = clipGain(T, 6000, a, b);
    let maxDb = 0;
    for (let c = 6050; c <= 18000; c += 50) {
      const g = clipGain(T, c, a, b);
      assert.ok(a < b ? g >= prev - 1e-12 : g <= prev + 1e-12, `monotone at ${c}`);
      maxDb = Math.max(maxDb, Math.abs(20 * Math.log10(g / prev)));
      prev = g;
    }
    assert.ok(maxDb < 0.5, `largest step ${maxDb.toFixed(3)} dB`);
    assert.ok(Math.abs(prev - b) < 1e-12);
  }
  // equal gains stay put; a zero-length transition steps at the lead's end
  for (const c of [0, 7000, 12000, 17000, 30000]) assert.ok(Math.abs(clipGain(T, c, 0.7, 0.7) - 0.7) < 1e-12);
  assert.equal(clipGain({ leadMs: 6000, transitionMs: 0 }, 6001, gA, gB), gB);
});

test('clipLabel: the clip plays the web effect, so it is named as the web names it', () => {
  assert.equal(clipLabel(blend({ fx: 'bassSwap' })), tx('web.automix.bassSwap'));
  assert.equal(clipLabel(blend({ fx: 'filter' })), tx('web.automix.filterFade'));
  assert.equal(clipLabel(fade({ fx: 'echo' })), tx('web.automix.echoOut'));
  assert.equal(clipLabel(blend({ fx: 'none' })), automixLabel(blend({ fx: 'none' })));
  assert.equal(clipLabel(blend({ fx: undefined })), tx('web.automix.beatMatchedBlend'));
});

test('songOffset: the song player carrying the sound against the clip, in clip ms (A before the hand-over, B after)', () => {
  assert.equal(songOffset(T, 1000, 195000, true), 0);
  assert.equal(songOffset(T, 1000, 195300, true), 300, 'A ahead');
  assert.equal(songOffset(T, 16000, clipToB(T, 16000), false), 0);
  assert.ok(Math.abs(songOffset(T, 16000, clipToB(T, 16000) - 1040, false) + 1000) < 1e-6, 'B 1040 ms behind at 1.04 = 1000 clip ms');
});

test('ClipJumpWatch: a song player that jumps against the clip (a seek from the lock screen) is caught; drift and steady offsets are not', () => {
  const w = new ClipJumpWatch();
  assert.equal(w.check(0, 'a', 5, false), false, 'first reading: the baseline');
  assert.equal(w.check(250, 'a', 20, false), false, 'a few ms of drift');
  assert.equal(w.check(500, 'a', 20 - 30000, false), true, 'scrubbed 30 s back');
  const f = new ClipJumpWatch();
  f.check(0, 'a', 0, false);
  assert.equal(f.check(50, 'a', CLIP_JUMP_MS + 1, false), true, 'scrubbed forward');
  // an offset that is off but steady (B started a little late) is not a jump
  const s = new ClipJumpWatch();
  for (const [i, off] of [400, 410, 420, 430].entries()) assert.equal(s.check(i * 250, 'b', off, false), false);
  // slow drift adds up past the threshold without ever jumping
  const d = new ClipJumpWatch();
  for (let i = 0; i < 100; i++) assert.equal(d.check(i * 250, 'b', i * 15, false), false);
});

test('ClipJumpWatch: missing readings keep the baseline; the hand-over to B starts a new one', () => {
  const w = new ClipJumpWatch();
  w.check(0, 'a', 0, false);
  assert.equal(w.check(250, 'a', null, false), false);
  assert.equal(w.check(500, 'a', 5000, false), true, 'a jump across a missing reading is still a jump');
  const h = new ClipJumpWatch();
  h.check(0, 'a', 0, false);
  assert.equal(h.check(250, 'b', 3000, false), false, 'another player: new baseline');
  assert.equal(h.check(500, 'b', 3010, false), false);
  assert.equal(h.check(750, 'b', 0, false), true);
});

test('ClipJumpWatch: the runner\'s own seek of B is not the listener\'s (quiet while it settles, then a new baseline)', () => {
  const w = new ClipJumpWatch();
  w.check(0, 'b', 600, false);
  assert.equal(w.check(250, 'b', 600, true), false, 'own seek on its way');
  assert.equal(w.check(300, 'b', 600, false), false, 'settled, but a stale reading may follow');
  assert.equal(w.check(300 + CLIP_SEEK_SETTLE_MS - 1, 'b', 3, false), false, 'still quiet');
  assert.equal(w.check(300 + CLIP_SEEK_SETTLE_MS, 'b', 2, false), false, 'new baseline');
  assert.equal(w.check(300 + CLIP_SEEK_SETTLE_MS + 250, 'b', 4, false), false);
  assert.equal(w.check(300 + CLIP_SEEK_SETTLE_MS + 500, 'b', 9000, false), true);
  // reset (not committed): the next reading is a baseline
  w.reset();
  assert.equal(w.check(5000, 'b', -20000, false), false);
});

test('clipPreloadPlan: B is prepared for the clip\'s earlier mix-out, cued at the shared mix-in', () => {
  const a = item('a'), b = item('b'), aa = ana('a', 124), ab = ana('b', 124);
  const { clip, fallback } = clipPlans(blend({ tempoRatio: 1, crossfadeMs: 31000, mixOutMs: 180000 }), a, aa, b, ab, 'auto');
  assert.ok(clip && clip.mixOutMs < fallback.mixOutMs, 'the phone blend is shorter: it starts A later');
  assert.equal(clip.mixInMs, fallback.mixInMs, 'both share B\'s cue');
  const pre = clipPreloadPlan(fallback, clip);
  assert.equal(pre.mixOutMs, clip.mixOutMs);
  assert.equal(pre.mixInMs, fallback.mixInMs);
  // 15 s before the clip's mix-out: preload now, where the fallback alone would still wait
  const at = { posMs: clip.mixOutMs - 14000, durMs: 240000, rate: 1, playing: true, standby: 'none' };
  assert.deepEqual(automixAction({ ...at, tr: pre }), { kind: 'preload', startMs: fallback.mixInMs });
  assert.deepEqual(automixAction({ ...at, tr: fallback }), { kind: 'none' });
  assert.equal(clipPreloadPlan(fallback, null), fallback);
  assert.equal(clipPreloadPlan(fallback, { ...clip, mixOutMs: fallback.mixOutMs + 1 }), fallback);
});

/* ------------------------------------------- The clip's source URL ------------------------------------------- */

test('clipSource: the clip is loaded from the server\'s /api/v1 path, with the app\'s auth (both hosts use it)', async () => {
  const { MediaMaxClient } = await import('../src/api/client.ts');
  const { readFileSync } = await import('node:fs');
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 500 }); // no media token: the URL stays bare
  try {
    const device = { deviceId: 'd', deviceName: 'Test', platform: 'android', appVersion: '1' };
    const api = new MediaMaxClient({ baseUrl: 'http://server.test:8096', token: 't', device });
    // The response's url as the server builds it (server/src/routes/dj.ts, POST /dj/clip).
    const src = clipSource(api, { url: '/api/v1/dj/clip/0123456789abcdef0123456789abcdef' });
    assert.ok(src.uri.startsWith('http://server.test:8096/api/v1/dj/clip/0123456789abcdef0123456789abcdef'), src.uri);
    assert.ok(src.headers && Object.keys(src.headers).length > 0, 'same-origin: the session headers go along');
  } finally {
    globalThis.fetch = realFetch;
  }
  for (const f of ['src/state/music.tsx', 'src/state/dj.tsx']) {
    const host = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.match(host, /\.replace\(clipSource\(a, res\)\);/, f);
  }
});

/* ------------------------------------------ Wiring in the music player ------------------------------------------ */

test('music player wiring: clips requested only when the server renders them, abandoned whenever the music changes', async () => {
  const { readFileSync } = await import('node:fs');
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const music = src('src/state/music.tsx');
  const client = src('src/api/client.ts');
  assert.match(client, /djClip\(body: DjClipRequest, signal\?: AbortSignal\) \{\n\s*return this\.post<DjClipResponse>\('\/dj\/clip', body, \{ timeoutMs: 25000, signal \}\);/);
  // every volume setter mutes the song players under the clip
  assert.match(music, /const duckNow = \(\) => rawDuckNow\(\) \* clipMix\(clipRef\.current\?\.runner\.clipShare\(Date\.now\(\)\) \?\? 0\)\.song;/);
  // plans: the clip plan only with the server's say-so; the fallback otherwise
  assert.match(music, /const clips = canCallServer && djClipsRef\.current;/);
  assert.match(music, /capabilities: clips \? CLIP_CAPS : PHONE_CAPS/);
  assert.match(music, /return k && k\.key === p\.key && p\.clipTr && k\.runner\.committed\(\) \? p\.clipTr : p\.tr;/, 'the clip plan only while the clip plays');
  // requests: not casting, online and signed in, the server renders clips, at 1×
  assert.match(music, /if \(castModeRef\.current \|\| !djRef\.current\.online \|\| !djRef\.current\.signedIn \|\| !djClipsRef\.current\) return;/);
  assert.match(music, /if \(liveRateRef\.current !== 1 \|\| !clipRequestDue\(p\.clipTr, posMs, liveRateRef\.current\)\) return;/);
  assert.match(music, /if \(!q\.clipTr \|\| !clipMatches\(sent, cur\.id, nx\.id, q\.clipTr\)\) return dropClipPlan\(key\);/, 'a stale clip never plays');
  // abandon: abortBlend (pause, seek, Previous, new queue, Cast, sleep timer, track load) and skip
  assert.match(music, /const abortBlend = useCallback\(\(\) => \{\n\s*clearArm\(\);\n[^\n]*\n\s*abandonClipRef\.current\(\);\n\s*const b = blendRef\.current;/);
  assert.match(music, /abandonClipRef\.current\(\);\n\s*\/\/ Skipping during a blend completes it/);
  // B holds the clip's tempo until the clip hands over; no beat-phase checks under a clip
  assert.match(music, /\{ holdGlide: !!clipRef\.current\?\.runner\.committed\(\) \}/);
  assert.match(music, /phaseAt: cue \|\| clipHeld \? null :/);
  // a seek the app did not make (lock screen, CarPlay…) is followed: cut like an in-app seek on A, the clip dropped on B
  assert.match(music, /if \(k\.watch\.check\(now, onA \? 'a' : 'b', off, !onA && k\.seeking === 'b'\)\) \{\n\s*if \(onA\) abortBlend\(\);\n\s*else abandonClip\(\);/);
  // B's preload is timed from the clip's earlier mix-out while a clip is loaded; start and arm stay on planNow()
  assert.match(music, /const preTr = tr && \(!mine \|\| stale\) && pl\?\.clipTr && kc\?\.key === pl\.key \? clipPreloadPlan\(tr, pl\.clipTr\) : tr;/);
  assert.match(music, /else if \(action\.kind === 'start' && tr\) startBlend\(tr\);/);
  // the runner steps before the blend
  assert.ok(music.indexOf('stepClip(now, { playing, buffering, posMs, durMs });') < music.indexOf('// 2. A running blend.'));
});
