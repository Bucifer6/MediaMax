/** Recent search terms (newest first), kept per user or profile on this device: a kids profile never sees a parent's. */
const MAX = 8;
const key = (userId: string | undefined) => `vibe.search.recent.${userId ?? 'anon'}`;
/** The old list, shared by everyone on the device: nobody can tell whose terms it holds, so it goes. */
const SHARED_KEY = 'vibe.search.recent';

export function recentSearches(userId: string | undefined): string[] {
  try {
    localStorage.removeItem(SHARED_KEY);
    const v = JSON.parse(localStorage.getItem(key(userId)) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, MAX) : [];
  } catch {
    return [];
  }
}

/** Puts `term` first (once, whatever its case); returns the new list. Terms under 2 characters are not kept. */
export function rememberSearch(userId: string | undefined, term: string): string[] {
  const t = term.trim();
  const list = recentSearches(userId);
  if (t.length < 2) return list;
  return saveSearches(userId, [t, ...list.filter((x) => x.toLowerCase() !== t.toLowerCase())]);
}

/** Removes one term, or every term when `term` is null; returns the new list. */
export function forgetSearch(userId: string | undefined, term: string | null): string[] {
  return saveSearches(userId, term == null ? [] : recentSearches(userId).filter((x) => x !== term));
}

function saveSearches(userId: string | undefined, list: string[]): string[] {
  const next = list.slice(0, MAX);
  try {
    if (next.length) localStorage.setItem(key(userId), JSON.stringify(next));
    else localStorage.removeItem(key(userId));
  } catch {
    /* private mode */
  }
  return next;
}
