/**
 * Your DJ: a personal set from the listener's own library in themed segments (On repeat, Throwbacks, Forgotten
 * favourites, Deep cuts, Recently added, a genre, a decade, a time-of-day mood, or a typed request), 4–6 tracks per
 * batch ordered with the mix scoring for smooth transitions, each with a reason label. Tracks the DJ played come back
 * only after a cooldown (default 7 days) and artists are spread out; skips and loves steer it. Plays started from a
 * Your DJ batch are flagged in play history so they never count as "you play this a lot". Everything stays inside
 * the listener's DJ rules and the admin's enforced restrictions. Sessions live in memory (6 h idle TTL).
 *
 * A session plays like a club set: it starts in one set (a crate such as EDM & Dance, Hip-Hop & Rap, Latin &
 * Reggaeton, Manele, the 90s or Club night, chosen from what the listener plays at this hour or from the history a
 * restarting client sends) and every batch comes from that set until "switch it up" moves to the next one (see the
 * switch it up section). A request plays what was asked, then the set carries on. Without any set big enough (tiny
 * libraries) the session falls back to themed segments narrowed to its current style, which drifts a little with each
 * batch and changes family only on "switch it up" or a request.
 *
 * A new listener (no liked songs, hardly any plays: music/fresh.ts isNewListener) has nothing for the personal segments
 * to draw on, so their DJ favours new music: the session starts from the style of the library's freshest songs, opens
 * with a "New music" segment (newly released and newly added songs, freshest first; kind `recent`) and comes back to it
 * every other segment.
 */
import crypto from 'node:crypto';
import type { DjRules, DjSegment, DjSegmentKind, DjSession, TrackAnalysis, User } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { accessClause, itemsByIds } from '../items.js';
import { getSettings } from '../settings.js';
import { bus } from '../events.js';
import { logger } from '../../util/log.js';
import { getAnalyses, upgradeLazily } from './analysis.js';
import { buildMix, CHRISTMAS_MIN, orderTracks, tempoTier } from './mix.js';
import { effectiveRules, rulesWhere, type EffectiveRules } from './rules.js';
import { findSeed, libraryGenres, parsePrompt, parsePromptRules, type ParsedPrompt } from './ai.js';
import { REAL_PLAY } from '../facts.js';
import { makeBreak, yourDjCommentary } from './host/breaks.js';
import { getFeatureMap, type FeatureMap } from '../music/featureMap.js';
import { allowedTracks } from '../music/allowed.js';
import { freshestFirst, freshTracksCached, isNewListener } from '../music/fresh.js';
import { familyRelation, resolveStyle, type Family } from '../music/genres.js';
import { inChristmasSeason } from '../music/occasion.js';
import { blendProfiles, ladderLevel, narrowByLadder, profileOf, topFamily, type LadderLevel, type StyleProfile } from '../music/similarity.js';

const log = logger('your-dj');
const TTL = 6 * 3600000;
const DAY = 86400000;

interface Segment extends DjSegment {
  /** Batches served from this segment so far. */
  batches: number;
  /** Builder parameters (genre / decade / mood / request). */
  param?: string;
  /** The set (lane key) this segment plays from. */
  lane?: string;
  request?: ParsedPrompt;
}

interface Sess {
  id: string;
  userId: string;
  rules: { rules?: unknown; presetId?: unknown };
  touched: number;
  segment: Segment;
  kinds: DjSegmentKind[];
  served: Set<string>;
  /** Genre / decade / mood segments used (not repeated in a session). */
  params: string[];
  /** First item of each segment → the segment (for the segment intro break). */
  starts: Map<string, DjSegment>;
  /** The current style: segments are narrowed to it and it moves a little with every batch. */
  profile: StyleProfile;
  /** The family last announced ("Moving into …"). */
  family: Family | null;
  /** No liked songs and hardly any plays when the session started: favour new music (see the header). */
  newListener: boolean;
  /** "Switch it up" lanes used so far (set:…, style:…, decade:…, mood:…), never repeated while others are left. */
  lanes: string[];
  /** The set playing: every batch comes from it until "switch it up" (null: themed segments, see the header). */
  set: Lane | null;
}

const sessions = new Map<string, Sess>();

function sweep() {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.touched > TTL) sessions.delete(k);
  while (sessions.size > 1000) sessions.delete(sessions.keys().next().value!);
}

export function getSession(user: User, id: string): Sess | null {
  sweep();
  const s = sessions.get(id);
  if (!s || s.userId !== user.id) return null;
  s.touched = Date.now();
  return s;
}

/** The segment that starts at `itemId` in this session (for the break planner), if any. */
export function segmentStartingAt(user: User, sessionId: string | undefined, itemId: string): DjSegment | null {
  if (!sessionId) return null;
  const s = getSession(user, sessionId);
  return s?.starts.get(itemId) ?? null;
}

/* ------------------------------ candidates ------------------------------ */

interface Row {
  id: string;
  artist_id: string | null;
  /** Builder-specific number (plays, days, year…), used for the reason label. */
  n?: number | null;
  d?: string | null;
}

interface Ctx {
  user: User;
  rules: EffectiveRules;
  history: Set<string>;
  /** Tracks the DJ played within the cooldown (excluded first; relaxed when a small library runs dry). */
  cooldownDays: number;
  hour: number;
  /** Cooldown relaxation (small libraries): every segment kind is tried at a level before relaxing further. */
  relax?: number;
  /** The session's current style (genre segments only try genres of its family or a related one). */
  profile?: StyleProfile;
  /** New listener: the `recent` segment is New music (fresh releases and additions) rather than Recently added. */
  newListener?: boolean;
  /**
   * The playing set's track ids (JSON array), set only around the themed builders inside a small set (SET_SQL_SHARE):
   * their queries then look only inside the set. Filtering a library-wide `ORDER BY RANDOM() LIMIT` pool to a small
   * set afterwards left almost nothing, so every kind ran at every relax level (~90 full-library queries, seconds per
   * top-up).
   */
  setIds?: string;
  /** Library-wide lookups of this call (genres, decades, energies), shared by every kind and relax level. */
  memo?: Map<string, unknown>;
}

/** A set is "small" (its themed segments look inside it in SQL: Ctx.setIds) under 1/SET_SQL_SHARE of the library. */
const SET_SQL_SHARE = 10;

/** A library-wide lookup computed once per call: ctxFor makes a fresh Ctx for every request. */
function once<T>(ctx: Ctx, key: string, f: () => T): T {
  const memo = (ctx.memo ??= new Map());
  if (!memo.has(key)) memo.set(key, f());
  return memo.get(key) as T;
}

