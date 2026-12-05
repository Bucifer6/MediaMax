import type { Item } from '@/api/types';

/** Explicit-lyrics advisory of a track or album (file tags, else Deezer; see the server's items.ts musicInfo). */
export const isExplicit = (it: Pick<Item, 'music'> | null | undefined) => it?.music?.advisory === 'explicit';

/**
 * Title for surfaces that only take text (lock screen, Control Centre, CarPlay and Android Auto Now Playing): the
 * store-style "🅴" after an explicit title, as music apps show it where no badge can be drawn.
 */
export const explicitTitle = (title: string, it: Pick<Item, 'music'> | null | undefined) => (isExplicit(it) ? `${title} 🅴` : title);
