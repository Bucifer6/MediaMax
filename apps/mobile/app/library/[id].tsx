import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView } from 'react-native';
import type { Item, ItemQuery, ItemSort } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Chip } from '@/components/Chip';
import { FocusGuide } from '@/tv';
import { MediaCard, cardVariantFor } from '@/components/MediaCard';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { browseTypes } from '@/utils/library';
import { openDj } from '@/utils/nav';
import { useAdvancedDj } from '@/state/dj';
import { useMusic } from '@/state/music';
import { YourDjCard } from '@/components/YourDjCard';
import { MadeForYouSection } from '@/components/MadeForYou';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

const SORTS: { key: ItemSort; label: string; order: 'asc' | 'desc' }[] = [
  { key: 'title', get label() { return tr('admin.branding.title'); }, order: 'asc' },
  { key: 'addedAt', get label() { return tr('web.library.dateAdded'); }, order: 'desc' },
  { key: 'releaseDate', get label() { return tr('web.library.releaseDate'); }, order: 'desc' },
  { key: 'year', get label() { return tr('web.library.year'); }, order: 'desc' },
  { key: 'rating', get label() { return tr('roulette.rating'); }, order: 'desc' },
  { key: 'lastPlayed', get label() { return tr('item.lastPlayed'); }, order: 'desc' },
  { key: 'random', get label() { return tr('web.library.random'); }, order: 'asc' },
];

const PAGE = 60;
type Filter = 'all' | 'unplayed' | 'played' | 'favorites';

