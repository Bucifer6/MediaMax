/**
 * Web/TV interface language. `t(key, vars)` translates with the current language; `syncLocale` (called by the app's
 * Gate on every render) applies the viewer's choice, or this device's language, before anything below it renders.
 * Changing language re-mounts the screens (App.tsx keys them by locale), so plain `t()` calls stay correct without
 * a hook in every component.
 *
 * `core.ts` and `locales/` are copies of shared/src (scripts/sync-types.mjs): edit them there.
 */
import { BUILTIN_ROW_TITLE_KEYS, createTranslator, LOCALES, resolveLocale, type Catalog, type LocaleCode, type Translate, type Vars } from './core';
import { en, type MessageKey } from './locales/en';

export { LOCALES, type LocaleCode, type MessageKey };

// English is bundled statically as the default and fallback catalog; other languages load on demand so TV and
// mobile cold starts don't download and parse ~2 MB of unused dictionaries before the first screen can paint.
const CATALOGS: Partial<Record<LocaleCode, Catalog>> = { en };
const LOADERS: Partial<Record<LocaleCode, () => Promise<Catalog>>> = {
  es: () => import('./locales/es').then((m) => m.es as Catalog),
  fr: () => import('./locales/fr').then((m) => m.fr as Catalog),
  it: () => import('./locales/it').then((m) => m.it as Catalog),
  ro: () => import('./locales/ro').then((m) => m.ro as Catalog),
};
const loading = new Map<LocaleCode, Promise<void>>();
let catalogRevision = 0;

/** Last language used on this device, so the sign-in screen opens in it before the profile loads. */
const STORE_KEY = 'vibe.uiLanguage';

const deviceLanguages = (): readonly string[] => (typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []);
const stored = (): string | null => {
  try { return localStorage.getItem(STORE_KEY); } catch { return null; }
};

let locale: LocaleCode = resolveLocale(stored(), deviceLanguages());
let translate: Translate = createTranslator(locale, CATALOGS[locale] ?? en, en);
if (typeof document !== 'undefined') document.documentElement.lang = locale;

const listeners = new Set<() => void>();
/** Called after the language changes or its catalog finishes loading (caches of formatted text clear themselves here). */
export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** True when a language's dictionary is already loaded in memory. */
export function hasLocaleCatalog(code: LocaleCode): boolean {
  return !!CATALOGS[code];
}

/** Monotonic counter bumped whenever a lazy-loaded locale catalog becomes active (used to re-key screens). */
export function getLocaleRevision(): number {
  return catalogRevision;
}

/** Load a non-English language chunk on demand. Safe to call repeatedly; resolves immediately when already cached. */
export function ensureLocale(code: LocaleCode): Promise<void> {
  if (CATALOGS[code]) return Promise.resolve();
  const load = LOADERS[code];
  if (!load) return Promise.resolve();
  let p = loading.get(code);
  if (!p) {
    p = load()
      .then((cat) => {
        CATALOGS[code] = cat;
        if (locale === code) {
          translate = createTranslator(locale, cat, en);
          catalogRevision += 1;
          for (const fn of listeners) fn();
        }
      })
      .catch(() => {
        /* keep English fallback; retry on next switch */
      })
      .finally(() => {
        loading.delete(code);
      });
    loading.set(code, p);
  }
  return p;
}

export function t(key: MessageKey, vars?: Vars): string {
  return translate(key, vars);
}

/** A Home row's title: built-in rows carry a translation key from the server; an admin's own title is shown as typed. */
export function rowTitle(row: { title: string; titleKey?: string; titleVars?: Record<string, string> }): string {
  return row.titleKey && row.titleKey in en ? t(row.titleKey as MessageKey, row.titleVars) : row.title;
}

/** The shipped default taglines (server branding default, web fallback): shown in the interface language. */
const DEFAULT_TAGLINES = new Set(['Your media. Your vibe.', 'Your media. Everywhere.']);
/** The login-screen tagline: the built-in default in the interface language, an admin's own as typed. */
export function brandingTagline(tagline: string): string {
  return DEFAULT_TAGLINES.has(tagline.trim()) ? t('web.login.defaultTagline') : tagline;
}

/** A Home row title as configured: a built-in one ("Next Up") in the interface language, an admin's own as typed. */
export function configuredRowTitle(title: string): string {
  const key = BUILTIN_ROW_TITLE_KEYS[title];
  return key && key in en ? t(key as MessageKey) : title;
}

export function getLocale(): LocaleCode {
  return locale;
}

/**
 * The locale for dates and numbers: the device's own regional variant when it speaks the interface language
 * ("en-GB" keeps day-month dates for English), else the interface language itself.
 */
export function formatLocale(): string {
  return deviceLanguages().find((l) => l.toLowerCase().split(/[-_]/)[0] === locale) ?? locale;
}

/** The language this device would pick on its own (for "Same as this device"). */
export function deviceLocale(): LocaleCode {
  return resolveLocale(null, deviceLanguages());
}

const GROUP_KEYS: Record<string, MessageKey> = {
  'Go to': 'group.goTo', Libraries: 'group.libraries', 'Live & IPTV': 'group.liveIptv', You: 'group.you', Settings: 'group.settings',
  Admin: 'group.admin', Actions: 'group.actions', Titles: 'group.titles', Channels: 'group.channels', Server: 'group.server', Media: 'group.media',
  People: 'group.people', 'Live TV': 'group.liveTv', Playback: 'group.playback', 'Look & feel': 'group.lookFeel', System: 'group.system',
};
/** A menu group's name for display (the code keeps the English name as its id). */
export function groupName(g: string): string {
  const k = GROUP_KEYS[g];
  return k ? t(k) : g;
}

/** Apply the signed-in viewer's choice (`null` = this device's language). Returns the language now in use. */
export function syncLocale(choice: string | null | undefined): LocaleCode {
  // Signed out (`undefined`): keep the last language used on this device.
  const next = resolveLocale(choice === undefined ? stored() : choice, deviceLanguages());
  if (choice !== undefined) {
    try {
      if (choice) localStorage.setItem(STORE_KEY, choice);
      else localStorage.removeItem(STORE_KEY);
    } catch { /* private mode */ }
  }
  if (next !== locale) {
    locale = next;
    translate = createTranslator(locale, CATALOGS[locale] ?? en, en);
    if (typeof document !== 'undefined') document.documentElement.lang = locale;
    for (const fn of listeners) fn();
  }
  if (!CATALOGS[locale]) void ensureLocale(locale);
  return locale;
}
