/**
 * Coalescing rapid seeks that need a reload (a transcoded stream seeked outside what the server has encoded restarts
 * the transcode). A double / triple tap or repeated ±10 s presses would otherwise start one transcode session per
 * tap, each cancelling the last. Instead the target moves at once (the UI shows it) and the reload runs once, after
 * the taps stop for `delayMs`. Further seeks are relative to the pending target, so the deltas add up even while the
 * old stream keeps reporting its own (pre-seek) position.
 */
export const SEEK_COALESCE_MS = 250;

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface SeekCoalescer {
  /** The target of a reload that has not run yet, or null. */
  pending(): number | null;
  /** Ask for a reload at `targetMs`; replaces any pending one and restarts the wait. */
  request(targetMs: number): void;
  /** Drop a pending reload (an in-range seek, a new item, unmount). */
  cancel(): void;
}

export function createSeekCoalescer(apply: (targetMs: number) => void, delayMs = SEEK_COALESCE_MS, timers: Timers = realTimers): SeekCoalescer {
  let pending: number | null = null;
  let handle: unknown = null;
  const stop = () => {
    if (handle != null) timers.clear(handle);
    handle = null;
  };
  return {
    pending: () => pending,
    request(targetMs) {
      pending = targetMs;
      stop();
      handle = timers.set(() => {
        handle = null;
        const t = pending;
        pending = null;
        if (t != null) apply(t);
      }, delayMs);
    },
    cancel() {
      stop();
      pending = null;
    },
  };
}

/** Base for a relative seek (±10 s, double tap): the pending reload's target if there is one, else the position. */
export function seekBase(pending: number | null, positionMs: number): number {
  return pending ?? positionMs;
}
