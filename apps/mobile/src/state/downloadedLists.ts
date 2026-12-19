/**
 * Albums and playlists saved with Download all (MusicDetail): remembered on this device per server and account, so
 * the Downloads screen can play them whole, in their order, with no connection. Their songs are ordinary downloads
 * (src/state/downloads.tsx); a list shows while at least one of its songs is downloaded.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Item } from '@/api/types';
import { getJSON, setJSON } from '@/api/storage';
import type { Owner } from './downloadScope';
import { listWriter, songsToRemove, withList, type DownloadedList } from '@/utils/savedLists';

export type { DownloadedList };

const key = (o: Owner) => `vibe.downloads.lists.${o.serverId}.${o.userId}`;
const listeners = new Set<() => void>();

const write = listWriter();

/** Remember an album or playlist just saved with Download all. */
export async function rememberList(owner: Owner, item: Pick<Item, 'id' | 'type' | 'title' | 'parentTitle'>, tracks: Pick<Item, 'id'>[]): Promise<void> {
  if (item.type !== 'album' && item.type !== 'playlist') return;
  const list: DownloadedList = {
    id: item.id,
    type: item.type,
    title: item.title,
    subtitle: item.type === 'album' ? item.parentTitle ?? null : null,
    trackIds: tracks.map((t) => t.id),
    createdAt: new Date().toISOString(),
  };
  await write(async () => {
    await setJSON(key(owner), withList(await getJSON<DownloadedList[]>(key(owner), []), list));
    listeners.forEach((l) => l());
  });
}

/** This account's remembered lists on this device (newest first; `ready` once read), and a way to forget one. */
export function useDownloadedLists(owner: Owner | null) {
  const [snapshot, setSnapshot] = useState<{ key: string; lists: DownloadedList[] } | null>(null);
  const k = owner ? key(owner) : null;
  useEffect(() => {
    if (!k) {
      setSnapshot(null);
      return;
    }
    let version = 0;
    const load = () => {
      const at = ++version;
      void getJSON<DownloadedList[]>(k, []).then((v) => {
        if (version === at) setSnapshot({ key: k, lists: Array.isArray(v) ? v : [] });
      });
    };
    load();
    listeners.add(load);
    return () => {
      ++version;
      listeners.delete(load);
    };
  }, [k]);
  const forget = useCallback(
    (id: string, removeItems: (ids: string[]) => void) => write(async () => {
      if (!k) return;
      const lists = await getJSON<DownloadedList[]>(k, []);
      const list = lists.find((l) => l.id === id);
      if (!list) return;
      await setJSON(k, lists.filter((l) => l.id !== id));
      removeItems(songsToRemove(list, lists));
      listeners.forEach((l) => l());
    }),
    [k],
  );
  return { lists: snapshot?.key === k ? snapshot.lists : [], ready: !!k && snapshot?.key === k, forget };
}
