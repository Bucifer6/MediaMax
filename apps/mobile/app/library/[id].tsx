import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, View, useWindowDimensions } from 'react-native';
import { Focusable } from '@/components/Focusable';
import { T } from '@/components/Text';
import type { Item, ItemQuery, ItemSort, ItemType } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Chip } from '@/components/Chip';
import { FocusGuide } from '@/tv';
import { MediaCard, cardVariantFor } from '@/components/MediaCard';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useApi } from '@/state/session';
import { lineHeightOf, useTheme } from '@/theme';
import { cardGrid } from '@/theme/grid';
import { LETTERS, browseTypes, libraryYears, showLetterJump } from '@/utils/library';
import { railFits, railRowHeight } from '@/utils/letterRail';
import { openDj, openNowPlaying } from '@/utils/nav';
import { useAdvancedDj } from '@/state/dj';
import { useMusic } from '@/state/music';
import { YourDjCard } from '@/components/YourDjCard';
import { MusicPlaylists } from '@/components/MusicPlaylists';
import { MadeForYouSection } from '@/components/MadeForYou';
import { t as tr, type MessageKey } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { LoadMoreFooter } from '@/components/LoadMoreFooter';
import { useGridAnchor } from '@/components/useGridAnchor';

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

/** The header's count in the tab's own noun, with its plural forms. */
const COUNT_KEY: Partial<Record<ItemType, MessageKey>> = {
  movie: 'web.library.count.movies',
  show: 'web.library.count.shows',
  album: 'web.library.count.albums',
  artist: 'web.library.count.artists',
  track: 'app.musicDetail.songs',
  photo: 'web.library.count.photos',
  audiobook: 'web.library.count.books',
  podcast: 'web.library.count.podcasts',
  video: 'app.libraryItem.videoCount',
};

