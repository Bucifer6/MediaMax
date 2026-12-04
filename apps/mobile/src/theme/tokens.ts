/**
 * Type scale, TV safe area and touch-target tokens (colour/type side of the theme; size-class logic lives in
 * ThemeProvider). Pure so the plain-Node tests can check the numbers.
 *
 * TV numbers:
 *  - Android TV / Fire TV: 960×540 dp canvas, 5 % overscan → 48 dp left/right and 27 dp top/bottom; Fire TV keeps
 *    focusable items and text inside the inner 90 %. Material's TV type scale bottoms out around 12 sp labels and
 *    14 sp body, so captions are kept at 14 dp and body at 16 dp or more.
 *  - tvOS (1920×1080 pt): about 60 pt from the top/bottom and 80 pt from the sides; Caption 2 is 23 pt, Body 29 pt.
 * TV design values are authored for a 1280-wide canvas and scaled by `s` (0.75 on Android TV, 1.5 on tvOS).
 */

export type TvPlatform = 'android' | 'ios' | 'other';

export interface TypeScale {
  hero: number;
  title: number;
  heading: number;
  body: number;
  small: number;
  caption: number;
}

export interface TvSafeArea {
  /** Minimum distance of content from the left/right screen edge. */
  side: number;
  /** Minimum distance of content from the top edge (top bar, screen titles). */
  top: number;
  /** Minimum distance of content from the bottom edge. */
  bottom: number;
}

/** Line height T gives a variant at `size` (titles set tighter). Fixed-height layouts budget with this. */
export function lineHeightOf(size: number, variant: keyof TypeScale): number {
  return Math.round(size * (variant === 'hero' || variant === 'title' ? 1.15 : 1.4));
}

/** Phones and tablets: iOS Body is 17 pt and M3 bodyLarge 16 sp; 15/11 read small, so body 16 and caption 12. */
export const PHONE_TYPE: TypeScale = { hero: 30, title: 24, heading: 18, body: 16, small: 13, caption: 12 };

/** Smallest readable TV sizes per platform (dp on Android TV, pt on tvOS). */
const TV_MIN: Record<TvPlatform, { caption: number; small: number; body: number }> = {
  android: { caption: 14, small: 15, body: 16 },
  ios: { caption: 23, small: 25, body: 29 },
  other: { caption: 14, small: 15, body: 16 },
};

const TV_SAFE: Record<TvPlatform, TvSafeArea> = {
  android: { side: 48, top: 27, bottom: 27 },
  ios: { side: 80, top: 60, bottom: 60 },
  other: { side: 48, top: 27, bottom: 27 },
};

export function tvPlatform(os: string): TvPlatform {
  return os === 'android' ? 'android' : os === 'ios' ? 'ios' : 'other';
}

/** TV type scale: the 1280-canvas design sizes, raised to each platform's 10-foot minimum. */
export function tvType(s: (n: number) => number, platform: TvPlatform): TypeScale {
  const min = TV_MIN[platform];
  return {
    hero: s(52),
    title: s(34),
    heading: Math.max(s(24), min.body + 2),
    body: Math.max(s(20), min.body),
    small: Math.max(s(18), min.small),
    caption: Math.max(s(16), min.caption),
  };
}

/** TV overscan-safe margins (the larger of the scaled design value and the platform minimum). */
export function tvSafeArea(s: (n: number) => number, platform: TvPlatform): TvSafeArea {
  const min = TV_SAFE[platform];
  return { side: Math.max(s(56), min.side), top: Math.max(s(28), min.top), bottom: Math.max(s(28), min.bottom) };
}

/** Minimum touch target: 44 pt (Apple HIG) on iOS, 48 dp (Material) on Android. */
export function minTouchFor(os: string): number {
  return os === 'android' ? 48 : 44;
}

/**
 * hitSlop that grows a `w`×`h` target to at least `min` on each axis without changing its layout. Null when it is
 * already big enough (or not measured yet).
 */
export function touchSlop(w: number, h: number, min: number): { top: number; bottom: number; left: number; right: number } | null {
  if (!(w > 0 && h > 0)) return null;
  const x = Math.max(0, Math.ceil((min - w) / 2));
  const y = Math.max(0, Math.ceil((min - h) / 2));
  if (!x && !y) return null;
  return { top: y, bottom: y, left: x, right: x };
}

/** Font-scale cap for dense chrome that can't grow (tab labels, tiny chips); body text is never capped. */
export const DENSE_CHROME_MAX_FONT_SCALE = 1.3;
