import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Item, UserItemData } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { ItemRow } from '@/components/Row';
import { RecapCard } from '@/components/RecapCard';
import { useTheme } from '@/theme';
import { useBleed } from '@/components/Screen';
import { bleedScroll } from '@/utils/bleed';
import { OptionSheet } from '@/components/OptionSheet';
import { pickAudio, pickSubtitle } from '@/player/playerPrefs';
import { languageName, progressFraction } from '@/utils/format';
import { playItem, type TrackChoice } from '@/utils/nav';
import { prepareVideo } from '@/player/warmup';
import { useApi, useSession } from '@/state/session';
import { useThemeSong } from '@/tv/ThemeSong';
import { RatingChips, TraktComments } from './Community';
import { MoreSources } from './Sources';
import { ActionBar, CastRow, DetailBackdrop, Overview, ResumeInfo, TVDetailBackground, TitleBlock, useUserDataActions } from './common';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';

export function VideoDetail({ item, onUserData }: { item: Item; onUserData: (ud: UserItemData) => void }) {
  const t = useTheme();
  const bleed = bleedScroll(useBleed());
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  const similar = useQuery(item.type !== 'episode' ? `similar:${item.id}` : null, (api) => api.similar(item.id, 16), { staleMs: 300000 });
  const siblings = useQuery(item.type === 'episode' && item.parentId ? `children:${item.parentId}` : null, (api) => api.children(item.parentId!, { sort: 'index', order: 'asc', limit: 200 }));
  const extras = useQuery(item.type === 'movie' ? `extras:${item.id}` : null, (api) => api.extras(item.id), { staleMs: 300000 });
  // Editions / versions: "Director's Cut", "Extended", or 4K vs 1080p copies of the same movie.
  const versions = item.media ?? [];
  const [mediaId, setMediaId] = useState<string | undefined>(undefined);
  // Audio / subtitle chosen here (unset = the viewer's preferences); a different version has its own tracks.
  const [tracks, setTracks] = useState<TrackChoice>({});
  const [trackSheet, setTrackSheet] = useState<'audio' | 'subs' | null>(null);
  useEffect(() => setTracks({}), [item.id, mediaId]);
  const versionLabel = (m: (typeof versions)[number]) => [m.edition, m.resolutionLabel, m.hdr ? 'HDR' : null].filter(Boolean).join(' · ') || m.container?.toUpperCase() || tr('admin.updates.version');
  const { togglePlayed, toggleFavorite, toggleWatchlist, toggleNotInterested, setRating } = useUserDataActions(item, onUserData);
  const isMovie = item.type === 'movie';
  // Instant play: the server decides and starts the stream while the user reads the page.
  const api = useApi();
  const { user } = useSession();
  // TVs: the movie's theme song plays quietly while this page is open (Settings › Playback › TV).
  useThemeSong(item);
  useEffect(() => {
    void prepareVideo(api, item, user?.preferences, mediaId);
  }, [api, item.id, mediaId]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = progressFraction(item);
  const pos = item.userData.positionMs ?? 0;
  const resumable = pos > 0 && p < 0.95 && (pos > 30000 || p > 0.01);
  // Omit startMs on normal Play/Resume so the server always resumes from the authoritative DB position
  // (never overriding it with a stale cached 0); explicit "Start Over" passes restart: true.
  const play = () => playItem(item.id, { mediaId, ...chosenTracks() });
  const restart = resumable ? () => playItem(item.id, { restart: true, mediaId, ...chosenTracks() }) : undefined;

  const showLink =
    item.type === 'episode' && item.grandparentId ? (
      <Button icon="tv-outline" label={t.isTV ? tr('app.videoDetail.goToShow') : undefined} variant="secondary" size="lg" onPress={() => router.push(`/item/${item.grandparentId}` as never)} accessibilityLabel={tr('app.videoDetail.goToShow')} />
    ) : null;

  const actions = (
    <ActionBar item={item} onPlay={play} onRestart={restart} playLabel={resumable ? tr('common.resume') : tr('common.play')} togglePlayed={togglePlayed} toggleFavorite={toggleFavorite} toggleWatchlist={isMovie ? toggleWatchlist : undefined} toggleNotInterested={isMovie ? toggleNotInterested : undefined} downloadable extra={showLink} onRate={setRating} playlistItems playOn={{ itemId: item.id, positionMs: resumable ? item.userData.positionMs : undefined, title: item.title }} />
  );

  const versionPicker = versions.length > 1 ? (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }} accessibilityRole="radiogroup" accessibilityLabel={tr('admin.updates.version')}>
      {versions.map((m, i) => {
        const on = (mediaId ?? versions[0].id) === m.id;
        return <Button key={m.id} label={versionLabel(m) + (versions.filter((x) => versionLabel(x) === versionLabel(m)).length > 1 ? ` (${i + 1})` : '')} size="sm" variant={on ? 'primary' : 'secondary'} onPress={() => setMediaId(m.id)} accessibilityLabel={`${versionLabel(m)}${on ? tr('app.profileedit.selected') : ''}`} />;
      })}
    </View>
  ) : null;

  // Audio / subtitle pickers: "Automatic" names what the viewer's preferences pick, as the player would.
  const m = versions.find((x) => x.id === mediaId) ?? versions[0];
  const chosenTracks = (): TrackChoice => (tracks.audio != null || tracks.sub != null ? { ...tracks, from: m?.id } : {});
  const prefs = user?.preferences ?? {};
  const audioName = (a: NonNullable<typeof m>['audioStreams'][number]) =>
    [a.title || languageName(a.language), a.codec.toUpperCase(), a.channels >= 6 ? (a.channels >= 8 ? '7.1' : '5.1') : a.channels === 2 ? tr('settings.audio.stereo') : null].filter(Boolean).join(' · ');
  const subName = (x: NonNullable<typeof m>['subtitleStreams'][number]) => [x.title || languageName(x.language), x.forced ? tr('item.forced') : null].filter(Boolean).join(' · ');
  const autoAudio = m ? pickAudio(m.audioStreams, prefs, item.originalLanguage ?? null) ?? m.audioStreams.find((a) => a.default) ?? m.audioStreams[0] : undefined;
  const chosenAudio = m?.audioStreams.find((a) => a.index === tracks.audio);
  const autoSub = m ? pickSubtitle(m.subtitleStreams, prefs, (chosenAudio ?? autoAudio)?.language ?? null) : null;
  const chosenSub = typeof tracks.sub === 'number' ? m?.subtitleStreams.find((x) => x.index === tracks.sub) : undefined;
  const audioLabel = chosenAudio ? audioName(chosenAudio) : autoAudio ? tr('item.trackAutomatic', { track: audioName(autoAudio) }) : tr('settings.automatic');
  const subLabel = tracks.sub === 'off' ? tr('player.off') : chosenSub ? subName(chosenSub) : autoSub ? tr('item.trackAutomatic', { track: subName(autoSub) }) : tr('item.trackAutomaticOff');
  const trackPickers = m && (m.audioStreams.length > 1 || m.subtitleStreams.length > 0) ? (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }} accessibilityLabel={tr('item.tracks')}>
      {m.audioStreams.length > 1 ? <Button icon="volume-high-outline" label={tr('app.tracks.audioValue', { track: audioLabel })} size="sm" variant="secondary" onPress={() => setTrackSheet('audio')} /> : null}
      {m.subtitleStreams.length > 0 ? <Button icon="text-outline" label={tr('app.tracks.subtitlesValue', { track: subLabel })} size="sm" variant="secondary" onPress={() => setTrackSheet('subs')} /> : null}
      <OptionSheet<string>
        visible={trackSheet === 'audio'}
        title={tr('item.audio')}
        options={[{ key: 'auto', label: autoAudio ? tr('item.trackAutomatic', { track: audioName(autoAudio) }) : tr('settings.automatic'), selected: tracks.audio == null }, ...m.audioStreams.map((a) => ({ key: String(a.index), label: audioName(a), selected: tracks.audio === a.index }))]}
        onSelect={(k) => { setTracks((v) => ({ ...v, audio: k === 'auto' ? undefined : Number(k) })); setTrackSheet(null); }}
        onClose={() => setTrackSheet(null)}
      />
      <OptionSheet<string>
        visible={trackSheet === 'subs'}
        title={tr('settings.subtitles')}
        options={[
          { key: 'auto', label: autoSub ? tr('item.trackAutomatic', { track: subName(autoSub) }) : tr('item.trackAutomaticOff'), selected: tracks.sub == null },
          { key: 'off', label: tr('player.off'), selected: tracks.sub === 'off' },
          ...m.subtitleStreams.map((x) => ({ key: String(x.index), label: subName(x), selected: tracks.sub === x.index })),
        ]}
        onSelect={(k) => { setTracks((v) => ({ ...v, sub: k === 'auto' ? undefined : k === 'off' ? 'off' : Number(k) })); setTrackSheet(null); }}
        onClose={() => setTrackSheet(null)}
      />
    </View>
  ) : null;

  const below = (
    <>
      {extras.data?.length ? <ItemRow title={tr('item.extras')} items={extras.data} variant="landscape" /> : null}
      {siblings.data?.items.length ? <ItemRow title={item.parentTitle ?? tr('item.episodes')} items={siblings.data.items} variant="landscape" /> : null}
      <MoreSources item={item} />
      <CastRow people={item.people} />
      {item.type === 'movie' || item.type === 'episode' ? <TraktComments item={item} /> : null}
      {similar.data?.length ? <ItemRow title={tr('item.moreLikeThis')} items={similar.data} /> : null}
    </>
  );

  if (t.isTV) {
    return (
      <View style={{ flex: 1 }}>
        <TVDetailBackground item={item} />
        <ScrollView contentContainerStyle={{ paddingBottom: t.space.xxl }}>
          <View style={{ minHeight: t.height * 0.72, justifyContent: 'flex-end', paddingHorizontal: t.space.gutter, paddingBottom: t.space.xl, gap: t.space.md, maxWidth: t.width * 0.62 }}>
            <TitleBlock item={item} />
            <Overview text={item.overview} />
            <RatingChips item={item} />
            <ResumeInfo item={item} />
            {versionPicker}
            {trackPickers}
            {actions}
            {item.type === 'episode' ? <RecapCard itemId={item.id} /> : null}
          </View>
          {below}
        </ScrollView>
      </View>
    );
  }

  return (
    <ScrollView style={bleed.style} contentContainerStyle={[bleed.contentContainerStyle, { paddingBottom: bottomSpace }]} showsVerticalScrollIndicator={false}>
      <DetailBackdrop item={item} height={Math.round(Math.min(t.width * 0.75, t.height * 0.5))} />
      <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.md, marginTop: -t.space.xxl, marginBottom: t.space.xl }}>
        <TitleBlock item={item} />
        <ResumeInfo item={item} />
        {versionPicker}
        {trackPickers}
        {actions}
        {item.type === 'episode' ? <RecapCard itemId={item.id} /> : null}
        <Overview text={item.overview} />
        <RatingChips item={item} />
      </View>
      {below}
    </ScrollView>
  );
}
