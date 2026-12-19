/**
 * Made for you, stored and refreshed. Each person's generated playlists (Daily Mix 1–4, Discover Weekly, On Repeat,
 * Newly added, New releases, the genre and region mixes, the charts, and the Christmas Mix in season) are ordinary
 * playlist rows owned by them with `items.generated = <kind>`: private, read-only (assertWritablePlaylist /
 * assertNotGenerated) and replaced in place, so links, downloads and smart-download rules keep pointing at the same id.
 * Titles are stored in English and shown through translation keys (items.ts generatedTitle); the overview ("A, B, C
 * and more") is written in the owner's language.
 *
 * The hourly task (tasks.ts `made-for-you`) refreshes what is due for each active listener (a music play in the last 60
 * days, or a new listener with music who used the server in that time — see fresh.ts isNewListener): Daily Mixes, On
 * Repeat and Liked Songs every day, Discover Weekly and the genre mixes on Mondays, Newly added, New releases (songs),
 * New releases to request (through `onFriday`) and the charts on Fridays — at the first run after 04:00 server time.
 * The charts are fetched once for the server (charts.ts refreshCharts, at most once per Friday; a server that never
 * fetched them does so at its first pass; a run that stored none is tried again the next day) after everyone's other lists, then each person's chart playlists are made
 * from the stored charts. A person's last run per step is kept in the settings kv (stepKvKey, `mfy:<userId>:<step>` =
 * the schedule day, YYYY-MM-DD); New releases to request counts as done only once the person's list was written, so a
 * MusicBrainz failure is retried at the next hourly run. Lists use the admin-enforced restrictions only (allowedTracks
 * without the listener's own play-rules preset).
 *
 * Someone without enough listening for Daily Mix or Discover Weekly (no liked songs to draw on, too few plays) gets the
 * starter versions instead: new music, newly added and newly released songs first (madeForYou.ts starterMixes /
 * starterDiscover). Once their listening qualifies, the next refresh replaces them with the taste-based lists.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { GeneratedKind, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { nowIso, parseJson, sortTitle } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { getUser } from '../auth.js';
import { getKv, setKv } from '../settings.js';
import { translator, userT } from '../translate.js';
import { allowedTracks } from './allowed.js';
import { getFeatureMap } from './featureMap.js';
import { listeningProfile, type ListeningProfile } from './profile.js';
import {
  dailyMixes, dayKey, christmasMix, discoverNeedsHistory, discoverWeekly, mixNeedsHistory, newOnServer, newReleaseSongs, onRepeat, playedTrackIds,
  recentReleases, starterDiscover, starterMixes, type MadeForYouCtx,
} from './madeForYou.js';
import { freshTracks, isNewListener } from './fresh.js';
import { hasMusicAccess } from './madeForYouView.js';
import { rebuildLiked } from './liked.js';
import { fillArtistCountries } from './artistCountry.js';
import { refreshNewReleases } from './newReleases.js';
import { MIX_COVER_DIR, coverArt, likedCover, playlistCover } from './covers.js';
import { genreMixes, genreMixPools, genreMixTitle } from './genreMixes.js';
import { chartKeyOf, chartKeys, chartTitle, chartTrackIds, refreshCharts } from './charts.js';

const log = logger('made-for-you');

const DAY = 86400000;
const MIX_COUNT = 4;
const OVERVIEW_ARTISTS = 3;

/* ------------------------------ publishing ------------------------------ */

