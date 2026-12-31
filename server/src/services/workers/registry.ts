/**
 * Remote transcoding workers on the server side: paired workers (stored), their live connections, and the jobs they run.
 *
 * There are two kinds, the same for whoever asks here: those that were paired by the command, with a key, and computers that an administrator has approved,
 * which prove who they are (computers.ts, proof.ts).
 *
 * A worker by command is created in the admin UI, which shows its pairing key once (only a SHA-256 of it is stored). The worker
 * program connects to /api/v1/workers/connect with the key and says hello (version, platform, ffmpeg, the URL it uses for
 * this server); it posts its Detect hardware report to /api/v1/workers/report. (An approved computer connects to /api/v1/workers/link, where both sides prove
 * who they are before the hello, and its report comes with a ticket.) A TranscodeJob on a worker entry calls
 * startRemoteJob(): the command is rewritten to HTTP input/output (protocol.ts) with a per-job token, and a
 * RemoteProcess stands in for the ffmpeg child process (stderr, exit, kill/SIGSTOP/SIGCONT relayed to the worker).
 *
 * A worker whose hello names its runs keeps them while its line is gone. Its films are away then (RemoteProcess.away), and at
 * its return attach() says of each run whether it goes on. Everything else ends with the line, like all runs of an older worker.
 *
 * What a worker says about its computer (workerGuest) is known while it is there; whether it is paused, and why it is gone, is stored.
 * What follows from that for its films, whether it is to help at all and how often it was lost: helpers.ts.
 *
 * A card of a worker that is set aside (cardsAside.ts) is tested there, when the server says so: requestCardTest.
 *
 * What a worker at home asks for its runs has to come from where its line comes from (fromItsLine), and so do its tickets (tickets.ts).
 *
 * How fast its line is: line.ts, which hears from here of every line that comes and goes, and of what the runs on it wait for.
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import type { HwAccel, HwDetectReport, HwMethodResult, HwSpeed, SpeedFigure, TranscodeWorkerInfo } from '@mediamax/shared';
import { logActivity } from '../activity.js';
import { cardTester, forgetCards, reportArrived, startedOn, type CardRecord, type CardTest } from '../cardsAside.js';
import { forgetFigures } from '../deviceSpeed.js';
import { filmsAt, methodDeviceKey, untilTested } from '../gpuSelect.js';
import { speedMemory } from '../keepUp.js';
import { changeTargets, getKv, setKv } from '../settings.js';
import { db } from '../../db.js';
import { HttpError } from '../../util/errors.js';
import { objectOr } from '../../util/misc.js';
import { noRoom } from '../../util/freeSpace.js';
import { newId } from '../../util/ids.js';
import { logger } from '../../util/log.js';
import { isLocalAddress, plainAddress } from '../../util/net.js';
import { shownName } from '../../util/shownName.js';
import { approvedComputers, saveApproved, type ApprovedComputer } from './computers.js';
import { forgetLosses, helperNow, lookForChanges, noteLoss, speaksAgainst, storeUse, useOf } from './helpers.js';
import { forgetLine, forgetSource, lineIsGone, lineIsNeeded, lineIsNew, lineMbps, lineTested, waitsForLine, type HelperLine } from './line.js';
import { rewriteArgsForWorker, type GuestState, type Hello, type RunAnswer, type ServerToWorker, type WorkerToServer } from './protocol.js';
import { endTickets, giveTicket } from './tickets.js';
import { forgetUpdate, updateLineEnds, updateOf, updateReason, updateState } from './updates.js';

const log = logger('workers');
const KV = 'transcodeWorkers';

type Goodbye = Extract<WorkerToServer, { type: 'goodbye' }>;

/** What is stored of a computer that was paired by the command. (Of one that is approved: ApprovedComputer.) */
export interface WorkerRecord {
  id: string;
  name: string;
  keyHash: string;
  createdAt: string;
  lastSeenAt: string | null;
  hello: Hello | null;
  report: HwDetectReport | null;
  /** Since its last goodbye or the loss of its line, until it is back. `why`: as it said itself. */
  gone?: TranscodeWorkerInfo['gone'];
  /** How fast its line is (line.ts). */
  line?: HelperLine;
}

interface Connection {
  send: (m: ServerToWorker) => void;
  /** Ask the worker to close it (it has been replaced), or cut it `now`, whatever the worker does. */
  close: (now?: boolean) => void;
  /** Its `guest` is what the worker has said last, or what an admin has set since (pauseWorker). */
  hello: Hello;
  detecting: boolean;
  /** Its hello says which runs it has: they go on there while the line is gone. */
  keepsRuns: boolean;
  /** It has said goodbye: the line is about to close, and nothing more is said on it. (One that stays open is cut: routes/workers.ts.) */
  leaving: boolean;
}

const connections = new Map<string, Connection>();
/**
 * By worker id: where its present line comes from, or its last one if that is gone (plainAddress). `silentProxy`: that is the address of a proxy, which hasn't
 * said for whom the line is.
 */
const lineAddresses = new Map<string, { address: string; silentProxy: boolean }>();
/** Running remote runs by run id. A job that restarts (seek, fallback) gets a new run id, so messages about an earlier
 * run (its exit after we killed it, late stderr) can never end or feed the current one. */
const remoteJobs = new Map<string, RemoteProcess>();
/** The current run of each job. */
const currentRun = new Map<string, RemoteProcess>();
let runSeq = 0;
/** Per-job access tokens for the media and upload endpoints. */
const jobTokens = new Map<string, { jobId: string; workerId: string; input: string; outDir: string; run: RemoteProcess }>();

const hashKey = (key: string) => crypto.createHash('sha256').update(key).digest('hex');
const byCommand = (): WorkerRecord[] => getKv<WorkerRecord[]>(KV, []);
const save = (list: WorkerRecord[]) => setKv(KV, list);
/** Both kinds. */
const records = (): (WorkerRecord | ApprovedComputer)[] => [...byCommand(), ...approvedComputers()];
const isApproved = (r: WorkerRecord | ApprovedComputer): r is ApprovedComputer => 'publicKey' in r;
/** What can be new of a computer of either kind. */
type News = Partial<Omit<WorkerRecord, 'id' | 'keyHash'>>;
/** Only the row that has the computer is written. */
function update(id: string, patch: News): void {
  const withNews = <T extends { id: string }>(list: T[]): T[] | null => (list.some((r) => r.id === id) ? list.map((r) => (r.id === id ? { ...r, ...patch } : r)) : null);
  const commands = withNews(byCommand());
  if (commands) return save(commands);
  const approved = withNews(approvedComputers());
  if (approved) saveApproved(approved);
}
/**
 * The same for what this server notes by itself: that a line comes or goes, how fast it is, what a worker says about its computer. When it can't be written, as
 * on a full disk, only the log says so: it counts all the same, the films there hear of the line, and what waits for it ends. (An error in the middle of a
 * worker's message would also leave its line dead: nothing more is read from it, until it is cut because it is silent.)
 */
function note(id: string, patch: News): void {
  try {
    update(id, patch);
  } catch (e) {
    log.warn(`Could not store what is new of worker ${workerName(id)}: ${(e as Error).message}`);
  }
}

