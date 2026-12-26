/** The status of a part past the film's real end: the file claims to be longer than it is. Asking again can't help. */
export const PAST_END = 416;
/** The status of a part the server has given up on. hls.js would ask for it for minutes; a new session can still play it. */
export const GIVEN_UP = 410;
/** The code of a 410 that says nothing against the file: the film can't go on in this session, a new one plays it on from the same place. */
export const START_AGAIN = 'start_again';

/**
 * `status`: the HTTP status of the request that failed for good. `decode`: the browser can't decode the stream. `reach`
 * (with PAST_END): what is loaded without a gap up to this place (seconds of the stream) has the film to its end. `again`
 * (with GIVEN_UP): the server said START_AGAIN.
 */
export interface FatalCause { status?: number; decode?: boolean; reach?: number; again?: true }

/**
 * The code in the server's answer to a request of hls.js (its XMLHttpRequest); undefined: there is none. Only `response` is
 * read: hls.js asks for parts as bytes, and the browser throws when the answer to such a request is read as text.
 */
export function answerCode(xhr: unknown): string | undefined {
  const answer = (xhr as Partial<XMLHttpRequest> | null | undefined)?.response as unknown;
  try {
    const code = JSON.parse(answer instanceof ArrayBuffer ? new TextDecoder().decode(answer) : String(answer))?.error;
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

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
    /** `again`: see FatalCause. */
    error(type: string, message: string, status?: number, again?: boolean) {
      if (ended) return;
      if (status === PAST_END || status === GIVEN_UP) {
        ended = true;
        cancel();
        actions.fatal(message, { status, decode: false, ...(again ? { again } : {}) });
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
