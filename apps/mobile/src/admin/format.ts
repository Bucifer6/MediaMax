/** Admin text formatting that needs the interface language. */
import type { DateAddedSource, Library, Platform as ClientPlatform } from '@/api/types';
import { getLocale, t as tr, type MessageKey } from '@/i18n';
import { translateFilmNote } from '@/i18n/core';
import { relativeParts, taskInterval } from './form';

/** "3 hours ago", "in 2 days", "never". */
export function relativeTime(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return tr('format.never');
  const diff = new Date(iso).getTime() - now;
  const p = relativeParts(diff);
  if (!p) return diff > 0 ? tr('format.soon') : tr('format.justNow');
  try {
    return new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' }).format(p.value, p.unit);
  } catch {
    return new Date(iso).toLocaleString();
  }
}

/** A note about how a picture is converted: those about a film's conversion in the language of the interface, others as the server writes them. */
export const videoNote = (note: string): string => translateFilmNote(note, (key, vars) => tr(key as MessageKey, vars));

export function intervalLabel(min: number | null): string {
  const i = taskInterval(min);
  if (i.unit === 'manual') return tr('admin.tasks.manual');
  if (i.unit === 'days') return tr('admin.tasks.everyDays', { count: i.count });
  if (i.unit === 'hours') return tr('admin.tasks.everyHours', { count: i.count });
  return tr('admin.tasks.everyMinutes', { count: i.count });
}

export function libraryTypeLabel(type: Library['type']): string {
  switch (type) {
    case 'movies':
    case 'iptv-movies':
      return tr('admin.branding.movies');
    case 'shows':
    case 'iptv-shows':
      return tr('web.search.tvShows');
    case 'music':
      return tr('settings.music');
    case 'audiobooks':
      return tr('web.search.audiobooks');
    case 'photos':
      return tr('admin.branding.photos');
    case 'videos':
      return tr('web.libraryForm.homeVideos');
    case 'musicvideos':
      return tr('musicVideos.libraryType');
    case 'podcasts':
      return tr('nav.podcasts');
    default:
      return type;
  }
}

export const LIBRARY_ICONS: Record<Library['type'], 'film-outline' | 'tv-outline' | 'musical-notes-outline' | 'book-outline' | 'images-outline' | 'videocam-outline' | 'mic-outline'> = {
  movies: 'film-outline',
  'iptv-movies': 'film-outline',
  shows: 'tv-outline',
  'iptv-shows': 'tv-outline',
  music: 'musical-notes-outline',
  audiobooks: 'book-outline',
  photos: 'images-outline',
  videos: 'videocam-outline',
  musicvideos: 'videocam-outline',
  podcasts: 'mic-outline',
};

export const isIptvLibrary = (type: Library['type']) => type === 'iptv-movies' || type === 'iptv-shows';

export function platformLabel(p: ClientPlatform | string): string {
  return (
    ({ ios: 'iOS', android: 'Android', androidtv: tr('admin.stats.androidTv'), tvos: 'Apple TV', roku: 'Roku', web: tr('admin.stats.web'), other: tr('web.search.other') } as Record<string, string>)[p] ?? p
  );
}

/** Content ratings offered as a user's / invite's limit (same list as the web admin). */
export const CONTENT_RATINGS = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'];

export const DATE_ADDED_OPTIONS = (): { value: DateAddedSource; label: string }[] => [
  { value: 'created', label: tr('web.libraryForm.fileCreationTime') },
  { value: 'modified', label: tr('web.libraryForm.fileModifiedTime') },
  { value: 'scan', label: tr('web.libraryForm.scanTime') },
];
