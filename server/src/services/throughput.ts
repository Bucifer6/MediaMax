/**
 * Measured network use per playback session, for Admin → Overview:
 * - rate: what the session actually pulled over the last 30 seconds (kbps), whatever the source's bitrate says;
 * - connection: the viewer's connection speed (kbps).
 *
 * Connection speed is measured so that buffers between the server and the viewer (the kernel's socket buffers, the
 * built-in HTTPS proxy) don't make it read too high: they swallow a few MB at once, so "how fast did the server hand
 * the bytes over" says little on its own.
 * - HLS: players fetch segments one after another while they fill their buffer, so the time from sending segment N
 *   to the request for segment N+1 is the time the viewer took to download it (plus one round trip).
 * - Direct play: one long response that the player pauses and resumes. The meter counts bytes in 250 ms buckets and
 *   times runs where data flowed without a break and the socket was full (the network, not the disk, set the pace),
 *   leaving out the first second of a response and the first and last bucket of a run (buffers filling, partial buckets).
 * Players that are not filling their buffer pull at the video's bitrate, which says nothing about the connection, so
 * the estimate is the middle of the three fastest samples of the session (one stray sample can't set it).
 * In memory only.
 */

const WINDOW_MS = 30_000;
const MIN_SEGMENT_BYTES = 256 * 1024;
const SPEED_KEEP_MS = 4 * 3600_000;
const BUCKET_MS = 250;
const SKIP_START_MS = 1000;
const MIN_RUN_BUCKETS = 3;

interface Meter {
  sent: { at: number; bytes: number }[];
  speeds: { at: number; kbps: number }[];
  /** HLS segment being downloaded: when it started going out and its size. */
  pending: { start: number; bytes: number } | null;
}

const meters = new Map<string, Meter>();

function meter(id: string): Meter {
  let m = meters.get(id);
  if (!m) meters.set(id, (m = { sent: [], speeds: [], pending: null }));
  return m;
}

/** Bytes sent to a session (for its rate). */
export function recordSent(sessionId: string, bytes: number, at = Date.now()) {
  if (!(bytes > 0)) return;
  const l = meter(sessionId).sent;
  l.push({ at, bytes });
  while (l.length && at - l[0].at > WINDOW_MS * 2) l.shift();
}

/** One connection-speed sample (kbps). */
function recordSpeed(sessionId: string, kbps: number, at = Date.now()) {
  if (!(kbps > 0) || !Number.isFinite(kbps)) return;
  const l = meter(sessionId).speeds;
  l.push({ at, kbps: Math.round(kbps) });
  while (l.length > 3000 || (l.length && at - l[0].at > SPEED_KEEP_MS)) l.shift();
}

/** A segment request arrived: it ends the download of the previous segment (a speed sample). */
export function segmentRequested(sessionId: string, at = Date.now()) {
  const m = meters.get(sessionId);
  const p = m?.pending;
  if (!m || !p) return;
  m.pending = null;
  const ms = at - p.start;
  // Under 20 ms: the player fetched in parallel, not one after another.
  if (p.bytes >= MIN_SEGMENT_BYTES && ms >= 20) recordSpeed(sessionId, (p.bytes * 8) / ms, at);
}

/** A segment starts going out to the session. */
export function segmentSending(sessionId: string, bytes: number, at = Date.now()) {
  recordSent(sessionId, bytes, at);
  meter(sessionId).pending = { start: at, bytes };
}

/**
 * Bytes written to one direct-play response, in 250 ms buckets; reports the speed of each run of full-socket flow.
 * Feed it every write (`blocked`: the write filled the socket) and `end()` it when the response closes.
 */
export class FlowMeter {
  private bucket = -1;
  private bytes = 0;
  private blocked = false;
  private run: { bytes: number; blocked: boolean }[] = [];

  constructor(private readonly t0: number, private readonly onBytes: (bytes: number, at: number) => void, private readonly onSpeed: (kbps: number, at: number) => void) {}

