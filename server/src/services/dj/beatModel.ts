/**
 * The optional Beat This! model for DJ analysis (Admin → Server settings → AI DJ → Beat detection): its pinned
 * download, the child process that runs it (beatThisChild.ts) and its status. Off by default. When it is on and ready,
 * background analysis runs refine each track's beat grid with it (analysis.ts); requests that analyse a track on
 * demand never wait for it.
 *
 *   <data>/dj/models/<sha256>.onnx(.json)   the downloaded model, verified against MODEL.sha256
 *
 * onnxruntime-node comes from ortNode.ts (the same native runtime AI karaoke uses, downloaded on first use).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isSea } from 'node:sea';
import type { BeatModelStatus, DjAnalysisSettings } from '@mediamax/shared';
import { config } from '../../config.js';
import { logger } from '../../util/log.js';
import { findOrtNode, ortNodeRuntime, ORT_NODE_VERSION, platformUnsupported } from '../ortNode.js';
import type { BeatInit, BeatJob, BeatReply } from './beatThisChild.js';

const log = logger('dj');

/**
 * Beat This! `final0` (CPJKU, MIT) as exported to ONNX by @jgorset/beat-this 1.x (MIT). Release assets can be
 * replaced, so the file is pinned by SHA-256 and anything else is rejected.
 */
export const MODEL = Object.freeze({
  name: 'Beat This! (final0)',
  url: 'https://github.com/jgorset/beat-this/releases/download/v1.0.0/beat-this.onnx',
  sha256: '5d8a94ce99fb33a6b26df6f6d8076decd52b8fd9439e3206d9b8bcdb1c2881bd',
  bytes: 83008106,
  licence: 'Beat This! by Foscarin, Schlüter and Widmer (CPJKU, JKU Linz), MIT licence; ONNX export by Johannes Gorset (@jgorset/beat-this), MIT licence.',
  homepage: 'https://github.com/CPJKU/beat_this',
});
export type ModelPin = { url: string; sha256: string; bytes: number };

const SEA_UNSUPPORTED = isSea() ? 'The standalone build can\'t run the beat model (it needs the Docker or Node install)' : null;
/** Longest stretch of a track the model hears (as the DSP analysis). */
export const MAX_SECONDS = 15 * 60;
const IDLE_MS = 3 * 60e3;
const JOB_TIMEOUT_MS = 10 * 60e3;

export const DEFAULT_DJ_ANALYSIS: DjAnalysisSettings = { beatModel: false, beatModelThreads: null };
export const defaultThreads = () => Math.max(1, Math.floor((os.availableParallelism?.() ?? os.cpus().length) / 2));

const childEntry = () => {
  const self = fileURLToPath(import.meta.url);
  return path.join(path.dirname(self), `beatThisChild${path.extname(self) || '.js'}`);
};

export interface BeatResult {
  beats: number[];
  downbeats: number[];
}

export interface BeatModelDeps {
  dataDir?: string;
  fetchImpl?: typeof fetch;
  pin?: ModelPin;
  ffmpeg?: string;
  /** Tests: replaces the child process. */
  detect?: (file: string) => Promise<BeatResult>;
  /** Tests: where onnxruntime-node is (default findOrtNode()). */
  findOrt?: () => { module: string; version: string } | null;
  unsupported?: string | null;
}

