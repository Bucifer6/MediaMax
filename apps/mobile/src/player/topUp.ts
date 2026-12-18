/**
 * When a failed Radio top-up is asked again. Pure (no React Native imports); unit-tested in Node
 * (tests/top-up.test.mjs).
 */
import { isNothingMatched } from './radioFailure';

/** A failed top-up ("more") is asked again after this long while the queue is low (topUpDue). */
export const TOP_UP_RETRY_MS = 20000;

/**
 * Ask again for more tracks now? The player's top-up runs only when the queue or the track changes, so a failed one
 * (a flaky connection, a server error) would otherwise wait for the next track. Due when the last attempt failed at
 * least `retryMs` ago, none is running and fewer than `lowWater` tracks are left after the current one. Checked on
 * player status updates, which also run in the background.
 */
export function topUpDue(s: { remaining: number; lowWater: number; fetching: boolean; failedAt: number | null; now: number; retryMs?: number }): boolean {
  if (s.failedAt == null || s.fetching || s.remaining >= s.lowWater) return false;
  return s.now - s.failedAt >= (s.retryMs ?? TOP_UP_RETRY_MS);
}

/** Is the queue low enough to ask for more? Fewer than `lowWater` tracks are left after the current one. */
export function lowOnQueue(queueLength: number, index: number, lowWater: number): boolean {
  return queueLength > 0 && queueLength - index - 1 < lowWater;
}

/**
 * The failure time the player records for `topUpDue` after a top-up fails: `now`, so it is asked again, or null when
 * the server found nothing more to play (POST /dj/mix, 400 "No music matches"): asking again every TOP_UP_RETRY_MS
 * would only get the same answer, so the Radio plays out what it has, as before.
 */
export function topUpFailedAt(e: unknown, now: number): number | null {
  return isNothingMatched(e) ? null : now;
}
