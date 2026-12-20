import type { Item, ItemType, Program } from '@/api/types';
import { getLocale, t as tr } from '@/i18n';

/** Weekday names in the interface language, Sunday first (the order of Date#getDay). */
export function weekdayNames(weekday: 'long' | 'short' = 'long'): string[] {
  const f = new Intl.DateTimeFormat(getLocale(), { weekday, timeZone: 'UTC' });
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2024, 0, 7 + i))));
}

/** Device names are stored without words ("Chrome · Windows"); the one generic word, "Browser", is shown translated. */
export function deviceNameLabel(name: string): string {
  return name === 'Browser' || name.startsWith('Browser · ') ? tr('web.device.browser') + name.slice(7) : name;
}

export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '';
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
  return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/** The device's own 12/24-hour habit (its region: en-US 12-hour, en-GB 24-hour); undefined when Intl can't tell. */
function deviceHour12(): boolean | undefined {
  try {
    const hc = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
    return hc ? hc === 'h12' || hc === 'h11' : undefined;
  } catch {
    return undefined;
  }
}

const timeFormats = new Map<string, Intl.DateTimeFormat | null>();

/** A clock time ("18:30", "6:30 PM") in the interface language, with the device's 12/24-hour habit. */
export function formatTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const locale = getLocale();
  let f = timeFormats.get(locale);
  if (f === undefined) {
    try {
      const hour12 = deviceHour12();
      f = new Intl.DateTimeFormat(locale, { hour: hour12 ? 'numeric' : '2-digit', minute: '2-digit', ...(hour12 === undefined ? {} : { hour12 }) });
    } catch {
      f = null;
    }
    timeFormats.set(locale, f);
  }
  if (f && !isNaN(d.getTime())) return f.format(d);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const numberFormats = new Map<string, Intl.NumberFormat | null>();

function numberFormat(kind: 'rating' | 'percent'): Intl.NumberFormat | null {
  const locale = getLocale();
  const key = `${locale}:${kind}`;
  let f = numberFormats.get(key);
  if (f === undefined) {
    try {
      f = new Intl.NumberFormat(locale, kind === 'rating' ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : { style: 'percent', maximumFractionDigits: 0 });
    } catch {
      f = null;
    }
    numberFormats.set(key, f);
  }
  return f;
}

/** A rating with one decimal in the interface language ("7.5", "7,5"). */
export function formatRating(n: number): string {
  return numberFormat('rating')?.format(n) ?? n.toFixed(1);
}

/** A fraction (0–1) as a whole percentage in the interface language ("45%", "45 %"). */
export function formatPercent(fraction: number): string {
  return numberFormat('percent')?.format(fraction) ?? `${Math.round(fraction * 100)}%`;
}

export function formatDay(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const today = new Date();
  const diff = Math.round((new Date(d.toDateString()).getTime() - new Date(today.toDateString()).getTime()) / 86400000);
  if (diff === 0) return tr('web.calendar.today');
  if (diff === 1) return tr('web.cards.tomorrow');
  if (diff === -1) return tr('web.cards.yesterday');
  return d.toLocaleDateString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
}

/** "12 Mar 2026" (year omitted for this year); for release dates of podcast episodes etc. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(getLocale(), { day: 'numeric', month: 'short', year: sameYear ? undefined : 'numeric' });
}

export function formatBytes(n: number | null | undefined): string {
  if (!n) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function progressFraction(item: Pick<Item, 'durationMs' | 'userData'>): number {
  const d = item.durationMs ?? 0;
  if (!d || !item.userData?.positionMs) return 0;
  return Math.max(0, Math.min(1, item.userData.positionMs / d));
}

export function programProgress(p: Program | null | undefined, now = Date.now()): number {
  if (!p) return 0;
  const s = new Date(p.start).getTime();
  const e = new Date(p.end).getTime();
  if (e <= s) return 0;
  return Math.max(0, Math.min(1, (now - s) / (e - s)));
}

export function isAiring(p: Program, now = Date.now()) {
  return new Date(p.start).getTime() <= now && new Date(p.end).getTime() > now;
}

/** An episode's code in the interface language ("S1 E3", "T1 E3"); null for anything else. */
export function episodeLabel(item: Item): string | null {
  if (item.type === 'episode' && item.index != null) {
    return tr('item.episodeCode', { s: item.parentIndex ?? '?', e: item.index });
  }
  return null;
}

