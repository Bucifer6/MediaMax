import type { HomeRow, MadeForYouLock, RequestStatus } from '@/api/types';
import type { MessageKey } from '@/i18n';

/** The New releases screen (app/new-releases.tsx), opened from the Made for you card. */
export const NEW_RELEASES_ROUTE = '/new-releases';

/** Explainer lines for mixes the listener can't have yet, in the order Made for you shows the mixes. */
const LOCK_LINES: [MadeForYouLock, MessageKey][] = [
  ['dailyMix', 'music.made.locked.dailyMix'],
  ['discoverWeekly', 'music.made.locked.discoverWeekly'],
  ['onRepeat', 'music.made.locked.onRepeat'],
];

export function lockedLines(locked: readonly MadeForYouLock[] | undefined): MessageKey[] {
  return LOCK_LINES.filter(([k]) => locked?.includes(k)).map(([, line]) => line);
}

/** Whether a Made for you row has anything to show: playlists, the New releases card or the explainer. */
export function madeForYouVisible(r: { items: readonly unknown[]; newReleases?: HomeRow['newReleases']; locked?: readonly MadeForYouLock[] }): boolean {
  return r.items.length > 0 || !!r.newReleases || lockedLines(r.locked).length > 0;
}

/**
 * What a New releases card offers, from its album request (the discography page's rules): Request (none yet, or the
 * last one was declined / failed), Requested (waiting for approval), In Lidarr (approved, downloading) or Available.
 */
export type ReleaseAction = 'request' | 'requested' | 'inLidarr' | 'available';
export function releaseAction(status: RequestStatus | null | undefined): ReleaseAction {
  if (status === 'pending') return 'requested';
  if (status === 'approved' || status === 'processing') return 'inLidarr';
  if (status === 'available') return 'available';
  return 'request';
}

const DAY = 86400000;

/** When the list was refreshed, for "Updated {when}": the weekday within the last week, else the date. */
export function updatedWhen(iso: string | null | undefined, now: Date, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const age = now.getTime() - d.getTime();
  if (age >= 0 && age < 6 * DAY) return d.toLocaleDateString(locale, { weekday: 'long' });
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** A release's YYYY-MM-DD date in the interface language (year only when not this year); anything else as is. */
export function releaseDay(date: string, now: Date, locale: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: +m[1] === now.getFullYear() ? undefined : 'numeric' });
}
