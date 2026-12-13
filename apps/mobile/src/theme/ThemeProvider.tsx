/**
 * Server-driven theme. Everything visual derives from the active `Theme`
 * (branding.defaultThemeId or the user's own pick) so that a branding change
 * pushed over the WebSocket re-themes the whole app instantly.
 */
import * as Font from 'expo-font';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import type { CardSize, PosterShape, Theme, ThemeColors } from '@/api/types';
import { FALLBACK_THEME } from './defaults';
import { isValidColor, withAlpha } from './color';
import { windowClasses, type HeightClass, type WidthClass } from './sizeClass';
import { deriveInk, type Ink } from './contrast';
import { minTouchFor, PHONE_TYPE, tvPlatform, tvSafeArea, tvType, type TvSafeArea } from './tokens';
import { fontPlan, vibeFont, type Face, type FontPlan } from './fontPlan';
import { useVibeFonts } from './fonts';

export interface CardMetrics {
  posterWidth: number;
  posterHeight: number;
  landscapeWidth: number;
  landscapeHeight: number;
  squareSize: number;
  channelWidth: number;
  channelHeight: number;
  gap: number;
}

export interface AppTheme {
  theme: Theme;
  colors: ThemeColors;
  dark: boolean;
  isTV: boolean;
  /** Window size (width: minus side safe areas / the navigation rail inside screens; see ThemeWidthInset). */
  width: number;
  height: number;
  /** Window width ≥ 600 (medium or expanded width class): tablets, foldables' inner screens, phones in landscape. */
  wide: boolean;
  /** Window size classes (src/theme/sizeClass.ts); TV is always treated as not compact. */
  widthClass: WidthClass;
  heightClass: HeightClass;
  /** Window height < 480 (phone landscape, iPhone Duo outer display in landscape, Flip cover screen). */
  compactHeight: boolean;
  /** compactHeight and wider than tall: lay out side by side instead of stacking. */
  shortLandscape: boolean;
  /** Window width ≥ 840: tablets in landscape, unfolded foldables in landscape. */
  expanded: boolean;
  /** Scale a TV design value (authored for a 1280pt-wide screen); identity on phones. */
  s: (n: number) => number;
  radius: number;
  /** Body font family (regular / bold) for plain text inputs, or undefined for the system font. T uses `fonts`. */
  font: string | undefined;
  fontBold: string | undefined;
  /** Body and display faces (src/theme/fontPlan.ts); a 'vibe' face falls back to the system font until loaded. */
  fonts: FontPlan;
  space: { xs: number; sm: number; md: number; lg: number; xl: number; xxl: number; gutter: number };
  text: { hero: number; title: number; heading: number; body: number; small: number; caption: number };
  card: CardMetrics;
  /** Corner radius for a card of the given size, honouring theme.posterShape. */
  shapeRadius: (w: number, h: number) => number;
  /** Translucent overlay colour helpers. */
  alpha: (c: string, a: number) => string;
  /** Text-safe colours (4.5:1 on background and cards) and the 3:1 control border: see contrast.ts. */
  ink: Ink;
  /** TV overscan-safe margins (zero on phones, where safe-area insets apply instead). */
  tvSafe: TvSafeArea;
  /** Minimum touch target on this platform (44 pt iOS, 48 dp Android). */
  minTouch: number;
}

const CARD_WIDTH: Record<'phone' | 'tv', Record<CardSize, number>> = {
  phone: { small: 96, medium: 118, large: 148 },
  tv: { small: 150, medium: 180, large: 220 },
};

function shapeRadiusFor(shape: PosterShape, base: number, w: number, h: number) {
  switch (shape) {
    case 'square':
      return Math.min(3, base);
    case 'pill':
      return Math.min(w, h) / 2;
    case 'rounded':
    default:
      return base;
  }
}

