/**
 * "Match system" appearance: which of the server's themes to show for the device's light/dark setting. Pure for the
 * plain-Node tests; the React side is in appearance.ts.
 */

interface ThemeLike {
  id: string;
  mode: 'light' | 'dark' | string;
  name?: string;
  builtIn?: boolean;
  brandGradient?: readonly string[] | null;
}

const modeOf = (t: ThemeLike) => (t.mode === 'light' ? 'light' : 'dark');

/** A theme's colour-scheme family: `<id>` and `<id>-light` are one look in dark and light (web Settings › Look). */
export const themeFamily = (id: string) => id.replace(/-light$/, '');

/**
 * The version of `id`'s family in `scheme`: `<family>` (dark) or `<family>-light` (light), when the server has it
 * with that mode. Null when the theme has no sibling.
 */
export function pairedThemeId(themes: readonly ThemeLike[], id: string, scheme: 'light' | 'dark'): string | null {
  const family = themeFamily(id);
  const want = scheme === 'light' ? `${family}-light` : family;
  return themes.find((t) => t.id === want && modeOf(t) === scheme)?.id ?? null;
}

interface BrandingLike {
  themes?: ThemeLike[] | null;
  defaultThemeId?: string | null;
  allowUserThemes?: boolean;
}

/** True when the server offers both a light and a dark theme, so following the system can change anything. */
export function canMatchSystem(branding: BrandingLike | null | undefined): boolean {
  if (!branding?.allowUserThemes || !branding.themes?.length) return false;
  const modes = new Set(branding.themes.map((t) => (t.mode === 'light' ? 'light' : 'dark')));
  return modes.size > 1;
}

/**
 * The theme id to use for `scheme`: the server default when its mode already matches; else its own light / dark
 * version (`<id>` ↔ `<id>-light`, as the web app pairs them); else the Vibe pair (`mediamax` / `mediamax-light`); else
 * the first theme of that mode. Null keeps the server default (no theme of that mode, or the user can't pick themes).
 */
export function systemThemeId(branding: BrandingLike | null | undefined, scheme: 'light' | 'dark' | null | undefined): string | null {
  if (!scheme || !canMatchSystem(branding)) return null;
  const themes = branding!.themes!;
  const def = themes.find((t) => t.id === branding!.defaultThemeId) ?? themes[0]!;
  if (modeOf(def) === scheme) return null;
  return (
    pairedThemeId(themes, def.id, scheme) ??
    pairedThemeId(themes, 'mediamax', scheme) ??
    themes.find((t) => modeOf(t) === scheme)?.id ??
    null
  );
}

export type AppearanceMode = 'system' | 'default' | 'dark' | 'light' | 'custom';

/**
 * Settings › Theme's Dark / Light switch, as on the web (Settings › Look): the dark and light versions of the current
 * family (the picked theme's, else the server default's), else the Vibe pair, else the first theme of each mode.
 */
export function appearancePair(branding: BrandingLike | null | undefined, userThemeId: string | null | undefined): { dark: string | null; light: string | null } {
  const themes = branding?.themes ?? [];
  const family = themeFamily(userThemeId ?? branding?.defaultThemeId ?? '');
  const pairDark = pairedThemeId(themes, family, 'dark');
  const pairLight = pairedThemeId(themes, family, 'light');
  const paired = !!pairDark && !!pairLight;
  const first = (scheme: 'light' | 'dark') => themes.find((t) => modeOf(t) === scheme)?.id ?? null;
  return {
    dark: (paired ? pairDark : null) ?? pairedThemeId(themes, 'mediamax', 'dark') ?? first('dark'),
    light: (paired ? pairLight : null) ?? pairedThemeId(themes, 'mediamax', 'light') ?? first('light'),
  };
}

/** Which appearance choice is on: Match system and Server default both mean "no theme picked". */
export function appearanceMode(branding: BrandingLike | null | undefined, userThemeId: string | null | undefined, matchSystem: boolean): AppearanceMode {
  if (!userThemeId) return matchSystem && canMatchSystem(branding) ? 'system' : 'default';
  const { dark, light } = appearancePair(branding, userThemeId);
  return userThemeId === dark ? 'dark' : userThemeId === light ? 'light' : 'custom';
}

/** Skins: built-in looks with a dark and a light version and their own logo colours (Vibe Rose, Aurora, Ember). */
export function skinsOf<T extends ThemeLike>(themes: readonly T[]): T[] {
  return themes.filter((t) => t.builtIn && modeOf(t) === 'dark' && !!t.brandGradient && themes.some((l) => l.id === `${t.id}-light`));
}

/**
 * The theme to save when a skin is picked, keeping the current appearance: its light version in Light (or with a
 * light server default / device under Server default / Match system), else its dark version.
 */
export function skinThemeId(branding: BrandingLike | null | undefined, skinId: string, mode: AppearanceMode, scheme: 'light' | 'dark' | null | undefined): string {
  const themes = branding?.themes ?? [];
  const serverLight = themes.find((t) => t.id === branding?.defaultThemeId)?.mode === 'light';
  const wantLight = mode === 'light' || (mode === 'default' && serverLight) || (mode === 'system' && scheme === 'light');
  return wantLight ? `${skinId}-light` : skinId;
}

/**
 * The theme id to resolve: an explicit pick always wins; with no pick (server default) and "Match system" on, the
 * theme matching the device's setting.
 */
export function effectiveThemeId(
  branding: BrandingLike | null | undefined,
  userThemeId: string | null | undefined,
  matchSystem: boolean,
  scheme: 'light' | 'dark' | null | undefined,
): string | null {
  if (userThemeId) return userThemeId;
  return matchSystem ? systemThemeId(branding, scheme) : null;
}

/** First run of this version: new installs follow the system; existing installs keep what they had (server default). */
export function initialMatchSystem(hasExistingInstall: boolean): boolean {
  return !hasExistingInstall;
}
