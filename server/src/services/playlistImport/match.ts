// Playlist transfer: matching a source song to a track of the user's library. Only tracks the user may access are
// indexed (the same access clause as every listing: libraries, rating cap, hidden explicit songs), once per job, so
// each song costs a map lookup and a look at the few tracks sharing its title.
//
// Order, first confident hit wins: MusicBrainz recording id; exact file path; normalised artist + title among any of
// the track's credited artists (album artist included), tie-broken by version (no unrequested live / karaoke / remix…),
// album, then duration. A hit that needed a loose step is kept but flagged `check`; no credited artist in common is
// never a match.
import type { PlaylistImportMatchNote, SourceTrack, User } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { accessClause } from '../items.js';
import { albumTags, analyseTitle, normAlbum, normArtist, splitArtists, type VersionTag } from './normalise.js';
import { pacer } from './pace.js';

/** Why a `check` match needs checking: a stable code the client translates. */
type MatchNote = PlaylistImportMatchNote;

export interface MatchResult {
  itemId: string | null;
  status: 'matched' | 'check' | 'missing';
  note?: MatchNote;
}

interface Candidate {
  id: string;
  /** Version tags of the title and the album, as a bit mask (TAG_BITS, without `other`). */
  tags: number;
  /** The title's qualifiers not known to keep the same recording ("piano", "taylors"), "" when none. */
  other: string;
  /** Credited artists, normalised (spaced) — compared spaced for prefixes, unspaced for equality. */
  artists: string[];
  compact: string[];
  album: string;
  durMs: number | null;
}

// `other` is compared as text (Candidate.other), not as a bit: "Piano Version" and "Spanish Version" differ.
const TAG_BITS: Record<VersionTag, number> = { live: 1, remix: 2, acoustic: 4, instrumental: 8, karaoke: 16, cover: 32, demo: 64, edit: 128, other: 0 };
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

/** Tracks read per query in buildAsync (a few milliseconds of database work; long hostile tags can make it ~10). */
const CHUNK = 500;

export class LibraryIndex {
  private readonly byTitle = new Map<string, Candidate[]>();
  private readonly byBare = new Map<string, Candidate[]>();
  private readonly byMbid = new Map<string, string>();
  private readonly byPath = new Map<string, string>();
  // Names repeat across an artist's tracks and albums: normalise each once.
  private readonly artistCache = new Map<string, string[]>();
  private readonly albumCache = new Map<string, { norm: string; tags: number }>();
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
   * The same index, read in chunks of CHUNK rows and built with a turn of the event loop every SLICE_MS of work
   * (pace.ts; a 50,000-track library takes a few hundred milliseconds in all): for background jobs.
   */
  static async buildAsync(user: User): Promise<LibraryIndex> {
    return LibraryIndex.paced(accessClause(user, 'i'));
  }

  /**
   * Every track of every music library, with no access check, built as buildAsync: for lists made once per server
   * (the weekly charts), whose songs are narrowed to what each person may hear when they are shown.
   */
  static async buildAll(): Promise<LibraryIndex> {
    return LibraryIndex.paced({ sql: "i.library_id IN (SELECT l.id FROM libraries l WHERE l.type = 'music')", params: [] });
  }