/** Base WHERE on alias i: playable tracks the user may see, within the rules, not in history, not cooling down, not often skipped. */
function baseWhere(ctx: Ctx, relax: number): { where: string[]; params: Param[] } {
  const acc = accessClause(ctx.user, 'i');
  const rw = rulesWhere(ctx.user, ctx.rules);
  const where = [acc.sql, "i.type = 'track'", 'EXISTS (SELECT 1 FROM media m WHERE m.item_id = i.id)', ...rw.where];
  const params: Param[] = [...acc.params, ...rw.params];
  if (ctx.setIds) {
    where.push('i.id IN (SELECT value FROM json_each(?))');
    params.push(ctx.setIds);
  }
  // One JSON parameter, not a `?` per id: the SQL text stays the same whatever the history's length, so the database
  // reuses one prepared statement (a list of placeholders made a new one for every length, kept for good).
  const hist = [...ctx.history].slice(-1500);
  if (hist.length) {
    where.push('i.id NOT IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(hist));
  }
  const days = relax === 0 ? ctx.cooldownDays : relax === 1 ? Math.min(1, ctx.cooldownDays) : 0;
  if (days > 0) {
    where.push('i.id NOT IN (SELECT item_id FROM dj_served WHERE user_id = ? AND at > ?)');
    params.push(ctx.user.id, new Date(Date.now() - days * DAY).toISOString());
  }
  if (relax < 2) {
    // Skip steering: tracks skipped twice lately stay out; artists the DJ served a lot in the last 3 hours rest.
    where.push("i.id NOT IN (SELECT item_id FROM dj_feedback WHERE user_id = ? AND kind = 'skip' AND at > ? GROUP BY item_id HAVING COUNT(*) >= 2)");
    params.push(ctx.user.id, new Date(Date.now() - 60 * DAY).toISOString());
    where.push('COALESCE(i.grandparent_id, \'\') NOT IN (SELECT artist_id FROM dj_served WHERE user_id = ? AND at > ? AND artist_id IS NOT NULL GROUP BY artist_id HAVING COUNT(*) >= 3)');
    params.push(ctx.user.id, new Date(Date.now() - 3 * 3600000).toISOString());
  }
  return { where, params };
}

/** Run a builder query at the context's relax level (0 = full cooldown, 1 = a day, 2 = only this session's tracks). */
function query(ctx: Ctx, select: (w: string, p: Param[]) => Row[]): Row[] {
  const b = baseWhere(ctx, ctx.relax ?? 0);
  return select(b.where.join(' AND '), b.params);
}

const ago = (d: number, now = Date.now()) => new Date(now - d * DAY).toISOString();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthYear = (iso: string) => {
  const d = new Date(iso);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

interface Built {
  segment: Omit<Segment, 'id' | 'batches'>;
  rows: Row[];
  reason: (r: Row) => string;
}

/** Rows a builder query returns: filtered to the session's style (and no carols unless it is Christmas), then cut to SEGMENT_KEEP. */
const SEGMENT_POOL = 400;
const SEGMENT_KEEP = 60;

function onRepeat(ctx: Ctx): Built | null {
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, COUNT(h.id) n FROM items i JOIN play_history h ON h.item_id = i.id AND h.user_id = ? AND h.started_at > ? AND ${REAL_PLAY}
     WHERE ${w} GROUP BY i.id HAVING COUNT(h.id) >= 2 ORDER BY n DESC, RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ago(30), ...p));
  if (rows.length < 4) return null;
  return { segment: { kind: 'on-repeat', title: 'On repeat', reason: "Songs you've had on lately" }, rows, reason: (r) => `You've played this ${r.n} times this month` };
}

function throwbacks(ctx: Ctx): Built | null {
  // Heavy plays in a past period, not played (by you) for 4+ months.
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, COUNT(h.id) n, MAX(h.started_at) d FROM items i JOIN play_history h ON h.item_id = i.id AND h.user_id = ? AND ${REAL_PLAY}
     WHERE ${w} GROUP BY i.id HAVING COUNT(h.id) >= 3 AND MAX(h.started_at) < ? ORDER BY n DESC, RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p, ago(120)));
  if (rows.length >= 4) {
    return { segment: { kind: 'throwbacks', title: 'Throwbacks', reason: 'Songs you had on repeat a while ago' }, rows, reason: (r) => (r.d ? `Big for you around ${monthYear(r.d)}` : 'One you used to play a lot') };
  }
  // Libraries without much history yet: play counts from user data (imports, other apps).
  const ud = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, ud.play_count n, ud.last_played_at d FROM items i JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE ${w} AND ud.play_count >= 3 AND (ud.last_played_at IS NULL OR ud.last_played_at < ?) ORDER BY ud.play_count DESC, RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p, ago(120)));
  if (ud.length < 4) return null;
  return { segment: { kind: 'throwbacks', title: 'Throwbacks', reason: 'Old favourites you haven\'t played for months' }, rows: ud, reason: (r) => (r.d ? `Last played ${monthYear(r.d)}` : 'One you used to play a lot') };
}

function forgotten(ctx: Ctx): Built | null {
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, ud.rating n, (SELECT MAX(h.started_at) FROM play_history h WHERE h.user_id = ? AND h.item_id = i.id AND ${REAL_PLAY}) d
     FROM items i JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE ${w} AND (ud.favorite = 1 OR ud.rating >= 8) AND (ud.last_played_at IS NULL OR ud.last_played_at < ?) ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ctx.user.id, ...p, ago(60)));
  if (rows.length < 4) return null;
  return { segment: { kind: 'forgotten', title: 'Forgotten favourites', reason: "Songs you love but haven't played in a while" }, rows, reason: (r) => (r.d ? `A favourite you haven't played since ${monthYear(r.d)}` : 'One of your favourites') };
}

function rare(ctx: Ctx): Built | null {
  // Never / rarely played tracks by artists you do listen to (deep cuts), else anything rarely played.
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, COALESCE(ud.play_count, 0) n FROM items i LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE ${w} AND COALESCE(ud.play_count, 0) <= 1 AND i.grandparent_id IN (
       SELECT t.grandparent_id FROM play_history h JOIN items t ON t.id = h.item_id WHERE h.user_id = ? AND ${REAL_PLAY} AND t.grandparent_id IS NOT NULL GROUP BY t.grandparent_id HAVING COUNT(*) >= 3)
     ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p, ctx.user.id));
  if (rows.length >= 4) return { segment: { kind: 'rare', title: 'Deep cuts', reason: 'Rarely played songs from artists you love' }, rows, reason: (r) => (r.n ? 'You\'ve only played this once' : 'You haven\'t played this one yet') };
  const any = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, COALESCE(ud.play_count, 0) n FROM items i LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE ${w} AND COALESCE(ud.play_count, 0) <= 1 ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p));
  if (any.length < 4) return null;
  return { segment: { kind: 'rare', title: 'Rarely played', reason: 'Songs from your library you hardly ever hear' }, rows: any, reason: (r) => (r.n ? 'You\'ve only played this once' : 'You haven\'t played this one yet') };
}

function recent(ctx: Ctx): Built | null {
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, CAST((julianday('now') - julianday(i.added_at)) AS INTEGER) n FROM items i LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE ${w} AND i.added_at > ? ORDER BY COALESCE(ud.play_count, 0) ASC, i.added_at DESC LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p, ago(45)));
  if (rows.length < 4) return null;
  return { segment: { kind: 'recent', title: 'Recently added', reason: 'Fresh in your library' }, rows, reason: (r) => (r.n != null && r.n <= 1 ? 'Added today' : `Added ${r.n} days ago`) };
}

/** How many of the freshest songs a New music segment looks through (its query keeps their order). */
const FRESH_LOOK = 1500;

