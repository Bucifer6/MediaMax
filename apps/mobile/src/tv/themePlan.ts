/**
 * Theme songs on TV title pages (web: components/ThemeMedia.tsx). A movie's or show's theme song (theme.mp3 or a
 * theme-music folder next to it, found by the server's scanner) plays quietly while its page is open. Pure, so it can
 * be unit tested.
 */
import type { Item } from '@/api/types';

/** Volume the song fades up to (0–1), as on the web. */
export const THEME_VOLUME = 0.5;
/** Fade in and out. */
export const THEME_FADE_MS = 1500;

/**
 * Which of the item's theme songs to play (`/items/:id/theme/song/:n`), or null for none: on TVs, with Settings ›
 * Playback › TV › Theme songs on (the default), on a movie or show page that is on screen, and not over music.
 * `random` in [0, 1) picks among several songs.
 */
export function themeSongIndex(o: {
  isTV: boolean;
  themeSongs?: boolean | null;
  item: Pick<Item, 'type' | 'themes'> | null | undefined;
  screenFocused: boolean;
  musicPlaying: boolean;
  random?: number;
}): number | null {
  const count = o.item?.themes?.songs ?? 0;
  if (!o.isTV || o.themeSongs === false || !o.screenFocused || o.musicPlaying || count < 1) return null;
  if (o.item!.type !== 'movie' && o.item!.type !== 'show') return null;
  return Math.min(count - 1, Math.floor((o.random ?? 0) * count));
}

/** Volume `ms` into a fade from `from` to `to`. */
export function fadeVolume(from: number, to: number, ms: number): number {
  const t = Math.max(0, Math.min(1, ms / THEME_FADE_MS));
  return from + (to - from) * t;
}
