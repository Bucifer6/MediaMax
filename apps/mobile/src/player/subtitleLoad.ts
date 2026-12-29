/**
 * Loads a server subtitle (WebVTT) for the player's own overlay, again and again while the server is still reading the film
 * (subtitlePoll.ts). Each request says where the viewer is, so the server reads the lines there first (an older server
 * ignores that).
 */
import { pollSubtitle, type SubtitlePoll } from './subtitlePoll';

export function loadSubtitle(o: {
  url: string;
  headers?: Record<string, string>;
  /** Where in the film the viewer is (ms). */
  positionMs: () => number | undefined;
  onText: (vtt: string) => void;
  onError: () => void;
}): SubtitlePoll {
  let alive = true;
  const poll = pollSubtitle(async () => {
    try {
      const at = Math.round(o.positionMs() ?? 0);
      const r = await fetch(`${o.url}${o.url.includes('?') ? '&' : '?'}partial=1${at > 0 ? `&at=${at}` : ''}`, { headers: o.headers });
      // An error reply (404, 401, a failed conversion…) is not a subtitle file: never parse its body as VTT.
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const complete = r.headers.get('X-Subtitle-Complete') !== '0';
      const text = await r.text();
      if (alive) o.onText(text);
      return !complete;
    } catch {
      if (alive) o.onError();
      return false;
    }
  });
  return {
    moved: poll.moved,
    stop() {
      alive = false;
      poll.stop();
    },
  };
}
