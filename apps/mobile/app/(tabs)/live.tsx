import { router, useIsFocused } from 'expo-router';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, View } from 'react-native';
import type { Channel } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { subscribe } from '@/api/queryCache';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { FocusGuide } from '@/tv';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTabBarSpace } from '@/components/TabBar';
import { T } from '@/components/Text';
import { useApi, useCapabilities } from '@/state/session';
import { useTheme } from '@/theme';
import { formatTime, programProgress } from '@/utils/format';
import { playChannel } from '@/utils/nav';
import { t as tr } from '@/i18n';
import { useTabScrollRef } from '@/components/useTabScrollRef';

const PAGE = 100;
/** 'radio': the radio stations (a tuner's audio-only services); everything else lists TV channels. */
type Cat = 'all' | 'fav' | 'radio' | string;

export default function LiveScreen() {
  const scrollRef = useTabScrollRef<FlatList<Channel>>();
  const t = useTheme();
  const api = useApi();
  const caps = useCapabilities();
  const bottom = useTabBarSpace();
  const cats = useQuery('livetv:categories', (a) => a.categories(), { staleMs: 300000 });
  const [cat, setCat] = useState<Cat>('all');
  const radio = useQuery('livetv:radio-count', (a) => a.channels({ kind: 'radio', limit: 1, withEpg: false }).then((r) => r.total), { staleMs: 300000 });
  const hasRadio = (radio.data ?? 0) > 0;
  const [channels, setChannels] = useState<Channel[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const loadingMore = useRef(false);
  // Bumped by every category change / reload: a response for an older request must not land in the current list.
  const reqGen = useRef(0);
  const [now, setNow] = useState(() => Date.now());

  const query = useCallback(
    (offset: number) =>
      api.channels({
        categoryId: cat !== 'all' && cat !== 'fav' && cat !== 'radio' ? cat : undefined, favorite: cat === 'fav' ? true : undefined, limit: PAGE, offset, withEpg: true,
        kind: cat === 'radio' ? 'radio' : 'tv',
      }),
    [api, cat],
  );

  const reload = useCallback(async () => {
    const gen = ++reqGen.current;
    setError(null);
    try {
      const r = await query(0);
      if (gen !== reqGen.current) return;
      setChannels(r.items);
      setTotal(r.total);
    } catch (e) {
      if (gen === reqGen.current) setError(e as Error);
    } finally {
      if (gen === reqGen.current) {
        setLoading(false);
        setRefreshing(false);
        setNow(Date.now());
      }
    }
  }, [query]);

  useEffect(() => {
    // A new category starts from an empty list, not the previous category's channels.
    setChannels([]);
    setTotal(0);
    setLoading(true);
    void reload();
  }, [reload]);

  // Saving your own channel order (live/arrange) invalidates 'livetv:': list the channels again in the new order.
  useEffect(() => subscribe('livetv:channel-order', () => void reload()), [reload]);

  // Re-render progress bars every 30 s (rows are memoized, so `now` goes to them as a prop); refresh now/next every 5 min.
  // Only while this tab is in front (tabs stay mounted): on coming back, refresh at once if the last load is stale.
  const focused = useIsFocused();
  const lastLoad = useRef(Date.now());
  useEffect(() => {
    lastLoad.current = Date.now();
  }, [channels]);
  useEffect(() => {
    if (!focused) return;
    setNow(Date.now());
    if (Date.now() - lastLoad.current >= 300000) void reload();
    const a = setInterval(() => setNow(Date.now()), 30000);
    const b = setInterval(() => void reload(), 300000);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, [reload, focused]);

  const loadMore = async () => {
    if (loadingMore.current || channels.length >= total) return;
    loadingMore.current = true;
    const gen = reqGen.current;
    try {
      const r = await query(channels.length);
      if (gen !== reqGen.current) return;
      setChannels((prev) => [...prev, ...r.items.filter((c) => !prev.some((p) => p.id === c.id))]);
    } catch {
      /* the next scroll to the end tries this page again */
    } finally {
      loadingMore.current = false;
    }
  };

  const toggleFav = useCallback(
    async (c: Channel) => {
      const dropped = cat === 'fav' && c.favorite;
      setChannels((list) => (dropped ? list.filter((x) => x.id !== c.id) : list.map((x) => (x.id === c.id ? { ...x, favorite: !x.favorite } : x))));
      // One fewer favourite: otherwise the footer spinner (channels < total) never goes away.
      if (dropped) setTotal((n) => Math.max(0, n - 1));
      try {
        await api.setChannelFavorite(c.id, !c.favorite);
      } catch {
        void reload();
      }
    },
    [api, cat, reload],
  );

  // A tuner's own "Radio" group is the Radio chip.
  const categories = (cats.data ?? []).filter((c) => !c.hidden && !(hasRadio && /^radio$/i.test(c.name))).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  const categoryId = cat !== 'all' && cat !== 'fav' && cat !== 'radio' ? cat : undefined;

  return (
    <Screen padTop={!t.isTV}>
      <ScreenHeader
        title={tr('nav.liveTv')}
        back={false}
        right={t.isTV ? undefined : (
          <View style={{ flexDirection: 'row', gap: t.space.sm }}>
            <Button icon="grid-outline" label={t.isTV || t.wide ? tr('nav.guide') : undefined} variant="secondary" size="sm" onPress={() => router.push(`/live/guide${categoryId ? `?category=${categoryId}` : ''}` as never)} accessibilityLabel={tr('admin.guideAdmin.tvGuide')} />
            {caps.dvr ? <Button icon="recording-outline" label={t.isTV || t.wide ? tr('nav.recordings') : undefined} variant="secondary" size="sm" onPress={() => router.push('/live/recordings' as never)} accessibilityLabel={tr('nav.recordings')} /> : null}
            {t.wide ? <Button icon="apps-outline" label={tr('web.livePlayer.multiview')} variant="secondary" size="sm" onPress={() => router.push('/live/multiview' as never)} /> : null}
            <Button icon="swap-vertical-outline" label={t.wide ? tr('liveTv.arrange.button') : undefined} variant="secondary" size="sm" onPress={() => router.push('/live/arrange' as never)} accessibilityLabel={tr('liveTv.arrange.title')} />
          </View>
        )}
      />
      <FocusGuide style={{ flexGrow: 0, flexShrink: 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }}>
        <Chip label={tr('web.guide.allChannels')} selected={cat === 'all'} onPress={() => setCat('all')} hasTVPreferredFocus />
        <Chip label={tr('home.row.favorites')} icon="star" selected={cat === 'fav'} onPress={() => setCat('fav')} />
        {hasRadio ? <Chip label={tr('web.sourceForm.radio')} icon="radio-outline" selected={cat === 'radio'} onPress={() => setCat('radio')} /> : null}
        {categories.map((c) => (
          <Chip key={c.id} label={c.name} selected={cat === c.id} onPress={() => setCat(c.id)} />
        ))}
        {/* TV: Guide, Recordings and Multiview end the chip row (Left from them reaches the chips, not the top bar). */}
        {t.isTV ? <Chip label={tr('nav.guide')} icon="grid-outline" onPress={() => router.push(`/live/guide${categoryId ? `?category=${categoryId}` : ''}` as never)} /> : null}
        {t.isTV && caps.dvr ? <Chip label={tr('nav.recordings')} icon="recording-outline" onPress={() => router.push('/live/recordings' as never)} /> : null}
        {t.isTV ? <Chip label={tr('web.livePlayer.multiview')} icon="apps-outline" onPress={() => router.push('/live/multiview' as never)} /> : null}
        {t.isTV ? <Chip label={tr('liveTv.arrange.button')} icon="swap-vertical-outline" onPress={() => router.push('/live/arrange' as never)} /> : null}
      </ScrollView>
      </FocusGuide>

      {loading && !channels.length ? (
        <Loading />
      ) : error && !channels.length ? (
        <ErrorState
          error={error}
          onRetry={() => {
            // Show the spinner while retrying, not the "No channels" empty state.
            setLoading(true);
            void reload();
          }}
        />
      ) : !channels.length ? (
        <EmptyState icon="tv-outline" title={cat === 'fav' ? tr('app.live.noFavouritesYet') : cat === 'radio' ? tr('app.live.noRadioStations') : tr('admin.channels.noChannels')} message={cat === 'fav' ? tr('app.live.tapTheStarOn') : tr('app.live.yourAdministratorHasNot')} />
      ) : (
        <FlatList
          ref={scrollRef}
          data={channels}
          keyExtractor={(c) => c.id}
          extraData={now}
          renderItem={({ item }) => <ChannelListRow channel={item} onToggleFav={toggleFav} categoryId={categoryId} now={now} />}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.isTV ? t.space.sm : 2 }}
          onEndReached={loadMore}
          onEndReachedThreshold={1}
          initialNumToRender={14}
          windowSize={9}
          removeClippedSubviews={!t.isTV}
          refreshControl={t.isTV ? undefined : <RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void reload(); }} tintColor={t.colors.primary} />}
          ListFooterComponent={channels.length < total ? <ActivityIndicator color={t.colors.primary} style={{ margin: t.space.lg }} /> : undefined}
        />
      )}
    </Screen>
  );
}

