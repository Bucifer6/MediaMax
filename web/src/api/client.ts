import type { ApiError } from '@mediamax/shared';
import { deviceHeaders } from './device';
import { getLocale, t as tr, type MessageKey } from '../i18n';
import { arrErrorText } from '../utils/serverText';

export const API_BASE = '/api/v1';
const TOKEN_KEY = 'mm.token';

let memoryToken: string | null = null;

export function getToken(): string | null {
  if (memoryToken) return memoryToken;
  try {
    memoryToken = localStorage.getItem(TOKEN_KEY);
  } catch {
    /* storage blocked */
  }
  return memoryToken;
}

export function setToken(token: string | null) {
  memoryToken = token;
  urlToken = null;
  urlTokenLoading = null;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage blocked */
  }
}

export class ApiRequestError extends Error {
  status: number;
  code: string;
  /** Seconds until a retry can succeed (lockouts, rate limits), when the server says. */
  retryAfter?: number;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export type QueryValue = string | number | boolean | null | undefined;

export function buildQuery(query?: object): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query as Record<string, QueryValue>)) {
    if (v === undefined || v === null || v === '') continue;
    params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

interface RequestOptions {
  body?: unknown;
  query?: object;
  signal?: AbortSignal;
  keepalive?: boolean;
  /** Don't fire the global unauthorized event on 401. */
  silent401?: boolean;
}

function headers(json: boolean, token: string | null): Record<string, string> {
  // The interface language, so text the server writes (notifications, Wrapped, AI status) comes back in it.
  const h: Record<string, string> = { ...deviceHeaders(), 'Accept-Language': getLocale() };
  if (token) h.Authorization = `Bearer ${token}`;
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

/** sentToken: the token the request went out with, read before fetch (read here, it would already be a newer one). */
async function handle<T>(res: Response, silent401: boolean | undefined, sentToken: string | null): Promise<T> {
  if (!res.ok) {
    let err: Partial<ApiError> = {};
    try {
      err = (await res.json()) as ApiError;
    } catch {
      /* not json */
    }
    // Sign out only if the session that was refused is still this device's: a request sent before a profile switch
    // or a new sign-in replaced the token comes back 401 and must not throw the new session away. (A 401 that lands
    // during a profile switch, before the new token is stored, still signs out; the switch then signs straight in.)
    if (res.status === 401 && !silent401 && sentToken && getToken() === sentToken) {
      window.dispatchEvent(new CustomEvent('mm:unauthorized'));
    }
    throw new ApiRequestError(
      res.status,
      err.error ?? 'http_error',
      err.message ?? (res.status === 502 || res.status === 504 ? tr('web.client.serverUnreachable') : tr('web.help.requestFailed', { status: res.status })),
      typeof err.retryAfter === 'number' && err.retryAfter > 0 ? err.retryAfter : Number(res.headers.get('retry-after')) || undefined,
    );
  }
  if (res.status === 204) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return (await res.json()) as T;
  return (await res.text()) as unknown as T;
}

export async function request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(API_BASE + path + buildQuery(opts.query), {
      method,
      headers: headers(opts.body !== undefined, token),
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
      keepalive: opts.keepalive,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiRequestError(0, 'network', 'Cannot reach the server');
  }
  return handle<T>(res, opts.silent401, token);
}

/** A request that is given up when its whole answer isn't there after `ms`: the browser alone would wait for minutes, or for good. */
export async function requestWithin<T>(ms: number, method: string, path: string, body?: unknown): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    return await request<T>(method, path, { body, signal: limit.signal });
  } catch (e) {
    throw limit.signal.aborted ? new ApiRequestError(0, 'network', tr('web.client.serverUnreachable')) : e;
  } finally {
    clearTimeout(timer);
  }
}

export async function upload<T>(path: string, file: File | Blob, field = 'file'): Promise<T> {
  const form = new FormData();
  form.append(field, file);
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(API_BASE + path, { method: 'POST', headers: headers(false, token), body: form });
  } catch {
    throw new ApiRequestError(0, 'network', 'Cannot reach the server');
  }
  return handle<T>(res, false, token);
}

export const http = {
  get: <T>(path: string, query?: object, signal?: AbortSignal) => request<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown, query?: object) => request<T>('POST', path, { body: body ?? {}, query }),
  put: <T>(path: string, body?: unknown) => request<T>('PUT', path, { body: body ?? {} }),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, { body: body ?? {} }),
  del: <T>(path: string, query?: object) => request<T>('DELETE', path, { query }),
};

const LOCAL_IMAGE_ORIGIN = 'https://local.invalid';

/** An external link or media address safe for `<a href>`, `window.open`, or `<video src>` (`http(s):` only, plus optional `mailto:`). */
export function safeExternalUrl(url: string | null | undefined, opts: { allowMailto?: boolean } = {}): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed) return undefined;
  if (opts.allowMailto && /^mailto:[^\s<>]+$/i.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed, LOCAL_IMAGE_ORIGIN);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    return u.origin === LOCAL_IMAGE_ORIGIN ? u.pathname + u.search + u.hash : u.href;
  } catch {
    return undefined;
  }
}

/**
 * An image address that is safe to put in `<img src>`: a path on this server, http(s), or an image `data:` / `blob:`
 * URL, rebuilt from its parsed form. Anything else (javascript:, other schemes, malformed) gives undefined.
 */
