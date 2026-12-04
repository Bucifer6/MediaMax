/**
 * Full-bleed artwork around SafeSides (src/components/Screen.tsx): content stays out of the left / right safe areas,
 * backgrounds (backdrops, heroes, gradients) extend under them. Pure style math, shared by the components and tests.
 */

/** How far a background may extend past its screen's left / right edge (the side safe areas around it). */
export type Bleed = { left: number; right: number };

export const NO_BLEED: Bleed = { left: 0, right: 0 };

/** Widens an in-flow box by the bleed on each side (negative margins), for full-width artwork. */
export function bleedMargins(b: Bleed): { marginLeft: number; marginRight: number } {
  return { marginLeft: -b.left, marginRight: -b.right };
}

/**
 * For a vertical ScrollView whose content has full-bleed artwork: a scroll view clips its content to its own bounds,
 * so it spans the whole window (negative margins) and pads its content back inside the safe areas.
 */
export function bleedScroll(b: Bleed): { style: { marginLeft: number; marginRight: number }; contentContainerStyle: { paddingLeft: number; paddingRight: number } } {
  return { style: bleedMargins(b), contentContainerStyle: { paddingLeft: b.left, paddingRight: b.right } };
}

/** An absolute fill that also covers the bleed (a screen-level background layer). */
export function bleedFill(b: Bleed): { position: 'absolute'; top: number; bottom: number; left: number; right: number } {
  return { position: 'absolute', top: 0, bottom: 0, left: -b.left, right: -b.right };
}

/** Width of a full-bleed box whose content area is `contentWidth` wide. */
export function bleedWidth(contentWidth: number, b: Bleed): number {
  return contentWidth + b.left + b.right;
}

/** Inside the tabs, the navigation rail sits at the left edge: tab screens must not bleed under it. */
export function bleedBesideRail(b: Bleed, rail: boolean): Bleed {
  return rail ? { left: 0, right: b.right } : b;
}
