/**
 * Radio skip feedback: the same rule as the web player's noteSkip (web/src/player/music.tsx). Moving on from a
 * track under 30 s in, and not within 3 s of its end, tells the server "not for me" (POST /dj/feedback), which its
 * Radio skip penalty learns from. Pure, so it is unit-tested in Node (tests/radio-plain.test.mjs).
 */
export const SKIP_FEEDBACK_MS = 30000;
const NEAR_END_MS = 3000;

/** Whether leaving a track at `positionMs` counts as an early skip. An unknown or zero duration leaves only the 30 s rule. */
export function isEarlySkip(positionMs: number, durationMs?: number | null): boolean {
  if (!(positionMs < SKIP_FEEDBACK_MS)) return false;
  return !durationMs || positionMs < durationMs - NEAR_END_MS;
}
