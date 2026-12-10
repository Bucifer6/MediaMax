/**
 * Liked Songs: one stored playlist per person (`items.generated = 'liked'`), private and read-only, holding the
 * tracks they like. Kept in step by `setFavorite` (syncLiked) and rebuilt from `user_data` as a safety net.
 * Members are ordered newest like first: `collection_items.sort` is the negative epoch ms of `favorited_at`, so the
 * usual `ORDER BY ci.sort` works. Created on the first like; the title is stored in English and shown via
 * the `music.liked.title` translation key (see rowToItem).
 */
import { db } from '../../db.js';
import { nowIso, sortTitle } from '../../util/misc.js';
import { likedCover } from './covers.js';

export const LIKED_TITLE = 'Liked Songs';

export function likedPlaylistId(userId: string): string | null {
  return db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = 'liked' LIMIT 1", userId)?.id ?? null;
}

function createLiked(userId: string): string {
  const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const now = nowIso();
  db.insert('items', { id, library_id: null, type: 'playlist', title: LIKED_TITLE, sort_title: sortTitle(LIKED_TITLE), added_at: now, updated_at: now, owner_id: userId, generated: 'liked', generated_at: now, playlist_kind: 'music' });
  // Its cover is drawn in the background (the like itself must not wait for ffmpeg); the daily run sets it otherwise.
  void likedCover().then((img) => {
    if (img) db.run("UPDATE items SET poster = ? WHERE id = ? AND generated = 'liked' AND poster IS NULL", img, id);
  }).catch(() => undefined);
  return id;
}

/** Sort key for a like date: newest first under ascending order. Unknown dates go last. */
const sortOf = (at: string | null | undefined): number => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isFinite(t) ? -t : 0;
};

/** Mirror one like/unlike. Only tracks count; an unlike never creates the playlist. */
export function syncLiked(userId: string, trackId: string, liked: boolean): void {
  if (db.get<{ type: string }>('SELECT type FROM items WHERE id = ?', trackId)?.type !== 'track') return;
  const id = likedPlaylistId(userId);
  if (!liked) {
    if (id) db.run('DELETE FROM collection_items WHERE collection_id = ? AND item_id = ?', id, trackId);
    return;
  }
  // First like: build it from every like so far (an upgraded server already has dated likes), this one included.
  if (!id) return rebuildLiked(userId);
  const at = db.get<{ favorited_at: string | null }>('SELECT favorited_at FROM user_data WHERE user_id = ? AND item_id = ?', userId, trackId)?.favorited_at;
  db.tx(() => {
    db.run('INSERT INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, ?) ON CONFLICT(collection_id, item_id) DO UPDATE SET sort = excluded.sort', id, trackId, sortOf(at ?? nowIso()));
    db.run('UPDATE items SET generated_at = ? WHERE id = ?', nowIso(), id);
  });
}

/** Rebuild from the person's likes (tracks only). Creates the playlist only when there is something to hold. */
export function rebuildLiked(userId: string): void {
  const likes = db.all<{ item_id: string; at: string | null }>(
    `SELECT ud.item_id, COALESCE(ud.favorited_at, ud.last_played_at) at FROM user_data ud JOIN items i ON i.id = ud.item_id
     WHERE ud.user_id = ? AND ud.favorite = 1 AND i.type = 'track'`, userId);
  let id = likedPlaylistId(userId);
  if (!id && !likes.length) return;
  db.tx(() => {
    id ??= createLiked(userId);
    db.run('DELETE FROM collection_items WHERE collection_id = ?', id);
    for (const l of likes) db.run('INSERT INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, ?)', id, l.item_id, sortOf(l.at));
    db.run('UPDATE items SET generated_at = ? WHERE id = ?', nowIso(), id);
  });
}
