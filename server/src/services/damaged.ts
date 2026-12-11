/**
 * Damaged tracks: a listener reports a track with one tap on Now Playing (optionally with a reason: stutters, skips,
 * cut off, won't play; once per track, a new report replaces the reason; pressing again cancels it), and admins get the list to clean up. "Find unreadable files" adds the tracks whose files
 * the scanner could not read (empty, or ffprobe found no audio). An admin may take a track off the list, or delete it:
 * its files are removed from disk (only files inside its library's folders), then the track, and its album and artist
 * when nothing is left in them, the way a library scan drops what is gone. A file that cannot be removed (read-only
 * share, permissions) keeps its track and is reported back.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DAMAGED_REASONS, type DamagedDeleteResult, type DamagedReason, type DamagedReport, type User } from '@mediamax/shared';
import { db } from '../db.js';
import { badRequest } from '../util/errors.js';
import { nowIso, parseJson } from '../util/misc.js';
import { assertCanSee, itemsByIds } from './items.js';
import { logActivity } from './activity.js';
import { invalidate as invalidateFeatures } from './music/featureMap.js';

/** Item types a report may name: playable leaves (a whole album is reported track by track). */
const LEAF_TYPES = ['track', 'episode', 'movie', 'video', 'bookpart', 'podcastepisode'];

export function reportDamaged(user: User, itemId: string, body: { reason?: unknown; note?: unknown }): { ok: true } {
  const row = assertCanSee(user, itemId);
  if (!LEAF_TYPES.includes(String(row.type))) throw badRequest('Only a track or another playable item can be reported');
  // One tap on Now Playing sends no reason; an unknown one is kept as "something else".
  const reason = body.reason == null ? 'reported' : DAMAGED_REASONS.includes(body.reason as DamagedReason) ? (body.reason as DamagedReason) : 'other';
  const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : null;
  db.run(
    `INSERT INTO damaged_reports (item_id, user_id, reason, note, reported_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET reason = excluded.reason, note = excluded.note, reported_at = excluded.reported_at
     WHERE damaged_reports.user_id IS excluded.user_id`,
    itemId, user.id, reason, note, nowIso());
  logActivity('media.damaged', `${user.displayName ?? user.username} reported "${row.title}" as damaged (${reason})`, { userId: user.id, userName: user.username, severity: 'warning' });
  return { ok: true };
}

/** Whether the caller has this item on the list (the button is lit, and a second press cancels it). */
export function damagedState(user: User, itemId: string): { reported: boolean; reason: DamagedReason | null } {
  const r = db.get<{ reason: DamagedReason; user_id: string | null }>('SELECT reason, user_id FROM damaged_reports WHERE item_id = ?', itemId);
  return { reported: !!r && r.user_id === user.id, reason: r?.reason ?? null };
}

/** Cancel a report pressed in error: the reporter's own (an admin may cancel any). */
export function cancelDamaged(user: User, itemId: string): { ok: true; removed: boolean } {
  assertCanSee(user, itemId);
  const r = user.isAdmin
    ? db.run('DELETE FROM damaged_reports WHERE item_id = ?', itemId)
    : db.run('DELETE FROM damaged_reports WHERE item_id = ? AND user_id = ?', itemId, user.id);
  return { ok: true, removed: Number(r.changes ?? 0) > 0 };
}

export function listDamaged(admin: User): DamagedReport[] {
  const rows = db.all<{ item_id: string; reason: DamagedReason; note: string | null; reported_at: string; who: string | null }>(
    'SELECT d.item_id, d.reason, d.note, d.reported_at, u.display_name who FROM damaged_reports d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.reported_at DESC');
  const items = new Map(itemsByIds(admin, rows.map((r) => r.item_id)).map((i) => [i.id, i]));
  const files = new Map<string, { path: string; size: number | null }[]>();
  for (const m of db.all<{ item_id: string; path: string | null; size: number | null }>(
    `SELECT item_id, path, size FROM media WHERE item_id IN (SELECT item_id FROM damaged_reports) AND path IS NOT NULL AND remote_url IS NULL`)) {
    const list = files.get(m.item_id) ?? [];
    list.push({ path: m.path!, size: m.size });
    files.set(m.item_id, list);
  }
  return rows.flatMap((r) => {
    const item = items.get(r.item_id);
    return item ? [{ item, reason: r.reason, note: r.note, reportedAt: r.reported_at, reportedBy: r.who, files: files.get(r.item_id) ?? [] }] : [];
  });
}

