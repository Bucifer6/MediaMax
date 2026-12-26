/**
 * The remote transcoding worker: connects to its server, runs Detect hardware when asked, and runs the ffmpeg commands
 * the server sends (reading media from the server and uploading the stream back over HTTP, see
 * services/workers/protocol.ts). Started with `vibe worker --server http://server:8096 --key vw_…` (or the environment
 * variables VIBE_WORKER_SERVER and VIBE_WORKER_KEY); `--ffmpeg <path>` and `--data <folder>` are optional.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { config } from '../config.js';
import { logger } from '../util/log.js';
import { workerOption } from './mode.js';
import { converterStart, pauseWay, pausing, usableWay, type PauseControl } from '../services/pauseControl.js';
import { WORKER_API, trimBase, validateWorkerArgs, withCudaIndex, withInputProtocols, type ServerToWorker, type WorkerToServer } from '../services/workers/protocol.js';

const log = logger('worker');

/**
 * How long the server may say nothing before the connection counts as lost. It pings every 20 s; without a network, or
 * after this computer was asleep, nothing else would tell. And how long it may take to answer a hardware report. (Tests
 * shorten them.)
 */
export const workerTiming = { silenceMs: 60_000, reportMs: 30_000 };
/** What a stopped worker leaves its connection to close in. */
const STOP_MS = 2000;

export function usage(): string {
  return 'Usage: vibe worker --server <http://server:port> --key <worker key> [--ffmpeg <path>] [--data <folder>]\n'
    + 'Pair a worker in Admin → Server settings → Transcoding → Remote workers to get its key.';
}

