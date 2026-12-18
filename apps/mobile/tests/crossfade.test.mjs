// The plain music player's fades and joins (src/player/crossfade.ts): join decision, fade plan, handover
// scheduling and the fade-only runner used by src/state/music.tsx (run: npm test in apps/mobile).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  crossfadePlan, equalPower, fadeApplies, fadeSecOf, FadeRunner, handoverAction, isGaplessJoin, joinPlan, nextQueueIndex, pausedFromOutside,
  prepareFade, previousAction, seekExact, trackEndLoadsNext, DEFAULT_FADE_SEC, MAX_FADE_SEC,
} from '../src/player/crossfade.ts';

const item = (id, extra = {}) => ({ id, type: 'track', title: id, durationMs: 240000, parentId: null, index: null, ...extra });
const ana = (id, extra = {}) => ({
  itemId: id, bpm: 120, bpmConfidence: 0.9, beatOffsetMs: 120, downbeatMs: 120, timbre: null, key: null, camelot: '8A', energy: 0.6, loudnessDb: -9,
  cueInMs: 120, cueOutMs: 238000, introEndMs: null, outroStartMs: null, durationMs: 240000, analyzedAt: '', phrases: null, ...extra,
});

const t1 = item('t1', { parentId: 'alb', index: 1, durationMs: 200000 });
const t2 = item('t2', { parentId: 'alb', index: 2, durationMs: 200000 });
const a = item('a', { parentId: 'al1', durationMs: 200000 });
const b = item('b', { parentId: 'al2', durationMs: 200000 });
const short9s = item('s', { durationMs: 9000 });
const noDuration = item('n1', { durationMs: undefined });
const noDuration2 = item('n2', { durationMs: undefined });
const episode = item('e', { type: 'episode' });
const silentTail = ana('t1', { durationMs: 200000, cueOutMs: 196000 });
const silentHead = ana('t2', { durationMs: 200000, cueInMs: 2000 });

test('constants', () => {
  assert.equal(DEFAULT_FADE_SEC, 5);
  assert.equal(MAX_FADE_SEC, 12);
});

test('fadeSecOf: unset is 5, a chosen Off stays 0, clamped to 12', () => {
  assert.equal(fadeSecOf(undefined), 5); assert.equal(fadeSecOf(null), 5);
  assert.equal(fadeSecOf(0), 0); assert.equal(fadeSecOf(7), 7); assert.equal(fadeSecOf(30), 12); assert.equal(fadeSecOf(-2), 0);
  assert.equal(fadeSecOf(6.6), 7, 'rounded');
});

test('fadeApplies: music tracks only', () => {
  assert.equal(fadeApplies(a, b), true);
  assert.equal(fadeApplies(a, episode), false);
  assert.equal(fadeApplies(null, b), false);
  assert.equal(fadeApplies(a, undefined), false);
});

test('gapless albums: next track in order, audio running straight on', () => {
  const x = item('a', { parentId: 'alb', index: 3 });
  const y = item('b', { parentId: 'alb', index: 4 });
  const cont = ana('a', { cueOutMs: 239900 });
  assert.equal(isGaplessJoin(x, y, cont, ana('b', { cueInMs: 0 }), false), true);
  assert.equal(isGaplessJoin(x, y, null, null, false), true, 'unknown: keep gapless');
  assert.equal(isGaplessJoin(x, y, ana('a', { cueOutMs: 236000 }), ana('b', { cueInMs: 1500 }), false), false);
  assert.equal(isGaplessJoin(x, y, cont, null, true), false, 'shuffled');
  assert.equal(isGaplessJoin(x, item('c', { parentId: 'alb', index: 7 }), cont, null, false), false);
});

