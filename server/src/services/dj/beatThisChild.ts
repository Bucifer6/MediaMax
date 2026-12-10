/**
 * Beat This! beat and downbeat tracking, run as a child process of the Vibe server (beatModel.ts forks it): ONNX
 * Runtime for Node on the CPU, at below-normal priority, so neither the event loop nor playback waits for it and a
 * stuck or crashed run only costs this process.
 *
 * in  (IPC): { type: 'init', ortModule, model, threads }
 *            { type: 'job', id, ffmpeg, file, maxSeconds }
 * out (IPC): { type: 'ready', loadMs, threads }
 *            { type: 'done', id, beats, downbeats, seconds, ms }   (times in seconds)
 *            { type: 'error', id?, message }
 */
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { BT_BANDS, BT_RATE, beatsFromLogits, inferLogits, logMel } from './beatThis.js';

export interface BeatInit {
  type: 'init';
  ortModule: string;
  model: string;
  threads: number;
}
export interface BeatJob {
  type: 'job';
  id: string;
  ffmpeg: string;
  file: string;
  maxSeconds: number;
}
export type BeatReply =
  | { type: 'ready'; loadMs: number; threads: number }
  | { type: 'done'; id: string; beats: number[]; downbeats: number[]; seconds: number; ms: number }
  | { type: 'error'; id?: string; message: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
let ort: any = null;
let session: any = null;

const send = (m: BeatReply) => process.send?.(m);

async function init(m: BeatInit) {
  const t0 = Date.now();
  // Resolved from the runtime's own path: also works in the standalone build, whose embedded script can't require files.
  ort = createRequire(m.ortModule)(m.ortModule);
  const threads = Math.max(1, Math.min(64, Math.round(m.threads) || 1));
  session = await ort.InferenceSession.create(m.model, {
    executionProviders: ['cpu'], graphOptimizationLevel: 'all', intraOpNumThreads: threads, interOpNumThreads: 1,
  });
  send({ type: 'ready', loadMs: Date.now() - t0, threads });
}

/** Mono float PCM at 22050 Hz, the first maxSeconds of the file. */
function decode(ffmpeg: string, file: string, maxSeconds: number): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, ['-v', 'error', '-nostdin', '-threads', '1', '-i', file, '-t', String(maxSeconds), '-map', '0:a:0', '-ac', '1', '-ar', String(BT_RATE), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0, err = '';
    p.stdout.on('data', (c: Buffer) => { chunks.push(c); size += c.length; });
    p.stderr.on('data', (d) => (err = (err + d).slice(-500)));
    const t = setTimeout(() => p.kill('SIGKILL'), 180000);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => {
      clearTimeout(t);
      if (code !== 0 && !size) return reject(new Error(err.trim() || `ffmpeg exited with ${code}`));
      const buf = Buffer.concat(chunks, size);
      const out = new Float32Array(Math.floor(buf.length / 4));
      for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4);
      resolve(out);
    });
  });
}

async function job(m: BeatJob) {
  if (!session) throw new Error('Beat This! model not loaded');
  const t0 = Date.now();
  const pcm = await decode(m.ffmpeg, m.file, m.maxSeconds);
  if (pcm.length < BT_RATE * 5) throw new Error('Too short to analyse');
  const mel = logMel(pcm);
  const { beat, downbeat } = await inferLogits(mel, async (win, frames) => {
    const spect = new ort.Tensor('float32', win, [1, frames, BT_BANDS]);
    const r = await session.run({ spect });
    return { beat: r.beat.data as Float32Array, downbeat: r.downbeat.data as Float32Array };
  });
  const { beats, downbeats } = beatsFromLogits(beat, downbeat);
  send({ type: 'done', id: m.id, beats, downbeats, seconds: pcm.length / BT_RATE, ms: Date.now() - t0 });
}

if (process.send) {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    /* not permitted here */
  }
  let chain = Promise.resolve();
  process.on('message', (m: BeatInit | BeatJob) => {
    chain = chain.then(async () => {
      try {
        if (m.type === 'init') await init(m);
        else if (m.type === 'job') await job(m);
      } catch (e) {
        send({ type: 'error', id: m.type === 'job' ? m.id : undefined, message: (e as Error).message || String(e) });
      }
    });
  });
  process.on('disconnect', () => process.exit(0));
}
