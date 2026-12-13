// Phone DJ transitions: every plan (the server's or the local one) is shaped for volume-only players by phonePlan,
// so each Transition style sounds like itself on a phone or Fire TV (run: npm test in apps/mobile).
// The owner heard "only the smooth transition": the server's 16-32 bar blends played on volume alone, with swap and
// drop-out widths that grew with the transition, were 15-30 s two-song crossfades whatever the style or effect.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  automixLabel, BlendRunner, DJ_MAX_STRETCH, dropOutOnBeat, fxGains, OFF_BEAT_FADE_MS, PHONE_BLEND_BARS, PHONE_BLEND_MAX_MS, PHONE_ECHO_BARS,
  phonePlan, prepareBlend, QUICK_CUT_MS, shapeDjTracks, shortenForPhone, transitionPoints, varyFx,
} from '../src/player/automix.ts';

const item = (id, durationMs = 240000) => ({ id, type: 'track', title: id, durationMs, parentId: null, index: null });
const ana = (id, bpm, extra = {}) => ({
  itemId: id, bpm, bpmConfidence: 0.9, beatOffsetMs: 180, downbeatMs: 180, timbre: null, key: null, camelot: '8A', energy: 0.6, loudnessDb: -9,
  cueInMs: 100, cueOutMs: 238000, introEndMs: null, outroStartMs: null, durationMs: 240000, analyzedAt: '', phrases: null, ...extra,
});
const onGrid = (ms, bpm, anchor) => {
  const bar = 240000 / bpm;
  const r = (((ms - anchor) % bar) + bar) % bar;
  return Math.min(r, bar - r) < 1;
};
const bars = (tr) => Math.round(tr.crossfadeMs / (tr.beatMs * 4));

// Pairs of ids whose per-pair variety (varyFx, Auto only) changes nothing, so a test sees the style's own plan.
function plainPair(seed) {
  const swap = { mixOutMs: 0, mixInMs: 0, crossfadeMs: 30000, tempoRatio: 1, style: 'blend', keyMatch: 'perfect', bpmDelta: 0, fx: 'bassSwap', swapAtMs: 15000 };
  const kinds = [swap, { ...swap, fx: 'none' }, { ...swap, style: 'fade', fx: 'none' }, { ...swap, style: 'fade', fx: 'echo' }];
  for (let i = 0; ; i++) {
    const a = { id: `${seed}a${i}` };
    const b = { id: `${seed}b${i}` };
    if (kinds.every((k) => varyFx(k, a, b, 'auto', 0.1) === k)) return [a.id, b.id];
  }
}

// Server plans for one pair per style, as the server's planner made them before this change (an older server, or
// the web's lengths): taken from planTransition on analysed fixtures (house 124 -> 126, 16-bar outro and intro).
const HOUSE = {
  a: ana('a', 124, { cueOutMs: 247922, durationMs: 249422, cues: { mixInMs: 180, introEndMs: 31148, mixOutMs: 240180, endMs: 247922, source: 'fallback' } }),
  b: ana('b', 126, { camelot: '9A', cueOutMs: 243990, durationMs: 245490, cues: { mixInMs: 180, introEndMs: 30656, mixOutMs: 236370, endMs: 243990, source: 'fallback' } }),
  swap: { mixOutMs: 216954, mixInMs: 180, crossfadeMs: 30968, tempoRatio: 0.98413, style: 'blend', keyMatch: 'compatible', bpmDelta: 1.6, fx: 'bassSwap', swapAtMs: 15484, phraseAligned: true, beatMs: 483.87 },
  minimal: { mixOutMs: 232438, mixInMs: 15418, crossfadeMs: 15484, tempoRatio: 0.98413, style: 'blend', keyMatch: 'compatible', bpmDelta: 1.6, fx: 'none', phraseAligned: false, beatMs: 483.87 },
};
// Pop 100 -> 128: too far apart to beat-match. Auto and Energetic: an echo-out; Smooth: a filter fade; Minimal: plain.
const FAR = {
  a: ana('a', 100, { cueOutMs: 307380, durationMs: 308880, cues: { mixInMs: 180, introEndMs: 38580, mixOutMs: 297780, endMs: 307380, source: 'fallback' } }),
  b: ana('b', 128, { camelot: '9A', cueOutMs: 240180, durationMs: 241680, cues: { mixInMs: 180, introEndMs: 30180, mixOutMs: 232680, endMs: 240180, source: 'fallback' } }),
  echo: { mixOutMs: 302580, mixInMs: 24555, crossfadeMs: 4800, tempoRatio: 1, style: 'fade', keyMatch: 'compatible', bpmDelta: null, fx: 'echo', phraseAligned: false, beatMs: 600 },
  smooth: { mixOutMs: 268980, mixInMs: 22680, crossfadeMs: 8000, tempoRatio: 1, style: 'fade', keyMatch: 'compatible', bpmDelta: null, fx: 'filter', phraseAligned: true, beatMs: 600 },
  minimal: { mixOutMs: 268980, mixInMs: 26430, crossfadeMs: 3500, tempoRatio: 1, style: 'fade', keyMatch: 'compatible', bpmDelta: null, fx: 'none', phraseAligned: true, beatMs: 600 },
};

