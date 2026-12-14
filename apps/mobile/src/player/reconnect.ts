/**
 * Long-running playback recovery shared by the players: a stream that has been playing and then fails or freezes is
 * started again (a fresh playback session) a bounded number of times, instead of ending on an error or a spinner.
 */

/** At most `max` reconnects in any `windowMs`: a stream that keeps failing still ends with an error. */
export function reconnectBudget(max = 5, windowMs = 10 * 60_000, now: () => number = Date.now) {
  let times: number[] = [];
  return {
    take(): boolean {
      const t = now();
      times = times.filter((x) => t - x < windowMs);
      if (times.length >= max) return false;
      times.push(t);
      return true;
    },
    reset() {
      times = [];
    },
  };
}

export interface StallTarget {
  readonly currentTime: number;
  readonly paused: boolean;
  readonly ended: boolean;
}

/**
 * Calls `onStall` when playback that should be running (not paused, not ended) has not moved for `stallMs`. Players
 * see no error for a live playlist that stops advancing or a decoder that silently stops, so nothing else notices.
 * Returns a stop function. `active()` gates it (e.g. only once the stream has started, not while casting).
 */
export function watchStall(v: StallTarget, onStall: () => void, opts: { stallMs?: number; checkMs?: number; active?: () => boolean; now?: () => number } = {}) {
  const stallMs = opts.stallMs ?? 30_000;
  // ExoPlayer measures from the start of the live window, which moves every 1–2 seconds.
  // Sampling every 2 seconds could see the same value for an entire healthy broadcast.
  const checkMs = opts.checkMs ?? 500;
  const now = opts.now ?? Date.now;
  let last = v.currentTime;
  let movedAt = now();
  const iv = setInterval(() => {
    const t = now();
    if (v.paused || v.ended || (opts.active && !opts.active())) {
      // Paused (or not watching yet) is not a stall: count from when it resumes.
      last = v.currentTime;
      movedAt = t;
      return;
    }
    const position = v.currentTime;
    if (Math.abs(position - last) > 0.1) {
      last = position;
      movedAt = t;
      return;
    }
    if (t - movedAt >= stallMs) {
      movedAt = t;
      onStall();
    }
  }, checkMs);
  return () => clearInterval(iv);
}
