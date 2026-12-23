/**
 * Which file of a title a request about the title means. Subtitles, trick pictures and sound belong to one file, and the
 * app may be playing another one than the main (widest) file: then it names it.
 */
import { db, type Row } from '../db.js';
import { notFound } from '../util/errors.js';

/** The row a request about a title means: the named file (404 when it isn't one of the title's), else the widest, as before. `localOnly`: only files on this server. */
export function playedMedia(itemId: string, mediaId: string | null | undefined, o: { localOnly?: boolean } = {}): Row | undefined {
  const local = o.localOnly ? "AND path IS NOT NULL AND path NOT LIKE 'http%'" : '';
  if (!mediaId) return db.get(`SELECT * FROM media WHERE item_id = ? ${local} ORDER BY COALESCE(width,0) DESC LIMIT 1`, itemId);
  if (!db.get('SELECT 1 FROM media WHERE id = ? AND item_id = ?', mediaId, itemId)) throw notFound('Media not found');
  return db.get(`SELECT * FROM media WHERE id = ? ${local}`, mediaId);
}
