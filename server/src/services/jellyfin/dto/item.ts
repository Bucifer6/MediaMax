/** Jellyfin apps: BaseItemDto, UserItemDataDto and the library, person, genre and studio stand-ins. */
import type { Channel, Item, ItemType, Library, LibraryType, Program, RecordingRule, User } from '@mediamax/shared';
import { allowedLibraryIds, getItem, itemsByIds, queryItems, withCredits } from '../../items.js';
import { imageUrl, registerRemoteImage } from '../../images.js';
import { db } from '../../../db.js';
import { toLibrary } from '../../scanner.js';
import { HttpError } from '../../../util/errors.js';
import { fromGuid, serverGuid, toGuid } from '../ids.js';
import { msToTicks } from '../ticks.js';
import { lyricsKnown } from '../lyrics.js';
import { deletableRecordingItems, liveTvAllowed, liveTvManagement, programById } from '../livetv.js';
import { listRules } from '../../dvr.js';
import { getChannel } from '../../livetv/livetv.js';
import { mediaSourceDto, mediaStreamsDto } from './media.js';
import { mediaIdsByItem, trickplayDto } from './trickplay.js';

export type JfItem = Record<string, unknown>;
export type JfUserData = Record<string, unknown>;

export const KIND: Record<ItemType, string> = {
  movie: 'Movie', show: 'Series', season: 'Season', episode: 'Episode', video: 'Video', collection: 'BoxSet',
  artist: 'MusicArtist', album: 'MusicAlbum', track: 'Audio', playlist: 'Playlist',
  audiobook: 'AudioBook', bookpart: 'Audio', photo: 'Photo',
  podcast: 'Folder', podcastepisode: 'Audio', station: 'Folder',
};

export const COLLECTION_TYPE: Record<LibraryType, string> = {
  movies: 'movies', 'iptv-movies': 'movies', shows: 'tvshows', 'iptv-shows': 'tvshows',
  music: 'music', musicvideos: 'musicvideos', videos: 'homevideos', photos: 'photos',
  audiobooks: 'books', podcasts: 'folders',
};

export const FOLDERS = new Set<ItemType>(['show', 'season', 'collection', 'artist', 'album', 'playlist', 'audiobook', 'podcast', 'station']);

