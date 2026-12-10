import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import type { Item, Library } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { ItemRow, RowHeader } from '@/components/Row';
import { MadeForYouRow } from '@/components/MadeForYou';
import { SmartPlaylistSheet } from '@/components/SmartPlaylistSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTabBarSpace } from '@/components/TabBar';
import { T } from '@/components/Text';
import { useSession } from '@/state/session';
import { useAdvancedDj } from '@/state/dj';
import { mix, useTheme } from '@/theme';
import { LIBRARY_ICON } from '@/utils/library';
import { openDj, openItem } from '@/utils/nav';
import { t as tr } from '@/i18n';
import { groupByKind, playlistKindLabel } from '@/utils/playlist';

export default function LibrariesScreen() {
  const t = useTheme();
  const { features } = useSession();
  const advancedDj = useAdvancedDj();
  const bottom = useTabBarSpace();
  const libs = useQuery('libraries', (api) => api.libraries());
  const collections = useQuery('collections', (api) => api.collections());
  const playlists = useQuery('playlists', (api) => api.playlists());
  const made = useQuery('playlists:made', (api) => api.playlists('made'));
  const sharedBy = useQuery('playlists:shared', (api) => api.playlists('shared'));
  // The New releases card and, for new listeners, what unlocks the mixes (the playlists themselves come from `made`).
  const mfy = useQuery(features.music ? 'music:made-for-you' : null, (api) => api.madeForYou());
  const [smartSheet, setSmartSheet] = useState(false);

  const visible = useMemo(
    () =>
      (libs.data ?? [])
        .filter((l) => {
          if (l.type === 'music' && !features.music) return false;
          if (l.type === 'photos' && !features.photos) return false;
          if ((l.type === 'iptv-movies' || l.type === 'iptv-shows') && !features.iptvVod) return false;
          return true;
        })
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [libs.data, features],
  );

  if (libs.loading && !libs.data) return <Loading />;
  if (libs.error && !libs.data) return <ErrorState error={libs.error} onRetry={libs.refresh} />;

  const cols = t.isTV ? 4 : t.wide ? 3 : 2;
  const gap = t.card.gap;
  const tileW = (t.width - t.space.gutter * 2 - gap * (cols - 1)) / cols;

  return (
    <Screen padTop={!t.isTV}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: bottom }}
        refreshControl={t.isTV ? undefined : <RefreshControl refreshing={libs.refreshing} onRefresh={() => { void libs.refresh(); void collections.refresh(); void playlists.refresh(); void made.refresh(); void sharedBy.refresh(); void mfy.refresh(); }} tintColor={t.colors.primary} />}
      >
        <ScreenHeader
          title={tr('roulette.library')}
          back={false}
          right={
            <View style={{ flexDirection: 'row', gap: t.space.sm }}>
              {features.music && advancedDj ? <Button label="DJ" icon="disc-outline" size="sm" variant="secondary" onPress={() => openDj()} accessibilityLabel={tr('web.dj.djMode')} /> : null}
              {/* TV: permanent entry points for My List and Calendar (on phones they live in the tab bar's More). */}
              {t.isTV ? <Button label={tr('nav.myList')} icon="bookmark-outline" size="sm" variant="secondary" onPress={() => router.push('/my-list' as never)} /> : null}
              {t.isTV ? <Button label={tr('nav.calendar')} icon="calendar-outline" size="sm" variant="secondary" onPress={() => router.push('/calendar' as never)} /> : null}
              <Button label={tr('nav.podcasts')} icon="mic-outline" size="sm" variant="secondary" onPress={() => router.push('/podcasts' as never)} />
            </View>
          }
        />
        {!visible.length ? <EmptyState title={tr('admin.serverImport.noLibraries')} message={tr('app.libraries.yourAdministratorHasntShared')} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, paddingHorizontal: t.space.gutter, marginBottom: t.space.xl }}>
          {visible.map((lib, i) => (
            <LibraryTile key={lib.id} lib={lib} width={tileW} index={i} />
          ))}
          {/* Your DJ (it used to be a card on Home): a tile next to the libraries when there is music. */}
          {features.music && visible.some((l) => l.type === 'music') ? <YourDjTile width={tileW} index={visible.length} /> : null}
        </View>
        {collections.data?.length ? <ItemRow title={tr('nav.collections')} items={collections.data} variant="poster" /> : null}
        {/* Kept apart by what they hold: one row per kind (just "Your playlists" when they are all one kind). */}
        {playlists.data?.length ? (
          groupByKind(playlists.data as Item[]).map(([k, l], _i, all) => (
            <ItemRow key={k} title={all.length > 1 ? `${tr('web.playlist.yourPlaylists')} · ${playlistKindLabel(k)}` : tr('web.playlist.yourPlaylists')} items={l} variant="square" />
          ))
        ) : (
          <RowHeader title={tr('web.playlist.yourPlaylists')} />
        )}
        <View style={{ paddingHorizontal: t.space.gutter, marginTop: playlists.data?.length ? -t.space.sm : 0, marginBottom: t.space.lg }}>
          <Button label={tr('app.libraries.newSmartPlaylist')} icon="sparkles-outline" size="sm" variant="secondary" onPress={() => setSmartSheet(true)} />
        </View>
        <MadeForYouRow title={tr('web.playlist.madeForYou')} items={(made.data ?? []) as Item[]} newReleases={mfy.data?.newReleases} locked={mfy.data?.locked} />
        {groupByKind((sharedBy.data ?? []) as Item[]).map(([k, l], _i, all) => (
          <ItemRow key={k} title={all.length > 1 ? `${tr('web.playlist.sharedByOthers')} · ${playlistKindLabel(k)}` : tr('web.playlist.sharedByOthers')} items={l} variant="square" />
        ))}
      </ScrollView>
      <SmartPlaylistSheet visible={smartSheet} onClose={() => setSmartSheet(false)} onSaved={(pl) => { void playlists.refresh(); openItem(pl); }} />
    </Screen>
  );
}

