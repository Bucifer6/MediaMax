import type { FastifyRequest } from 'fastify';
import { forbidden } from './errors.js';

/**
 * True when a browser sent this request on behalf of another website (fetch from a page on another origin, or a
 * sandboxed frame). Native apps send no Origin; the web app and the TV wrappers load from the server itself.
 *
 * Routes that trust the home network instead of a credential (profile picker, passwordless profiles, DLNA) refuse
 * such requests: otherwise any web page a person on the LAN opens could sign in as a profile and read the token.
 */
export function isCrossSiteBrowserRequest(req: FastifyRequest): boolean {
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
