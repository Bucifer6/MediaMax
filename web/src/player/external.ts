import type { Item, PlaybackInfo, SourceSearchResult } from '@mediamax/shared';
import { api } from '../api/endpoints';

/**
 * Plugin search results (GET /sources/search) as Items, so they play exactly like library items: a song goes into
 * the music queue (Now Playing, lock screen, remembered queue), a film, episode or channel into the source player.
 * The id is `ext:<ref>`; `external` carries the token (it expires after 6 h idle, then `ref` finds the result again).
 */
export const EXTERNAL_PREFIX = 'ext:';

export const isExternal = (it: Pick<Item, 'id'> | null | undefined): it is Item & { external: NonNullable<Item['external']> } =>
  !!it && it.id.startsWith(EXTERNAL_PREFIX) && !!(it as Item).external;

const TYPES = { track: 'track', movie: 'movie', episode: 'episode', channel: 'video' } as const;

export function externalItem(r: SourceSearchResult): Item {
  return {
    id: `${EXTERNAL_PREFIX}${r.ref}`, libraryId: null, type: TYPES[r.kind], title: r.title, sortTitle: r.title.toLowerCase(), originalTitle: null,
    year: r.year, overview: r.overview, tagline: null, communityRating: null, contentRating: null, durationMs: r.durationMs, genres: [], studios: [],
    posterUrl: r.posterUrl, backdropUrl: null, logoUrl: null, thumbUrl: r.posterUrl, parentId: null, grandparentId: null,
    // A song shows its album and artist where a library track does.
    parentTitle: r.kind === 'track' ? r.album : null, grandparentTitle: r.subtitle, index: r.episode, parentIndex: r.season, childCount: 0,
    addedAt: new Date(0).toISOString(), releaseDate: null, externalIds: {},
    userData: { played: false, playCount: 0, positionMs: 0, favorite: false, lastPlayedAt: null, rating: null, inWatchlist: false, notInterested: false },
    external: { ref: r.ref, token: r.token, provider: r.provider, providerName: r.providerName, kind: r.kind, live: r.live },
  };
}

/** POST /sources/start for an external item: a normal PlaybackInfo with a play session. Keeps the item's token fresh. */
export async function startExternal(item: Item, startMs = 0): Promise<PlaybackInfo> {
  const ext = item.external!;
  const pi = await api.sources.start({ token: ext.token, ref: ext.ref, startMs: startMs || undefined });
  ext.token = pi.sourceToken;
  return pi;
}

/** The source player's address for a film, episode or channel result. */
export const externalWatchLink = (item: Item) =>
  `/watch/source?ref=${encodeURIComponent(item.external!.ref)}&tk=${encodeURIComponent(item.external!.token)}&t=${encodeURIComponent(item.title)}${item.external!.live ? '&live=1' : ''}`;
