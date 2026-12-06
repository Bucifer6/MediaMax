/**
 * Server-made text the viewer reads (notification titles, Wrapped, the AI and DJ status lines) in the viewer's language:
 * their own choice (preferences.uiLanguage), else the language the app sends as Accept-Language, else English.
 * Logs, the activity feed and messages to chat apps stay in English.
 *
 * Stored text (notifications) keeps a key and its values, translated when it is read, so it follows a language change.
 */
import type { FastifyRequest } from 'fastify';
import type { I18nText, User } from '@mediamax/shared';
import { createTranslator, resolveLocale, type Catalog, type LocaleCode, type Translate } from './i18n/core.js';
import { en } from './i18n/locales/en.js';
import { es } from './i18n/locales/es.js';
import { fr } from './i18n/locales/fr.js';
import { it } from './i18n/locales/it.js';
import { ro } from './i18n/locales/ro.js';

const TRANSLATORS: Record<LocaleCode, Translate> = {
  en: createTranslator('en', en as Catalog, en as Catalog),
  ro: createTranslator('ro', ro as Catalog, en as Catalog),
  es: createTranslator('es', es as Catalog, en as Catalog),
  fr: createTranslator('fr', fr as Catalog, en as Catalog),
  it: createTranslator('it', it as Catalog, en as Catalog),
};

export function translator(locale: LocaleCode): Translate {
  switch (locale) {
    case 'ro': return TRANSLATORS.ro;
    case 'es': return TRANSLATORS.es;
    case 'fr': return TRANSLATORS.fr;
    case 'it': return TRANSLATORS.it;
    default: return TRANSLATORS.en;
  }
}

/** `ro-RO,ro;q=0.9,en;q=0.8` → ['ro-RO', 'ro', 'en'], best first. */
export function acceptLanguages(header: string | string[] | undefined): string[] {
  const h = Array.isArray(header) ? header[0] : header;
  if (!h) return [];
  return h.split(',').map((part, i) => {
    const [tag, ...params] = part.trim().split(';');
    const q = Number(params.find((p) => p.trim().startsWith('q='))?.trim().slice(2) ?? 1);
    return { tag: tag!.trim(), q: Number.isFinite(q) ? q : 0, i };
  }).filter((x) => x.tag && x.tag !== '*' && x.q > 0).sort((a, b) => b.q - a.q || a.i - b.i).map((x) => x.tag).slice(0, 10);
}

export const userLocale = (user: Pick<User, 'preferences'> | null | undefined, languages: readonly string[] = []): LocaleCode =>
  resolveLocale(user?.preferences?.uiLanguage ?? null, languages);

/** The language of the person making this request. */
export const requestLocale = (req: Pick<FastifyRequest, 'headers'> & { auth?: { user: User } | null }): LocaleCode =>
  userLocale(req.auth?.user, acceptLanguages(req.headers['accept-language']));

/** A translator for the person making this request. */
export const reqT = (req: Pick<FastifyRequest, 'headers'> & { auth?: { user: User } | null }): Translate => translator(requestLocale(req));

/** A translator for a user outside a request (live events): their own choice, else English. */
export const userT = (user: Pick<User, 'preferences'> | null | undefined): Translate => translator(userLocale(user));

/** Render a stored key and its values; values may themselves be keys (e.g. "Episode 3" inside a title). */
export function render(t: Translate, text: I18nText): string {
  const vars: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(text.vars ?? {})) vars[k] = typeof v === 'object' && v ? render(t, v) : v;
  return t(text.key, vars);
}

export const tx = (key: string, vars?: I18nText['vars']): I18nText => (vars ? { key, vars } : { key });
