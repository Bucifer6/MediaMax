/**
 * The music library's Home view (src/components/MusicHome.tsx): which sections show, the big-genre tiles and the genre
 * search. Pure, so it is unit-tested in Node (tests/music-home.test.mjs).
 */
import type { GenreFamily } from '../api/types';

/** Genre tiles shown before "More genres". */
export const HOME_GENRES = 8;
/** Most results the genre search lists. */
export const GENRE_RESULTS = 20;

/** The first HOME_GENRES families (all when expanded); `more` is true when some are hidden. */
export function genreTiles(families: GenreFamily[], expanded: boolean): { tiles: GenreFamily[]; more: boolean } {
  if (expanded || families.length <= HOME_GENRES) return { tiles: families, more: false };
  return { tiles: families.slice(0, HOME_GENRES), more: true };
}

/** Lower-case, accents removed ("Café" -> "cafe"). */
function fold(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export interface GenreMatch {
  kind: 'family' | 'tag';
  name: string;
}

/**
 * Genre search: families containing the query, then tags containing it (those starting with it first, then
 * alphabetical), at most GENRE_RESULTS. A tag with a family's name is listed once, as the family.
 */
export function searchGenres(query: string, tags: string[], families: GenreFamily[]): GenreMatch[] {
  const q = fold(query.trim());
  if (!q) return [];
  const familyNames = new Set(families.map((f) => fold(f.family)));
  const fams: GenreMatch[] = families.filter((f) => fold(f.family).includes(q)).map((f) => ({ kind: 'family', name: f.family }));
  const seen = new Set<string>();
  const matched = tags.filter((tag) => {
    const k = fold(tag);
    if (!k.includes(q) || familyNames.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  matched.sort((a, b) => {
    const as = fold(a).startsWith(q) ? 0 : 1;
    const bs = fold(b).startsWith(q) ? 0 : 1;
    return as - bs || fold(a).localeCompare(fold(b));
  });
  const out: GenreMatch[] = [...fams, ...matched.map((name): GenreMatch => ({ kind: 'tag', name }))];
  return out.slice(0, GENRE_RESULTS);
}

export type HomeSection = 'playlists' | 'radio' | 'genres' | 'shuffle' | 'madeForYou';

/** The Home sections in order; Genres only when the library has big-genre families. */
export function homeSections(input: { playlists: number; families: GenreFamily[] }): HomeSection[] {
  return input.families.length ? ['playlists', 'radio', 'genres', 'shuffle', 'madeForYou'] : ['playlists', 'radio', 'shuffle', 'madeForYou'];
}
