/**
 * How much of the bottom of a stack screen the app's bar covers (the tab bar and the now-playing bar above it; beside
 * the rail, only the now-playing bar). NavBar measures it whenever the bar shows; screens read it through
 * useStackBottomSpace() (components/StackSpace.ts) so their last row or button is not stuck under the bar.
 *
 * A full-screen player, a viewer or a sign-in gate on top hides the bar but leaves the measurement alone: the screens
 * still under them keep their bottom space, so they come back scrolled where they were (shrinking their content
 * clamped the scroll offset, and the last rows came back under the bar). Screens that never have the bar ask for
 * nothing (bottomCoverFor).
 */
import type { BottomChrome } from './chrome';

type Listener = () => void;
let covered = 0;
/** Whether NavBar draws anything at the bottom for the screen on top (not under players, viewers and gates). */
let shown = true;
const listeners = new Set<Listener>();

function notify() {
  for (const l of listeners) l();
}

export function setMiniPlayerCover(px: number) {
  const next = Math.max(0, Math.round(px));
  if (next === covered) return;
  covered = next;
  notify();
}

export function setBottomBarShown(next: boolean) {
  if (next === shown) return;
  shown = next;
  notify();
}

export const getMiniPlayerCover = () => covered;

export function subscribeMiniPlayerCover(l: Listener): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * What the bar covers for a root-stack screen asking for `chrome` (src/utils/chrome.ts routeChrome): nothing for the
 * screens that never have it, the last measurement for the others, whether the bar is on screen or they are covered.
 * Outside a screen (a toast drawn over the whole app): what it covers right now.
 */
export function bottomCoverFor(chrome: BottomChrome | undefined): number {
  if (chrome === undefined) return shown ? covered : 0;
  return chrome === 'none' ? 0 : covered;
}

/** Bottom padding for a scroll view: its own `base`, or enough to scroll the last content clear of the mini player. */
export function stackBottomSpace(base: number, cover: number, gap = 16): number {
  return cover > 0 ? Math.max(base, cover + gap) : base;
}

/**
 * The same for tab screens: how much of the bottom the tab bar (and the mini player above it) covers, measured by
 * NavBar. On the side navigation rail only the mini player covers the bottom, so it is 0 while nothing plays.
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