/** What a computer is doing, as Admin says it: the first that holds. `films`: how many are there. */
function stateOf(r: WorkerRecord | ApprovedComputer, films: number): Pick<TranscodeWorkerInfo, 'state' | 'since'> {
  const { id, lastSeenAt, gone, report } = r;
  if (!workerOnline(id)) {
    // (The pages say of a new one that the command is to be run there. An approved one comes by itself.)
    if (!lastSeenAt) return { state: isApproved(r) ? 'testing' : 'new' };
    // (`lastSeenAt` is no answer: after a sudden end of this server it is when the worker came, not when it went.)
    return { state: gone?.why === 'sleep' ? 'asleep' : 'away', ...(gone ? { since: gone.at } : {}) };
  }
  const against = speaksAgainst(id);
  if (against) return { state: against };
  if (!report) return { state: 'testing' };
  return { state: films ? 'converting' : 'ready' };
}

function info(r: WorkerRecord | ApprovedComputer): TranscodeWorkerInfo {
  const c = connections.get(r.id);
  const h = c?.hello ?? r.hello;
  const { use, onlyWhenBusy } = helperNow(r.id);
  const films = filmsAt(r.id);
  const [updates, why] = [updateOf(r.id), updateReason(r.id)];
  return {
    id: r.id, name: r.name, online: workerOnline(r.id), createdAt: r.createdAt, lastSeenAt: c ? new Date().toISOString() : r.lastSeenAt,
    host: h?.host || null, platform: h?.platform || null, arch: h?.arch || null, version: h?.version || null, ffmpegVersion: h?.ffmpegVersion ?? null,
    serverUrl: h?.serverUrl ?? null, report: r.report, detecting: !!c?.detecting,
    activeJobs: [...remoteJobs.values()].filter((j) => j.workerId === r.id && !j.exited).length,
    ...(h?.guest ? { paused: h.guest.paused } : {}), ...(r.gone ? { gone: r.gone } : {}),
    use, last: onlyWhenBusy === 'chosen' ? null : onlyWhenBusy, networkMbps: lineMbps(r.line), ...stateOf(r, films), films,
    paired: isApproved(r) ? 'approved' : 'command', address: lineAddresses.get(r.id)?.address ?? null, ...(updates ? { update: updates } : {}), ...(why ? { updateReason: why } : {}),
  };
}

export const listWorkers = (): TranscodeWorkerInfo[] => records().map(info);
export const workerIds = (): string[] => records().map((r) => r.id);
/** A worker's report, normalised (reports stored by 0.9.0/0.9.1 were saved as sent). */
export const workerReport = (id: string): HwDetectReport | null => normaliseReport(records().find((r) => r.id === id)?.report ?? null);
/** The FFmpeg that a worker has, in the words in which ffmpegVersionString says it here (its report has the number alone). null: unknown. */
export const workerFfmpegVersion = (id: string): string | null => (connections.get(id)?.hello ?? records().find((r) => r.id === id)?.hello)?.ffmpegVersion ?? null;
/**
 * By id, the names that somebody has asked for. An approved computer is told its name at every look at its line (about.ts), and the rows hold every computer's
 * whole report. Whatever changes a name, or removes a computer, takes it out here once that is stored.
 */
const names = new Map<string, string>();
export function workerName(id: string): string {
  const name = names.get(id) ?? records().find((r) => r.id === id)?.name;
  if (name === undefined) return 'Worker';
  names.set(id, name);
  return name;
}
/** The connection of a worker that takes jobs: it has said how it reaches this server, and no goodbye. */
const readyConnection = (id: string): Connection | null => {
  const c = connections.get(id);
  return c?.hello.serverUrl && !c.leaving ? c : null;
};
/** Whether a run can be started there now (startRemoteJob asks the same). */
export const workerOnline = (id: string): boolean => !!readyConnection(id);
/** What a worker says about its computer now. null: it isn't connected, or doesn't say, as older ones do. */
export const workerGuest = (id: string): GuestState | null => readyConnection(id)?.hello.guest ?? null;
/** Whether all that a worker asks for its runs comes from the address of its line, also while that is gone. Older ones don't say so. */
export const workerOneAddress = (id: string): boolean => (connections.get(id)?.hello ?? records().find((r) => r.id === id)?.hello)?.oneAddress === true;
/**
 * Whether a request from this address can be this worker's: it comes from where the worker's line does, or did last. That is only known of a
 * worker at home that keeps to one address. Over the internet one computer can have several, so there every address will do.
 * `through`: who has brought it here, by the address of its socket. That is another one only when it is a proxy which this server believes. When the worker's
 * line has come through that one without a word for whom, nobody knows where the worker is: then what comes through it can be the worker's.
 */
export function fromItsLine(id: string, address: string, through = address): boolean {
  const line = lineAddresses.get(id);
  return !line || !isLocalAddress(line.address) || !workerOneAddress(id) || plainAddress(line.silentProxy ? through : address) === line.address;
}

/**
 * Whether a worker can pause its converters. On Windows a worker does that with keys, and before 1.0.57 not at all. (Whether
 * its converter knows the keys, only the worker finds out.)
 */
export function workerPauses(id: string): boolean {
  const hello = connections.get(id)?.hello;
  if (hello?.platform !== 'win32') return true;
  const [major, minor, patch] = (/^(\d+)\.(\d+)\.(\d+)/.exec(String(hello.version)) ?? []).slice(1).map(Number);
  return !(major < 1 || (major === 1 && minor === 0 && patch < 57));
}

/** What is stored about how fast its line is (line.ts). */
export const storedLine = (id: string): HelperLine | undefined => records().find((r) => r.id === id)?.line;
export const storeLine = (id: string, line: HelperLine): void => note(id, { line });
/** Ask a worker to test its line; it answers with `line.tested`. */
export const requestLineTest = (id: string): void => readyConnection(id)?.send({ type: 'line.test' });
/** Ask a worker to measure anew how fast these devices are (their keys there). Its next report says it. */
export const requestSpeedTest = (id: string, devices: string[]): void => readyConnection(id)?.send({ type: 'speeds.test', devices });
/** The version of a worker that is there and can come to another one by itself. null: it can't, or isn't there. */
export function updatesFrom(id: string): string | null {
  const hello = readyConnection(id)?.hello;
  return hello?.selfUpdate ? hello.version : null;
}
/** Ask such a worker to fetch this version, or to install it. It answers with `update.state`. */
export const requestUpdate = (id: string, version: string, install: boolean, byHand: boolean): void =>
  readyConnection(id)?.send({ type: 'update', version, install, ...(byHand ? { byHand } : {}) });
/** The runs that a worker has now. */
export const runsAt = (id: string): RemoteProcess[] => [...remoteJobs.values()].filter((run) => run.workerId === id && !run.exited);

/** The name of a computer as it is stored, whoever has thought of it. */
const nameFrom = (wanted: string, most?: number): string => shownName(wanted, most) || 'Worker';

/** Pair a new worker: returns its key (shown once). */
export function createWorker(name: string): { worker: TranscodeWorkerInfo; key: string } {
  const key = `vw_${crypto.randomBytes(24).toString('base64url')}`;
  const r: WorkerRecord = { id: newId(), name: nameFrom(name), keyHash: hashKey(key), createdAt: new Date().toISOString(), lastSeenAt: null, hello: null, report: null };
  save([...byCommand(), r]);
  return { worker: info(r), key };
}

/** This name, or with a number behind it when another computer than this one has it: two of the same name could only be told apart by trying. */
function freeName(wanted: string, id?: string): string {
  const others = new Set(records().filter((r) => r.id !== id).map((r) => r.name.toLowerCase()));
  for (let n = 1; ; n++) {
    const number = n === 1 ? '' : ` (${n})`;
    const name = nameFrom(wanted, 60 - number.length) + number;
    if (!others.has(name.toLowerCase())) return name;
  }
}

