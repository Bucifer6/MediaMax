/**
 * Songs kept ready (src/player/keepReady.ts): saves the next queue songs in the app's cache folder, one at a time,
 * and forgets the ones that left the window. Files come from GET /stream/download/:itemId (so only for accounts
 * that may download). A HEAD of that address first gives the container (the file name the server sends); only a
 * container the player takes as it is gets fetched, saved as `<id>.<container>`. A download stops as soon as its
 * song leaves the window. The folder is emptied when the app starts: a file cut short by a crash is never played.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { MediaMaxClient } from '@/api/client';
import type { Item } from '@/api/types';
import { audioDeviceProfile } from '@/api/profiles';
import { getJSON, setJSON } from '@/api/storage';
import { containerFromDisposition, KEEP_READY_KEY, keepReadyCount, keepReadyIds } from '@/player/keepReady';

/** Nothing is saved that would leave the phone with less free space than this. */
const MIN_FREE_BYTES = 1_000_000_000;

const root = () => new Directory(Paths.cache, 'keep-ready');
const safeSegment = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '_') || '_';

function removeQuietly(f: File | Directory) {
  try {
    if (f.exists) f.delete();
  } catch {
    /* already gone */
  }
}

/* The setting (Settings → Songs kept ready), shared by the player and Settings outside the music context, which
   changes several times a second while music plays. null until it has been read. */
let setting: number | null = null;
let reading = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
const publish = (v: number) => {
  setting = v;
  listeners.forEach((l) => l());
};

/** How many songs to keep ready on this device (null while the stored setting is being read). */
export function useKeepReadySetting(): number | null {
  if (!reading) {
    reading = true;
    void getJSON<number | null>(KEEP_READY_KEY, null).then((v) => setting === null && publish(keepReadyCount(v)));
  }
  return useSyncExternalStore(subscribe, () => setting);
}

export function setKeepReady(n: number) {
  publish(keepReadyCount(n));
  void setJSON(KEEP_READY_KEY, setting).catch(() => undefined);
}

export function useSongCache(o: {
  api: MediaMaxClient | null;
  /** Songs to keep (0: off). */
  count: number;
  queue: Item[];
  index: number;
  repeat: 'off' | 'all' | 'one';
  /** Downloaded already: played from the download, never saved twice. */
  downloaded: (id: string) => boolean;
  /** Songs a player may still be using besides the one playing (the standby / the song fading in): never deleted. */
  inUse: () => (string | null | undefined)[];
}): { get: (id: string) => string | null } {
  const ready = useRef(new Map<string, File>());
  /** In a container the player doesn't take as it is: streamed as before. */
  const streamOnly = useRef(new Set<string>());
  /** Failed since the window last moved (tried again when it moves). */
  const failed = useRef(new Set<string>());
  const wanted = useRef<string[]>([]);
  const inFlight = useRef<{ id: string; abort: AbortController } | null>(null);
  const live = useRef(o);
  live.current = o;

  useEffect(() => {
    removeQuietly(root());
    try {
      root().create({ intermediates: true, idempotent: true });
    } catch {
      /* the cache folder can't be made: downloads fail and those songs stream */
    }
  }, []);

  const pump = useCallback(async () => {
    if (inFlight.current) return;
    const api = live.current.api;
    const id = wanted.current.find((x) => !ready.current.has(x) && !streamOnly.current.has(x) && !failed.current.has(x));
    if (!api || !id || Paths.availableDiskSpace < MIN_FREE_BYTES) return;
    const abort = new AbortController();
    inFlight.current = { id, abort };
    let file: File | null = null;
    try {
      const url = api.downloadUrl(id);
      const head = await fetch(url, { method: 'HEAD', headers: api.headers(false), signal: abort.signal });
      const container = head.ok ? containerFromDisposition(head.headers.get('content-disposition')) : null;
      if (!head.ok) throw new Error(`HTTP ${head.status}`);
      if (!container || !(audioDeviceProfile().containers ?? []).includes(container)) streamOnly.current.add(id);
      // The file itself must fit above the floor too (a long mix can be a gigabyte or more).
      else if (Paths.availableDiskSpace - (Number(head.headers.get('content-length')) || 0) < MIN_FREE_BYTES) failed.current.add(id);
      else {
        file = new File(root(), `${safeSegment(id)}.${container}`);
        removeQuietly(file);
        await File.downloadFileAsync(url, file, { headers: api.headers(false), signal: abort.signal });
        if (wanted.current.includes(id)) ready.current.set(id, file);
        else removeQuietly(file);
      }
    } catch {
      if (file) removeQuietly(file);
      if (!abort.signal.aborted) failed.current.add(id);
    } finally {
      inFlight.current = null;
    }
    void pump();
  }, []);

  const { count, queue, index, repeat, api } = o;
  const queueKey = useMemo(() => queue.map((x) => x.id).join(','), [queue]);
  useEffect(() => {
    const keep = count > 0 && api ? keepReadyIds(queue, index, repeat, count, (x) => streamOnly.current.has(x) || live.current.downloaded(x)) : [];
    wanted.current = keep;
    const busy = new Set([queue[index]?.id, ...live.current.inUse()]);
    // A song that left the window stops downloading, and its file goes (unless a player still uses it).
    if (inFlight.current && !keep.includes(inFlight.current.id)) inFlight.current.abort.abort();
    for (const [id, file] of [...ready.current]) {
      if (keep.includes(id) || busy.has(id)) continue;
      ready.current.delete(id);
      removeQuietly(file);
    }
    failed.current.clear();
    void pump();
    // queueKey stands for `queue` (a new array on every change of the player state).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, queueKey, index, repeat, api, pump]);

  // A file the system cleared from the cache folder is forgotten (the song streams).
  const get = useCallback((id: string) => {
    const file = ready.current.get(id);
    if (!file) return null;
    if (file.exists) return file.uri;
    ready.current.delete(id);
    return null;
  }, []);
  return { get };
}
