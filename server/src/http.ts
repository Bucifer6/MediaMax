import { securityEvent } from './util/securityLog.js';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DeviceInfo } from '@mediamax/shared';
import { authenticate, authenticateApiKey, noteAppVersion, type AuthContext } from './services/auth.js';
import { forbidden, HttpError, unauthorized } from './util/errors.js';
import { rememberValidToken } from './util/rateLimit.js';
import { asStoreClient, isStoreApp, isStoreClient, storeBlockedPath } from './services/storeClient.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

/**
 * A client header by its short name (e.g. `device-id`): `X-Kinora-<name>` wins, the original `X-MediaMax-<name>` is
 * still accepted (older clients, scripts and integrations keep working).
 */
export function clientHeader(req: Pick<FastifyRequest, 'headers'>, name: string): string | undefined {
  for (const prefix of ['x-kinora-', 'x-mediamax-']) {
    const v = req.headers[prefix + name];
    const s = Array.isArray(v) ? v[0] : v;
    if (typeof s === 'string' && s) return s;
  }
  return undefined;
}

/** True when the request comes from a store app (services/storeClient.ts), signed in or not (Help, /system/info). */
export function isStoreRequest(req: FastifyRequest): boolean {
  if (req.auth) return isStoreClient(req.auth.user);
  return isStoreApp(clientHeader(req, 'store'), clientHeader(req, 'platform'));
}

function headerToken(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7).trim();
  return clientHeader(req, 'token') ?? null;
}

export function extractToken(req: FastifyRequest): string | null {
  const q = (req.query as Record<string, unknown> | undefined)?.token;
  return headerToken(req) ?? (typeof q === 'string' && q ? q : null);
}

export async function authHook(req: FastifyRequest) {
  // Repeated headers/params arrive as arrays: only a single string is a key (anything else falls back to token auth).
  const h = req.headers['x-api-key'];
  const q = (req.query as Record<string, unknown> | undefined)?.api_key;
  const apiKey = typeof h === 'string' && h ? h : typeof q === 'string' && q ? q : undefined;
  const token = apiKey ? null : extractToken(req);
  req.auth = apiKey ? authenticateApiKey(apiKey) : authenticate(token);
  if (req.auth && token) rememberValidToken(token);
  if (req.auth && token && headerToken(req)) noteAppVersion(req.auth, clientHeader(req, 'version'));
  // A token in the address (<video>, <img>, downloads, Cast) only opens media, whatever kind of token it is, and so
  // does a media token (`mmd_`/`mmu_`) wherever it comes, a header included (owner, 2026-12-11): reads only (anything
  // else is refused here, before the route runs), never as an administrator, and no JSON answers (addressTokenGuard).
  // Session tokens in headers are full sessions.
  if (req.auth && token && (req.auth.viaUrlToken || !headerToken(req))) {
    if (req.method === 'GET' || req.method === 'HEAD') req.auth = { ...req.auth, viaUrlToken: true, inAddress: true };
    else if (req.method === 'OPTIONS') req.auth = null; // a CORS preflight carries no credential of its own
    else throw new HttpError(403, MEDIA_ONLY, 'url_token_media_only');
  }
  // A store app (App Store, Google Play, Amazon): its user is marked for this request, so plugins, external sources,
  // IPTV provider accounts and the playlist import stay out of what it gets (services/storeClient.ts).
  if (req.auth && isStoreApp(clientHeader(req, 'store'), clientHeader(req, 'platform') ?? req.auth.device.platform)) {
    req.auth = { ...req.auth, user: asStoreClient(req.auth.user) };
  }
  if (storeBlockedPath(req.url) && isStoreApp(clientHeader(req, 'store'), clientHeader(req, 'platform') ?? req.auth?.device.platform)) {
    throw forbidden(NOT_IN_STORE_APP);
  }
  // A wrong API key is a guessing attempt worth banning for; expired session tokens are normal and are not logged.
  if (apiKey && !req.auth) securityEvent('AUTH_FAIL', req.ip, { reason: 'api_key' });
}

const NOT_IN_STORE_APP = 'Not available in this app';
const MEDIA_ONLY = 'A media token or a token in the address only opens media; send a session in the Authorization header';

/** onSend: an API answer (JSON) to a media-only token is refused, so a leaked media link can't read the account. */
export async function addressTokenGuard(req: FastifyRequest, reply: FastifyReply, payload: unknown) {
  if (!req.auth?.inAddress || reply.statusCode >= 300 || !String(reply.getHeader('content-type') ?? '').includes('json')) return payload;
  reply.code(403).type('application/json; charset=utf-8');
  return JSON.stringify({ error: 'url_token_media_only', message: MEDIA_ONLY, statusCode: 403 });
}