/* ----------------------------------------------- beat-timed shapes ----------------------------------------------- */

// The span (ms) over which the old track goes from above `hi` to below `lo`, sampled every 1 ms of an L-ms transition.
function handover(fx, L, k, beatP) {
  let from = null;
  let to = null;
  for (let t = 0; t <= L; t++) {
    const g = fxGains(fx, t / L, k, k, beatP);
    if (g.out > 0.89) from = t;
    if (to == null && g.out < 0.1) to = t;
  }
  return to - from;
}

test('swaps and drop-outs hand over within beats, at any transition length; slow fades stay slow', () => {
  for (const bpm of [92, 128, 174]) {
    const b = 60000 / bpm;
    for (const L of [30000, 7500]) {
      const beatP = b / L;
      assert.ok(handover('bassSwap', L, 0.5, beatP) <= 5 * b + 2, `swap at ${bpm} BPM over ${L} ms: ${handover('bassSwap', L, 0.5, beatP)} ms`);
      assert.ok(handover('echo', L, 0.75, beatP) <= b + 2, `drop-out at ${bpm} BPM over ${L} ms: ${handover('echo', L, 0.75, beatP)} ms`);
      assert.ok(handover('filter', L, 0.5, beatP) > 0.25 * L, 'a slow fade is still slow');
    }
  }
  const beat = 60000 / 128;
  // Before (no beat): the old track took 11 s to leave a 30 s swap; the beat-timed one leaves in about 2 s.
  assert.ok(handover('bassSwap', 30000, 0.5, 0) > 8000);
  assert.ok(handover('bassSwap', 30000, 0.5, beat / 30000) < 2500);
  // No beat given: today's shapes exactly (callers that don't pass it sound as before).
  for (const fx of ['none', 'bassSwap', 'filter', 'echo']) {
    for (let i = 0; i <= 20; i++) assert.deepEqual(fxGains(fx, i / 20, 0.5, 0.75, 0), fxGains(fx, i / 20, 0.5, 0.75));
  }
});

test('beat-timed shapes stay equal power, start on the old track and end on the new one', () => {
  for (const fx of ['none', 'bassSwap', 'filter', 'echo']) {
    for (const beatP of [0.004, 0.0156, 0.0625, 0.25, 0.6]) {
      for (const k of [0.2, 0.5, 0.75, 0.9]) {
        assert.equal(fxGains(fx, 0, k, k, beatP).out, 1, `${fx} starts on the outgoing track`);
        const e = fxGains(fx, 1, k, k, beatP);
        assert.ok(e.out < 1e-9 && Math.abs(e.inc - 1) < 1e-9, `${fx} ends on the incoming track (beat ${beatP}, k ${k})`);
        for (let i = 0; i <= 400; i++) {
          const g = fxGains(fx, i / 400, k, k, beatP);
          assert.ok(g.out >= 0 && g.out <= 1 && g.inc >= 0 && g.inc <= 1);
          assert.ok(Math.abs(g.out ** 2 + g.inc ** 2 - 1) < 1e-9, `${fx}: equal power at ${i / 400} (beat ${beatP}, k ${k})`);
        }
      }
    }
  }
  const swap = fxGains('bassSwap', 0.3, 0.3, 0.75, 0.02);
  assert.ok(Math.abs(swap.out - swap.inc) < 1e-9, 'still equal level on the swap line');
});

