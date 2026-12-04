/**
 * How much of the bottom of a stack screen the floating mini player covers (0 when it is hidden). The floating
 * player in app/_layout.tsx reports it; screens read it through useStackBottomSpace() (components/StackSpace.ts) so
 * their last row or button is not stuck under the bar while music plays.
 */
type Listener = () => void;
let covered = 0;
const listeners = new Set<Listener>();

export function setMiniPlayerCover(px: number) {
  const next = Math.max(0, Math.round(px));
  if (next === covered) return;
  covered = next;
  for (const l of listeners) l();
}

export const getMiniPlayerCover = () => covered;

export function subscribeMiniPlayerCover(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Bottom padding for a scroll view: its own `base`, or enough to scroll the last content clear of the mini player. */
export function stackBottomSpace(base: number, cover: number, gap = 16): number {
  return cover > 0 ? Math.max(base, cover + gap) : base;
}

/**
 * The same for tab screens: how much of the bottom the tab bar (and the mini player above it) covers, measured by
 * TabBar. On the side navigation rail only the mini player covers the bottom, so it is 0 while nothing plays.
 * -1 = not measured yet.
 */
let tabCovered = -1;
const tabListeners = new Set<Listener>();

export function setTabBarCover(px: number) {
  const next = Math.max(0, Math.round(px));
  if (next === tabCovered) return;
  tabCovered = next;
  for (const l of tabListeners) l();
}

export const getTabBarCover = () => tabCovered;

export function subscribeTabBarCover(l: Listener): () => void {
  tabListeners.add(l);
  return () => {
    tabListeners.delete(l);
  };
}

/**
 * Bottom padding for a tab screen's scroll content: the measured cover plus a gap, or (before the bar has been
 * measured) `fallback`, an estimate of the bar alone. Never less than the bottom safe area plus the gap.
 */
export function tabBarBottomSpace(cover: number, fallback: number, minBottom: number, gap = 16): number {
  const c = cover < 0 ? fallback : cover;
  return Math.max(c, minBottom) + gap;
}
