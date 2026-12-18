// Phone DJ transitions: every plan (the server's or the local one) is shaped for volume-only players by phonePlan,
// so each Transition style sounds like itself on a phone or Fire TV (run: npm test in apps/mobile).
// The owner heard "only the smooth transition": the server's 16-32 bar blends played on volume alone, with swap and
// drop-out widths that grew with the transition, were 15-30 s two-song crossfades whatever the style or effect.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  automixLabel, BlendRunner, djMixOut, DJ_MAX_STRETCH, dropOutOnBeat, fxDoneP, fxGains, MIN_BEAT_CONFIDENCE, OFF_BEAT_FADE_MS, PHONE_BLEND_BARS, PHONE_BLEND_MAX_MS,
  PHONE_ECHO_BARS, PHONE_SWAP_BEATS, phonePlan, planAutomix, prepareBlend, QUICK_CUT_LATE_MS, QUICK_CUT_MS, shapeDjTracks, shortenForPhone, transitionPoints,
  varyFx,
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
  // A blend the phone would have to stretch past its ±6 % limit becomes a plain crossfade.
  const wide = phonePlan({ ...HOUSE.swap, tempoRatio: 1.08 }, a, HOUSE.a, b, HOUSE.b, 'auto');
  assert.equal(wide.style, 'fade');
  const djWide = phonePlan({ ...HOUSE.swap, tempoRatio: 1.08 }, a, HOUSE.a, b, HOUSE.b, 'auto', DJ_MAX_STRETCH, { musicRules: false });
  assert.equal(djWide.style, 'fade');
  // …within ±6 %, the advanced DJ's decks beat-match.
  const dj = phonePlan({ ...HOUSE.swap, tempoRatio: 1.05 }, a, HOUSE.a, b, HOUSE.b, 'auto', DJ_MAX_STRETCH, { musicRules: false });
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
  // The mix plays in the Transition style, unless it has its own (a DJ set's, the booth's choice): start, top-ups, decks.
  assert.match(dj, /const djStyle = \(\): DjTransitionPreference => setStyleRef\.current \?\? styleRef\.current;/);
  assert.match(dj, /setStyleRef\.current = req\.transitions \?\? styleRef\.current;\n\s*req = \{ mode: 'mix', \.\.\.req, transitions: djStyle\(\) \};/, 'the DJ screen sends the style, kept for the whole mix');
  // The booth starts with the setting and sends what its chip shows, Auto (per pair) included.
  const booth = src('app/dj.tsx');
  assert.match(booth, /const base: DjChoice = \{ \.\.\.DEFAULT_CHOICE, transitions: user\?\.preferences\.automixStyle \?\? DEFAULT_CHOICE\.transitions \};\n\s*const \[choice, setChoice\] = useState<DjChoice>\(\(\) => base\);/);
  assert.equal([...booth.matchAll(/choiceOfSet\(s, libraryGenres, base\)/g)].length, 2, 'a set keeps the setting unless it has its own');
  assert.match(booth, /isSetChoice\(s, \{ \.\.\.choice, transitions: s\.choice\.transitions \?\? base\.transitions \}, libraryGenres, base\)/);
  assert.match(booth, /req\.transitions = c\.transitions;\n\s*await dj\.start\(req,/);
  // A top-up still on its way when another mix starts is dropped, and doesn't block the new mix's top-ups.
  assert.match(dj, /const gen = startGenRef\.current;\n\s*const history = /);
  assert.match(dj, /if \(gen !== startGenRef\.current \|\| phaseRef\.current === 'idle' \|\| phaseRef\.current === 'ended'\) return;/);
  assert.match(dj, /exhaustedRef\.current = false;\n\s*fetchingRef\.current = false;/);
  // …and none before the first batch is in (it would race start()'s own request).
  assert.match(dj, /if \(mixPendingRef\.current \|\| !tracksRef\.current\.length\) return;/);
  assert.match(dj, /\.djMix\(\{ \.\.\.body, transitions: djStyle\(\), history, count: TOP_UP_COUNT \}\)/, 'top-ups too, a set\'s own kept');
  assert.equal([...dj.matchAll(/shapeDjTracks\([^;]*djStyle\(\)\);/g)].length, 2, 'shaped in the mix\'s style');
  assert.doesNotMatch(dj, /transitions: styleRef\.current|\[styleRef\.current\]|, styleRef\.current\)/, 'never the setting alone once a mix runs');
  assert.equal([...dj.matchAll(/shapeDjTracks\(/g)].length, 2, 'the first batch and every top-up are shaped');
  assert.match(dj, /fxGains\(f\.fx, p, f\.kSwap, f\.kCut, f\.beatP, f\.swapBeats, f\.trailBeats\)/, 'the DJ decks hand over within a beat too');
  assert.match(dj, /const sw = PHONE_SWAP_BEATS\[djStyle\(\)\]/, '…as wide as the mix style\'s swap');
  assert.doesNotMatch(dj, /dropOutOnBeat\(/, 'shaped once, on arrival');
  const pb = src('app/settings/playback.tsx');
  const row = pb.indexOf("label={tr('app.playback.transitionStyle')}");
  assert.ok(row > 0);
  assert.doesNotMatch(pb.slice(Math.max(0, row - 300), row), /p\.automix \?\? AUTOMIX_DEFAULT \? \(/, 'not hidden while Automix is off');
  assert.match(src('app/dj.tsx'), /<Badge icon=\{STYLE_ICON\[x\.style\]\} label=\{clip\?\.label \?\? automixLabel\(x\)\}/, 'the queue names what plays (volume-only, or a server clip\'s effect), not its raw id');
  assert.doesNotMatch(src('app/dj.tsx'), /FX_LABEL/, 'not "Filter fade" / "Echo out": the phone has no filter or echo');
  // Automix and Your DJ: the swap's width follows the style; a quick cut on Android in the background is a fade.
  assert.match(music, /const coarseClock = Platform\.OS === 'android' && AppState\.currentState !== 'active';/);
  assert.match(music, /prepareBlend\(tr, \{ posMs, durMs, rate: liveRateRef\.current \}, AUTOMIX_MAX_STRETCH, \{ coarseClock, style: st\.mixStyle \}\)/);
});

/* ------------------------------------------------- review fixes ------------------------------------------------- */

// Wall ms over which the old track goes from above 0.89 to below 0.1 in a prepared blend (BlendPlan), as played.
function planHandover(pl) {
  let from = null;
  let to = null;
  for (let t = 0; t <= pl.durMs; t += 2) {
    const g = fxGains(pl.tr.fx ?? 'none', t / pl.durMs, pl.kSwap, pl.kCut, pl.beatP, pl.swapBeats, pl.trailBeats);
    if (g.out > 0.89) from = t;
    if (to == null && g.out < 0.1) to = t;
  }
  return to - from;
}

test('a quick cut that would miss the bar (started late, or Android in the background) plays as a short plain fade', () => {
  const cut = dropOutOnBeat(FAR.echo, 'auto', FAR.a, FAR.b);
  assert.equal(cut.crossfadeMs, QUICK_CUT_MS);
  assert.ok(QUICK_CUT_LATE_MS >= 30 && QUICK_CUT_LATE_MS < 60);
  const at = (late) => ({ posMs: cut.mixOutMs + late, durMs: FAR.a.durationMs, rate: 1 });
  // On time (the foreground's arm timer and 50 ms tick): the cut on the bar.
  for (const late of [0, 30]) {
    const p = prepareBlend(cut, at(late));
    assert.deepEqual([p.tr.style, p.durMs, p.label], ['cut', QUICK_CUT_MS, 'Quick cut'], `late ${late} ms: still a cut`);
  }
  // Late: the new track's downbeat would land off the old one's bar, in one or two hard steps.
  for (const late of [60, 120, 240]) {
    const p = prepareBlend(cut, at(late));
    assert.deepEqual([p.tr.style, p.tr.fx, p.label], ['fade', 'none', 'Crossfade'], `late ${late} ms`);
    assert.ok(p.durMs >= 2000 && p.durMs <= OFF_BEAT_FADE_MS, `late ${late} ms: a short fade (${p.durMs} ms)`);
    assert.equal(p.startInMs, cut.mixInMs, 'the new track still starts from its bar line');
  }
  // A coarse clock (Android, app in the background): always the fade, even on time.
  for (const late of [0, 30, 120]) assert.equal(prepareBlend(cut, at(late), undefined, { coarseClock: true }).tr.style, 'fade', `coarse clock, late ${late}`);
  // Other plans are not touched: the server's 1.5 s cut, a beat-matched blend.
  assert.equal(prepareBlend({ ...cut, crossfadeMs: 1500 }, at(120), undefined, { coarseClock: true }).tr.style, 'cut');
  assert.equal(prepareBlend(HOUSE.swap, { posMs: HOUSE.swap.mixOutMs + 120, durMs: 249422, rate: 1 }, undefined, { coarseClock: true }).tr.style, 'blend');
  // Stepped as Android steps it in the background (player status updates every 250 ms), started 0-249 ms late:
  // many small equal-power steps, never a full-scale jump.
  for (let late = 0; late < 250; late += 9) {
    const clock = { t: 0 };
    const vols = { out: [], inc: [] };
    const deck = (k) => ({ setVolume(v) { vols[k].push(v); }, setRate() {}, play() {}, pause() {} });
    const r = new BlendRunner(prepareBlend(cut, at(late), undefined, { coarseClock: true }), deck('out'), deck('inc'), { now: () => clock.t, levels: () => ({ out: 1, inc: 1 }) });
    r.start();
    while (r.state === 'running' && clock.t < 10000) {
      clock.t += 250;
      r.step();
    }
    assert.equal(r.state, 'done');
    assert.ok(vols.out.length >= 8, `late ${late}: ${vols.out.length} steps`);
    for (const k of ['out', 'inc']) {
      for (let i = 1; i < vols[k].length; i++) assert.ok(Math.abs(vols[k][i] - vols[k][i - 1]) <= 0.3, `late ${late}: ${k} jumps ${vols[k][i - 1]} -> ${vols[k][i]}`);
    }
    for (let i = 1; i < vols.out.length; i++) assert.ok(vols.out[i] <= vols.out[i - 1] + 1e-9, `late ${late}: the old track only goes down`);
  }
});

test('Smooth swaps hand over gently (over a bar, trailing off over four); the other styles within a beat', () => {
  const [ia, ib] = plainPair('house');
  const a = item(ia, 249422);
  const b = item(ib, 245490);
  const run = (style, tr) => {
    const t = phonePlan(tr, a, HOUSE.a, b, HOUSE.b, style);
    return prepareBlend(t, { posMs: t.mixOutMs, durMs: 249422, rate: 1 }, undefined, { style });
  };
  const smooth = run('smooth', HOUSE.swap);
  const auto = run('auto', HOUSE.swap);
  const energetic = run('energetic', HOUSE.swap);
  const minimal = run('minimal', HOUSE.minimal);
  assert.deepEqual([smooth.tr.fx, auto.tr.fx, energetic.tr.fx, minimal.tr.fx], ['bassSwap', 'bassSwap', 'bassSwap', 'none']);
  assert.ok(smooth.durMs > 30000, `Smooth: a 31 s swap (${smooth.durMs})`);
  assert.deepEqual([smooth.swapBeats, smooth.trailBeats], [PHONE_SWAP_BEATS.smooth.cross, PHONE_SWAP_BEATS.smooth.trail]);
  const h = { smooth: planHandover(smooth), auto: planHandover(auto), energetic: planHandover(energetic), minimal: planHandover(minimal) };
  const beat = HOUSE.swap.beatMs;
  assert.ok(h.smooth > h.auto, `Smooth hands over more gently than Auto: ${JSON.stringify(h)}`);
  assert.ok(h.auto >= h.energetic - 20, `Auto no more abruptly than Energetic: ${JSON.stringify(h)}`);
  assert.ok(h.smooth >= h.minimal, `Smooth no more abruptly than Minimal's plain blend: ${JSON.stringify(h)}`);
  assert.ok(h.auto <= 5 * beat && h.energetic <= 5 * beat, `Auto and Energetic within 5 beats: ${JSON.stringify(h)}`);
  assert.ok(h.smooth <= (PHONE_SWAP_BEATS.smooth.cross + PHONE_SWAP_BEATS.smooth.trail) * beat, `Smooth still done within its bar and trail: ${h.smooth}`);
  // Smooth's wider swap is still equal power, starts on the old track and ends on the new one.
  const { cross, trail } = PHONE_SWAP_BEATS.smooth;
  for (const beatP of [0.004, 0.0156, 0.0625, 0.25]) {
    for (const k of [0.2, 0.5, 0.8]) {
      assert.equal(fxGains('bassSwap', 0, k, k, beatP, cross, trail).out, 1);
      assert.ok(fxGains('bassSwap', 1, k, k, beatP, cross, trail).out < 1e-9);
      for (let i = 0; i <= 200; i++) {
        const g = fxGains('bassSwap', i / 200, k, k, beatP, cross, trail);
        assert.ok(Math.abs(g.out ** 2 + g.inc ** 2 - 1) < 1e-9, `equal power at ${i / 200} (beat ${beatP}, k ${k})`);
      }
    }
  }
  // Without a style (or a beat), today's widths.
  assert.equal(prepareBlend(HOUSE.swap, { posMs: HOUSE.swap.mixOutMs, durMs: 249422, rate: 1 }).swapBeats, 1);
});

test('a beat-timed swap or drop-out completes once the old track is silent: a pause after that keeps the new track', () => {
  const [ia, ib] = plainPair('house');
  const t = phonePlan(HOUSE.swap, item(ia, 249422), HOUSE.a, item(ib, 245490), HOUSE.b, 'smooth');
  const pl = prepareBlend(t, { posMs: t.mixOutMs, durMs: 249422, rate: 1 }, undefined, { style: 'smooth' });
  assert.ok(pl.doneP > 0.5 && pl.doneP < 0.9, `the old track is silent from ${pl.doneP} of the blend`);
  for (let p = pl.doneP; p <= 1; p += 0.01) {
    assert.ok(fxGains(pl.tr.fx, p, pl.kSwap, pl.kCut, pl.beatP, pl.swapBeats, pl.trailBeats).out < 1e-6, `silent for good at ${p}`);
  }
  const run = (atMs) => {
    const clock = { t: 0 };
    const deck = () => ({ volume: 1, paused: false, setVolume(v) { this.volume = v; }, setRate() {}, play() { this.paused = false; }, pause() { this.paused = true; } });
    const out = deck();
    const inc = deck();
    const r = new BlendRunner(pl, out, inc, { now: () => clock.t, levels: () => ({ out: 0.8, inc: 0.8 }) });
    r.start();
    clock.t = atMs;
    return { r, out, inc, state: r.step() };
  };
  // Just before: still mixing (a pause brings the old track back, as before).
  const before = run(pl.doneP * pl.durMs - 300);
  assert.equal(before.state, 'running');
  // Just after: done, so the player has moved on to the new track; a pause no longer cuts back to the old one.
  const after = run(pl.doneP * pl.durMs + 20);
  assert.equal(after.state, 'done');
  assert.equal(after.r.cut(), false);
  assert.ok(after.out.paused && after.out.volume === 0 && Math.abs(after.inc.volume - 0.8) < 1e-9);
  // fxDoneP: a beat-timed drop-out right after its drop; slow fades, plain blends and shapes without a beat at the end.
  const kCut = 0.75;
  assert.ok(Math.abs(fxDoneP('echo', 0.5, kCut, 0.05) - (kCut + 0.0125)) < 1e-12);
  for (const [fx, beatP] of [['filter', 0.05], ['none', 0.05], ['bassSwap', 0], ['echo', 0]]) assert.equal(fxDoneP(fx, 0.5, 0.75, beatP), 1, `${fx} beat ${beatP}`);
  // A slow fade still runs to its end.
  const fade = prepareBlend(FAR.smooth, { posMs: FAR.smooth.mixOutMs, durMs: FAR.a.durationMs, rate: 1 }, undefined, { style: 'smooth' });
  assert.equal(fade.doneP, 1);
});

test('a drop-out needs a confident beat grid for a quick cut, as the server\'s echo-out does', () => {
  assert.equal(MIN_BEAT_CONFIDENCE, 0.35);
  const [ia, ib] = plainPair('far');
  const a = item(ia, 308880);
  const b = item(ib, 241680);
  // Energetic, the local planner (the server's plans failed): a beat but an unreliable one (classical, ambient).
  const lowA = { ...FAR.a, bpmConfidence: 0.12 };
  const local = planAutomix(a, lowA, b, FAR.b, 'energetic');
  assert.equal(local.fx, 'echo', 'the local planner (kept in step with the web) still asks for a drop-out');
  const p = phonePlan(local, a, lowA, b, FAR.b, 'energetic');
  assert.deepEqual([p.style, p.fx, p.beatMs, p.tempoRatio], ['fade', 'bassSwap', null, 1], 'Energetic swaps by volume without a beat cut');
  assert.equal(p.swapAtMs, p.crossfadeMs / 2);
  assert.ok(p.crossfadeMs > 0 && p.crossfadeMs <= OFF_BEAT_FADE_MS);
  for (const conf of [0.12, null, undefined]) {
    assert.equal(dropOutOnBeat(FAR.echo, 'energetic', { ...FAR.a, bpmConfidence: conf }, FAR.b).style, 'fade', `A's confidence ${conf}`);
  }
  // B's grid isn't trusted: the cut keeps the planned mix-in instead of moving it to a bar line.
  const kept = dropOutOnBeat({ ...FAR.echo, mixInMs: 10100 }, 'auto', FAR.a, { ...FAR.b, bpmConfidence: 0.1 });
  assert.equal(kept.style, 'cut');
  assert.equal(kept.mixInMs, 10100 - QUICK_CUT_MS / 2);
  // Confident: still moved to B's bar line (the earlier test).
  assert.equal(dropOutOnBeat({ ...FAR.echo, mixInMs: 10100 }, 'auto', FAR.a, FAR.b).mixInMs + QUICK_CUT_MS / 2, 180 + 5 * 1875);
});

test('a "cut" is labelled a quick cut only when it is one; the DJ screen shows any transition\'s length from 1 s', () => {
  const [ia, ib] = plainPair('far');
  const a = item(ia, 308880);
  const b = item(ib, 241680);
  // Smooth, A without a beat grid and the keys clash: the server's 8 s plain "cut".
  const noBeatA = { ...FAR.a, bpm: null, bpmConfidence: null, beatOffsetMs: null, downbeatMs: null };
  const smoothCut = { mixOutMs: 290000, mixInMs: 180, crossfadeMs: 8000, tempoRatio: 1, style: 'cut', keyMatch: 'clash', bpmDelta: null, fx: 'none', beatMs: null };
  const p = phonePlan(smoothCut, a, noBeatA, b, FAR.b, 'smooth');
  assert.ok(p.crossfadeMs > 2000, `still a long fade (${p.crossfadeMs})`);
  assert.equal(automixLabel(p), 'Crossfade');
  assert.equal(prepareBlend(p, { posMs: p.mixOutMs, durMs: 308880, rate: 1 }, undefined, { style: 'smooth' }).label, 'Crossfade');
  assert.equal(automixLabel({ style: 'cut', fx: 'none', crossfadeMs: QUICK_CUT_MS }), 'Quick cut');
  assert.equal(automixLabel({ style: 'cut', fx: 'none', crossfadeMs: 1500 }), 'Quick cut');
  const dj = readFileSync(new URL('../app/dj.tsx', import.meta.url), 'utf8');
  assert.match(dj, /\{x\.crossfadeMs >= 1000 \? <Badge label=\{tx\('app\.dj\.sMix'/, 'the length badge follows the length, not the style');
});

test('Your DJ and booth top-ups vary server fades even with BPM tags but no usable grid', () => {
  const a = item('out');
  const aa = ana(a.id, 128, { bpmConfidence: 0.1 });
  const base = { style: 'fade', mixOutMs: 232000, mixInMs: 300, crossfadeMs: 6000, tempoRatio: 1, beatMs: 468.75 };
  for (const fx of ['none', 'filter']) {
    const raw = { ...base, fx };
    const kinds = new Set();
    for (let i = 0; i < 60; i++) {
      const b = item('song-' + i);
      const ab = ana(b.id, 124, { beatOffsetMs: null, downbeatMs: null });
      const tr = phonePlan(raw, a, aa, b, ab, 'auto');
      const [topUp] = shapeDjTracks([{ item: b, analysis: ab, transition: raw }], { item: a, analysis: aa }, 'auto');
      assert.deepEqual(topUp.transition, tr);
      assert.equal(tr.mixOutMs + tr.crossfadeMs, 238000);
      assert.equal(tr.mixInMs, 300);
      assert.equal(tr.tempoRatio, 1);
      const p = prepareBlend(tr, { posMs: tr.mixOutMs, durMs: a.durationMs, rate: 1 });
      kinds.add(p.label);
      if (tr.fx === 'bassSwap') {
        assert.equal(p.beatP, 0);
        assert.equal(p.durMs, 2400);
        assert.ok(fxGains(tr.fx, 0.4, p.kSwap).inc < 0.33);
        assert.ok(fxGains(tr.fx, 0.6, p.kSwap).inc > 0.94);
      }
    }
    assert.deepEqual(kinds, new Set(['Crossfade', 'Slow fade', 'Swap']));
  }
  const raw = { ...base, fx: 'none' };
  for (const style of ['smooth', 'minimal']) assert.equal(phonePlan(raw, a, aa, item('in'), null, style).fx, 'none');
  assert.equal(phonePlan({ ...raw, crossfadeMs: 900 }, a, aa, item('in'), null, 'energetic').fx, 'none');
});

test('the booth keeps a bar cut near the end and clamps only an overrun', () => {
  const tr = { mixOutMs: 239500, crossfadeMs: 200 };
  assert.equal(djMixOut(tr, 240000), 239500);
  assert.equal(djMixOut(tr, 239600), 239400);
  assert.equal(djMixOut(tr, 0), 239500);
  assert.equal(djMixOut(tr, 100), 0);
});
