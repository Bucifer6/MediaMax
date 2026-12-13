import { useSyncExternalStore } from 'react';
import { useTheme } from '@/theme';
import { getMiniPlayerCover, stackBottomSpace, subscribeMiniPlayerCover } from '@/utils/stackSpace';

/**
 * Bottom padding for a stack screen's scroll content: `base` (default xxl), raised while the floating mini player
 * is showing so the last row / button can scroll out from under it. Only re-renders when the bar appears, goes or
 * changes height, not on playback ticks.
 */
export function useStackBottomSpace(base?: number): number {
  const t = useTheme();
  const cover = useSyncExternalStore(subscribeMiniPlayerCover, getMiniPlayerCover, getMiniPlayerCover);
  return stackBottomSpace(base ?? t.space.xxl, cover);
}

/**
 * How much of the window's bottom the app's bar (tab bar and now-playing bar) covers right now, 0 when nothing
 * does. For UI pinned to the bottom of a stack screen (an admin save bar), which sits on top of it.
 */
export function useBottomCover(): number {
  return useSyncExternalStore(subscribeMiniPlayerCover, getMiniPlayerCover, getMiniPlayerCover);
}
