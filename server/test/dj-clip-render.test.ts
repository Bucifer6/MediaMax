// Clip rendering: the timing fields the phone relies on, FLAC output, and A's and B's onsets landing where the timing
// rule says (clip ms c ↔ A ms aStartMs + c in the lead, ↔ B ms bStartMs + (c − leadMs) × ratio in the tail).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DjTransition } from '@mediamax/shared';
import { buildTransitionGraph, ffmpegFilterHasOption, ffmpegHasFilter, renderTransition } from '../src/services/dj/render.ts';

const ffmpeg = process.env.MEDIAMAX_FFMPEG ?? 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version']).status === 0;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-djclip-'));

const T = (o: Partial<DjTransition>): DjTransition => ({ mixOutMs: 120000, mixInMs: 4000, crossfadeMs: 16000, tempoRatio: 1.04, style: 'blend', keyMatch: 'compatible', bpmDelta: 3, fx: 'none', ...o });
const SR = 44100;

test('clip plan: lead, transition, ratio and total', () => {
  const plan = buildTransitionGraph(T({}), { leadMs: 6000, tailMs: 8000, glideMs: 0 });
  assert.equal(plan.leadMs, 6000);
  assert.equal(plan.aStartMs, 114000);
  assert.equal(plan.transitionMs, 16000);
  assert.equal(plan.ratio, 1.04);
  assert.equal(plan.totalMs, 30000);
  assert.equal(plan.bStartMs, 4000);
});

test('clip plan: a mix-out shorter than the lead shortens the lead', () => {
  const plan = buildTransitionGraph(T({ mixOutMs: 3000 }), { leadMs: 6000, tailMs: 8000, glideMs: 0 });
  assert.equal(plan.leadMs, 3000);
  assert.equal(plan.aStartMs, 0);
});

test('clip plan: a fade plays B at rate 1', () => {
  const plan = buildTransitionGraph(T({ style: 'fade' }), { leadMs: 6000, tailMs: 8000, glideMs: 0 });
  assert.equal(plan.ratio, 1);
});

test('clip plan: a blend too close to 1 to stretch reports ratio 1 (B plays unstretched)', () => {
  const plan = buildTransitionGraph(T({ tempoRatio: 1.0003 }), { leadMs: 6000, tailMs: 8000, glideMs: 0 });
  assert.equal(plan.stretch, 'none');
  assert.equal(plan.ratio, 1);
  assert.equal(buildTransitionGraph(T({ tempoRatio: 1.0006 }), { leadMs: 6000, tailMs: 8000, glideMs: 0, rubberband: true }).ratio, 1.0006);
});

test('clip plan: the limiter\'s lookahead delay is compensated (latency=1, or trimmed off the front on older ffmpeg)', () => {
  assert.match(buildTransitionGraph(T({}), {}).graph, /alimiter=[^;\]]*:latency=1\[out\]$/);
  assert.match(buildTransitionGraph(T({}), { limiterLatency: false }).graph, /atrim=end_sample=1411420,alimiter=limit=0\.97:level=disabled,atrim=start_sample=220,asetpts=N\/SR\/TB\[out\]$/);
  // The probe: FFmpeg 5.0+ has the option; an unknown option or a binary that is not ffmpeg reads as missing.
  const major = Number(/ffmpeg version n?(\d+)/.exec(String(spawnSync(ffmpeg, ['-version']).stdout))?.[1]);
  if (hasFfmpeg && major >= 5) assert.equal(ffmpegFilterHasOption('alimiter', 'latency', ffmpeg), true);
  assert.equal(ffmpegFilterHasOption('alimiter', 'no_such_option', ffmpeg), false);
  assert.equal(ffmpegFilterHasOption('alimiter', 'latency', '/nonexistent/ffmpeg'), false);
});

/** Decode a file to 44.1 kHz mono s16 samples. */
function decode(file: string): Int16Array {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, String(r.stderr));
  const b = r.stdout;
  return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2));
}

