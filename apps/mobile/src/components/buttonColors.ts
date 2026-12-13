/**
 * Button colours by variant (Button.tsx). Pure (no React Native imports) so the plain-Node tests can check contrast.
 *
 * `overlay` is for buttons drawn on the players' always-dark surfaces (the error overlay, the Up Next card, the TV
 * control bar, "Are you still watching?", skip buttons over the picture): fixed colours whatever the theme. The theme's
 * `secondary` uses the theme's text colour, which in a light theme is near-black: on the error overlay its "Close" was
 * 1.13:1, invisible (owner report 2026-12-13). The fill is dark and translucent, so the white label stays readable on a
 * black scrim and on a bright picture alike; the white outline marks the button.
 */
import { withAlpha } from '../theme/color';
import { AA_NON_TEXT, composite, inkOn } from '../theme/contrast';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'overlay';

/** The theme colours a button uses. */
export interface ButtonPalette {
  primary: string;
  primaryText: string;
  text: string;
  danger: string;
}

export interface ButtonColors {
  bg: string;
  fg: string;
  /** Outline colour, or null for no outline. */
  border: string | null;
  /** Icon colour while focused (TV): the brand colour, readable on this fill. */
  focusIcon: string;
}

export const OVERLAY_BUTTON = { bg: 'rgba(16, 16, 22, 0.62)', fg: '#FFFFFF', border: 'rgba(255, 255, 255, 0.7)' } as const;

/** What an overlay button can sit on: black, and the brightest picture (white). */
const OVERLAY_SEEN_ON = [composite(OVERLAY_BUTTON.bg, '#000000'), composite(OVERLAY_BUTTON.bg, '#FFFFFF')] as const;

/**
 * `controlBorder` is the theme's 3:1 control outline (`t.ink.border`), used by `ghost`. The other variants keep the
 * values Button.tsx always had.
 */
export function buttonColors(variant: ButtonVariant, c: ButtonPalette, dark: boolean, controlBorder: string): ButtonColors {
  if (variant === 'overlay') return { ...OVERLAY_BUTTON, focusIcon: inkOn(c.primary, OVERLAY_SEEN_ON, AA_NON_TEXT) };
  const bg = { primary: c.primary, secondary: withAlpha(c.text, dark ? 0.12 : 0.08), ghost: 'transparent', danger: c.danger }[variant];
  const fg = variant === 'primary' ? c.primaryText : variant === 'danger' ? '#fff' : c.text;
  return { bg, fg, border: variant === 'ghost' ? controlBorder : null, focusIcon: variant === 'primary' ? fg : c.primary };
}
