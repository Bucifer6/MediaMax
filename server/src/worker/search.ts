/**
 * How a computer that is to help finds its server: it asks the home network by broadcast (services/workers/searchFormat.ts), or somebody types an address.
 * Either way the server's /system/info is read there, which also shows that its port can be reached. Only addresses on the home network are ever dialled.
 * This file knows neither settings nor the database: whoever searches says what is to be looked for.
 */
import dgram from 'node:dgram';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import type { TLSSocket } from 'node:tls';
import { newId } from '../util/ids.js';
import { isObject } from '../util/misc.js';
import { isHomeAddress, isLocalAddress, plainAddress } from '../util/net.js';
import { shownName } from '../util/shownName.js';
import { questionBytes, readAnswer, SEARCH_PORT, type Answer } from '../services/workers/searchFormat.js';

/**
 * againMs, everyMs: from the first question to the second, and from each to the next. quietMs: the same with the page closed. busyMs, restMs: a paired worker asks as
 * often as the page for so long, and then so often. listenMs: how long answers to a question are waited for. goneMs: a server that hasn't answered for so long
 * is gone. askInfoMs: how long its /system/info may take, and infoAgainMs: when that is read again. lookUpMs: how long finding the name that somebody has typed may
 * take: that alone can take longer than a server may. (Tests shorten them.)
 */
export const searchTiming = { againMs: 1000, everyMs: 3000, quietMs: 60_000, busyMs: 60_000, restMs: 30_000, listenMs: 4000, goneMs: 10_000, askInfoMs: 3000, infoAgainMs: 30_000, lookUpMs: 10_000 };
const MOST_CARDS = 16;
/** So many servers are looked at, and so many at each address. Each one costs a request, and whoever answers says how many there are. */
const MOST_SERVERS = 32;
const MOST_AT_ADDRESS = 4;
const MOST_INFO_BYTES = 64 * 1024;

/* ----------------------------- this computer's network cards ----------------------------- */

export interface Card { address: string; broadcast: string }

/** The cards by which a question goes out: those with an IPv4 address at home and a broadcast address. */
export function homeCards(ifs: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): Card[] {
  return Object.values(ifs).flatMap((addresses) => addresses ?? []).flatMap(({ address, netmask, family, internal }) => {
    const mask = netmask.split('.').map(Number);
    // (A network of one address or two has none for everybody.)
    if (family !== 'IPv4' || internal || !isHomeAddress(address) || mask[3] >= 254) return [];
    return [{ address, broadcast: address.split('.').map((part, n) => Number(part) | (~mask[n] & 255)).join('.') }];
  }).slice(0, MOST_CARDS);
}

const isLoopback = (ip: string) => /^127\./.test(ip) || ip === '::1';
const isThisComputer = (ip: string) => isLoopback(ip) || Object.values(os.networkInterfaces()).some((addresses) => addresses?.some(({ address }) => address === ip));

/* ----------------------------- what a server says of itself ----------------------------- */

/** What is wrong with an address that was typed, or with what is there. */
export class AddressError extends Error {
  constructor(readonly code: 'bad_address' | 'not_found' | 'not_home' | 'no_answer' | 'not_vibe' | 'certificate') {
    super(`address: ${code}`);
  }
}

/** Finds a name's addresses on the home network only, IPv4 first: a name can have others as well, and nothing goes there. For what somebody types, and for the line to the server. */
export const homeLookup: net.LookupFunction = (name, options, found) => {
  dns.lookup(name, { ...options, all: true }, (e, addresses) => {
    if (e) return found(e, '');
    const home = addresses.filter(({ address }) => isHomeAddress(address)).sort((a, b) => a.family - b.family);
    if (!home.length) return found(new AddressError('not_home'), '');
    if (options.all) found(null, home);
    else found(null, home[0].address, home[0].family);
  });
};

/** `address`: the one that was reached. */
interface Info { id: string; name: string; version: string; setupRequired: boolean; address: string }

