/** Pure helpers of the Live TV admin screens (sources, categories, guide matching). No React, no i18n. */
import type { CreateLiveSourceRequest, LiveSource, LiveSourceOptions, LiveSourceType } from '@/api/types';
import { STORE_BUILD } from '@/storeBuild';

/** Hardware tuners and set-top boxes: always restreamed, device info instead of an IPTV account. */
export const TUNER_TYPES: LiveSourceType[] = ['tvheadend', 'satip', 'enigma2'];
export const isTuner = (t: LiveSourceType) => TUNER_TYPES.includes(t);
/** Source types that take a username and password. */
export const hasLogin = (t: LiveSourceType) => t === 'xtream' || t === 'tvheadend' || t === 'enigma2';

/** Replace the item with the same id, or append it. */
export function upsertById<T extends { id: string }>(list: readonly T[] | undefined, item: T): T[] {
  const arr = list ?? [];
  return arr.some((x) => x.id === item.id) ? arr.map((x) => (x.id === item.id ? item : x)) : [...arr, item];
}

/** Categories in display order: sortOrder, then name. */
export function sortCategories<T extends { sortOrder: number; name: string }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

/**
 * Move the category at `index` one place up or down and renumber the whole list (sortOrder = position).
 * Returns the new list and the categories whose position changed (to PATCH), or null at an edge.
 */
export function moveCategory<T extends { id: string; sortOrder: number }>(list: readonly T[], index: number, dir: -1 | 1): { list: T[]; changed: T[] } | null {
  const j = index + dir;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return null;
  const re = [...list];
  [re[index], re[j]] = [re[j]!, re[index]!];
  const updated = re.map((c, i) => ({ ...c, sortOrder: i }));
  return { list: updated, changed: updated.filter((c, i) => list[i]?.id !== c.id) };
}

/** The editable fields of a live source form (strings for the text inputs). */
export interface SourceDraft {
  name: string;
  type: LiveSourceType;
  url: string;
  username: string;
  password: string;
  epgUrl: string;
  enabled: boolean;
  proxyStreams: boolean;
  importVod: boolean;
  importSeries: boolean;
  userAgent: string;
  refreshIntervalHours: number;
}

export function sourceDraft(initial?: LiveSource | null): SourceDraft {
  return {
    name: initial?.name ?? '',
    type: initial?.type ?? (STORE_BUILD ? 'hdhomerun' : 'xtream'),
    url: initial?.url ?? '',
    username: initial?.username ?? '',
    // The stored password is never sent back; blank keeps it.
    password: '',
    epgUrl: initial?.epgUrl ?? '',
    enabled: initial?.enabled ?? true,
    proxyStreams: initial?.proxyStreams ?? true,
    importVod: initial?.importVod ?? true,
    importSeries: initial?.importSeries ?? true,
    userAgent: initial?.userAgent ?? '',
    refreshIntervalHours: initial?.refreshIntervalHours ?? 12,
  };
}

/**
 * The create/update body, as the web form sends it: blanks become null, tuner options only for tuner types, and
 * when editing a blank password is left out so the stored one is kept.
 */
export function sourcePayload(d: SourceDraft, opts: LiveSourceOptions, editing: boolean, fallbackName: string): CreateLiveSourceRequest {
  const p: CreateLiveSourceRequest = {
    name: d.name.trim() || fallbackName,
    type: d.type,
    url: d.url.trim(),
    username: d.username.trim() || null,
    epgUrl: d.epgUrl.trim() || null,
    enabled: d.enabled,
    proxyStreams: d.proxyStreams,
    importVod: d.importVod,
    importSeries: d.importSeries,
    userAgent: d.userAgent.trim() || null,
    refreshIntervalHours: d.refreshIntervalHours,
  };
  if (isTuner(d.type)) p.options = opts;
  if (!(editing && !d.password)) p.password = d.password || null;
  return p;
}

/** Guide time shifts offered for a channel: -12 h … +12 h in half hours. */
export function guideOffsets(): number[] {
  return Array.from({ length: 49 }, (_, i) => (i - 24) / 2);
}

/** "+1.5 h", "-2 h"; 0 and missing give null. */
export function formatOffset(hours: number | null | undefined): string | null {
  if (!hours) return null;
  return `${hours > 0 ? '+' : ''}${hours} h`;
}

/** Text of a channel number input → number (null when blank, undefined when not a whole number ≥ 0). */
export function parseChannelNumber(text: string): number | null | undefined {
  const s = text.trim();
  if (!s) return null;
  if (!/^\d+$/.test(s)) return undefined;
  return Number(s);
}

/** Guide sources in the order the server applies them: higher priority first. */
export function sortByPriority<T extends { priority: number }>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => b.priority - a.priority);
}

/** 0.83 → 83 (whole percent), null stays null. */
export function confidencePct(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value * 100);
}
