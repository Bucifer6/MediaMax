import { ActivityIndicator, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '@/theme';
import { Focusable } from './Focusable';
import { Icon, type IconName } from './Icon';
import { T } from './Text';

export interface ButtonProps {
  label?: string;
  icon?: IconName;
  onPress?: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  hasTVPreferredFocus?: boolean;
  onFocus?: () => void;
  /** Make the button stretch to its container width. */
  block?: boolean;
  accessibilityLabel?: string;
  /** Extra screen-reader hint (what happens on press, when the label alone doesn't say). */
  accessibilityHint?: string;
  /** Current state read after the label ("45 %", "Downloaded") when the label names the action. */
  accessibilityValueText?: string;
  /** Toggle buttons: announced as on/off (`checked`) instead of a plain button. */
  checked?: boolean;
  /**
   * Phones: a short text label under an icon-only button (icon-over-label, like the detail page's My List / Trailer
   * actions), so users don't have to guess what each icon does.
   */
  caption?: string;
}

export function Button({ label, icon, onPress, variant = 'primary', size = 'md', loading, disabled, style, hasTVPreferredFocus, onFocus, block, accessibilityLabel, accessibilityHint, accessibilityValueText, checked, caption }: ButtonProps) {
  const t = useTheme();
  if (caption && !label && icon && !t.isTV) {
    return <CaptionButton icon={icon} caption={caption} onPress={disabled || loading ? undefined : onPress} loading={loading} disabled={disabled} style={style} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityValueText={accessibilityValueText} checked={checked} />;
  }
  const pad = { sm: [8, 14], md: [12, 20], lg: [16, 28] }[size].map((v) => (t.isTV ? t.s(v) : v));
  const bg = {
    primary: t.colors.primary,
    secondary: t.alpha(t.colors.text, t.dark ? 0.12 : 0.08),
    ghost: 'transparent',
    danger: t.colors.danger,
  }[variant];
  const fg = variant === 'primary' ? t.colors.primaryText : variant === 'danger' ? '#fff' : t.colors.text;
  const iconOnly = !label && !!icon;
  const radius = t.theme.posterShape === 'pill' ? 999 : t.radius;
  return (
    <Focusable
      onPress={disabled || loading ? undefined : onPress}
      hasTVPreferredFocus={hasTVPreferredFocus}
      onFocus={onFocus}
      accessibilityRole={checked === undefined ? 'button' : 'switch'}
      accessibilityState={{ disabled: !!disabled, busy: !!loading, ...(checked === undefined ? {} : { checked }) }}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityValue={accessibilityValueText ? { text: accessibilityValueText } : undefined}
      focusScale={t.isTV ? 1.06 : 1}
      ringRadius={radius}
      containerStyle={[block ? { alignSelf: 'stretch' } : { alignSelf: 'flex-start' }, style]}
      style={{
        backgroundColor: bg,
        borderRadius: radius,
        paddingVertical: pad[0],
        paddingHorizontal: iconOnly ? pad[0] : pad[1],
        opacity: disabled ? 0.5 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: t.space.sm,
        borderWidth: variant === 'ghost' ? 1 : 0,
        // Outlined buttons: the outline is the control's boundary, so it gets the 3:1 control border.
        borderColor: t.ink.border,
      }}
    >
      {({ focused }) => (
        <>
          {loading ? (
            <ActivityIndicator color={fg} />
          ) : icon ? (
            <Icon name={icon} color={focused && variant !== 'primary' ? t.colors.primary : fg} size={size === 'sm' ? (t.isTV ? t.s(20) : 16) : undefined} />
          ) : null}
          {label ? (
            // Shrinks (with an ellipsis) instead of pushing past the screen edge: long track / subtitle picker labels.
            <T variant={size === 'sm' ? 'small' : 'body'} weight="700" color={fg} on={false} numberOfLines={1} style={{ flexShrink: 1 }}>
              {label}
            </T>
          ) : null}
          {!label && !icon && !loading ? <View /> : null}
        </>
      )}
    </Focusable>
  );
}

/** Phone icon-over-label action: a 48 pt round icon with a one-line caption under it (one touch target). */
function CaptionButton({
  icon,
  caption,
  onPress,
  loading,
  disabled,
  style,
  accessibilityLabel,
  accessibilityHint,
  accessibilityValueText,
  checked,
}: {
  icon: IconName;
  caption: string;
  onPress?: () => void;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityValueText?: string;
  checked?: boolean;
}) {
  const t = useTheme();
  return (
    <Focusable
      onPress={onPress}
      accessibilityRole={checked === undefined ? 'button' : 'switch'}
      accessibilityState={{ disabled: !!disabled, busy: !!loading, ...(checked === undefined ? {} : { checked }) }}
      accessibilityLabel={accessibilityLabel ?? caption}
      accessibilityHint={accessibilityHint}
      accessibilityValue={accessibilityValueText ? { text: accessibilityValueText } : undefined}
      containerStyle={[{ alignSelf: 'flex-start' }, style]}
      style={{ alignItems: 'center', gap: 4, minWidth: 64, maxWidth: 84, opacity: disabled ? 0.5 : 1 }}
    >
      <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.text, t.dark ? 0.12 : 0.08) }}>
        {loading ? <ActivityIndicator color={t.colors.text} /> : <Icon name={icon} color={t.colors.text} />}
      </View>
      <T variant="caption" weight="600" tone="muted" center numberOfLines={2} style={{ letterSpacing: 0 }}>
        {caption}
      </T>
    </Focusable>
  );
}
