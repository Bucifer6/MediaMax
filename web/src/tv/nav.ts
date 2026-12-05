/**
 * Spatial-navigation geometry for TV mode (pure: rectangles in, index out; unit-tested in web/test/spatialNav.test.ts).
 */

export type Dir = 'up' | 'down' | 'left' | 'right';
export interface Rect { left: number; top: number; right: number; bottom: number; width: number; height: number }

/** Leading edges this close count as the same row/column in the fallback. */
const SAME_LINE = 8;

/**
 * A pick: the index (or -1) and how it was found. `score` is the cone score (Infinity for a fallback or a dead end);
 * `edge` is the fallback's distance to the nearest line ahead; `far` marks a cone pick more than a screen ahead, made
 * because nothing nearer was reachable.
 */
export interface Pick { i: number; score: number; fallback: boolean; far: boolean; edge: number }

/** The screen, in the same coordinates as the rects. */
export interface View { left: number; right: number; top: number; bottom: number }

export interface PickOptions {
  /** Per rect: in the same page region as `from` (e.g. both in <main>); limits the Up/Down fallback. */
  sameRegion?: boolean[] | ((i: number) => boolean);
  /** Filters candidates lazily: the result is the same as filtering `rects` first, but it is only asked about a rect
   *  that would otherwise change the pick (TV mode checks visibility this way, a few elements per press). */
  accept?: (i: number) => boolean;
  /** The screen: Left/Right only leave the row for a candidate whose centre is on it horizontally, and Up/Down prefer
   *  candidates within one screen height (see pickInDirection). */
  view?: View;
}

/**
 * Index of the rect to focus when moving `dir` from `from`, or -1.
 * 1. Prefer candidates that overlap on the cross axis (same row/column), else those within a ~30° cone; the lowest
 *    score (distance ahead, plus 2.5× the distance sideways for a candidate outside the row/column) wins.
 *    With `view`, Left/Right only leave the row (no overlap) for a candidate whose centre is on screen horizontally:
 *    a card scrolled out of sight in another row's scroller is not a target (it used to be: Right from the end of a
 *    short row went to a hidden card in the row below). Moves within the row reach hidden cards as before.
 *    With `view`, Up/Down only consider cone candidates within one screen height ahead (centre to centre) at this step.
 * 2. Up/Down only: if that cone is empty (e.g. a short row of cards far to the left of a button at the right edge), fall
 *    back to the nearest candidate in that half-plane: the nearest line (leading edges within SAME_LINE of the closest
 *    one), then the one nearest horizontally. Left/Right keep the dead end (a fallback there would jump from a row's
 *    last card to the top bar). With `sameRegion`, the fallback only picks from that region, so Down from a page header
 *    button reaches the page's cards rather than the sidebar, and Down from the last row stays put instead of jumping
 *    to the sidebar's bottom link.
 * 3. Up/Down with `view`, when both are empty: the cone candidates further than a screen ahead. Before, the cone reached
 *    them first, and as it widens with distance, Down from the bottom of the library's A–Z bar went to a list row more
 *    than a screen below instead of the one next to it.
 */
export function pickInDirection(from: Rect, dir: Dir, rects: Rect[], opts: PickOptions = {}): number {
  return pickScored(from, dir, rects, opts).i;
}

/** pickInDirection with how the pick was found, for settled(). */
export function pickScored(from: Rect, dir: Dir, rects: Rect[], { sameRegion, accept, view }: PickOptions = {}): Pick {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  const horiz = dir === 'left' || dir === 'right';
  const near = !horiz && view ? view.bottom - view.top : Infinity;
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
  // The cone pass (near and far) and the fallback pass are independent; each only matters when the ones before are empty.
  let pick = -1;
  let score = Infinity;
  let farPick = -1;
  let farScore = Infinity;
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
    // Leaving the row sideways: only for something on screen.
    if (horiz && view && overlap <= 0 && (cx + dx < view.left || cx + dx > view.right)) continue;
    const s = primary + (overlap > 0 ? 0 : cross * 2.5);
    if (primary > near) {
      if (s < farScore && ok(i)) {
        farScore = s;
        farPick = i;
      }
    } else if (s < score && ok(i)) {
      score = s;
      pick = i;
    }
  }
  const none = { i: -1, score: Infinity, fallback: false, far: false, edge: Infinity };
  if (pick >= 0 || horiz) return { ...none, i: pick, score };
  const fb = fallback(from, dir, rects, inHalfPlane, sameRegion, ok);
  if (fb.i >= 0) return { ...none, ...fb, fallback: true };
  return farPick >= 0 ? { ...none, i: farPick, score: farScore, far: true } : none;
}

/**
 * The Up/Down fallback: among the candidates in the half-plane (and region), the nearest line ahead, i.e. those whose
 * near edge is within SAME_LINE of the closest one, so a row of cards counts as one line; then the one nearest
 * horizontally (the first in order on a tie). Only the candidates that could be the answer are passed to `ok`.
 */
