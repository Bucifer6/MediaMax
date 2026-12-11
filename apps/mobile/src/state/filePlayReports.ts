/**
 * Sends the stop report of a song played from a file (music.tsx; POST /items/:id/progress, where the server adds its
 * play history row and scrobbles it). Songs are kept ready for weak signal, so a report that finds no connection is
 * kept on the device, per server and account, and sent again after the next one that gets through, or when the
 * player starts.
 */
import { ApiError, type MediaMaxClient } from '@/api/client';
import type { ProgressReport } from '@/api/types';
import { getJSON, setJSON } from '@/api/storage';
import { prunePending, retryable, type PendingFilePlay } from '@/player/filePlays';

const key = (owner: string) => `vibe.music.filePlays.${owner}`;
const statusOf = (e: unknown) => (e instanceof ApiError ? e.status : null);
/** Reads and writes of the kept list, one after another. */
let chain: Promise<unknown> = Promise.resolve();
const serial = <T,>(fn: () => Promise<T>): Promise<T> => {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
};

export function sendFilePlay(api: MediaMaxClient, owner: string | null, itemId: string, body: ProgressReport): void {
  api.itemProgress(itemId, body).then(
    () => {
      if (owner) void flushFilePlays(api, owner);
    },
    (e: unknown) => {
      if (!owner || !retryable(statusOf(e))) return;
      void serial(async () => setJSON(key(owner), prunePending(await getJSON<PendingFilePlay[]>(key(owner), []), Date.now(), { itemId, body })));
    },
  );
}

/** Send the kept reports of `owner` again; the ones that still find no connection stay. */
export function flushFilePlays(api: MediaMaxClient, owner: string): Promise<void> {
  return serial(async () => {
    const list = prunePending(await getJSON<PendingFilePlay[]>(key(owner), []), Date.now());
    if (!list.length) return;
    let i = 0;
    for (; i < list.length; i++) {
      try {
        await api.itemProgress(list[i].itemId, list[i].body);
      } catch (e) {
        // Still no connection: this one and the rest wait (a refused one is dropped).
        if (retryable(statusOf(e))) break;
      }
    }
    await setJSON(key(owner), list.slice(i));
  });
}
