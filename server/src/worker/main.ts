/**
 * The remote transcoding worker: connects to its server, runs Detect hardware when asked, and runs the ffmpeg commands
 * the server sends (reading media from the server and uploading the stream back over HTTP, see
 * services/workers/protocol.ts). Between them and the server stands its relay (relay.ts).
 * Started with `vibe worker --server http://server:8096 --key vw_…` (or the environment
 * variables VIBE_WORKER_SERVER and VIBE_WORKER_KEY); `--ffmpeg <path>` and `--data <folder>` are optional.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { HwDetectReport } from '@mediamax/shared';
import { WebSocket } from 'ws';
import { config } from '../config.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/log.js';
import { keyedFetch } from '../util/net.js';
import { workerOption } from './mode.js';
import { Relay, type RelayRun } from './relay.js';
import { converterStart, pauseWay, pausing, usableWay, type PauseControl } from '../services/pauseControl.js';
import { WORKER_API, throughRelay, trimBase, validateWorkerArgs, withCudaIndex, withInputProtocols, type NamedCard, type ServerToWorker, type WorkerToServer } from '../services/workers/protocol.js';

const log = logger('worker');

/**
 * How long the server may say nothing before the connection counts as lost. It pings every 20 s; without a network, or
 * after this computer was asleep, nothing else would tell. How long opening a connection may take, and how long the server may
 * take to answer a hardware report. (Tests shorten them.)
 */
export const workerTiming = { silenceMs: 60_000, openMs: 3000, reportMs: 30_000 };
/** The longest message that is taken from the server. Its commands are a few kilobytes, and 200 arguments of 4096 characters, more than which the check refuses, fit in. */
const LONGEST_MESSAGE = 1024 * 1024;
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
  /** `atWork`: something of it is being sent, so its film is open. The relay sees that, and the server says so too. `run`: what the relay does for it. */
  interface Job { p: ChildProcess; pause: PauseControl; atWork: boolean; run: RelayRun }
  const jobs = new Map<string, Job>();
  /** Nobody wants anything of it any more. */
  const end = ({ p, run }: Job) => {
    run.close();
    p.kill('SIGKILL');
  };
  const relay = await Relay.start(base);
  const sandbox = path.join(config.dataDir, 'worker-jobs');
  /** What the converters have of this program's environment. With a proxy in it FFmpeg asks that one, even for 127.0.0.1. */
  const converterEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^http_proxy$/i.test(name)));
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
    const last = jobs.get(jobId);
    if (last) end(last);
    // An empty working folder: a relative name in a command (should one ever pass the check) points nowhere useful.
    fs.mkdirSync(sandbox, { recursive: true });
    const command = throughRelay(withCudaIndex(start.args, getDetectReport(false)), base, relay.url);
    const p = converterSpawn.run(config.ffmpeg, withInputProtocols(command.args), { stdio: [start.stdin, 'ignore', 'pipe'], cwd: sandbox, env: converterEnv });
    const run = relay.open(command.media, command.out, {
      begun: () => void (job.atWork = true),
      alive: (waitsFor) => send({ type: 'job.alive', jobId, waitsFor }),
      over: (message) => {
        jobs.delete(jobId);
        p.kill('SIGKILL');
        send({ type: 'job.error', jobId, message });
      },
    });
    const { pause, said } = pausing(p, way, config.ffmpeg, () => performance.now(), { name: `Job ${jobId}`, atWork: () => job.atWork });
    const job: Job = { p, pause, atWork: false, run };
    jobs.set(jobId, job);
    const mine = () => jobs.get(jobId) === job;
    send({ type: 'job.started', jobId });
    p.stderr?.on('data', (d) => {
      const data = said(String(d)).slice(-2000);
      if (data && mine()) send({ type: 'job.stderr', jobId, data });
    });
    p.on('error', (e) => {
      if (p.pid === undefined) pause.end();
      if (!mine()) return;
      run.close();
      jobs.delete(jobId);
      send({ type: 'job.error', jobId, message: e.message });
    });
    p.on('exit', async (code, signal) => {
      pause.end();
      // For the server the run is over when it has the last part.
      await run.sent();
      // A run killed because the server restarted it under the same id must not end the new one.
      if (!mine()) return;
      run.close();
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
        if (!job) break;
        // Also when only its last parts are still on their way.
        if (m.signal === 'SIGKILL' || m.signal === 'SIGTERM') job.run.close();
        if (job.p.exitCode !== null) break;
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
    const sock = new WebSocket(url, { perMessageDeflate: false, maxPayload: LONGEST_MESSAGE });
    ws = sock;
    const triedAt = performance.now();
    /** By the clock on the wall, which goes on while the computer sleeps. null: the connection has never been open. */
    let heardAt: number | null = null;
    /** Where the server is: its name can have several addresses, and get others. */
    let address: string | null = null;
    /** This connection is over, however that was found out. Only once: a socket that was given up can still close, much later. */
    const lost = (why: string, code?: number) => {
      clearTimeout(opening);
      clearInterval(silence);
      if (ws !== sock) return;
      ws = null;
      // (The next connection begins with the newest report.)
      posting?.abort();
      posting = waiting = partReports = null;
      // The server has lost these jobs: don't leave ffmpeg uploading into the void.
      jobs.forEach(end);
      jobs.clear();
      if (stopped) process.exit();
      if (code === 4001) {
        log.error('The server does not know this worker key (was the worker removed?). Pair it again and restart with the new key.');
        process.exitCode = 3;
        stopped = true;
        endWatch?.();
        return;
      }
      // After a try that never got through, the pause counts from its start.
      const pause = heardAt === null ? Math.max(0, triedAt + backoff - performance.now()) : backoff;
      log.info(`Disconnected from ${base}${why ? ` (${why})` : ''}; reconnecting in ${Math.round(pause / 1000)} s`);
      reconnect = setTimeout(connect, pause);
      backoff = Math.min(backoff * 2, 30000);
    };
    const opening = setTimeout(() => {
      lost('no answer');
      sock.terminate();
    }, workerTiming.openMs);
    const silence = setInterval(() => {
      if (heardAt === null) return;
      // (A clock that is set back must not give the server more time.)
      heardAt = Math.min(heardAt, Date.now());
      const ms = Date.now() - heardAt;
      if (ms <= workerTiming.silenceMs) return;
      lost(`nothing heard from it for ${Math.round(ms / 1000)} s`);
      // Without a network 'close' comes much later.
      sock.close();
    }, workerTiming.silenceMs / 10);
    // (The socket itself keeps the program going.)
    silence.unref();
    // (Node's own client doesn't tell it.)
    sock.on('upgrade', (answer) => void (address = answer.socket.remoteAddress ?? null));
    sock.on('open', () => {
      if (ws !== sock) return;
      clearTimeout(opening);
      heardAt = Date.now();
      backoff = 1000;
      relay.newLine(address);
      send({ type: 'hello', key, version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: ffmpegVersionString(), serverUrl: base, detecting, startId, cardTests: true });
    });
    sock.on('message', (data) => {
      if (ws !== sock) return;
      heardAt = Date.now();
      try {
        onMessage(JSON.parse(String(data)));
      } catch (e) {
        log.warn(`Bad message from the server: ${(e as Error).message}`);
      }
    });
    sock.on('close', (code, reason) => lost(String(reason), code));
    sock.on('error', () => { /* 'close' follows */ });
  };

  const stop = () => {
    stopped = true;
    clearTimeout(reconnect);
    endWatch?.();
    jobs.forEach(end);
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
