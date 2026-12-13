/**
 * Which way the fold of an Android foldable runs through the app's window, from Jetpack WindowManager's FoldingFeature
 * (MediaMaxMediaModule.kt `getFold`; index.ts registers the reader). foldLayout (src/player/playerLayout.ts) reads the
 * latest value. No React Native imports, so the plain-Node tests can load it.
 */
export interface FoldFeature {
  /** `horizontal`: the crease runs across the window (tabletop when half open); `vertical`: up and down it (book). */
  orientation: 'horizontal' | 'vertical';
  /** Where the crease's centre is, as a fraction of the window's height (horizontal) or width (vertical). */
  at: number;
  /** The window was taller than wide when WindowManager reported this. */
  portrait: boolean;
}

let read: () => FoldFeature | null = () => null;

/** The native module's reader (index.ts); none on iOS (UIHinge gives no orientation) or native builds without `getFold`. */
export function setFoldReader(next: () => FoldFeature | null): void {
  read = next;
}

/** The folding feature WindowManager last reported, or null: no fold in the window (the outer display), or no reader. */
export function latestFold(): FoldFeature | null {
  try {
    return read();
  } catch {
    return null;
  }
}
