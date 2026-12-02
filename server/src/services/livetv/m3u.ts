/** Extended M3U playlist parser (tvg-*, group-title, catchup attributes). */
export interface M3uEntry {
  name: string;
  url: string;
  tvgId: string | null;
  tvgName: string | null;
  logo: string | null;
  group: string | null;
  chno: number | null;
  catchup: string | null;
  catchupSource: string | null;
  catchupDays: number;
  userAgent: string | null;
  /** radio="true" (Kodi/TVHeadend playlists): an audio-only station. */
  radio?: boolean;
}

export interface M3uPlaylist {
  epgUrl: string | null;
  entries: M3uEntry[];
}

const ATTR = /([\w-]+)="([^"]*)"/g;

/** Index of the comma that starts the channel name: the first one outside a quoted attribute value (names may contain commas). */
function nameComma(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ',' && !quoted) return i;
  }
  return line.lastIndexOf(','); // unbalanced quotes: best effort
}

export function parseM3u(text: string): M3uPlaylist {
  const lines = text.split(/\r?\n/);
  let epgUrl: string | null = null;
  const entries: M3uEntry[] = [];
  let cur: Partial<M3uEntry> | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#EXTM3U')) {
      const m = line.match(/(?:url-tvg|x-tvg-url)="([^"]+)"/);
      if (m) epgUrl = m[1].split(',')[0].trim();
      continue;
    }
    if (line.startsWith('#EXTINF')) {
      const attrs: Record<string, string> = {};
      for (const m of line.matchAll(ATTR)) attrs[m[1].toLowerCase()] = m[2];
      const comma = nameComma(line);
      const name = comma >= 0 ? line.slice(comma + 1).trim() : attrs['tvg-name'] ?? 'Channel';
      cur = {
        name: name || attrs['tvg-name'] || 'Channel',
        tvgId: attrs['tvg-id'] || null,
        tvgName: attrs['tvg-name'] || null,
        logo: attrs['tvg-logo'] || null,
        group: attrs['group-title'] || null,
        chno: attrs['tvg-chno'] ? Number(attrs['tvg-chno']) || null : null,
        catchup: attrs['catchup'] || attrs['catchup-type'] || null,
        catchupSource: attrs['catchup-source'] || null,
        catchupDays: Number(attrs['catchup-days'] || attrs['timeshift'] || 0) || 0,
        userAgent: attrs['user-agent'] || null,
        radio: /^(true|1|yes)$/i.test(attrs['radio'] ?? ''),
      };
      continue;
    }
    if (line.startsWith('#EXTGRP:') && cur) {
      cur.group = line.slice(8).trim();
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:') && cur) {
      const m = line.match(/http-user-agent=(.+)$/i);
      if (m) cur.userAgent = m[1].trim();
      continue;
    }
    if (line.startsWith('#')) continue;
    if (cur) {
      entries.push({ ...(cur as M3uEntry), url: line });
      cur = null;
    }
  }
  return { epgUrl, entries };
}

/** Build a catch-up URL from M3U catchup attributes (supports common placeholder styles). */
export function m3uCatchupUrl(e: { url: string; catchup: string | null; catchupSource: string | null }, start: Date, durationMin: number): string | null {
  const startSec = Math.floor(start.getTime() / 1000);
  const endSec = startSec + durationMin * 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  // Kodi-style formatted times: {utc:YmdHMS}, ${start:Y-m-d H:M:S}, {utcend:…}, {lutc:…} (UTC).
  const fmt = (d: Date, f: string) => f.replace(/[YmdHMS]/g, (c) => ({ Y: String(d.getUTCFullYear()), m: pad(d.getUTCMonth() + 1), d: pad(d.getUTCDate()), H: pad(d.getUTCHours()), M: pad(d.getUTCMinutes()), S: pad(d.getUTCSeconds()) })[c]!);
  const at = (k: string) => (/^(utcend|end)$/.test(k) ? new Date(endSec * 1000) : /^(lutc|now|timestamp)$/.test(k) ? new Date() : start);
  const fill = (tpl: string) =>
    tpl
      .replace(/\$?\{(utc|utcend|start|end|lutc|now|timestamp):([^}]+)\}/g, (_m, k: string, f: string) => fmt(at(k), f))
      .replace(/\$?\{utc\}|\$\{start\}/g, String(startSec))
      .replace(/\$?\{utcend\}|\$\{end\}/g, String(endSec))
      .replace(/\$?\{lutc\}|\$?\{now\}|\$\{timestamp\}/g, String(Math.floor(Date.now() / 1000)))
      .replace(/\$?\{duration\}/g, String(durationMin * 60))
      .replace(/\$?\{offset\}/g, String(Math.floor(Date.now() / 1000) - startSec))
      .replace(/\{Y\}/g, String(start.getUTCFullYear())).replace(/\{m\}/g, pad(start.getUTCMonth() + 1)).replace(/\{d\}/g, pad(start.getUTCDate()))
      .replace(/\{H\}/g, pad(start.getUTCHours())).replace(/\{M\}/g, pad(start.getUTCMinutes())).replace(/\{S\}/g, pad(start.getUTCSeconds()));
  const type = (e.catchup ?? '').toLowerCase();
  if (e.catchupSource) {
    const src = fill(e.catchupSource);
    return type === 'append' ? e.url + src : /^https?:/.test(src) ? src : e.url + src;
  }
  if (type === 'shift' || type === 'timeshift') return `${e.url}${e.url.includes('?') ? '&' : '?'}utc=${startSec}&lutc=${Math.floor(Date.now() / 1000)}`;
  if (type === 'flussonic' || type === 'fs') {
    // /index.m3u8 → /index-<start>-<duration>.m3u8; an MPEG-TS stream (/mpegts) → /timeshift_abs-<start>.ts. A URL of
    // neither shape has no catch-up form: null, rather than the live URL (which played live TV instead).
    const u = /\/mpegts(\?|$)/.test(e.url) ? e.url.replace(/\/mpegts(\?|$)/, `/timeshift_abs-${startSec}.ts$1`) : e.url.replace(/\/(index|video|mono)(\.m3u8|\.ts)/, `/$1-${startSec}-${durationMin * 60}$2`);
    return u === e.url ? null : u;
  }
  return null;
}
