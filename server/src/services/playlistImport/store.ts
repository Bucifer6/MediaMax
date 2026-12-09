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

/** Remember (or repoint) the import of a source playlist; returns its import id. */
export function recordImport(userId: string, source: PlaylistImportSource, sourceId: string, playlistId: string): number {
  const now = nowIso();
  db.run(
    `INSERT INTO playlist_imports (user_id, source, source_id, playlist_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, source, source_id) DO UPDATE SET playlist_id = excluded.playlist_id, updated_at = excluded.updated_at`,
    userId, source, sourceId, playlistId, now, now);
  return db.get<{ id: number }>('SELECT id FROM playlist_imports WHERE user_id = ? AND source = ? AND source_id = ?', userId, source, sourceId)!.id;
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
export const saveLastJob = (userId: string, job: PlaylistImportJob): void => setKv(lastKey(userId), job);
export const lastJob = (userId: string): PlaylistImportJob | null => getKv<PlaylistImportJob | null>(lastKey(userId), null);
export const clearLastJob = (userId: string): void => void db.run('DELETE FROM settings WHERE key = ?', lastKey(userId));
