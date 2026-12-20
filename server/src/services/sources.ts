import { isStoreClient } from './storeClient.js';
import crypto from 'node:crypto';
import type { SourceBrowseRow, SourceCatalogRow, SourcePlay, SourceQuery, SourceSearchKind, SourceSearchResponse, SourceSearchResult, SourceStream, SourceStreamsResponse, User } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { badRequest, forbidden, HttpError, notFound } from '../util/errors.js';
import { parseJson } from '../util/misc.js';
import { logger } from '../util/log.js';
import { safeFetch } from '../util/net.js';
import { accessClause, assertCanSee } from './items.js';

const log = logger('sources');

/**
 * Bring your own sources: plugins add catalogs (rows of titles), stream providers (streams for a movie or episode)
 * and resolvers (a plugin's own stream reference → a playable URL). Vibe itself ships none and stays a library server.
 *
 * Rules the server enforces for every plugin:
 *  - only users the admin allowed (`allowExternalSources`), never Kids profiles;
 *  - streams reach clients as opaque tokens bound to the user; URLs and headers stay on the server;
 *  - playback goes through the server's SSRF-guarded proxy (no private / LAN addresses, re-checked on redirects);
 *  - every provider call has a timeout, and one failing provider never fails the others.
 */

/* ------------------------------ plugin contract ------------------------------ */

/** What a provider returns; Vibe validates and normalises it. */
interface ProviderStream {
  name: string;
  description?: string | null;
  /** A direct http(s) URL… */
  url?: string;
  /** …or something a resolver turns into one (an id or link only that plugin understands). */
  resolve?: { kind: string; value: string; fileIdx?: number };
  headers?: Record<string, string>;
  quality?: SourceStream['quality'];
  hdr?: string[];
  audio?: string[];
  sizeBytes?: number | null;
  cached?: boolean;
  bingeGroup?: string | null;
  subtitles?: { url: string; language?: string | null }[];
}

export interface StreamProvider {
  id: string;
  name: string;
  streams(q: SourceQuery): Promise<ProviderStream[]>;
  /**
   * Its URLs may point at the home network (e.g. another media server the admin set up). Off by default: streams from
   * remote content (add-ons) must never reach the server's own network.
   */
  allowPrivateUrls?: boolean;
}

export interface CatalogProvider {
  id: string;
  name: string;
  rows(): Promise<{ id: string; title: string; type: 'movie' | 'show'; items: { id: string; type: 'movie' | 'show'; title: string; year?: number | null; posterUrl?: string | null; imdbId?: string | null; tmdbId?: string | null }[] }[]>;
}

export interface Resolver {
  id: string;
  name: string;
  allowPrivateUrls?: boolean;
  /** Which `resolve.kind` values it handles (e.g. ["library-file-id"]). */
  kinds: string[];
  resolve(input: { kind: string; value: string; fileIdx?: number }): Promise<{ url: string; headers?: Record<string, string> } | null>;
}

/** One result of a search provider (songs, films, episodes, live channels). Vibe validates and normalises it. */
export interface ProviderSearchResult {
  /** Stable within the provider: Vibe asks `play(id)` / `item(id)` with it. */
  id: string;
  kind: SourceSearchKind;
  title: string;
  subtitle?: string | null;
  artist?: string | null;
  album?: string | null;
  year?: number | null;
  durationMs?: number | null;
  posterUrl?: string | null;
  overview?: string | null;
  live?: boolean;
  season?: number | null;
  episode?: number | null;
  /** A direct http(s) URL to play; without one Vibe calls `play(id)` when the viewer presses play. */
  url?: string;
  headers?: Record<string, string>;
  /** The URL is an HLS playlist (else guessed from a `.m3u8` path). */
  hls?: boolean;
}

export type SourceSearchScope = 'search' | 'discover';

export interface SearchProvider {
  id: string;
  name: string;
  /** What it can find; searches for other kinds skip it. */
  kinds: SourceSearchKind[];
  /** `scope` is 'discover' when the viewer searches inside Discover (asked for plugin results), else 'search'. */
  search(q: { text: string; kinds: SourceSearchKind[]; limit: number; signal?: AbortSignal; scope: SourceSearchScope }): Promise<ProviderSearchResult[]>;
  /** The playable URL of a result (60 s budget). Needed when results carry no `url`. */
  play?(id: string, signal?: AbortSignal): Promise<{ url: string; headers?: Record<string, string>; hls?: boolean } | null>;
  /** One result again by id (a remembered queue after a server restart). Optional. */
  item?(id: string): Promise<ProviderSearchResult | null>;
  /** Rows to show before anything is searched (Discover's Music, Movies and TV tabs), e.g. "Trending". Optional. */
  browse?(q: { kinds: SourceSearchKind[]; limit: number; signal?: AbortSignal }): Promise<{ id: string; title: string; results: ProviderSearchResult[] }[]>;
  allowPrivateUrls?: boolean;
}

const streamProviders = new Map<string, StreamProvider>();
const searchProviders = new Map<string, SearchProvider>();
const catalogProviders = new Map<string, CatalogProvider>();
const resolvers = new Map<string, Resolver>();

