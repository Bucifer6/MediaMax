/**
 * DJ mode's ready-made starting points: prebuilt sets, music types (families of the library's genre tags), eras and
 * moods, and the POST /dj/mix request a choice makes. The DJ screen that used them is gone; only `isNothingMatched`
 * (radioFailure) is live. Pure, so it is unit-tested in Node (tests/dj-presets.test.mjs).
 *
 * The server filters genres by exact name (case-insensitive), so a music type is resolved here to the library's own
 * tags (GET /genres): "Electronic" becomes ["Deep House", "Techno", "Drum & Bass"…] for that library. Moods are energy
 * bands and tempo ranges (src/player/radioOptions.ts), which only analysed tracks have: the server leaves unanalysed
 * tracks out while one is set, so `djMixRequest` drops them until most of the library is analysed, and
 * `relaxedRequest` is what to retry with when a set matches nothing ("No music matches those filters").
 */
import type { DjEnergyCurve, DjMixRequest, DjTransitionPreference } from '../api/types';
import { t as tx } from '@/i18n';
import { RADIO_MOODS } from './radioOptions';

/* ------------------------------------------------------------------ */
/* Music types                                                          */
/* ------------------------------------------------------------------ */

export interface MusicType {
  key: string;
  label: string;
  /** Ionicons name. */
  icon: string;
  /** Lower-case genre tag → whether it belongs here. A tag may belong to more than one type ("Synth-pop"). */
  match: (genre: string) => boolean;
}

