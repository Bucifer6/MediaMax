import { IOS_INNER_DISPLAY_MIN, type HingeStatus } from './playerLayout';

/** Standard picture heights; a screen's own height is rounded up to one of these. */
const HEIGHTS = [720, 1080, 1440, 2160];

/**
 * DeviceProfile.maxOutputHeight for this screen: its short side in pixels rounded up to a standard height (720 at
 * least), so the server doesn't transcode a 4K film to 4K for a phone that shows 1179 rows of it. null (no limit) when
 * unknown, taller than 2160 (there are no taller renditions anyway), or while the picture goes to another screen
 * (AirPlay), which may well be a 4K TV.
 *
 * Also null on a foldable's small outer display (`outerDisplay`, onOuterDisplay): a film started folded would stay
 * capped after unfolding onto the large inner display. On the folding display itself the screen counts as on any
 * phone (a Flip's is 1080 px wide).
 */
export function maxOutputHeightFor(s: { displayHeight: number | null | undefined; screenShortPx: number; isTV: boolean; external: boolean; outerDisplay?: boolean }): number | null {
  if (s.external || s.outerDisplay) return null;
  // The native height is the panel's in its natural orientation: a phone's long side on Android (its short side on
  // iOS), so phones also take the screen's short side. A TV box draws its interface at 1080p on a 4K panel: native only.
  const sizes = (s.isTV ? [s.displayHeight] : [s.displayHeight, s.screenShortPx]).filter((x): x is number => typeof x === 'number' && x > 0);
  if (!sizes.length) return null;
  const px = Math.min(...sizes);
  return HEIGHTS.find((h) => h >= px) ?? null;
}

/**
 * Whether the app is on a foldable's outer display (`hinge`: expo-hinge's status, null without a hinge;
 * `screenShort`: the screen's short side in pt). Android reports the hinge's state only while the window spans the
 * fold, and `unknown` off it; the iPhone Duo reports it on both displays, and its outer one is phone-sized.
 */
export function onOuterDisplay({ os, hinge, screenShort }: { os: string; hinge: HingeStatus | null | undefined; screenShort: number }): boolean {
  if (!hinge) return false;
  return os === 'ios' ? screenShort < IOS_INNER_DISPLAY_MIN : hinge === 'unknown';
}
