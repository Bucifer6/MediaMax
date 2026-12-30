/**
 * How fast the line to each computer that helps is, and this server's own.
 *
 * A helper's line is tested when it is new, and again when its figure keeps films away; at most once a day, and while nobody needs it: for `ms` it gets
 * random bytes from this server, and then sends some (routes/workers.ts, worker/main.ts testLine). They are counted where they arrive: what the sender has
 * got rid of can still stand in front of the line. After that films correct the figure: while one of them waits for the network, its line carries as much
 * as it can.
 *
 * This server's own line is as fast as the network card says that has the address at which a helper has reached it.
 *
 * registry.ts, which knows the workers and their lines, needs this file as well, and helpers.ts needs that. So nothing of them is called while the modules load.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { HttpError, unauthorized } from '../../util/errors.js';
import { logger } from '../../util/log.js';
import { median, withinLast } from '../../util/misc.js';
import { plainAddress } from '../../util/net.js';
import { askTool } from '../../util/tool.js';
import { testReading, type FileReading } from '../readTest.js';
import { anyoneRunsShort } from '../room.js';
import { speaksAgainst, useOf } from './helpers.js';
import type { WorkerToServer } from './protocol.js';
import { requestLineTest, runsAt, storeLine, storedLine, workerGuest, workerName, type RemoteProcess } from './registry.js';
import { takeTicket } from './tickets.js';

const log = logger('workers');

/**
 * ms, maxBytes, maxBackBytes: how long a test takes each way, and how much this server sends at most, and the worker. (That goes as one request, and many
 * proxies take no more than 64 MB from one, as those do that Vibe has settings for. On a line on which it is over sooner it is long enough all the same.)
 * afterMs: how long after the hello it begins. lookMs: when that can't be, how often it is looked whether it can by now. answerMs: how long a worker has for
 * its answer. onceMs: no other test before that has gone by.
 * sampleMs: while a film waits for the network it is counted so often what the line has carried, and `samples` of them count, the last ones. cardMs: how
 * long the answer of a network card counts. (Tests change them.)
 */
export const lineTiming = { ms: 3000, maxBytes: 268_435_456, maxBackBytes: 50_331_648, afterMs: 20_000, lookMs: 60_000, answerMs: 30_000, onceMs: 86_400_000, sampleMs: 5000, samples: 10, cardMs: 3_600_000 };
/** So many samples make a figure. */
const LEAST_SAMPLES = 3;
/** One that films show is another one when it differs from the present one by more than this part of it: from sample to sample it swings by some per cent. */
const ANOTHER_FROM = 0.05;
/** The disk is tried so many bytes behind the place where the helper reads the film: what comes right after that can be in memory already. */
const READ_AHEAD = 32 * 1024 ** 2;

/** In Mbit/s. down, up: by the last test, there and back; null: not known. at: when that was; null: there was none. seen: what films have shown since. */
export interface HelperLine { down: number | null; up: number | null; at: string | null; seen?: number }

/** By worker id, of those that have been here since this server started. */
const lines = new Map<string, HelperLine>();

/** The slower of its two ways, or what films have shown. null: not known. */
export function lineMbps(line: HelperLine | undefined): number | null {
  const ways = [line?.down, line?.up].filter((mbps) => typeof mbps === 'number');
  return line?.seen ?? (ways.length ? Math.min(...ways) : null);
}
/** The same for a helper that is there. */
export const helperLineMbps = (workerId: string): number | null => lineMbps(lines.get(workerId));

function keep(id: string, line: HelperLine): void {
  lines.set(id, line);
  storeLine(id, line);
}

/**
 * Why a line (by its worker's id) or a network card (by its address) has no figure, as the log has said last. Both are asked again and again, and mostly it
 * stays the same.
 */
const reasons = new Map<string, string>();
function sayOnce(about: string, why: string): void {
  if (reasons.get(about) !== why) log.debug(why);
  reasons.set(about, why);
}