export function requireUser(req: FastifyRequest): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/**
 * The signed-in user for routes that decide inside the handler what an administrator may do (manage everyone's
 * requests, podcasts, smart collections, segment markers, devices, streams). A media-URL token is enough to stream,
 * not to run the server (see requireAdmin), so behind one an administrator acts as an ordinary user here.
 */
export function requireActingUser(req: FastifyRequest): AuthContext {
  const ctx = requireUser(req);
  return ctx.viaUrlToken && ctx.user.isAdmin ? { ...ctx, user: { ...ctx.user, isAdmin: false } } : ctx;
}

/** Profile edits accept signed-in users and integration keys, but never a credential from a media URL. */
export function requireProfileEditor(req: FastifyRequest): AuthContext {
  const ctx = requireUser(req);
  if (ctx.viaUrlToken) throw forbidden('Sign in to edit a profile');
  return ctx;
}

/**
 * Account-level actions (security, API keys, device linking, managing profiles): the account owner's own session
 * only, never a profile session, even when the owner is an administrator.
 */
export function requireAccountOwner(req: FastifyRequest): AuthContext {
  const a = requireUser(req);
  if (a.user.parentUserId) throw new HttpError(403, 'Switch to the account owner\'s profile to do this', 'profile_session');
  return a;
}

/**
 * Credential-level actions (approving device links, two-factor, API keys, password/PIN): the account owner signed in
 * on a real device. An API key acts as its owner for integrations, but must never mint sessions, manage keys or lock
 * the owner out with 2FA.
 */
export function requireDeviceSession(req: FastifyRequest): AuthContext {
  const a = requireAccountOwner(req);
  if (a.deviceRowId.startsWith('apikey:')) throw new HttpError(403, 'API keys cannot do this; sign in on a device', 'api_key_not_allowed');
  if (a.viaUrlToken) throw new HttpError(403, 'Sign in on a device to do this', 'api_key_not_allowed');
  return a;
}

/**
 * Admin actions on accounts and credentials (creating users, passwords, PINs, admin rights, removing 2FA, deleting
 * users, invites): an administrator signed in on a real device. An admin's API key can run the server, but a leaked
 * key must not be able to take over or lock out accounts.
 */
export function requireAdminDevice(req: FastifyRequest): AuthContext {
  const a = requireAdmin(req);
  if (a.deviceRowId.startsWith('apikey:') || a.viaUrlToken) throw new HttpError(403, 'API keys cannot change accounts or credentials; sign in on a device', 'api_key_not_allowed');
  return a;
}

/**
 * Administrator access. A media-URL token (`?token=mmd_…`, `mmu_…`) is enough to stream, not to run the server: it
 * leaks through Cast receivers, external players, proxy logs and browser history, so it reaches an admin route only
 * where the route opts in with `mediaUrl` (a file the browser opens by URL: a backup download, a plugin's admin page).
 */
export function requireAdmin(req: FastifyRequest, opts: { mediaUrl?: boolean } = {}): AuthContext {
  const a = requireUser(req);
  if (!a.user.isAdmin) throw forbidden('Administrator access required');
  if (a.viaUrlToken && !(opts.mediaUrl && (req.method === 'GET' || req.method === 'HEAD'))) {
    throw new HttpError(403, 'Sign in on a device to do this', 'api_key_not_allowed');
  }
  return a;
}

export function deviceFromRequest(req: FastifyRequest, body: Partial<DeviceInfo> = {}): Partial<DeviceInfo> {
  const h = req.headers;
  const ua = String(h['user-agent'] ?? '');
  // Body fields are untyped JSON: only strings count (an object would otherwise reach the database).
  body = Object.fromEntries(Object.entries(body ?? {}).filter(([k, v]) => !['deviceId', 'deviceName', 'platform', 'appVersion'].includes(k) || typeof v === 'string'));
  return {
    deviceId: body.deviceId ?? clientHeader(req, 'device-id'),
    deviceName: body.deviceName ?? clientHeader(req, 'device-name') ?? guessDevice(ua),
    platform: body.platform ?? (clientHeader(req, 'platform') as DeviceInfo['platform'] | undefined) ?? 'web',
    appVersion: body.appVersion ?? clientHeader(req, 'version'),
  };
}

function guessDevice(ua: string): string {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  // Language-neutral ("Chrome · Windows"): the name is stored once and read in every interface language.
  return os ? `${browser} · ${os}` : browser;
}

/** Client address as resolved by Fastify's trusted-proxy rules (never the raw, spoofable header). */
export const remoteAddr = (req: FastifyRequest) => req.ip ?? null;

/** What the dashboard shows about a client's connection: User-Agent, HTTP version and whether it came over HTTPS. */
export const clientHints = (req: FastifyRequest) => ({
  userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 400) : null,
  httpVersion: req.raw.httpVersion ?? null,
  secure: req.protocol === 'https',
});

export function noCache(reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
}
