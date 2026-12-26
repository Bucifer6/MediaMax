import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { SourceQuery, SourceSearchKind, SourceStartRequest, SourceStartResponse } from '@mediamax/shared';
import type { AuthContext } from '../services/auth.js';
import { remoteAddr, requireUser } from '../http.js';
import { badRequest, HttpError, notFound } from '../util/errors.js';
import { keyedFetch, safeFetch } from '../util/net.js';
import { assertCanStartSession, assertRemoteAllowed } from '../services/playback.js';
import {
  autoPick, catalogRows, findStreams, hlsIndex, hlsUrl, isHlsToken, playFor, queryForItem, resolveToken, resultInfo, rewritePlaylist,
  browseSources, searchSources, sourceSubtitle, takeBudget, tokenForRef, type ResolvedStream,
} from '../services/sources.js';
import { liveSourceSession, sourceHeartbeat, startSourceSession } from '../services/sourceSessions.js';

/** Only media types are served from the proxy (an add-on must never serve HTML or script from this origin). */
const MEDIA_TYPE = /^(video\/[\w.+-]+|audio\/[\w.+-]+|application\/(octet-stream|x-matroska|mp4))(;.*)?$/i;

/** HLS playlists are read whole to rewrite them: at most this much. */
const PLAYLIST_MAX_BYTES = 4 * 1024 * 1024;
const PLAYLIST_TYPE = /mpegurl/i;

