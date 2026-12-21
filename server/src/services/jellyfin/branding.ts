/** Jellyfin apps: Vibe's branding in the shapes Jellyfin's website reads (login notice, custom CSS, splash screen). */
import type { Branding } from '@mediamax/shared';

const ASSET = /^\/api\/v1\/branding\/assets\/[\w.-]+$/;

/** The URL only when it is one of Vibe's own branding assets, so nothing else can reach the CSS. */
export function assetPath(url: string | null | undefined): string | null {
  return typeof url === 'string' && ASSET.test(url) ? url : null;
}

export function jellyfinCss(b: Branding): string {
  const logo = assetPath(b.logoWideUrl) ?? assetPath(b.logoUrl);
  if (!logo) return '';
  return `.pageTitleWithDefaultLogo{background-image:url("${logo}")}.splashLogo{background-image:url("${logo}")}`;
}

export function brandingConfiguration(b: Branding): { LoginDisclaimer: string | null; CustomCss: string | null; SplashscreenEnabled: boolean } {
  return {
    LoginDisclaimer: b.loginMessage || null,
    CustomCss: jellyfinCss(b) || null,
    SplashscreenEnabled: assetPath(b.loginBackgroundUrl) !== null,
  };
}
