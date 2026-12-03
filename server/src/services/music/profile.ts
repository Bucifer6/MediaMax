/**
 * Listening profile: what a person has been playing lately, as decayed weights per track / artist / genre plus
 * the average sound (timbre centroid). Pure computation over two small queries; callers cache if they need to.
 */
import { db } from '../../db.js';
import { getFeatureMap } from './featureMap.js';

export interface ListeningProfile {
  plays: Map<string, { count: number; weight: number; last: number }>;
  artists: Map<string, number>;
  genres: Map<number, number>;
  centroid: Float32Array | null;
  liked: Set<string>;
  skipped: Map<string, number>;
  totalPlays: number;
}

const DAY = 86400000;
/** Plays older than this many days are not in the profile. */
export const WINDOW_DAYS = 90;
const HALF_LIFE_DAYS = 30;
const SKIP_DAYS = 60;
/** Shorter plays (when the length is known) don't count. */
export const MIN_PLAY_MS = 30_000;
const DJ_FACTOR = 0.5;
const LIKE_ARTIST = 3;
const LIKE_GENRE = 2;

export function listeningProfile(userId: string, now: number = Date.now()): ListeningProfile {
  const map = getFeatureMap();
  const plays = new Map<string, { count: number; weight: number; last: number }>();
  const artists = new Map<string, number>();
  const genres = new Map<number, number>();
  const liked = new Set<string>();
  const skipped = new Map<string, number>();
  let totalPlays = 0;
  let sum: Float32Array | null = null;
  let sumW = 0;

  const rows = db.all<{ item_id: string; started_at: string; source: string | null }>(
    `SELECT p.item_id, p.started_at, p.source FROM play_history p JOIN items i ON i.id = p.item_id
     WHERE p.user_id = ? AND i.type = 'track' AND p.started_at >= ? AND (p.duration_ms IS NULL OR p.duration_ms >= ?)`,
    userId, new Date(now - WINDOW_DAYS * DAY).toISOString(), MIN_PLAY_MS);
  for (const r of rows) {
    const at = Date.parse(r.started_at);
    if (!Number.isFinite(at) || at > now) continue;
    const w = Math.pow(0.5, (now - at) / DAY / HALF_LIFE_DAYS) * (r.source === 'yourdj' ? DJ_FACTOR : 1);
    totalPlays++;
    const e = plays.get(r.item_id);
    if (e) {
      e.count++;
      e.weight += w;
      e.last = Math.max(e.last, at);
    } else plays.set(r.item_id, { count: 1, weight: w, last: at });
    const f = map.byId(r.item_id);
    if (!f) continue;
    if (f.artistId) artists.set(f.artistId, (artists.get(f.artistId) ?? 0) + w);
    for (const g of f.genres) genres.set(g, (genres.get(g) ?? 0) + w);
    const t = map.timbre(f.idx);
    if (t) {
      if (!sum) sum = new Float32Array(t.length);
      for (let i = 0; i < t.length; i++) sum[i] += t[i] * w;
      sumW += w;
    }
  }

  for (const r of db.all<{ item_id: string }>(
    "SELECT d.item_id FROM user_data d JOIN items i ON i.id = d.item_id WHERE d.user_id = ? AND d.favorite = 1 AND i.type = 'track'", userId)) {
    liked.add(r.item_id);
    const f = map.byId(r.item_id);
    if (!f) continue;
    if (f.artistId) artists.set(f.artistId, (artists.get(f.artistId) ?? 0) + LIKE_ARTIST);
    for (const g of f.genres) genres.set(g, (genres.get(g) ?? 0) + LIKE_GENRE);
  }

  for (const r of db.all<{ item_id: string; n: number }>(
    `SELECT f.item_id, COUNT(*) n FROM dj_feedback f JOIN items i ON i.id = f.item_id
     WHERE f.user_id = ? AND f.kind = 'skip' AND f.at > ? AND i.type = 'track' GROUP BY f.item_id`,
    userId, new Date(now - SKIP_DAYS * DAY).toISOString())) skipped.set(r.item_id, r.n);

  let centroid: Float32Array | null = null;
  if (sum && sumW > 0) {
    let n = 0;
    for (let i = 0; i < sum.length; i++) n += sum[i] * sum[i];
    n = Math.sqrt(n);
    if (n > 0) {
      for (let i = 0; i < sum.length; i++) sum[i] /= n;
      centroid = sum;
    }
  }
  return { plays, artists, genres, centroid, liked, skipped, totalPlays };
}