test('a blend carries its beat to the player: the old track is gone a bar after a 30 s swap', () => {
  const tr = { mixOutMs: 200000, mixInMs: 500, crossfadeMs: 30000, tempoRatio: 1, style: 'blend', keyMatch: 'perfect', bpmDelta: 0, fx: 'bassSwap', swapAtMs: 15000, beatMs: 468.75 };
  assert.ok(Math.abs(transitionPoints(tr).beatP - 468.75 / 30000) < 1e-12);
  assert.equal(transitionPoints({ ...tr, beatMs: null }).beatP, 0);
  const plan = prepareBlend(tr, { posMs: 200000, durMs: 240000, rate: 1.02 });
  assert.ok(Math.abs(plan.beatP - 468.75 / 30000) < 1e-12, 'the same share of the transition at any rate');
  const clock = { t: 0 };
  const deck = () => ({ volume: 1, setVolume(v) { this.volume = v; }, setRate() {}, play() {}, pause() {} });
  const out = deck();
  const inc = deck();
  const runner = new BlendRunner(prepareBlend(tr, { posMs: 200000, durMs: 240000, rate: 1 }), out, inc, { now: () => clock.t, levels: () => ({ out: 0.8, inc: 0.8 }) });
  runner.start();
  clock.t = 14000;
  runner.step();
  assert.ok(out.volume > 0.7, `before the swap the old track leads (${out.volume})`);
  clock.t = 15000 + 1875;
  runner.step();
  assert.ok(out.volume < 0.1, `one bar after the swap the old track is gone (${out.volume})`);
  assert.ok(inc.volume > 0.79);
});

/* -------------------------------------------- blends shortened per style -------------------------------------------- */

test('shortenForPhone caps blends per style and keeps the end of the blend on the bar grid', () => {
  const tr = HOUSE.swap;
  const end = tr.mixOutMs + tr.crossfadeMs;
  const bar = tr.beatMs * 4;
  for (const [style, want] of [['auto', 8], ['energetic', 4], ['minimal', 4]]) {
    const s = shortenForPhone(tr, style);
    assert.equal(bars(s), want, style);
    assert.ok(Math.abs(s.mixOutMs + s.crossfadeMs - end) < 1, `${style}: the blend still ends where it was planned`);
    assert.equal(s.mixInMs, tr.mixInMs, `${style}: the incoming track still starts at its mix-in point`);
    assert.ok(onGrid(s.mixOutMs - 180, 124, 0), `${style}: mix-out ${s.mixOutMs} on A's bar line`);
    assert.ok(s.swapAtMs >= 0.25 * s.crossfadeMs && s.swapAtMs <= 0.75 * s.crossfadeMs, `${style}: swap ${s.swapAtMs} in the middle half`);
    assert.ok(Math.abs(s.swapAtMs / bar - Math.round(s.swapAtMs / bar)) < 0.01, `${style}: swap on a bar`);
  }
  assert.equal(shortenForPhone(tr, 'auto').phraseAligned, true, 'shifted by 8 bars: still on the phrase');
  assert.equal(shortenForPhone(tr, 'energetic').phraseAligned, false, 'shifted by 12 bars: no longer phrase-aligned');
  assert.equal(shortenForPhone(tr, 'smooth'), tr, 'Smooth keeps its long blend');
  // A swap line already in the middle of the new length stays (it is counted from the incoming track's start).
  assert.equal(shortenForPhone({ ...tr, swapAtMs: 4 * bar }, 'auto').swapAtMs, 4 * bar);
  // A drop-out inside a blend: 2 bars, still ending where planned.
  const echo = shortenForPhone({ ...tr, fx: 'echo', swapAtMs: undefined }, 'smooth');
  assert.equal(bars(echo), PHONE_ECHO_BARS);
  assert.ok(Math.abs(echo.mixOutMs + echo.crossfadeMs - end) < 1);
  // Slow songs: halved while longer than the style's time limit (8 bars at 100 BPM is 19.2 s).
  const slow = { ...tr, beatMs: 600, crossfadeMs: 16 * 2400, swapAtMs: 8 * 2400 };
  assert.equal(bars(shortenForPhone(slow, 'auto')), 4);
  assert.equal(bars(shortenForPhone(slow, 'energetic')), 2);
  assert.ok(shortenForPhone(slow, 'auto').crossfadeMs <= PHONE_BLEND_MAX_MS.auto);
  // Fades, cuts, blends without a beat and short blends are left alone.
  for (const x of [{ ...tr, style: 'fade' }, { ...tr, style: 'cut' }, { ...tr, beatMs: null }, { ...tr, crossfadeMs: 4 * bar }]) assert.equal(shortenForPhone(x, 'energetic'), x);
  assert.deepEqual(PHONE_BLEND_BARS, { auto: 8, smooth: 32, energetic: 4, minimal: 4 });
});

