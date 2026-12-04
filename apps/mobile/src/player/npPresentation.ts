/**
 * How the root stack presents Now Playing (app/_layout.tsx). Decided from stable device traits, never the current
 * window: react-native-screens cannot switch a mounted screen between a sheet and a full-screen modal, so a
 * presentation that followed the window flipped (and broke) Now Playing on fold / unfold, rotation or Split View.
 *
 * - 'modal' (iOS page sheet, swipe down to close) only on devices whose screens are all compact (phones). On
 *   regular-width windows a page sheet is a small centred card, which Now Playing must never become.
 * - 'fullScreenModal' (Now Playing has its own close button) on TVs, iPads, foldables (a hinge, or any screen ≥ 600
 *   wide in its short dimension) — anything that can ever give the app a regular-width window.
 *
 * The in-screen layout still follows the measured window (src/player/npLayout.ts).
 */
export type NowPlayingPresentation = 'modal' | 'fullScreenModal';

/** Shortest side (pt / dp) at which a screen can host regular-width (≥ 600) windows in either orientation. */
export const REGULAR_CAPABLE_MIN_SIDE = 600;

export function nowPlayingPresentation({ isTV, isPad, hasHinge, screen }: { isTV: boolean; isPad: boolean; hasHinge: boolean; screen: { width: number; height: number } }): NowPlayingPresentation {
  if (isTV || isPad || hasHinge) return 'fullScreenModal';
  return Math.min(screen.width, screen.height) >= REGULAR_CAPABLE_MIN_SIDE ? 'fullScreenModal' : 'modal';
}

/**
 * Re-evaluating later (a device first seen folded, whose hinge or inner screen shows up on unfolding): the
 * presentation only ever upgrades to 'fullScreenModal', and only while Now Playing is not in the stack.
 */
export function nextNowPlayingPresentation(current: NowPlayingPresentation, candidate: NowPlayingPresentation, nowPlayingMounted: boolean): NowPlayingPresentation {
  if (nowPlayingMounted || current === 'fullScreenModal') return current;
  return candidate;
}
