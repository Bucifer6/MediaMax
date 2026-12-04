/** Discover tabs this server / viewer can use (web pages/Discover.tsx): TMDB kinds, Lidarr music, Readarr books, people. */
export type DiscoverTab = 'all' | 'movie' | 'show' | 'music' | 'books' | 'people';

export function discoverTabs(opts: { tmdb?: boolean; music?: boolean; books?: boolean } | null | undefined): DiscoverTab[] {
  // Before the options arrive (or on servers that don't send them), assume TMDB only.
  const tmdb = opts?.tmdb !== false;
  return [...(tmdb ? (['all', 'movie', 'show'] as const) : []), ...(opts?.music ? (['music'] as const) : []), ...(opts?.books ? (['books'] as const) : []), ...(tmdb ? (['people'] as const) : [])];
}
