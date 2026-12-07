import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { FlatList, ScrollView, View } from 'react-native';
import type { Item, UserItemData } from '@/api/types';
import { invalidate, useQuery } from '@/api/useQuery';
import { Chip } from '@/components/Chip';
import { FocusGuide } from '@/tv';
import { Focusable } from '@/components/Focusable';
import { Img } from '@/components/Img';
import { MediaCard } from '@/components/MediaCard';
import { ProgressBar } from '@/components/ProgressBar';
import { ItemRow } from '@/components/Row';
import { ErrorState } from '@/components/States';
import { T } from '@/components/Text';
import { Icon } from '@/components/Icon';
import { useDownloads } from '@/state/downloads';
import { useApi, useSession } from '@/state/session';
import { useThemeSong } from '@/tv/ThemeSong';
import { prepareVideo } from '@/player/warmup';
import { SmartDownloadButton } from './SmartDownloadButton';
import { useTheme } from '@/theme';
import { useBleed } from '@/components/Screen';
import { bleedScroll } from '@/utils/bleed';
import { formatDuration, progressFraction } from '@/utils/format';
import { on } from '@/utils/events';
import { openItem, playItem } from '@/utils/nav';
import { EpisodeRatingsGrid, RatingChips, TraktComments } from './Community';
import { ActionBar, CastRow, DetailBackdrop, Overview, TVDetailBackground, TitleBlock, useUserDataActions } from './common';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export function ShowDetail({ show, initialSeasonId, onUserData }: { show: Item; initialSeasonId?: string; onUserData: (ud: UserItemData) => void }) {
  const t = useTheme();
  const bleed = bleedScroll(useBleed());
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const api = useApi();
  // TVs: the show's theme song plays quietly while this page is open (Settings › Playback › TV).
  useThemeSong(show);
  const seasons = useQuery(`children:${show.id}`, (a) => a.children(show.id, { sort: 'index', order: 'asc', limit: 200 }));
  const nextUp = useQuery(`next:${show.id}`, (a) => a.next(show.id));
  const similar = useQuery(`similar:${show.id}`, (a) => a.similar(show.id, 16), { staleMs: 300000 });
  const [seasonId, setSeasonId] = useState<string | undefined>(initialSeasonId);
  const seasonList = seasons.data?.items ?? [];

  useEffect(() => {
    if (seasonId || !seasonList.length) return;
    // Default to the season holding "next up", else the first non-specials season.
    const target = nextUp.data?.parentId && seasonList.find((s) => s.id === nextUp.data?.parentId);
    setSeasonId((target || seasonList.find((s) => (s.index ?? 0) > 0) || seasonList[0]).id);
  }, [seasonList, seasonId, nextUp.data]);

  const episodes = useQuery(seasonId ? `children:${seasonId}` : null, (a) => a.children(seasonId!, { sort: 'index', order: 'asc', limit: 500 }));
  const eps = episodes.data?.items ?? [];
  const { togglePlayed: togglePlayedRaw, toggleFavorite, toggleWatchlist, toggleNotInterested, setRating } = useUserDataActions(show, onUserData);

  // Watching an episode or marking the show / a season watched changes episode progress, season counts and next up,
  // none of which the show's own userdata event carries: re-fetch them (debounced) when that happens.
  const refreshers = useRef({ seasons: seasons.refresh, nextUp: nextUp.refresh, episodes: episodes.refresh });
  refreshers.current = { seasons: seasons.refresh, nextUp: nextUp.refresh, episodes: episodes.refresh };
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seasonIdsRef = useRef<string[]>([]);
  seasonIdsRef.current = seasonList.map((s) => s.id);
  const seasonIdRef = useRef(seasonId);
  seasonIdRef.current = seasonId;
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      // Other seasons' cached episode lists are stale too; they re-fetch when picked. Not the current one: invalidating
      // it would wake the mounted episodes query as well as the refresh below (two requests per progress event).
      for (const id of seasonIdsRef.current) if (id !== seasonIdRef.current) invalidate(`children:${id}`);
      const r = refreshers.current;
      void r.seasons();
      void r.nextUp();
      void r.episodes();
    }, 800);
  }, []);
  useEffect(() => () => { if (refreshTimer.current) clearTimeout(refreshTimer.current); }, []);
  const watchedIds = useRef(new Set<string>());
  watchedIds.current = new Set([show.id, ...seasonList.map((s) => s.id), ...eps.map((e) => e.id)]);
  useEffect(() => on('userdata', (e) => watchedIds.current.has(e.itemId) && scheduleRefresh()), [scheduleRefresh]);
  // Back from the player: progress events carry only the episode, and may have arrived while this page was hidden.
  const focusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focusedOnce.current) scheduleRefresh();
      focusedOnce.current = true;
    }, [scheduleRefresh]),
  );
  const togglePlayed = useCallback(async () => {
    await togglePlayedRaw();
    scheduleRefresh();
  }, [togglePlayedRaw, scheduleRefresh]);

  const next = useMemo(() => nextUp.data ?? eps.find((e) => !e.userData.played) ?? eps[0] ?? null, [nextUp.data, eps]);
  const nextP = next ? progressFraction(next) : 0;
  const nextPos = next?.userData.positionMs ?? 0;
  const nextResumable = nextPos > 0 && nextP < 0.95 && (nextPos > 30000 || nextP > 0.01);
  const playLabel = next ? `${nextResumable ? tr('common.resume') : tr('common.play')} S${next.parentIndex ?? '?'}E${next.index ?? '?'}` : tr('common.play');
  // Instant play: warm up the next-up episode while the show page is open.
  const { user } = useSession();
  useEffect(() => {
    if (nextUp.data) void prepareVideo(api, nextUp.data, user?.preferences);
  }, [api, nextUp.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Omit startMs so the server resumes from the authoritative DB position rather than a stale cached value.
  const play = next ? () => playItem(next.id) : undefined;

  const seasonChips = seasonList.length > 1 ? (
    <FocusGuide style={{ flexGrow: 0, flexShrink: 0 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingVertical: t.space.sm }}>
        {seasonList.map((s) => (
          <Chip key={s.id} label={s.title || tr('web.itemDetail.season', { index: s.index })} selected={s.id === seasonId} onPress={() => setSeasonId(s.id)} onFocus={t.isTV ? () => setSeasonId(s.id) : undefined} />
        ))}
      </ScrollView>
    </FocusGuide>
  ) : null;

  const actions = (
    <ActionBar
      item={show}
      onPlay={play}
      playOn={{ itemId: show.id, title: show.title }}
      playLabel={playLabel}
      togglePlayed={togglePlayed}
      toggleWatchlist={toggleWatchlist}
      toggleNotInterested={toggleNotInterested}
      toggleFavorite={toggleFavorite}
      downloadable={!!seasonId}
      downloadIds={eps.map((e) => e.id)}
      downloadItems={async () => (await api.children(seasonId!, { sort: 'index', order: 'asc', limit: 500 })).items}
      onRate={setRating}
      playlistItems={async () => (await api.items({ ancestorId: show.id, type: 'episode', sort: 'index', order: 'asc', limit: 2000 })).items.map((e) => e.id)}
      extra={<SmartDownloadButton show={show} />}
    />
  );

  // A season whose episodes failed to load said nothing at all (an empty strip): say so, with Try again.
  const episodesError = seasonId && episodes.error && !episodes.data ? <ErrorState error={episodes.error} onRetry={episodes.refresh} /> : null;

  if (t.isTV) {
    return (
      <View style={{ flex: 1 }}>
        <TVDetailBackground item={show} />
        <ScrollView contentContainerStyle={{ paddingBottom: t.space.xxl }}>
          <View style={{ minHeight: t.height * 0.6, justifyContent: 'flex-end', paddingHorizontal: t.space.gutter, paddingBottom: t.space.lg, gap: t.space.md, maxWidth: t.width * 0.62 }}>
            <TitleBlock item={show} />
            <Overview text={show.overview} />
            <RatingChips item={show} />
            {actions}
          </View>
          {seasonChips}
          {episodesError}
          <FlatList
            horizontal
            data={eps}
            keyExtractor={(e) => e.id}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.s(16) }}
            renderItem={({ item }) => <MediaCard item={item} variant="landscape" onPress={(e) => openItem(e)} />}
          />
          <EpisodeRatingsGrid showId={show.id} />
          <CastRow people={show.people} />
          <TraktComments item={show} />
          {similar.data?.length ? <ItemRow title={tr('item.moreLikeThis')} items={similar.data} /> : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <ScrollView style={bleed.style} contentContainerStyle={[bleed.contentContainerStyle, { paddingBottom: bottomSpace }]} showsVerticalScrollIndicator={false}>
      <DetailBackdrop item={show} height={Math.round(Math.min(t.width * 0.75, t.height * 0.5))} />
      <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.md, marginTop: -t.space.xxl, marginBottom: t.space.md }}>
        <TitleBlock item={show} />
        {actions}
        <Overview text={show.overview} />
        <RatingChips item={show} />
      </View>
      {seasonChips}
      {episodesError}
      <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.md, marginBottom: t.space.xl }}>
        {eps.map((e) => (
          <EpisodeRow key={e.id} ep={e} />
        ))}
      </View>
      <EpisodeRatingsGrid showId={show.id} />
      <CastRow people={show.people} />
      <TraktComments item={show} />
      {similar.data?.length ? <ItemRow title={tr('item.moreLikeThis')} items={similar.data} /> : null}
    </ScrollView>
  );
}

