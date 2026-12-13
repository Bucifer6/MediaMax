/**
 * Short notices that something worked ("Added to queue", "Saved"), on iPhone and iPad: a small card above the tab bar
 * that fades out by itself, instead of an alert that has to be dismissed. Android has its own system toast, and the TV
 * apps keep the alert (see `notify` in src/admin/ui.tsx, which shows these through `showToast`).
 *
 * On iOS the card is drawn in a FullWindowOverlay, so it also shows over Now Playing and other native modals. Screen
 * readers hear the message; a tap dismisses it early.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Platform, Pressable, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme';
import { T } from './Text';
import { useBottomCover } from './StackSpace';
import { useReduceMotion } from './useA11yPrefs';

let show: ((message: string) => void) | null = null;

/** Shows a toast when a ToastHost is mounted; false when there is none (the caller falls back to an alert). */
export function showToast(message: string): boolean {
  if (!show) return false;
  show(message);
  return true;
}

/** How long a toast stays: longer messages stay longer (2.5–7 s). */
export function toastDuration(message: string): number {
  return Math.min(7000, 2500 + message.length * 40);
}

export function ToastHost() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const cover = useBottomCover();
  const reduceMotion = useReduceMotion();
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const nextId = useRef(0);

  useEffect(() => {
    const mine = (text: string) => setToast({ text, id: ++nextId.current });
    show = mine;
    return () => {
      if (show === mine) show = null;
    };
  }, []);

  const hide = useCallback(
    (id: number) => {
      Animated.timing(opacity, { toValue: 0, duration: reduceMotion ? 0 : 180, useNativeDriver: true }).start(({ finished }) => {
        // A newer toast that arrived while this one faded keeps showing.
        if (finished) setToast((cur) => (cur?.id === id ? null : cur));
      });
    },
    [opacity, reduceMotion],
  );

  useEffect(() => {
    if (!toast) return;
    AccessibilityInfo.announceForAccessibility(toast.text);
    Animated.timing(opacity, { toValue: 1, duration: reduceMotion ? 0 : 180, useNativeDriver: true }).start();
    const timer = setTimeout(() => hide(toast.id), toastDuration(toast.text));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toast]);

  if (!toast) return null;
  const card = (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: Math.max(cover, insets.bottom) + t.space.md, alignItems: 'center', paddingHorizontal: t.space.gutter }}>
      <Animated.View style={{ opacity, maxWidth: 520 }}>
        <Pressable
          onPress={() => hide(toast.id)}
          // Announced on its own when it appears; as an element it is just the message.
          accessibilityRole="text"
          style={{
            backgroundColor: t.colors.text,
            borderRadius: 14,
            paddingHorizontal: t.space.md,
            paddingVertical: t.space.sm + 2,
            shadowColor: '#000',
            shadowOpacity: 0.25,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
        >
          <T weight="600" color={t.colors.background} center>
            {toast.text}
          </T>
        </Pressable>
      </Animated.View>
    </View>
  );
  return Platform.OS === 'ios' ? <FullWindowOverlay>{card}</FullWindowOverlay> : card;
}
