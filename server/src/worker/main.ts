/**
 * The remote transcoding worker: connects to its server, runs Detect hardware when asked, and runs the ffmpeg commands
 * the server sends (reading media from the server and uploading the stream back over HTTP, see
 * services/workers/protocol.ts). Started with `vibe worker --server http://server:8096 --key vw_…` (or the environment
 * variables VIBE_WORKER_SERVER and VIBE_WORKER_KEY); `--ffmpeg <path>` and `--data <folder>` are optional.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { config } from '../config.js';
import { logger } from '../util/log.js';
import { workerOption } from './mode.js';
import { WORKER_API, trimBase, validateWorkerArgs, withInputProtocols, type ServerToWorker, type WorkerToServer } from '../services/workers/protocol.js';

const log = logger('worker');

export function usage(): string {
  return 'Usage: vibe worker --server <http://server:port> --key <worker key> [--ffmpeg <path>] [--data <folder>]\n'
    + 'Pair a worker in Admin → Server settings → Transcoding → Remote workers to get its key.';
}

export async function runWorker(): Promise<void> {
  const server = workerOption('server') ?? process.env.VIBE_WORKER_SERVER;
  const key = workerOption('key') ?? process.env.VIBE_WORKER_KEY;
  if (!server || !/^https?:\/\/\S+$/i.test(server) || !key) {
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  const base = trimBase(server);
  const { ffmpegVersionString, getDetectReport } = await import('../services/transcoder.js');
  const { detectHardware } = await import('../services/hwdetect.js');
  const jobs = new Map<string, ChildProcess>();
  const sandbox = path.join(config.dataDir, 'worker-jobs');
  let ws: WebSocket | null = null;
  let backoff = 1000;
  let detecting = false;
  let stopped = false;

  const send = (m: WorkerToServer) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };

  const postReport = async (report: unknown) => {
    try {
      const r = await fetch(`${base}${WORKER_API.report}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-worker-key': key }, body: JSON.stringify({ report }) });
      if (!r.ok) log.warn(`The server did not take the hardware report: HTTP ${r.status}`);
    } catch (e) {
      log.warn(`Could not send the hardware report: ${(e as Error).message}`);
    }
  };

  const detect = async () => {
    if (detecting) return;
    detecting = true;
    send({ type: 'detecting', running: true });
    try {
      log.info('Detecting transcoding hardware…');
      const report = await detectHardware();
      log.info(`Hardware detection: ${report.recommendation.reason}`);
      await postReport(report);
    } catch (e) {
      log.error('Hardware detection failed', e);
    } finally {
      detecting = false;
      send({ type: 'detecting', running: false });
    }
  };

  const startJob = (jobId: string, args: string[]) => {
    const refused = validateWorkerArgs(args, base);
    if (refused) {
      log.warn(`Refused a job command: ${refused}`);
      send({ type: 'job.error', jobId, message: `The worker refused the command: ${refused}` });
      return;
    }
    jobs.get(jobId)?.kill('SIGKILL');
    // An empty working folder: a relative name in a command (should one ever pass the check) points nowhere useful.
    fs.mkdirSync(sandbox, { recursive: true });
    const p = spawn(config.ffmpeg, withInputProtocols(args), { stdio: ['ignore', 'ignore', 'pipe'], cwd: sandbox });
    jobs.set(jobId, p);
    send({ type: 'job.started', jobId });
    p.stderr?.on('data', (d) => { if (jobs.get(jobId) === p) send({ type: 'job.stderr', jobId, data: String(d).slice(-2000) }); });
    p.on('error', (e) => {
      if (jobs.get(jobId) !== p) return;
      jobs.delete(jobId);
      send({ type: 'job.error', jobId, message: e.message });
    });
    p.on('exit', (code, signal) => {
      // A run killed because the server restarted it under the same id must not end the new one.
      if (jobs.get(jobId) !== p) return;
      jobs.delete(jobId);
      send({ type: 'job.exit', jobId, code, signal });
    });
  };

  const onMessage = (m: ServerToWorker) => {
    switch (m.type) {
      case 'welcome': {
        log.info(`Paired with ${base} as "${m.name}"`);
        const cached = getDetectReport(false);
        if (cached) void postReport(cached);
        else void detect();
        break;
      }
      case 'ping': send({ type: 'pong' }); break;
      case 'detect': void detect(); break;
      case 'job.start': if (Array.isArray(m.args)) startJob(m.jobId, m.args); break;
      case 'job.signal': {
        const p = jobs.get(m.jobId);
        if (!p || p.exitCode !== null) break;
        if (process.platform === 'win32' && (m.signal === 'SIGSTOP' || m.signal === 'SIGCONT')) break; // no job control on Windows
        try {
          p.kill(m.signal);
        } catch { /* already gone */ }
        break;
      }
    }
  };

  const connect = () => {
    // The key goes in the hello, not the URL: URLs end up in proxy access logs.
    const url = `${base.replace(/^http/i, 'ws')}${WORKER_API.connect}`;
    const sock = new WebSocket(url);
    ws = sock;
    sock.onopen = () => {
      backoff = 1000;
      send({ type: 'hello', key, version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: ffmpegVersionString(), serverUrl: base, detecting });
    };
    sock.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(String(ev.data)));
      } catch (e) {
        log.warn(`Bad message from the server: ${(e as Error).message}`);
      }
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      // The server has lost these jobs: don't leave ffmpeg uploading into the void.
      for (const p of jobs.values()) p.kill('SIGKILL');
      jobs.clear();
      if (stopped) return;
      if (ev.code === 4001) {
        log.error('The server does not know this worker key (was the worker removed?). Pair it again and restart with the new key.');
        process.exitCode = 3;
        stopped = true;
        return;
      }
      log.info(`Disconnected from ${base}${ev.reason ? ` (${ev.reason})` : ''}; reconnecting in ${Math.round(backoff / 1000)} s`);
      setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30000);
    };
    sock.onerror = () => { /* onclose follows */ };
  };

  const stop = () => {
    stopped = true;
    for (const p of jobs.values()) p.kill('SIGKILL');
    ws?.close();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  log.info(`Vibe transcoding worker ${config.version} on ${os.hostname()} (ffmpeg: ${config.ffmpeg}, data: ${config.dataDir})`);
  connect();
}
