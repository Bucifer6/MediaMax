/**
 * Songs kept ready: the next few songs of the queue are saved on the phone (on Wi-Fi or mobile data) and play from
 * there, so music keeps going through weak signal. The files live in the app's cache (src/state/songCache.ts).
 * Pure helpers here (tests: tests/keep-ready.test.mjs).
 */
import type { Item } from '../api/types';

/** The choices in Settings → Songs kept ready. */
export const KEEP_READY_CHOICES = [0, 1, 2, 3, 5, 10, 15, 20];
export const KEEP_READY_DEFAULT = 5;
export const KEEP_READY_MAX = 20;
/** Where the setting is kept on this device. */
export const KEEP_READY_KEY = 'vibe.music.keepReady';

/** A stored setting, or the default when it is missing or not a whole number from 0 to KEEP_READY_MAX. */
export function keepReadyCount(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= KEEP_READY_MAX ? v : KEEP_READY_DEFAULT;
}

/**
 * The songs to keep: the next `count` music tracks after `index` (round to the start with repeat all), leaving out
 * the ones `skip` says (downloaded already, or known not to play from a file).
 */
export function keepReadyIds(
  queue: Pick<Item, 'id' | 'type'>[],
  index: number,
  repeat: 'off' | 'all' | 'one',
  count: number,
  skip: (id: string) => boolean,
): string[] {
  const out: string[] = [];
  const n = queue.length;
  const steps = repeat === 'all' ? n - 1 : n - 1 - index;
  for (let k = 1; k <= steps && out.length < count; k++) {
    const it = queue[(index + k) % n];
    // Plugin songs (`ext:` ids) have no download route: they always stream.
    if (it.type !== 'track' || it.id.startsWith('ext:') || skip(it.id) || out.includes(it.id)) continue;
    out.push(it.id);
  }
  return out;
}

/**
 * The container of a download, from the file name the server gives it (`Content-Disposition: attachment;
 * filename*=UTF-8''<title>.<ext>`, also on a HEAD request), lower case; null when there is none.
 */
export function containerFromDisposition(header: string | null | undefined): string | null {
  const name = /filename\*=UTF-8''([^;]+)/i.exec(header ?? '')?.[1];
  if (!name) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(name.trim());
  } catch {
    return null;
  }
  return /\.([a-z0-9]{2,5})$/i.exec(decoded)?.[1]?.toLowerCase() ?? null;
}
