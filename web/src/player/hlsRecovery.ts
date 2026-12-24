/** The status of a part past the film's real end: the file claims to be longer than it is. Asking again can't help. */
export const PAST_END = 416;
/** The status of a part the server has given up on. hls.js would ask for it for minutes; a new session can still play it. */
export const GIVEN_UP = 410;

/**
 * `status`: the HTTP status of the request that failed for good. `decode`: the browser can't decode the stream. `reach`
 * (with PAST_END): what is loaded without a gap up to this place (seconds of the stream) has the film to its end.
 */
export interface FatalCause { status?: number; decode?: boolean; reach?: number }

/**
 * Bounded application recovery after hls.js exhausts its own request retries. The budget is per bad patch, not per
 * stream: `healthy()` (media buffered again) refills it once playback has gone `refillMs` without a fatal error, so a
 * stream that plays for hours survives the occasional Wi-Fi blip or decoder hiccup.
 */
export function hlsRecovery(actions: {
  media: () => void;
  network: () => void;
  fatal: (message: string, cause: FatalCause) => void;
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
    error(type: string, message: string, status?: number) {
      if (ended) return;
      if (status === PAST_END || status === GIVEN_UP) {
        ended = true;
        cancel();
        actions.fatal(message, { status, decode: false });
        return;
      }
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
        actions.fatal(message, { status, decode: type === 'mediaError' });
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
