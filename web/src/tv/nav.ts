/**
 * Spatial-navigation geometry for TV mode (pure: rectangles in, index out; unit-tested in web/test/spatialNav.test.ts).
 */

export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/** Leading edges this close count as the same row/column in the fallback. */
const SAME_LINE = 8;

/** A pick: the index (or -1), its score (cone picks only) and whether it came from the Up/Down fallback. */
export interface Pick { i: number; score: number; fallback: boolean }

/**
 * Index of the rect to focus when moving `dir` from `from`, or -1.
 * 1. Prefer candidates that overlap on the cross axis (same row/column), else those within a ~30° cone.
 * 2. Up/Down only: if the cone is empty (e.g. a short row of cards far to the left of a button at the right edge), fall
 *    back to the nearest candidate in that half-plane: the closest row first, then the one nearest horizontally.
 *    Left/Right keep the dead end (a fallback there would jump from a row's last card to the top bar).
 *    With `sameRegion` (per rect: in the same page region as `from`, e.g. both in <main>), the fallback only
 *    picks from that region, so Down from a page header button reaches the page's cards rather than the sidebar, and
 *    Down from the last row stays put instead of jumping to the sidebar's bottom link.
 * `accept` (optional) filters candidates lazily: the result is the same as filtering `rects` first, but it is only
 * asked about a rect that would otherwise change the pick (TV mode checks visibility this way, a few elements per
 * press instead of every one).
 */
export function pickInDirection(from: Rect, dir: Dir, rects: Rect[], sameRegion?: boolean[] | ((i: number) => boolean), accept?: (i: number) => boolean): number {
  return pickScored(from, dir, rects, sameRegion, accept).i;
}

/** pickInDirection with the winning score, for settled(). */
export function pickScored(from: Rect, dir: Dir, rects: Rect[], sameRegion?: boolean[] | ((i: number) => boolean), accept?: (i: number) => boolean): Pick {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  const seen = new Map<number, boolean>();
  const ok = accept ? (i: number) => {
    let v = seen.get(i);
    if (v === undefined) seen.set(i, (v = accept(i)));
    return v;
  } : () => true;
  const inHalfPlane = (r: Rect) =>
    // Must lie in the requested half-plane (with a little tolerance for overlapping edges).
    !(dir === 'right' && r.left < from.right - 4) && !(dir === 'left' && r.right > from.left + 4)
    && !(dir === 'down' && r.top < from.bottom - 4) && !(dir === 'up' && r.bottom > from.top + 4);
  // The cone pass and the fallback pass are independent; the fallback only matters when the cone is empty.
  let pick = -1;
  let score = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!inHalfPlane(r)) continue;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const primary = horiz ? Math.abs(dx) : Math.abs(dy);
    // Overlap on the cross axis keeps rows/columns together.
    const overlap = horiz
      ? Math.max(0, Math.min(from.bottom, r.bottom) - Math.max(from.top, r.top))
      : Math.max(0, Math.min(from.right, r.right) - Math.max(from.left, r.left));
    const cross = horiz ? Math.abs(dy) : Math.abs(dx);
    // Without overlap, stay within a ~30° cone so focus never jumps to the far corner of the screen.
    if (overlap <= 0 && cross > primary * 0.6) continue;
    const s = primary + (overlap > 0 ? 0 : cross * 2.5);
    if (s < score && ok(i)) {
      score = s;
      pick = i;
    }
  }
  if (pick >= 0 || horiz) return { i: pick, score, fallback: false };
  const region = typeof sameRegion === 'function' ? sameRegion : sameRegion ? (i: number) => sameRegion[i] : () => true;
  const fb = { i: -1, edge: Infinity, cross: Infinity };
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!inHalfPlane(r)) continue;
    const cross = Math.abs(r.left + r.width / 2 - cx);
    // Fallback: distance from our edge to the candidate's near edge, so a row of cards counts as one line.
    const edge = dir === 'down' ? r.top - from.bottom : from.top - r.bottom;
    if (edge < fb.edge - SAME_LINE) {
      if (region(i) && ok(i)) Object.assign(fb, { i, edge, cross });
    } else if (Math.abs(edge - fb.edge) <= SAME_LINE && cross < fb.cross) {
      if (region(i) && ok(i)) Object.assign(fb, { i, edge: Math.min(edge, fb.edge), cross });
    }
  }
  return { i: fb.i, score: Infinity, fallback: true };
}

/** Slightly under the least score a candidate outside the cross-axis overlap can have per pixel of cross distance
 *  (it must be in the cone, cross ≤ 0.6 × primary, so primary + 2.5 × cross ≥ (1/0.6 + 2.5) × cross ≈ 4.17 × cross). */
const MIN_SCORE_PER_CROSS = 4;

/**
 * Whether a pick made among only some of the candidates is the one pickInDirection would make among all of them,
 * given that every candidate left out lies entirely above `above` (rect.bottom ≤ above) or entirely below `below`
 * (rect.top ≥ below). TV mode searches a band of the page around the focused element (spatial.ts) and only falls
 * back to the whole page when this can't be shown:
 * - nothing left out may overlap `from` vertically, so none of it shares its row and none of it lies on the far side
 *   of the half-plane test for Up/Down;
 * - Up/Down: a left-out candidate ahead is at least its distance away, so a cone pick with a smaller score stands; an
 *   empty cone (fallback or dead end) only stands when nothing was left out ahead;
 * - Left/Right: a left-out candidate is at least its vertical distance off the row, which costs it ≥ 4× that distance
 *   in score (see MIN_SCORE_PER_CROSS); a dead end only stands when nothing was left out at all.
 */
export function settled(from: Rect, dir: Dir, pick: Pick, above: number, below: number): boolean {
  if (above === -Infinity && below === Infinity) return true;
  if (!(above < from.top - 4) || !(below > from.bottom + 4)) return false;
  const cy = from.top + from.height / 2;
  const cone = pick.i >= 0 && !pick.fallback;
  if (dir === 'down') return cone ? pick.score < below - cy : below === Infinity;
  if (dir === 'up') return cone ? pick.score < cy - above : above === -Infinity;
  return cone && pick.score < Math.min(cy - above, below - cy) * MIN_SCORE_PER_CROSS;
}
