/**
 * Jellyfin apps: a small router behind `/jellyfin/*`. Jellyfin's paths are matched without regard to case (the apps
 * differ: `/Users/{id}/Views`, `/users/{id}/views`); parameter values keep theirs. A literal segment beats a
 * `{param}` in the same place, whatever order the routes were registered in. Each route says whether it answers
 * without a token (`public`) and whether it serves media (`media`: media tokens and tokens in the address work there).
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { authenticate, authenticateApiKey, type AuthContext } from '../../services/auth.js';
import { parseJellyfinAuth, type JfClient } from '../../services/jellyfin/clientAuth.js';
import { noteJellyfinDevice } from '../../services/jellyfin/devices.js';
import { jellyfinEnabled } from '../../services/jellyfin/settings.js';
import { HttpError } from '../../util/errors.js';
import { rememberValidToken } from '../../util/rateLimit.js';
import { securityEvent } from '../../util/securityLog.js';

export interface JfQuery {
  get(name: string): string | undefined;
  list(name: string): string[];
  bool(name: string): boolean | undefined;
  int(name: string): number | undefined;
}

export interface JfCall {
  req: FastifyRequest;
  reply: FastifyReply;
  params: Record<string, string>;
  q: JfQuery;
  body: any;
  auth: AuthContext | null;
  client: JfClient;
}

type Method = 'GET' | 'POST' | 'DELETE';
type Handler = (c: JfCall) => unknown;
interface JfRoute {
  method: Method;
  pattern: string;
  public: boolean;
  media: boolean;
  headerTokenOnly: boolean;
  startsSession: boolean;
  /** Runs in place of `handler` on a HEAD request (after the same authentication). */
  head?: Handler;
  regex: RegExp;
  names: string[];
  /** Per segment: 0 literal, 1 literal with a parameter in it (`stream.{container}`), 2 parameter. */
  rank: number[];
  handler: Handler;
}

const routes: JfRoute[] = [];
let sorted: JfRoute[] | null = null;

export const JF_ROUTES: ReadonlyArray<{ method: string; pattern: string; public: boolean; media: boolean }> = routes;

const escapeRe = (s: string) => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');

export function route(method: Method, pattern: string, handler: Handler, opts: { public?: boolean; media?: boolean; headerTokenOnly?: boolean; startsSession?: boolean; head?: Handler } = {}): void {
  const names: string[] = [];
  const source = pattern.split(/(\{[^}]+\})/).map((part) => {
    const m = /^\{([^}]+)\}$/.exec(part);
    if (!m) return escapeRe(part);
    names.push(m[1]);
    return '([^/]+)';
  }).join('');
  const rank = pattern.split('/').filter(Boolean).map((seg) => (/^\{[^}]+\}$/.test(seg) ? 2 : seg.includes('{') ? 1 : 0));
  routes.push({
    method, pattern, handler, names, rank, regex: new RegExp(`^${source}$`, 'i'),
    public: !!opts.public, media: !!opts.media, headerTokenOnly: !!opts.headerTokenOnly, startsSession: !!opts.startsSession, head: opts.head,
  });
  sorted = null;
}

/** Literal segments first, compared from the left; otherwise registration order (Array.prototype.sort is stable). */
function byPrecedence(a: JfRoute, b: JfRoute): number {
  for (let i = 0; i < Math.min(a.rank.length, b.rank.length); i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
  // Routes of different lengths never match the same path; ordering them keeps the comparison transitive (a prefix tie would not be).
  return a.rank.length - b.rank.length;
}

function decode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function match(method: string, path: string): { route: JfRoute; params: Record<string, string> } | null {
  sorted ??= [...routes].sort(byPrecedence);
  const want = method === 'HEAD' ? 'GET' : method;
  for (const r of sorted) {
    if (r.method !== want) continue;
    const m = r.regex.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    r.names.forEach((name, i) => (params[name] = decode(m[i + 1])));
    return { route: r, params };
  }
  return null;
}

/** The query string, names matched without regard to case; lists merge repeated keys and comma-separated values. */
export function makeQuery(search: string): JfQuery {
  const all = new Map<string, string[]>();
  for (const [k, v] of new URLSearchParams(search)) {
    const key = k.toLowerCase();
    const list = all.get(key) ?? [];
    list.push(v);
    all.set(key, list);
  }
  const get = (name: string) => all.get(name.toLowerCase())?.[0];
  return {
    get,
    list: (name) => (all.get(name.toLowerCase()) ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean),
    bool: (name) => {
      const v = get(name)?.toLowerCase();
      return v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : undefined;
    },
    int: (name) => {
      const v = get(name);
      return v !== undefined && /^\s*-?\d+\s*$/.test(v) ? parseInt(v, 10) : undefined;
    },
  };
}

/** A 403 for what the website could change but only Vibe's own pages may. */
export const manageInVibe = (path: string) => new HttpError(403, 'Manage this in Vibe: ' + path, 'manage_in_vibe');

/** A body field by name, matched without regard to case. */
export function bodyField(body: unknown, name: string): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(body)) if (k.toLowerCase() === want) return v;
  return undefined;
}