/** New music for a new listener: the freshest songs (newly released, newly added) they may hear, freshest first. */
function freshMusic(ctx: Ctx): Built | null {
  const ids = freshestFirst(freshTracksCached()).slice(0, FRESH_LOOK);
  if (!ids.length) return null;
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, CAST((julianday('now') - julianday(i.added_at)) AS INTEGER) n,
       COALESCE(i.release_date, al.release_date, CAST(COALESCE(i.year, al.year) AS TEXT)) d
     FROM json_each(?) j CROSS JOIN items i ON i.id = j.value LEFT JOIN items al ON al.id = i.parent_id
     WHERE ${w} ORDER BY j.key LIMIT ${SEGMENT_POOL}`, JSON.stringify(ids), ...p));
  if (rows.length < 4) return null;
  const thisYear = new Date().getFullYear();
  return {
    segment: { kind: 'recent', title: 'New music', reason: 'New releases and fresh additions to your library' },
    rows,
    reason: (r) => {
      const y = r.d ? Number(r.d.slice(0, 4)) : NaN;
      if (y >= thisYear - 1) return y === thisYear ? 'Released this year' : 'Released last year';
      return r.n != null && r.n <= 1 ? 'Added today' : r.n != null && r.n <= 60 ? `Added ${r.n} days ago` : 'Fresh in your library';
    },
  };
}

/** Genres the listener plays most (last 90 days), then the library's. */
function topGenres(ctx: Ctx): string[] {
  return once(ctx, 'topGenres', () => db.all<{ g: string; n: number }>(
    `SELECT LOWER(j.value) g, COUNT(*) n FROM play_history h JOIN items i ON i.id = h.item_id, json_each(i.genres) j
     WHERE h.user_id = ? AND h.started_at > ? AND ${REAL_PLAY} GROUP BY LOWER(j.value) ORDER BY n DESC LIMIT 8`, ctx.user.id, ago(90))
    .map((r) => r.g).filter(Boolean));
}

/** Family of a genre tag ("Rock, Pop" → the first part that has one), as the feature map reads tags. */
function genreFamily(tag: string): Family | null {
  for (const part of tag.split(/[/,;]/)) if (part.trim()) {
    const f = resolveStyle(part).family;
    if (f) return f;
  }
  return null;
}

function genre(ctx: Ctx, used: Set<string>): Built | null {
  const lib = once(ctx, 'libraryGenres', () => libraryGenres(ctx.user));
  const names = new Map(lib.map((g) => [g.toLowerCase(), g]));
  // Only genres of the session's family or a related one.
  const top = ctx.profile ? topFamily(ctx.profile) : null;
  const fits = (g: string) => !top || familyRelation(genreFamily(g), top) !== 'none';
  const order = [...topGenres(ctx).filter((g) => names.has(g)), ...lib.map((g) => g.toLowerCase()).sort(() => Math.random() - 0.5)];
  for (const g of [...new Set(order)].filter((x) => !used.has(`genre:${x}`) && fits(x)).slice(0, 6)) {
    const rows = query(ctx, (w, p) => db.all<Row>(
      `SELECT i.id, i.grandparent_id artist_id FROM items i WHERE ${w} AND (EXISTS (SELECT 1 FROM json_each(i.genres) j WHERE LOWER(j.value) = ?)
        OR (COALESCE(i.genres, '[]') = '[]' AND EXISTS (SELECT 1 FROM items ga, json_each(ga.genres) j WHERE ga.id = i.parent_id AND LOWER(j.value) = ?))) ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ...p, g, g));
    if (rows.length >= 4) {
      const name = names.get(g) ?? g;
      return { segment: { kind: 'genre', title: name, reason: `Because you like ${name}`, param: g }, rows, reason: () => `${name} from your library` };
    }
  }
  return null;
}

