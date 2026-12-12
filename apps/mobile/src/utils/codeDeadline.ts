/**
 * Countdowns for short-lived codes shown on a TV (pairing a phone as remote). Pure: tested in
 * tests/code-deadline.test.mjs.
 */

/** How long a phone-pairing code lives on the server (server/src/services/pairing.ts PAIR_LIMITS.codeTtlMs). */
export const PAIR_CODE_TTL_MS = 5 * 60_000;

/** After a failed request for a new code, wait this long before asking again. */
export const CODE_RETRY_MS = 15_000;

/**
 * When to replace a code, on this device's clock: the server's expiry measured from when its answer arrived. A TV
 * clock that is minutes off would otherwise read a new code as already expired (0:00 at once, and new codes asked for
 * in a loop) or as valid long after the server dropped it; then the code's usual lifetime is counted instead.
 */
export function codeDeadline(expiresAt: string, receivedAt: number, ttlMs = PAIR_CODE_TTL_MS): number {
  const left = Date.parse(expiresAt) - receivedAt;
  return receivedAt + (Number.isFinite(left) && left > 0 && left <= ttlMs ? left : ttlMs);
}