/* ----------------------------------------- drop-outs off the beat: quick cuts ----------------------------------------- */

test('a drop-out between unmatched beats is a quick cut on the old track\'s bar for Auto and Energetic', () => {
  for (const style of ['auto', 'energetic']) {
    const c = dropOutOnBeat(FAR.echo, style, FAR.a, FAR.b);
    assert.equal(c.style, 'cut', style);
    assert.equal(c.fx, 'none');
    assert.equal(c.crossfadeMs, QUICK_CUT_MS);
    const line = c.mixOutMs + QUICK_CUT_MS / 2;
    assert.ok(onGrid(line, 100, 180), `${style}: the cut ${line} is on A's bar line`);
    assert.ok(line >= FAR.echo.mixOutMs && line <= FAR.echo.mixOutMs + FAR.echo.crossfadeMs, `${style}: inside the planned drop-out`);
    assert.ok(onGrid(c.mixInMs + QUICK_CUT_MS / 2, 128, 180), `${style}: the new track enters on its bar line (${c.mixInMs + QUICK_CUT_MS / 2})`);
    assert.ok(c.mixInMs + QUICK_CUT_MS / 2 <= FAR.echo.mixInMs + 1, 'never further into the new track than planned');
    assert.equal(automixLabel(c), 'Quick cut');
  }
  // The planned mix-in moved off B's beat (the music-player rules cap the intro skip): back to B's bar line before it.
  const moved = dropOutOnBeat({ ...FAR.echo, mixInMs: 10100 }, 'auto', FAR.a, FAR.b);
  assert.equal(moved.mixInMs + QUICK_CUT_MS / 2, 180 + 5 * 1875);
  // Smooth, Minimal, or no beat grid on A: today's short plain crossfade.
  for (const [style, aa] of [['smooth', FAR.a], ['minimal', FAR.a], ['auto', null], ['energetic', ana('a', null)], ['auto', { ...FAR.a, downbeatMs: null, beatOffsetMs: null }]]) {
    const f = dropOutOnBeat(FAR.echo, style, aa, FAR.b);
    assert.deepEqual([f.style, f.fx], ['fade', 'none'], `${style} ${aa?.bpm ?? 'no grid'}`);
    assert.ok(f.crossfadeMs <= OFF_BEAT_FADE_MS);
  }
  // A drop-out inside a beat-matched blend, and other effects, stay.
  const blend = { ...HOUSE.swap, fx: 'echo', swapAtMs: undefined };
  assert.equal(dropOutOnBeat(blend, 'energetic', HOUSE.a, HOUSE.b), blend);
  assert.equal(dropOutOnBeat(FAR.smooth, 'auto', FAR.a, FAR.b), FAR.smooth);
});

/* ------------------------------------------- one entry point: phonePlan ------------------------------------------- */

