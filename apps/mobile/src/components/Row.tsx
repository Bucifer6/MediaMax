import { memo, useCallback } from 'react';
import { FlatList, View } from 'react-native';
import type { Channel, Item } from '@/api/types';
import { useTheme } from '@/theme';
import { ChannelCard } from './ChannelCard';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { MediaCard, type CardVariant } from './MediaCard';
import { T } from './Text';
import { t as tr } from '@/i18n';

export function RowHeader({ title, onSeeAll }: { title: string; onSeeAll?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
      <T variant="heading" numberOfLines={1} style={{ flex: 1 }} accessibilityRole="header">
        {title}
      </T>
      {onSeeAll && !t.isTV ? (
        // paddingVertical 12 (cancelled by the negative margin) makes the touch target 44+ tall without moving the row.
        <Focusable onPress={onSeeAll} accessibilityRole="link" accessibilityLabel={`${tr('row.seeAll')}, ${title}`} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, marginVertical: -8, paddingLeft: 12 }}>
          <T variant="small" tone="primary" weight="700">
            {tr('row.seeAll')}
          </T>
          <Icon name="chevron-forward" size={16} color={t.ink.primary} />
        </Focusable>
      ) : null}
    </View>
  );
}

export const ItemRow = memo(function ItemRow({
  title,
  items,
  variant = 'auto',
  onSeeAll,
  onFocusItem,
  firstPreferred,
  spoiler,
}: {
  title: string;
  items: Item[];
  variant?: CardVariant;
  onSeeAll?: () => void;
  onFocusItem?: (i: Item) => void;
  firstPreferred?: boolean;
  /** Blur episode stills (spoiler protection). */
  spoiler?: boolean;
}) {
  const t = useTheme();
  const renderItem = useCallback(
    ({ item, index }: { item: Item; index: number }) => (
      <MediaCard item={item} variant={variant} onFocusItem={onFocusItem} hasTVPreferredFocus={firstPreferred && index === 0} spoiler={spoiler} />
    ),
    [variant, onFocusItem, firstPreferred, spoiler],
  );
  if (!items.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <RowHeader title={title} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={items}
        keyExtractor={(i) => i.id}
        renderItem={renderItem}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0 }}
        initialNumToRender={8}
        windowSize={5}
        removeClippedSubviews={!t.isTV}
        {...(onSeeAll && t.isTV
          ? {
              ListFooterComponent: (
                <Focusable onPress={onSeeAll} style={{ height: t.card.posterHeight * 0.6, paddingHorizontal: t.space.lg, justifyContent: 'center', alignItems: 'center', backgroundColor: t.colors.surfaceAlt, borderRadius: t.radius }}>
                  <Icon name="arrow-forward" />
                  <T variant="small">{tr('row.seeAll')}</T>
                </Focusable>
              ),
            }
          : {})}
      />
    </View>
  );
});

export const ChannelRow = memo(function ChannelRow({ title, channels, onSeeAll }: { title: string; channels: Channel[]; onSeeAll?: () => void }) {
  const t = useTheme();
  if (!channels.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <RowHeader title={title} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={channels}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => <ChannelCard channel={item} />}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0 }}
        removeClippedSubviews={!t.isTV}
      />
    </View>
  );
});
