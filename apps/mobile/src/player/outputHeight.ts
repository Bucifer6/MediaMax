/** Standard picture heights; a screen's own height is rounded up to one of these. */
const HEIGHTS = [720, 1080, 1440, 2160];

/**
 * DeviceProfile.maxOutputHeight for this screen: its short side in pixels rounded up to a standard height (720 at
 * least), so the server doesn't transcode a 4K film to 4K for a phone that shows 1179 rows of it. null (no limit) when
 * unknown, taller than 2160 (there are no taller renditions anyway), or while the picture goes to another screen
 * (AirPlay), which may well be a 4K TV.
 *
 * Also null on a foldable (`foldable`: the device reports a hinge): the screen in use when playback starts may be the
 * small outer one, and a film started folded would stay capped after unfolding onto the large inner display.
 */
export function maxOutputHeightFor(s: { displayHeight: number | null | undefined; screenShortPx: number; isTV: boolean; external: boolean; foldable?: boolean }): number | null {
  if (s.external || s.foldable) return null;
  // The native height is the panel's in its natural orientation: a phone's long side on Android (its short side on
  // iOS), so phones also take the screen's short side. A TV box draws its interface at 1080p on a 4K panel: native only.
  const sizes = (s.isTV ? [s.displayHeight] : [s.displayHeight, s.screenShortPx]).filter((x): x is number => typeof x === 'number' && x > 0);
  if (!sizes.length) return null;
  const px = Math.min(...sizes);
  return HEIGHTS.find((h) => h >= px) ?? null;
}
