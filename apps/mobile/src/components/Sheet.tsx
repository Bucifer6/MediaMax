/** Free-form modal panel: bottom sheet on phones, centred panel on TV (same look as OptionSheet). */
import React from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView } from './KeyboardAware';
import { useTheme } from '@/theme';
import { FocusRingColor, Focusable } from './Focusable';
import { Icon } from './Icon';
import { T } from './Text';
import { t as tr } from '@/i18n';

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
            width: t.isTV ? t.s(width ?? 620) : t.wide ? Math.min(t.width, 640) : undefined,
            alignSelf: t.wide && !t.isTV ? 'center' : undefined,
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
