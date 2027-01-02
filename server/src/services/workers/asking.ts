/**
 * Computers that ask to join: whether they may, how many at a time, what is said until an administrator can see the request, and what he answers.
 *
 * On its line (routes/workerJoining.ts) the computer says who it is and promises a random number (`ask`), the server says who it is itself (`offer`), and the
 * computer keeps its promise (`open`). From then on both show the same six digits (proof.ts), and the request waits for an administrator. All of it is in
 * memory: a request ends with its line, and with this server.
 */
import crypto from 'node:crypto';
import type { ComputersAsking, JoinRequest, TranscodeWorkerInfo, User } from '@mediamax/shared';
import { config } from '../../config.js';
import { db } from '../../db.js';
import { HttpError, retryLater } from '../../util/errors.js';
import { newId } from '../../util/ids.js';
import { limitAddress } from '../../util/lockout.js';
import { logger } from '../../util/log.js';
import { isObject, objectOr } from '../../util/misc.js';
import { shownName } from '../../util/shownName.js';
import { logActivity } from '../activity.js';
import { userCount } from '../auth.js';
import { getBranding } from '../branding.js';
import { notify } from '../notifications.js';
import { getKv, serverId, setKv } from '../settings.js';
import { tx } from '../translate.js';
import { knownWorkerDownload } from '../updates.js';
import { computerWithKey, serverKeys } from './computers.js';
import { offerDevices } from './entries.js';
import type { Caller } from './fromHome.js';
import { refusedLine } from './gate.js';
import { codeOf, isKey, JOIN_PROTOCOL, openSays, promiseOf, proves, type Talk } from './proof.js';
import { approveComputer, listWorkers } from './registry.js';
import { askers, forgetAsker } from './searchAnswer.js';

const log = logger('workers');

/* ------------------------------- whether they may ------------------------------- */

/**
 * Vibe Worker, the program that asks, can be had: each release has it, and computers may ask unless that is switched off. With `false` the release leaves it out
 * (scripts/app-is-out.mjs reads this line), Admin has no download, and nobody may ask unless that was switched on over the API.
 */
export const APP_IS_OUT: boolean = true;

const KV = 'workerComputers';
/** The row with what is chosen about the computers that help: whether new ones may ask, and when each is to help (helpers.ts). Nothing in it is checked. */
export const computersRow = (): { mayAsk?: unknown; choices?: unknown } => objectOr(getKv<unknown>(KV, null));
/** Only this is new in the row. All else stays, also what a later version has stored there. */
export const storeInRow = (news: ReturnType<typeof computersRow>): void => setKv(KV, { ...computersRow(), format: 1, ...news });

export function mayAsk(): boolean {
  const { mayAsk: chosen } = computersRow();
  return typeof chosen === 'boolean' ? chosen : APP_IS_OUT;
}

/** Off ends all that have asked. */
export function setMayAsk(on: boolean): void {
  storeInRow({ mayAsk: on });
  if (!on) for (const p of [...pairings]) p.finish({ type: 'off' });
}

/* ---------------------------------- how many ---------------------------------- */

/**
 * `begun`: so many pairings may begin within `begunMs`, `begunPerAddress` of them from one address; `begunUnknownPlace` where a whole house can have one.
 * `waiting`: so many requests may wait for an administrator, each for `waitingMs`. `silentMs`: a computer that says nothing for so long is gone. `pingMs`: how
 * often one that waits is asked whether it is still there. `bellMs`, `askLineMs`: administrators are told of a request once in that time, and Activity has one
 * line for each address.
 */
export const joinLimits = {
  begun: 20, begunPerAddress: 5, begunUnknownPlace: 10, begunMs: 600_000, waiting: 10, waitingPerAddress: 3, waitingMs: 600_000, silentMs: 10_000, pingMs: 3000, bellMs: 3_600_000, askLineMs: 3_600_000,
};

/** A request that an administrator can see. `code`: the six digits that the computer shows as well. `id`: of the request, not of the computer. */
export interface Waiting {
  id: string; name: string; host: string; platform: string; arch: string; version: string; publicKey: string; code: string; caller: Caller; askedAt: string; expiresAt: string;
}
/** A computer's line. `say` says nothing on one that isn't open any more, and `end` closes it. */
interface AskLine { isOpen: () => boolean; say: (m: object) => void; end: (code: number, why: string) => void }
/** A computer that has asked. `request`: once it has kept its promise, and `since` when. `finish`: the last word to it, and its line is closed. */
interface Pairing {
  from: string; request: Waiting | null; since: number; isOpen: () => boolean; finish: (last: { type: string; why?: string; retryAfter?: number; workerId?: string; name?: string }) => void;
}

