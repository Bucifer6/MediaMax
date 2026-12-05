import { View } from 'react-native';
import type { Item } from '@/api/types';
import { useTheme } from '@/theme';
import { isExplicit } from '@/utils/explicit';
import { t as tr } from '@/i18n';
import { T } from './Text';

/** The boxed "E" (explicit lyrics) after a track or album title; nothing for clean or unrated music. */
export function ExplicitBadge({ item, color, size = 'sm' }: { item: Pick<Item, 'music'> | null | undefined; color?: string; size?: 'sm' | 'lg' }) {
  const t = useTheme();
  if (!isExplicit(item)) return null;
  const c = color ?? t.colors.textMuted;
  const box = t.s(size === 'lg' ? 20 : 15);
  return (
    <View
      accessible
      accessibilityLabel={tr('music.explicit')}
      style={{ width: box, height: box, borderRadius: 3, backgroundColor: t.alpha(c, 0.28), alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
    >
      <T color={c} weight="800" style={{ fontSize: box * 0.62, lineHeight: box * 0.8, includeFontPadding: false }}>E</T>
    </View>
  );
}