/**
 * An administrator has approved the computer with this key (proof.ts). One that is known already stays the same computer under its new name. It is to help from
 * now on, whatever was chosen before, but for "only when the server is busy". When it can't be stored this throws, and nothing has changed.
 * `insteadOf`: the entries by which the same computer has helped so far. They are never to help any more, or it would get twice the films that it can
 * carry, and a new one goes by what was chosen for them.
 */
export function approveComputer({ name, publicKey, approvedBy, insteadOf = [] }: { name: string; publicKey: string; approvedBy: string; insteadOf?: string[] }): TranscodeWorkerInfo {
  const before = approvedComputers();
  const known = before.find((r) => r.publicKey === publicKey);
  const r: ApprovedComputer = {
    ...(known ?? { id: newId(), publicKey, createdAt: new Date().toISOString(), lastSeenAt: null, hello: null, report: null, offered: [] }),
    name: freeName(name, known?.id), approvedBy,
  };
  const use = (known ? [known.id] : insteadOf).some((id) => useOf(id) === 'busy') ? 'busy' : 'auto';
  db.tx(() => {
    saveApproved(known ? before.map((x) => (x === known ? r : x)) : [...before, r]);
    storeUse(r.id, use);
    for (const id of insteadOf) storeUse(id, 'never');
  });
  names.delete(r.id);
  lookForChanges();
  return info(r);
}

export function renameWorker(id: string, name: string): TranscodeWorkerInfo | null {
  update(id, { name: nameFrom(name) });
  names.delete(id);
  const r = records().find((x) => x.id === id);
  return r ? info(r) : null;
}

/**
 * Pause a worker, or let it go on. That counts at once. The worker keeps it and answers with `guest`, and that is what counts then: somebody
 * there can have said something else meanwhile. false: it isn't connected, or is an older one, which can't be paused. When it can't be stored this throws,
 * and nothing has changed: whoever has pressed Pause is to hear of that.
 */
export function pauseWorker(id: string, on: boolean): boolean {
  const c = readyConnection(id);
  if (!c?.hello.guest) return false;
  const guest = { ...c.hello.guest, paused: on };
  if (on !== c.hello.guest.paused) update(id, { hello: { ...c.hello, guest } });
  c.send({ type: 'pause', on });
  guestIsNow(c, guest);
  return true;
}

/** Whether a worker is paired: it can have been removed since it showed its key (deleteWorker). */
export const workerPaired = (id: string): boolean => records().some((r) => r.id === id);

/**
 * Forget a worker, at once and whatever it does: its key stops working, its connection is cut, its runs end, and their
 * addresses give and take nothing more. When its films look for their next machine it is already gone. (Of an approved one it stays known for a while
 * that it was removed: computers.ts. And its entries go from the list of Advanced mode, where they came in by themselves; those of one by command were
 * made by hand, and stay.) When that can't be stored this throws, and nothing has changed: it goes on helping, and can be removed later.
 */
export function deleteWorker(id: string): boolean {
  const worker = records().find((r) => r.id === id);
  if (!worker) return false;
  db.tx(() => {
    if (isApproved(worker)) saveApproved(approvedComputers().filter((r) => r.id !== id), worker);
    else save(byCommand().filter((r) => r.id !== id));
    storeUse(id, null);
    if (isApproved(worker)) changeTargets((list) => list.filter((x) => x.workerId !== id));
  });
  names.delete(id);
  forgetCards(`worker:${id}:`);
  forgetLosses(id);
  forgetUpdate(id);
  const c = connections.get(id);
  connections.delete(id);
  lineAddresses.delete(id);
  endCardQuestions(id);
  endTickets(id);
  // (A copy: the end of a run can start the film's next one at once.)
  for (const { workerId, run } of [...jobTokens.values()]) {
    if (workerId !== id) continue;
    // (What goes wrong when a film starts its next run is that film's own affair: all the others end here as well.)
    try {
      run.finish(1, null, DISCONNECTED, true);
    } catch (e) {
      log.warn(`Worker ${worker.name} was removed, and conversion ${run.job} could not go on: ${(e as Error).message}`);
    } finally {
      run.release('its computer was removed');
    }
  }
  speedMemory.clear(`worker:${id}:`);
  forgetFigures(`worker:${id}:`);
  // (Only now nothing comes in any more that would be counted.)
  forgetLine(id);
  if (isApproved(worker)) c?.send({ type: 'removed' });
  c?.close(true);
  if (c) log.info(`Worker ${worker.name} disconnected: it was removed`);
  tellWatchers();
  return true;
}

/** The worker by command that a pairing key belongs to (constant-time comparison of the hashes). An approved computer has none. */
export function workerForKey(key: string | null | undefined): WorkerRecord | null {
  if (!key || typeof key !== 'string' || key.length > 200) return null;
  const h = Buffer.from(hashKey(key), 'hex');
  return byCommand().find((r) => {
    const s = Buffer.from(r.keyHash, 'hex');
    return s.length === h.length && crypto.timingSafeEqual(s, h);
  }) ?? null;
}

/**
 * An approved computer leaves for good. It is forgotten as if an administrator had removed it, and Activity says that it went by itself. When it can't be
 * forgotten it stays, and so does its line. When only Activity can't say so, it is gone all the same.
 */
function leavesForGood(id: string): void {
  const name = workerName(id);
  try {
    deleteWorker(id);
  } catch (e) {
    log.warn(`Worker ${name} wants to leave, and that could not be stored: ${(e as Error).message}`);
    return;
  }
  try {
    logActivity('worker.leave', `${name} has left`);
  } catch (e) {
    log.warn(`Worker ${name} has left for good, and Activity could not say so: ${(e as Error).message}`);
  }
}

/* ----------------------------- connections ---------------------------- */

const watchers = new Set<() => void>();
/** Hear when a worker has come, gone or been removed, or something about its computer is new (workerGuest). Call what this answers to hear no more. */
export function onWorkerChange(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}
/** What goes wrong when one of them hears it is its own affair: the others hear it as well, and the worker comes and goes as ever. */
const tellWatchers = () => {
  for (const hear of watchers) {
    try {
      hear();
    } catch (e) {
      log.warn(`Something about a worker has changed, and what goes by that could not follow: ${(e as Error).message}`);
    }
  }
};

/** Why a run is over whose worker has gone. (Its film's reason, which people read: it is translated by these words.) */
const DISCONNECTED = 'the worker disconnected';
/**
 * How many runs a worker can name, and how long a name can be: more, or anything else than names, comes from no worker of ours. The
 * whole hello also has to fit into one message of 64 KiB (app.ts): a longer one closes the line before anybody has read it. So both
 * limits can't be reached at once; 1000 names as long as ours fit.
 */
const MOST_RUNS = 1000;
const LONGEST_RUN_ID = 200;

/** The runs that a worker says it still has; null: it doesn't say, as older ones do. */
const namedRuns = (runs: unknown): string[] | null =>
  (Array.isArray(runs) && runs.length <= MOST_RUNS && runs.every((r) => typeof r === 'string' && r.length <= LONGEST_RUN_ID) ? runs : null);

/** What a worker says about its computer, each thing by itself: a yes, a figure that can be true, or not known. undefined: it says nothing. */
function guestOf(said: unknown): GuestState | undefined {
  if (!said || typeof said !== 'object') return undefined;
  const g = said as Record<keyof GuestState, unknown>;
  const figure = (v: unknown, most: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= most ? v : null);
  return {
    paused: g.paused === true, battery: g.battery === true, inUse: g.inUse === true, onlyWhenUnused: g.onlyWhenUnused === true, fullScreen: g.fullScreen === true,
    free: figure(g.free, 1), freeMemory: figure(g.freeMemory, Infinity),
  };
}