/** A figure that can be true. */
const figure = (mbps: unknown): number | null => (typeof mbps === 'number' && mbps > 0 && mbps <= 1e6 ? mbps : null);

/* ------------------------------ when it is tested ------------------------------ */

/** By worker id: the next look whether its line can be tested. */
const looks = new Map<string, NodeJS.Timeout>();
/** By worker id: when it was last asked to test its line. (An older worker never answers.) */
const askedAt = new Map<string, number>();
/** The helper that has been asked to test its line, and when its answer isn't waited for any more. One at a time: two would share this server's own line. */
let asked: { id: string; until: NodeJS.Timeout } | null = null;

function lookIn(id: string, ms: number): void {
  clearTimeout(looks.get(id));
  looks.set(id, setTimeout(look, ms, id).unref());
}

/**
 * Whether a computer is left alone: it is to get no films anyway, or somebody there wants it for themselves, perhaps for a game over the internet. (Nobody has
 * chosen yet whether it is to help: its line is tested, for the page says how fast that is.)
 */
const leftAlone = (id: string): boolean => useOf(id) === 'never' || speaksAgainst(id) !== null || !!workerGuest(id)?.fullScreen;

function look(id: string): void {
  // (A run that stands still leaves the line alone. What else speaks against it only the worker knows.)
  if (asked || leftAlone(id) || runsAt(id).some((run) => !run.toStandStill) || anyoneRunsShort()) return lookIn(id, lineTiming.lookMs);
  looks.delete(id);
  // (An older worker doesn't know the question. It isn't asked again on this line, unless its figure keeps films away: then once a day.)
  asked = { id, until: setTimeout(() => (asked = null), lineTiming.answerMs).unref() };
  askedAt.set(id, Date.now());
  requestLineTest(id);
}

/** Nobody looks any more whether this line can be tested, nor waits for an answer from there, and nothing of a test is on its way any more. */
function endTest(id: string): void {
  clearTimeout(looks.get(id));
  looks.delete(id);
  if (serving?.id === id) breakOff(serving.answer);
  if (asked?.id !== id) return;
  clearTimeout(asked.until);
  asked = null;
}

/** A helper has a new line. `here`: the address of this server that it has reached. */
export function lineIsNew(id: string, here: string | undefined): void {
  lineIsGone(id);
  const line = storedLine(id);
  if (line) lines.set(id, line);
  if (here) {
    reached.set(id, plainAddress(here));
    cardMbps(plainAddress(here));
  }
  if (!withinLast(lineTiming.onceMs, line?.at)) lookIn(id, lineTiming.afterMs);
}

/** Its figure keeps films from this helper: it is tested again, unless it was, or has been asked, within the last `againMs`. */
export function lineKeepsOut(id: string, againMs: number): void {
  if (looks.has(id) || withinLast(againMs, lines.get(id)?.at) || withinLast(againMs, askedAt.get(id))) return;
  // (Not at once: somebody is just starting a film.)
  lookIn(id, lineTiming.lookMs);
}

/** Its line is gone, or another one has taken its place. */
export function lineIsGone(id: string): void {
  endTest(id);
  reached.delete(id);
  clearInterval(counting.get(id));
  counting.delete(id);
}

/**
 * A run begins on this helper, or goes on: a test of its line gives way at once. There is no figure then, and it is asked again later. (The worker ends its
 * half as well when it hears of the run. But what its system has taken for the test already would still go out, in front of what the run sends.)
 */
export function lineIsNeeded(id: string): void {
  if (asked?.id !== id) return;
  endTest(id);
  lookIn(id, lineTiming.lookMs);
}

/** The computer was removed. */
export function forgetLine(id: string): void {
  lineIsGone(id);
  for (const kept of [lines, traffic, samples, reasons, askedAt]) kept.delete(id);
}

