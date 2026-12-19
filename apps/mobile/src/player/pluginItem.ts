import type { Item, PlaybackInfo, SourceSearchResult } from '@/api/types';
import type { MediaMaxClient } from '@/api/client';

/**
 * Plugin search results (GET /sources/search) as Items, so they play exactly like library items, as on the web
 * (web/src/player/external.ts): a song goes into the music queue (Now Playing, lock screen, remembered queue), a film,
 * episode or channel into the source player. The id is `ext:<ref>`; `external` carries the token, and `ref` finds the
 * result again after the token expired (a queue remembered from yesterday).
 */
export const EXTERNAL_PREFIX = 'ext:';

export const isPluginItem = (it: Pick<Item, 'id'> | null | undefined): it is Item & { external: NonNullable<Item['external']> } =>
  !!it && it.id.startsWith(EXTERNAL_PREFIX) && !!(it as Item).external;

const TYPES = { track: 'track', movie: 'movie', episode: 'episode', channel: 'video' } as const;

export function pluginItem(r: SourceSearchResult): Item {
  return {
    id: `${EXTERNAL_PREFIX}${r.ref}`, libraryId: null, type: TYPES[r.kind], title: r.title, sortTitle: r.title.toLowerCase(), originalTitle: null,
    year: r.year, overview: r.overview, tagline: null, communityRating: null, contentRating: null, durationMs: r.durationMs, genres: [], studios: [],
    posterUrl: r.posterUrl, backdropUrl: null, logoUrl: null, thumbUrl: r.posterUrl, parentId: null, grandparentId: null,
    parentTitle: r.kind === 'track' ? r.album : null, grandparentTitle: r.subtitle, index: r.episode, parentIndex: r.season, childCount: 0,
    addedAt: new Date(0).toISOString(), releaseDate: null, externalIds: {},
    userData: { played: false, playCount: 0, positionMs: 0, favorite: false, lastPlayedAt: null, rating: null, inWatchlist: false, notInterested: false },
    external: { ref: r.ref, token: r.token, provider: r.provider, providerName: r.providerName, kind: r.kind, live: r.live },
  };
}

/** POST /sources/start for a plugin item: a normal PlaybackInfo with a play session. Keeps the item's token fresh. */
export async function startPluginItem(api: MediaMaxClient, item: Item, startMs?: number): Promise<PlaybackInfo> {
  const ext = item.external!;
  const pi = await api.sourceStart({ token: ext.token, ref: ext.ref, startMs: startMs || undefined });
  ext.token = pi.sourceToken;
  return pi;
}
