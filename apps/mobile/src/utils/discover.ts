/**
 * Discover tabs this server / viewer can use (web pages/Discover.tsx): TMDB kinds, music (Lidarr or a music plugin),
 * Readarr books, people. Plugins that find songs, films or episodes (`pluginKinds`) add Music, Movies and TV tabs.
 */
export type DiscoverTab = 'all' | 'movie' | 'show' | 'music' | 'books' | 'people';

/** The Discover tabs plugins fill, from the kinds they find. */
export function pluginTabsFor(kinds: readonly string[]): DiscoverTab[] {
  return [...(kinds.includes('movie') ? (['movie'] as const) : []), ...(kinds.includes('episode') ? (['show'] as const) : []), ...(kinds.includes('track') ? (['music'] as const) : [])];
}

/** What plugins add to a tab: Music → songs, Movies → films, TV → episodes, All → films and episodes. */
export function pluginKindsFor(tab: DiscoverTab, kinds: readonly string[]): ('track' | 'movie' | 'episode')[] {
  const want = tab === 'music' ? (['track'] as const) : tab === 'movie' ? (['movie'] as const) : tab === 'show' ? (['episode'] as const) : tab === 'all' ? (['movie', 'episode'] as const) : [];
  return want.filter((k) => kinds.includes(k));
}

export function discoverTabs(opts: { tmdb?: boolean; music?: boolean; books?: boolean } | null | undefined, pluginKinds: readonly string[] = [], requests = true): DiscoverTab[] {
  const plugin = pluginTabsFor(pluginKinds);
  // Requests off but plugins: Discover is just their tabs.
  if (!requests) return plugin;
  // Before the options arrive (or on servers that don't send them), assume TMDB only.
  const tmdb = opts?.tmdb !== false;
  return [
    ...(tmdb ? (['all', 'movie', 'show'] as const) : plugin.filter((x) => x !== 'music')),
    ...(opts?.music || plugin.includes('music') ? (['music'] as const) : []),
    ...(opts?.books ? (['books'] as const) : []),
    ...(tmdb ? (['people'] as const) : []),
  ];
}
