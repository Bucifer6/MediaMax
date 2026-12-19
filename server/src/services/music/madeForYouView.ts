/**
 * Made for you as the apps show it: the Home row (`madeforyou`, through homeHooks) and GET /music/made-for-you.
 * Liked Songs and the listener's own generated playlists (never anyone else's — admins included) in the spec order,
 * the New releases card (a summary of the stored weekly list), and which mixes are still locked because the person
 * hasn't listened enough. "Locked" uses the generators' own thresholds (madeForYou.ts, profile.ts); a kind with a
 * stored playlist is never locked.
 */
import type { HomeRow, HomeRowConfig, Item, MadeForYouLock, MadeForYouResponse, NewReleaseSummary, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { parseJson } from '../../util/misc.js';
import { allowedLibraryIds, GENERATED_ORDER, homeHooks, selectItems } from '../items.js';
import { DW_MIN_PLAYS, MIX_MIN_ARTIST_PLAYS, MIX_MIN_ARTISTS, ON_REPEAT_DAYS, ON_REPEAT_MIN_PLAYS } from './madeForYou.js';
import { MIN_PLAY_MS, WINDOW_DAYS } from './profile.js';
import { currentReleases } from './newReleases.js';
import { cachedCover } from './covers.js';
import { imageUrl } from '../images.js';
import { translator, userT } from '../translate.js';
import type { Translate } from '../i18n/core.js';

const DAY = 86400000;

/** Whether the person can see any music library (the music feature on, and library access). */
export function hasMusicAccess(user: User): boolean {
  const libs = allowedLibraryIds(user);
  if (!libs.length) return false;
  return !!db.get(`SELECT 1 FROM libraries WHERE type = 'music' AND id IN (${libs.map(() => '?').join(',')}) LIMIT 1`, ...libs);
}

/** Liked Songs and the person's generated playlists, in the order Made for you shows them. */
function ownGenerated(user: User, limit: number): Item[] {
  return selectItems(user, "i.type = 'playlist' AND i.owner_id = ? AND i.generated IS NOT NULL", [user.id], `ORDER BY ${GENERATED_ORDER} LIMIT ${limit}`);
}

/** The stored New releases list (what is still within 28 days), in short; null when there is none or it is empty. */
export function newReleaseSummary(userId: string, t: Translate = translator('en')): NewReleaseSummary | null {
  const r = db.get<{ data: string; updated_at: string }>('SELECT data, updated_at FROM music_new_releases WHERE user_id = ?', userId);
  const releases = currentReleases(parseJson<unknown>(r?.data, null));
  if (!r || !releases.length) return null;
  // The card's cover: the library's pictures of the artists with new releases (no outside images needed).
  const art: string[] = [];
  for (const id of new Set(releases.map((x) => x.artistId))) {
    const p = db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', id)?.poster;
    if (p && !art.includes(p)) art.push(p);
    if (art.length === 4) break;
  }
  const cover = cachedCover('new-releases', t('music.made.newReleasesToRequest'), art.length >= 4 ? art : art.slice(0, 1));
  return { count: releases.length, updatedAt: r.updated_at, ...(cover ? { artUrl: imageUrl(cover)! } : {}) };
}

/** Mixes the person can't have yet for want of listening, in the order dailyMix, discoverWeekly, onRepeat. */
function lockedKinds(userId: string, now: number = Date.now()): MadeForYouLock[] {
  const stored = new Set(db.all<{ generated: string }>("SELECT generated FROM items WHERE type = 'playlist' AND owner_id = ? AND generated IS NOT NULL", userId).map((r) => r.generated));
  const has: Record<MadeForYouLock, boolean> = {
    dailyMix: [...stored].some((k) => k.startsWith('daily-mix-')),
    discoverWeekly: stored.has('discover-weekly'),
    onRepeat: stored.has('on-repeat'),
  };
  if (has.dailyMix && has.discoverWeekly && has.onRepeat) return [];
  // The qualifying plays the generators count: tracks, ≥ 30 s (or unknown length), in the profile window; per artist,
  // with the On Repeat window counted alongside.
  const recent = new Date(now - ON_REPEAT_DAYS * DAY).toISOString();
  const rows = db.all<{ a: string | null; n: number; n_recent: number }>(
    `SELECT i.grandparent_id a, COUNT(*) n, SUM(CASE WHEN p.started_at >= ? THEN 1 ELSE 0 END) n_recent FROM play_history p JOIN items i ON i.id = p.item_id
     WHERE p.user_id = ? AND i.type = 'track' AND p.started_at >= ? AND p.started_at <= ? AND (p.duration_ms IS NULL OR p.duration_ms >= ?)
     GROUP BY i.grandparent_id`,
    recent, userId, new Date(now - WINDOW_DAYS * DAY).toISOString(), new Date(now).toISOString(), MIN_PLAY_MS);
  let total = 0, totalRecent = 0, artists = 0;
  for (const r of rows) {
    total += r.n;
    totalRecent += r.n_recent;
    if (r.a && r.n >= MIX_MIN_ARTIST_PLAYS) artists++;
  }
  const can: Record<MadeForYouLock, boolean> = {
    dailyMix: artists >= MIX_MIN_ARTISTS,
    discoverWeekly: total >= DW_MIN_PLAYS,
    onRepeat: totalRecent >= ON_REPEAT_MIN_PLAYS,
  };
  return (['dailyMix', 'discoverWeekly', 'onRepeat'] as const).filter((k) => !has[k] && !can[k]);
}

/** GET /music/made-for-you. Someone without music gets an empty answer. */
export function madeForYou(user: User, limit = 60): MadeForYouResponse {
  if (!hasMusicAccess(user)) return { playlists: [], newReleases: null, locked: [] };
  return { playlists: ownGenerated(user, limit), newReleases: newReleaseSummary(user.id, userT(user)), locked: lockedKinds(user.id) };
}

/** The Home row: shown to people with music while there is anything to show (playlists, the card or the explainer). */
function madeForYouRow(user: User, cfg: HomeRowConfig): HomeRow | null {
  const r = madeForYou(user, cfg.limit ?? 20);
  if (!r.playlists.length && !r.newReleases && !r.locked.length) return null;
  return { id: cfg.id, type: 'madeforyou', title: cfg.title ?? '', items: r.playlists, newReleases: r.newReleases, locked: r.locked };
}

homeHooks.madeForYouRow = madeForYouRow;
