/** Picker sheet (bottom sheet on phones, centred panel on TV). */
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme';
import { preferredOptionKey } from '@/utils/sheetFocus';
import { FocusRingColor, Focusable } from './Focusable';
import { Icon, type IconName } from './Icon';
import { useSheetPanel } from './Sheet';
import { T } from './Text';
import { t as tr } from '@/i18n';

export interface SheetOption<K extends string | number = string> {
  key: K;
  label: string;
  description?: string;
  selected?: boolean;
  icon?: IconName;
  destructive?: boolean;
  disabled?: boolean;
}

export interface SheetSection<K extends string | number = string> {
  title?: string;
  options: SheetOption<K>[];
}

export function OptionSheet<K extends string | number>({
  visible,
  title,
  options,
  sections,
  onSelect,
  onClose,
  onDismiss,
}: {
  visible: boolean;
  title?: string;
  options?: SheetOption<K>[];
  sections?: SheetSection<K>[];
  onSelect: (key: K) => void;
  onClose: () => void;
  /** iOS only: the sheet has finished closing (another sheet can open now; iOS shows no second one before). */
  onDismiss?: () => void;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const panel = useSheetPanel(visible, 560);
  const all: SheetSection<K>[] = sections ?? [{ options: options ?? [] }];
  const firstSelected = preferredOptionKey(all.flatMap((s) => s.options));

  return (
    <Modal visible={visible} transparent animationType={t.isTV ? 'fade' : 'slide'} onRequestClose={onClose} onDismiss={onDismiss} supportedOrientations={['portrait', 'landscape']}>
      {/* Sheets sit on theme surfaces, also over the players: the ring goes back to the theme's text colour. */}
      <FocusRingColor.Provider value={null}>
      {/* Kept out of the side safe areas (landscape notch, the iPhone Duo's side bar); a readable centred panel on wide
          windows, off the crease of a half-open foldable (useSheetPanel). */}
      <View style={{ flex: 1, justifyContent: t.isTV ? 'center' : 'flex-end', alignItems: t.isTV ? 'center' : 'stretch', paddingLeft: t.isTV ? 0 : insets.left, paddingRight: t.isTV ? 0 : insets.right }}>
        {/* Hidden from screen readers: the Close button and the escape gesture close the sheet. */}
        <Pressable style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(0,0,0,0.55)' }} onPress={onClose} focusable={false} accessible={false} importantForAccessibility="no" />
        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={{
            backgroundColor: t.colors.surface,
            borderTopLeftRadius: t.radius * 1.5,
            borderTopRightRadius: t.radius * 1.5,
            borderBottomLeftRadius: t.isTV ? t.radius * 1.5 : 0,
            borderBottomRightRadius: t.isTV ? t.radius * 1.5 : 0,
            ...(t.isTV ? { width: t.s(520) } : panel),
            maxHeight: t.isTV ? '80%' : '75%',
            paddingBottom: insets.bottom + t.space.md,
            paddingTop: t.space.md,
            borderWidth: 1,
            borderColor: t.colors.border,
          }}
        >
          {!t.isTV ? <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: t.colors.border, marginBottom: t.space.sm }} importantForAccessibility="no" accessibilityElementsHidden /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: t.space.lg, paddingBottom: title ? t.space.sm : 0, gap: t.space.sm }}>
            {title ? (
              <T variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
                {title}
              </T>
            ) : (
              <View style={{ flex: 1 }} />
            )}
            {!t.isTV ? (
              <Focusable onPress={onClose} accessibilityLabel={tr('player.close')} ringRadius={999} style={{ width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.text, t.dark ? 0.1 : 0.07), marginRight: -t.space.xs }}>
                <Icon name="close" size={18} color={t.colors.textMuted} />
              </Focusable>
            ) : null}
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.sm }}>
            {all.map((section, si) => (
              <View key={si} style={{ marginBottom: t.space.sm }}>
                {section.title ? (
                  <T variant="caption" tone="muted" accessibilityRole="header" style={{ paddingHorizontal: t.space.md, paddingVertical: t.space.xs, textTransform: 'uppercase' }}>
                    {section.title}
                  </T>
                ) : null}
                {section.options.map((o) => (
                  <Focusable
                    key={String(o.key)}
                    disabled={o.disabled}
                    onPress={() => onSelect(o.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !!o.selected, disabled: !!o.disabled }}
                    hasTVPreferredFocus={o.key === firstSelected}
                    focusScale={t.isTV ? 1.03 : 1}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: t.space.md,
                      paddingVertical: t.isTV ? t.s(12) : 13,
                      paddingHorizontal: t.space.md,
                      borderRadius: t.radius,
                      backgroundColor: o.selected ? t.alpha(t.colors.primary, 0.14) : 'transparent',
                      opacity: o.disabled ? 0.45 : 1,
                    }}
                  >
                    {o.icon ? <Icon name={o.icon} color={o.destructive ? t.colors.danger : t.colors.text} /> : null}
                    <View style={{ flex: 1 }}>
                      <T weight={o.selected ? '700' : '500'} tone={o.destructive ? 'danger' : 'default'}>
                        {o.label}
                      </T>
                      {o.description ? (
                        <T variant="small" tone="muted">
                          {o.description}
                        </T>
                      ) : null}
                    </View>
                    {o.selected ? <Icon name="checkmark" color={t.colors.primary} /> : null}
                  </Focusable>
                ))}
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
      </FocusRingColor.Provider>
    </Modal>
  );
}
