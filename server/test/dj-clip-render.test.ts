// Clip rendering: the timing fields the phone relies on, FLAC output, and B's onsets landing where the formula says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DjTransition } from '@mediamax/shared';
import { buildTransitionGraph, ffmpegHasFilter, renderTransition } from '../src/services/dj/render.ts';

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

/** Decode a file to 44.1 kHz mono s16 samples. */
function decode(file: string): Int16Array {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 's16le', '-'], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, String(r.stderr));
  const b = r.stdout;
  return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2));
}

/** A = silence, B = a 5 ms 1 kHz click every 500 ms starting at 0. */
function makeInputs() {
  const a = path.join(tmp, 'a.wav');
  const b = path.join(tmp, 'b.wav');
  const run = (args: string[]) => assert.equal(spawnSync(ffmpeg, ['-v', 'error', '-y', ...args]).status, 0);
  run(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo', '-t', '40', a]);
  run(['-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,0.5),0.005),0.9*sin(2*PI*1000*t),0)':s=44100:c=stereo:d=40", b]);
  return { a, b };
}

const tr = T({ mixOutMs: 20000, mixInMs: 4000, crossfadeMs: 8000, tempoRatio: 1.04 });

for (const rubberband of [false, true]) {
  test(`clip render (${rubberband ? 'rubberband' : 'atempo'}): B's clicks land on the timing rule`, { skip: !hasFfmpeg || (rubberband && !ffmpegHasFilter('rubberband')) }, async () => {
    const { a, b } = makeInputs();
    const plan = buildTransitionGraph(tr, { leadMs: 6000, tailMs: 8000, glideMs: 0, rubberband });
    const out = path.join(tmp, `clip-${rubberband}.flac`);
    await renderTransition(a, b, plan, out, 'flac');
    const pcm = decode(out);
    assert.ok(Math.abs(pcm.length - Math.round((plan.totalMs / 1000) * SR)) <= 1, `length ${pcm.length}`);
    // Onsets (rising edge past 0.3 FS) once B is alone at full level.
    const from = Math.round(((plan.leadMs + plan.transitionMs) / 1000) * SR);
    const onsets: number[] = [];
    let quiet = true;
    for (let i = from; i < pcm.length; i++) {
      const loud = Math.abs(pcm[i]) > 0.3 * 32768;
      if (loud && quiet) onsets.push((i / SR) * 1000);
      // a click is 5 ms; re-arm after 20 ms of silence
      if (loud) quiet = false;
      else if (!quiet && i > 0 && pcm.slice(Math.max(0, i - 882), i + 1).every((x) => Math.abs(x) <= 0.3 * 32768)) quiet = true;
    }
    assert.ok(onsets.length >= 6, `found ${onsets.length} onsets`);
    for (const o of onsets) {
      // B ms at this clip position, then the nearest click
      const bMs = plan.bStartMs + (o - plan.leadMs) * plan.ratio;
      const k = Math.round(bMs / 500);
      const expected = plan.leadMs + (k * 500 - plan.bStartMs) / plan.ratio;
      assert.ok(Math.abs(o - expected) <= 5, `onset ${o.toFixed(1)} ms, expected ${expected.toFixed(1)} (k=${k})`);
    }
  });
}
