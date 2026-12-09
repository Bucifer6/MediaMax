// Playlist transfer: reading export files (Spotify account data, Exportify, TuneMyMusic, Soundiiz, Google Takeout,
// generic CSV, M3U, XSPF, JSPF) into the common source-playlist shape. The format is found from the content, not the
// file name.
import type { SourcePlaylistData, SourceTrack } from '@mediamax/shared';
import { badRequest } from '../../util/errors.js';
import { normKey } from './normalise.js';
import { JsonSyntaxError, parseJsonPaced } from './json.js';
import { pacer } from './pace.js';

export type PlaylistFileFormat = 'spotify-json' | 'spotify-library' | 'exportify' | 'tunemymusic' | 'soundiiz' | 'takeout' | 'csv' | 'm3u' | 'xspf' | 'jspf';

export interface ParsedPlaylistFile {
  format: PlaylistFileFormat;
  playlists: SourcePlaylistData[];
  /** Google Takeout only: playlist id → YouTube video ids, in order (resolved to tracks later). */
  videoIds?: Map<string, string[]>;
  /** The file has more than MAX_FILE_PLAYLISTS playlists: only the first ones were read (the page says so). */
  playlistsCut?: number;
}

const MAX_TRACKS = 10_000;
/** Longest text kept from a file: titles, artists and albums; file paths and ids; playlist names (ids are names). */
const MAX_TEXT = 500;
const MAX_PATH = 2000;
const MAX_LIST_NAME = 200;
/** Columns read per CSV row (the rest are ignored): exports have a few dozen at most. */
const MAX_FIELDS = 200;
/** Playlists read from one file (TuneMyMusic CSV, Spotify JSON): the rest are left out, and the result says so. */
export const MAX_FILE_PLAYLISTS = 500;
const turn = () => new Promise<void>((r) => setImmediate(r));
/**
 * The first `n` characters, as a string of its own. Fields are cut out of the file's text, and V8 keeps a cut-out piece
 * pointing into the whole text: copying it (through a concatenation, which V8 flattens) lets the text be freed once the
 * file is read, so an open import holds its songs, not the 25 MB file.
 */
const clip = (s: string, n: number) => {
  const t = s.length > n ? s.slice(0, n) : s;
  return t.length > 12 ? ` ${t}`.slice(1) : t;
};
/** The source's liked list has the id `liked` (YourLibrary.json); a playlist that happens to be named so gets another. */
const fileListId = (id: string) => (id === 'liked' ? 'liked#1' : id);
const unreadable = (why: string) => badRequest(`Couldn't read this file: ${why}`);

/** The file name without its folder and last extension: the playlist name for formats that carry none. */
function baseName(fileName: string): string {
  const leaf = fileName.split(/[\\/]/).pop() ?? fileName;
  const name = clip(leaf.replace(/\.[^.]*$/, '').trim(), MAX_LIST_NAME).trim();
  return name || 'Imported playlist';
}

function playlist(id: string, name: string, tracks: SourceTrack[], liked = false): SourcePlaylistData {
  const p: SourcePlaylistData = { id: liked ? id : fileListId(clip(id, MAX_LIST_NAME + 10)), name: clip(name, MAX_LIST_NAME), tracks };
  if (tracks.length > MAX_TRACKS) { p.tracks = tracks.slice(0, MAX_TRACKS); p.truncated = true; }
  return p;
}