/**
 * What a connected worker says about its computer is `guest` from now on. It is stored only when the worker is paused or goes on, which is
 * shown while it is away as well: the rest changes often.
 */
function hearsOfGuest(id: string, c: Connection, guest: GuestState): void {
  if (guest.paused !== c.hello.guest?.paused) note(id, { hello: { ...c.hello, guest } });
  guestIsNow(c, guest);
}
function guestIsNow(c: Connection, guest: GuestState): void {
  if (isDeepStrictEqual(guest, c.hello.guest)) return;
  c.hello = { ...c.hello, guest };
  tellWatchers();
}

/**
 * What a worker's hello says about it, in the shape in which the pages and this server read it, whatever the worker has sent: the fields that are
 * known, each as text or a yes. Empty: it hasn't said that as text.
 */
const helloOf = (m: Hello): Hello => ({
  type: 'hello', version: str(m.version) ?? '', host: str(m.host) ?? '', platform: str(m.platform) ?? '', arch: str(m.arch) ?? '',
  ffmpegVersion: str(m.ffmpegVersion), serverUrl: m.serverUrl, detecting: m.detecting === true, startId: str(m.startId) ?? undefined, cardTests: m.cardTests === true,
  guest: guestOf(m.guest), oneAddress: m.oneAddress === true || undefined, selfUpdate: m.selfUpdate === true || undefined,
});

/**
 * Tell each run of a worker what has become of it. By a copy: a film whose run ends can start its next one at once, on the same
 * worker. What goes wrong when it does is that film's own affair: all the others hear of it as well.
 */
function tellRunsOf(id: string, tell: (run: RemoteProcess) => void): void {
  for (const run of [...remoteJobs.values()]) {
    if (run.workerId !== id) continue;
    try {
      tell(run);
    } catch (e) {
      log.warn(`The line to worker ${workerName(id)} has changed, and conversion ${run.job} could not go on: ${(e as Error).message}`);
    }
  }
}

const REASONS: Goodbye['why'][] = ['sleep', 'shutdown', 'update', 'stop'];

/**
 * A worker's line is gone, or is about to be, after its `goodbye`: the films of one that keeps its runs are away, everything else has ended
 * for us.
 */
function lineGone(id: string, goodbye?: Goodbye): void {
  note(id, { gone: { why: REASONS.find((r) => r === goodbye?.why) ?? null, at: new Date().toISOString() } });
  endCardQuestions(id);
  endTickets(id);
  updateLineEnds(id);
  lineIsGone(id);
  tellRunsOf(id, (run) => (run.outlivesLine ? run.goesAway(goodbye ? 'goodbye' : 'line') : run.finish(1, null, DISCONNECTED, true)));
  tellWatchers();
}

/**
 * Whether another start of this computer's program has its line, and hasn't said goodbye: two computers can have the same key when one is a copy of the other.
 * Asked before `attach`, which closes the present line.
 */
export function isTaken(id: string, startId: string): boolean {
  const c = connections.get(id);
  return !!c && !c.leaving && c.hello.startId !== startId;
}

/**
 * A worker said hello on its socket: it can take jobs now. Replaces an older connection of the same worker, which may not have
 * closed here yet (its close is ignored then, see detach). Says welcome, and what becomes of the runs that the worker still has:
 * that must be the first word on the new line, so the runs hear of it only after that. Answers whether it keeps its runs.
 * @param address where the line comes from.
 * @param here the address of this server that it has reached, if that is known.
 * @param silentProxy it comes through a proxy that hasn't said for whom: `address` is the proxy's.
 */
export function attach(id: string, said: Hello, send: Connection['send'], close: Connection['close'], address: string, here?: string, silentProxy = false): boolean {
  const named = namedRuns(said.runs);
  const hello = helloOf(said);
  // (Asked before this hello takes the place of its last one. An older worker doesn't say.)
  const started = !!hello.startId && hello.startId !== records().find((r) => r.id === id)?.hello?.startId;
  const old = connections.get(id);
  if (old && !old.leaving) noteLoss(id);
  old?.close();
  endCardQuestions(id);
  endTickets(id);
  updateLineEnds(id);
  connections.set(id, { send, close, hello, detecting: !!hello.detecting, keepsRuns: !!named, leaving: false });
  lineAddresses.set(id, { address: plainAddress(address), silentProxy });
  lineIsNew(id, here);
  note(id, { hello, lastSeenAt: new Date().toISOString(), gone: undefined });
  log.info(`Worker ${workerName(id)} connected from ${hello.host} (${hello.platform}/${hello.arch}, ffmpeg ${hello.ffmpegVersion ?? '?'})`);
  const answers = named?.map((jobId): RunAnswer => {
    const run = remoteJobs.get(jobId);
    return { jobId, do: run?.workerId !== id || !run.outlivesLine ? 'end' : run.toStandStill ? 'pause' : 'keep' };
  });
  send({ type: 'welcome', workerId: id, name: workerName(id), partReports: true, ...(answers ? { runs: answers } : {}) });
  const kept = new Set(answers?.filter((a) => a.do !== 'end').map((a) => a.jobId));
  tellRunsOf(id, (run) => {
    if (kept.has(run.jobId)) return run.comesBack();
    run.lostThere = !run.away;
    if (named) run.forgotten();
    // One of an older worker ended when that lost its last line.
    else run.finish(1, null, DISCONNECTED, true);
  });
  if (started) startedOn(id);
  tellWatchers();
  return !!named;
}

/**
 * Where a line comes from as this server sees it now: that changes with the list of trusted proxies, for its worker's requests at once.
 * (An old line of the worker can still be open. Where it is now, the present one says.)
 */
export function lineComesFrom(id: string, send: Connection['send'], address: string): void {
  if (connections.get(id)?.send === send) lineAddresses.set(id, { ...lineAddresses.get(id)!, address: plainAddress(address) });
}

/** The socket closed. */
export function detach(id: string, send: Connection['send']): void {
  const c = connections.get(id);
  if (!c || c.send !== send) return;
  connections.delete(id);
  note(id, { lastSeenAt: new Date().toISOString() });
  // (After a goodbye they know.)
  if (!c.leaving) {
    noteLoss(id);
    lineGone(id);
  }
  log.info(`Worker ${workerName(id)} disconnected`);
}

/**
 * A message from a connected worker. `line`: the `send` of the connection it came on, the present one if it isn't given. One that
 * has been replaced can still bring something: about a run that is as true as ever, but for what it waits for, which it says again on the
 * new one; about the worker itself it no longer is.
 */