function decade(ctx: Ctx, used: Set<string>): Built | null {
  const yr = "COALESCE(i.year, (SELECT ya.year FROM items ya WHERE ya.id = i.parent_id))";
  const fav = once(ctx, 'favDecades', () => db.all<{ dec: number }>(
    `SELECT (${yr} / 10) * 10 dec, COUNT(*) n FROM play_history h JOIN items i ON i.id = h.item_id WHERE h.user_id = ? AND ${REAL_PLAY} AND ${yr} > 1900 GROUP BY dec ORDER BY n DESC LIMIT 4`, ctx.user.id).map((r) => r.dec));
  const libDecs = [...once(ctx, 'libDecades', () => db.all<{ dec: number }>(`SELECT DISTINCT (${yr} / 10) * 10 dec FROM items i WHERE i.type = 'track' AND ${yr} > 1900 LIMIT 20`).map((r) => r.dec))]
    .sort(() => Math.random() - 0.5);
  for (const d of [...new Set([...fav, ...libDecs])].filter((x) => !used.has(`decade:${x}`)).slice(0, 5)) {
    const rows = query(ctx, (w, p) => db.all<Row>(`SELECT i.id, i.grandparent_id artist_id, ${yr} n FROM items i WHERE ${w} AND ${yr} BETWEEN ? AND ? ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ...p, d, d + 9));
    if (rows.length >= 4) return { segment: { kind: 'decade', title: `Back to the ${d}s`, reason: `A trip to the ${d}s`, param: String(d) }, rows, reason: (r) => (r.n ? `From ${r.n}` : `From the ${d}s`) };
  }
  return null;
}

/** Time-of-day mood from analysed energy: mellow mornings and late nights, upbeat afternoons, feel-good evenings. */
function mood(ctx: Ctx): Built | null {
  const h = ctx.hour;
  const m = h < 5 || h >= 22 ? { title: 'Late-night chill', reason: 'Something calm for the late hours', lo: 0, hi: 0.4, dir: 'ASC' }
    : h < 11 ? { title: 'Easy morning', reason: 'A mellow start to the day', lo: 0, hi: 0.5, dir: 'ASC' }
    : h < 17 ? { title: 'Afternoon lift', reason: 'Upbeat songs for the afternoon', lo: 0.5, hi: 1, dir: 'DESC' }
    : { title: 'Evening feel-good', reason: 'Feel-good energy for the evening', lo: 0.45, hi: 0.9, dir: 'DESC' };
  // Energy is relative to the library: use percentiles of the analysed tracks.
  const all = once(ctx, 'energies', () => db.all<{ e: number }>('SELECT energy e FROM track_analysis WHERE error IS NULL AND energy > 0 ORDER BY energy').map((r) => r.e));
  if (all.length < 8) return null;
  const pct = (q: number) => all[Math.min(all.length - 1, Math.max(0, Math.round(q * (all.length - 1))))];
  const rows = query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id FROM items i JOIN track_analysis ta ON ta.item_id = i.id WHERE ${w} AND ta.energy BETWEEN ? AND ? ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`, ...p, pct(m.lo), pct(m.hi)));
  if (rows.length < 4) return null;
  return { segment: { kind: 'mood', title: m.title, reason: m.reason, param: m.title }, rows, reason: () => m.reason };
}

/** Last resort inside the rules: anything playable. */
function anything(ctx: Ctx): Built | null {
  const rows = query(ctx, (w, p) => db.all<Row>(`SELECT i.id, i.grandparent_id artist_id FROM items i LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ? WHERE ${w} ORDER BY COALESCE(ud.favorite, 0) DESC, RANDOM() LIMIT ${SEGMENT_POOL}`, ctx.user.id, ...p));
  if (!rows.length) return null;
  return { segment: { kind: 'mood', title: 'From your library', reason: 'A mix from your library' }, rows, reason: () => 'From your library' };
}

const ROTATION: DjSegmentKind[] = ['on-repeat', 'forgotten', 'genre', 'recent', 'throwbacks', 'decade', 'rare', 'mood'];

function build(kind: DjSegmentKind, ctx: Ctx, used: Set<string>): Built | null {
  switch (kind) {
    case 'on-repeat': return onRepeat(ctx);
    case 'throwbacks': return throwbacks(ctx);
    case 'forgotten': return forgotten(ctx);
    case 'rare': return rare(ctx);
    case 'recent': return ctx.newListener ? freshMusic(ctx) ?? recent(ctx) : recent(ctx);
    case 'genre': return genre(ctx, used);
    case 'decade': return decade(ctx, used);
    case 'mood': return mood(ctx);
    default: return null;
  }
}

/**
 * A builder's pool narrowed to the session's style: carols out unless the session is in a Christmas mood, then the
 * closest ladder level with at least 4 tracks. A pool that only reaches "anything" (level 3) skips the builder when
 * the session has a style, so the rotation tries the next kind; `anyLevel` (the last resort) still takes it, and keeps
 * its carols rather than play nothing. Decade and rarely-played titles name the family reached.
 */
function near(map: FeatureMap, built: Built | null, p: StyleProfile, anyLevel = false): Built | null {
  if (!built) return null;
  let rows = p.christmas >= 0.5 ? built.rows : built.rows.filter((r) => !map.byId(r.id)?.christmas);
  if (!rows.length && anyLevel) rows = built.rows;
  const top = topFamily(p);
  const levelOf = (r: Row): LadderLevel => {
    const t = map.byId(r.id);
    if (!t) return 3;
    const l = ladderLevel(map, p, t);
    // A track whose own family is neither the session's nor a neighbour stays on the last rung even when one of its
    // tags matches (a "Hip-Hop/Rap, Rock, Pop" track in a Rock set), so one cross-tagged song can't open the door.
    return l < 3 && top && t.family && familyRelation(t.family, top) === 'none' ? 3 : l;
  };
  const narrowed = narrowByLadder(rows, levelOf, 4);
  if (narrowed.level === 3 && p.styles.size && !anyLevel) return null;
  rows = narrowed.items.slice(0, SEGMENT_KEEP);
  if (rows.length < (anyLevel ? 1 : 4)) return null;
  let segment = built.segment;
  const reached = narrowed.level < 3 ? topFamily(profileOf(map, rows.map((r) => r.id))) : null;
  if (reached && (segment.kind === 'decade' || segment.kind === 'rare')) segment = { ...segment, title: `${segment.title}: ${reached}` };
  return { ...built, segment, rows };
}

function buildNear(kind: DjSegmentKind, ctx: Ctx, used: Set<string>, p: StyleProfile): Built | null {
  return near(getFeatureMap(), build(kind, ctx, used), p);
}

/* ------------------------------ styles ------------------------------ */

/** A family's own styles, weighted by how many of the given tracks carry them. */
function familyProfile(map: FeatureMap, allowed: Uint8Array, family: Family): StyleProfile {
  const styles = new Map<number, number>();
  let sum = 0;
  for (let i = 0; i < map.size && i < allowed.length; i++) {
    if (!allowed[i]) continue;
    const t = map.at(i);
    if (t.family !== family || t.christmas) continue;
    for (const s of t.styles) if (map.styleFamily(s) === family) { styles.set(s, (styles.get(s) ?? 0) + 1); sum++; }
  }
  for (const [k, v] of styles) styles.set(k, v / sum);
  return { styles, families: new Map([[family, 1]]), z: null, sound: null, christmas: 0, artistIds: new Set() };
}

/** Allowed tracks per family (carols left out: a switch into "Pop" that is all carols would play nothing). */
function familySizes(map: FeatureMap, allowed: Uint8Array): Map<Family, number> {
  const out = new Map<Family, number>();
  for (let i = 0; i < map.size && i < allowed.length; i++) {
    const t = map.at(i);
    if (allowed[i] && t.family && !t.christmas) out.set(t.family, (out.get(t.family) ?? 0) + 1);
  }
  return out;
}

/** Track ids of the listener's real plays since `since`, newest first (one per play, so a play count weighs). */
function playsSince(user: User, since: string): { id: string; at: string }[] {
  return db.all<{ id: string; at: string }>(
    `SELECT h.item_id id, h.started_at at FROM play_history h WHERE h.user_id = ? AND h.started_at > ? AND ${REAL_PLAY} ORDER BY h.started_at DESC LIMIT 5000`, user.id, since);
}

/**
 * Where a new session starts: what the listener played in the last 30 days within two hours of this hour of the day;
 * with fewer than 10 such plays, the last 90 days at any hour; with none, the style of the freshest songs they may hear
 * (newly released and newly added: fresh.ts), else the largest family they may hear. Only
 * tracks within `rules` (their preset) count, so a Jazz preset starts in Jazz. Christmas plays never count: a new
 * session is ordinary music (Christmas music is a request or the seasonal chip away).
 */
/** How many of the freshest songs give a new listener's session its starting style. */
const FRESH_START = 40;

export function startingProfile(user: User, hour: number, now = Date.now(), rules: DjRules[] = []): StyleProfile {
  const allowed = allowedTracks(user, { rules });
  const map = getFeatureMap(); // after allowedTracks, which may reload it
  const ok = (id: string) => {
    const t = map.byId(id);
    return !!t && !!allowed[t.idx] && !t.christmas;
  };
  let ids = playsSince(user, ago(30, now)).filter((r) => {
    const d = Math.abs(new Date(r.at).getHours() - hour);
    return Math.min(d, 24 - d) <= 2 && ok(r.id);
  }).map((r) => r.id);
  if (ids.length < 10) ids = playsSince(user, ago(90, now)).map((r) => r.id).filter(ok);
  const p = profileOf(map, ids);
  if (p.styles.size) return p;
  // The freshest songs they may hear: up to 40, and only those at least half as fresh as the freshest (a few new songs
  // in an old library set the style, not the old songs after them).
  const scores = freshTracksCached(now);
  const ranked = freshestFirst(scores).filter(ok);
  const best = ranked.length ? scores.get(ranked[0])! : 0;
  const fresh = ranked.filter((id) => scores.get(id)! >= best / 2).slice(0, FRESH_START);
  const fp = profileOf(map, fresh);
  if (fp.styles.size) return fp;
  const largest = [...familySizes(map, allowed)].sort((a, b) => b[1] - a[1])[0];
  return largest ? familyProfile(map, allowed, largest[0]) : p;
}

/* ------------------------------ switch it up ------------------------------ */

/**
 * Sets (lanes). A session plays one set at a time, like a club set, and "switch it up" moves to the next, so the music
 * really changes kind (reggaeton, hip hop, manele, dance, the 80s, the 90s, club music, driving music…) and then stays
 * there. Lane types take turns (mostly genre sets, with a decade and a mood in between: LANE_TYPES), a lane is not used twice in a session
 * while others are left, and within a type the pick is weighted by what the listener plays, with some chance for
 * everything (+1 each).
 *  - set: a family's tracks under a club-style name (Electronic plus dance pop is "EDM & Dance", Hip Hop is "Hip-Hop &
 *    Rap", Latin is "Latin & Reggaeton"…), or a tag outside the vocabulary (such as "Manele" or "Romanian Dance")
 *    that is the main style of its tracks; at least laneMin tracks the listener may hear, another family than the
 *    current one when there is one;
 *  - decade: a decade with at least laneMin tracks;
 *  - mood: club (energetic, 115–135 BPM), driving (steady, 90–128 BPM) or chill-out (calm), from the analysis.
 */
/** A lane needs this many tracks: 20, fewer in small libraries (a fifteenth of what the listener may hear, at least 8). */
const laneMin = (total: number) => Math.max(8, Math.min(20, Math.round(total / 15)));
// Mostly genre sets: a session opens in one, so the first switch moves to another set, then a decade, a set, a mood.
const LANE_TYPES = ['set', 'set', 'decade', 'set', 'mood'] as const;
/** Club-style names for a family's set. */
const SET_TITLES: Partial<Record<Family, string>> = {
  Electronic: 'EDM & Dance', 'Hip Hop': 'Hip-Hop & Rap', Latin: 'Latin & Reggaeton', 'R&B & Soul': 'R&B & Soul', 'Funk & Disco': 'Funk & Disco',
  Rock: 'Rock', Metal: 'Metal', Punk: 'Punk & New Wave', Pop: 'Pop hits', Reggae: 'Reggae', Jazz: 'Jazz', Blues: 'Blues', Country: 'Country',
  Folk: 'Folk', World: 'World music', Classical: 'Classical', Soundtrack: 'Soundtracks', 'Easy Listening': 'Easy listening',
};
/** Styles of another family that belong in a family's set (dance pop on an EDM floor), as the track's main style. */
const SET_EXTRA: Partial<Record<Family, string[]>> = { Electronic: ['Dance Pop', 'Eurodance', 'Electropop'], Latin: ['Reggaeton'] };
/** Families that never make a set of their own (no club set of audiobooks or nursery rhymes). */
const NO_SET = new Set<Family>(['Children', 'Religious', 'Spoken Word']);
type LaneType = (typeof LANE_TYPES)[number];

interface Lane {
  key: string;
  title: string;
  profile: StyleProfile;
  /** The family of a genre set (null for decades, moods and tags outside the vocabulary). */
  family: Family | null;
  /** The set's tracks: every segment while it plays is kept to them. */
  ids: Set<string>;
  /** The same ids as a JSON array, for SQL (`json_each`); made on first use, once per lane. */
  idsJson: () => string;
  build: (ctx: Ctx) => Built | null;
}

/** A lane's ids as JSON, made once and only when a query needs it (lanesFor makes many lanes and plays one). */
function lazyJson(ids: string[]): () => string {
  let json: string | undefined;
  return () => (json ??= JSON.stringify(ids));
}

interface Mood { key: string; title: string; reason: string; lo: number; hi: number; bpmMin: number; bpmMax: number }
const LANE_MOODS: Mood[] = [
  { key: 'club', title: 'Club night', reason: 'Club music: high energy, made for dancing', lo: 0.6, hi: 1, bpmMin: 115, bpmMax: 135 },
  { key: 'driving', title: 'Driving music', reason: 'Steady, upbeat songs for the road', lo: 0.4, hi: 0.9, bpmMin: 90, bpmMax: 128 },
  { key: 'chill', title: 'Chill-out', reason: 'Something calmer for a while', lo: 0, hi: 0.35, bpmMin: 0, bpmMax: 110 },
];

/** Weighted random pick: weight + 1 each, so a lane the listener never plays still comes up now and then. */
function weightedPick<T>(items: { item: T; weight: number }[]): T | null {
  if (!items.length) return null;
  const total = items.reduce((t, x) => t + x.weight + 1, 0);
  let r = Math.random() * total;
  for (const x of items) if ((r -= x.weight + 1) <= 0) return x.item;
  return items[items.length - 1].item;
}

/** Rows (within the rules, cooldown and history: baseWhere) of the given track ids (a JSON array), random order. */
function rowsOf(ctx: Ctx, idsJson: string): Row[] {
  if (idsJson === '[]') return [];
  return query(ctx, (w, p) => db.all<Row>(
    `SELECT i.id, i.grandparent_id artist_id, i.year n FROM json_each(?) j CROSS JOIN items i ON i.id = j.value WHERE ${w} ORDER BY RANDOM() LIMIT ${SEGMENT_POOL}`,
    idsJson, ...p));
}

function lanesFor(user: User, s: Sess, type: LaneType, opts: { any?: boolean } = {}): { lane: Lane; weight: number }[] {
  const rules = effectiveRules(user, s.rules);
  const allowed = allowedTracks(user, { rules: rules.sets.filter((r) => r !== rules.enforced) });
  const map = getFeatureMap();
  const used = new Set(s.lanes);
  const plays = playsSince(user, ago(90)).map((r) => map.byId(r.id)).filter((t): t is NonNullable<typeof t> => !!t);
  const ok = (i: number) => i < allowed.length && !!allowed[i] && !map.at(i).christmas;
  let total = 0;
  for (let i = 0; i < map.size; i++) if (ok(i)) total++;
  const LANE_MIN = laneMin(total);
  const out: { lane: Lane; weight: number }[] = [];
  if (type === 'set') {
    // Each track joins one set: its family's (by family, or by its main style for SET_EXTRA), else its own main tag.
    const extra = new Map<string, Family>();
    for (const [f, list] of Object.entries(SET_EXTRA) as [Family, string[]][]) for (const st of list) extra.set(st.toLowerCase(), f);
    const bySet = new Map<string, { title: string; family: Family | null; ids: string[] }>();
    for (let i = 0; i < map.size; i++) {
      const t = map.at(i);
      if (!ok(i)) continue;
      const main = t.styles.length ? map.styleName(t.styles[0]) : null;
      const fam: Family | null = (main ? extra.get(main.toLowerCase()) : undefined) ?? t.family;
      let key: string;
      let title: string;
      if (fam) {
        if (NO_SET.has(fam)) continue;
        key = `set:${fam.toLowerCase()}`;
        title = SET_TITLES[fam] ?? fam;
      } else if (main && t.styles[0] != null && !map.styleFamily(t.styles[0])) {
        key = `style:${main.toLowerCase()}`;
        title = main;
      } else continue;
      const entry = bySet.get(key) ?? { title, family: fam, ids: [] as string[] };
      entry.ids.push(t.id);
      bySet.set(key, entry);
    }
    const playedKey = (t: NonNullable<ReturnType<typeof map.byId>>) => {
      const main = t.styles.length ? map.styleName(t.styles[0]) : null;
      const fam: Family | null = (main ? extra.get(main.toLowerCase()) : undefined) ?? t.family;
      return fam ? `set:${fam.toLowerCase()}` : main ? `style:${main.toLowerCase()}` : '';
    };
    const played = new Map<string, number>();
    for (const t of plays) { const k = playedKey(t); if (k) played.set(k, (played.get(k) ?? 0) + 1); }
    const current = opts.any ? null : s.set?.family ?? topFamily(s.profile) ?? s.family;
    const all: { lane: Lane; weight: number; family: Family | null }[] = [];
    for (const [key, { title, family, ids }] of bySet) {
      if (ids.length < LANE_MIN || used.has(key) || s.set?.key === key) continue;
      const profile = family ? familyProfile(map, allowed, family) : profileOf(map, ids);
      const idsJson = lazyJson(ids);
      all.push({
        family,
        weight: played.get(key) ?? 0,
        lane: {
          key, title, profile, family, ids: new Set(ids), idsJson,
          build: (ctx) => {
            const rows = rowsOf(ctx, idsJson());
            return rows.length >= 4 ? { segment: { kind: 'genre', title, reason: `Moving into ${title}`, param: key }, rows, reason: () => `${title} from your library` } : null;
          },
        },
      });
    }
    // Another family than the one playing when there is one (else another set of the same family).
    const other = all.filter((x) => !current || x.family !== current);
    out.push(...(other.length ? other : all));
  } else if (type === 'decade') {
    const byDecade = new Map<number, string[]>();
    for (let i = 0; i < map.size; i++) {
      const t = map.at(i);
      if (!ok(i) || !t.year || t.year < 1950) continue;
      const d = Math.floor(t.year / 10) * 10;
      const list = byDecade.get(d) ?? [];
      list.push(t.id);
      byDecade.set(d, list);
    }
    const played = new Map<number, number>();
    for (const t of plays) if (t.year) played.set(Math.floor(t.year / 10) * 10, (played.get(Math.floor(t.year / 10) * 10) ?? 0) + 1);
    for (const [d, ids] of byDecade) {
      if (ids.length < LANE_MIN || used.has(`decade:${d}`)) continue;
      const short = d >= 2000 ? `${d}s` : `${String(d).slice(2)}s`;
      const idsJson = lazyJson(ids);
      out.push({
        weight: played.get(d) ?? 0,
        lane: {
          key: `decade:${d}`, title: `the ${short}`, profile: profileOf(map, ids), family: null, ids: new Set(ids), idsJson,
          build: (ctx) => {
            const rows = rowsOf(ctx, idsJson());
            return rows.length >= 4 ? { segment: { kind: 'decade', title: `Back to the ${short}`, reason: `Moving into the ${short}`, param: String(d) }, rows, reason: (r) => (r.n ? `From ${r.n}` : `From the ${short}`) } : null;
          },
        },
      });
    }
  } else {
    const all = db.all<{ id: string; e: number; bpm: number | null }>('SELECT item_id id, energy e, bpm FROM track_analysis WHERE error IS NULL AND energy > 0 ORDER BY energy');
    if (all.length >= LANE_MIN) {
      const pct = (q: number) => all[Math.min(all.length - 1, Math.max(0, Math.round(q * (all.length - 1))))].e;
      for (const m of LANE_MOODS) {
        if (used.has(`mood:${m.key}`)) continue;
        const lo = pct(m.lo);
        const hi = pct(m.hi);
        const ids = all.filter((r) => {
          const t = map.byId(r.id);
          return !!t && ok(t.idx) && r.e >= lo && r.e <= hi && (r.bpm == null || (r.bpm >= m.bpmMin && r.bpm <= m.bpmMax));
        }).map((r) => r.id);
        if (ids.length < LANE_MIN) continue;
        const idsJson = lazyJson(ids);
        out.push({
          weight: 0,
          lane: {
            key: `mood:${m.key}`, title: m.title, profile: profileOf(map, ids), family: null, ids: new Set(ids), idsJson,
            build: (ctx) => {
              const rows = rowsOf(ctx, idsJson());
              return rows.length >= 4 ? { segment: { kind: 'mood', title: m.title, reason: `Moving into ${m.title.toLowerCase()}`, param: m.key }, rows, reason: () => m.reason } : null;
            },
          },
        });
      }
    }
  }
  return out;
}

/** The next lane for "Switch it up": this switch's lane type first, then the others; null when there is none. */
function nextLane(user: User, s: Sess): Lane | null {
  const turn = s.lanes.length % LANE_TYPES.length;
  const order = [...LANE_TYPES.slice(turn), ...LANE_TYPES.slice(0, turn)].filter((t, i, a) => a.indexOf(t) === i);
  for (const type of order) {
    const lane = weightedPick(lanesFor(user, s, type).map((x) => ({ item: x.lane, weight: x.weight })));
    if (lane) return lane;
  }
  // Every lane used: start the round again (the cooldown still keeps the songs new).
  if (s.lanes.length) {
    s.lanes = [];
    return nextLane(user, s);
  }
  return null;
}

/**
 * The set a new session opens with: the genre set of its starting style's family when there is one, else one of the
 * listener's sets weighted by what they play; null when no set is big enough (tiny libraries).
 */
function startingSet(user: User, s: Sess): Lane | null {
  const sets = lanesFor(user, s, 'set', { any: true });
  const family = topFamily(s.profile);
  const mine = family ? sets.find((x) => x.lane.family === family) : undefined;
  return mine?.lane ?? weightedPick(sets.map((x) => ({ item: x.lane, weight: x.weight })));
}

/** The set's next batch, in the set's own style (a request in between doesn't move it); null when it has run dry. */
function setBuilt(s: Sess, ctx: Ctx): Built | null {
  if (!s.set) return null;
  for (const relax of [0, 1, 2]) {
    ctx.relax = relax;
    const built = s.set.build(ctx);
    const narrowed = near(getFeatureMap(), built, s.set.profile) ?? (relax === 2 ? near(getFeatureMap(), built, s.set.profile, true) : null);
    if (narrowed) return narrowed;
  }
  return null;
}

/* ------------------------------ batches ------------------------------ */

const batchSize = () => 4 + Math.floor(Math.random() * 3); // 4–6

/**
 * The rows in tempo order: closest to the reference tempo first (the last track played, else the builder's first
 * analysed pick; half/double time aware, tiers of mix.ts SET_TEMPO_TIERS), then unknown tempos, then far ones; the
 * builder's order is kept within a tier.
 */
export function rowsByTempo<R extends { id: string }>(rows: R[], history: string[], map: FeatureMap = getFeatureMap()): R[] {
  const bpmOf = (id: string) => map.byId(id)?.bpm ?? null;
  let ref: number | null = null;
  for (let i = history.length - 1; i >= Math.max(0, history.length - 3) && ref == null; i--) ref = bpmOf(history[i]);
  if (ref == null) for (const r of rows) if ((ref = bpmOf(r.id)) != null) break;
  if (ref == null) return rows;
  const tier = rows.map((r) => tempoTier(ref, bpmOf(r.id)));
  return rows.map((_, i) => i).sort((x, y) => tier[x] - tier[y] || x - y).map((i) => rows[i]);
}

/** Pick a batch from a builder's pool: close in tempo, spread artists, then order for smooth transitions (key, tempo, energy). */
function pickBatch(user: User, built: Built, history: string[], rules: EffectiveRules): string[] {
  const n = batchSize();
  // Prefer one track per artist among the first picks (the pool is in tempo order, then the builder's preference).
  const perArtist = new Map<string, number>();
  const pool: string[] = [];
  const rows = rowsByTempo(built.rows, history);
  for (const r of rows) {
    const a = r.artist_id ?? r.id;
    if ((perArtist.get(a) ?? 0) >= 1 && rows.length > n * 2) continue;
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
    pool.push(r.id);
    if (pool.length >= n * 2) break;
  }
  if (pool.length < n) for (const r of rows) if (!pool.includes(r.id) && pool.length < n * 2) pool.push(r.id);
  try {
    return orderTracks(user, { itemIds: pool, history: history.slice(-50), limit: n, curve: 'steady' }, rules).ids;
  } catch {
    return pool.slice(0, n);
  }
}

function hourOf(h: unknown) {
  const n = Number(h);
  return Number.isInteger(n) && n >= 0 && n < 24 ? n : new Date().getHours();
}

async function respond(user: User, s: Sess, seg: Segment, ids: string[], reasons: Record<string, string>, hour: number, history: string[], note: string | null): Promise<DjSession> {
  const items = itemsByIds(user, ids);
  const stored = getAnalyses(items.map((i) => i.id));
  const analyses: Record<string, TrackAnalysis | null> = {};
  for (const it of items) {
    const a = stored.get(it.id);
    analyses[it.id] = a ? { ...a, timbre: null } : null;
  }
  upgradeLazily(items.map((i) => i.id), 6);
  const now = new Date().toISOString();
  for (const it of items) {
    s.served.add(it.id);
    db.run('INSERT INTO dj_served (user_id, item_id, artist_id, session_id, at) VALUES (?, ?, ?, ?, ?)', user.id, it.id, it.grandparentId ?? null, s.id, now);
  }
  const pub: DjSegment = { id: seg.id, kind: seg.kind, title: seg.title, reason: seg.reason };
  let intro = null;
  if (items[0]) {
    s.starts.set(items[0].id, pub);
    if (yourDjCommentary(user) !== 'off' && seg.batches === 1) {
      intro = await makeBreak({
        user, req: { mode: 'yourdj', nextItemId: items[0].id, previousItemId: history[history.length - 1], sessionId: s.id, tracksSinceBreak: 0, msSinceBreak: 0, introMs: analyses[items[0].id]?.cues?.introEndMs ?? undefined, hour },
        segmentStart: pub, ttsWaitMs: 8000,
      }).catch(() => null);
      // The intro was said here; the break planner shouldn't introduce the segment again.
      if (intro) s.starts.delete(items[0].id);
    }
  }
  return { id: s.id, segment: pub, items, analyses, reasons: Object.fromEntries(items.map((i) => [i.id, reasons[i.id] ?? seg.reason])), intro, note };
}

function ctxFor(user: User, s: Sess, history: string[], hour: number): Ctx {
  return { user, rules: effectiveRules(user, s.rules), history: new Set([...history, ...s.served]), cooldownDays: getSettings().ai?.djTrackCooldownDays ?? 7, hour, profile: s.profile, newListener: s.newListener };
}

/**
 * Build the next segment in the session's style, trying kinds in order (`avoid` = kinds not to use; `reason` = the
 * segment's reason, for a switch). After the batch the style moves a little towards it; reaching another family is
 * announced ("Moving into Blues").
 */
async function nextSegment(user: User, s: Sess, history: string[], hour: number, opts: { avoid?: DjSegmentKind[]; prefer?: DjSegmentKind[]; reason?: string; first?: (ctx: Ctx) => Built | null; lane?: string } = {}): Promise<DjSession> {
  const ctx = ctxFor(user, s, history, hour);
  // A set keeps its own style (a request in between doesn't move it).
  const p = s.set?.profile ?? s.profile;
  const usedParams = new Set(s.params);
  const recent = s.kinds.slice(-3);
  // A new listener hears New music every other segment.
  const favour: DjSegmentKind[] = s.newListener && s.kinds[s.kinds.length - 1] !== 'recent' ? ['recent'] : [];
  const order = [...(opts.prefer ?? []), ...favour, ...ROTATION.filter((k) => !recent.includes(k)), ...ROTATION.filter((k) => recent.includes(k))]
    .filter((k, i, a) => a.indexOf(k) === i && !(opts.avoid ?? []).includes(k));
  let built: Built | null = null;
  let note: string | null = null;
  let lane: string | undefined;
  const map = getFeatureMap();
  // While a set plays, every themed segment (On repeat, Forgotten favourites…) is kept to the set's tracks: inSet keeps
  // only those and names the set in the title; inside a small set the queries already look only there (ctx.setIds,
  // around the themed loop below).
  const inSet = (b: Built | null): Built | null => {
    if (!b || !s.set) return b;
    const rows = b.rows.filter((r) => s.set!.ids.has(r.id));
    return rows.length >= 4 ? { ...b, rows, segment: { ...b.segment, title: `${b.segment.title} · ${s.set.title}` } } : null;
  };
  const tryLane = (build: (ctx: Ctx) => Built | null) => {
    for (const relax of [0, 1, 2]) {
      ctx.relax = relax;
      const b = near(map, build(ctx), p);
      if (b) return b;
    }
    return null;
  };
  // A switch's new set opens with its own segment.
  if (opts.first && (built = tryLane(opts.first))) lane = opts.lane;
  // Every kind with the full cooldown first; only then relax it (small libraries), never the rules.
  // A small set (under a tenth of the library) is looked up in SQL; a bigger one fills the usual pool anyway, and
  // matching its id list would cost each query more than it saves (about 2 µs per id).
  ctx.setIds = s.set && s.set.ids.size * SET_SQL_SHARE < map.size ? s.set.idsJson() : undefined;
  if (!built) for (const relax of [0, 1, 2]) {
    ctx.relax = relax;
    for (const k of order) if ((built = near(map, inSet(build(k, ctx, usedParams)), p))) break;
    if (built) break;
  }
  ctx.setIds = undefined; // the set itself, the next set and the fallbacks below choose from their own tracks
  if (built && s.set) lane = s.set.key;
  // Then the set itself; when it has run dry, the next set (once), else themed segments without a set.
  if (!built && s.set) {
    if ((built = setBuilt(s, ctx))) lane = s.set.key;
    else {
      const next = nextLane(user, s);
      s.set = null;
      if (next && (built = tryLane(next.build))) {
        s.lanes.push(next.key);
        s.set = next;
        s.family = next.family ?? topFamily(next.profile);
        lane = next.key;
        if (!opts.reason) opts = { ...opts, reason: `Moving into ${next.title}` };
      }
    }
  }
  if (!built && opts.avoid?.length) {
    // Nothing else fits: stay with what works rather than go outside the rules.
    for (const relax of [0, 2]) {
      ctx.relax = relax;
      for (const k of opts.avoid) if ((built = buildNear(k, ctx, usedParams, p))) break;
      if (built) break;
    }
    if (built) note = 'Not much else fits your DJ rules right now, so here\'s more of the same.';
  }
  if (!built) for (const relax of [0, 2]) if (!built) built = near(getFeatureMap(), anything({ ...ctx, relax }), p, true);
  if (!built) {
    const seg: Segment = { id: crypto.randomUUID(), kind: 'mood', title: 'Your DJ', reason: 'Nothing to play', batches: 1 };
    s.segment = seg;
    return respond(user, s, seg, [], {}, hour, history, ctx.rules.sets.length ? 'Nothing in your library matches your DJ rules right now.' : 'There is no music in your library yet.');
  }
  const seg: Segment = { ...built.segment, ...(opts.reason ? { reason: opts.reason } : {}), id: crypto.randomUUID(), batches: 1, ...(lane ? { lane } : {}) };
  s.segment = seg;
  s.kinds.push(seg.kind);
  if (seg.param) s.params.push(`${seg.kind}:${seg.param}`);
  const ids = pickBatch(user, built, [...history], ctx.rules);
  // A set keeps its own style; themed segments drift a little towards what they played.
  s.profile = lane && s.set ? s.set.profile : blendProfiles(s.profile, profileOf(getFeatureMap(), ids), 0.85);
  const family = topFamily(s.profile);
  if (family && family !== s.family && !lane) {
    if (!opts.reason) seg.reason = `Moving into ${family}`;
    s.family = family;
  }
  const reasons: Record<string, string> = {};
  const rowById = new Map(built.rows.map((r) => [r.id, r]));
  for (const id of ids) reasons[id] = built.reason(rowById.get(id) ?? { id, artist_id: null });
  if (ids.length < 4 && ctx.rules.sets.length && !note) note = 'Only a few songs fit your DJ rules right now.';
  return respond(user, s, seg, ids, reasons, hour, history, note);
}

/* ------------------------------ public API ------------------------------ */

const cleanHistory = (h: unknown): string[] => (Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string' && x.length <= 100).slice(-2000) : []);

/**
 * A new session. A client restarting an expired one sends what it played (`history`): with at least 3 known tracks
 * the new session carries on in their style; otherwise it starts from the listener's own plays at this hour.
 */
export async function startSession(user: User, body: { rules?: unknown; presetId?: unknown; hour?: unknown; history?: unknown } = {}): Promise<DjSession> {
  sweep();
  const history = cleanHistory(body.history);
  const hour = hourOf(body.hour);
  const rules = { rules: body.rules, presetId: body.presetId };
  const map = getFeatureMap();
  const known = history.filter((id) => map.byId(id)).slice(-10);
  const fromHistory = known.length >= 3 ? profileOf(map, known) : null;
  const eff = effectiveRules(user, rules);
  const profile = fromHistory?.styles.size ? fromHistory : startingProfile(user, hour, Date.now(), eff.sets.filter((r) => r !== eff.enforced));
  const s: Sess = {
    id: crypto.randomUUID(), userId: user.id, rules, touched: Date.now(), segment: null as unknown as Segment, kinds: [], served: new Set(), params: [], starts: new Map(),
    profile, family: topFamily(profile), newListener: isNewListener(user.id), lanes: [], set: null,
  };
  sessions.set(s.id, s);
  // Open in a set, with On repeat / Forgotten favourites (New music for a new listener) from it when there are some.
  const set = startingSet(user, s);
  if (set) {
    s.set = set;
    s.lanes.push(set.key);
    s.profile = set.profile;
    s.family = set.family ?? topFamily(set.profile);
  }
  return nextSegment(user, s, history, hour, { prefer: s.newListener ? ['recent'] : ['on-repeat', 'forgotten'] });
}

/** More: another batch of a request segment (up to 3), else the next segment in rotation (inside the set playing). */
export async function moreSession(user: User, s: Sess, body: { history?: unknown; hour?: unknown } = {}): Promise<DjSession> {
  const history = cleanHistory(body.history);
  const hour = hourOf(body.hour);
  const seg = s.segment;
  if (seg?.kind === 'request' && seg.request && seg.batches < 3) {
    const r = await requestBatch(user, s, seg.request, history, hour);
    if (r) {
      seg.batches++;
      return respond(user, s, seg, r.ids, r.reasons, hour, history, null);
    }
  }
  return nextSegment(user, s, history, hour);
}

/** "Switch it up": the next lane (see nextLane), and otherwise a different segment kind than the current one. */
export async function switchSession(user: User, s: Sess, body: { history?: unknown; hour?: unknown } = {}): Promise<DjSession> {
  const lane = nextLane(user, s);
  if (lane) {
    s.lanes.push(lane.key);
    s.set = lane;
    s.profile = lane.profile;
    s.family = lane.family ?? topFamily(lane.profile);
  }
  const kind = s.segment?.kind;
  return nextSegment(user, s, cleanHistory(body.history), hourOf(body.hour), {
    avoid: kind ? [kind] : [],
    reason: lane ? `Moving into ${lane.title}` : undefined,
    first: lane?.build,
    lane: lane?.key,
  });
}

async function requestBatch(user: User, s: Sess, parsed: ParsedPrompt, history: string[], hour: number): Promise<{ ids: string[]; reasons: Record<string, string> } | null> {
  const ctx = ctxFor(user, s, history, hour);
  // Mix mode: the closest songs, then the best key and tempo match among them (DJ mode's similarity-first mixing).
  const req = { ...parsed.request, prompt: undefined, durationMin: undefined, mode: 'mix' as const };
  const seedId = parsed.seedName ? findSeed(user, parsed.seedName) : null;
  const n = batchSize();
  const used = ctx.history;
  try {
    // A seed ("like Daft Punk") starts fresh from it; genres or an occasion set the style; otherwise continue from, and
    // stay close to, the last track played. The session's history is never this request's own radio, so its first songs
    // are no anchor (anchorOnHistory false): without one (a genre, or a last track the rules hide) the request anchors
    // on its own first songs.
    const last = history[history.length - 1];
    const ownStyle = !!req.genres?.length || !!req.occasion;
    const anchor = !seedId && !ownStyle && last ? { anchorIds: [last] } : {};
    const mix = buildMix(user, { ...req, ...anchor, ...(seedId ? { seedItemId: seedId } : {}), history: seedId ? [] : history.slice(-200), count: n + Math.min(30, used.size) }, ctx.rules,
      { anchorOnHistory: false });
    const ids = mix.tracks.map((t) => t.item.id).filter((id) => !used.has(id)).slice(0, n);
    if (!ids.length) return null;
    // The request sets the style the session carries on in (the request itself is the announcement).
    s.profile = profileOf(getFeatureMap(), ids);
    s.family = topFamily(s.profile) ?? s.family;
    const label = parsed.summary && parsed.summary !== 'A mix from your library' ? `You asked for ${parsed.summary.toLowerCase().replace(/\bchristmas\b/g, 'Christmas')}` : 'You asked for this';
    return { ids, reasons: Object.fromEntries(ids.map((id) => [id, label])) };
  } catch {
    return null; // nothing matches (within the rules)
  }
}

/** A typed request ("90s hip hop", "something like Daft Punk"): the LLM chain understands it, else the built-in parser. */
export async function requestSession(user: User, s: Sess, body: { text?: unknown; history?: unknown; hour?: unknown }): Promise<DjSession | { ok: false; message: string }> {
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 300) : '';
  const history = cleanHistory(body.history);
  const hour = hourOf(body.hour);
  let parsed: ParsedPrompt;
  try {
    parsed = await parsePrompt(user, text);
  } catch (e) {
    log.info(`Request parsing fell back to the built-in parser: ${(e as Error).message}`);
    parsed = parsePromptRules(text, libraryGenres(user));
  }
  const r = await requestBatch(user, s, parsed, history, hour);
  if (!r) {
    const rules = effectiveRules(user, s.rules);
    return { ok: false, message: rules.sets.length ? `I couldn't find anything for “${text}” within your DJ rules. I'll keep the current vibe going.` : `I couldn't find anything for “${text}” in your library. I'll keep the current vibe going.` };
  }
  const title = parsed.summary && parsed.summary !== 'A mix from your library' ? parsed.summary : text;
  const seg: Segment = { id: crypto.randomUUID(), kind: 'request', title: title.charAt(0).toUpperCase() + title.slice(1), reason: `You asked for “${text}”`, batches: 1, request: parsed };
  s.segment = seg;
  s.kinds.push('request');
  return respond(user, s, seg, r.ids, r.reasons, hour, history, null);
}

/** At least CHRISTMAS_MIN Christmas songs the listener may hear (access, rating cap, enforced restrictions). */
function enoughChristmas(user: User): boolean {
  const allowed = allowedTracks(user);
  const map = getFeatureMap(); // after allowedTracks, which may reload it
  let n = 0;
  for (let i = 0; i < map.size && i < allowed.length; i++) if (allowed[i] && map.at(i).christmas && ++n >= CHRISTMAS_MIN) return true;
  return false;
}

/**
 * Three request chips from the listener's history and the time of day ("Christmas music" first in the season, when the
 * library has enough Christmas songs for a Christmas set).
 */
export function suggestions(user: User, hourIn?: unknown, now = Date.now()): string[] {
  const hour = hourOf(hourIn);
  const chips: string[] = [];
  const ctx = { user } as Ctx;
  const lib = new Map(libraryGenres(user).map((g) => [g.toLowerCase(), g]));
  const g = topGenres(ctx).find((x) => lib.has(x));
  if (g) chips.push(`More ${lib.get(g)}`);
  const yr = "COALESCE(i.year, (SELECT ya.year FROM items ya WHERE ya.id = i.parent_id))";
  const dec = db.get<{ dec: number }>(`SELECT (${yr} / 10) * 10 dec, COUNT(*) n FROM play_history h JOIN items i ON i.id = h.item_id WHERE h.user_id = ? AND ${REAL_PLAY} AND ${yr} > 1900 GROUP BY dec ORDER BY n DESC LIMIT 1`, user.id);
  if (dec?.dec) chips.push(`${dec.dec}s throwbacks`);
  const art = db.get<{ t: string }>(`SELECT ar.title t FROM play_history h JOIN items i ON i.id = h.item_id JOIN items ar ON ar.id = i.grandparent_id WHERE h.user_id = ? AND ${REAL_PLAY} AND h.started_at > ? GROUP BY ar.id ORDER BY COUNT(*) DESC LIMIT 1`, user.id, ago(60, now));
  if (art?.t) chips.push(`Something like ${art.t}`);
  const time = hour < 5 || hour >= 22 ? 'Late-night chill' : hour < 11 ? 'Easy morning' : hour < 14 ? 'Upbeat lunch break' : hour < 18 ? 'Focus music' : 'Evening wind-down';
  chips.unshift(time);
  if (inChristmasSeason(new Date(now)) && enoughChristmas(user)) chips.unshift('Christmas music');
  // Fill from the library when there is little history.
  const extra = [...lib.values()].sort(() => Math.random() - 0.5);
  while (chips.length < 3 && extra.length) chips.push(`Some ${extra.shift()}`);
  for (const c of ['Surprise me', 'Upbeat songs', 'Chill vibes']) if (chips.length < 3) chips.push(c);
  return [...new Set(chips)].slice(0, 3);
}

/* -------------------------- play attribution -------------------------- */

/**
 * A playback of a track a Your DJ session handed this user in the last 12 hours is that session's play: flag it in
 * play history (source 'yourdj') so On repeat, stats and "you've played this N times" only count real choices.
 */
function attributePlay(userId: string, itemId: string, historyId: number) {
  const row = db.get<{ rowid: number }>('SELECT rowid FROM dj_served WHERE user_id = ? AND item_id = ? AND played_at IS NULL AND at > ? ORDER BY at DESC LIMIT 1', userId, itemId, new Date(Date.now() - 12 * 3600000).toISOString());
  if (!row) return false;
  db.run('UPDATE dj_served SET played_at = ? WHERE rowid = ?', new Date().toISOString(), row.rowid);
  db.run("UPDATE play_history SET source = 'yourdj' WHERE id = ?", historyId);
  return true;
}

bus.on('playback.start', (s: { ctx?: { user?: { id?: string } }; itemId?: string | null; historyId?: number | null }) => {
  try {
    if (s?.ctx?.user?.id && s.itemId && s.historyId) attributePlay(s.ctx.user.id, s.itemId, s.historyId);
  } catch (e) {
    log.warn(`Could not attribute a Your DJ play: ${(e as Error).message}`);
  }
});
// The same for a song the app played from a file (its history row comes with the stop report).
bus.on('playback.file', (p: { userId: string; itemId: string; historyId: number }) => {
  try {
    attributePlay(p.userId, p.itemId, p.historyId);
  } catch (e) {
    log.warn(`Could not attribute a Your DJ play: ${(e as Error).message}`);
  }
});

