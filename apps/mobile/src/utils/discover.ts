/** Discover tabs this server / viewer can use (web pages/Discover.tsx): TMDB kinds, music (Lidarr or a music plugin), Readarr books, people. */
export type DiscoverTab = 'all' | 'movie' | 'show' | 'music' | 'books' | 'people';

export function discoverTabs(opts: { tmdb?: boolean; music?: boolean; books?: boolean } | null | undefined, pluginMusic = false, requests = true): DiscoverTab[] {
  // Requests off but a music plugin: Discover is just its Music tab.
  if (!requests) return pluginMusic ? ['music'] : [];
  // Before the options arrive (or on servers that don't send them), assume TMDB only.
  const tmdb = opts?.tmdb !== false;
  return [...(tmdb ? (['all', 'movie', 'show'] as const) : []), ...(opts?.music || pluginMusic ? (['music'] as const) : []), ...(opts?.books ? (['books'] as const) : []), ...(tmdb ? (['people'] as const) : [])];
}