export function onWorkerMessage(id: string, m: WorkerToServer, line?: Connection['send']): void {
  const present = connections.get(id);
  const c = !line || present?.send === line ? present : undefined;
  if (m.type === 'detecting' && c) c.detecting = m.running;
  if (m.type === 'card.tested' && c) cardAnswer(id, m);
  if (m.type === 'guest' && c) {
    const guest = guestOf(m.guest);
    if (guest) hearsOfGuest(id, c, guest);
  }
  /** (A worker by command has its key for a report.) */
  const approved = () => approvedComputers().some((r) => r.id === id);
  if (m.type === 'ticket' && c && !c.leaving && (m.for === 'network' || (m.for === 'report' && approved()))) c.send({ type: 'ticket', for: m.for, ticket: giveTicket(id, m.for) });
  if (m.type === 'leaves' && c && approved()) leavesForGood(id);
  if (m.type === 'line.tested' && c) lineTested(id, m);
  if (m.type === 'update.state' && c) updateState(id, m.state, m.message);
  if (m.type === 'goodbye' && c && !c.leaving) {
    c.leaving = true;
    log.info(`Worker ${workerName(id)} says goodbye`);
    lineGone(id, m);
  }
  if (m.type === 'job.stderr' || m.type === 'job.exit' || m.type === 'job.error' || m.type === 'job.started' || m.type === 'job.alive') {
    const j = remoteJobs.get(m.jobId);
    if (!j || j.workerId !== id) return;
    // (What is only said again after a break was heard before, or tells of that time: a converter that hangs mustn't live on by it.)
    if ((m.type === 'job.stderr' || m.type === 'job.alive') && !m.again) j.heard();
    if (m.type === 'job.stderr') j.stderr.emit('data', Buffer.from(String(m.data).slice(0, 8000)));
    if (m.type === 'job.alive' && c && !c.leaving) {
      j.waitsFor = m.waitsFor === 'network' || m.waitsFor === 'converter' ? m.waitsFor : null;
      if (j.waitsFor === 'network') waitsForLine(id);
    }
    if (m.type === 'job.exit') j.ended(m.code, m.signal);
    if (m.type === 'job.error') {
      j.notRun = true;
      j.finish(1, null, m.message);
    }
  }
}

const HW = ['none', 'vaapi', 'nvenc', 'qsv', 'videotoolbox', 'v4l2m2m', 'amf', 'rkmpp'];
const TONEMAP_PATHS = ['software', 'libplacebo', 'vaapi', 'opencl', 'qsv', 'cuda'];
const strs = (v: unknown, max = 500): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 200)).slice(0, max) : []);
/** So much of each text that a worker says is kept. */
export const LONGEST_TEXT = 300;
const str = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, LONGEST_TEXT) : null);
const test = (v: unknown) => {
  const t = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { works: t.works === true, error: str(t.error), fps: typeof t.fps === 'number' && Number.isFinite(t.fps) ? t.fps : null, ...(t.skipped === true ? { skipped: true } : {}) };
};
const optTest = (v: unknown) => (v && typeof v === 'object' ? test(v) : null);
const within = (v: unknown, least: number, most: number): v is number => typeof v === 'number' && v >= least && v <= most;
/** How fast it converted a test film. null: it couldn't be measured, or it says something that can't be true. */
const speedFigure = (v: unknown): SpeedFigure | null => {
  const f = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const at = str(f.at);
  return at && within(f.times, 0.01, 1000) && within(f.others, 0, 1) ? { times: f.times, at, others: f.others, ...(f.cutShort === true ? { cutShort: true } : {}) } : null;
};
/** undefined: it hasn't been measured. */
const speeds = (v: unknown): HwSpeed | undefined => {
  if (!v || typeof v !== 'object' || !('fullHd' in v)) return undefined;
  return { fullHd: speedFigure(v.fullHd), ...('hdr4k' in v ? { hdr4k: speedFigure(v.hdr4k) } : {}) };
};

/**
 * A worker's Detect hardware report in the shape the selection code reads, whatever the worker sent (an older version,
 * a bug, tampering): every method gets all encode/decode/tone-mapping fields, unknown accelerators are dropped, and a
 * missing or malformed test counts as "did not work", or in a method that isn't tested to its end as not tested. null when it
 * isn't a report at all.
 */
export function normaliseReport(raw: unknown): HwDetectReport | null {
  const r = (raw && typeof raw === 'object' ? raw : null) as Record<string, any> | null;
  if (!r || !Array.isArray(r.methods) || !r.ffmpeg || typeof r.ffmpeg !== 'object') return null;
  /** By device key: which model each card is, as the report's list of devices says. (On Windows the key itself says it.) */
  const models = new Map((Array.isArray(r.devices) ? (r.devices as unknown[]) : []).slice(0, 64).flatMap((x): [string, string][] => {
    const d = objectOr(x) as Record<string, unknown>;
    const [pci, pciId] = [str(d.pci), str(d.pciId)];
    return pci && pciId ? [[`pci:${pci}`, pciId]] : [];
  }));
  const methods = (r.methods as unknown[]).slice(0, 64).flatMap((x) => {
    const m = (x && typeof x === 'object' ? x : null) as Record<string, any> | null;
    if (!m || !HW.includes(m.hwAccel)) return [];
    const enc = (m.encode && typeof m.encode === 'object' ? m.encode : {}) as Record<string, unknown>;
    const incomplete = m.incomplete === true;
    const encode = Object.fromEntries((['h264', 'hevc', 'av1'] as const).map((c) => {
      const e = (enc[c] && typeof enc[c] === 'object' ? enc[c] : incomplete ? { error: 'not tested', skipped: true } : {}) as Record<string, unknown>;
      return [c, { ...test(e), encoder: str(e.encoder), ...(e.lowPower === true ? { lowPower: true } : {}) }];
    })) as HwDetectReport['methods'][number]['encode'];
    const tm = (m.toneMapping && typeof m.toneMapping === 'object' ? m.toneMapping : {}) as Record<string, unknown>;
    const speed = speeds(m.speed);
    const pciId = models.get(str(m.deviceKey) ?? '') ?? str(m.pciId);
    const tried = (Array.isArray(tm.tried) ? tm.tried : []).flatMap((t: any) => (t && TONEMAP_PATHS.includes(t.path) ? [{ path: t.path, ...test(t) }] : []));
    return [{
      id: str(m.id) ?? m.hwAccel, hwAccel: m.hwAccel, label: str(m.label) ?? m.hwAccel, device: str(m.device),
      gpuIndex: Number.isInteger(m.gpuIndex) ? m.gpuIndex : null, deviceName: str(m.deviceName), deviceKey: str(m.deviceKey),
      ...(str(m.driverVersion) ? { driverVersion: str(m.driverVersion) } : {}), ...(pciId ? { pciId } : {}),
      ...(m.qsvApi === 'dxva2' || m.qsvApi === 'd3d11' ? { qsvApi: m.qsvApi } : {}),
      available: m.available === true, works: m.works === true && encode.h264.works, error: str(m.error), encode,
      decode: optTest(m.decode), tenBit: optTest(m.tenBit), overlay: optTest(m.overlay),
      toneMapping: { path: TONEMAP_PATHS.includes(tm.path as string) ? (tm.path as HwDetectReport['methods'][number]['toneMapping']['path']) : null, tried },
      fps: typeof m.fps === 'number' ? m.fps : null, ...(speed ? { speed } : {}), ...(Number.isInteger(m.cores) && within(m.cores, 1, 1024) ? { cores: m.cores } : {}),
      recommended: m.recommended === true, notes: strs(m.notes, 20),
      ...(incomplete ? { incomplete } : {}), ...(m.failedOverRemote === true ? { failedOverRemote: true } : {}),
    }];
  });
  const f = r.ffmpeg as Record<string, unknown>;
  const feats = (f.features && typeof f.features === 'object' ? f.features : {}) as Record<string, unknown>;
  const rec = (r.recommendation && typeof r.recommendation === 'object' ? r.recommendation : {}) as Record<string, unknown>;
  return {
    ranAt: str(r.ranAt) ?? new Date().toISOString(), durationMs: typeof r.durationMs === 'number' ? r.durationMs : 0,
    platform: str(r.platform) ?? 'unknown', arch: str(r.arch) ?? 'unknown',
    ffmpeg: Object.assign({ path: str(f.path) ?? 'ffmpeg', version: str(f.version), hwaccels: strs(f.hwaccels), encoders: strs(f.encoders), filters: strs(f.filters) },
      { features: { openclBt2390: feats.openclBt2390 === true, subtitlesAlpha: feats.subtitlesAlpha === true } }),
    devices: [], ...(r.runsIn === 'background' || r.runsIn === 'desktop' ? { runsIn: r.runsIn } : {}), methods,
    recommendation: { id: str(rec.id) ?? 'none', hwAccel: HW.includes(rec.hwAccel as string) ? (rec.hwAccel as HwDetectReport['recommendation']['hwAccel']) : 'none', device: str(rec.device), gpuIndex: Number.isInteger(rec.gpuIndex) ? (rec.gpuIndex as number) : null, reason: str(rec.reason) ?? '' },
    ...(r.incomplete === true ? { incomplete: true } : {}), ...(r.part === true ? { part: true } : {}),
  };
}

