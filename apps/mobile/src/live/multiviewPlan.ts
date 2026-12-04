/**
 * Multiview rules (web: player/Multiview.tsx), pure for the plain-Node tests: the channel ids in the route
 * (`/live/multiview?ch=a,b`), filling / swapping / removing a tile, the grid shape and the channel picker's filter.
 */

/** Tiles at once; the server keeps at most this many multiview sessions per device. */
export const MULTIVIEW_MAX = 4;
/** Each tile tells the server it is still watched this often (the server reaps silent sessions). */
export const MULTIVIEW_HEARTBEAT_MS = 60_000;
/** The lineup (for "now playing" and the picker) is refreshed this often, as on the web. */
export const MULTIVIEW_LINEUP_MS = 5 * 60_000;

/** The `ch` route parameter → up to four distinct channel ids. */
export function parseMultiviewIds(ch: string | string[] | null | undefined): string[] {
  const raw = Array.isArray(ch) ? ch.join(',') : ch ?? '';
  const out: string[] = [];
  for (const id of raw.split(',').map((s) => s.trim())) {
    if (id && !out.includes(id)) out.push(id);
    if (out.length === MULTIVIEW_MAX) break;
  }
  return out;
}

/** Put a channel in a slot: replaces that tile, or adds one at the end (slot past the last tile). */
export function placeChannel(ids: readonly string[], slot: number, id: string): string[] {
  if (ids.includes(id)) return [...ids]; // already on screen (the picker leaves those out)
  const next = [...ids];
  if (slot < next.length) next[slot] = id;
  else next.push(id);
  return next.slice(0, MULTIVIEW_MAX);
}

export function removeChannel(ids: readonly string[], id: string): string[] {
  return ids.filter((x) => x !== id);
}

/** The audio tile after the list changed: kept in range (web: focus clamps to the last tile). */
export function clampAudio(audio: number, count: number): number {
  return count <= 0 ? 0 : Math.min(Math.max(0, audio), count - 1);
}

/**
 * Grid shape for the tiles (web: mv-one / mv-two / mv-four): one tile fills the screen, two sit side by side
 * (stacked on a portrait phone), three or four make a 2×2 grid (with an "Add channel" cell for the fourth).
 */
export function multiviewGrid(count: number, portrait = false): { cols: number; rows: number; addCell: boolean } {
  if (count <= 1) return { cols: 1, rows: 1, addCell: false };
  if (count === 2) return portrait ? { cols: 1, rows: 2, addCell: false } : { cols: 2, rows: 1, addCell: false };
  return { cols: 2, rows: 2, addCell: count === 3 };
}

/** The picker's list: channels not on screen, matching a name, the exact number or the programme now on. */
export function filterChannels<C extends { id: string; name: string; number?: number | string | null; nowPlaying?: { title: string } | null }>(
  channels: readonly C[],
  exclude: readonly string[],
  q: string,
  limit = 200,
): C[] {
  const t = q.trim().toLowerCase();
  return channels
    .filter((c) => !exclude.includes(c.id) && (!t || c.name.toLowerCase().includes(t) || String(c.number ?? '') === t || !!c.nowPlaying?.title.toLowerCase().includes(t)))
    .slice(0, limit);
}
