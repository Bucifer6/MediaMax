/**
 * This computer asks a server to let it help (the other end: routes/workerJoining.ts). Both show the same six digits, a person compares them, and an administrator
 * approves there. The server is only believed when it names the address that was reached here, unless somebody has typed that and agreed to another one: else a
 * computer in between could pass everything on.
 *
 * Each pairing begins by a press, and there is only one at a time. None begins again by itself, whatever has become of the last one.
 */
import crypto from 'node:crypto';
import type { ClientRequest } from 'node:http';
import os from 'node:os';
import { WebSocket } from 'ws';
import { config } from '../config.js';
import { addressOf, codeOf, isKey, JOIN_PROTOCOL, openSays, promiseOf, signed, type Talk } from '../services/workers/proof.js';
import { trimBase, WORKER_API } from '../services/workers/protocol.js';
import { logger } from '../util/log.js';
import { isObject } from '../util/misc.js';
import { certificateRefused } from '../util/net.js';
import { shownName } from '../util/shownName.js';
import { forgetAsked, identity, keepServer, noteAsked, type AskedServer } from './identity.js';
import type { ServerAddress } from './main.js';
import { hear } from './relay.js';
import { AddressError, homeLookup, serverAt } from './search.js';

const log = logger('worker');

/**
 * `codes`: so many may come about within `codesMs`. One counts as soon as this computer's random number goes out, whatever
 * becomes of it then: from there on the server knows the code, shown or not. `askedMs`: how long a server can approve what was asked of it. `openMs`: how long
 * opening the line may take, finding the server's name included. `silentMs`: a server that says nothing for so long is gone; it asks every 3 s whether this
 * computer is still there. (Tests change them.)
 */
export const joiningLimits = { codes: 5, codesMs: 600_000, askedMs: 600_000, openMs: 15_000, silentMs: 10_000 };
/** The longest message that is taken from a server. */
const LONGEST_MESSAGE = 16 * 1024;

/**
 * What a person is told. After `asking` and `waiting` something follows, all else is the last word.
 * `until`: when nobody can approve it any more, by the clock on the wall. `says`: the address that the server names, instead of the one that was reached (`dialled`).
 * `brokenOff`: nobody knows whether it was approved, if it had come so far (askedServer). `server`: its version, if it says one.
 * `why`: the server's own word (services/workers/asking.ts, fromHome.ts, gate.ts); `too_many_codes`: this computer has had too many; `another`: another server than
 * the one that was wanted is there; `not_home`: also when its name leads to no address at home; `certificate`: its own isn't accepted. `againMs`: when it is worth
 * another press; null: that isn't a matter of time.
 */
export type Joining = { state: 'asking' } | { state: 'waiting'; code: string; until: number } | { state: 'otherAddress'; says: string; dialled: string } | { state: 'approved' }
  | { state: 'declined' | 'expired' | 'off' | 'brokenOff' } | { state: 'version'; server: string | null } | { state: 'refused'; why: string; againMs: number | null };

/** When the last codes came about, by the clock on the wall: a computer can sleep meanwhile. */
let codes: number[] = [];
/** The word for it when there may be no other one yet. */
function tooManyCodes(): Joining | null {
  const now = Date.now();
  // (A clock that is set back must not make it longer.)
  codes = codes.map((at) => Math.min(at, now)).filter((at) => now - at < joiningLimits.codesMs);
  if (codes.length < joiningLimits.codes) return null;
  return { state: 'refused', why: 'too_many_codes', againMs: codes[codes.length - joiningLimits.codes] + joiningLimits.codesMs - now };
}

