/** Albums and playlists saved with Download all: the pure part of src/state/downloadedLists.ts (tests: tests/downloaded-lists.test.mjs). */
import type { Item } from '@/api/types';

export interface DownloadedList {
  id: string;
  type: 'album' | 'playlist';
  title: string;
  /** The album's artist; none for a playlist. */
  subtitle: string | null;
  trackIds: string[];
  createdAt: string;
}

/** At most this many lists are remembered (the oldest go first). */
const MAX_LISTS = 200;

/** `lists` with `list` first (an earlier copy of the same album or playlist replaced). */
export function withList(lists: DownloadedList[], list: DownloadedList): DownloadedList[] {
  return [list, ...lists.filter((l) => l.id !== list.id)].slice(0, MAX_LISTS);
}

/** Each list with the songs of it that are downloaded, in the list's order; lists with none are left out. */
export function playableLists(lists: DownloadedList[], done: Map<string, Item>): { list: DownloadedList; tracks: Item[] }[] {
  return lists
    .map((list) => ({ list, tracks: list.trackIds.map((id) => done.get(id)).filter((t): t is Item => !!t) }))
    .filter((x) => x.tracks.length > 0);
}