/** A generated playlist's title through translator `t`. */
function titleWith(t: (key: any, vars?: Record<string, string>) => string, kind: GeneratedKind): string {
  if (kind === 'liked') return t('music.liked.title');
  const mix = /^daily-mix-(\d)$/.exec(kind);
  if (mix) return t('music.made.dailyMix', { n: mix[1] });
  if (kind === 'discover-weekly') return t('music.made.discoverWeekly');
  if (kind === 'on-repeat') return t('music.made.onRepeat');
  if (kind === 'christmas-mix') return t('music.made.christmasMix');
  if (kind === 'new-releases-songs') return t('music.made.newReleasesSongs');
  const genre = genreMixTitle(kind);
  if (genre) return t(genre.key, genre.vars);
  const chart = chartKeyOf(kind);
  if (chart) {
    const { titleKey, titleVars } = chartTitle(chart);
    return t(titleKey, titleVars);
  }
  return t('music.made.newOnServer');
}

/** The person's translator (their interface language, else English). */
function ownerT(userId: string) {
  const prefs = parseJson<User['preferences'] | null>(db.get<{ preferences: string | null }>('SELECT preferences FROM users WHERE id = ?', userId)?.preferences, null);
  return userT(prefs ? { preferences: prefs } : null);
}

/** The cover drawn on a person's playlist: their language's title over the playlist's art (null: plain art instead). */
export async function coverFor(userId: string, kind: GeneratedKind, trackIds: string[], artistIds?: string[]): Promise<string | null> {
  if (!trackIds.length) return null;
  return playlistCover(kind, titleWith(ownerT(userId), kind), coverArt(kind, trackIds, artistIds));
}

/** The English title stored in `items.title` (clients show the translation key; see items.ts generatedTitle). */
function englishTitle(kind: GeneratedKind): string {
  return titleWith(translator('en'), kind);
}

/** "A, B, C and more" in the owner's language: the given artists, else the most frequent artists of the tracks. */
function overviewFor(userId: string, trackIds: string[], artistIds: string[] | undefined): string | null {
  let ids = artistIds?.filter(Boolean) ?? [];
  if (!ids.length) {
    const counts = new Map<string, number>();
    for (const r of db.iterate<{ a: string | null }>('SELECT i.grandparent_id a FROM json_each(?) j CROSS JOIN items i ON i.id = j.value ORDER BY j.key', JSON.stringify(trackIds))) {
      if (r.a) counts.set(r.a, (counts.get(r.a) ?? 0) + 1);
    }
    ids = [...counts].sort((x, y) => y[1] - x[1]).map(([a]) => a); // stable: ties keep first-appearance order
  }
  const names: string[] = [];
  for (const id of ids) {
    if (names.length >= OVERVIEW_ARTISTS) break;
    const name = db.get<{ title: string }>("SELECT title FROM items WHERE id = ? AND type = 'artist'", id)?.title;
    if (name && !names.includes(name)) names.push(name);
  }
  if (!names.length) return null;
  return ownerT(userId)('music.made.artists', { artists: names.join(', ') });
}

/** Daily Mix or a genre mix without a collage: the first of its artists with a picture; anything else: the first track's
 *  art. */
function fallbackPoster(kind: GeneratedKind, trackIds: string[], artistIds: string[] | undefined): string | null {
  if (kind.startsWith('daily-mix-') || kind.startsWith('genre-')) {
    for (const a of artistIds ?? []) {
      const p = db.get<{ poster: string | null }>('SELECT poster FROM items WHERE id = ?', a)?.poster;
      if (p) return p;
    }
  }
  return db.get<{ poster: string | null }>(
    `SELECT COALESCE(i.poster, al.poster, ar.poster) poster FROM json_each(?) j CROSS JOIN items i ON i.id = j.value
     LEFT JOIN items al ON al.id = i.parent_id LEFT JOIN items ar ON ar.id = i.grandparent_id
     WHERE COALESCE(i.poster, al.poster, ar.poster) IS NOT NULL ORDER BY j.key LIMIT 1`, JSON.stringify(trackIds.slice(0, 50)))?.poster ?? null;
}

