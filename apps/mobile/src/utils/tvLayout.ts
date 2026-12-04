/**
 * Fixed-size TV layouts budgeted from the type scale.
 *
 * Programme guide (app/live/guide.tsx): the rows are a fixed height (FlatList getItemLayout) and the focused
 * programme's preview above the grid has a fixed height too, so both are budgeted from the type scale: with the
 * 10-foot type minimums the old fixed values clipped the channel name (Android TV) and the preview (both platforms).
 */
import { lineHeightOf, type TypeScale } from '../theme/tokens';

/** Gap between guide rows / cells. */
export const GUIDE_CELL_PAD = 2;

/**
 * Row height: the channel cell holds the number (caption) over a two-line name (small); a programme cell holds its
 * title (small) over the times (caption). At least the design value (78 on the 1280 canvas).
 */
export function tvGuideRowHeight(type: TypeScale, s: (n: number) => number): number {
  const channel = lineHeightOf(type.caption, 'caption') + 2 * lineHeightOf(type.small, 'small');
  const programme = lineHeightOf(type.small, 'small') + lineHeightOf(type.caption, 'caption');
  return Math.max(s(78), Math.max(channel, programme) + GUIDE_CELL_PAD + s(4));
}

/** Preview of the focused programme: channel / time (caption), title (heading), two lines of description (body). */
export function tvGuidePreviewHeight(type: TypeScale, s: (n: number) => number, bottomPad: number): number {
  const content = lineHeightOf(type.caption, 'caption') + lineHeightOf(type.heading, 'heading') + 2 * lineHeightOf(type.body, 'body');
  return Math.max(s(110), content + bottomPad);
}

/**
 * TV home spotlight (components/Hero.tsx TVSpotlightInfo): how many overview lines fit under the title or logo (up to
 * s(120) tall), the meta line and the progress bar in a spotlight `height` tall. 1–3 lines.
 */
export function tvSpotlightOverviewLines(type: TypeScale, s: (n: number) => number, height: number, gap: number, padBottom: number): number {
  const fixed = s(120) + lineHeightOf(type.small, 'small') + s(5) + s(4) + 3 * gap + padBottom;
  const fit = Math.floor((height - fixed) / lineHeightOf(type.body, 'body'));
  return Math.max(1, Math.min(3, fit));
}
