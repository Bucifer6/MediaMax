/**
 * WCAG contrast helpers and the "ink" tokens derived from a theme: text-safe variants of the brand colours, so a
 * theme's primary can stay the fill colour of buttons and highlights while text drawn in it stays readable.
 *
 * Pure (no React Native imports) so the plain-Node tests can load it.
 *  - Text: 4.5:1 against every surface it sits on (WCAG 1.4.3, normal-size text).
 *  - Component boundaries (input outline, switch off-track, ghost button border): 3:1 (WCAG 1.4.11).
 */
import { isValidColor, luminance } from './color';

export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;

const WHITE = '#FFFFFF';
const INK_DARK = '#0B0A1F';

/** WCAG contrast ratio between two opaque colours (1–21). Invalid colours count as black. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The lowest contrast of `fg` against any of `bgs`. */
export function minContrast(fg: string, bgs: string[]): number {
  return bgs.reduce((m, bg) => Math.min(m, contrastRatio(fg, bg)), Infinity);
}

function rgb(c: string): [number, number, number] | null {
  const s = c.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    const n = parseInt(h.slice(0, 6), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.slice(0, 3).every((x) => !isNaN(x))) return [p[0], p[1], p[2]];
  }
  return null;
}

const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * `fg` unchanged when it already reaches `min` against every background; otherwise the closest colour to it (mixed
 * towards white on dark backgrounds, towards black on light ones) that does. Falls back to whichever of white or
 * near-black reads better if even the extreme can't make it (mid-grey backgrounds).
 */
export function ensureContrast(fg: string, bgs: string[], min: number = AA_TEXT): string {
  const from = rgb(fg);
  const valid = bgs.filter((b) => isValidColor(b));
  if (!from || !valid.length) return fg;
  if (minContrast(fg, valid) >= min) return fg;
  // Which way reads: lighten on dark backgrounds, darken on light ones (whichever extreme has more contrast).
  const lighten = minContrast(WHITE, valid) >= minContrast('#000000', valid);
  const target: [number, number, number] = lighten ? [255, 255, 255] : [0, 0, 0];
  if (minContrast(hex(target), valid) < min) {
    return minContrast(WHITE, valid) >= minContrast(INK_DARK, valid) ? WHITE : INK_DARK;
  }
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (minContrast(hex(mixRgb(from, target, mid)), valid) >= min) hi = mid;
    else lo = mid;
  }
  // Rounding to #rrggbb can land just under the target: step on until it doesn't.
  while (hi < 1 && minContrast(hex(mixRgb(from, target, hi)), valid) < min) hi = Math.min(1, hi + 0.005);
  return hex(mixRgb(from, target, hi));
}

/** White or near-black, whichever reads better on `fill` (button labels on the brand colour). */
export function bestOn(fill: string): string {
  return contrastRatio(WHITE, fill) >= contrastRatio(INK_DARK, fill) ? WHITE : INK_DARK;
}

export interface InkColors {
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textMuted: string;
  primary: string;
  primaryText: string;
  accent: string;
  border: string;
  success: string;
  warning: string;
  danger: string;
}

/** Text-safe colours for drawing text (and 3:1 boundaries) on a theme's background and cards. */
export interface Ink {
  /** Body text (the theme's text, adjusted if an admin theme made it unreadable). */
  text: string;
  textMuted: string;
  /** Brand colour as text: links, "See all", active tab label, captions in the brand colour. */
  primary: string;
  /** Label colour on a brand-coloured fill. */
  onPrimary: string;
  accent: string;
  success: string;
  warning: string;
  danger: string;
  /** 3:1 boundary for inputs, switch off-tracks and outlined buttons (the theme's `border` stays for dividers). */
  border: string;
}

/**
 * Derives the ink tokens. Every text colour is checked against background, surface and surfaceAlt (rows, cards,
 * the mini player and sheets all draw text on those) and adjusted only when it fails, so well-made themes are
 * untouched and a careless admin theme can't make the app unreadable.
 */
export function deriveInk(c: InkColors): Ink {
  const bgs = [c.background, c.surface, c.surfaceAlt];
  const primaryText = c.primaryText && contrastRatio(c.primaryText, c.primary) >= AA_TEXT ? c.primaryText : bestOn(c.primary);
  return {
    text: ensureContrast(c.text, bgs, AA_TEXT),
    textMuted: ensureContrast(c.textMuted, bgs, AA_TEXT),
    primary: ensureContrast(c.primary, bgs, AA_TEXT),
    onPrimary: primaryText,
    accent: ensureContrast(c.accent, bgs, AA_TEXT),
    success: ensureContrast(c.success, bgs, AA_TEXT),
    warning: ensureContrast(c.warning, bgs, AA_TEXT),
    danger: ensureContrast(c.danger, bgs, AA_TEXT),
    border: ensureContrast(c.border, bgs, AA_NON_TEXT),
  };
}
