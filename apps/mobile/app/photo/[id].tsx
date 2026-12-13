import { useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ErrorState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useTheme } from '@/theme';
import { useTVRemote } from '@/tv';
import { t as tr } from '@/i18n';
import { leave } from '@/utils/leave';

/** A crash here shows Close (iOS full-screen modals can't be swiped away), not only Try again. */
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

/** Full-screen photo viewer: swipe (phone) or D-pad (TV) through the album. */
export default function PhotoViewer() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const item = useQuery(`item:${id}`, (a) => a.item(id));
  const albumKey = item.data ? `photos:${item.data.parentId ?? item.data.libraryId}` : null;
  const siblings = useQuery(albumKey, (a) =>
    item.data!.parentId ? a.children(item.data!.parentId, { limit: 1000 }).then((r) => r.items) : a.items({ libraryId: item.data!.libraryId ?? undefined, type: 'photo', sort: 'addedAt', order: 'desc', limit: 500 }).then((r) => r.items),
  );
  // Wait for the album before mounting the list: initialScrollIndex only applies on mount, so mounting with just the
  // tapped photo and swapping in the album later showed the album's first photo under the tapped photo's title.
  const settled = !!item.data && (siblings.data !== undefined || !!siblings.error);
  const list: Item[] = useMemo(() => {
    if (!item.data) return [];
    const photos = siblings.data?.filter((x) => x.type === 'photo') ?? [];
    // A photo outside the loaded page (a big library sorted by date) is still the one to show.
    return photos.some((x) => x.id === id) ? photos : [item.data, ...photos];
  }, [item.data, siblings.data, id]);
  const start = Math.max(0, list.findIndex((x) => x.id === id));
  const [index, setIndex] = useState(start);
  const ref = useRef<FlatList<Item>>(null);
  useEffect(() => setIndex(start), [start]);
  // A rotation, fold or unfold changes the page width while the list keeps its old offset (index × old width):
  // put the photo being viewed back in place.
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    ref.current?.scrollToOffset({ offset: indexRef.current * t.width, animated: false });
  }, [t.width]);

  useTVRemote((e) => {
    if (e.eventType === 'right' || e.eventType === 'left') {
      const next = Math.max(0, Math.min(list.length - 1, index + (e.eventType === 'right' ? 1 : -1)));
      setIndex(next);
      ref.current?.scrollToIndex({ index: next, animated: true });
    }
  });

  if (item.error && !item.data) {
    return (
      <View style={{ flex: 1, backgroundColor: t.colors.background, paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
        <ErrorState error={item.error} onRetry={item.refresh} />
        {/* On the theme's background here (not the black viewer): the theme's text colour, readable in light themes too. */}
        {!t.isTV ? (
          <Focusable onPress={() => leave()} style={{ position: 'absolute', top: insets.top + 8, left: 12 + insets.left, padding: 8 }} accessibilityRole="button" accessibilityLabel={tr('player.close')}>
            <Icon name="close" color={t.colors.text} />
          </Focusable>
        ) : null}
      </View>
    );
  }
  if (!settled || !list.length) {
    // A full-screen modal (no swipe to close on iOS): Close while it loads too.
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Loading />
        {!t.isTV ? (
          <Focusable onPress={() => leave()} style={{ position: 'absolute', top: insets.top + 8, left: 12 + insets.left, padding: 8, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 999 }} accessibilityRole="button" accessibilityLabel={tr('player.close')}>
            <Icon name="close" color="#fff" />
          </Focusable>
        ) : null}
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <FlatList
        key={albumKey ?? id}
        ref={ref}
        data={list}
        horizontal
        pagingEnabled
        initialScrollIndex={start}
        getItemLayout={(_, i) => ({ length: t.width, offset: t.width * i, index: i })}
        keyExtractor={(x) => x.id}
        // Each page is a full-screen photo: keep only it and its neighbours mounted (the default window holds ~21).
        windowSize={3}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        onMomentumScrollEnd={(e) => setIndex(Math.max(0, Math.min(list.length - 1, Math.round(e.nativeEvent.contentOffset.x / t.width))))}
        showsHorizontalScrollIndicator={false}
        renderItem={({ item: p }) => (
          <View style={{ width: t.width, height: t.height, alignItems: 'center', justifyContent: 'center' }}>
            <Img path={p.posterUrl ?? p.thumbUrl ?? p.backdropUrl} width={t.width} contentFit="contain" style={{ width: '100%', height: '100%' }} />
          </View>
        )}
      />
      <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, left: 12 + insets.left, right: 12 + insets.right, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {!t.isTV ? (
          <Focusable onPress={() => leave()} style={{ padding: 8, backgroundColor: 'rgba(0,0,0,0.4)', borderRadius: 999 }} accessibilityRole="button" accessibilityLabel={tr('player.close')}>
            <Icon name="close" color="#fff" />
          </Focusable>
        ) : null}
        <T color="#fff" weight="700" style={{ flex: 1 }} numberOfLines={1}>{list[index]?.title}</T>
        <T variant="small" color="rgba(255,255,255,0.7)">{index + 1} / {list.length}</T>
      </View>
    </View>
  );
}
