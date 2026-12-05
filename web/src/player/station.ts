import type { Channel, Item } from '@mediamax/shared';

/**
 * Live TV radio stations (a tuner's audio-only services, HDHomeRun / SAT>IP radio, M3U radio) in the music player:
 * a station is queued as an Item of type `station` with id `livech:<channelId>`, and the player starts it with
 * POST /livetv/channels/:id/play instead of a library stream. It is live: no seeking, no duration, no likes.
 */
export const STATION_PREFIX = 'livech:';

export const isStation = (it: Pick<Item, 'type'> | null | undefined) => it?.type === 'station';
export const stationChannelId = (it: Pick<Item, 'id'>) => (it.id.startsWith(STATION_PREFIX) ? it.id.slice(STATION_PREFIX.length) : it.id);

export function stationItem(c: Channel): Item {
  const now = c.nowPlaying;
  return {
    id: `${STATION_PREFIX}${c.id}`, libraryId: null, type: 'station', title: c.name, sortTitle: c.name.toLowerCase(), originalTitle: null,
    year: null, overview: null, tagline: null, communityRating: null, contentRating: null, durationMs: null, genres: [], studios: [],
    posterUrl: c.logoUrl, backdropUrl: null, logoUrl: c.logoUrl, thumbUrl: c.logoUrl, parentId: null, grandparentId: null,
    // "Now on air" (from the guide) where a track shows its artist; the category otherwise.
    parentTitle: c.categoryName, grandparentTitle: now?.title ?? null, index: c.number, parentIndex: null, childCount: 0,
    addedAt: new Date(0).toISOString(), releaseDate: null, externalIds: {},
    userData: { played: false, playCount: 0, positionMs: 0, favorite: c.favorite, lastPlayedAt: null, rating: null, inWatchlist: false, notInterested: false },
  };
}
