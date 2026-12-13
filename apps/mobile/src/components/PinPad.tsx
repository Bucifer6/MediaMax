import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { useTheme } from '@/theme';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { T } from './Text';
import { t as tr } from '@/i18n';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'] as const;

export function PinPad({
  value,
  onChange,
  length = 4,
  onComplete,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  onComplete?: (pin: string) => void;
  /** The PIN was refused: true, or the caller's message (callers show it themselves; it is announced from here). */
  error?: boolean | string | null;
}) {
  const t = useTheme();
  const size = t.isTV ? t.s(76) : 72;
  // Screen readers hear how many digits are in (never which), and a refused PIN, not only the dots turning red.
  const entered = tr('a11y.pinEntered', { count: value.length, total: length });
  const errorText = error ? (typeof error === 'string' ? error : tr('a11y.pinNotAccepted')) : null;
  // Android reads the dot row's changes itself (a live region); iOS has none, so announce them there.
  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(entered);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.length]);
  useEffect(() => {
    if (mounted.current && errorText && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(errorText);
    mounted.current = true;
  }, [errorText]);
  const press = (k: (typeof KEYS)[number]) => {
    if (k === 'clear') return onChange('');
    if (k === 'back') return onChange(value.slice(0, -1));
    if (value.length >= length) return;
    const next = value + k;
    onChange(next);
    if (next.length === length) onComplete?.(next);
  };
  return (
    <View style={{ alignItems: 'center', gap: t.space.lg }}>
      <View
        // Not on TV, where an accessible view on Android takes D-pad focus.
        accessible={!Platform.isTV}
        accessibilityLabel={[tr('web.login.pin'), entered, errorText].filter(Boolean).join(', ')}
        accessibilityLiveRegion="polite"
        style={{ flexDirection: 'row', gap: t.space.md }}
      >
        {Array.from({ length }).map((_, i) => (
          <View
            key={i}
            style={{
              width: t.s(16),
              height: t.s(16),
              borderRadius: t.s(8),
              backgroundColor: i < value.length ? (error ? t.colors.danger : t.colors.primary) : 'transparent',
              borderWidth: 2,
              borderColor: error ? t.colors.danger : t.colors.textMuted,
            }}
          />
        ))}
      </View>
      <View style={{ width: size * 3 + t.space.md * 2, flexDirection: 'row', flexWrap: 'wrap', gap: t.space.md }}>
        {KEYS.map((k, i) => (
          <Focusable
            key={k}
            onPress={() => press(k)}
            hasTVPreferredFocus={i === 0}
            ringRadius={size / 2}
            accessibilityLabel={k === 'back' ? tr('item.delete') : k === 'clear' ? tr('admin.users.clear') : k}
            style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: k === 'clear' || k === 'back' ? 'transparent' : t.alpha(t.colors.text, 0.1) }}
          >
            {k === 'back' ? <Icon name="backspace-outline" /> : k === 'clear' ? <T variant="small" tone="muted">{tr('admin.users.clear')}</T> : <T variant="title">{k}</T>}
          </Focusable>
        ))}
      </View>
    </View>
  );
}
