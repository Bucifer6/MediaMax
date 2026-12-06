import type { SimklPin, SimklStatus, TrackingSyncResult, User } from '@mediamax/shared';
import { db } from '../db.js';
import { badRequest, HttpError } from '../util/errors.js';
import { parseJson, sleep, trimTrailingSlashes } from '../util/misc.js';
import { logger } from '../util/log.js';
import { getSettings } from './settings.js';
import { bus } from './events.js';
import { getUser } from './auth.js';
import { runImport, type OutsideIds } from './tracking.js';

const log = logger('simkl');

/**
 * SIMKL (simkl.com): two-way watch tracking for movies, shows and anime.
 *  - Sign-in: the PIN flow (the viewer enters a code at simkl.com/pin); only the admin's client id is needed.
 *  - Push (on by default): plays finished or marked watched go to SIMKL history; My List additions go to "Plan to watch".
 *  - Pull (on by default, every 6 h and on "Sync now"): watched titles, watched episodes and Plan to watch → My List.
 *    The 6-hourly pull first asks /sync/activities and skips accounts with nothing new.
 * Requests are made by the server; nothing is sent until a viewer connects their own account.
 */

const api = () => trimTrailingSlashes(process.env.MEDIAMAX_SIMKL_API_BASE ?? 'https://api.simkl.com');
const clientId = () => getSettings().simkl?.clientId || null;