const bytes = (text: string) => Buffer.from(text, 'base64url');
/** A message of the server. null: it isn't one. */
function read(raw: string): Record<string, unknown> | null {
  try {
    const m: unknown = JSON.parse(raw);
    return isObject(m) ? (m as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
/** What a server says with a word of its own for a refusal, and in how many seconds to come again. null: that isn't such a word. */
const refusal = (why: unknown, seconds: unknown): Joining | null => {
  if (typeof why !== 'string' || !/^\w{1,40}$/.test(why)) return null;
  const ms = Number(seconds) * 1000;
  return { state: 'refused', why, againMs: ms > 0 && ms < Infinity ? ms : null };
};

/** What the server says of itself and of this line. null: something is missing, or isn't what it should be. */
function readOffer({ id, name, key, nonce, address }: Record<string, unknown>) {
  if (typeof id !== 'string' || !id || id.length > 64 || typeof name !== 'string' || !isKey(key) || !isKey(nonce)) return null;
  // (It is shown to a person, who is to compare it.)
  if (typeof address !== 'string' || !address || shownName(address) !== address) return null;
  return { id, name: shownName(name), key, nonce, address };
}

/** The latest pairing. */
let latest: { stop(): void } | null = null;
/** When its line is closed, and those of all before it. */
let closed: Promise<void> = Promise.resolve();

/**
 * Asks the server at `at`, under this `name`. `serverId`: only that one. `say` hears what a person is told, the first of it before this returns. `stop` takes the
 * request back, and nothing more is said. Throws only when the address can't be one.
 *
 * One pairing at a time: this first ends the one that is still running, as its own `stop` does, also when there may be no other one yet. The server hears of this
 * one only when the line of that one is closed.
 */
export function join({ at, name, serverId }: { at: ServerAddress; name: string; serverId?: string }, say: (s: Joining) => void): { stop(): void } {
  try {
    latest?.stop();
  } catch (e) {
    // Its line is closed. Only what was written down of it is still there, and this one tells by itself when it can't store anything either.
    log.warn(`What was asked of a server before can't be taken off what is stored: ${(e as Error).message}`);
  }
  const tooMany = tooManyCodes();
  if (tooMany) {
    say(tooMany);
    return { stop: () => {} };
  }

  const before = closed;
  let request: ClientRequest | undefined;
  const sock = new WebSocket(`${trimBase(at.url).replace(/^http/i, 'ws')}${WORKER_API.pair}`, {
    perMessageDeflate: false, maxPayload: LONGEST_MESSAGE, lookup: homeLookup,
    finishRequest: (r) => {
      request = r;
      void before.then(() => over || r.end());
    },
  });
  const closes = new Promise<void>((resolve) => sock.once('close', () => resolve()));
  closed = before.then(() => closes);
  /** This line counts no more: the last word is said, or about to be. */
  let over = false;
  let stopped = false;
  /** The server, as it is written down as asked. */
  let asked: AskedServer | null = null;
  /** A person sees the code. */
  let shown = false;
  let dialled = '';
  let port: number | undefined;
  const nonce = crypto.randomBytes(32);
  let talk: Talk | null = null;
  let heardAt = Date.now();

  const tell = (m: object) => sock.send(JSON.stringify(m));
  const hangUp = () => {
    over = true;
    clearTimeout(opening);
    clearInterval(looks);
    sock.terminate();
  };
  const end = (last: Joining) => {
    if (over) return;
    hangUp();
    say(last);
  };
  /** The server has said no. */
  const no = (last: Joining) => {
    if (asked) forgetAsked(asked);
    end(last);
  };
  /** `why`: for the log, where nothing else would tell. */
  const breakOff = (why: string) => {
    if (!over) log.info(`Asking ${at.url} to let this computer help broke off: ${why}`);
    end({ state: 'brokenOff' });
  };
  const otherVersion = async () => {
    if (over) return;
    hangUp();
    const version = await serverAt(at.url).then((s) => s.version, () => null);
    if (!stopped) say({ state: 'version', server: version });
  };

  const opening = setTimeout(() => breakOff('no answer'), joiningLimits.openMs);
  const looks = setInterval(() => {
    // (A clock that is set back must not give the server more time.)
    const silent = () => Date.now() - (heardAt = Math.min(heardAt, Date.now())) > joiningLimits.silentMs;
    // When this computer has slept, or was held up, what has come meanwhile is read first.
    if (sock.readyState === WebSocket.OPEN && silent()) setImmediate(() => void (silent() && breakOff('nothing heard from it any more')));
  }, joiningLimits.silentMs / 10);

  const hearOffer = (m: Record<string, unknown>) => {
    if (m.v !== JOIN_PROTOCOL) return void otherVersion();
    const offer = readOffer(m);
    if (!offer) return breakOff('it says something of itself that isn\'t understood');
    if (serverId !== undefined && offer.id !== serverId) return end({ state: 'refused', why: 'another', againMs: null });
    if (offer.address !== dialled && (at.found || !at.agreed)) return end({ state: 'otherAddress', says: offer.address, dialled });
    // From here on it can be approved, and that word can get lost with the line, or with this program.
    const server = { id: offer.id, name: offer.name, key: offer.key, at, until: Date.now() + joiningLimits.askedMs };
    noteAsked(server);
    asked = server;
    talk = { serverId: offer.id, server: bytes(offer.key), worker: bytes(identity().publicKey), workerNonce: nonce, serverNonce: bytes(offer.nonce), address: offer.address };
    codes.push(Date.now());
    tell({ type: 'open', nonce: nonce.toString('base64url'), proof: signed(openSays(talk), identity().privateKey) });
  };
  const hearWord = (m: Record<string, unknown>) => {
    switch (m.type) {
      case 'offer': if (!talk) hearOffer(m); break;
      case 'waiting': {
        if (!talk || shown) break;
        shown = true;
        const forMs = typeof m.forMs === 'number' && m.forMs > 0 ? Math.min(m.forMs, joiningLimits.askedMs) : joiningLimits.askedMs;
        say({ state: 'waiting', code: codeOf(talk), until: Date.now() + forMs });
        break;
      }
      // (Before it waits the server expects nothing of the kind.)
      case 'ping': if (shown) tell({ type: 'pong' }); break;
      case 'approved': {
        // Nobody can have compared the codes.
        if (!shown || !asked) {
          log.warn(`${at.url} says that it has approved this computer before a code was shown. That isn't believed.`);
          return no({ state: 'brokenOff' });
        }
        const { until: _until, ...server } = asked;
        keepServer(server);
        end({ state: 'approved' });
        break;
      }
      case 'declined':
      case 'expired':
      case 'off': no({ state: m.type }); break;
      case 'refused': {
        const last = refusal(m.why, m.retryAfter);
        if (last) no(last);
      }
    }
  };
  /** What fails here is mostly that something can't be stored. What was written down as asked stays then: the server can have approved it. */
  const unlessItFails = (does: () => void) => {
    if (over) return;
    try {
      does();
    } catch (e) {
      log.warn(`Asking ${at.url} to let this computer help has failed: ${(e as Error).message}`);
      end({ state: 'brokenOff' });
    }
  };

  sock.on('upgrade', ({ socket }) => {
    dialled = addressOf(socket.remoteAddress, socket.remotePort);
    port = socket.localPort;
  });
  sock.on('open', () => unlessItFails(() => {
    clearTimeout(opening);
    heardAt = Date.now();
    if (!dialled) return breakOff('it has closed the line');
    const { publicKey } = identity();
    tell({
      type: 'ask', v: JOIN_PROTOCOL, name, host: os.hostname(), version: config.version, platform: process.platform, arch: process.arch, port,
      key: publicKey, promise: promiseOf(bytes(publicKey), nonce).toString('base64url'),
    });
  }));
  sock.on('message', (data) => unlessItFails(() => {
    heardAt = Date.now();
    const m = read(String(data));
    if (m) hearWord(m);
    else breakOff('it says something that isn\'t understood');
  }));
  // An answer that is no line: a refusal, an older server, or a proxy before one that isn't there.
  sock.on('unexpected-response', (_request, answer) => {
    if (answer.statusCode === 404) return void otherVersion();
    const why = `HTTP ${answer.statusCode}`;
    answer.on('error', () => breakOff(why));
    hear(answer, ({ code }) => {
      const last = refusal(code, answer.headers['retry-after']);
      if (last) end(last);
      else breakOff(why);
    });
  });
  sock.on('error', (e: NodeJS.ErrnoException) => {
    if (certificateRefused(request)) return end({ state: 'refused', why: 'certificate', againMs: null });
    if (e instanceof AddressError) return end({ state: 'refused', why: e.code, againMs: null });
    breakOff(e.message || e.code || 'no connection');
  });
  sock.on('close', (code) => {
    if (code === 4011) void otherVersion();
    else breakOff(`closed with ${code}`);
  });

  const pairing = {
    stop: () => {
      stopped = true;
      if (over) return;
      hangUp();
      if (asked) forgetAsked(asked);
    },
  };
  latest = pairing;
  say({ state: 'asking' });
  return pairing;
}
