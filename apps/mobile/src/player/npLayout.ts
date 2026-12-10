/**
 * Phone Now Playing (stacked layout): how big the artwork may be so the title, Your DJ card, scrubber, transport
 * buttons and panel chips always stay on screen. Small phones (or a phone app in a split / compact window) used to
 * push the transport controls below the screen edge, with no way to scroll to them.
 *
 * areaH     height of the stacked area under the header (measured; 0 until the first layout)
 * controlsH height of the controls block (measured; 0 until the first layout)
 * Returns the artwork edge in px, or 0 to hide the artwork when even a thumbnail would not fit.
 */
export const NP_MIN_ART = 96;
/** Height the Up Next panel keeps under the controls on phones (its heading and about two rows). */
export const QUEUE_MIN_PANEL = 150;

export function phoneArtSize(o: { width: number; height: number; areaH: number; controlsH: number; gap: number; panel: string; padTop?: number; padX?: number }): number {
  // Preferred size, as before: square, at most 420, a share of the screen height that leaves room for the panel.
  // padX: the total side padding (32 a side plus the left / right safe areas, e.g. the iPhone Duo's side rail).
  const preferred = Math.min(o.width - (o.padX ?? 64), o.height * (o.panel === 'queue' ? 0.42 : 0.22), 420);
  if (!o.areaH || !o.controlsH) return Math.max(0, Math.floor(preferred));
  // Every panel keeps a usable strip: lyrics, chapters… 160 px, the queue about two rows (it used to shrink to
  // nothing, so with the taller DJ controls Up Next showed only its heading and looked empty). On a screen too small
  // for the artwork and that strip, the queue gives way (the artwork is kept).
  const room = o.areaH - (o.padTop ?? 0) - o.controlsH - o.gap * 2;
  let fit = room - (o.panel === 'queue' ? QUEUE_MIN_PANEL : 160);
  if (o.panel === 'queue' && fit < NP_MIN_ART) fit = room;
  const size = Math.min(preferred, fit);
  return size < NP_MIN_ART ? 0 : Math.floor(size);
}

/**
 * Wide Now Playing (tablets, phones in landscape): artwork above the controls in a left column of width `colW`, the
 * panel on the right. areaH is the column's measured height; the controls must fit under the artwork (the column
 * also scrolls, for when even the controls alone are taller than the screen). 0 hides the artwork.
 */
export function wideArtSize(o: { colW: number; height: number; areaH: number; controlsH: number; gap: number }): number {
  const preferred = Math.min(o.colW, 420);
  if (!o.areaH || !o.controlsH) return Math.max(0, Math.floor(Math.min(preferred, o.height * 0.42)));
  const size = Math.min(preferred, o.areaH - o.controlsH - o.gap);
  return size < NP_MIN_ART ? 0 : Math.floor(size);
}

/** Width of the wide layout's left column (artwork + controls). */
export const wideColumnWidth = (width: number, gutter: number, gap: number) => Math.round(Math.min(420, Math.max(300, (width - gutter * 2 - gap) * 0.45)));

/**
 * Which Now Playing layout fits a container of this size (measured: the screen may be a sheet, a Split View pane or
 * a resized window, not the whole display):
 * - 'short'   height < 480 and wider than tall (phones in landscape, the iPhone Duo's outer display in landscape):
 *             artwork (or the open panel) on the left, controls on the right.
 * - 'wide'    width ≥ 600: artwork + controls column on the left, the panel on the right (tablets, unfolded foldables).
 * - 'stacked' everything else: artwork, controls, then the panel.
 */
export type NpMode = 'stacked' | 'wide' | 'short';

export function npMode(width: number, height: number): NpMode {
  if (height < 480 && width > height) return 'short';
  if (width >= 600) return 'wide';
  return 'stacked';
}

/**
 * Whether a panel chip shows as active. In the short layout a panel is only on screen while it is open (in place of
 * the artwork); the remembered `panel` (e.g. lyrics chosen before rotating into it) must not light its chip then.
 */
export function panelChipActive(chip: string, panel: string, mode: NpMode, panelOpen: boolean): boolean {
  return chip === panel && (mode !== 'short' || panelOpen);
}

/**
 * Short layout: width of the left column (artwork or the open panel) and the artwork edge, for a row `rowW` wide and
 * `rowH` high (inside the padding). The artwork fills the column height up to the column width; 0 hides it.
 */
export function shortLayout(rowW: number, rowH: number, gap: number): { colW: number; art: number } {
  const colW = Math.round(Math.min(420, Math.max(160, (rowW - gap) * 0.42)));
  const art = Math.floor(Math.min(colW, rowH));
  return { colW, art: art < NP_MIN_ART ? 0 : art };
}
