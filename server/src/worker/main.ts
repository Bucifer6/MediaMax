/**
 * The remote transcoding worker: connects to its server, runs Detect hardware when asked, and runs the ffmpeg commands
 * the server sends (reading media from the server and uploading the stream back over HTTP, see
 * services/workers/protocol.ts). Between them and the server stands its relay (relay.ts). They go on while the connection is
 * gone, if the server is one that says at the worker's return what is to become of them.
 * Started with `vibe worker --server http://server:8096 --key vw_…` (or the environment
 * variables VIBE_WORKER_SERVER and VIBE_WORKER_KEY); `--ffmpeg <path>` and `--data <folder>` are optional. That is `runWorker`. The worker
 * itself is `startWorker`: whoever starts it says how it gets in at its server, can tell it things, and hears of it.
 */
import fs from 'node:fs';
import type { ClientRequest, IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import type { LookupFunction } from 'node:net';
import type { HwDetectReport } from '@mediamax/shared';
import { WebSocket } from 'ws';
import { config } from '../config.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/log.js';
import { belowNormal } from '../util/lowPriority.js';
import { certificateRefused, REDIRECTS, RedirectedElsewhereError } from '../util/net.js';
import type { Guest } from './guest.js';
import { workerOption } from './mode.js';
import { Relay, hear, type RelayRun } from './relay.js';
import { converterStart, pauseWay, pausing, usableWay, type PauseControl } from '../services/pauseControl.js';
import { conversionBegins, nextConversion } from '../services/speedTest.js';
import { addressOf } from '../services/workers/proof.js';
import { LAST_WORDS, WORKER_API, throughRelay, trimBase, validateWorkerArgs, withCudaIndex, withInputProtocols, type Hello, type NamedCard, type RunAnswer, type ServerToWorker, type TicketFor, type WorkerToServer } from '../services/workers/protocol.js';

const log = logger('worker');

/**
 * silenceMs: how long the server may say nothing before the connection counts as lost. Without a network, or after this computer was
 * asleep, nothing else would tell. An older server pings every 20 s. quietMs: the same for one that lets runs go on. It pings every 5 s,
 * and nothing is lost when it is given up too soon. openMs: how long opening a connection may take while a run waits for the server.
 * idleOpenMs: the same while none does. Looking up the server's name is a part of it, and that alone can take 5 s and more. replacedMs:
 * how long this program keeps away when another one has taken its place. goOnMs: how long the converters go on without the server.
 * endedMs: how long the word that a run has ended can have been lost with its connection. reportMs: how long the server may take to
 * answer a hardware report. ticketMs: how long it may take to give a ticket. nextMs: how long a greeting waits for the server's next word. goodbyeMs: how long
 * the goodbye before a sleep may take to get out. asleepMs: how long this program keeps away after it, if nobody says before that the computer is awake: it can
 * have stayed so. shutdownMs: the same for a computer that is being shut down, where this program runs on to the very end: with open programs and updates of Windows that
 * can take so long, and a server that had it back meanwhile would give it films again. cancelledMs: how long after Windows began to end its session a tray app takes
 * that for cancelled, once Windows isn't at it any more. (Tests shorten them.)
 */
export const workerTiming = { silenceMs: 60_000, quietMs: 10_000, openMs: 3000, idleOpenMs: 15_000, replacedMs: 60_000, goOnMs: 120_000, endedMs: 30_000, reportMs: 30_000, ticketMs: 5000, nextMs: 10_000, goodbyeMs: 1000, asleepMs: 20_000, shutdownMs: 120_000, cancelledMs: 30_000 };
/** The encoders of graphics cards are named like this one, h264_nvenc. (Those of a processor: libx264.) */
const ON_CARD = /^(h264|hevc|av1)_/;
/** When a converter couldn't be started it is tried once more, after this time: something can hold its file for a moment. */
const START_AGAIN_MS = 500;
/** How often it is looked whether the converters have been without the server for too long. */
const LOOK_AT_RUNS_MS = 1000;
/** How often it is looked whether somebody uses this computer over Remote Desktop, or no longer. */
const LOOK_AT_DESKTOP_MS = 1000;
/** The longest message that is taken from the server. Its commands are a few kilobytes, and 200 arguments of 4096 characters, more than which the check refuses, fit in. */
const LONGEST_MESSAGE = 1024 * 1024;
/** How often it looks at its graphics cards (hwdetect.ts watchHardware), as the server's scheduled task does at its own. */
const LOOK_MS = 6 * 3_600_000;
/**
 * When the way back to the server has gone unanswered in so many tests of the line, one after the other, that way counts as closed: a proxy can end long
 * uploads without a word, and the line would be filled again every minute.
 */
const UNSURE_TESTS = 3;
/** So many messages are kept that come before the greeting has asked for them: whoever sends them isn't believed yet. */
const MOST_EARLY = 8;
/** What a stopped worker leaves its connection to close in, and its last parts to arrive. */
const STOP_MS = 2000;

/* ------------------------- what a worker is started with ------------------------ */

/**
 * Where the server is. `found`: by the search, so the server must name this very address itself. `agreed`: it was typed, and somebody has agreed that the
 * server there names another one. `typed`: what somebody has typed for it on the page, as long as it isn't the stored address of its server (identity.ts keepServer).
 */
export interface ServerAddress { url: string; found: boolean; agreed?: true; typed?: string }
/** What every worker says of itself in its hello, whatever its way in. */
export type Said = Omit<Hello, 'type' | 'key' | 'proof'>;
/**
 * A line that is open, before the hello. `dialled`: what the socket has reached (addressOf). `next`: the server's next message; it throws when none comes in time
 * (workerTiming.nextMs), and when the line closes.
 */
export interface OpenLine { at: ServerAddress; dialled: string; say(m: object): void; next(): Promise<any> }
export type WhyNot = 'unknown' | 'removed' | 'changed' | 'otherAddress' | 'taken' | 'version' | 'not_home' | 'proxied' | 'this_computer' | 'certificate';
/**
 * The server hasn't let this worker in, or mustn't be believed. `againMs`: when it is tried again; null: not by itself. `says`: with otherAddress, the one that the
 * server names. `quietMs`: for so long after the loss of the line that is an ordinary loss to everybody who asks (WorkerProgram.link), for it may be over by then.
 */
export class NotLetIn extends Error {
  constructor(readonly why: WhyNot, readonly againMs: number | null, readonly says?: string, readonly quietMs = 0) {
    super(`not let in: ${why}`);
  }
}
/** How a line has ended, or a try to open one, as far as that is known: the code it was closed with, an HTTP answer instead of it, an error's code, and that the server's certificate isn't accepted. */
export interface Ended { close?: number; http?: { status: number; error: string | null }; failed?: string; certificate?: true }
/** How a worker gets in at its server. */
export interface WayIn {
  path: string;
  /**
   * On each line both prove who they are. So between two lines nobody is asked for anything, for somebody else can have the server's address by then: the runs wait
   * for the next one. And the word that this computer was removed counts only when the server has signed it, so by itself it only makes this program ask again.
   */
  proven?: true;
  /** Finds the server's name, for the socket. Without it the system does. */
  lookup?: LookupFunction;
  /** Ends when the hello is out. Until then nothing else of this program goes to that server. Throws NotLetIn when it mustn't be believed. */
  greet(line: OpenLine, hello: Said): Promise<void>;
  /** null: an ordinary loss, after which it is tried again as ever. */
  refusal(ended: Ended): NotLetIn | null;
  /** The headers with which a hardware report is taken. `ticket` asks for one for that. null: not now. */
  reportWith(ticket: () => Promise<string | null>): Promise<Record<string, string> | null>;
}
/** `connecting`: its first try isn't over. `lost`, `refused`: how the last line or try has ended; that stays while it is tried again. `left`: it was stopped. */
export type LinkNow = { state: 'connecting' | 'connected' | 'lost' | 'left' } | { state: 'refused'; why: WhyNot; says?: string };
/** A run whose converter isn't done. `onCard`: a graphics card encodes it. `stillSince`: since when it stands still, by performance.now(). */
export interface WorkerRun { jobId: string; pid: number | null; onCard: boolean; stillSince: number | null }
export interface WorkerProgram {
  readonly link: LinkNow;
  /** The server has said on a line that this computer isn't on its list any more. That line ends with it. */
  readonly forgotten: boolean;
  /** How long it has been without its server. null: it is there, or the first try isn't over. */
  readonly lostMs: number | null;
  readonly runs: WorkerRun[];
  readonly guest: Guest;
  /** Its hardware is being tested, or how fast that is. */
  readonly testing: boolean;
  /** What the last test of its line has shown, in Mbit/s. */
  readonly line: { down: number | null; up: number | null } | null;
  /** Only while it is connected. After `leaves` this program ends with that line, however it ends: nobody is asked again. */
  say(m: WorkerToServer): void;
  /** Try to connect now, whatever it waits for. */
  tryNow(): void;
  /**
   * This computer is about to sleep: says goodbye to its server and closes the line. Over once that is out, or can't get out in time. The converters stay, and it
   * comes back by itself after a while (`forMs`, else workerTiming.asleepMs). When that has begun, asking again changes nothing, but for a longer time, which begins anew.
   */
  leave(why: 'sleep', forMs?: number): Promise<void>;
  /** This computer is awake again: connects at once, and looks again at its graphics cards and for what is to be measured, for a card can have been changed meanwhile. */
  comeBack(): void;
  /** Leaves its server, for this reason, and ends all it has at work. The process goes on, and another worker can be started in it once this is over. */
  stop(why?: Extract<WorkerToServer, { type: 'goodbye' }>['why']): Promise<void>;
}
export interface WorkerOptions {
  /** Asked once for each try. */
  server: () => ServerAddress;
  way: WayIn;
  /** The system it pauses its converters for (tests give another one). */
  platform?: string;
  /** Laid over the hello, on each line as it is by then. */
  says?: Partial<Said>;
  /** How each try has ended. (Not how a line ends on which it was let in.) */
  tried?: (at: ServerAddress, how: 'in' | 'refused' | 'unreachable') => void;
  /** Something of the WorkerProgram is another one now. (Not told: when a run stands still or goes on, and a speed test.) */
  changed?: () => void;
  /** What comes after the welcome and this program doesn't know itself. */
  hears?: (m: ServerToWorker) => void;
}

/**
 * A scheduled task on Windows that names no priority starts its program below normal. On a busy PC the worker would then answer too late,
 * and the server would take it for lost. When it can't be raised it goes on as it is and says so: nothing else in its log would explain
 * why it is lost now and then. Its converters stay below normal (belowNormal).
 */
export function raiseToNormal(): void {
  const { PRIORITY_NORMAL } = os.constants.priority;
  try {
    if (os.getPriority() > PRIORITY_NORMAL) os.setPriority(PRIORITY_NORMAL);
  } catch (e) {
    log.warn(`This program runs below normal priority and could not raise itself. On a busy computer the server may take it for lost: ${(e as Error).message}`);
  }
}

/** How long after the start of a try the next one begins. `n`: tries since the loss, from 0; `lostMs`: how long ago that was. */
export function pauseBefore(n: number, lostMs: number): number {
  if (lostMs < 120_000) return [1000, 2000, 4000][n] ?? 5000;
  return lostMs < 180_000 ? 10_000 : lostMs < 240_000 ? 20_000 : 30_000;
}

/** What has come of one way of the line: Mbit/s, else null, and why. `status`: that of its answer; null: nobody has answered. `late`: not in time. */
interface OneWay { mbps: number | null; why?: string; status: number | null; late?: boolean }
/**
 * What the server hears of a test of the line. `why`: why a way has no figure, for the log here. `unsure`: nobody has answered the way back at all, and that
 * can be so only just now.
 */
interface TestedLine { down: number | null; up: number | null; why?: string; unsure?: boolean }

/**
 * The worker's half of a test of the line (services/workers/line.ts): it counts what the server sends, then sends something itself, which the server counts.
 * Both go where the films go (Relay.request). `askTicket`: for each of the two requests; null: there is none. `stop`: it has to give way. Both null: there
 * is no figure, and the server asks again.
 */
async function testLine(relay: Relay, askTicket: () => Promise<string | null>, stop: AbortSignal): Promise<TestedLine> {
  const { arrives, lineTiming, testBytes } = await import('../services/workers/line.js');
  /** Makes one of the requests. `count` gets a good answer, and says what that comes to. It is over then. */
  const request = async (method: 'GET' | 'PUT', more: OutgoingHttpHeaders, send: (r: ClientRequest) => void, count: (answer: IncomingMessage) => Promise<number | null>): Promise<OneWay> => {
    const ticket = await askTicket();
    if (ticket === null || stop.aborted) return { mbps: null, why: 'no ticket came', status: null };
    const r = relay.request(method, WORKER_API.line, { ...more, 'x-worker-ticket': ticket });
    const end = () => void r.destroy();
    stop.addEventListener('abort', end);
    let [late, status]: [boolean, number | null] = [false, null];
    const limit = setTimeout(() => {
      late = true;
      end();
    }, 2 * lineTiming.ms);
    try {
      const answer = await new Promise<IncomingMessage>((resolve, reject) => {
        r.on('response', resolve).on('error', reject).on('close', () => reject(new Error('closed')));
        send(r);
      });
      status = answer.statusCode!;
      const mbps = status === 200 ? await count(answer) : null;
      return { mbps, why: status === 200 ? 'nothing was counted' : `HTTP ${status}`, status };
    } catch (e) {
      // (Only the error's code: its words can have an address in them, or what a proxy says.)
      return { mbps: null, why: late ? 'no answer in time' : (e as NodeJS.ErrnoException).code ?? (status === null ? 'it broke off' : 'an answer that means nothing'), status, late };
    } finally {
      clearTimeout(limit);
      stop.removeEventListener('abort', end);
      end();
    }
  };
  const down = await request('GET', {}, (r) => r.end(), arrives);
  if (stop.aborted) return { down: null, up: null };
  if (down.mbps === null) return { down: null, up: null, why: `what the server sends: ${down.why}` };
  // (The server answers while this is still being sent. With `close` it would end the line at once then, and the answer could be lost.)
  const up = await request('PUT', { 'content-type': 'application/octet-stream', connection: 'keep-alive' }, (r) => void testBytes(lineTiming.maxBackBytes).pipe(r), async (answer) => {
    const { mbps } = JSON.parse((await answer.setEncoding('utf8').toArray()).join('')) as { mbps?: unknown };
    return typeof mbps === 'number' ? mbps : null;
  });
  if (stop.aborted) return { down: null, up: null };
  if (up.mbps !== null) return { down: down.mbps, up: up.mbps };
  const why = `what is sent to the server: ${up.why}`;
  // It knows this line's address no more, or not yet, or tests another one: the first half doesn't count either.
  if (up.status === 401 || up.status === 503) return { down: null, up: null, why };
  return { down: down.mbps, up: null, why, unsure: up.status === null && !up.late };
}

/** A worker that is connected to its server, or tries to be, until it is stopped. Rejects, with nothing left behind, when the first address can't be one. */
export async function startWorker(o: WorkerOptions): Promise<WorkerProgram> {
  const { platform = process.platform } = o;
  /** Where the present line goes, or the last one. */
  let at = o.server();
  /** Where films and commands come from: the server that was greeted last. (Before the first greeting there are none.) */
  let base = trimBase(at.url);
  const { converterSpawn, ffmpegVersionString, getDetectReport } = await import('../services/transcoder.js');
  const { detectHardware, hardwareTestRunning, lookAtSpeeds, measureAgain, measureSpeeds, onHardwareTest, remoteDesktop, speedTestRunning, testCard, watchHardware, watchTiming } = await import('../services/hwdetect.js');
  const { Guest } = await import('./guest.js');
  const changed = () => o.changed?.();
  /** Tells the server that this is another start of the program, and not only another connection. */
  const startId = newId();
  interface Job {
    p: ChildProcess;
    onCard: boolean;
    pause: PauseControl;
    /** Something of it is being sent, so its film is open. The relay sees that, and the server says so too. */
    atWork: boolean;
    /** What the relay does for it. */
    run: RelayRun;
    /** The connection was lost, and the server hasn't said since then what is to become of it. */
    away: boolean;
    /** What it has said last, whether the server has heard it or not. */
    words: string;
    /** The word that it is over. It is kept until the server must have heard it (`heard`). */
    last: Extract<WorkerToServer, { type: 'job.exit' | 'job.error' }> | null;
    heard: ReturnType<typeof setTimeout> | undefined;
  }
  const jobs = new Map<string, Job>();
  /** A run whose converter couldn't be started, and is about to be tried once more. `standStill`: what the server has said meanwhile. */
  interface Held { timer: ReturnType<typeof setTimeout>; standStill: boolean }
  const held = new Map<string, Held>();
  const letGo = (jobId: string) => {
    clearTimeout(held.get(jobId)?.timer);
    held.delete(jobId);
  };
  /** Nobody wants anything of it any more. (The caller tells of it, last of all: whoever hears it can want this program to stop, or to try again.) */
  const end = (jobId: string, { p, run, heard }: Job) => {
    jobs.delete(jobId);
    clearTimeout(heard);
    run.close();
    p.kill('SIGKILL');
  };
  const relay = await Relay.start(base);
  const sandbox = path.join(config.dataDir, 'worker-jobs');
  /** What the converters have of this program's environment. With a proxy in it FFmpeg asks that one, even for 127.0.0.1. */
  const converterEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^http_proxy$/i.test(name)));
  let ws: WebSocket | null = null;
  /** That one, and those that were given up and aren't closed yet: the other side can leave its answer to that out. */
  const open = new Set<WebSocket>();
  /** The greeting on that line is through. */
  let greeted = false;
  let link: LinkNow = { state: 'connecting' };
  /** The server lets runs go on while the connection is gone, as its last welcome says. */
  let letsRunsGoOn = false;
  /** When the connection was lost, until the next welcome. By the clock on the wall, which goes on while the computer sleeps. */
  let lostAt: number | null = null;
  /** How often it has tried to connect again since then. */
  let tries = 0;
  /** The next try. (While there is no line and none is being tried. undefined then: it isn't tried again by itself.) */
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  /** Hardware tests are running: all of them, or those of single cards. (Also one that a worker has left behind which was stopped in this process.) */
  let detecting = hardwareTestRunning();
  /** The server has asked for all of them, and that isn't over yet. */
  let asked = false;
  /** Ends the look at its graphics cards, and at how fast its devices are. They begin when the server has let this worker in, and not again with each connection. */
  let endWatch: (() => void) | null = null;
  /** The goodbye before a sleep, until it tries to connect again. */
  let asleep: Promise<void> | null = null;
  let asleepForMs = 0;
  /** How long it had been without the server when it tried again after a sleep. The pauses between its tries count from there. */
  let sleptMs = 0;
  /** Whether the server takes reports from the middle of a test, as its welcome says. null: there is no connection. */
  let partReports: boolean | null = null;
  /** Hardware reports are on their way, one after the other. Aborted: they went to a connection that is lost. */
  let posting: AbortController | null = null;
  /** The one to go out next. Only the newest: it has all that is in those before it. */
  let waiting: HwDetectReport | null = null;
  let stopped = false;
  /** It has said that it leaves its server for good. */
  let leaves = false;
  let forgotten = false;

  const send = (m: WorkerToServer) => {
    if (greeted && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  };
  const guest = new Guest((state) => {
    send({ type: 'guest', guest: state });
    // (It is to have its rest from now on: a test of its speed or of its line ends as it does for a film.)
    if (guest.rests) conversionBegins();
    changed();
  });

  /** Those who wait for a ticket, in their order. */
  const forTicket = new Set<{ purpose: TicketFor; has(ticket: string | null): void }>();
  /** A ticket for one request that is no run's. null: none has come. (Older servers don't answer.) */
  const askTicket = (purpose: TicketFor) => new Promise<string | null>((resolve) => {
    const waits = {
      purpose,
      has: (ticket: string | null) => {
        clearTimeout(late);
        forTicket.delete(waits);
        resolve(ticket);
      },
    };
    const late = setTimeout(waits.has, workerTiming.ticketMs, null);
    forTicket.add(waits);
    send({ type: 'ticket', for: purpose });
  });

  /**
   * Sends a hardware report where the films go (Relay.request): a ticket is good only from the address that the line has here, and with cable and Wi-Fi the
   * system can choose the other one. No redirect is followed: `headers` are for this server.
   */
  const sendReport = (report: HwDetectReport, headers: Record<string, string>, signal: AbortSignal) => new Promise<IncomingMessage>((resolve, reject) => {
    const body = JSON.stringify({ report });
    // (With `close` the server would end the line right behind its answer, which could be lost then.)
    const r = relay.request('POST', WORKER_API.report, { ...headers, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), connection: 'keep-alive' });
    const end = () => void r.destroy(signal.reason as Error);
    signal.addEventListener('abort', end);
    r.on('response', (answer) => {
      resolve(answer);
      r.destroy();
    }).on('error', reject).on('close', () => {
      signal.removeEventListener('abort', end);
      reject(new Error('closed'));
    });
    r.end(body);
  });

  const postReport = async (newest: HwDetectReport) => {
    waiting = newest;
    if (posting) return;
    const { signal } = (posting = new AbortController());
    while (waiting) {
      const report = waiting;
      waiting = null;
      try {
        const headers = await o.way.reportWith(() => askTicket('report'));
        if (signal.aborted) return;
        if (!headers) throw new Error('the server gives no leave for it now');
        const post = () => sendReport(report, headers, AbortSignal.any([signal, AbortSignal.timeout(workerTiming.reportMs)]));
        // (This computer can have lost the line's address just now. The second one goes out without it.)
        const { statusCode, headers: { location } } = await post().catch((e: NodeJS.ErrnoException) => {
          if (e.syscall === 'bind') return post();
          throw e;
        });
        if (location && REDIRECTS.has(statusCode!)) throw new RedirectedElsewhereError(new URL(location, base).host);
        if (statusCode! < 200 || statusCode! > 299) log.warn(`The server did not take the hardware report: HTTP ${statusCode}`);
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

  /** How fast this computer is hasn't been measured yet, and somebody can be waiting for that here: it doesn't wait for the next look (hwdetect.ts). `anew`: after a hardware test. */
  const firstSpeeds = (report: HwDetectReport | null, anew: boolean) => {
    if (report && !report.methods.some(({ speed }) => speed)) lookAtSpeeds({ anew });
  };

  const hearNoTests = onHardwareTest({
    running: (on) => {
      detecting = on;
      changed();
      if (on) return send({ type: 'detecting', running: true });
      const report = getDetectReport(false);
      firstSpeeds(report, true);
      // (A server that takes them all has been sent the last one as well.)
      if (partReports === false && report && !report.part) void postReport(report);
      else if (!posting) send({ type: 'detecting', running: false });
    },
    stored: (report) => {
      if (partReports) void postReport(report);
    },
  });

  /** Test everything. `wanted`: the server says so, which it does when somebody there has pressed "Detect hardware". null: nothing was tested. */
  const detect = async (wanted: boolean): Promise<HwDetectReport | null> => {
    if (asked) return null;
    asked = wanted;
    log.info('Detecting transcoding hardware…');
    // (One that begins by itself fails when ffmpeg doesn't answer, and the watch makes up for it.)
    const report = await detectHardware(undefined, { asked: wanted }).catch((e: unknown) => {
      if (wanted) log.error('Hardware detection failed', e);
      else log.warn(`Hardware detection failed: ${(e as Error).message}`);
      return null;
    });
    if (wanted) asked = false;
    if (report) log.info(`Hardware detection: ${report.recommendation.reason}`);
    return report;
  };

  /** Try one card that the server has set aside. The server only names it: where it is, and how it is tried, this computer's own report says. */
  const tryCard = async ({ hwAccel, deviceKey }: NamedCard) => {
    const card = { hwAccel, deviceKey };
    const r = await testCard(card).catch((e: unknown) => ({ works: false, error: (e as Error).message }));
    if (typeof r === 'string') send({ type: 'card.tested', card, result: 'busy', error: null });
    else send({ type: 'card.tested', card, result: r.works ? 'works' : 'fails', error: r.error });
  };

  /** Nothing is converted here just now. (A run that stands still isn't at work.) */
  const idle = () => ![...jobs.values()].some((job) => !job.last && !job.pause.paused);
  /** The test of the line that is running. Aborted: that line is gone. */
  let lineTest: AbortController | null = null;
  /** What the last one with a figure has shown. */
  let line: WorkerProgram['line'] = null;
  /** How many of the last ones were unsure. */
  let unsure = 0;
  /** Why they had no figure, as the log has said since the last one that had both. The server can ask every minute. */
  const noFigure = new Set<string>();
  const sayWhy = (why: string, say: () => void) => {
    if (!noFigure.has(why)) say();
    noFigure.add(why);
  };
  /** The server wants to know how fast the line is. While something else is at work here, or this computer is to have its rest (Guest.rests), it hears that there is no figure, and asks again later. */
  const tryLine = async () => {
    if (lineTest) return;
    const { signal } = (lineTest = new AbortController());
    let figures: Pick<TestedLine, 'down' | 'up'> = { down: null, up: null };
    try {
      const busy = guest.paused ? 'this computer is paused' : guest.rests ? 'this computer is on battery, or a program fills its screen' : !idle() ? 'a film is converted here' : speedTestRunning() ? 'a speed test is running here' : null;
      if (busy) sayWhy(busy, () => log.debug(`No figure for the line to the server: ${busy}`));
      else {
        const { why, unsure: isUnsure, ...ways } = await testLine(relay, () => askTicket('network'), AbortSignal.any([signal, nextConversion()]));
        unsure = isUnsure ? unsure + 1 : 0;
        if (!isUnsure || unsure === UNSURE_TESTS) figures = ways;
        if (unsure === UNSURE_TESTS) unsure = 0;
        if (why) sayWhy(why, () => log.debug(`No figure for ${why}`));
        else if (ways.up !== null) noFigure.clear();
      }
    } catch (e) {
      const { message } = e as Error;
      sayWhy(message, () => log.warn(`The line to the server couldn't be tested: ${message}`));
    }
    if (signal.aborted) return;
    lineTest = null;
    send({ type: 'line.tested', ...figures });
    // (It was held back meanwhile. The server can ask every minute: one that couldn't be prepared keeps its pause.)
    firstSpeeds(getDetectReport(false), false);
    if (figures.down === null && figures.up === null) return;
    line = figures;
    changed();
  };

  /** `again`: the converter couldn't be started a moment ago. */
  const startJob = (jobId: string, args: string[], again: Held | null = null) => {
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
    if (last) end(jobId, last);
    letGo(jobId);
    const command = throughRelay(withCudaIndex(start.args, getDetectReport(false)), base, relay.url);
    let p: ChildProcess;
    try {
      // An empty working folder: a relative name in a command (should one ever pass the check) points nowhere useful.
      fs.mkdirSync(sandbox, { recursive: true });
      conversionBegins();
      p = belowNormal(converterSpawn.run(config.ffmpeg, withInputProtocols(command.args), { stdio: [start.stdin, 'ignore', 'pipe'], cwd: sandbox, env: converterEnv }));
    } catch (e) {
      // (A file that isn't there says so with 'error', below. This is Windows with a file that something else holds, or no memory.)
      const { message } = e as Error;
      log.warn(`Job ${jobId}: its converter could not be started${again ? '' : ', to be tried once more'}: ${message}`);
      if (again) return send({ type: 'job.error', jobId, message });
      const waits: Held = { standStill: false, timer: setTimeout(() => startJob(jobId, args, waits), START_AGAIN_MS) };
      held.set(jobId, waits);
      if (last) changed();
      return;
    }
    const run = relay.open(command.media, command.out, {
      begun: () => void (job.atWork = true),
      alive: (waitsFor) => {
        if (!job.away) send({ type: 'job.alive', jobId, waitsFor });
      },
      over: (message) => {
        p.kill('SIGKILL');
        isOver({ type: 'job.error', jobId, message });
      },
    });
    const { pause, said } = pausing(p, way, config.ffmpeg, () => performance.now(), { name: `Job ${jobId}`, atWork: () => job.atWork });
    const job: Job = { p, onCard: ON_CARD.test(args[args.indexOf('-c:v') + 1]), pause, atWork: false, run, away: false, words: '', last: null, heard: undefined };
    jobs.set(jobId, job);
    if (again?.standStill) pause.set('ahead', true);
    changed();
    // A run killed because the server restarted it under the same id must not end the new one, and each ends only once.
    const mine = () => jobs.get(jobId) === job && !job.last;
    const isOver = (last: Job['last']) => {
      if (!mine()) return;
      run.close();
      job.last = last;
      if (!job.away) sayLast(jobId, job);
      changed();
    };
    send({ type: 'job.started', jobId });
    p.stderr?.on('data', (d) => {
      const data = said(String(d));
      if (!data || !mine()) return;
      job.words = (job.words + data).slice(-LAST_WORDS);
      if (!job.away) send({ type: 'job.stderr', jobId, data: data.slice(-2000) });
    });
    p.on('error', (e) => {
      if (p.pid === undefined) pause.end();
      isOver({ type: 'job.error', jobId, message: e.message });
    });
    p.on('exit', async (code, signal) => {
      pause.end();
      // For the server the run is over when it has the last part.
      await run.sent();
      isOver({ type: 'job.exit', jobId, code, signal });
    });
  };

  /**
   * Say that a run is over. The connection can be gone already without anybody knowing: until that is ruled out it still counts as one
   * of this worker's runs.
   */
  const sayLast = (jobId: string, job: Job) => {
    send(job.last!);
    job.heard = setTimeout(() => jobs.delete(jobId), workerTiming.endedMs).unref();
  };

  /** Nothing is said or heard any more on the present line. */
  const endLine = () => {
    ws = null;
    greeted = false;
    // (No answer comes any more, and one on the next line is for somebody else.)
    for (const { has } of forTicket) has(null);
    lineTest?.abort();
    lineTest = null;
    // (The next connection begins with the newest report.)
    posting?.abort();
    posting = waiting = partReports = null;
  };
  /** @param wasGreeted on the line that is gone now. */
  const relayWithoutLine = (wasGreeted: boolean) => {
    if (o.way.proven) relay.askNobody();
    // What was on its way will most likely never arrive.
    else if (wasGreeted) relay.newLine(null);
  };

  /** The connection is gone. The converters go on if the server is one that asks for them afterwards. */
  const withoutServer = (goOn: boolean) => {
    // (Of a run that has no converter yet there is nothing to keep. The server begins another one when this one isn't named.)
    for (const jobId of held.keys()) letGo(jobId);
    for (const [jobId, job] of jobs) {
      if (!goOn) end(jobId, job);
      else if (!job.away) {
        job.away = true;
        clearTimeout(job.heard);
        log.debug(`Job ${jobId}: goes on without the server`);
      }
    }
  };

  /**
   * The server has said what is to become of the runs that the hello has named: those that were there when the connection was lost.
   * (Others have begun on this one.)
   */
  const judge = (answers: ReadonlyMap<string, RunAnswer['do']>) => {
    for (const [jobId, job] of jobs) {
      if (!job.away) continue;
      const what = answers.get(jobId);
      log.debug(`Job ${jobId}: ${what === 'keep' ? 'goes on' : what === 'pause' ? 'is to stand still' : 'isn\'t wanted any more'}, says the server after its absence`);
      if (what !== 'keep' && what !== 'pause') {
        end(jobId, job);
        continue;
      }
      job.away = false;
      job.pause.set('ahead', what === 'pause');
      // Also what it had said before: the connection can have been gone for a while without anybody knowing. The empty lines are for the
      // server, which would take the same words, heard twice, for another failure than before (protocol.ts).
      if (job.words) send({ type: 'job.stderr', jobId, data: job.words.padStart(LAST_WORDS, '\n'), again: true });
      if (job.last) sayLast(jobId, job);
      // The server has forgotten this, and a converter that takes nothing gives no sign of life with which it would hear it.
      else if (job.run.waitsFor) send({ type: 'job.alive', jobId, waitsFor: job.run.waitsFor, again: true });
    }
  };

  /** How long the server has been gone. (A clock that is set back by an hour must not add that hour.) */
  const lostMs = () => {
    lostAt = Math.min(lostAt ?? Infinity, Date.now());
    return Date.now() - lostAt;
  };
  const looksAtRuns = setInterval(() => {
    // (While it is being asked what is to become of the runs, its answer is waited for.)
    if (lostAt === null || lostMs() <= workerTiming.goOnMs || ws?.readyState === WebSocket.OPEN) return;
    const { size } = jobs;
    for (const [jobId, job] of jobs) {
      if (!job.away) continue;
      log.info(`Job ${jobId}: ends, for there has been no server for ${Math.round(lostMs() / 1000)} s`);
      end(jobId, job);
    }
    if (jobs.size < size) changed();
  }, LOOK_AT_RUNS_MS).unref();

  /** Somebody has used this computer over Remote Desktop, and what that means for its cards wasn't looked at since. (It can have ended while this program wasn't there.) */
  const failedOverRemote = () => !!getDetectReport(false)?.methods.some((m) => m.failedOverRemote);
  let wasRemote = failedOverRemote();
  /** Nobody could say whether it is on, and a test may have gone on without that. */
  let unsaid = false;
  /** Before this there is no other test because of that: ffmpeg hasn't answered the last one. */
  let notBefore = 0;
  /** A card can have failed only because of that (hwdetect.ts remoteDesktop). So once somebody sits at the computer again they are all tested, if one is in doubt. */
  const looksAtDesktop = setInterval(() => {
    const remote = remoteDesktop.now();
    if (remote) wasRemote = true;
    if (remote === null) unsaid = true;
    else if (unsaid && !detecting) {
      unsaid = false;
      wasRemote ||= failedOverRemote();
    }
    // (null: nobody has said yet whether it is over. A test that had begun before ends first: its report says which.)
    if (remote !== false || !wasRemote || detecting || performance.now() < notBefore) return;
    if (!getDetectReport(false)?.methods.some((m) => m.hwAccel !== 'none' && m.available && (m.failedOverRemote || m.incomplete || !m.works))) {
      wasRemote = false;
      return;
    }
    void detect(false).then((report) => {
      // (It can have been on for a while during this test, too. What isn't complete says nothing about that: a card that hangs leaves methods out, which
      // keep their old mark, and another test at once would leave them out again. The watch comes back to those, after its pauses.)
      if (report) wasRemote = report.methods.some((m) => m.failedOverRemote && !m.incomplete);
      else notBefore = performance.now() + watchTiming.soonMs;
    });
  }, LOOK_AT_DESKTOP_MS).unref();

  /** From now on it looks at its graphics cards, first of all now, and at how fast its devices are. */
  const beginWatch = () => {
    endWatch?.();
    const ends = [watchHardware({ firstMs: 0, restMs: LOOK_MS }), measureSpeeds({ idle: () => idle() && !lineTest && !guest.rests, wanted: () => true, below: true })];
    endWatch = () => ends.forEach((end) => end());
  };

  const onMessage = (m: ServerToWorker) => {
    switch (m.type) {
      case 'welcome': {
        const answers = new Map(Array.isArray(m.runs) ? m.runs.map((r) => [r.jobId, r.do]) : []);
        log.info(`Paired with ${base} as "${m.name}"`);
        letsRunsGoOn = Array.isArray(m.runs);
        lostAt = null;
        tries = sleptMs = 0;
        judge(answers);
        partReports = m.partReports === true;
        if (!endWatch) beginWatch();
        link = { state: 'connected' };
        o.tried?.(at, 'in');
        changed();
        // (Whoever has heard that can have stopped it. The test comes last, for it tells of a change as well, as soon as it begins.)
        if (stopped) break;
        const cached = getDetectReport(false);
        // An older server would take a card that waits for its turn for a broken one: it gets the report of a whole test only.
        if (cached && (partReports || !(detecting || cached.part))) void postReport(cached);
        // (A test that is running sends its report when it is over.)
        else if (!detecting) void detect(false);
        break;
      }
      case 'ping': send({ type: 'pong' }); break;
      case 'pause': guest.paused = m.on === true; break;
      case 'ticket': {
        const first = [...forTicket].find(({ purpose }) => purpose === m.for);
        if (typeof m.ticket === 'string') first?.has(m.ticket);
        break;
      }
      case 'line.test': void tryLine(); break;
      case 'speeds.test': if (Array.isArray(m.devices)) measureAgain(m.devices); break;
      case 'detect':
        if (!m.card) void detect(true);
        // (Without a name for it there is nothing to look up.)
        else if (typeof m.card.deviceKey === 'string' && m.card.deviceKey) void tryCard(m.card);
        break;
      case 'job.start': if (Array.isArray(m.args)) startJob(m.jobId, m.args); break;
      case 'job.signal': {
        const later = held.get(m.jobId);
        if (later) {
          if (m.signal === 'SIGKILL' || m.signal === 'SIGTERM') letGo(m.jobId);
          else later.standStill = m.signal === 'SIGSTOP';
          break;
        }
        const job = jobs.get(m.jobId);
        if (!job || job.last) break;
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
      default: if (link.state === 'connected') o.hears?.(m);
    }
  };

  /**
   * A line has ended, or a try: it is tried again after its pause, which counts from `since`. `refused`: the server hasn't let this worker in, or isn't believed. `why`: for
   * the log.
   */
  const tryLater = (to: ServerAddress, since: number, refused: NotLetIn | null, why: string) => {
    const wasIn = link.state === 'connected';
    // (Asked in any case: the time for which the converters go on begins with it.)
    const ms = lostMs();
    const pause = refused ? refused.againMs : Math.max(0, since + pauseBefore(tries++, ms - sleptMs) - performance.now());
    reconnect = pause === null ? undefined : setTimeout(tryAgain, pause);
    link = refused && ms >= refused.quietMs ? { state: 'refused', why: refused.why, ...(refused.says !== undefined && { says: refused.says }) } : { state: 'lost' };
    if (!stopped) {
      const said = `Disconnected from ${trimBase(to.url)}${why ? ` (${why})` : ''}`;
      const seconds = Math.round((pause ?? 0) / 1000);
      if (pause === null) log.warn(`${said}; it is not tried again by itself`);
      else log.info(`${said}; reconnecting ${seconds ? `in ${seconds} s` : 'now'}`);
    }
    // (Only now: whoever hears this can want it to be tried at once, or to stop.)
    if (!wasIn) o.tried?.(to, refused ? 'refused' : 'unreachable');
    changed();
  };
  /** Somebody can have typed an address that can't be one. That is a try that has failed, as with a server that isn't there. */
  const tryAgain = () => {
    if (stopped) return;
    // (The network may take a moment to be there again, and the next tries aren't to be as far apart as after such a time without a server.)
    if (asleep) [asleep, sleptMs, tries] = [null, lostMs(), 0];
    const to = o.server();
    const since = performance.now();
    try {
      connect(to);
    } catch (e) {
      tryLater(to, since, null, (e as Error).message);
    }
  };

  /** Throws when the address can't be one. */
  const connect = (to: ServerAddress) => {
    at = to;
    const url = trimBase(to.url);
    let request: ClientRequest | undefined;
    const sock = new WebSocket(`${url.replace(/^http/i, 'ws')}${o.way.path}`, {
      perMessageDeflate: false, maxPayload: LONGEST_MESSAGE, ...(o.way.lookup && { lookup: o.way.lookup }),
      finishRequest: (r) => void (request = r).end(),
    });
    ws = sock;
    open.add(sock);
    greeted = false;
    const triedAt = performance.now();
    /** By the clock on the wall, which goes on while the computer sleeps. null: the connection has never been open. */
    let heardAt: number | null = null;
    /** Where the server is: its name can have several addresses, and get others. */
    let address: string | null = null;
    /** Where this computer is on this connection: it can have several as well. */
    let from: string | null = null;
    let port: number | undefined;
    /** What the socket has reached. */
    let dialled = '';
    /** Why it has failed, as far as this side can tell: in words, and what the way in hears of that. */
    let failed = '';
    const ended: Ended = {};
    /** What has come during the greeting and wasn't taken by it. */
    const early: unknown[] = [];
    /** The greeting waits for the next word. */
    let waits: { has(m: unknown): void; ends(why: string): void } | null = null;
    /**
     * This connection is over, however that was found out. Only once: a socket that was given up can still close, much later. `unbelieved`: the greeting has said so.
     * `atOnce`: the server is to be asked again without a pause, but not more often than once a second.
     */
    const lost = (why: string, unbelieved: NotLetIn | null = null, atOnce = false) => {
      clearTimeout(opening);
      clearInterval(silence);
      waits?.ends('the line has closed');
      if (ws !== sock) return;
      const wasGreeted = greeted;
      endLine();
      // (What it still has to send may get there all the same.)
      if (stopped) return;
      // (The server ends the line of a computer that it has forgotten, and says `removed` as it does when an administrator has removed one.)
      if (leaves) {
        if (o.way.proven) relay.askNobody();
        return void stop();
      }
      const refused = unbelieved ?? o.way.refusal(ended);
      // (Nobody comes back for them, or whoever is at their server's address now isn't believed, and they would go on asking there. On a proven way
      // they ask nobody meanwhile.)
      withoutServer(letsRunsGoOn && refused?.againMs !== null && (o.way.proven || !(unbelieved && url === base)));
      relayWithoutLine(wasGreeted);
      // After a try that never got through, the pause counts from its start.
      tryLater(to, heardAt === null || atOnce ? triedAt : performance.now(), refused, why);
    };
    const opening = setTimeout(() => {
      lost(failed || 'no answer');
      sock.terminate();
    }, jobs.size ? workerTiming.openMs : workerTiming.idleOpenMs);
    /** How long it has said nothing, if that is too long. */
    const silentMs = () => {
      if (heardAt === null) return null;
      // (A clock that is set back must not give the server more time.)
      heardAt = Math.min(heardAt, Date.now());
      const ms = Date.now() - heardAt;
      return ms > (letsRunsGoOn ? workerTiming.quietMs : workerTiming.silenceMs) ? ms : null;
    };
    const silence = setInterval(() => {
      if (silentMs() === null) return;
      // When this program was held up itself, what has come meanwhile is read before that.
      setImmediate(() => {
        const ms = silentMs();
        if (ws !== sock || ms === null) return;
        lost(`nothing heard from it for ${Math.round(ms / 1000)} s`);
        // Without a network 'close' comes much later.
        sock.close();
      });
    }, Math.min(workerTiming.quietMs, workerTiming.silenceMs) / 10);
    // (The socket itself keeps the program going.)
    silence.unref();
    // (Node's own client doesn't tell them.)
    sock.on('upgrade', ({ socket }) => {
      address = socket.remoteAddress ?? null;
      from = socket.localAddress ?? null;
      port = socket.localPort;
      dialled = addressOf(socket.remoteAddress, socket.remotePort);
    });
    const greeting: OpenLine = {
      at: to,
      get dialled() {
        return dialled;
      },
      say: (m) => {
        if (ws === sock && sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify(m));
      },
      next: () => new Promise((resolve, reject) => {
        if (early.length) return resolve(early.shift());
        if (ws !== sock) return reject(new Error('the line has closed'));
        const over = () => {
          clearTimeout(late);
          waits = null;
        };
        const late = setTimeout(() => waits?.ends('no answer'), workerTiming.nextMs);
        waits = {
          has: (m) => {
            over();
            resolve(m);
          },
          ends: (why) => {
            over();
            reject(new Error(why));
          },
        };
      }),
    };
    const take = (does: () => void) => {
      try {
        does();
      } catch (e) {
        log.warn(`Bad message from the server: ${(e as Error).message}`);
      }
    };
    sock.on('open', async () => {
      if (ws !== sock) return;
      clearTimeout(opening);
      heardAt = Date.now();
      const hello: Said = { version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: ffmpegVersionString(), serverUrl: url, detecting, runs: [...jobs.keys()], startId, cardTests: true, guest: guest.state, oneAddress: true, port };
      try {
        await o.way.greet(greeting, { ...hello, ...o.says });
      } catch (e) {
        lost((e as Error).message, e instanceof NotLetIn ? e : null);
        return sock.close();
      }
      if (ws !== sock || stopped) return;
      greeted = true;
      base = url;
      relay.newLine(address, from, base);
      // What has changed meanwhile. (Runs haven't: none begins or is forgotten without a word of the server.)
      if (guest.state !== hello.guest) send({ type: 'guest', guest: guest.state });
      if (detecting !== hello.detecting) send({ type: 'detecting', running: detecting });
      // (With any of these it can have been stopped.)
      for (const m of early.splice(0)) if (!stopped) take(() => onMessage(m as ServerToWorker));
    });
    sock.on('message', (data) => {
      // (What was on its way still comes when this worker is being stopped. Nobody would end any more what begins with it: a converter, a test, its watch.)
      if (ws !== sock || stopped) return;
      heardAt = Date.now();
      take(() => {
        const m = JSON.parse(String(data));
        if (greeted && o.way.proven && m.type === 'removed') {
          forgotten = true;
          lost('the server says that this computer was removed', null, true);
          sock.close();
        } else if (greeted) onMessage(m);
        else if (waits) waits.has(m);
        else if (early.push(m) > MOST_EARLY) {
          lost('it says too much before it is believed');
          sock.terminate();
        }
      });
    });
    // An answer that is no line: a refusal, a redirect, or a proxy before a server that isn't there.
    sock.on('unexpected-response', (_request, answer) => {
      failed = `Unexpected server response: ${answer.statusCode}`;
      const over = (error: string | null) => {
        ended.http = { status: answer.statusCode!, error };
        lost(failed);
        sock.terminate();
      };
      ended.http = { status: answer.statusCode!, error: null };
      answer.on('error', () => over(null));
      hear(answer, ({ code }) => over(code ?? null));
    });
    // ('close' follows, and only knows what the server has said. With several addresses there is no message for all of them.)
    sock.on('error', (e: NodeJS.ErrnoException) => {
      failed = e.message || e.code || '';
      if (e.code) ended.failed = e.code;
      if (certificateRefused(request)) ended.certificate = true;
    });
    sock.on('close', (code, reason) => {
      open.delete(sock);
      if (heardAt !== null) ended.close = code;
      lost(String(reason) || failed);
    });
  };

  const tryNow = () => {
    // (A line that is open has a server that answers, or is given up soon.)
    if (stopped || (ws && ws.readyState !== WebSocket.CONNECTING)) return;
    const opening = ws;
    ws = null;
    opening?.terminate();
    clearTimeout(reconnect);
    tryAgain();
  };

  /** Tries again after this time, and not before. */
  const staysAway = (ms: number) => {
    asleepForMs = ms;
    clearTimeout(reconnect);
    reconnect = setTimeout(tryAgain, ms);
  };
  /** (Ended here and at once, not when the server closes the line as well: whoever wakes up meanwhile can connect again.) */
  const leaveForSleep = (forMs: number): Promise<void> => {
    if (asleep) {
      if (forMs > asleepForMs) staysAway(forMs);
      return asleep;
    }
    // (A server that isn't asked again by itself isn't asked because of a sleep either.)
    if (!ws && !reconnect) return Promise.resolve();
    const [line, wasGreeted] = [ws, greeted];
    send({ type: 'goodbye', why: 'sleep' });
    clearTimeout(reconnect);
    endLine();
    withoutServer(letsRunsGoOn);
    relayWithoutLine(wasGreeted);
    // (The time for which the converters go on begins now.)
    lostMs();
    staysAway(forMs);
    if (link.state !== 'refused') link = { state: 'lost' };
    log.info(`This computer goes to sleep, so ${base} is left alone until it is awake again`);
    const isOut = new Promise<void>((resolve) => {
      if (!line) return resolve();
      // (Without a network 'close' would come much later.)
      const late = setTimeout(() => line.terminate(), workerTiming.goodbyeMs);
      line.once('close', () => {
        clearTimeout(late);
        resolve();
      });
      line.close();
    });
    asleep = isOut;
    // (Last: whoever hears it can want it to come back, or to stop.)
    changed();
    return isOut;
  };

  /** Nothing of this program begins by itself any more. */
  const rest = () => {
    stopped = true;
    clearTimeout(reconnect);
    clearInterval(looksAtRuns);
    clearInterval(looksAtDesktop);
    hearNoTests();
    endWatch?.();
    guest.close();
  };
  const endAll = async (why: NonNullable<Parameters<WorkerProgram['stop']>[0]>) => {
    rest();
    send({ type: 'goodbye', why });
    for (const jobId of held.keys()) letGo(jobId);
    for (const { p } of jobs.values()) p.kill('SIGKILL');
    // What the converters had finished is still sent. Nothing else is waited for: a hardware test, or a program that is being asked
    // for the graphics cards, goes on until it is done, or the process ends.
    const line = ws;
    const closed = line && new Promise((resolve) => line.once('close', resolve));
    const all = Promise.all([closed, ...[...jobs.values()].map(({ run }) => run.sent())]);
    line?.close();
    // A socket on a network that is gone, this one or one that was given up, would stay for half a minute, and keep the program going.
    let late: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([all, new Promise((resolve) => (late = setTimeout(resolve, STOP_MS)))]);
    clearTimeout(late);
    for (const sock of open) sock.terminate();
    for (const [jobId, job] of jobs) end(jobId, job);
    relay.close();
    link = { state: 'left' };
    changed();
  };
  let leaving: Promise<void> | null = null;
  const stop: WorkerProgram['stop'] = (why = 'stop') => (leaving ??= endAll(why));

  log.info(`Vibe transcoding worker ${config.version} on ${os.hostname()} (ffmpeg: ${config.ffmpeg}, data: ${config.dataDir})`);
  try {
    connect(at);
  } catch (e) {
    // (Whoever starts it hears that its first address can't be one, and gets no program that could be stopped.)
    rest();
    relay.close();
    throw e;
  }
  return {
    get link() {
      return link;
    },
    get forgotten() {
      return forgotten;
    },
    get lostMs() {
      return lostAt === null ? null : lostMs();
    },
    get runs() {
      return [...jobs].filter(([, { last }]) => !last).map(([jobId, { p, onCard, pause }]) => ({ jobId, pid: p.pid ?? null, onCard, stillSince: pause.stillSince }));
    },
    guest,
    get testing() {
      return detecting || speedTestRunning();
    },
    get line() {
      return line;
    },
    say: (m) => {
      if (link.state !== 'connected') return;
      if (m.type === 'leaves') leaves = true;
      send(m);
    },
    tryNow,
    // (One that has said that it leaves for good ends with this line, as with every other end of it.)
    leave: (why, forMs = workerTiming.asleepMs) => (stopped || leaves ? stop(why) : leaveForSleep(forMs)),
    comeBack: () => {
      if (stopped) return;
      // (They begin when the server has let it in for the first time.)
      if (endWatch) beginWatch();
      if (ws || reconnect) tryNow();
    },
    stop,
  };
}

/* --------------------------------- by command -------------------------------- */

export function usage(): string {
  return 'Usage: vibe worker --server <http://server:port> --key <worker key> [--ffmpeg <path>] [--data <folder>]\n'
    + 'Pair a worker in Admin → Transcoding → Other computers to get its key.';
}

/** The command's way in: with the key that somebody has made for it in Admin. */
const withKey = (key: string): WayIn => ({
  path: WORKER_API.connect,
  // The key goes in the hello, not the URL: URLs end up in proxy access logs.
  greet: async (line, hello) => line.say({ type: 'hello', key, ...hello }),
  // 4003: another connection has taken the place of this one, and not one of ours: those are over before that is heard (startWorker, lost). The two programs
  // would throw each other out once a second, and no run would get anywhere.
  refusal: ({ close }) => (close === 4001 ? new NotLetIn('unknown', null) : close === 4003 ? new NotLetIn('taken', workerTiming.replacedMs) : null),
  reportWith: async () => ({ 'x-worker-key': key }),
});

/** `vibe worker`: until a signal comes, or the server doesn't know its key. `platform`: as for startWorker. */
export async function runWorker(platform: string = process.platform): Promise<void> {
  const server = workerOption('server') ?? process.env.VIBE_WORKER_SERVER;
  const key = workerOption('key') ?? process.env.VIBE_WORKER_KEY;
  if (!server || !/^https?:\/\/\S+$/i.test(server) || !key) {
    console.error(usage());
    process.exitCode = 2;
    return;
  }
  if (process.platform === 'win32') raiseToNormal();
  /** It has said that another program uses its key. */
  let saidWhy = false;
  const program = await startWorker({
    server: () => ({ url: server, found: false }),
    way: withKey(key),
    platform,
    changed: () => {
      const { link } = program;
      if (link.state !== 'refused') return;
      if (link.why === 'unknown') {
        log.error('The server does not know this worker key (was the worker removed?). Pair it again and restart with the new key.');
        process.exitCode = 3;
        void program.stop();
      } else if (!saidWhy) {
        log.warn('Another program has connected to the server with the key of this worker, and only one of them can use it at a time. Each computer needs a pairing of its own (Admin → Transcoding → Other computers) and runs the worker once.');
        saidWhy = true;
      }
    },
  });
  const stop = () => void program.stop().then(() => process.exit());
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  // A closed console window. (Elsewhere that signal does what it does to every program, and util/tool.ts goes by who listens to it.)
  if (process.platform === 'win32') process.on('SIGHUP', stop);
}
