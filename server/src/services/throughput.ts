/**
 * Measured network use per playback session, from the HLS segments the server sends it:
 * - rate: what the session actually pulled over the last 30 seconds (kbps), whatever the source's bitrate says;
 * - connection: how fast its recent segments went out (bytes ÷ send time), i.e. the client's connection speed.
 * Segments under 256 KB are left out of the connection estimate (too short to fill the pipe). In memory only.
 */

const WINDOW_MS = 30_000;
const MIN_SPEED_BYTES = 256 * 1024;
const SPEED_SEGMENTS = 6;

interface Sent { at: number; bytes: number; ms: number }

const meters = new Map<string, Sent[]>();

/** One response finished: `bytes` sent in `ms` (from the first byte handed over to the last). */
export function recordSent(sessionId: string, bytes: number, ms: number, at = Date.now()) {
  if (!(bytes > 0)) return;
  let l = meters.get(sessionId);
  if (!l) meters.set(sessionId, (l = []));
  l.push({ at, bytes, ms: Math.max(1, ms) });
  // Keep what either estimate can use.
  while (l.length > 200 || (l.length && at - l[0].at > 5 * 60_000)) l.shift();
}

export interface Throughput {
  /** kbps pulled over the last 30 s (null: nothing sent in that time). */
  rateKbps: number | null;
  /** Estimated connection speed, kbps (null: no segment big enough yet). */
  connectionKbps: number | null;
}

export function throughputOf(sessionId: string, now = Date.now()): Throughput {
  const l = meters.get(sessionId);
  if (!l?.length) return { rateKbps: null, connectionKbps: null };
  const recent = l.filter((s) => now - s.at <= WINDOW_MS);
  let rateKbps: number | null = null;
  if (recent.length) {
    // Over the window, or since the first segment if the session is younger (at least 10 s, so the start-up burst doesn't read as a huge rate).
    const span = Math.max(10_000, Math.min(WINDOW_MS, now - recent[0].at + recent[0].ms));
    rateKbps = Math.round((recent.reduce((a, s) => a + s.bytes, 0) * 8) / span);
  }
  const big = l.filter((s) => s.bytes >= MIN_SPEED_BYTES).slice(-SPEED_SEGMENTS);
  const connectionKbps = big.length ? Math.round((big.reduce((a, s) => a + s.bytes, 0) * 8) / big.reduce((a, s) => a + s.ms, 0)) : null;
  return { rateKbps, connectionKbps };
}

export function forgetThroughput(sessionId: string) {
  meters.delete(sessionId);
}

/** Drop meters of sessions that are gone. */
export function pruneThroughput(alive: (id: string) => boolean) {
  for (const id of meters.keys()) if (!alive(id)) meters.delete(id);
}
