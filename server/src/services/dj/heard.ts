import { db } from '../../db.js';

/** Songs the listener played this many days ago or less are kept out of Radio (while anything else fits). */
export const HEARD_EXCLUDE_DAYS = 7;
/** Plays older than this many days are not remembered. */
export const HEARD_LOOKBACK_DAYS = 60;
/** The most a past play takes off a song's score: at HEARD_EXCLUDE_DAYS, falling to 0 at HEARD_LOOKBACK_DAYS. */
export const HEARD_MAX_PENALTY = 0.25;

const DAY = 86_400_000;

/**
 * Each song this listener played in the last HEARD_LOOKBACK_DAYS days, with the start of its latest play (ms). One
 * query on play_history_user (user_id, started_at). Every play counts, Your DJ's too: the listener heard it.
 */
export function recentlyHeard(userId: string, now: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of db.iterate<{ item_id: string; last: string }>(
    `SELECT item_id, MAX(started_at) last FROM play_history INDEXED BY play_history_user
     WHERE user_id = ? AND started_at >= ? AND item_id IS NOT NULL GROUP BY item_id`,
    userId, new Date(now - HEARD_LOOKBACK_DAYS * DAY).toISOString())) {
    const at = Date.parse(r.last);
    if (Number.isFinite(at)) out.set(r.item_id, at);
  }
  return out;
}

/** The play (its start, ms) is under HEARD_EXCLUDE_DAYS old. */
export function isRecent(lastMs: number | undefined, now: number): boolean {
  return lastMs != null && now - lastMs < HEARD_EXCLUDE_DAYS * DAY;
}

/**
 * What a song's last play takes off its score: HEARD_MAX_PENALTY up to HEARD_EXCLUDE_DAYS ago, falling linearly to 0
 * at HEARD_LOOKBACK_DAYS; 0 without a play.
 */
export function heardPenalty(lastMs: number | undefined, now: number): number {
  if (lastMs == null) return 0;
  const days = (now - lastMs) / DAY;
  if (days >= HEARD_LOOKBACK_DAYS) return 0;
  if (days <= HEARD_EXCLUDE_DAYS) return HEARD_MAX_PENALTY;
  return (HEARD_MAX_PENALTY * (HEARD_LOOKBACK_DAYS - days)) / (HEARD_LOOKBACK_DAYS - HEARD_EXCLUDE_DAYS);
}
