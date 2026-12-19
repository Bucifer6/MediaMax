/**
 * New music, for listeners with nothing to go on yet (no liked songs, too little listening for a taste profile): every
 * track scored by how lately it was added to the library and how lately it was released (the track's release date,
 * else its album's, else the middle of its year). Made for you (`madeForYou.ts` starterMixes / starterDiscover) and
 * Your DJ (`dj/session.ts` fresh segment) favour the highest scores, so newly added and newly released songs come
 * first while an older library still has something to offer.
 */
import { db } from '../../db.js';

const DAY = 86400000;
/** Added this many days ago counts half as fresh as added today. */
const ADDED_HALF_LIFE_DAYS = 60;
/** Released this many days ago counts half as fresh as released today. */
const RELEASED_HALF_LIFE_DAYS = 180;
/** A newly released song weighs a little more than a newly added old one. */
const RELEASED_SHARE = 0.55;
/** Below this many real plays (90 days) and with no liked songs, a person is a new listener. */
const NEW_LISTENER_PLAYS = 10;

/** "2026", "2026-03" or "2026-03-14…" → ms, or null. A bare year counts from its middle; a month from its middle. */
export function releaseTime(date: string | null | undefined, year: number | null | undefined): number | null {
  const d = typeof date === 'string' ? date.trim() : '';
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = /^(\d{4})-(\d{2})$/.exec(d);
  if (m) return Date.UTC(+m[1], +m[2] - 1, 15);
  const y = /^(\d{4})$/.exec(d)?.[1] ?? (year && year > 1800 ? String(year) : null);
  return y ? Date.UTC(+y, 6, 1) : null;
}

/**
 * Released within the last `days` before `now` (New releases). A day or month date counts by releaseTime — a
 * month-only date ("2026-10") as the 15th of that month, a date in the future (a pre-release tag) as today; a bare year
 * only when it is `now`'s year, so a song dated just "2023" never qualifies in 2026; no date at all never does. `date`
 * is the track's release date, else its album's; `year` likewise.
 */
export function releasedWithin(date: string | null | undefined, year: number | null | undefined, now: number, days: number): boolean {
  const d = typeof date === 'string' ? date.trim() : '';
  if (/^\d{4}-\d{2}(?:-\d{2}|$)/.test(d)) return releaseTime(d, null)! >= now - days * DAY;
  const y = /^(\d{4})$/.exec(d)?.[1] ?? (year && year > 1800 ? String(year) : null);
  return y != null && +y === new Date(now).getUTCFullYear();
}

const decay = (ageMs: number, halfLifeDays: number) => Math.pow(0.5, Math.max(0, ageMs) / DAY / halfLifeDays);

/** How fresh a song is (0–1): recency of adding and of release, blended; a song with neither date scores by adding only. */
export function freshness(addedAt: number | null, releasedAt: number | null, now: number): number {
  const added = addedAt != null ? decay(now - addedAt, ADDED_HALF_LIFE_DAYS) : 0;
  if (releasedAt == null) return added * (1 - RELEASED_SHARE);
  // A release date in the future (pre-release tags) counts as today.
  return added * (1 - RELEASED_SHARE) + decay(now - releasedAt, RELEASED_HALF_LIFE_DAYS) * RELEASED_SHARE;
}

/** Every track's freshness at `now` (id → 0–1). Library access is not applied here: callers filter by what the person may hear. */
export function freshTracks(now: number = Date.now()): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of db.iterate<{ id: string; added_at: string | null; rel: string | null; yr: number | null }>(
    `SELECT i.id, i.added_at, COALESCE(i.release_date, al.release_date) rel, COALESCE(i.year, al.year) yr
     FROM items i LEFT JOIN items al ON al.id = i.parent_id WHERE i.type = 'track'`)) {
    const added = r.added_at ? Date.parse(r.added_at) : NaN;
    if (added > now) continue; // not in the library yet at `now`
    out.set(r.id, freshness(Number.isFinite(added) ? added : null, releaseTime(r.rel, r.yr), now));
  }
  return out;
}

let cache: { at: number; map: Map<string, number> } | null = null;
const CACHE_MS = 10 * 60_000;

/** freshTracks for interactive callers (Your DJ): kept for 10 minutes. */
export function freshTracksCached(now: number = Date.now()): Map<string, number> {
  if (!cache || now - cache.at > CACHE_MS || now < cache.at) cache = { at: now, map: freshTracks(now) };
  return cache.map;
}

/** Track ids, freshest first (ties by id, so the order is stable). */
export function freshestFirst(fresh: Map<string, number>): string[] {
  return [...fresh].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id);
}

/**
 * A new listener: no liked songs and fewer than NEW_LISTENER_PLAYS real plays (not Your DJ's own) of songs in the
 * last 90 days — nothing yet to draw recommendations from.
 */
export function isNewListener(userId: string, now: number = Date.now()): boolean {
  if (db.get("SELECT 1 FROM user_data d JOIN items i ON i.id = d.item_id WHERE d.user_id = ? AND d.favorite = 1 AND i.type = 'track' LIMIT 1", userId)) return false;
  const n = db.get<{ n: number }>(
    `SELECT COUNT(*) n FROM (SELECT 1 FROM play_history h JOIN items i ON i.id = h.item_id
     WHERE h.user_id = ? AND i.type = 'track' AND h.started_at >= ? AND COALESCE(h.source, '') <> 'yourdj' LIMIT ?)`,
    userId, new Date(now - 90 * DAY).toISOString(), NEW_LISTENER_PLAYS)?.n ?? 0;
  return n < NEW_LISTENER_PLAYS;
}
