import { LinearGradient } from 'expo-linear-gradient';
import { syncWatchNext } from '@/player/watchNext';
import { router } from 'expo-router';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HomeRow, Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Focusable } from '@/components/Focusable';
import { HeroCarousel, TVSpotlightBackground, TVSpotlightInfo } from '@/components/Hero';
import { MadeForYouRow } from '@/components/MadeForYou';
import { Icon } from '@/components/Icon';
import { BrandWordmark } from '@/components/BrandWordmark';
import { DecideChips } from '@/components/DecideChips';
import { Img } from '@/components/Img';
import type { CardVariant } from '@/components/MediaCard';
import { ChannelRow, ItemRow } from '@/components/Row';
import { NotificationBell } from '@/components/NotificationBell';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTabBarSpace } from '@/components/TabBar';
import { T } from '@/components/Text';
import { rowTitle, t as tr } from '@/i18n';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { useBleed } from '@/components/Screen';
import { useReduceMotion } from '@/components/useA11yPrefs';
import { focusTrailersOn } from '@/tv/trailerPlan';
import { bleedScroll } from '@/utils/bleed';
import { on } from '@/utils/events';
import { madeForYouVisible } from '@/utils/madeForYou';
import { useTabScrollRef } from '@/components/useTabScrollRef';
import type { ScrollViewInstance } from 'react-native';

const DEFAULT_TITLES: Record<string, string> = {
  get continue() { return tr('home.row.continue'); },
  get nextup() { return tr('home.row.nextup'); },
  get recent() { return tr('home.row.recent'); },
  get 'library-recent'() { return tr('home.row.recent'); },
  get favorites() { return tr('home.row.favorites'); },
  get 'live-now'() { return tr('home.row.liveNow'); },
  get 'favorite-channels'() { return tr('home.row.favoriteChannels'); },
  get recordings() { return tr('nav.recordings'); },
  get musicvideos() { return tr('home.row.musicVideos'); },
};

/** Continue watching / Next up stills are blurred when the viewer asked (spoiler protection). */
const spoilerRow = (row: HomeRow, blurNextUp: boolean | undefined) => !!blurNextUp && (row.type === 'continue' || row.type === 'nextup');

function variantFor(row: HomeRow): CardVariant {
  if (row.type === 'continue' || row.type === 'nextup') return 'landscape';
  return 'auto';
}

function seeAllFor(row: HomeRow): (() => void) | undefined {
  const l = row.link;
  if (!l) return undefined;
  if (l.page === 'watchlist') return () => router.push('/my-list' as never);
  if (l.page === 'calendar') return () => router.push('/calendar' as never);
  if (l.libraryId) {
    const q = new URLSearchParams();
    if (l.sort) q.set('sort', l.sort);
    if (l.genre) q.set('genre', l.genre);
    const qs = q.toString();
    return () => router.push(`/library/${l.libraryId}${qs ? `?${qs}` : ''}` as never);
  }
  if (l.itemId) return () => router.push(`/item/${l.itemId}` as never);
  return undefined;
}

export default function HomeScreen() {
  const t = useTheme();
  const caps = useCapabilities();
  // TVs get the lean Home (fewer rows and cards, so the D-pad stays smooth); phones and tablets the full one.
  const { data, error, loading, refresh, refreshing } = useQuery(t.isTV ? 'home-tv' : 'home', (api) => api.home(t.isTV ? 'tv' : undefined), { staleMs: 15000 });
  const api = useApi();
  // Android TV: mirror Continue watching / Next up on the system home screen's "Play Next" row.
  useEffect(() => {
    if (data?.rows) syncWatchNext(data.rows, api.baseUrl);
  }, [data, api]);

  // Live-refresh when playback state changes elsewhere (continue watching etc.).
  // Debounced: progress reports during playback can emit many events.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = on('userdata', () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 4000);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  const rows = useMemo(
    () =>
      (data?.rows ?? []).filter((r) => {
        if ((r.type === 'live-now' || r.type === 'favorite-channels') && !caps.liveTv) return false;
        if (r.type === 'recordings' && !caps.dvr) return false;
        if (r.type === 'madeforyou') return madeForYouVisible(r);
        return r.type === 'live-now' || r.type === 'favorite-channels' ? !!r.channels?.length : r.items.length > 0;
      }),
    [data, caps.liveTv, caps.dvr],
  );

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={refresh} />;
  if (!rows.length) return <EmptyState icon="film-outline" title={tr('home.nothingYet')} message={tr('app.tabs.onceYourLibrariesAre')} action={tr('admin.guideAdmin.refresh')} onAction={refresh} />;

  return t.isTV ? <TVHome rows={rows} /> : <PhoneHome rows={rows} refreshing={refreshing} onRefresh={refresh} />;
}

