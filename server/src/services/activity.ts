import type { ActivityEntry, Paged } from '@mediamax/shared';
import { db } from '../db.js';
import { nowIso } from '../util/misc.js';

export function logActivity(type: string, message: string, opts: { userId?: string | null; userName?: string | null; severity?: ActivityEntry['severity'] } = {}) {
  db.insert('activity', { at: nowIso(), user_id: opts.userId ?? null, user_name: opts.userName ?? null, type, message, severity: opts.severity ?? 'info' });
}

export function listActivity(limit: number, offset: number): Paged<ActivityEntry> {
  const rows = db.all('SELECT * FROM activity ORDER BY id DESC LIMIT ? OFFSET ?', limit, offset);
  const total = db.get<{ n: number }>('SELECT COUNT(*) n FROM activity')!.n;
  return {
    items: rows.map((r) => ({ id: String(r.id), at: r.at, userId: r.user_id, userName: r.user_name, type: r.type, message: r.message, severity: r.severity })),
    total, limit, offset,
  };
}

export function pruneActivity(keepDays = 60) {
  db.run('DELETE FROM activity WHERE at < ?', new Date(Date.now() - keepDays * 86400000).toISOString());
}

/* ------------------------- who played what ------------------------- */

/** One play as Recent activity tells it. */
export interface PlayNote {
  userId: string;
  userName: string;
  /** 'track' for music; anything else is watched (movie, episode, video…); null for live TV. */
  itemType: string | null;
  itemId: string | null;
  channelId: string | null;
  title: string;
  subtitle: string | null;
  device: string | null;
}

/** Restarting the same title (seek, quality change, next session) within this window adds no new line. */
export const SAME_TITLE_MS = 30 * 60000;
/** Music: one line per person per this window (a line per song would bury everything else). */
export const MUSIC_MS = 30 * 60000;

/** "Petrica started watching Inception (2010) on iPad", "Ana is listening to Song (Artist — Album) on iPhone". Pure. */
export function playMessage(n: PlayNote): string {
  const on = n.device ? ` on ${n.device}` : '';
  if (!n.itemId && n.channelId) return `${n.userName} started watching ${n.title} (live TV)${on}`;
  // Episodes: "Show · S1E2 · Title"; films "Title (2010)"; songs "Title (Artist — Album)".
  const what = n.itemType === 'episode' && n.subtitle ? `${n.subtitle} · ${n.title}` : n.subtitle ? `${n.title} (${n.subtitle})` : n.title;
  return n.itemType === 'track' ? `${n.userName} is listening to ${what}${on}` : `${n.userName} started watching ${what}${on}`;
}

const lastSame = new Map<string, number>();
const lastMusic = new Map<string, number>();

/** Whether this play gets a Recent activity line now (see SAME_TITLE_MS, MUSIC_MS); remembers it when it does. */
export function shouldNotePlay(n: PlayNote, now = Date.now()): boolean {
  const key = `${n.userId}:${n.itemId ?? `ch:${n.channelId}`}`;
  if (now - (lastSame.get(key) ?? -Infinity) < SAME_TITLE_MS) return false;
  if (n.itemType === 'track' && now - (lastMusic.get(n.userId) ?? -Infinity) < MUSIC_MS) return false;
  if (lastSame.size > 5000) lastSame.clear();
  lastSame.set(key, now);
  if (n.itemType === 'track') lastMusic.set(n.userId, now);
  return true;
}

export function notePlay(n: PlayNote): void {
  if (shouldNotePlay(n)) logActivity('playback', playMessage(n), { userId: n.userId, userName: n.userName });
}

/** Forget what was noted (tests). */
export function resetPlayNotes(): void {
  lastSame.clear();
  lastMusic.clear();
}

/**
 * Once a week, a Recent activity line with who watched and listened to what (`message` from stats.weeklyMessage).
 * Checked by the daily clean-up: it adds the line when the last one is 7 days old (less an hour's slack), so it lands
 * about a week apart whatever time the server started. Nothing is added for a week with no plays.
 */
export function maybeLogWeekly(message: () => string | null, now = Date.now()): boolean {
  const last = db.get<{ at: string }>("SELECT at FROM activity WHERE type = 'activity.weekly' ORDER BY id DESC LIMIT 1")?.at;
  if (last && now - Date.parse(last) < 7 * 86400000 - 3600000) return false;
  const text = message();
  if (!text) return false;
  logActivity('activity.weekly', text);
  return true;
}
