/**
 * Automatic covers for people's own playlists that have no artwork (imported from Plex / Emby / Jellyfin / another
 * Vibe server, made by hand, synced over Subsonic): the generated-playlist look (covers.ts) — a 2×2 of the first
 * four different album covers (one cover with fewer, a gradient with none), the playlist's name, and an accent colour
 * that stays with the playlist.
 *
 * Only a playlist whose cover is "ours" is touched: none, a drawn one from here (its file is in MIX_COVER_DIR), or the
 * picture addToContainer once copied from a member (one of its first tracks' own, album or artist art). A cover
 * someone uploaded or that an import brought is never replaced. Made-for-you playlists keep their own covers
 * (publish.ts). Changes are queued (queueAutoCover, from the playlist writes in items.ts) and drawn one at a time a
 * few seconds later, and a sweep at start-up and every few hours catches the rest (imports, Subsonic, removed art).
 */
import path from 'node:path';
import { db } from '../../db.js';
import { logger } from '../../util/log.js';
import { sha256 } from '../../util/ids.js';
import { coverArt, MIX_COVER_DIR, playlistCover, PLAYLIST_ACCENTS } from './covers.js';
import { dropUnusedCover } from './publish.js';
import { playlistHooks } from '../items.js';

const log = logger('covers');

/** How many of a playlist's first members are looked at (for the art and for "a member's own picture"). */
const LOOK = 200;
const DEBOUNCE_MS = 3000;
const SWEEP_EVERY_MS = 6 * 3600e3;
const SWEEP_FIRST_MS = 60e3;

interface PlaylistRow {
  id: string;
  title: string;
  poster: string | null;
  generated: string | null;
  type: string;
  owner_id: string | null;
  shared: number | null;
}

/** Audio only: music, podcast and audiobook art carries no age rating (a film poster could reach a child's profile). */
const ART_TYPES = "('track','album','podcastepisode','bookpart','audiobook')";

/**
 * Libraries whose art may be on this playlist's cover: those everyone who can open it may see (the owner, and for a
 * shared playlist every enabled account), or null for no limit.
 */
function artLibraries(row: Pick<PlaylistRow, 'owner_id' | 'shared'>): string[] | null {
  const viewers = row.shared
    ? db.all<{ library_ids: string | null }>('SELECT library_ids FROM users WHERE disabled = 0')
    : db.all<{ library_ids: string | null }>('SELECT library_ids FROM users WHERE id = ?', row.owner_id);
  let libs: string[] | null = null;
  for (const v of viewers) {
    let own: unknown = null;
    try {
      own = v.library_ids ? JSON.parse(v.library_ids) : null;
    } catch {
      own = [];
    }
    if (own === null) continue;
    const list = Array.isArray(own) ? own.map(String) : [];
    libs = libs === null ? list : libs.filter((l) => list.includes(l));
  }
  return libs;
}

/** The members whose art may be drawn: audio, in libraries everyone who can open the playlist sees, in order. */
function artMembers(row: PlaylistRow): string[] {
  const libs = artLibraries(row);
  if (libs && !libs.length) return [];
  return db.all<{ id: string }>(
    `SELECT i.id FROM (SELECT item_id, sort FROM collection_items WHERE collection_id = ? ORDER BY sort LIMIT ?) ci JOIN items i ON i.id = ci.item_id
     WHERE i.type IN ${ART_TYPES} ${libs ? 'AND i.library_id IN (SELECT value FROM json_each(?))' : ''} ORDER BY ci.sort`,
    row.id, LOOK, ...(libs ? [JSON.stringify(libs)] : [])).map((r) => r.id);
}

/** The playlist's own accent colour (the same every time it is redrawn). */
export const accentFor = (id: string) => PLAYLIST_ACCENTS[parseInt(sha256(id).slice(0, 8), 16) % PLAYLIST_ACCENTS.length];

/** The name as drawn: one line, cut with an ellipsis so a long name doesn't run off the cover. */
export const coverTitle = (title: string | null | undefined) => {
  const t = (title ?? '').replace(/\s+/g, ' ').trim() || 'Playlist';
  return [...t].length > 28 ? `${[...t].slice(0, 27).join('').trimEnd()}…` : t;
};

const memberIds = (id: string) => db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort LIMIT ?', id, LOOK).map((r) => r.item_id);

