// Playlist transfer: reading export files (Spotify account data, Exportify, TuneMyMusic, Soundiiz, Google Takeout,
// generic CSV, M3U, XSPF, JSPF) into the common source-playlist shape. The format is found from the content, not the
// file name.
import type { SourcePlaylistData, SourceTrack } from '@mediamax/shared';
import { badRequest } from '../../util/errors.js';
import { normKey } from './normalise.js';

export type PlaylistFileFormat = 'spotify-json' | 'spotify-library' | 'exportify' | 'tunemymusic' | 'soundiiz' | 'takeout' | 'csv' | 'm3u' | 'xspf' | 'jspf';

export interface ParsedPlaylistFile {
  format: PlaylistFileFormat;
  playlists: SourcePlaylistData[];
  /** Google Takeout only: playlist id → YouTube video ids, in order (resolved to tracks later). */
  videoIds?: Map<string, string[]>;
}

const MAX_TRACKS = 10_000;
const unreadable = (why: string) => badRequest(`Couldn't read this file: ${why}`);

/** The file name without its folder and last extension: the playlist name for formats that carry none. */
function baseName(fileName: string): string {
  const leaf = fileName.split(/[\\/]/).pop() ?? fileName;
  const name = leaf.replace(/\.[^.]*$/, '').trim();
  return name || 'Imported playlist';
}

function playlist(id: string, name: string, tracks: SourceTrack[]): SourcePlaylistData {
  const p: SourcePlaylistData = { id, name, tracks };
  if (tracks.length > MAX_TRACKS) { p.tracks = tracks.slice(0, MAX_TRACKS); p.truncated = true; }
  return p;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** A track from its parts; optional fields only when present. */
function mkTrack(key: string | null, title: string, artists: string[], extra: Partial<SourceTrack> = {}): SourceTrack {
  const t: SourceTrack = { key: key || normKey(artists[0] ?? '', title), title, artists };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') (t as unknown as Record<string, unknown>)[k] = v;
  return t;
}

// ---------- CSV (RFC 4180) ----------

/** Rows of fields; quotes, doubled quotes, newlines inside quotes, CRLF/LF/CR. Blank rows are dropped. */
function readCsv(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let wasQuoted = false;
  const endField = () => { row.push(field); field = ''; wasQuoted = false; };
  const endRow = () => {
    endField();
    if (row.length > 1 || row[0].trim() !== '' || wasQuoted) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === '') { quoted = true; wasQuoted = true; }
    else if (c === delim) endField();
    else if (c === '\n') endRow();
    else if (c === '\r') { if (text[i + 1] === '\n') i++; endRow(); }
    else field += c;
  }
  if (field !== '' || row.length) endRow();
  return rows;
}

function guessDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\n|\r/, 1)[0] ?? '';
  let inQ = false, commas = 0, semis = 0;
  for (const c of firstLine) {
    if (c === '"') inQ = !inQ;
    else if (!inQ && c === ',') commas++;
    else if (!inQ && c === ';') semis++;
  }
  return semis > commas ? ';' : ',';
}

