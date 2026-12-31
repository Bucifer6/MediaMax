/**
 * The language of the page of Vibe Worker: that of the browser, else English. In this page it also stands in for the web app's own `i18n` in the parts that are
 * taken from there (vite.worker.config.ts), with only the texts of texts.ts.
 */
import { createTranslator, resolveLocale, type LocaleCode, type Vars } from '../src/i18n/core';
import type { MessageKey } from '../src/i18n/locales/en';
import { en, others } from 'virtual:worker-texts';

export type { MessageKey };

let locale: LocaleCode = 'en';
let translate = createTranslator(locale, en, en);

async function takeBrowsersLanguage() {
  const wanted = resolveLocale(null, navigator.languages);
  const load = others[wanted];
  if (!load) return;
  const { default: texts } = await load();
  translate = createTranslator(wanted, texts, en);
  locale = wanted;
  document.documentElement.lang = wanted;
}
/** Nothing is to be drawn before. (A language that doesn't come leaves English.) */
export const ready: Promise<void> = takeBrowsersLanguage().catch(() => undefined);

export const t = (key: MessageKey, vars?: Vars): string => translate(key, vars);
export const getLocale = (): LocaleCode => locale;
export const formatLocale = (): string => locale;
/** The language doesn't change while the page is open. */
export const onLocaleChange = () => () => undefined;
