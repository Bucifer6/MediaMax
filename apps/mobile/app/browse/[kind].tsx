/** Playlists or Collections as a grid (More → Playlists / Collections on phones; the Library tab has them as rows). */
import { useLocalSearchParams } from 'expo-router';
import { FlatList, RefreshControl } from 'react-native';
import type { Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { MediaCard } from '@/components/MediaCard';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { EmptyState, ErrorState, Loading } from '@/components/States';
import { useTheme } from '@/theme';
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
  const avail = t.width - t.space.gutter * 2;
  const base = playlists ? t.card.squareSize : t.card.posterWidth;
  const cols = Math.max(2, Math.floor((avail + t.card.gap) / (base + t.card.gap)));
  const cardW = Math.floor((avail - t.card.gap * (cols - 1)) / cols);
  const title = playlists ? tr('nav.playlists') : tr('nav.collections');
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
        <FlatList
          key={cols}
          data={q.data}
          numColumns={cols}
          keyExtractor={(i) => i.id}
          columnWrapperStyle={{ gap: t.card.gap }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, gap: t.space.md, paddingTop: t.space.sm }}
          refreshControl={t.isTV ? undefined : <RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} tintColor={t.colors.primary} />}
          renderItem={({ item, index }) => <MediaCard item={item} width={cardW} variant={playlists ? 'square' : 'poster'} hasTVPreferredFocus={index === 0} />}
        />
      )}
    </Screen>
  );
}