function EpisodeRow({ ep }: { ep: Item }) {
  const t = useTheme();
  const { user } = useSession();
  const downloads = useDownloads();
  const rec = downloads.get(ep.id);
  const p = progressFraction(ep);
  const w = t.wide ? 200 : 140;
  const h = Math.round((w * 9) / 16);
  // Spoiler protection: unwatched episodes keep their still blurred and their description hidden.
  const spoiler = !!user?.preferences.blurUnwatchedEpisodes && !ep.userData.played && p <= 0.01;
  return (
    <Focusable onPress={() => openItem(ep)} style={{ flexDirection: 'row', gap: t.space.md }}>
      <View style={{ width: w, height: h, borderRadius: t.shapeRadius(w, h), overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}>
        <Img path={ep.thumbUrl ?? ep.backdropUrl} width={w} style={{ width: '100%', height: '100%' }} blurRadius={spoiler ? 24 : undefined} />
        <Focusable onPress={() => playItem(ep.id, { startMs: p > 0.01 && p < 0.95 ? ep.userData.positionMs : 0 })} containerStyle={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={tr('item.playTitle', { title: ep.title })}>
          <View style={{ backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 999, padding: 8 }}>
            <Icon name="play" size={18} color="#fff" />
          </View>
        </Focusable>
        {p > 0 ? <ProgressBar value={p} style={{ position: 'absolute', left: 6, right: 6, bottom: 6 }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="small" weight="700" numberOfLines={2}>
          {ep.index != null ? `${ep.index}. ` : ''}
          {ep.title}
        </T>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <T variant="caption" tone="muted">
            {formatDuration(ep.durationMs)}
          </T>
          {ep.userData.played ? <Icon name="checkmark-circle" size={14} color={t.colors.primary} /> : null}
          {rec?.state === 'done' ? <Icon name="arrow-down-circle" size={14} color={t.colors.success} /> : null}
        </View>
        <T variant="caption" tone="muted" weight="400" numberOfLines={3} style={{ letterSpacing: 0 }}>
          {spoiler && ep.overview ? tr('app.showDetail.descriptionHiddenUntilYou') : ep.overview ?? ''}
        </T>
      </View>
    </Focusable>
  );
}
