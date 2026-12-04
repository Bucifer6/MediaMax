import { DENSE_CHROME_MAX_FONT_SCALE, useTheme } from '@/theme';
import { Focusable, TV_FOCUS_SCALE } from './Focusable';
import { Icon, type IconName } from './Icon';
import { T } from './Text';

/**
 * Pill-shaped choice. `selected` is announced as "selected" (filters, one-of-many); pass `toggle` for on/off chips
 * (automix, endless…) so screen readers announce a switch that is on or off. Touch area grows to the platform
 * minimum through Focusable; the label is capped at 1.3× font scale so a row of chips stays a row.
 */
export function Chip({
  label,
  selected,
  onPress,
  icon,
  hasTVPreferredFocus,
  onFocus,
  toggle,
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  icon?: IconName;
  hasTVPreferredFocus?: boolean;
  onFocus?: () => void;
  /** On/off chip: announced as a switch with `checked = selected`. */
  toggle?: boolean;
  accessibilityLabel?: string;
}) {
  const t = useTheme();
  const fg = selected ? t.colors.primaryText : t.colors.text;
  return (
    <Focusable
      onPress={onPress}
      onFocus={onFocus}
      hasTVPreferredFocus={hasTVPreferredFocus}
      ringRadius={999}
      focusScale={t.isTV ? TV_FOCUS_SCALE : 1}
      accessibilityRole={toggle ? 'switch' : 'button'}
      accessibilityState={toggle ? { checked: !!selected } : { selected: !!selected }}
      accessibilityLabel={accessibilityLabel}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space.xs,
        paddingVertical: t.isTV ? t.s(8) : 7,
        paddingHorizontal: t.isTV ? t.s(18) : 14,
        borderRadius: 999,
        backgroundColor: selected ? t.colors.primary : t.alpha(t.colors.text, t.dark ? 0.1 : 0.07),
      }}
    >
      {icon ? <Icon name={icon} size={t.isTV ? t.s(18) : 15} color={fg} /> : null}
      <T variant="small" weight="700" color={fg} numberOfLines={1} maxFontSizeMultiplier={DENSE_CHROME_MAX_FONT_SCALE}>
        {label}
      </T>
    </Focusable>
  );
}