function fallback(
  from: Rect, dir: Dir, rects: Rect[], inHalfPlane: (r: Rect) => boolean,
  sameRegion: PickOptions['sameRegion'], ok: (i: number) => boolean,
): { i: number; edge: number } {
  const region = typeof sameRegion === 'function' ? sameRegion : sameRegion ? (i: number) => sameRegion[i] : () => true;
  const cx = from.left + from.width / 2;
  const ahead: { i: number; edge: number; cross: number }[] = [];
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (!inHalfPlane(r)) continue;
    // Distance from our edge to the candidate's near edge.
    ahead.push({ i, edge: dir === 'down' ? r.top - from.bottom : from.top - r.bottom, cross: Math.abs(r.left + r.width / 2 - cx) });
  }
  ahead.sort((a, b) => a.edge - b.edge || a.i - b.i);
  const usable = (c: { i: number }) => region(c.i) && ok(c.i);
  const first = ahead.find(usable);
  if (!first) return { i: -1, edge: Infinity };
  const line = ahead.filter((c) => c.edge <= first.edge + SAME_LINE).sort((a, b) => a.cross - b.cross || a.i - b.i);
  return { i: line.find(usable)!.i, edge: first.edge };
}

/** Slightly under the least score a candidate outside the cross-axis overlap can have per pixel of cross distance
 *  (it must be in the cone, cross ≤ 0.6 × primary, so primary + 2.5 × cross ≥ (1/0.6 + 2.5) × cross ≈ 4.17 × cross). */
const MIN_SCORE_PER_CROSS = 4;

/**
 * Whether a pick made among only some of the candidates is the one pickInDirection would make among all of them,
 * given that every candidate left out lies entirely above `above` (rect.bottom ≤ above) or entirely below `below`
 * (rect.top ≥ below). `view` must be the pick's. TV mode searches a band of the page around the focused element
 * (spatial.ts) and only falls back to the whole page when this can't be shown:
 * - nothing left out may overlap `from` vertically, so none of it shares its row and none of it lies on the far side
 *   of the half-plane test for Up/Down;
 * - Up/Down: nothing left out ahead, or a left-out candidate ahead is at least `ahead` (its distance) away, so a cone
 *   pick with a smaller score stands. With `view`, the steps of pickInDirection are settled one by one: a left-out
 *   candidate more than a screen ahead can't be in the first step's cone, and one beyond the fallback's line can't
 *   change the fallback. A pick from the third step (or a dead end) needs nothing left out ahead;
 * - Left/Right: a left-out candidate is at least its vertical distance off the row, which costs it ≥ 4× that distance
 *   in score (see MIN_SCORE_PER_CROSS). With `view` it also has to be on screen, so it is at most the distance to the
 *   screen edge away sideways, and the cone keeps it within 0.6× that of the row: anything further off the row can't
 *   be a target at all, which settles dead ends too (sideRoom()).
 */
export function settled(from: Rect, dir: Dir, pick: Pick, above: number, below: number, view?: View): boolean {
  if (above === -Infinity && below === Infinity) return true;
  if (!(above < from.top - 4) || !(below > from.bottom + 4)) return false;
  const cy = from.top + from.height / 2;
  if (dir === 'down' || dir === 'up') {
    if (dir === 'down' ? below === Infinity : above === -Infinity) return true;
    // A left-out candidate ahead: its centre is at least `ahead` from ours, its near edge at least `gap` from our edge.
    const ahead = dir === 'down' ? below - cy : cy - above;
    const gap = dir === 'down' ? below - from.bottom : from.top - above;
    const beyondScreen = !!view && ahead > view.bottom - view.top;
    if (pick.i >= 0 && !pick.fallback && !pick.far) return pick.score < ahead || beyondScreen;
    return pick.fallback && beyondScreen && gap > pick.edge + SAME_LINE;
  }
  const cone = pick.i >= 0 && !pick.fallback;
  const off = Math.min(cy - above, below - cy);
  if (view && off > sideRoom(from, dir, view)) return true;
  return cone && pick.score < off * MIN_SCORE_PER_CROSS;
}

/**
 * Left/Right with `view`: how far off the row (centre to centre, vertically) a candidate that leaves the row can be.
 * It must be on screen, so at most the distance from `from`'s centre to the screen edge ahead away, and within the
 * cone (cross ≤ 0.6 × primary). A band reaching this far past the row settles any Left/Right press.
 */
export function sideRoom(from: Rect, dir: Dir, view: View): number {
  const cx = from.left + from.width / 2;
  return Math.max(0, dir === 'right' ? view.right - cx : cx - view.left) * 0.6;
}

/** An arrow press that waited longer than this in the browser's queue (the page was busy) is stale. */
export const STALE_KEY_MS = 350;

/** Did this key press wait in the queue (the page was busy)? `eventTs` is KeyboardEvent.timeStamp: high-resolution
 *  (performance.now() clock) on current browsers, epoch milliseconds on old TV browsers. */
export function isStaleKey(eventTs: number, perfNow: number, epochNow: number): boolean {
  if (!Number.isFinite(eventTs) || eventTs <= 0) return false;
  const age = eventTs > 1e12 ? epochNow - eventTs : perfNow - eventTs;
  return age > STALE_KEY_MS;
}

/**
 * Arrow presses made while the page was stalled: when the main thread is busy (a page of posters loading, a big image
 * decoding) the TV keeps queueing the remote's presses and the browser then delivers them all at once, so focus jumps
 * several titles past where the viewer was looking. The gate lets the first queued press of such a burst through (the
 * viewer did press) and drops the rest; a press handled on time ends the burst.
 */
export function createKeyGate() {
  let inBurst = false;
  return (eventTs: number, perfNow: number, epochNow: number): boolean => {
    if (!isStaleKey(eventTs, perfNow, epochNow)) {
      inBurst = false;
      return true;
    }
    if (inBurst) return false;
    inBurst = true;
    return true;
  };
}

