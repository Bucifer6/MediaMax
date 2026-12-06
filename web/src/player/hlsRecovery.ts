/**
 * Bounded application recovery after hls.js exhausts its own request retries. The budget is per bad patch, not per
 * stream: `healthy()` (media buffered again) refills it once playback has gone `refillMs` without a fatal error, so a
 * stream that plays for hours survives the occasional Wi-Fi blip or decoder hiccup.
 */
export function hlsRecovery(actions: {
  media: () => void;
  network: () => void;
  fatal: (message: string) => void;
}, opts: { refillMs?: number; now?: () => number } = {}) {
  const refillMs = opts.refillMs ?? 60_000;
  const now = opts.now ?? Date.now;
  let recovered = 0;
  let lastError = 0;
  let ended = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  return {
    error(type: string, message: string) {
      if (ended) return;
      // Duplicate errors while waiting must not schedule extra loads or consume the retry budget.
      if (type === 'networkError' && timer !== undefined) return;
      cancel();
      lastError = now();
      if (type === 'mediaError' && recovered < 2) {
        recovered++;
        actions.media();
      } else if (type === 'networkError' && recovered < 3) {
        recovered++;
        timer = setTimeout(() => {
          timer = undefined;
          if (!ended) actions.network();
        }, 1000 * recovered);
      } else {
        ended = true;
        actions.fatal(message);
      }
    },
    /** Media was buffered: playing again. */
    healthy() {
      if (recovered && now() - lastError >= refillMs) recovered = 0;
    },
    destroy() {
      ended = true;
      cancel();
    },
  };
}
