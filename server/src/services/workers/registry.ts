/**
 * Remote transcoding workers on the server side: paired workers (stored), their live connections, and the jobs they run.
 *
 * A worker is created in the admin UI, which shows its pairing key once (only a SHA-256 of it is stored). The worker
 * program connects to /api/v1/workers/connect with the key and says hello (version, platform, ffmpeg, the URL it uses for
 * this server); it posts its Detect hardware report to /api/v1/workers/report. A TranscodeJob on a worker entry calls
 * startRemoteJob(): the command is rewritten to HTTP input/output (protocol.ts) with a per-job token, and a
 * RemoteProcess stands in for the ffmpeg child process (stderr, exit, kill/SIGSTOP/SIGCONT relayed to the worker).
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { HwDetectReport, TranscodeWorkerInfo } from '@mediamax/shared';
import { getKv, setKv } from '../settings.js';
import { newId } from '../../util/ids.js';
import { logger } from '../../util/log.js';
import { rewriteArgsForWorker, type ServerToWorker, type WorkerToServer } from './protocol.js';

const log = logger('workers');
const KV = 'transcodeWorkers';

interface WorkerRecord {
  id: string;
  name: string;
  keyHash: string;
  createdAt: string;
  lastSeenAt: string | null;
  hello: Extract<WorkerToServer, { type: 'hello' }> | null;
  report: HwDetectReport | null;
}

interface Connection {
  send: (m: ServerToWorker) => void;
  close: () => void;
  hello: Extract<WorkerToServer, { type: 'hello' }>;
  detecting: boolean;
}

const connections = new Map<string, Connection>();
const remoteJobs = new Map<string, RemoteProcess>();
/** Per-job access tokens for the media and upload endpoints. */
const jobTokens = new Map<string, { jobId: string; workerId: string; input: string; outDir: string }>();

const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');
const records = (): WorkerRecord[] => getKv<WorkerRecord[]>(KV, []);
const save = (list: WorkerRecord[]) => setKv(KV, list);
const update = (id: string, patch: Partial<WorkerRecord>) => save(records().map((r) => (r.id === id ? { ...r, ...patch } : r)));

function info(r: WorkerRecord): TranscodeWorkerInfo {
  const c = connections.get(r.id);
  const h = c?.hello ?? r.hello;
  return {
    id: r.id, name: r.name, online: !!c, createdAt: r.createdAt, lastSeenAt: c ? new Date().toISOString() : r.lastSeenAt,
    host: h?.host ?? null, platform: h?.platform ?? null, arch: h?.arch ?? null, version: h?.version ?? null, ffmpegVersion: h?.ffmpegVersion ?? null,
    serverUrl: h?.serverUrl ?? null, report: r.report, detecting: !!c?.detecting,
    activeJobs: [...remoteJobs.values()].filter((j) => j.workerId === r.id && !j.exited).length,
  };
}

export const listWorkers = (): TranscodeWorkerInfo[] => records().map(info);
export const workerReport = (id: string): HwDetectReport | null => records().find((r) => r.id === id)?.report ?? null;
export const workerName = (id: string): string => records().find((r) => r.id === id)?.name ?? 'Worker';
export const workerOnline = (id: string): boolean => connections.has(id);
export const workerPlatform = (id: string): string | null => connections.get(id)?.hello.platform ?? null;

/** Pair a new worker: returns its key (shown once). */
export function createWorker(name: string): { worker: TranscodeWorkerInfo; key: string } {
  const key = `vw_${crypto.randomBytes(24).toString('base64url')}`;
  const r: WorkerRecord = { id: newId(), name: name.trim().slice(0, 60) || 'Worker', keyHash: hashKey(key), createdAt: new Date().toISOString(), lastSeenAt: null, hello: null, report: null };
  save([...records(), r]);
  return { worker: info(r), key };
}

export function renameWorker(id: string, name: string): TranscodeWorkerInfo | null {
  update(id, { name: name.trim().slice(0, 60) || 'Worker' });
  const r = records().find((x) => x.id === id);
  return r ? info(r) : null;
}

/** Forget a worker: its connection is closed and its key stops working. */
export function deleteWorker(id: string): boolean {
  const before = records();
  if (!before.some((r) => r.id === id)) return false;
  save(before.filter((r) => r.id !== id));
  connections.get(id)?.close();
  return true;
}

/** The worker a pairing key belongs to (constant-time comparison of the hashes). */
export function workerForKey(key: string | null | undefined): WorkerRecord | null {
  if (!key || typeof key !== 'string' || key.length > 200) return null;
  const h = Buffer.from(hashKey(key), 'hex');
  return records().find((r) => {
    const s = Buffer.from(r.keyHash, 'hex');
    return s.length === h.length && crypto.timingSafeEqual(s, h);
  }) ?? null;
}

