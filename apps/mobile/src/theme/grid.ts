/**
 * Card grids (a library, My List, Discover results, playlists and collections, new releases): how many columns, from
 * the width the grid actually has rather than the window's size class. The iPhone Duo's outer display (466 pt), its
 * inner one (669 pt upright, 951 pt on its side), a Split View pane and a tablet each get a count to suit, and the
 * cards stay near the theme's card size whatever the count.
 */

export interface GridOptions {
  /** TV keeps its rule: as many columns as fit at the full card width (its grids are laid out for a remote). */
  tv?: boolean;
  /** The narrowest a card may get, for cards that need the room (a button under each one). */
  minCard?: number;
}

/**
 * Columns for cards meant to be `card` wide across `width` (the room inside the gutters, `gap` between cards): the
 * count whose cards come out nearest that width (the Duo's 669 pt inner display gets four posters of 144 pt rather
 * than three of 196), but never so many that a card is narrower than `minCard`, and never fewer than two.
 */
export function gridColumns(width: number, card: number, gap: number, { tv = false, minCard = 0 }: GridOptions = {}): number {
  if (!(width > 0) || !(card > 0)) return 2;
  const fit = (w: number) => (width + gap) / (w + gap);
  if (tv) return Math.max(2, Math.floor(fit(card)));
  const most = minCard > 0 ? Math.floor(fit(minCard)) : Infinity;
  return Math.max(2, Math.min(Math.round(fit(card)), most));
}

/** The width of each of `cols` cards across `width`, `gap` apart. */
export function gridCardWidth(width: number, cols: number, gap: number): number {
  return Math.floor((width - gap * (cols - 1)) / cols);
}

/** Both at once: the column count (see gridColumns) and the width each card gets. */
export function cardGrid(width: number, card: number, gap: number, opts?: GridOptions): { cols: number; cardWidth: number } {
  const cols = gridColumns(width, card, gap, opts);
  return { cols, cardWidth: gridCardWidth(width, cols, gap) };
}
