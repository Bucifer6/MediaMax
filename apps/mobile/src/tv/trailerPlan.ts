/**
 * TV focus trailers (web: PosterCard's focusTrailer, Settings › Playback › TV): which item's trailer the TV home's
 * spotlight plays, and when. Pure, so it can be unit tested.
 */
import type { Item } from '@/api/types';

/** How long focus has to rest on a title before its trailer starts (web: 1500 ms on the card). */
export const FOCUS_TRAILER_DELAY_MS = 1500;
/** Trailer bitrate cap (kbit/s), as the web's previews. */
export const FOCUS_TRAILER_MAX_KBPS = 4000;

/** The id whose trailer extra plays for a focused item: movies and shows only (as on the web). */
export function focusTrailerTarget(item: Pick<Item, 'id' | 'type'> | null | undefined): string | null {
  if (!item) return null;
  return item.type === 'movie' || item.type === 'show' ? item.id : null;
}

/** The first trailer among an item's extras. */
export function pickTrailer<T extends { extraType?: string | null }>(extras: T[] | null | undefined): T | null {
  return extras?.find((e) => e.extraType === 'trailer') ?? null;
}

/** Whether focus trailers run: on TVs, switched on, and not with reduced motion asked for. */
export function focusTrailersOn(o: { isTV: boolean; focusTrailers?: boolean | null; reduceMotion: boolean }): boolean {
  return o.isTV && !!o.focusTrailers && !o.reduceMotion;
}
