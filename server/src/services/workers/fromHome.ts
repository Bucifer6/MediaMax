/**
 * Whether a computer that asks to join, or that was approved, comes from the home network, and by itself. (Workers that were paired by the command come from
 * anywhere.)
 */
import os from 'node:os';
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../../util/errors.js';
import { isHomeAddress, plainAddress } from '../../util/net.js';
import { isLoopback } from '../../util/rateLimit.js';
import { detectInstall } from '../updates.js';

/** `via`: the proxy that has passed it on and is believed. `place`: 'unknown' in a container, which doesn't see for sure where somebody comes from. */
export interface Caller { address: string; via: string | null; place: 'home' | 'unknown' }

/** Any of these says that somebody has passed the request on. */
const PASSED_ON = ['x-forwarded-for', 'x-real-ip', 'forwarded', 'via', 'cf-connecting-ip', 'true-client-ip'];

const inContainer = () => detectInstall() === 'docker' || !!process.env.KUBERNETES_SERVICE_HOST;

/** In one form, so that two can be compared: no zone, and an IPv4 address as such. */
const bare = (ip: string) => plainAddress(ip.replace(/%.*$/, '').toLowerCase());
const isOwnAddress = (ip: string) => isLoopback(ip) || Object.values(os.networkInterfaces()).some((addresses) => addresses?.some(({ address }) => bare(address) === bare(ip)));

const refused = (code: string, message: string) => new HttpError(403, message, code);

/**
 * Who asks. Throws when it isn't another computer on the home network. This computer is known by its addresses, also when a proxy has passed it on. In a container
 * only loopback says so, for there everybody can arrive with the container's own address. VIBE_PAIR_THIS_COMPUTER=1, for tests only, lets this computer in as well.
 */
export function whoAsks(req: FastifyRequest): Caller {
  if (req.headers.origin !== undefined) throw refused('web_page', 'A web page can\'t ask for this, only the program Vibe Worker.');
  const passedOn = PASSED_ON.some((name) => req.headers[name] !== undefined);
  // (`ips`: whoever has connected, then whom it stands for, as far as each is believed. With one alone it isn't believed, or it names nobody.)
  if (passedOn && (req.ips?.length ?? 0) < 2) {
    throw refused('proxied', 'This came through a proxy that Vibe doesn\'t trust, or that doesn\'t say for whom. Connect straight to the server, or add the proxy in Admin → Network.');
  }
  const address = plainAddress(req.ip ?? '');
  const via = passedOn ? plainAddress(req.socket.remoteAddress ?? '') : null;
  const contained = inContainer();
  if (isOwnAddress(address)) {
    if (process.env.MEDIAMAX_PAIR_THIS_COMPUTER === '1') return { address, via, place: 'home' };
    if (!contained || isLoopback(address)) throw refused('this_computer', 'This is the computer that Vibe runs on. It converts films already.');
  }
  if (!isHomeAddress(req.ip)) throw refused('not_home', `Only computers on the home network can help. The server sees this one at ${address || 'an unknown address'}.`);
  return { address, via, place: contained ? 'unknown' : 'home' };
}

/**
 * Whether somebody in between has passed this line on without a word: the worker says its own `port`, and another one has connected. In a container that is always
 * so, and a proxy that names the worker isn't one of those (whoAsks has refused it if it isn't believed).
 */
export function throughSomebody(req: FastifyRequest, port: unknown): boolean {
  if (inContainer() || req.headers['x-forwarded-for'] !== undefined) return false;
  return typeof port !== 'number' || port !== req.socket.remotePort;
}
