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
import type { HwDetectReport } from '@mediamax/shared';
import { config } from '../config.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/log.js';
import { keyedFetch } from '../util/net.js';
import { workerOption } from './mode.js';
import { converterStart, pauseWay, pausing, usableWay, type PauseControl } from '../services/pauseControl.js';
import { WORKER_API, trimBase, validateWorkerArgs, withCudaIndex, withInputProtocols, type NamedCard, type ServerToWorker, type WorkerToServer } from '../services/workers/protocol.js';

const log = logger('worker');

/**
 * How long the server may say nothing before the connection counts as lost. It pings every 20 s; without a network, or
 * after this computer was asleep, nothing else would tell. And how long it may take to answer a hardware report. (Tests
 * shorten them.)
 */
export const workerTiming = { silenceMs: 60_000, reportMs: 30_000 };
/** How often it looks at its graphics cards (hwdetect.ts watchHardware), as the server's scheduled task does at its own. */
const LOOK_MS = 6 * 3_600_000;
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
  const { detectHardware, onHardwareTest, testCard, watchHardware } = await import('../services/hwdetect.js');
  /** Tells the server that this is another start of the program, and not only another connection. */
  const startId = newId();
  /** `atWork`: something of it has arrived at the server, which alone can see that. */
  const jobs = new Map<string, { p: ChildProcess; pause: PauseControl; atWork: boolean }>();
  const sandbox = path.join(config.dataDir, 'worker-jobs');
  let ws: WebSocket | null = null;
  let backoff = 1000;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  /** Hardware tests are running: all of them, or those of single cards. */
  let detecting = false;
  /** The server has asked for all of them, and that isn't over yet. */
  let asked = false;
  /** Ends the look at its graphics cards. It begins when the server has let this worker in, and not again with each connection. */
  let endWatch: (() => void) | null = null;
  /** Whether the server takes reports from the middle of a test, as its welcome says. null: there is no connection. */
  let partReports: boolean | null = null;
  /** Hardware reports are on their way, one after the other. Aborted: they went to a connection that is lost. */
  let posting: AbortController | null = null;
  /** The one to go out next. Only the newest: it has all that is in those before it. */
  let waiting: HwDetectReport | null = null;
  let stopped = false;

  const send = (m: WorkerToServer) => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };

  const postReport = async (newest: HwDetectReport) => {
    waiting = newest;
    if (posting) return;
    const { signal } = (posting = new AbortController());
    while (waiting) {
      const report = waiting;
      waiting = null;
      try {
        const r = await keyedFetch(`${base}${WORKER_API.report}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-worker-key': key }, body: JSON.stringify({ report }), signal: AbortSignal.any([signal, AbortSignal.timeout(workerTiming.reportMs)]) });
        if (!r.ok) log.warn(`The server did not take the hardware report: HTTP ${r.status}`);
      } catch (e) {
        if (!signal.aborted) log.warn(`Could not send the hardware report: ${(e as Error).message}`);
      }
      if (signal.aborted) return;
      // Older servers take any report for the end of a detection, but another one can be running by now. Newer ones wait for
      // this word. (It is over there once the last report has come: until then the old one is shown.)
      send({ type: 'detecting', running: detecting || !!waiting });
    }
    posting = null;
  };

  onHardwareTest({
    running: (on) => {
      detecting = on;
      if (on) return send({ type: 'detecting', running: true });
      const report = getDetectReport(false);
      // (A server that takes them all has been sent the last one as well.)
      if (partReports === false && report && !report.part) void postReport(report);
      else if (!posting) send({ type: 'detecting', running: false });
    },
    stored: (report) => {
      if (partReports) void postReport(report);
    },
  });

  /** Test everything. `wanted`: the server says so, which it does when somebody there has pressed "Detect hardware". */
  const detect = async (wanted: boolean) => {
    if (asked) return;
    asked = wanted;
    log.info('Detecting transcoding hardware…');
    // (One that begins by itself fails when ffmpeg doesn't answer, and the watch makes up for it.)
    const report = await detectHardware(undefined, { asked: wanted }).catch((e: unknown) => (wanted ? log.error('Hardware detection failed', e) : log.warn(`Hardware detection failed: ${(e as Error).message}`)));
    if (wanted) asked = false;
    if (report) log.info(`Hardware detection: ${report.recommendation.reason}`);
  };

  /** Try one card that the server has set aside. The server only names it: where it is, and how it is tried, this computer's own report says. */
  const tryCard = async ({ hwAccel, deviceKey }: NamedCard) => {
    const card = { hwAccel, deviceKey };
    const r = await testCard(card).catch((e: unknown) => ({ works: false, error: (e as Error).message }));
    if (typeof r === 'string') send({ type: 'card.tested', card, result: 'busy', error: null });
    else send({ type: 'card.tested', card, result: r.works ? 'works' : 'fails', error: r.error });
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
        partReports = m.partReports === true;
        const cached = getDetectReport(false);
        // An older server would take a card that waits for its turn for a broken one: it gets the report of a whole test only.
        if (cached && (partReports || !(detecting || cached.part))) void postReport(cached);
        // (A test that is running sends its report when it is over.)
        else if (!detecting) void detect(false);
        endWatch ??= watchHardware({ firstMs: 0, restMs: LOOK_MS });
        break;
      }
      case 'ping': send({ type: 'pong' }); break;
      case 'detect':
        if (!m.card) void detect(true);
        // (Without a name for it there is nothing to look up.)
        else if (typeof m.card.deviceKey === 'string' && m.card.deviceKey) void tryCard(m.card);
        break;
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
      // (The next connection begins with the newest report.)
      posting?.abort();
      posting = waiting = partReports = null;
      // The server has lost these jobs: don't leave ffmpeg uploading into the void.
      for (const { p } of jobs.values()) p.kill('SIGKILL');
      jobs.clear();
      if (stopped) process.exit();
      if (code === 4001) {
        log.error('The server does not know this worker key (was the worker removed?). Pair it again and restart with the new key.');
        process.exitCode = 3;
        stopped = true;
        endWatch?.();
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
      send({ type: 'hello', key, version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: ffmpegVersionString(), serverUrl: base, detecting, startId, cardTests: true });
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
    endWatch?.();
    for (const { p } of jobs.values()) p.kill('SIGKILL');
    // Nothing else is waited for: a hardware test, or a program that is being asked for the graphics cards, ends with this one.
    if (!ws) process.exit();
    ws.close();
    // A socket on a network that is gone, this one or one that was given up, would keep the program going for minutes.
    setTimeout(() => process.exit(), STOP_MS).unref();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  log.info(`Vibe transcoding worker ${config.version} on ${os.hostname()} (ffmpeg: ${config.ffmpeg}, data: ${config.dataDir})`);
  connect();
}
