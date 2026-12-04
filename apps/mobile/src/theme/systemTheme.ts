/**
 * "Match system" appearance: which of the server's themes to show for the device's light/dark setting. Pure for the
 * plain-Node tests; the React side is in appearance.ts.
 */

interface ThemeLike {
  id: string;
  mode: 'light' | 'dark' | string;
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
 * The theme id to use for `scheme`: the server default when its mode already matches, else the first theme of that
 * mode. Null keeps the server default (no theme of that mode, or the user can't pick themes).
 */
export function systemThemeId(branding: BrandingLike | null | undefined, scheme: 'light' | 'dark' | null | undefined): string | null {
  if (!scheme || !canMatchSystem(branding)) return null;
  const themes = branding!.themes!;
  const modeOf = (t: ThemeLike) => (t.mode === 'light' ? 'light' : 'dark');
  const def = themes.find((t) => t.id === branding!.defaultThemeId) ?? themes[0];
  if (modeOf(def) === scheme) return null;
  return themes.find((t) => modeOf(t) === scheme)?.id ?? null;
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
