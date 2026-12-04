/** TV ambient mode rules (pure, for the plain-Node tests): see Ambient.tsx. */

/** Each backdrop stays this long (web: SLIDE_MS). */
export const AMBIENT_SLIDE_MS = 12_000;

/** Screens where the slideshow never starts: the players, Live TV, Now Playing, photos, Your year. */
const BLOCKED_ROOTS = new Set(['player', 'live', 'source-player', 'music', 'photo', 'watch-party']);

export function ambientBlocked(o: { isTV: boolean; minutes: number | null | undefined; segments: readonly string[]; musicPlaying: boolean }): boolean {
  if (!o.isTV || !o.minutes || o.minutes <= 0 || o.musicPlaying) return true;
  const [first, second] = o.segments;
  if (first && BLOCKED_ROOTS.has(first)) return true;
  // Live TV's tab (channels and the guide) counts as watching TV, as on the web.
  if (first === '(tabs)' && second === 'live') return true;
  return first === 'settings' && second === 'wrapped';
}

/** The slide to show after `tick` intervals (wraps round). */
export function nextAmbientIndex(tick: number, count: number): number {
  return count > 0 ? ((tick % count) + count) % count : 0;
}
