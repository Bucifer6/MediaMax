import { CONTACT_USER_AGENT } from '../../util/userAgent.js';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { MetadataProviderId } from '@mediamax/shared';
import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { sleep, trimTrailingSlashes } from '../../util/misc.js';

const log = logger('metadata-http');

/**
 * Outbound HTTP for the built-in metadata providers: one place for base URLs (overridable for tests),
 * the User-Agent, timeouts, per-provider rate limits, holds after a 429/503 and the response cache.
 */

const DEFAULT_BASE: Record<string, string> = {
  tvdb: 'https://api4.thetvdb.com/v4',
  fanart: 'https://webservice.fanart.tv/v3',
  audiodb: 'https://www.theaudiodb.com/api/v1/json',
  audnexus: 'https://api.audnex.us',
  openlibrary: 'https://openlibrary.org',
  openlibraryCovers: 'https://covers.openlibrary.org',
  googlebooks: 'https://www.googleapis.com/books/v1',
  lrclib: 'https://lrclib.net/api',
  omdb: 'https://www.omdbapi.com',
  musicbrainz: 'https://musicbrainz.org/ws/2',
  coverart: 'https://coverartarchive.org',
  listenbrainz: 'https://api.listenbrainz.org',
  listenbrainzLabs: 'https://labs.api.listenbrainz.org',
  lastfm: 'https://ws.audioscrobbler.com',
  acoustid: 'https://api.acoustid.org',
  introdb: 'https://api.introdb.app',
  aniskip: 'https://api.aniskip.com/v2',
  mdblist: 'https://api.mdblist.com',
  deezer: 'https://api.deezer.com',
  deezerLink: 'https://link.deezer.com',
  appleCharts: 'https://rss.applemarketingtools.com',
  youtubeWeb: 'https://www.youtube.com',
  youtube: 'https://www.googleapis.com/youtube/v3',
  trakt: 'https://api.trakt.tv',
  spotify: 'https://api.spotify.com',
  spotifyAccounts: 'https://accounts.spotify.com',
  tidal: 'https://openapi.tidal.com',
  tidalAuth: 'https://login.tidal.com',
  tidalToken: 'https://auth.tidal.com',
  googleOauth: 'https://oauth2.googleapis.com',
};

/** Env overrides, e.g. MEDIAMAX_TVDB_API_BASE (used by tests and for self-hosted mirrors). */
const ENV: Record<string, string> = {
  tvdb: 'MEDIAMAX_TVDB_API_BASE',
  fanart: 'MEDIAMAX_FANART_API_BASE',
  audiodb: 'MEDIAMAX_AUDIODB_API_BASE',
  audnexus: 'MEDIAMAX_AUDNEXUS_API_BASE',
  openlibrary: 'MEDIAMAX_OPENLIBRARY_API_BASE',
  openlibraryCovers: 'MEDIAMAX_OPENLIBRARY_COVERS_BASE',
  googlebooks: 'MEDIAMAX_GOOGLEBOOKS_API_BASE',
  lrclib: 'MEDIAMAX_LRCLIB_API_BASE',
  omdb: 'MEDIAMAX_OMDB_API_BASE',
  musicbrainz: 'MEDIAMAX_MUSICBRAINZ_API_BASE',
  coverart: 'MEDIAMAX_COVERART_API_BASE',
  listenbrainz: 'MEDIAMAX_LISTENBRAINZ_API_BASE',
  listenbrainzLabs: 'MEDIAMAX_LISTENBRAINZ_LABS_BASE',
  lastfm: 'MEDIAMAX_LASTFM_API_BASE',
  acoustid: 'MEDIAMAX_ACOUSTID_API_BASE',
  introdb: 'MEDIAMAX_INTRODB_API_BASE',
  aniskip: 'MEDIAMAX_ANISKIP_API_BASE',
  mdblist: 'MEDIAMAX_MDBLIST_API_BASE',
  deezer: 'MEDIAMAX_DEEZER_API_BASE',
  deezerLink: 'MEDIAMAX_DEEZER_LINK_BASE',
  appleCharts: 'MEDIAMAX_APPLECHARTS_API_BASE',
  youtubeWeb: 'MEDIAMAX_YOUTUBE_WEB_BASE',
  youtube: 'MEDIAMAX_YOUTUBE_API_BASE',
  trakt: 'MEDIAMAX_TRAKT_API_BASE',
  spotify: 'MEDIAMAX_SPOTIFY_API_BASE',
  spotifyAccounts: 'MEDIAMAX_SPOTIFY_ACCOUNTS_API_BASE',
  tidal: 'MEDIAMAX_TIDAL_API_BASE',
  tidalAuth: 'MEDIAMAX_TIDAL_AUTH_API_BASE',
  tidalToken: 'MEDIAMAX_TIDAL_TOKEN_API_BASE',
  googleOauth: 'MEDIAMAX_GOOGLE_OAUTH_API_BASE',
};