/** Reads /system/info of the server at `url`. `lookup`: where that leads when it has a name in it. Redirects aren't followed. Throws AddressError. */
async function askInfo(url: string, ms: number, { stop, lookup }: { stop?: AbortSignal; lookup?: net.LookupFunction }): Promise<Info> {
  const signal = AbortSignal.any([AbortSignal.timeout(ms), ...(stop ? [stop] : [])]);
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const r = (url.startsWith('https:') ? https : http).get(`${url}/api/v1/system/info`, { agent: false, lookup, signal }, resolve);
    r.on('error', () => {
      // (Set as soon as the certificate has been looked at, whatever is wrong with it.)
      const certificate = (r.socket as Partial<TLSSocket> | null)?.authorizationError;
      reject(new AddressError(certificate ? 'certificate' : 'no_answer'));
    });
  });
  const address = plainAddress(res.socket.remoteAddress ?? '').replace(/%.*$/, '');
  const parts: Buffer[] = [];
  try {
    if (res.statusCode !== 200) throw new AddressError('not_vibe');
    let size = 0;
    for await (const part of res as AsyncIterable<Buffer>) {
      if ((size += part.length) > MOST_INFO_BYTES) throw new AddressError('not_vibe');
      parts.push(part);
    }
  } catch (e) {
    throw e instanceof AddressError ? e : new AddressError('no_answer');
  } finally {
    res.destroy();
  }
  const { id, name, version, setupRequired } = said(Buffer.concat(parts));
  if (typeof id !== 'string' || !id || id.length > 64 || typeof version !== 'string' || version.length > 40) throw new AddressError('not_vibe');
  return { id, name: shownName(name), version, setupRequired: setupRequired === true, address };
}

function said(b: Buffer): Record<string, unknown> {
  try {
    const m: unknown = JSON.parse(b.toString());
    if (isObject(m)) return m as Record<string, unknown>;
  } catch { /* no JSON */ }
  throw new AddressError('not_vibe');
}

/* ----------------------------- the search ----------------------------- */

/** `this-pc`: the server is on this very computer. `unreachable`: it answers the search, but its web port can't be reached. */
export type FoundState = 'checking' | 'ready' | 'this-pc' | 'not-set-up' | 'unreachable';
export interface FoundServer { id: string; name: string; version: string; /** null: it was typed, and /system/info doesn't say it. */ protocol: number | null; address: string; port: number; url: string; state: FoundState }
export interface ServerSearch {
  /** The one that has answered first comes first. Two addresses of one server are two of them. */
  found(): FoundServer[];
  /** How long it has been searching, in ms. */
  since(): number;
  /** Begins anew, at once. What is found stays. */
  ask(): void;
  stop(): void;
}

/** What this program calls itself in its questions: another word at each start, and the same one by each of its network cards. */
const asker = newId();

interface Known {
  server: FoundServer;
  /** Another server is at its address. */
  isAnother: boolean;
  gone: NodeJS.Timeout | undefined;
  again: NodeJS.Timeout | undefined;
}

/**
 * `how`: 'page', while somebody looks at what is found. 'quiet': only so that the server can name this computer, and nothing is looked up. 'paired': only the server
 * with the id `serverId`, which isn't told the computer's name. `onChange`: found() has become another list.
 */
