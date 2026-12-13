import { memo } from 'react';
import { View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import type { Item } from '@/api/types';
import { useTheme } from '@/theme';
import { episodeLabel, formatPercent, progressFraction } from '@/utils/format';
import { openItem } from '@/utils/nav';
import { itemTitle, t as tr } from '@/i18n';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { Img } from './Img';
import { ProgressBar } from './ProgressBar';
import { SmartBadge } from './SmartBadge';
import { T } from './Text';

export type CardVariant = 'poster' | 'landscape' | 'square' | 'auto';

export function cardVariantFor(item: Item, preferred: CardVariant = 'auto'): Exclude<CardVariant, 'auto'> {
  if (preferred !== 'auto') return preferred;
  if (item.type === 'episode' || item.type === 'video' || item.type === 'photo') return 'landscape';
  if (item.type === 'album' || item.type === 'artist' || item.type === 'track' || item.type === 'playlist' || item.type === 'podcast' || item.type === 'podcastepisode') return 'square';
  return 'poster';
}

export function useCardSize(variant: Exclude<CardVariant, 'auto'>, widthOverride?: number) {
  const t = useTheme();
  const { card } = t;
  if (variant === 'landscape') {
    const w = widthOverride ?? card.landscapeWidth;
    return { width: w, height: Math.round((w * 9) / 16) };
  }
  if (variant === 'square') {
    const w = widthOverride ?? card.squareSize;
    return { width: w, height: w };
  }
  const w = widthOverride ?? card.posterWidth;
  return { width: w, height: Math.round(w * 1.5) };
}

export interface MediaCardProps {
  item: Item;
  variant?: CardVariant;
  width?: number;
  onPress?: (item: Item) => void;
  onFocusItem?: (item: Item) => void;
  showTitle?: boolean;
  showProgress?: boolean;
  hasTVPreferredFocus?: boolean;
  /** Spoiler blur: episode stills are blurred (Settings → Playback). */
  spoiler?: boolean;
  /** Place in a ranked row (Top 10), read out before the title. */
  rank?: number;
}

/** A stable hue (0–359) for a title (the same as the web app's), so a title keeps its generic artwork's colour. */
export function artHue(title: string): number {
  let h = 2166136261;
  for (let i = 0; i < title.length; i++) h = Math.imul(h ^ title.charCodeAt(i), 16777619);
  return (h >>> 0) % 360;
}

/** The generic artwork's gradient for a title. */
export function artColors(title: string): [string, string] {
  const h = artHue(title);
  return [`hsl(${h}, 52%, 34%)`, `hsl(${(h + 25) % 360}, 55%, 14%)`];
}

export const MediaCard = memo(function MediaCard({ item, variant = 'auto', width, onPress, onFocusItem, showTitle = true, showProgress = true, hasTVPreferredFocus, spoiler, rank }: MediaCardProps) {
  const t = useTheme();
  const v = cardVariantFor(item, variant);
  const size = useCardSize(v, width);
  const radius = t.shapeRadius(size.width, size.height);
  const image =
    v === 'landscape' ? item.thumbUrl ?? item.backdropUrl ?? item.posterUrl : v === 'square' ? item.posterUrl ?? item.thumbUrl : item.posterUrl ?? item.thumbUrl;
  const progress = showProgress ? progressFraction(item) : 0;
  const unplayed = item.userData?.unplayedCount;
  const played = !!item.userData?.played && !progress;
  const title = item.type === 'episode' && v === 'landscape' ? item.grandparentTitle ?? item.title : itemTitle(item);
  const subtitle = item.type === 'episode' ? [episodeLabel(item), item.title].filter(Boolean).join(' · ') : item.type === 'playlist' && !item.mine && item.ownerName ? tr('web.playlist.byOwner', { name: item.ownerName }) : item.year ? String(item.year) : item.parentTitle ?? '';
  // One screen-reader stop with what the card shows: the title (an episode's show and code too), the caption, the
  // badges and how far in it is. The caption below is hidden from screen readers so it isn't read twice.
  const name = item.type === 'episode' ? [item.grandparentTitle, episodeLabel(item), item.title].filter(Boolean).join(', ') : title;
  const label = [
    rank ? tr('a11y.rankTitle', { rank, title: name }) : name,
    item.type === 'episode' ? null : subtitle,
    item.smart ? tr('app.smartBadge.smartList') : null,
    progress > 0 ? tr('a11y.percentWatched', { percent: formatPercent(progress) }) : null,
    played ? tr('item.watched') : unplayed ? tr('item.unwatchedCount', { count: unplayed }) : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <View style={{ width: size.width }}>
      <Focusable
        onPress={() => (onPress ? onPress(item) : openItem(item))}
        onFocus={() => onFocusItem?.(item)}
        hasTVPreferredFocus={hasTVPreferredFocus}
        ringRadius={radius}
        accessibilityLabel={label}
        style={{ width: size.width, height: size.height, borderRadius: radius, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}
      >
        {image ? (
          <Img path={image} width={size.width} style={{ width: '100%', height: '100%' }} blurRadius={spoiler && item.type === 'episode' ? 24 : undefined} />
        ) : (
          // Generic artwork: a gradient in the title's own colour (artHue), its kind's icon and its name.
          <LinearGradient colors={artColors(itemTitle(item))} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, justifyContent: 'space-between', padding: t.space.sm }}>
            <Icon name={item.type === 'album' || item.type === 'track' || item.type === 'artist' || item.type === 'playlist' ? 'musical-notes' : item.type === 'audiobook' || item.type === 'bookpart' ? 'book-outline' : item.type === 'podcast' || item.type === 'podcastepisode' ? 'mic-outline' : item.type === 'show' || item.type === 'season' || item.type === 'episode' ? 'tv-outline' : 'film-outline'} color="rgba(255,255,255,0.8)" size={t.isTV ? t.s(22) : 18} />
            <T variant="small" weight="700" color="#fff" numberOfLines={4}>
              {itemTitle(item)}
            </T>
          </LinearGradient>
        )}
        {progress > 0 ? (
          <LinearGradient colors={['transparent', 'rgba(0,0,0,0.75)']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '35%', justifyContent: 'flex-end', padding: t.isTV ? t.s(8) : 6 }}>
            <ProgressBar value={progress} />
          </LinearGradient>
        ) : null}
        {item.smart ? (
          <View style={{ position: 'absolute', top: 6, left: 6 }}>
            <SmartBadge overlay />
          </View>
        ) : null}
        {played ? (
          <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: t.colors.primary, borderRadius: 999, padding: 2 }}>
            <Icon name="checkmark" size={t.isTV ? t.s(16) : 12} color={t.colors.primaryText} />
          </View>
        ) : unplayed ? (
          <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: t.colors.primary, borderRadius: 999, minWidth: 22, paddingHorizontal: 6, paddingVertical: 1, alignItems: 'center' }}>
            <T variant="caption" color={t.colors.primaryText}>
              {unplayed}
            </T>
          </View>
        ) : null}
      </Focusable>
      {showTitle ? (
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ marginTop: t.space.xs + 2, paddingHorizontal: 2 }}>
          <T variant="small" weight="600" numberOfLines={1}>
            {title}
          </T>
          {subtitle ? (
            <T variant="caption" tone="muted" weight="500" numberOfLines={1}>
              {subtitle}
            </T>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});