/** Minimum gap between two requests to the same service (client-side rate limit). */
const MIN_INTERVAL_MS: Record<string, number> = {
  tvdb: 100,
  fanart: 100,
  audiodb: 2000, // free tier: 30 requests/minute
  audnexus: 150,
  openlibrary: 400,
  googlebooks: 200,
  lrclib: 100,
  omdb: 100, // plus the 1,000 requests/day cap below
  musicbrainz: 1100, // MusicBrainz: max 1 request/second per client
  coverart: 250,
  listenbrainz: 500,
  listenbrainzLabs: 500,
  lastfm: 250,
  acoustid: 334, // AcoustID: max 3 requests/second
  deezer: 110, // Deezer: 50 requests per 5 seconds
  deezerLink: 250, // Deezer short links (playlist import)
  appleCharts: 250, // Apple's public chart feeds (weekly charts: a few requests a week)
  youtubeWeb: 250, // YouTube web pages and oEmbed (playlist import: keyless reads, Google Takeout video lookups)
};

/** Hard daily caps of free tiers (counted per server process). */
const DAILY_CAP: Record<string, number> = { omdb: 1000, mdblist: 1000 };

const overrides: Record<string, { base?: string; minIntervalMs?: number; holdMs?: number }> = {};

/**
 * Internal: override a provider's base URL, rate limit and/or first hold after a refusal (tests). `null` drops the
 * overrides and forgets the service's hold.
 */
export function setProviderHttpOptions(id: string, o: { base?: string; minIntervalMs?: number; holdMs?: number } | null) {
  if (o) overrides[id] = { ...overrides[id], ...o };
  else {
    delete overrides[id];
    holds.delete(id);
  }
}

export const baseUrl = (id: string): string => trimTrailingSlashes(overrides[id]?.base ?? process.env[ENV[id]] ?? DEFAULT_BASE[id]);

/** MusicBrainz and Open Library ask clients to identify themselves; no user data goes in here. */
/** MusicBrainz asks for "name/version ( contact )": the project's page is the contact. */
export const userAgent = () => CONTACT_USER_AGENT;

const gates = new Map<string, Promise<unknown>>();
const lastAt = new Map<string, number>();
const daily = new Map<string, { day: string; n: number }>();

export class ProviderError extends Error {
  /** `held`: not sent, because the service was held back (after a 429/503) for longer than the caller could wait. */
  constructor(message: string, readonly status: number | null = null, readonly held = false) {
    super(message);
  }
}

/**
 * The service turned the request away (429, 503) or it was not sent while the service was held back: no answer about
 * the title asked for, so it must not be marked as fetched or counted as a failed try; ask again in the next run.
 * Network errors and timeouts are not counted: an unreachable provider would otherwise keep titles unfetched for ever.
 */
export const isUnavailable = (e: unknown): boolean => e instanceof ProviderError && (e.held || e.status === 429 || e.status === 503);

/* ------------------------------ holds after a 429 / 503 ------------------------------ */

/*
 * A 429 (or a 503) holds back every request to that service, not only the one that got it: 1 s, then twice as long
 * each time it continues, up to 5 min, or as long as its Retry-After asks (seconds or an HTTP date). MusicBrainz
 * declines every request "until the rate drops again"; the old 1-2-4 s retries per title, then straight on to the
 * next title, kept the rate up and the 503s coming. After a hold the gap between requests stays doubled for 10 min,
 * and a refusal within those 10 min carries on where the last hold stopped, unless the service answered 5 requests
 * in between (then it starts again from the first step). A run of refusals that never got an answer is dropped once
 * 10 min have passed since its hold ended. One WARN when a service starts refusing (or, for a run that started too
 * soon after the last WARN, once it is still refusing 10 min after it) and one INFO when it answers again after a
 * WARN; at most one WARN per 10 min, never one per title.
 */
