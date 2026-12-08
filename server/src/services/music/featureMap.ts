import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { resolveStyle, type Family, type StyleInfo } from './genres.js';
import { christmasByText, type OccasionOverride } from './occasion.js';
import { SOUND_DIM, SOUND_VERSION } from '../dj/sound.js';
import { decodeVector } from '../dj/soundAnalysis.js';
import { loadTrackGenres, resolveTrackStyles, withTrackGenres, type GenreSource, type ResolvedStyles, type SourceTags } from './trackGenres.js';
import { getLearnerState, isTrusted } from './learnerState.js';

const log = logger('music');

/** Per-track features of the whole library, for radio and recommendations (timbre lives in one packed buffer). */
export interface TrackFeatures {
  idx: number;
  id: string;
  artistId: string | null;
  albumId: string | null;
  libraryId: string;
  durationMs: number;
  year: number | null;
  /** Interned lower-case genre ids (the track's own tags, else its album's). */
  genres: number[];
  /**
   * Interned canonical style ids, heaviest first: resolveTrackStyles over the track's own tags (else its album's), its
   * artist's genres and its online recording tags (only its own tags when the admin locked its genres).
   */
  styles: number[];
  /** Each style's share of the track, parallel to `styles`; sums to 1 (empty when `styles` is). */
  styleWeights: number[];
  /** Family of the heaviest style that has one. */
  family: Family | null;
  /** Christmas music: final flag after the admin overrides, the album rule and a learned Christmas prediction. */
  christmas: boolean;
  /**
   * The vote without learned tags (what the learner trains on). `styles` and `weights` are the same arrays as above when
   * learned tags do not count for this track. `christmas` is the final flag before any learned contribution.
   * `inherited` is the family the album's and artist's genres alone would give (what a confident learned style overrides).
   */
  tagged: { styles: number[]; weights: number[]; family: Family | null; source: GenreSource | null; christmas: boolean; inherited: Family | null };
  /** The learner predicted Christmas for this track (probability at least 0.8), whether or not it counts. */
  learnedChristmas: boolean;
  /** Learned tags may count for this track: genres not locked, no differing own tag, no online family tags. */
  learnable: boolean;
  bpm: number | null;
  camelot: string | null;
  energy: number | null;
  hasTimbre: boolean;
  /** A stored sound vector (stage 2) is loaded for this track. */
  hasSound: boolean;
}

interface Row {
  id: string;
  library_id: string;
  artist_id: string | null;
  album_id: string | null;
  genres: string | null;
  album_genres: string | null;
  artist_genres: string | null;
  locked_fields: string | null;
  title: string;
  album_title: string | null;
  occasion: string | null;
  album_occasion: string | null;
  duration_ms: number | null;
  year: number | null;
  bpm: number | null;
  camelot: string | null;
  energy: number | null;
  timbre: string | null;
  sound: Uint8Array | null;
}

const SQL = `SELECT i.id, i.library_id, i.grandparent_id artist_id, i.parent_id album_id, i.genres, al.genres album_genres, ar.genres artist_genres,
    i.locked_fields, i.title, al.title album_title, i.occasion, al.occasion album_occasion, i.duration_ms,
    COALESCE(i.year, al.year) year, a.bpm, a.camelot, a.energy, a.timbre, ts.vector sound
  FROM items i LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id
  LEFT JOIN track_analysis a ON a.item_id = i.id AND a.error IS NULL
  LEFT JOIN track_sound ts ON ts.item_id = i.id AND ts.version = ${SOUND_VERSION} AND ts.error IS NULL
  WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)`;

/** A partial reload touching more than this share of the map is done as a full rebuild instead. */
const REBUILD_SHARE = 0.05;

