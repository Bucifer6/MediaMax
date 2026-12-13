import { createContext, useContext, useSyncExternalStore } from 'react';
import { useTheme } from '@/theme';
import type { BottomChrome } from '@/utils/chrome';
import { bottomCoverFor, stackBottomSpace, subscribeMiniPlayerCover } from '@/utils/stackSpace';

/**
 * The chrome the root-stack screen around a component asks for (routeChrome of its route; app/_layout.tsx provides it
 * for every screen). It tells a screen under a full-screen player, which has hidden the bar, to keep its bottom space.
 * Undefined outside a screen.
 */
export const ScreenChrome = createContext<BottomChrome | undefined>(undefined);

function useCover(): number {
  const chrome = useContext(ScreenChrome);
  const snapshot = () => bottomCoverFor(chrome);
  return useSyncExternalStore(subscribeMiniPlayerCover, snapshot, snapshot);
}

/**
 * Bottom padding for a stack screen's scroll content: `base` (default xxl), raised while the app's bar covers the
 * bottom so the last row / button can scroll out from under it. Only re-renders when the bar appears, goes or
 * changes height, not on playback ticks.
 */
export function useStackBottomSpace(base?: number): number {
  const t = useTheme();
  return stackBottomSpace(base ?? t.space.xxl, useCover());
}

/**
 * How much of the window's bottom the app's bar (tab bar and now-playing bar) covers, 0 when nothing does. For UI
 * pinned to the bottom of a stack screen (an admin save bar), which sits on top of it, and for UI over the whole app.
 */
export function useBottomCover(): number {
  return useCover();
}
