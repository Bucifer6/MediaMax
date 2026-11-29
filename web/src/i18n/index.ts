/**
 * Web/TV interface language. `t(key, vars)` translates with the current language; `syncLocale` (called by the app's
 * Gate on every render) applies the viewer's choice, or this device's language, before anything below it renders.
 * Changing language re-mounts the screens (App.tsx keys them by locale), so plain `t()` calls stay correct without
 * a hook in every component.
 *
 * `core.ts` and `locales/` are copies of shared/src (scripts/sync-types.mjs): edit them there.
 */
import { createTranslator, LOCALES, resolveLocale, type Catalog, type LocaleCode, type Translate, type Vars } from './core';
import { en, type MessageKey } from './locales/en';
import { ro } from './locales/ro';

export { LOCALES, type LocaleCode, type MessageKey };

const CATALOGS: Record<LocaleCode, Catalog> = { en, ro: ro as Catalog };
/** Last language used on this device, so the sign-in screen opens in it before the profile loads. */
const STORE_KEY = 'vibe.uiLanguage';

const deviceLanguages = (): readonly string[] => (typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []);
const stored = (): string | null => {
  try { return localStorage.getItem(STORE_KEY); } catch { return null; }
};

let locale: LocaleCode = resolveLocale(stored(), deviceLanguages());
let translate: Translate = createTranslator(locale, CATALOGS[locale], en);
if (typeof document !== 'undefined') document.documentElement.lang = locale;

const listeners = new Set<() => void>();
/** Called after the language changes (caches of formatted text clear themselves here). */
export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key: MessageKey, vars?: Vars): string {
  return translate(key, vars);
}

/** A Home row's title: built-in rows carry a translation key from the server; an admin's own title is shown as typed. */
export function rowTitle(row: { title: string; titleKey?: string; titleVars?: Record<string, string> }): string {
  return row.titleKey && row.titleKey in en ? t(row.titleKey as MessageKey, row.titleVars) : row.title;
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

/** Apply the signed-in viewer's choice (`null` = this device's language). Returns the language now in use. */
export function syncLocale(choice: string | null | undefined): LocaleCode {
  const next = resolveLocale(choice, deviceLanguages());
  if (choice !== undefined) {
    try {
      if (choice) localStorage.setItem(STORE_KEY, choice);
      else localStorage.removeItem(STORE_KEY);
    } catch { /* private mode */ }
  }
  if (next !== locale) {
    locale = next;
    translate = createTranslator(locale, CATALOGS[locale], en);
    document.documentElement.lang = locale;
    for (const fn of listeners) fn();
  }
  return locale;
}
