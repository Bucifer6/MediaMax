/** Jellyfin apps: Vibe's trickplay sprite sheets as Jellyfin's `Trickplay` map (nothing new is generated). */
import { db } from '../../../db.js';
import { trickplayInfo } from '../../trickplay.js';
import type { JfQuery } from '../../../routes/jellyfin/router.js';
import { toGuid } from '../ids.js';

interface JfTrickplayInfo {
  Width: number;
  Height: number;
  TileWidth: number;
  TileHeight: number;
  ThumbnailCount: number;
  Interval: number;
  Bandwidth: number;
}

/**
 * `MediaSource.Id` → width → sheet description, for each media file with sheets; undefined when none has any.
 * Vibe makes one width per file, with `columns × rows` thumbnails per JPEG sheet.
 */
export function trickplayDto(mediaIds: string[]): Record<string, Record<string, JfTrickplayInfo>> | undefined {
  let out: Record<string, Record<string, JfTrickplayInfo>> | undefined;
  for (const id of mediaIds) {
    const t = trickplayInfo(id, '');
    if (!t) continue;
    (out ??= {})[toGuid('media', id)] = {
      [String(t.width)]: {
        Width: t.width, Height: t.height, TileWidth: t.columns, TileHeight: t.rows, ThumbnailCount: t.count, Interval: t.intervalMs, Bandwidth: 0,
      },
    };
  }
  return out;
}

/** Media ids per item (items that already passed the access rules), ordered as `getItem` orders media. */
export function mediaIdsByItem(itemIds: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!itemIds.length) return out;
  const rows = db.all<{ id: string; item_id: string }>(
    'SELECT id, item_id FROM media WHERE item_id IN (SELECT value FROM json_each(?)) ORDER BY COALESCE(width, 0) DESC',
    JSON.stringify(itemIds));
  for (const r of rows) {
    const list = out.get(r.item_id);
    if (list) list.push(r.id);
    else out.set(r.item_id, [r.id]);
  }
  return out;
}

/** Whether a list request names `Trickplay` in `Fields` (any case). */
export const wantsTrickplay = (q: JfQuery): boolean => q.list('fields').some((f) => f.toLowerCase() === 'trickplay');
