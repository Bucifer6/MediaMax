import { db } from '../db.js';
import { HttpError } from '../util/errors.js';
import type { AuthContext } from './auth.js';
import { getItem } from './items.js';
import { getSession, registerSession, replacedSessionIds, sessionProgress, stopSession, touchSession } from './playback.js';
import { sourceLabel, sourceSessionState, tokensForSession, type SourceSessionState } from './sources.js';

/**
 * Play sessions of source-plugin streams (bring your own sources).
 *
 * A client that opts in at /sources/resolve (`{ session: true }`) gets a play session for the stream: it counts towards
 * the account's stream limit and shows as now playing. The session is bound to the stream token, so it can come back
 * when it ends while the stream keeps playing (reaped while the tab was frozen, a dev-mode remount stopped it, the
 * device briefly played something else): the next heartbeat (/sources/heartbeat, or a progress report with
 * `sourceToken`) or byte request (/sources/play/:token) registers a new one and re-binds the token.
 *
 * Re-registration never breaks the rules a new session follows:
 *  - over the stream limit, the stream keeps being served (it was allowed when it started) but no second session is
 *    created; the next heartbeat tries again;
 *  - it never replaces another playback on the same device (the device moved on; a stray range request must not end it);
 *  - after the player said it stopped, byte requests don't start one (only a heartbeat that says it plays again does);
 *  - after an administrator stopped it, the token no longer plays at all (until the stream is resolved again).
 */

const HISTORY_SOURCE = 'external';

/** Register a play session for a stream token and bind it. Throws like registerSession (stream limit, home network only). */
function register(ctx: AuthContext, token: string, addr: string | null, st: SourceSessionState): string {
  const label = sourceLabel(ctx.user, token);
  // No itemId on the session: the external file's position must not overwrite the library copy's resume point.
  const s = registerSession({
    ctx, itemId: null, channelId: null, mediaId: null, method: 'direct', job: null,
    title: label.title, subtitle: label.subtitle, posterUrl: st.posterUrl, durationMs: st.durationMs, remoteAddr: addr,
  });
  // History: marked as a source stream, with its title (there is no library item to name it).
  if (s.historyId) db.run('UPDATE play_history SET source = ?, title = ? WHERE id = ?', HISTORY_SOURCE, label.title, s.historyId);
  st.id = s.id;
  st.stopped = false;
  st.revoked = false;
  return s.id;
}

/** /sources/resolve with `{ session: true }`: start the stream's play session (the limit was checked before resolving). */
export function startSourceSession(ctx: AuthContext, token: string, addr: string | null): string {
  const state = sourceSessionState(ctx.user, token);
  const label = sourceLabel(ctx.user, token);
  let posterUrl: string | null = label.posterUrl ?? null;
  if (!posterUrl && label.itemId) {
    try {
      posterUrl = getItem(ctx.user, label.itemId, false).posterUrl ?? null;
    } catch {
      /* item gone or hidden: no poster */
    }
  }
  const prev = state.get();
  const st: SourceSessionState = { id: null, posterUrl, durationMs: prev?.durationMs ?? label.durationMs ?? null, stopped: false, revoked: false };
  // Resolving the same token again (the player reopened): end its earlier session first if it is still there.
  if (prev?.id && getSession(prev.id)?.ctx.user.id === ctx.user.id) stopSession(prev.id, 'replaced', false);
  const id = register(ctx, token, addr, st);
  state.set(st);
  return id;
}

/**
 * The token's live play session, registered again when it ended (see the rules above). Null when the client never
 * opted in, or no session can be held right now (stream limit, another playback on this device, stopped by the player
 * and this is a byte request). Throws 403 `session_terminated` after an administrator stopped it.
 */
export function liveSourceSession(ctx: AuthContext, token: string, addr: string | null, from: 'heartbeat' | 'proxy'): string | null {
  const st = sourceSessionState(ctx.user, token).get();
  if (!st) return null;
  if (st.revoked) throw new HttpError(403, 'This stream was stopped by an administrator', 'session_terminated');
  const cur = st.id ? getSession(st.id) : undefined;
  if (cur && cur.ctx.user.id === ctx.user.id) {
    touchSession(cur.id);
    return cur.id;
  }
  if (from === 'proxy' && st.stopped) return null;
  // Another playback holds this device: don't replace it.
  if (replacedSessionIds(ctx.deviceRowId).size) return null;
  try {
    return register(ctx, token, addr, st);
  } catch (e) {
    // Over the limit: keep serving the stream that is already playing, without a second session.
    if (e instanceof HttpError && e.code === 'stream_limit') return null;
    throw e;
  }
}

export interface SourceHeartbeat {
  positionMs: number;
  durationMs?: number;
  state: 'playing' | 'paused' | 'stopped';
  subtitleIndex?: number | null;
}

/**
 * A source player's heartbeat: keeps (or brings back) the stream's play session and reports progress to it. Answers
 * the session id the player should use from now on (null: none right now; it keeps sending heartbeats).
 * `stopped` ends the session and keeps byte requests from starting a new one.
 */
export function sourceHeartbeat(ctx: AuthContext, token: string, r: SourceHeartbeat, addr: string | null): { ok: boolean; sessionId: string | null } {
  const st = sourceSessionState(ctx.user, token).get();
  if (!st) return { ok: false, sessionId: null };
  if (r.durationMs && r.durationMs > 0) st.durationMs = Math.round(r.durationMs);
  if (r.state === 'stopped') {
    st.stopped = true;
    const cur = st.id ? getSession(st.id) : undefined;
    if (cur && cur.ctx.user.id === ctx.user.id) sessionProgress(ctx, cur.id, r.positionMs, 'stopped', r.durationMs);
    return { ok: true, sessionId: null };
  }
  const id = liveSourceSession(ctx, token, addr, 'heartbeat');
  if (!id) return { ok: true, sessionId: null };
  sessionProgress(ctx, id, r.positionMs, r.state, r.durationMs, r.subtitleIndex);
  return { ok: true, sessionId: id };
}

/** An administrator stopped a session: if it was a source stream's, its token stops playing. */
export function revokeSourceSession(sessionId: string) {
  for (const st of tokensForSession(sessionId)) st.revoked = true;
}
