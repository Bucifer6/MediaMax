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
    if (Math.abs(v.currentTime - last) > 0.1) {
      last = v.currentTime;
      movedAt = t;
      return;
    }
    if (t - movedAt >= stallMs) {
      movedAt = t;
      onStall();
    }
  }, opts.checkMs ?? 2000);
  return () => clearInterval(iv);
}

/** After a live stall: the seconds of video to wait for before playing on, the longest wait, and how often to look. */
export const LIVE_REBUFFER = { seconds: 8, maxMs: 12_000, everyMs: 250 };

/**
 * A stalled live player sits at the very edge of what the server has made, and browsers play on as soon as the next
 * frame is in, so every later hiccup (a segment a moment late, Wi-Fi) stops the picture again: "plays a few seconds,
 * loads, plays". Hold a stall until `seconds` are buffered ahead (or `maxMs` passes), then `resume`, as the phone and
 * Apple TV players already do. Returns a cancel function.
 */
export function holdLiveStall(ahead: () => number, resume: () => void, opts = LIVE_REBUFFER): () => void {
  const t0 = Date.now();
  const iv = setInterval(() => {
    if (ahead() < opts.seconds && Date.now() - t0 < opts.maxMs) return;
    clearInterval(iv);
    resume();
  }, opts.everyMs);
  return () => clearInterval(iv);
}
