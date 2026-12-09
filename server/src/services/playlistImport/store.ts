// What a playlist import remembers: source playlist → MediaMax playlist (with the tracks already added, so a
// re-import only tops up), and each user's last job result.
import type { PlaylistImportJob, PlaylistImportSource } from '@mediamax/shared';
import { db } from '../../db.js';
import { getKv, setKv } from '../settings.js';
import { nowIso } from '../../util/misc.js';

/** The earlier import of this source playlist, or null when there is none or its MediaMax playlist was deleted. */
export function findImport(userId: string, source: PlaylistImportSource, sourceId: string): { id: number; playlistId: string } | null {
  const r = db.get<{ id: number; playlist_id: string }>(
    `SELECT pi.id, pi.playlist_id FROM playlist_imports pi JOIN items i ON i.id = pi.playlist_id AND i.type = 'playlist'
     WHERE pi.user_id = ? AND pi.source = ? AND pi.source_id = ?`, userId, source, sourceId);
  return r ? { id: r.id, playlistId: r.playlist_id } : null;
}

/**
 * Remember (or repoint) the import of a source playlist; returns its import id. Pointing it at a different MediaMax
 * playlist (the old one was deleted) forgets the tracks added so far: the new playlist starts empty.
 */
export function recordImport(userId: string, source: PlaylistImportSource, sourceId: string, playlistId: string): number {
  const now = nowIso();
  return db.tx(() => {
    const prev = db.get<{ id: number; playlist_id: string }>('SELECT id, playlist_id FROM playlist_imports WHERE user_id = ? AND source = ? AND source_id = ?', userId, source, sourceId);
    if (!prev) return Number(db.run('INSERT INTO playlist_imports (user_id, source, source_id, playlist_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', userId, source, sourceId, playlistId, now, now).lastInsertRowid);
    if (prev.playlist_id !== playlistId) db.run('DELETE FROM playlist_import_keys WHERE import_id = ?', prev.id);
    db.run('UPDATE playlist_imports SET playlist_id = ?, updated_at = ? WHERE id = ?', playlistId, now, prev.id);
    return prev.id;
  });
}

export function addedKeys(importId: number): Set<string> {
  return new Set(db.all<{ key: string }>('SELECT key FROM playlist_import_keys WHERE import_id = ?', importId).map((r) => r.key));
}

export function markAdded(importId: number, keys: string[]): void {
  db.tx(() => {
    for (const k of keys) db.run('INSERT OR IGNORE INTO playlist_import_keys (import_id, key) VALUES (?, ?)', importId, k);
  });
}

const lastKey = (userId: string) => `playlistImport:last:${userId}`;
const rowsKey = (userId: string) => `playlistImport:lastRows:${userId}`;
export const saveLastJob = (userId: string, job: PlaylistImportJob): void => setKv(lastKey(userId), job);
export const lastJob = (userId: string): PlaylistImportJob | null => getKv<PlaylistImportJob | null>(lastKey(userId), null);

/**
 * The last job's full "check" and "missing" lists, as CSV rows (playlist, status, artist, title, album), kept apart
 * from the job (which carries the first 100 of each) and read only by the CSV download. `dropped`: rows over the cap.
 */
export interface ImportRows { rows: string[][]; dropped: number }
export const saveLastRows = (userId: string, rows: ImportRows): void => setKv(rowsKey(userId), rows);
export const lastRows = (userId: string): ImportRows | null => getKv<ImportRows | null>(rowsKey(userId), null);

/** Dismiss: the job and its rows. */
export const clearLastJob = (userId: string): void => void db.run('DELETE FROM settings WHERE key IN (?, ?)', lastKey(userId), rowsKey(userId));
