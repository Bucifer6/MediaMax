/**
 * Parental controls beyond the rating limit (Emby parity): blocked tags, allowed tags and a viewing schedule.
 *
 * Tags are what Vibe stores as an item's genres (items.genres). The SQL that hides titles lives in accessClause
 * (items.ts), so browse, search, home rows, detail pages and playback all agree. The schedule only stops playback:
 * outside every window the user can still sign in and browse. New sessions are refused in assertCanStartSession, a
 * running stream is refused its next segment, and the session reaper stops what is left (playback.ts).
 *
 * Administrators are never restricted. A profile keeps to its own lists and its owner's (applyAccountLimits for tags,
 * scheduleSets here for the schedule).
 */
import type { User, ViewingWindow } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { badRequest, HttpError } from '../util/errors.js';
import { parseJson } from '../util/misc.js';
import { userT } from './translate.js';

/** Enough for any real list; keeps the access clause's parameter list small. */
export const MAX_TAGS = 50;
export const MAX_WINDOWS = 28;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * A tag as SQLite's lower() writes it (ASCII letters only), so a tag matches a genre in any ASCII case and is exact
 * for other letters. Lowering in JavaScript too would make "Émission" never match, since lower() keeps the "É".
 */
export const tagKey = (t: string) => t.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** A tag list as sent: trimmed strings, no duplicates (ignoring case), at most MAX_TAGS. null clears it. */
export function normaliseTags(v: unknown, what: 'blocked' | 'allowed'): string[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw badRequest(`The ${what} tags must be a list`);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (typeof raw !== 'string') throw badRequest(`The ${what} tags must be text`);
    const t = raw.trim();
    if (!t) continue;
    // Control characters never appear in genres; refusing them also keeps NO_TAG (below) out of stored lists.
    // eslint-disable-next-line no-control-regex
    if (t.length > 64 || /[\u0000-\u001f]/.test(t)) throw badRequest(`"${t.slice(0, 64)}" is not a valid tag`);
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  if (out.length > MAX_TAGS) throw badRequest(`At most ${MAX_TAGS} ${what} tags`);
  return out;
}

