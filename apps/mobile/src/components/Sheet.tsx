/** Free-form modal panel: bottom sheet on phones, centred panel on TV (same look as OptionSheet). */
import { addHingeListener, getHinge, isAvailable as isHingeAvailable } from 'expo-hinge';
import React, { useEffect, useState } from 'react';
import { Dimensions, Modal, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { HingeStatus } from '@/player/playerLayout';
import { sheetPanel } from '@/utils/sheetPanel';
import { KeyboardAvoidingView } from './KeyboardAware';
import { useTheme } from '@/theme';
import { FocusRingColor, Focusable } from './Focusable';
import { Icon } from './Icon';
import { T } from './Text';
import { t as tr } from '@/i18n';

/** The hinge's status: null without a hinge or its native module (Expo Go, web). */
function readHingeStatus(): HingeStatus | null {
  try {
    return isHingeAvailable() ? getHinge()?.status ?? null : null;
  } catch {
    return null;
  }
}

/** The hinge's status, followed while `active` (a sheet is open). Only the status: folding doesn't re-render per degree. */
function useHingeStatus(active: boolean): HingeStatus | null {
  const [status, setStatus] = useState(readHingeStatus);
  useEffect(() => {
    if (!active) return;
    setStatus(readHingeStatus());
    try {
      const sub = addHingeListener((e) => setStatus(e.hinge?.status ?? null));
      return () => sub.remove();
    } catch {
      return; // no native module
    }
  }, [active]);
  return status;
}

/** A phone / tablet sheet's panel width and place (utils/sheetPanel: clear of a foldable's hinge in book pose). TV sizes its own. */
export function useSheetPanel(visible: boolean, max = 640): ReturnType<typeof sheetPanel> {
  const t = useTheme();
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const hinge = useHingeStatus(visible && !t.isTV);
  if (t.isTV) return {};
  return sheetPanel({ wide: t.wide, width: t.width, window, screen: Dimensions.get('screen'), insetLeft: insets.left, hinge, os: Platform.OS, max });
}

export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
  width,
  scroll = true,
}: {
  visible: boolean;
  title?: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  /** TV panel width (design units, scaled). */
  width?: number;
  scroll?: boolean;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const panel = useSheetPanel(visible);
  const body = <View style={{ paddingHorizontal: t.space.lg, gap: t.space.md, paddingBottom: t.space.sm }}>{children}</View>;
  return (
    <Modal visible={visible} transparent animationType={t.isTV ? 'fade' : 'slide'} onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      {/* Sheets sit on theme surfaces, also over the players: the ring goes back to the theme's text colour. */}
      <FocusRingColor.Provider value={null}>
      {/* Lifts the sheet above the keyboard on iOS and on Android 15+ edge-to-edge (KeyboardAware); keeps it out of
          the side safe areas (landscape notch, the iPhone Duo's side rail). */}
      <KeyboardAvoidingView style={{ flex: 1, justifyContent: t.isTV ? 'center' : 'flex-end', alignItems: t.isTV ? 'center' : 'stretch', paddingLeft: t.isTV ? 0 : insets.left, paddingRight: t.isTV ? 0 : insets.right }}>
        {/* Hidden from screen readers: the sheet's own Close button (and the escape gesture) close it instead. */}
        <Pressable style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} onPress={onClose} focusable={false} accessible={false} importantForAccessibility="no" />
        <View
          // VoiceOver: keep focus inside the sheet, and the two-finger "Z" scrub closes it.
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{
            backgroundColor: t.colors.surface,
            borderTopLeftRadius: t.radius * 1.5,
            borderTopRightRadius: t.radius * 1.5,
            borderBottomLeftRadius: t.isTV ? t.radius * 1.5 : 0,
            borderBottomRightRadius: t.isTV ? t.radius * 1.5 : 0,
            ...(t.isTV ? { width: t.s(width ?? 620) } : panel),
            maxHeight: t.isTV ? '85%' : '85%',
            paddingBottom: insets.bottom + t.space.md,
            paddingTop: t.space.md,
            borderWidth: 1,
            borderColor: t.colors.border,
          }}
        >
          {!t.isTV ? <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: t.colors.border, marginBottom: t.space.sm }} importantForAccessibility="no" accessibilityElementsHidden /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: t.space.lg, paddingBottom: title ? t.space.sm : 0, gap: t.space.sm }}>
            {title ? (
              <View style={{ flex: 1 }}>
                <T variant="heading" accessibilityRole="header">
                  {title}
                </T>
                {subtitle ? (
                  <T variant="small" tone="muted">
                    {subtitle}
                  </T>
                ) : null}
              </View>
            ) : (
              <View style={{ flex: 1 }} />
            )}
            {/* A visible way out (phones; the TV remote's Back closes it). The grabber above doesn't drag. */}
            {!t.isTV ? (
              <Focusable onPress={onClose} accessibilityLabel={tr('player.close')} ringRadius={999} style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.text, t.dark ? 0.1 : 0.07), marginRight: -t.space.xs }}>
                <Icon name="close" size={18} color={t.colors.textMuted} />
              </Focusable>
            ) : null}
          </View>
          {scroll ? <ScrollView keyboardShouldPersistTaps="handled">{body}</ScrollView> : body}
        </View>
      </KeyboardAvoidingView>
      </FocusRingColor.Provider>
    </Modal>
  );
}