export function itemSubtitle(item: Item): string {
  switch (item.type) {
    case 'episode':
      return [item.grandparentTitle, episodeLabel(item)].filter(Boolean).join(' · ');
    case 'season':
      return item.parentTitle ?? '';
    case 'album':
      return [item.parentTitle, item.year].filter(Boolean).join(' · ');
    case 'track':
      return [item.grandparentTitle ?? item.parentTitle].filter(Boolean).join(' · ');
    case 'audiobook':
      return [item.parentTitle, item.year].filter(Boolean).join(' · ');
    case 'bookpart':
      return [item.parentTitle, item.index != null ? tr('app.musicDetail.part', { index: item.index }) : null].filter(Boolean).join(' · ');
    case 'podcast':
      return item.childCount ? tr('web.items.episodes', { count: item.childCount }) : '';
    case 'podcastepisode':
      return [item.parentTitle, formatDate(item.releaseDate)].filter(Boolean).join(' · ');
    case 'show':
      return [item.year, item.childCount ? tr('common.seasons', { count: item.childCount }) : null].filter(Boolean).join(' · ');
    default:
      // Music videos: "Artist · 2009".
      if (item.musicVideo) return [item.musicVideo.artist, item.year].filter(Boolean).join(' · ');
      return item.year ? String(item.year) : '';
  }
}

/** An item type as a word for the viewer ("Song", "Episode"…). */
export function itemTypeLabel(type: ItemType): string {
  switch (type) {
    case 'movie': return tr('roulette.movie');
    case 'show': return tr('web.smartListModal.tvShow');
    case 'season': return tr('item.season');
    case 'episode': return tr('web.smartListModal.episode');
    case 'video': return tr('item.video');
    case 'artist': return tr('item.artist');
    case 'album': return tr('web.smartListModal.album');
    case 'track': return tr('web.smartListModal.song');
    case 'photo': return tr('web.smartListModal.photo');
    case 'collection': return tr('admin.branding.collection');
    case 'playlist': return tr('admin.branding.playlist');
    case 'audiobook': return tr('item.audiobook');
    case 'bookpart': return tr('app.musicDetail.part2');
    case 'podcast': return tr('item.podcast');
    case 'podcastepisode': return tr('web.smartListModal.podcastEpisode');
    default: return type;
  }
}

export function languageName(code: string | null | undefined): string {
  if (!code) return tr('admin.storage.unknown');
  const map: Record<string, () => string> = {
    en: () => tr('app.language.en'), eng: () => tr('app.language.en'), fr: () => tr('app.language.fr'), fre: () => tr('app.language.fr'), fra: () => tr('app.language.fr'), de: () => tr('app.language.de'), ger: () => tr('app.language.de'), deu: () => tr('app.language.de'),
    es: () => tr('app.language.es'), spa: () => tr('app.language.es'), it: () => tr('app.language.it'), ita: () => tr('app.language.it'), ja: () => tr('app.language.ja'), jpn: () => tr('app.language.ja'), ko: () => tr('app.language.ko'), kor: () => tr('app.language.ko'),
    zh: () => tr('app.language.zh'), chi: () => tr('app.language.zh'), zho: () => tr('app.language.zh'), pt: () => tr('app.language.pt'), por: () => tr('app.language.pt'), ru: () => tr('app.language.ru'), rus: () => tr('app.language.ru'),
    nl: () => tr('app.language.nl'), dut: () => tr('app.language.nl'), nld: () => tr('app.language.nl'), sv: () => tr('app.language.sv'), swe: () => tr('app.language.sv'), da: () => tr('app.language.da'), dan: () => tr('app.language.da'), no: () => tr('app.language.no'), nor: () => tr('app.language.no'),
    ro: () => tr('app.language.ro'), rum: () => tr('app.language.ro'), ron: () => tr('app.language.ro'),
    fi: () => tr('app.language.fi'), fin: () => tr('app.language.fi'), pl: () => tr('app.language.pl'), pol: () => tr('app.language.pl'), ar: () => tr('app.language.ar'), ara: () => tr('app.language.ar'), hi: () => tr('app.language.hi'), hin: () => tr('app.language.hi'), tr: () => tr('app.language.tr'), tur: () => tr('app.language.tr'),
  };
  return map[code.toLowerCase()]?.() ?? code.toUpperCase();
}