async function readText(res: Response, max: number): Promise<string> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    bytes += chunk.byteLength;
    if (bytes > max) throw new HttpError(502, 'The playlist is too large', 'source_failed');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Sends a source's answer to the player: an HLS playlist rewritten so every URI in it comes back through
 * /sources/hls/:token/:n (with the media token, for players that can't send headers), anything else streamed with
 * Range support as a media type only.
 */
async function relay(req: FastifyRequest, reply: FastifyReply, ctx: AuthContext, token: string, r: ResolvedStream, url: string, playlist: boolean) {
  const ctrl = new AbortController();
  req.raw.on('close', () => ctrl.abort());
  const headers: Record<string, string> = { 'User-Agent': 'Vibe', ...r.headers };
  const range = !playlist && typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : null;
  if (range) headers.Range = range;
  const res = await fetchSource({ ...r, url }, headers, ctrl.signal);
  if (!res.ok && res.status !== 206) {
    await res.body?.cancel().catch(() => undefined);
    if (res.status === 416) return reply.status(416).header('Content-Range', res.headers.get('content-range') ?? 'bytes */*').send();
    throw new HttpError(502, `The source answered HTTP ${res.status}`, 'source_failed');
  }
  const type = res.headers.get('content-type') ?? '';
  reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Cache-Control', 'no-store');
  let finalUrl = url;
  try {
    finalUrl = res.url || url;
  } catch {
    /* keep the asked URL */
  }
  if (playlist || PLAYLIST_TYPE.test(type) || /\.m3u8$/i.test(new URL(finalUrl).pathname)) {
    const text = await readText(res, PLAYLIST_MAX_BYTES);
    if (!/^\uFEFF?#EXTM3U/.test(text.trimStart())) {
      // Not a playlist after all (a provider guessed): nothing else is served from it.
      throw new HttpError(502, 'The source did not answer with a playlist', 'source_failed');
    }
    const q = `?token=${encodeURIComponent(ctx.token)}`;
    const out = rewritePlaylist(text, finalUrl, (a) => `/api/v1/sources/hls/${encodeURIComponent(token)}/${hlsIndex(ctx.user, token, a)}${q}`);
    reply.status(200).header('Content-Type', 'application/vnd.apple.mpegurl');
    return reply.send(out);
  }
  reply.status(res.status);
  for (const h of ['content-length', 'content-range', 'accept-ranges']) {
    const v = res.headers.get(h);
    if (v) reply.header(h, v);
  }
  // HLS segments come as MPEG-TS (video/mp2t), fMP4 or AAC: all media types.
  reply.header('Content-Type', MEDIA_TYPE.test(type) ? type : 'application/octet-stream');
  if (req.method === 'HEAD') {
    await res.body?.cancel().catch(() => undefined);
    return reply.send();
  }
  return reply.send(res.body ? Readable.fromWeb(res.body as never) : '');
}

/**
 * Opens the source: through the SSRF guard unless the plugin declared home-network URLs. Either way a redirect to
 * another host is followed without the plugin's key headers. Gives up when no response
 * headers arrive within 15 s; once they have, the body streams for as long as `signal` allows.
 */
async function fetchSource(r: ResolvedStream, headers: Record<string, string>, signal: AbortSignal, ms = 15000): Promise<Response> {
  const ctrl = new AbortController();
  if (signal.aborted) ctrl.abort(signal.reason);
  else signal.addEventListener('abort', () => ctrl.abort(signal.reason), { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, ms);
  try {
    return r.allowPrivate ? await keyedFetch(r.url, { headers, signal: ctrl.signal }, 'dropKey') : await safeFetch(r.url, { headers, signal: ctrl.signal });
  } catch (e) {
    if (timedOut) throw new HttpError(504, 'The source did not answer in time', 'source_timeout');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bring your own sources (services/sources.ts): catalogs and streams from source plugins, played through this
 * server. Every route checks that the user may use external sources (admin switch, never Kids profiles).
 */
export default async function sourceRoutes(app: FastifyInstance) {
  app.get('/sources/catalogs', async (req) => catalogRows(requireUser(req).user));

  /** Streams for a library item (?itemId=) or by ids (?type=movie|episode&imdbId=&tmdbId=&season=&episode=&title=). */
  app.get<{ Querystring: Record<string, string | undefined> }>('/sources/streams', async (req) => {
    const { user } = requireUser(req);
    const q = req.query;
    let query: SourceQuery;
    let localId: string | null = null;
    if (q.itemId) {
      query = queryForItem(user, q.itemId);
      localId = q.itemId;
    } else {
      const imdbId = q.imdbId && /^tt\d{5,10}$/.test(q.imdbId) ? q.imdbId : null;
      const tmdbId = q.tmdbId && /^\d{1,10}$/.test(q.tmdbId) ? q.tmdbId : null;
      if (!imdbId && !tmdbId) throw badRequest('itemId, imdbId or tmdbId is required');
      const type = q.type === 'episode' ? 'episode' : 'movie';
      const n = (v: string | undefined) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined);
      if (type === 'episode' && (n(q.season) == null || n(q.episode) == null)) throw badRequest('season and episode are required for an episode');
      query = { type, imdbId, tmdbId, title: String(q.title ?? '').slice(0, 200), year: n(q.year) ?? null, season: n(q.season), episode: n(q.episode) };
    }
    const res = await findStreams(user, query, localId);
    const auto = autoPick(res.streams, user.preferences.sourceAutoplay, user.preferences.sourceAutoplayRegex);
    return { ...res, autoPlayToken: auto?.token ?? null };
  });

  /**
   * Resolve a plugin's stream reference and get the URL the player loads. Always checks the home-network-only switch and
   * the stream limit, like playing a library item. With `session: true` (current web and app players) it also starts a
   * play session for the stream (services/sourceSessions.ts): it counts towards the account's stream limit and shows as
   * now playing until the player stops it (POST /sources/heartbeat with state "stopped") or stops reporting, when it is
   * reaped; it comes back while the stream still plays. Older players don't send it: no session (they never stop one).
   */
  app.post<{ Body: { token?: string; session?: boolean } }>('/sources/resolve', async (req) => {
    const ctx = requireUser(req);
    const { user } = ctx;
    const token = req.body?.token;
    if (typeof token !== 'string') throw badRequest('token is required');
    const addr = remoteAddr(req);
    // Starting playback: the same home-network-only switch and stream limit as playing a library item (checked before
    // the resolver runs, and again when the session is registered).
    assertCanStartSession(ctx, addr);
    // Rationed in resolveToken (every route that runs a resolver is).
    const play = await playFor(user, token);
    if (req.body?.session !== true) return play;
    return { ...play, sessionId: startSourceSession(ctx, token, addr) };
  });

  /**
   * A source player's heartbeat (every ~15 s, and once when it opens or comes back): progress for the stream's play
   * session, registered again when it ended while the stream plays on. Answers the session id to use from now on
   * (null: none can be held right now, e.g. over the stream limit; keep sending heartbeats). `state: "stopped"` ends it.
   */
  app.post<{ Body: { token?: string; positionMs?: number; durationMs?: number; state?: string; subtitleIndex?: number | null } }>('/sources/heartbeat', async (req) => {
    const ctx = requireUser(req);
    const b = req.body ?? {};
    if (typeof b.token !== 'string') throw badRequest('token is required');
    const state = b.state === 'paused' || b.state === 'stopped' ? b.state : 'playing';
    const durationMs = typeof b.durationMs === 'number' && Number.isFinite(b.durationMs) ? b.durationMs : undefined;
    return sourceHeartbeat(ctx, b.token, { positionMs: Number(b.positionMs) || 0, durationMs, state, subtitleIndex: b.subtitleIndex }, remoteAddr(req));
  });

  /**
   * The stream itself, proxied with Range support and the provider's headers. Remote URLs go through the SSRF guard
   * (no private / LAN addresses, re-checked on every redirect) unless the plugin declared home-network URLs.
   */
  app.get<{ Params: { token: string } }>('/sources/play/:token', async (req, reply) => {
    const ctx = requireUser(req);
    const { user } = ctx;
    const addr = remoteAddr(req);
    // The server's upload bandwidth: refused outside the home network when the account may only stream at home.
    assertRemoteAllowed(user, addr);
    const r = await resolveToken(user, req.params.token);
    // Bytes flowing (seeks, buffering) keep the stream's play session alive, besides the player's heartbeats, and bring
    // it back when it ended while the stream plays on (sourceSessions.ts: never beyond the stream limit).
    liveSourceSession(ctx, req.params.token, addr, 'proxy');
    return relay(req, reply, ctx, req.params.token, r, r.url, isHlsToken(user, req.params.token));
  });

  /** A playlist, segment, key or init segment of a proxied HLS stream (numbers handed out by the rewritten playlist). */
  app.get<{ Params: { token: string; n: string } }>('/sources/hls/:token/:n', async (req, reply) => {
    const ctx = requireUser(req);
    const { user } = ctx;
    const addr = remoteAddr(req);
    assertRemoteAllowed(user, addr);
    if (!/^\d{1,9}$/.test(req.params.n)) throw badRequest('Invalid segment');
    const r = await resolveToken(user, req.params.token);
    const url = hlsUrl(user, req.params.token, Number(req.params.n));
    if (!url) throw notFound('That part of the stream has expired');
    liveSourceSession(ctx, req.params.token, addr, 'proxy');
    return relay(req, reply, ctx, req.params.token, r, url, false);
  });

  /** Plugins' search results (songs, films, episodes, live channels) for ?q= (?kinds=track,movie,episode,channel). */
  app.get<{ Querystring: { q?: string; kinds?: string; limit?: string; scope?: string } }>('/sources/search', async (req) => {
    const { user } = requireUser(req);
    const kinds = String(req.query.kinds ?? '').split(',').map((k) => k.trim()).filter(Boolean) as SourceSearchKind[];
    const limit = /^\d{1,2}$/.test(req.query.limit ?? '') ? Number(req.query.limit) : 20;
    // ?scope=discover: the viewer searched inside Discover, so a plugin that keeps out of ordinary searches may answer.
    return searchSources(user, String(req.query.q ?? ''), kinds, limit, req.query.scope === 'discover' ? 'discover' : 'search');
  });

  /** Plugins' browse rows for one kind (?kind=track|movie|episode): a Discover tab before anything is searched. */
  app.get<{ Querystring: { kind?: string; limit?: string } }>('/sources/browse', async (req) => {
    const { user } = requireUser(req);
    const limit = /^\d{1,2}$/.test(req.query.limit ?? '') ? Number(req.query.limit) : 20;
    return browseSources(user, String(req.query.kind ?? 'track') as SourceSearchKind, limit);
  });

  /**
   * Play a search result like a library item: the same PlaybackInfo as POST /playback/:itemId, with a play session
   * (stream limit, home-network switch, now playing). Progress and stop go to the usual /playback/sessions routes
   * (send `sourceToken` with progress so an ended session comes back). An expired token is replaced through `ref`.
   */
  app.post<{ Body: SourceStartRequest }>('/sources/start', async (req): Promise<SourceStartResponse> => {
    const ctx = requireUser(req);
    const { user } = ctx;
    const b = req.body ?? {};
    const addr = remoteAddr(req);
    assertCanStartSession(ctx, addr);
    let token = typeof b.token === 'string' ? b.token : null;
    if (token) {
      try {
        resultInfo(user, token);
      } catch (e) {
        if (!(e instanceof HttpError && e.statusCode === 404) || typeof b.ref !== 'string') throw e;
        token = null;
      }
    }
    if (!token) {
      if (typeof b.ref !== 'string') throw badRequest('token or ref is required');
      token = await tokenForRef(user, b.ref);
    }
    const info = resultInfo(user, token);
    if (!info.search) throw badRequest('That stream is not a search result');
    const play = await playFor(user, token);
    const sessionId = startSourceSession(ctx, token, addr);
    const live = info.search.live;
    const startMs = !live && typeof b.startMs === 'number' && b.startMs > 0 ? Math.round(b.startMs) : 0;
    return {
      sessionId, itemId: null, channelId: null, method: 'direct',
      url: `${play.url}?token=${encodeURIComponent(ctx.token)}`, mimeType: play.mimeType, isHls: /mpegurl/i.test(play.mimeType),
      startMs, streamStartMs: 0, durationMs: live ? null : info.label.durationMs ?? null, audioStreams: [], subtitles: [], markers: [],
      nextItemId: null, title: info.label.title, subtitle: info.label.subtitle, posterUrl: info.label.posterUrl ?? null, backdropUrl: null,
      sourceToken: token,
    };
  });

  /** A stream's subtitle, fetched by the server and served as WebVTT from this origin (the player's <track>). */
  app.get<{ Params: { token: string; index: string } }>('/sources/subtitle/:token/:index', async (req, reply) => {
    const { user } = requireUser(req);
    assertRemoteAllowed(user, remoteAddr(req));
    if (!/^\d{1,2}$/.test(req.params.index)) throw badRequest('Invalid subtitle');
    const vtt = await sourceSubtitle(user, req.params.token, Number(req.params.index));
    reply.header('Content-Type', 'text/vtt; charset=utf-8');
    reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'private, no-store');
    return reply.send(vtt);
  });

  /** Stream speed test: reads up to 8 MB (or 10 s) of the stream and reports the throughput. */
  app.post<{ Body: { token?: string } }>('/sources/speedtest', async (req) => {
    const { user } = requireUser(req);
    if (typeof req.body?.token !== 'string') throw badRequest('token is required');
    assertRemoteAllowed(user, remoteAddr(req));
    takeBudget(user.id, 'speedtest');
    const r = await resolveToken(user, req.body.token);
    const limit = 8 * 1024 * 1024;
    const headers = { 'User-Agent': 'Vibe', ...r.headers, Range: `bytes=0-${limit - 1}` };
    const started = Date.now();
    const signal = AbortSignal.timeout(10000);
    const res = await fetchSource(r, headers, signal);
    if (!res.ok && res.status !== 206) {
      await res.body?.cancel().catch(() => undefined);
      throw new HttpError(502, `The source answered HTTP ${res.status}`, 'source_failed');
    }
    let bytes = 0;
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength;
        if (bytes >= limit) break;
      }
    } catch {
      /* timed out: measure what arrived */
    }
    const secs = Math.max(0.05, (Date.now() - started) / 1000);
    return { bytes, seconds: Math.round(secs * 100) / 100, mbps: Math.round(((bytes * 8) / secs / 1e6) * 10) / 10 };
  });
}
