import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DjTransition } from '@mediamax/shared';
import { config } from '../../config.js';
import { badRequest, retryLater } from '../../util/errors.js';
import { buildTransitionGraph, ffmpegFilterHasOption, ffmpegHasFilter, renderTransition } from './render.js';

/** Server-rendered transition clips for the phone app: lead + transition + tail as a sample-exact FLAC/WAV, cached. */

/** Part of every clip's cache key: bump when the render changes, so clips rendered the old way are not served. 2: alimiter latency compensated, stretch latency by ratio, ratio 1 when B is not stretched. */
export const CLIP_RENDERER_VERSION = 2;
export const CLIP_CACHE_CAP_BYTES = 512 * 1024 * 1024;

export interface ClipSource {
  id: string;
  path: string;
  durationMs: number;
}

export interface ClipMeta {
  id: string;
  from: string;
  to: string;
  format: 'flac' | 'wav';
  aStartMs: number;
  leadMs: number;
  transitionMs: number;
  totalMs: number;
  ratio: number;
  bStartMs: number;
  transition: DjTransition;
}

type ClipFormat = ClipMeta['format'];
type StatSource = ClipSource & { size: number; mtimeMs: number };

let queueWaitMs = 8000;
/** Test hook: how long a render waits for a free slot before the server answers busy. */
export function setClipQueueWaitForTest(ms: number): void {
  queueWaitMs = ms;
}

const envLimit = Math.round(Number(process.env.MEDIAMAX_DJ_CLIP_RENDERS));
let renderLimit = Number.isFinite(envLimit) && envLimit > 0 ? Math.min(8, Math.max(1, envLimit)) : 2;
/** Test hook: how many clips render at once (the env var is read once, at load). */
export function setClipRenderLimitForTest(n: number): void {
  renderLimit = Math.min(8, Math.max(1, Math.round(n)));
}

const clipDir = () => {
  const dir = path.join(config.cacheDir, 'dj-clips');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/** Checks a phone-sent transition against the two tracks. Returns it without key shift and with the crossfade inside A. */
export function validateClipTransition(tr: DjTransition, durA: number, durB: number): DjTransition {
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  if (!num(tr?.crossfadeMs) || tr.crossfadeMs < 300 || tr.crossfadeMs > 48000) throw badRequest('crossfadeMs must be 300–48000');
  if (!num(tr.mixOutMs) || tr.mixOutMs < 0 || tr.mixOutMs > durA) throw badRequest('mixOutMs must be inside the outgoing track');
  if (!num(tr.mixInMs) || tr.mixInMs < 0 || tr.mixInMs >= durB) throw badRequest('mixInMs must be inside the incoming track');
  if (tr.style === 'blend' && (!num(tr.tempoRatio) || Math.abs(tr.tempoRatio - 1) > 0.16)) throw badRequest('tempoRatio must be within 16% of 1');
  const { pitchShiftSemitones: _pitch, ...rest } = tr;
  return { ...rest, crossfadeMs: Math.min(tr.crossfadeMs, durA - tr.mixOutMs) };
}

const clamp = (v: number | undefined, lo: number, hi: number, def: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

export function clipLimits(lead?: number, tail?: number): { leadMs: number; tailMs: number } {
  return { leadMs: clamp(lead, 2000, 10000, 6000), tailMs: clamp(tail, 4000, 12000, 8000) };
}

export function clipKey(a: StatSource, b: StatSource, tr: DjTransition, leadMs: number, tailMs: number, format: ClipFormat, rubberband: boolean): string {
  const src = (s: StatSource) => [s.id, s.path, s.durationMs, s.size, s.mtimeMs];
  return crypto.createHash('sha256').update(JSON.stringify([CLIP_RENDERER_VERSION, src(a), src(b), tr, leadMs, tailMs, format, rubberband])).digest('hex').slice(0, 32);
}

const CLIP_ID_RE = /^[0-9a-f]{32}$/;

/**
 * The cache path of one clip file: `<dir>/<id>.<ext>`, or null when the id is not a 32-character lower-case hex key.
 * The extension is mapped to a literal so nothing from outside reaches the name, and the containment check is written
 * the way code scanning recognises (as in backupPath): the result must start with the cache directory and a separator.
 */
export function clipPath(dir: string, id: string, ext: 'flac' | 'wav' | 'json'): string | null {
  if (!CLIP_ID_RE.test(id)) return null;
  const literal = ext === 'wav' ? 'wav' : ext === 'json' ? 'json' : 'flac';
  const p = path.join(dir, `${id}.${literal}`);
  if (!p.startsWith(dir + path.sep)) return null;
  return p;
}

const mustClipPath = (dir: string, id: string, ext: 'flac' | 'wav' | 'json'): string => {
  const p = clipPath(dir, id, ext);
  if (!p) throw new Error('Invalid clip id');
  return p;
};

const readMeta = (dir: string, id: string): ClipMeta | null => {
  const p = clipPath(dir, id, 'json');
  if (!p) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as ClipMeta;
  } catch {
    return null;
  }
};

interface Job {
  promise: Promise<ClipMeta>;
  ctrl: AbortController;
  waiters: number;
}
const jobs = new Map<string, Job>();
let running = 0;
const slotWaiters: (() => void)[] = [];

/** A free render slot, within `queueWaitMs`; `signal` gives up the wait. */
function acquireSlot(signal: AbortSignal): Promise<void> {
  if (running < renderLimit) {
    running++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    };
    const grant = () => {
      done();
      running++;
      resolve();
    };
    const drop = () => {
      const i = slotWaiters.indexOf(grant);
      if (i >= 0) slotWaiters.splice(i, 1);
    };
    const timer = setTimeout(() => {
      drop();
      done();
      reject(retryLater(503, 'The server is busy rendering other transitions. Try again shortly.', 'busy', 5));
    }, queueWaitMs);
    const onAbort = () => {
      drop();
      done();
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    slotWaiters.push(grant);
  });
}

