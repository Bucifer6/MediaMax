/**
 * The A–Z rail beside a library's grid (app/library/[id].tsx): whether it fits, and how tall its rows are. No React
 * Native imports, so the plain-Node tests (tests/letter-rail.test.mjs) can load it.
 */
import { LETTERS } from './library';

/** • (every letter) and the letters. */
export const RAIL_ROWS = LETTERS.length + 1;

/**
 * Whether the whole rail fits above the bottom bar, with `row` (pt) per entry and `gap` to spare. `free`: the height of
 * the area beside the grid that the bar left uncovered when the area was laid out (0 before then). Decided then and not
 * when the mini player comes or goes: that took the rail away and back, resizing every card (and on 360 pt phones
 * changing the number of columns), so the list jumped.
 */
export function railFits(free: number, row: number, gap: number): boolean {
  return free > 0 && RAIL_ROWS * row <= free - gap;
}

/**
 * The height of each rail entry: `row`, or less while the bar covers more of the area (`areaH`) than when the rail was
 * decided (`bottomSpace`: the space kept for it now), so every letter stays above the mini player.
 */
export function railRowHeight(row: number, areaH: number, bottomSpace: number): number {
  return Math.max(0, Math.min(row, (areaH - bottomSpace) / RAIL_ROWS));
}