function parseCsv(fileName: string, text: string): ParsedPlaylistFile | null {
  const rows = readCsv(text, guessDelimiter(text));
  if (!rows.length) return null;
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names: string[]) => { for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; } return -1; };
  const find = (re: RegExp) => header.findIndex((h) => re.test(h));
  const body = rows.slice(1);
  const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
  const name = baseName(fileName);

  if (header[0] === 'video id') {
    const ids = body.map((r) => cell(r, 0)).filter(Boolean).slice(0, MAX_TRACKS);
    const p: SourcePlaylistData = { id: name, name, tracks: [] };
    if (body.length > MAX_TRACKS) p.truncated = true;
    return { format: 'takeout', playlists: [p], videoIds: new Map([[name, ids]]) };
  }

  const cUri = col('track uri'), cName = col('track name');
  const cAlbum = find(/^album( name)?$/), cDur = find(/duration/), cIsrc = col('isrc');
  const cPl = col('playlist name');

  let format: PlaylistFileFormat | null = null;
  let cTitle = -1, cArtist = -1;
  if (cUri >= 0 && cName >= 0 && col('artist name(s)') >= 0) { format = 'exportify'; cTitle = cName; cArtist = col('artist name(s)'); }
  else if (cName >= 0 && col('artist name') >= 0 && cPl >= 0) { format = 'tunemymusic'; cTitle = cName; cArtist = col('artist name'); }
  else if (col('title') >= 0 && col('artist') >= 0 && cIsrc >= 0) { format = 'soundiiz'; cTitle = col('title'); cArtist = col('artist'); }
  else {
    cArtist = find(/artist/);
    cTitle = header.findIndex((h, i) => i !== cArtist && /title|track|song/.test(h));
    if (cArtist >= 0 && cTitle >= 0) format = 'csv';
  }
  if (!format) return null;

  const byName = new Map<string, SourceTrack[]>();
  for (const r of body) {
    const title = cell(r, cTitle);
    if (!title) continue;
    const a = cell(r, cArtist);
    const artists = format === 'exportify' ? a.split(',').map((s) => s.trim()).filter(Boolean) : a ? [a] : [];
    const dur = cell(r, cDur);
    const t = mkTrack(format === 'exportify' ? cell(r, cUri) : null, title, artists, {
      album: cell(r, cAlbum),
      durationMs: dur ? num(dur) : null,
      isrc: cell(r, cIsrc),
    });
    const pl = format === 'tunemymusic' ? cell(r, cPl) || name : name;
    let list = byName.get(pl);
    if (!list) byName.set(pl, list = []);
    list.push(t);
  }
  if (!byName.size) byName.set(name, []);
  return { format, playlists: [...byName].map(([n, t]) => playlist(n, n, t)) };
}

// ---------- JSON ----------

function parseJson(fileName: string, text: string): ParsedPlaylistFile {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw unreadable('it is not valid JSON'); }
  const o = obj(data);
  if (!o) throw unreadable('this JSON file is not a playlist export');

  if (Array.isArray(o.playlists)) {
    const out: SourcePlaylistData[] = [];
    for (const pl of o.playlists) {
      const p = obj(pl);
      if (!p || !Array.isArray(p.items)) continue;
      const name = str(p.name) || 'Untitled playlist';
      const tracks: SourceTrack[] = [];
      for (const it of p.items) {
        const t = obj(obj(it)?.track);
        const title = str(t?.trackName);
        if (!t || !title) continue;
        const artist = str(t.artistName);
        tracks.push(mkTrack(str(t.trackUri), title, artist ? [artist] : [], { album: str(t.albumName) }));
      }
      out.push(playlist(name, name, tracks));
    }
    return { format: 'spotify-json', playlists: out };
  }

  if (Array.isArray(o.tracks)) {
    const tracks: SourceTrack[] = [];
    for (const it of o.tracks) {
      const t = obj(it);
      const title = str(t?.track);
      if (!t || !title) continue;
      const artist = str(t.artist);
      tracks.push(mkTrack(str(t.uri), title, artist ? [artist] : [], { album: str(t.album) }));
    }
    return { format: 'spotify-library', playlists: [playlist('liked', 'Liked Songs', tracks)] };
  }

  const jp = obj(o.playlist);
  if (jp && (Array.isArray(jp.track) || jp.track === undefined) && ('track' in jp || 'title' in jp)) {
    const name = str(jp.title) || baseName(fileName);
    const tracks: SourceTrack[] = [];
    for (const it of Array.isArray(jp.track) ? jp.track : []) {
      const t = obj(it);
      const title = str(t?.title);
      if (!t || !title) continue;
      const creator = str(t.creator);
      const ids = Array.isArray(t.identifier) ? t.identifier : [t.identifier];
      let mbid: string | null = null;
      for (const id of ids) {
        const m = /musicbrainz\.org\/recording\/([0-9a-f-]{36})/i.exec(str(id));
        if (m) { mbid = m[1].toLowerCase(); break; }
      }
      const tr = mkTrack(null, title, creator ? [creator] : [], { album: str(t.album), durationMs: num(t.duration) });
      tr.mbid = mbid;
      tracks.push(tr);
    }
    return { format: 'jspf', playlists: [playlist(name, name, tracks)] };
  }
  throw unreadable('this JSON file is not a playlist export');
}