export default function LibraryScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  const advancedDj = useAdvancedDj();
  const music = useMusic();
  const [mixing, setMixing] = useState(false);
  const params = useLocalSearchParams<{ id: string; sort?: ItemSort; genre?: string }>();
  const libs = useQuery('libraries', (a) => a.libraries());
  const lib = libs.data?.find((l) => l.id === params.id);
  const tabs = lib ? browseTypes(lib) : [];
  const [tab, setTab] = useState(0);
  const [sort, setSort] = useState<ItemSort>(params.sort ?? 'title');
  const [order, setOrder] = useState<'asc' | 'desc'>(SORTS.find((s) => s.key === (params.sort ?? 'title'))?.order ?? 'asc');
  const [genre, setGenre] = useState<string | null>(params.genre ?? null);
  const [filter, setFilter] = useState<Filter>('all');
  const [sheet, setSheet] = useState<'sort' | 'genre' | 'filter' | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const loadingMore = useRef(false);
  // Bumped on every new first-page load (filter / sort / tab change): a page for an older query is dropped.
  const queryGen = useRef(0);
  const genres = useQuery(lib ? `genres:${lib.id}` : null, (a) => a.genres(lib!.id), { staleMs: 300000 });

  const type = tabs[tab]?.type;
  const query = useMemo<ItemQuery | null>(
    () =>
      lib && type
        ? {
            libraryId: lib.id,
            type,
            sort,
            order,
            genre: genre ?? undefined,
            played: filter === 'played' ? true : filter === 'unplayed' ? false : undefined,
            favorite: filter === 'favorites' ? true : undefined,
          }
        : null,
    [lib, type, sort, order, genre, filter],
  );

  useEffect(() => {
    if (!query) return;
    queryGen.current++;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    api
      .items({ ...query, limit: PAGE, offset: 0 }, ctrl.signal)
      .then((r) => {
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e) => !ctrl.signal.aborted && setError(e))
      .finally(() => !ctrl.signal.aborted && setLoading(false));
    return () => ctrl.abort();
  }, [api, query, nonce]);

  const loadMore = useCallback(async () => {
    if (!query || loading || loadingMore.current || items.length >= total) return;
    loadingMore.current = true;
    const gen = queryGen.current;
    try {
      const r = await api.items({ ...query, limit: PAGE, offset: items.length });
      if (gen !== queryGen.current) return;
      setItems((prev) => [...prev, ...r.items.filter((i) => !prev.some((p) => p.id === i.id))]);
      setTotal(r.total);
    } catch {
      /* ignore; user can scroll again */
    } finally {
      loadingMore.current = false;
    }
  }, [api, query, loading, items.length, total]);

  if (libs.loading && !libs.data) return <Loading />;
  if (libs.error && !libs.data) return <ErrorState error={libs.error} onRetry={libs.refresh} />;
  if (!lib) return <ErrorState error={tr('web.library.libraryNotFound')} />;

  const variant = type ? cardVariantFor({ type } as Item) : 'poster';
  const minCard = variant === 'landscape' ? t.card.landscapeWidth : variant === 'square' ? t.card.squareSize : t.card.posterWidth;
  const avail = t.width - t.space.gutter * 2;
  const cols = Math.max(2, Math.floor((avail + t.card.gap) / (minCard + t.card.gap)));
  const cardW = Math.floor((avail - t.card.gap * (cols - 1)) / cols);
  const sortLabel = SORTS.find((s) => s.key === sort)?.label ?? tr('web.requests.sort');

  return (
    <Screen>
      <ScreenHeader title={lib.name} subtitle={total ? `${total.toLocaleString()} ${tabs[tab]?.label.toLowerCase() ?? tr('app.libraryItem.items')}` : undefined} />
      <FocusGuide style={{ flexGrow: 0, flexShrink: 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }} style={{ flexGrow: 0, flexShrink: 0 }}>
        {tabs.length > 1 ? tabs.map((tb, i) => <Chip key={tb.key} label={tb.label} selected={i === tab} onPress={() => setTab(i)} hasTVPreferredFocus={i === 0} />) : null}
        <Chip label={`${sortLabel} ${order === 'asc' ? '↑' : '↓'}`} icon="swap-vertical" onPress={() => setSheet('sort')} hasTVPreferredFocus={tabs.length <= 1} />
        <Chip label={genre ?? tr('app.libraryItem.allGenres')} icon="pricetags-outline" selected={!!genre} onPress={() => setSheet('genre')} />
        <Chip label={{ all: tr('app.libraryItem.allItems'), unplayed: tr('web.library.unwatched'), played: tr('item.watched'), favorites: tr('home.row.favorites') }[filter]} icon="filter" selected={filter !== 'all'} onPress={() => setSheet('filter')} />
        {lib.type === 'music' ? (
          <Chip
            label={mixing ? tr('app.libraryItem.mixing') : tr('item.mix')}
            icon="infinite-outline"
            onPress={async () => {
              if (mixing) return;
              // The whole library (or the chosen genre) in the server's smart order, 50 tracks at a time.
              setMixing(true);
              try {
                await music.playAsMix(genre ? { label: genre, source: { type: 'genre', id: genre, libraryId: lib.id } } : { label: lib.name, source: { type: 'library', id: lib.id } });
              } finally {
                setMixing(false);
              }
            }}
          />
        ) : null}
        {lib.type === 'music' && advancedDj ? <Chip label="DJ" icon="disc-outline" onPress={() => openDj()} /> : null}
      </ScrollView>
      </FocusGuide>

      {loading && !items.length ? (
        <Loading />
      ) : error ? (
        <ErrorState error={error} onRetry={() => setNonce((n) => n + 1)} />
      ) : !items.length ? (
        <EmptyState title={tr('app.libraryItem.nothingMatches')} message={tr('app.libraryItem.tryAnotherFilterOr')} action={tr('web.library.clearFilters')} onAction={() => { setGenre(null); setFilter('all'); }} />
      ) : (
        <FlatList
          key={`${cols}-${variant}`}
          data={items}
          numColumns={cols}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.isTV ? t.space.lg : t.space.md, paddingTop: t.space.sm }}
          renderItem={({ item }) => <MediaCard item={item} width={cardW} />}
          ListHeaderComponent={lib.type === 'music' ? <><YourDjCard hasMusic style={{ marginHorizontal: 0 }} /><MadeForYouSection inset={false} /></> : undefined}
          onEndReached={loadMore}
          onEndReachedThreshold={1.5}
          initialNumToRender={cols * 4}
          windowSize={7}
          removeClippedSubviews={!t.isTV}
          ListFooterComponent={items.length < total ? <ActivityIndicator style={{ margin: t.space.lg }} color={t.colors.primary} /> : undefined}
        />
      )}

      <OptionSheet
        visible={sheet === 'sort'}
        title={tr('web.library.sortBy')}
        options={SORTS.map((s) => ({ key: s.key, label: s.label, selected: s.key === sort, description: s.key === sort ? (order === 'asc' ? tr('app.libraryItem.ascendingTapToReverse') : tr('app.libraryItem.descendingTapToReverse')) : undefined }))}
        onSelect={(k) => {
          if (k === sort) setOrder((o) => (o === 'asc' ? 'desc' : 'asc'));
          else {
            setSort(k);
            setOrder(SORTS.find((s) => s.key === k)?.order ?? 'asc');
          }
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'genre'}
        title={tr('admin.branding.genre')}
        options={[{ key: '__all', label: tr('app.libraryItem.allGenres'), selected: !genre }, ...(genres.data ?? []).map((g) => ({ key: g, label: g, selected: g === genre }))]}
        onSelect={(k) => {
          setGenre(k === '__all' ? null : k);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet<Filter>
        visible={sheet === 'filter'}
        title={tr('hero.show')}
        options={[
          { key: 'all', label: tr('web.playRules.everything'), selected: filter === 'all', icon: 'apps-outline' },
          { key: 'unplayed', label: tr('web.library.unwatched'), selected: filter === 'unplayed', icon: 'eye-off-outline' },
          { key: 'played', label: tr('item.watched'), selected: filter === 'played', icon: 'checkmark-done-outline' },
          { key: 'favorites', label: tr('home.row.favorites'), selected: filter === 'favorites', icon: 'heart-outline' },
        ]}
        onSelect={(k) => {
          setFilter(k);
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
    </Screen>
  );
}