/**
 * Store `trackIds` (in order) as the person's `kind` playlist: found by (owner, kind) or created, members replaced in
 * one transaction (a reader sees the old list or the new one, never an empty one), `generated_at`, title, overview
 * and poster refreshed. Tracks deleted since they were picked are skipped. An empty list (or one with nothing left)
 * removes the playlist. Returns the playlist id, or '' when there is none. `meta.cover`: a ready generated cover
 * (coverFor); without it the first artist's or track's art is used. `meta.order`: the playlist's place among the
 * person's genre mixes or among the charts (1 first), kept at the front of `sort_title` so Made for you shows them in
 * that order (items.ts GENERATED_ORDER).
 */
export function publishGenerated(userId: string, kind: GeneratedKind, trackIds: string[], meta: { artistIds?: string[]; cover?: string | null; order?: number } = {}): string {
  if (kind === 'liked') throw new Error('Liked Songs is kept by liked.ts, not published here');
  const old = db.get<{ id: string; poster: string | null }>("SELECT id, poster FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = ?", userId, kind);
  const ids = [...new Set(trackIds)];
  const title = englishTitle(kind);
  const sortKey = meta.order != null ? `${String(meta.order).padStart(2, '0')} ${sortTitle(title)}` : sortTitle(title);
  const overview = ids.length ? overviewFor(userId, ids, meta.artistIds) : null;
  const poster = ids.length ? meta.cover || fallbackPoster(kind, ids, meta.artistIds) : null;
  const now = nowIso();
  let kept = '';
  db.tx(() => {
    if (!ids.length) {
      if (old) db.run('DELETE FROM items WHERE id = ?', old.id);
      return;
    }
    const id = old?.id ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    if (!old) db.insert('items', { id, library_id: null, type: 'playlist', title, sort_title: sortKey, added_at: now, updated_at: now, owner_id: userId, generated: kind, generated_at: now, playlist_kind: 'music' });
    db.run('DELETE FROM collection_items WHERE collection_id = ?', id);
    let sort = 0;
    for (const t of ids) {
      if (db.run('INSERT INTO collection_items (collection_id, item_id, sort) SELECT ?, id, ? FROM items WHERE id = ?', id, sort + 1, t).changes) sort++;
    }
    if (!sort) {
      db.run('DELETE FROM items WHERE id = ?', id);
      return;
    }
    // shared = 0: a generated playlist is never shared, whatever an old row says.
    db.run('UPDATE items SET title = ?, sort_title = ?, overview = ?, poster = ?, shared = 0, generated_at = ?, updated_at = ? WHERE id = ?',
      title, sortKey, overview, poster, now, now, id);
    kept = id;
  });
  if (old?.poster && old.poster !== (kept ? poster : null)) dropUnusedCover(old.poster);
  return kept;
}

/* ------------------------------ covers ------------------------------ */

/** Liked Songs gets its cover (the same for everyone; generated playlists take no uploaded artwork). */
export async function setLikedCover(userId: string): Promise<void> {
  const row = db.get<{ id: string; poster: string | null }>("SELECT id, poster FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = 'liked'", userId);
  if (!row) return;
  const img = await likedCover();
  if (img && row.poster !== img) db.run("UPDATE items SET poster = ? WHERE id = ? AND generated = 'liked'", img, row.id);
}

/** A replaced collage nothing shows any more (a copy of the playlist may still use it) is deleted with its image row. */
export function dropUnusedCover(imageId: string): void {
  const src = db.get<{ source: string }>('SELECT source FROM images WHERE id = ?', imageId)?.source;
  if (!src || !path.resolve(src).startsWith(MIX_COVER_DIR() + path.sep)) return;
  // Still shown somewhere (a copy of the playlist, a collection that took its picture)?
  if (db.get('SELECT 1 FROM items WHERE poster = ? OR thumb = ? OR backdrop = ? LIMIT 1', imageId, imageId, imageId)) return;
  fs.rmSync(src, { force: true });
  db.run('DELETE FROM images WHERE id = ?', imageId);
}

/* ------------------------------ schedule ------------------------------ */

