/**
 * Screen-reader seeking for the scrubber (VoiceOver swipe up/down, TalkBack volume keys / swipe): how far one
 * increment or decrement moves, and where it lands. Pure for the plain-Node tests.
 */

/** One adjustable step: 10 s for songs and clips, 15 s up to an hour, 30 s for films, audiobooks and podcasts. */
export function scrubStepMs(durationMs: number): number {
  if (!(durationMs > 0)) return 10_000;
  if (durationMs <= 10 * 60_000) return 10_000;
  if (durationMs <= 60 * 60_000) return 15_000;
  return 30_000;
}

/** The position after one increment (`dir` 1) or decrement (`dir` -1), kept inside the media. */
export function scrubStep(positionMs: number, durationMs: number, dir: 1 | -1): number {
  const next = positionMs + dir * scrubStepMs(durationMs);
  return Math.max(0, durationMs > 0 ? Math.min(durationMs, next) : next);
}
