import type { Item } from '../api/types';

/**
 * Play next / Add to queue start the song when nothing would play it: nothing loaded, a live station (it never
 * ends), or a queue that has run out (stopped at the end of its last song).
 */
export function startsNow(p: { loaded: boolean; station: boolean; playing: boolean; last: boolean; positionMs: number; durationMs: number }): boolean {
  if (!p.loaded || p.station) return true;
  return !p.playing && p.last && p.durationMs > 0 && p.positionMs >= p.durationMs - 2000;
}

/** What the song menu offers (src/components/SongMenu.tsx), in order. */
export type SongAction = 'next' | 'queue' | 'playlist' | 'radio' | 'album' | 'artist' | 'download' | 'undownload' | 'damaged';

/**
 * The song menu's actions for `song`: Play next and Add to queue (not for the song playing), Add to playlist, Start
 * radio (music servers), Go to album / artist (not to the page the menu is on), Download or Remove download (where
 * downloads work), and Report damaged (Now Playing has its own Report chip).
 */
export function songActions(
  song: Pick<Item, 'parentId' | 'grandparentId'>,
  o: { playing?: boolean; hereId?: string; music: boolean; downloads: boolean; downloaded: boolean },
): SongAction[] {
  const out: SongAction[] = o.playing ? [] : ['next', 'queue'];
  out.push('playlist');
  if (o.music) out.push('radio');
  if (song.parentId && song.parentId !== o.hereId) out.push('album');
  if (song.grandparentId && song.grandparentId !== o.hereId) out.push('artist');
  if (o.downloads) out.push(o.downloaded ? 'undownload' : 'download');
  if (!o.playing) out.push('damaged');
  return out;
}

/**
 * Where Play next puts a song: right after the one playing, or after the song fading in when a crossfade runs
 * (the crossfade ends on that song, found by id after the current one: a song put before it would be skipped).
 */
export function upNextAt(queue: Pick<Item, 'id'>[], index: number, fadingInId: string | undefined): number {
  return fadingInId && queue[index + 1]?.id === fadingInId ? index + 2 : index + 1;
}

/** Where Add to queue puts songs: after the songs added before them (`added`), not behind a whole radio or mix page. */
export function addToQueueAt(queue: Pick<Item, 'id'>[], index: number, fadingInId: string | undefined, added: ReadonlySet<string>): number {
  let at = upNextAt(queue, index, fadingInId);
  while (at < queue.length && added.has(queue[at].id)) at++;
  return at;
}
