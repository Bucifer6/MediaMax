import { isUnavailable } from '../metadata/http.js';

/**
 * Failed calls of a background run (Recognise music), per source: `busy` ones were turned away by a busy service
 * (a 429/503, or not sent while it was held back) and are asked again in the next run; `failed` ones went wrong.
 */
export interface CallStats {
  errors: number;
  busy: number;
  bySource: Map<string, { busy: number; failed: number }>;
}

export const newCallStats = (): CallStats => ({ errors: 0, busy: 0, bySource: new Map() });

/** Count a failed call of `source`; true when the service was busy rather than the call failing. */
export function countFailure(stats: CallStats, source: string, e: unknown): boolean {
  const busy = isUnavailable(e);
  const n = stats.bySource.get(source) ?? { busy: 0, failed: 0 };
  stats.bySource.set(source, n);
  if (busy) {
    stats.busy++;
    n.busy++;
  } else {
    stats.errors++;
    n.failed++;
  }
  return busy;
}

/** "not answered (asked again next run): musicbrainz 352; failed: lastfm 12", or '' when every call was answered. */
export function failureSummary(stats: CallStats): string {
  const list = (k: 'busy' | 'failed') => [...stats.bySource].filter(([, n]) => n[k]).map(([s, n]) => `${s} ${n[k]}`).join(', ');
  const busy = list('busy');
  const failed = list('failed');
  return [busy && `not answered (asked again next run): ${busy}`, failed && `failed: ${failed}`].filter(Boolean).join('; ');
}
