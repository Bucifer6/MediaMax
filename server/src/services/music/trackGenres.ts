import { db } from '../../db.js';
import { isChristmasTag, resolveStyle, splitTag, type Family } from './genres.js';
import { christmasOnlineTag } from './occasion.js';

/** Where a song's genre tags came from. 'learned' is reserved for stage 2 and never written here. */
export type GenreSource = 'own' | 'musicbrainz' | 'lastfm' | 'listenbrainz' | 'album' | 'artist' | 'learned';
export interface SourceTags { source: GenreSource; tags: { name: string; count?: number }[] }
export interface ResolvedStyles {
  styles: { style: string; family: Family | null; weight: number }[];
  family: Family | null;
  /** The source that weighs most in the style that decided `family` (null when there is no family). */
  familySource: GenreSource | null;
  christmas: boolean;
}

export const SOURCE_WEIGHT: Record<GenreSource, number> = {
  own: 1.0, musicbrainz: 0.8, lastfm: 0.7, listenbrainz: 0.6, album: 0.45, artist: 0.3, learned: 0.25,
};

const ONLINE: ReadonlySet<GenreSource> = new Set(['musicbrainz', 'lastfm', 'listenbrainz']);
/** Sources about the song itself; artist and album genres never make a song Christmas. */
const TRACK_LEVEL: ReadonlySet<GenreSource> = new Set(['own', 'musicbrainz', 'lastfm', 'listenbrainz']);
const MAX_STYLES = 6;
const MIN_RELATIVE = 0.25;
/**
 * An online source makes a song Christmas only when its whole-word Christmas tags carry at least this share of the
 * source's total tag count (an equal share per tag when counts are missing): a low-count tail tag is noise.
 */
export const ONLINE_CHRISTMAS_MIN_SHARE = 0.2;
/** Tags kept per online source and song (heaviest first): Last.fm sends up to 100, and its tail is noise. */
export const MAX_TAGS_PER_SOURCE = 20;

/**
 * Online tag text -> its style and whether it says Christmas. Crowd tags repeat across a library ("rock", "seen live"),
 * so a full rebuild resolves each distinct tag once. Cleared when it grows past ONLINE_MEMO_MAX.
 */
const onlineMemo = new Map<string, { info: { style: string; family: Family | null }; xmas: boolean }>();
const ONLINE_MEMO_MAX = 50_000;
function onlineTag(name: string) {
  let hit = onlineMemo.get(name);
  if (!hit) {
    if (onlineMemo.size >= ONLINE_MEMO_MAX) onlineMemo.clear();
    onlineMemo.set(name, (hit = { info: resolveStyle(name), xmas: christmasOnlineTag(name) }));
  }
  return hit;
}

const countOf = (t: { count?: number }) => (typeof t.count === 'number' && t.count > 0 ? t.count : null);

/** Blend per-source tags into weighted canonical styles for one song. */
export function resolveTrackStyles(input: { sources: SourceTags[]; locked?: boolean }): ResolvedStyles {
  const sources = input.locked ? input.sources.filter((s) => s.source === 'own') : input.sources;
  const weights = new Map<string, { family: Family | null; weight: number; own: boolean; by: Map<GenreSource, number> }>();
  let christmas = false;

  for (const { source, tags } of sources) {
    const online = ONLINE.has(source);
    const parts: { style: string; family: Family | null; count: number | null }[] = [];
    // Online: the share of this source's whole tag count held by its Christmas tags (equal shares without counts).
    const allCounted = online && tags.every((t) => countOf(t) != null);
    let tagTotal = 0, xmasTotal = 0;
    for (const t of tags) {
      const count = countOf(t);
      for (const name of online ? [t.name.trim()] : splitTag(t.name)) {
        if (!name) continue;
        const { info, xmas } = online ? onlineTag(name) : { info: resolveStyle(name), xmas: isChristmasTag(name) };
        if (online) {
          const w = allCounted ? count! : 1;
          tagTotal += w;
          if (xmas) xmasTotal += w;
        } else if (xmas && TRACK_LEVEL.has(source)) christmas = true;
        if (online && !info.family && !xmas) continue;
        parts.push({ ...info, count });
      }
    }
    if (online && TRACK_LEVEL.has(source) && xmasTotal > 0 && xmasTotal >= ONLINE_CHRISTMAS_MIN_SHARE * tagTotal) christmas = true;
    if (!parts.length) continue;
    const useCounts = parts.every((p) => p.count != null);
    const total = useCounts ? parts.reduce((a, p) => a + p.count!, 0) : parts.length;
    for (const p of parts) {
      const share = SOURCE_WEIGHT[source] * (useCounts ? p.count! : 1) / total;
      const cur = weights.get(p.style);
      if (cur) { cur.weight += share; cur.own ||= source === 'own'; }
      else weights.set(p.style, { family: p.family, weight: share, own: source === 'own', by: new Map() });
      const by = weights.get(p.style)!.by;
      by.set(source, (by.get(source) ?? 0) + share);
    }
  }

  const all = [...weights].map(([style, v]) => ({ style, ...v })).sort((a, b) => b.weight - a.weight);
  const top = all[0]?.weight ?? 0;
  const kept = all.filter((s, i) => s.own || (i < MAX_STYLES && s.weight >= MIN_RELATIVE * top));
  const sum = kept.reduce((a, s) => a + s.weight, 0);
  const styles = kept.map((s) => ({ style: s.style, family: s.family, weight: s.weight / sum }));
  const decider = kept.find((s) => s.family);
  const familySource = decider ? [...decider.by].reduce((a, b) => (b[1] > a[1] ? b : a))[0] : null;
  return { styles, family: decider?.family ?? null, familySource, christmas };
}

