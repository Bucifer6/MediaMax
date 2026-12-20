import type { ItemType, Library, LibraryType } from '@/api/types';
import type { IconName } from '@/components/Icon';
import { t as tr } from '@/i18n';

export const LIBRARY_ICON: Record<LibraryType, IconName> = {
  movies: 'film',
  shows: 'tv',
  music: 'musical-notes',
  photos: 'images',
  videos: 'videocam',
  musicvideos: 'musical-notes-outline',
  'iptv-movies': 'film-outline',
  'iptv-shows': 'tv-outline',
  audiobooks: 'book',
  podcasts: 'mic',
};

/** Spoken-word audio: plays in the audio player but keeps resume positions and offers speed. */
export const isSpokenAudio = (type: ItemType) => type === 'bookpart' || type === 'podcastepisode';
/** Anything the audio player (music state) handles. */
export const isAudioItem = (type: ItemType) => type === 'track' || type === 'station' || isSpokenAudio(type);

/** The item types a library grid shows (music libraries have tabs). */
export function browseTypes(lib: Library): { key: string; label: string; type: ItemType }[] {
  switch (lib.type) {
    case 'movies':
    case 'iptv-movies':
      return [{ key: 'movie', label: tr('admin.branding.movies'), type: 'movie' }];
    case 'shows':
    case 'iptv-shows':
      return [{ key: 'show', label: tr('web.requests.shows'), type: 'show' }];
    case 'music':
      return [
        { key: 'album', label: tr('web.library.albums'), type: 'album' },
        { key: 'artist', label: tr('web.playRules.artists'), type: 'artist' },
        { key: 'track', label: tr('web.search.songs'), type: 'track' },
      ];
    case 'photos':
      return [{ key: 'photo', label: tr('admin.branding.photos'), type: 'photo' }];
    case 'audiobooks':
      return [{ key: 'audiobook', label: tr('web.search.audiobooks'), type: 'audiobook' }];
    case 'podcasts':
      return [{ key: 'podcast', label: tr('nav.podcasts'), type: 'podcast' }];
    case 'videos':
    case 'musicvideos':
    default:
      return [{ key: 'video', label: tr('app.search.videos'), type: 'video' }];
  }
}

/** A–Z jump letters (the server's `letter` filter: digits and symbols file under #). */
export const LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

/** The A–Z bar makes sense only for an ascending title sort (web pages/Library.tsx showJump). */
export const showLetterJump = (sort: string, order: 'asc' | 'desc') => sort === 'title' && order === 'asc';

/** Year filter choices: next year back to 1920, newest first. */
export function libraryYears(now = new Date()): number[] {
  const out: number[] = [];
  for (let y = now.getFullYear() + 1; y >= 1920; y--) out.push(y);
  return out;
}
