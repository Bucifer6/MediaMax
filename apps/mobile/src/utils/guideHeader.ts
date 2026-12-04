/**
 * TV guide header: do the Earlier / Now / Later / Favourites chips fit next to the title, or do they need their own
 * scrolling row under it? On phones they don't (the title collapsed to nothing and Favourites ran off-screen,
 * worse in French and Romanian), on tablets they usually do. Widths are estimates for the 13 pt bold chip label.
 */
export interface GuideChip {
  label: string;
  icon?: boolean;
}

/** Average advance of a 13 pt bold character (a little generous, so we wrap to a row rather than overflow). */
const CHAR_W = 7.8;
/** Chip horizontal padding (14 + 14). */
const CHIP_PAD = 28;
/** 15 pt icon plus the 4 pt gap after it. */
const ICON_W = 19;
/** Back button (44) + header padding (2 × 8) + gaps around the title (2 × 8) + room for the title itself (140). */
const RESERVED = 44 + 16 + 16 + 140;

export function estimateChipWidth(c: GuideChip): number {
  return CHIP_PAD + (c.icon ? ICON_W : 0) + Math.ceil(c.label.length * CHAR_W);
}

export function guideChipsFitHeader({ width, chips, gap = 4 }: { width: number; chips: GuideChip[]; gap?: number }): boolean {
  const need = chips.reduce((sum, c) => sum + estimateChipWidth(c), 0) + gap * Math.max(0, chips.length - 1);
  return need <= width - RESERVED;
}