test('every style plays differently on the phone: phonePlan on the server\'s plans', () => {
  const [ia, ib] = plainPair('house');
  const a = item(ia, 249422);
  const b = item(ib, 245490);
  const plan = (style, tr) => phonePlan(tr, a, HOUSE.a, b, HOUSE.b, style);
  const smooth = plan('smooth', HOUSE.swap);
  const auto = plan('auto', HOUSE.swap);
  const energetic = plan('energetic', HOUSE.swap);
  const minimal = plan('minimal', HOUSE.minimal);
  assert.deepEqual([smooth.fx, bars(smooth)], ['bassSwap', 16], 'Smooth keeps its long blend');
  assert.deepEqual([auto.fx, bars(auto)], ['bassSwap', 8]);
  assert.deepEqual([energetic.fx, bars(energetic)], ['bassSwap', 4]);
  assert.deepEqual([minimal.fx, bars(minimal)], ['none', 4]);
  for (const t of [smooth, auto, energetic, minimal]) {
    assert.ok(t.mixOutMs + t.crossfadeMs <= 249422, 'fits before the end of the outgoing track');
    assert.ok(t.crossfadeMs <= PHONE_BLEND_MAX_MS.smooth);
  }
  // Tempos too far apart: Auto and Energetic cut on the bar, Smooth fades slowly, Minimal crossfades briefly.
  const [fa, fb] = plainPair('far');
  const pa = item(fa, 308880);
  const pb = item(fb, 241680);
  const far = (style, tr) => phonePlan(tr, pa, FAR.a, pb, FAR.b, style);
  for (const style of ['auto', 'energetic']) {
    const c = far(style, FAR.echo);
    assert.deepEqual([c.style, c.fx, c.crossfadeMs], ['cut', 'none', QUICK_CUT_MS], style);
    assert.ok(onGrid(c.mixOutMs + QUICK_CUT_MS / 2, 100, 180), `${style}: cut on A's bar`);
    assert.ok(onGrid(c.mixInMs + QUICK_CUT_MS / 2, 128, 180), `${style}: B enters on its bar (after the music-player rules capped its intro skip)`);
    assert.ok(c.mixInMs <= 10100, 'the intro skip is still at most 10 s');
  }
  const slow = far('smooth', FAR.smooth);
  assert.deepEqual([slow.style, slow.fx], ['fade', 'filter']);
  assert.ok(slow.crossfadeMs >= 6000, `smooth: a slow fade (${slow.crossfadeMs})`);
  const plain = far('minimal', FAR.minimal);
  assert.deepEqual([plain.fx, plain.style], ['none', 'fade']);
  assert.ok(plain.crossfadeMs <= 3500);
  // The four styles don't all plan the same transition (they used to, on the phone).
  const sig = (t) => `${t.style}/${t.fx}/${Math.round(t.crossfadeMs / 1000)}`;
  assert.equal(new Set([smooth, auto, energetic, minimal].map(sig)).size, 4);
  assert.equal(new Set([far('auto', FAR.echo), far('smooth', FAR.smooth), far('minimal', FAR.minimal)].map(sig)).size, 3);
});

test('phonePlan: Automix\'s stretch limit, the local planner, and the Auto style\'s variety including cuts', () => {
  const [ia, ib] = plainPair('x');
  const a = item(ia, 249422);
  const b = item(ib, 245490);
  // A blend the phone would have to stretch past its limit becomes a plain crossfade.
  const wide = phonePlan({ ...HOUSE.swap, tempoRatio: 1.08 }, a, HOUSE.a, b, HOUSE.b, 'auto');
  assert.equal(wide.style, 'fade');
  // …but the advanced DJ's decks go to ±10 %.
  const dj = phonePlan({ ...HOUSE.swap, tempoRatio: 1.08 }, a, HOUSE.a, b, HOUSE.b, 'auto', DJ_MAX_STRETCH, { musicRules: false });
  assert.deepEqual([dj.style, bars(dj)], ['blend', 8]);
  // Auto, per pair (stable): an off-beat drop-out is a quick cut for most pairs and a short slow fade for some.
  const kinds = new Map();
  for (let i = 0; i < 60; i++) {
    const x = item(`p${i}`, 308880);
    const y = item(`q${i}`, 241680);
    const t = phonePlan(FAR.echo, x, FAR.a, y, FAR.b, 'auto');
    assert.deepEqual(phonePlan(FAR.echo, x, FAR.a, y, FAR.b, 'auto'), t, 'stable per pair');
    kinds.set(`${t.style}/${t.fx}`, (kinds.get(`${t.style}/${t.fx}`) ?? 0) + 1);
    if (t.fx === 'filter') assert.ok(t.crossfadeMs <= OFF_BEAT_FADE_MS, 'a varied slow fade between unmatched beats is short');
    // Other styles never vary.
    assert.equal(phonePlan(FAR.echo, x, FAR.a, y, FAR.b, 'energetic').style, 'cut');
  }
  assert.deepEqual([...kinds.keys()].sort(), ['cut/none', 'fade/filter']);
  assert.ok(kinds.get('cut/none') > kinds.get('fade/filter'), `mostly cuts: ${JSON.stringify([...kinds])}`);
  // A varied beat-matched drop-out is 2 bars on the phone, ending where the swap would have.
  let echo = null;
  for (let i = 0; i < 200 && !echo; i++) {
    const t = phonePlan(HOUSE.swap, item(`e${i}`, 249422), HOUSE.a, item(`f${i}`, 245490), HOUSE.b, 'auto');
    if (t.fx === 'echo') echo = t;
  }
  assert.ok(echo, 'some pairs get a drop-out');
  assert.equal(bars(echo), PHONE_ECHO_BARS);
  assert.ok(Math.abs(echo.mixOutMs + echo.crossfadeMs - (HOUSE.swap.mixOutMs + HOUSE.swap.crossfadeMs)) < 1);
});