/** A viewing schedule as sent: days 0–6, "HH:MM" start before end ("24:00" allowed as an end). null clears it. */
export function normaliseSchedule(v: unknown): ViewingWindow[] {
  if (v === null || v === undefined) return [];
  if (!Array.isArray(v)) throw badRequest('The viewing schedule must be a list');
  if (v.length > MAX_WINDOWS) throw badRequest(`At most ${MAX_WINDOWS} viewing windows`);
  return v.map((w, n) => {
    const where = `Viewing window ${n + 1}`;
    if (!w || typeof w !== 'object') throw badRequest(`${where} is not valid`);
    const { days, start, end } = w as Partial<ViewingWindow>;
    if (!Array.isArray(days) || !days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw badRequest(`${where}: days must be 0 (Sunday) to 6 (Saturday)`);
    if (typeof start !== 'string' || !TIME.test(start)) throw badRequest(`${where}: the start must be a time like 08:00`);
    if (typeof end !== 'string' || !(TIME.test(end) || end === '24:00')) throw badRequest(`${where}: the end must be a time like 20:00`);
    if (minutes(end) <= minutes(start)) throw badRequest(`${where}: the end must be after the start`);
    return { days: [...new Set(days)].sort((a, b) => a - b), start, end };
  });
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Columns for the parental fields of a user or profile update (only the fields sent). */
export function parentalPatch(req: { blockedTags?: unknown; allowedTags?: unknown; viewingSchedule?: unknown }): Row {
  const patch: Row = {};
  const json = (list: unknown[]) => (list.length ? JSON.stringify(list) : null);
  if (req.blockedTags !== undefined) patch.blocked_tags = json(normaliseTags(req.blockedTags, 'blocked'));
  if (req.allowedTags !== undefined) patch.allowed_tags = json(normaliseTags(req.allowedTags, 'allowed'));
  if (req.viewingSchedule !== undefined) patch.viewing_schedule = json(normaliseSchedule(req.viewingSchedule));
  return patch;
}

/** The stored lists of a users row. */
export function storedParental(r: Row): Required<Pick<User, 'blockedTags' | 'allowedTags' | 'viewingSchedule'>> {
  return {
    blockedTags: parseJson<string[]>(r.blocked_tags, []),
    allowedTags: parseJson<string[]>(r.allowed_tags, []),
    viewingSchedule: parseJson<ViewingWindow[]>(r.viewing_schedule, []),
  };
}

/**
 * Stands in for "no tag at all" when a profile's allowed tags and its owner's have none in common: nothing tagged
 * may be shown then, and an empty list would mean the opposite. normaliseTags never stores it.
 */
export const NO_TAG = '\u0000';

/** A profile's effective tags: blocked by either list, allowed only by both (owner exempt when an administrator). */
export function combineTags(own: { blockedTags: string[]; allowedTags: string[] }, owner: Row): { blockedTags: string[]; allowedTags: string[] } {
  if (owner.is_admin) return own;
  const o = storedParental(owner);
  const blocked = [...own.blockedTags];
  for (const t of o.blockedTags) if (!blocked.some((b) => b.toLowerCase() === t.toLowerCase())) blocked.push(t);
  let allowed = own.allowedTags;
  if (!allowed.length) allowed = o.allowedTags;
  else if (o.allowedTags.length) {
    const ownerKeys = new Set(o.allowedTags.map((t) => t.toLowerCase()));
    allowed = allowed.filter((t) => ownerKeys.has(t.toLowerCase()));
    if (!allowed.length) allowed = [NO_TAG];
  }
  return { blockedTags: blocked, allowedTags: allowed };
}

/** Whether `now` (server local time) falls in a window of the schedule. An empty schedule allows any time. */
export function withinSchedule(schedule: ViewingWindow[], now: Date): boolean {
  if (!schedule.length) return true;
  const day = now.getDay();
  const m = now.getHours() * 60 + now.getMinutes();
  return schedule.some((w) => w.days.includes(day) && m >= minutes(w.start) && m < minutes(w.end));
}

/**
 * The schedules a user keeps to, read from the database so a change made while a stream plays counts at the next
 * check: their own and, for a profile, the owner's (unless the owner is an administrator). Administrators: none.
 */
function scheduleSets(userId: string): ViewingWindow[][] {
  const r = db.get<Row>('SELECT is_admin, parent_user_id, viewing_schedule FROM users WHERE id = ?', userId);
  if (!r || r.is_admin) return [];
  const sets = [parseJson<ViewingWindow[]>(r.viewing_schedule, [])];
  if (r.parent_user_id) {
    const o = db.get<Row>('SELECT is_admin, viewing_schedule FROM users WHERE id = ?', r.parent_user_id);
    if (o && !o.is_admin) sets.push(parseJson<ViewingWindow[]>(o.viewing_schedule, []));
  }
  return sets.filter((s) => s.length);
}

/** The clock the schedule is checked against; tests set their own. */
let clock = () => new Date();
export function _setParentalClock(fn: (() => Date) | null) {
  clock = fn ?? (() => new Date());
}

export function watchingAllowed(user: Pick<User, 'id' | 'isAdmin'>, now: Date = clock()): boolean {
  if (user.isAdmin) return true;
  return scheduleSets(user.id).every((s) => withinSchedule(s, now));
}

/** The message a user is refused playback with, in their language. */
export const outsideScheduleMessage = (user: Pick<User, 'preferences'> | null | undefined) => userT(user)('server.playback.outsideViewingHours');

/** Refuses playback outside the user's viewing schedule (403, code outside_viewing_hours). */
export function assertWatchingAllowed(user: Pick<User, 'id' | 'isAdmin' | 'preferences'>, now: Date = clock()): void {
  if (!watchingAllowed(user, now)) throw new HttpError(403, outsideScheduleMessage(user), 'outside_viewing_hours');
}
