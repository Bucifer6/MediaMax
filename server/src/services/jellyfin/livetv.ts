/** Jellyfin apps: Live TV through Vibe's own Live TV and DVR rules. */
import type { Channel, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { dvrAllowed } from '../dvr.js';
import { EFF_EPG_SQL } from '../livetv/epg/epg.js';
import { assertLive, channelWhere, listChannels } from '../livetv/livetv.js';
import { matchesFlags, programFlags, type FlagFilter } from './dto/livetv.js';

/** May this user watch Live TV: the server switch and the account's permission (Vibe's assertLive), and not disabled. */
export function liveTvAllowed(user: User): boolean {
  try {
    assertLive(user);
    return !user.disabled;
  } catch {
    return false;
  }
}

/** May this user record: Live TV and the DVR both allowed. */
export function liveTvManagement(user: User): boolean {
  return liveTvAllowed(user) && dvrAllowed(user);
}

/** Vibe's own channel list page size (listChannels caps a page at this). */
const CHANNEL_PAGE = 2000;

/**
 * The channels a Jellyfin app asks for: every channel Vibe lists for the user (in the profile's own order, then by
 * number), filtered by favourite and by what is on air now, optionally sorted by when the user last watched each and
 * with favourites first, then paged. `limit` absent means all.
 */
export function jfChannels(user: User, q: {
  type?: 'tv' | 'radio'; isFavorite?: boolean; startIndex: number; limit?: number; sortBy?: string;
  descending: boolean; favoritesFirst: boolean; currentProgram: boolean; flags: FlagFilter;
}): { items: Channel[]; total: number } {
  const flagsAsked = Object.values(q.flags).some((v) => v !== undefined);
  const flagTrue = Object.values(q.flags).some((v) => v === true);
  let all: Channel[] = [];
  for (let offset = 0; ;) {
    const page = listChannels(user, { kind: q.type, withEpg: q.currentProgram || flagsAsked, limit: CHANNEL_PAGE, offset });
    all.push(...page.items);
    offset += page.items.length;
    if (!page.items.length || offset >= page.total) break;
  }
  if (q.isFavorite !== undefined) all = all.filter((c) => !!c.favorite === q.isFavorite);
  if (flagsAsked) all = all.filter((c) => (c.nowPlaying ? matchesFlags(programFlags(c.nowPlaying), q.flags) : !flagTrue));

  if (q.sortBy?.toLowerCase() === 'dateplayed') {
    const last = new Map(db.all<{ channel_id: string; at: string }>(
      'SELECT channel_id, MAX(started_at) at FROM play_history WHERE user_id = ? AND channel_id IS NOT NULL GROUP BY channel_id', user.id,
    ).map((r) => [r.channel_id, r.at]));
    all.sort((a, b) => {
      const x = last.get(a.id);
      const y = last.get(b.id);
      if (x === y) return 0;
      if (x === undefined) return 1;
      if (y === undefined) return -1;
      return (x < y ? -1 : 1) * (q.descending ? -1 : 1);
    });
  }
  if (q.favoritesFirst) all = [...all.filter((c) => c.favorite), ...all.filter((c) => !c.favorite)];

  const start = Math.max(0, q.startIndex);
  const end = q.limit === undefined ? all.length : start + Math.max(0, q.limit);
  return { items: all.slice(start, end), total: all.length };
}

/** The guide's span for the user: from half an hour ago to the end of the last programme on a channel they may watch. */
export function guideRange(user: User): { StartDate: string; EndDate: string } {
  assertLive(user);
  const StartDate = new Date(Date.now() - 30 * 60_000).toISOString();
  const w = channelWhere(user, {});
  const row = db.get<{ e: string | null }>(
    `SELECT MAX(p.end) e FROM channels c JOIN live_sources s ON s.id = c.source_id JOIN programs p ON p.epg_channel_id = (${EFF_EPG_SQL}) WHERE ${w.sql}`,
    ...w.params,
  );
  const end = row?.e ? new Date(row.e) : null;
  return { StartDate, EndDate: end && !Number.isNaN(end.getTime()) ? end.toISOString() : StartDate };
}
