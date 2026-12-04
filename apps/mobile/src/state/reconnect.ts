/**
 * Offline session: how long to wait before the next quiet reconnect attempt (attempt 0 = the first one).
 * Quick at first (a TV whose Wi-Fi comes up a few seconds after boot), then once a minute.
 */
export const OFFLINE_RETRY_MS = [3000, 10000, 30000, 60000];

export function offlineRetryDelay(attempt: number): number {
  return OFFLINE_RETRY_MS[Math.max(0, Math.min(Math.floor(attempt), OFFLINE_RETRY_MS.length - 1))];
}
