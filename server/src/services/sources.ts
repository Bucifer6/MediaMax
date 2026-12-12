import crypto from 'node:crypto';
import type { SourceCatalogRow, SourcePlay, SourceQuery, SourceStream, SourceStreamsResponse, User } from '@mediamax/shared';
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

const streamProviders = new Map<string, StreamProvider>();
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
    },
    unregister: () => {
      closed = true;
      mine.forEach((m) => m.map.delete(m.id));
    },
  };
}

export const hasSourcePlugins = () => streamProviders.size > 0 || catalogProviders.size > 0;

/* -------------------------------- permission -------------------------------- */

function assertExternalSources(user: User) {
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
  label: { title: string; subtitle: string | null; itemId: string | null };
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

function hold(userId: string, provider: string, stream: ProviderStream, label: Held['label']): string {
  const token = crypto.randomBytes(18).toString('base64url');
  held.set(token, { userId, provider, stream, at: Date.now(), label });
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
  if (!streamProviders.has(h.provider)) {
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
  const providerPrivate = !!streamProviders.get(h.provider)?.allowPrivateUrls;
  if (h.stream.url) return { url: h.stream.url, headers: h.stream.headers ?? {}, allowPrivate: h.resolvedPrivate ?? providerPrivate };
  const pending = resolving.get(token);
  if (pending) return pending;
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
  if (ext === 'm3u8') throw new HttpError(422, 'HLS playlists from source plugins are not supported yet', 'unsupported_stream');
  const mimeType = ext === 'mkv' ? 'video/x-matroska' : ext === 'webm' ? 'video/webm' : 'video/mp4';
  // Subtitles go through the server too (same origin for the player's <track>, SRT converted to WebVTT).
  const subtitles = (h.stream.subtitles ?? []).map((x, i) => ({ x, i })).filter(({ x }) => /^https:\/\//i.test(x.url))
    .map(({ x, i }) => ({ url: `/api/v1/sources/subtitle/${encodeURIComponent(token)}/${i}`, language: x.language ?? null }));
  return { url: `/api/v1/sources/play/${encodeURIComponent(token)}`, mimeType, subtitles };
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
