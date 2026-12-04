import { ScrollView, View } from 'react-native';
import type { Item, UserItemData } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { MediaCard } from '@/components/MediaCard';
import { Loading } from '@/components/States';
import { useTheme } from '@/theme';
import { useBleed } from '@/components/Screen';
import { bleedScroll } from '@/utils/bleed';
import { openItem } from '@/utils/nav';
import { ActionBar, DetailBackdrop, Overview, TVDetailBackground, TitleBlock, useUserDataActions } from './common';
import { playOrOpen } from '@/components/Hero';
import { useStackBottomSpace } from '@/components/StackSpace';

export function CollectionDetail({ item, onUserData }: { item: Item; onUserData: (ud: UserItemData) => void }) {
  const t = useTheme();
  const bleed = bleedScroll(useBleed());
  const bottomSpace = useStackBottomSpace(t.space.xxl * 2);
  // Smart collections keep the order their rules define.
  const children = useQuery(`children:${item.id}`, (api) => api.children(item.id, item.smart ? { limit: 500 } : { sort: 'releaseDate', order: 'asc', limit: 500 }));
  const { togglePlayed, toggleFavorite, setRating } = useUserDataActions(item, onUserData);
  const list = children.data?.items ?? [];
  const firstUnplayed = list.find((i) => !i.userData.played) ?? list[0];
  const cols = t.isTV ? 6 : t.wide ? 5 : 3;
  const w = Math.floor((t.width - t.space.gutter * 2 - t.card.gap * (cols - 1)) / cols);

  const header = (
    <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.md, marginTop: t.isTV ? t.height * 0.25 : -t.space.xxl, marginBottom: t.space.xl, maxWidth: t.isTV ? t.width * 0.6 : undefined }}>
      <TitleBlock item={item} />
      <ActionBar item={item} onPlay={firstUnplayed ? () => playOrOpen(firstUnplayed) : undefined} togglePlayed={togglePlayed} toggleFavorite={toggleFavorite} onRate={setRating} playlistItems={async () => list.map((c) => c.id)} />
      <Overview text={item.overview} />
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {t.isTV ? <TVDetailBackground item={item} /> : null}
      <ScrollView style={bleed.style} contentContainerStyle={[bleed.contentContainerStyle, { paddingBottom: bottomSpace }]}>
        {!t.isTV ? <DetailBackdrop item={item} height={Math.round(Math.min(t.width * 0.7, t.height * 0.45))} /> : null}
        {header}
        {children.loading && !list.length ? <Loading /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.card.gap, rowGap: t.space.lg, paddingHorizontal: t.space.gutter }}>
          {list.map((c) => (
            <MediaCard key={c.id} item={c} width={w} onPress={openItem} />
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
