/**
 * Where a phone / tablet sheet's panel goes (Sheet, ProgramSheet, OptionSheet). No React Native imports, so the
 * plain-Node tests (tests/sheet-panel.test.mjs) can load it.
 */
import type { FoldFeature } from '../../modules/mediamax-media/fold';
import { HINGE_CLEAR, foldLayout, type HingeStatus } from '@/player/playerLayout';

type Size = { width: number; height: number };

/**
 * Width and place of a sheet's panel: full width on narrow windows, centred and at most `max` wide on wide ones
 * (`width` is the theme's, without the side safe areas). In book pose (a foldable half open with its hinge upright,
 * such as the iPhone Duo's inner display in landscape) a centred panel would span the crease, so it keeps to the start
 * half, clear of the hinge. Without a hinge nothing changes. `fold`: as foldLayout's (Android's fold, by default the
 * latest one).
 */
export function sheetPanel({ wide, width, window, screen, insetLeft = 0, hinge, os, fold, max = 640 }: { wide: boolean; width: number; window: Size; screen: Size; insetLeft?: number; hinge: HingeStatus | null | undefined; os?: string; fold?: FoldFeature | null; max?: number }): { width?: number; alignSelf?: 'center' | 'flex-start' } {
  const layout = foldLayout({ status: hinge, isTV: false, window, screen, os, fold });
  if (layout.kind === 'book') return { width: Math.min(max, Math.max(0, layout.hingeX - HINGE_CLEAR - insetLeft)), alignSelf: 'flex-start' };
  return wide ? { width: Math.min(width, max), alignSelf: 'center' } : {};
}
