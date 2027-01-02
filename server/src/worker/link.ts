/**
 * How a paired worker gets in at its server, at every line anew (the other end: `/workers/link` in routes/workers.ts). The server proves itself first, by the key that was
 * stored when it was paired, and names the address that was reached: so neither another server nor somebody in between is taken for it. Until then this worker says
 * only who it is. No secret goes over the line.
 */
import crypto from 'node:crypto';
import { on, once } from 'node:events';
import os from 'node:os';
import { WebSocket } from 'ws';
import { config } from '../config.js';
import { addressOf, isKey, JOIN_PROTOCOL, proves, serverSays, signed, workerSays, type Talk } from '../services/workers/proof.js';
import { trimBase, WORKER_API } from '../services/workers/protocol.js';
import { newId } from '../util/ids.js';
import { logger } from '../util/log.js';
import { objectOr } from '../util/misc.js';
import { shownName } from '../util/shownName.js';
import { identity, keepServer, pairedServer, type PairedServer } from './identity.js';
import { NotLetIn, type OpenLine, type Said, type WayIn, type WhyNot, type WorkerProgram } from './main.js';
import { homeLookup } from './search.js';

const log = logger('worker');

/**
 * When a worker that wasn't let in comes again. unknownMs: the server doesn't know it, as with a backup from before it was paired. takenMs: another start of it has its
 * line. After a power cut that is its own old one, which is over soon, so nobody is told before saysTakenMs. otherMs: after everything else. (Never by itself when it was
 * removed.) leavesMs: how long the server has to forget a worker that leaves for good. goodbyeMs: how long all of that may take when a line has
 * to be opened for it. (Tests shorten them.)
 */
export const linkTiming = { unknownMs: 600_000, takenMs: 5000, saysTakenMs: 20_000, otherMs: 30_000, leavesMs: 1000, goodbyeMs: 4000 };
/** The longest message that is taken on a line that is only there for a goodbye. */
const LONGEST_MESSAGE = 64 * 1024;

const notLetIn = (why: WhyNot, says?: string): NotLetIn => {
  if (why === 'removed') return new NotLetIn(why, null);
  if (why === 'unknown') return new NotLetIn(why, linkTiming.unknownMs);
  if (why === 'taken') return new NotLetIn(why, linkTiming.takenMs, undefined, linkTiming.saysTakenMs);
  return new NotLetIn(why, linkTiming.otherMs, says);
};

const bytes = (text: string) => Buffer.from(text, 'base64url');

/** Throws NotLetIn when it isn't the server, or doesn't know this worker; another error when that can't be said. */
async function greet(line: OpenLine, hello: Said, its: PairedServer | null): Promise<void> {
  if (!its) throw new Error('no server is stored');
  if (!line.dialled) throw new Error('the line has closed');
  const { privateKey, publicKey } = identity();
  const workerNonce = crypto.randomBytes(32);
  line.say({ type: 'link', v: JOIN_PROTOCOL, key: publicKey, nonce: workerNonce.toString('base64url') });
  const { id, key, nonce, address, state, proof }: { [member in 'id' | 'key' | 'nonce' | 'address' | 'state' | 'proof']?: unknown } = objectOr(await line.next());
  if (id !== its.id || key !== its.key || !isKey(nonce) || typeof address !== 'string' || (state !== 'known' && state !== 'unknown' && state !== 'removed')) throw notLetIn('changed');
  const talk: Talk = { serverId: id, server: bytes(key), worker: bytes(publicKey), workerNonce, serverNonce: bytes(nonce), address };
  if (!proves(serverSays(talk, state), talk.server, proof)) throw notLetIn('changed');
  if (address !== line.dialled && (line.at.found || !line.at.agreed)) throw notLetIn('otherAddress', shownName(address));
  if (state !== 'known') throw notLetIn(state);
  line.say({ type: 'hello', ...hello, proof: signed(workerSays(talk, hello.startId ?? ''), privateKey) });
}

/** By the code with which the server closes a line. (4001 is no signed word: at the next line it says what this worker is to it. After 4000 nobody knows more.) */
const CLOSED: Record<number, WhyNot> = { 4009: 'taken', 4010: 'proxied', 4011: 'version' };
/** The server's own words for a refusal without a line (services/workers/fromHome.ts). */
const REFUSED = ['not_home', 'proxied', 'this_computer'] as const;