/* ----------------------------- connections ---------------------------- */

/** A worker said hello on its socket: it can take jobs now. Replaces an older connection of the same worker. */
export function attach(id: string, hello: Extract<WorkerToServer, { type: 'hello' }>, send: Connection['send'], close: () => void): void {
  connections.get(id)?.close();
  connections.set(id, { send, close, hello, detecting: !!hello.detecting });
  update(id, { hello, lastSeenAt: new Date().toISOString() });
  log.info(`Worker ${workerName(id)} connected from ${hello.host} (${hello.platform}/${hello.arch}, ffmpeg ${hello.ffmpegVersion ?? '?'})`);
}

/** The socket closed: every job running there has ended for us. */
export function detach(id: string, send: Connection['send']): void {
  const c = connections.get(id);
  if (!c || c.send !== send) return;
  connections.delete(id);
  update(id, { lastSeenAt: new Date().toISOString() });
  for (const j of remoteJobs.values()) if (j.workerId === id) j.finish(1, null, 'the worker disconnected');
  log.info(`Worker ${workerName(id)} disconnected`);
}

/** A message from a connected worker. */
export function onWorkerMessage(id: string, m: WorkerToServer): void {
  const c = connections.get(id);
  if (m.type === 'detecting' && c) c.detecting = m.running;
  if (m.type === 'job.stderr' || m.type === 'job.exit' || m.type === 'job.error' || m.type === 'job.started') {
    const j = remoteJobs.get(m.jobId);
    if (!j || j.workerId !== id) return;
    if (m.type === 'job.stderr') j.stderr.emit('data', Buffer.from(String(m.data).slice(0, 8000)));
    if (m.type === 'job.exit') j.finish(m.code, m.signal);
    if (m.type === 'job.error') j.finish(1, null, m.message);
  }
}

export function saveReport(id: string, report: HwDetectReport): void {
  update(id, { report });
  const c = connections.get(id);
  if (c) c.detecting = false;
}

/** Ask a connected worker to run Detect hardware; false when it is offline. */
export function requestDetection(id: string): boolean {
  const c = connections.get(id);
  if (!c) return false;
  c.detecting = true;
  c.send({ type: 'detect' });
  return true;
}

/* -------------------------------- jobs -------------------------------- */

/** The worker-side ffmpeg as TranscodeJob sees it: the parts of ChildProcess the job uses. */
export class RemoteProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  exited = false;
  constructor(readonly jobId: string, readonly workerId: string, private readonly token: string | null) {
    super();
  }

  /** Relay a signal to the worker. SIGKILL also ends the job here at once (the worker may be gone). */
  kill(signal: NodeJS.Signals | number = 'SIGTERM'): boolean {
    if (this.exited) return false;
    const sig = signal === 'SIGSTOP' || signal === 'SIGCONT' || signal === 'SIGKILL' ? signal : 'SIGTERM';
    connections.get(this.workerId)?.send({ type: 'job.signal', jobId: this.jobId, signal: sig });
    if (sig === 'SIGKILL' || sig === 'SIGTERM') this.finish(null, sig);
    return true;
  }

  /** The job ended (worker said so, it disconnected, or we killed it). */
  finish(code: number | null, signal: string | null, error?: string): void {
    if (this.exited) return;
    this.exited = true;
    if (error) this.stderr.emit('data', Buffer.from(`${error}\n`));
    if (this.token) jobTokens.delete(this.token);
    remoteJobs.delete(this.jobId);
    this.emit('exit', code, signal);
  }
}

/** Media and upload access for a job token (routes/workers.ts). */
export const jobAccess = (token: string) => jobTokens.get(token) ?? null;

/**
 * Run a job's ffmpeg command on a worker. A worker that is offline (or connected without a server URL) gives a process
 * that fails at once, so the job moves to its next transcoding entry.
 */
export function startRemoteJob(workerId: string, jobId: string, args: string[], o: { input: string; outDir: string }): RemoteProcess {
  remoteJobs.get(jobId)?.finish(null, 'SIGKILL');
  const c = connections.get(workerId);
  if (!c?.hello.serverUrl) {
    const p = new RemoteProcess(jobId, workerId, null);
    setImmediate(() => p.finish(1, null, `${workerName(workerId)} is offline`));
    return p;
  }
  const token = crypto.randomBytes(24).toString('base64url');
  jobTokens.set(token, { jobId, workerId, input: o.input, outDir: o.outDir });
  const p = new RemoteProcess(jobId, workerId, token);
  remoteJobs.set(jobId, p);
  c.send({ type: 'job.start', jobId, args: rewriteArgsForWorker(args, { input: o.input, outDir: o.outDir, base: c.hello.serverUrl, token }) });
  return p;
}
