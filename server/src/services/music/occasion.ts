// Occasion recognition for music (Christmas): curated keyword list over titles and genre tags. Pure and offline.
// The admin override lives in items.occasion (NULL auto, 'christmas', 'none') and is applied by featureMap.ts.
import { isChristmasTag } from './genres.js';

export type OccasionOverride = 'christmas' | 'none' | null;

const KEYWORDS = ['christmas', 'xmas', 'noël', 'navidad', 'natale', 'crăciun', 'weihnacht', 'jingle bell', 'silent night', 'holy night',
  'santa claus', 'feliz navidad', 'deck the halls', 'white christmas', 'little drummer boy', 'o tannenbaum', 'rudolph', 'sleigh ride', 'colind'];

function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
/** Whole-word match on a space-padded key; a keyword may carry a plural/inflection suffix ("jingle bells", "colinde", "weihnachten"). */
const PATTERNS = KEYWORDS.map((k) => new RegExp(`(^| )${fold(k)}[a-z]{0,3}( |$)`));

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
