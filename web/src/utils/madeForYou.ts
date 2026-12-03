import type { HomeRow, MadeForYouLock } from '@mediamax/shared';
import type { MessageKey } from '../i18n';

/** Explainer lines for mixes the listener can't have yet, in the order Made for you shows the mixes. */
const LOCK_LINES: [MadeForYouLock, MessageKey][] = [
  ['dailyMix', 'music.made.locked.dailyMix'],
  ['discoverWeekly', 'music.made.locked.discoverWeekly'],
  ['onRepeat', 'music.made.locked.onRepeat'],
];

export function lockedLines(locked: readonly MadeForYouLock[] | undefined): MessageKey[] {
  return LOCK_LINES.filter(([k]) => locked?.includes(k)).map(([, line]) => line);
}

/** Whether a Made for you row / section has anything to show: playlists, the New releases card or the explainer. */
export function madeForYouVisible(r: { items: readonly unknown[]; newReleases?: HomeRow['newReleases']; locked?: readonly MadeForYouLock[] }): boolean {
  return r.items.length > 0 || !!r.newReleases || lockedLines(r.locked).length > 0;
}
