import { memo, useCallback, useMemo } from 'react';
import { FlatList, View } from 'react-native';
import type { Channel, Item } from '@/api/types';
import { useTheme } from '@/theme';
import { mix } from '@/theme/color';
import { ChannelCard } from './ChannelCard';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { MediaCard, type CardVariant } from './MediaCard';
import { T } from './Text';
import { t as tr } from '@/i18n';

const itemKey = (i: Item) => i.id;
const channelKey = (c: Channel) => c.id;
const renderChannel = ({ item }: { item: Channel }) => <ChannelCard channel={item} />;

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
  ranked,
  onItemPress,
}: {
  title: string;
  items: Item[];
  /** Instead of opening the title page (e.g. a plugin's search result, which has none, plays). */
  onItemPress?: (i: Item) => void;
  variant?: CardVariant;
  onSeeAll?: () => void;
  onFocusItem?: (i: Item) => void;
  firstPreferred?: boolean;
  /** Blur episode stills (spoiler protection). */
  spoiler?: boolean;
  /** Top 10: posters with their place (1–10) drawn large beside them, as on web. */
  ranked?: boolean;
}) {
  const t = useTheme();
  const data = useMemo(() => (ranked ? items.slice(0, 10) : items), [ranked, items]);
  const contentStyle = useMemo(
    () => ({ paddingHorizontal: t.space.gutter, gap: ranked ? Math.round(t.card.gap / 2) : t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0 }),
    [t, ranked],
  );
  const renderItem = useCallback(
    ({ item, index }: { item: Item; index: number }) =>
      ranked ? (
        <RankedCard item={item} rank={index + 1} onFocusItem={onFocusItem} hasTVPreferredFocus={firstPreferred && index === 0} />
      ) : (
        <MediaCard item={item} variant={variant} onPress={onItemPress} onFocusItem={onFocusItem} hasTVPreferredFocus={firstPreferred && index === 0} spoiler={spoiler} />
      ),
    [variant, onFocusItem, firstPreferred, spoiler, ranked, onItemPress],
  );
  if (!data.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <RowHeader title={title} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={data}
        keyExtractor={itemKey}
        renderItem={renderItem}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={contentStyle}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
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

/** Space left of a ranked poster for its number, as a share of the poster width (web: `.ranked-card`). */
export const rankGutter = (rank: number) => (rank >= 10 ? 1.02 : 0.62);

/**
 * A Top 10 poster with its place drawn large behind its left edge: the number in the background colour with an
 * outline in the text colour (web draws it with -webkit-text-stroke; React Native has no text stroke, so the outline
 * is eight copies of the number nudged by the stroke width, under the filled copy).
 */
const RankedCard = memo(function RankedCard({ item, rank, onFocusItem, hasTVPreferredFocus }: { item: Item; rank: number; onFocusItem?: (i: Item) => void; hasTVPreferredFocus?: boolean }) {
  const t = useTheme();
  const w = t.card.posterWidth;
  const size = Math.round(w * 1.12);
  const stroke = Math.max(2, w * 0.018);
  const strokeColor = mix(t.colors.background, t.colors.text, 0.62);
  const glyph = { fontSize: size, lineHeight: size, fontWeight: '900' as const, letterSpacing: -0.09 * size, includeFontPadding: false };
  const d = Math.SQRT1_2;
  const offsets = [[-1, 0], [1, 0], [0, -1], [0, 1], [-d, -d], [d, -d], [-d, d], [d, d]];
  return (
    <View style={{ flexDirection: 'row', paddingLeft: Math.round(w * rankGutter(rank)) }}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        // Bottom of the digits on the bottom of the poster (the line box has room for descenders below them).
        style={{ position: 'absolute', left: 0, top: 0, height: Math.round(w * 1.5) + Math.round(size * 0.13), justifyContent: 'flex-end' }}
      >
        <View>
          {offsets.map(([x, y], i) => (
            <T key={i} variant="hero" color={strokeColor} on={false} style={[glyph, { position: 'absolute', left: x * stroke, top: y * stroke }]}>
              {rank}
            </T>
          ))}
          <T variant="hero" color={t.colors.background} on={false} style={glyph}>
            {rank}
          </T>
        </View>
      </View>
      <MediaCard item={item} variant="poster" rank={rank} onFocusItem={onFocusItem} hasTVPreferredFocus={hasTVPreferredFocus} />
    </View>
  );
});

export const ChannelRow = memo(function ChannelRow({ title, channels, onSeeAll }: { title: string; channels: Channel[]; onSeeAll?: () => void }) {
  const t = useTheme();
  const contentStyle = useMemo(
    () => ({ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0 }),
    [t],
  );
  if (!channels.length) return null;
  return (
    <View style={{ marginBottom: t.space.lg }}>
      <RowHeader title={title} onSeeAll={onSeeAll} />
      <FlatList
        horizontal
        data={channels}
        keyExtractor={channelKey}
        renderItem={renderChannel}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={contentStyle}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews={!t.isTV}
      />
    </View>
  );
});
