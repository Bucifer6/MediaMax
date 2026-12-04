/** A titled card for forms and details (Settings → Account security, Issues, Requests…), and a small status pill. */
import React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme';
import { T } from './Text';

export type BadgeTone = 'primary' | 'success' | 'warning' | 'danger' | 'muted';

export function Badge({ label, tone = 'muted' }: { label: string; tone?: BadgeTone }) {
  const t = useTheme();
  const color = { primary: t.colors.primary, success: t.colors.success, warning: t.colors.warning, danger: t.colors.danger, muted: t.colors.textMuted }[tone];
  return (
    <View style={{ alignSelf: 'flex-start', paddingHorizontal: t.isTV ? t.s(10) : 8, paddingVertical: t.isTV ? t.s(3) : 2, borderRadius: 999, backgroundColor: t.alpha(color, 0.16) }}>
      <T variant="caption" weight="700" color={color} numberOfLines={1}>
        {label}
      </T>
    </View>
  );
}

export function Panel({ title, badge, subtitle, children, style }: { title?: string; badge?: React.ReactNode; subtitle?: string; children?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  return (
    <View style={[{ padding: t.space.md, borderRadius: t.radius, backgroundColor: t.colors.surface, gap: t.space.sm, marginBottom: t.space.lg }, style]}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap' }}>
          <T variant="heading" accessibilityRole="header" style={{ flexShrink: 1 }}>
            {title}
          </T>
          {badge}
        </View>
      ) : null}
      {subtitle ? <T tone="muted">{subtitle}</T> : null}
      {children}
    </View>
  );
}