/** The `id.sig` tail of a signed /api/v1/images url; anything else gives null. */
export function imageTag(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^\/api\/v1\/images\/([^/?#]+)$/.exec(url);
  return m ? m[1] : null;
}

const iso = (s: string | null | undefined): string | undefined => {
  if (!s) return undefined;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
};

export function userDataDto(it: Item): JfUserData {
  const u = it.userData;
  const guid = toGuid('item', it.id);
  return {
    PlaybackPositionTicks: msToTicks(u.positionMs) ?? 0,
    PlayCount: u.playCount,
    IsFavorite: u.favorite,
    Played: u.played,
    Key: guid,
    ItemId: guid,
    LastPlayedDate: iso(u.lastPlayedAt),
    UnplayedItemCount: u.unplayedCount,
    PlayedPercentage: u.positionMs > 0 && it.durationMs ? Math.min(100, (u.positionMs / it.durationMs) * 100) : undefined,
  };
}

const ucfirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const present = (tags: Record<string, string | null>) => Object.fromEntries(Object.entries(tags).filter((e): e is [string, string] => e[1] != null));

const pad4 = (n: number | null | undefined) => String(n ?? 0).padStart(4, '0');

/** Music fields: tracks (album, performers, sort name, gain), albums and artists. */
function musicFields(it: Item, opts: { hasLyrics?: boolean; visibleArtists?: Set<string>; visibleCount?: number }): JfItem {
  const pair = (name: string | null, vibeId: string | null) => (name && vibeId ? [{ Name: name, Id: toGuid('item', vibeId) }] : []);
  if (it.type === 'track') {
    const albumArtists = pair(it.grandparentTitle, it.grandparentId);
    const credits = it.music?.credits ?? [];
    const items = credits
      .filter((c) => c.artistId && opts.visibleArtists?.has(c.artistId))
      .map((c) => ({ Name: c.name, Id: toGuid('item', c.artistId as string) }));
    return {
      Album: it.parentTitle ?? undefined,
      AlbumId: it.parentId ? toGuid('item', it.parentId) : undefined,
      AlbumPrimaryImageTag: imageTag(it.posterUrl) ?? undefined,
      AlbumArtist: it.grandparentTitle ?? undefined,
      AlbumArtists: albumArtists,
      ArtistItems: items.length ? items : albumArtists,
      Artists: credits.length ? credits.map((c) => c.name) : it.grandparentTitle ? [it.grandparentTitle] : [],
      SortName: `${pad4(it.parentIndex)}-${pad4(it.index)} - ${it.sortTitle}`,
      NormalizationGain: it.replayGain?.trackGainDb ?? undefined,
      HasLyrics: opts.hasLyrics === true,
    };
  }
  if (it.type === 'album') {
    const artist = pair(it.parentTitle, it.parentId);
    return {
      AlbumArtist: it.parentTitle ?? undefined,
      AlbumArtists: artist,
      ArtistItems: artist,
      Artists: it.parentTitle ? [it.parentTitle] : [],
      ...(opts.visibleCount !== undefined ? { SongCount: opts.visibleCount, ChildCount: opts.visibleCount } : {}),
      CumulativeRunTimeTicks: msToTicks(it.durationMs),
      NormalizationGain: it.replayGain?.albumGainDb ?? undefined,
    };
  }
  if (it.type === 'artist' && opts.visibleCount !== undefined) return { AlbumCount: opts.visibleCount };
  return {};
}

export function itemDto(it: Item, opts: { full?: boolean; token?: string; hasLyrics?: boolean; visibleArtists?: Set<string>; visibleCount?: number } = {}): JfItem {
  const isEpisode = it.type === 'episode';
  const isSeason = it.type === 'season';
  const thumb = imageTag(it.thumbUrl);
  const primary = (isEpisode ? thumb : null) ?? imageTag(it.posterUrl);
  const primaryFromThumb = isEpisode && thumb != null && primary === thumb;
  const backdrop = imageTag(it.backdropUrl);
  const seriesVibeId = isEpisode ? it.grandparentId : isSeason ? it.parentId : null;
  // Episodes and seasons inherit their backdrop from the series; the apps look for it on the series.
  const parentBackdrop = (isEpisode || isSeason) && backdrop && seriesVibeId;
  const dto: JfItem = {
    Id: toGuid('item', it.id),
    ServerId: serverGuid(),
    Name: it.title,
    OriginalTitle: it.originalTitle ?? undefined,
    SortName: it.sortTitle,
    Type: KIND[it.type],
    IsFolder: FOLDERS.has(it.type),
    ParentId: it.parentId ? toGuid('item', it.parentId) : it.libraryId ? toGuid('library', it.libraryId) : undefined,
    MediaType: it.type === 'movie' || isEpisode || it.type === 'video' || (it.type === 'playlist' && it.playlistKind === 'video') ? 'Video'
      : ['track', 'bookpart', 'podcastepisode'].includes(it.type) || (it.type === 'playlist' && it.playlistKind === 'music') ? 'Audio' : 'Unknown',
    Overview: it.overview ?? undefined,
    Taglines: it.tagline ? [it.tagline] : [],
    Genres: it.genres,
    GenreItems: it.genres.map((g) => ({ Name: g, Id: toGuid('genre', g) })),
    Studios: it.studios.map((s) => ({ Name: s, Id: toGuid('studio', s) })),
    ProductionYear: it.year ?? undefined,
    PremiereDate: iso(it.releaseDate),
    DateCreated: iso(it.addedAt),
    OfficialRating: it.contentRating ?? undefined,
    CommunityRating: it.communityRating ?? undefined,
    RunTimeTicks: msToTicks(it.durationMs),
    IndexNumber: it.index ?? undefined,
    ParentIndexNumber: it.parentIndex ?? undefined,
    ...(isEpisode && it.grandparentId ? { SeriesId: toGuid('item', it.grandparentId), SeriesName: it.grandparentTitle ?? undefined } : {}),
    ...(isEpisode && it.parentId ? { SeasonId: toGuid('item', it.parentId), SeasonName: it.parentTitle ?? undefined } : {}),
    ...(isSeason && it.parentId ? { SeriesId: toGuid('item', it.parentId), SeriesName: it.parentTitle ?? undefined } : {}),
    ChildCount: it.childCount,
    ProviderIds: present({ Tmdb: it.externalIds.tmdb ?? null, Imdb: it.externalIds.imdb ?? null, Tvdb: it.externalIds.tvdb ?? null }),
    LocationType: 'FileSystem',
    PlayAccess: 'Full',
    CanDelete: it.type === 'playlist' && !!it.mine && !it.generated,
    CanDownload: false,
    UserData: userDataDto(it),
    ImageTags: present({ Primary: primary, Logo: imageTag(it.logoUrl), Thumb: thumb }),
    BackdropImageTags: !parentBackdrop && backdrop ? [backdrop] : [],
    PrimaryImageAspectRatio: primary ? (primaryFromThumb ? 1.7778 : 0.6667) : undefined,
    ...musicFields(it, opts),
    ...(parentBackdrop ? { ParentBackdropItemId: toGuid('item', seriesVibeId as string), ParentBackdropImageTags: [backdrop] } : {}),
  };
  if (opts.full) {
    dto.People = (it.people ?? []).map((p) => {
      const tag = imageTag(imageUrl(registerRemoteImage(p.imageUrl)));
      return { Name: p.name, Id: toGuid('person', p.name), Role: p.role ?? undefined, Type: ucfirst(p.kind), PrimaryImageTag: tag ?? undefined };
    });
    const media = it.media ?? [];
    dto.MediaSources = media.map((m) => mediaSourceDto(it, m, null));
    dto.MediaStreams = media.length ? mediaStreamsDto(media[0], { itemGuid: dto.Id as string, mediaGuid: toGuid('media', media[0].id) }) : [];
    dto.Chapters = (it.chapters ?? []).map((c) => ({ StartPositionTicks: msToTicks(c.startMs) ?? 0, Name: c.title, ImageDateModified: '0001-01-01T00:00:00.000Z' }));
  }
  return dto;
}

/** DTOs for a page of items: credits loaded once, performers and counts limited to what this user may see. */
export function itemDtos(user: User, items: Item[], opts: { full?: boolean; trickplay?: boolean } = {}): JfItem[] {
  const { trickplay, ...dtoOpts } = opts;
  withCredits(items);
  const credited = new Set<string>();
  for (const it of items) for (const c of it.music?.credits ?? []) if (c.artistId) credited.add(c.artistId);
  const visibleArtists = new Set(itemsByIds(user, [...credited]).map((a) => a.id));
  const lyrics = lyricsKnown(items.filter((it) => it.type === 'track').map((it) => it.id));
  // Recordings the user may delete (their own; an admin's any): the apps offer Delete on these.
  const deletable = deletableRecordingItems(user, items.map((it) => it.id));
  // Scrub previews: a full item already has its media (in the order asked for); a list page looks its ids up at once.
  const mediaIds = trickplay && !opts.full ? mediaIdsByItem(items.map((it) => it.id)) : null;
  return items.map((it) => {
    let visibleCount: number | undefined;
    if (opts.full && (it.type === 'album' || it.type === 'artist')) {
      visibleCount = queryItems(user, { parentId: it.id, type: it.type === 'album' ? 'track' : 'album', limit: 1 }).total;
    }
    const dto = itemDto(it, { ...dtoOpts, visibleArtists, visibleCount, hasLyrics: lyrics.get(it.id) });
    if (deletable.has(it.id)) dto.CanDelete = true;
    if (trickplay) {
      const tp = trickplayDto(mediaIds ? mediaIds.get(it.id) ?? [] : (it.media ?? []).map((m) => m.id));
      if (tp) dto.Trickplay = tp;
    }
    return dto;
  });
}

export function libraryDto(lib: Library): JfItem {
  return {
    Id: toGuid('library', lib.id),
    Name: lib.name,
    ServerId: serverGuid(),
    Type: 'CollectionFolder',
    CollectionType: COLLECTION_TYPE[lib.type],
    IsFolder: true,
    ImageTags: {},
    BackdropImageTags: [],
  };
}

/** The virtual Collections (`boxsets`) and Playlists views, and the Live TV section. */
export function viewDto(view: 'collections' | 'playlists' | 'livetv'): JfItem {
  if (view === 'livetv') {
    return {
      Id: toGuid('view', 'livetv'),
      ServerId: serverGuid(),
      Name: 'Live TV',
      Type: 'UserView',
      CollectionType: 'livetv',
      IsFolder: true,
      ImageTags: {},
      BackdropImageTags: [],
    };
  }
  return {
    Id: toGuid('view', view),
    ServerId: serverGuid(),
    Name: view === 'playlists' ? 'Playlists' : 'Collections',
    Type: 'CollectionFolder',
    CollectionType: view === 'playlists' ? 'playlists' : 'boxsets',
    IsFolder: true,
    ImageTags: {},
    BackdropImageTags: [],
  };
}

export function nameItemDto(kind: 'person' | 'genre' | 'studio', name: string, type?: 'MusicGenre'): JfItem {
  return {
    Id: toGuid(kind, name),
    ServerId: serverGuid(),
    Name: name,
    Type: type ?? ucfirst(kind),
    IsFolder: false,
    ImageTags: {},
    BackdropImageTags: [],
  };
}

type Resolved =
  | { kind: 'item'; item: Item }
  | { kind: 'library'; lib: Library }
  | { kind: 'view'; view: 'collections' | 'playlists' | 'livetv' }
  | { kind: 'channel'; channel: Channel }
  | { kind: 'program'; program: Program; channel: Channel }
  | { kind: 'recordingFolder'; rule: RecordingRule }
  | { kind: 'person' | 'genre' | 'studio'; name: string };

/** What a Jellyfin GUID names for this user: null when it names nothing, or nothing the user may see. */
export function resolveItemGuid(user: User, guid: string, withMedia = false): Resolved | null {
  const m = fromGuid(guid);
  if (!m) return null;
  if (m.kind === 'item') {
    try {
      return { kind: 'item', item: getItem(user, m.vibeId, withMedia) };
    } catch (e) {
      if (e instanceof HttpError && e.statusCode === 404) return null;
      throw e;
    }
  }
  if (m.kind === 'media') {
    // A MediaSource id names the item that owns it, with that media first (R2-6).
    const owner = db.get<{ item_id: string }>('SELECT item_id FROM media WHERE id = ?', m.vibeId);
    if (!owner) return null;
    const r = resolveItemGuid(user, toGuid('item', owner.item_id), true);
    if (r?.kind === 'item' && r.item.media) {
      r.item.media = [...r.item.media.filter((x) => x.id === m.vibeId), ...r.item.media.filter((x) => x.id !== m.vibeId)];
    }
    return r;
  }
  if (m.kind === 'library') {
    if (!allowedLibraryIds(user).includes(m.vibeId)) return null;
    const row = db.get('SELECT * FROM libraries WHERE id = ?', m.vibeId);
    return row ? { kind: 'library', lib: toLibrary(row) } : null;
  }
  if (m.kind === 'view') {
    if (m.vibeId === 'collections' || m.vibeId === 'playlists') return { kind: 'view', view: m.vibeId };
    return m.vibeId === 'livetv' && liveTvAllowed(user) ? { kind: 'view', view: 'livetv' } : null;
  }
  if (m.kind === 'channel') {
    try {
      return { kind: 'channel', channel: getChannel(user, m.vibeId) };
    } catch (e) {
      // No Live TV (403), or a hidden, disabled or gone channel (404): it names nothing for this user.
      if (e instanceof HttpError && (e.statusCode === 403 || e.statusCode === 404)) return null;
      throw e;
    }
  }
  if (m.kind === 'program') {
    // programById applies the channel rules but not the Live TV permission: without it a programme names nothing.
    if (!liveTvAllowed(user)) return null;
    const found = programById(user, m.vibeId);
    return found ? { kind: 'program', ...found } : null;
  }
  if (m.kind === 'seriestimer') {
    // A series timer's recordings folder: only the user's own rule (an admin's any), when they may record.
    if (!liveTvManagement(user)) return null;
    const rule = listRules(user).find((r) => r.id === m.vibeId);
    return rule ? { kind: 'recordingFolder', rule } : null;
  }
  if (m.kind === 'person' || m.kind === 'genre' || m.kind === 'studio') return { kind: m.kind, name: m.vibeId };
  return null;
}