/** Is this playlist's cover one we may replace (none, drawn here, or copied from one of its first members)? */
export function hasOwnCover(row: Pick<PlaylistRow, 'id' | 'poster'>): boolean {
  if (!row.poster) return false;
  const src = db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', row.poster)?.source;
  if (src && path.resolve(src).startsWith(MIX_COVER_DIR() + path.sep)) return false;
  // A member's own, album or artist picture (what addToContainer copies) is not a chosen cover either.
  const copied = db.get(
    `SELECT 1 FROM (SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort LIMIT ?) ci JOIN items i ON i.id = ci.item_id
     LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id
     WHERE ? IN (i.poster, al.poster, ar.poster) LIMIT 1`, row.id, LOOK, row.poster);
  return !copied;
}

/**
 * Draw (or reuse) the automatic cover of one playlist and store it. Returns the new poster id, null when it was left
 * alone (not a plain playlist, a chosen cover, nothing to draw or the drawing failed).
 */
export async function refreshAutoCover(id: string): Promise<string | null> {
  const row = db.get<PlaylistRow>('SELECT id, title, poster, generated, type, owner_id, shared FROM items WHERE id = ?', id);
  if (!row || row.type !== 'playlist' || row.generated || hasOwnCover(row)) return null;
  const members = memberIds(id);
  if (!members.length) {
    // Emptied: a drawn cover goes (an empty playlist shows the plain placeholder).
    if (row.poster && db.run('UPDATE items SET poster = NULL WHERE id = ? AND poster = ?', id, row.poster).changes) dropUnusedCover(row.poster);
    return null;
  }
  const img = await playlistCover('playlist', coverTitle(row.title), coverArt('playlist', artMembers(row)), accentFor(id));
  if (!img || img === row.poster) return null;
  // Only if nobody changed the cover while it was drawn (an upload wins).
  const changed = db.run('UPDATE items SET poster = ? WHERE id = ? AND poster IS ?', img, id, row.poster).changes;
  if (!changed) {
    dropUnusedCover(img);
    return null;
  }
  if (row.poster) dropUnusedCover(row.poster);
  return img;
}

const pending = new Set<string>();
let timer: NodeJS.Timeout | null = null;
/** When the oldest waiting change was queued: someone editing non-stop can't hold everyone's covers back for long. */
let waitingSince = 0;
const MAX_WAIT_MS = 15000;
/** The one drain running (never two: they would draw the same cover into the same temporary file). */
let draining: Promise<void> | null = null;
/** Let requests in between playlists (a sweep can look at thousands). */
const breathe = () => new Promise<void>((r) => setImmediate(r));

function drain(): Promise<void> {
  draining ??= (async () => {
    try {
      while (pending.size) {
        const id = pending.values().next().value as string;
        pending.delete(id);
        try {
          await refreshAutoCover(id);
        } catch (e) {
          log.debug(`Automatic cover for ${id} failed`, e);
        }
        await breathe();
      }
    } finally {
      draining = null;
    }
  })();
  return draining;
}

/** Redraw a playlist's automatic cover soon (debounced: a burst of adds draws once). */
export function queueAutoCover(id: string | null | undefined): void {
  if (!id || !enabled) return;
  pending.add(id);
  if (timer && Date.now() - waitingSince >= MAX_WAIT_MS) return; // due soon anyway
  if (timer) clearTimeout(timer);
  else waitingSince = Date.now();
  timer = setTimeout(() => {
    timer = null;
    void drain();
  }, Math.max(0, Math.min(DEBOUNCE_MS, waitingSince + MAX_WAIT_MS - Date.now())));
  timer.unref?.();
}

/**
 * Every plain playlist, for changes the hooks don't see (imports, members removed from the library). An unchanged
 * drawn cover is found on disk and not drawn again; one playlist at a time, with a pause between.
 */
export function sweepAutoCovers(): Promise<void> {
  for (const r of db.all<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND generated IS NULL")) pending.add(r.id);
  return drain();
}

let enabled = false;
/** Start queueing and sweeping (the server's start-up; tests call refreshAutoCover directly). */
export function initAutoCovers(): void {
  enabled = true;
  playlistHooks.changed = queueAutoCover;
  playlistHooks.removedCover = dropUnusedCover;
  setTimeout(() => void sweepAutoCovers(), SWEEP_FIRST_MS).unref?.();
  setInterval(() => void sweepAutoCovers(), SWEEP_EVERY_MS).unref?.();
}