  /** The tracks `a` lets through, read and built in paced chunks (buildAsync). */
  private static async paced(a: { sql: string; params: Param[] }): Promise<LibraryIndex> {
    const ids = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE i.type = 'track' AND ${a.sql}`, ...a.params).map((r) => r.id);
    const idx = new LibraryIndex();
    const p = pacer();
    for (let k = 0; k < ids.length; k += CHUNK) {
      await p.pause();
      // Access is checked again: it may have changed since the id list was read.
      const rows = db.all<Row>(`${ROW_SQL} AND i.id IN (SELECT value FROM json_each(?)) AND ${a.sql}`, JSON.stringify(ids.slice(k, k + CHUNK)), ...a.params);
      for (const r of rows) {
        idx.addRow(r);
        if (p.due()) await p.pause();
      }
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
    const album = this.albumOf(r.album);
    const t = analyseTitle(r.title);
    const c: Candidate = {
      id: r.id, tags: tagMask(t.tags) | album.tags, other: t.other, artists, compact: artists.map(compact),
      album: album.norm, durMs: r.d && r.d > 0 ? r.d : null,
    };
    this.add(this.byTitle, t.norm, c);
    this.add(this.byBare, t.bare, c);
    if (r.mbid) this.byMbid.set(String(r.mbid).toLowerCase(), r.id);
    if (r.path) this.byPath.set(r.path, r.id);
    this.count++;
  }

  private albumOf(name: string | null): { norm: string; tags: number } {
    let v = this.albumCache.get(name ?? '');
    if (!v) {
      v = name ? { norm: normAlbum(name), tags: tagMask(albumTags(name)) } : { norm: '', tags: 0 };
      this.albumCache.set(name ?? '', v);
    }
    return v;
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

interface SourceVersion {
  tags: number;
  other: string;
  album: string;
  durMs: number | null;
}

/** Compares two candidates on the evidence only (no id order): > 0 when `a` is better. */
function compare(a: Scored, b: Scored): number {
  const confA = a.level >= 2 ? 1 : 0;
  const confB = b.level >= 2 ? 1 : 0;
  if (confA !== confB) return confA - confB;
  if (a.tagDiff !== b.tagDiff) return b.tagDiff - a.tagDiff;
  if (a.album !== b.album) return a.album ? 1 : -1;
  if (a.dur !== b.dur) return a.dur - b.dur;
  if (a.level !== b.level) return a.level - b.level;
  if (a.durDiff !== b.durDiff) return a.durDiff < b.durDiff ? 1 : -1;
  return 0;
}

/** Two library tracks that are evidently the same recording (same version and length): either one is right. */
const sameRecording = (a: Candidate, b: Candidate) =>
  a.tags === b.tags && a.other === b.other && a.durMs !== null && b.durMs !== null && Math.abs(a.durMs - b.durMs) <= 1000;

/** The best candidate, and whether another one ties with it on all the evidence (only id order would pick). */
function best(cands: Candidate[], src: SourceArtist[], v: SourceVersion): { hit: Scored; ambiguous: boolean } | null {
  let top: Scored | null = null;
  let ties: Scored[] = [];
  for (const c of cands) {
    const level = artistLevel(src, c);
    if (!level) continue;
    const durDiff = v.durMs && c.durMs ? Math.abs(v.durMs - c.durMs) : Infinity;
    const s: Scored = {
      c, level, tagDiff: bitCount(v.tags ^ c.tags) + (v.other === c.other ? 0 : 1), album: !!v.album && v.album === c.album,
      dur: durDiff === Infinity ? 1 : durDiff <= 3000 ? 2 : durDiff <= 10_000 ? 1 : 0, durDiff,
    };
    const cmp = top ? compare(s, top) : 1;
    if (cmp > 0 || (cmp === 0 && s.c.id < top!.c.id)) {
      if (cmp > 0) ties = [];
      else ties.push(top!);
      top = s;
    } else if (cmp === 0) ties.push(s);
  }
  if (!top) return null;
  const t = top;
  return { hit: t, ambiguous: ties.some((x) => !sameRecording(x.c, t.c)) };
}

/** The library track for a source song, `check` (with why) when the match needed a loose step, else `missing`. */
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
  const title = analyseTitle(t.title);
  // The source's album counts as for library tracks: a plain "Hello" from "Live at the Royal Albert Hall" is live.
  const v: SourceVersion = {
    tags: tagMask(title.tags) | (t.album ? tagMask(albumTags(t.album)) : 0), other: title.other,
    album: t.album ? normAlbum(t.album) : '', durMs: t.durationMs && t.durationMs > 0 ? t.durationMs : null,
  };
  let found = best(index.lookup('title', title.norm), src, v);
  let loose = false;
  if (!found) {
    found = best(index.lookup('bare', title.bare), src, v);
    loose = !!found;
  }
  if (!found) return { itemId: null, status: 'missing' };
  const { hit, ambiguous } = found;
  const lengthOff = hit.dur === 0; // both lengths known, more than 10 s apart
  const lengthConfirms = hit.durDiff <= 10_000;
  // Most important first; "album" only when the source named one and no length confirms the other album.
  const note: MatchNote | null = hit.level < 2 ? 'artistPartial'
    : loose ? 'titleLoose'
    : hit.tagDiff ? 'version'
    : ambiguous ? 'ambiguous'
    : lengthOff ? 'length'
    : v.album && !hit.album && !lengthConfirms ? 'album'
    : null;
  return note ? { itemId: hit.c.id, status: 'check', note } : { itemId: hit.c.id, status: 'matched' };
}
