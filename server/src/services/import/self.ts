import crypto from 'node:crypto';
import type { ImportSource, SelfImportInfo, SelfImportJob, SelfImportPlexPin, SelfImportPlexPinState, SelfImportRequest, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { badRequest, conflict, forbidden, HttpError } from '../../util/errors.js';
import { nowIso } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { getKv, getSettings, setKv } from '../settings.js';
import { accessClause } from '../items.js';
import { logActivity } from '../activity.js';
import { events } from '../events.js';
import {
  type Conn, type Haul, type Want, applyFavorite, applyHistory, applyResume, applyWatched, isSource, label, Matcher, normUrl, SOURCE_LABEL, storedConfig,
  withReadBudget,
} from './common.js';
import { embyDriver, embySignIn, embySignOut } from './emby.js';
import { plexCreatePin, plexPinToken, plexSelfConn, plexSelfHaul, plexServers } from './plex.js';

/**
 * Self-service history import (Settings → Import my watch history): a user brings their OWN watched titles, resume
 * points, favourites and play history from Plex, Jellyfin or Emby, signing in there as themselves. Nothing about the
 * account or its permissions changes, and only titles this user may see here are touched.
 *
 * - Credentials are used once and never stored: the Jellyfin/Emby password signs in for this import (and the session
 *   is signed out afterwards); the Plex token from the plex.tv PIN lives in memory until the import or 30 minutes.
 * - Servers the admin set up under Server import are reached at their configured (often LAN) address. Any other
 *   address must be on the public internet (safeFetch): a user can't use this to probe the server's own network.
 * - Re-running is safe (watched never goes back, history rows aren't added twice). One import per account at a time,
 *   a few at a time server-wide, and sign-in attempts are limited.
 */

const log = logger('self-import');
const MAX_RUNNING = 3;
/** Everything one person's import may read from their server (a large library's history is well under this). */
const SELF_IMPORT_READ_BUDGET = 160 * 1024 * 1024;
const PIN_TTL_MS = 30 * 60_000;
const SIGN_IN_LIMIT = 10;
const SIGN_IN_WINDOW_MS = 60 * 60_000;
const SAMPLE_MAX = 30;

const jobs = new Map<string, SelfImportJob>();
const signIns = new Map<string, number[]>();
/** `id`: the short PIN (typed at plex.tv/link). `linkId`: the strong PIN behind the one-click sign-in link, if any. */
export interface PlexPin { userId: string; id: string; linkId: string | null; token: string | null; expires: number }
const pins = new Map<string, PlexPin>();

/** The plex.tv client id this server signs users in as (stable per server, so Plex lists one "Vibe history import"). */
function plexClientId(): string {
  const have = getKv<string | null>('selfImport:plexClientId', null);
  if (have) return have;
  const id = `vibe-history-${crypto.randomBytes(8).toString('hex')}`;
  setKv('selfImport:plexClientId', id);
  return id;
}

function sweepPins() {
  const now = Date.now();
  for (const [k, p] of pins) if (p.expires < now) pins.delete(k);
}

/**
 * The plex.tv PIN sign-in, shared by "Import my watch history" and playlist import. It is shared code, not shared
 * permission: each caller checks its own switch before using it. A PIN belongs to the user who started it; the account
 * token it yields stays in memory until the PIN is dropped or 30 minutes pass.
 *
 * Each sign-in is two plex.tv PINs: a short code to type at plex.tv/link (on any device), and a strong one behind the
 * one-click link (app.plex.tv/auth takes only strong codes). Whichever the user completes gives the token. If plex.tv
 * won't make the strong one, the link opens plex.tv/link instead.
 */
export const plexPins = {
  clientId: plexClientId,
  async start(userId: string): Promise<SelfImportPlexPin> {
    sweepPins();
    if ([...pins.values()].filter((p) => p.userId === userId).length >= 5) throw new HttpError(429, 'Too many Plex sign-ins started: wait a few minutes', 'rate_limited');
    const clientId = plexClientId();
    const [pin, strong] = await Promise.all([plexCreatePin(clientId), plexCreatePin(clientId, true).catch(() => null)]);
    pins.set(`${userId}:${pin.id}`, { userId, id: pin.id, linkId: strong && strong.id !== pin.id ? strong.id : null, token: null, expires: Date.now() + PIN_TTL_MS });
    const authUrl = strong
      ? `https://app.plex.tv/auth#?clientID=${encodeURIComponent(clientId)}&code=${encodeURIComponent(strong.code)}&context%5Bdevice%5D%5Bproduct%5D=Vibe`
      : 'https://plex.tv/link';
    return { pinId: pin.id, code: pin.code, authUrl, expiresAt: pin.expiresAt };
  },
  /** The user's own PIN, or null (unknown, someone else's or expired). */
  get(userId: string, pinId: string): PlexPin | null {
    sweepPins();
    return pins.get(`${userId}:${String(pinId)}`) ?? null;
  },
  /** The account token once the user has linked either PIN (asks plex.tv while waiting); null while not linked. */
  async token(userId: string, pinId: string): Promise<string | null> {
    const p = plexPins.get(userId, pinId);
    if (!p) return null;
    if (!p.token) {
      const clientId = plexClientId();
      const [typed, linked] = await Promise.all([plexPinToken(clientId, p.id), p.linkId ? plexPinToken(clientId, p.linkId) : null]);
      p.token = typed ?? linked;
    }
    return p.token;
  },
  drop(userId: string, pinId: string) {
    pins.delete(`${userId}:${String(pinId)}`);
  },
};

function assertEnabled(user: User) {
  if (getSettings().allowSelfImport === false) throw forbidden('Importing your own watch history is turned off on this server');
  if (user.isKids) throw forbidden('Kids profiles cannot import watch history');
}

export function selfImportInfo(user: User): SelfImportInfo {
  const configured: SelfImportInfo['configured'] = {};
  for (const s of ['jellyfin', 'emby', 'plex'] as ImportSource[]) configured[s] = !!storedConfig(s).url;
  return { enabled: getSettings().allowSelfImport !== false && !user.isKids, configured, job: jobs.get(user.id) ?? null };
}

/* --------------------------------- Plex PIN -------------------------------- */

export async function startPlexPin(user: User): Promise<SelfImportPlexPin> {
  assertEnabled(user);
  return plexPins.start(user.id);
}

function ownPin(user: User, pinId: string): PlexPin {
  const p = plexPins.get(user.id, pinId);
  if (!p) throw badRequest('That Plex sign-in has expired: start again');
  return p;
}

export async function plexPinState(user: User, pinId: string): Promise<SelfImportPlexPinState> {
  assertEnabled(user);
  const p = ownPin(user, pinId);
  const token = await plexPins.token(user.id, p.id);
  if (!token) return { linked: false, servers: [] };
  const servers = await plexServers(plexClientId(), token);
  return { linked: true, servers: servers.map((x) => ({ id: x.id, name: x.name, owned: x.owned })) };
}

/* ---------------------------------- run ---------------------------------- */

function takeSignIn(userId: string) {
  const now = Date.now();
  const list = (signIns.get(userId) ?? []).filter((t) => now - t < SIGN_IN_WINDOW_MS);
  if (list.length >= SIGN_IN_LIMIT) throw new HttpError(429, 'Too many sign-in attempts: try again in an hour', 'rate_limited');
  list.push(now);
  signIns.set(userId, list);
}

/** The Jellyfin/Emby address to use: empty = the admin's; the admin's own address keeps direct (LAN) access. */
function embyBase(s: ImportSource, raw: unknown): Pick<Conn, 'url' | 'publicOnly'> {
  const admin = storedConfig(s).url;
  const typed = raw ? normUrl(s, raw) : '';
  // The admin's own server (left empty, or typed the same) is reached at the stored address; anything else a user
  // types goes through the public-address guard.
  if (admin && (!typed || typed.toLowerCase() === admin.toLowerCase())) return { url: admin, publicOnly: false };
  if (!typed) throw badRequest(`Enter your ${SOURCE_LABEL[s]} server's address`);
  return { url: typed, publicOnly: true };
}

export function startSelfImport(user: User, req: SelfImportRequest): SelfImportJob {
  assertEnabled(user);
  if (!isSource(req?.source)) throw badRequest('Choose Plex, Jellyfin or Emby');
  const s: ImportSource = req.source;
  if (jobs.get(user.id)?.status === 'running') throw conflict('Your import is still running');
  if ([...jobs.values()].filter((j) => j.status === 'running').length >= MAX_RUNNING) throw new HttpError(429, 'Other imports are running: try again in a few minutes', 'busy');
  const want: Want = {
    watched: req.importWatched !== false, resume: req.importResume !== false, favorites: req.importFavorites !== false, playlists: false, history: req.importHistory !== false,
  };
  let prepare: () => Promise<{ server: string; haul: Haul; done?: () => Promise<void> }>;
  if (s === 'plex') {
    const p = ownPin(user, String(req.pinId ?? ''));
    if (!p.token) throw badRequest('Finish signing in to Plex first');
    const token = p.token;
    const serverId = String(req.serverId ?? '');
    plexPins.drop(user.id, p.id);
    prepare = async () => {
      const res = (await plexServers(plexClientId(), token)).find((x) => x.id === serverId);
      if (!res) throw badRequest('That Plex server is not available to your account');
      const conn = await plexSelfConn(res, storedConfig('plex').url || null);
      return plexSelfHaul(conn, res.owned, new Matcher(storedConfig('plex').pathMappings), want);
    };
  } else {
    const flavor = s;
    const username = String(req.username ?? '').trim();
    const password = String(req.password ?? '');
    if (!username) throw badRequest(`Enter your ${SOURCE_LABEL[s]} username`);
    const base = embyBase(s, req.url);
    takeSignIn(user.id);
    prepare = async () => {
      const { conn, user: me } = await embySignIn(flavor, base, username, password);
      try {
        const session = await embyDriver(flavor).open(conn, new Matcher(storedConfig(flavor).pathMappings), want, me);
        const su = session.users([])[0];
        const haul = await session.collectUser(su, want);
        haul.notes.unshift(...session.notes);
        return { server: session.server.name, haul };
      } finally {
        await embySignOut(flavor, conn);
      }
    };
  }
  const job: SelfImportJob = {
    id: crypto.randomBytes(6).toString('hex'), source: s, status: 'running', phase: `Signing in to ${SOURCE_LABEL[s]}`, startedAt: nowIso(), finishedAt: null,
    error: null, serverName: null, watched: 0, resume: 0, favorites: 0, history: 0, unmatched: 0, unmatchedSamples: [], notes: [],
  };
  jobs.set(user.id, job);
  const emit = () => events.toUser(user.id, { type: 'selfImport.updated', job });
  emit();
  void (async () => {
    job.phase = `Reading your ${SOURCE_LABEL[s]} history`;
    emit();
    const { server, haul } = await withReadBudget(SELF_IMPORT_READ_BUDGET, prepare);
    job.serverName = server;
    job.phase = 'Saving';
    emit();
    writeOwnHaul(s, user, haul, job);
    logActivity(`${s}.selfImport`, `${user.displayName} imported their ${SOURCE_LABEL[s]} history: ${job.watched} watched, ${job.resume} in progress, ${job.history} plays`, { userId: user.id, userName: user.displayName });
  })()
    .then(() => {
      job.status = 'done';
      job.phase = 'Finished';
    })
    .catch((e) => {
      job.status = 'error';
      job.error = (e as Error).message;
      job.phase = 'Failed';
      log.warn(`${SOURCE_LABEL[s]} history import for ${user.username} failed: ${job.error}`);
    })
    .finally(() => {
      job.finishedAt = nowIso();
      emit();
    });
  return job;
}

/** Only items this user may see here are written (an import must not reveal or touch anything else). */
function visibleIds(user: User, ids: string[]): Set<string> {
  const out = new Set<string>();
  const a = accessClause(user);
  for (let k = 0; k < ids.length; k += 500) {
    const chunk = ids.slice(k, k + 500);
    const rows = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.id IN (${chunk.map(() => '?').join(',')}) AND ${a.sql}`, ...chunk, ...a.params);
    for (const r of rows) out.add(r.id);
  }
  return out;
}

/** Write one user's own haul (exported for tests). */
export function writeOwnHaul(s: ImportSource, user: User, haul: Haul, job: SelfImportJob) {
  const all = [...haul.watched, ...haul.resume, ...haul.favorites, ...haul.history];
  const ok = visibleIds(user, [...new Set(all.filter((x) => x.m).map((x) => x.m!.id))]);
  const seen = (x: { m: { id: string } | null }) => !!x.m && ok.has(x.m.id);
  const watched = new Set<string>();
  const favorites = new Set<string>();
  db.tx(() => {
    for (const x of haul.watched) {
      if (!seen(x)) continue;
      applyWatched(user.id, x.m!.id, x.ud);
      watched.add(x.m!.id);
    }
    for (const x of haul.resume) if (seen(x) && applyResume(user.id, x.m!.id, x.ud)) job.resume++;
    for (const x of haul.favorites) {
      if (!seen(x)) continue;
      applyFavorite(user.id, x.m!.id);
      favorites.add(x.m!.id);
    }
    for (const x of haul.history) if (seen(x) && applyHistory(s, user.id, x.m!.id, x.at, x.durationMs ?? null)) job.history++;
  });
  job.watched = watched.size;
  job.favorites = favorites.size;
  const missing = all.filter((x) => !seen(x));
  job.unmatched = new Set(missing.map((x) => `${x.item.kind}:${x.item.id}`)).size;
  job.unmatchedSamples = [...new Set(missing.map((x) => label(x.item)))].slice(0, SAMPLE_MAX);
  job.notes = [...new Set(haul.notes)];
}

/** Tests. */
export function _resetSelfImport() {
  jobs.clear();
  signIns.clear();
  pins.clear();
}
