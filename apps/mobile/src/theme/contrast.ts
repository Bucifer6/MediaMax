/**
 * WCAG contrast helpers and the "ink" tokens derived from a theme: text-safe variants of the brand colours, so a
 * theme's primary can stay the fill colour of buttons and highlights while text drawn in it stays readable.
 *
 * Pure (no React Native imports) so the plain-Node tests can load it.
 *  - Text: 4.5:1 against every surface it sits on (WCAG 1.4.3, normal-size text); 3:1 for large text (≥ 24, or
 *    ≥ 18.5 and bold) and for labels on the brand fill (buttons), see `onPrimary`.
 *  - Component boundaries (input outline, switch off-track, ghost button border): 3:1 (WCAG 1.4.11).
 *  - Translucent colours are composited over what they sit on before measuring.
 */
import { isValidColor, luminance } from './color';

export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;
/** Large text (WCAG 1.4.3: 18 pt, or 14 pt bold). */
export const AA_LARGE_TEXT = 3;

const WHITE = '#FFFFFF';
const INK_DARK = '#0B0A1F';

type Rgba = [number, number, number, number];

function rgba(c: string): Rgba | null {
  const s = c.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = h.split('').map((x) => x + x).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const n = parseInt(h.slice(0, 6), 16);
    const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a];
  }
  m = /^rgba?\(([^)]+)\)$/i.exec(s);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.slice(0, 3).every((x) => !isNaN(x))) return [p[0], p[1], p[2], p.length > 3 && !isNaN(p[3]) ? Math.max(0, Math.min(1, p[3])) : 1];
  }
  return null;
}

function rgb(c: string): [number, number, number] | null {
  const v = rgba(c);
  return v ? [v[0], v[1], v[2]] : null;
}

const hex = (c: [number, number, number]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;

/**
 * `fg` drawn over `bg`, as one opaque colour (source-over). An opaque `fg` comes back unchanged (as given); a
 * translucent `bg` is taken as opaque (composite it over its own backdrop first).
 */
export function composite(fg: string, bg: string): string {
  const f = rgba(fg);
  if (!f || f[3] >= 1) return fg;
  const b = rgb(bg) ?? [0, 0, 0];
  const a = f[3];
  return hex([f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a)]);
}

/** WCAG contrast ratio of `a` (text, may be translucent: composited over `b`) on `b` (1–21). Invalid colours count as black. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(composite(a, b));
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The lowest contrast of `fg` against any of `bgs`. */
export function minContrast(fg: string, bgs: string[]): number {
  return bgs.reduce((m, bg) => Math.min(m, contrastRatio(fg, bg)), Infinity);
}

/** Contrast text of this size (pt / dp) and weight needs: 3:1 when large (≥ 24, or ≥ 18.5 bold), else 4.5:1. */
export function textContrastMin(fontSize: number, weight?: string | number | null): number {
  const w = weight === 'bold' ? 700 : Number(weight ?? 400);
  return fontSize >= 24 || (fontSize >= 18.5 && w >= 700) ? AA_LARGE_TEXT : AA_TEXT;
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * `fg` unchanged when it already reaches `min` against every background; otherwise the closest colour to it (mixed
 * towards white on dark backgrounds, towards black on light ones) that does. Falls back to whichever of white or
 * near-black reads better if even the extreme can't make it (mid-grey backgrounds).
 */
export function ensureContrast(fg: string, bgs: string[], min: number = AA_TEXT): string {
  const valid = bgs.filter((b) => isValidColor(b));
  if (!rgb(fg) || !valid.length) return fg;
  if (minContrast(fg, valid) >= min) return fg;
  // A translucent colour that fails is replaced by an opaque one, starting from how it looks on the first backdrop.
  const from = rgb(composite(fg, valid[0]))!;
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

/**
 * The dark backdrops of the video player and Now Playing (black, or blurred artwork under a dark scrim): text on them
 * is measured against black and a dark grey, so artwork showing through the scrim is covered too.
 */
export const DARK_BACKDROP: readonly string[] = ['#000000', '#2A2A2A'];

const inkCache = new Map<string, string>();

/** `ensureContrast`, memoised: for text drawn on a known backdrop on every render (T's `on` prop). */
export function inkOn(fg: string, bgs: readonly string[], min: number = AA_TEXT): string {
  const key = `${fg}|${bgs.join(',')}|${min}`;
  let v = inkCache.get(key);
  if (v === undefined) {
    if (inkCache.size > 256) inkCache.clear();
    v = ensureContrast(fg, [...bgs], min);
    inkCache.set(key, v);
  }
  return v;
}

/**
 * `fill` darkened (mixed towards black) just enough for white text to reach `min` on it; unchanged when it already
 * does. For coloured tiles with white labels (Library tiles), whose light-theme tints are too pale for white.
 */
export function shadeForWhite(fill: string, min: number = AA_TEXT): string {
  const from = rgb(fill);
  if (!from) return fill;
  if (contrastRatio(WHITE, fill) >= min) return fill;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) / 2;
    if (contrastRatio(WHITE, hex(mixRgb(from, [0, 0, 0], mid))) >= min) hi = mid;
    else lo = mid;
  }
  while (hi < 1 && contrastRatio(WHITE, hex(mixRgb(from, [0, 0, 0], hi))) < min) hi = Math.min(1, hi + 0.005);
  return hex(mixRgb(from, [0, 0, 0], hi));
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
  /** Label colour on a brand-coloured fill for buttons and other large / bold labels (3:1). */
  onPrimary: string;
  /** Small text on a brand-coloured fill (badges, counters, initials in avatars): 4.5:1. */
  onPrimarySmall: string;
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
  // Cards and sheets may be translucent over the background: measure what is actually seen.
  const bg = composite(c.background, '#000000');
  const bgs = [bg, composite(c.surface, bg), composite(c.surfaceAlt, bg)];
  const fill = composite(c.primary, bg);
  const keepOn = (min: number) => (c.primaryText && isValidColor(c.primaryText) && contrastRatio(c.primaryText, fill) >= min ? c.primaryText : bestOn(fill));
  return {
    text: ensureContrast(c.text, bgs, AA_TEXT),
    textMuted: ensureContrast(c.textMuted, bgs, AA_TEXT),
    primary: ensureContrast(c.primary, bgs, AA_TEXT),
    onPrimary: keepOn(AA_LARGE_TEXT),
    onPrimarySmall: keepOn(AA_TEXT),
    accent: ensureContrast(c.accent, bgs, AA_TEXT),
    success: ensureContrast(c.success, bgs, AA_TEXT),
    warning: ensureContrast(c.warning, bgs, AA_TEXT),
    danger: ensureContrast(c.danger, bgs, AA_TEXT),
    border: ensureContrast(c.border, bgs, AA_NON_TEXT),
  };
}
