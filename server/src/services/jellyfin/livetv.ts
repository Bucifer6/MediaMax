/** Jellyfin apps: Live TV through Vibe's own Live TV and DVR rules. */
import type { Channel, Item, Program, Recording, RecordingRule, User } from '@mediamax/shared';
import { db, type Param, type Row } from '../../db.js';
import { cancelRecording, dvrAllowed, listRecordings, listRules } from '../dvr.js';
import { allowedLibraryIds, itemsByIds } from '../items.js';
import { EFF_EPG_SQL } from '../livetv/epg/epg.js';
import { assertLive, channelsByIds, channelWhere, listChannels, toProgram } from '../livetv/livetv.js';
import { toLibrary } from '../scanner.js';
import { notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { FLAG_WORDS, isoDate, matchesFlags, programDto, programFlags, type FlagFilter } from './dto/livetv.js';
import { itemDtos, libraryDto, type JfItem } from './dto/item.js';
import { fromGuid, serverGuid, toGuid, toGuids } from './ids.js';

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

export interface ProgramQuery {
  channelIds?: string[];
  minStartDate?: string; maxStartDate?: string; minEndDate?: string; maxEndDate?: string;
  hasAired?: boolean; isAiring?: boolean;
  flags: FlagFilter;
  genres?: string[];
  seriesTimerId?: string;
  /** Title contains this text (any case). */
  search?: string;
  startIndex: number; limit: number;
  sortByName: boolean; descending: boolean; withTotal: boolean;
}

/** The largest guide page one request may ask for. */
const PROGRAM_PAGE_MAX = 5000;

/** Does this programme's category contain one of these words (SQL; the words are fixed, lower-case, LIKE-safe). */
const categoryHas = (words: readonly string[]) => `(${words.map((w) => `lower(COALESCE(p.category,'')) LIKE '%${w}%'`).join(' OR ')})`;

/**
 * The SQL form of programFlags, flag by flag. Built on first use: dto/livetv.ts (FLAG_WORDS) and dto/item.ts import
 * each other through this module, so FLAG_WORDS may not be initialised yet while this module loads.
 */
let flagSql: Record<keyof FlagFilter, string> | null = null;
function flagSqlOf(): Record<keyof FlagFilter, string> {
  if (flagSql) return flagSql;
  const movie = categoryHas(FLAG_WORDS.movie);
  return (flagSql = {
    IsMovie: movie,
    IsNews: categoryHas(FLAG_WORDS.news),
    IsSports: categoryHas(FLAG_WORDS.sports),
    IsKids: categoryHas(FLAG_WORDS.kids),
    IsSeries: `((trim(COALESCE(p.episode_num,'')) <> '' OR trim(COALESCE(p.subtitle,'')) <> '') AND NOT ${movie})`,
  });
}

/**
 * Programmes on channels the user may watch (Vibe's channelWhere: hidden channels and categories, disabled sources),
 * filtered and paged the way Jellyfin's guide asks. With channel ids each (channel, programme) pair is a row, so
 * channels sharing a guide key each get their programmes; without, each programme is listed once.
 */
export function queryPrograms(user: User, q: ProgramQuery): { rows: { program: Program; channel: Channel }[]; total: number } {
  assertLive(user);
  const startIndex = toInt(q.startIndex, 0, 0);
  const limit = toInt(q.limit, PROGRAM_PAGE_MAX, 0, PROGRAM_PAGE_MAX);
  const empty = { rows: [], total: 0 };
  const w = channelWhere(user, { dedupe: true });
  const where = [w.sql];
  const params: Param[] = [...w.params];

  if (q.channelIds) {
    if (!q.channelIds.length) return empty;
    // One JSON parameter: the website may send every channel on a guide page.
    where.push('c.id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(q.channelIds));
  }
  for (const [cond, v] of [['p.start >= ?', q.minStartDate], ['p.start <= ?', q.maxStartDate], ['p.end >= ?', q.minEndDate], ['p.end <= ?', q.maxEndDate]] as const) {
    if (v !== undefined) where.push(cond), params.push(v);
  }
  const now = new Date().toISOString();
  if (q.hasAired !== undefined) where.push(q.hasAired ? 'p.end <= ?' : 'p.end > ?'), params.push(now);
  if (q.isAiring !== undefined) where.push(q.isAiring ? '(p.start <= ? AND p.end > ?)' : 'NOT (p.start <= ? AND p.end > ?)'), params.push(now, now);

  // Flags asked true are OR-ed (one must hold); every flag asked false must not hold (matchesFlags).
  const wanted: string[] = [];
  const flagSqls = flagSqlOf();
  for (const k of Object.keys(flagSqls) as (keyof FlagFilter)[]) {
    if (q.flags[k] === true) wanted.push(flagSqls[k]);
    else if (q.flags[k] === false) where.push(`NOT ${flagSqls[k]}`);
  }
  if (wanted.length) where.push(`(${wanted.join(' OR ')})`);

  if (q.genres?.length) {
    where.push(`lower(p.category) IN (${q.genres.map(() => '?').join(',')})`);
    params.push(...q.genres.map((g) => g.toLowerCase()));
  }
  if (q.search) {
    where.push("p.title LIKE ? ESCAPE '\\'");
    params.push(`%${q.search.replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (q.seriesTimerId !== undefined) {
    // Only a rule the user may see (their own; an admin's every one): another person's rule id leaks nothing.
    if (!dvrAllowed(user) || !listRules(user).some((r) => r.id === q.seriesTimerId)) return empty;
    where.push('EXISTS (SELECT 1 FROM recordings r WHERE r.program_id = p.id AND r.rule_id = ?)');
    params.push(q.seriesTimerId);
  }

  const grouped = !q.channelIds;
  const from = `FROM programs p JOIN channels c ON (${EFF_EPG_SQL}) = p.epg_channel_id JOIN live_sources s ON s.id = c.source_id
    WHERE ${where.join(' AND ')}${grouped ? ' GROUP BY p.id' : ''}`;
  const select = `SELECT p.*, ${grouped ? 'MIN(c.id)' : 'c.id'} cid ${from}`;
  const dir = q.descending ? 'DESC' : 'ASC';
  const rows = db.all(`${select} ORDER BY ${q.sortByName ? 'p.title' : 'p.start'} ${dir}, cid ${dir} LIMIT ? OFFSET ?`, ...params, limit, startIndex);
  const total = q.withTotal
    ? db.get<{ n: number }>(`SELECT COUNT(*) n FROM (${select})`, ...params)!.n
    : startIndex + rows.length;
  const channels = channelsByIds(user, rows.map((r) => r.cid as string));
  const out: { program: Program; channel: Channel }[] = [];
  for (const r of rows) {
    const channel = channels.get(r.cid);
    if (channel) out.push({ program: toProgram(r, channel.id), channel });
  }
  return { rows: out, total };
}

/** Same as listChannels' "no position" value: channels the profile never ordered come after every ordered one. */
const UNORDERED = 1_000_000_000;

/**
 * A programme by its Vibe id, with the first channel carrying its guide key that the user may watch (in the profile's
 * own channel order, then by number, as listChannels orders them); null when none does or the programme is gone. The
 * caller checks that the user may watch Live TV.
 */
export function programById(user: User, programId: string): { program: Program; channel: Channel } | null {
  const w = channelWhere(user, {});
  const r = db.get(
    `SELECT p.*, c.id cid FROM programs p JOIN channels c ON (${EFF_EPG_SQL}) = p.epg_channel_id JOIN live_sources s ON s.id = c.source_id
     WHERE p.id = ? AND ${w.sql}
     ORDER BY COALESCE((SELECT o.position FROM user_channel_order o WHERE o.user_id = ? AND o.channel_id = c.id), ${UNORDERED}),
       COALESCE(json_extract(c.custom,'$.number'), c.number), c.sort_order LIMIT 1`,
    programId, ...w.params, user.id,
  );
  if (!r) return null;
  const channel = channelsByIds(user, [r.cid]).get(r.cid);
  return channel ? { program: toProgram(r, channel.id), channel } : null;
}

export interface TimerRow { recording: Recording; program: Program | null; channel: Channel | null }

/**
 * The user's timers: the scheduled and running recordings Vibe lists for them (their own, and others' on channels they
 * may watch), by start time, with each one's programme (when still in the guide) and channel (when they may watch it).
 * Empty unless the user may record.
 */
export function jfTimers(user: User, f: { channelId?: string; ruleId?: string; isActive?: boolean; isScheduled?: boolean } = {}): TimerRow[] {
  if (!liveTvManagement(user)) return [];
  let recs = [...listRecordings(user, 'scheduled'), ...listRecordings(user, 'recording')];
  if (f.channelId !== undefined) recs = recs.filter((r) => r.channelId === f.channelId);
  if (f.ruleId !== undefined) recs = recs.filter((r) => r.ruleId === f.ruleId);
  if (f.isActive !== undefined) recs = recs.filter((r) => (r.status === 'recording') === f.isActive);
  if (f.isScheduled !== undefined) recs = recs.filter((r) => (r.status === 'scheduled') === f.isScheduled);
  recs.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  return withTimerContext(user, recs);
}

/** One of the user's timers (scheduled or running) by its Vibe id, or null. */
export function jfTimer(user: User, id: string): TimerRow | null {
  if (!liveTvManagement(user)) return null;
  const r = [...listRecordings(user, 'scheduled'), ...listRecordings(user, 'recording')].find((x) => x.id === id);
  return r ? withTimerContext(user, [r])[0]! : null;
}

/**
 * Programmes and channels for a page of recordings, in two batched look-ups. Every id came out of listRecordings
 * (Vibe's visibleRecordingSql), and channelsByIds answers only channels that still exist.
 */
function withTimerContext(user: User, recs: Recording[]): TimerRow[] {
  const programIds = [...new Set(recs.flatMap((r) => (r.programId ? [r.programId] : [])))];
  const progRows = new Map<string, Row>();
  for (let i = 0; i < programIds.length; i += 500) {
    const chunk = programIds.slice(i, i + 500);
    for (const r of db.all(`SELECT * FROM programs WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk)) progRows.set(r.id, r);
  }
  const channels = channelsByIds(user, recs.map((r) => r.channelId));
  return recs.map((recording) => {
    const row = recording.programId ? progRows.get(recording.programId) : undefined;
    return { recording, program: row ? toProgram(row, recording.channelId) : null, channel: channels.get(recording.channelId) ?? null };
  });
}

export interface SeriesTimerRow { rule: RecordingRule; channel: Channel | null; next: Recording | null; nextProgram: Program | null }

/**
 * The user's series timers: the recording rules Vibe lists for them (their own; an admin's every one), in title order,
 * each with its channel (when it has one the user may watch), its earliest scheduled recording, and that recording's
 * programme (one listRecordings, one batched programme look-up). Empty unless the user may record.
 */
export function jfSeriesTimers(user: User): SeriesTimerRow[] {
  if (!liveTvManagement(user)) return [];
  const rules = listRules(user);
  const next = new Map<string, Recording>();
  for (const r of listRecordings(user, 'scheduled')) {
    if (!r.ruleId) continue;
    const seen = next.get(r.ruleId);
    if (!seen || r.start < seen.start) next.set(r.ruleId, r);
  }
  const ctx = new Map(withTimerContext(user, [...next.values()]).map((t) => [t.recording.id, t.program]));
  const channels = channelsByIds(user, rules.flatMap((r) => (r.channelId ? [r.channelId] : [])));
  return rules.map((rule) => {
    const n = next.get(rule.id) ?? null;
    return { rule, channel: rule.channelId ? channels.get(rule.channelId) ?? null : null, next: n, nextProgram: n ? ctx.get(n.id) ?? null : null };
  });
}

/* ------------------------------- completed recordings ------------------------------- */

/**
 * Of these item ids, those that are a recording's library item the user may delete: their own recording (an admin's
 * any), when they may use the DVR. One query per 500 ids.
 */
export function deletableRecordingItems(user: User, itemIds: string[]): Set<string> {
  const out = new Set<string>();
  if (!itemIds.length || !dvrAllowed(user)) return out;
  const unique = [...new Set(itemIds)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const rows = db.all<{ item_id: string }>(
      `SELECT item_id FROM recordings WHERE item_id IN (${chunk.map(() => '?').join(',')})${user.isAdmin ? '' : ' AND created_by = ?'}`,
      ...chunk, ...(user.isAdmin ? [] : [user.id]),
    );
    for (const r of rows) out.add(r.item_id);
  }
  return out;
}

/** The Live TV fields a completed recording's item carries on top of its library item fields. */
function recordingFields(r: Recording, canDelete: boolean): JfItem {
  return {
    ChannelId: toGuid('channel', r.channelId),
    ChannelName: r.channelName,
    StartDate: isoDate(r.start),
    EndDate: isoDate(r.end),
    TimerId: toGuid('timer', r.id),
    SeriesTimerId: r.ruleId ? toGuid('seriestimer', r.ruleId) : null,
    Status: 'Completed',
    CanDelete: canDelete,
    IsSeries: r.ruleId != null,
  };
}

/** A completed recording as its library item, with the Live TV fields. */
export function recordingItemDto(user: User, it: Item, r: Recording, canDelete: boolean): JfItem {
  return { ...itemDtos(user, [it])[0], ...recordingFields(r, canDelete) };
}

interface CompletedRow { recording: Recording; item: Item; program: Program | null }

/**
 * The completed recordings the user may see (Vibe's listRecordings), each with its library item when the user may
 * see that item too (itemsByIds: library access, rating, tags, kidsHideUnrated), newest end first.
 */
function visibleCompleted(user: User): CompletedRow[] {
  const recs = listRecordings(user, 'completed').filter((r) => r.itemId);
  const items = new Map(itemsByIds(user, recs.map((r) => r.itemId as string)).map((it) => [it.id, it]));
  const ctx = withTimerContext(user, recs);
  const out: CompletedRow[] = [];
  for (const t of ctx) {
    const item = items.get(t.recording.itemId as string);
    if (item) out.push({ recording: t.recording, item, program: t.program });
  }
  return out.sort((a, b) => byEndDesc(a.recording, b.recording));
}

const byEndDesc = (a: Recording, b: Recording) => (a.end < b.end ? 1 : a.end > b.end ? -1 : 0);

/** A recording's flags: IsSeries from its rule, the rest from its programme (all false when the guide dropped it). */
function recordingMatches(r: Recording, program: Program | null, flags: FlagFilter): boolean {
  const f = program ? programFlags(program) : { IsMovie: false, IsNews: false, IsSports: false, IsKids: false, IsSeries: false, IsPremiere: false, IsRepeat: false, IsLive: false as const };
  return matchesFlags({ ...f, IsSeries: r.ruleId != null }, flags);
}

/**
 * Jellyfin's recordings list: the completed recordings the user may see as library items (or, asked for those in
 * progress, the programmes being recorded), filtered by channel, series timer and type, newest first, then paged.
 * Empty unless the user may record.
 */
export function jfRecordings(user: User, q: {
  channelId?: string; seriesTimerId?: string; inProgress?: boolean; flags: FlagFilter; startIndex: number; limit: number;
}): { items: JfItem[]; total: number } {
  if (!liveTvManagement(user)) return { items: [], total: 0 };
  const start = toInt(q.startIndex, 0, 0);
  const limit = toInt(q.limit, 100, 0, 500);
  const keep = (r: Recording) =>
    (q.channelId === undefined || r.channelId === q.channelId) && (q.seriesTimerId === undefined || r.ruleId === q.seriesTimerId);

  if (q.inProgress) {
    const rows = withTimerContext(user, listRecordings(user, 'recording').filter(keep))
      .filter((t): t is TimerRow & { program: Program; channel: Channel } => !!t.program && !!t.channel)
      .filter((t) => recordingMatches(t.recording, t.program, q.flags))
      .sort((a, b) => byEndDesc(a.recording, b.recording));
    const page = rows.slice(start, start + limit);
    const items = db.tx(() => {
      toGuids('program', page.map((t) => t.program.id));
      toGuids('channel', page.map((t) => t.channel.id));
      toGuids('timer', page.map((t) => t.recording.id));
      return page.map((t) => ({
        ...programDto(t.program, t.channel, { timer: { id: t.recording.id, ruleId: t.recording.ruleId } }),
        Status: 'InProgress',
      }));
    });
    return { items, total: rows.length };
  }

  const rows = visibleCompleted(user).filter((x) => keep(x.recording) && recordingMatches(x.recording, x.program, q.flags));
  const page = rows.slice(start, start + limit);
  const items = db.tx(() => {
    toGuids('item', page.map((x) => x.item.id));
    toGuids('channel', page.map((x) => x.recording.channelId));
    toGuids('timer', page.map((x) => x.recording.id));
    // itemDtos sets CanDelete from deletableRecordingItems (one look-up for the page).
    const dtos = itemDtos(user, page.map((x) => x.item));
    return page.map((x, i) => ({ ...dtos[i], ...recordingFields(x.recording, dtos[i]!.CanDelete === true) }));
  });
  return { items, total: rows.length };
}

/** A series timer's recordings folder. */
function folderDto(rule: RecordingRule, n: number): JfItem {
  return {
    Id: toGuid('seriestimer', rule.id),
    ServerId: serverGuid(),
    Name: rule.titleMatch,
    Type: 'Folder',
    CollectionType: 'tvshows',
    IsFolder: true,
    ChildCount: n,
    ImageTags: {},
    BackdropImageTags: [],
  };
}

/** The recordings folder of one of the user's rules (the caller found it in listRules), counting what they may see. */
export function recordingFolderDto(user: User, rule: RecordingRule): JfItem {
  return folderDto(rule, visibleCompleted(user).filter((x) => x.recording.ruleId === rule.id).length);
}

/**
 * The recordings folders: one per rule of the user's with a completed recording they may see (by name), then every
 * DVR library they may see (it holds every recording, one-off ones included). Empty unless the user may record.
 */
export function recordingFolders(user: User): JfItem[] {
  if (!liveTvManagement(user)) return [];
  const counts = new Map<string, number>();
  for (const x of visibleCompleted(user)) if (x.recording.ruleId) counts.set(x.recording.ruleId, (counts.get(x.recording.ruleId) ?? 0) + 1);
  const folders = listRules(user)
    .filter((r) => counts.has(r.id))
    .sort((a, b) => a.titleMatch.localeCompare(b.titleMatch))
    .map((r) => folderDto(r, counts.get(r.id)!));
  const allowed = new Set(allowedLibraryIds(user));
  const libs = db.all('SELECT * FROM libraries WHERE dvr = 1 ORDER BY sort_order, name').filter((l) => allowed.has(l.id)).map((l) => libraryDto(toLibrary(l)));
  return [...folders, ...libs];
}

/** The completed recording an item or timer GUID names, when the user may see both it and its item; else null. */
export function jfRecording(user: User, guid: string): CompletedRow | null {
  if (!liveTvManagement(user)) return null;
  const m = fromGuid(guid);
  if (!m || (m.kind !== 'item' && m.kind !== 'timer')) return null;
  return visibleCompleted(user).find((x) => (m.kind === 'item' ? x.item.id : x.recording.id) === m.vibeId) ?? null;
}

/** Is this item a completed recording the user may see (so DELETE /Items deletes the recording)? */
export function isRecordingItem(user: User, itemId: string): boolean {
  return dvrAllowed(user) && listRecordings(user, 'completed').some((r) => r.itemId === itemId);
}

/**
 * Delete a completed recording (its files, item and row) by its item or timer GUID, through Vibe's cancelRecording:
 * the owner or an admin only (403 passes through). 404 when the GUID names no completed recording the user may see
 * (with an item they may see).
 */
export function deleteRecording(user: User, guid: string): void {
  const m = fromGuid(guid);
  // visibleCompleted: a recording whose item the user may not see (library, rating, tags) is not revealed.
  const found = m && (m.kind === 'item' || m.kind === 'timer') && dvrAllowed(user)
    ? visibleCompleted(user).find((x) => (m.kind === 'item' ? x.item.id : x.recording.id) === m.vibeId)
    : undefined;
  if (!found) throw notFound('Recording not found');
  cancelRecording(user, found.recording.id);
}