const ID = /^[\w.:-]{1,120}$/;
function key(pluginId: string, localId: unknown): string {
  const id = String(localId ?? '').trim();
  if (!/^[\w.-]{1,60}$/.test(id)) throw new Error('Source ids must be 1-60 letters, digits, dots, dashes or underscores');
  return `${pluginId}:${id}`;
}

/** plugins.ts: ctx.sources for one plugin. Returns an unregister function (plugin disable / reload). */
export function sourcesContext(pluginId: string) {
  const mine: { map: Map<string, unknown>; id: string }[] = [];
  // Once unregistered (plugin stopped, or its start failed or timed out), late calls from its code add nothing.
  let closed = false;
  const add = <T extends { id: string; name: string }>(map: Map<string, T>, p: T, check: (p: T) => boolean, what: string) => {
    if (closed) return;
    if (!p || !check(p)) throw new Error(`A ${what} needs the methods described in the plugin SDK`);
    const id = key(pluginId, p.id);
    map.set(id, { ...p, id, name: String(p.name || p.id).slice(0, 80), allowPrivateUrls: (p as { allowPrivateUrls?: boolean }).allowPrivateUrls === true });
    mine.push({ map: map as Map<string, unknown>, id });
  };
  return {
    api: {
      registerStreamProvider: (p: StreamProvider) => add(streamProviders, p, (x) => typeof x.streams === 'function', 'stream provider'),
      registerCatalogProvider: (p: CatalogProvider) => add(catalogProviders, p, (x) => typeof x.rows === 'function', 'catalog provider'),
      registerResolver: (p: Resolver) => add(resolvers, p, (x) => typeof x.resolve === 'function' && Array.isArray(x.kinds), 'resolver'),
      registerSearchProvider: (p: SearchProvider) => add(searchProviders, p, (x) => typeof x.search === 'function' && Array.isArray(x.kinds), 'search provider'),
    },
    unregister: () => {
      closed = true;
      mine.forEach((m) => m.map.delete(m.id));
    },
  };
}

export const hasSourcePlugins = () => streamProviders.size > 0 || catalogProviders.size > 0 || searchProviders.size > 0;
export const hasSearchProviders = () => searchProviders.size > 0;
/** Every kind some search provider can find, in a fixed order. */
export const searchKinds = (): SourceSearchKind[] => {
  const all = new Set([...searchProviders.values()].flatMap((p) => p.kinds));
  return (['track', 'movie', 'episode', 'channel'] as const).filter((k) => all.has(k));
};

/* -------------------------------- permission -------------------------------- */

function assertExternalSources(user: User) {
  // Store apps never get external sources (services/storeClient.ts); their routes are refused before this too.
  if (isStoreClient(user)) throw forbidden('Not available in this app');
  if (user.isKids) throw forbidden('External sources are not available on Kids profiles');
  if (!user.allowExternalSources && !user.isAdmin) throw forbidden('Your admin has not turned on external sources for you');
}

/* --------------------------------- tokens ---------------------------------- */

interface Held {
  userId: string;
  provider: string;
  stream: ProviderStream;
  at: number;
  /** Set once a resolver produced the URL: its own private-URL policy then applies. */
  resolvedPrivate?: boolean;
  /** What is playing, for the play session (dashboard, activity). */
  label: { title: string; subtitle: string | null; itemId: string | null; posterUrl?: string | null; durationMs?: number | null };
  /** A search result: `play(id)` gives its URL when it has none; `hls` / `live` say how to play it. */
  search?: { id: string; kind: SourceSearchKind; hls: boolean; live: boolean };
  /** HLS: absolute URLs of the playlists, segments and keys handed out for this token (index = its proxy path). */
  hls?: { urls: string[]; index: Map<string, number>; base: number };
  /** The stream's play session (sourceSessions.ts), once a client opted in at /sources/resolve. */
  session?: SourceSessionState;
}

/** A stream token's play session: what to re-register it with when it ends while the stream still plays. */
export interface SourceSessionState {
  /** The live (or last) play session bound to this token. */
  id: string | null;
  posterUrl: string | null;
  durationMs: number | null;
  /** The player said it stopped: stray byte requests must not start a new session. */
  stopped: boolean;
  /** An administrator stopped the session: the token no longer plays (until resolved again). */
  revoked: boolean;
}
const TOKEN_TTL_MS = 6 * 3600000;
/**
 * Caps: a user looping the stream list can't grow memory. The least recently used tokens go first (Map keeps insertion
 * order and take() moves a used token to the end), so a stream that is playing is never evicted.
 */
const MAX_TOKENS_PER_USER = 600;
const MAX_TOKENS = 20000;
const held = new Map<string, Held>();
const perUser = new Map<string, string[]>();

