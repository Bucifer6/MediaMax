/** "Customize Home" list logic (web components/CustomizeHome.tsx), pure so it can be tested. */
import type { HomeLayout } from '@/api/types';

export interface LayoutEntry {
  id: string;
  title: string;
  hidden: boolean;
}

/**
 * Rows Home shows now (in order) plus the rows this profile hid, ordered like the server does: ids in the saved
 * order first, the rest after them in their current order.
 */
export function layoutEntries(shown: { id: string; title: string }[], saved: Partial<HomeLayout> | undefined, titleFor: (id: string) => string): LayoutEntry[] {
  const hiddenIds = saved?.hidden ?? [];
  const order = saved?.order ?? [];
  const list: LayoutEntry[] = shown.map((r) => ({ id: r.id, title: r.title || titleFor(r.id), hidden: false }));
  const known = new Set(list.map((r) => r.id));
  for (const id of hiddenIds) if (!known.has(id)) list.push({ id, title: titleFor(id), hidden: true });
  const rank = new Map(order.map((id, i) => [id, i]));
  return list
    .map((e, i) => ({ e, i, r: rank.get(e.id) ?? Infinity }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}

export function moveEntry<T>(list: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j]!, next[i]!];
  return next;
}

export const layoutOf = (list: LayoutEntry[]): HomeLayout => ({ hidden: list.filter((e) => e.hidden).map((e) => e.id), order: list.map((e) => e.id) });