export function safeImageUrl(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (/^data:image\/(png|jpe?g|gif|webp|avif);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed, LOCAL_IMAGE_ORIGIN);
    if (u.protocol === 'blob:' && /^blob:https?:\/\//i.test(u.href)) return u.href;
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
    // Same origin: keep the address relative, as it was given.
    return u.origin === LOCAL_IMAGE_ORIGIN ? u.pathname + u.search + u.hash : u.href;
  } catch {
    return undefined;
  }
}

/** Resolve a server-relative URL (image, stream). Optionally request a width. */
export function mediaUrl(url: string | null | undefined, width?: number): string | undefined {
  if (!url) return undefined;
  if (!width || /^(data:|blob:)/.test(url)) return url;
  if (!url.startsWith('/api/')) return url;
  // On 4K TVs (DPR 2), doubling requested widths transfers and decodes 4x pixels on a TV GPU for sofa viewing; cap at 1x.
  const dpr = typeof document !== 'undefined' && document.documentElement.classList.contains('tv') ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  return url + (url.includes('?') ? '&' : '?') + 'w=' + Math.round(width * dpr);
}

/**
 * A short-lived, signed token for media URLs (GET /auth/url-token): media URLs end up in logs, history and Cast
 * receivers, so they carry this instead of the long-lived session token. Refreshed in the background well before it
 * expires. The device credential stays in authenticated request headers.
 */
let urlToken: { token: string; for: string; refreshAt: number; expiresAt: number } | null = null;
let urlTokenLoading: Promise<void> | null = null;
export function refreshUrlToken(): Promise<void> {
  const session = getToken();
  if (!session) return Promise.resolve();
  if (urlTokenLoading) return urlTokenLoading;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  return (urlTokenLoading = fetch(`${API_BASE}/auth/url-token`, { signal: controller.signal, headers: { Authorization: `Bearer ${session}` } })
    .then(async (r) => {
      if (!r.ok) return;
      const j = (await r.json()) as { token?: string; expiresAt?: string };
      const exp = Date.parse(j.expiresAt ?? '');
      if (j.token && Number.isFinite(exp) && getToken() === session) urlToken = { token: j.token, for: session, refreshAt: exp - (exp - Date.now()) / 2, expiresAt: exp };
    })
    .catch(() => undefined)
    .finally(() => { clearTimeout(timeout); if (getToken() === session) urlTokenLoading = null; }));
}
function mediaToken(): string | null {
  const session = getToken();
  if (!session) return null;
  const fresh = urlToken && urlToken.for === session ? urlToken : null;
  if (!fresh || Date.now() > fresh.refreshAt) void refreshUrlToken();
  return fresh && Date.now() < fresh.expiresAt ? fresh.token : null;
}

/** Append the auth token to a same-origin URL that is consumed by a media element (never to third-party hosts). */
export function withToken(url: string): string {
  const token = mediaToken();
  if (!token || /[?&]token=/.test(url)) return url;
  // Resolved the way the browser will (protocol-relative `//host`, backslashes, `http:host`…), not by its spelling.
  if (typeof window !== 'undefined') {
    try {
      if (new URL(url, window.location.href).origin !== window.location.origin) return url;
    } catch {
      return url;
    }
  }
  return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token);
}

/** Sign-in errors the interface translates by code (server messages stay English); wait in minutes, rounded up. */
const SIGN_IN_ERRORS: Record<string, { key: MessageKey; defaultMinutes?: number }> = {
  invalid_credentials: { key: 'web.login.invalidCredentials' },
  pin_invalid: { key: 'web.login.incorrectPin' },
  account_locked: { key: 'web.login.accountLocked', defaultMinutes: 15 },
  too_many_attempts: { key: 'web.login.tooManyAttempts', defaultMinutes: 10 },
  pin_locked: { key: 'web.login.pinLocked', defaultMinutes: 15 },
  password_invalid: { key: 'admin.security.wrongPassword' },
  pin_needed: { key: 'web.profilePicker.needsAPin' },
};

/** A sign-in / PIN error in the interface language: known codes translated (with the wait), else the server's text. */
export function signInErrorMessage(e: unknown): string {
  const m = e instanceof ApiRequestError ? SIGN_IN_ERRORS[e.code] : undefined;
  if (!m || !(e instanceof ApiRequestError)) return errorMessage(e);
  if (m.defaultMinutes == null) return tr(m.key);
  return tr(m.key, { count: e.retryAfter ? Math.max(1, Math.ceil(e.retryAfter / 60)) : m.defaultMinutes });
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiRequestError && e.code === 'arr_redirected') return arrErrorText(e.message);
  // Another computer that helps convert can't do what was asked of it, or isn't one any more.
  if (e instanceof ApiRequestError && e.code === 'worker_offline') return tr('admin.workers.notConnected');
  if (e instanceof ApiRequestError && e.code === 'worker_too_old') return tr('admin.workers.tooOldToPause');
  if (e instanceof ApiRequestError && e.code === 'worker_unknown') return tr('admin.workers.notPaired');
  if (e instanceof ApiRequestError && e.code === 'worker_cant_update') return tr('admin.workers.update.cant');
  // One that asks to help can go away, or be answered in another window, while its request is on the page.
  if (e instanceof ApiRequestError && (e.code === 'request_gone' || e.code === 'request_unknown')) return tr('admin.workers.asks.gone');
  if (e instanceof ApiRequestError && e.code === 'request_approved') return tr('admin.workers.asks.approvedAlready');
  if (e instanceof Error) return e.message;
  return String(e);
}