interface Hold {
  /** Nothing is sent before this time. */
  until: number;
  /** Refusals in a row, kept for 10 min after the service answered again (or until it answered ANSWERS_TO_RESET). */
  strikes: number;
  /** Answers since the last refusal. */
  answers: number;
  /** When the current run of refusals started; 0 while the service answers. */
  since: number;
  refused: number;
  notSent: number;
  /** The gap between requests stays doubled until then. */
  slowUntil: number;
  /** This run was logged as a WARN, so its end is logged as INFO. */
  warned: boolean;
  lastWarnAt: number;
}

const HOLD_FIRST_MS = 1000;
const HOLD_MAX_MS = 5 * 60_000;
/** A Retry-After is followed in full, up to an hour (holds live in memory: a restart forgets them). */
const RETRY_AFTER_MAX_MS = 60 * 60_000;
const SLOW_FOR_MS = 10 * 60_000;
/** A service that answered this many requests since its last refusal starts again from the first step. */
const ANSWERS_TO_RESET = 5;
const holds = new Map<string, Hold>();

/**
 * How long a request may wait for a held service before it fails without being sent: a few seconds while someone
 * waits for the answer (Fix match, Your DJ facts, any request), a minute in background jobs (`inBackground`).
 * Mutable for tests.
 */
export const holdWaitLimits = { request: 10_000, background: 60_000 };
const backgroundScope = new AsyncLocalStorage<true>();
/**
 * Run a background job (scan enrichment, retries, Recognise music, playlist import): its requests may wait longer for
 * a held service.
 */
export const inBackground = <T>(fn: () => Promise<T>): Promise<T> => backgroundScope.run(true, fn);

/** A Retry-After header in milliseconds: seconds or an HTTP date; null when absent or unreadable. */
export function parseRetryAfter(v: string | null, now = Date.now()): number | null {
  const s = v?.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.min(Math.ceil(Number(s) * 1000), RETRY_AFTER_MAX_MS);
  // Only something that looks like a date: Date.parse reads "1.5" or "-1" as dates in 2001.
  if (!/[a-z]/i.test(s)) return null;
  const at = Date.parse(s);
  return Number.isFinite(at) ? Math.min(Math.max(0, at - now), RETRY_AFTER_MAX_MS) : null;
}

const duration = (ms: number) => {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
};

/** MusicBrainz documents its 503 as its rate limit; for other services a 503 means "unavailable". */
const refusal = (service: string, status: number) => (status === 429 || service === 'musicbrainz' ? 'rate limited' : 'unavailable');

/**
 * A run of refusals that ended without an answer (a job gave up while the service still refused) is dropped once
 * 10 min have passed since its hold ended: the next refusal starts from the first step and is logged again.
 */
function closeStale(service: string, h: Hold, now: number) {
  if (!h.since || now - h.until < SLOW_FOR_MS) return;
  log.debug(`${service}: no request for ${duration(now - h.until)} after its last refusal; its run of ${h.refused} refusal(s) is dropped`);
  h.since = 0;
  h.strikes = 0;
  h.slowUntil = 0;
}

/** A 429/503 came back: hold the whole service, longer while it goes on. */
function refusedBy(service: string, status: number, retryAfterMs: number | null, now = Date.now()) {
  let h = holds.get(service);
  if (!h) holds.set(service, (h = { until: 0, strikes: 0, answers: 0, since: 0, refused: 0, notSent: 0, slowUntil: 0, warned: false, lastWarnAt: -Infinity }));
  closeStale(service, h, now);
  if (!h.since) {
    // 10 calm minutes since the last hold, or several answers since the last refusal: start again from the first step.
    if (now >= h.slowUntil || h.answers >= ANSWERS_TO_RESET) h.strikes = 0;
    h.since = now;
    h.refused = 0;
    h.notSent = 0;
    h.warned = now - h.lastWarnAt >= SLOW_FOR_MS;
    if (h.warned) h.lastWarnAt = now;
  }
  h.answers = 0;
  h.strikes++;
  h.refused++;
  const step = Math.min(HOLD_MAX_MS, (overrides[service]?.holdMs ?? HOLD_FIRST_MS) * 2 ** (h.strikes - 1));
  // A Retry-After of 0 or a date already past (clock skew) is no reason not to hold: the escalating step applies.
  const pause = retryAfterMs ? retryAfterMs : step;
  h.until = Math.max(h.until, now + pause);
  const what = `${service}: ${refusal(service, status)} (HTTP ${status})`;
  if (h.warned && h.refused === 1) {
    log.warn(`${what}; its requests wait ${duration(pause)}${retryAfterMs ? ', as it asked' : ', longer each time it goes on'}`);
  } else if (!h.warned && now - h.lastWarnAt >= SLOW_FOR_MS) {
    // A run that started within 10 min of the last WARN and is still going: log it now, and its end as INFO.
    h.warned = true;
    h.lastWarnAt = now;
    log.warn(`${what}; still refusing after ${duration(now - h.since)} (${h.refused} refused); its requests wait ${duration(pause)}`);
  } else log.debug(`${what}, ${h.strikes} in a row; its requests wait ${duration(pause)}`);
}

