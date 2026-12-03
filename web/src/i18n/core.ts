/**
 * Interface translations: a tiny, dependency-free translator shared by the server, web/TV and the phone/TV app
 * (copied by scripts/sync-types.mjs, like playerPrefs.ts).
 *
 * Messages live in catalogues (`locales/<code>.ts`): flat keys ("nav.home") to text. Text may contain `{name}`
 * placeholders. A message with plural forms is an object keyed by Intl.PluralRules categories
 * (`one`, `few`, `other` … Romanian needs one / few / other); `{count}` picks the form and is filled in.
 * A missing message falls back to English, then to the key itself, so a gap never breaks a screen.
 */

export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type Message = string | PluralForms;
export type Catalog = Record<string, Message>;
export type Vars = Record<string, string | number | null | undefined>;

/** Interface languages, in the order the picker lists them. `name` is the language's own name for itself. */
export const LOCALES = [
  { code: 'en', name: 'English' },
  { code: 'ro', name: 'Română' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'it', name: 'Italiano' },
] as const;
export type LocaleCode = (typeof LOCALES)[number]['code'];
export const DEFAULT_LOCALE: LocaleCode = 'en';

export function isLocale(v: unknown): v is LocaleCode {
  return typeof v === 'string' && LOCALES.some((l) => l.code === v);
}

/**
 * The language to show: the viewer's own choice, else the first of the device's languages we have
 * (`ro-RO` → `ro`), else the server's default, else English.
 */
export function resolveLocale(choice: string | null | undefined, deviceLanguages: readonly string[] = [], serverDefault?: string | null): LocaleCode {
  if (isLocale(choice)) return choice;
  for (const l of deviceLanguages) {
    const base = String(l).toLowerCase().split(/[-_]/)[0];
    if (isLocale(base)) return base;
  }
  return isLocale(serverDefault) ? serverDefault : DEFAULT_LOCALE;
}

const fill = (text: string, vars: Vars | undefined, locale: string) =>
  vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => {
    const v = vars[k];
    if (v === undefined || v === null) return m;
    // Years are written as they are ("2026", not "2,026"); other numbers in the locale's style.
    return typeof v === 'number' ? (/year/i.test(k) ? String(v) : v.toLocaleString(locale)) : v;
  }) : text;

const pluralRules = new Map<string, Intl.PluralRules>();
/** Where Intl.PluralRules is missing (some Hermes builds on phones and TVs): the rules of the languages we ship. */
function basicPlural(locale: string, n: number): Intl.LDMLPluralRule {
  if (n === 1 || (n === 0 && locale.startsWith('fr'))) return 'one';
  if (locale.startsWith('ro') && (n === 0 || (n % 100 >= 1 && n % 100 <= 19))) return 'few';
  return 'other';
}
function pluralForm(locale: string, n: number): Intl.LDMLPluralRule {
  if (typeof Intl === 'undefined' || typeof Intl.PluralRules !== 'function') return basicPlural(locale, n);
  let r = pluralRules.get(locale);
  if (!r) pluralRules.set(locale, (r = new Intl.PluralRules(locale)));
  return r.select(n);
}

export type Translate = (key: string, vars?: Vars) => string;

/** A translator for one language, falling back to `fallback` (English) and then to the key. */
export function createTranslator(locale: string, catalog: Catalog, fallback: Catalog = {}): Translate {
  return (key, vars) => {
    const own = catalog[key];
    const msg = own ?? fallback[key];
    if (msg === undefined) return key;
    if (typeof msg === 'string') return fill(msg, vars, locale);
    const n = Number(vars?.count);
    // A message taken from the fallback is English: pick its form with English plural rules.
    const form = Number.isFinite(n) ? pluralForm(own ? locale : DEFAULT_LOCALE, n) : 'other';
    return fill(msg[form] ?? msg.other, vars, locale);
  };
}

/** Placeholders a message uses (all plural forms together), for catalogue checks. */
export function placeholders(msg: Message): string[] {
  const texts = typeof msg === 'string' ? [msg] : Object.values(msg);
  return [...new Set(texts.flatMap((t) => [...(t ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]!)))].sort();
}

/**
 * Built-in Home row titles (server defaults and branding presets) → their translation key, so every app shows them in
 * the viewer's language. A title an admin typed in has no key and is shown as typed.
 */
export const BUILTIN_ROW_TITLE_KEYS: Readonly<Record<string, string>> = {
  Featured: 'home.row.hero', 'Continue Watching': 'home.row.continue', 'Next Up': 'home.row.nextup', 'Recently Added': 'home.row.recent',
  Favourites: 'home.row.favorites', 'Your Favourites': 'home.row.yourFavourites', 'On Now': 'home.row.liveNow',
  'Favourite Channels': 'home.row.favoriteChannels', Recordings: 'home.row.recordings', 'Recent Recordings': 'home.row.recentRecordings',
  'Recommended for you': 'home.row.recommended', 'Because you watched {title}': 'home.row.because', 'Top 10 on {server} this week': 'home.row.top10',
  'Popular right now': 'home.row.trending', 'My List': 'home.row.watchlist', 'Coming soon': 'home.row.upcoming', Spotlight: 'home.row.spotlight',
  'From MDBList': 'home.row.mdblist',
};
