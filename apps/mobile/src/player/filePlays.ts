/**
 * Stop reports of songs played from a file on the phone (downloaded or kept ready): the pure part of
 * src/state/filePlayReports.ts (tests: tests/keep-ready.test.mjs).
 */
import type { ProgressReport } from '../api/types';

export interface PendingFilePlay {
  itemId: string;
  body: ProgressReport;
}

/** Kept at most (the oldest go first) and for this long: the server keeps a late report's own time for a week. */
export const MAX_PENDING = 200;
export const PENDING_MS = 7 * 86_400_000;

/** Worth sending again: no answer (no connection), or the server was busy or failing. A refusal (4xx) is dropped. */
export function retryable(status: number | null | undefined): boolean {
  return !status || status === 408 || status === 429 || status >= 500;
}

/** `list` without reports older than a week, with `add` (if any) at the end, cut to the newest MAX_PENDING. */
export function prunePending(list: PendingFilePlay[], now: number, add?: PendingFilePlay): PendingFilePlay[] {
  const fresh = list.filter((p) => {
    const at = Date.parse(p.body.endedAt ?? '');
    return Number.isFinite(at) && now - at < PENDING_MS;
  });
  if (add) fresh.push(add);
  return fresh.slice(-MAX_PENDING);
}