function hold(userId: string, provider: string, stream: ProviderStream, label: Held['label'], search?: Held['search']): string {
  const token = crypto.randomBytes(18).toString('base64url');
  held.set(token, { userId, provider, stream, at: Date.now(), label, ...(search ? { search } : {}) });
  const mine = perUser.get(userId) ?? [];
  mine.push(token);
  while (mine.length > MAX_TOKENS_PER_USER) held.delete(mine.shift()!);
  perUser.set(userId, mine);
  while (held.size > MAX_TOKENS) {
    const oldest = held.keys().next().value as string;
    held.delete(oldest);
  }
  return token;
}

function take(userId: string, token: string): Held {
  const h = typeof token === 'string' ? held.get(token) : undefined;
  if (!h || h.userId !== userId || Date.now() - h.at > TOKEN_TTL_MS) throw notFound('That stream has expired: open the stream list again');
  // A disabled or removed plugin's streams stop working.
  if (!streamProviders.has(h.provider) && !searchProviders.has(h.provider)) {
    held.delete(token);
    throw notFound('That source is no longer available');
  }
  // Sliding lifetime: a long film keeps playing past the 6 h mark.
  h.at = Date.now();
  // Most recently used last, for the caps above.
  const mine = perUser.get(userId);
  const i = mine ? mine.lastIndexOf(token) : -1;
  if (mine && i >= 0 && i !== mine.length - 1) {
    mine.splice(i, 1);
    mine.push(token);
  }
  held.delete(token);
  held.set(token, h);
  return h;
}

/* ------------------------------- rate limits ------------------------------- */

/** Resolving can call a plugin's paid or rate-limited service and a speed test downloads 8 MB: both are rationed. */
const LIMITS = { resolve: { n: 30, windowMs: 10 * 60000 }, speedtest: { n: 6, windowMs: 10 * 60000 } } as const;
const usage = new Map<string, number[]>();
export function takeBudget(userId: string, kind: keyof typeof LIMITS) {
  const { n, windowMs } = LIMITS[kind];
  const now = Date.now();
  const k = `${kind}:${userId}`;
  const list = (usage.get(k) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= n) throw new HttpError(429, 'Too many tries: wait a few minutes', 'rate_limited');
  list.push(now);
  usage.set(k, list);
}
export const resetSourceLimits = () => usage.clear();

/* --------------------------------- streams --------------------------------- */

const PROVIDER_TIMEOUT_MS = 10000;
const QUALITY_RANK: Record<string, number> = { '2160p': 6, '1440p': 5, '1080p': 4, '720p': 3, '480p': 2, sd: 1 };

