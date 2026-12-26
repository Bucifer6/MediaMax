/**
 * Jellyfin apps: Quick Connect. The app asks for a code (`Initiate`), shows it, and polls with the secret it got back
 * (`Connect`); someone signed in to Vibe types the code (web /link page, or `QuickConnect/Authorize` from another
 * Jellyfin app) and approves it; the app then trades its secret for a session (`AuthenticateWithQuickConnect`), signed
 * in as whoever approved, a profile included. Modelled on Vibe's link codes (services/auth.ts `requestLinkCode`,
 * `LINK_GUESS_LIMITS`), with its own store and its own wrong-guess counters.
 */
import crypto from 'node:crypto';
import type { AuthResponse, DeviceInfo } from '@mediamax/shared';
import { issueToken, type AuthContext } from '../auth.js';
import { getBranding } from '../branding.js';
import { forbidden, HttpError, notFound, retryLater, unauthorized } from '../../util/errors.js';
import { limitAddress, sweepExpired, type Failure } from '../../util/lockout.js';
import { isLocalAddress } from '../../util/net.js';
import { securityEvent } from '../../util/securityLog.js';
import { jfDevice, type JfClient } from './clientAuth.js';

interface JfQuickConnectResult {
  Authenticated: boolean;
  Secret: string;
  Code: string;
  DeviceId: string;
  DeviceName: string;
  AppName: string;
  AppVersion: string;
  DateAdded: string;
}

interface Pending {
  code: string;
  secret: string;
  device: Partial<DeviceInfo>;
  client: JfClient;
  ip: string | null;
  createdAt: number;
  expiresAt: number;
  approvedUserId?: string;
  /** The account `approvedUserId` belongs to (its owner for a profile). */
  approvedAccountId?: string;
}

const TTL_MS = 10 * 60000;
const LIMITS = { perIp: 5, total: 1000 };
const GUESS_LIMITS = { perAccount: 10, perAddress: 30, windowMs: 10 * 60000 };

/** By secret. */
const pending = new Map<string, Pending>();
const misses = new Map<string, Failure>();

/** Tests only. */
export function _resetQuickConnect() {
  pending.clear();
  misses.clear();
}

function requireEnabled() {
  if (!getBranding().features.linkCodes) throw forbidden('Quick Connect is turned off');
}

function sweep() {
  const now = Date.now();
  for (const [k, p] of pending) if (p.expiresAt <= now) pending.delete(k);
}

const result = (p: Pending): JfQuickConnectResult => ({
  Authenticated: !!p.approvedUserId,
  Secret: p.secret,
  Code: p.code,
  DeviceId: p.device.deviceId ?? '',
  DeviceName: p.client.device,
  AppName: p.client.client,
  AppVersion: p.client.version,
  DateAdded: new Date(p.createdAt).toISOString(),
});

const drawCode = () => String(crypto.randomInt(1_000_000)).padStart(6, '0');

export function qcInitiate(c: JfClient, ip: string | null): JfQuickConnectResult {
  requireEnabled();
  sweep();
  const busy = () => new HttpError(429, 'Too many devices are waiting for Quick Connect. Try again in a few minutes.', 'rate_limited');
  if (pending.size >= LIMITS.total) throw busy();
  // Per address as the sign-in limits count it (an IPv6 client by its /64).
  if (ip && [...pending.values()].filter((p) => !p.approvedUserId && p.ip && limitAddress(p.ip) === limitAddress(ip)).length >= LIMITS.perIp) throw busy();
  const used = new Set([...pending.values()].map((p) => p.code));
  let code = drawCode();
  while (used.has(code)) code = drawCode();
  const now = Date.now();
  const p: Pending = {
    code, secret: crypto.randomBytes(32).toString('hex').toUpperCase(), device: jfDevice(c), client: c, ip: ip ?? null,
    createdAt: now, expiresAt: now + TTL_MS,
  };
  pending.set(p.secret, p);
  return result(p);
}

function live(secret: string): Pending {
  const p = pending.get(String(secret ?? ''));
  if (!p) throw notFound('Unknown or expired Quick Connect request');
  if (p.expiresAt <= Date.now()) {
    pending.delete(p.secret);
    throw notFound('Unknown or expired Quick Connect request');
  }
  return p;
}

/** Polled by the app; doesn't consume the request. */
export function qcState(secret: string): JfQuickConnectResult {
  requireEnabled();
  return result(live(secret));
}

/** The request waiting for this code; a miss counts against the account and the address. */
function waiting(ctx: AuthContext, code: string, ip: string | null): Pending {
  requireEnabled();
  if (ctx.viaUrlToken || ctx.deviceRowId.startsWith('apikey:')) throw forbidden('Sign in on a device to do this');
  const keys: [string, number][] = [[`qc:${ctx.user.parentUserId || ctx.user.id}`, GUESS_LIMITS.perAccount]];
  if (ip) keys.push([`qc@${limitAddress(ip)}`, GUESS_LIMITS.perAddress]);
  const now = Date.now();
  for (const [key, limit] of keys) {
    const f = misses.get(key);
    if (f && f.until > now && f.n >= limit) {
      securityEvent('AUTH_LOCKED', ip, { account: key });
      throw retryLater(429, 'Too many wrong codes. Wait a few minutes and try again.', 'rate_limited', (f.until - now) / 1000);
    }
  }
  const c = String(code ?? '').trim();
  const p = [...pending.values()].find((x) => x.code === c && x.expiresAt > now && !x.approvedUserId);
  if (p) return p;
  for (const [key] of keys) {
    const f = misses.get(key);
    if (!f || f.until < now) {
      sweepExpired(misses);
      misses.set(key, { n: 1, until: now + GUESS_LIMITS.windowMs });
    } else f.n++;
  }
  throw notFound('That code is invalid or has expired');
}

/** What is about to be signed in, shown before approving (a code can arrive in a link someone else sent). */
export function qcPreview(ctx: AuthContext, code: string, ip: string | null) {
  const p = waiting(ctx, code, ip);
  return {
    deviceName: p.device.deviceName ?? '',
    appName: p.client.client,
    homeNetwork: isLocalAddress(p.ip),
    sameNetwork: !!p.ip && p.ip === (ip ?? null),
    requestedAt: new Date(p.createdAt).toISOString(),
  };
}

/** Signs the waiting app in as `ctx.user` (a profile session signs it in to that profile). */
export function qcApprove(ctx: AuthContext, code: string, ip: string | null): { deviceName: string } {
  const p = waiting(ctx, code, ip);
  p.approvedUserId = ctx.user.id;
  p.approvedAccountId = ctx.user.parentUserId || ctx.user.id;
  return { deviceName: p.device.deviceName ?? '' };
}

/** An account (its profiles included) or one profile was signed out everywhere: approvals not yet used end too. */
export function qcRevoke(userId: string) {
  for (const [k, p] of pending) if (p.approvedUserId === userId || p.approvedAccountId === userId) pending.delete(k);
}

/** Once, after approval: the app's session. */
export function qcRedeem(secret: string, ip: string | null): AuthResponse {
  requireEnabled();
  const p = live(secret);
  if (!p.approvedUserId) throw unauthorized('Quick Connect request not yet approved');
  pending.delete(p.secret);
  return issueToken(p.approvedUserId, p.device, ip ?? undefined);
}