export function searchServers({ how, name, serverId, onChange, cards = homeCards, port = SEARCH_PORT, ...o }: {
  how: 'page' | 'quiet' | 'paired'; name?: string; serverId?: string; onChange?: () => void; cards?: () => Card[]; port?: number; timing?: Partial<typeof searchTiming>;
}): ServerSearch {
  const timing = { ...searchTiming, ...o.timing };
  const question = questionBytes(how === 'paired' ? { asker, id: serverId } : { asker, name });
  /** By id, address and port. */
  const known = new Map<string, Known>();
  /** Those that a paired worker has heard since its last question when there was no place for one more. null: it has had its turn. */
  const late = new Map<string, [answer: Answer, address: string] | null>();
  /** Those whose answers are waited for, and what closes each. */
  const sockets = new Map<dgram.Socket, NodeJS.Timeout>();
  const stopped = new AbortController();
  let next: NodeJS.Timeout | undefined;
  let begun = 0;

  const list = () => [...known.values()].filter((one) => !one.isAnother).map((one) => one.server);

  /** Its state is known now. */
  const look = async (key: string, one: Known) => {
    one.again = setTimeout(look, timing.infoAgainMs, key, one).unref();
    const info = await askInfo(one.server.url, timing.askInfoMs, { stop: stopped.signal }).catch(() => null);
    if (known.get(key) !== one) return; // it is gone, or this search is over
    const wasAnother = one.isAnother;
    one.isAnother = !!info && info.id !== one.server.id;
    const isNew = update(one, { state: !info ? 'unreachable' : info.setupRequired ? 'not-set-up' : 'ready' });
    if (one.isAnother ? !wasAnother : wasAnother || isNew) onChange?.();
    letLateIn();
  };
  /** Whether something of it is another now. */
  const update = (one: Known, now: Partial<FoundServer>): boolean => {
    const isNew = Object.entries(now).some(([what, value]) => one.server[what as keyof FoundServer] !== value);
    if (isNew) one.server = { ...one.server, ...now };
    return isNew;
  };

  /** (Without telling.) */
  const drop = (key: string, { gone, again }: Known) => {
    clearTimeout(gone);
    clearTimeout(again);
    known.delete(key);
  };
  const forget = (key: string, one: Known) => {
    drop(key, one);
    if (!one.isAnother && !stopped.signal.aborted) onChange?.();
  };

  const saysOf = ({ name, version, v }: Answer) => ({ name, version, protocol: v });
  const add = (key: string, answer: Answer, address: string) => {
    const { origin } = new URL(`http://${address}:${answer.port}`);
    const one: Known = { server: { id: answer.id, ...saysOf(answer), address, port: answer.port, url: origin, state: isThisComputer(address) ? 'this-pc' : 'checking' }, isAnother: false, gone: undefined, again: undefined };
    one.gone = setTimeout(forget, timing.goneMs, key, one).unref();
    known.set(key, one);
    if (one.server.state === 'checking') void look(key, one);
    onChange?.();
  };
  /** Those among which a place has to become free before there is one at this address. null: there is one. */
  const fullOf = (address: string) => {
    const here = [...known].filter(([, { server }]) => server.address === address);
    return here.length >= MOST_AT_ADDRESS ? here : known.size >= MOST_SERVERS ? [...known] : null;
  };
  /**
   * Others can answer too. So that a paired worker's server is found all the same, whoever is late gets the place of one that has turned out not to be it, or else of
   * the one that was there first. Which one is right, only the server's proof shows.
   */
  const letLateIn = () => {
    for (const [key, who] of late) {
      if (!who) continue;
      const full = fullOf(who[1]);
      const goes = full && (full.find(([, one]) => one.isAnother || one.server.state === 'unreachable') ?? (full.some(([, { server }]) => server.state === 'checking') ? null : full[0]));
      if (full && !goes) continue;
      if (goes) drop(...goes);
      late.set(key, null);
      add(key, ...who);
    }
  };

  const hear = (answer: Answer, address: string) => {
    const key = `${answer.id} ${address}:${answer.port}`;
    const one = known.get(key);
    if (one) {
      clearTimeout(one.gone);
      one.gone = setTimeout(forget, timing.goneMs, key, one).unref();
      if (update(one, saysOf(answer)) && !one.isAnother) onChange?.();
    } else if (!fullOf(address)) add(key, answer, address);
    // (No more of them either: each one costs a request as well.)
    else if (how === 'paired' && !late.has(key) && late.size < MOST_SERVERS) {
      late.set(key, [answer, address]);
      letLateIn();
    }
  };

  const close = (socket: dgram.Socket) => {
    clearTimeout(sockets.get(socket));
    sockets.delete(socket);
    socket.close();
  };
  /** By a socket of its own for each card and each question. With a port of its own choice Windows would ask the person whether that may be opened. */
  const askBy = ({ address, broadcast }: Card) => {
    const socket = dgram.createSocket('udp4').unref();
    sockets.set(socket, setTimeout(close, timing.listenMs, socket).unref());
    // (A card that has gone meanwhile, or can't send, is left out this time.)
    socket.on('error', () => {});
    socket.on('message', (b, from) => {
      if (how === 'quiet' || from.port !== port || !isLocalAddress(from.address)) return;
      const answer = readAnswer(b);
      if (answer && (how !== 'paired' || answer.id === serverId)) hear(answer, from.address);
    });
    socket.bind(0, address, () => {
      socket.setBroadcast(true);
      socket.send(question, port, broadcast, () => {});
    });
  };

  /** `asked`: how often before this time, and `forMs`: for how long. */
  const ask = (asked: number, forMs: number) => {
    late.clear();
    for (const card of cards()) askBy(card);
    const pause = how === 'quiet' ? timing.quietMs : !asked ? timing.againMs : how === 'paired' && forMs >= timing.busyMs ? timing.restMs : timing.everyMs;
    next = setTimeout(ask, pause, asked + 1, forMs + pause).unref();
  };
  const begin = () => {
    if (stopped.signal.aborted) return;
    clearTimeout(next);
    begun = performance.now();
    ask(0, 0);
  };
  begin();
  return {
    found: list,
    since: () => performance.now() - begun,
    ask: begin,
    stop: () => {
      stopped.abort();
      clearTimeout(next);
      late.clear();
      for (const socket of [...sockets.keys()]) close(socket);
      for (const [key, one] of [...known]) forget(key, one);
    },
  };
}

