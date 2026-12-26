import type { FastifyInstance } from 'fastify';
import type { CreateUserRequest, LoginRequest, PinLoginRequest, UpdateMeRequest, UpdateUserRequest } from '@mediamax/shared';
import { requireAdmin, requireAdminDevice, requireDeviceSession, requireProfileEditor, requireUser, deviceFromRequest, remoteAddr, noCache, requireActingUser } from '../http.js';
import * as auth from '../services/auth.js';
import * as oidc from '../services/oidc.js';
import * as invites from '../services/invites.js';
import * as passwordLinks from '../services/passwordLinks.js';
import type { AcceptInviteRequest, CreateInviteRequest, UsePasswordLinkRequest } from '@mediamax/shared';
import { getSettings } from '../services/settings.js';
import { logActivity } from '../services/activity.js';
import { stopUserSessions } from '../services/playback.js';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { badRequest, forbidden, HttpError, notFound, retryLater } from '../util/errors.js';
import { db } from '../db.js';
import { limitAddress, Pending, sweepExpired, type Failure } from '../util/lockout.js';
import { trimTrailingSlashes } from '../util/misc.js';
import { imageExtension } from '../util/sniff.js';
import { isLanTrustedRequest } from '../util/crossSite.js';

export async function saveAvatar(req: FastifyRequest, requestedUserId: string): Promise<string> {
  // The id as stored (callers pass route parameters): file names never carry request text.
  const userId = db.get<{ id: string }>('SELECT id FROM users WHERE id = ?', requestedUserId)?.id;
  if (!userId) throw notFound('User not found');
  const file = await req.file();
  if (!file) throw badRequest('No file uploaded (field "file")');
  const buf = await file.toBuffer();
  // Named by what the bytes are, not by the uploaded file name.
  const ext = imageExtension(buf);
  if (!ext) throw badRequest('Use a JPG, PNG, WebP or GIF image');
  const dir = path.join(config.dataDir, 'avatars');
  fs.mkdirSync(dir, { recursive: true });
  const base = userId.replace(/[^\w-]/g, '_');
  for (const f of fs.readdirSync(dir)) if (f.startsWith(base + '-')) fs.rmSync(path.join(dir, f), { force: true });
  const dest = path.join(dir, `${base}-${Date.now()}${ext}`);
  fs.writeFileSync(dest, buf);
  return dest;
}

/** Simple in-memory login rate limiting per IP. */
const attempts = new Map<string, Failure>();
/** Attempts from an IP still being checked (async password hashing) count until they finish. */
const pending = new Pending();
function rateLimit(ip: string | null) {
  const k = limitAddress(ip);
  const a = attempts.get(k);
  const live = a && a.until > Date.now() ? a.n : 0;
  if (live + pending.count(k) >= 10) {
    // Code `too_many_attempts` (+ retryAfter seconds): clients show it in the interface language.
    throw retryLater(429, 'Too many sign-in attempts. Try again in a few minutes.', 'too_many_attempts', live ? (a!.until - Date.now()) / 1000 : 10 * 60);
  }
}
function recordFail(ip: string | null) {
  const k = limitAddress(ip);
  const a = attempts.get(k);
  if (!a || a.until < Date.now()) {
    sweepExpired(attempts);
    attempts.set(k, { n: 1, until: Date.now() + 10 * 60000 });
  } else a.n++;
}
/**
 * Rate-limited sign-in style attempt: a rejection counts as a failure for the IP. "Now enter your two-step code" is
 * not one: the right password was given, and counting it locked out a household after ten ordinary sign-ins.
 */
export async function signInLimited<T>(ip: string | null, fn: () => Promise<T>): Promise<T> {
  rateLimit(ip);
  // The same key rateLimit counts: an IPv6 client by its /64, an IPv4-mapped one as its IPv4 address.
  return pending.run(limitAddress(ip), async () => {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof HttpError && e.code === 'totp_required')) recordFail(ip);
      throw e;
    }
  });
}

/** Request size for the sign-in routes: they answer anyone, so not the server-wide upload limit. */
export const SIGN_IN_BODY_LIMIT = 16 * 1024;