/** Add the tracks whose files the scanner could not read (empty, or no audio found) to the list; returns how many. */
export function findUnreadable(): { added: number } {
  const r = db.run(
    `INSERT OR IGNORE INTO damaged_reports (item_id, user_id, reason, note, reported_at)
     SELECT DISTINCT m.item_id, NULL, 'unreadable', NULL, ? FROM media m JOIN items i ON i.id = m.item_id
     WHERE i.type = 'track' AND m.path IS NOT NULL AND m.remote_url IS NULL
       AND (m.size = 0 OR (m.probed_at IS NULL AND m.video_codec IS NULL AND (m.audio IS NULL OR m.audio = '[]')))`,
    nowIso());
  return { added: Number(r.changes ?? 0) };
}

export function dismissDamaged(itemIds: unknown): { ok: true } {
  for (const id of cleanIds(itemIds)) db.run('DELETE FROM damaged_reports WHERE item_id = ?', id);
  return { ok: true };
}

function cleanIds(v: unknown): string[] {
  if (!Array.isArray(v)) throw badRequest('itemIds must be a list');
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 100))].slice(0, 500);
}

const inside = (file: string, root: string) => {
  const f = path.resolve(file);
  const r = path.resolve(root);
  return f.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
};

/**
 * Delete listed tracks: their files from disk, then the items. Only items on the list can be deleted, and only files
 * inside one of the item's library folders are touched.
 */
export async function deleteDamaged(admin: User, itemIds: unknown): Promise<DamagedDeleteResult> {
  const ids = cleanIds(itemIds);
  const out: DamagedDeleteResult = { deleted: [], failed: [] };
  for (const id of ids) {
    const row = db.get<{ id: string; title: string; library_id: string; parent_id: string | null; grandparent_id: string | null; paths: string | null }>(
      `SELECT i.id, i.title, i.library_id, i.parent_id, i.grandparent_id, l.paths FROM damaged_reports d JOIN items i ON i.id = d.item_id
       LEFT JOIN libraries l ON l.id = i.library_id WHERE d.item_id = ?`, id);
    if (!row) {
      out.failed.push({ itemId: id, title: id, error: 'Not on the damaged list' });
      continue;
    }
    const roots = parseJson<string[]>(row.paths, []);
    const media = db.all<{ id: string; path: string | null; remote_url: string | null }>('SELECT id, path, remote_url FROM media WHERE item_id = ?', id);
    const outside = media.find((m) => m.path && !m.remote_url && !roots.some((r) => inside(m.path!, r)));
    if (outside) {
      out.failed.push({ itemId: id, title: row.title, error: `The file is outside the library's folders: ${outside.path}` });
      continue;
    }
    let error: string | null = null;
    for (const m of media) {
      if (!m.path || m.remote_url) continue;
      try {
        await fs.promises.rm(m.path);
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') continue; // already gone
        error = code === 'EROFS' ? 'The library folder is read-only' : code === 'EACCES' || code === 'EPERM' ? 'The server may not delete this file (permissions)' : (e as Error).message;
        break;
      }
    }
    if (error) {
      out.failed.push({ itemId: id, title: row.title, error });
      continue;
    }
    db.tx(() => {
      db.run('DELETE FROM media WHERE item_id = ?', id);
      db.run('DELETE FROM items WHERE id = ?', id);
      // Its album and artist when nothing is left in them (as a scan does).
      for (const parent of [row.parent_id, row.grandparent_id]) {
        if (parent) db.run(`DELETE FROM items WHERE id = ? AND type IN ('album','season','audiobook','artist','show') AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id OR c.grandparent_id = items.id)`, parent);
      }
    });
    invalidateFeatures([id]);
    out.deleted.push(id);
    logActivity('media.deleted', `${admin.displayName ?? admin.username} deleted damaged "${row.title}"`, { userId: admin.id, userName: admin.username, severity: 'warning' });
  }
  return out;
}