/* ----------------------------- what people type ----------------------------- */

/**
 * The addresses that somebody can mean, one after the other. Path and sign-in are cut off, so a page can be pasted. `\\NAS` is how Windows writes a computer.
 * Without http:// and a port it is the port that Vibe has by itself, then the usual one of the web.
 */
function meant(typed: string): URL[] {
  const [, scheme = '', rest] = /^(https?:\/\/)?(.*)$/is.exec(typed.trim())!;
  const [, authority, path] = /^([^\\/?#]*)(.*)$/s.exec(scheme ? rest : rest.replace(/^[\\/]{2}/, ''))!;
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  // (http//nas, http:/nas and htp://nas: what stands before it isn't the computer.)
  if (!host || host.endsWith(':') || (!scheme && /^[\\/]{2}/.test(path))) throw new AddressError('bad_address');
  const ports = scheme || /:\d+$/.test(host) ? [''] : [':8484', ':80'];
  let urls: URL[];
  try {
    urls = ports.map((port) => new URL(`${scheme || 'http://'}${host}${port}`));
  } catch {
    throw new AddressError('bad_address');
  }
  // One that is too short, or has a zero before a number, becomes the address of another computer there: 192.168.1 is 192.168.0.1. With a dot too many it stays as
  // it is, and would be looked up like a name.
  const { hostname } = urls[0];
  if (/^[\d.]+$/.test(hostname) && !(net.isIPv4(hostname) && host.replace(/:\d+$/, '') === hostname)) throw new AddressError('bad_address');
  if (hostname === 'localhost') for (const url of urls) url.hostname = '127.0.0.1';
  return urls;
}

/** The home addresses of a name that somebody has typed. Throws AddressError. */
const addressesOf = (name: string) => new Promise<dns.LookupAddress[]>((resolve, reject) => {
  const late = setTimeout(() => reject(new AddressError('not_found')), searchTiming.lookUpMs);
  homeLookup(name, { all: true }, (e, addresses) => {
    clearTimeout(late);
    if (e) reject(e instanceof AddressError ? e : new AddressError('not_found'));
    else resolve(addresses as dns.LookupAddress[]);
  });
});

/** The server at an address that somebody has typed. Throws AddressError. */
export async function serverAt(typed: string): Promise<FoundServer> {
  const urls = meant(typed);
  const host = urls[0].hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) && !isLoopback(host) && !isHomeAddress(host)) throw new AddressError('not_home');
  // Once for both ports, and before the time of either begins.
  const addresses = net.isIP(host) ? [] : await addressesOf(host);
  const lookup: net.LookupFunction = (_name, { all }, found) => (all ? found(null, addresses) : found(null, addresses[0].address, addresses[0].family));
  let why: AddressError | null = null;
  for (const { origin, port, protocol } of urls) {
    try {
      const { address, setupRequired, ...info } = await askInfo(origin, searchTiming.askInfoMs, { lookup });
      return { ...info, protocol: null, address, port: Number(port) || (protocol === 'https:' ? 443 : 80), url: origin, state: isThisComputer(address) ? 'this-pc' : setupRequired ? 'not-set-up' : 'ready' };
    } catch (e) {
      if (!(e instanceof AddressError)) throw e;
      // (What answers at one of the two ports says more than silence at the other.)
      if (why?.code !== 'not_vibe') why = e;
    }
  }
  throw why!;
}