const ChannelListRow = memo(function ChannelListRow({ channel, onToggleFav, categoryId, now: nowMs }: { channel: Channel; onToggleFav: (c: Channel) => void; categoryId?: string; now: number }) {
  const t = useTheme();
  // Between 5-minute reloads, a programme that has ended hands over to the one listed as next.
  const ended = !!channel.nowPlaying && new Date(channel.nowPlaying.end).getTime() <= nowMs;
  const handover = ended && !!channel.next && new Date(channel.next.start).getTime() <= nowMs;
  const now = handover ? channel.next : ended ? null : channel.nowPlaying;
  const upNext = handover ? null : channel.next;
  const logo = t.isTV ? t.s(80) : 56;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
      <Focusable
        onPress={() => playChannel(channel, { categoryId })}
        containerStyle={{ flex: 1 }}
        focusScale={t.isTV ? 1.02 : 1}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius, backgroundColor: t.isTV ? t.alpha(t.colors.surface, 0.7) : 'transparent' }}
      >
        <T variant="small" tone="muted" style={{ width: t.s(34), textAlign: 'right' }}>
          {channel.number ?? ''}
        </T>
        <View style={{ width: logo, height: logo * 0.66, borderRadius: t.radius / 2, backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center', padding: 4 }}>
          {channel.logoUrl ? <Img path={channel.logoUrl} width={logo} contentFit="contain" style={{ width: '100%', height: '100%' }} /> : <Icon name="tv-outline" color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <T weight="700" numberOfLines={1} style={{ flexShrink: 1 }}>
              {channel.name}
            </T>
            {channel.hasArchive ? <Icon name="time-outline" size={t.isTV ? t.s(16) : 13} color={t.colors.accent} /> : null}
          </View>
          {now ? (
            <>
              <T variant="small" tone="muted" numberOfLines={1}>
                {formatTime(now.start)} {now.title}
              </T>
              <ProgressBar value={programProgress(now, nowMs)} style={{ maxWidth: t.s(320) }} track={t.alpha(t.colors.text, 0.12)} />
            </>
          ) : (
            <T variant="small" tone="muted">
              {channel.categoryName ?? tr('web.guide.noGuideData')}
            </T>
          )}
          {upNext && (t.isTV || t.wide) ? (
            <T variant="caption" tone="muted" weight="500" numberOfLines={1}>
              {tr('web.livePlayer.next')} {formatTime(upNext.start)} {upNext.title}
            </T>
          ) : null}
        </View>
      </Focusable>
      <Focusable onPress={() => onToggleFav(channel)} ringRadius={999} style={{ padding: t.space.sm, borderRadius: 999 }} accessibilityLabel={channel.favorite ? tr('app.live.removeFavourite') : tr('app.live.addFavourite')}>
        <Icon name={channel.favorite ? 'star' : 'star-outline'} color={channel.favorite ? t.colors.warning : t.colors.textMuted} />
      </Focusable>
    </View>
  );
});
