/**
 * Bandwidth probe for the native apps' "Auto" quality: a timed download from GET /playback/bandwidth-test, remembered
 * per server and network (Wi-Fi or cellular) for 10 minutes. The estimate is sent as `measuredBandwidth`; with
 * `adaptive: true` the server answers a transcode with a multi-variant HLS master playlist, which AVPlayer (iOS/tvOS)
 * and ExoPlayer (Android/Android TV) then adapt over natively while playing (renditions are encoded lazily on the server).
 *
 * React Native's fetch can't stream the body, so latency is cancelled out by timing two sizes:
 * throughput = (big − small) bytes / (t_big − t_small).
 */
import type { MediaMaxClient } from '@/api/client';
import { getJSON, setJSON } from '@/api/storage';
import { getConditions } from '@/utils/connectivity';

const KEY = 'mm.bandwidth';
const FRESH_MS = 10 * 60 * 1000;
type Stored = { bps: number; at: number };
const memory = new Map<string, Stored>();

/** Server + kind of network, so a figure measured on home Wi-Fi isn't used after walking out onto 4G. */
async function networkKey(api: MediaMaxClient): Promise<string> {
  const c = await getConditions().catch(() => null);
  return `${api.baseUrl}|${c?.wifi ? 'wifi' : 'cell'}`;
}

async function stored(key: string): Promise<Stored | undefined> {
  const m = memory.get(key);
  if (m) return m;
  const s = (await getJSON<Record<string, Stored>>(KEY, {}))[key];
  if (s) memory.set(key, s);
  return s;
}

async function timed(api: MediaMaxClient, bytes: number, signal: AbortSignal): Promise<{ bytes: number; ms: number }> {
  const t0 = Date.now();
  const res = await fetch(api.absolute(`/api/v1/playback/bandwidth-test?bytes=${bytes}&_=${t0}`), { headers: api.headers(false), signal });
  if (!res.ok) throw new Error(`bandwidth test ${res.status}`);
  const buf = await res.arrayBuffer();
  return { bytes: buf.byteLength, ms: Math.max(1, Date.now() - t0) };
}

export async function rememberedBandwidth(api: MediaMaxClient): Promise<number | null> {
  const s = await stored(await networkKey(api));
  return s && Date.now() - s.at < FRESH_MS ? s.bps : null;
}

async function remember(key: string, bps: number) {
  const entry = { bps: Math.round(bps), at: Date.now() };
  memory.set(key, entry);
  const all = await getJSON<Record<string, Stored>>(KEY, {});
  all[key] = entry;
  // Keep the 8 most recently measured server/network pairs.
  const recent = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 8);
  await setJSON(KEY, Object.fromEntries(recent)).catch(() => undefined);
}

/**
 * Throughput in bits/s: the remembered value for this server and network when fresh (unless `force`, used when
 * playback keeps stalling), else a probe. When not even the warm-up arrives, an older figure for this network, else null.
 */
export async function measureBandwidth(api: MediaMaxClient, opts: { force?: boolean; timeoutMs?: number } = {}): Promise<number | null> {
  const timeoutMs = opts.timeoutMs ?? 2500;
  const key = await networkKey(api);
  const known = await stored(key);
  if (known && !opts.force && Date.now() - known.at < FRESH_MS) return known.bps;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const small = await timed(api, 64 * 1024, ctrl.signal);
    let bps = (small.bytes * 8 * 1000) / small.ms;
    // Always try the second request, even after a slow warm-up: the warm-up's time includes connecting and the wait
    // for the first byte, so on a fast link far away (another continent, satellite) it looks like a slow one.
    try {
      // Size the second request from the first (≈ 0.6 s of transfer), 256 KB … 12 MB.
      const size = Math.max(256 * 1024, Math.min(12 * 1024 * 1024, Math.round((bps / 8) * 0.6)));
      const big = await timed(api, size, ctrl.signal);
      const dt = big.ms - small.ms;
      bps = dt > 20 ? ((big.bytes - small.bytes) * 8 * 1000) / dt : (big.bytes * 8 * 1000) / big.ms;
    } catch {
      // Past the time limit (a slow link) or failed: keep the warm-up's own rate. Latency counts against it, so it
      // errs low; no answer at all would mean "unlimited" to the server, which then starts a slow link at full quality.
    }
    await remember(key, bps);
    return Math.round(bps);
  } catch {
    return known?.bps ?? null;
  } finally {
    clearTimeout(timer);
  }
}