/** A JSON string (or number) as text, cut to MAX_PATH (fields are cut again to their own limit in mkTrack). */
const str = (v: unknown): string => (typeof v === 'string' ? clip(v, MAX_PATH * 2).trim().slice(0, MAX_PATH) : typeof v === 'number' ? String(v) : '');
/** A CSV duration cell in ms: header with "ms" says ms; `m:ss` / `h:mm:ss` are clock times; plain numbers under 36000 are seconds. */
function csvDurationMs(raw: string, header: string): number | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.includes(':')) {
    const parts = v.split(':').map(Number);
    if (parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
    const secs = parts.reduce((a, n) => a * 60 + n, 0);
    return secs > 0 ? Math.round(secs * 1000) : null;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (/(^|[^a-z])ms($|[^a-z])|millis/i.test(header) || n >= 36000) return Math.round(n);
  return Math.round(n * 1000);
}

/** Exportify's artist cell: `;`-separated when it has a `;`, otherwise `,`-separated with `\,` standing for a comma in a name. */
function splitExportifyArtists(cell: string): string[] {
  if (cell.includes(';')) return cell.split(';').map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (let i = 0; i < cell.length; i++) {
    if (cell[i] === '\\' && cell[i + 1] === ',') { cur += ','; i++; }
    else if (cell[i] === ',') { out.push(cur); cur = ''; }
    else cur += cell[i];
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** A track from its parts; optional fields only when present. Every text is cut to its limit (MAX_TEXT / MAX_PATH). */
function mkTrack(key: string | null, title: string, artists: string[], extra: Partial<SourceTrack> = {}): SourceTrack {
  const tt = clip(title, MAX_TEXT);
  const aa = artists.slice(0, 50).map((a) => clip(a, MAX_TEXT));
  const t: SourceTrack = { key: clip(key || normKey(aa[0] ?? '', tt), MAX_PATH), title: tt, artists: aa };
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null || v === '') continue;
    (t as unknown as Record<string, unknown>)[k] = typeof v !== 'string' ? v : clip(v, k === 'filePath' ? MAX_PATH : MAX_TEXT);
  }
  return t;
}

// ---------- CSV (RFC 4180) ----------

/**
 * Rows of fields; quotes, doubled quotes, newlines inside quotes, CRLF/LF/CR. Blank rows are dropped. A field keeps
 * at most MAX_PATH characters (the rest is skipped), a row at most MAX_FIELDS fields. Fields are cut out of the text with indexOf / one regex scan,
 * not built a character at a time (a 20 MB file would otherwise make millions of short-lived strings). Yields every
 * SLICE_MS of work (pace.ts: checked after every row, and every 64 fields or "" pairs within one). Each row goes to
 * `onRow` as it is read (nothing piles up);
 * `onRow` returning false stops the reading.
 */
async function readCsv(text: string, delim: string, onRow: (row: string[]) => boolean | void): Promise<void> {
  const n = text.length;
  const stop = delim === ';' ? /[;\r\n]/g : /[,\r\n]/g;
  const delimCode = delim.charCodeAt(0);
  let row: string[] = [];
  const p = pacer();
  let rowEnded = false;
  let k = 0;
  /** Index of the next delimiter or line break at or after `from` (n when none). */
  const nextStop = (from: number) => {
    stop.lastIndex = from;
    return stop.exec(text)?.index ?? n;
  };
  let go = true;
  const endRow = () => {
    if (row.length > 1 || row[0].trim() !== '') { if (onRow(row) === false) go = false; }
    rowEnded = true;
    row = [];
  };
  let i = 0;
  while (i < n && go) {
    if ((rowEnded || (++k & 63) === 0) && p.due()) await p.pause();
    rowEnded = false;
    const first = text.charCodeAt(i);
    if (!row.length && (first === 10 || first === 13)) { i++; continue; } // a blank line
    let field: string;
    let e: number;
    if (first === 34 /* " */) {
      // Quoted: up to the closing quote, "" standing for one quote; whatever follows it up to the delimiter is kept too.
      field = '';
      let j = i + 1;
      for (;;) {
        if ((++k & 63) === 0 && p.due()) await p.pause(); // a long run of "" pairs
        const q = text.indexOf('"', j);
        if (q < 0) { if (field.length < MAX_PATH) field += text.slice(j, j + MAX_PATH); j = n; break; }
        if (field.length < MAX_PATH) field += text.slice(j, Math.min(q, j + MAX_PATH));
        if (text.charCodeAt(q + 1) === 34) { if (field.length < MAX_PATH) field += '"'; j = q + 2; continue; }
        j = q + 1;
        break;
      }
      e = nextStop(j);
      if (e > j && field.length < MAX_PATH) field += text.slice(j, Math.min(e, j + MAX_PATH));
      field = clip(field, MAX_PATH);
    } else {
      e = nextStop(i);
      field = text.slice(i, Math.min(e, i + MAX_PATH));
    }
    if (row.length < MAX_FIELDS) row.push(field);
    if (e >= n) { i = n; break; }
    const c = text.charCodeAt(e);
    i = e + 1;
    if (c === delimCode) {
      if (i >= n && row.length < MAX_FIELDS) row.push(''); // "a,b," at the very end: a last, empty field
      continue;
    }
    if (c === 13 /* \r */ && text.charCodeAt(i) === 10) i++;
    endRow();
  }
  if (row.length && go) endRow();
}

function guessDelimiter(text: string): string {
  const head = text.slice(0, 64 * 1024);
  const nl = head.search(/[\r\n]/);
  const firstLine = nl < 0 ? head : head.slice(0, nl);
  let inQ = false, commas = 0, semis = 0;
  for (const c of firstLine) {
    if (c === '"') inQ = !inQ;
    else if (!inQ && c === ',') commas++;
    else if (!inQ && c === ';') semis++;
  }
  return semis > commas ? ';' : ',';
}

async function parseCsv(fileName: string, text: string): Promise<ParsedPlaylistFile | null> {
  const name = baseName(fileName);
  const cell = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : ''); // fields are already cut to MAX_PATH
  let header: string[] | null = null;
  let format: PlaylistFileFormat | null = null;
  let cTitle = -1, cArtist = -1, cUri = -1, cAlbum = -1, cDur = -1, cIsrc = -1, cPl = -1;
  // Google Takeout: video ids only.
  const ids: string[] = [];
  let idsCut = false;
  let playlistsCut = false;
  // Other formats: tracks by playlist name, each kept to MAX_TRACKS + 1 (the one over flags the playlist as cut).
  const byName = new Map<string, SourceTrack[]>();

  const onHeader = (r: string[]) => {
    const h = header = r.map((x) => x.trim().toLowerCase());
    const col = (...names: string[]) => { for (const x of names) { const i = h.indexOf(x); if (i >= 0) return i; } return -1; };
    const find = (re: RegExp) => h.findIndex((x) => re.test(x));
    if (h[0] === 'video id') { format = 'takeout'; return; }
    cUri = col('track uri');
    const cName = col('track name');
    cAlbum = find(/^album( name)?$/); cDur = find(/duration/); cIsrc = col('isrc'); cPl = col('playlist name');
    if (cUri >= 0 && cName >= 0 && col('artist name(s)') >= 0) { format = 'exportify'; cTitle = cName; cArtist = col('artist name(s)'); }
    else if (cName >= 0 && col('artist name') >= 0 && cPl >= 0) { format = 'tunemymusic'; cTitle = cName; cArtist = col('artist name'); }
    else if (col('title') >= 0 && col('artist') >= 0 && cIsrc >= 0) { format = 'soundiiz'; cTitle = col('title'); cArtist = col('artist'); }
    else {
      cArtist = find(/artist/);
      cTitle = h.findIndex((x, i) => i !== cArtist && /title|track|song/.test(x));
      if (cArtist >= 0 && cTitle >= 0) format = 'csv';
    }
  };

  const onBody = (r: string[]) => {
    if (format === 'takeout') {
      const id = cell(r, 0);
      if (!/^[\w-]{1,64}$/.test(id)) return;
      if (ids.length < MAX_TRACKS) ids.push(id);
      else idsCut = true;
      return;
    }
    const title = cell(r, cTitle);
    if (!title) return;
    const pl = format === 'tunemymusic' ? clip(cell(r, cPl), MAX_LIST_NAME).trim() || name : name;
    let list = byName.get(pl);
    if (!list) {
      if (byName.size >= MAX_FILE_PLAYLISTS) { playlistsCut = true; return; }
      byName.set(pl, list = []);
    }
    if (list.length > MAX_TRACKS) return;
    const a = cell(r, cArtist);
    const artists = format === 'exportify' ? splitExportifyArtists(a) : a ? [a] : [];
    list.push(mkTrack(format === 'exportify' ? cell(r, cUri) : null, title, artists, {
      album: cell(r, cAlbum),
      durationMs: csvDurationMs(cell(r, cDur), header![cDur] ?? ''),
      isrc: cell(r, cIsrc),
    }));
  };

  await readCsv(text, guessDelimiter(text), (r) => {
    if (!header) {
      onHeader(r);
      return format !== null; // not a playlist export: stop reading
    }
    onBody(r);
  });
  if (!format) return null;
  if (format === 'takeout') {
    const p: SourcePlaylistData = { id: fileListId(name), name, tracks: [] };
    if (idsCut) p.truncated = true;
    return { format, playlists: [p], videoIds: new Map([[p.id, ids]]) };
  }
  if (!byName.size) byName.set(name, []);
  return { format, playlists: [...byName].map(([n, t]) => playlist(n, n, t)), ...(playlistsCut ? { playlistsCut: MAX_FILE_PLAYLISTS } : {}) };
}

