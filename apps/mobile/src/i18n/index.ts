/**
 * Phone/TV interface language. `t(key, vars)` translates with the current language; `syncLocale` (called by the
 * root layout on every render) applies the signed-in profile's choice, or this device's language, before the
 * screens render. Changing language re-mounts the screens (the root layout keys them by locale), so plain `t()`
 * calls stay correct without a hook in every component.
 *
 * `core.ts` and `locales/` are copies of shared/src (scripts/sync-types.mjs): edit them there.
 */
import { createTranslator, LOCALES, resolveLocale, type Catalog, type LocaleCode, type Translate, type Vars } from './core';
import { en, type MessageKey } from './locales/en';
import { es } from './locales/es';
import { fr } from './locales/fr';
import { it } from './locales/it';
import { ro } from './locales/ro';

export { LOCALES, type LocaleCode, type MessageKey };

const CATALOGS: Record<LocaleCode, Catalog> = { en, ro: ro as Catalog, es: es as Catalog, fr: fr as Catalog, it: it as Catalog };

/** The device's languages, best first (Intl knows the system locale on Hermes and JSC). */
function deviceLanguages(): readonly string[] {
  try {
    const l = Intl.DateTimeFormat().resolvedOptions().locale;
    return l ? [l] : [];
  } catch {
    return [];
  }
}

let locale: LocaleCode = resolveLocale(null, deviceLanguages());
let translate: Translate = createTranslator(locale, CATALOGS[locale], en);

export function t(key: MessageKey, vars?: Vars): string {
  return translate(key, vars);
}

/** A Home row's title: built-in rows carry a translation key from the server; an admin's own title is shown as typed. */
export function rowTitle(row: { title: string; titleKey?: string; titleVars?: Record<string, string> }): string {
  return row.titleKey && row.titleKey in en ? t(row.titleKey as MessageKey, row.titleVars) : row.title;
}

/** An item's title for display: server-made playlists ("Liked Songs") carry a translation key so they read in the viewer's language. */
export function itemTitle(item: { title: string; titleKey?: string; titleVars?: Record<string, string> }): string {
  return rowTitle(item);
}

export function getLocale(): LocaleCode {
  return locale;
}

/** The language this device would pick on its own (for "Same as this device"). */
export function deviceLocale(): LocaleCode {
  return resolveLocale(null, deviceLanguages());
}

/** Apply the signed-in profile's choice (`null`/missing = this device's language). Returns the language now in use. */
export function syncLocale(choice: string | null | undefined): LocaleCode {
  const next = resolveLocale(choice, deviceLanguages());
  if (next !== locale) {
    locale = next;
    translate = createTranslator(locale, CATALOGS[locale], en);
  }
  return locale;
}