function PhoneHome({ rows, refreshing, onRefresh }: { rows: HomeRow[]; refreshing: boolean; onRefresh: () => void }) {
  const scrollRef = useTabScrollRef<ScrollViewInstance>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { branding, user } = useSession();
  const bottom = useTabBarSpace();
  const heroStyle = t.theme.heroStyle;
  const hero = heroStyle !== 'none' ? rows.find((r) => r.type === 'hero') : undefined;
  const logo = branding?.logoWideUrl ?? branding?.logoUrl;
  const bodyRows = useMemo(() => rows.filter((r) => r !== hero && r.type !== 'hero'), [rows, hero]);
  const seeAllMap = useMemo(() => new Map(bodyRows.map((r) => [r.id, seeAllFor(r)])), [bodyRows]);
  const goLive = useCallback(() => router.push('/(tabs)/live'), []);
  // The hero's artwork extends under the side safe areas; rows stay inside them.
  const sides = useBleed();
  const bleed = bleedScroll(sides);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scrollRef}
        style={bleed.style}
        contentContainerStyle={[bleed.contentContainerStyle, { paddingBottom: bottom, paddingTop: hero ? 0 : insets.top + 60 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.colors.primary} progressViewOffset={insets.top + 40} />}
        showsVerticalScrollIndicator={false}
      >
        {hero ? <HeroCarousel items={hero.items} style={heroStyle === 'static' ? 'static' : 'carousel'} /> : null}
        <DecideChips />
        {bodyRows.map((row) => (
          <Fragment key={row.id}>
            {row.type === 'live-now' || row.type === 'favorite-channels' ? (
              <ChannelRow title={rowTitle(row) || DEFAULT_TITLES[row.type]} channels={row.channels ?? []} onSeeAll={goLive} />
            ) : row.type === 'madeforyou' ? (
              <MadeForYouRow title={rowTitle(row) || tr('home.row.madeForYou')} items={row.items} newReleases={row.newReleases} locked={row.locked} />
            ) : (
              <ItemRow title={rowTitle(row) || DEFAULT_TITLES[row.type] || ''} items={row.items} variant={variantFor(row)} onSeeAll={seeAllMap.get(row.id)} spoiler={spoilerRow(row, user?.preferences.blurNextUp)} ranked={row.type === 'top10'} />
            )}
          </Fragment>
        ))}
        <Focusable onPress={() => router.push('/settings/home' as never)} accessibilityRole="button" style={{ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 10, paddingHorizontal: 16, marginTop: t.space.md }}>
          <Icon name="options-outline" size={18} color={t.colors.textMuted} />
          <T variant="small" tone="muted" weight="600">
            {tr('home.customizeHome')}
          </T>
        </Focusable>
      </ScrollView>
      {/* Floating translucent header */}
      <LinearGradient colors={[t.alpha(t.colors.background, 0.85), 'transparent']} pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: -sides.left, right: -sides.right, paddingTop: insets.top + 6, paddingBottom: 18, paddingLeft: t.space.gutter + sides.left, paddingRight: t.space.gutter + sides.right, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          {logo ? <Img path={logo} width={160} contentFit="contain" style={{ width: 140, height: 34 }} /> : <BrandWordmark name={branding?.serverName} width={140} textVariant="heading" />}
        </View>
        <NotificationBell />
        <Focusable onPress={() => router.push('/(tabs)/search')} style={{ padding: 8 }} accessibilityLabel={tr('nav.search')}>
          <Icon name="search" />
        </Focusable>
        <Focusable onPress={() => router.push('/(tabs)/settings')} style={{ padding: 4 }} accessibilityLabel={tr('settings.account')}>
          {user?.avatarUrl ? (
            <Img path={user.avatarUrl} width={32} style={{ width: 32, height: 32, borderRadius: 16 }} />
          ) : (
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.colors.primary, alignItems: 'center', justifyContent: 'center' }}>
              <T variant="small" weight="800" color={t.colors.primaryText}>
                {user?.displayName?.slice(0, 1).toUpperCase() ?? '?'}
              </T>
            </View>
          )}
        </Focusable>
      </LinearGradient>
    </View>
  );
}

