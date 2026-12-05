import type { Item } from '@mediamax/shared';

/** Explicit-lyrics advisory of a track or album (file tags, else Deezer; see server items.ts musicInfo). */
export const isExplicit = (it: Pick<Item, 'music'> | null | undefined) => it?.music?.advisory === 'explicit';

/**
 * Title for system now-playing surfaces that only take text (Media Session: OS media controls, lock screen, car
 * displays): the store-style "🅴" after an explicit title, as music apps show it where no badge can be drawn.
 */
export const explicitTitle = (title: string, it: Pick<Item, 'music'> | null | undefined) => (isExplicit(it) ? `${title} 🅴` : title);