  write(bytes: number, blocked: boolean, at: number) {
    const b = Math.floor((at - this.t0) / BUCKET_MS);
    if (b !== this.bucket) {
      this.close(at);
      // Buckets skipped without a write: the flow stopped.
      if (this.bucket >= 0 && b > this.bucket + 1) this.endRun(at);
      this.bucket = b;
    }
    this.bytes += bytes;
    this.blocked ||= blocked;
  }

  end(at: number) {
    this.close(at);
    this.endRun(at);
  }

  private close(at: number) {
    if (this.bucket < 0 || !this.bytes) return;
    this.onBytes(this.bytes, at);
    // The first second fills the buffers on the way at disk speed: not the connection.
    if (this.bucket * BUCKET_MS >= SKIP_START_MS) this.run.push({ bytes: this.bytes, blocked: this.blocked });
    else this.endRun(at);
    this.bytes = 0;
    this.blocked = false;
  }

  private endRun(at: number) {
    const inner = this.run.slice(1, -1);
    this.run = [];
    if (inner.length < MIN_RUN_BUCKETS || !inner.every((x) => x.blocked)) return;
    this.onSpeed((inner.reduce((a, x) => a + x.bytes, 0) * 8) / (inner.length * BUCKET_MS), at);
  }
}

/** Meter a direct-play response: counts what it sends (rate) and how fast it flows (connection speed). */
export function meterResponse(sessionId: string, res: import('node:http').ServerResponse) {
  const fm = new FlowMeter(Date.now(), (bytes, at) => recordSent(sessionId, bytes, at), (kbps, at) => recordSpeed(sessionId, kbps, at));
  const write = res.write;
  res.write = function (this: typeof res, chunk: unknown, ...rest: unknown[]) {
    const ok = (write as (...a: unknown[]) => boolean).call(this, chunk, ...rest);
    const n = typeof chunk === 'string' ? Buffer.byteLength(chunk) : (chunk as { length?: number })?.length ?? 0;
    fm.write(n, !ok, Date.now());
    return ok;
  } as typeof res.write;
  res.once('close', () => fm.end(Date.now()));
}

export interface Throughput {
  /** kbps pulled over the last 30 s (null: nothing sent in that time). */
  rateKbps: number | null;
  /** Estimated connection speed, kbps (null: not measured yet). */
  connectionKbps: number | null;
}

export function throughputOf(sessionId: string, now = Date.now()): Throughput {
  const m = meters.get(sessionId);
  if (!m) return { rateKbps: null, connectionKbps: null };
  const recent = m.sent.filter((s) => now - s.at <= WINDOW_MS);
  let rateKbps: number | null = null;
  if (recent.length) {
    // Over the window, or since the first send if the session is younger (at least 10 s, so the start-up burst
    // doesn't read as a huge rate).
    const span = Math.max(10_000, Math.min(WINDOW_MS, now - recent[0].at));
    rateKbps = Math.round((recent.reduce((a, s) => a + s.bytes, 0) * 8) / span);
  }
  const top = m.speeds.filter((s) => now - s.at <= SPEED_KEEP_MS).map((s) => s.kbps).sort((a, b) => b - a).slice(0, 3);
  const connectionKbps = top.length ? top[Math.floor(top.length / 2)] : null;
  return { rateKbps, connectionKbps };
}

/** In Mbit/s: what goes out to all sessions together (rateKbps), but for these. */
export const sentMbps = (without?: ReadonlySet<string>): number =>
  [...meters.keys()].reduce((sum, id) => sum + (without?.has(id) ? 0 : throughputOf(id).rateKbps ?? 0), 0) / 1000;

export function forgetThroughput(sessionId: string) {
  meters.delete(sessionId);
}

/** Drop meters of sessions that are gone. */
export function pruneThroughput(alive: (id: string) => boolean) {
  for (const id of meters.keys()) if (!alive(id)) meters.delete(id);
}