/** Normalises a tag for matching: lower case, "&"/"and"/"n"/"'n'" alike, separators as spaces ("Hip-Hop/Rap" → "hip hop rap"). */
export function normGenre(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s*(&|\+|\band\b|'n'|\bn\b)\s*/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whole-word test on a normalised tag. */
const has = (g: string, ...words: string[]) => words.some((w) => new RegExp(`(^| )${w}( |$)`).test(g));
/** Prefix-of-a-word test ("techno" also matches "technopop" but not "biotechnology"). */
const starts = (g: string, ...stems: string[]) => stems.some((s) => new RegExp(`(^| )${s}`).test(g));

export const MUSIC_TYPES: MusicType[] = [
  {
    key: 'electronic',
    get label() { return tx('app.djSets.type.electronic'); },
    icon: 'pulse-outline',
    match: (g) =>
      starts(g, 'techno', 'trance', 'electro', 'edm', 'dubstep', 'synthwave', 'hardstyle', 'breakbeat', 'eurodance', 'vaporwave') ||
      has(g, 'house', 'idm', 'jungle', 'big beat', 'big room', 'electronica', 'dnb', 'drum and bass', 'drum bass', 'bass', 'bass music', 'future bass', 'electronic', 'club', 'rave', 'happy hardcore', 'gabber', 'hyperpop') ||
      // "Garage" and "Dance" are electronic on their own or with another dance word, not in "Garage Punk" / "Dance Punk".
      (has(g, 'garage', 'uk garage', 'dance') && !has(g, 'rock', 'punk', 'revival')),
  },
  {
    key: 'hiphop',
    get label() { return tx('app.djSets.type.hiphop'); },
    icon: 'mic-outline',
    match: (g) => has(g, 'hip hop', 'hiphop', 'rap', 'trap', 'grime', 'drill', 'boom bap', 'r and b', 'rnb', 'rhythm and blues', 'neo soul', 'urban', 'gangsta', 'phonk'),
  },
  {
    key: 'pop',
    get label() { return tx('app.djSets.type.pop'); },
    icon: 'star-outline',
    match: (g) => has(g, 'pop', 'k pop', 'kpop', 'j pop', 'jpop', 'c pop', 'synthpop', 'synth pop', 'electropop', 'dance pop', 'teen pop', 'europop', 'hyperpop', 'top 40', 'chart', 'hits', 'schlager', 'chanson') && !has(g, 'pop punk'),
  },
  {
    key: 'rock',
    get label() { return tx('app.djSets.type.rock'); },
    icon: 'flash-outline',
    // Whole words: "Rocksteady" is reggae, "Emotional" and "Ostrock" are not rock tags of their own.
    match: (g) =>
      (has(g, 'rock', 'rock and roll', 'krautrock', 'deutschrock', 'punk', 'punk rock', 'hardcore punk', 'grunge', 'shoegaze', 'emo', 'post punk', 'alternative', 'alt', 'indie', 'britpop', 'new wave', 'surf', 'rockabilly', 'stoner') ||
        starts(g, 'grunge', 'shoegaze', 'punk', 'rockabilly')) &&
      !has(g, 'lovers rock'),
  },
  {
    key: 'metal',
    get label() { return tx('app.djSets.type.metal'); },
    icon: 'skull-outline',
    match: (g) => starts(g, 'metal', 'thrash', 'deathcore', 'metalcore', 'djent') || has(g, 'heavy metal', 'black metal', 'death metal', 'doom', 'sludge', 'grindcore', 'nu metal'),
  },
  {
    key: 'soulfunk',
    get label() { return tx('app.djSets.type.soulfunk'); },
    icon: 'sparkles-outline',
    match: (g) => starts(g, 'soul', 'funk', 'disco', 'motown', 'boogie', 'gospel') || has(g, 'nu disco', 'italo', 'northern soul'),
  },
  {
    key: 'jazzblues',
    get label() { return tx('app.djSets.type.jazzblues'); },
    icon: 'musical-notes-outline',
    // A bare "Fusion" is jazz fusion; "Reggae Fusion" or "Latin Fusion" is not.
    match: (g) => starts(g, 'jazz', 'blues', 'swing', 'bebop') || has(g, 'bop', 'big band', 'acid jazz', 'nu jazz', 'smooth jazz') || g === 'fusion',
  },
  {
    key: 'latin',
    get label() { return tx('app.djSets.type.latin'); },
    icon: 'flame-outline',
    match: (g) => starts(g, 'latin', 'reggaeton', 'salsa', 'bachata', 'cumbia', 'merengue', 'samba', 'tango', 'flamenco', 'bossa', 'mpb', 'dembow', 'latino') || has(g, 'urbano', 'baile funk', 'corridos', 'regional mexicano', 'mariachi'),
  },
  {
    key: 'reggae',
    get label() { return tx('app.djSets.type.reggae'); },
    icon: 'leaf-outline',
    // "Dub" is reggae, not in "Dub Techno"; "Reggaeton" is Latin (a whole-word "reggae" never matches it).
    match: (g) =>
      has(g, 'reggae', 'ska', 'roots reggae', 'lovers rock') ||
      starts(g, 'dancehall', 'rocksteady', 'soca', 'calypso') ||
      (has(g, 'dub') && !has(g, 'techno', 'house', 'dubstep')),
  },
  {
    key: 'world',
    get label() { return tx('app.djSets.type.world'); },
    icon: 'globe-outline',
    match: (g) =>
      starts(g, 'afro', 'amapiano', 'world', 'bollywood', 'bhangra', 'highlife', 'arab', 'turkish', 'greek', 'balkan', 'celtic', 'fado', 'manele') ||
      has(g, 'african', 'indian', 'middle eastern', 'ethnic') ||
      // "Traditional" on its own or with a folk word; "Traditional Pop" and "Traditional Country" belong to those.
      (has(g, 'traditional') && !has(g, 'pop', 'country', 'jazz')),
  },
  {
    key: 'countryfolk',
    get label() { return tx('app.djSets.type.countryfolk'); },
    icon: 'sunny-outline',
    match: (g) => (starts(g, 'country', 'folk', 'bluegrass', 'americana', 'singer songwriter') || has(g, 'acoustic')) && !has(g, 'metal'),
  },
  {
    key: 'chill',
    get label() { return tx('app.djSets.type.chill'); },
    icon: 'cafe-outline',
    match: (g) => starts(g, 'ambient', 'chill', 'lofi', 'lo fi', 'downtempo', 'lounge', 'trip hop', 'new age', 'meditation', 'sleep') || has(g, 'easy listening', 'relax', 'relaxing', 'study'),
  },
  {
    key: 'classical',
    get label() { return tx('app.djSets.type.classical'); },
    icon: 'library-outline',
    // "Symphonic Metal" and "Symphonic Rock" are metal and rock.
    match: (g) =>
      (starts(g, 'classical', 'baroque', 'opera', 'orchestra', 'symphon', 'neoclassical', 'choral', 'romantic era') || has(g, 'chamber music', 'contemporary classical', 'modern classical')) &&
      !has(g, 'metal', 'rock', 'darkwave'),
  },
  {
    key: 'soundtrack',
    get label() { return tx('app.djSets.type.soundtrack'); },
    icon: 'film-outline',
    match: (g) => starts(g, 'soundtrack', 'score', 'musical', 'video game', 'game music', 'anime', 'show tunes', 'broadway') || has(g, 'ost', 'film', 'movie', 'tv'),
  },
];

/**
 * A tag as the separate genres it may hold, normalised: "Reggae / Reggaeton" is reggae and Latin, "R&B/Soul" both
 * hip-hop and soul. A tag is of a music type when any of its parts is.
 */
export function genreParts(raw: string): string[] {
  return raw.split(/\s*[/,;|]\s*/).map(normGenre).filter(Boolean);
}

/** The library's genre tags of one music type, in the library's order. */
export function genresOfType(type: MusicType, libraryGenres: readonly string[]): string[] {
  return libraryGenres.filter((g) => genreParts(g).some((part) => type.match(part)));
}

/** Music types the library has at least one tag of, with those tags (empty types left out, the list's order kept). */
export function availableTypes(libraryGenres: readonly string[]): { type: MusicType; genres: string[] }[] {
  return MUSIC_TYPES.map((type) => ({ type, genres: genresOfType(type, libraryGenres) })).filter((x) => x.genres.length > 0);
}

/** Whether every tag of a music type is chosen (its chip shows as selected). */
export function typeSelected(genres: readonly string[], chosen: readonly string[]): boolean {
  return genres.length > 0 && genres.every((g) => chosen.includes(g));
}

/** Choosing a music type adds all its tags; choosing it again (all chosen) takes them away. */
export function toggleType(genres: readonly string[], chosen: readonly string[]): string[] {
  if (typeSelected(genres, chosen)) return chosen.filter((g) => !genres.includes(g));
  return [...chosen, ...genres.filter((g) => !chosen.includes(g))];
}

/* ------------------------------------------------------------------ */
/* Eras                                                                 */
/* ------------------------------------------------------------------ */

export interface DjEra {
  key: string;
  label: string;
  from: number;
  to: number;
}

const decade = (d: number): DjEra => ({ key: String(d), get label() { return tx('app.djSets.era.decade', { decade: d >= 2000 ? String(d) : `'${String(d).slice(2)}` }); }, from: d, to: d + 9 });

/** Eras offered, newest first; "Recent" is this year and the two before it. */
export function djEras(year: number): DjEra[] {
  return [
    { key: 'recent', get label() { return tx('app.djSets.era.recent'); }, from: year - 2, to: year },
    ...[2020, 2010, 2000, 1990, 1980, 1970, 1960].map(decade),
    { key: 'throwbacks', get label() { return tx('app.djSets.era.throwbacks'); }, from: 1980, to: 2009 },
    { key: 'classics', get label() { return tx('app.djSets.era.classics'); }, from: 1900, to: 1979 },
  ];
}

/* ------------------------------------------------------------------ */
/* The builder and its request                                          */
/* ------------------------------------------------------------------ */

export type DjLength = 30 | 60 | 90 | 'continuous';

/**
 * Tempo choices (the BPM chips); 'custom' takes `bpmMin` / `bpmMax`. The server counts a track as in range when its
 * tempo, half or double is (a 70 BPM ballad is felt at 140), so an open-ended range ("130+", "< 100") would keep almost
 * everything: each chip is a bounded window, and the slow and fast ones also ask for low or high energy.
 */
export const DJ_TEMPOS: { key: string; label?: string; min?: number; max?: number; energyMin?: number; energyMax?: number }[] = [
  { key: 'any' },
  { key: 'slow', label: '< 100', min: 60, max: 100, energyMax: 0.45 },
  { key: 'mid', label: '100–120', min: 100, max: 120 },
  { key: 'house', label: '120–130', min: 120, max: 130 },
  { key: 'fast', label: '130+', min: 130, max: 180, energyMin: 0.55 },
];

/** A library tag that names Christmas music, read as the server reads it (server/src/services/music/genres.ts isChristmasTag). */
export function isChristmasGenre(tag: string): boolean {
  const g = normGenre(tag);
  return (
    ['holiday', 'holidays', 'holiday music'].includes(g) ||
    ['christmas', 'xmas', 'noel', 'navidad', 'natale', 'craciun', 'weihnacht', 'colind'].some((w) => g.includes(w)) ||
    /(^| )(villancicos?|naviden[oa]s?)( |$)/.test(g)
  );
}

/** Everything DJ mode's setup lets you choose (the seed is handled by the screen). */
export interface DjChoice {
  genres: string[];
  curve: DjEnergyCurve;
  length: DjLength;
  harmonic: boolean;
  /** A RADIO_MOODS key, or null for any. */
  mood: string | null;
  /** A djEras key, or null for any. */
  era: string | null;
  /** A DJ_TEMPOS key or 'custom'. */
  tempo: string;
  bpmMin?: number;
  bpmMax?: number;
  transitions: DjTransitionPreference;
  /** Seasonal: the Christmas set. */
  occasion?: 'christmas';
}

export const DEFAULT_CHOICE: DjChoice = { genres: [], curve: 'steady', length: 60, harmonic: true, mood: null, era: null, tempo: 'any', transitions: 'auto' };

/** Below this share of analysed tracks, moods and tempo ranges would leave most of the library out: not sent. */
export const ANALYSED_ENOUGH = 0.5;

/**
 * The POST /dj/mix request for a choice (without the seed). `analysedShare` is DjStatus analyzed / total (1 when
 * unknown). A tempo chip narrows the mood's own tempo range (the overlap; the chip's range when they don't meet).
 */
export function djMixRequest(c: DjChoice, opts: { year: number; analysedShare?: number }): DjMixRequest {
  const req: DjMixRequest = { curve: c.curve, harmonic: c.harmonic };
  if (c.transitions !== 'auto') req.transitions = c.transitions;
  if (c.genres.length) req.genres = [...c.genres];
  if (c.length !== 'continuous') req.durationMin = c.length;
  if (c.occasion) req.occasion = c.occasion;
  // The Christmas set with genres chosen: a genre list alone is a hard filter (no carols outside those genres). With a
  // Christmas tag in it the server reads "these genres or any Christmas song", so the carols still come first.
  if (c.occasion === 'christmas' && req.genres?.length && !req.genres.some(isChristmasGenre)) req.genres.push('Christmas');
  const era = c.era ? djEras(opts.year).find((e) => e.key === c.era) : undefined;
  if (era) {
    req.yearFrom = era.from;
    req.yearTo = era.to;
  }
  const analysed = (opts.analysedShare ?? 1) >= ANALYSED_ENOUGH;
  const mood = c.mood ? RADIO_MOODS.find((m) => m.key === c.mood) : undefined;
  let lo: number | undefined;
  let hi: number | undefined;
  if (mood && analysed) {
    if (mood.energyMin != null) req.energyMin = mood.energyMin;
    if (mood.energyMax != null) req.energyMax = mood.energyMax;
    lo = mood.bpmMin;
    hi = mood.bpmMax;
  }
  const tempo: (typeof DJ_TEMPOS)[number] | undefined = c.tempo === 'custom' ? { key: 'custom', min: c.bpmMin, max: c.bpmMax } : DJ_TEMPOS.find((x) => x.key === c.tempo);
  // A slow or fast chip's energy narrows the mood's band; when the two don't meet, the mood's band stays.
  if (tempo && (tempo.energyMin != null || tempo.energyMax != null)) {
    const eLo = Math.max(req.energyMin ?? 0, tempo.energyMin ?? 0);
    const eHi = Math.min(req.energyMax ?? 1, tempo.energyMax ?? 1);
    if (eLo < eHi) {
      if (eLo > 0) req.energyMin = eLo;
      if (eHi < 1) req.energyMax = eHi;
    }
  }
  if (tempo && (tempo.min || tempo.max)) {
    const a = Math.max(lo ?? 0, tempo.min ?? 0);
    const b = Math.min(hi ?? Infinity, tempo.max ?? Infinity);
    if (a < b) {
      lo = a || undefined;
      hi = Number.isFinite(b) ? b : undefined;
    } else {
      lo = tempo.min || undefined;
      hi = tempo.max || undefined;
    }
  }
  if (lo) req.bpmMin = lo;
  if (hi) req.bpmMax = hi;
  return req;
}

/** What to retry with when a request matched nothing: the mood's energy band and the tempo range go (genres and era stay). */
export function relaxedRequest(req: DjMixRequest): DjMixRequest | null {
  const { energyMin, energyMax, bpmMin, bpmMax, ...rest } = req;
  if (energyMin == null && energyMax == null && bpmMin == null && bpmMax == null) return null;
  return rest;
}

/** The server's answer when the filters left nothing (POST /dj/mix, 400). */
export function isNothingMatched(e: unknown): boolean {
  return e instanceof Error && /no music matches/i.test(e.message);
}

/* ------------------------------------------------------------------ */
/* Prebuilt sets                                                        */
/* ------------------------------------------------------------------ */

export interface DjSet {
  key: string;
  label: string;
  description: string;
  /** Ionicons name. */
  icon: string;
  /** The setup this set fills in (genres come from `types`). */
  choice: Partial<Omit<DjChoice, 'genres'>>;
  /** Music types it plays when the library has them (none of them: any music). */
  types?: string[];
  /** Start from your favourites. */
  favourites?: boolean;
  /** Shown only between these dates (month 1–12, day), inclusive; may wrap the new year. */
  season?: { from: [number, number]; to: [number, number] };
}

export const DJ_SETS: DjSet[] = [
  { key: 'christmas', get label() { return tx('app.djSets.set.christmas'); }, get description() { return tx('app.djSets.set.christmasHint'); }, icon: 'gift-outline', season: { from: [12, 1], to: [1, 6] }, choice: { curve: 'steady', length: 'continuous', transitions: 'smooth', occasion: 'christmas' } },
  { key: 'newYear', get label() { return tx('app.djSets.set.newYear'); }, get description() { return tx('app.djSets.set.newYearHint'); }, icon: 'wine-outline', season: { from: [12, 26], to: [1, 1] }, choice: { curve: 'peak', length: 'continuous', mood: 'party', transitions: 'energetic' } },
  { key: 'openFormat', get label() { return tx('app.djSets.set.openFormat'); }, get description() { return tx('app.djSets.set.openFormatHint'); }, icon: 'shuffle-outline', choice: { curve: 'wave', length: 30, transitions: 'auto' } },
  { key: 'rush', get label() { return tx('app.djSets.set.rush'); }, get description() { return tx('app.djSets.set.rushHint'); }, icon: 'rocket-outline', choice: { curve: 'peak', length: 30, mood: 'party', transitions: 'energetic' } },
  { key: 'warmUp', get label() { return tx('app.djSets.set.warmUp'); }, get description() { return tx('app.djSets.set.warmUpHint'); }, icon: 'trending-up-outline', choice: { curve: 'build', length: 60, transitions: 'smooth' } },
  { key: 'peakTime', get label() { return tx('app.djSets.set.peakTime'); }, get description() { return tx('app.djSets.set.peakTimeHint'); }, icon: 'flash-outline', types: ['electronic'], choice: { curve: 'peak', length: 60, mood: 'club', transitions: 'energetic' } },
  { key: 'houseParty', get label() { return tx('app.djSets.set.houseParty'); }, get description() { return tx('app.djSets.set.housePartyHint'); }, icon: 'home-outline', choice: { curve: 'wave', length: 'continuous', mood: 'party', transitions: 'energetic' } },
  { key: 'throwback', get label() { return tx('app.djSets.set.throwback'); }, get description() { return tx('app.djSets.set.throwbackHint'); }, icon: 'time-outline', choice: { curve: 'wave', length: 'continuous', mood: 'feelgood', era: 'throwbacks' } },
  { key: 'workout', get label() { return tx('app.djSets.set.workout'); }, get description() { return tx('app.djSets.set.workoutHint'); }, icon: 'barbell-outline', choice: { curve: 'build', length: 60, mood: 'workout', transitions: 'energetic' } },
  { key: 'roadTrip', get label() { return tx('app.djSets.set.roadTrip'); }, get description() { return tx('app.djSets.set.roadTripHint'); }, icon: 'car-outline', choice: { curve: 'wave', length: 'continuous', mood: 'driving' } },
  { key: 'sundayMorning', get label() { return tx('app.djSets.set.sundayMorning'); }, get description() { return tx('app.djSets.set.sundayMorningHint'); }, icon: 'sunny-outline', types: ['soulfunk', 'jazzblues', 'pop', 'countryfolk', 'latin', 'chill'], choice: { curve: 'build', length: 90, mood: 'feelgood', transitions: 'smooth' } },
  { key: 'dinner', get label() { return tx('app.djSets.set.dinner'); }, get description() { return tx('app.djSets.set.dinnerHint'); }, icon: 'restaurant-outline', types: ['jazzblues', 'soulfunk', 'chill', 'latin', 'classical'], choice: { curve: 'steady', length: 90, mood: 'chill', transitions: 'smooth' } },
  { key: 'focus', get label() { return tx('app.djSets.set.focus'); }, get description() { return tx('app.djSets.set.focusHint'); }, icon: 'bulb-outline', types: ['chill', 'classical', 'electronic', 'soundtrack'], choice: { curve: 'steady', length: 'continuous', mood: 'focus', transitions: 'minimal' } },
  { key: 'goldenHour', get label() { return tx('app.djSets.set.goldenHour'); }, get description() { return tx('app.djSets.set.goldenHourHint'); }, icon: 'partly-sunny-outline', types: ['electronic', 'latin', 'reggae', 'soulfunk', 'pop'], choice: { curve: 'build', length: 90, mood: 'feelgood', transitions: 'smooth' } },
  { key: 'afterHours', get label() { return tx('app.djSets.set.afterHours'); }, get description() { return tx('app.djSets.set.afterHoursHint'); }, icon: 'moon-outline', types: ['electronic', 'chill', 'hiphop'], choice: { curve: 'chill', length: 'continuous', mood: 'chill', transitions: 'smooth' } },
  { key: 'favourites', get label() { return tx('app.djSets.set.favourites'); }, get description() { return tx('app.djSets.set.favouritesHint'); }, icon: 'heart-outline', favourites: true, choice: { curve: 'wave', length: 'continuous' } },
];

const dayOfYear = (m: number, d: number) => m * 100 + d;

/** Whether a date (local) is inside a set's season. */
export function inSeason(season: DjSet['season'], now: Date): boolean {
  if (!season) return true;
  const today = dayOfYear(now.getMonth() + 1, now.getDate());
  const from = dayOfYear(...season.from);
  const to = dayOfYear(...season.to);
  return from <= to ? today >= from && today <= to : today >= from || today <= to;
}

/**
 * The sets to offer for this library and date: seasonal ones only in season; a set that names music types is kept
 * only when the library has at least one of them (sets without types play any music).
 */
export function availableSets(libraryGenres: readonly string[], now: Date): DjSet[] {
  const types = new Set(availableTypes(libraryGenres).map((x) => x.type.key));
  return DJ_SETS.filter((s) => inSeason(s.season, now) && (!s.types?.length || s.types.some((k) => types.has(k))));
}

/** Where a mix starts from ("Start from"): the item the screen was opened for, the track playing now, a favourite, or anything. */
export type DjSeedKind = 'anything' | 'item' | 'current' | 'favourites';

/**
 * The "Start from" a set leaves, whether its card or its play button was used: the Favourites set starts from a
 * favourite, and another set after it goes back to anything (a seed you picked yourself stays).
 */
export function seedOfSet(set: DjSet, seed: DjSeedKind): DjSeedKind {
  return set.favourites ? 'favourites' : seed === 'favourites' ? 'anything' : seed;
}

/** A set as a setup: its choices over the defaults, and the library's tags of the music types it plays. */
/** `base`: what a set leaves unsaid (the DJ screen passes DEFAULT_CHOICE with the Transition style setting). */
export function choiceOfSet(set: DjSet, libraryGenres: readonly string[], base: DjChoice = DEFAULT_CHOICE): DjChoice {
  const genres = set.types?.length ? [...new Set(set.types.flatMap((k) => { const type = MUSIC_TYPES.find((x) => x.key === k); return type ? genresOfType(type, libraryGenres) : []; }))] : [];
  return { ...base, ...set.choice, genres };
}

/** Whether the setup is still exactly what a set filled in (its card stays highlighted until something changes). */
export function isSetChoice(set: DjSet, choice: DjChoice, libraryGenres: readonly string[], base: DjChoice = DEFAULT_CHOICE): boolean {
  const want = choiceOfSet(set, libraryGenres, base);
  const sameGenres = want.genres.length === choice.genres.length && want.genres.every((g) => choice.genres.includes(g));
  return (
    sameGenres &&
    want.curve === choice.curve &&
    want.length === choice.length &&
    want.harmonic === choice.harmonic &&
    want.mood === choice.mood &&
    want.era === choice.era &&
    want.tempo === choice.tempo &&
    want.transitions === choice.transitions &&
    want.occasion === choice.occasion
  );
}

/** Build a one-tap set with the same filters as the booth. Explicit Auto must
 * override a saved Smooth preference, including on a relaxed retry. */
export function quickSetRequest(set: DjSet, genres: readonly string[], preferred: DjTransitionPreference,
  override: DjTransitionPreference | null, opts: { year: number; analysedShare?: number }) {
  const choice = choiceOfSet(set, genres, { ...DEFAULT_CHOICE, transitions: preferred });
  const req: DjMixRequest = {
    ...djMixRequest(choice, opts),
    transitions: override ?? choice.transitions,
    preferFavorites: !!set.favourites,
  };
  return { req, continuous: choice.length === 'continuous', fallback: relaxedRequest(req) };
}
