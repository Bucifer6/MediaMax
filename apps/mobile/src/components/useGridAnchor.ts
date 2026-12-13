import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { FlatList, ListViewToken } from 'react-native';

const VIEWABILITY = { itemVisiblePercentThreshold: 50 };

/**
 * Keeps a card grid on the same titles when its column count changes (folding or unfolding, rotating, resizing a
 * Split View pane). A FlatList can't change numColumns in place, so the grids are keyed by it and remount at the
 * top; this remembers the first card in view and, once the new list has laid out, scrolls its row back to the top.
 *
 * Spread the result onto the FlatList `ref` points at; `count` is how many items it holds. A change of `scope` (other
 * data: a new filter or tab) forgets the place instead.
 */
export function useGridAnchor<T>(ref: RefObject<FlatList<T> | null>, cols: number, count: number, scope?: unknown) {
  const s = useRef({ first: 0, pending: null as number | null, tries: 0, failed: false, cols, count, scope, timer: undefined as ReturnType<typeof setTimeout> | undefined }).current;
  s.count = count;

  // Before the new list lays out (and reports its top as what's in view).
  useLayoutEffect(() => {
    if (s.scope !== scope) {
      s.scope = scope;
      s.cols = cols;
      s.first = 0;
      s.pending = null;
      return;
    }
    if (s.cols === cols) return;
    s.cols = cols;
    s.tries = 0;
    s.pending = s.first > 0 ? Math.floor(s.first / cols) : null;
  }, [cols, scope, s]);

  useEffect(() => () => clearTimeout(s.timer), [s]);

  return useMemo(() => {
    const restore = () => {
      if (s.pending == null) return;
      const rows = Math.ceil(s.count / s.cols);
      if (!rows) {
        s.pending = null;
        return;
      }
      s.failed = false;
      ref.current?.scrollToIndex({ index: Math.min(s.pending, rows - 1), animated: false });
      if (!s.failed) s.pending = null;
    };
    return {
      viewabilityConfig: VIEWABILITY,
      onViewableItemsChanged: ({ viewableItems }: { viewableItems: ListViewToken[] }) => {
        // While a restore is pending the new list is still at its top: keep the card it is going back to.
        if (s.pending != null) return;
        const i = viewableItems[0]?.index;
        if (i != null) s.first = i;
      },
      onContentSizeChange: restore,
      onScrollToIndexFailed: ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
        s.failed = true;
        if (++s.tries > 6) {
          s.pending = null;
          return;
        }
        // That row isn't laid out yet: jump near it on the average row height, then aim again once it is.
        if (averageItemLength > 0) ref.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
        clearTimeout(s.timer);
        s.timer = setTimeout(restore, 80);
      },
    };
  }, [ref, s]);
}