function TVHome({ rows }: { rows: HomeRow[] }) {
  const t = useTheme();
  const { user } = useSession();
  const hero = rows.find((r) => r.type === 'hero');
  const firstItem = hero?.items[0] ?? rows.find((r) => r.items.length)?.items[0] ?? null;
  const [focused, setFocused] = useState<Item | null>(firstItem);
  const [userMoved, setUserMoved] = useState(false);
  const reduceMotion = useReduceMotion();
  // Focus trailers (Settings › Playback › TV): only for titles the viewer moved to, not the idle rotation.
  const trailerSound = !!user?.preferences.trailerSound;
  const trailer = useMemo(
    () => (userMoved && focusTrailersOn({ isTV: t.isTV, focusTrailers: user?.preferences.focusTrailers, reduceMotion }) ? { sound: trailerSound } : null),
    [userMoved, t.isTV, user?.preferences.focusTrailers, reduceMotion, trailerSound],
  );

  // Until the user moves focus, gently rotate the spotlight through the hero items.
  useEffect(() => {
    if (userMoved || !hero || hero.items.length < 2 || t.theme.heroStyle !== 'carousel') return;
    let i = 0;
    const timer = setInterval(() => {
      i = (i + 1) % hero.items.length;
      setFocused(hero.items[i]);
    }, 8000);
    return () => clearInterval(timer);
  }, [hero, userMoved, t.theme.heroStyle]);

  // Update the spotlight only once focus settles. Holding DOWN/RIGHT moves focus several times a
  // second, and each spotlight change swaps the full-screen backdrop; doing that per step makes the
  // native scroll stutter on Fire TV / Android TV sticks.
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (settle.current) clearTimeout(settle.current);
  }, []);
  // null: a card without an item (Made for you's New releases card) — the spotlight clears instead of going stale.
  const onFocusItem = useCallback((item: Item | null) => {
    if (settle.current) clearTimeout(settle.current);
    settle.current = setTimeout(() => {
      setUserMoved(true);
      setFocused(item);
    }, 300);
  }, []);
  const seeAll = useMemo(() => new Map(rows.map((r) => [r.id, seeAllFor(r)])), [rows]);
  // Continue watching / Next up come first, as on web (DESIGN.md principle 2): the Featured (hero) row follows them.
  const ordered = useMemo(() => {
    if (!hero) return rows;
    const rest = rows.filter((r) => r !== hero);
    let at = 0;
    while (at < rest.length && (rest[at].type === 'continue' || rest[at].type === 'nextup')) at++;
    return [...rest.slice(0, at), hero, ...rest.slice(at)];
  }, [rows, hero]);

  const spotlightHeight = Math.round(t.height * (t.theme.heroStyle === 'none' ? 0.3 : 0.42));
  return (
    <View style={{ flex: 1 }}>
      {t.theme.heroStyle !== 'none' ? <TVSpotlightBackground item={focused} trailer={trailer} /> : null}
      <ScrollView contentContainerStyle={{ paddingBottom: t.space.xxl }} showsVerticalScrollIndicator={false}>
        <TVSpotlightInfo item={t.theme.heroStyle === 'none' ? null : focused} height={spotlightHeight} />
        <DecideChips />
        {ordered.map((row, idx) =>
          row.type === 'live-now' || row.type === 'favorite-channels' ? (
            <ChannelRow key={row.id} title={rowTitle(row) || DEFAULT_TITLES[row.type]} channels={row.channels ?? []} />
          ) : row.type === 'madeforyou' ? (
            <MadeForYouRow key={row.id} title={rowTitle(row) || tr('home.row.madeForYou')} items={row.items} newReleases={row.newReleases} locked={row.locked} onFocusItem={onFocusItem} />
          ) : (
            <ItemRow
              key={row.id}
              title={row.type === 'hero' ? rowTitle(row) || tr('home.row.hero') : rowTitle(row) || DEFAULT_TITLES[row.type] || ''}
              items={row.items}
              variant={row.type === 'hero' ? 'landscape' : variantFor(row)}
              spoiler={spoilerRow(row, user?.preferences.blurNextUp)}
              ranked={row.type === 'top10'}
              onSeeAll={seeAll.get(row.id)}
              onFocusItem={onFocusItem}
              firstPreferred={idx === 0}
            />
          ),
        )}
      </ScrollView>
    </View>
  );
}
