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
  'From MDBList': 'home.row.mdblist', 'Made for you': 'home.row.madeForYou', 'Recently added music videos': 'home.row.musicVideos',
};

/**
 * The server writes transcode reasons in English (server/src/services/playback.ts, hdr.ts, audio.ts; logs and the
 * Help Centre's reason → section map rely on that). `translateReason` shows one in the viewer's language; a reason
 * it doesn't know is shown as it is.
 */
type ReasonRule = [RegExp, string, (m: RegExpMatchArray) => Vars];
const AUDIO_WHY: ReasonRule[] = [
  [/^transcoding requested$/i, 'player.reason.transcodingRequested', () => ({})],
  [/^audio processing requested$/i, 'player.reason.audioProcessingRequested', () => ({})],
  [/^device plays DTS but not DTS-HD$/i, 'player.reason.dtsNotDtsHd', () => ({})],
  [/^device can't play (.+)$/i, 'player.reason.deviceCantPlay', (m) => ({ format: m[1] })],
];
const REASONS: ReasonRule[] = [
  [/^video codec (.+) not supported$/i, 'player.reason.videoCodec', (m) => ({ codec: m[1] })],
  [/^10-bit (.+) not supported$/i, 'player.reason.tenBit', (m) => ({ codec: m[1] })],
  [/^resolution exceeds (\d+)p$/i, 'player.reason.resolutionHeight', (m) => ({ height: m[1] })],
  [/^resolution exceeds (\d+)$/i, 'player.reason.resolutionWidth', (m) => ({ width: m[1] })],
  [/^audio codec (.+) not supported$/i, 'player.reason.audioCodec', (m) => ({ codec: m[1] })],
  [/^container (.+) not supported$/i, 'player.reason.container', (m) => ({ container: m[1] })],
  [/^bitrate (\d+)k exceeds (\d+)k$/i, 'player.reason.bitrate', (m) => ({ source: Number(m[1]), limit: Number(m[2]) })],
  [/^Reducing bitrate: source (.+) is above the (.+) limit$/i, 'player.reason.reducingBitrate', (m) => ({ source: m[1], limit: m[2] })],
  [/^non-default audio track selected$/i, 'player.reason.audioTrack', () => ({})],
  [/^transcoding not permitted$/i, 'player.reason.notPermitted', () => ({})],
  [/^(.+) needs tone-mapping for this SDR device$/i, 'player.reason.toneMapSdr', (m) => ({ format: m[1] })],
  [/^(.+) needs tone-mapping for this device$/i, 'player.reason.toneMap', (m) => ({ format: m[1] })],
  [/^(.+) has no HDR10 fallback layer; tone-mapping$/i, 'player.reason.noFallback', (m) => ({ format: m[1] })],
  [/^(.+) \(dual-layer\) remuxed to its HDR10 base layer$/i, 'player.reason.dualLayer', (m) => ({ format: m[1] })],
  [/^Dolby Vision can't be remuxed with its Dolby Vision signalling by this FFmpeg$/i, 'player.reason.doviFfmpegNoProfile', () => ({})],
  [/^Dolby Vision (.+) can't be remuxed with its Dolby Vision signalling by this FFmpeg$/i, 'player.reason.doviFfmpeg', (m) => ({ profile: m[1] })],
  [/^Playing the (.+) version: the (.+) file would need converting$/i, 'player.reason.playingCopy', (m) => ({ copy: m[1], main: m[2] })],
  [/^Converting the (.+) version: the (.+) file takes more work$/i, 'player.reason.convertingCopy', (m) => ({ copy: m[1], main: m[2] })],
  [/^Starting at (.+): this server could not keep up at (.+)$/i, 'player.reason.startsSmaller', (m) => ({ now: m[1], before: m[2] })],
  [/^Starting at (.+?): (.+) could not keep up at (.+)$/i, 'player.reason.startsSmallerOn', (m) => ({ now: m[1], computer: m[2], before: m[3] })],
];
/** Notes about a film's conversion, for the admin's dashboard (server/src/services/transcoder.ts `filmNotes`; who converts: sessionDetails.ts `withJob`). */
const FILM_NOTES: ReasonRule[] = [
  [/^The segment disk is full$/, 'admin.sessionText.segmentDiskFull', () => ({})],
  [/^Faster setting used: this server could not keep up$/, 'admin.sessionText.fasterSetting', () => ({})],
  [/^Faster setting used: (.+) could not keep up$/, 'admin.sessionText.fasterSettingOn', (m) => ({ computer: m[1] })],
  [/^Picture lowered to (.+): this server could not convert (.+) as fast as it plays$/, 'admin.sessionText.smallerPicture', (m) => ({ now: m[1], before: m[2] })],
  [/^Picture lowered to (.+?): (.+) could not convert (.+) as fast as it plays$/, 'admin.sessionText.smallerPictureOn', (m) => ({ now: m[1], computer: m[2], before: m[3] })],
  [/^Reading the file is slower than playback: check the disk or network share$/, 'admin.sessionText.slowReading', () => ({})],
  [/^4K HDR is too much for this server's processor: turn on hardware conversion$/, 'admin.sessionText.hdrTooMuch', () => ({})],
  [/^Moved from this server: it was too slow for this film$/, 'admin.sessionText.movedTooSlowHere', () => ({})],
  [/^Moved from (.+): it was too slow for this film$/, 'admin.sessionText.movedTooSlow', (m) => ({ computer: m[1] })],
  [/^Moved from (.+): it takes no films just now$/, 'admin.sessionText.movedPaused', (m) => ({ computer: m[1] })],
  [/^Converted by (.+)$/, 'admin.sessionText.convertedBy', (m) => ({ computer: m[1] })],
];

function matchRule(rules: ReasonRule[], text: string, t: Translate): string | null {
  for (const [re, key, vars] of rules) {
    const m = text.match(re);
    if (m) return t(key, vars(m));
  }
  return null;
}

/** Why audio isn't passed through ("device can't play TrueHD"), in the viewer's language; unknown text unchanged. */
export function translateAudioWhy(why: string, t: Translate): string {
  return matchRule(AUDIO_WHY, why.trim(), t) ?? why;
}

/** A note about a film's conversion in the viewer's language; any other text unchanged. */
export function translateFilmNote(note: string, t: Translate): string {
  return matchRule(FILM_NOTES, note.trim(), t) ?? note;
}

export function translateReason(reason: string, t: Translate): string {
  const r = reason.trim();
  const known = matchRule(REASONS, r, t);
  if (known) return known;
  // Audio conversions: "TrueHD Atmos 7.1 → E-AC-3 5.1: device can't play TrueHD".
  const audio = r.match(/^(.+) → (.+?): (.+)$/);
  if (audio) {
    const why = matchRule(AUDIO_WHY, audio[3], t);
    if (why) return t('player.reason.audioConversion', { source: audio[1], output: audio[2], why });
  }
  return r;
}