/** Runs provider work with a budget; the signal tells it to stop (plugins pass it to fetch) when time is up. */
async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number, what: string): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error(`${what} timed out`)), ms);
  timer.unref?.();
  try {
    return await Promise.race([fn(ctrl.signal), new Promise<T>((_, rej) => ctrl.signal.addEventListener('abort', () => rej(ctrl.signal.reason)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** A provider's error for viewers: short, and without URLs (they may hold the admin's server address). */
const safeMessage = (e: unknown) => String((e as Error)?.message ?? e).replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, '…').slice(0, 200);

function clean(s: ProviderStream): ProviderStream | null {
  if (!s || typeof s.name !== 'string') return null;
  const url = typeof s.url === 'string' && /^https?:\/\//i.test(s.url) ? s.url : undefined;
  const resolve = s.resolve && typeof s.resolve.kind === 'string' && typeof s.resolve.value === 'string' ? { kind: s.resolve.kind.slice(0, 30), value: s.resolve.value.slice(0, 4000), ...(Number.isInteger(s.resolve.fileIdx) ? { fileIdx: s.resolve.fileIdx } : {}) } : undefined;
  if (!url && !resolve) return null;
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(s.headers ?? {}).slice(0, 20)) {
    // Allowlist: what streaming hosts actually need (auth, referer / origin, their own X- headers). Never Range (the
    // player's own), hop-by-hop or proxy headers; no control characters.
    // Nor the forwarding headers a provider could use to spoof the client's address.
    if (/^(authorization|cookie|referer|origin|user-agent|accept|accept-language|x-[\w-]{1,60})$/i.test(k) && !/^x-(forwarded(-[\w-]*)?|real-ip|client-ip|originating-ip)$/i.test(k) && typeof v === 'string' && v.length < 2000 && !/[\r\n\0]/.test(v)) headers[k] = v;
  }
  const subtitles = (s.subtitles ?? []).filter((x) => typeof x?.url === 'string' && /^https:\/\//i.test(x.url) && x.url.length < 2000).slice(0, 20)
    .map((x) => ({ url: x.url, language: typeof x.language === 'string' ? x.language.slice(0, 8) : null }));
  const str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : undefined);
  return {
    name: s.name.slice(0, 200), description: str(s.description, 500) ?? null, url, resolve, headers,
    quality: s.quality, hdr: Array.isArray(s.hdr) ? s.hdr.slice(0, 4).map(String) : [], audio: Array.isArray(s.audio) ? s.audio.slice(0, 6).map(String) : [],
    sizeBytes: typeof s.sizeBytes === 'number' ? s.sizeBytes : null, cached: !!s.cached, bingeGroup: str(s.bingeGroup, 120) ?? null, subtitles,
  };
}

/** The query for a library item (movie / episode), from its ids. */
export function queryForItem(user: User, itemId: string): SourceQuery {
  const row = assertCanSee(user, itemId);
  const ids = parseJson<Record<string, string>>(row.external_ids, {});
  if (row.type === 'movie') return { type: 'movie', imdbId: ids.imdb ?? null, tmdbId: ids.tmdb ?? null, title: row.title, year: row.year ?? null };
  if (row.type === 'episode') {
    const show = row.grandparent_id ? db.get<Row>('SELECT title, year, external_ids FROM items WHERE id = ?', row.grandparent_id) : null;
    const sids = parseJson<Record<string, string>>(show?.external_ids, {});
    return { type: 'episode', imdbId: sids.imdb ?? null, tmdbId: sids.tmdb ?? null, title: show?.title ?? row.title, year: show?.year ?? null, season: row.parent_idx ?? undefined, episode: row.idx ?? undefined };
  }
  throw badRequest('Streams are for movies and episodes');
}

export async function findStreams(user: User, q: SourceQuery, localItemId: string | null): Promise<SourceStreamsResponse> {
  assertExternalSources(user);
  const errors: SourceStreamsResponse['errors'] = [];
  const all = await Promise.all([...streamProviders.values()].map(async (p) => {
    try {
      const list = await withTimeout((signal) => Promise.resolve(p.streams({ ...q, signal } as SourceQuery)), PROVIDER_TIMEOUT_MS, p.name);
      return (Array.isArray(list) ? list : []).slice(0, 200).map(clean).filter((s): s is ProviderStream => !!s).map((s) => ({ p, s }));
    } catch (e) {
      errors.push({ provider: p.name, message: safeMessage(e) });
      log.debug(`${p.id}: ${(e as Error).message}`);
      return [];
    }
  }));
  const streams: SourceStream[] = all.flat().map(({ p, s }) => ({
    token: hold(user.id, p.id, s, {
      title: String(q.title || s.name).slice(0, 200),
      subtitle: [q.type === 'episode' && q.season != null && q.episode != null ? `S${q.season} · E${q.episode}` : null, p.name].filter(Boolean).join(' · ') || null,
      itemId: localItemId,
    }),
    provider: p.id,
    providerName: p.name,
    name: s.name,
    description: s.description ?? null,
    quality: s.quality && QUALITY_RANK[s.quality] ? s.quality : null,
    hdr: (s.hdr ?? []).slice(0, 4).map(String),
    audio: (s.audio ?? []).slice(0, 6).map(String),
    sizeBytes: typeof s.sizeBytes === 'number' && s.sizeBytes > 0 ? s.sizeBytes : null,
    cached: !!s.cached || !!s.url,
    needsResolve: !s.url,
    bingeGroup: typeof s.bingeGroup === 'string' ? s.bingeGroup.slice(0, 120) : null,
    // Only https subtitle URLs (players fetch them directly, like any online subtitle).
    subtitles: (s.subtitles ?? []).map((x) => ({ url: x.url, language: x.language ?? null })),
  }));
  // Ready-to-play first, then quality, then size.
  streams.sort((a, b) => Number(b.cached) - Number(a.cached) || (QUALITY_RANK[b.quality ?? ''] ?? 0) - (QUALITY_RANK[a.quality ?? ''] ?? 0) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
  return { local: localItemId ? { itemId: localItemId } : null, streams, errors };
}

/** The stream the viewer's auto-play rule picks (null = ask). */
export function autoPick(streams: SourceStream[], mode: 'manual' | 'first' | 'regex' | undefined, regex: string | null | undefined): SourceStream | null {
  if (!streams.length || !mode || mode === 'manual') return null;
  if (mode === 'first') return streams[0];
  // Plain words separated by "|", matched as text (never a RegExp from user input: no catastrophic backtracking).
  const words = String(regex ?? '').toLowerCase().split('|').map((w) => w.trim()).filter(Boolean).slice(0, 20);
  if (!words.length) return null;
  return streams.find((s) => {
    const text = `${s.name} ${s.description ?? ''}`.toLowerCase();
    return words.some((w) => text.includes(w));
  }) ?? null;
}

/* --------------------------------- resolve --------------------------------- */

export interface ResolvedStream {
  url: string;
  headers: Record<string, string>;
  /** The provider / resolver may use home-network URLs (else the proxy's SSRF guard applies). */
  allowPrivate: boolean;
}

/** Resolver runs in progress, per token: parallel requests (play, speed test, resolve) share one. */
const resolving = new Map<string, Promise<ResolvedStream>>();

/** Token → a direct URL (through a resolver when needed). Used by the play proxy. */
export async function resolveToken(user: User, token: string): Promise<ResolvedStream> {
  assertExternalSources(user);
  const h = take(user.id, token);
  const providerPrivate = !!(streamProviders.get(h.provider) ?? searchProviders.get(h.provider))?.allowPrivateUrls;
  if (h.stream.url) return { url: h.stream.url, headers: h.stream.headers ?? {}, allowPrivate: h.resolvedPrivate ?? providerPrivate };
  const pending = resolving.get(token);
  if (pending) return pending;
  if (h.search) {
    const sp = searchProviders.get(h.provider);
    if (!sp?.play) throw new HttpError(409, 'No installed plugin can open this stream', 'no_resolver');
    takeBudget(user.id, 'resolve');
    const run = runSearchPlay(h, sp).finally(() => resolving.delete(token));
    resolving.set(token, run);
    return run;
  }
  const input = h.stream.resolve!;
  const r = [...resolvers.values()].find((x) => x.kinds.includes(input.kind));
  if (!r) throw new HttpError(409, 'No installed plugin can open this stream', 'no_resolver');
  // Every resolver run is rationed, whichever route asked for it (it can call a plugin's paid or rate-limited service).
  takeBudget(user.id, 'resolve');
  const run = runResolver(h, r, input).finally(() => resolving.delete(token));
  resolving.set(token, run);
  return run;
}

async function runResolver(h: Held, r: Resolver, input: NonNullable<ProviderStream['resolve']>): Promise<ResolvedStream> {
  let out: { url: string; headers?: Record<string, string> } | null;
  try {
    out = await withTimeout((signal) => Promise.resolve(r.resolve({ ...input, signal } as typeof input)), 60000, r.name);
  } catch (e) {
    throw new HttpError(502, `${r.name}: ${safeMessage(e)}`, 'resolve_failed');
  }
  if (!out?.url || !/^https?:\/\//i.test(out.url)) throw new HttpError(502, `${r.name} could not resolve this stream`, 'resolve_failed');
  // Cache the resolved link on the token (seeking makes many range requests).
  h.stream = { ...h.stream, url: out.url, headers: { ...(h.stream.headers ?? {}), ...(clean({ name: 'x', url: out.url, headers: out.headers })?.headers ?? {}) } };
  h.resolvedPrivate = !!r.allowPrivateUrls;
  return { url: out.url, headers: h.stream.headers ?? {}, allowPrivate: h.resolvedPrivate };
}

async function runSearchPlay(h: Held, sp: SearchProvider): Promise<ResolvedStream> {
  let out: Awaited<ReturnType<NonNullable<SearchProvider['play']>>>;
  try {
    out = await withTimeout((signal) => Promise.resolve(sp.play!(h.search!.id, signal)), 60000, sp.name);
  } catch (e) {
    throw new HttpError(502, `${sp.name}: ${safeMessage(e)}`, 'resolve_failed');
  }
  if (!out?.url || !/^https?:\/\//i.test(out.url)) throw new HttpError(502, `${sp.name} could not open this`, 'resolve_failed');
  h.stream = { ...h.stream, url: out.url, headers: clean({ name: 'x', url: out.url, headers: out.headers })?.headers ?? {} };
  if (out.hls === true) h.search = { ...h.search!, hls: true };
  h.resolvedPrivate = !!sp.allowPrivateUrls;
  return { url: out.url, headers: h.stream.headers ?? {}, allowPrivate: h.resolvedPrivate };
}

/** What a stream token plays, for its play session (title, provider, the library item it was found for). */
export function sourceLabel(user: User, token: string): Held['label'] {
  return take(user.id, token).label;
}

/** A stream token's play-session state (sourceSessions.ts); undefined until a client opted in. Throws for an expired token. */
export function sourceSessionState(user: User, token: string): { get: () => SourceSessionState | undefined; set: (s: SourceSessionState) => void } {
  const h = take(user.id, token);
  return { get: () => h.session, set: (s) => { h.session = s; } };
}

/** The tokens bound to a play session (an administrator stopped it). */
export function tokensForSession(sessionId: string): SourceSessionState[] {
  return [...held.values()].map((h) => h.session).filter((x): x is SourceSessionState => !!x && x.id === sessionId);
}

/** What the player loads: the server's proxy URL for this token (resolved first, so errors show before playback). */
export async function playFor(user: User, token: string): Promise<SourcePlay> {
  const r = await resolveToken(user, token);
  const h = take(user.id, token);
  const ext = (new URL(r.url).pathname.match(/\.(\w{2,4})$/)?.[1] ?? '').toLowerCase();
  const mimeType = isHlsToken(user, token) || ext === 'm3u8' ? 'application/vnd.apple.mpegurl' : mimeFor(ext, h.search?.kind === 'track');
  // Subtitles go through the server too (same origin for the player's <track>, SRT converted to WebVTT).
  const subtitles = (h.stream.subtitles ?? []).map((x, i) => ({ x, i })).filter(({ x }) => /^https:\/\//i.test(x.url))
    .map(({ x, i }) => ({ url: `/api/v1/sources/subtitle/${encodeURIComponent(token)}/${i}`, language: x.language ?? null }));
  return { url: `/api/v1/sources/play/${encodeURIComponent(token)}`, mimeType, subtitles };
}

const AUDIO_TYPES: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', weba: 'audio/webm' };

/** The type a player expects for a file extension (a song with an unknown one plays as MP3, a video as MP4). */
export function mimeFor(ext: string, audio: boolean): string {
  if (AUDIO_TYPES[ext]) return AUDIO_TYPES[ext];
  if (ext === 'mkv') return 'video/x-matroska';
  if (ext === 'webm') return audio ? 'audio/webm' : 'video/webm';
  return audio ? 'audio/mpeg' : 'video/mp4';
}

/** The token plays an HLS playlist (declared by its plugin, or a `.m3u8` path once resolved). */
export function isHlsToken(user: User, token: string): boolean {
  const h = take(user.id, token);
  if (h.search?.hls) return true;
  try {
    return !!h.stream.url && /\.m3u8$/i.test(new URL(h.stream.url).pathname);
  } catch {
    return false;
  }
}

/* --------------------------------- HLS proxy -------------------------------- */

/** Per token: at most this many playlist / segment URLs are remembered (a live playlist adds a few every refresh). */
const HLS_MAX_URLS = 3000;

/** The proxy number of an absolute URL of this token's HLS stream (playlists, segments, keys, init segments). */
export function hlsIndex(user: User, token: string, url: string): number {
  const h = take(user.id, token);
  const st: NonNullable<Held['hls']> = (h.hls ??= { urls: [] as string[], index: new Map<string, number>(), base: 0 });
  const seen = st.index.get(url);
  if (seen != null) return seen;
  const n = st.base + st.urls.length;
  st.urls.push(url);
  st.index.set(url, n);
  // Forget the oldest: a live stream's old segments are never asked for again.
  while (st.urls.length > HLS_MAX_URLS) {
    st.index.delete(st.urls.shift()!);
    st.base++;
  }
  return n;
}

/** The absolute URL behind a proxy number (null when unknown or forgotten). */
export function hlsUrl(user: User, token: string, n: number): string | null {
  const st = take(user.id, token).hls;
  if (!st || n < st.base) return null;
  return st.urls[n - st.base] ?? null;
}

/**
 * Rewrites an HLS playlist so every URI in it (variants, segments, keys, init segments, renditions) goes through
 * this server: `toProxy(absoluteUrl)` names the path. Lines and attributes it does not know are kept as they are.
 */
export function rewritePlaylist(text: string, baseUrl: string, toProxy: (absolute: string) => string): string {
  const abs = (u: string) => {
    try {
      const a = new URL(u, baseUrl);
      return /^https?:$/.test(a.protocol) ? a.href : null;
    } catch {
      return null;
    }
  };
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      // URI="…" attributes (EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA, EXT-X-I-FRAME-STREAM-INF, EXT-X-SESSION-KEY…).
      return line.replace(/URI="([^"]*)"/g, (m, u: string) => {
        const a = abs(u);
        return a ? `URI="${toProxy(a)}"` : m;
      });
    }
    const a = abs(t);
    return a ? toProxy(a) : '#';
  }).join('\n');
}

