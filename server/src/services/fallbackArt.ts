/**
 * Artwork for titles that have none: a movie or video whose metadata found no poster (or that has no metadata
 * provider at all) gets a frame from the file as its backdrop and a poster drawn from that frame with its title and
 * year; a show without a poster gets one drawn from its first episode's still. Kept in `items.extra.fallbackArt`
 * (never in the poster / backdrop columns), so the metadata and its retries see the title as still missing artwork
 * and real artwork replaces the fallback as soon as it arrives (items.ts rowToItem uses it only when there is none).
 * Run by the `episode-thumbnails` task (a disk task: it reads the media files).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { VideoRangeInfo } from '@mediamax/shared';
import { db } from '../db.js';
import { parseJson } from '../util/misc.js';
import { logger } from '../util/log.js';
import { registerImage, resolveImage } from './images.js';
import { tmdbEnabled } from './metadata/tmdb.js';
import { FALLBACK_ART_DIR, framePoster } from './music/covers.js';

const log = logger('fallback-art');
const PER_RUN = 500;

type Grab = (file: string, atSec: number, dest: string, range: VideoRangeInfo | null) => Promise<boolean>;

function setFallback(id: string, art: { poster?: string | null; backdrop?: string | null }) {
  const extra = parseJson<Record<string, unknown>>(db.get<{ extra: string | null }>('SELECT extra FROM items WHERE id = ?', id)?.extra, {});
  const next = { ...((extra.fallbackArt as Record<string, string>) ?? {}) };
  if (art.poster) next.poster = art.poster;
  if (art.backdrop) next.backdrop = art.backdrop;
  extra.fallbackArt = next;
  db.run('UPDATE items SET extra = ? WHERE id = ?', JSON.stringify(extra), id);
}

/**
 * Movies and standalone videos without a poster whose metadata is settled (fetched without a poster, a library that
 * fetches none, or no TMDB key), and shows without a poster: draw their fallback art. `filter`: the disk-friendly
 * filter (only files on disks that may be read now). Returns how many titles got art.
 */
export async function fillFallbackArt(grab: Grab, filter?: ((p: string) => boolean) | null, progress?: (done: number, total: number) => void): Promise<number> {
  const noTmdb = tmdbEnabled() ? 0 : 1;
  const videos = db.all<{ id: string; title: string; year: number | null; path: string; duration_ms: number; video_range: string | null }>(
    `SELECT i.id, i.title, i.year, m.path, m.duration_ms, m.video_range FROM items i JOIN media m ON m.item_id = i.id JOIN libraries l ON l.id = i.library_id
     WHERE (i.type = 'movie' OR (i.type = 'video' AND i.parent_id IS NULL)) AND i.poster IS NULL
       AND json_extract(i.extra, '$.fallbackArt.poster') IS NULL AND m.path IS NOT NULL AND m.duration_ms > 0
       AND (i.type = 'video' OR l.fetch_metadata = 0 OR i.metadata_fetched_at IS NOT NULL OR ${noTmdb} = 1)
     GROUP BY i.id LIMIT ${PER_RUN}`).filter((r) => !filter || filter(r.path));
  const shows = db.all<{ id: string; title: string; year: number | null; thumb: string }>(
    `SELECT s.id, s.title, s.year, (SELECT e.thumb FROM items e WHERE e.grandparent_id = s.id AND e.type = 'episode' AND e.thumb IS NOT NULL
       ORDER BY e.parent_idx, e.idx LIMIT 1) thumb
     FROM items s JOIN libraries l ON l.id = s.library_id
     WHERE s.type = 'show' AND s.poster IS NULL AND json_extract(s.extra, '$.fallbackArt.poster') IS NULL
       AND (l.fetch_metadata = 0 OR s.metadata_fetched_at IS NOT NULL OR ${noTmdb} = 1) LIMIT ${PER_RUN}`).filter((r) => r.thumb);
  const total = videos.length + shows.length;
  const dir = FALLBACK_ART_DIR();
  fs.mkdirSync(dir, { recursive: true });
  let done = 0;
  let made = 0;
  for (const r of videos) {
    const frame = path.join(dir, `${r.id.replace(/[^\w-]/g, '_')}-frame.jpg`);
    // 20 % in: past opening logos and black, before the credits.
    if (fs.existsSync(frame) || (await grab(r.path, Math.round((r.duration_ms / 1000) * 0.2), frame, parseJson<VideoRangeInfo | null>(r.video_range, null)))) {
      const poster = await framePoster(frame, r.title, r.year);
      setFallback(r.id, { poster, backdrop: registerImage(frame) });
      if (poster) made++;
    }
    progress?.(++done, total);
  }
  for (const s of shows) {
    try {
      const still = await resolveImage(s.thumb);
      const poster = await framePoster(still.path, s.title, s.year);
      if (poster) {
        setFallback(s.id, { poster, backdrop: s.thumb });
        made++;
      }
    } catch (e) {
      log.debug(`No fallback poster for ${s.title}`, (e as Error).message);
    }
    progress?.(++done, total);
  }
  if (made) log.info(`Drew fallback artwork for ${made} title(s) without any`);
  return made;
}
