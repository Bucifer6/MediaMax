// Playlist transfer: matching a source song to a track of the user's library. Only tracks the user may access are
// indexed (the same access clause as every listing: libraries, rating cap, hidden explicit songs), once per job, so
// each song costs a map lookup and a look at the few tracks sharing its title.
//
// Order, first confident hit wins: MusicBrainz recording id; exact file path; normalised artist + title among any of
// the track's credited artists (album artist included), tie-broken by version (no unrequested live / karaoke / remix…),
// album, then duration. A hit that needed a loose step is kept but flagged `check`; no credited artist in common is
// never a match.
import type { SourceTrack, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { accessClause } from '../items.js';
import { analyseTitle, bareTitle, normAlbum, normArtist, normTitle, splitArtists, versionTags, type VersionTag } from './normalise.js';

export interface MatchResult {
  itemId: string | null;
  status: 'matched' | 'check' | 'missing';
  note?: string;
}

interface Candidate {
  id: string;
  title: string;
  /** Version tags as a bit mask (TAG_BITS). */
  tags: number;
  /** Credited artists, normalised (spaced) — compared spaced for prefixes, unspaced for equality. */
  artists: string[];
  compact: string[];
  /** Display name of the first credited artist (for notes). */
  artistName: string;
  album: string;
  durMs: number | null;
}

const TAG_BITS: Record<VersionTag, number> = { live: 1, remix: 2, acoustic: 4, instrumental: 8, karaoke: 16, cover: 32, demo: 64, edit: 128 };
const tagMask = (tags: Set<VersionTag>) => {
  let m = 0;
  for (const t of tags) m |= TAG_BITS[t];
  return m;
};
const bitCount = (n: number) => {
  let c = 0;
  for (let x = n; x; x &= x - 1) c++;
  return c;
};
const compact = (s: string) => s.replace(/ /g, '');

/** Album-artist placeholders that credit nobody. */
const NOBODY = new Set(['various artists', 'various', 'va', 'unknown artist', 'unknown', '']);

const SEP = '\u001f';

interface Row { id: string; title: string; d: number | null; path: string | null; mbid: string | null; tag_artist: string | null; album: string | null; album_artist: string | null; credits: string | null }

/**
 * One row per track: title, length, path, recording MBID, album and album artist, credited artists (through the
 * track_artists primary key) and, for a track without credits, its tagged artist.
 */
const ROW_SQL = `SELECT i.id, i.title, i.duration_ms d, i.path, json_extract(i.external_ids, '$.musicbrainzRecording') mbid,
    CASE WHEN NOT EXISTS (SELECT 1 FROM track_artists t0 WHERE t0.track_id = i.id) AND json_valid(i.extra) THEN json_extract(i.extra, '$.tags.artist') END tag_artist,
    al.title album, ar.title album_artist,
    (SELECT group_concat(ta.name, char(31)) FROM track_artists ta WHERE ta.track_id = i.id) credits
  FROM items i LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id
  WHERE i.type = 'track'`;

/** Tracks per chunk in buildAsync (each chunk is a few milliseconds of work). */
const CHUNK = 2000;

export class LibraryIndex {
  private readonly byTitle = new Map<string, Candidate[]>();
  private readonly byBare = new Map<string, Candidate[]>();
  private readonly byMbid = new Map<string, string>();
  private readonly byPath = new Map<string, string>();
  // Names repeat across an artist's tracks and albums: normalise each once.
  private readonly artistCache = new Map<string, string[]>();
  private readonly albumCache = new Map<string, string>();
  private count = 0;

  get size(): number {
    return this.count;
  }

  /** Every track `user` may access, in one query. */
  static build(user: User): LibraryIndex {
    const a = accessClause(user, 'i');
    const idx = new LibraryIndex();
    for (const r of db.all<Row>(`${ROW_SQL} AND ${a.sql}`, ...a.params)) idx.addRow(r);
    idx.done();
    return idx;
  }

  /**
   * The same index, built in chunks with a turn of the event loop between them (a 50,000-track library takes a few
   * hundred milliseconds in all): for background jobs.
   */
  static async buildAsync(user: User): Promise<LibraryIndex> {
    const a = accessClause(user, 'i');
    const ids = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.type = 'track' AND ${a.sql}`, ...a.params).map((r) => r.id);
    const idx = new LibraryIndex();
    for (let k = 0; k < ids.length; k += CHUNK) {
      await new Promise((r) => setImmediate(r));
      // Access is checked again: it may have changed since the id list was read.
      const rows = db.all<Row>(`${ROW_SQL} AND i.id IN (SELECT value FROM json_each(?)) AND ${a.sql}`, JSON.stringify(ids.slice(k, k + CHUNK)), ...a.params);
      for (const r of rows) idx.addRow(r);
    }
    idx.done();
    return idx;
  }

  private artistsOf(name: string, split: boolean): string[] {
    const key = split ? `\u0000${name}` : name;
    let v = this.artistCache.get(key);
    if (!v) {
      v = [];
      for (const n of split ? [name, ...splitArtists(name)] : [name]) {
        const x = normArtist(n);
        if (!NOBODY.has(x) && !v.includes(x)) v.push(x);
      }
      this.artistCache.set(key, v);
    }
    return v;
  }

  private addRow(r: Row) {
    const artists: string[] = [];
    const push = (xs: string[]) => {
      for (const x of xs) if (!artists.includes(x)) artists.push(x);
    };
    const credits = r.credits ? r.credits.split(SEP) : [];
    // A lone credit can be an unsplit "A feat. B" (the scanner splits only names it knows).
    for (const c of credits) push(this.artistsOf(c, credits.length === 1));
    if (r.tag_artist) push(this.artistsOf(r.tag_artist, true));
    if (r.album_artist) push(this.artistsOf(r.album_artist, false));
    let album = this.albumCache.get(r.album ?? '');
    if (album === undefined) this.albumCache.set(r.album ?? '', (album = r.album ? normAlbum(r.album) : ''));
    const t = analyseTitle(r.title);
    const c: Candidate = {
      id: r.id, title: r.title, tags: tagMask(t.tags), artists, compact: artists.map(compact),
      artistName: credits[0] || r.tag_artist || r.album_artist || '', album, durMs: r.d && r.d > 0 ? r.d : null,
    };
    this.add(this.byTitle, t.norm, c);
    this.add(this.byBare, t.bare, c);
    if (r.mbid) this.byMbid.set(String(r.mbid).toLowerCase(), r.id);
    if (r.path) this.byPath.set(r.path, r.id);
    this.count++;
  }

  /** Name caches are only needed while building. */
  private done() {
    this.artistCache.clear();
    this.albumCache.clear();
  }

  private add(map: Map<string, Candidate[]>, key: string, c: Candidate) {
    if (!key) return;
    const list = map.get(key);
    if (list) list.push(c);
    else map.set(key, [c]);
  }

  /** @internal */
  lookup(kind: 'title' | 'bare', key: string): Candidate[] {
    return (kind === 'title' ? this.byTitle : this.byBare).get(key) ?? [];
  }

  /** @internal */
  byId(kind: 'mbid' | 'path', key: string): string | undefined {
    return (kind === 'mbid' ? this.byMbid : this.byPath).get(key);
  }
}

interface SourceArtist {
  spaced: string;
  compact: string;
  /** The whole credited string (not one part of "A feat. B"). */
  whole: boolean;
}

function sourceArtists(t: SourceTrack): SourceArtist[] {
  const out: SourceArtist[] = [];
  const push = (s: string, whole: boolean) => {
    const spaced = normArtist(s);
    if (!spaced || NOBODY.has(spaced) || out.some((x) => x.spaced === spaced)) return;
    out.push({ spaced, compact: compact(spaced), whole });
  };
  for (const a of t.artists ?? []) {
    if (!a) continue;
    push(a, true);
    for (const p of splitArtists(a)) push(p, false);
  }
  return out;
}

/** 3: the whole name is credited; 2: one of its parts ("Rihanna" of "Rihanna feat. JAY-Z"); 1: only a prefix ("Florence" ~ "Florence + the Machine"); 0: none. */
function artistLevel(src: SourceArtist[], c: Candidate): number {
  let best = 0;
  for (const s of src) {
    for (let i = 0; i < c.artists.length; i++) {
      if (s.compact === c.compact[i]) {
        if (s.whole) return 3;
        best = 2;
      } else if (best < 1) {
        const a = s.spaced;
        const b = c.artists[i];
        const [short, long] = a.length <= b.length ? [a, b] : [b, a];
        if (short.length >= 3 && long.startsWith(`${short} `)) best = 1;
      }
    }
  }
  return best;
}

interface Scored {
  c: Candidate;
  level: number;
  tagDiff: number;
  album: boolean;
  /** 2: within 3 s; 1: within 10 s or unknown; 0: further off. */
  dur: number;
  durDiff: number;
}

function better(a: Scored, b: Scored): boolean {
  const confA = a.level >= 2 ? 1 : 0;
  const confB = b.level >= 2 ? 1 : 0;
  if (confA !== confB) return confA > confB;
  if (a.tagDiff !== b.tagDiff) return a.tagDiff < b.tagDiff;
  if (a.album !== b.album) return a.album;
  if (a.dur !== b.dur) return a.dur > b.dur;
  if (a.level !== b.level) return a.level > b.level;
  if (a.durDiff !== b.durDiff) return a.durDiff < b.durDiff;
  return a.c.id < b.c.id;
}

function best(cands: Candidate[], src: SourceArtist[], tags: number, album: string, durMs: number | null): Scored | null {
  let top: Scored | null = null;
  for (const c of cands) {
    const level = artistLevel(src, c);
    if (!level) continue;
    const durDiff = durMs && c.durMs ? Math.abs(durMs - c.durMs) : Infinity;
    const s: Scored = {
      c, level, tagDiff: bitCount(tags ^ c.tags), album: !!album && album === c.album,
      dur: durDiff === Infinity ? 1 : durDiff <= 3000 ? 2 : durDiff <= 10_000 ? 1 : 0, durDiff,
    };
    if (!top || better(s, top)) top = s;
  }
  return top;
}

const mmss = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** The library track for a source song, `check` when the match needed a loose step, else `missing`. */
export function matchTrack(index: LibraryIndex, t: SourceTrack): MatchResult {
  if (t.mbid) {
    const id = index.byId('mbid', t.mbid.trim().toLowerCase());
    if (id) return { itemId: id, status: 'matched' };
  }
  if (t.filePath) {
    const id = index.byId('path', t.filePath);
    if (id) return { itemId: id, status: 'matched' };
  }
  const src = sourceArtists(t);
  if (!src.length || !t.title) return { itemId: null, status: 'missing' };
  const tags = tagMask(versionTags(t.title));
  const album = t.album ? normAlbum(t.album) : '';
  const durMs = t.durationMs && t.durationMs > 0 ? t.durationMs : null;
  let hit = best(index.lookup('title', normTitle(t.title)), src, tags, album, durMs);
  let loose = false;
  if (!hit) {
    hit = best(index.lookup('bare', bareTitle(t.title)), src, tags, album, durMs);
    loose = !!hit;
  }
  if (!hit) return { itemId: null, status: 'missing' };
  const notes: string[] = [];
  if (hit.level < 2) notes.push(`Artist only partly matches: "${hit.c.artistName}"`);
  if (loose) notes.push(`Title differs: "${hit.c.title}"`);
  else if (hit.tagDiff) notes.push(`Different version: "${hit.c.title}"`);
  if (!hit.album && hit.dur === 0 && durMs && hit.c.durMs) notes.push(`Different album and length (${mmss(hit.c.durMs)} instead of ${mmss(durMs)})`);
  return notes.length ? { itemId: hit.c.id, status: 'check', note: notes.join('; ') } : { itemId: hit.c.id, status: 'matched' };
}