/**
 * By device: what a report says it can do, but not where it is, which number it has, how fast it is or whether another one is better.
 * Its driver and its model, where one isn't known, are those of the `other` report: to learn them is no new result.
 */
function resultsByDevice(r: HwDetectReport, other: HwDetectReport): Map<string, object[]> {
  const there = new Map(other.methods.map((m) => [methodDeviceKey(m, other.platform), m]));
  const out = new Map<string, object[]>();
  for (const m of r.methods.filter((x) => x.available)) {
    const { id: _id, device: _device, gpuIndex: _gpuIndex, deviceKey: _deviceKey, recommended: _recommended, speed: _speed, cores: _cores, pciId, driverVersion, ...result }: HwMethodResult = m;
    const key = methodDeviceKey(m, r.platform);
    out.set(key, [...(out.get(key) ?? []), { ...result, driver: driverVersion ?? there.get(key)?.driverVersion, model: pciId ?? there.get(key)?.pciId }]);
  }
  return out;
}

/** A worker's report (normaliseReport). A device that it hasn't tried yet keeps the result it has here. */
export function saveReport(id: string, sent: HwDetectReport): void {
  const before = workerReport(id);
  const report = { ...sent, methods: sent.methods.map((m) => untilTested(m, before?.methods)) };
  update(id, { report });
  // (As it was sent: what is only kept from before is no new test.)
  reportArrived(id, sent);
  // Another card or driver may be in there: what films have found out about it says nothing any more. (A worker sends the
  // report it has whenever it connects, and several in the course of one test: those tell of some of its devices only.)
  if (!before || before.ranAt !== report.ranAt || !isDeepStrictEqual(before.ffmpeg, report.ffmpeg)) {
    if (speedMemory.clear(`worker:${id}:`)) log.debug(`What films have shown about speed on worker ${workerName(id)} is forgotten: it has sent a new report`);
  } else {
    const [old, now] = [resultsByDevice(before, report), resultsByDevice(report, before)];
    for (const key of new Set([...old.keys(), ...now.keys()])) {
      if (isDeepStrictEqual(old.get(key), now.get(key))) continue;
      if (speedMemory.clear(`worker:${id}:${key}|`)) log.debug(`What films have shown about speed on worker ${workerName(id)} (${key}) is forgotten: it has a new test result`);
    }
  }
  const c = connections.get(id);
  // (From the middle of a test: it goes on. The worker says when it is over.)
  if (c && !report.incomplete) c.detecting = false;
}

/** Ask a connected worker to run Detect hardware; false when it is offline. */
export function requestDetection(id: string): boolean {
  const c = readyConnection(id);
  if (!c) return false;
  c.detecting = true;
  c.send({ type: 'detect' });
  return true;
}

/** How long a worker has for its answer about one card. (It can be in the middle of a hardware test, which comes first.) */
export const cardTestTiming = { answerMs: 60_000 };
/** The cards that workers have been asked about and haven't answered for yet. */
const cardQuestions = new Set<{ workerId: string; hwAccel: HwAccel; deviceKey: string; end: (result: CardTest) => void }>();

/**
 * Have a worker test one card, by the names that its report has for it. An older worker can only test everything, and so can a newer one
 * when its report has no key for the card. (That is no "detecting" here, as when somebody has asked for it: the worker says so itself.)
 */
export function requestCardTest(id: string, { hwAccel, deviceKey }: Pick<CardRecord, 'hwAccel' | 'deviceKey'>): Promise<CardTest> {
  const c = readyConnection(id);
  if (!c) return Promise.resolve('unreachable');
  if (c.hello.cardTests !== true || deviceKey === null) {
    c.send({ type: 'detect' });
    return Promise.resolve('byReport');
  }
  return new Promise((resolve) => {
    const end = (result: CardTest) => {
      clearTimeout(timer);
      cardQuestions.delete(asked);
      resolve(result);
    };
    const asked = { workerId: id, hwAccel, deviceKey, end };
    const timer = setTimeout(end, cardTestTiming.answerMs, 'busy').unref();
    cardQuestions.add(asked);
    c.send({ type: 'detect', card: { hwAccel, deviceKey } });
  });
}
cardTester.there = requestCardTest;

/** Nothing more comes on the line on which a worker was asked. */
function endCardQuestions(id: string): void {
  for (const asked of cardQuestions) if (asked.workerId === id) asked.end('unreachable');
}

/** A worker says what has come of the test of a card. Only what it was asked about counts, and only an answer that we know. */
function cardAnswer(id: string, { card, result, error }: Extract<WorkerToServer, { type: 'card.tested' }>): void {
  if (result !== 'works' && result !== 'fails' && result !== 'busy') return;
  for (const asked of cardQuestions) {
    if (asked.workerId !== id || asked.hwAccel !== card?.hwAccel || asked.deviceKey !== card.deviceKey) continue;
    asked.end(result === 'busy' ? 'busy' : { works: result === 'works', error: result === 'works' ? null : str(error) });
  }
}

/* -------------------------------- jobs -------------------------------- */

/**
 * The last uploads of a film's run can arrive after the word that it is over, and take their time on a slow link. So this is
 * how long nothing new of them may come, not how long they may take in all: then the end of the run no longer waits, its
 * address takes nothing more, and an upload that stands still is broken off. While the run is at work such an upload only
 * counts as lost. (Tests shorten it.)
 *
 * A run's header is lost when it isn't here this long after the first part, on a worker (RemoteProcess.headerLost) as well as on
 * this server (transcoder.ts lookForHeaders).
 */
export const uploadGrace = { ms: 5000 };

/**
 * What a film's job says about the uploads of one of its runs. Its parts stay where they are for the whole film, so a late
 * one still has its place. Other jobs have none of this: there a new run writes the same names again.
 */
export interface FilmUploads {
  /** Everything the run made is here. */
  complete(): boolean;
  /** Part `n` is there, whoever made it. */
  has(n: number): boolean;
  /** The run has ended: why its part `n` doesn't fit into the film any more; null: it does. `list`: the run's own list. */
  tooLate(n: number, list: string): string | null;
  /** The name under which a file of this run is kept: every run sends its header as init.mp4, and all of them are needed. */
  nameFor(file: string): string;
  /** Part `n` of this run has got its name. */
  arrived(n: number): void;
}