/** Any answer that is not a refusal ends the service's run of refusals. */
function answered(service: string, now = Date.now()) {
  const h = holds.get(service);
  if (!h) return;
  closeStale(service, h, now);
  h.answers++;
  if (!h.since) return;
  const msg = `${service}: answering again after ${duration(now - h.since)}; ${h.refused} request(s) refused and ${h.notSent} not sent meanwhile`;
  if (h.warned) log.info(msg);
  else log.debug(msg);
  h.since = 0;
  h.slowUntil = now + SLOW_FOR_MS;
}

function notSent(id: string, h: Hold, waitMs: number) {
  h.notSent++;
  return new ProviderError(`${id}: busy, not asked (held ${Math.ceil(waitMs / 1000)} s more)`, 503, true);
}

/**
 * Serialise requests per service and keep at least the minimum interval between them (doubled for 10 min after a
 * hold), and nothing is sent while the service is held. A request that would wait for a hold past `deadline` (its
 * call's start plus the longest it may wait, for all its tries together) fails at once without being sent.
 */
function gate<T>(id: string, fn: () => Promise<T>, deadline: number): Promise<T> {
  const held = holds.get(id);
  // Already held longer than this caller can wait: fail now instead of queueing behind requests that will wait.
  if (held && held.until > deadline) return Promise.reject(notSent(id, held, held.until - Date.now()));
  const prev = gates.get(id) ?? Promise.resolve();
  const run = prev.then(async () => {
    const now = Date.now();
    const h = holds.get(id);
    const min = (overrides[id]?.minIntervalMs ?? MIN_INTERVAL_MS[id] ?? 100) * (h && h.slowUntil > now ? 2 : 1);
    const at = Math.max((lastAt.get(id) ?? 0) + min, h?.until ?? 0);
    if (h && h.until > now && at > deadline) throw notSent(id, h, at - now);
    if (at > now) await sleep(at - now);
    lastAt.set(id, Date.now());
    return fn();
  });
  gates.set(id, run.catch(() => undefined));
  return run;
}

export interface FetchOptions {
  /** Rate-limit / override bucket, defaults to the provider. */
  service?: string;
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: unknown;
  /** Send these fields as an application/x-www-form-urlencoded body (OAuth token requests) instead of `body`. */
  form?: Record<string, string>;
  /** Return 4xx answers with their JSON body (null when none) instead of throwing: OAuth errors carry their reason there. */
  errorBodies?: boolean;
  /** Cache lifetime in hours; 0 disables the cache (tests, logins). Defaults to the admin setting. */
  ttlHours?: number;
  timeoutMs?: number;
  /** Return the redirect target instead of following it (Cover Art Archive). */
  manualRedirect?: boolean;
  /** Admin-configured base URL for providers without a built-in DEFAULT_BASE (e.g. parentalGuide). */
  allowedBase?: string;
  /**
   * Longest wait for a held service, counted from the start of the call (all its tries), before failing unsent;
   * defaults to `holdWaitLimits` (request or background).
   */
  maxHoldWaitMs?: number;
}

export interface FetchResult<T> {
  status: number;
  data: T | null;
  cached: boolean;
  location?: string | null;
}

/**
 * Inside `askedAgain`, cached answers are not read (fresh ones are still stored): a retry of a title that found
 * nothing would otherwise get the same cached "nothing" for a week.
 */
