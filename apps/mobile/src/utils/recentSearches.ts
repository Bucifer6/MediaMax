/**
 * Recent searches (Search tab). A term goes in when the user meant it (submitted, or left on screen with results for
 * a moment), not on every debounced keystroke; the partial searches it grew from ('bre', 'breaking') come out.
 */
export function addRecent(list: readonly string[], term: string, max = 8): string[] {
  const t = term.trim();
  if (t.length < 2) return [...list];
  const low = t.toLowerCase();
  const rest = list.filter((x) => {
    const l = x.toLowerCase();
    return l !== low && !low.startsWith(l);
  });
  return [t, ...rest].slice(0, max);
}

/** How long a live search must stay on screen with results before it counts as a recent search. */
export const RECENT_SETTLE_MS = 2000;

/** The start of the recent-searches keys of everyone on one server (they all go when this device signs out there). */
export const recentSearchesPrefix = (serverId: string) => `mediamax.recentSearches.${serverId}.`;

/** Where the recent searches of one user or profile on one server are kept: a kids profile never sees a parent's. */
export const recentSearchesKey = (serverId: string, userId: string) => `${recentSearchesPrefix(serverId)}${userId}`;

/** The old list, shared by everyone on the device: nobody can tell whose terms it holds, so it goes. */
export const SHARED_RECENT_SEARCHES_KEY = 'mediamax.recentSearches';

/** A stored list read back: its terms only, at most `max`; [] for anything else (nothing stored, a cleared value). */
export function readRecent(stored: unknown, max = 8): string[] {
  return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string').slice(0, max) : [];
}