function YourDjTile({ width, index }: { width: number; index: number }) {
  const t = useTheme();
  const height = Math.round(width * 0.56);
  const tint = index % 2 ? t.colors.accent : t.colors.primary;
  return (
    <Focusable
      onPress={() => router.push('/your-dj' as never)}
      ringRadius={t.radius}
      accessibilityLabel={tr('home.yourDj')}
      style={{ width, height, borderRadius: t.shapeRadius(width, height) > height / 2 ? height / 2 : t.radius, overflow: 'hidden' }}
    >
      <LinearGradient colors={[mix(tint, t.colors.surface, 0.25), mix(tint, t.colors.background, 0.75)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, padding: t.space.md, justifyContent: 'space-between' }}>
        <Icon name="disc" size={t.isTV ? t.s(34) : 28} color="#fff" />
        <View>
          <T variant="heading" color="#fff" numberOfLines={1}>
            {tr('home.yourDj')}
          </T>
          <T variant="caption" color="rgba(255,255,255,0.8)">
            {tr('app.libraries.aSetPickedFrom')}
          </T>
        </View>
      </LinearGradient>
    </Focusable>
  );
}

function LibraryTile({ lib, width, index }: { lib: Library; width: number; index: number }) {
  const t = useTheme();
  const height = Math.round(width * 0.56);
  const tint = index % 2 ? t.colors.accent : t.colors.primary;
  return (
    <Focusable
      onPress={() => router.push(`/library/${lib.id}` as never)}
      hasTVPreferredFocus={index === 0}
      ringRadius={t.radius}
      style={{ width, height, borderRadius: t.shapeRadius(width, height) > height / 2 ? height / 2 : t.radius, overflow: 'hidden' }}
    >
      <LinearGradient colors={[mix(tint, t.colors.surface, 0.25), mix(tint, t.colors.background, 0.75)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, padding: t.space.md, justifyContent: 'space-between' }}>
        <Icon name={LIBRARY_ICON[lib.type] ?? 'albums'} size={t.isTV ? t.s(34) : 28} color="#fff" />
        <View>
          <T variant="heading" color="#fff" numberOfLines={1}>
            {lib.name}
          </T>
          <T variant="caption" color="rgba(255,255,255,0.8)">
            {tr('admin.libraries.items', { count: lib.itemCount, value: lib.itemCount.toLocaleString() })}{lib.scanning ? ` ${tr('app.libraries.scanning')}` : ''}
          </T>
        </View>
      </LinearGradient>
    </Focusable>
  );
}