const freshScope = new AsyncLocalStorage<true>();
export const askedAgain = <T>(fn: () => Promise<T>): Promise<T> => freshScope.run(true, fn);

let defaultTtlHours = 24 * 7;
export const setDefaultCacheTtl = (h: number) => (defaultTtlHours = Math.max(0, h));
const NEGATIVE_TTL_HOURS = 24;

let writes = 0;
function cacheKey(provider: string, method: string, url: string, body: unknown) {
  return crypto.createHash('sha256').update(`${provider}\n${method}\n${url}\n${body ? JSON.stringify(body) : ''}`).digest('hex');
}

/** Verify that a provider request URL stays within the provider's configured base origin and path. */
function allowedProviderUrl(service: string, raw: string, allowedBase?: string): string {
  const configured = overrides[service]?.base ?? (ENV[service] ? process.env[ENV[service]] : undefined) ?? DEFAULT_BASE[service];
  const base = configured ? trimTrailingSlashes(configured) : allowedBase;
  if (!base) throw new ProviderError(`${service}: unknown metadata provider`);
  const allowed = new URL(base);
  const parsed = new URL(raw);
  if (parsed.origin !== allowed.origin) throw new ProviderError(`${service}: URL host does not match provider base`);
  const basePath = trimTrailingSlashes(allowed.pathname);
  if (basePath && parsed.pathname !== basePath && !parsed.pathname.startsWith(basePath + '/')) {
    throw new ProviderError(`${service}: URL path escapes provider base`);
  }
  return `${allowed.origin}${parsed.pathname}${parsed.search}`;
}

/**
 * Fetch JSON from a provider. 404s are returned (and cached) as `{ status: 404, data: null }`;
 * network errors and other failures throw ProviderError (never cached). A 429/503 holds the whole service and is
 * tried again up to twice after the hold; a request the hold would keep waiting too long is not sent (`isUnavailable`).
 */
