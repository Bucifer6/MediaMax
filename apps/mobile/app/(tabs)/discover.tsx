/**
 * Discover (web pages/Discover.tsx): TMDB sliders (trending, popular, upcoming…) and genres on the start page,
 * "See all" lists, search by Movies / Shows (and Music / Books when Lidarr / Readarr are connected), People with
 * a person page, "Hide what's in the library", the viewer's request quota, and a sheet to request a title, put it
 * on the Discover watchlist or (request managers) blacklist it. Shown only when the server enables requests.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, Keyboard, RefreshControl, ScrollView, View } from 'react-native';
import type { DiscoverGenres, DiscoverResult, DiscoverSlider, MediaRequest, RequestOptions } from '@/api/types';
import { seerr, type DiscoverPersonHit } from '@/api/seerr';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { DiscoverCard, ErrorBanner, QuotaPills, RequestSheet, describeRequestError } from '@/components/Requests';
import { PluginDiscoverSection } from '@/components/PluginDiscover';
import { RowHeader } from '@/components/Row';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow } from '@/components/SettingRow';
import { EmptyState } from '@/components/States';
import { useTabBarSpace, useVisibleTabs } from '@/components/TabBar';
import { T } from '@/components/Text';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { backFromTab } from '@/state/tabsBridge';
import { useTheme } from '@/theme';
import { gridCardWidth, gridColumns } from '@/theme/grid';
import { tabHref } from '@/utils/chrome';
import { canManageRequests } from '@/utils/requests';
import { discoverTabs, pluginKindsFor, type DiscoverTab } from '@/utils/discover';
import { t as tr } from '@/i18n';
import { useTabScrollRef } from '@/components/useTabScrollRef';
import { useGridAnchor } from '@/components/useGridAnchor';
import type { ScrollViewInstance } from 'react-native';

const TAB_LABEL: Record<DiscoverTab, () => string> = {
  all: () => tr('web.requests.all'),
  movie: () => tr('admin.branding.movies'),
  show: () => tr('web.requests.shows'),
  music: () => tr('settings.music'),
  books: () => tr('admin.serverSettings.books'),
  people: () => tr('web.commandPalette.people'),
};
const PLACEHOLDER: Record<DiscoverTab, () => string> = {
  all: () => tr('web.discover.searchAll'),
  movie: () => tr('web.discover.searchMovies'),
  show: () => tr('web.discover.searchShows'),
  music: () => tr('web.discover.searchMusic'),
  books: () => tr('web.discover.searchBooks'),
  people: () => tr('web.discover.searchPeople'),
};
const HIDE_KEY = 'vibe.discover.hideAvailable';
const keyOf = (r: DiscoverResult) => `${r.mediaType}:${r.tmdbId}`;
const isArr = (tab: DiscoverTab): tab is 'music' | 'books' => tab === 'music' || tab === 'books';

export default function DiscoverScreen() {
  const t = useTheme();
  const api = useApi();
  const caps = useCapabilities();
  const { user } = useSession();
  const manager = canManageRequests(user);
  const bottom = useTabBarSpace();
  const isTab = useVisibleTabs()('discover');
  // Pressing the open Discover tab again scrolls back to the top (start page or results grid; one is shown at a time).
  const homeScrollRef = useTabScrollRef<ScrollViewInstance>();
  const gridRef = useTabScrollRef<FlatList<DiscoverResult>>();
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const [tab, setTab] = useState<DiscoverTab>('all');
  const [listKey, setListKey] = useState<string | null>(null);
  const [listTitle, setListTitle] = useState('');
  const [hide, setHide] = useState(false);
  const [opts, setOpts] = useState<RequestOptions | null>(null);
  const [selected, setSelected] = useState<DiscoverResult | null>(null);

  const [sliders, setSliders] = useState<DiscoverSlider[] | null>(null);
  const [slidersError, setSlidersError] = useState<unknown>(null);
  const [genres, setGenres] = useState<DiscoverGenres | null>(null);
  const [people, setPeople] = useState<DiscoverPersonHit[] | null>(null);

  const [results, setResults] = useState<DiscoverResult[]>([]);
  const [page, setPage] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [retry, setRetry] = useState(0);
  /** Pull-to-refresh on the start page: shown until the sliders reload settles. */
  const [refreshing, setRefreshing] = useState(false);
  const reqId = useRef(0);

  // Android Back matches the header's back button: close a "See all" list, else (Discover opened from More, not a
  // tab) go back to the tab it was opened from (else More) rather than the tab router's jump to Home.
  const goBack = useCallback(() => router.navigate(tabHref(backFromTab('discover') ?? 'more') as never), []);
  useFocusEffect(
    useCallback(() => {
      if (t.isTV || (isTab && !listKey)) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (listKey) setListKey(null);
        else goBack();
        return true;
      });
      return () => sub.remove();
    }, [t.isTV, isTab, listKey, goBack]),
  );

  useEffect(() => {
    void AsyncStorage.getItem(HIDE_KEY).then((v) => v === '1' && setHide(true)).catch(() => undefined);
  }, []);
  const toggleHide = () => {
    setHide((v) => {
      void AsyncStorage.setItem(HIDE_KEY, v ? '0' : '1').catch(() => undefined);
      return !v;
    });
  };

  useEffect(() => {
    if (!caps.requests) return;
    api.requestOptions().then(setOpts).catch(() => setOpts(null));
  }, [api, caps.requests, retry]);
  const tabs = useMemo(() => discoverTabs(opts, caps.pluginKinds, caps.requests), [opts, caps.pluginKinds, caps.requests]);
  const tmdbOn = opts?.tmdb !== false;
  /** Whether a tab has its request grid (TMDB, Lidarr, Readarr) under what plugins add. */
  const requestGrid = (x: DiscoverTab) => caps.requests && (x === 'music' ? !!opts?.music : x === 'books' ? !!opts?.books : tmdbOn);
  /** What plugins add to this tab (played here): songs, films, episodes. */
  const tabKinds = listKey ? [] : pluginKindsFor(tab, caps.pluginKinds);
  /** A tab that is plugins only: no request grid below. */
  const pluginTab = tabKinds.length > 0 && !requestGrid(tab);
  useEffect(() => {
    if (!tabs.includes(tab)) setTab(tabs[0] ?? 'all');
  }, [tabs, tab]);

  // Debounce typing; typing leaves a "See all" list.
  useEffect(() => {
    const timer = setTimeout(() => setTerm(q.trim()), 400);
    return () => clearTimeout(timer);
  }, [q]);

  const home = caps.requests && tab === 'all' && !term && !listKey && tmdbOn;
  const gridMode = caps.requests && !home && tab !== 'people' && (!isArr(tab) || !!term) && requestGrid(tab);

  // Start page: sliders + genres.
  useEffect(() => {
    if (!home) return;
    let alive = true;
    setSlidersError(null);
    seerr(api)
      .sliders(hide)
      .then((s) => alive && setSliders(s))
      .catch((e) => alive && setSlidersError(e))
      .finally(() => alive && setRefreshing(false));
    if (!genres) seerr(api).genres().then((g) => alive && setGenres(g)).catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, home, hide, retry]);

  // People search.
  useEffect(() => {
    if (tab !== 'people' || !term) return setPeople(null);
    const ctrl = new AbortController();
    setPeople(null);
    seerr(api)
      .people(term, ctrl.signal)
      .then(setPeople)
      .catch(() => !ctrl.signal.aborted && setPeople([]));
    return () => ctrl.abort();
  }, [api, tab, term]);

  const fetchPage = useCallback(
    async (p: number, signal?: AbortSignal) => {
      if (listKey) {
        const r = await seerr(api).list(listKey, p, hide);
        setListTitle(r.title);
        return r;
      }
      if (isArr(tab)) return p === 1 ? seerr(api).searchArr(tab, term, signal) : { results: [], page: p, totalPages: 1 };
      return seerr(api).search({ q: term || undefined, type: tab === 'people' ? 'all' : tab, page: p, ...(hide ? { hideAvailable: true } : {}) }, signal);
    },
    [api, listKey, tab, term, hide],
  );

  // First page whenever the list, search, tab or the hide switch changes.
  useEffect(() => {
    if (!gridMode) return;
    const ctrl = new AbortController();
    const id = ++reqId.current;
    setResults([]);
    setLoading(true);
    setError(null);
    setMoreError(null);
    fetchPage(1, ctrl.signal)
      .then((r) => {
        if (id !== reqId.current) return;
        setResults(r.results);
        setPage(r.page || 1);
        setTotalPages(r.totalPages || 1);
      })
      .catch((e) => {
        if (ctrl.signal.aborted || id !== reqId.current) return;
        setError(e);
      })
      .finally(() => id === reqId.current && setLoading(false));
    return () => ctrl.abort();
  }, [fetchPage, gridMode, retry]);

  const loadMore = useCallback(
    (force = false) => {
      if (!gridMode || loading || loadingMore || page >= totalPages || page >= 50 || (moreError && !force)) return;
      const id = reqId.current;
      setMoreError(null);
      setLoadingMore(true);
      fetchPage(page + 1)
        .then((r) => {
          if (id !== reqId.current) return;
          setResults((prev) => {
            const seen = new Set(prev.map(keyOf));
            return [...prev, ...r.results.filter((x) => !seen.has(keyOf(x)))];
          });
          setPage(r.page || page + 1);
          setTotalPages(r.totalPages || 1);
        })
        .catch((e) => id === reqId.current && setMoreError(e))
        .finally(() => setLoadingMore(false));
    },
    [gridMode, loading, loadingMore, page, totalPages, moreError, fetchPage],
  );

  const update = useCallback((r: DiscoverResult, patch: Partial<DiscoverResult>) => {
    const k = keyOf(r);
    const apply = (x: DiscoverResult) => (keyOf(x) === k ? { ...x, ...patch } : x);
    setResults((prev) => prev.map(apply));
    setSliders((prev) => prev?.map((s) => ({ ...s, results: s.results.map(apply) })) ?? prev);
    setSelected((s) => (s && keyOf(s) === k ? { ...s, ...patch } : s));
  }, []);
  const onPress = useCallback((r: DiscoverResult) => {
    if (r.availableItemId && !r.partiallyAvailable) router.push(`/item/${r.availableItemId}` as never);
    else setSelected(r);
  }, []);
  const onRequested = useCallback((r: DiscoverResult, req: MediaRequest) => update(r, { requestId: req.id, requestStatus: req.status, availableItemId: req.itemId ?? r.availableItemId }), [update]);
  const openRequests = useCallback(() => {
    setSelected(null);
    router.push('/requests' as never);
  }, []);
  const openList = (key: string) => {
    setListTitle('');
    setQ('');
    setTerm('');
    setTab('all');
    setListKey(key);
  };

  const gap = t.card.gap;
  const avail = t.width - t.space.gutter * 2;
  // TV keeps its seven columns.
  const cols = t.isTV ? 7 : gridColumns(avail, t.card.posterWidth, gap);
  const cardW = gridCardWidth(avail, cols, gap);
  const anchor = useGridAnchor(gridRef, cols, error ? 0 : results.length, fetchPage);

  if (!caps.discover) {
    return (
      <Screen padTop={!t.isTV}>
        <EmptyState icon="compass-outline" title={tr('app.discover.discoverIsOff')} message={tr('app.discover.yourServerDoesntTake')} />
      </Screen>
    );
  }

  const rowCardW = t.isTV ? t.card.posterWidth : Math.min(t.card.posterWidth, 128);
  const errInfo = error ? describeRequestError(error) : null;
  const blocked = !caps.pluginKinds.length && opts?.permissions && !opts.movies && !opts.shows && !opts.music && !opts.books;

  const controls = (
    <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm, paddingBottom: t.space.sm }}>
      {!manager && caps.requests ? <QuotaPills quotas={opts?.quotas} /> : null}
      <Input
        value={q}
        onChangeText={(v) => {
          setQ(v);
          if (listKey) setListKey(null);
        }}
        placeholder={pluginTab ? tr(tab === 'music' ? 'web.discover.searchSongs' : 'web.discover.searchToPlay') : PLACEHOLDER[tab]()}
        icon="search"
        autoCorrect={false}
        returnKeyType="search"
        onSubmitEditing={() => Keyboard.dismiss()}
        clearButtonMode="while-editing"
        accessibilityLabel={tr('web.discover.searchTitlesToRequest')}
      />
      {tabs.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm }} accessibilityLabel={tr('web.discover.mediaType')}>
          {tabs.map((k) => (
            <Chip
              key={k}
              label={TAB_LABEL[k]()}
              selected={tab === k && !listKey}
              onPress={() => {
                setTab(k);
                setListKey(null);
              }}
            />
          ))}
        </ScrollView>
      ) : null}
      {!isArr(tab) && tab !== 'people' ? (
        <View style={{ marginHorizontal: -t.space.gutter }}>
          <SettingRow icon="eye-off-outline" label={tr('web.discover.hideWhatsInThe')} toggle={hide} onToggle={toggleHide} />
        </View>
      ) : null}
      {listKey ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <Button icon="arrow-back" variant="ghost" size="sm" label={tr('web.discover.backToDiscover')} onPress={() => setListKey(null)} />
        </View>
      ) : null}
    </View>
  );

  const header = (
    <ScreenHeader
      title={listKey ? listTitle || tr('nav.discover') : tr('nav.discover')}
      back={!isTab || !!listKey}
      onBack={listKey ? () => setListKey(null) : goBack}
      right={<Button label={manager ? tr('admin.branding.requests') : tr('web.requests.myRequests')} icon="list-outline" size="sm" variant="secondary" onPress={openRequests} />}
    />
  );

  const personCard = (p: DiscoverPersonHit) => (
    <Focusable key={p.id} onPress={() => router.push(`/person/${p.id}` as never)} accessibilityLabel={p.name} style={{ width: cardW }}>
      <View style={{ width: cardW, height: Math.round(cardW * 1.5), borderRadius: t.radius, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        {p.profileUrl ? <Img path={p.profileUrl} width={cardW} style={{ width: '100%', height: '100%' }} /> : <Icon name="person-outline" size={28} color={t.colors.textMuted} />}
      </View>
      <T variant="small" weight="600" numberOfLines={1} style={{ marginTop: 4 }}>
        {p.name}
      </T>
      {p.knownFor ? (
        <T variant="caption" tone="muted" numberOfLines={1}>
          {p.knownFor}
        </T>
      ) : null}
    </Focusable>
  );

  const body = () => {
    if (blocked) return <EmptyState icon="lock-closed-outline" title={tr('web.discover.youCantRequestTitles')} message={tr('web.discover.askYourServerAdmin')} />;
    if (home)
      return (
        <ScrollView
          ref={homeScrollRef}
          contentContainerStyle={{ paddingBottom: bottom }}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            t.isTV ? undefined : (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  setRefreshing(true);
                  setRetry((n) => n + 1);
                }}
                tintColor={t.colors.primary}
              />
            )
          }
        >
          {controls}
          {tabKinds.length ? <PluginDiscoverSection term="" kinds={tabKinds} standalone={false} /> : null}
          {slidersError && !sliders ? (
            <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
              <ErrorBanner error={slidersError} />
              <Button label={tr('web.discover.tryAgain')} icon="refresh" variant="secondary" onPress={() => setRetry((n) => n + 1)} />
            </View>
          ) : !sliders ? (
            <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />
          ) : (
            sliders
              .filter((s) => s.results.length)
              .map((s) => (
                <View key={s.key} style={{ marginBottom: t.space.lg }}>
                  <RowHeader title={s.title} onSeeAll={['watchlist', 'recently-added', 'recently-requested'].includes(s.key) ? undefined : () => openList(s.key)} />
                  <FlatList
                    horizontal
                    data={s.results}
                    keyExtractor={keyOf}
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap }}
                    renderItem={({ item }) => <DiscoverCard result={item} width={rowCardW} onPress={onPress} />}
                  />
                </View>
              ))
          )}
          {genres ? (
            <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm, marginBottom: t.space.lg }}>
              <T variant="heading">{tr('web.discover.movieGenres')}</T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.xs }}>
                {genres.movie.map((g) => (
                  <Chip key={g.id} label={g.name} onPress={() => openList(`movie-genre-${g.id}`)} />
                ))}
              </View>
              <T variant="heading" style={{ marginTop: t.space.sm }}>
                {tr('web.discover.showGenres')}
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.xs }}>
                {genres.show.map((g) => (
                  <Chip key={g.id} label={g.name} onPress={() => openList(`show-genre-${g.id}`)} />
                ))}
              </View>
            </View>
          ) : null}
        </ScrollView>
      );
    if (tab === 'people')
      return (
        <ScrollView contentContainerStyle={{ paddingBottom: bottom }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {controls}
          {!term ? (
            <EmptyState icon="people-outline" title={tr('web.discover.findPeople')} message={tr('web.discover.searchForAnActor')} />
          ) : !people ? (
            <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />
          ) : !people.length ? (
            <EmptyState icon="search-outline" title={tr('web.discover.nobodyFoundForDebounced', { debounced: term })} />
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, paddingHorizontal: t.space.gutter, rowGap: t.space.lg }}>{people.map(personCard)}</View>
          )}
        </ScrollView>
      );
    if (pluginTab || (tabKinds.length && isArr(tab)))
      return (
        <ScrollView contentContainerStyle={{ paddingBottom: bottom }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
          {controls}
          <PluginDiscoverSection term={term} kinds={tabKinds} standalone={pluginTab} />
          {!pluginTab && term ? (
            <View style={{ gap: t.space.sm }}>
              <T variant="heading" style={{ paddingHorizontal: t.space.gutter }}>{tr('web.discover.toRequest')}</T>
              {errInfo ? (
                <EmptyState icon={errInfo.icon} title={errInfo.title} message={errInfo.message} action={tr('web.discover.tryAgain')} onAction={() => setRetry((n) => n + 1)} />
              ) : loading ? (
                <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.md }} />
              ) : results.length ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, paddingHorizontal: t.space.gutter, rowGap: t.space.lg }}>
                  {results.map((r) => <DiscoverCard key={keyOf(r)} result={r} width={cardW} onPress={onPress} />)}
                </View>
              ) : (
                <T tone="muted" style={{ paddingHorizontal: t.space.gutter }}>{tr('web.discover.nothingFoundFor', { debounced: term })}</T>
              )}
            </View>
          ) : null}
        </ScrollView>
      );
    if (isArr(tab) && !term)
      return (
        <ScrollView contentContainerStyle={{ paddingBottom: bottom }} keyboardShouldPersistTaps="handled">
          {controls}
          <EmptyState
            icon={tab === 'music' ? 'musical-notes-outline' : 'book-outline'}
            title={tab === 'music' ? tr('web.discover.findMusicToRequest') : tr('web.discover.findBooksToRequest')}
            message={tab === 'music' ? tr('web.discover.searchForAnArtist') : tr('web.discover.searchForABook')}
          />
        </ScrollView>
      );
    return (
      <FlatList
        ref={gridRef}
        key={cols}
        data={errInfo ? [] : results}
        keyExtractor={keyOf}
        numColumns={cols}
        renderItem={({ item }) => <DiscoverCard result={item} width={cardW} onPress={onPress} />}
        columnWrapperStyle={{ gap, paddingHorizontal: t.space.gutter }}
        contentContainerStyle={{ paddingBottom: bottom, rowGap: t.space.lg }}
        onEndReached={() => loadMore()}
        onEndReachedThreshold={0.6}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        removeClippedSubviews={!t.isTV}
        {...anchor}
        ListHeaderComponent={
          <>
            {controls}
            {tabKinds.length ? <PluginDiscoverSection key={tab} term={term} kinds={tabKinds} standalone={false} /> : null}
            {!loading && results.length && !listKey ? (
              <T variant="heading" style={{ paddingHorizontal: t.space.gutter, marginBottom: t.space.xs }}>
                {term ? tr('web.discover.resultsForDebounced', { debounced: term }) : tr('web.discover.trendingThisWeek')}
              </T>
            ) : null}
          </>
        }
        ListEmptyComponent={
          errInfo ? (
            <EmptyState icon={errInfo.icon} title={errInfo.title} message={errInfo.message} action={tr('web.discover.tryAgain')} onAction={() => setRetry((n) => n + 1)} />
          ) : loading ? (
            <ActivityIndicator color={t.colors.primary} style={{ marginTop: t.space.xl }} />
          ) : (
            <EmptyState
              icon="sad-outline"
              title={term ? tr('web.discover.nothingFoundFor', { debounced: term }) : tr('web.discover.nothingHereRightNow')}
              message={isArr(tab) ? tr('web.discover.tryADifferentSpelling') : tr('web.discover.tryADifferentTitle')}
            />
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator color={t.colors.primary} style={{ marginVertical: t.space.lg }} />
          ) : moreError ? (
            <View style={{ gap: t.space.sm, marginTop: t.space.md, paddingHorizontal: t.space.gutter }}>
              <ErrorBanner error={moreError} />
              <Button label={tr('admin.activity.loadMore')} icon="refresh" variant="secondary" onPress={() => loadMore(true)} />
            </View>
          ) : undefined
        }
      />
    );
  };

  return (
    <Screen padTop={!t.isTV}>
      {header}
      {body()}
      <RequestSheet result={selected} onClose={() => setSelected(null)} onRequested={onRequested} onOpenRequests={openRequests} onChange={update} manager={manager} />
    </Screen>
  );
}
