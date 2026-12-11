/**
 * Albums and playlists saved with Download all (MusicDetail): remembered on this device per server and account, so
 * the Downloads screen can play them whole, in their order, with no connection. Their songs are ordinary downloads
 * (src/state/downloads.tsx); a list shows while at least one of its songs is downloaded.
 */
import { useCallback, useEffect, useState } from 'react';
import type { Item } from '@/api/types';
import { getJSON, setJSON } from '@/api/storage';
import type { Owner } from './downloadScope';
import { withList, type DownloadedList } from '@/utils/savedLists';

export type { DownloadedList };

const key = (o: Owner) => `vibe.downloads.lists.${o.serverId}.${o.userId}`;
const listeners = new Set<() => void>();

/** Remember an album or playlist just saved with Download all. */
export async function rememberList(owner: Owner, item: Item, tracks: Item[]): Promise<void> {
  if (item.type !== 'album' && item.type !== 'playlist') return;
  const list: DownloadedList = {
    id: item.id,
    type: item.type,
    title: item.title,
    subtitle: item.type === 'album' ? item.parentTitle ?? null : null,
    trackIds: tracks.map((t) => t.id),
    createdAt: new Date().toISOString(),
  };
  await setJSON(key(owner), withList(await getJSON<DownloadedList[]>(key(owner), []), list));
  listeners.forEach((l) => l());
}

/** This account's remembered lists on this device (newest first), and a way to forget one. */
export function useDownloadedLists(owner: Owner | null): { lists: DownloadedList[]; forget: (id: string) => void } {
  const [lists, setLists] = useState<DownloadedList[]>([]);
  const k = owner ? key(owner) : null;
  useEffect(() => {
    if (!k) {
      setLists([]);
      return;
    }
    let live = true;
    const load = () => void getJSON<DownloadedList[]>(k, []).then((v) => live && setLists(Array.isArray(v) ? v : []));
    load();
    listeners.add(load);
    return () => {
      live = false;
      listeners.delete(load);
    };
  }, [k]);
  const forget = useCallback(
    (id: string) => {
      if (!k) return;
      void getJSON<DownloadedList[]>(k, []).then((v) => setJSON(k, v.filter((l) => l.id !== id))).then(() => listeners.forEach((l) => l()));
    },
    [k],
  );
  return { lists, forget };
}