// ---------- JSON ----------

async function parseJson(fileName: string, text: string): Promise<ParsedPlaylistFile> {
  let data: unknown;
  try {
    data = await parseJsonPaced(text); // not JSON.parse: some shapes take it seconds, in one step (json.ts)
  } catch (e) {
    if (e instanceof JsonSyntaxError) throw unreadable('it is not valid JSON');
    throw e;
  }
  const o = obj(data);
  if (!o) throw unreadable('this JSON file is not a playlist export');
  const pace = pacer();

  if (Array.isArray(o.playlists)) {
    const out: SourcePlaylistData[] = [];
    const seen = new Map<string, number>();
    let playlistsCut = false;
    for (const pl of o.playlists) {
      if (pace.due()) await pace.pause(); // entries that aren't playlists cost a step too
      const p = obj(pl);
      if (!p || !Array.isArray(p.items)) continue;
      if (out.length >= MAX_FILE_PLAYLISTS) { playlistsCut = true; break; }
      const name = clip(str(p.name), MAX_LIST_NAME).trim() || 'Untitled playlist';
      const tracks: SourceTrack[] = [];
      for (const it of p.items) {
        if (tracks.length > MAX_TRACKS) break; // one over the cap: playlist() flags it as cut
        if (pace.due()) await pace.pause();
        const t = obj(obj(it)?.track);
        const title = str(t?.trackName);
        if (!t || !title) continue;
        const artist = str(t.artistName);
        tracks.push(mkTrack(str(t.trackUri), title, artist ? [artist] : [], { album: str(t.albumName) }));
      }
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      out.push(playlist(n === 1 ? name : `${name}#${n}`, name, tracks));
    }
    return { format: 'spotify-json', playlists: out, ...(playlistsCut ? { playlistsCut: MAX_FILE_PLAYLISTS } : {}) };
  }

  if (Array.isArray(o.tracks)) {
    const tracks: SourceTrack[] = [];
    for (const it of o.tracks) {
      if (tracks.length > MAX_TRACKS) break;
      if (pace.due()) await pace.pause();
      const t = obj(it);
      const title = str(t?.track);
      if (!t || !title) continue;
      const artist = str(t.artist);
      tracks.push(mkTrack(str(t.uri), title, artist ? [artist] : [], { album: str(t.album) }));
    }
    return { format: 'spotify-library', playlists: [playlist('liked', 'Liked Songs', tracks, true)] };
  }

  const jp = obj(o.playlist);
  if (jp && (Array.isArray(jp.track) || jp.track === undefined) && ('track' in jp || 'title' in jp)) {
    const name = clip(str(jp.title), MAX_LIST_NAME).trim() || baseName(fileName);
    const tracks: SourceTrack[] = [];
    for (const it of Array.isArray(jp.track) ? jp.track : []) {
      if (tracks.length > MAX_TRACKS) break;
      if (pace.due()) await pace.pause();
      const t = obj(it);
      const title = str(t?.title);
      if (!t || !title) continue;
      const creator = str(t.creator);
      const ids = Array.isArray(t.identifier) ? t.identifier : [t.identifier];
      let mbid: string | null = null;
      for (const id of ids.slice(0, 20)) {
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
/** XSPF read with one linear pass over the tags (indexOf only, so hostile input can't make it quadratic). */
async function parseXspf(fileName: string, xml: string): Promise<ParsedPlaylistFile> {
  const FIELDS = new Set(['title', 'creator', 'album', 'duration', 'location']);
  const tracks: SourceTrack[] = [];
  let playlistTitle = '';
  let seenList = false;
  let cur: Record<string, string> | null = null;
  let field: string | null = null;
  let buf = '';
  const finish = () => {
    if (!cur) return;
    const location = cur.location ?? '';
    let title = cur.title ?? '';
    if (!title && location) {
      let leaf = location.split(/[\\/]/).pop() ?? '';
      try { leaf = decodeURIComponent(leaf); } catch { /* keep as written */ }
      title = leaf.replace(/\.[^.]*$/, '');
    }
    if (title && tracks.length <= MAX_TRACKS) {
      const creator = cur.creator ?? '';
      const t = mkTrack(creator ? null : location || null, title, creator ? [creator] : [], { album: cur.album, durationMs: num(cur.duration), filePath: location });
      tracks.push(t);
    }
    cur = null;
  };
  let pos = 0;
  let steps = 0;
  const pace = pacer();
  // A field's text is kept up to MAX_PATH characters (a longer one is cut).
  const take = (s: string) => { if (buf.length < MAX_PATH) buf += s.slice(0, MAX_PATH - buf.length); };
  while (pos < xml.length) {
    if ((++steps & 15) === 0 && pace.due()) await pace.pause(); // a tag, or a track read at its end
    const lt = xml.indexOf('<', pos);
    if (lt < 0) break;
    if (field && buf.length < MAX_PATH) take(xmlText(xml.slice(pos, Math.min(lt, pos + MAX_PATH * 4))));
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt + 4); if (e < 0) break; pos = e + 3; continue; }
    if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9);
      if (e < 0) break;
      if (field) take(xml.slice(lt + 9, Math.min(e, lt + 9 + MAX_PATH)));
      pos = e + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt + 2); if (e < 0) break; pos = e + 2; continue; }
    const gt = xml.indexOf('>', lt + 1);
    if (gt < 0) break;
    if (xml.startsWith('<!', lt)) {
      // DOCTYPE: skipped whole, an internal subset included; nothing in it is ever expanded.
      let end = gt;
      if (xml.slice(lt, gt).includes('[')) {
        const close = xml.indexOf(']', lt);
        if (close < 0) break;
        end = xml.indexOf('>', close);
        if (end < 0) break;
      }
      pos = end + 1;
      continue;
    }
    pos = gt + 1;
    const m = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)/.exec(xml.slice(lt, Math.min(gt, lt + 200)));
    if (!m) continue;
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const selfClosing = xml[gt - 1] === '/';
    if (tag === 'tracklist' && !closing) seenList = true;
    else if (tag === 'track') {
      if (closing) { finish(); field = null; } else if (!selfClosing) { finish(); cur = {}; field = null; }
    } else if (FIELDS.has(tag)) {
      if (closing) {
        if (field === tag) {
          const v = buf.trim();
          if (cur) { if (!(tag in cur)) cur[tag] = v; } else if (tag === 'title' && !seenList && !playlistTitle) playlistTitle = v;
        }
        field = null;
      } else if (!selfClosing && (cur || (tag === 'title' && !seenList))) { field = tag; buf = ''; }
    }
  }
  const name = clip(playlistTitle, MAX_LIST_NAME).trim() || baseName(fileName);
  return { format: 'xspf', playlists: [playlist(name, name, tracks)] };
}

