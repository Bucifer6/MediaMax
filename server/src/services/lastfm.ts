import crypto from 'node:crypto';
import type { LastfmAuthStart, LastfmStatus } from '@mediamax/shared';
import { db } from '../db.js';
import { getSettings } from './settings.js';
import { badRequest, HttpError } from '../util/errors.js';
import { logger } from '../util/log.js';
import { initScrobbling, listenCounts, registerScrobbler, type ScrobbleTrack } from './scrobble.js';

const log = logger('lastfm');
const API = 'https://ws.audioscrobbler.com/2.0/';

const creds = () => {
  const l = getSettings().lastfm;
  return l.apiKey && l.sharedSecret ? { key: l.apiKey, secret: l.sharedSecret } : null;
};

/** Last.fm request signature: md5 of sorted key+value pairs (excluding format/callback) + secret. */
export function sign(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params).filter((k) => k !== 'format' && k !== 'callback').sort().map((k) => k + params[k]).join('');
  return crypto.createHash('md5').update(base + secret, 'utf8').digest('hex');
}

async function call(method: string, params: Record<string, string>, post = false): Promise<any> {
  const c = creds();
  if (!c) throw badRequest('Last.fm is not configured on this server');
  const p: Record<string, string> = { ...params, method, api_key: c.key };
  p.api_sig = sign(p, c.secret);
  p.format = 'json';
  const body = new URLSearchParams(p);
  let res: Response;
  try {
    res = post
      ? await fetch(API, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000) })
      : await fetch(`${API}?${body}`, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new HttpError(502, `Last.fm unreachable: ${(e as Error).message}`, 'lastfm_unreachable');
  }
  const j: any = await res.json().catch(() => null);
  if (j?.error) throw new HttpError(j.error === 14 ? 409 : 502, j.message ?? 'Last.fm error', `lastfm_${j.error}`);
  // A busy or broken Last.fm answers with an HTML page: that is a failure, not a scrobble taken.
  if (!res.ok || !j || typeof j !== 'object') throw new HttpError(502, `Last.fm answered HTTP ${res.status}`, 'lastfm_unavailable');
  return j;
}

export function lastfmStatus(userId: string): LastfmStatus {
  const a = db.get('SELECT * FROM lastfm_accounts WHERE user_id = ?', userId);
  return { available: !!creds(), connected: !!a?.session_key, username: a?.username ?? null, scrobble: a ? !!a.scrobble : false };
}

export async function startAuth(userId: string): Promise<LastfmAuthStart> {
  const j = await call('auth.getToken', {});
  db.upsert('lastfm_accounts', { user_id: userId, pending_token: j.token }, 'user_id');
  return { authUrl: `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(creds()!.key)}&token=${encodeURIComponent(j.token)}` };
}

/** Called when the client polls: exchange an approved token for a session. */
export async function pollAuth(userId: string): Promise<LastfmStatus> {
  const a = db.get('SELECT * FROM lastfm_accounts WHERE user_id = ?', userId);
  if (a?.pending_token && !a.session_key) {
    try {
      const j = await call('auth.getSession', { token: a.pending_token });
      db.run('UPDATE lastfm_accounts SET session_key = ?, username = ?, pending_token = NULL, scrobble = 1 WHERE user_id = ?', j.session.key, j.session.name, userId);
      void flushLastfm(userId);
    } catch (e) {
      // 14 = not yet authorised; keep waiting. Other errors: drop the token.
      if ((e as HttpError).statusCode !== 409) db.run('UPDATE lastfm_accounts SET pending_token = NULL WHERE user_id = ?', userId);
    }
  }
  return lastfmStatus(userId);
}

export const disconnectLastfm = (userId: string) => {
  db.run('DELETE FROM lastfm_queue WHERE user_id = ?', userId);
  return db.run('DELETE FROM lastfm_accounts WHERE user_id = ?', userId);
};
export const setLastfmScrobble = (userId: string, on: boolean) => db.run('UPDATE lastfm_accounts SET scrobble = ? WHERE user_id = ?', on, userId);


function trackInfo(t: ScrobbleTrack): Record<string, string> {
  const info: Record<string, string> = { artist: t.artist, track: t.title };
  if (t.album) info.album = t.album;
  if (t.albumArtist) info.albumArtist = t.albumArtist;
  if (t.trackNumber) info.trackNumber = String(t.trackNumber);
  if (t.durationMs) info.duration = String(Math.round(t.durationMs / 1000));
  if (t.recordingMbid) info.mbid = t.recordingMbid;
  return info;
}

const account = (userId: string) => (creds() ? db.get('SELECT * FROM lastfm_accounts WHERE user_id = ? AND scrobble = 1 AND session_key IS NOT NULL', userId) : undefined);

/* ------------------------------ waiting scrobbles ----------------------------- */