test('crossfadePlan: a plain equal-power fade between the audible ends', () => {
  const tr = crossfadePlan(item('a'), ana('a'), item('b'), ana('b'), 5, false);
  assert.deepEqual([tr.style, tr.fx, tr.crossfadeMs, tr.mixOutMs, tr.mixInMs, tr.tempoRatio], ['fade', 'none', 5000, 238000 - 5000, 120, 1]);
  assert.equal(crossfadePlan(item('a'), null, item('b'), null, 0, false), null, '0 s: off');
  assert.equal(crossfadePlan(item('a', { parentId: 'al' }), null, item('b', { parentId: 'al' }), null, 5, false), null, 'an album in order stays gapless');
  assert.ok(crossfadePlan(item('a', { parentId: 'al' }), null, item('b', { parentId: 'al' }), null, 5, true), 'shuffled: fades');
  assert.equal(crossfadePlan(item('s', { durationMs: 9000 }), null, item('b'), null, 12, false).crossfadeMs, 3000, 'a third of the shorter track');
  assert.equal(crossfadePlan(item('a'), null, { ...item('b'), type: 'episode' }, null, 5, false), null, 'music only');
});

test('joinPlan: next album track running straight on is gapless whatever the fade', () => {
  assert.deepEqual(joinPlan(t1, null, t2, null, 5, false), { kind: 'gapless' });
  assert.deepEqual(joinPlan(t1, null, t2, null, 0, false), { kind: 'gapless' });
});
test('joinPlan: same album with real silence between (both analysed) starts at the end, no fade', () => {
  assert.deepEqual(joinPlan(t1, silentTail, t2, silentHead, 5, false), { kind: 'end' });
});
test('joinPlan: shuffled same-album pair fades like any other', () => {
  assert.equal(joinPlan(t1, null, t2, null, 5, true).kind, 'fade');
});
test('joinPlan: other albums fade for N s, or start at the end with Off', () => {
  const j = joinPlan(a, null, b, null, 5, false);
  assert.equal(j.kind, 'fade'); assert.equal(j.tr.crossfadeMs, 5000); assert.equal(j.tr.fx, 'none');
  assert.deepEqual(joinPlan(a, null, b, null, 0, false), { kind: 'end' });
});
test('joinPlan: a song shorter than 3x the fade gets a third of it; no duration means start at the end', () => {
  assert.equal(joinPlan(short9s, null, b, null, 5, false).tr.crossfadeMs, 3000);
  assert.deepEqual(joinPlan(noDuration, null, noDuration2, null, 5, false), { kind: 'end' });
});
test('joinPlan: anything that is not a music track never fades', () => {
  assert.deepEqual(joinPlan(episode, null, b, null, 5, false), { kind: 'end' });
  assert.deepEqual(joinPlan(a, null, episode, null, 5, false), { kind: 'end' });
});

test('handoverAction: gapless and end joins preload at 0 within 15 s of the end, never start a fade', () => {
  assert.deepEqual(handoverAction({ posMs: 186000, durMs: 200000, rate: 1, playing: true, join: { kind: 'end' }, standby: 'none' }), { kind: 'preload', startMs: 0 });
  assert.deepEqual(handoverAction({ posMs: 199000, durMs: 200000, rate: 1, playing: true, join: { kind: 'gapless' }, standby: 'ready' }), { kind: 'none' });
  assert.deepEqual(handoverAction({ posMs: 100000, durMs: 200000, rate: 1, playing: true, join: { kind: 'end' }, standby: 'none' }), { kind: 'none' }, 'too early');
  assert.deepEqual(handoverAction({ posMs: 199000, durMs: 200000, rate: 1, playing: true, join: { kind: 'gapless' }, standby: 'ready', standbyStale: true }), { kind: 'preload', startMs: 0 }, 'stale standby is re-cued');
});

test('handoverAction: a fade preloads 15 s before its mix-out, arms within 600 ms, starts at it', () => {
  const tr = { mixOutMs: 195000, mixInMs: 120, crossfadeMs: 5000, tempoRatio: 1, style: 'fade', keyMatch: 'unknown', bpmDelta: null, fx: 'none' };
  const tick = (posMs, standby, extra = {}) => ({ posMs, durMs: 200000, rate: 1, playing: true, join: { kind: 'fade', tr }, standby, ...extra });
  assert.deepEqual(handoverAction(tick(179000, 'none')), { kind: 'none' }, '16 s ahead: too early');
  assert.deepEqual(handoverAction(tick(180000, 'none')), { kind: 'preload', startMs: 120 }, 'exactly 15 s ahead: preload at the mix-in point');
  assert.deepEqual(handoverAction(tick(190000, 'loading')), { kind: 'none' }, 'still loading');
  assert.deepEqual(handoverAction(tick(194000, 'ready')), { kind: 'none' }, '1 s ahead: not yet armed');
  assert.deepEqual(handoverAction(tick(194600, 'ready')), { kind: 'arm', waitMs: 400 });
  assert.deepEqual(handoverAction(tick(195000, 'ready')), { kind: 'start' });
  assert.deepEqual(handoverAction(tick(195000, 'ready', { playing: false })), { kind: 'none' }, 'paused: never starts');
  assert.deepEqual(handoverAction(tick(194000, 'ready', { rate: 2 })), { kind: 'arm', waitMs: 500 }, 'wall clock at 2x');
});