// ---------- M3U ----------

const looksLikePath = (l: string) => /[\\/]/.test(l) || /\.(mp3|flac|m4a|aac|ogg|opus|wav|wma|aiff?|alac|mp4)$/i.test(l) || /^[a-z]+:\/\//i.test(l);

/**
 * Each line of the text (CRLF / LF / CR), at most MAX_PATH * 2 characters of it, found with one regex scan per line
 * (never a split of the whole file), pausing by time (pace.ts; checked every 16 lines). `fn` returning false stops.
 */
async function eachLine(text: string, fn: (line: string) => boolean | void): Promise<void> {
  const br = /[\r\n]/g;
  const p = pacer();
  let n = 0;
  for (let i = 0; i <= text.length;) {
    if ((++n & 15) === 0 && p.due()) await p.pause();
    br.lastIndex = i;
    const e = br.exec(text)?.index ?? text.length;
    if (fn(text.slice(i, Math.min(e, i + MAX_PATH * 2))) === false || e >= text.length) return;
    i = e + (text.charCodeAt(e) === 13 && text.charCodeAt(e + 1) === 10 ? 2 : 1);
  }
}

/** `#EXTINF:<seconds> <attributes>,<artist - title>` → seconds and text (read with indexOf: no backtracking). */
function extInf(line: string): { secs: number; text: string } | null {
  if (!/^#EXTINF:/i.test(line)) return null;
  const comma = line.indexOf(',', 8);
  if (comma < 0) return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)/.exec(line.slice(8, Math.min(comma, 8 + 100)));
  return m ? { secs: Number(m[1]), text: clip(line.slice(comma + 1), MAX_PATH).trim() } : null;
}