/** Silence, and a 5 ms 1 kHz click every 500 ms starting at 0 (made once). */
let inputs: { silence: string; clicks: string } | null = null;
function makeInputs() {
  if (inputs) return inputs;
  const silence = path.join(tmp, 'silence.wav');
  const clicks = path.join(tmp, 'clicks.wav');
  const run = (args: string[]) => assert.equal(spawnSync(ffmpeg, ['-v', 'error', '-y', ...args]).status, 0);
  run(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', silence]);
  run(['-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.005),0.9*sin(2*PI*1000*t),0)':s=44100:c=stereo:d=40", clicks]);
  return (inputs = { silence, clicks });
}

/** Click onsets (ms): a rising edge past 0.3 FS after at least 20 ms below it. */
function onsets(pcm: Int16Array, fromMs: number, toMs: number): number[] {
  const out: number[] = [];
  let lastLoud = -Infinity;
  for (let i = Math.round((fromMs / 1000) * SR); i < Math.min(pcm.length, Math.round((toMs / 1000) * SR)); i++) {
    if (Math.abs(pcm[i]) <= 0.3 * 32768) continue;
    if (i - lastLoud > 0.02 * SR) out.push((i / SR) * 1000);
    lastLoud = i;
  }
  return out;
}

/**
 * Render `tr` with clicks on one side (A or B) and silence on the other; the error (ms, late > 0) of every click
 * against the timing rule: A's in the lead, or B's once B is alone at full level (after the transition).
 */
async function clickErrors(side: 'A' | 'B', tr: DjTransition, rubberband: boolean, name: string, limiterLatency = true) {
  const { silence, clicks } = makeInputs();
  const plan = buildTransitionGraph(tr, { leadMs: 6000, tailMs: 8000, glideMs: 0, rubberband, limiterLatency });
  const out = path.join(tmp, `${name}.flac`);
  await renderTransition(side === 'A' ? clicks : silence, side === 'A' ? silence : clicks, plan, out, 'flac');
  const pcm = decode(out);
  assert.ok(Math.abs(pcm.length - Math.round((plan.totalMs / 1000) * SR)) <= 1, `length ${pcm.length}`);
  const errs: number[] = [];
  if (side === 'A') {
    for (const o of onsets(pcm, 0, plan.leadMs)) {
      const k = Math.round((plan.aStartMs + o) / 500);
      errs.push(o - (k * 500 - plan.aStartMs));
    }
  } else {
    for (const o of onsets(pcm, plan.leadMs + plan.transitionMs, plan.totalMs - 10)) {
      const k = Math.round((plan.bStartMs + (o - plan.leadMs) * plan.ratio) / 500);
      errs.push(o - (plan.leadMs + (k * 500 - plan.bStartMs) / plan.ratio));
    }
  }
  assert.ok(errs.length >= 6, `found ${errs.length} onsets`);
  return { plan, errs };
}

const show = (errs: number[]) => errs.map((e) => e.toFixed(2)).join(' ');
const tr = T({ mixOutMs: 20000, mixInMs: 4000, crossfadeMs: 8000, tempoRatio: 1.04 });

test('clip render: A\'s clicks in the lead land on the timing rule (blend, fade, bass swap)', { skip: !hasFfmpeg }, async () => {
  for (const [name, t] of [['blend', tr], ['fade', T({ ...tr, style: 'fade', tempoRatio: 1 })], ['bassSwap', T({ ...tr, fx: 'bassSwap' })]] as const) {
    const { errs } = await clickErrors('A', t, false, `a-${name}`);
    assert.ok(errs.every((e) => Math.abs(e) <= 2), `${name}: ${show(errs)}`);
  }
});

test('clip render: unstretched B (ratio 1, and 1.0003 rendered at 1) lands on the timing rule', { skip: !hasFfmpeg }, async () => {
  for (const ratio of [1, 1.0003]) {
    const { plan, errs } = await clickErrors('B', T({ ...tr, tempoRatio: ratio }), false, `b-${ratio}`);
    assert.equal(plan.stretch, 'none');
    assert.equal(plan.ratio, 1);
    assert.ok(errs.every((e) => Math.abs(e) <= 2), `ratio ${ratio}: ${show(errs)}`);
  }
});

test('clip render on an ffmpeg without alimiter latency: the front trim keeps A and B on the timing rule', { skip: !hasFfmpeg }, async () => {
  const a = await clickErrors('A', tr, false, 'old-a', false);
  assert.ok(a.errs.every((e) => Math.abs(e) <= 2), `A: ${show(a.errs)}`);
  const b = await clickErrors('B', T({ ...tr, tempoRatio: 1 }), false, 'old-b', false);
  assert.ok(b.errs.every((e) => Math.abs(e) <= 2), `B: ${show(b.errs)}`);
});

for (const rubberband of [false, true]) {
  test(`clip render (${rubberband ? 'rubberband' : 'atempo'}): stretched B's clicks land on the timing rule`, { skip: !hasFfmpeg || (rubberband && !ffmpegHasFilter('rubberband')) }, async () => {
    for (const ratio of [0.96, 1.04, 1.1]) {
      const { plan, errs } = await clickErrors('B', T({ ...tr, tempoRatio: ratio }), rubberband, `b-${rubberband}-${ratio}`);
      assert.equal(plan.stretch, rubberband ? 'rubberband' : 'atempo');
      assert.equal(plan.ratio, ratio);
      if (rubberband) {
        assert.ok(errs.every((e) => Math.abs(e) <= 2), `ratio ${ratio}: ${show(errs)}`);
      } else {
        // atempo's WSOLA segments spread clicks over about 4 ms, and below 1 a click split across a repeated segment
        // can land 10-15 ms late: most clicks (5 in 6) within ±2.5 ms, and none early.
        const near = errs.filter((e) => Math.abs(e) <= 2.5).length;
        assert.ok(near >= (errs.length * 5) / 6, `ratio ${ratio}: ${near}/${errs.length} near: ${show(errs)}`);
        assert.ok(errs.every((e) => e >= -2.5), `ratio ${ratio}: ${show(errs)}`);
      }
    }
  });
}