/** The way in of a worker that a server has approved. `server`: that one, as it is stored now. */
export const provenWay = (server: () => PairedServer | null): WayIn => ({
  path: WORKER_API.link,
  proven: true,
  lookup: homeLookup,
  greet: (line, hello) => greet(line, hello, server()),
  refusal: ({ close, http, failed, certificate }) => {
    const why = certificate ? 'certificate' : failed === 'not_home' ? failed : http?.status === 404 ? 'version' : http ? REFUSED.find((word) => word === http.error) : CLOSED[close ?? 0];
    return why ? notLetIn(why) : null;
  },
  reportWith: async (ticket) => {
    const its = await ticket();
    return its === null ? null : { 'x-worker-ticket': its };
  },
});

/** Opens a line to its server only to say that this computer leaves it for good. Over when the server has forgotten it. Throws when that isn't so in time: NotLetIn, when the server has said why. */
async function sayGoodbye(its: PairedServer): Promise<void> {
  const signal = AbortSignal.timeout(linkTiming.goodbyeMs);
  const way = provenWay(() => its);
  const url = trimBase(its.at.url);
  const sock = new WebSocket(`${url.replace(/^http/i, 'ws')}${way.path}`, { perMessageDeflate: false, maxPayload: LONGEST_MESSAGE, lookup: homeLookup });
  let [dialled, code]: [string, number | undefined] = ['', undefined];
  let port: number | undefined;
  sock.on('upgrade', ({ socket }) => {
    dialled = addressOf(socket.remoteAddress, socket.remotePort);
    port = socket.localPort;
  }).on('close', (its) => void (code = its)).on('error', () => {});
  const words = on(sock, 'message', { signal, close: ['close'] });
  const next = async (): Promise<unknown> => {
    const { value, done } = await words.next();
    if (done) throw way.refusal({ close: code }) ?? new Error('the line has closed');
    return JSON.parse(String((value as unknown[])[0]));
  };
  try {
    await once(sock, 'open', { signal });
    const say = (m: object) => sock.send(JSON.stringify(m));
    await way.greet({ at: its.at, dialled, say, next }, {
      version: config.version, host: os.hostname(), platform: process.platform, arch: process.arch, ffmpegVersion: null, serverUrl: url, detecting: false, runs: [], startId: newId(), oneAddress: true, port,
    });
    say({ type: 'leaves' });
    while ((objectOr(await next()) as { type?: unknown }).type !== 'removed');
  } finally {
    sock.terminate();
  }
}

/** At a server that says one of these this computer isn't on the list, or another one goes on under its name. */
const NOT_LISTED: WhyNot[] = ['unknown', 'removed', 'taken'];
/**
 * The worker leaves its server for good: that forgets it, if it is there, and the worker forgets the server. Its keys stay, so it is the same computer to every other one.
 * `p`: the program that goes there; null: none does, as without its FFmpeg. When the server can't be told, the log says what is left to do there. Answers whether it was told.
 */
export async function leaveForGood(p: WorkerProgram | null): Promise<boolean> {
  const its = pairedServer();
  let over = false;
  if (p?.link.state === 'connected') {
    p.say({ type: 'leaves' });
    // (The server says so once it has forgotten this computer, and ends the line. A line that ends without that word can have been lost before it was heard.)
    for (const begun = performance.now(); p.link.state === 'connected' && performance.now() - begun < linkTiming.leavesMs; ) await new Promise((r) => setTimeout(r, 20));
    over = p.forgotten;
  } else if (p) over = p.link.state === 'refused' && NOT_LISTED.includes(p.link.why);
  else if (its) over = await sayGoodbye(its).then(() => true, (e: unknown) => e instanceof NotLetIn && NOT_LISTED.includes(e.why));
  await p?.stop();
  keepServer(null);
  if (!over && its) log.warn(`${its.name} could not be told that this computer leaves it. An administrator has to remove it there, under Admin → Transcoding → Other computers.`);
  return over;
}
