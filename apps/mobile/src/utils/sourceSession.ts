/**
 * Keeps a source-plugin stream's play session while its player screen is open (stream limit, now playing).
 *
 * Heartbeats are progress reports carrying the stream token (`sourceToken`): current servers keep the token's session,
 * or register it again when it ended while the stream plays on, and answer the live `sessionId`, which the next report
 * uses. Older servers ignore the token and answer `{ ok }` for the session in the path, as before. An unmount's stop is
 * deferred so that an immediate remount of the same stream (React StrictMode in development) keeps the session.
 */

export interface SourceReport {
  positionMs: number;
  durationMs?: number;
  state: 'playing' | 'paused' | 'stopped';
  sourceToken: string;
}

export interface SourceSessionDeps {
  /** POST /playback/sessions/:sessionId/progress. */
  send: (sessionId: string, report: SourceReport) => Promise<{ sessionId?: string | null } | null | undefined>;
  read: () => { positionMs: number; durationMs?: number; playing: boolean };
  intervalMs?: number;
  timers?: {
    setInterval: (fn: () => void, ms: number) => unknown;
    clearInterval: (id: unknown) => void;
    setTimeout: (fn: () => void, ms: number) => unknown;
    clearTimeout: (id: unknown) => void;
  };
}

const pendingStops = new Map<string, () => void>();

const defaultTimers = {
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  clearInterval: (id: unknown) => clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Starts keeping the session the resolve answer named (`initialSessionId`; none from servers without stream sessions:
 * nothing to keep). Returns the release function (call it when the screen closes) and the current session id.
 */
export function keepSourceSession(token: string, initialSessionId: string | null | undefined, deps: SourceSessionDeps) {
  const timers = deps.timers ?? defaultTimers;
  pendingStops.get(token)?.();
  pendingStops.delete(token);
  // The id reports go to: the live session as the server last named it (kept when it answers none right now).
  let sessionId = initialSessionId || null;
  let live: string | null = sessionId;
  const report = (state?: SourceReport['state']) => {
    if (!sessionId) return Promise.resolve();
    const now = deps.read();
    const r: SourceReport = { positionMs: now.positionMs, durationMs: now.durationMs, state: state ?? (now.playing ? 'playing' : 'paused'), sourceToken: token };
    return deps.send(sessionId, r).then((a) => {
      if (!a || !('sessionId' in a) || r.state === 'stopped') return;
      live = a.sessionId ?? null;
      if (a.sessionId) sessionId = a.sessionId;
    }).catch(() => undefined);
  };
  if (sessionId) void report();
  const timer = sessionId ? timers.setInterval(() => void report(), deps.intervalMs ?? 15000) : null;
  let released = false;
  return {
    sessionId: () => live,
    release: () => {
      if (released) return;
      released = true;
      if (timer != null) timers.clearInterval(timer);
      if (!sessionId) return;
      const t = timers.setTimeout(() => {
        pendingStops.delete(token);
        live = null;
        void report('stopped');
      }, 0);
      pendingStops.set(token, () => timers.clearTimeout(t));
    },
  };
}
