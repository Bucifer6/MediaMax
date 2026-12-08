// Occasion recognition for music (Christmas): curated keyword list over titles and genre tags. Pure and offline.
// The admin override lives in items.occasion (NULL auto, 'christmas', 'none') and is applied by featureMap.ts.
import { isChristmasTag } from './genres.js';

export type OccasionOverride = 'christmas' | 'none' | null;

// Keyword, then the inflections allowed after it (whole words otherwise): "weihnachten", "colinde", "jingle bells".
const KEYWORDS: [string, ...string[]][] = [['christmas'], ['xmas'], ['noël'], ['navidad', 'es'], ['natale'], ['crăciun', 'ul'], ['weihnacht', 'en', 's'],
  ['jingle bell', 's'], ['silent night'], ['holy night'], ['santa claus'], ['feliz navidad'], ['deck the halls'], ['white christmas'],
  ['little drummer boy'], ['o tannenbaum'], ['rudolph'], ['sleigh ride'], ['colind', 'a', 'e', 'ul']];

function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const PATTERNS = KEYWORDS.map(([k, ...suf]) => new RegExp(`(^| )${fold(k)}(${['', ...suf].join('|')})( |$)`));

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