export default function LibraryScreen() {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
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
  const [year, setYear] = useState<number | null>(null);
  const [letter, setLetter] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'sort' | 'genre' | 'filter' | 'year' | 'letter' | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const [moreError, setMoreError] = useState(false);
  /** Height of the area under the chips (the grid and the letter rail beside it), and how much of it the bottom bar left
   *  free when it was laid out (the letter rail is decided against that: utils/letterRail). */
  const [area, setArea] = useState({ h: 0, free: 0 });
  const listRef = useRef<FlatList<Item>>(null);
  const loadingMore = useRef(false);
  // Bumped on every new first-page load (filter / sort / tab change): a page for an older query is dropped.
  const queryGen = useRef(0);
  const genres = useQuery(lib ? `genres:${lib.id}` : null, (a) => a.genres(lib!.id), { staleMs: 300000 });

  const playlists = lib?.type === 'music' && tab === tabs.length;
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
            year: year ?? undefined,
            // A–Z jump: the server filters by first letter (only with an ascending title sort).
            letter: letter && showLetterJump(sort, order) ? letter : undefined,
            played: filter === 'played' ? true : filter === 'unplayed' ? false : undefined,
            favorite: filter === 'favorites' ? true : undefined,
          }
        : null,
    [lib, type, sort, order, genre, filter, year, letter],
  );

  useEffect(() => {
    if (!query) return;
    queryGen.current++;
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setMoreError(false);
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

  // After a failed page only Retry asks again: reaching the end once more would just fail again, and again.
  const loadMore = useCallback(async (retry = false) => {
    if (!query || loading || loadingMore.current || items.length >= total || (moreError && !retry)) return;
    loadingMore.current = true;
    setMoreError(false);
    const gen = queryGen.current;
    try {
      const r = await api.items({ ...query, limit: PAGE, offset: items.length });
      if (gen !== queryGen.current) return;
      setItems((prev) => [...prev, ...r.items.filter((i) => !prev.some((p) => p.id === i.id))]);
      setTotal(r.total);
    } catch {
      if (gen === queryGen.current) setMoreError(true);
    } finally {
      loadingMore.current = false;
    }
  }, [api, query, loading, items.length, total, moreError]);

  const variant = type ? cardVariantFor({ type } as Item) : 'poster';
  const jump = showLetterJump(sort, order);
  // Phones get a letter rail beside the grid; TVs pick a letter from a sheet (a rail of 27 tiny targets is no use with a remote).
  const railWanted = jump && !t.isTV && lib?.type !== 'music';
  // The rail (• and 27 letters, a caption line each) only where all of it fits above the bottom bar: not in phone
  // landscape, on small phones or with large text, where the letters past the ends couldn't be pressed. There the
  // letter chip opens the sheet instead, as on TV. Decided when the area is laid out (utils/letterRail): a mini player
  // that comes later closes the rail's rows up rather than taking the rail away and resizing the grid.
  const railEntry = lineHeightOf(t.text.caption, 'caption') * fontScale + 2;
  const rail = railWanted && railFits(area.free, railEntry, t.space.sm);
  const railRow = railRowHeight(railEntry, area.h, bottomSpace);
  const letterSheet = t.isTV || (railWanted && area.h > 0 && !rail);
  const railW = Math.ceil(t.text.caption * fontScale) + 14;
  const cardSize = variant === 'landscape' ? t.card.landscapeWidth : variant === 'square' ? t.card.squareSize : t.card.posterWidth;
  const { cols, cardWidth: cardW } = cardGrid(t.width - t.space.gutter * 2 - (rail ? railW : 0), cardSize, t.card.gap, { tv: t.isTV });
  const anchor = useGridAnchor(listRef, cols, items.length, query);

  if (libs.loading && !libs.data) return <Loading />;
  if (libs.error && !libs.data) return <ErrorState error={libs.error} onRetry={libs.refresh} />;
  if (!lib) return <ErrorState error={tr('web.library.libraryNotFound')} />;

  const sortLabel = SORTS.find((s) => s.key === sort)?.label ?? tr('web.requests.sort');
  const clearAll = () => {
    setGenre(null);
    setFilter('all');
    setYear(null);
    setLetter(null);
  };

  return (
    <Screen>
      <ScreenHeader title={lib.name} subtitle={!playlists && total ? tr((type && COUNT_KEY[type]) || 'web.library.count.items', { count: total }) : undefined} />
      <FocusGuide style={{ flexGrow: 0, flexShrink: 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }} style={{ flexGrow: 0, flexShrink: 0 }}>
        {tabs.length > 1 ? tabs.map((tb, i) => <Chip key={tb.key} label={tb.label} selected={i === tab} onPress={() => setTab(i)} hasTVPreferredFocus={i === 0} />) : null}
        {lib.type === 'music' ? <Chip label={tr('nav.playlists')} icon="list-outline" selected={playlists} onPress={() => setTab(tabs.length)} /> : null}
        {!playlists ? <>
        <Chip label={`${sortLabel} ${order === 'asc' ? '↑' : '↓'}`} icon="swap-vertical" onPress={() => setSheet('sort')} hasTVPreferredFocus={tabs.length <= 1} />
        <Chip label={genre ?? tr('app.libraryItem.allGenres')} icon="pricetags-outline" selected={!!genre} onPress={() => setSheet('genre')} />
        <Chip label={year ? String(year) : tr('web.library.year')} icon="calendar-outline" selected={!!year} onPress={() => setSheet('year')} />
        {jump && (letterSheet || letter) ? <Chip label={letter ? tr('web.library.startsWithLetter', { letter }) : tr('web.library.jumpToLetter')} icon="text-outline" selected={!!letter} onPress={() => (letterSheet ? setSheet('letter') : setLetter(null))} accessibilityLabel={letter && !letterSheet ? tr('web.library.showEveryLetter') : undefined} /> : null}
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
        {lib.type === 'music' ? <Chip label={tr('app.radio.title')} icon="radio-outline" onPress={() => router.push(`/radio?libraryId=${encodeURIComponent(lib.id)}` as never)} /> : null}
        {lib.type === 'music' ? (
          <Chip
            label={tr('app.radio.random')}
            icon="shuffle-outline"
            onPress={async () => {
              // Random tracks of this library (or the chosen genre), as a normal player: no blends.
              if (await music.playRandom({ libraryId: lib.id, genre: genre ?? undefined, label: genre ? tr('app.radio.randomOf', { name: genre }) : tr('app.radio.randomOf', { name: lib.name }) })) openNowPlaying();
            }}
          />
        ) : null}
        {lib.type === 'music' && advancedDj ? <Chip label="DJ" icon="disc-outline" onPress={() => openDj()} /> : null}
        </> : null}
      </ScrollView>
      </FocusGuide>

      <View
        style={{ flex: 1 }}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          setArea({ h, free: h - bottomSpace });
        }}
      >
      {playlists ? (
        <MusicPlaylists bottom={bottomSpace} />
      ) : loading && !items.length ? (
        <Loading />
      ) : error ? (
        <ErrorState error={error} onRetry={() => setNonce((n) => n + 1)} />
      ) : !items.length ? (
        <EmptyState title={tr('app.libraryItem.nothingMatches')} message={tr('app.libraryItem.tryAnotherFilterOr')} action={tr('web.library.clearFilters')} onAction={clearAll} />
      ) : (
        <View style={{ flex: 1, flexDirection: 'row' }}>
        <FlatList
          ref={listRef}
          style={{ flex: 1 }}
          key={`${cols}-${variant}`}
          data={items}
          numColumns={cols}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.isTV ? t.space.lg : t.space.md, paddingTop: t.space.sm }}
          renderItem={({ item }) => <MediaCard item={item} width={cardW} />}
          ListHeaderComponent={lib.type === 'music' ? <><YourDjCard hasMusic style={{ marginHorizontal: 0 }} /><MadeForYouSection inset={false} /></> : undefined}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={1.5}
          initialNumToRender={cols * 4}
          windowSize={7}
          removeClippedSubviews={!t.isTV}
          ListFooterComponent={<LoadMoreFooter more={items.length < total} failed={moreError} onRetry={() => void loadMore(true)} />}
          {...anchor}
        />
        {rail ? (
          <View accessibilityLabel={tr('web.library.jumpToLetter')} style={{ width: railW, justifyContent: 'center', paddingRight: 2, paddingBottom: bottomSpace }}>
            <Focusable onPress={() => setLetter(null)} accessibilityRole="button" accessibilityLabel={tr('web.library.allLetters')} accessibilityState={{ selected: !letter }} style={{ paddingHorizontal: 6, height: railRow, justifyContent: 'center' }}>
              <T variant="caption" weight="800" tone={!letter ? 'primary' : 'muted'} style={{ letterSpacing: 0, textAlign: 'center' }}>
                •
              </T>
            </Focusable>
            {LETTERS.map((l) => (
              <Focusable key={l} onPress={() => setLetter(letter === l ? null : l)} accessibilityRole="button" accessibilityLabel={tr('web.library.startsWithLetter', { letter: l })} accessibilityState={{ selected: letter === l }} style={{ paddingHorizontal: 6, height: railRow, justifyContent: 'center' }}>
                <T variant="caption" weight={letter === l ? '800' : '600'} tone={letter === l ? 'primary' : 'muted'} style={{ letterSpacing: 0, textAlign: 'center' }}>
                  {l}
                </T>
              </Focusable>
            ))}
          </View>
        ) : null}
        </View>
      )}
      </View>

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
      <OptionSheet
        visible={sheet === 'year'}
        title={tr('web.library.year')}
        options={[{ key: '__all', label: tr('web.playRules.everything'), selected: !year }, ...libraryYears().map((y) => ({ key: String(y), label: String(y), selected: y === year }))]}
        onSelect={(k) => {
          setYear(k === '__all' ? null : Number(k));
          setSheet(null);
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'letter'}
        title={tr('web.library.jumpToLetter')}
        options={[{ key: '__all', label: tr('web.library.allLetters'), selected: !letter }, ...LETTERS.map((l) => ({ key: l, label: l, selected: l === letter }))]}
        onSelect={(k) => {
          setLetter(k === '__all' ? null : k);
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
