/**
 * The server answers computers that are to help it and look for it on the home network (searchFormat.ts), and knows for a while which of them have asked.
 * An answer says less than /system/info does, which everybody can read. VIBE_WORKER_SEARCH=0 switches this off.
 */
import dgram from 'node:dgram';
import net from 'node:net';
import { config } from '../../config.js';
import { logger } from '../../util/log.js';
import { isLocalAddress } from '../../util/net.js';
import { isLoopback } from '../../util/rateLimit.js';
import { getBranding } from '../branding.js';
import { inNetworkOf } from '../renderers/lan.js';
import { serverId } from '../settings.js';
import { mayAsk } from './asking.js';
import { answerBytes, readQuestion, SEARCH_BYTES, SEARCH_PORT } from './searchFormat.js';

const log = logger('workers');

/** `perSecond`: so many questions are read, of all computers together. `names`: so many are kept, each for `nameMs` after its last question. */
export const searchLimits = { perSecond: 100, names: 10, nameMs: 180_000, bindAgainMs: 60_000 };

/* --------------------------------- names --------------------------------- */

/** `addresses`: the newest first. One of several network cards each, and any of them can be the one from which it goes on to join. */
interface Asker { name: string; addresses: string[]; at: string; end: NodeJS.Timeout }
const MOST_ADDRESSES = 8;
/** The computers that look for a server for the first time, by what they call themselves at this start (`asker`): the last one to ask is the last one here. */
const names = new Map<string, Asker>();

function drop(asker: string): void {
  clearTimeout(names.get(asker)?.end);
  names.delete(asker);
}

function note(asker: string, name: string, from: string): void {
  const before = names.get(asker);
  if (!before && names.size >= searchLimits.names) return; // it asks again, and by then there may be room
  drop(asker);
  const addresses = [from, ...(before?.addresses ?? []).filter((a) => a !== from)].slice(0, MOST_ADDRESSES);
  names.set(asker, { name, addresses, at: new Date().toISOString(), end: setTimeout(() => names.delete(asker), searchLimits.nameMs).unref() });
}

/** Whether names are kept: not while new computers may not ask, and those from before go then. */
function keepsNames(): boolean {
  if (mayAsk()) return true;
  for (const asker of [...names.keys()]) drop(asker);
  return false;
}

/** The computers that look for a server and haven't asked to join yet, the one that was heard last first. */
export const askers = (): { name: string; address: string; at: string }[] =>
  (keepsNames() ? [...names.values()].reverse().map(({ name, addresses, at }) => ({ name, address: addresses[0], at })) : []);

/** This one has asked to join: it is no longer among those that only look. */
export function forgetAsker(address: string, name: string): void {
  for (const [asker, a] of names) if (a.name === name && a.addresses.includes(address)) drop(asker);
}

/* -------------------------------- answers -------------------------------- */

let second = { begun: -Infinity, questions: 0 };
function tooMany(): boolean {
  const now = performance.now();
  if (now - second.begun >= 1000) second = { begun: now, questions: 0 };
  return ++second.questions > searchLimits.perSecond;
}

/** A server that listens on one IPv4 address only is there for the network of that card, so it says nothing to others. */
const reachableFrom = (from: string) => !net.isIPv4(config.host) || config.host === '0.0.0.0' || inNetworkOf(config.host, from);

/** The answer to a datagram from `from`. null: it gets none. The name of a computer that looks for a server for the first time is kept for a while. */
export function answerTo(b: Buffer, from: string): Buffer | null {
  // (Its length is looked at first, so that what can't be a question doesn't count as one.)
  if (b.length !== SEARCH_BYTES || !isLocalAddress(from) || tooMany() || !reachableFrom(from)) return null;
  const q = readQuestion(b);
  if (!q || (q.id !== undefined && q.id !== serverId())) return null;
  if (q.name && q.asker && q.id === undefined && keepsNames()) note(q.asker, q.name, from);
  return answerBytes({ id: serverId(), name: getBranding().serverName, version: config.version, port: config.port });
}

/* --------------------------------- socket -------------------------------- */

let socket: dgram.Socket | null = null;
let again: NodeJS.Timeout | undefined;

/** Tests only: the socket, if there is one. */
export const _searchSocket = (): dgram.Socket | null => socket;

/** Whoever finds this server goes to the IPv4 address that the answer came from. Nobody else reaches the web app there when it listens to this computer alone, or on one IPv6 address. */
const foundInVain = (host: string) => host === 'localhost' || isLoopback(host) || (net.isIPv6(host) && !/^[0:]+$/.test(host)); // ('::' is every address, IPv4 as well)

/** The port is always the same, also when the web app has another one: whoever looks for a server doesn't know that yet. */
export function startWorkerSearch({ port = SEARCH_PORT }: { port?: number } = {}): void {
  if (process.env.MEDIAMAX_WORKER_SEARCH === '0' || foundInVain(config.host)) return;
  if (!socket && !again) open(port, true);
}

export function stopWorkerSearch(): void {
  clearTimeout(again);
  again = undefined;
  const s = socket;
  socket = null;
  if (s) close(s);
}

function close(s: dgram.Socket): void {
  try {
    s.close();
  } catch {
    /* closed already */
  }
}

/** `first`: only the first of several tries that fail is worth a line in the log. */
function open(port: number, first: boolean): void {
  const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  s.unref(); // the web server keeps the program alive, not this
  let bound = false;
  socket = s;
  s.on('listening', () => {
    bound = true;
  });
  s.on('error', (e) => {
    // Once it is open an error is about one datagram, such as an answer to a computer that is gone (Windows says so here). The next ones are heard all the same.
    if (bound) return log.debug(`Search for this server: ${e.message}`);
    close(s);
    if (socket !== s) return;
    socket = null;
    if (first) log.warn(`Computers that are to help with converting can't find this server by themselves (UDP ${port}): ${e.message}`);
    again = setTimeout(() => {
      again = undefined;
      open(port, false);
    }, searchLimits.bindAgainMs).unref();
  });
  s.on('message', (b, from) => {
    const answer = from.port ? answerTo(b, from.address) : null; // (to port 0 nothing can be sent, and trying it throws)
    if (answer) s.send(answer, from.port, from.address, (e) => e && log.debug(`Search for this server: no answer to ${from.address}: ${e.message}`));
  });
  s.bind(port, '0.0.0.0');
}
