/** Playlists or Collections as a grid (More → Playlists / Collections on phones; the Library tab has them as rows). */
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, ScrollView } from 'react-native';
import type { Item, PlaylistKind } from '@/api/types';
import { Chip } from '@/components/Chip';
import { groupByKind, playlistKindLabel } from '@/utils/playlist';
import { useQuery } from '@/api/useQuery';
import { MediaCard } from '@/components/MediaCard';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTheme } from '@/theme';
import { cardGrid } from '@/theme/grid';
import { useGridAnchor } from '@/components/useGridAnchor';
import { t as tr } from '@/i18n';

export default function BrowseScreen() {
  const t = useTheme();
  const { kind } = useLocalSearchParams<{ kind: string }>();
  const playlists = kind === 'playlists';
  const bottom = useStackBottomSpace(t.space.xxl * 2);
  // Own playlists first, then the ones shared by others (as the Library tab lists them).
  const q = useQuery(playlists ? 'browse:playlists' : 'collections', async (api) =>
    playlists ? [...(await api.playlists()), ...(await api.playlists('shared').catch(() => [] as Item[]))] : api.collections(),
  );
  const { cols, cardWidth: cardW } = cardGrid(t.width - t.space.gutter * 2, playlists ? t.card.squareSize : t.card.posterWidth, t.card.gap, { tv: t.isTV });
  const title = playlists ? tr('nav.playlists') : tr('nav.collections');
  // Playlists are kept apart by what they hold: a chip per kind there is (none when they are all one kind).
  const groups = useMemo(() => (playlists ? groupByKind(q.data ?? []) : []), [playlists, q.data]);
  const [picked, setPicked] = useState<PlaylistKind | null>(null);
  const shownKind = groups.find(([k]) => k === picked)?.[0] ?? groups[0]?.[0] ?? null;
  const shown = playlists && shownKind ? groups.find(([k]) => k === shownKind)![1] : q.data ?? [];
  const listRef = useRef<FlatList<Item>>(null);
  const anchor = useGridAnchor(listRef, cols, shown.length, shownKind);
  return (
    <Screen>
      <ScreenHeader title={title} />
      {q.loading && !q.data ? (
        <Loading />
      ) : q.error && !q.data ? (
        <ErrorState error={q.error} onRetry={q.refresh} />
      ) : !q.data?.length ? (
        <EmptyState icon={playlists ? 'list-outline' : 'albums-outline'} title={tr('home.nothingYet')} />
      ) : (
        <>
        {groups.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.space.sm, paddingVertical: t.space.xs }} accessibilityLabel={tr('playlist.kinds')}>
            {groups.map(([k], i) => (
              <Chip key={k} label={playlistKindLabel(k)} selected={k === shownKind} onPress={() => setPicked(k)} hasTVPreferredFocus={i === 0} />
            ))}
          </ScrollView>
        ) : null}
        <FlatList
          ref={listRef}
          key={cols}
          data={shown}
          numColumns={cols}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.md, paddingTop: t.space.sm }}
          refreshControl={t.isTV ? undefined : <RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={t.colors.primary} />}
          renderItem={({ item, index }) => <MediaCard item={item} width={cardW} variant={playlists ? 'square' : 'poster'} hasTVPreferredFocus={index === 0 && groups.length <= 1} />}
          {...anchor}
        />
        </>
      )}
    </Screen>
  );
}
