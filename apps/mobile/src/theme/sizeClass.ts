/**
 * Window size classes (Material 3 / Android "window size classes", which also line up with Apple's compact/regular
 * split). They describe the app's *window*, not the device: a phone in landscape, the iPhone Duo's outer or inner
 * display, a Galaxy Z Fold's cover or main screen, an iPad Split View pane or an Android split-screen half all get
 * whatever class their current window has, and the theme re-computes it on every fold, rotation or resize
 * (useWindowDimensions).
 *
 * Width:  compact < 600 ≤ medium < 840 ≤ expanded
 * Height: compact < 480 ≤ medium < 900 ≤ expanded
 */
export type WidthClass = 'compact' | 'medium' | 'expanded';
export type HeightClass = 'compact' | 'medium' | 'expanded';

export const WIDTH_MEDIUM = 600;
export const WIDTH_EXPANDED = 840;
export const HEIGHT_MEDIUM = 480;
export const HEIGHT_EXPANDED = 900;

export interface WindowClasses {
  widthClass: WidthClass;
  heightClass: HeightClass;
  /** Height under 480: phones in landscape, the iPhone Duo's outer display in landscape, the Flip's cover screen. */
  compactHeight: boolean;
  /** Short and wider than tall: lay things side by side (artwork left, controls right) instead of stacking. */
  shortLandscape: boolean;
  /**
   * Room for tablet-style layouts (two columns, more grid columns, centred sheets): width is medium or expanded
   * (≥ 600). Replaces the old width ≥ 700 test; phones in landscape stay wide (as before), the Duo inner in portrait
   * (~626) and the Fold6 main screen (~707) now count too, a 50/50 split of the Duo inner (~445) does not.
   */
  wide: boolean;
  /** Expanded width: tablets in landscape, unfolded Fold / Duo inner in landscape. Tabs become a side rail. */
  expanded: boolean;
}

export function widthClassOf(width: number): WidthClass {
  return width >= WIDTH_EXPANDED ? 'expanded' : width >= WIDTH_MEDIUM ? 'medium' : 'compact';
}

export function heightClassOf(height: number): HeightClass {
  return height >= HEIGHT_EXPANDED ? 'expanded' : height >= HEIGHT_MEDIUM ? 'medium' : 'compact';
}

export function windowClasses(width: number, height: number, isTV = false): WindowClasses {
  const widthClass = widthClassOf(width);
  const heightClass = heightClassOf(height);
  const compactHeight = !isTV && heightClass === 'compact';
  return {
    widthClass,
    heightClass,
    compactHeight,
    shortLandscape: compactHeight && width > height,
    wide: !isTV && widthClass !== 'compact',
    expanded: !isTV && widthClass === 'expanded',
  };
}
