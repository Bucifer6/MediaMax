/**
 * Which typefaces the app draws with (pure, for the plain-Node tests; the font files are in fonts.ts).
 *
 * The web app's Vibe pairing (docs/DESIGN.md › Typography): Outfit for display (hero, page and section titles, 22 px
 * and up on the 1280 canvas) and Figtree for everything else. Both ship with the app (assets/fonts, SIL OFL 1.1) as
 * static weights, so they need no download and work offline.
 *
 *  - A theme whose font file (fontUrl ending in .ttf / .otf) has loaded: that face everywhere, headings included,
 *    as on the web.
 *  - A theme asking for the system font explicitly (`system-ui`, `-apple-system`): the system font.
 *  - A theme set in Outfit: Outfit everywhere (the web keeps a theme's own face for headings).
 *  - Anything else (Figtree, the fallback theme's 'System', Inter, a Google Fonts CSS link native can't load): the
 *    Vibe pairing.
 */

export type VibeFace = 'figtree' | 'outfit';

export type Face =
  | { kind: 'vibe'; face: VibeFace }
  | { kind: 'remote'; family: string }
  | { kind: 'system' };

export interface FontPlan {
  body: Face;
  display: Face;
}

/** The first family in a CSS font stack, unquoted and lower-cased ('' when none). */
export function firstFamily(fontFamily: string | null | undefined): string {
  return (fontFamily ?? '').split(',')[0]!.replace(/["']/g, '').trim().toLowerCase();
}

const SYSTEM_FAMILIES = new Set(['system-ui', '-apple-system', 'ui-sans-serif', 'blinkmacsystemfont']);

/** `remoteFamily`: the theme's own font, once its file has loaded (useRemoteFont in ThemeProvider). */
export function fontPlan(theme: { fontFamily?: string | null }, remoteFamily?: string | null): FontPlan {
  if (remoteFamily) return { body: { kind: 'remote', family: remoteFamily }, display: { kind: 'remote', family: remoteFamily } };
  const fam = firstFamily(theme.fontFamily);
  if (SYSTEM_FAMILIES.has(fam)) return { body: { kind: 'system' }, display: { kind: 'system' } };
  if (fam === 'outfit' || fam === 'outfit variable') return { body: { kind: 'vibe', face: 'outfit' }, display: { kind: 'vibe', face: 'outfit' } };
  return { body: { kind: 'vibe', face: 'figtree' }, display: { kind: 'vibe', face: 'outfit' } };
}

/** Text variants set in the display face: hero and titles everywhere, section headings on TV (24 on the 1280 canvas). */
export function isDisplayVariant(variant: string, isTV: boolean): boolean {
  return variant === 'hero' || variant === 'title' || (isTV && variant === 'heading');
}

/** The bundled static weights, by face (italic: Figtree only). Keys are the names fonts.ts registers them under. */
export const VIBE_WEIGHTS: Record<VibeFace, Record<number, string>> = {
  figtree: { 400: 'Figtree_400Regular', 500: 'Figtree_500Medium', 600: 'Figtree_600SemiBold', 700: 'Figtree_700Bold', 800: 'Figtree_800ExtraBold', 900: 'Figtree_900Black' },
  outfit: { 500: 'Outfit_500Medium', 600: 'Outfit_600SemiBold', 700: 'Outfit_700Bold', 800: 'Outfit_800ExtraBold' },
};
export const VIBE_ITALIC: Partial<Record<VibeFace, Record<number, string>>> = {
  figtree: { 400: 'Figtree_400Regular_Italic', 700: 'Figtree_700Bold_Italic' },
};

/** A React Native fontWeight as a number (bold → 700, normal / unset → 400). */
export function numericWeight(w: string | number | null | undefined): number {
  if (w === 'bold') return 700;
  const n = typeof w === 'number' ? w : Number(w);
  return Number.isFinite(n) && n > 0 ? n : 400;
}

function nearest(available: Record<number, string>, w: number): number {
  const keys = Object.keys(available).map(Number);
  // Closest weight; on a tie the heavier one (text never comes out lighter than asked).
  return keys.reduce((best, k) => (Math.abs(k - w) < Math.abs(best - w) || (Math.abs(k - w) === Math.abs(best - w) && k > best) ? k : best), keys[0]!);
}

/**
 * The registered family name, weight and style to draw a bundled face at `weight`. Each static file is its own
 * family, so the weight / italic of the chosen file is returned too: passing the file's own weight keeps iOS and
 * Android from synthesising bold or italic on top of it.
 */
export type StaticWeight = '400' | '500' | '600' | '700' | '800' | '900';

export function vibeFont(face: VibeFace, weight: string | number | null | undefined, italic = false): { fontFamily: string; fontWeight: StaticWeight; fontStyle: 'normal' | 'italic' } {
  const w = numericWeight(weight);
  const italics = italic ? VIBE_ITALIC[face] : undefined;
  if (italics) {
    const k = nearest(italics, w);
    return { fontFamily: italics[k]!, fontWeight: String(k) as StaticWeight, fontStyle: 'italic' };
  }
  const table = VIBE_WEIGHTS[face];
  const k = nearest(table, w);
  // No italic file for this face: keep fontStyle so the platform slants it.
  return { fontFamily: table[k]!, fontWeight: String(k) as StaticWeight, fontStyle: italic ? 'italic' : 'normal' };
}

/** Default weight of a display-face title in Outfit (DESIGN.md: 600–650, tight tracking). */
export const DISPLAY_WEIGHT = '600';
/** Outfit display tracking: −0.02 em. */
export const displayTracking = (size: number) => Math.round(size * -0.02 * 10) / 10;
