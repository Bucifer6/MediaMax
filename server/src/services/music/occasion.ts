// Occasion recognition for music (Christmas): curated keyword list over titles and genre tags. Pure and offline.
// The admin override lives in items.occasion (NULL auto, 'christmas', 'none') and is applied by featureMap.ts.
import { isChristmasTag } from './genres.js';

export type OccasionOverride = 'christmas' | 'none' | null;

// Keyword, then the inflections allowed after it (whole words otherwise): "weihnachten", "colinde", "jingle bells".
const KEYWORDS: [string, ...string[]][] = [['christmas'], ['xmas'], ['noël'], ['navidad', 'es'], ['natale'], ['crăciun', 'ul'], ['weihnacht', 'en', 's'],
  ['jingle bell', 's'], ['silent night'], ['holy night'], ['santa claus'], ['feliz navidad'], ['deck the halls'], ['white christmas'],
  ['little drummer boy'], ['o tannenbaum'], ['rudolph'], ['sleigh ride'], ['colind', 'a', 'e', 'ul'],
  ['villancico', 's'], ['navideño', 's'], ['navideña', 's']];

function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const pattern = ([k, ...suf]: [string, ...string[]]) => new RegExp(`(^| )${fold(k)}(${['', ...suf].join('|')})( |$)`);
const PATTERNS = KEYWORDS.map(pattern);

// A listener's request: the same keywords (whole words) and "carols", except that a bare "Noël" or "holiday" (a name,
// a summer holiday) only counts next to a music word: "holiday music", "musique de Noël", "Noël songs".
const MUSIC = 'music|songs?|playlist|mix|musique|chansons?|canzoni|musica|canciones|muzica|cantece';
const LINK = '(?: (?:de|du|des|of|for|the|di|da|del|della|pentru|la|le|les))?(?: (?:de|du|des|of|for|the|di|da|del|della|pentru|la|le|les))?';
const REQUEST_PATTERNS = [
  ...KEYWORDS.filter(([k]) => k !== 'noël').map(pattern),
  pattern(['carol', 's']),
  new RegExp(`(^| )(noel|holidays?)${LINK} (${MUSIC})( |$)`),
  new RegExp(`(^| )(${MUSIC})${LINK} (noel|holidays?)( |$)`),
];

/** True when a typed request asks for Christmas music ("Christmas music", "xmas", "carols please", "holiday music", "colinde"). */
export function christmasRequested(text: string): boolean {
  const f = fold(text);
  return !!f && REQUEST_PATTERNS.some((p) => p.test(f));
}

// The request patterns as one expression: run on every crowd tag of every song in a feature-map rebuild.
const ANY_REQUEST = new RegExp(REQUEST_PATTERNS.map((p) => `(?:${p.source})`).join('|'));
// "not christmas", "non-xmas", "anti-christmas", "kein Weihnachten", "sin navidad": a tag that says what a song is not.
// Only before the Christmas words: "christmas no 1" is still Christmas.
const NEGATION = /(^| )(?:not|non|no|anti|nicht|kein|keine|sin|senza|fara)(?= |$)/g;
const negated = (f: string) => [...f.matchAll(NEGATION)].some((m) => ANY_REQUEST.test(f.slice(m.index + m[0].length)));

/**
 * True when a crowd tag from an online service (Last.fm, MusicBrainz, ListenBrainz) says Christmas. Stricter than
 * isChristmasTag, which is for the library's own tags: the request rules (whole words, a bare "Noël" or "holiday" only
 * next to a music word), so "Noel Gallagher", "Manoel" or "summer holiday" are not Christmas, and no negations.
 */
export function christmasOnlineTag(tag: string): boolean {
  const f = fold(tag);
  return !!f && ANY_REQUEST.test(f) && !negated(f);
}

function titleHit(s: string | null | undefined): boolean {
  if (!s) return false;
  const f = fold(s);
  return PATTERNS.some((p) => p.test(f));
}

/** True when a genre tag, the title or the album title says Christmas. */
export function christmasByText(x: { title?: string | null; albumTitle?: string | null; genres: string[] }): boolean {
  return x.genres.some(isChristmasTag) || titleHit(x.title) || titleHit(x.albumTitle);
}

/** Christmas season: 1 December to 6 January inclusive, local time. */
export function inChristmasSeason(now: Date): boolean {
  const m = now.getMonth(), d = now.getDate();
  return m === 11 || (m === 0 && d <= 6);
}

/**
 * A request with the Christmas occasion whose genres are all Christmas tags ("Christmas", "Holiday"…) lists none: the
 * occasion already asks for Christmas music, and those genres alone would filter to carols only, so the radio could
 * not hand over to other music when they run out. With another genre listed the list stays as is ("Christmas, Rock"
 * is Rock or any Christmas song, not a hard filter); without the occasion the request is returned as is too.
 */
export function withoutChristmasGenres<T extends { genres?: string[]; occasion?: string | null }>(req: T): T {
  if (req.occasion !== 'christmas' || !req.genres?.length || !req.genres.every(isChristmasTag)) return req;
  const { genres: _drop, ...rest } = req;
  return rest as T;
}
