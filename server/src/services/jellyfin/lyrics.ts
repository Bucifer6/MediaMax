/** Jellyfin apps: lyrics DTOs and which songs are known to have lyrics (HasLyrics is never optimistic). */
import type { Item, Lyrics } from '@mediamax/shared';
import { db } from '../../db.js';
import { hasLocalLyrics } from '../lyrics.js';
import { msToTicks } from './ticks.js';

const WEEK_MS = 7 * 24 * 3600_000;
const MAX_WAITING = 500;

const waiting: string[] = [];
const waitingSet = new Set<string>();
let running: Promise<void> | null = null;

export function noteLyrics(itemId: string, has: boolean, source: 'local' | 'lrclib'): void {
  db.run(
    `INSERT INTO jellyfin_lyrics (item_id, has, source, checked_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET has = excluded.has, source = excluded.source, checked_at = excluded.checked_at`,
    itemId, has ? 1 : 0, source, new Date().toISOString());
}

async function drain(): Promise<void> {
  for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
    waitingSet.delete(id);
    let has = false;
    try { has = await hasLocalLyrics(id); } catch { has = false; }
    try { noteLyrics(id, has, 'local'); } catch { /* the song was removed meanwhile */ }
  }
}

/** Check one song in the background (one at a time, at most 500 waiting). */
export function queueLyricsCheck(itemId: string): void {
  if (waitingSet.has(itemId) || waiting.length >= MAX_WAITING) return;
  waiting.push(itemId);
  waitingSet.add(itemId);
  if (!running) running = drain().finally(() => { running = null; });
}

export async function _lyricsIdle(): Promise<void> {
  while (running) await running;
}

/** What Vibe knows now. Unknown or stale songs are checked in the background and count as false until then. Never waits. */
export function lyricsKnown(ids: string[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (!ids.length) return out;
  const json = JSON.stringify(ids);
  const edits = new Set(db.all<{ item_id: string }>('SELECT item_id FROM lyrics_edits WHERE item_id IN (SELECT value FROM json_each(?))', json).map((r) => r.item_id));
  const rows = new Map(db.all<{ item_id: string; has: number; source: string; checked_at: string }>(
    'SELECT item_id, has, source, checked_at FROM jellyfin_lyrics WHERE item_id IN (SELECT value FROM json_each(?))', json).map((r) => [r.item_id, r]));
  const cutoff = Date.now() - WEEK_MS;
  for (const id of ids) {
    const r = rows.get(id);
    out.set(id, edits.has(id) || r?.has === 1);
    if (edits.has(id) || (r?.has === 1 && r.source === 'lrclib')) continue;
    if (!r || Date.parse(r.checked_at) < cutoff) queueLyricsCheck(id);
  }
  return out;
}

export function lyricDto(l: Lyrics | null, it: Item) {
  const offset = l?.userOffsetMs ?? 0;
  const ticks = (ms: number) => msToTicks(Math.max(0, ms - offset))!;
  const lines = (l?.lines ?? []).map((line) => {
    const words = line.words ?? [];
    let from = 0;
    const cues = words.map((w, i) => {
      const at = line.text.indexOf(w.text, from);
      const position = at >= 0 ? at : from;
      from = position + w.text.length;
      const next = words[i + 1];
      const end = next ? ticks(next.startMs) : line.endMs != null ? ticks(line.endMs) : null;
      return { Position: position, EndPosition: from, Start: ticks(w.startMs), End: end };
    });
    return { Text: line.text, Start: line.startMs == null ? null : ticks(line.startMs), Cues: cues };
  });
  return {
    Metadata: {
      Artist: it.music?.displayArtist ?? it.grandparentTitle ?? undefined,
      Album: it.parentTitle ?? undefined,
      Title: it.title,
      Length: msToTicks(it.durationMs),
      IsSynced: !!l?.synced,
      Offset: 0,
    },
    Lyrics: lines,
  };
}
