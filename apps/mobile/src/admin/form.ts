/**
 * Pure helpers for the admin forms (no React Native imports, so the plain-Node tests can load them): dotted-path
 * reads and immutable writes on settings objects, the top-level patch a save sends, and the text ↔ value conversions
 * the number and list fields use.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** `getPath({ a: { b: 1 } }, 'a.b')` → 1; undefined when any step is missing. */
export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (!isObj(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** A copy of `obj` with `path` set to `value`; objects along the way are copied (or created when missing). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const [head, ...rest] = path.split('.');
  const base: Obj = isObj(obj) ? { ...(obj as Obj) } : {};
  base[head!] = rest.length ? setPath(base[head!], rest.join('.'), value) : value;
  return base as T;
}

/** JSON equality (settings are plain JSON). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/**
 * The top-level keys of `draft` that differ from `original`, with their whole (draft) values: what a save sends to
 * an endpoint that merges top-level keys (PUT /settings), so settings changed meanwhile elsewhere are left alone.
 */
export function topLevelPatch<T extends object>(original: T, draft: T): Partial<T> {
  const out: Partial<T> = {};
  const keys = new Set([...Object.keys(original), ...Object.keys(draft)]) as Set<keyof T & string>;
  for (const k of keys) {
    if (!sameValue((original as Obj)[k], (draft as Obj)[k])) out[k] = draft[k];
  }
  return out;
}

/** True when the draft has unsaved changes. */
export function isDirty<T extends object>(original: T | null | undefined, draft: T | null | undefined): boolean {
  if (!original || !draft) return false;
  return Object.keys(topLevelPatch(original, draft)).length > 0;
}

export interface NumberRules {
  min?: number;
  max?: number;
  /** Whole numbers only (the default). */
  integer?: boolean;
  /** Empty text means null (e.g. "unlimited"); otherwise empty is not a value. */
  nullable?: boolean;
}

/**
 * Parse what was typed in a number field: `undefined` when it isn't a usable value yet (keep editing), `null` for an
 * empty nullable field, else the number clamped to min/max (rounded unless `integer: false`).
 */
export function parseNumberInput(text: string, rules: NumberRules = {}): number | null | undefined {
  const s = text.trim().replace(',', '.');
  if (!s) return rules.nullable ? null : undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  let v = rules.integer === false ? n : Math.round(n);
  if (rules.min != null) v = Math.max(rules.min, v);
  if (rules.max != null) v = Math.min(rules.max, v);
  return v;
}

/** "en, fr ,, de" → ['en', 'fr', 'de'] (comma or new-line separated, trimmed, no duplicates). */
export function parseListInput(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\n]/)) {
    const s = part.trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

export function formatList(list: readonly string[] | null | undefined): string {
  return (list ?? []).join(', ');
}

/** Toggle one id in a "null = all" selection (library access): back to null when every id is selected again. */
export function toggleInSelection(selection: string[] | null, id: string, all: readonly string[]): string[] | null {
  const cur = selection ?? [...all];
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  return all.length > 0 && all.every((x) => next.includes(x)) ? null : next;
}

/** Move the element at `index` by `dir` (-1 up, 1 down); the same array when it can't move. */
export function moveItem<T>(list: readonly T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[index], next[j]] = [next[j]!, next[index]!];
  return next;
}

/** Seconds → "3d 4h 12m" / "4h 0m" / "12m". */
export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`].filter(Boolean).join(' ');
}

/** kbps → "8.0 Mbps" / "640 kbps" / "—". */
export function formatBitrate(kbps: number | null | undefined): string {
  if (!kbps) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(kbps >= 10000 ? 0 : 1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

/** The unit and count to describe `diffMs` (signed) with Intl.RelativeTimeFormat; null under a minute. */
export function relativeParts(diffMs: number): { value: number; unit: 'year' | 'month' | 'week' | 'day' | 'hour' | 'minute' } | null {
  const abs = Math.abs(diffMs);
  const units: [number, 'year' | 'month' | 'week' | 'day' | 'hour' | 'minute'][] = [
    [86400000 * 365, 'year'],
    [86400000 * 30, 'month'],
    [86400000 * 7, 'week'],
    [86400000, 'day'],
    [3600000, 'hour'],
    [60000, 'minute'],
  ];
  for (const [ms, unit] of units) if (abs >= ms) return { value: Math.trunc(diffMs / ms), unit };
  return null;
}

/** A scheduled task's interval as days / hours / minutes (null = run by hand only). */
export function taskInterval(min: number | null): { unit: 'manual' } | { unit: 'days' | 'hours' | 'minutes'; count: number } {
  if (!min) return { unit: 'manual' };
  if (min % 1440 === 0) return { unit: 'days', count: min / 1440 };
  if (min % 60 === 0) return { unit: 'hours', count: min / 60 };
  return { unit: 'minutes', count: min };
}

/** Invite status from its expiry and uses. */
export function inviteState(i: { expiresAt: string | null; maxUses: number | null; uses: number }, now = Date.now()): 'expired' | 'usedUp' | 'active' {
  if (i.expiresAt && Date.parse(i.expiresAt) < now) return 'expired';
  if (i.maxUses != null && i.uses >= i.maxUses) return 'usedUp';
  return 'active';
}

/** Filter a list by a free-text query over some fields (case-insensitive, every word must match). */
export function matchesQuery(fields: (string | null | undefined)[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fields.filter(Boolean).join(' ').toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** The parent of a server path ('' = the top level: drives on Windows, / elsewhere). */
export function parentPath(path: string): string {
  const p = path.replace(/[\\/]+$/, '');
  if (!p || p === '/') return '';
  if (/^[A-Za-z]:$/.test(p)) return '';
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  if (i < 0) return '';
  if (i === 0) return '/';
  const up = p.slice(0, i);
  return /^[A-Za-z]:$/.test(up) ? `${up}\\` : up;
}

/** Drop unset values (undefined, null, false, NaN, empty lists): DJ rules are stored as only the limits that apply. */
export function compactObject<T extends object>(r: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) {
    if (v === undefined || v === null || v === false || (typeof v === 'number' && !Number.isFinite(v)) || (Array.isArray(v) && !v.length)) continue;
    out[k] = v;
  }
  return out as T;
}
