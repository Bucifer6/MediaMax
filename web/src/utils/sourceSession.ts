/**
 * Keeps a source-plugin stream's play session while its player is open (stream limit, now playing).
 *
 * Heartbeats go by stream token (POST /sources/heartbeat): the server keeps the token's session, or registers it again
 * when it ended while the stream plays on, and answers the live session id. So nothing depends on a session id kept in
 * the URL (stale after a reload), a page restored from the back/forward cache comes back, and React StrictMode's
 * development mount → unmount → mount never leaves the stream without a session: the unmount's stop is deferred and
 * the remount cancels it (and even if it got through, the remount's first heartbeat registers the session again).
 */

export interface SourceBeat {
  positionMs: number;
  durationMs?: number;
  state: 'playing' | 'paused' | 'stopped';
}

export interface SourceSessionDeps {
  /** Sends a heartbeat for the token; resolves to the server's answer. */
  send: (beat: SourceBeat, keepalive: boolean) => Promise<{ sessionId?: string | null } | null | undefined>;
  /** The player's state now. */
  read: () => { positionMs: number; durationMs?: number; playing: boolean };
  /** Where `pagehide` / `pageshow` come from (window); none in tests. */
  events?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  intervalMs?: number;
  timers?: {
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (id: unknown) => void;
    setTimeout: (fn: () => void, ms: number) => unknown;
    clearTimeout: (id: unknown) => void;
  };
}

export interface SourceSessionHandle {
  /** Stop keeping the session (the player closed): the stop is sent unless the same token mounts again right away. */
  release: () => void;
  /** The session id the server last named (null: none held right now). */
  sessionId: () => string | null;
}

/** Deferred stops by token: a remount of the same stream cancels its unmount's stop. */
const pendingStops = new Map<string, () => void>();

const defaultTimers = {
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  clearInterval: (id: unknown) => clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export function keepSourceSession(token: string, deps: SourceSessionDeps): SourceSessionHandle {
  const timers = deps.timers ?? defaultTimers;
  // The same stream mounted again right after an unmount (StrictMode, a quick re-render of the route): keep its session.
  pendingStops.get(token)?.();
  pendingStops.delete(token);
  let sessionId: string | null = null;
  let released = false;
  const beat = (state?: SourceBeat['state'], keepalive = false) => {
    const now = deps.read();
    const body: SourceBeat = { positionMs: now.positionMs, durationMs: now.durationMs, state: state ?? (now.playing ? 'playing' : 'paused') };
    return deps.send(body, keepalive).then((r) => {
      if (r && 'sessionId' in r && body.state !== 'stopped') sessionId = r.sessionId ?? null;
    }).catch(() => undefined);
  };
  const stop = () => {
    sessionId = null;
    void beat('stopped', true);
  };
  // Leaving for good ends the session; a page kept in the back/forward cache (persisted) may come back, so it doesn't.
  const onHide = (e: Event) => {
    if (!(e as PageTransitionEvent).persisted) stop();
  };
  // Restored from the back/forward cache: re-bind right away (the session was likely reaped meanwhile).
  const onShow = (e: Event) => {
    if ((e as PageTransitionEvent).persisted) void beat();
  };
  deps.events?.addEventListener('pagehide', onHide);
  deps.events?.addEventListener('pageshow', onShow);
  // At once: binds this player to the stream's live session (or brings it back).
  void beat();
  const timer = timers.setInterval(() => void beat(), deps.intervalMs ?? 15000);
  return {
    sessionId: () => sessionId,
    release: () => {
      if (released) return;
      released = true;
      timers.clearInterval(timer);
      deps.events?.removeEventListener('pagehide', onHide);
      deps.events?.removeEventListener('pageshow', onShow);
      const t = timers.setTimeout(() => {
        pendingStops.delete(token);
        stop();
      }, 0);
      pendingStops.set(token, () => timers.clearTimeout(t));
    },
  };
}