export async function providerFetch<T = any>(provider: MetadataProviderId | string, url: string, opts: FetchOptions = {}): Promise<FetchResult<T>> {
  const service = opts.service ?? provider;
  const targetUrl = allowedProviderUrl(service, url, opts.allowedBase);
  const method = opts.method ?? 'GET';
  // Form bodies are sign-in requests: their answers (tokens) are never cached.
  const ttl = opts.form ? 0 : opts.ttlHours ?? defaultTtlHours;
  const key = cacheKey(service, method, targetUrl, opts.form ?? opts.body);
  if (ttl > 0 && !freshScope.getStore()) {
    const row = db.get<{ status: number; body: string | null; expires_at: number }>('SELECT status, body, expires_at FROM metadata_cache WHERE key = ?', key);
    if (row && row.expires_at > Date.now()) {
      if (row.status === 200 || row.status === 404) {
        let data: T | null = null;
        try {
          data = row.body ? (JSON.parse(row.body) as T) : null;
        } catch {
          /* corrupt entry: refetch */
        }
        if (row.status === 404 || data !== null) return { status: row.status, data, cached: true, location: (data as any)?.__location ?? null };
      }
    }
  }
  const cap = DAILY_CAP[service];
  if (cap) {
    const day = new Date().toISOString().slice(0, 10);
    const d = daily.get(service);
    if (!d || d.day !== day) daily.set(service, { day, n: 0 });
    // No status: this server's own daily quota is not a busy service (isUnavailable), so titles are not left unfetched
    // for every scan to go through again until midnight.
    if (daily.get(service)!.n >= cap) throw new ProviderError(`${service}: daily request limit (${cap}) reached`);
  }
  const headers: Record<string, string> = { 'User-Agent': userAgent(), Accept: 'application/json', ...(opts.headers ?? {}) };
  const payload = opts.form ? new URLSearchParams(opts.form).toString() : opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  if (opts.form) headers['Content-Type'] = 'application/x-www-form-urlencoded';
  else if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  let lastErr: Error | null = null;
  // A form POST (an OAuth code or token exchange) is sent again only after a 429, which turns it away unprocessed:
  // after a timeout, a dropped connection or a 5xx it may have been used, and re-sending a code gets invalid_grant
  // (some services then revoke the tokens issued for it).
  const once = !!opts.form;
  const refused = (status: number) => status === 429 || (status === 503 && !once);
  const maxHoldWaitMs = opts.maxHoldWaitMs ?? (backgroundScope.getStore() ? holdWaitLimits.background : holdWaitLimits.request);
  // One limit for the whole call: three tries that each wait almost the limit would keep the caller waiting three times it.
  const deadline = Date.now() + maxHoldWaitMs;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await gate(service, async () => {
        if (cap) daily.get(service)!.n++;
        const r = await fetch(targetUrl, {
          method, headers, body: payload,
          redirect: opts.manualRedirect ? 'manual' : 'follow', signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
        });
        // Noted inside the gate, so the next request queued for this service already waits for the hold.
        if (refused(r.status)) refusedBy(service, r.status, parseRetryAfter(r.headers.get('retry-after')));
        else if (r.status < 500) answered(service);
        return r;
      }, deadline);
      if (refused(res.status)) {
        await res.body?.cancel().catch(() => undefined);
        lastErr = new ProviderError(`${service}: ${refusal(service, res.status)} (HTTP ${res.status})`, res.status);
        continue; // the next try waits for the hold in the gate, or fails at once when that is too long for this caller
      }
      if (opts.manualRedirect && res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        const out = { __location: location };
        if (ttl > 0) store(key, service, 200, out, ttl);
        return { status: res.status, data: out as T, cached: false, location };
      }
      if (opts.errorBodies && res.status >= 400 && res.status < 500) {
        const text = await res.text().catch(() => '');
        let data: T | null = null;
        try {
          data = text ? (JSON.parse(text) as T) : null;
        } catch {
          /* not JSON: no reason to report */
        }
        return { status: res.status, data, cached: false };
      }
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        if (ttl > 0) store(key, service, 404, null, Math.min(ttl, NEGATIVE_TTL_HOURS));
        return { status: 404, data: null, cached: false };
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new ProviderError(`${service}: HTTP ${res.status}`, res.status);
      }
      if (method === 'HEAD') return { status: res.status, data: null, cached: false };
      const text = await res.text();
      let data: T;
      try {
        data = JSON.parse(text) as T;
      } catch {
        throw new ProviderError(`${service}: invalid JSON response`, res.status);
      }
      if (ttl > 0) store(key, service, 200, data, ttl);
      return { status: res.status, data, cached: false };
    } catch (e) {
      // Not sent (held too long for this caller): report the refusal this call already got, if any; no quick retries.
      if (e instanceof ProviderError && e.held) throw isUnavailable(lastErr) ? lastErr! : e;
      if (e instanceof ProviderError && e.status !== null && e.status !== 429 && e.status !== 503 && e.status < 500) throw e;
      if (once) throw e instanceof ProviderError ? e : new ProviderError(`${service}: ${(e as Error)?.message ?? 'request failed'}`);
      lastErr = e as Error;
      if (attempt < 2) await sleep(300 * (attempt + 1));
    }
  }
  throw lastErr instanceof ProviderError ? lastErr : new ProviderError(`${service}: ${lastErr?.message ?? 'request failed'}`);
}

function store(key: string, provider: string, status: number, data: unknown, ttlHours: number) {
  try {
    db.run('INSERT OR REPLACE INTO metadata_cache (key, provider, status, body, expires_at) VALUES (?, ?, ?, ?, ?)',
      key, provider, status, data === null ? null : JSON.stringify(data), Date.now() + ttlHours * 3600_000);
    if (++writes % 500 === 0) pruneCache();
  } catch (e) {
    log.debug(`cache write failed: ${(e as Error).message}`);
  }
}

function pruneCache() {
  db.run('DELETE FROM metadata_cache WHERE expires_at < ?', Date.now());
}

export function clearCache(provider?: string) {
  if (provider) db.run('DELETE FROM metadata_cache WHERE provider = ?', provider);
  else db.run('DELETE FROM metadata_cache');
}

export function cacheStats(): { entries: number; bytes: number } {
  const r = db.get<{ n: number; b: number | null }>('SELECT COUNT(*) n, SUM(LENGTH(body)) b FROM metadata_cache')!;
  return { entries: r.n, bytes: r.b ?? 0 };
}

/** Build a URL with query params (skips empty values). */
export function url(base: string, path: string, params: Record<string, string | number | null | undefined> = {}): string {
  const u = new URL(base + path);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}

/** Normalise names for fuzzy comparisons ("The Beatles" ≈ "beatles"). */
export const norm = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