/** What has come of the test. Two times null: it was broken off, or couldn't be just now. Then it is as if there had been none. */
export function lineTested(id: string, said: Extract<WorkerToServer, { type: 'line.tested' }>): void {
  if (asked?.id !== id) return;
  endTest(id);
  const [down, up] = [figure(said.down), figure(said.up)];
  if (down === null && up === null) {
    sayOnce(id, `The line to worker ${workerName(id)}: its test had no figure, so it is asked again later (that computer's debug log says why)`);
    return lookIn(id, lineTiming.lookMs);
  }
  reasons.delete(id);
  samples.delete(id);
  keep(id, { down, up, at: new Date().toISOString() });
  log.debug(`The line to worker ${workerName(id)}: ${down?.toFixed(1) ?? '?'} Mbit/s there, ${up?.toFixed(1) ?? '?'} back`);
}

/* --------------------------------- the test --------------------------------- */

let block: Buffer | undefined;
/** What is sent in a test, so many bytes: one block of random ones again and again, which nothing on the way can make smaller. */
export function testBytes(all: number): Readable {
  const bytes = (block ??= crypto.randomBytes(1024 ** 2));
  return Readable.from((function* () {
    for (let left = all; left > 0; left -= bytes.length) yield bytes.subarray(0, left);
  })());
}

/**
 * How fast this arrives, in Mbit/s: from the first piece on, for `ms` or until it is over. null: nothing has come in that time, or it broke off. What still
 * comes after that is thrown away.
 */
export function arrives(body: Readable): Promise<number | null> {
  return new Promise((resolve) => {
    let begun: number | null = null;
    let bytes = 0;
    const count = () => {
      clearTimeout(end);
      resolve(begun === null ? null : figure((bytes * 8) / (performance.now() - begun) / 1000));
    };
    let end = setTimeout(count, lineTiming.ms);
    body.on('data', (piece: Buffer) => {
      // (The first one was on its way before that.)
      if (begun !== null) return void (bytes += piece.length);
      begun = performance.now();
      clearTimeout(end);
      end = setTimeout(count, lineTiming.ms);
    });
    body.on('end', count);
    body.on('error', () => {});
    body.on('close', () => {
      clearTimeout(end);
      resolve(null);
    });
  });
}

/** The last request of a test: whose it is, and the answer to it. */
let serving: { id: string; answer: ServerResponse } | null = null;
/**
 * A request of a test is served from now on, until its answer is out. Throws when it has no good ticket, and while another one is served. It ends in any case
 * after a while, also when whoever has asked takes nothing or goes on sending.
 */
export function serveTest(ticket: unknown, address: string, answer: ServerResponse): void {
  const id = takeTicket(ticket, 'network', address, answer.req.socket.remoteAddress);
  if (id === null) throw unauthorized();
  if (serving && !serving.answer.closed) throw new HttpError(503, 'Not now: another line is being tested', 'not_now');
  serving = { id, answer };
  setTimeout(breakOff, 3 * lineTiming.ms, answer).unref();
}
/**
 * Ends the connection of this request, if it isn't over. By a reset, so that the systems at both ends throw away what they have taken for it: closed in the
 * usual way it would carry all that first, for seconds on a slow line.
 */
function breakOff({ req, writableFinished }: ServerResponse): void {
  // (When both are over the connection can have another request by now: a proxy's goes on.)
  if (!req.complete || !writableFinished) req.socket.resetAndDestroy();
}

/* ------------------------------ what films show ------------------------------ */

/** By worker id, what its line has carried for its runs, both ways: `bytes`, and what the films that are being sent have read so far. */
const traffic = new Map<string, { bytes: number; films: Set<fs.ReadStream> }>();
const trafficOf = (id: string) => {
  const its = traffic.get(id) ?? { bytes: 0, films: new Set() };
  traffic.set(id, its);
  return its;
};
const carried = (id: string) => {
  const { bytes, films } = trafficOf(id);
  return [...films].reduce((sum, film) => sum + film.bytesRead, bytes);
};