// ---------- XSPF (no entity expansion, no external references) ----------

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function xmlText(s: string): string {
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(s);
  if (cdata) return cdata[1].trim();
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return XML_ENTITIES[e.toLowerCase()] ?? m; // custom entities stay as written, never expanded
  }).trim();
}
function xmlChild(block: string, tag: string): string {
  const m = new RegExp(`<(?:[\\w.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>`, 'i').exec(block);
  return m ? xmlText(m[1]) : '';
}

function parseXspf(fileName: string, text: string): ParsedPlaylistFile {
  const xml = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, '');
  const listAt = xml.search(/<(?:[\w.-]+:)?trackList\b/i);
  const head = listAt >= 0 ? xml.slice(0, listAt) : xml;
  const name = xmlChild(head.replace(/^[\s\S]*?<(?:[\w.-]+:)?playlist\b/i, ''), 'title') || baseName(fileName);
  const tracks: SourceTrack[] = [];
  for (const m of xml.matchAll(/<(?:[\w.-]+:)?track(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?track\s*>/gi)) {
    const b = m[1];
    const title = xmlChild(b, 'title');
    if (!title) continue;
    const creator = xmlChild(b, 'creator');
    const location = xmlChild(b, 'location');
    tracks.push(mkTrack(location || null, title, creator ? [creator] : [], { album: xmlChild(b, 'album'), durationMs: num(xmlChild(b, 'duration')), filePath: location }));
    // Keyed by the path when that is all there is, otherwise by artist + title.
    if (creator || !location) tracks[tracks.length - 1].key = normKey(creator, title);
  }
  return { format: 'xspf', playlists: [playlist(name, name, tracks)] };
}

// ---------- M3U ----------

const looksLikePath = (l: string) => /[\\/]/.test(l) || /\.(mp3|flac|m4a|aac|ogg|opus|wav|wma|aiff?|alac|mp4)$/i.test(l) || /^[a-z]+:\/\//i.test(l);

function parseM3u(fileName: string, text: string): ParsedPlaylistFile {
  const tracks: SourceTrack[] = [];
  let info: { secs: number; text: string } | null = null;
  for (const raw of text.split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const m = /^#EXTINF:\s*(-?\d+(?:\.\d+)?)\s*(?:[^,]*),(.*)$/i.exec(line);
      if (m) info = { secs: Number(m[1]), text: m[2].trim() };
      continue;
    }
    let title = '', artists: string[] = [];
    if (info?.text) {
      const dash = info.text.indexOf(' - ');
      if (dash > 0) { artists = [info.text.slice(0, dash).trim()]; title = info.text.slice(dash + 3).trim(); } else title = info.text;
    }
    if (!title) title = line.split(/[\\/]/).pop()!.replace(/\.[^.]*$/, '');
    const t = mkTrack(line, title, artists, { filePath: line });
    t.durationMs = info && info.secs > 0 ? Math.round(info.secs * 1000) : null;
    tracks.push(t);
    info = null;
  }
  const name = baseName(fileName);
  return { format: 'm3u', playlists: [playlist(name, name, tracks)] };
}

// ---------- entry point ----------

export function parsePlaylistFile(fileName: string, bytes: Buffer): ParsedPlaylistFile {
  if (!bytes.length) throw unreadable('the file is empty');
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = bytes.subarray(2).toString('utf16le');
  else {
    if (bytes.includes(0)) throw unreadable('it is not a text playlist file');
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw unreadable('it is not a text playlist file'); }
  }
  text = text.replace(/^﻿/, '');
  const trimmed = text.trim();
  if (!trimmed) throw unreadable('the file is empty');

  let r: ParsedPlaylistFile | null = null;
  if (trimmed[0] === '{' || trimmed[0] === '[') r = parseJson(fileName, trimmed);
  else if (trimmed[0] === '<') {
    if (!/<(?:[\w.-]+:)?playlist\b/i.test(trimmed) || !/xspf/i.test(trimmed)) throw unreadable('this XML file is not an XSPF playlist');
    r = parseXspf(fileName, trimmed);
  } else if (/^#EXTM3U/i.test(trimmed)) r = parseM3u(fileName, trimmed);
  else {
    r = parseCsv(fileName, text);
    if (!r) {
      const lines = trimmed.split(/\r\n|\n|\r/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      if (lines.length && lines.every(looksLikePath)) r = parseM3u(fileName, trimmed);
    }
  }
  if (!r) throw unreadable("it isn't a playlist export we recognise");
  return r;
}