const pairings = new Set<Pairing>();
/** The pairings that have begun within `begunMs`, whatever has become of them: from where (limitAddress) and when, the longest ago first. */
let begun: { from: string; since: number }[] = [];

const whoWait = () => [...pairings].filter((p) => p.request).sort((a, b) => a.since - b.since);
export const waiting = (): Waiting[] => whoWait().map((p) => p.request!);

const listeners = new Set<() => void>();
/** Called when a request comes or goes. Answers how to stop that. */
export function onWaitingChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
/** What goes wrong when one of them hears it is its own affair: the others hear it as well, and a line that has ended is closed. */
const changed = () => {
  for (const hear of listeners) {
    try {
      hear();
    } catch (e) {
      log.warn(`A computer's request to join has come or gone, and what goes by that could not follow: ${(e as Error).message}`);
    }
  }
};

/** In how many ms there is room for one more, when each of these (the longest ago first) counts for `ms` and there is room for `most`, so never more of them. 0: there is now. */
function roomIn(these: { since: number }[], most: number, ms: number): number {
  return these.length < most ? 0 : Math.max(1, these[0].since + ms - performance.now());
}
/** The same for one address, which has room for `mostThere`, and for all together. */
const roomFor = (from: string, these: { from: string; since: number }[], mostThere: number, most: number, ms: number) =>
  Math.max(roomIn(these.filter((x) => x.from === from), mostThere, ms), roomIn(these, most, ms));

/** Why one more can't wait. */
function noRoomToWait({ address }: Caller): HttpError | null {
  const ms = roomFor(limitAddress(address), whoWait(), joinLimits.waitingPerAddress, joinLimits.waiting, joinLimits.waitingMs);
  return ms ? retryLater(429, 'Too many computers are waiting for an administrator to let them in.', 'too_many_waiting', ms / 1000) : null;
}
/** Why one more can't begin. */
function noRoomToBegin({ address, place }: Caller): HttpError | null {
  begun = begun.filter(({ since }) => performance.now() - since < joinLimits.begunMs);
  const ms = roomFor(limitAddress(address), begun, place === 'unknown' ? joinLimits.begunUnknownPlace : joinLimits.begunPerAddress, joinLimits.begun, joinLimits.begunMs);
  return ms ? retryLater(429, 'Too many computers have asked to join in the last minutes.', 'too_many_begun', ms / 1000) : null;
}

/** Who has met one of these limits, by limitAddress: from where, when last, and each time of the last minutes. The last one is the last one here. */
const met = new Map<string, { address: string; at: string; times: number[] }>();
const MOST_MET = 10;
/** Those within the last `begunMs`. */
const lately = (times: number[]) => times.filter((since) => performance.now() - since < joinLimits.begunMs);
function noteLimit(address: string): void {
  const from = limitAddress(address);
  const times = [...lately(met.get(from)?.times ?? []), performance.now()];
  met.delete(from);
  met.set(from, { address, at: new Date().toISOString(), times });
  if (met.size > MOST_MET) met.delete([...met.keys()][0]);
}
/** Those of the last minutes, with how often in that time, the last one first. */
const limited = () => [...met.values()].map(({ address, at, times }) => ({ address, count: lately(times).length, at })).filter(({ count }) => count).reverse();

/** Whether a computer may open a line on which to ask, before it is opened. `who` says who it is, or throws (whoAsks). Answers that, or throws. */
export function lookBefore(who: () => Caller): Caller {
  if (userCount() === 0) throw new HttpError(403, 'This server isn\'t set up yet, so nobody could let a computer in.', 'not_set_up');
  if (!mayAsk()) throw new HttpError(403, 'New computers may not ask to join this server.', 'pairing_off');
  const caller = who();
  const full = noRoomToWait(caller) ?? noRoomToBegin(caller);
  if (full) {
    noteLimit(caller.address);
    throw full;
  }
  serverKeys(); // made here when there are none: if they can't be stored, that is an ordinary answer
  return caller;
}

/* ------------------------------ who is told of it ------------------------------ */

let bellAt = -Infinity;
/** When Activity had its last line for an address (limitAddress). */
const askLineAt = new Map<string, number>();

/**
 * Administrators have a line in the bell, without the code: that is on the page where they answer. Those that can't sign in or are only a profile have none.
 * It is one for all requests of an hour, and Activity has one for each address. One that can't be stored keeps neither the others nor the request. The hour of
 * the bell begins with the first line that is stored, so that nobody has two in it.
 */