const SUBTITLE_MAX_BYTES = 2 * 1024 * 1024;

/** A stream's subtitle as WebVTT, fetched through the SSRF guard (15 s, 2 MB at most). */
export async function sourceSubtitle(user: User, token: string, index: number): Promise<string> {
  assertExternalSources(user);
  const h = take(user.id, token);
  const sub = (h.stream.subtitles ?? [])[index];
  if (!sub || !/^https:\/\//i.test(sub.url)) throw notFound('Subtitle not found');
  let text: string;
  try {
    const res = await safeFetch(sub.url, { headers: { 'User-Agent': 'Vibe', Accept: 'text/vtt, application/x-subrip, text/plain, */*' }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new HttpError(502, `The subtitle host answered HTTP ${res.status}`, 'source_failed');
    }
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      bytes += chunk.byteLength;
      if (bytes > SUBTITLE_MAX_BYTES) throw new HttpError(502, 'The subtitle is too large', 'source_failed');
      chunks.push(chunk);
    }
    text = Buffer.concat(chunks).toString('utf8');
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(502, `The subtitle could not be downloaded: ${safeMessage(e)}`, 'source_failed');
  }
  return toWebVtt(text);
}

/** SRT (or WebVTT, returned as is) → WebVTT: header, no cue numbers, "." before the milliseconds. */
export function toWebVtt(text: string): string {
  const t = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/.test(t)) return t;
  const cues = t.split(/\n{2,}/).map((b) => b.trim()).filter((b) => b.includes('-->')).map((b) => {
    const lines = b.split('\n');
    if (!lines[0].includes('-->')) lines.shift();
    lines[0] = lines[0].replace(/(\d+:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2');
    return lines.join('\n');
  });
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

/* -------------------------------- catalogs --------------------------------- */

export async function catalogRows(user: User): Promise<SourceCatalogRow[]> {
  assertExternalSources(user);
  const out: SourceCatalogRow[] = [];
  // Links to the library only for titles this viewer can see: one query for every IMDb id of every row.
  const a = accessClause(user);
  const known = new Map<string, string>();
  let localFor = (imdb: string): string | null => known.get(imdb) ?? null;
  const raw: { p: CatalogProvider; rows: Awaited<ReturnType<CatalogProvider['rows']>> }[] = [];
  await Promise.all([...catalogProviders.values()].map(async (p) => {
    try {
      raw.push({ p, rows: await withTimeout(() => Promise.resolve(p.rows()), PROVIDER_TIMEOUT_MS, p.name) });
    } catch (e) {
      log.debug(`${p.id} catalog: ${(e as Error).message}`);
    }
  }));
  const imdbIds = [...new Set(raw.flatMap((x) => (Array.isArray(x.rows) ? x.rows : []).flatMap((r) => (r?.items ?? []).map((i) => i?.imdbId)).filter((v): v is string => typeof v === 'string' && /^tt\d{5,10}$/.test(v))))].slice(0, 2000);
  for (let i = 0; i < imdbIds.length; i += 400) {
    const chunk = imdbIds.slice(i, i + 400);
    for (const r of db.all<{ id: string; imdb: string }>(`SELECT i.id, json_extract(i.external_ids, '$.imdb') AS imdb FROM items i WHERE i.type IN ('movie','show') AND json_extract(i.external_ids, '$.imdb') IN (${chunk.map(() => '?').join(',')}) AND ${a.sql}`, ...chunk, ...a.params)) {
      if (!known.has(r.imdb)) known.set(r.imdb, r.id);
    }
  }
  localFor = (imdb: string) => known.get(imdb) ?? null;
  for (const { p, rows } of raw) {
    {
      for (const r of (Array.isArray(rows) ? rows : []).slice(0, 20)) {
        if (!r || typeof r.title !== 'string' || !ID.test(String(r.id ?? ''))) continue;
        out.push({
          id: `${p.id}:${r.id}`, provider: p.id, title: r.title.slice(0, 120), type: r.type === 'show' ? 'show' : 'movie',
          items: (r.items ?? []).slice(0, 60).filter((x) => x && typeof x.title === 'string').map((x) => {
            const imdb = typeof x.imdbId === 'string' && /^tt\d{5,10}$/.test(x.imdbId) ? x.imdbId : null;
            const local = imdb ? localFor(imdb) : null;
            return {
              id: String(x.id).slice(0, 120), type: x.type === 'show' ? 'show' : 'movie', title: x.title.slice(0, 200), year: typeof x.year === 'number' ? x.year : null,
              posterUrl: typeof x.posterUrl === 'string' && /^https:\/\//.test(x.posterUrl) ? x.posterUrl : null, imdbId: imdb,
              tmdbId: typeof x.tmdbId === 'string' && /^\d{1,10}$/.test(x.tmdbId) ? x.tmdbId : null, libraryItemId: local,
            };
          }),
        });
      }
    }
  }
  return out;
}

/* --------------------------------- search ---------------------------------- */

const KINDS: SourceSearchKind[] = ['track', 'movie', 'episode', 'channel'];
/** Results seen lately, by ref (`<provider>:<id>`): a remembered queue plays them again after its token expired. */
const known = new Map<string, ProviderSearchResult>();
const KNOWN_MAX = 20000;
function remember(ref: string, r: ProviderSearchResult) {
  known.delete(ref);
  known.set(ref, r);
  while (known.size > KNOWN_MAX) known.delete(known.keys().next().value as string);
}

const https = (v: unknown) => (typeof v === 'string' && /^https:\/\//i.test(v) && v.length < 2000 ? v : null);
const text = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
const int = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? Math.round(v) : null);

function cleanResult(r: ProviderSearchResult): ProviderSearchResult | null {
  if (!r || typeof r.title !== 'string' || !r.title.trim()) return null;
  const id = String(r.id ?? '');
  if (!id || id.length > 500 || /[\r\n\0]/.test(id)) return null;
  if (!KINDS.includes(r.kind)) return null;
  const url = typeof r.url === 'string' && /^https?:\/\//i.test(r.url) ? r.url : undefined;
  return {
    id, kind: r.kind, title: r.title.trim().slice(0, 200), subtitle: text(r.subtitle ?? r.artist, 200), artist: text(r.artist, 200),
    album: text(r.album, 200), year: int(r.year, 3000), durationMs: int(r.durationMs, 7 * 24 * 3600000), posterUrl: https(r.posterUrl),
    overview: text(r.overview, 1000), live: r.live === true || r.kind === 'channel', season: int(r.season, 9999), episode: int(r.episode, 99999),
    url, headers: url ? clean({ name: 'x', url, headers: r.headers })?.headers ?? {} : undefined, hls: r.hls === true,
  };
}

/** A token for a search result of `provider`, held like a stream token. */
function holdResult(user: User, p: SearchProvider, r: ProviderSearchResult): string {
  return hold(user.id, p.id, { name: r.title, url: r.url, headers: r.headers ?? {} }, {
    title: r.title, subtitle: [r.subtitle, p.name].filter(Boolean).join(' · ') || null, itemId: null, posterUrl: r.posterUrl ?? null, durationMs: r.durationMs ?? null,
  }, { id: r.id, kind: r.kind, hls: !!r.hls, live: !!r.live });
}

function toResult(user: User, p: SearchProvider, r: ProviderSearchResult, token = holdResult(user, p, r)): SourceSearchResult {
  const ref = `${p.id}:${r.id}`;
  remember(ref, r);
  return {
    ref, token, provider: p.id, providerName: p.name, kind: r.kind, title: r.title, subtitle: r.subtitle ?? null, album: r.album ?? null,
    year: r.year ?? null, durationMs: r.live ? null : r.durationMs ?? null, posterUrl: r.posterUrl ?? null, overview: r.overview ?? null,
    live: !!r.live, season: r.season ?? null, episode: r.episode ?? null,
  };
}

/** Every search provider asked at once (10 s each); one failing never fails the others. */
export async function searchSources(user: User, q: string, kinds: SourceSearchKind[], limit = 20, scope: SourceSearchScope = 'search'): Promise<SourceSearchResponse> {
  assertExternalSources(user);
  const textQ = q.trim().slice(0, 200);
  const want = kinds.filter((k) => KINDS.includes(k));
  const ask = want.length ? want : KINDS;
  const errors: SourceSearchResponse['errors'] = [];
  if (!textQ) return { results: [], errors };
  const n = Math.max(1, Math.min(50, limit));
  const all = await Promise.all([...searchProviders.values()].filter((p) => p.kinds.some((k) => ask.includes(k))).map(async (p) => {
    try {
      const kindsFor = ask.filter((k) => p.kinds.includes(k));
      const list = await withTimeout((signal) => Promise.resolve(p.search({ text: textQ, kinds: kindsFor, limit: n, signal, scope })), PROVIDER_TIMEOUT_MS, p.name);
      return (Array.isArray(list) ? list : []).slice(0, n * 2).map(cleanResult)
        .filter((r): r is ProviderSearchResult => !!r && kindsFor.includes(r.kind)).slice(0, n).map((r) => toResult(user, p, r));
    } catch (e) {
      errors.push({ provider: p.name, message: safeMessage(e) });
      log.debug(`${p.id} search: ${(e as Error).message}`);
      return [];
    }
  }));
  return { results: all.flat(), errors };
}

/**
 * Browse rows of every search provider that offers `browse` for this kind (a Discover tab before a search): up to
 * 8 rows each, `limit` results per row, cleaned and playable like search results. One failing never fails the others.
 */
export async function browseSources(user: User, kind: SourceSearchKind, limit = 20): Promise<SourceBrowseRow[]> {
  assertExternalSources(user);
  if (!KINDS.includes(kind)) return [];
  const n = Math.max(1, Math.min(50, limit));
  const per = await Promise.all([...searchProviders.values()].filter((p) => typeof p.browse === 'function' && p.kinds.includes(kind)).map(async (p) => {
    try {
      const rows = await withTimeout((signal) => Promise.resolve(p.browse!({ kinds: [kind], limit: n, signal })), PROVIDER_TIMEOUT_MS, p.name);
      const out: SourceBrowseRow[] = [];
      for (const r of (Array.isArray(rows) ? rows : []).slice(0, 8)) {
        const title = text(r?.title, 120);
        if (!title || !ID.test(String(r?.id ?? ''))) continue;
        const results = (Array.isArray(r.results) ? r.results : []).slice(0, n * 2).map(cleanResult)
          .filter((x): x is ProviderSearchResult => !!x && x.kind === kind).slice(0, n).map((x) => toResult(user, p, x));
        if (results.length) out.push({ id: `${p.id}:${r.id}`, provider: p.id, providerName: p.name, title, results });
      }
      return out;
    } catch (e) {
      log.debug(`${p.id} browse: ${(e as Error).message}`);
      return [];
    }
  }));
  return per.flat();
}

/** A token for a remembered result (`ref`): from memory, else the provider's `item(id)`. 404 when it is gone. */
export async function tokenForRef(user: User, ref: string): Promise<string> {
  assertExternalSources(user);
  // Provider ids are "<plugin id>:<local id>"; the result id follows the next ":".
  const p = typeof ref === 'string' ? [...searchProviders.values()].find((x) => ref.startsWith(`${x.id}:`)) : undefined;
  if (!p) throw notFound('That source is no longer available');
  const id = ref.slice(p.id.length + 1);
  let r = known.get(ref) ?? null;
  if (!r && p.item) {
    try {
      r = cleanResult(await withTimeout(() => Promise.resolve(p.item!(id)), PROVIDER_TIMEOUT_MS, p.name) as ProviderSearchResult);
    } catch (e) {
      throw new HttpError(502, `${p.name}: ${safeMessage(e)}`, 'source_failed');
    }
  }
  if (!r || r.id !== id) throw notFound('That song or video is no longer available');
  return toResult(user, p, r).token;
}

/** What a search-result token plays: kind and live (for the player), title, artwork and length. */
export function resultInfo(user: User, token: string) {
  const h = take(user.id, token);
  return { search: h.search ?? null, label: h.label };
}