function parseGenres(s: string | null): string[] {
  if (!s || s === '[]') return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

const sameSet = (a: string[], b: string[]) => {
  const x = new Set(a.map((g) => g.trim().toLowerCase())), y = new Set(b.map((g) => g.trim().toLowerCase()));
  return x.size === y.size && [...x].every((g) => y.has(g));
};
const tagsOf = (names: string[]) => names.map((name) => ({ name }));

/**
 * The tag sources of one track for resolveTrackStyles. Own tags that only repeat the album's count as album evidence
 * (compilations and albums tagged in one go), except when the admin locked them; the album fills in for untagged tracks.
 */
function sourcesOf(own: string[], album: string[], artist: string[], online: SourceTags[] | undefined, locked: boolean): SourceTags[] {
  const out: SourceTags[] = [];
  if (own.length) out.push({ source: locked || !sameSet(own, album) ? 'own' : 'album', tags: tagsOf(own) });
  else if (album.length) out.push({ source: 'album', tags: tagsOf(album) });
  if (artist.length) out.push({ source: 'artist', tags: tagsOf(artist) });
  if (online) out.push(...online);
  return out;
}

const ONLINE_SOURCES: ReadonlySet<GenreSource> = new Set(['musicbrainz', 'lastfm', 'listenbrainz']);

/** Album + artist genre text -> the family those two alone give (albums share it, so it is resolved once). */
const inheritedMemo = new Map<string, Family | null>();
function inheritedFamily(album: string[], artist: string[]): Family | null {
  if (!album.length && !artist.length) return null;
  const key = `${album.join('\u0001')}\u0000${artist.join('\u0001')}`;
  let f = inheritedMemo.get(key);
  if (f === undefined) {
    if (inheritedMemo.size >= 50_000) inheritedMemo.clear();
    const sources: SourceTags[] = [];
    if (album.length) sources.push({ source: 'album', tags: tagsOf(album) });
    if (artist.length) sources.push({ source: 'artist', tags: tagsOf(artist) });
    inheritedMemo.set(key, (f = resolveTrackStyles({ sources }).family));
  }
  return f;
}

/**
 * Resolve a row twice at most: first without learned tags (`tagged`), then, only when the track is not locked, has no
 * own source and no online family, and has learned rows, again with them (`resolved`). Otherwise both are one result.
 */
function resolveRow(r: Row, stored: SourceTags[] | undefined, withLearned: boolean, trustLearned: boolean) {
  const ownGenres = parseGenres(r.genres);
  const albumGenres = parseGenres(r.album_genres);
  // A locked but empty genre list carries no information: such a track resolves as if unlocked.
  const locked = ownGenres.length > 0 && parseGenres(r.locked_fields).includes('genres');
  let online = stored, learned: SourceTags | undefined;
  if (stored?.some((s) => s.source === 'learned')) {
    online = stored.filter((s) => s.source !== 'learned');
    learned = stored.find((s) => s.source === 'learned');
  }
  const artistGenres = parseGenres(r.artist_genres);
  const sources = sourcesOf(ownGenres, albumGenres, artistGenres, online, locked);
  const tagged = resolveTrackStyles({ sources, locked });
  // Learned tags never outrank online recording tags: any online tag with a family rules the track out, even when the album decided the family.
  const learnable = !locked && !sources.some((s) => s.source === 'own') && !(tagged.familySource && ONLINE_SOURCES.has(tagged.familySource))
    && !sources.some((s) => ONLINE_SOURCES.has(s.source) && s.tags.some((t) => resolveStyle(t.name.trim()).family));
  // An untrusted learner only fills songs without a family: where the album or artist gives one, only its Christmas counts.
  if (learned && !trustLearned && tagged.family) {
    const xmas = learned.tags.filter((t) => t.name.trim().toLowerCase() === 'christmas');
    learned = xmas.length ? { source: 'learned', tags: xmas } : undefined;
  }
  let resolved: ResolvedStyles = tagged;
  if (withLearned && learned && learnable) resolved = resolveTrackStyles({ sources: [...sources, learned], locked, trustLearned });
  return { ownGenres, albumGenres, artistGenres, tagged, resolved, learnable };
}

function override(v: string | null): OccasionOverride {
  return v === 'christmas' || v === 'none' ? v : null;
}

/** What the map keeps about a track to decide Christmas without re-reading the database. */
interface TrackOccasion { albumId: string | null; override: OccasionOverride; own: boolean; learned: boolean }
interface AlbumOccasion { override: OccasionOverride; byText: boolean; tracks: Set<string> }

export class FeatureMap {
  private tracks: TrackFeatures[] = [];
  private ids = new Map<string, TrackFeatures>();
  private buf = new Float32Array(0);
  private dim = 0;
  /** Raw (not normalised) sound vectors, SOUND_DIM per slot. */
  private soundBuf = new Float32Array(0);
  private cap = 0;
  private genreIds = new Map<string, number>();
  private genreNames: string[] = [];
  private styleIds = new Map<string, number>();
  private styleNames: string[] = [];
  private styleFamilies: (Family | null)[] = [];
  /** The learner's trust flag, read once per rebuild or reload. */
  private trustLearned = false;
  private occ = new Map<string, TrackOccasion>();
  private albums = new Map<string, AlbumOccasion>();
  /** Bumps whenever the map changes, so per-user caches keyed on it can be dropped. */
  version = 0;

  get size() {
    return this.tracks.length;
  }
  byId(id: string): TrackFeatures | undefined {
    return this.ids.get(id);
  }
  at(idx: number): TrackFeatures {
    return this.tracks[idx];
  }
  timbre(idx: number): Float32Array | null {
    return this.tracks[idx]?.hasTimbre ? this.buf.subarray(idx * this.dim, (idx + 1) * this.dim) : null;
  }
  sound(idx: number): Float32Array | null {
    return this.tracks[idx]?.hasSound ? this.soundBuf.subarray(idx * SOUND_DIM, (idx + 1) * SOUND_DIM) : null;
  }
  genreId(name: string): number | undefined {
    return this.genreIds.get(name.toLowerCase());
  }
  genreName(id: number): string {
    return this.genreNames[id];
  }

  styleName(id: number): string {
    return this.styleNames[id];
  }
  styleFamily(id: number): Family | null {
    return this.styleFamilies[id] ?? null;
  }
  styleId(name: string): number | undefined {
    return this.styleIds.get(resolveStyle(name).style.toLowerCase());
  }

  /**
   * Start from another map's style numbering (before rebuild), so a style keeps its id across rebuilds: sessions keep
   * style profiles keyed by id, and a fresh numbering in query order would shift them.
   */
  keepStylesOf(prev: FeatureMap) {
    this.styleNames = [...prev.styleNames];
    this.styleFamilies = [...prev.styleFamilies];
    this.styleIds = new Map(prev.styleIds);
  }

  private internStyle({ style, family }: StyleInfo): number {
    const k = style.toLowerCase();
    let id = this.styleIds.get(k);
    if (id === undefined) {
      id = this.styleNames.length;
      this.styleNames.push(style);
      this.styleFamilies.push(family);
      this.styleIds.set(k, id);
    }
    return id;
  }

  private intern(name: string): number {
    const k = name.toLowerCase();
    let g = this.genreIds.get(k);
    if (g === undefined) {
      g = this.genreNames.length;
      this.genreNames.push(k);
      this.genreIds.set(k, g);
    }
    return g;
  }

  private ensureCap(n: number) {
    if (n <= this.cap) return;
    this.cap = Math.max(n, Math.ceil(this.cap * 1.5), 1024);
    const sb = new Float32Array(this.cap * SOUND_DIM);
    sb.set(this.soundBuf);
    this.soundBuf = sb;
    if (this.dim) {
      const b = new Float32Array(this.cap * this.dim);
      b.set(this.buf);
      this.buf = b;
    }
  }

  /** Copy a parsed vector into slot idx, L2-normalised. Returns false when it cannot be used. */
  private setTimbre(idx: number, json: string | null): boolean {
    if (!json) return false;
    let v: unknown;
    try {
      v = JSON.parse(json);
    } catch {
      return false;
    }
    if (!Array.isArray(v) || !v.length) return false;
    if (!this.dim) {
      this.dim = v.length;
      this.buf = new Float32Array(this.cap * this.dim);
    }
    if (v.length !== this.dim) return false;
    let n = 0;
    for (let i = 0; i < v.length; i++) n += v[i] * v[i];
    n = Math.sqrt(n);
    if (!(n > 0) || !Number.isFinite(n)) return false;
    const o = idx * this.dim;
    for (let i = 0; i < v.length; i++) this.buf[o + i] = v[i] / n;
    return true;
  }

  /** Copy the stored sound vector into slot idx. Returns false when there is none or it has the wrong size. */
  private setSound(idx: number, blob: Uint8Array | null): boolean {
    const v = decodeVector(blob);
    if (!v) return false;
    this.soundBuf.set(v, idx * SOUND_DIM);
    return true;
  }

  /** Intern a vote's styles. Two resolved spellings can intern to one id (unknown styles differing in case): merge their weights, heaviest first again. */
  private internStyles(res: ResolvedStyles): { styles: number[]; weights: number[] } {
    const weightOf = new Map<number, number>();
    for (const s of res.styles) {
      const id = this.internStyle(s);
      weightOf.set(id, (weightOf.get(id) ?? 0) + s.weight);
    }
    const merged = [...weightOf].sort((a, b) => b[1] - a[1]);
    return { styles: merged.map(([id]) => id), weights: merged.map(([, w]) => w) };
  }

  private toFeatures(r: Row, idx: number, online: SourceTags[] | undefined): TrackFeatures {
    const { ownGenres, albumGenres, artistGenres, tagged, resolved, learnable } = resolveRow(r, online, true, this.trustLearned);
    // Raw genres (rules and filters): a track's own tags win; the album's genres are only a fallback for untagged tracks.
    const names = ownGenres.length ? ownGenres : albumGenres;
    const first = this.internStyles(tagged);
    const final = resolved === tagged ? first : this.internStyles(resolved);
    // Provisional Christmas flag from the track's own override, tags and recording tags; applyAlbumOccasions() adds the album's verdict.
    const ov = override(r.occasion);
    const own = ov === 'christmas' || (ov !== 'none' && (christmasByText({ title: r.title, genres: ownGenres }) || resolved.christmas));
    const learned = resolved.learnedChristmas;
    this.occ.set(r.id, { albumId: r.album_id, override: ov, own, learned });
    if (r.album_id) {
      let a = this.albums.get(r.album_id);
      if (!a) this.albums.set(r.album_id, (a = { override: null, byText: false, tracks: new Set() }));
      a.override = override(r.album_occasion);
      a.byText = christmasByText({ title: r.album_title, genres: albumGenres });
      a.tracks.add(r.id);
    }
    return {
      idx, id: r.id, artistId: r.artist_id, albumId: r.album_id, libraryId: r.library_id, durationMs: r.duration_ms ?? 0, year: r.year ?? null,
      genres: [...new Set(names.map((g) => this.intern(g)))], styles: final.styles, styleWeights: final.weights, family: resolved.family,
      // Without an album, nothing but the track's own override can block a learned Christmas.
      christmas: own || (learned && !r.album_id && ov === null), tagged: {
        styles: first.styles, weights: first.weights, family: tagged.family, source: tagged.familySource, christmas: own,
        inherited: inheritedFamily(albumGenres, artistGenres),
      },
      learnedChristmas: learned, learnable, bpm: r.bpm ?? null, camelot: r.camelot ?? null, energy: r.energy ?? null, hasTimbre: false, hasSound: false,
    };
  }

  private put(r: Row, idx: number, online: SourceTags[] | undefined): TrackFeatures {
    const t = this.toFeatures(r, idx, online);
    t.hasTimbre = this.setTimbre(idx, r.timbre);
    t.hasSound = this.setSound(idx, r.sound);
    return t;
  }

  /**
   * Final Christmas flag for the tracks of these albums (all when omitted). An album is Christmas when its override says so, or
   * (unless overridden to 'none') its title or genres do, or at least half its tracks look Christmas on their own. A track
   * without an override of its own then takes the album's verdict or its own signal; a track override always wins.
   */
  private applyAlbumOccasions(albumIds?: Set<string>) {
    for (const a of albumIds ? [...albumIds].map((id) => this.albums.get(id)) : this.albums.values()) {
      if (!a) continue;
      let verdict = a.override === 'christmas';
      if (!verdict && a.override !== 'none') {
        let n = 0;
        for (const id of a.tracks) if (this.occ.get(id)?.own) n++;
        verdict = a.byText || (a.tracks.size > 0 && n * 2 >= a.tracks.size);
      }
      for (const id of a.tracks) {
        const o = this.occ.get(id)!;
        const t = this.ids.get(id);
        if (!t) continue;
        t.tagged.christmas = o.override ? o.override === 'christmas' : verdict || o.own;
        // A learned Christmas applies after the album verdict, and only where neither track nor album is overridden.
        t.christmas = t.tagged.christmas || (o.learned && !o.override && !a.override);
      }
    }
  }

  /** Rebuild everything from the database (streamed, one pass). */
  rebuild() {
    this.trustLearned = isTrusted(getLearnerState());
    this.tracks = [];
    this.ids = new Map();
    this.buf = new Float32Array(0);
    this.soundBuf = new Float32Array(0);
    this.dim = 0;
    this.cap = 0;
    this.occ = new Map();
    this.albums = new Map();
    const total = db.get<{ n: number }>("SELECT COUNT(*) n FROM items i WHERE i.type = 'track' AND EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)")?.n ?? 0;
    this.ensureCap(total + 16);
    for (const [r, online] of withTrackGenres(db.iterate<Row>(SQL))) { // online tags read per chunk of songs
      const idx = this.tracks.length;
      this.ensureCap(idx + 1);
      const t = this.put(r, idx, online);
      this.tracks.push(t);
      this.ids.set(t.id, t);
    }
    this.applyAlbumOccasions();
    this.version++;
  }

  /** Re-read just these ids: new ones are appended, changed ones updated in place, gone ones swap-removed. */
  reload(ids: string[]) {
    this.trustLearned = isTrusted(getLearnerState());
    const found = new Map<string, Row>();
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      for (const r of db.all<Row>(`${SQL} AND i.id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) found.set(r.id, r);
    }
    const online = loadTrackGenres([...found.keys()]);
    const touched = new Set<string>();
    for (const id of ids) {
      const r = found.get(id);
      const old = this.ids.get(id);
      const prev = this.occ.get(id)?.albumId;
      if (prev) {
        this.albums.get(prev)?.tracks.delete(id);
        touched.add(prev);
      }
      if (r?.album_id) touched.add(r.album_id);
      if (!r) this.occ.delete(id);
      if (r) {
        const idx = old ? old.idx : this.tracks.length;
        this.ensureCap(idx + 1);
        const t = this.put(r, idx, online.get(id));
        this.tracks[idx] = t;
        this.ids.set(id, t);
      } else if (old) {
        const last = this.tracks.length - 1;
        if (old.idx !== last) {
          const moved = this.tracks[last];
          if (this.dim && moved.hasTimbre) this.buf.copyWithin(old.idx * this.dim, last * this.dim, (last + 1) * this.dim);
          if (moved.hasSound) this.soundBuf.copyWithin(old.idx * SOUND_DIM, last * SOUND_DIM, (last + 1) * SOUND_DIM);
          moved.idx = old.idx;
          this.tracks[old.idx] = moved;
        }
        this.tracks.pop();
        this.ids.delete(id);
      }
    }
    this.applyAlbumOccasions(touched);
    this.version++;
  }
}

let map: FeatureMap | null = null;
let builtAt = 0;
let stale = false;
const dirty = new Set<string>();
/** A map older than this is rebuilt on next use (catches edits no hook sees). */
export const MAX_AGE_MS = 6 * 3600_000;
/** Clock, replaceable in tests. */
export const clock = { now: () => Date.now() };

/**
 * The feature map, built on first use; pending invalidations are applied first.
 * TrackFeatures objects are replaced when a track reloads and indexes shift when one is removed: callers must key
 * their caches on track id and `version`, not hold on to objects or idx across calls.
 */
export function getFeatureMap(): FeatureMap {
  if (!map || stale || clock.now() - builtAt > MAX_AGE_MS) {
    // Build aside and publish only on success, so a failed build is retried by the next call.
    const m = new FeatureMap();
    if (map) m.keepStylesOf(map);
    m.rebuild();
    if (map) m.version = map.version + 1;
    map = m;
    builtAt = clock.now();
    stale = false;
    dirty.clear();
  } else if (dirty.size) {
    const ids = [...dirty];
    if (ids.length > map.size * REBUILD_SHARE) {
      const m = new FeatureMap();
      m.keepStylesOf(map);
      m.rebuild();
      m.version = map.version + 1;
      map = m;
      builtAt = clock.now();
    } else {
      map.reload(ids);
    }
    for (const id of ids) dirty.delete(id); // only after success; ids invalidated meanwhile stay
  }
  return map;
}

let christmasIds: { map: FeatureMap; version: number; json: string } | null = null;

/**
 * The ids of the map's Christmas tracks as a JSON array, for SQL (`i.id IN (SELECT value FROM json_each(?))`): play
 * rules that name a Christmas tag mean these tracks. Built once per map version, not per query or row.
 */
export function christmasIdsJson(): string {
  const m = getFeatureMap();
  if (christmasIds?.map !== m || christmasIds.version !== m.version) {
    const ids: string[] = [];
    for (let i = 0; i < m.size; i++) if (m.at(i).christmas) ids.push(m.at(i).id);
    christmasIds = { map: m, version: m.version, json: JSON.stringify(ids) };
  }
  return christmasIds.json;
}

/** Mark tracks as added, changed or removed; the next getFeatureMap() reloads them. */
export function invalidate(itemIds: string[]): void {
  if (!map) return; // nothing built yet: the first build reads everything
  for (const id of itemIds) dirty.add(id);
}

/** Rebuild the whole map on next use: for changes that touch many tracks or are not tracked per id (album edits, library removal, scan end). */
export function refreshFeatureMap(): void {
  stale = true;
}

/** Build the map in the background after start-up so the first radio does not pay for it. */
export async function warmFeatureMap(): Promise<void> {
  await new Promise((r) => setImmediate(r));
  const t = performance.now();
  try {
    const m = getFeatureMap();
    log.info(`Feature map: ${m.size} tracks in ${Math.round(performance.now() - t)} ms`);
  } catch (e) {
    log.warn(`Feature map build failed (retried on first use): ${(e as Error).message}`);
  }
}

export type FamilySourceGroup = 'own' | 'online' | 'album' | 'artist' | 'learned' | 'none';
/**
 * For the evaluation script: how many tracks get their family from which source; MusicBrainz, Last.fm and ListenBrainz
 * count as 'online'. `withOnline` false resolves as if no online tags were stored. Reads the database, not the map.
 */
export function familySourceCounts(withOnline: boolean): Record<FamilySourceGroup, number> {
  const out: Record<FamilySourceGroup, number> = { own: 0, online: 0, album: 0, artist: 0, learned: 0, none: 0 };
  const trust = isTrusted(getLearnerState());
  for (const [r, stored] of withTrackGenres(db.iterate<Row>(SQL), withOnline)) {
    const s = resolveRow(r, stored, withOnline, trust).resolved.familySource;
    out[s === 'own' || s === 'album' || s === 'artist' || s === 'learned' ? s : s ? 'online' : 'none']++;
  }
  return out;
}