/** The number of the part that a file is, null for the list and the header (init.mp4). */
const partIn = (file: string): number | null => {
  const part = /^seg(\d+)\./.exec(file);
  return part && Number(part[1]);
};

/** An upload that is coming in or being written (routes/workers.ts). */
export interface Upload {
  readonly file: string;
  readonly body: Readable;
  /** What has come of it. */
  readonly chunks: Buffer[];
  /** When the last piece came. */
  heardAt: number;
  /** Why it is thrown away; null: it isn't, as far as is known (RemoteProcess.unwanted). */
  unwanted: string | null;
}

/** The worker-side ffmpeg as TranscodeJob sees it: the parts of ChildProcess the job uses. */
export class RemoteProcess extends EventEmitter {
  readonly stderr = new EventEmitter();
  exited = false;
  /**
   * Its worker is gone for now, and the run goes on there: the line broke, or it has said goodbye. Emits 'line' when that changes.
   * null: the worker is there, or the run is over (which 'exit' says, and nothing else).
   */
  away: 'line' | 'goodbye' | null = null;
  /** The run ended because its worker is gone, can't be reached or no longer has it: nobody's failure. */
  lost = false;
  /**
   * That one was there all the time, as far as this server knows: a new line has taken the place of the one that the run was on, and
   * whoever is at its other end doesn't have it (attach).
   */
  lostThere = false;
  /**
   * The worker has said `job.error`: it refused the command, or couldn't start the converter, which has never been at work then; or its relay
   * has ended the run (worker/relay.ts `over`), which can have been at work for a long time. In no case has the converter failed.
   */
  notRun = false;
  /** What the run waits for, as its worker last said on its present line. null: it doesn't say, or can't tell, or hasn't said since it was gone. */
  waitsFor: 'network' | 'converter' | null = null;
  /** Its film wants it to stand still (kill). The worker may not have heard that yet: it does when it is back. */
  toStandStill = false;
  /** By performance.now(): since when it has been away; and for how long in all before that. */
  private awaySince = 0;
  private awayMs = 0;
  /**
   * When something new of this run last arrived from the worker: a piece of a part (routes/workers.ts), a word of ffmpeg's or a sign of
   * life, but nothing that it only says again (protocol.ts). By the run's own clock, like all its times (now).
   */
  heardAt = performance.now();
  /** Something of this run could not be written: the segment disk is full. */
  noRoom = false;
  /** This server could not read the film for it, or not to the end (routes/workers.ts). */
  sourceLost = false;
  /** The converter's own list of this run's parts, as last uploaded (routes/workers.ts). */
  list = '';
  /** An upload of this run has begun. */
  private atWork = false;
  /** When its first part had arrived. */
  private firstPartAt: number | null = null;
  /** Nothing of it is taken any more (release). */
  private released = false;
  /** Uploads of this run that are still coming in or being written. */
  private readonly uploads = new Set<Upload>();
  /** The film on its way to the converter there, once for each of its requests. */
  private readonly sending = new Set<Readable>();
  /** Something was asked for it from another address than its worker's (onlyForItsWorker): that is said once. */
  private refusalSaid = false;
  /** How its ffmpeg ended, as the worker says. */
  private last: { code: number | null; signal: string | null } | null = null;
  /** Looks after the uploads once its ffmpeg has ended. */
  private watch: ReturnType<typeof setInterval> | undefined;
  /**
   * @param jobId the run id sent to the worker (job id plus a run number).
   * @param outlivesLine it is a film's, on a worker that keeps its runs while its line is gone. That one also reads the film on from
   *   where an answer broke off.
   */
  constructor(readonly jobId: string, readonly workerId: string, private readonly token: string | null, readonly job: string = jobId, readonly film?: FilmUploads, readonly outlivesLine = false) {
    super();
  }

  /**
   * The run's own clock, for all that is waited for only so long. It stands still while the worker is away: what can't arrive then
   * isn't lost. (Not the clock on the wall, which can be set.)
   */
  private get now(): number {
    return (this.away ? this.awaySince : performance.now()) - this.awayMs;
  }

  /** Its worker is gone for now. */
  goesAway(why: 'line' | 'goodbye'): void {
    if (this.exited || this.away) return;
    this.awaySince = performance.now();
    this.away = why;
    this.waitsFor = null;
    log.debug(`Conversion ${this.job}: its worker is away (${why === 'line' ? 'the line is gone' : 'it said goodbye'})`);
    this.emit('line');
  }

  /** Its worker is back, and still has it. */
  comesBack(): void {
    // (Also when nobody here had noticed that it was gone, and what came on the old line meanwhile.)
    this.waitsFor = null;
    if (!this.away) return;
    this.clockGoesOn();
    log.debug(`Conversion ${this.job}: its worker is back after ${((performance.now() - this.awaySince) / 1000).toFixed(1)} s`);
    this.emit('line');
  }

  private clockGoesOn() {
    if (!this.away) return;
    this.awayMs += performance.now() - this.awaySince;
    this.away = null;
  }

  /** Its worker is back and no longer has it: it is over. All went well when everything is here, but for what is still coming in. */
  forgotten(): void {
    if (!this.film?.complete()) return this.finish(1, null, DISCONNECTED, true);
    this.comesBack();
    this.ended(0, null);
  }

  /** Why an upload is thrown away instead of written; null: it is written. A reason stays, and what has come so far is let go. */
  unwanted(upload: Upload): string | null {
    upload.unwanted ??= this.whyNot(upload.file);
    if (upload.unwanted) upload.chunks.length = 0;
    return upload.unwanted;
  }

  private whyNot(file: string): string | null {
    if (!this.film) return null;
    const n = partIn(file);
    if (n === null) {
      // The header has a name of its own for each run, and a late part needs it. The list has the same one in every run.
      if (file === 'init.mp4') return this.released ? 'nothing of its run is taken any more' : null;
      return this.exited ? 'its run has ended' : null;
    }
    if (this.film.has(n)) return 'it is there already';
    return this.exited ? this.film.tooLate(n, this.list) : null;
  }

  /** Keep an eye on an upload until it is written, or has failed. `store` does that, and says when a piece of it has come (heard). */
  async receive(file: string, body: Readable, store: (upload: Upload) => Promise<void>): Promise<void> {
    const upload: Upload = { file, body, chunks: [], heardAt: 0, unwanted: null };
    this.heard(upload);
    this.atWork = true;
    this.uploads.add(upload);
    try {
      await store(upload);
    } catch (e) {
      if (noRoom(e)) this.noRoom = true;
      throw e;
    } finally {
      this.uploads.delete(upload);
      this.finishIfOver();
    }
  }

  /** Something of the run has arrived: a piece of this upload, or a word about it. */
  heard(upload?: Upload): void {
    this.heardAt = this.now;
    if (upload) upload.heardAt = this.heardAt;
  }

  /** An upload has got its name in the job's folder. */
  arrived(upload: Upload): void {
    const n = partIn(upload.file);
    if (n === null) return;
    this.firstPartAt ??= this.now;
    this.film?.arrived(n);
  }

  /** The files that are on their way: their uploads have begun and are getting on. One that stands still counts as lost. */
  private get underWay(): string[] {
    const since = this.now - uploadGrace.ms;
    return [...this.uploads].filter((u) => u.heardAt > since).map((u) => u.file);
  }

  /** The parts among them. */
  get arriving(): number[] {
    return this.underWay.map(partIn).filter((n) => n !== null);
  }

