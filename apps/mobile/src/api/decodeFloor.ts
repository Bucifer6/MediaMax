/**
 * The widest picture the static device profile (profiles.ts, Expo Go only: no native module to ask) says this device
 * decodes. A decode limit, not the screen: every phone and TV here decodes 1080p, so it is at least 1920 (a 1136-px
 * iPhone said 1280 and had every 1080p film transcoded). Phones up to 3840 when the screen is that wide. Pure, for tests.
 */
export function staticMaxWidth(screenLongPx: number, isTV: boolean): number {
  return isTV ? Math.max(1920, screenLongPx) : Math.min(3840, Math.max(1920, screenLongPx));
}
