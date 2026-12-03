/**
 * New releases (Made for you, Fridays): albums, EPs and singles first released in the last 28 days by the artists a
 * person follows by listening, that the library doesn't have. Stored per person in `music_new_releases` as a
 * `NewRelease[]` (newest first) and shown with a Request button (album request by release-group MBID → Lidarr).
 *
 * Followed artists: ≥ 3 qualifying plays or a like (song, album or artist) in the last 180 days — a wider window than
 * the listening profile's — ranked by profile weight (then plays), top 50 with a MusicBrainz artist id. Each artist is
 * looked up once per run, however many people follow it, through the rate-limited MusicBrainz client with a cache of
 * at most a day (recentReleaseGroups). If MusicBrainz fails, the remaining lookups are skipped, everyone whose list
 * needed one keeps their previous list, and the failure is logged once; the run never throws.
 */
import type { NewRelease, NewReleasesResponse, RequestStatus, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { nowIso, parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { baseUrl } from '../metadata/http.js';
import { requestLevel } from '../requestPerms.js';
import { instanceFor } from '../arr/client.js';
import { listeningProfile, MIN_PLAY_MS } from './profile.js';
import { missingFrom, recentReleaseGroups, sectionOf, type ReleaseGroup } from './musicbrainz.js';
import { isMbid } from './tags.js';
import { hasMusicAccess } from './madeForYouView.js';

const log = logger('new-releases');

const DAY = 86400000;
const FOLLOW_DAYS = 180;
const FOLLOW_MIN_PLAYS = 3;
const MAX_ARTISTS = 50;
const RECENT_DAYS = 28;
const TYPES = new Set(['album', 'ep', 'single']);

interface Followed { id: string; mbid: string }

/** The artists a person follows by listening, best first (see the header). */
export function followedArtists(userId: string, now: number = Date.now()): Followed[] {
  const since = new Date(now - FOLLOW_DAYS * DAY).toISOString();
  const until = new Date(now).toISOString();
  const plays = new Map<string, number>();
  for (const r of db.iterate<{ a: string | null; n: number }>(
    `SELECT i.grandparent_id a, COUNT(*) n FROM play_history p JOIN items i ON i.id = p.item_id
     WHERE p.user_id = ? AND i.type = 'track' AND p.started_at >= ? AND p.started_at <= ? AND (p.duration_ms IS NULL OR p.duration_ms >= ?)
     GROUP BY i.grandparent_id`, userId, since, until, MIN_PLAY_MS)) if (r.a) plays.set(r.a, r.n);
  const ids = new Set([...plays].filter(([, c]) => c >= FOLLOW_MIN_PLAYS).map(([a]) => a));
  for (const r of db.iterate<{ a: string | null }>(
    `SELECT CASE i.type WHEN 'track' THEN i.grandparent_id WHEN 'album' THEN i.parent_id ELSE i.id END a
     FROM user_data d JOIN items i ON i.id = d.item_id
     WHERE d.user_id = ? AND d.favorite = 1 AND d.favorited_at >= ? AND i.type IN ('track', 'album', 'artist')`, userId, since)) if (r.a) ids.add(r.a);
  if (!ids.size) return [];
  const weight = listeningProfile(userId, now).artists;
  const out: (Followed & { w: number; n: number })[] = [];
  for (const r of db.iterate<{ id: string; mbid: string | null }>(
    "SELECT i.id, json_extract(i.external_ids, '$.musicbrainzArtist') mbid FROM json_each(?) j JOIN items i ON i.id = j.value WHERE i.type = 'artist'",
    JSON.stringify([...ids]))) {
    if (r.mbid && isMbid(r.mbid)) out.push({ id: r.id, mbid: r.mbid, w: weight.get(r.id) ?? 0, n: plays.get(r.id) ?? 0 });
  }
  out.sort((a, b) => b.w - a.w || b.n - a.n || a.id.localeCompare(b.id));
  return out.slice(0, MAX_ARTISTS).map(({ id, mbid }) => ({ id, mbid }));
}

/** Release-group MBIDs of every album in the library (whoever can see it: the server has it). */
function ownedReleaseGroups(): Set<string> {
  return new Set(db.all<{ rg: string | null }>(
    "SELECT json_extract(external_ids, '$.musicbrainzReleaseGroup') rg FROM items WHERE type = 'album' AND external_ids LIKE '%musicbrainzReleaseGroup%'")
    .map((r) => r.rg).filter((x): x is string => !!x));
}

/** One artist's new releases: dated in the window, an album/EP/single (not live, compilation…), not in the library. */
function releasesOf(artistId: string, rgs: ReleaseGroup[], owned: Set<string>, since: string, today: string): NewRelease[] {
  const albums = db.all<{ title: string; year: number | null; rg: string | null }>(
    "SELECT title, year, json_extract(external_ids, '$.musicbrainzReleaseGroup') rg FROM items WHERE type = 'album' AND parent_id = ?", artistId);
  const name = db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', artistId)?.title ?? '';
  const recent = rgs.filter((g) => {
    const d = g.firstReleaseDate ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= since && d <= today && !owned.has(g.id);
  });
  return missingFrom(recent, albums, []).flatMap((g): NewRelease[] => {
    const type = sectionOf([g.primaryType ?? 'album', ...g.secondaryTypes]);
    if (!TYPES.has(type)) return [];
    return [{
      mbid: g.id, title: g.title, artist: g.artistCredit || name, artistId, type: type as NewRelease['type'], date: g.firstReleaseDate!,
      coverUrl: `${baseUrl('coverart')}/release-group/${g.id}/front-250`,
    }];
  });
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/**
 * Refresh the New releases list of each of `userIds` (the Friday step of the Made for you task). Progress 0–100.
 * Never throws: a MusicBrainz failure keeps the affected people's previous lists (logged once). Returns the people
 * whose list was written (the task marks their step done; the others are retried at the next run).
 */
export async function refreshNewReleases(userIds: string[], progress: (p: number) => void = () => {}, now: number = Date.now()): Promise<string[]> {
  const written: string[] = [];
  try {
    const since = new Date(now - RECENT_DAYS * DAY).toISOString().slice(0, 10);
    const today = new Date(now).toISOString().slice(0, 10);
    const follows = new Map<string, Followed[]>();
    const mbids: string[] = [];
    for (const u of userIds) {
      const f = followedArtists(u, now);
      follows.set(u, f);
      for (const a of f) if (!mbids.includes(a.mbid)) mbids.push(a.mbid);
      await yieldNow();
    }
    const found = new Map<string, ReleaseGroup[]>();
    let failure: string | null = null;
    for (let i = 0; i < mbids.length && !failure; i++) {
      try {
        found.set(mbids[i], await recentReleaseGroups(mbids[i], since));
      } catch (e) {
        failure = (e as Error).message; // MusicBrainz is down or refusing: don't hammer it for the rest
      }
      progress(Math.round(((i + 1) / mbids.length) * 90));
    }
    const owned = ownedReleaseGroups();
    const perArtist = new Map<string, NewRelease[]>();
    let kept = 0;
    for (const u of userIds) {
      const f = follows.get(u)!;
      if (f.some((a) => !found.has(a.mbid))) {
        kept++;
        continue;
      }
      const list: NewRelease[] = [];
      const seen = new Set<string>();
      for (const a of f) {
        if (!perArtist.has(a.id)) perArtist.set(a.id, releasesOf(a.id, found.get(a.mbid)!, owned, since, today));
        for (const r of perArtist.get(a.id)!) if (!seen.has(r.mbid)) {
          seen.add(r.mbid);
          list.push(r);
        }
      }
      list.sort((x, y) => y.date.localeCompare(x.date) || x.title.localeCompare(y.title));
      if (!db.get('SELECT 1 FROM users WHERE id = ?', u)) continue; // deleted during the lookups
      db.run('INSERT INTO music_new_releases (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
        u, JSON.stringify(list), nowIso());
      written.push(u);
      await yieldNow();
    }
    if (failure) log.warn(`MusicBrainz lookup failed (${failure}); kept the previous New releases list for ${kept} user(s)`);
  } catch (e) {
    log.error('New releases refresh failed', e);
  }
  progress(100);
  return written;
}

/** Stored releases still within the 28-day window (a list not refreshed for a while drops what has aged out). */
export function currentReleases(list: unknown, now: number = Date.now()): NewRelease[] {
  const since = new Date(now - RECENT_DAYS * DAY).toISOString().slice(0, 10);
  return (Array.isArray(list) ? list : []).filter((r): r is NewRelease =>
    !!r && typeof r === 'object' && typeof (r as NewRelease).mbid === 'string' && typeof (r as NewRelease).date === 'string' && (r as NewRelease).date >= since);
}

/** GET /music/new-releases: the person's own stored list, with the request already made for each release, if any. */
export function newReleasesFor(user: User): NewReleasesResponse {
  if (!hasMusicAccess(user)) return { releases: [], canRequest: false, updatedAt: null };
  const canRequest = requestLevel(user, 'album') !== 'none' && !!instanceFor('lidarr');
  const row = db.get<{ data: string; updated_at: string }>('SELECT data, updated_at FROM music_new_releases WHERE user_id = ?', user.id);
  const releases = currentReleases(parseJson<unknown>(row?.data, []))
    .map((r) => {
      // As on the discography page: the latest request that is still live (declined/failed can be requested again).
      const req = db.get<{ status: string }>(
        "SELECT status FROM media_requests WHERE media_type = 'album' AND tmdb_id = ? AND status NOT IN ('declined','failed') ORDER BY requested_at DESC LIMIT 1", r.mbid);
      return { ...r, request: req ? { status: req.status as RequestStatus } : null };
    });
  return { releases, canRequest, updatedAt: row?.updated_at ?? null };
}