function releaseSlot(): void {
  running--;
  slotWaiters.shift()?.();
}

async function doRender(a: ClipSource, b: ClipSource, tr: DjTransition, id: string, opts: { leadMs: number; tailMs: number; format: ClipFormat }, rubberband: boolean, signal: AbortSignal): Promise<ClipMeta> {
  const dir = clipDir();
  await acquireSlot(signal);
  const finalClip = mustClipPath(dir, id, opts.format);
  const finalMeta = mustClipPath(dir, id, 'json');
  const tmp = `${finalMeta.slice(0, -'.json'.length)}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`; // built from the confined path
  const tmpClip = `${tmp}.${opts.format === 'wav' ? 'wav' : 'flac'}`; // a literal extension, so nothing from the request reaches the name
  const tmpMeta = `${tmp}.json`;
  try {
    const plan = buildTransitionGraph(tr, { leadMs: opts.leadMs, tailMs: opts.tailMs, glideMs: 0, rubberband, limiterLatency: ffmpegFilterHasOption('alimiter', 'latency') });
    await renderTransition(a.path, b.path, plan, tmpClip, opts.format, undefined, signal);
    const meta: ClipMeta = {
      id, from: a.id, to: b.id, format: opts.format, aStartMs: plan.aStartMs, leadMs: plan.leadMs, transitionMs: plan.transitionMs,
      totalMs: plan.totalMs, ratio: plan.ratio, bStartMs: plan.bStartMs, transition: tr,
    };
    fs.writeFileSync(tmpMeta, JSON.stringify(meta));
    fs.renameSync(tmpClip, finalClip);
    fs.renameSync(tmpMeta, finalMeta);
    return meta;
  } finally {
    releaseSlot();
    fs.rmSync(tmpClip, { force: true });
    fs.rmSync(tmpMeta, { force: true });
  }
}

/** Renders (or finds in the cache) the clip for a transition. Concurrent identical requests share one render. */
export async function renderClip(a: ClipSource, b: ClipSource, tr: DjTransition, opts: { leadMs: number; tailMs: number; format: ClipFormat; signal?: AbortSignal }): Promise<ClipMeta> {
  const stat = (s: ClipSource): StatSource => {
    const st = fs.statSync(s.path);
    return { ...s, size: st.size, mtimeMs: st.mtimeMs };
  };
  const rubberband = ffmpegHasFilter('rubberband');
  const id = clipKey(stat(a), stat(b), tr, opts.leadMs, opts.tailMs, opts.format, rubberband);
  const dir = clipDir();
  const hit = readMeta(dir, id);
  const file = mustClipPath(dir, id, opts.format);
  if (hit && fs.existsSync(file)) {
    const t = new Date();
    for (const f of [file, mustClipPath(dir, id, 'json')]) fs.utimesSync(f, t, t);
    return hit;
  }
  let job = jobs.get(id);
  if (!job) {
    const ctrl = new AbortController();
    const promise = doRender(a, b, tr, id, opts, rubberband, ctrl.signal).then((meta) => {
      pruneClips();
      return meta;
    });
    const created: Job = { promise, ctrl, waiters: 0 };
    job = created;
    jobs.set(id, created);
    const clear = () => {
      if (jobs.get(id) === created) jobs.delete(id);
    };
    promise.then(clear, clear);
  }
  const j = job;
  j.waiters++;
  const signal = opts.signal;
  let onAbort: (() => void) | undefined;
  const gone = new Promise<never>((_, reject) => {
    onAbort = () => {
      if (--j.waiters <= 0) {
        if (jobs.get(id) === j) jobs.delete(id); // a later caller starts afresh rather than joining a dying render
        j.ctrl.abort();
      }
      reject(new Error('The listener went away'));
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
  gone.catch(() => {});
  try {
    return await Promise.race([j.promise, gone]);
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

export function getClip(id: string): { file: string; meta: ClipMeta } | null {
  const dir = clipDir();
  const meta = readMeta(dir, id);
  if (!meta) return null;
  const file = clipPath(dir, id, meta.format === 'wav' ? 'wav' : 'flac');
  return file && fs.existsSync(file) ? { file, meta } : null;
}

/** Deletes the oldest clips (by modification time) until the cache is under `capBytes`. */
export function pruneClips(capBytes = CLIP_CACHE_CAP_BYTES): void {
  const dir = clipDir();
  const pairs = new Map<string, { files: string[]; size: number; mtime: number }>();
  for (const name of fs.readdirSync(dir)) {
    const m = /^([0-9a-f]{32})\.(json|flac|wav)$/.exec(name);
    if (!m) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      const p = pairs.get(m[1]) ?? { files: [], size: 0, mtime: 0 };
      p.files.push(path.join(dir, name));
      p.size += st.size;
      p.mtime = Math.max(p.mtime, st.mtimeMs);
      pairs.set(m[1], p);
    } catch {
      /* gone already */
    }
  }
  let total = [...pairs.values()].reduce((n, p) => n + p.size, 0);
  for (const p of [...pairs.values()].sort((x, y) => x.mtime - y.mtime)) {
    if (total <= capBytes) break;
    for (const f of p.files) fs.rmSync(f, { force: true });
    total -= p.size;
  }
}
