/**
 * Which tabs the bottom bar / rail shows (pure, so it can be tested without React Native).
 *
 * Phones and tablets follow the Vibe shell (docs/DESIGN.md, "Phones"): at most five tabs. Music has the fourth place
 * (My List takes it on servers without music) and everything else (My List, Discover, Downloads, Settings, Calendar,
 * Requests…) is one tap away in More. Search moves to
 * Home's header when Live TV takes its place. TVs keep their own top bar (no My List / More tabs: the Library screen
 * has My List and Calendar buttons there).
 */
export interface TabCaps {
  offline: boolean;
  liveTv: boolean;
  requests: boolean;
  /** Music is on for this server: the Music tab instead of My List. */
  music?: boolean;
  /** Discover has something to show (requests, or a music plugin's Music tab); defaults to `requests`. */
  discover?: boolean;
}

/** Every tab route, in bar order. */
export const TAB_ORDER = ['index', 'libraries', 'live', 'search', 'listen', 'mylist', 'discover', 'downloads', 'settings', 'more'] as const;

export function tabVisible(name: string, caps: TabCaps, isTV: boolean): boolean {
  if (caps.offline) return name === 'downloads' || name === 'settings';
  if (isTV) {
    if (name === 'live') return caps.liveTv;
    if (name === 'discover') return caps.discover ?? caps.requests;
    return name === 'index' || name === 'libraries' || name === 'search' || name === 'settings';
  }
  switch (name) {
    case 'index':
    case 'libraries':
    case 'more':
      return true;
    case 'listen':
      return !!caps.music;
    // My List moved to More where there is music; it keeps the place on servers without music.
    case 'mylist':
      return !caps.music;
    case 'live':
      return caps.liveTv;
    // Without Live TV, Search takes the free place (it is in Home's header either way).
    case 'search':
      return !caps.liveTv;
    default:
      // Discover, Downloads and Settings are listed in More.
      return false;
  }
}

/** The tab to highlight: the open one, or More while a screen that More lists (Settings, Discover…) is open. */
export function highlightedTab(activeName: string | undefined, caps: TabCaps, isTV: boolean): string | undefined {
  if (!activeName || isTV || caps.offline) return activeName;
  return tabVisible(activeName, caps, isTV) ? activeName : 'more';
}