async function parseM3u(fileName: string, text: string): Promise<ParsedPlaylistFile> {
  const tracks: SourceTrack[] = [];
  let info: { secs: number; text: string } | null = null;
  await eachLine(text, (raw) => {
    if (tracks.length > MAX_TRACKS) return false; // one over the cap: playlist() flags it as cut
    const line = clip(raw, MAX_PATH * 2).trim().slice(0, MAX_PATH);
    if (!line) return;
    if (line.startsWith('#')) {
      const m = extInf(line);
      if (m) info = m;
      return;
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
  });
  const name = baseName(fileName);
  return { format: 'm3u', playlists: [playlist(name, name, tracks)] };
}

// ---------- entry point ----------

/**
 * Read an export file. Async: the work is split into steps of a few thousand rows with a turn of the event loop in
 * between, so a big file (tens of MB) never holds other requests up for long.
 */
export async function parsePlaylistFile(fileName: string, bytes: Buffer): Promise<ParsedPlaylistFile> {
  if (!bytes.length) throw unreadable('the file is empty');
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = bytes.subarray(2).toString('utf16le');
  else {
    if (bytes.includes(0)) throw unreadable('it is not a text playlist file');
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); } // Excel's "CSV" is ANSI
  }
  text = text.replace(/^﻿/, '');
  const trimmed = text.trim();
  if (!trimmed) throw unreadable('the file is empty');
  await turn();

  let r: ParsedPlaylistFile | null = null;
  if (trimmed[0] === '{' || trimmed[0] === '[') r = await parseJson(fileName, trimmed);
  else if (trimmed[0] === '<') {
    if (!/<(?:[\w.-]+:)?playlist\b/i.test(trimmed) || !/xspf/i.test(trimmed)) throw unreadable('this XML file is not an XSPF playlist');
    r = await parseXspf(fileName, trimmed);
  } else if (/^#EXTM3U/i.test(trimmed)) r = await parseM3u(fileName, trimmed);
  else {
    r = await parseCsv(fileName, text);
    if (!r) {
      // A plain list of file paths (an M3U without its header)?
      let paths = 0, other = false;
      await eachLine(trimmed, (raw) => {
        const l = raw.trim();
        if (!l || l.startsWith('#')) return;
        if (!looksLikePath(l)) { other = true; return false; }
        paths++;
      });
      if (paths && !other) r = await parseM3u(fileName, trimmed);
    }
  }
  if (!r) throw unreadable("it isn't a playlist export we recognise");
  return r;
}