/** Remote fonts: native can only load real font files (ttf/otf), not Google Fonts CSS. */
function useRemoteFont(theme: Theme): string | undefined {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const family = theme.fontFamily?.split(',')[0]?.replace(/["']/g, '').trim();
  const url = theme.fontUrl ?? null;
  const isFile = !!url && /\.(ttf|otf)(\?|$)/i.test(url);
  useEffect(() => {
    if (!family || !isFile || !url || loaded[family]) return;
    let alive = true;
    Font.loadAsync({ [family]: url })
      .then(() => alive && setLoaded((l) => ({ ...l, [family]: true })))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [family, url, isFile, loaded]);
  if (!family || family.toLowerCase() === 'system' || family.toLowerCase().includes('system-ui')) return undefined;
  // Only use families we actually loaded: an unknown family name errors on iOS.
  return loaded[family] ? family : undefined;
}

const ThemeContext = createContext<AppTheme | null>(null);

/** A face usable right now: the bundled faces only once loaded. */
function usable(face: Face, vibeReady: boolean): Face {
  return face.kind === 'vibe' && !vibeReady ? { kind: 'system' } : face;
}

function familyOf(face: Face, weight: number): string | undefined {
  if (face.kind === 'remote') return face.family;
  if (face.kind === 'vibe') return vibeFont(face.face, weight).fontFamily;
  return undefined;
}

export function buildAppTheme(theme: Theme, width: number, height: number, font: string | undefined, vibeReady = false): AppTheme {
  const isTV = Platform.isTV;
  const colors: ThemeColors = { ...FALLBACK_THEME.colors };
  for (const k of Object.keys(colors) as (keyof ThemeColors)[]) {
    if (isValidColor(theme.colors?.[k])) colors[k] = theme.colors[k];
  }
  // Contrast guard: admin themes are taken as given, so text colours that fail on their own surfaces are adjusted
  // (only when they fail). `primary` stays the brand fill; text in the brand colour uses `ink.primary`.
  const ink = deriveInk(colors);
  colors.text = ink.text;
  colors.textMuted = ink.textMuted;
  colors.primaryText = ink.onPrimary;
  const tvScale = isTV ? width / 1280 : 1;
  const s = (n: number) => Math.round(n * tvScale);
  const tvOs = tvPlatform(Platform.OS);
  const tvSafe = isTV ? tvSafeArea(s, tvOs) : { side: 0, top: 0, bottom: 0 };
  const classes = windowClasses(width, height, isTV);
  const wide = classes.wide;
  const base = isTV ? CARD_WIDTH.tv[theme.cardSize] ?? 180 : CARD_WIDTH.phone[theme.cardSize] ?? 118;
  const posterWidth = isTV ? s(base) : Math.round(base * (wide ? 1.25 : 1));
  const landscapeWidth = Math.round(posterWidth * 1.9);
  const radius = isTV ? s(theme.radius ?? 12) : theme.radius ?? 12;
  const card: CardMetrics = {
    posterWidth,
    posterHeight: Math.round(posterWidth * 1.5),
    landscapeWidth,
    landscapeHeight: Math.round((landscapeWidth * 9) / 16),
    squareSize: Math.round(posterWidth * 1.15),
    channelWidth: Math.round(posterWidth * 1.7),
    channelHeight: Math.round(posterWidth * 1.15),
    gap: isTV ? s(22) : 12,
  };
  const plan = fontPlan(theme, font);
  const fonts: FontPlan = { body: usable(plan.body, vibeReady), display: usable(plan.display, vibeReady) };
  return {
    theme,
    colors,
    dark: theme.mode !== 'light',
    isTV,
    width,
    height,
    ...classes,
    s,
    radius,
    font: familyOf(fonts.body, 400),
    fontBold: familyOf(fonts.body, 700),
    fonts,
    space: isTV
      ? { xs: s(4), sm: s(8), md: s(16), lg: s(24), xl: s(36), xxl: s(56), gutter: tvSafe.side }
      : { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48, gutter: wide ? 28 : 16 },
    text: isTV ? tvType(s, tvOs) : { ...PHONE_TYPE },
    card,
    shapeRadius: (w, h) => shapeRadiusFor(theme.posterShape, radius, w, h),
    alpha: withAlpha,
    ink,
    tvSafe,
    minTouch: minTouchFor(Platform.OS),
  };
}

export function ThemeProvider({ theme, children }: { theme: Theme; children: React.ReactNode }) {
  const { width, height } = useWindowDimensions();
  const font = useRemoteFont(theme);
  const vibeReady = useVibeFonts();
  const value = useMemo(() => buildAppTheme(theme, width, height, font, vibeReady), [theme, width, height, font, vibeReady]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * For content laid out inside side padding (horizontal safe areas, the tabs' navigation rail): `t.width` becomes the
 * width actually available, so screens that size rows, grids or heroes from it don't overflow. The size classes
 * (wide, widthClass…) stay those of the window, as Material / Apple define them.
 */
export function ThemeWidthInset({ inset, children }: { inset: number; children: React.ReactNode }) {
  const parent = useTheme();
  const value = useMemo(() => (inset > 0 ? { ...parent, width: Math.max(0, parent.width - inset) } : parent), [parent, inset]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/**
 * The theme for content drawn on a fixed black background whatever the theme (Now Playing): the neutrals (background,
 * surfaces, text, borders) come from the default dark palette, so shared controls inside (Chip, Input, ghost Button,
 * muted Text) stay readable under a light theme. The theme's brand colours stay. A dark theme is returned as is.
 */
export function onDarkTheme(parent: AppTheme): AppTheme {
  if (parent.dark) return parent;
  const d = FALLBACK_THEME.colors;
  const colors: ThemeColors = { ...parent.colors, background: d.background, surface: d.surface, surfaceAlt: d.surfaceAlt, text: d.text, textMuted: d.textMuted, border: d.border, overlay: d.overlay };
  const ink = deriveInk(colors);
  colors.text = ink.text;
  colors.textMuted = ink.textMuted;
  colors.primaryText = ink.onPrimary;
  return { ...parent, colors, ink, dark: true, theme: { ...parent.theme, mode: 'dark', colors } };
}

/** Children see `onDarkTheme` of the current theme (see there). */
export function OnDarkTheme({ children }: { children: React.ReactNode }) {
  const parent = useTheme();
  const value = useMemo(() => onDarkTheme(parent), [parent]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): AppTheme {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme outside ThemeProvider');
  return ctx;
}
