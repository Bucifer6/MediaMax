/**
 * My List: the films and shows the viewer saved (GET /watchlist, newest first). A tab on phones (app/(tabs)/mylist)
 * and the "See all" of the home row (app/my-list). Add or remove from a film's or show's page (the My List button).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList } from 'react-native';
import type { Item } from '@/api/types';
import { useApi } from '@/state/session';
import { MediaCard } from '@/components/MediaCard';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTheme } from '@/theme';
import { on } from '@/utils/events';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { useTabBarSpace } from '@/components/TabBar';
import { useTabScrollRef } from '@/components/useTabScrollRef';

const PAGE = 60;

export function MyListScreen({ tab = false }: { tab?: boolean }) {
  const t = useTheme();
  const stackSpace = useStackBottomSpace(t.space.xxl * 2);
  const tabSpace = useTabBarSpace();
  // As the My List tab: pressing it again scrolls back to the top (inert on the stack screen).
  const scrollRef = useTabScrollRef<FlatList<Item>>();
  const bottomSpace = tab ? tabSpace + t.space.lg : stackSpace;
  const api = useApi();
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    api
      .watchlist({ limit: PAGE, offset: 0 })
      .then((r) => {
        if (!alive) return;
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e) => alive && setError(e instanceof Error ? e : new Error(String(e))))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [api, nonce]);

  // Only a My List change matters. Progress reports (from any device, for any title) used to reload page 1 and snap
  // a long scrolled list back to 60 entries: drop a removed title in place, and reload only when one was added.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(
    () =>
      on('userdata', (e) => {
        const listed = itemsRef.current.some((x) => x.id === e.itemId);
        if (listed && !e.userData.inWatchlist) {
          setItems((cur) => cur.filter((x) => x.id !== e.itemId));
          setTotal((n) => Math.max(0, n - 1));
        } else if (!listed && e.userData.inWatchlist) setNonce((n) => n + 1);
      }),
    [],
  );

  const loadMore = useCallback(() => {
    if (loading || items.length >= total) return;
    void api.watchlist({ limit: PAGE, offset: items.length }).then((r) => setItems((cur) => [...cur, ...r.items])).catch(() => undefined);
  }, [api, loading, items.length, total]);

  const avail = t.width - t.space.gutter * 2;
  const cols = Math.max(2, Math.floor((avail + t.card.gap) / (t.card.posterWidth + t.card.gap)));
  const cardW = Math.floor((avail - t.card.gap * (cols - 1)) / cols);

  return (
    <Screen>
      <ScreenHeader title={tr('nav.myList')} back={!tab} subtitle={total ? tr('app.mylist.saved', { total: total.toLocaleString() }) : undefined} />
      {loading && !items.length ? (
        <Loading />
      ) : error ? (
        <ErrorState error={error} onRetry={() => setNonce((n) => n + 1)} />
      ) : !items.length ? (
        <EmptyState icon="add-circle-outline" title={tr('app.mylist.nothingSavedYet')} message={tr('app.mylist.useTheMyList')} />
      ) : (
        <FlatList
          ref={scrollRef}
          key={cols}
          data={items}
          numColumns={cols}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.isTV ? t.space.lg : t.space.md, paddingTop: t.space.sm }}
          renderItem={({ item, index }) => <MediaCard item={item} width={cardW} hasTVPreferredFocus={index === 0} />}
          onEndReached={loadMore}
          onEndReachedThreshold={1.5}
          initialNumToRender={cols * 4}
          windowSize={7}
          removeClippedSubviews={!t.isTV}
          ListFooterComponent={items.length < total ? <ActivityIndicator style={{ margin: t.space.lg }} color={t.colors.primary} /> : undefined}
        />
      )}
    </Screen>
  );
}