/** A film that a helper converts: how it was read last, and from which byte on; and whether this server's disk gives it fast enough. */
interface Source { file: string; read: fs.ReadStream; from: number; disk: 'unasked' | 'asked' | FileReading }
/** By job id. */
const sources = new Map<string, Source>();

/** A film goes out to its run there, from this byte on. */
export function filmGoesOut({ workerId, job }: RemoteProcess, file: string, read: fs.ReadStream, from: number): void {
  const source = sources.get(job);
  // (When too little was left of it to ask the disk, there may be more from here on.)
  if (source) Object.assign(source, { read, from, ...(source.disk === 'end' ? { disk: 'unasked' } : {}) });
  else sources.set(job, { file, read, from, disk: 'unasked' });
  const its = trafficOf(workerId);
  its.films.add(read);
  read.once('close', () => {
    its.films.delete(read);
    its.bytes += read.bytesRead;
  });
}
/** A piece of an upload has come from there. */
export const pieceComesIn = ({ workerId }: RemoteProcess, bytes: number): void => void (trafficOf(workerId).bytes += bytes);
/** Nothing is left of this job. */
export const forgetSource = (job: string): void => void sources.delete(job);

/** By worker id: the last figures of what its line has carried, each with the films that waited for the network then. */
const samples = new Map<string, { mbps: number; films: Source[] }[]>();
/** By worker id, while a run there waits for the network. */
const counting = new Map<string, NodeJS.Timeout>();

/** A run on this helper says that it waits for the network: as long as one does that isn't to stand still, its line shows how much it carries. */
export function waitsForLine(id: string): void {
  if (counting.has(id)) return;
  let last = { at: performance.now(), bytes: carried(id) };
  counting.set(id, setInterval(() => {
    const films = runsAt(id).filter((run) => run.waitsFor === 'network' && !run.toStandStill);
    if (!films.length) {
      clearInterval(counting.get(id));
      counting.delete(id);
      return;
    }
    const now = { at: performance.now(), bytes: carried(id) };
    hasCarried(id, ((now.bytes - last.bytes) * 8) / (now.at - last.at) / 1000, films.flatMap(({ job }) => sources.get(job) ?? []));
    last = now;
  }, lineTiming.sampleMs).unref());
}

/**
 * Whether this film can still show something of its line. Not when it waits for this server's disk, and not when nobody knows whether it does: at its very end
 * nothing is left that the disk could be asked for, and its file can be gone.
 */
const tells = ({ disk }: Source): boolean => disk === 'unasked' || disk === 'asked' || disk === 'fine';

function hasCarried(id: string, mbps: number, films: Source[]): void {
  const last = [...(samples.get(id) ?? []), { mbps, films }].slice(-lineTiming.samples);
  samples.set(id, last);
  // (Of several films that wait one is enough.)
  const good = last.filter((sample) => sample.films.some(tells));
  if (good.length < LEAST_SAMPLES) return;
  const seen = figure(Number(median(good.map((sample) => sample.mbps)).toPrecision(3)));
  const line = lines.get(id) ?? { down: null, up: null, at: null };
  const present = lineMbps(line);
  if (seen === null || (present !== null && Math.abs(seen - present) <= ANOTHER_FROM * present)) return;
  if (present === null || seen < present) {
    // For the helper a slow disk here looks just like a slow line. The next sample goes by the answer.
    const unsure = new Set(good.flatMap((sample) => sample.films).filter(({ disk }) => disk === 'unasked' || disk === 'asked'));
    for (const film of unsure) if (film.disk === 'unasked') askDisk(film, seen);
    if (unsure.size) return;
  }
  keep(id, { ...line, seen });
  log.debug(`The line to worker ${workerName(id)}: ${seen} Mbit/s, as its films show`);
}