/** `platform`: the system it pauses its converters for (tests give another one). */
export async function runWorker(platform: string = process.platform): Promise<void> {
  const server = workerOption('server') ?? process.env.VIBE_WORKER_SERVER;
  const key = workerOption('key') ?? process.env.VIBE_WORKER_KEY;
  if (!server || !/^https?:\/\/\S+$/i.test(server) || !key) {
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  const base = trimBase(server);
  const { converterSpawn, ffmpegVersionString, getDetectReport } = await import('../services/transcoder.js');
  const { detectHardware } = await import('../services/hwdetect.js');
  /** `atWork`: something of it has arrived at the server, which alone can see that. */
  const jobs = new Map<string, { p: ChildProcess; pause: PauseControl; atWork: boolean }>();
  const sandbox = path.join(config.dataDir, 'worker-jobs');
  let ws: WebSocket | null = null;
  let backoff = 1000;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  /** The hardware tests are running. */
  let detecting = false;
  let stopped = false;

  const send = (m: WorkerToServer) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };

  const postReport = async (report: unknown) => {
    try {
      const r = await fetch(`${base}${WORKER_API.report}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-worker-key': key }, body: JSON.stringify({ report }), signal: AbortSignal.timeout(workerTiming.reportMs) });
      if (!r.ok) log.warn(`The server did not take the hardware report: HTTP ${r.status}`);
    } catch (e) {
      log.warn(`Could not send the hardware report: ${(e as Error).message}`);
    }
    // The server takes any report for the end of a detection, but another one can be running by now.
    send({ type: 'detecting', running: detecting });
  };

  const detect = async () => {
    if (detecting) return;
    detecting = true;
    send({ type: 'detecting', running: true });
    log.info('Detecting transcoding hardware…');
    const report = await detectHardware().catch((e: unknown) => log.error('Hardware detection failed', e));
    // Over, however long the server takes for the report. (There it is over with the report: until then the old one is shown.)
    detecting = false;
    if (!report) return send({ type: 'detecting', running: false });
    log.info(`Hardware detection: ${report.recommendation.reason}`);
    await postReport(report);
  };

  const startJob = (jobId: string, args: string[]) => {
    const way = usableWay(config.ffmpeg, pauseWay({ platform, remote: false, mode: 'transcode' }));
    const start = converterStart(args, way);
    // As it came, and as it will run: where -nostdin stands in the place of a value, taking it out turns values into options.
    const refused = validateWorkerArgs(args, base) ?? validateWorkerArgs(start.args, base);
    if (refused) {
      log.warn(`Refused a job command: ${refused}`);
      send({ type: 'job.error', jobId, message: `The worker refused the command: ${refused}` });
      return;
    }
    jobs.get(jobId)?.p.kill('SIGKILL');
    // An empty working folder: a relative name in a command (should one ever pass the check) points nowhere useful.
    fs.mkdirSync(sandbox, { recursive: true });
    const p = converterSpawn.run(config.ffmpeg, withInputProtocols(withCudaIndex(start.args, getDetectReport(false))), { stdio: [start.stdin, 'ignore', 'pipe'], cwd: sandbox });
    const { pause, said } = pausing(p, way, config.ffmpeg, () => performance.now(), { name: `Job ${jobId}`, atWork: () => job.atWork });
    const job = { p, pause, atWork: false };
    jobs.set(jobId, job);
    const mine = () => jobs.get(jobId)?.p === p;
    send({ type: 'job.started', jobId });
    p.stderr?.on('data', (d) => {
      const data = said(String(d)).slice(-2000);
      if (data && mine()) send({ type: 'job.stderr', jobId, data });
    });
    p.on('error', (e) => {
      if (p.pid === undefined) pause.end();
      if (!mine()) return;
      jobs.delete(jobId);
      send({ type: 'job.error', jobId, message: e.message });
    });
    p.on('exit', (code, signal) => {
      pause.end();
      // A run killed because the server restarted it under the same id must not end the new one.
      if (!mine()) return;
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
        const job = jobs.get(m.jobId);
        if (!job || job.p.exitCode !== null) break;
        if (m.atWork) job.atWork = true;
        // Why it is to pause only the server knows.
        if (m.signal === 'SIGSTOP' || m.signal === 'SIGCONT') {
          job.pause.set('ahead', m.signal === 'SIGSTOP');
          break;
        }
        try {
          job.p.kill(m.signal);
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
    // By the clock on the wall, which goes on while the computer sleeps.
    let heardAt = Date.now();
    /** This connection is over, however that was found out. Only once: a socket that was given up can still close, much later. */
    const lost = (why: string, code?: number) => {
      clearInterval(silence);
      if (ws !== sock) return;
      ws = null;
      // The server has lost these jobs: don't leave ffmpeg uploading into the void.
      for (const { p } of jobs.values()) p.kill('SIGKILL');
      jobs.clear();
      if (stopped) return;
      if (code === 4001) {
        log.error('The server does not know this worker key (was the worker removed?). Pair it again and restart with the new key.');
        process.exitCode = 3;
        stopped = true;
        return;
      }
      log.info(`Disconnected from ${base}${why ? ` (${why})` : ''}; reconnecting in ${Math.round(backoff / 1000)} s`);
      reconnect = setTimeout(connect, backoff);
      backoff = Math.min(backoff * 2, 30000);
    };
    const silence = setInterval(() => {
      // (A clock that is set back must not give the server more time.)
      heardAt = Math.min(heardAt, Date.now());
      const ms = Date.now() - heardAt;
      if (ms <= workerTiming.silenceMs) return;
      lost(`nothing heard from it for ${Math.round(ms / 1000)} s`);
      // Without a network onclose comes minutes later, or never.
      sock.close();
    }, workerTiming.silenceMs / 10);
    // (The socket itself keeps the program going.)
    silence.unref();
    sock.onopen = () => {
      if (ws !== sock) return;
      backoff = 1000;
      send({ type: 'hello', key, version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: ffmpegVersionString(), serverUrl: base, detecting });
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      heardAt = Date.now();
      try {
        onMessage(JSON.parse(String(ev.data)));
      } catch (e) {
        log.warn(`Bad message from the server: ${(e as Error).message}`);
      }
    };
    sock.onclose = (ev) => lost(ev.reason, ev.code);
    sock.onerror = () => { /* onclose follows */ };
  };

  const stop = () => {
    stopped = true;
    clearTimeout(reconnect);
    for (const { p } of jobs.values()) p.kill('SIGKILL');
    ws?.close();
    // A socket on a network that is gone, this one or one that was given up, would keep the program going for minutes.
    // (Hardware detection still ends first: it can't be stopped, and would leave its converters behind.)
    setInterval(() => {
      if (!detecting) process.exit();
    }, STOP_MS).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  log.info(`Vibe transcoding worker ${config.version} on ${os.hostname()} (ffmpeg: ${config.ffmpeg}, data: ${config.dataDir})`);
  connect();
}