function headers(token?: string): Record<string, string> {
  const id = clientId();
  if (!id) throw badRequest('SIMKL is not configured on this server');
  return { 'simkl-api-key': id, 'Content-Type': 'application/json', 'User-Agent': 'Vibe', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

async function call<T>(method: 'GET' | 'POST', path: string, token?: string, body?: unknown): Promise<T> {
  const res = await fetch(api() + path, { method, headers: headers(token), body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (res.status === 401) throw new HttpError(502, 'SIMKL sign-in has expired: connect again', 'provider_error');
  if (!res.ok) throw new HttpError(502, `SIMKL returned HTTP ${res.status}`, 'provider_error');
  const text = await res.text();
  try {
    return (text ? JSON.parse(text) : null) as T;
  } catch {
    throw new HttpError(502, 'SIMKL sent an unreadable reply', 'provider_error');
  }
}

export function simklStatus(userId: string): SimklStatus {
  const acc = db.get('SELECT * FROM simkl_accounts WHERE user_id = ?', userId);
  return {
    available: !!clientId(), connected: !!acc, push: acc ? !!acc.push : false, pull: acc ? !!acc.pull : false,
    lastPullAt: acc?.last_pull_at ?? null, lastPull: parseJson<TrackingSyncResult | null>(acc?.last_pull, null),
  };
}

const pending = new Map<string, { cancel: boolean }>();

/** Start the PIN sign-in; the server polls in the background until the viewer approves or the code expires. */
export async function startSimklPin(userId: string): Promise<SimklPin> {
  const id = clientId();
  if (!id) throw badRequest('SIMKL is not configured on this server');
  const j = await call<{ result?: string; user_code?: string; verification_url?: string; verification_uri?: string; expires_in?: number; interval?: number }>(
    'GET', `/oauth/pin?client_id=${encodeURIComponent(id)}&redirect=${encodeURIComponent('urn:ietf:wg:oauth:2.0:oob')}`);
  if (j?.result !== 'OK' || !j.user_code) throw new HttpError(502, 'SIMKL did not return a code', 'provider_error');
  const userCode = j.user_code;
  const expiresIn = Math.max(60, Number(j.expires_in) || 900);
  const interval = Math.max(2, Number(j.interval) || 5);
  const prev = pending.get(userId);
  if (prev) prev.cancel = true;
  const state = { cancel: false };
  pending.set(userId, state);
  void (async () => {
    const deadline = Date.now() + expiresIn * 1000;
    while (!state.cancel && Date.now() < deadline) {
      await sleep(interval * 1000);
      try {
        const r = await call<{ result?: string; access_token?: string }>('GET', `/oauth/pin/${encodeURIComponent(userCode)}?client_id=${encodeURIComponent(id)}`);
        if (state.cancel) break;
        if (r?.result === 'OK' && r.access_token) {
          db.upsert('simkl_accounts', { user_id: userId, access_token: r.access_token, push: 1, pull: 1 }, 'user_id');
          log.info(`SIMKL connected for user ${userId}`);
          break;
        }
      } catch {
        /* pending or a network blip: keep polling */
      }
    }
    if (pending.get(userId) === state) pending.delete(userId);
  })();
  return { userCode, verificationUrl: j.verification_url ?? j.verification_uri ?? 'https://simkl.com/pin', expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(), intervalSeconds: interval };
}

/** Stop waiting for a PIN the viewer cancelled. */
export function cancelSimklPin(userId: string) {
  const p = pending.get(userId);
  if (p) p.cancel = true;
}

export function disconnectSimkl(userId: string) {
  const p = pending.get(userId);
  if (p) p.cancel = true;
  db.run('DELETE FROM simkl_accounts WHERE user_id = ?', userId);
}

export function setSimklOptions(userId: string, o: { push?: boolean; pull?: boolean }) {
  if (typeof o.push === 'boolean') db.run('UPDATE simkl_accounts SET push = ? WHERE user_id = ?', o.push, userId);
  if (typeof o.pull === 'boolean') db.run('UPDATE simkl_accounts SET pull = ? WHERE user_id = ?', o.pull, userId);
}

/* --------------------------------- pull --------------------------------- */

interface SIds { imdb?: string; tmdb?: string | number; tvdb?: string | number; simkl?: number }
interface SEntry {
  status?: string;
  last_watched_at?: string | null;
  added_to_watchlist_at?: string | null;
  movie?: { ids?: SIds };
  show?: { ids?: SIds };
  seasons?: { number: number; episodes?: { number: number; watched_at?: string | null }[] }[];
}
const sids = (i: SIds | undefined): OutsideIds => ({ imdb: i?.imdb ?? null, tmdb: i?.tmdb ?? null, tvdb: i?.tvdb ?? null });

const running = new Set<string>();

/**
 * The account's last /sync/activities "all" time after a pull that saw it (kept in memory: after a restart the first
 * scheduled pull is a full one again). Imports only add, so a pull of just the changes since then is enough.
 */
const lastActivity = new Map<string, string>();

/** "Sync now": always pulls everything. */
export async function pullFromSimkl(userId: string): Promise<TrackingSyncResult> {
  return (await pull(userId, false))!;
}

/**
 * One account's pull. `incremental` (the scheduled sync) checks /sync/activities first: nothing changed since the
 * last pull → no pull at all (null); otherwise only items changed since then are fetched.
 */
async function pull(userId: string, incremental: boolean): Promise<TrackingSyncResult | null> {
  const acc = db.get('SELECT * FROM simkl_accounts WHERE user_id = ?', userId);
  if (!acc) throw badRequest('Connect SIMKL first');
  if (running.has(userId)) throw new HttpError(409, 'A SIMKL sync is already running', 'busy');
  running.add(userId);
  try {
    // A failed activities check just means a full pull, as before.
    const activity = await call<{ all?: string } | null>('GET', '/sync/activities', acc.access_token).then((r) => (typeof r?.all === 'string' ? r.all : null), () => null);
    const prev = lastActivity.get(userId);
    if (incremental && activity && prev === activity) return null;
    const since = incremental && activity && prev ? `&date_from=${encodeURIComponent(prev)}` : '';
    const [m, s, a] = await Promise.all([
      call<{ movies?: SEntry[] } | null>('GET', `/sync/all-items/movies?episode_watched_at=yes${since}`, acc.access_token),
      call<{ shows?: SEntry[] } | null>('GET', `/sync/all-items/shows?episode_watched_at=yes${since}`, acc.access_token),
      call<{ anime?: SEntry[] } | null>('GET', `/sync/all-items/anime?episode_watched_at=yes${since}`, acc.access_token),
    ]);
    const user = getUser(userId);
    const result = runImport(user, (imp, index) => {
      for (const e of m?.movies ?? []) {
        const id = index.movie(sids(e.movie?.ids));
        if (!id) {
          imp.missing();
          continue;
        }
        if (e.status === 'completed') imp.watched(id, e.last_watched_at);
        else if (e.status === 'plantowatch') imp.watchlist(id, e.added_to_watchlist_at);
      }
      for (const e of [...(s?.shows ?? []), ...(a?.anime ?? [])]) {
        const showId = index.show(sids(e.show?.ids));
        if (!showId) {
          imp.missing();
          continue;
        }
        if (e.status === 'plantowatch') imp.watchlist(showId, e.added_to_watchlist_at);
        for (const season of e.seasons ?? []) {
          for (const ep of season.episodes ?? []) {
            const epId = index.episode(showId, season.number, ep.number);
            if (epId) imp.watched(epId, ep.watched_at);
          }
        }
      }
    });
    db.run('UPDATE simkl_accounts SET last_pull_at = ?, last_pull = ? WHERE user_id = ?', new Date().toISOString(), JSON.stringify(result), userId);
    if (activity) lastActivity.set(userId, activity);
    return result;
  } finally {
    running.delete(userId);
  }
}

export async function pullAllSimkl(): Promise<number> {
  if (!clientId()) return 0;
  let n = 0;
  for (const r of db.all<{ user_id: string }>('SELECT user_id FROM simkl_accounts WHERE pull = 1')) {
    try {
      if (await pull(r.user_id, true)) n++;
    } catch (e) {
      log.warn(`SIMKL sync failed for ${r.user_id}: ${(e as Error).message}`);
    }
  }
  return n;
}

/* --------------------------------- push --------------------------------- */

function idsOf(externalIds: string | null): Record<string, string | number> | null {
  const x = parseJson<Record<string, string>>(externalIds, {});
  const out: Record<string, string | number> = {};
  if (x.imdb) out.imdb = x.imdb;
  if (x.tmdb) out.tmdb = Number(x.tmdb);
  if (x.tvdb) out.tvdb = Number(x.tvdb);
  return Object.keys(out).length ? out : null;
}

/** The SIMKL body part for one item: movies[] or shows[] (episodes nested under their show). */
export function simklEntry(itemId: string, extra: Record<string, unknown> = {}): { movies?: unknown[]; shows?: unknown[] } | null {
  const i = db.get<{ type: string; external_ids: string; grandparent_id: string | null; parent_idx: number | null; idx: number | null }>(
    'SELECT type, external_ids, grandparent_id, parent_idx, idx FROM items WHERE id = ?', itemId);
  if (!i) return null;
  if (i.type === 'movie') {
    const ids = idsOf(i.external_ids);
    return ids ? { movies: [{ ids, ...extra }] } : null;
  }
  if (i.type === 'show') {
    const ids = idsOf(i.external_ids);
    return ids ? { shows: [{ ids, ...extra }] } : null;
  }
  if (i.type === 'episode' && i.grandparent_id && i.parent_idx != null && i.idx != null) {
    const ids = idsOf(db.get<{ external_ids: string }>('SELECT external_ids FROM items WHERE id = ?', i.grandparent_id)?.external_ids ?? null);
    return ids ? { shows: [{ ids, seasons: [{ number: i.parent_idx, episodes: [{ number: i.idx, ...extra }] }] }] } : null;
  }
  return null;
}

async function push(userId: string, path: string, parts: ({ movies?: unknown[]; shows?: unknown[] } | null)[]) {
  const acc = db.get('SELECT * FROM simkl_accounts WHERE user_id = ? AND push = 1', userId);
  if (!acc || !clientId()) return;
  const body = { movies: parts.flatMap((p) => p?.movies ?? []), shows: parts.flatMap((p) => p?.shows ?? []) };
  if (!body.movies.length && !body.shows.length) return;
  try {
    await call('POST', path, acc.access_token, body);
  } catch (e) {
    log.debug(`SIMKL ${path} failed: ${(e as Error).message}`);
  }
}

/**
 * Plays sent to SIMKL history lately: finishing a film and then marking it watched (or two devices finishing it) emits
 * twice, but SIMKL should get one play.
 */
const recentHistory = new Map<string, number>();
const HISTORY_DEDUPE_MS = 30 * 60_000;

function pushHistory(userId: string, itemIds: string[]) {
  const now = Date.now();
  for (const [k, t] of recentHistory) if (now - t > HISTORY_DEDUPE_MS) recentHistory.delete(k);
  const fresh = itemIds.slice(0, 200).filter((id) => !recentHistory.has(`${userId}:${id}`));
  if (!fresh.length) return;
  for (const id of fresh) recentHistory.set(`${userId}:${id}`, now);
  const at = new Date(now).toISOString();
  void push(userId, '/sync/history', fresh.map((id) => simklEntry(id, { watched_at: at })));
}

export function initSimkl() {
  // Marked watched by hand, and playback that reached the end (reportProgress).
  bus.on('items.played', ({ user, itemIds }: { user: User; itemIds: string[] }) => pushHistory(user.id, itemIds));
  bus.on('playback.scrobble', ({ user, itemId }: { user: User; itemId: string }) => pushHistory(user.id, [itemId]));
  // Removals stay local: tracking.ts remembers them so the next pull doesn't put the title back.
  bus.on('watchlist.changed', ({ user, itemId, on }: { user: User; itemId: string; on: boolean }) => {
    if (on) void push(user.id, '/sync/add-to-list', [simklEntry(itemId, { to: 'plantowatch' })]);
  });
}
