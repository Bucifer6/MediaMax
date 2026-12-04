import { router } from 'expo-router';
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemeWidthInset, useTheme } from '@/theme';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { T } from './Text';
import { t as tr } from '@/i18n';

/**
 * Keeps a whole screen out of the left / right safe areas: a landscape notch or Dynamic Island, an Android camera
 * cutout or side navigation bar, the iPhone Duo's side rail (status bar, camera). Each side gets its own inset (they
 * are rarely equal). The root stack wraps every screen in it (app/_layout.tsx screenLayout) except the full-bleed
 * players and Now Playing, which place their controls themselves; inside, `t.width` is the width between the insets.
 */
export function SafeSides({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const left = t.isTV ? 0 : insets.left;
  const right = t.isTV ? 0 : insets.right;
  // Always the same tree (also with zero insets), so rotating or folding never remounts the screen.
  return (
    <View style={{ flex: 1, paddingLeft: left, paddingRight: right, backgroundColor: t.colors.background }}>
      <ThemeWidthInset inset={left + right}>{children}</ThemeWidthInset>
    </View>
  );
}

export function Screen({ children, style, padTop = true }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; padTop?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return <View style={[{ flex: 1, backgroundColor: t.colors.background, paddingTop: padTop ? (t.isTV ? t.tvSafe.top : insets.top) : 0 }, style]}>{children}</View>;
}

export function BackButton({ onPress, floating }: { onPress?: () => void; floating?: boolean }) {
  const t = useTheme();
  if (t.isTV) return null; // the remote's Back/Menu button handles this
  return (
    <Focusable
      onPress={onPress ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
      accessibilityLabel={tr('player.back')}
      style={{
        width: 38,
        height: 38,
        borderRadius: 19,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: floating ? 'rgba(0,0,0,0.45)' : 'transparent',
      }}
    >
      <Icon name="chevron-back" color={floating ? '#fff' : t.colors.text} />
    </Focusable>
  );
}

export function ScreenHeader({ title, subtitle, right, back = true, onBack }: { title: string; subtitle?: string; right?: React.ReactNode; back?: boolean; onBack?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.isTV ? t.space.gutter : t.space.sm, paddingVertical: t.space.sm, gap: t.space.sm, minHeight: 52 }}>
      {back ? <BackButton onPress={onBack} /> : <View style={{ width: t.isTV ? 0 : t.space.sm }} />}
      <View style={{ flex: 1 }}>
        <T variant={t.isTV ? 'title' : 'heading'} numberOfLines={1} accessibilityRole="header">
          {title}
        </T>
        {subtitle ? (
          <T variant="small" tone="muted" numberOfLines={1}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right}
    </View>
  );
}
