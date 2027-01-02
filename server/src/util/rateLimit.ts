/**
 * Request rate limiting for the whole HTTP API (@fastify/rate-limit, registered in app.ts before every route).
 *
 * A ceiling, not a throttle: generous enough for a home screen of posters, a few streams at once (HLS segments), seek
 * previews and admin dashboards that poll, and low enough to stop a runaway client or someone hammering file and
 * stream endpoints. Counted per signed-in device (its token) or, without one, per address, so a household behind one
 * router isn't one bucket. Requests from this computer itself (the tray app, a worker on the same machine, a local
 * reverse proxy without a trusted-proxy entry) and what remote workers do for their films are not limited.
 * MEDIAMAX_RATE_LIMIT sets requests per minute (0 = off).
 */
import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { RateLimitPluginOptions } from '@fastify/rate-limit';
import { extractToken } from '../http.js';
import { JELLYFIN_PATH, parseJellyfinAuth } from '../services/jellyfin/clientAuth.js';
import { jellyfinEnabled } from '../services/jellyfin/settings.js';
import { HttpError } from './errors.js';
import { limitAddress } from './lockout.js';

export const DEFAULT_RATE_LIMIT = 1200;

/** Requests per minute per client; 0 turns limiting off. */
export function rateLimitPerMinute(env: string | undefined = process.env.MEDIAMAX_RATE_LIMIT): number {
  if (env === undefined || env.trim() === '') return DEFAULT_RATE_LIMIT;
  const n = Number(env);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_RATE_LIMIT;
}

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+)$/;
export const isLoopback = (ip: string | undefined | null) => !!ip && LOOPBACK.test(ip);

/**
 * Jellyfin's website files: a cold load fetches hundreds of them. Not ConfigurationPages, an API route under the same
 * folder that reads a token (token guesses there must count).
 */
const JELLYFIN_WEB_PATH = /^\/jellyfin\/web\/(?!configurationpages?(?:[/?]|$))/i;

/** A worker's line, report, line test, films and uploads. All else there counts, as a computer that asks to join. */
const WORKER_AT_WORK = /^\/api\/v1\/workers\/(?:connect|report|line|media|out)(?:[/?]|$)/;

const tokenHash = (token: string) => crypto.createHash('sha256').update(token).digest('base64url').slice(0, 22);

/** Hashes of session tokens that signed in successfully: only those get a bucket of their own. */
const knownTokens = new Set<string>();
export function rememberValidToken(token: string | null | undefined) {
  if (!token) return;
  if (knownTokens.size >= 20_000) knownTokens.clear();
  knownTokens.add(tokenHash(token));
}

/**
 * The bucket a request counts against: its token (hashed, never stored as is) once that token has been seen to
 * work, else its address (an IPv6 client by its /64, as the sign-in limits count it). A made-up token per request
 * therefore can't buy a fresh bucket each time, nor can a new address from the same /64.
 */
export function clientKey(req: FastifyRequest): string {
  // Jellyfin apps send their token their own way (MediaBrowser header, X-Emby-Token, api_key).
  const token = (JELLYFIN_PATH.test(req.url) ? parseJellyfinAuth(req).token : extractToken(req)) ?? (typeof req.headers['x-worker-key'] === 'string' ? req.headers['x-worker-key'] : null);
  const h = token ? tokenHash(token) : null;
  return h && knownTokens.has(h) ? `t:${h}` : `ip:${limitAddress(req.ip)}`;
}

export function rateLimitOptions(max = rateLimitPerMinute()): RateLimitPluginOptions {
  return {
    global: true,
    max,
    timeWindow: 60_000,
    keyGenerator: clientKey,
    // Workers stream a film in and upload its segments with an unguessable per-run token; several jobs at a worker's
    // full speed can reach the ceiling on their own.
    allowList: (req) => isLoopback(req.ip) || WORKER_AT_WORK.test(req.url) || (JELLYFIN_WEB_PATH.test(req.url) && jellyfinEnabled()),
    errorResponseBuilder: (_req, ctx) => new HttpError(429, `Too many requests: try again in ${ctx.after}`, 'rate_limited'),
  };
}
