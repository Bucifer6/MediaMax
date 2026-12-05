import type { ActiveSession, BandwidthNow, BandwidthReport, BandwidthSample } from '@mediamax/shared';
import { isLocalAddress } from '../util/net.js';
import { streamingSettings } from './abr.js';
import { getSession, listSessions } from './playback.js';
import { pruneThroughput } from './throughput.js';

/**
 * Outgoing streaming bandwidth for Admin → Overview. Per session: what it actually pulled over the last 30 seconds
 * when that is measured (HLS segments, throughput.ts), otherwise an estimate: the encoder's output bitrate when
 * re-encoding, else the source's bitrate. Paused sessions send nothing. Kept in memory
 * only (one average per minute for 24 hours); a restart starts the history again.
 */

const TICK_MS = 15_000;
const MINUTE = 60_000;
const KEEP = 24 * 60;

/** What one session is sending (kbps): 0 when paused, null when unknown. */
export function sessionKbps(s: ActiveSession): number | null {
  if (s.state === 'paused') return 0;
  if (s.throughput?.rateKbps != null) return s.throughput.rateKbps;
  const st = s.details?.stream;
  const kbps = st?.outputBitrate ?? (s.method !== 'direct' ? s.transcodeInfo?.bitrate : null) ?? st?.bitrate ?? null;
  return kbps != null && Number.isFinite(kbps) && kbps > 0 ? Math.round(kbps) : null;
}

/** Home-network session: the client says so, or (no details) its address is on the LAN. */
export function sessionIsLocal(s: ActiveSession): boolean {
  return s.details?.client ? s.details.client.local : isLocalAddress(s.remoteAddress);
}

export function bandwidthOf(sessions: ActiveSession[]): BandwidthNow {
  const out: BandwidthNow = { totalKbps: 0, localKbps: 0, remoteKbps: 0, streams: 0, unknown: 0 };
  for (const s of sessions) {
    if (s.state === 'paused') continue;
    out.streams++;
    const kbps = sessionKbps(s);
    if (kbps == null) {
      out.unknown++;
      continue;
    }
    if (sessionIsLocal(s)) out.localKbps += kbps;
    else out.remoteKbps += kbps;
  }
  out.totalKbps = out.localKbps + out.remoteKbps;
  return out;
}

/** Per-minute averages of samples taken every few seconds. */
export class BandwidthHistory {
  private samples: BandwidthSample[] = [];
  private cur: { t: number; local: number; remote: number; n: number } | null = null;

  constructor(private readonly keep = KEEP) {}

  add(now: BandwidthNow, at: number) {
    const t = Math.floor(at / MINUTE) * MINUTE;
    if (this.cur && this.cur.t !== t) this.flush();
    this.cur ??= { t, local: 0, remote: 0, n: 0 };
    this.cur.local += now.localKbps;
    this.cur.remote += now.remoteKbps;
    this.cur.n++;
  }

  private flush() {
    const c = this.cur;
    if (!c) return;
    this.cur = null;
    this.samples.push({ t: c.t, local: Math.round(c.local / c.n), remote: Math.round(c.remote / c.n) });
    if (this.samples.length > this.keep) this.samples.splice(0, this.samples.length - this.keep);
  }

  /** Finished minutes, plus the minute in progress. */
  list(): BandwidthSample[] {
    const c = this.cur;
    const out = this.samples.slice();
    if (c) out.push({ t: c.t, local: Math.round(c.local / c.n), remote: Math.round(c.remote / c.n) });
    return out.length > this.keep ? out.slice(out.length - this.keep) : out;
  }
}

const history = new BandwidthHistory();
let timer: NodeJS.Timeout | null = null;

export function startBandwidthSampler() {
  if (timer) return;
  const tick = () => {
    history.add(bandwidthOf(listSessions()), Date.now());
    pruneThroughput((id) => !!getSession(id));
  };
  tick();
  timer = setInterval(tick, TICK_MS);
  timer.unref();
}

export function stopBandwidthSampler() {
  if (timer) clearInterval(timer);
  timer = null;
}

export function bandwidthReport(): BandwidthReport {
  return { now: bandwidthOf(listSessions()), remoteMaxKbps: streamingSettings().remoteMaxBitrate ?? null, history: history.list() };
}