test('handoverAction: nothing planned (join undefined) does nothing', () => {
  assert.deepEqual(handoverAction({ posMs: 199000, durMs: 200000, rate: 1, playing: true, join: undefined, standby: 'none' }), { kind: 'none' });
});

test('prepareFade: more than 4 s late becomes a 3 s fade; never runs past the end', () => {
  const tr = { mixOutMs: 195000, mixInMs: 4000, crossfadeMs: 5000, tempoRatio: 1, style: 'fade', keyMatch: 'unknown', bpmDelta: null, fx: 'none' };
  const onTime = prepareFade(tr, { posMs: 195000, durMs: 300000, rate: 1 });
  assert.equal(onTime.durMs, 5000); assert.equal(onTime.tr.crossfadeMs, 5000); assert.equal(onTime.startInMs, 4000);
  const late = prepareFade(tr, { posMs: 200000, durMs: 300000, rate: 1 });
  assert.equal(late.tr.crossfadeMs, 3000, '5 s late: a 3 s fade'); assert.equal(late.durMs, 3000);
  assert.equal(prepareFade(tr, { posMs: 198900, durMs: 300000, rate: 1 }).tr.crossfadeMs, 5000, 'under 4 s late: planned length');
  const tail = prepareFade(tr, { posMs: 198000, durMs: 200000, rate: 1 });
  assert.equal(tail.durMs, 2000, 'only 2 s left: never past the end');
  assert.equal(prepareFade(tr, { posMs: 199950, durMs: 200000, rate: 1 }).durMs, 200, 'at least 200 ms');
});

test('equalPower: 0 → out 1 inc 0, 0.5 → both ~0.7071, 1 → out 0 inc 1', () => {
  const near = (x, y) => Math.abs(x - y) < 1e-9;
  const s = equalPower(0); assert.ok(near(s.out, 1) && near(s.inc, 0));
  const m = equalPower(0.5); assert.ok(near(m.out, Math.SQRT1_2) && near(m.inc, Math.SQRT1_2));
  const e = equalPower(1); assert.ok(near(e.out, 0) && near(e.inc, 1));
  for (const p of [0.1, 0.3, 0.8]) { const g = equalPower(p); assert.ok(near(g.out ** 2 + g.inc ** 2, 1)); }
  assert.deepEqual(equalPower(-1), equalPower(0)); assert.deepEqual(equalPower(2), equalPower(1));
});