/* ------------------------------------- the advanced DJ shapes its plans the same way ------------------------------------- */

test('advanced DJ: tracks are shaped in the listener\'s style, top-ups from the last track already listed', () => {
  const t = (id, analysis, transition) => ({ item: item(id, analysis?.durationMs ?? 240000), analysis, transition });
  const [ia, ib] = plainPair('dj');
  const first = t(ia, HOUSE.a, null);
  const second = t(ib, HOUSE.b, HOUSE.swap);
  const smooth = shapeDjTracks([first, second], null, 'smooth');
  const energetic = shapeDjTracks([first, second], null, 'energetic');
  assert.equal(smooth[0], first, 'the first track has nothing to mix from');
  assert.equal(bars(smooth[1].transition), 16);
  assert.equal(bars(energetic[1].transition), 4);
  assert.equal(energetic[1].item, second.item);
  // Top-up: the first new track mixes in from the last one already in the set.
  const [ic, id] = plainPair('dj2');
  const prev = t(ic, FAR.a, null);
  const next = t(id, FAR.b, FAR.echo);
  const [cut] = shapeDjTracks([next], prev, 'energetic');
  assert.deepEqual([cut.transition.style, cut.transition.crossfadeMs], ['cut', QUICK_CUT_MS]);
  assert.equal(shapeDjTracks([next], null, 'energetic')[0], next, 'nothing to mix from: left as it came');
  // No music-player rules for a DJ set: a long intro skip the server chose stays.
  const longIntro = { ...HOUSE.swap, mixInMs: 40180 };
  assert.equal(shapeDjTracks([first, t(ib, HOUSE.b, longIntro)], null, 'smooth')[1].transition.mixInMs, 40180);
});

/* ------------------------------------------ wiring in the players and settings ------------------------------------------ */

test('Automix, Your DJ and the DJ screen all use phonePlan in the listener\'s style; the style row is always shown', () => {
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const music = src('src/state/music.tsx');
  assert.match(music, /tr = phonePlan\(tr \?\? planAutomix\(a, aa, b, ab, style\), a, aa, b, ab, style\);/, 'Automix and Your DJ plans go through phonePlan');
  assert.match(music, /\.djTransitions\(\{ pairs: \[\{ from: a\.id, to: b\.id \}\], transitions: style,/, 'the server plans in the listener\'s style');
  assert.doesNotMatch(music, /sanitizePlan\(|varyFx\(/, 'no second shaping path');
  assert.match(music, /queue\.length - index - 1 >= \(yourDjRef\.current \? YOUR_DJ_LOW_WATER : MIX_LOW_WATER\)/, 'Your DJ asks for more only when 2 are left');
  const dj = src('src/state/dj.tsx');
  assert.match(dj, /req = \{ mode: 'mix', transitions: styleRef\.current, \.\.\.req \};/, 'the DJ screen sends the Transition style');
  assert.match(dj, /\.djMix\(\{ \.\.\.body, transitions: styleRef\.current, history, count: TOP_UP_COUNT \}\)/, 'top-ups too');
  assert.equal([...dj.matchAll(/shapeDjTracks\(/g)].length, 2, 'the first batch and every top-up are shaped');
  assert.match(dj, /fxGains\(f\.fx, p, f\.kSwap, f\.kCut, f\.beatP\)/, 'the DJ decks hand over within a beat too');
  assert.doesNotMatch(dj, /dropOutOnBeat\(/, 'shaped once, on arrival');
  const pb = src('app/settings/playback.tsx');
  const row = pb.indexOf("label={tr('app.playback.transitionStyle')}");
  assert.ok(row > 0);
  assert.doesNotMatch(pb.slice(Math.max(0, row - 300), row), /p\.automix \?\? AUTOMIX_DEFAULT \? \(/, 'not hidden while Automix is off');
  assert.match(src('app/dj.tsx'), /FX_LABEL\[x\.fx \?\? 'none'\] \?\? automixLabel\(x\)/, 'the queue names a cut or blend, not its raw id');
});
