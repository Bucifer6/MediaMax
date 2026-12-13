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
