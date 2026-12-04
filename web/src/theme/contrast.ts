/**
 * Contrast guard for server themes (the same rules as the mobile app's src/theme/contrast.ts): admin themes are
 * taken as given, so text colours that fail WCAG AA on the theme's own surfaces are adjusted, and the brand colour
 * gets a text-safe "ink" for links and labels while staying the fill colour of buttons.
 *  - Text: 4.5:1 on background, surface and surfaceAlt (WCAG 1.4.3).
 *  - Control boundaries: 3:1 (WCAG 1.4.11).
 */
import type { ThemeColors } from '@mediamax/shared';
import { contrast, hex, mix, parseColor, type Rgb } from './ambient';

export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const INK_DARK = '#0b0a1f';

const minContrast = (fg: Rgb, bgs: Rgb[]) => bgs.reduce((m, b) => Math.min(m, contrast(fg, b)), Infinity);

/** `fg` if it already reaches `min` on every background, else the nearest colour (towards white or black) that does. */
export function ensureContrast(fg: string, bgs: string[], min: number = AA_TEXT): string {
  const from = parseColor(fg);
  const valid = bgs.map(parseColor).filter((b): b is Rgb => !!b);
  if (!from || !valid.length || minContrast(from, valid) >= min) return fg;
  const target = minContrast(WHITE, valid) >= minContrast(BLACK, valid) ? WHITE : BLACK;
  if (minContrast(target, valid) < min) return minContrast(WHITE, valid) >= minContrast(parseColor(INK_DARK)!, valid) ? '#ffffff' : INK_DARK;
  // Searched on the rounded (#rrggbb) colour, since that's what is emitted.
  const at = (t: number) => parseColor(hex(mix(from, target, t)))!;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (minContrast(at(mid), valid) >= min) hi = mid;
    else lo = mid;
  }
  while (hi < 1 && minContrast(at(hi), valid) < min) hi = Math.min(1, hi + 0.005);
  return hex(at(hi));
}

/**
 * `--accent-ink` override, or null to keep tokens.css's own (primary mixed with white in dark mode, with black in
 * light mode): only when that mix still fails AA on the theme's surfaces, so well-made themes look the same.
 */
export function accentInkOverride(c: ThemeColors, mode: 'light' | 'dark'): string | null {
  const p = parseColor(c.primary);
  if (!p) return null;
  const bgs = [c.background, c.surface, c.surfaceAlt];
  const valid = bgs.map(parseColor).filter((b): b is Rgb => !!b);
  if (!valid.length) return null;
  const css = mode === 'light' ? mix(p, BLACK, 0.12) : mix(p, WHITE, 0.26);
  if (minContrast(css, valid) >= AA_TEXT) return null;
  return ensureContrast(hex(css), bgs);
}

/** Theme colours with unreadable text fixed, plus the brand colour as readable text (`primaryInk`). */
export function guardThemeColors(c: ThemeColors): ThemeColors & { primaryInk: string; borderStrong: string } {
  const bgs = [c.background, c.surface, c.surfaceAlt];
  const fill = parseColor(c.primary);
  const label = parseColor(c.primaryText);
  let primaryText = c.primaryText;
  if (fill && (!label || contrast(label, fill) < AA_TEXT)) {
    primaryText = contrast(WHITE, fill) >= contrast(parseColor(INK_DARK)!, fill) ? '#ffffff' : INK_DARK;
  }
  return {
    ...c,
    text: ensureContrast(c.text, bgs),
    textMuted: ensureContrast(c.textMuted, bgs),
    primaryText,
    primaryInk: ensureContrast(c.primary, bgs),
    borderStrong: ensureContrast(c.border, bgs, AA_NON_TEXT),
  };
}
