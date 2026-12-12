import { USER_AGENT } from '../../util/userAgent.js';
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { MetadataProviderId } from '@mediamax/shared';
import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { sleep, trimTrailingSlashes } from '../../util/misc.js';

const log = logger('metadata-http');

/**
 * Outbound HTTP for the built-in metadata providers: one place for base URLs (overridable for tests),
 * the User-Agent, timeouts, per-provider rate limits, retries on 429/503 and the response cache.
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
  youtubeWeb: 250, // YouTube web pages and oEmbed (playlist import: keyless reads, Google Takeout video lookups)
};

/** Hard daily caps of free tiers (counted per server process). */
const DAILY_CAP: Record<string, number> = { omdb: 1000, mdblist: 1000 };

const overrides: Record<string, { base?: string; minIntervalMs?: number }> = {};

/** Internal: override a provider's base URL and/or rate limit (tests). */
export function setProviderHttpOptions(id: string, o: { base?: string; minIntervalMs?: number } | null) {
  if (o) overrides[id] = { ...overrides[id], ...o };
  else delete overrides[id];
}

export const baseUrl = (id: string): string => trimTrailingSlashes(overrides[id]?.base ?? process.env[ENV[id]] ?? DEFAULT_BASE[id]);

/** MusicBrainz and Open Library ask clients to identify themselves; no user data goes in here. */
export const userAgent = () => `${USER_AGENT} ( self-hosted media server )`;

const gates = new Map<string, Promise<unknown>>();
const lastAt = new Map<string, number>();
const daily = new Map<string, { day: string; n: number }>();

/** Serialise requests per service and keep at least the minimum interval between them. */
function gate<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = gates.get(id) ?? Promise.resolve();
  const run = prev.then(async () => {
    const min = overrides[id]?.minIntervalMs ?? MIN_INTERVAL_MS[id] ?? 100;
    const wait = (lastAt.get(id) ?? 0) + min - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt.set(id, Date.now());
    return fn();
  });
  gates.set(id, run.catch(() => undefined));
  return run;
}

export class ProviderError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
  }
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
 * network errors and other failures throw ProviderError (never cached).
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
    if (daily.get(service)!.n >= cap) throw new ProviderError(`${service}: daily request limit (${cap}) reached`, 429);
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
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await gate(service, () => {
        if (cap) daily.get(service)!.n++;
        return fetch(targetUrl, {
          method, headers, body: payload,
          redirect: opts.manualRedirect ? 'manual' : 'follow', signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
        });
      });
      if (res.status === 429 || (res.status === 503 && !once)) {
        const ra = Number(res.headers.get('retry-after'));
        const pause = Math.min(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt, 10000);
        // The gate holds every request to this service back for the pause, not only this one; the retry waits there too.
        lastAt.set(service, Math.max(lastAt.get(service) ?? 0, Date.now() + pause));
        await res.body?.cancel().catch(() => undefined);
        lastErr = new ProviderError(`${service}: rate limited (HTTP ${res.status})`, res.status);
        continue;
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
