import type { Item, ItemType, LibraryType, Person } from '@mediamax/shared';
import type { IconName } from '../components/Icon';
import { t as tr, rowTitle } from '../i18n';

export const PLAYABLE_VIDEO: ItemType[] = ['movie', 'episode', 'video'];

export function isVideo(item: Pick<Item, 'type'>) {
  return PLAYABLE_VIDEO.includes(item.type);
}
export function isAudio(item: Pick<Item, 'type'>) {
  return item.type === 'track' || item.type === 'bookpart' || item.type === 'podcastepisode' || item.type === 'station';
}
/** Spoken-word audio remembers where you stopped (music tracks don't). */
export function hasAudioResume(item: Pick<Item, 'type'>) {
  return item.type === 'bookpart' || item.type === 'podcastepisode';
}

export function itemLink(item: Pick<Item, 'id' | 'type'>): string {
  return `/item/${encodeURIComponent(item.id)}`;
}

/** Tracks chosen on the title page: an audio stream index, a subtitle index or 'off' (unset = the viewer's preferences). */
export interface TrackChoice { audio?: number; sub?: number | 'off' }

export function playLink(item: Pick<Item, 'id'>, opts: { fromStart?: boolean } & TrackChoice = {}): string {
  const q = new URLSearchParams();
  if (opts.fromStart) q.set('start', '0');
  if (opts.audio != null) q.set('audio', String(opts.audio));
  if (opts.sub != null) q.set('sub', String(opts.sub));
  const s = q.toString();
  return `/play/${encodeURIComponent(item.id)}${s ? `?${s}` : ''}`;
}

export function progressPct(item: Item): number {
  const d = item.durationMs ?? 0;
  if (!d || !item.userData?.positionMs) return 0;
  return Math.min(100, (item.userData.positionMs / d) * 100);
}

/** A saved position offers Resume even on a watched title (a re-watch stopped part-way), matching the server's 30 s save threshold. */
export function isResumable(item: Item): boolean {
  const pos = item.userData?.positionMs ?? 0;
  if (pos <= 0) return false;
  const p = progressPct(item);
  if (p >= 95) return false;
  return pos > 30000 || p > 1;
}

export function episodeCode(item: Item): string {
  if (item.type !== 'episode') return '';
  const s = item.parentIndex != null ? `S${item.parentIndex}` : '';
  const e = item.index != null ? `E${item.index}` : '';
  return [s, e].filter(Boolean).join(' · ');
}

/** Secondary line under a card title. */
export function itemSubtitle(item: Item): string {
  switch (item.type) {
    case 'episode':
      return [item.grandparentTitle, episodeCode(item)].filter(Boolean).join(' — ');
    case 'season':
      return item.parentTitle ?? '';
    case 'album':
      return [item.parentTitle, item.year].filter(Boolean).join(' · ');
    case 'track':
      return [item.grandparentTitle ?? item.parentTitle].filter(Boolean).join('');
    case 'audiobook':
      return item.parentTitle ?? (item.year ? String(item.year) : '');
    case 'bookpart':
      return item.parentTitle ?? '';
    case 'podcast':
      return item.childCount ? tr('web.items.episodes', { count: item.childCount }) : '';
    case 'podcastepisode':
      return [item.parentTitle, item.releaseDate ? new Date(item.releaseDate).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''].filter(Boolean).join(' · ');
    case 'show':
      return [item.year, item.childCount ? tr('common.seasons', { count: item.childCount }) : ''].filter(Boolean).join(' · ');
    default:
      // Music videos: "Artist · 2009".
      if (item.musicVideo) return [item.musicVideo.artist, item.year].filter(Boolean).join(' · ');
      return item.year ? String(item.year) : '';
  }
}

export function posterFor(item: Item): string | null {
  return item.posterUrl ?? item.thumbUrl ?? item.backdropUrl ?? null;
}

export function landscapeFor(item: Item): string | null {
  return item.thumbUrl ?? item.backdropUrl ?? item.posterUrl ?? null;
}

export function isSquare(item: Pick<Item, 'type'>) {
  return ['album', 'artist', 'track', 'playlist', 'photo', 'audiobook', 'bookpart', 'podcast', 'podcastepisode'].includes(item.type);
}

export function libraryIcon(type: LibraryType): IconName {
  switch (type) {
    case 'movies':
    case 'iptv-movies':
      return 'film';
    case 'shows':
    case 'iptv-shows':
      return 'shows';
    case 'music':
      return 'music';
    case 'photos':
      return 'image';
    case 'audiobooks':
      return 'book';
    case 'podcasts':
      return 'podcast';
    default:
      return 'video';
  }
}

export function libraryItemTypes(type: LibraryType): string {
  switch (type) {
    case 'movies':
    case 'iptv-movies':
      return 'movie';
    case 'shows':
    case 'iptv-shows':
      return 'show';
    case 'music':
      return 'album';
    case 'photos':
      return 'photo';
    case 'videos':
    case 'musicvideos':
      return 'video';
    case 'audiobooks':
      return 'audiobook';
    case 'podcasts':
      return 'podcast';
  }
}

export function isIptvLibrary(type: LibraryType) {
  return type === 'iptv-movies' || type === 'iptv-shows';
}

export const CONTENT_RATINGS = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'];

const CREW_ROLES = ['screenplay', 'creator', 'writer', 'director', 'producer'] as const;

/**
 * A cast/crew role to show: the English job names the scanner and metadata providers store ("Author", "Narrator",
 * "Screenplay", "Creator"…) and the bare credit kind are translated; character names are shown as given.
 */
export function personRole(p: Pick<Person, 'role' | 'kind'>): string {
  const role = p.role?.trim().toLowerCase();
  if (role === 'author') return tr('item.author');
  if (role === 'narrator') return tr('web.itemDetail.role.narrator');
  const crew = CREW_ROLES.find((r) => r === role);
  if (p.kind !== 'actor' && crew) return tr(`web.itemDetail.role.${crew}`);
  return p.role || tr(`web.itemDetail.role.${p.kind}`);
}

/** A genre to show: the placeholder genre the scanner gives untagged audiobooks is translated; real genres are shown as given. */
export function genreLabel(genre: string): string {
  return genre === 'Audiobook' ? tr('item.audiobook') : genre;
}

/** An item type as a word for the viewer ("Song", "Episode"…). */
export function itemTypeLabel(type: ItemType): string {
  switch (type) {
    case 'movie': return tr('roulette.movie');
    case 'show': return tr('web.smartListModal.tvShow');
    case 'season': return tr('item.season');
    case 'episode': return tr('web.smartListModal.episode');
    case 'video': return tr('item.video');
    case 'artist': return tr('item.artist');
    case 'album': return tr('web.smartListModal.album');
    case 'track': return tr('web.smartListModal.song');
    case 'photo': return tr('web.smartListModal.photo');
    case 'collection': return tr('admin.branding.collection');
    case 'playlist': return tr('admin.branding.playlist');
    case 'audiobook': return tr('item.audiobook');
    case 'bookpart': return tr('web.items.typeBookpart');
    case 'podcast': return tr('item.podcast');
    case 'podcastepisode': return tr('web.smartListModal.podcastEpisode');
    case 'station': return tr('web.sourceForm.radio');
  }
}

/** A title for display: server-made playlists ("Liked Songs") carry a translation key so they read in the viewer's language. */
export function itemTitle(item: Pick<Item, 'title' | 'titleKey' | 'titleVars'>): string {
  return rowTitle(item);
}
