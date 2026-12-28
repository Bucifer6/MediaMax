/**
 * Loads a server subtitle (WebVTT) for the player's own overlay.
 *
 * A track inside the video file is extracted as it is read: show what is there now and fetch again until the server says
 * it is complete, instead of waiting minutes for a long file to be read to the end. Each request says where the viewer is,
 * so the server reads the lines there first (an older server ignores that).
 */
const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 10_000;
/** After a skip. Presses in a row count as one: the server reads from two places at most, so not from where each one passed. */
const SKIP_WAIT_MS = 500;

export interface SubtitleLoad {
  /** The viewer skipped to another place in the film. */
  moved(): void;
  stop(): void;
}

export function loadSubtitle(o: {
  url: string;
  headers?: Record<string, string>;
  /** Where in the film the viewer is (ms). */
  positionMs: () => number | undefined;
  onText: (vtt: string) => void;
  onError: () => void;
}): SubtitleLoad {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_WAIT_MS;
  let asking = false;
  let skipped = false;
  const again = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(round, ms);
  };
  const round = async () => {
    asking = true;
    skipped = false;
    try {
      const at = Math.round(o.positionMs() ?? 0);
      const r = await fetch(`${o.url}${o.url.includes('?') ? '&' : '?'}partial=1${at > 0 ? `&at=${at}` : ''}`, { headers: o.headers });
      // An error reply (404, 401, a failed conversion…) is not a subtitle file: never parse its body as VTT.
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const complete = r.headers.get('X-Subtitle-Complete') !== '0';
      const text = await r.text();
      if (!alive) return;
      o.onText(text);
      if (complete) {
        alive = false;
        return;
      }
      asking = false;
      if (skipped) return again(SKIP_WAIT_MS);
      again(wait);
      wait = Math.min(LONGEST_WAIT_MS, wait * 1.5);
    } catch {
      if (alive) o.onError();
      alive = false;
    }
  };
  void round();
  return {
    moved() {
      if (!alive) return;
      wait = FIRST_WAIT_MS;
      skipped = true;
      if (!asking) again(SKIP_WAIT_MS);
    },
    stop() {
      alive = false;
      clearTimeout(timer);
    },
  };
}
