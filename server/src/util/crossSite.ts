import net from 'node:net';
import type { FastifyRequest } from 'fastify';
import { getSettings } from '../services/settings.js';
import { isLocalAddress } from './net.js';
import { forbidden } from './errors.js';

/**
 * True when a browser sent this request on behalf of another website (fetch from a page on another origin, or a
 * sandboxed frame). Native apps send no Origin; the web app and the TV wrappers load from the server itself.
 *
 * Routes that trust the home network instead of a credential (profile picker, passwordless profiles, DLNA) refuse
 * such requests: otherwise any web page a person on the LAN opens could sign in as a profile and read the token.
 */
function isCrossSiteBrowserRequest(req: FastifyRequest): boolean {
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site') return true;
  // The browser's own verdict, also right behind a reverse proxy that rewrites Host.
  if (site === 'same-origin') return false;
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return false;
  if (origin === 'null') return true;
  try {
    const o = new URL(origin);
    // Through the same scheme, so a default port written out in Host ("example.com:443") still matches.
    const same = (h: unknown) => typeof h === 'string' && !!h && o.host === new URL(`${o.protocol}//${h}`).host;
    return !same(req.headers.host) && !same(req.host); // req.host: X-Forwarded-Host from a trusted proxy
  } catch {
    return true;
  }
}

export function assertNotCrossSite(req: FastifyRequest) {
  if (isCrossSiteBrowserRequest(req)) throw forbidden('Not available to other websites');
}

// Names only a home network resolves: a website can't own one, so a page under one is no DNS-rebound attacker.
const LOCAL_NAME = /^(localhost|[\w-]+)$|\.(local|lan|home|internal|home\.arpa|localdomain|intranet|fritz\.box)$/i;

/**
 * True when every name the request was addressed to is an IP address, a home-network name or the configured public
 * address. A page whose own name an attacker re-pointed at the server (DNS rebinding) passes the same-origin checks
 * above, but carries the attacker's name in Host.
 */
function addressedToThisServer(req: FastifyRequest): boolean {
  let publicHost: string | null = null;
  try {
    const url = getSettings().publicUrl;
    publicHost = url ? new URL(url).hostname.toLowerCase() : null;
  } catch {
    publicHost = null;
  }
  return [req.headers.host, req.host].every((h) => {
    if (typeof h !== 'string' || !h) return true;
    const name = h.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    return !name || net.isIP(name) !== 0 || LOCAL_NAME.test(name) || name === publicHost;
  });
}

/** Routes that trust the home network instead of a credential: not for other websites, nor for rebound names. */
/**
 * A client on the home network that opened the server by its address there, a home-network name or its public
 * address, from the server's own page: the person setting it up, never a page a DNS-rebinding attacker controls.
 */
export function isOpenedOnHomeNetwork(req: FastifyRequest): boolean {
  return !isCrossSiteBrowserRequest(req) && isLocalAddress(req.ip) && addressedToThisServer(req);
}

export function isLanTrustedRequest(req: FastifyRequest): boolean {
  // Only a client on the home network is trusted, and a rebound page always runs in one: a client from outside keeps
  // whatever name it used (the trust doesn't apply to it anyway).
  return !isCrossSiteBrowserRequest(req) && (!isLocalAddress(req.ip) || addressedToThisServer(req));
}