  /**
   * Asked when this run's header (init.mp4) isn't here: whether it will still come. The converter sends it before the first
   * part, so it is lost when it hasn't even begun to arrive for some time after that, or when nothing more is taken.
   */
  get headerLost(): boolean {
    if (this.released) return true;
    return this.firstPartAt !== null && this.now - this.firstPartAt >= uploadGrace.ms && !this.underWay.includes('init.mp4');
  }

  /**
   * The worker says that its ffmpeg has ended. That word can overtake the last uploads (ffmpeg doesn't wait for their
   * answers), so a film's run is over when none is coming in any more and, if it went well, everything is here or can't be
   * written; or else when they must have been lost (lookAfter).
   */
  ended(code: number | null, signal: string | null): void {
    this.heard();
    this.last = { code, signal };
    this.watch ??= setInterval(this.lookAfter, uploadGrace.ms / 10).unref();
    this.finishIfOver();
  }

  private finishIfOver() {
    const { film, last } = this;
    if (last && (!film || (!this.uploads.size && (last.code !== 0 || this.noRoom || film.complete())))) this.finish(last.code, last.signal);
  }

  /** Its ffmpeg has ended: what brings nothing new any more must not hold up the run's end, nor take up memory (uploadGrace). */
  private readonly lookAfter = () => {
    const since = this.now - uploadGrace.ms;
    for (const u of this.uploads) {
      if (this.exited) this.unwanted(u);
      if (u.heardAt <= since) this.breakOff(u, 'it stands still');
    }
    if (this.heardAt > since) return;
    if (this.last) this.finish(this.last.code, this.last.signal);
    this.release('nothing new has come');
  };

  private breakOff(upload: Upload, why: string) {
    // (One that has come to its end is only still being written.)
    if (upload.body.destroyed) return;
    log.debug(`${upload.file} of run ${this.jobId} broken off: ${why}`);
    upload.body.destroy(new Error(why));
  }

  /** A request for it from `address` was refused, for its worker's line comes from `line`. When that lasts nothing else shows why its film stands still. */
  refused(address: string, line: string): void {
    if (this.refusalSaid) return;
    this.refusalSaid = true;
    log.warn(`Worker ${workerName(this.workerId)} is connected from ${line}, and a request for its conversion ${this.job} came from ${address}: refused until both are the same address (said once for each run)`);
  }

  /** The film is being sent to the converter there: that breaks off when nothing is left of the run (release). */
  sends(film: Readable): void {
    this.sending.add(film);
    film.once('close', () => this.sending.delete(film));
  }

  /** Nothing is left of this run, which is over: its address goes, and what is being received or sent breaks off. */
  release(why: string): void {
    this.released = true;
    clearInterval(this.watch);
    if (this.token) jobTokens.delete(this.token);
    for (const u of this.uploads) this.breakOff(u, why);
    // (Without an error, which would say that the film can't be read.)
    for (const film of this.sending) film.destroy();
  }

  /**
   * Relay a signal to the worker. SIGKILL also ends the job here at once (the worker may be gone). One that is away hears at its
   * return what is wanted by then (attach).
   */
  kill(signal: NodeJS.Signals | number = 'SIGTERM'): boolean {
    if (this.exited) return false;
    const sig = signal === 'SIGSTOP' || signal === 'SIGCONT' || signal === 'SIGKILL' ? signal : 'SIGTERM';
    if (sig === 'SIGSTOP' || sig === 'SIGCONT') this.toStandStill = sig === 'SIGSTOP';
    readyConnection(this.workerId)?.send({ type: 'job.signal', jobId: this.jobId, signal: sig, atWork: this.atWork });
    if (sig === 'SIGCONT') lineIsNeeded(this.workerId);
    if (sig === 'SIGKILL' || sig === 'SIGTERM') this.finish(null, sig);
    return true;
  }

  /** The job is over (its worker has ended it, or disconnected, or we killed it). */
  finish(code: number | null, signal: string | null, error?: string, lost = false): void {
    if (this.exited) return;
    this.exited = true;
    this.lost = lost;
    if (lost) log.debug(`Conversion ${this.job}: its run is lost (${error})`);
    // From now on what is still coming in has its time as ever, wherever the worker is.
    this.clockGoesOn();
    this.heard();
    if (error) this.stderr.emit('data', Buffer.from(`${error}\n`));
    remoteJobs.delete(this.jobId);
    if (currentRun.get(this.job) === this) currentRun.delete(this.job);
    // Only a film still takes something that begins to arrive now.
    if (!this.film && !this.uploads.size) this.release('its run has ended');
    else {
      this.watch ??= setInterval(this.lookAfter, uploadGrace.ms / 10).unref();
      // At once as well, for what nobody wants any more; but the job may be in the middle of ending this run.
      setImmediate(this.lookAfter);
    }
    this.emit('exit', code, signal);
  }
}

/**
 * A run is only for the address of its worker (fromItsLine). Any other one hears "later" and not that there is no such run: it can be the
 * worker itself, whose relay can't use that address for a moment (worker/relay.ts) or whose new line isn't here yet. This is thrown and not
 * answered, so that nobody takes it for a film that can't be read.
 */
function onlyForItsWorker<T extends { workerId: string; run: RemoteProcess }>(job: T, address: string, through?: string): T {
  if (fromItsLine(job.workerId, address, through)) return job;
  job.run.refused(plainAddress(address), lineAddresses.get(job.workerId)!.address);
  throw new HttpError(503, 'Not now: this address isn\'t the one that the worker is connected from', 'not_now');
}
/** What a job token gives access to while its run is at work (routes/workers.ts). `address`, `through`: where the request comes from (fromItsLine). */
export function jobAccess(token: string, address: string, through?: string) {
  const job = jobTokens.get(token);
  return job && !job.run.exited ? onlyForItsWorker(job, address, through) : null;
}
/** The same for uploads, which are also taken from a film's run that has ended a moment ago (RemoteProcess.unwanted). */
export function uploadAccess(token: string, address: string, through?: string) {
  const job = jobTokens.get(token);
  return job && (!job.run.exited || job.run.film) ? onlyForItsWorker(job, address, through) : null;
}
/** A job was stopped: nothing is left of its runs, the last one or those before it. */
export function releaseRuns(jobId: string): void {
  for (const job of jobTokens.values()) if (job.jobId === jobId) job.run.release('its job was stopped');
  forgetSource(jobId);
}

/**
 * Run a job's ffmpeg command on a worker. A worker that takes no jobs now (workerOnline) gives a process that fails at once, so the
 * job moves to its next transcoding entry.
 */
export function startRemoteJob(workerId: string, jobId: string, args: string[], o: { input: string; outDir: string; film?: FilmUploads }): RemoteProcess {
  currentRun.get(jobId)?.kill('SIGKILL');
  const runId = `${jobId}.${++runSeq}`;
  const c = readyConnection(workerId);
  if (!c) {
    const p = new RemoteProcess(runId, workerId, null, jobId);
    setImmediate(() => p.finish(1, null, `${workerName(workerId)} is offline`, true));
    return p;
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const p = new RemoteProcess(runId, workerId, token, jobId, o.film, !!o.film && c.keepsRuns);
  jobTokens.set(token, { jobId, workerId, input: o.input, outDir: o.outDir, run: p });
  remoteJobs.set(runId, p);
  currentRun.set(jobId, p);
  c.send({ type: 'job.start', jobId: runId, args: rewriteArgsForWorker(args, { input: o.input, outDir: o.outDir, base: c.hello.serverUrl, token }) });
  lineIsNeeded(workerId);
  return p;
}
