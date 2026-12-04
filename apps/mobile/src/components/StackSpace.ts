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
