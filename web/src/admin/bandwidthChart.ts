import type { BandwidthSample } from '@mediamax/shared';

/** Pure geometry for Admin → Overview's bandwidth chart (stacked: home network below, remote on top). */

export const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Time window shown: the last 24 hours at most, at least one hour, ending now. */
export function chartWindow(samples: BandwidthSample[], now: number): { start: number; end: number } {
  const first = samples[0]?.t ?? now;
  return { start: Math.max(now - 24 * HOUR, Math.min(first, now - HOUR)), end: now };
}

/** Y-axis ticks for a peak (kbps): 0 … a round top, 3–5 steps of 1, 2 or 5 × 10ⁿ. At least 1 Mbps. */
export function yTicks(peak: number): number[] {
  const max = Math.max(peak, 1000);
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) out.push(Math.round(v));
  return out;
}

/** X-axis ticks on whole local-time intervals, at most `max` of them (fewer on a narrow chart). */
export function xTicks(start: number, end: number, max = 7, tzOffsetMin = new Date(end).getTimezoneOffset()): number[] {
  const span = end - start;
  const iv = [15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR, 4 * HOUR, 6 * HOUR, 8 * HOUR, 12 * HOUR].find((x) => span / x < max) ?? 12 * HOUR;
  const off = tzOffsetMin * MINUTE;
  const out: number[] = [];
  for (let t = Math.ceil((start - off) / iv) * iv + off; t <= end; t += iv) out.push(t);
  return out;
}

/** Runs of consecutive minutes (a gap of more than 2 minutes, e.g. a restart, breaks the line). */
export function runs(samples: BandwidthSample[]): BandwidthSample[][] {
  const out: BandwidthSample[][] = [];
  let cur: BandwidthSample[] = [];
  for (const s of samples) {
    if (cur.length && s.t - cur[cur.length - 1].t > 2 * MINUTE) {
      out.push(cur);
      cur = [];
    }
    cur.push(s);
  }
  if (cur.length) out.push(cur);
  return out;
}

const pt = (x: number, y: number) => `${x.toFixed(1)},${y.toFixed(1)}`;

/** SVG paths for the stack: filled bands and the 2px lines on their tops. */
export function stackPaths(samples: BandwidthSample[], x: (t: number) => number, y: (kbps: number) => number) {
  let localArea = '';
  let remoteArea = '';
  let localLine = '';
  let totalLine = '';
  for (const r of runs(samples)) {
    // One sample: a minute-wide step so it is visible.
    const pts = r.length === 1 ? [r[0], { ...r[0], t: r[0].t + MINUTE }] : r;
    const lo = pts.map((s) => pt(x(s.t), y(s.local)));
    const hi = pts.map((s) => pt(x(s.t), y(s.local + s.remote)));
    const base = pts.map((s) => pt(x(s.t), y(0)));
    localArea += `M${lo.join('L')}L${base.reverse().join('L')}Z`;
    remoteArea += `M${hi.join('L')}L${lo.slice().reverse().join('L')}Z`;
    localLine += `M${lo.join('L')}`;
    totalLine += `M${hi.join('L')}`;
  }
  return { localArea, remoteArea, localLine, totalLine };
}

/** The sample nearest to a time (samples sorted by t), or null if none is within 2 minutes. */
export function nearest(samples: BandwidthSample[], t: number): BandwidthSample | null {
  let lo = 0;
  let hi = samples.length - 1;
  if (hi < 0) return null;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  const best = lo > 0 && Math.abs(samples[lo - 1].t - t) <= Math.abs(samples[lo].t - t) ? samples[lo - 1] : samples[lo];
  return Math.abs(best.t - t) <= 2 * MINUTE ? best : null;
}

/** The table view: one row per hour, newest first, with the average and the busiest minute. */
export function hourlyRows(samples: BandwidthSample[]): { t: number; local: number; remote: number; peak: number }[] {
  const by = new Map<number, { local: number; remote: number; peak: number; n: number }>();
  for (const s of samples) {
    const h = Math.floor(s.t / HOUR) * HOUR;
    const b = by.get(h) ?? { local: 0, remote: 0, peak: 0, n: 0 };
    b.local += s.local;
    b.remote += s.remote;
    b.peak = Math.max(b.peak, s.local + s.remote);
    b.n++;
    by.set(h, b);
  }
  return [...by].sort((a, b) => b[0] - a[0]).map(([t, b]) => ({ t, local: Math.round(b.local / b.n), remote: Math.round(b.remote / b.n), peak: b.peak }));
}