const notFound = () => new HttpError(404, 'Not found', 'not_found');
const MEDIA_ONLY = 'A token in the address only opens media; send it in the Authorization header';

function isStream(v: unknown): boolean {
  return !!v && typeof v === 'object' && typeof (v as { pipe?: unknown }).pipe === 'function';
}

/** The Fastify handler for `/jellyfin/*`. */
export async function dispatch(req: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
  try {
    if (!jellyfinEnabled()) throw notFound();
    const qs = req.url.indexOf('?');
    const rawPath = (qs >= 0 ? req.url.slice(0, qs) : req.url).replace(/^\/jellyfin/i, '');
    const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
    const found = match(req.method, path);
    if (!found) throw notFound();
    const { route: r, params } = found;

    const client = parseJellyfinAuth(req);
    const token = client.token;
    let auth: AuthContext | null = null;
    if (token) {
      auth = token.startsWith('mmk_') ? authenticateApiKey(token) : authenticate(token);
      if (!auth && token.startsWith('mmk_')) securityEvent('AUTH_FAIL', req.ip, { reason: 'api_key' });
      // Media tokens open media only.
      if (!r.media && (token.startsWith('mmd_') || token.startsWith('mmu_'))) throw new HttpError(401, 'This token only opens media', 'unauthorized');
      // A token in the address (or a media token anywhere) opens media only, as Vibe's own authHook rule.
      if (auth && (client.tokenFrom === 'query' || auth.viaUrlToken)) {
        if (r.method === 'GET' && r.media && !r.headerTokenOnly) auth = { ...auth, viaUrlToken: true, inAddress: true };
        else throw new HttpError(403, MEDIA_ONLY, 'url_token_media_only');
      }
    }
    if (!r.public && !auth) throw new HttpError(401, 'Authentication required', 'unauthorized');
    if (auth) rememberValidToken(token);
    if (auth && client.client && !/^mm[kdu]_/.test(token ?? '')) noteJellyfinDevice(auth.deviceRowId, client.client);
    // addressTokenGuard (app.ts) refuses JSON answers to a media-only context, as everywhere else in Vibe.
    req.auth = auth;
    // A HEAD probe of a route that starts a session (PlaybackInfo) must not start one.
    if (req.method === 'HEAD' && r.startsSession && !r.head) return reply.code(200).send();

    const result = await (req.method === 'HEAD' && r.head ? r.head : r.handler)({ req, reply, params, q: makeQuery(qs >= 0 ? req.url.slice(qs + 1) : ''), body: req.body ?? {}, auth, client });
    if (result === reply || reply.sent) return reply;
    if (r.media && (typeof result === 'string' || Buffer.isBuffer(result) || isStream(result))) return reply.send(result);
    if (result === undefined) return reply.code(204).send();
    // A bare string on a JSON route (`/System/Ping`) is a JSON string, as Jellyfin sends it.
    if (typeof result === 'string') return reply.type('application/json; charset=utf-8').send(JSON.stringify(result));
    return reply.send(result);
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    if (reply.sent) return reply;
    return reply.code(err.statusCode).type('application/json; charset=utf-8').send({ Message: err.message });
  }
}
