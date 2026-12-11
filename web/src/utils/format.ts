import { formatLocale, onLocaleChange, t as tr } from '../i18n';

export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '';
  if (ms < 60000) return '<1m';
  const totalMin = Math.round(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

export function formatClock(ms: number): string {
  if (!isFinite(ms) || ms < 0) ms = 0;
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

export function parseClock(text: string): number | null {
  const parts = text.trim().split(':').map((p) => Number(p));
  if (!parts.length || parts.some((p) => !isFinite(p) || p < 0)) return null;
  let s = 0;
  for (const p of parts) s = s * 60 + p;
  return Math.round(s * 1000);
}

let timeFormat: Intl.DateTimeFormat | null = null;
const timeCache = new Map<string, string>();
onLocaleChange(() => {
  timeFormat = null;
  timeCache.clear();
});
/**
 * "9:30 PM" in the viewer's locale. One shared formatter plus a small cache: the TV guide formats thousands of
 * programme times per render, and toLocaleTimeString() builds a new formatter on every call.
 */
export function formatTime(iso: string | Date): string {
  const key = typeof iso === 'string' ? iso : null;
  if (key !== null) {
    const hit = timeCache.get(key);
    if (hit !== undefined) return hit;
  }
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return 'Invalid Date';
  const s = (timeFormat ??= new Intl.DateTimeFormat(formatLocale(), { hour: 'numeric', minute: '2-digit' })).format(d);
  if (key !== null) {
    if (timeCache.size > 20000) timeCache.clear();
    timeCache.set(key, s);
  }
  return s;
}

export function formatDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleString(formatLocale(), opts);
}

export function formatDateTime(iso: string | null | undefined): string {
  return formatDate(iso, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Month names in the interface language, January first. */
export function monthNames(month: 'long' | 'short' | 'narrow' = 'long'): string[] {
  const f = new Intl.DateTimeFormat(formatLocale(), { month, timeZone: 'UTC' });
  return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2024, i, 1))));
}

/** Weekday names in the interface language, Sunday first (the order of Date#getDay). */
export function weekdayNames(weekday: 'long' | 'short' | 'narrow' = 'long'): string[] {
  const f = new Intl.DateTimeFormat(formatLocale(), { weekday, timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2024, 0, 7 + i))));
}

/** "5 minutes ago" / "in 2 days" in the interface language. */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return tr('format.never');
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff);
  const units: [number, Intl.RelativeTimeFormatUnit][] = [
    [86400000 * 365, 'year'],
    [86400000 * 30, 'month'],
    [86400000 * 7, 'week'],
    [86400000, 'day'],
    [3600000, 'hour'],
    [60000, 'minute'],
  ];
  for (const [ms, unit] of units) {
    if (abs >= ms) return new Intl.RelativeTimeFormat(formatLocale(), { numeric: 'auto' }).format(Math.trunc(diff / ms), unit);
  }
  return diff > 0 ? tr('format.soon') : tr('format.justNow');
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null || !isFinite(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function formatBitrate(kbps: number | null | undefined): string {
  if (!kbps) return '—';
  if (kbps >= 1000) return `${(kbps / 1000).toFixed(kbps >= 10000 ? 0 : 1)} Mbps`;
  return `${Math.round(kbps)} kbps`;
}

export function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return [d && `${d}d`, (d || h) && `${h}h`, `${m}m`].filter(Boolean).join(' ');
}

export function languageName(code: string | null | undefined): string {
  if (!code) return tr('admin.storage.unknown');
  try {
    const dn = new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' });
    return dn.of(code) ?? code;
  } catch {
    return code;
  }
}

export function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

export function hashColor(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return `hsl(${Math.abs(h) % 360} 55% 45%)`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => [...p][0]!.toUpperCase()) // whole characters: an emoji is two UTF-16 halves
    .join('');
}

/** Device names are stored without words ("Chrome · Windows"); the one generic word, "Browser", is shown translated. */
export function deviceNameLabel(name: string): string {
  return name === 'Browser' || name.startsWith('Browser · ') ? tr('web.device.browser') + name.slice(7) : name;
}

/** A device platform for the viewer: product names as they are, the generic ones ("web", "other") translated. */
export function platformLabel(platform: string): string {
  switch (platform) {
    case 'web': return tr('admin.stats.web');
    case 'ios': return 'iOS';
    case 'android': return 'Android';
    case 'androidtv': return tr('admin.stats.androidTv');
    case 'tvos': return 'Apple TV';
    case 'roku': return 'Roku';
    case 'other': return tr('web.search.other');
    default: return platform;
  }
}