export type MadeForYouStep = 'daily-mix' | 'on-repeat' | 'liked' | 'discover-weekly' | 'genre-mixes' | 'new-on-server' | 'new-releases-songs' | 'new-releases'
  | 'christmas-mix' | 'charts';

/** weekday: null = every day, else 0 (Sunday) … 6; a missed day is caught up at the next run. */
const STEPS: { step: MadeForYouStep; weekday: number | null }[] = [
  { step: 'liked', weekday: null },
  { step: 'on-repeat', weekday: null },
  { step: 'daily-mix', weekday: null },
  { step: 'christmas-mix', weekday: null }, // published in season only; out of season the empty list removes it
  { step: 'discover-weekly', weekday: 1 },
  { step: 'genre-mixes', weekday: 1 },
  { step: 'new-on-server', weekday: 5 },
  { step: 'new-releases-songs', weekday: 5 },
  { step: 'new-releases', weekday: 5 }, // run for everyone at once after the pass (onFriday), marked done per person
  { step: 'charts', weekday: 5 }, // after the pass: the charts fetched once (refreshCharts), then each person's playlists
];
const DAY_STARTS_AT_HOUR = 4;
const ACTIVE_DAYS = 60;

/**
 * A step's version, bumped when its list changes meaning so it runs again at the next pass instead of waiting for its
 * weekday: v2 of new-on-server is Newly added (7 days), replacing New on <server>, whose list could reach 30 days back.
 */
const STEP_VERSION: Partial<Record<MadeForYouStep, number>> = { 'new-on-server': 2 };

/** The settings kv key holding the schedule day a person's step last ran (`mfy:<userId>:<step>[.v<n>]`). */
export const stepKvKey = (userId: string, step: MadeForYouStep) =>
  `mfy:${userId}:${step}${STEP_VERSION[step] ? `.v${STEP_VERSION[step]}` : ''}`;

/** The schedule day (server local time): a day starts at 04:00, so 02:00 on Friday still counts as Thursday. */
function scheduleDay(now: number): Date {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getHours() < DAY_STARTS_AT_HOUR ? 1 : 0), 12);
}

/** The latest schedule day on `weekday` (0 = Sunday … 6), today included. */
function latestWeekday(now: number, weekday: number): Date {
  const today = scheduleDay(now);
  return new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() - weekday + 7) % 7), 12);
}

/** Steps due for this person: never done, or not done since the latest scheduled day (today, last Monday/Friday). */
export function dueSteps(userId: string, now: number = Date.now()): MadeForYouStep[] {
  return STEPS.filter(({ step, weekday }) => {
    const since = weekday === null ? scheduleDay(now) : latestWeekday(now, weekday);
    const last = getKv<string | null>(stepKvKey(userId, step), null);
    return !last || last < dayKey(since.getTime());
  }).map((s) => s.step);
}

/**
 * Enabled people with a music play in the last 60 days, and new listeners (no liked songs, hardly any plays) who can
 * hear music and used the server in that time: they get the starter lists of new music.
 */
