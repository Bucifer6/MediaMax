import { router } from 'expo-router';
import type { Channel, Item } from '@/api/types';
import { playStation } from '@/player/station';

export function itemHref(item: Pick<Item, 'id' | 'type'>): string {
  if (item.type === 'photo') return `/photo/${item.id}`;
  return `/item/${item.id}`;
}

export function openItem(item: Pick<Item, 'id' | 'type'>) {
  router.push(itemHref(item) as never);
}

/** Tracks chosen on the title screen: an audio stream index, a subtitle index or 'off' (unset = the viewer's preferences). */
export interface TrackChoice { audio?: number; sub?: number | 'off' }

export function playItem(id: string, opts: { startMs?: number; restart?: boolean; mediaId?: string } & TrackChoice = {}) {
  const q = new URLSearchParams();
  if (opts.mediaId) q.set('media', opts.mediaId);
  if (opts.audio != null) q.set('audio', String(opts.audio));
  if (opts.sub != null) q.set('sub', String(opts.sub));
  if (opts.startMs != null) q.set('start', String(Math.round(opts.startMs)));
  if (opts.restart) q.set('start', '0');
  const qs = q.toString();
  router.push(`/player/${id}${qs ? `?${qs}` : ''}` as never);
}

export function playChannel(ch: Pick<Channel, 'id'> | Channel, opts: { catchupStart?: string; durationMin?: number; categoryId?: string | null } = {}) {
  // Radio stations (live, not catch-up) play in the music player: mini player, lock screen, CarPlay / Android Auto.
  if ('radio' in ch && ch.radio && !opts.catchupStart && playStation(ch)) return;
  const q = new URLSearchParams();
  if (opts.catchupStart) q.set('catchupStart', opts.catchupStart);
  if (opts.durationMin) q.set('duration', String(opts.durationMin));
  if (opts.categoryId) q.set('category', opts.categoryId);
  const qs = q.toString();
  router.push(`/live/${ch.id}${qs ? `?${qs}` : ''}` as never);
}

/** How many Now Playing screens are mounted (app/music.tsx registers itself with markNowPlayingOpen). */
let nowPlayingOpen = 0;

/** Called by Now Playing while it is mounted; returns the cleanup. */
export function markNowPlayingOpen(): () => void {
  nowPlayingOpen++;
  return () => {
    nowPlayingOpen--;
  };
}

/**
 * Open Now Playing. When it is already in the stack (Radio or an artist opened from it), go back to it instead of
 * stacking a second copy that Close then reveals. `replace`: from a screen that only leads to Now Playing (Radio).
 */
export function openNowPlaying(opts: { replace?: boolean } = {}) {
  if (nowPlayingOpen > 0) router.dismissTo('/music' as never);
  else if (opts.replace) router.replace('/music' as never);
  else router.push('/music' as never);
}

/** The Radio screen (app/radio.tsx), starting from `seed` (a song, album or artist) when given. */
export function openRadio(seed?: Pick<Item, 'id' | 'title'>) {
  if (!seed) return router.push('/radio' as never);
  const q = new URLSearchParams({ seed: seed.id, seedTitle: seed.title });
  router.push(`/radio?${q.toString()}` as never);
}

/** Open DJ mode, optionally seeded from an item (album / artist / playlist / track). */
export function openDj(seed?: Pick<Item, 'id' | 'title' | 'type'>) {
  if (!seed) return router.push('/dj' as never);
  const q = new URLSearchParams({ seed: seed.id, seedTitle: seed.title, seedType: seed.type });
  router.push(`/dj?${q.toString()}` as never);
}
