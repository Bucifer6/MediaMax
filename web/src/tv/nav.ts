/**
 * Spatial-navigation geometry for TV mode (pure: rectangles in, index out; unit-tested in web/test/spatialNav.test.ts).
 */

export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/** Leading edges this close count as the same row/column in the fallback. */
const SAME_LINE = 8;

/**
 * Index of the rect to focus when moving `dir` from `from`, or -1.
 * 1. Prefer candidates that overlap on the cross axis (same row/column), else those within a ~30° cone.
 * 2. Up/Down only: if the cone is empty (e.g. a short row of cards far to the left of a button at the right edge), fall
 *    back to the nearest candidate in that half-plane: the closest row first, then the one nearest horizontally.
 *    Left/Right keep the dead end (a fallback there would jump from a row's last card to the top bar).
 *    With `sameRegion` (one flag per rect: in the same page region as `from`, e.g. both in <main>), the fallback only
 *    picks from that region, so Down from a page header button reaches the page's cards rather than the sidebar, and
 *    Down from the last row stays put instead of jumping to the sidebar's bottom link.
 */
export function pickInDirection(from: Rect, dir: Dir, rects: Rect[], sameRegion?: boolean[]): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  let pick = -1;
  let score = Infinity;
  const fb = { i: -1, edge: Infinity, cross: Infinity };
  rects.forEach((r, i) => {
    // Must lie in the requested half-plane (with a little tolerance for overlapping edges).
    if (dir === 'right' && r.left < from.right - 4) return;
    if (dir === 'left' && r.right > from.left + 4) return;
    if (dir === 'down' && r.top < from.bottom - 4) return;
    if (dir === 'up' && r.bottom > from.top + 4) return;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const primary = horiz ? Math.abs(dx) : Math.abs(dy);
    // Overlap on the cross axis keeps rows/columns together.
    const overlap = horiz
      ? Math.max(0, Math.min(from.bottom, r.bottom) - Math.max(from.top, r.top))
      : Math.max(0, Math.min(from.right, r.right) - Math.max(from.left, r.left));
    const cross = horiz ? Math.abs(dy) : Math.abs(dx);
    // Fallback: distance from our edge to the candidate's near edge, so a row of cards counts as one line.
    const edge = dir === 'down' ? r.top - from.bottom : dir === 'up' ? from.top - r.bottom : dir === 'right' ? r.left - from.right : from.left - r.right;
    if (!sameRegion || sameRegion[i]) {
      if (edge < fb.edge - SAME_LINE) Object.assign(fb, { i, edge, cross });
      else if (Math.abs(edge - fb.edge) <= SAME_LINE && cross < fb.cross) Object.assign(fb, { i, edge: Math.min(edge, fb.edge), cross });
    }
    // Without overlap, stay within a ~30° cone so focus never jumps to the far corner of the screen.
    if (overlap <= 0 && cross > primary * 0.6) return;
    const s = primary + (overlap > 0 ? 0 : cross * 2.5);
    if (s < score) {
      score = s;
      pick = i;
    }
  });
  return pick >= 0 || horiz ? pick : fb.i;
}