function tell({ name, caller: { address } }: Waiting): void {
  const now = performance.now();
  const unlessItFails = (who: string, store: () => void) => {
    try {
      store();
    } catch (e) {
      log.warn(`${name} (${address}) asks to join, and ${who} could not be told of it: ${(e as Error).message}`);
    }
  };
  if (now - bellAt >= joinLimits.bellMs) {
    unlessItFails('administrators', () => {
      for (const { id } of db.all<{ id: string }>('SELECT id FROM users WHERE is_admin = 1 AND disabled = 0 AND parent_user_id IS NULL')) {
        unlessItFails('an administrator', () => {
          notify(id, { kind: 'computer', itemId: null, title: tx('server.notif.computerAsks', { name }), body: tx('server.notif.computerAsksWhere'), link: '/admin' });
          bellAt = now;
        });
      }
    });
  }
  for (const [from, at] of askLineAt) if (now - at >= joinLimits.askLineMs) askLineAt.delete(from);
  if (askLineAt.has(limitAddress(address))) return;
  unlessItFails('Activity', () => {
    logActivity('worker.ask', `${name} asks to help convert films, from ${address}`);
    askLineAt.set(limitAddress(address), now);
  });
}

/* ---------------------------------- one asks ---------------------------------- */

const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]{1,40})?$/;
const WORD = /^\w{1,16}$/;
const fits = (form: RegExp, text: unknown): text is string => typeof text === 'string' && form.test(text);
const bytes = (text: string) => Buffer.from(text, 'base64url');

/** What a computer says of itself. null: something is missing, or isn't what it should be. */
function readAsk(ask: Record<string, unknown>) {
  const { version, platform, arch, key, promise } = ask;
  const host = shownName(ask.host);
  const name = shownName(ask.name) || host;
  if (!name || !fits(VERSION, version) || !fits(WORD, platform) || !fits(WORD, arch) || !isKey(key) || !isKey(promise)) return null;
  return { about: { name, host, platform, arch, version, publicKey: key }, promise: bytes(promise) };
}

/**
 * A computer that was let in (`caller`) has said `ask`. `address`: the server's end of the line (addressOf).
 * `passedOn`: somebody in between has passed it on without a word (throughSomebody). Answers what to do when it says `open`, and when its line has ended.
 *
 * It counts as begun whatever comes of it, and there may be less room than when it was let in: others can have asked meanwhile.
 */
export function begin(ask: unknown, caller: Caller, address: string, { isOpen, say, end }: AskLine, passedOn = false): { open(nonce: unknown, proof: unknown): void; gone(): void } {
  let over = false;
  let expires: NodeJS.Timeout | undefined;
  const p: Pairing = {
    from: limitAddress(caller.address), request: null, since: 0, isOpen,
    finish: (last) => {
      if (over) return;
      say(last);
      close(1000, last.why ?? last.type);
    },
  };
  const gone = () => {
    if (over) return;
    over = true;
    clearTimeout(expires);
    pairings.delete(p);
    if (!p.request) return;
    hasEnded(p.request.id, 'gone');
    changed();
  };
  const close = (code: number, why: string) => {
    gone();
    end(code, why);
  };
  const refuse = (code: number, reason: string, why: string) => {
    refusedLine(caller.address, why);
    close(code, reason);
  };
  const notUnderstood = (why: string) => refuse(4000, 'not understood', why);
  const full = ({ code, message, retryAfter }: HttpError) => {
    refusedLine(caller.address, message);
    noteLimit(caller.address);
    p.finish({ type: 'refused', why: code, retryAfter });
  };

  let talk: Omit<Talk, 'workerNonce'>;
  let said: NonNullable<ReturnType<typeof readAsk>>;
  const offer = () => {
    if (!mayAsk()) return p.finish({ type: 'off' });
    const noRoom = noRoomToWait(caller) ?? noRoomToBegin(caller);
    if (noRoom) return full(noRoom);
    begun.push({ from: p.from, since: performance.now() });
    const v = isObject(ask) ? (ask as { v?: unknown }).v : undefined;
    if (typeof v === 'number' && v !== JOIN_PROTOCOL) return refuse(4011, 'another version', 'it speaks another version of this');
    const read = v === JOIN_PROTOCOL ? readAsk(ask as Record<string, unknown>) : null;
    // (A line that is closed already has no address, and the six digits would say nothing about it.)
    if (!read || !address) return notUnderstood('it asked to join in a way that isn\'t understood');
    if (passedOn) {
      refusedLine(caller.address, 'its line comes through another computer or a proxy that doesn\'t say so');
      return p.finish({ type: 'refused', why: 'proxied' });
    }
    said = read;
    const { publicKey } = serverKeys();
    talk = { serverId: serverId(), server: bytes(publicKey), worker: bytes(read.about.publicKey), serverNonce: crypto.randomBytes(32), address };
    pairings.add(p);
    say({ type: 'offer', v: JOIN_PROTOCOL, id: talk.serverId, name: getBranding().serverName, version: config.version, key: publicKey, nonce: talk.serverNonce.toString('base64url'), address });
  };
  offer();

  return {
    open: (nonce, proof) => {
      if (over) return;
      if (p.request) return notUnderstood('it said its random number twice');
      if (!isKey(nonce) || !crypto.timingSafeEqual(promiseOf(talk.worker, bytes(nonce)), said.promise)) return notUnderstood('it did not say the random number that it had promised');
      const all = { ...talk, workerNonce: bytes(nonce) };
      // (An administrator is told by what name this key is known here, and Approve is for the computer that has it.)
      if (!proves(openSays(all), talk.worker, proof)) return notUnderstood('it did not show that the key it names is its own');
      // (Others from there can have come this far since it asked.)
      const noRoom = noRoomToWait(caller);
      if (noRoom) return full(noRoom);
      const at = Date.now();
      p.request = {
        id: newId(), ...said.about, code: codeOf(all), caller, askedAt: new Date(at).toISOString(), expiresAt: new Date(at + joinLimits.waitingMs).toISOString(),
      };
      p.since = performance.now();
      expires = setTimeout(() => p.finish({ type: 'expired' }), joinLimits.waitingMs).unref();
      forgetAsker(caller.address, said.about.name);
      say({ type: 'waiting', forMs: joinLimits.waitingMs });
      changed();
      tell(p.request);
    },
    gone,
  };
}

