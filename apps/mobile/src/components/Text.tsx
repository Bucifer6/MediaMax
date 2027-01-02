import type { Ref } from 'react';
import { Text as RNText, StyleSheet, type HostInstance, type TextProps, type TextStyle } from 'react-native';
import { AA_LARGE_TEXT, inkOn, lineHeightOf, textContrastMin, useTheme, type AppTheme } from '@/theme';
import { DISPLAY_WEIGHT, displayTracking, isDisplayVariant, vibeFont, type Face } from '@/theme/fontPlan';

type Variant = 'hero' | 'title' | 'heading' | 'body' | 'small' | 'caption';
type Tone = 'default' | 'muted' | 'primary' | 'accent' | 'danger' | 'success' | 'onPrimary' | 'warning';

export interface TProps extends TextProps {
  variant?: Variant;
  tone?: Tone;
  weight?: TextStyle['fontWeight'];
  center?: boolean;
  color?: string;
  /**
   * What the text is drawn on, when it isn't the theme's background / cards (which the default ink is made for):
   * - a colour or list of colours (e.g. `DARK_BACKDROP` in the players and Now Playing): the colour is adjusted, only
   *   if needed, to read on those (4.5:1, or 3:1 for large text);
   * - `false`: use `color` exactly as given (no brand-colour remapping).
   */
  on?: string | readonly string[] | false;
  ref?: Ref<HostInstance>;
}

const WEIGHTS: Record<Variant, TextStyle['fontWeight']> = {
  hero: '800',
  title: '800',
  heading: '700',
  body: '400',
  small: '500',
  caption: '600',
};

/** The text colour T draws with. */
function resolveColor(t: AppTheme, tone: Tone, color: string | undefined, on: TProps['on'], min: number): string {
  if (on === false) return color ?? rawTone(t, tone);
  if (on !== undefined) return inkOn(color ?? rawTone(t, tone), typeof on === 'string' ? [on] : on, min);
  const small = min > AA_LARGE_TEXT;
  if (color === undefined) {
    if (tone === 'onPrimary') return small ? t.ink.onPrimarySmall : t.colors.primaryText;
    return {
      default: t.colors.text,
      muted: t.colors.textMuted,
      // Text-safe variants (4.5:1 on background and cards): the brand fill colours can be too dark to read as text.
      primary: t.ink.primary,
      accent: t.ink.accent,
      danger: t.ink.danger,
      success: t.ink.success,
      warning: t.ink.warning,
    }[tone];
  }
  // Text explicitly drawn in the brand colour (active tab label, "mixing into" lines…) on theme surfaces uses its
  // text-safe ink; small labels on the brand fill (badges, counters) need 4.5:1, buttons' larger bold labels 3:1.
  if (color === t.colors.primary) return t.ink.primary;
  if (color === t.colors.accent) return t.ink.accent;
  if (color === t.colors.primaryText && small) return t.ink.onPrimarySmall;
  return color;
}

/** A tone's colour as the theme defines it (for text on other backdrops, which get their own adjustment). */
function rawTone(t: AppTheme, tone: Tone): string {
  return {
    default: t.colors.text,
    muted: t.colors.textMuted,
    primary: t.colors.primary,
    accent: t.colors.accent,
    danger: t.colors.danger,
    success: t.colors.success,
    warning: t.colors.warning,
    onPrimary: t.colors.primaryText,
  }[tone];
}

/**
 * The font for a run of text: a bundled Vibe face resolves to the static file nearest the weight (and italic), a
 * theme font or the system font keeps fontWeight / fontStyle as given.
 */
function faceStyle(face: Face, weight: TextStyle['fontWeight'], italic: boolean): TextStyle {
  if (face.kind === 'vibe') return vibeFont(face.face, weight as string | number | undefined, italic);
  return { fontFamily: face.kind === 'remote' ? face.family : undefined, fontWeight: weight };
}

export function T({ variant = 'body', tone = 'default', weight, center, color, on, style, ...rest }: TProps) {
  const t = useTheme();
  const size = t.text[variant];
  const display = isDisplayVariant(variant, t.isTV);
  const face = display ? t.fonts.display : t.fonts.body;
  // Outfit titles are set lighter and tighter than the system bold (DESIGN.md › Typography).
  const outfitTitle = display && face.kind === 'vibe' && face.face === 'outfit';
  const fontWeight = weight ?? (outfitTitle ? DISPLAY_WEIGHT : WEIGHTS[variant]);
  // A weight or italic in `style` (karaoke lines, markdown) picks the matching file too; a fontFamily in `style`
  // (code in help articles, the subtitle font choice) is used as given.
  const flat = style ? (StyleSheet.flatten(style) as TextStyle) : undefined;
  const font = flat?.fontFamily ? null : faceStyle(face, flat?.fontWeight ?? fontWeight, flat?.fontStyle === 'italic');
  return (
    <RNText
      {...rest}
      style={[
        {
          color: resolveColor(t, tone, color, on, textContrastMin(size, fontWeight)),
          fontSize: size,
          lineHeight: lineHeightOf(size, variant),
          fontWeight,
          letterSpacing: variant === 'caption' ? 0.6 : outfitTitle ? displayTracking(size) : variant === 'hero' ? -0.5 : 0,
          textAlign: center ? 'center' : undefined,
        },
        style,
        font,
      ]}
    />
  );
}