test('FadeRunner: volumes follow equalPower × levels; complete() leaves the incoming at its full level; cut() puts the outgoing back at full and pauses the incoming', () => {
  const near = (x, y) => Math.abs(x - y) < 1e-9;
  const deck = () => { const d = { vol: null, playing: false, setVolume(v) { d.vol = v; }, play() { d.playing = true; }, pause() { d.playing = false; } }; return d; };
  const mk = () => {
    const out = deck(); const inc = deck(); out.playing = true; out.vol = 0.8;
    const clock = { t: 1000 };
    const r = new FadeRunner({ tr: {}, durMs: 4000, startInMs: 0 }, out, inc, { now: () => clock.t, levels: () => ({ out: 0.8, inc: 0.6 }) });
    return { out, inc, clock, r };
  };
  // runs to completion
  let { out, inc, clock, r } = mk();
  assert.equal(r.state, 'idle'); assert.equal(r.progress(), 0);
  r.start();
  assert.equal(r.state, 'running'); assert.equal(inc.playing, true);
  assert.ok(near(out.vol, 0.8) && near(inc.vol, 0), 'p = 0');
  clock.t += 2000; r.step();
  assert.ok(near(r.progress(), 0.5));
  assert.ok(near(out.vol, 0.8 * Math.SQRT1_2) && near(inc.vol, 0.6 * Math.SQRT1_2), 'halfway');
  clock.t += 2000; r.step();
  assert.equal(r.state, 'done'); assert.equal(r.progress(), 1);
  assert.equal(inc.vol, 0.6, 'incoming at its full level'); assert.equal(out.playing, false); assert.equal(out.vol, 0);
  // complete() mid-fade (a skip)
  ({ out, inc, clock, r } = mk()); r.start(); clock.t += 1000; r.step(); r.complete();
  assert.equal(r.state, 'done'); assert.equal(inc.vol, 0.6); assert.equal(out.playing, false); assert.equal(out.vol, 0);
  r.cut(); assert.equal(r.state, 'done', 'cut after complete does nothing');
  // cut() mid-fade (pause, seek)
  ({ out, inc, clock, r } = mk()); r.start(); clock.t += 1000; r.step(); r.cut();
  assert.equal(r.state, 'cut'); assert.equal(out.vol, 0.8, 'outgoing back at full level'); assert.equal(out.playing, true);
  assert.equal(inc.vol, 0); assert.equal(inc.playing, false);
  r.step(); assert.equal(out.vol, 0.8, 'a cut fade no longer steps');
  // not running: complete / cut are no-ops
  ({ out, inc, r } = mk()); r.complete(); r.cut(); assert.equal(r.state, 'idle'); assert.equal(inc.vol, null);
});

test('Previous goes back a track until the song has played 4 s from where it started', () => {
  assert.equal(previousAction({ posMs: 9000, startPosMs: 8000, index: 3, repeat: 'off' }), 'back', 'mixed in at 8 s, played 1 s: back');
  assert.equal(previousAction({ posMs: 9000, startPosMs: 0, index: 3, repeat: 'off' }), 'restart');
  assert.equal(previousAction({ posMs: 2000, startPosMs: 0, index: 0, repeat: 'off' }), 'restart', 'the first track does not wrap to the end');
  assert.equal(previousAction({ posMs: 2000, startPosMs: 0, index: 0, repeat: 'all' }), 'back');
  assert.equal(previousAction({ posMs: 1000, startPosMs: 8000, index: 2, repeat: 'off' }), 'back', 'seeked before the start point');
});

test('queue helpers: next index, Repeat One / All / end of queue', () => {
  assert.equal(nextQueueIndex(3, 0, 'off'), 1);
  assert.equal(nextQueueIndex(3, 2, 'off'), -1);
  assert.equal(nextQueueIndex(3, 2, 'all'), 0);
  assert.equal(nextQueueIndex(0, 0, 'all'), -1);
  assert.equal(trackEndLoadsNext(3, 0, 'off'), true);
  assert.equal(trackEndLoadsNext(3, 2, 'off'), false, 'end of the queue: nothing loads');
  assert.equal(trackEndLoadsNext(3, 2, 'all'), true);
  assert.equal(trackEndLoadsNext(1, 0, 'one'), true);
  assert.equal(trackEndLoadsNext(0, 0, 'all'), false);
});

test('outside-pause detection', () => {
  const base = { playing: false, buffering: false, posMs: 100000, durMs: 240000, stoppedSinceMs: 1000, now: 1400 };
  assert.equal(pausedFromOutside(base), true, 'lock screen pause');
  assert.equal(pausedFromOutside({ ...base, now: 1100 }), false, 'not for long enough yet');
  assert.equal(pausedFromOutside({ ...base, buffering: true }), false, 'buffering is not a pause');
  assert.equal(pausedFromOutside({ ...base, posMs: 239800 }), false, 'it reached its end');
  assert.equal(pausedFromOutside({ ...base, playing: true }), false);
});

test('seekExact lands exactly (both tolerances 0)', async () => {
  const calls = [];
  await seekExact({ seekTo: async (...x) => void calls.push(x) }, 12345);
  await seekExact({ seekTo: async (...x) => void calls.push(x) }, -5);
  assert.deepEqual(calls, [[12.345, 0, 0], [0, 0, 0]]);
});