function activeUserIds(now: number = Date.now()): string[] {
  const since = new Date(now - ACTIVE_DAYS * DAY).toISOString();
  const listening = db.all<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.disabled = 0 AND EXISTS (SELECT 1 FROM play_history p JOIN items i ON i.id = p.item_id
       WHERE p.user_id = u.id AND i.type = 'track' AND p.started_at >= ?) ORDER BY u.id`, since).map((r) => r.id);
  const known = new Set(listening);
  const fresh = db.all<{ id: string }>('SELECT u.id FROM users u WHERE u.disabled = 0 AND u.last_seen_at >= ? AND u.last_seen_at <= ? ORDER BY u.id', since, new Date(now).toISOString())
    .map((r) => r.id)
    .filter((id) => !known.has(id) && isNewListener(id, now) && hasMusicAccess(getUser(id)));
  return [...listening, ...fresh].sort();
}

/**
 * The New releases to request step, for everyone it is due for in this pass (MusicBrainz; never throws — a failure
 * keeps the previous lists). Returns the people whose list was written.
 */
export async function onFriday(userIds: string[], progress: (p: number) => void = () => {}): Promise<string[]> {
  return refreshNewReleases(userIds, progress);
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

/** The settings kv keys: the schedule day the weekly artist-country fill last stored something, and last tried. */
const COUNTRY_FILL_KEY = 'mfy:artist-countries';
const COUNTRY_TRY_KEY = 'mfy:artist-countries:tried';
const COUNTRY_FILL_LIMIT = 200;

/**
 * Once per Monday (caught up at the next run when missed), not per listener, after everyone's lists (200 lookups at
 * about a second each must not hold them up): ask MusicBrainz for the country of up to 200 artists (region mixes read
 * it). Never throws. A run that stored nothing (MusicBrainz down) does not use up the week; it is tried again at most
 * once a day.
 */
async function weeklyArtistCountries(now: number): Promise<void> {
  try {
    const today = scheduleDay(now);
    const last = getKv<string | null>(COUNTRY_FILL_KEY, null);
    if (last && last >= dayKey(latestWeekday(now, 1).getTime())) return;
    if (getKv<string | null>(COUNTRY_TRY_KEY, null) === dayKey(today.getTime())) return;
    setKv(COUNTRY_TRY_KEY, dayKey(today.getTime()));
    const n = await fillArtistCountries(COUNTRY_FILL_LIMIT);
    if (n) {
      setKv(COUNTRY_FILL_KEY, dayKey(today.getTime()));
      log.info(`Made for you: stored the country of ${n} artist(s)`);
    }
  } catch (e) {
    log.error('Made for you: the artist country fill failed', e);
  }
}

/** The settings kv keys: the schedule day the charts were last fetched (at least one stored), and last tried. */
export const CHARTS_FETCHED_KEY = 'mfy:charts';
export const CHARTS_TRY_KEY = 'mfy:charts:tried';

/**
 * Fetch the charts (refreshCharts) unless they were already fetched since the latest Friday: once a week for the
 * server, however many passes and listeners. A run that stored no chart (offline, every source down) does not use up
 * the week; it is tried again at most once a day. Never throws: a chart that can't be fetched keeps last week's, and
 * the playlists are made from what is stored. Returns true when this call stored at least one chart.
 */
async function weeklyCharts(now: number): Promise<boolean> {
  try {
    if (chartsFetchedThisWeek(now)) return false;
    const today = dayKey(scheduleDay(now).getTime());
    if (getKv<string | null>(CHARTS_TRY_KEY, null) === today) return false;
    setKv(CHARTS_TRY_KEY, today);
    if (!(await refreshCharts())) return false;
    setKv(CHARTS_FETCHED_KEY, today);
    return true;
  } catch (e) {
    log.error('Made for you: the chart refresh failed; the stored charts are used', e);
    return false;
  }
}

/** Whether at least one chart was stored since the latest Friday. */
function chartsFetchedThisWeek(now: number): boolean {
  const last = getKv<string | null>(CHARTS_FETCHED_KEY, null);
  return !!last && last >= dayKey(latestWeekday(now, 5).getTime());
}

/**
 * One person's chart playlists from the stored charts, in chartKeys order (countries as configured, then Top
 * Worldwide): the matched songs they may hear, none with fewer than 10. A chart taken out of the settings loses its
 * playlist. Returns false when the person was deleted meanwhile (nothing more is written for them).
 */
async function refreshUserCharts(userId: string): Promise<boolean> {
  const exists = () => !!db.get('SELECT 1 FROM users WHERE id = ?', userId);
  if (!exists()) return false;
  const user = getUser(userId);
  const keys = chartKeys();
  for (const [i, key] of keys.entries()) {
    const kind: GeneratedKind = `chart-${key}`;
    const ids = chartTrackIds(user, key);
    publishGenerated(userId, kind, ids, { cover: await coverFor(userId, kind, ids), order: i + 1 }); // shown in this order
    if (!exists()) return false;
  }
  const keep = new Set<string>(keys.map((k) => `chart-${k}`));
  for (const r of db.all<{ generated: GeneratedKind }>("SELECT generated FROM items WHERE type = 'playlist' AND owner_id = ? AND generated LIKE 'chart-%'", userId)) {
    if (!keep.has(r.generated)) publishGenerated(userId, r.generated, []);
  }
  return exists();
}

/** What a pass computes once for all its listeners (nothing in it depends on the listener). */
interface PassCache {
  /** recentReleases(now), for New releases. */
  released?: Map<string, number>;
  /** genreMixPools(map) and freshTracks(now), for the genre mixes. */
  genrePools?: Map<string, string[]>;
  fresh?: Map<string, number>;
}

/** The steps run by the caller after everyone's other lists. */
type DeferredStep = 'new-releases' | 'charts';

/**
 * Refresh whatever is due for one person. Returns their due steps the caller runs after the pass (New releases to
 * request, the charts).
 */
async function refreshUser(userId: string, now: number, pass: PassCache = {}): Promise<DeferredStep[]> {
  const steps = dueSteps(userId, now);
  if (!steps.length) return [];
  const exists = () => !!db.get('SELECT 1 FROM users WHERE id = ?', userId);
  if (!exists()) return []; // deleted since the pass started: nothing to do, and not a failure
  const user = getUser(userId);
  const day = dayKey(scheduleDay(now).getTime());
  let profile: ListeningProfile | null = null;
  let played: Set<string> | null = null;
  let fresh: Map<string, number> | null = null;
  // Fresh per step (the steps yield in between and the map may change); the allowed set is cached, the profile and
  // the played set are computed once.
  const gen = (): { p: ListeningProfile; ctx: MadeForYouCtx } => {
    const allowed = allowedTracks(user); // enforced rules only — never the listener's own preset
    played ??= playedTrackIds(userId);
    profile ??= listeningProfile(userId, now);
    return { p: profile, ctx: { user, allowed, map: getFeatureMap(), now, played } };
  };
  /** The context with every track's freshness, for the starter lists (computed once per person). */
  const withFresh = (ctx: MadeForYouCtx): MadeForYouCtx => ({ ...ctx, fresh: (fresh ??= freshTracks(now)) });
  const deferred: DeferredStep[] = [];
  for (const step of steps) {
    if (!exists()) return []; // deleted while we yielded: write nothing more for them
    if (step === 'new-releases' || step === 'charts') {
      deferred.push(step); // marked done by refreshMadeForYou once it has run
      continue;
    }
    // Each list with its generated cover (coverFor), drawn before the list is stored.
    const publish = async (kind: GeneratedKind, ids: string[], artistIds?: string[], order?: number) =>
      publishGenerated(userId, kind, ids, { artistIds, cover: await coverFor(userId, kind, ids, artistIds), order });
    if (step === 'liked') {
      rebuildLiked(userId);
      await setLikedCover(userId);
    } else if (step === 'on-repeat') {
      const { p, ctx } = gen();
      await publish('on-repeat', onRepeat(p, ctx));
    } else if (step === 'daily-mix') {
      const { p, ctx } = gen();
      const mixes = mixNeedsHistory(p, ctx.map) ? starterMixes(p, withFresh(ctx)) : dailyMixes(p, ctx);
      for (let n = 1; n <= MIX_COUNT; n++) {
        const m = mixes[n - 1];
        await publish(`daily-mix-${n}` as GeneratedKind, m?.trackIds ?? [], m?.artistIds);
      }
    } else if (step === 'christmas-mix') {
      const { p, ctx } = gen();
      await publish('christmas-mix', christmasMix(p, ctx));
    } else if (step === 'discover-weekly') {
      const { p, ctx } = gen();
      const current = db.get<{ id: string }>("SELECT id FROM items WHERE type = 'playlist' AND owner_id = ? AND generated = 'discover-weekly'", userId)?.id;
      const lastWeek = current ? db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', current).map((r) => r.item_id) : [];
      await publish('discover-weekly', discoverNeedsHistory(p) ? starterDiscover(p, withFresh(ctx), lastWeek) : discoverWeekly(p, ctx, lastWeek));
    } else if (step === 'genre-mixes') {
      const { p, ctx } = gen();
      const mixes = genreMixes(p, { ...ctx, genrePools: (pass.genrePools ??= genreMixPools(ctx.map)), fresh: (pass.fresh ??= freshTracks(now)) });
      for (const [i, m] of mixes.entries()) await publish(m.kind, m.trackIds, m.artistIds, i + 1); // shown in this order
      // A mix the person no longer gets (too few songs, not in their top 8 any more) goes.
      const keep = new Set<string>(mixes.map((m) => m.kind));
      for (const r of db.all<{ generated: GeneratedKind }>("SELECT generated FROM items WHERE type = 'playlist' AND owner_id = ? AND generated LIKE 'genre-%'", userId)) {
        if (!keep.has(r.generated)) await publish(r.generated, []);
      }
    } else if (step === 'new-releases-songs') {
      const { p, ctx } = gen();
      await publish('new-releases-songs', newReleaseSongs(p, { ...ctx, released: (pass.released ??= recentReleases(now)) }));
    } else {
      const { p, ctx } = gen();
      await publish('new-on-server', newOnServer(p, ctx));
    }
    if (!exists()) return []; // deleted during the step: leave no schedule key behind
    setKv(stepKvKey(userId, step), day);
    await yieldNow();
  }
  return deferred;
}

/**
 * The `made-for-you` task: every active person, one at a time, yielding between steps. One person's failure is
 * logged and the others still run; the task then reports the failure.
 */
export async function refreshMadeForYou(progress: (p: number) => void = () => {}, now: number = Date.now()): Promise<void> {
  const users = activeUserIds(now);
  const friday: string[] = [];
  const charts: string[] = [];
  const pass: PassCache = {};
  let failed = 0;
  for (let i = 0; i < users.length; i++) {
    try {
      const deferred = await refreshUser(users[i], now, pass);
      if (deferred.includes('new-releases')) friday.push(users[i]);
      if (deferred.includes('charts')) charts.push(users[i]);
    } catch (e) {
      failed++;
      log.error(`Made for you failed for user ${users[i]}`, e);
    }
    progress(Math.round(((i + 1) / users.length) * 90));
    await yieldNow();
  }
  if (friday.length) {
    try {
      const day = dayKey(scheduleDay(now).getTime());
      for (const u of await onFriday(friday, (p) => progress(90 + Math.round(Math.min(100, Math.max(0, p)) / 10)))) setKv(stepKvKey(u, 'new-releases'), day);
    } catch (e) {
      failed++;
      log.error('Made for you: the Friday step failed', e);
    }
  }
  // The charts are fetched when someone's chart step is due, or again (at most once a day) while this week's fetch
  // has stored nothing. A later retry that stores them rebuilds the chart playlists of everyone in the pass, whose
  // chart step was already done from what was stored before.
  if (charts.length || !chartsFetchedThisWeek(now)) {
    const fetched = await weeklyCharts(now);
    const day = dayKey(scheduleDay(now).getTime());
    for (const u of fetched ? users : charts) {
      try {
        if (await refreshUserCharts(u)) setKv(stepKvKey(u, 'charts'), day);
      } catch (e) {
        failed++;
        log.error(`Made for you: the charts failed for user ${u}`, e);
      }
      await yieldNow();
    }
  }
  await weeklyArtistCountries(now); // after the lists: region mixes use the countries of earlier passes
  progress(100);
  if (failed) throw new Error(`Made for you failed for ${failed} step(s); see the server log`);
}