/** Replace one online source's raw tags for a song, keeping its 20 heaviest. Does nothing when the song no longer exists. */
export function saveTrackGenres(itemId: string, source: 'musicbrainz' | 'lastfm' | 'listenbrainz', tags: { name: string; count?: number }[]): void {
  const seen = new Set<string>();
  const keep: { name: string; count: number | null }[] = [];
  // Array.prototype.sort is stable, so equal counts keep the service's order.
  for (const t of [...tags].sort((a, b) => (countOf(b) ?? 0) - (countOf(a) ?? 0))) {
    const name = t.name.trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    keep.push({ name, count: t.count ?? null });
    if (keep.length >= MAX_TAGS_PER_SOURCE) break;
  }
  db.tx(() => {
    if (!db.get('SELECT 1 FROM items WHERE id = ?', itemId)) return;
    db.run('DELETE FROM track_genres WHERE item_id = ? AND source = ?', itemId, source);
    for (const t of keep) db.run('INSERT OR REPLACE INTO track_genres (item_id, source, tag, count) VALUES (?, ?, ?, ?)', itemId, source, t.name, t.count);
  });
}

interface Row { item_id: string; source: string; tags: string }
// One row per song and source, its tags heaviest first as JSON ([[tag, count], ...]): reading one row per tag cost
// about twice as much on a full rebuild. Rows stored before the 20-tag cap existed are cut to the same 20 here.
const SELECT = `SELECT item_id, source, json_group_array(json_array(tag, count) ORDER BY count DESC, rowid) tags FROM track_genres`;
const CHUNK = 500;

function group(rows: Iterable<Row>, out: Map<string, SourceTags[]>): void {
  for (const r of rows) {
    let list = out.get(r.item_id);
    if (!list) out.set(r.item_id, (list = []));
    const tags = (JSON.parse(r.tags) as [string, number | null][]).slice(0, MAX_TAGS_PER_SOURCE);
    list.push({ source: r.source as GenreSource, tags: tags.map(([name, count]) => (count == null ? { name } : { name, count })) });
  }
}

/** Stored online tags (at most 20 per source) grouped by song and source; all songs when no ids are given. */
export function loadTrackGenres(ids?: string[]): Map<string, SourceTags[]> {
  const out = new Map<string, SourceTags[]>();
  if (!ids) { group(db.iterate<Row>(`${SELECT} GROUP BY item_id, source`), out); return out; }
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    group(db.iterate<Row>(`${SELECT} WHERE item_id IN (${chunk.map(() => '?').join(',')}) GROUP BY item_id, source`, ...chunk), out);
  }
  return out;
}

/**
 * Pair each row with its song's stored online tags, reading them one chunk of songs at a time, so a full rebuild never
 * holds the whole library's tags at once. With `read` false every row is paired with no tags and nothing is read.
 */
export function* withTrackGenres<T extends { id: string }>(rows: Iterable<T>, read = true, chunkSize = CHUNK): Generator<[T, SourceTags[] | undefined]> {
  let buf: T[] = [];
  const flush = function* () {
    const online = read ? loadTrackGenres(buf.map((r) => r.id)) : null;
    for (const r of buf) yield [r, online?.get(r.id)] as [T, SourceTags[] | undefined];
    buf = [];
  };
  for (const r of rows) {
    buf.push(r);
    if (buf.length >= chunkSize) yield* flush();
  }
  if (buf.length) yield* flush();
}