/** Whether the disk gives this film clearly faster than the line has carried it. */
function askDisk(film: Source, mbps: number): void {
  film.disk = 'asked';
  void testReading(film.file, film.from + film.read.bytesRead + READ_AHEAD, (mbps * 1e6) / 8).then((is) => (film.disk = is));
}

/* --------------------------- this server's own line --------------------------- */

/** By worker id: the address of this server that its line has reached. */
const reached = new Map<string, string>();
/** By that address: the last speed that its network card has said (null: none yet), and when it was asked. */
const cards = new Map<string, { mbps: number | null; at: number }>();

/**
 * The last speed that it has said. When there is none, or it is too old, the card is asked for the next one. A question that fails, as on a busy computer,
 * changes nothing. (A card that has been taken out has another address or none, so nobody asks about it.)
 */
function cardMbps(address: string): number | null {
  const card = cards.get(address);
  if (card && performance.now() - card.at < lineTiming.cardMs) return card.mbps;
  const next = { mbps: card?.mbps ?? null, at: performance.now() };
  cards.set(address, next);
  void networkCards.speed(address).catch(() => null).then((mbps) => (next.mbps = mbps ?? next.mbps));
  return next.mbps;
}

/**
 * How fast this server's own line is, in Mbit/s, where this helper has reached it; for all helpers that are there the slowest of these, since their films
 * are counted together. null: not known.
 */
export function serverLineMbps(workerId?: string): number | null {
  const addresses = [...reached].flatMap(([id, address]) => (workerId === undefined || id === workerId ? address : []));
  const known = addresses.map(cardMbps).filter((mbps) => mbps !== null);
  return known.length ? Math.min(...known) : null;
}

/** Where the system tells of its network cards. */
const system = { platform: process.platform as NodeJS.Platform, list: os.networkInterfaces, sys: '/sys/class/net', ask: askTool };
/**
 * What the system says of the network card with this address, in Mbit/s. null: nothing, or that isn't one: a bridge or a tunnel has a speed that means
 * nothing, or none.
 */
export async function cardSpeed(address: string, o: Partial<typeof system> = {}): Promise<number | null> {
  const { platform, list, sys, ask } = { ...system, ...o };
  if (platform === 'win32' && net.isIP(address)) {
    const question = `(Get-NetAdapter -Physical -InterfaceIndex (Get-NetIPAddress -IPAddress '${address}').InterfaceIndex).Speed`;
    // (It can take PowerShell some seconds to have what it needs for that. Nobody waits for it.)
    const { status, stdout, stderr, timedOut, failed } = await ask('powershell', ['-NoProfile', '-Command', question], 30_000);
    const mbps = status === 0 ? figure(Number(stdout) / 1e6) : null;
    if (mbps !== null) {
      reasons.delete(address);
      return mbps;
    }
    // (With 0 it can have gone wrong as well: Windows PowerShell ends like that when what fails stands in brackets, as here.)
    const words = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, 300);
    const why = failed ?? (timedOut ? 'no answer in time' : words(stderr) || (status === 0 ? `PowerShell's answer is '${words(stdout)}'` : `PowerShell ended with ${status}`));
    sayOnce(address, `The network card with this server's address ${address} has no speed to go by: ${why}`);
    return null;
  }
  const name = platform === 'linux' && Object.entries(list()).find(([, its]) => its?.some((a) => a.address === address))?.[0];
  if (!name) return null;
  const says = (file: string) => fs.promises.readFile(path.join(sys, name, file), 'utf8').catch(() => '');
  // (Several cards that work as one, and a part of one, are no devices themselves.)
  const isCard = fs.existsSync(path.join(sys, name, 'device')) || /^DEVTYPE=(bond|vlan)$/m.test(await says('uevent'));
  return isCard ? figure(Number(await says('speed'))) : null;
}
/** Who asks a card (tests make some up). */
export const networkCards = { speed: (address: string): Promise<number | null> => cardSpeed(address) };
