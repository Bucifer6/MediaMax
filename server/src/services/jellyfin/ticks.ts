/** Jellyfin ticks: 10 000 per millisecond. */
const TICKS_PER_MS = 10_000;

export function msToTicks(ms: number | null | undefined): number | undefined {
  return typeof ms === 'number' && Number.isFinite(ms) ? Math.round(ms * TICKS_PER_MS) : undefined;
}

export function ticksToMs(t: unknown): number | undefined {
  const n = typeof t === 'number' ? t : typeof t === 'string' && t.trim() !== '' ? Number(t) : NaN;
  return Number.isFinite(n) ? Math.round(n / TICKS_PER_MS) : undefined;
}
