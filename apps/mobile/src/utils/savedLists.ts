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

/** Group id of downloads whose library is unknown (made offline or before libraries were recorded). */
export const OTHER_LIBRARY = '__other';

/**
 * The Downloads screen's library sections: one group per library that has downloads, in the order of `libraries`.
 * A download with no `libraryId`, or one of a library this account no longer lists, goes to a last "other" group
 * (the screen names it), so nothing vanishes.
 */
export function libraryGroups<R extends GroupableDownload & { item: { libraryId?: string | null } }>(
  records: R[],
  libraries: { id: string; name: string; type: string }[],
): { id: string; name: string; type: string; records: R[] }[] {
  const known = new Set(libraries.map((l) => l.id));
  const groups = libraries
    .map((l) => ({ ...l, records: records.filter((r) => r.item.libraryId === l.id) }))
    .filter((g) => g.records.length > 0);
  const other = records.filter((r) => !r.item.libraryId || !known.has(r.item.libraryId));
  return other.length ? [...groups, { id: OTHER_LIBRARY, name: '', type: 'other', records: other }] : groups;
}

/**
 * Playlists and albums (from the server's track ids) not yet remembered whose 2+ songs are all downloaded or on their
 * way: older saves recorded no list, so they showed as loose songs.
 */
export function listsToRebuild<C extends { id: string; type: 'playlist' | 'album'; title: string; trackIds: string[] }>(
  records: { id: string; state: string }[],
  candidates: C[],
  known: DownloadedList[],
): C[] {
  const have = new Set(records.filter((r) => r.state === 'done' || r.state === 'queued' || r.state === 'downloading').map((r) => r.id));
  const seen = new Set(known.map((l) => l.id));
  return candidates.filter((c) => !seen.has(c.id) && c.trackIds.length >= 2 && c.trackIds.every((id) => have.has(id)));
}

/** Episodes grouped by show, shows in first-seen order. */
export function showsOf<R extends { item: { type: string; grandparentId?: string | null; grandparentTitle?: string | null } }>(
  records: R[],
): { showId: string; title: string; episodes: R[] }[] {
  const shows = new Map<string, { showId: string; title: string; episodes: R[] }>();
  for (const r of records) {
    const showId = r.item.grandparentId ?? '';
    let show = shows.get(showId);
    if (!show) shows.set(showId, (show = { showId, title: r.item.grandparentTitle ?? '', episodes: [] }));
    show.episodes.push(r);
  }
  return [...shows.values()];
}