export default async function authRoutes(app: FastifyInstance) {
  const small = { bodyLimit: SIGN_IN_BODY_LIMIT };
  app.post<{ Body: LoginRequest }>('/auth/login', small, async (req) => {
    const ip = remoteAddr(req);
    // Passwordless profiles trust the home network: never on behalf of another website a LAN visitor has open.
    const lanTrusted = isLanTrustedRequest(req);
    return signInLimited(ip, () => auth.login(req.body?.username, req.body?.password, deviceFromRequest(req, req.body), ip ?? undefined, req.body?.totpCode, lanTrusted));
  });

  app.get('/auth/profiles', async (req, reply) => {
    noCache(reply);
    if (!isLanTrustedRequest(req)) return [];
    return auth.publicProfiles(remoteAddr(req));
  });

  app.post<{ Body: PinLoginRequest }>('/auth/profile-login', small, async (req) => {
    const ip = remoteAddr(req);
    rateLimit(ip);
    if (!isLanTrustedRequest(req)) throw forbidden('Not available to other websites');
    if (!req.body?.userId || typeof req.body.userId !== 'string') throw badRequest('userId required');
    return signInLimited(ip, () => auth.profileLogin(req.body.userId, req.body.pin, deviceFromRequest(req, req.body), ip ?? undefined, req.body.totpCode));
  });

  /* Single sign-on (OpenID Connect). Clients open /auth/oidc/start in a browser;
     the server redirects back to `redirect` with #token=… or #error=…. */
  app.get<{ Querystring: { redirect?: string; deviceId?: string; deviceName?: string; platform?: string; codeChallenge?: string } }>('/auth/oidc/start', async (req, reply) => {
    // One origin for both the IdP callback and the allowed token redirect.
    const base = trimTrailingSlashes(getSettings().publicUrl ?? '') || `${req.protocol}://${req.host}`;
    // A failure goes back with #error=… (as the callback does) to the app's sign-in return or this server's sign-in
    // page: fixed addresses, so nothing in the request picks where the browser goes.
    const to = oidc.isAppRedirect(req.query.redirect ?? '') ? 'kinora://oidc' : '/login';
    const back = (msg: string) => reply.redirect(`${to}#error=${encodeURIComponent(msg)}`);
    let redirect: string;
    try {
      redirect = oidc.validateRedirect(req.query.redirect || `${base}/login`, base);
    } catch {
      return back(`Single sign-on only works from ${base}`); // usually opened by another address than the Public URL
    }
    try {
      const { url, state } = await oidc.startLogin(base, redirect, deviceFromRequest(req, req.query as any), req.query.codeChallenge, remoteAddr(req));
      const secure = base.startsWith('https:') ? '; Secure' : '';
      reply.header('Set-Cookie', `mm_oidc_state=${state}; Path=/api/v1/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
      return reply.redirect(url);
    } catch (e) {
      return back(e instanceof HttpError ? e.message : 'Single sign-on failed');
    }
  });
  app.get<{ Querystring: { state?: string; code?: string; error?: string; error_description?: string } }>('/auth/oidc/callback', async (req, reply) => {
    if (req.query.error || !req.query.code || !req.query.state) {
      return reply.type('text/html').send(`<p>Sign-in was cancelled: ${String(req.query.error_description ?? req.query.error ?? 'missing code').replace(/[<>&]/g, '')}</p>`);
    }
    const cookieState = /(?:^|;\s*)mm_oidc_state=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? null;
    reply.header('Set-Cookie', 'mm_oidc_state=; Path=/api/v1/auth/oidc; HttpOnly; SameSite=Lax; Max-Age=0');
    return reply.redirect(await oidc.finishLogin(req.query.state, req.query.code, cookieState, remoteAddr(req) ?? undefined));
  });

  // Apps finish single sign-on here: the one-time code from `#code=` plus the PKCE verifier give the session token.
  app.post<{ Body: { code?: string; codeVerifier?: string } }>('/auth/oidc/exchange', small, async (req) => {
    const ip = remoteAddr(req);
    return signInLimited(ip, async () => oidc.exchangeAppCode(req.body?.code, req.body?.codeVerifier));
  });

  app.post('/auth/link/request', small, async (req) => auth.requestLinkCode(deviceFromRequest(req, (req.body ?? {}) as any), remoteAddr(req)));
  app.get<{ Querystring: { pollToken: string } }>('/auth/link/poll', async (req, reply) => {
    noCache(reply);
    return auth.pollLinkCode(req.query.pollToken);
  });
  app.get<{ Querystring: { code?: string } }>('/auth/link/preview', async (req, reply) => {
    noCache(reply);
    return auth.previewLinkCode(requireDeviceSession(req), String(req.query.code ?? ''), remoteAddr(req));
  });
  app.post<{ Body: { code: string } }>('/auth/link/approve', async (req) => auth.approveLinkCode(requireDeviceSession(req), req.body?.code, remoteAddr(req) ?? undefined));

  app.post('/auth/logout', async (req) => {
    const a = requireUser(req);
    if (a.viaUrlToken) throw forbidden('Sign in on a device to log out');
    auth.logout(a);
    return { ok: true };
  });
  // A short-lived token for media URLs (`?token=`), so clients never put their long-lived session token in a URL.
  app.get('/auth/url-token', async (req, reply) => {
    noCache(reply);
    const a = requireUser(req);
    // Only a real session or key may mint URL tokens: one URL token renewing itself would never expire.
    if (a.viaUrlToken) throw forbidden('Sign in on a device to do this');
    return { token: a.token, expiresAt: new Date(Date.now() + auth.API_URL_TOKEN_TTL_MS).toISOString() };
  });

  app.get('/auth/me', async (req, reply) => {
    noCache(reply);
    return requireUser(req).user;
  });
  // Small bodies only (preferences are capped at auth.MAX_PREFERENCES_BYTES): not the server-wide upload limit.
  app.patch<{ Body: UpdateMeRequest }>('/auth/me', { bodyLimit: 4 * auth.MAX_PREFERENCES_BYTES }, async (req) => {
    const ctx = requireProfileEditor(req);
    // Changing sign-in secrets needs a signed-in device; an API key can still edit the profile's name, avatar, etc.
    if (req.body?.password !== undefined || req.body?.pin !== undefined) requireDeviceSession(req);
    return auth.updateMe(ctx.user.id, req.body ?? {}, ctx.deviceRowId);
  });
  // Delete my account: a signed-in device (not an API key or media-URL token) and the password, or the username
  // for an account without one. Ends the account's streams and every device's sign-in with it.
  app.post<{ Body: { password?: string; username?: string } }>('/auth/me/delete', async (req) => {
    const { user } = requireDeviceSession(req);
    await auth.deleteOwnAccount(user.id, { password: req.body?.password, username: req.body?.username });
    stopUserSessions(user.id);
    logActivity('user.delete', `${user.username} deleted their account`, { userId: user.id, userName: user.displayName });
    return { ok: true };
  });
  app.post('/auth/me/avatar', async (req) => {
    const { user } = requireProfileEditor(req);
    return auth.setAvatar(user.id, await saveAvatar(req, user.id));
  });
  app.delete('/auth/me/avatar', async (req) => auth.setAvatar(requireProfileEditor(req).user.id, null));
  app.post<{ Params: { id: string } }>('/users/:id/avatar', async (req) => {
    requireAdmin(req);
    auth.getUserRow(req.params.id);
    return auth.setAvatar(req.params.id, await saveAvatar(req, req.params.id));
  });
  app.delete<{ Params: { id: string } }>('/users/:id/avatar', async (req) => {
    requireAdmin(req);
    return auth.setAvatar(req.params.id, null);
  });
  /* Two-factor (TOTP) */
  app.post('/auth/me/2fa/setup', async (req) => auth.totpSetup(requireDeviceSession(req).user.id));
  app.post<{ Body: { code: string; currentPassword?: string } }>('/auth/me/2fa/enable', async (req) => {
    const ctx = requireDeviceSession(req);
    return auth.totpEnable(ctx.user.id, req.body?.code, req.body?.currentPassword, ctx.deviceRowId);
  });
  app.post<{ Body: { code: string } }>('/auth/me/2fa/disable', async (req) => {
    const { user } = requireDeviceSession(req);
    await auth.totpDisable(user.id, req.body?.code);
    return auth.getUser(user.id);
  });
  app.delete<{ Params: { id: string } }>('/users/:id/2fa', async (req) => {
    requireAdminDevice(req);
    await auth.totpDisable(req.params.id, '', true);
    return auth.getUser(req.params.id);
  });

  /* API keys (act as the owning user) */
  app.get('/auth/api-keys', async (req) => auth.listApiKeys(requireDeviceSession(req).user.id));
  app.post<{ Body: { name: string } }>('/auth/api-keys', async (req) => {
    const a = requireDeviceSession(req);
    return auth.createApiKey(a.user.id, req.body?.name);
  });
  app.delete<{ Params: { id: string } }>('/auth/api-keys/:id', async (req) => {
    const { user } = requireDeviceSession(req);
    auth.deleteApiKey(user.id, req.params.id, user.isAdmin);
    return { ok: true };
  });

  /* Invite links */
  const origin = (req: FastifyRequest) => `${req.protocol}://${req.host}`;
  app.get('/invites', async (req) => {
    requireAdmin(req);
    return invites.listInvites(origin(req));
  });
  app.post<{ Body: CreateInviteRequest }>('/invites', async (req) => invites.createInvite(requireAdminDevice(req).user, req.body ?? {}, origin(req)));
  app.delete<{ Params: { code: string } }>('/invites/:code', async (req) => {
    requireAdmin(req);
    invites.deleteInvite(req.params.code);
    return { ok: true };
  });
  app.get<{ Params: { code: string } }>('/invites/:code/preview', async (req, reply) => {
    noCache(reply);
    return invites.previewInvite(req.params.code);
  });
  app.post<{ Params: { code: string }; Body: AcceptInviteRequest }>('/invites/:code/accept', async (req) => {
    const ip = remoteAddr(req);
    return signInLimited(ip, () => invites.acceptInvite(req.params.code, { ...(req.body ?? ({} as AcceptInviteRequest)), ...deviceFromRequest(req, req.body) } as AcceptInviteRequest, ip ?? undefined));
  });

  /* One-time set-password links (accounts imported from Emby). Public: the random token is the secret. */
  app.get<{ Params: { token: string } }>('/auth/password-link/:token', async (req, reply) => {
    noCache(reply);
    return passwordLinks.previewPasswordLink(req.params.token);
  });
  app.post<{ Params: { token: string }; Body: UsePasswordLinkRequest }>('/auth/password-link/:token', async (req) => {
    const ip = remoteAddr(req);
    return signInLimited(ip, () => passwordLinks.usePasswordLink(req.params.token, { ...(req.body ?? ({} as UsePasswordLinkRequest)), ...deviceFromRequest(req, req.body) }, ip ?? undefined));
  });

  app.get<{ Querystring: { all?: string } }>('/auth/devices', async (req) => auth.listDevices(requireActingUser(req), req.query.all === 'true'));
  app.delete<{ Params: { id: string } }>('/auth/devices/:id', async (req) => {
    auth.revokeDevice(requireDeviceSession(req), req.params.id);
    return { ok: true };
  });

  // Users (admin)
  app.get('/users', async (req) => {
    requireAdmin(req);
    return auth.listUsers();
  });
  app.post<{ Body: CreateUserRequest }>('/users', async (req) => {
    const a = requireAdminDevice(req);
    const u = await auth.createUser(req.body ?? ({} as CreateUserRequest));
    logActivity('user.create', `User ${u.displayName} created`, { userId: a.user.id, userName: a.user.displayName });
    return u;
  });
  app.patch<{ Params: { id: string }; Body: UpdateUserRequest }>('/users/:id', async (req) => {
    const b = req.body ?? {};
    // Sign-in credentials, admin rights and the account's name: never from an API key (other edits are fine).
    const credential = ['password', 'pin', 'isAdmin', 'username', 'disabled', 'showOnSignIn'].some((k) => (b as Record<string, unknown>)[k] !== undefined);
    return auth.updateUser(req.params.id, b, (credential ? requireAdminDevice(req) : requireAdmin(req)).user.id);
  });
  app.delete<{ Params: { id: string } }>('/users/:id', async (req) => {
    const a = requireAdminDevice(req);
    auth.deleteUser(req.params.id, a.user.id);
    // Its streams (and its profiles') would otherwise run on until reaped, failing every progress report.
    stopUserSessions(req.params.id);
    logActivity('user.delete', `User ${req.params.id} deleted`, { userId: a.user.id, userName: a.user.displayName });
    return { ok: true };
  });
}