const MAX_QUEUE = 1000;
const MAX_BATCH = 50;
/** Last.fm ignores scrobbles more than 14 days old. */
const MAX_AGE_S = 14 * 86400;
/**
 * Failures worth sending again later: no answer, an error page, Last.fm busy or down (8, 11, 16, 29), and a session
 * key it no longer takes (9: kept until the person connects again). Anything else (a bad scrobble) is dropped.
 */
const RETRY = new Set(['lastfm_unreachable', 'lastfm_unavailable', 'lastfm_8', 'lastfm_9', 'lastfm_11', 'lastfm_16', 'lastfm_29']);
const retryable = (e: unknown) => e instanceof HttpError && RETRY.has(e.code);
const queued = (userId: string) => db.get<{ n: number }>('SELECT COUNT(*) n FROM lastfm_queue WHERE user_id = ?', userId)!.n;

function enqueue(userId: string, scrobble: Record<string, string>) {
  db.run('INSERT INTO lastfm_queue (user_id, payload, created_at) VALUES (?, ?, ?)', userId, JSON.stringify(scrobble), new Date().toISOString());
  db.run('DELETE FROM lastfm_queue WHERE user_id = ? AND id NOT IN (SELECT id FROM lastfm_queue WHERE user_id = ? ORDER BY id DESC LIMIT ?)', userId, userId, MAX_QUEUE);
}

const flushing = new Map<string, Promise<number>>();
/** Send a person's waiting scrobbles (oldest first, up to 50 a request) until one fails. Returns how many went. */
export function flushLastfm(userId: string): Promise<number> {
  const running = flushing.get(userId);
  if (running) return running;
  const p = flushUser(userId).finally(() => flushing.delete(userId));
  flushing.set(userId, p);
  return p;
}

async function flushUser(userId: string): Promise<number> {
  let sent = 0;
  db.run("DELETE FROM lastfm_queue WHERE user_id = ? AND CAST(json_extract(payload, '$.timestamp') AS INTEGER) < ?", userId, Math.floor(Date.now() / 1000) - MAX_AGE_S);
  for (;;) {
    const a = account(userId);
    if (!a) return sent;
    const rows = db.all<{ id: number; payload: string }>('SELECT id, payload FROM lastfm_queue WHERE user_id = ? ORDER BY id LIMIT ?', userId, MAX_BATCH);
    if (!rows.length) return sent;
    // Batch form: artist[0], track[0], timestamp[0], …
    const params: Record<string, string> = { sk: a.session_key };
    rows.forEach((r, i) => {
      for (const [k, v] of Object.entries(JSON.parse(r.payload) as Record<string, string>)) params[`${k}[${i}]`] = v;
    });
    try {
      await call('track.scrobble', params, true);
      sent += rows.length;
    } catch (e) {
      if (retryable(e)) {
        log.debug(`waiting scrobbles not sent: ${(e as Error).message}`);
        return sent;
      }
      log.warn(`Last.fm refused ${rows.length} waiting scrobbles: ${(e as Error).message}`);
    }
    db.run(`DELETE FROM lastfm_queue WHERE id IN (${rows.map(() => '?').join(',')})`, ...rows.map((r) => r.id));
  }
}

let timer: NodeJS.Timeout | null = null;
/** Last.fm through the shared scrobble dispatcher (players, DJ mix, Subsonic clients); waiting scrobbles go every 5 minutes. */
export function initLastfm() {
  registerScrobbler({
    id: 'lastfm',
    async nowPlaying(userId, t) {
      const a = account(userId);
      if (!a) return;
      try {
        await call('track.updateNowPlaying', { ...trackInfo(t), sk: a.session_key }, true);
      } catch (e) {
        log.debug(`now playing failed: ${(e as Error).message}`);
      }
    },
    async listen(userId, t, startedAt, listenedMs) {
      // Last.fm rule: tracks over 30 s, once played for half their length or 4 minutes.
      if (!listenCounts(t.durationMs, listenedMs, 30000)) return;
      const a = account(userId);
      if (!a) return;
      const scrobble = { ...trackInfo(t), timestamp: String(Math.floor(startedAt / 1000)) };
      // Behind waiting ones, so they keep their order.
      if (queued(userId)) {
        enqueue(userId, scrobble);
        void flushLastfm(userId);
        return;
      }
      try {
        await call('track.scrobble', { ...scrobble, sk: a.session_key }, true);
      } catch (e) {
        if (retryable(e)) enqueue(userId, scrobble);
        log.debug(`scrobble failed: ${(e as Error).message}`);
      }
    },
  });
  initScrobbling();
  if (!timer) {
    timer = setInterval(() => {
      for (const r of db.all<{ user_id: string }>('SELECT DISTINCT user_id FROM lastfm_queue')) void flushLastfm(r.user_id).catch(() => undefined);
    }, 5 * 60_000);
    timer.unref();
  }
}
