import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { getMetadataSettings } from '../metadata/config.js';
import { countFailure, newCallStats, type CallStats } from './callStats.js';
import { linkToLibrary, similarArtistScores } from './musicbrainz.js';
import { getMusicSettings } from './settings.js';
import { isMbid } from './tags.js';

/**
 * Similar artists for the picker: ListenBrainz labs similar artists of each library artist with a MusicBrainz id,
 * linked to library artists, stored in artist_similarity as 0-1 scores (both ways). Only the artist's MBID goes out.
 * Each artist's check is remembered in recognition_checks (source 'similar-artists', ref = its MBID) for a week.
 */

const log = logger('artist-similarity');

const SOURCE = 'similar-artists';
const SERVICE = 'listenbrainzLabs';
const RECHECK_MS = 7 * 86400_000;
const MAX_CONSECUTIVE_ERRORS = 5;
const AFFINITY_CACHE_MAX = 200;

/** Seed artist ids (sorted, joined) -> affinity map; cleared by refreshArtistSimilarity. */
const affinityCache = new Map<string, Map<string, number>>();

/**
 * Refresh the similar artists of up to `limit` library artists whose check is missing, over a week old, or made for
 * another MBID than the artist has now. Gated like MusicBrainz (and recognition). Returns how many artists got links;
 * failed calls are counted in `stats` (busy or failed, under 'listenbrainzLabs'), and the labs service is given up on
 * after 5 failures in a row. An artist whose call failed has no check stored, so it is asked again next run.
 */
export async function refreshArtistSimilarity(progress: (p: number) => void, limit = 300, stats: CallStats = newCallStats()): Promise<number> {
  if (!getMusicSettings().recognition.enabled || !getMetadataSettings().providers.musicbrainz?.enabled) {
    affinityCache.clear();
    return 0;
  }
  const mbidSql = "json_extract(i.external_ids, '$.musicbrainzArtist')";
  const rows = db.all<{ id: string; mbid: string }>(`SELECT i.id, ${mbidSql} AS mbid FROM items i
    LEFT JOIN recognition_checks c ON c.item_id = i.id AND c.source = '${SOURCE}'
    WHERE i.type = 'artist' AND ${mbidSql} IS NOT NULL AND (c.item_id IS NULL OR c.checked_at < ? OR c.ref IS NOT ${mbidSql})
    ORDER BY COALESCE(c.checked_at, 0) LIMIT ?`, Date.now() - RECHECK_MS, limit);
  let linked = 0;
  let fails = 0;
  let busyFails = 0;
  try {
    for (let i = 0; i < rows.length && fails < MAX_CONSECUTIVE_ERRORS; i++) {
      const a = rows[i];
      let scores: Awaited<ReturnType<typeof similarArtistScores>> | undefined;
      if (!isMbid(a.mbid)) scores = []; // nothing to look it up by
      else {
        try {
          scores = await similarArtistScores(a.mbid);
          fails = busyFails = 0;
        } catch (e) {
          const busy = countFailure(stats, SERVICE, e);
          log.debug(`similar artists of ${a.mbid}: ${(e as Error).message}`);
          busyFails = busy ? busyFails + 1 : 0;
          if (++fails >= MAX_CONSECUTIVE_ERRORS) {
            if (busyFails >= fails) log.info(`${SERVICE}: busy, skipped for the rest of this run (asked again next run)`);
            else log.warn(`${SERVICE}: ${MAX_CONSECUTIVE_ERRORS} errors in a row, skipped for the rest of this run`);
          }
        }
      }
      if (scores && store(a.id, a.mbid, scores)) linked++;
      progress((100 * (i + 1)) / rows.length);
    }
  } finally {
    affinityCache.clear();
  }
  return linked;
}

/**
 * Replace an artist's similar artists with the linked ones (score / the list's top score), each also at least as
 * similar the other way, and record the check. False when nothing was linked or the artist is gone.
 */
function store(artistId: string, mbid: string, scores: { mbid: string; name: string; score: number }[]): boolean {
  const max = Math.max(0, ...scores.map((s) => s.score));
  const links = new Map<string, number>();
  if (max > 0) {
    const found = linkToLibrary(null, scores.map((s) => ({ name: s.name, mbid: s.mbid, itemId: null, posterUrl: null, detail: null })));
    found.forEach((r, i) => {
      if (!r.itemId || r.itemId === artistId) return;
      const score = scores[i].score / max;
      if (score > (links.get(r.itemId) ?? 0)) links.set(r.itemId, score);
    });
  }
  return db.tx(() => {
    if (!db.get('SELECT 1 FROM items WHERE id = ?', artistId)) return false; // removed during the run
    db.run('DELETE FROM artist_similarity WHERE artist_id = ?', artistId);
    const upsert = `INSERT INTO artist_similarity (artist_id, similar_id, score) VALUES (?, ?, ?)
      ON CONFLICT (artist_id, similar_id) DO UPDATE SET score = MAX(score, excluded.score)`;
    for (const [id, score] of links) {
      db.run(upsert, artistId, id, score);
      db.run(upsert, id, artistId, score);
    }
    db.run('INSERT OR REPLACE INTO recognition_checks (item_id, source, checked_at, ref) VALUES (?, ?, ?, ?)', artistId, SOURCE, Date.now(), mbid);
    return links.size > 0;
  });
}

/** Each library artist's highest similarity (0-1) to any of the seed artists, either way round. Cached. */
export function artistAffinity(seedArtistIds: Set<string>): Map<string, number> {
  const seeds = [...seedArtistIds].sort();
  const key = seeds.join('\n');
  let out = affinityCache.get(key);
  if (out) return out;
  out = new Map();
  if (seeds.length) {
    const q = seeds.map(() => '?').join(',');
    for (const r of db.iterate<{ id: string; score: number }>(`SELECT similar_id id, score FROM artist_similarity WHERE artist_id IN (${q})
      UNION ALL SELECT artist_id id, score FROM artist_similarity WHERE similar_id IN (${q})`, ...seeds, ...seeds)) {
      if (r.score > (out.get(r.id) ?? 0)) out.set(r.id, r.score);
    }
  }
  if (affinityCache.size >= AFFINITY_CACHE_MAX) affinityCache.clear();
  affinityCache.set(key, out);
  return out;
}
