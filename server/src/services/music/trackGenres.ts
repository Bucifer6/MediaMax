import { db } from '../../db.js';
import { isChristmasTag, resolveStyle, splitTag, type Family } from './genres.js';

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

/** Blend per-source tags into weighted canonical styles for one song. */
export function resolveTrackStyles(input: { sources: SourceTags[]; locked?: boolean }): ResolvedStyles {
  const sources = input.locked ? input.sources.filter((s) => s.source === 'own') : input.sources;
  const weights = new Map<string, { family: Family | null; weight: number; own: boolean; by: Map<GenreSource, number> }>();
  let christmas = false;

  for (const { source, tags } of sources) {
    const parts: { style: string; family: Family | null; count: number | null }[] = [];
    for (const t of tags) {
      const count = typeof t.count === 'number' && t.count > 0 ? t.count : null;
      for (const name of ONLINE.has(source) ? [t.name.trim()] : splitTag(t.name)) {
        if (!name) continue;
        const xmas = isChristmasTag(name);
        const info = resolveStyle(name);
        if (ONLINE.has(source) && !info.family && !xmas) continue;
        if (xmas && TRACK_LEVEL.has(source)) christmas = true;
        parts.push({ ...info, count });
      }
    }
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

/** Replace one online source's raw tags for a song. Does nothing when the song no longer exists. */
export function saveTrackGenres(itemId: string, source: 'musicbrainz' | 'lastfm' | 'listenbrainz', tags: { name: string; count?: number }[]): void {
  db.tx(() => {
    if (!db.get('SELECT 1 FROM items WHERE id = ?', itemId)) return;
    db.run('DELETE FROM track_genres WHERE item_id = ? AND source = ?', itemId, source);
    for (const t of tags) {
      const name = t.name.trim();
      if (name) db.run('INSERT OR REPLACE INTO track_genres (item_id, source, tag, count) VALUES (?, ?, ?, ?)', itemId, source, name, t.count ?? null);
    }
  });
}

interface Row { item_id: string; source: string; tag: string; count: number | null }
/** Stored online tags grouped by song and source; all songs when no ids are given. */
export function loadTrackGenres(ids?: string[]): Map<string, SourceTags[]> {
  const out = new Map<string, SourceTags[]>();
  const add = (r: Row) => {
    let list = out.get(r.item_id);
    if (!list) out.set(r.item_id, (list = []));
    let s = list.find((x) => x.source === r.source);
    if (!s) list.push((s = { source: r.source as GenreSource, tags: [] }));
    s.tags.push(r.count == null ? { name: r.tag } : { name: r.tag, count: r.count });
  };
  if (!ids) { for (const r of db.all<Row>('SELECT item_id, source, tag, count FROM track_genres ORDER BY item_id, source, tag')) add(r); return out; }
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const q = chunk.map(() => '?').join(',');
    for (const r of db.all<Row>(`SELECT item_id, source, tag, count FROM track_genres WHERE item_id IN (${q}) ORDER BY item_id, source, tag`, ...chunk)) add(r);
  }
  return out;
}