export function createBeatModel(deps: BeatModelDeps = {}) {
  const dataDir = deps.dataDir ?? config.dataDir;
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const pin = deps.pin ?? MODEL;
  const findOrt = deps.findOrt ?? (() => findOrtNode());
  const unsupported = deps.unsupported !== undefined ? deps.unsupported : SEA_UNSUPPORTED ?? (findOrtNode() ? null : platformUnsupported());
  const dir = path.join(dataDir, 'dj', 'models');
  const file = path.join(dir, `${pin.sha256}.onnx`);
  let download: { received: number; total: number; ctrl: AbortController; promise: Promise<void> } | null = null;
  let downloadError: string | null = null;
  let lastError: string | null = null;

  const ready = () => {
    try {
      const m = JSON.parse(fs.readFileSync(file + '.json', 'utf8'));
      return m.sha256 === pin.sha256 && fs.existsSync(file);
    } catch {
      return false;
    }
  };

  async function fetchModel(d: NonNullable<typeof download>) {
    fs.mkdirSync(dir, { recursive: true });
    const part = `${file}.${crypto.randomBytes(4).toString('hex')}.part`;
    try {
      const res = await fetchImpl(pin.url, { signal: d.ctrl.signal, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status}`);
      const len = Number(res.headers.get('content-length')) || 0;
      if (len) d.total = len;
      const limit = pin.bytes * 1.01 + 1024;
      if (len > limit) throw new Error('Model file is larger than expected');
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(part);
      const done = new Promise<void>((resolve, reject) => {
        out.on('finish', resolve);
        out.on('error', reject);
      });
      for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
        const b = Buffer.from(c);
        d.received += b.length;
        if (d.received > limit) throw new Error('Model file is larger than expected');
        hash.update(b);
        if (!out.write(b)) await new Promise((r) => out.once('drain', r));
      }
      out.end();
      await done;
      const hex = hash.digest('hex');
      if (hex !== pin.sha256) throw new Error('Model download is corrupt (SHA-256 mismatch)');
      await fs.promises.rename(part, file);
      fs.writeFileSync(file + '.json', JSON.stringify({ url: pin.url, sha256: hex, bytes: d.received, at: Date.now() }));
      downloadError = null;
      log.info(`Beat model ready (${(d.received / 1e6).toFixed(0)} MB, sha256 ${hex.slice(0, 12)}…)`);
    } catch (e) {
      downloadError = d.ctrl.signal.aborted ? 'Download cancelled' : (e as Error).message;
      log.warn(`Beat model download failed: ${downloadError}`);
      throw e;
    } finally {
      await fs.promises.rm(part, { force: true }).catch(() => {});
    }
  }

  /* ---------------- the child process ---------------- */
  let child: ChildProcess | null = null;
  let childKey = '';
  let idle: NodeJS.Timeout | null = null;
  let stderr = '';
  const waiting = new Map<string, { resolve: (r: BeatResult) => void; reject: (e: Error) => void }>();
  let readyWait: { resolve: () => void; reject: (e: Error) => void } | null = null;
  let chain: Promise<unknown> = Promise.resolve();
  let seq = 0;

  const stopChild = (why = 'stopped') => {
    if (idle) clearTimeout(idle);
    idle = null;
    const c = child;
    child = null;
    childKey = '';
    if (c && c.exitCode == null) c.kill();
    for (const w of waiting.values()) w.reject(new Error(`Beat model ${why}`));
    waiting.clear();
    readyWait?.reject(new Error(`Beat model ${why}`));
    readyWait = null;
  };

  async function startChild(init: BeatInit) {
    const key = JSON.stringify(init);
    if (child && childKey === key) return;
    stopChild('restarted');
    stderr = '';
    const c = fork(childEntry(), [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true });
    child = c;
    childKey = key;
    c.stderr?.on('data', (d) => (stderr = (stderr + d).slice(-2000)));
    c.on('message', (m: BeatReply) => {
      if (m.type === 'ready') {
        log.info(`Beat model loaded in ${m.loadMs} ms (${m.threads} thread${m.threads === 1 ? '' : 's'})`);
        readyWait?.resolve();
        readyWait = null;
      } else if (m.type === 'done') {
        waiting.get(m.id)?.resolve({ beats: m.beats, downbeats: m.downbeats });
        waiting.delete(m.id);
      } else if (m.type === 'error') {
        const err = new Error(m.message);
        if (m.id) {
          waiting.get(m.id)?.reject(err);
          waiting.delete(m.id);
        } else {
          readyWait?.reject(err);
          readyWait = null;
        }
      }
    });
    c.on('exit', (code, signal) => {
      if (child !== c) return;
      const why = `exited (${signal ?? code})${stderr.trim() ? `: ${stderr.trim().split('\n').pop()}` : ''}`;
      stopChild(why);
    });
    const loaded = new Promise<void>((resolve, reject) => (readyWait = { resolve, reject }));
    c.send(init);
    await loaded;
  }

  async function runChild(trackFile: string, threads: number): Promise<BeatResult> {
    const ort = findOrt();
    if (!ort) throw new Error('The native AI runtime (onnxruntime-node) is not installed');
    await startChild({ type: 'init', ortModule: ort.module, model: file, threads });
    if (idle) clearTimeout(idle);
    const id = String(++seq);
    const c = child!;
    const result = new Promise<BeatResult>((resolve, reject) => waiting.set(id, { resolve, reject }));
    const timer = setTimeout(() => stopChild('timed out'), JOB_TIMEOUT_MS);
    const job: BeatJob = { type: 'job', id, ffmpeg: deps.ffmpeg ?? config.ffmpeg, file: trackFile, maxSeconds: MAX_SECONDS };
    c.send(job);
    try {
      return await result;
    } finally {
      clearTimeout(timer);
      if (child === c) idle = setTimeout(() => stopChild('idle'), IDLE_MS);
    }
  }

  return {
    pin,
    /** The model can run now: enabled, downloaded, and the native runtime is there. */
    usable(s: Partial<DjAnalysisSettings> | undefined): boolean {
      return !!s?.beatModel && !unsupported && ready() && (!!deps.detect || !!findOrt());
    },
    ready,
    /**
     * Beats and downbeats (s) of a file, one track at a time (calls queue). Null when the model failed on it: the
     * error is kept for the status and the track keeps its DSP grid.
     */
    detect(trackFile: string, s: Partial<DjAnalysisSettings> | undefined): Promise<BeatResult | null> {
      const threads = Math.max(1, Math.min(64, Math.round(Number(s?.beatModelThreads)) || defaultThreads()));
      const run = chain.then(async () => {
        try {
          const r = deps.detect ? await deps.detect(trackFile) : await runChild(trackFile, threads);
          lastError = null;
          return r;
        } catch (e) {
          lastError = `${path.basename(trackFile)}: ${(e as Error).message}`;
          log.warn(`Beat model failed on ${trackFile}: ${(e as Error).message}`);
          return null;
        }
      });
      chain = run;
      return run;
    },
    /** Start the model (and native runtime) download; no-op when there or already downloading. */
    startDownload() {
      if (unsupported) throw new Error(unsupported);
      if (!deps.detect && !findOrt()) ortNodeRuntime().ensure().catch(() => {});
      if (ready() || download) return;
      const d = { received: 0, total: pin.bytes, ctrl: new AbortController(), promise: Promise.resolve() };
      download = d;
      downloadError = null;
      d.promise = fetchModel(d).catch(() => {}).finally(() => {
        if (download === d) download = null;
      });
    },
    downloadDone: () => download?.promise ?? Promise.resolve(),
    cancelDownload() {
      download?.ctrl.abort();
    },
    async deleteModel() {
      download?.ctrl.abort();
      await download?.promise;
      stopChild('removed');
      await fs.promises.rm(file, { force: true });
      await fs.promises.rm(file + '.json', { force: true });
    },
    status(s: Partial<DjAnalysisSettings> | undefined, tracks: { refined: number; analyzed: number }): BeatModelStatus {
      const rt = ortNodeRuntime().status();
      const ort = deps.detect ? { version: ORT_NODE_VERSION } : findOrt();
      return {
        enabled: !!s?.beatModel,
        unsupported,
        model: {
          name: MODEL.name, licence: MODEL.licence, homepage: MODEL.homepage, bytes: pin.bytes, sha256: pin.sha256,
          ready: ready(), downloading: download ? { received: download.received, total: download.total } : null, error: downloadError,
        },
        runtime: {
          ready: !!ort, version: ort?.version ?? ORT_NODE_VERSION,
          downloading: !ort && rt.state === 'downloading' ? { received: rt.received, total: rt.total } : null,
          error: !ort && rt.state === 'error' ? rt.error : null,
        },
        tracks,
        lastError,
      };
    },
    close: () => stopChild('closed'),
  };
}
export type BeatModel = ReturnType<typeof createBeatModel>;

let shared: BeatModel | null = null;
export const beatModel = () => (shared ??= createBeatModel());
/** Tests: replace (or reset with null) the shared instance. */
export function setBeatModel(m: BeatModel | null) {
  shared?.close();
  shared = m;
}
