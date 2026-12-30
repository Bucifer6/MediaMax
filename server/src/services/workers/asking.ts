/**
 * Computers that ask to join: whether they may, how many at a time, and what is said until an administrator can see the request.
 *
 * On its line (routes/workerJoining.ts) the computer says who it is and promises a random number (`ask`), the server says who it is itself (`offer`), and the
 * computer keeps its promise (`open`). From then on both show the same six digits (proof.ts), and the request waits for an administrator. All of it is in
 * memory: a request ends with its line, and with this server.
 */
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { HttpError, retryLater } from '../../util/errors.js';
import { newId } from '../../util/ids.js';
import { limitAddress } from '../../util/lockout.js';
import { logger } from '../../util/log.js';
import { isObject, objectOr } from '../../util/misc.js';
import { shownName } from '../../util/shownName.js';
import { userCount } from '../auth.js';
import { getBranding } from '../branding.js';
import { getKv, serverId, setKv } from '../settings.js';
import { serverKeys } from './computers.js';
import type { Caller } from './fromHome.js';
import { refusedLine } from './gate.js';
import { codeOf, isKey, JOIN_PROTOCOL, promiseOf, type Talk } from './proof.js';
import { forgetAsker } from './searchAnswer.js';

const log = logger('workers');

/* ------------------------------- whether they may ------------------------------- */

/** Vibe Worker, the program that asks, can be had. As long as it can't nobody may ask, unless that was switched on over the API. */
export const APP_IS_OUT: boolean = false;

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
/** A computer that has asked. `request`: once it has kept its promise, and `since` when. `finish`: the last word to it, and its line is closed. */
interface Pairing { from: string; request: Waiting | null; since: number; finish: (last: { type: string; why?: string; retryAfter?: number }) => void }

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

/** Whether a computer may open a line on which to ask, before it is opened. `who` says who it is, or throws (whoAsks). Answers that, or throws. */
export function lookBefore(who: () => Caller): Caller {
  if (userCount() === 0) throw new HttpError(403, 'This server isn\'t set up yet, so nobody could let a computer in.', 'not_set_up');
  if (!mayAsk()) throw new HttpError(403, 'New computers may not ask to join this server.', 'pairing_off');
  const caller = who();
  const full = noRoomToWait(caller) ?? noRoomToBegin(caller);
  if (full) throw full;
  serverKeys(); // made here when there are none: if they can't be stored, that is an ordinary answer
  return caller;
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
 * A computer that was let in (`caller`) has said `ask`. `address`: the server's end of the line (addressOf). `say` and `end` speak on that line and close it.
 * `passedOn`: somebody in between has passed it on without a word (throughSomebody). Answers what to do when it says `open`, and when its line has ended.
 *
 * It counts as begun whatever comes of it, and there may be less room than when it was let in: others can have asked meanwhile.
 */
export function begin(ask: unknown, caller: Caller, address: string, say: (m: object) => void, end: (code: number, why: string) => void, passedOn = false): { open(nonce: unknown): void; gone(): void } {
  let over = false;
  let expires: NodeJS.Timeout | undefined;
  const p: Pairing = {
    from: limitAddress(caller.address), request: null, since: 0,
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
    if (p.request) changed();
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
    open: (nonce) => {
      if (over) return;
      if (p.request) return notUnderstood('it said its random number twice');
      if (!isKey(nonce) || !crypto.timingSafeEqual(promiseOf(talk.worker, bytes(nonce)), said.promise)) return notUnderstood('it did not say the random number that it had promised');
      // (Others from there can have come this far since it asked.)
      const noRoom = noRoomToWait(caller);
      if (noRoom) return full(noRoom);
      const at = Date.now();
      p.request = {
        id: newId(), ...said.about, code: codeOf({ ...talk, workerNonce: bytes(nonce) }), caller, askedAt: new Date(at).toISOString(), expiresAt: new Date(at + joinLimits.waitingMs).toISOString(),
      };
      p.since = performance.now();
      expires = setTimeout(() => p.finish({ type: 'expired' }), joinLimits.waitingMs).unref();
      forgetAsker(caller.address, said.about.name);
      say({ type: 'waiting', forMs: joinLimits.waitingMs });
      changed();
    },
    gone,
  };
}
