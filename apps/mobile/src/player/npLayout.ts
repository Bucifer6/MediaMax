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

export function phoneArtSize(o: { width: number; height: number; areaH: number; controlsH: number; gap: number; panel: string }): number {
  // Preferred size, as before: square, at most 420, a share of the screen height that leaves room for the panel.
  const preferred = Math.min(o.width - 64, o.height * (o.panel === 'queue' ? 0.42 : 0.22), 420);
  if (!o.areaH || !o.controlsH) return Math.max(0, Math.floor(preferred));
  // The queue may shrink to nothing; other panels (lyrics, chapters…) keep a usable strip.
  const minPanel = o.panel === 'queue' ? 0 : 160;
  const fit = o.areaH - o.controlsH - o.gap * 2 - minPanel;
  const size = Math.min(preferred, fit);
  return size < NP_MIN_ART ? 0 : Math.floor(size);
}