/* --------------------------- an administrator answers --------------------------- */

/** What has become of the last requests, by id: whoever still has one on his page and answers it hears that. */
const ended = new Map<string, 'approved' | 'gone'>();
const MOST_ENDED = 100;
function hasEnded(id: string, how: 'approved' | 'gone'): void {
  if (ended.has(id)) return;
  ended.set(id, how);
  if (ended.size > MOST_ENDED) ended.delete([...ended.keys()][0]);
}

/** The request with this id, while it can be answered. Its line has to be open: a computer that has gone would never hear that it was approved. */
function toAnswer(id: string): Pairing & { request: Waiting } {
  const p = whoWait().find((x) => x.request!.id === id);
  if (p?.isOpen()) return p as Pairing & { request: Waiting };
  if (ended.get(id) === 'approved') throw new HttpError(409, 'This computer has been approved already.', 'request_approved');
  if (p || ended.has(id)) throw new HttpError(410, 'This computer no longer asks to join.', 'request_gone');
  throw new HttpError(404, 'No such request', 'request_unknown');
}

/**
 * The computers that help by the command and could be the one that asks: they say the same name and system of themselves. `same`: it is taken for one of them,
 * for its line comes, or came last, from the very address of this request. That is sure where this server sees the real addresses. In a container many computers
 * can have one (`place` is 'unknown'), and then only these three agree. Another address, or one that isn't known since this server has started, proves nothing.
 */
function byCommand({ host, platform, caller }: Waiting): { same: TranscodeWorkerInfo[]; alike: boolean } {
  const alike = host ? listWorkers().filter((w) => w.paired === 'command' && w.platform === platform && shownName(w.host) === host) : [];
  return { same: alike.filter((w) => w.address === caller.address), alike: alike.length > 0 };
}

/**
 * An administrator lets the computer in. It is stored first and only then told, so what it hears is true. When it can't be stored this throws, and the request
 * goes on waiting. The same computer started by the command is never to get films any more, for it would get twice what it can carry.
 */
export function approve(id: string, by: User): TranscodeWorkerInfo {
  const p = toAnswer(id);
  const { name, publicKey } = p.request;
  const worker = approveComputer({ name, publicKey, approvedBy: by.id, insteadOf: byCommand(p.request).same.map((w) => w.id) });
  hasEnded(id, 'approved');
  p.finish({ type: 'approved', workerId: worker.id, name: worker.name });
  offerDevices(worker.id);
  return worker;
}

/** An administrator doesn't let it in. Answers its name. It can ask again. */
export function decline(id: string): string {
  const p = toAnswer(id);
  p.finish({ type: 'declined' });
  return p.request.name;
}

function forAdmins(w: Waiting): JoinRequest {
  const { publicKey, caller, ...said } = w;
  const { same, alike } = byCommand(w);
  return { ...said, ...caller, before: computerWithKey(publicKey)?.name ?? null, helpsAlready: same[0]?.name ?? null, namesake: alike && !same.length };
}

/** What Admin shows of the computers that ask. It is asked for all the time, so it waits for nobody. */
export function computersAsking(isOut = APP_IS_OUT): ComputersAsking {
  const requests = waiting();
  // (One that waits can still look for servers, and would be here twice.)
  for (const { caller, name } of requests) forgetAsker(caller.address, name);
  return { out: isOut, mayAsk: mayAsk(), requests: requests.map(forAdmins), seen: askers(), limited: limited(), download: isOut ? knownWorkerDownload() : null };
}
