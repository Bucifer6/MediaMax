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

/** `lists` with `list` first (an earlier copy of the same album or playlist replaced). */
export function withList(lists: DownloadedList[], list: DownloadedList): DownloadedList[] {
  return [list, ...lists.filter((l) => l.id !== list.id)];
}

/** A saved playlist may be longer than the first page on its detail screen. */
export async function allTracks<T>(first: { items: T[]; total: number }, fetchPage: (offset: number) => Promise<{ items: T[]; total: number }>) {
  const items = [...first.items];
  while (items.length < first.total) {
    const page = await fetchPage(items.length);
    if (!page.items.length) break;
    items.push(...page.items);
    if (items.length >= page.total) break;
  }
  return items;
}

/** Keep updates ordered even when two playlist saves read the same storage key. */
export function listWriter() {
  let tail = Promise.resolve();
  return (write: () => Promise<void>) => {
    const next = tail.then(write);
    tail = next.catch(() => undefined);
    return next;
  };
}

/** Each list with the songs of it that are downloaded, in the list's order; lists with none are left out. */
export function playableLists(lists: DownloadedList[], done: Map<string, Item>): { list: DownloadedList; tracks: Item[] }[] {
  return lists
    .map((list) => ({ list, tracks: list.trackIds.map((id) => done.get(id)).filter((t): t is Item => !!t) }))
    .filter((x) => x.tracks.length > 0);
}


/** The part of a download the Downloads screen groups by (src/state/downloads.tsx DownloadRecord). */
export interface GroupableDownload {
  id: string;
  state: 'queued' | 'downloading' | 'done' | 'error';
  bytes: number;
  item: Pick<Item, 'id' | 'type'>;
}

export interface ListGroup<R extends GroupableDownload> {
  list: DownloadedList;
  /** Its songs that are on the device or on their way, in the list's order. */
  records: R[];
  done: number;
  /** Queued or downloading. */
  pending: number;
  failed: number;
  bytes: number;
}

/**
 * The Downloads screen's sections: music (albums and playlists as one row each, then songs saved on their own) apart
 * from films and episodes. A song of a saved list shows only in that list, so a 600-song playlist is one row, removed
 * in one go. A list shows from its first queued song (not only once songs are done). `isAudio` is
 * src/utils/library isAudioItem (passed in: this file stays free of app imports for its tests).
 */
export function groupDownloads<R extends GroupableDownload>(
  records: R[],
  lists: DownloadedList[],
  isAudio: (type: string) => boolean,
): { lists: ListGroup<R>[]; songs: R[]; videos: R[] } {
  const byId = new Map(records.map((r) => [r.id, r] as const));
  const inList = new Set<string>();
  const groups: ListGroup<R>[] = [];
  for (const list of lists) {
    const rs = [...new Set(list.trackIds)].map((id) => byId.get(id)).filter((r): r is R => !!r);
    if (!rs.length) continue;
    rs.forEach((r) => inList.add(r.id));
    groups.push({
      list,
      records: rs,
      done: rs.filter((r) => r.state === 'done').length,
      pending: rs.filter((r) => r.state === 'queued' || r.state === 'downloading').length,
      failed: rs.filter((r) => r.state === 'error').length,
      bytes: rs.reduce((n, r) => n + (r.bytes || 0), 0),
    });
  }
  const rest = records.filter((r) => !inList.has(r.id));
  return { lists: groups, songs: rest.filter((r) => isAudio(r.item.type)), videos: rest.filter((r) => !isAudio(r.item.type)) };
}

/** Removing a list deletes its songs, except those another saved list still has. */
export function songsToRemove(list: DownloadedList, lists: DownloadedList[]): string[] {
  const kept = new Set(lists.filter((l) => l.id !== list.id).flatMap((l) => l.trackIds));
  return [...new Set(list.trackIds)].filter((id) => !kept.has(id));
}
