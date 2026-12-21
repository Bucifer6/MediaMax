import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { CreateRecordingRequest, CreateRecordingRuleRequest, HomeRow, Recording, RecordingRule, User } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { config } from '../config.js';
import { newId } from '../util/ids.js';
import { badRequest, forbidden, notFound } from '../util/errors.js';
import { httpReconnectArgs, nowIso, parseJson, REMOTE_PROTOCOLS } from '../util/misc.js';
import { logger } from '../util/log.js';
import { redactUrl } from '../util/redact.js';
import { runComskip, edlPathFor } from './edl.js';
import { getSettings } from './settings.js';
import { events, bus } from './events.js';
import { logActivity } from './activity.js';
import { accessibleChannelRow, activeUpstreams, assertLive, channelCopies, channelCopyIds, channelInputArgs, channelStreamUrl, channelWhere, ruleChannelRows, trackUpstream, type ChannelCopy } from './livetv/livetv.js';
import { getUser } from './auth.js';
import { effEpg } from './livetv/epg/epg.js';
import { scanLibrary } from './scanner.js';
import { ffprobeJson } from './probe.js';
import { homeHooks, itemsByIds } from './items.js';
import { getBranding } from './branding.js';

const log = logger('dvr');

function toRecording(r: Row): Recording {
  return {
    id: r.id, channelId: r.channel_id, channelName: r.channel_name, programId: r.program_id ?? null, title: r.title, description: r.description ?? null,
    start: r.start, end: r.end, status: r.status, itemId: r.item_id ?? null, ruleId: r.rule_id ?? null, error: r.error ?? null, sizeBytes: r.size_bytes ?? null, createdBy: r.created_by,
    priority: r.priority ?? 100, conflict: !!r.conflict,
    gapSeconds: r.gap_seconds ?? null,
    leftoverParts: parseJson<string[]>(r.leftover_parts, []).flatMap((p) => {
      try {
        return [{ name: path.basename(p), sizeBytes: fs.statSync(p).size }];
      } catch {
        return []; // removed by hand
      }
    }),
  };
}
const toRule = (r: Row): RecordingRule => ({
  id: r.id, titleMatch: r.title_match, channelId: r.channel_id ?? null, newOnly: !!r.new_only, keepLatest: r.keep_latest ?? null,
  paddingBeforeMin: r.padding_before, paddingAfterMin: r.padding_after, enabled: !!r.enabled,
  priority: r.priority ?? 50, daysOfWeek: parseJson<number[] | null>(r.days, null), timeFrom: r.time_from ?? null, timeTo: r.time_to ?? null, skipRepeats: r.skip_repeats !== 0,
});

/** A recording's channel copies chosen by `planRecordings`: each one's copy (and its source), null for a conflict. */
interface Plan { rows: Row[]; copyOf: Map<string, ChannelCopy | null> }

/**
 * Which copy of its channel each upcoming or running recording uses, within the sources' tuner/connection limits
 * (`live_sources.max_connections`; none is no limit). Greedy: running recordings first, each on the source it records
 * from (`via_channel_id`; recordings from before it have none: their own channel's), then scheduled ones by priority
 * (then creation time), each on the first copy (`channelCopyIds`: its own channel, then in fallback mode the same
 * channel on other sources) whose source has room for its whole window. Null for a scheduled recording no copy has
 * room for: a conflict. A scheduled recording whose own channel is gone isn't planned (tick cancels it when due).
 * `pin`: plan as if that recording were running on that copy (`recordingCopy` asks what a start there would displace).
 */
function planRecordings(pin?: { id: string; copy: ChannelCopy }): Plan {
  const now = nowIso();
  const found = db.all(`SELECT r.*, c.source_id, v.source_id via_source_id FROM recordings r LEFT JOIN channels c ON c.id = r.channel_id
    LEFT JOIN channels v ON v.id = r.via_channel_id
    WHERE r.status IN ('scheduled','recording') AND r.end > ? ORDER BY CASE r.status WHEN 'recording' THEN 0 ELSE 1 END, r.priority DESC, r.created_at`, now);
  const rows = pin ? [...found.filter((r) => r.id === pin.id), ...found.filter((r) => r.id !== pin.id)] : found;
  const limits = new Map(db.all<{ id: string; max_connections: number | null }>('SELECT id, max_connections FROM live_sources').map((s) => [s.id, s.max_connections ?? 0]));
  const accepted = new Map<string, { start: string; end: string }[]>();
  const hasRoom = (sourceId: string, r: Row) => {
    const max = limits.get(sourceId);
    if (!max) return true;
    // Peak overlap within this recording's window.
    const overlapping = (accepted.get(sourceId) ?? []).filter((a) => a.start < r.end && a.end > r.start);
    const points = [r.start, ...overlapping.map((a) => a.start)].filter((t) => t >= r.start && t < r.end);
    const peak = Math.max(0, ...points.map((t) => overlapping.filter((a) => a.start <= t && a.end > t).length));
    return peak < max;
  };
  const take = (sourceId: string, r: Row) => {
    if (limits.get(sourceId)) accepted.set(sourceId, [...(accepted.get(sourceId) ?? []), { start: r.start, end: r.end }]);
  };
  // The other copies are looked up when a recording's own channel first has no room, for every planned channel at once.
  let copies: Map<string, ChannelCopy[]> | undefined;
  const copiesOf = (own: ChannelCopy) =>
    (copies ??= channelCopyIds(rows.filter((x) => x.status === 'scheduled' && x.source_id).map((x) => ({ id: x.channel_id, source_id: x.source_id })))).get(own.id) ?? [own];
  const copyOf = new Map<string, ChannelCopy | null>();
  for (const r of rows) {
    if (pin && pin.id === r.id) {
      take(pin.copy.source_id, r);
      copyOf.set(r.id, pin.copy);
      continue;
    }
    if (r.status === 'recording') {
      // Always keeps its slot, on one source only: the one it records from. A copy deleted since (its source removed,
      // or a refresh dropped the channel) counts on none: which source it still holds isn't known.
      const via: ChannelCopy | null = r.via_channel_id
        ? (r.via_source_id ? { id: r.via_channel_id, source_id: r.via_source_id } : null)
        : (r.source_id ? { id: r.channel_id, source_id: r.source_id } : null);
      if (via) take(via.source_id, r);
      copyOf.set(r.id, via);
      continue;
    }
    if (!r.source_id) continue;
    const own = { id: r.channel_id, source_id: r.source_id };
    const copy = hasRoom(own.source_id, r) ? own : copiesOf(own).slice(1).find((c) => hasRoom(c.source_id, r));
    if (copy) take(copy.source_id, r);
    copyOf.set(r.id, copy ?? null);
  }
  return { rows, copyOf };
}

/** Mark scheduled recordings that no copy of their channel has a tuner/connection for (`planRecordings`). */
function recomputeConflicts(): Plan {
  const plan = planRecordings();
  const changed: string[] = [];
  for (const r of plan.rows) {
    if (r.status !== 'recording' && !plan.copyOf.has(r.id)) continue; // its channel is gone: left as it was
    const conflict = r.status !== 'recording' && plan.copyOf.get(r.id) === null ? 1 : 0;
    if ((r.conflict ? 1 : 0) !== conflict) {
      db.run('UPDATE recordings SET conflict = ? WHERE id = ?', conflict, r.id);
      changed.push(r.id);
    }
  }
  for (const id of changed) emit(id);
  return plan;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
function inWindow(startIso: string, from: string | null, to: string | null): boolean {
  if (!from || !to) return true;
  const d = new Date(startIso);
  const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return from <= to ? t >= from && t <= to : t >= from || t <= to; // window may wrap past midnight
}

function assertDvr(user: User) {
  if (!getBranding().features.dvr) throw forbidden('DVR is disabled');
  if (!user.allowDvr && !user.isAdmin) throw forbidden('Recording is not enabled for your account');
}

/** May this user use the DVR right now (false instead of throwing)? */
export function dvrAllowed(user: User): boolean {
  try {
    assertDvr(user);
    return !user.disabled;
  } catch {
    return false;
  }
}

/**
 * SQL (on `recordings r`) for the recordings a DVR user may see: their own, and others' on channels they may watch
 * (a recording whose channel is gone shows no more than the library item does). Admins see every recording.
 */
function visibleRecordingSql(user: User): { sql: string; params: any[] } {
  if (user.isAdmin) return { sql: '1 = 1', params: [] };
  try {
    assertLive(user);
  } catch {
    return { sql: 'r.created_by = ?', params: [user.id] };
  }
  const w = channelWhere(user, {});
  return {
    sql: `(r.created_by = ? OR NOT EXISTS (SELECT 1 FROM channels x WHERE x.id = r.channel_id)
      OR EXISTS (SELECT 1 FROM channels c JOIN live_sources s ON s.id = c.source_id WHERE c.id = r.channel_id AND ${w.sql}))`,
    params: [user.id, ...w.params],
  };
}

/**
 * The scheduled or running recording of each of these programmes that the user may see (programme id → recording);
 * the user's own first. Empty unless the user may use the DVR.
 */
export function activeTimersForPrograms(user: User, programIds: string[]): Map<string, { id: string; ruleId: string | null }> {
  const out = new Map<string, { id: string; ruleId: string | null }>();
  if (!dvrAllowed(user)) return out;
  const v = visibleRecordingSql(user);
  const unique = [...new Set(programIds)];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const rows = db.all<{ id: string; program_id: string; rule_id: string | null }>(
      `SELECT r.id, r.program_id, r.rule_id FROM recordings r WHERE r.status IN ('scheduled','recording')
       AND r.program_id IN (${chunk.map(() => '?').join(',')}) AND ${v.sql} ORDER BY r.created_by = ? DESC, r.created_at, r.id`,
      ...chunk, ...v.params, user.id,
    );
    for (const r of rows) if (!out.has(r.program_id)) out.set(r.program_id, { id: r.id, ruleId: r.rule_id ?? null });
  }
  return out;
}

export function listRecordings(user: User, status?: string): Recording[] {
  assertDvr(user);
  const v = visibleRecordingSql(user);
  const rows = status
    ? db.all(`SELECT r.* FROM recordings r WHERE r.status = ? AND ${v.sql} ORDER BY r.start DESC`, status, ...v.params)
    : db.all(`SELECT r.* FROM recordings r WHERE ${v.sql} ORDER BY r.start DESC LIMIT 500`, ...v.params);
  return rows.map(toRecording);
}

/** Tell the clients that may see this recording (admins, and DVR users who may watch its channel; never Kids profiles). */
function emit(id: string, override?: Partial<Recording>) {
  const r = db.get('SELECT * FROM recordings WHERE id = ?', id);
  if (!r) return;
  const recording = { ...toRecording(r), ...override };
  const allowed = new Map<string, boolean>();
  const maySee = (userId: string) => {
    let user: User;
    try {
      user = getUser(userId);
    } catch {
      return false;
    }
    if (!dvrAllowed(user)) return false;
    const v = visibleRecordingSql(user);
    return !!db.get(`SELECT 1 FROM recordings r WHERE r.id = ? AND ${v.sql}`, id, ...v.params);
  };
  events.broadcast({ type: 'recording.updated', recording }, (c) => {
    if (c.isAdmin) return true;
    let ok = allowed.get(c.userId);
    if (ok === undefined) allowed.set(c.userId, (ok = maySee(c.userId)));
    return ok;
  });
}

/**
 * The owner of a series rule (or of a scheduled recording) as they are now, or null when they may no longer record:
 * deleted, disabled, DVR or Live TV not allowed (any more), or a Kids profile. Checked each time rules are applied and
 * before a recording starts, so revoking a permission takes effect without touching the rules.
 */
function currentRecorder(userId: string): User | null {
  let user: User;
  try {
    user = getUser(userId);
  } catch {
    return null;
  }
  if (user.isKids || !dvrAllowed(user)) return null;
  try {
    assertLive(user);
  } catch {
    return null;
  }
  return user;
}

export function scheduleRecording(user: User, req: CreateRecordingRequest, ruleId: string | null = null, priority = 90): Recording {
  return addRecording(user, req, ruleId, priority, false);
}

/**
 * scheduleRecording; `batch` (applyRules) leaves out the conflict check and the tick: the caller runs each once for
 * every airing it adds, instead of a whole plan per airing.
 */
function addRecording(user: User, req: CreateRecordingRequest, ruleId: string | null, priority: number, batch: boolean): Recording {
  // Rules schedule as their owner (applyRules): the same checks as a recording the owner schedules by hand.
  assertDvr(user);
  const ch = accessibleChannelRow(user, req.channelId);
  const custom = parseJson<Record<string, any>>(ch.custom, {});
  const s = getSettings().dvr;
  let title = req.title ?? '';
  let description: string | null = null;
  let start = req.start ? new Date(req.start) : new Date();
  let end = req.end ? new Date(req.end) : new Date(Date.now() + 3600000);
  if (req.programId) {
    // The programme must be in this channel's guide: a channel the user may watch doesn't open another one's
    // programmes. An airing already scheduled is handed back only when the user may see that recording.
    const p = db.get('SELECT * FROM programs WHERE id = ?', req.programId);
    if (!p || p.epg_channel_id !== effEpg(ch)) throw notFound('Programme not found');
    const v = visibleRecordingSql(user);
    const dup = db.get(`SELECT r.id FROM recordings r WHERE r.program_id = ? AND r.status IN ('scheduled','recording') AND ${v.sql} ORDER BY r.channel_id = ? DESC LIMIT 1`,
      req.programId, ...v.params, ch.id);
    if (dup) return toRecording(db.get('SELECT * FROM recordings WHERE id = ?', dup.id)!);
    title = title || p.title + (p.subtitle ? ` - ${p.subtitle}` : '');
    description = p.description;
    start = new Date(p.start);
    end = new Date(p.end);
  }
  const pad = (v: number | undefined, d: number) => Math.max(0, Math.min(120, Number.isFinite(Number(v)) ? Number(v) : d));
  start = new Date(start.getTime() - pad(req.paddingBeforeMin, s.paddingBeforeMin) * 60000);
  end = new Date(end.getTime() + pad(req.paddingAfterMin, s.paddingAfterMin) * 60000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw badRequest('Invalid start or end time');
  if (end.getTime() <= Date.now()) throw badRequest('That programme has already finished');
  if (end <= start) throw badRequest('End must be after start');
  if (end.getTime() - start.getTime() > 12 * 3600000) throw badRequest('Recordings are limited to 12 hours');
  const id = newId();
  db.insert('recordings', {
    id, channel_id: ch.id, channel_name: custom.name ?? ch.name, program_id: req.programId ?? null, title: title || `${custom.name ?? ch.name} recording`,
    description, start: start.toISOString(), end: end.toISOString(), status: 'scheduled', rule_id: ruleId, created_by: user.id, created_at: nowIso(),
    priority: Math.max(0, Math.min(100, Math.round(priority))),
  });
  if (!batch) recomputeConflicts();
  logActivity('dvr.schedule', `Recording scheduled: ${title} on ${ch.name}`, { userId: user.id, userName: user.displayName });
  emit(id);
  if (!batch) void tick();
  return toRecording(db.get('SELECT * FROM recordings WHERE id = ?', id)!);
}

const active = new Map<string, ChildProcess>();

/** Change a scheduled recording's priority (0–100); tuner conflicts are re-checked straight away. */
export function updateRecording(user: User, id: string, req: { priority?: number }): Recording {
  assertDvr(user);
  const r = db.get('SELECT * FROM recordings WHERE id = ?', id);
  if (!r) throw notFound('Recording not found');
  if (r.created_by !== user.id && !user.isAdmin) throw forbidden();
  if (req.priority !== undefined) {
    if (!Number.isFinite(Number(req.priority))) throw badRequest('Priority must be a number');
    db.run('UPDATE recordings SET priority = ? WHERE id = ?', Math.max(0, Math.min(100, Math.round(Number(req.priority)))), id);
    recomputeConflicts();
    emit(id);
  }
  return toRecording(db.get('SELECT * FROM recordings WHERE id = ?', id)!);
}

/**
 * Set a recording's padding around its programme, in minutes (Jellyfin apps; Vibe's own routes don't use it). A
 * non-finite value keeps that side as it is; when neither side changes nothing happens, whatever the status. Otherwise
 * only a scheduled recording of a programme still in the guide can be changed.
 */
export function setRecordingPadding(user: User, id: string, beforeMin: number, afterMin: number): Recording {
  assertDvr(user);
  const r = db.get('SELECT * FROM recordings WHERE id = ?', id);
  if (!r) throw notFound('Recording not found');
  if (r.created_by !== user.id && !user.isAdmin) throw forbidden();
  const p = r.program_id ? db.get('SELECT start, end FROM programs WHERE id = ?', r.program_id) : undefined;
  const curBefore = p ? Math.max(0, (Date.parse(p.start) - Date.parse(r.start)) / 60000) : 0;
  const curAfter = p ? Math.max(0, (Date.parse(r.end) - Date.parse(p.end)) / 60000) : 0;
  const clamp = (v: number) => Math.max(0, Math.min(120, v));
  const before = Number.isFinite(beforeMin) ? clamp(beforeMin) : curBefore;
  const after = Number.isFinite(afterMin) ? clamp(afterMin) : curAfter;
  if (before === curBefore && after === curAfter) return toRecording(r);
  if (r.status !== 'scheduled' || !p) throw badRequest('Padding can only be changed before a recording starts');
  const start = new Date(Date.parse(p.start) - before * 60000).toISOString();
  const end = new Date(Date.parse(p.end) + after * 60000).toISOString();
  db.run('UPDATE recordings SET start = ?, end = ? WHERE id = ?', start, end, id);
  recomputeConflicts();
  emit(id);
  return toRecording(db.get('SELECT * FROM recordings WHERE id = ?', id)!);
}

export function cancelRecording(user: User, id: string) {
  assertDvr(user);
  const r = db.get('SELECT * FROM recordings WHERE id = ?', id);
  if (!r) throw notFound('Recording not found');
  if (r.created_by !== user.id && !user.isAdmin) throw forbidden();
  if (finishing.has(id)) throw badRequest('This recording is being saved; try again in a moment');
  const p = active.get(id);
  if (p || r.status === 'scheduled' || r.status === 'recording') {
    db.run("UPDATE recordings SET status = 'cancelled' WHERE id = ?", id);
    // A running ffmpeg saves what it recorded when it stops. Between two parts (the stream dropped, or the server
    // restarted) none runs: save the parts recorded so far here, or they'd be lost.
    if (p) p.kill('SIGINT');
    else if (r.status === 'recording') {
      resumeTries.delete(id);
      resumeNotBefore.delete(id);
      void finishRecording(id, null, '').catch((e) => log.error(`Saving recording "${r.title}" failed`, e));
    }
  } else {
    // Completed/failed: delete its file(s) + item.
    deleteRecordingFiles(r);
    db.run('DELETE FROM recordings WHERE id = ?', id);
    return;
  }
  recomputeConflicts();
  emit(id);
}

// A name of only dots ("..") would be a folder outside the recordings folder: those become "Recording" too.
const safe = (s: string) => {
  let n = s.replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  // A file or folder name holds 255 bytes: 100 characters of Chinese or Japanese (3 bytes each) are cut to 200 bytes.
  if (Buffer.byteLength(n) > 200) {
    const chars = [...n];
    while (Buffer.byteLength(chars.join('')) > 200) chars.pop();
    n = chars.join('').trim();
  }
  return /^[.\s]*$/.test(n) ? 'Recording' : n;
};

/** The library recordings are imported into, marked `dvr`: only people with DVR permission see it (items.ts). */
function ensureRecordingsLibrary(dir: string): string {
  const libs = db.all("SELECT * FROM libraries WHERE type = 'videos'");
  const hit = libs.find((l) => parseJson<string[]>(l.paths, []).includes(dir));
  if (hit) {
    if (!hit.dvr) db.run('UPDATE libraries SET dvr = 1 WHERE id = ?', hit.id);
    return hit.id;
  }
  const id = newId();
  db.insert('libraries', { id, name: 'Recordings', type: 'videos', paths: JSON.stringify([dir]), fetch_metadata: 0, sort_order: 99, created_at: nowIso(), dvr: 1 });
  return id;
}

/** One file of a recording. A recording resumed after a server restart has several, joined into one when it ends. */
interface Part {
  path: string;
  startedAt: string;
  /** Last write (file mtime), filled in when the part was interrupted or the recording ended. */
  endedAt?: string | null;
}

/** Recordings whose ffmpeg has ended and that are being saved (parts joined, comskip, library import). */
const finishing = new Set<string>();
/** ffmpeg processes joining parts; killed on shutdown like the recordings themselves. */
const joining = new Set<ChildProcess>();
let shuttingDown = false;

/** Something is being recorded (or a finished recording's parts are being joined) right now. */
export const recordingInProgress = () => active.size > 0 || joining.size > 0;
let legacyChecked = false;
/** Smaller files are failed starts (no stream), not recordings. */
const MIN_PART_BYTES = 100_000;

const stampOf = (start: string) => new Date(start).toISOString().slice(0, 16).replace('T', ' ').replace(':', '');

function basePathFor(r: Row): string {
  const dir = path.join(getSettings().dvr.recordingsPath, safe(r.title.split(' - ')[0]));
  // The same programme recorded on two channels at once ("News" at 18:00): each gets its own file (one file shared
  // by two ffmpeg processes, and one library item, deleting both when either was removed).
  const twin = db.get("SELECT 1 FROM recordings WHERE id != ? AND title = ? AND start = ? AND status != 'cancelled'", r.id, r.title, r.start);
  const channel = twin ? db.get<{ name: string }>('SELECT name FROM channels WHERE id = ?', r.channel_id)?.name ?? String(r.channel_id ?? r.id) : null;
  const name = `${safe(r.title)} (${stampOf(r.start)})${channel ? ` - ${safe(channel)}` : ''}`;
  // Never a file that is already there or that another recording lists (one cancelled and kept, then recorded again):
  // ffmpeg would write over it, and deleting either recording would delete both. A resumed recording keeps its own.
  const own = new Set(filesOf(r));
  const others = filesOfOtherRecordings(r.id);
  let file = path.join(dir, `${name}.ts`);
  for (let n = 2; !own.has(file) && (fs.existsSync(file) || others.has(file)); n++) file = path.join(dir, `${name} (${n}).ts`);
  return file;
}

/** Every file a recording lists: the recording, its parts and leftover parts. */
function filesOf(r: Row): string[] {
  return [...(r.path ? [r.path] : []), ...parseJson<Part[]>(r.parts, []).map((p) => p?.path), ...parseJson<string[]>(r.leftover_parts, [])]
    .filter((f): f is string => typeof f === 'string' && !!f);
}

/** The files listed by every recording but `id`. */
function filesOfOtherRecordings(id: string): Set<string> {
  const rows = db.all('SELECT path, parts, leftover_parts FROM recordings WHERE id != ? AND (path IS NOT NULL OR parts IS NOT NULL OR leftover_parts IS NOT NULL)', id);
  return new Set(rows.flatMap(filesOf));
}

function partsOf(r: Row): Part[] {
  const parts = parseJson<Part[]>(r.parts, []).filter((p) => p && typeof p.path === 'string');
  // Rows from before parts were tracked: the file being recorded is the only part.
  if (!parts.length && r.path) parts.push({ path: r.path, startedAt: r.start });
  return parts;
}

const sizeOf = (p: string) => {
  try {
    return fs.statSync(p).size;
  } catch {
    return 0;
  }
};
const mtimeIso = (p: string) => {
  try {
    return fs.statSync(p).mtime.toISOString();
  } catch {
    return null;
  }
};

/** Time lost between consecutive parts, in seconds (null for a single part). */
function gapBetween(parts: Part[]): number | null {
  if (parts.length < 2) return null;
  let gap = 0;
  for (let i = 1; i < parts.length; i++) {
    const prevEnd = Date.parse(parts[i - 1].endedAt ?? '');
    const nextStart = Date.parse(parts[i].startedAt);
    if (Number.isFinite(prevEnd) && Number.isFinite(nextStart) && nextStart > prevEnd) gap += (nextStart - prevEnd) / 1000;
  }
  return Math.round(gap);
}

/** Recordings whose stream dropped mid-way: how often they were resumed, and not before when (backoff). */
const resumeTries = new Map<string, number>();
const resumeNotBefore = new Map<string, number>();

/** What a tick knows of the plan (`planRecordings`): worked out when first needed, again whenever the flags are. */
interface PlanCache { plan?: Plan }

/** `x` comes before `r` in the plan: a higher priority, or the same and scheduled first. */
const outranks = (x: Row, r: Row) => x.priority > r.priority || (x.priority === r.priority && x.created_at < r.created_at);

/**
 * Recording `r` running on `copy` would take the tuner/connection the plan gives a scheduled recording that outranks
 * it: in a re-plan with `r` pinned there, that one gets no copy or a copy on another source. Moved at all, not only
 * left without one: the source it would move to is often the one `r` left because it is busy now (a live viewer the
 * plan doesn't see), so it would start on a busy tuner later. One that has left the re-plan (it failed to start
 * since the plan was made) is not displaced.
 */
function displacesHigher(r: Row, copy: ChannelCopy, plan: Plan): boolean {
  const re = planRecordings({ id: r.id, copy });
  return plan.rows.some((x) => {
    if (x.status !== 'scheduled' || x.id === r.id || !outranks(x, r)) return false;
    const was = plan.copyOf.get(x.id);
    const now = re.copyOf.get(x.id);
    return !!was && now !== undefined && now?.source_id !== was.source_id;
  });
}

/**
 * The copy of its channel a recording is made from, out of `channelCopies` (its own channel alone in separate mode).
 * First the copy the conflict flags count it on (`planRecordings`: for a recording just due its planned copy, for a
 * resumed part the one it was recording from) when its source has a tuner/connection free now (`activeUpstreams`
 * plus the running recordings waiting between two parts that the plan counts there, below `max_connections`, or no
 * limit). Else, in `channelCopies` order, the first other copy with one free that moves no higher-priority recording
 * off the source the plan gives it (`displacesHigher`). Else the counted copy anyway (its own channel when none is
 * counted), as before.
 * `tick` checked that the owner may still watch the recording's own channel; another copy is used by the server on
 * their behalf, as live playback does, and is never shown to them (the API keeps the own channel).
 * `moved`: not the copy the flags counted it on, so they need checking again.
 */
function recordingCopy(r: Row, own: Row, cache: PlanCache): { copy: Row; moved: boolean } {
  const plan = (cache.plan ??= planRecordings());
  const countedId = plan.copyOf.get(r.id)?.id ?? null;
  const copies = channelCopies(own);
  const counted = copies.find((c) => c.id === countedId);
  // A running recording between two parts (its stream dropped and it waits to resume, or the server restarted and it
  // isn't resumed yet) has no ffmpeg, so no upstream, but the plan keeps its slot on the source it records from: it
  // uses that source here too, or a start could take the tuner it is about to resume on.
  const waiting = new Map<string, number>();
  for (const x of plan.rows) {
    const via = plan.copyOf.get(x.id);
    if (x.status === 'recording' && x.id !== r.id && via && !active.has(x.id) && !finishing.has(x.id)) waiting.set(via.source_id, (waiting.get(via.source_id) ?? 0) + 1);
  }
  const free = (c: Row) => {
    const max = db.get<{ max_connections: number | null }>('SELECT max_connections FROM live_sources WHERE id = ?', c.source_id)?.max_connections;
    return !max || activeUpstreams(c.source_id) + (waiting.get(c.source_id) ?? 0) < max;
  };
  const name = (c: Row) => redactUrl(db.get<{ name: string }>('SELECT name FROM live_sources WHERE id = ?', c.source_id)?.name ?? c.source_id);
  const countedFree = !!counted && free(counted);
  const pick = (countedFree ? counted : copies.find((c) => c !== counted && free(c) && !displacesHigher(r, { id: c.id, source_id: c.source_id }, plan))) ?? counted ?? own;
  const busy = (c: Row) => `"${name(c)}" has no tuner or connection free`;
  if (pick === counted && !countedFree && copies.length > 1) {
    log.info(`Recording "${r.title}": ${busy(counted)} and no other source's copy can be used now; trying it anyway`);
  } else if (pick.id !== own.id) {
    const why = pick === counted
      ? r.status === 'recording' ? 'the source it was recording from' : free(own) ? `planned so that "${name(own)}" stays free for other recordings` : busy(own)
      : counted ? busy(counted) : free(own) ? `"${name(own)}" is kept for a higher-priority recording` : busy(own);
    log.info(`Recording "${r.title}" from "${name(pick)}", the same channel on another source (${why})`);
  } else if (counted && pick !== counted) {
    log.info(`Recording "${r.title}" from its own channel on "${name(pick)}" (${busy(counted)})`);
  }
  return { copy: pick, moved: pick.id !== countedId };
}

function startRecording(r: Row, cache: PlanCache) {
  // A resumed part whose own channel is gone (its source removed) goes on from the copy it was recording from.
  const own = db.get('SELECT * FROM channels WHERE id = ?', r.channel_id) ?? (r.status === 'recording' && r.via_channel_id ? db.get('SELECT * FROM channels WHERE id = ?', r.via_channel_id) : undefined);
  if (!own) {
    db.run("UPDATE recordings SET status = 'failed', error = 'Channel no longer exists' WHERE id = ?", r.id);
    emit(r.id);
    return;
  }
  const { copy: ch, moved } = recordingCopy(r, own, cache);
  const base = basePathFor(r);
  fs.mkdirSync(path.dirname(base), { recursive: true });
  // Resumed after a restart: what was recorded so far stays as the earlier part(s); they're joined when it ends.
  const parts = r.status === 'recording' ? partsOf(r).filter((p) => fs.existsSync(p.path)) : [];
  for (const p of parts) p.endedAt ??= mtimeIso(p.path);
  let file = base;
  if (parts.length) {
    let n = parts.length + 1;
    const partName = (i: number) => base.replace(/\.ts$/, ` - part ${i}.ts`);
    while (fs.existsSync(partName(n)) || parts.some((p) => p.path === partName(n))) n++;
    file = partName(n);
  }
  parts.push({ path: file, startedAt: nowIso() });
  const durationSec = Math.max(10, Math.round((Date.parse(r.end) - Date.now()) / 1000));
  const url = channelStreamUrl(ch);
  // reconnect_at_eof: a provider that closes a live stream is asked again (a file would loop, a channel doesn't end).
  const reconnect = httpReconnectArgs(url, 10);
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...channelInputArgs(ch, url), ...reconnect, ...(reconnect.length ? ['-reconnect_at_eof', '1'] : []),
    ...REMOTE_PROTOCOLS, '-i', url, '-map', '0:v?', '-map', '0:a?', '-c', 'copy', '-t', String(durationSec), '-f', 'mpegts', file];
  log.info(`${parts.length > 1 ? `Resuming recording "${r.title}" (part ${parts.length})` : `Recording "${r.title}"`} for ${durationSec}s → ${file}`);
  const p = spawn(config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let err = '';
  p.stderr?.on('data', (d) => (err = (err + d).slice(-2000)));
  active.set(r.id, p);
  trackUpstream(ch.source_id, 1);
  db.run("UPDATE recordings SET status = 'recording', path = ?, parts = ?, via_channel_id = ? WHERE id = ?", file, JSON.stringify(parts), ch.id, r.id);
  emit(r.id);
  let ended = false;
  const end = (code: number | null, error: string) => {
    if (ended) return;
    ended = true;
    active.delete(r.id);
    trackUpstream(ch.source_id, -1);
    // The stream dropped mid-way (this part recorded something) while the programme is still on, and nobody cancelled
    // it: stay "recording" so tick() resumes it as a new part, waiting a little longer after each try. A recording
    // that can't start at all (no ffmpeg, nothing received) fails as before.
    const still = db.get<{ status: string }>('SELECT status FROM recordings WHERE id = ?', r.id)?.status === 'recording';
    const recorded = code !== null && sizeOf(file) > MIN_PART_BYTES;
    if (still && recorded && !shuttingDown && Date.now() < Date.parse(r.end) - 15000 && (resumeTries.get(r.id) ?? 0) < 20) {
      const tries = (resumeTries.get(r.id) ?? 0) + 1;
      resumeTries.set(r.id, tries);
      resumeNotBefore.set(r.id, Date.now() + Math.min(5 * 60000, 15000 * tries));
      log.warn(`Recording "${r.title}" stopped early (${redactUrl((error || `ffmpeg exited with ${code}`).trim().split('\n').pop() ?? '').slice(0, 200)}); trying again`);
      return;
    }
    resumeTries.delete(r.id);
    resumeNotBefore.delete(r.id);
    void finishRecording(r.id, code, error).catch((e) => log.error(`Saving recording "${r.title}" failed`, e));
  };
  p.on('exit', (code) => end(code, err));
  // ffmpeg could not be started (missing, not executable): finish now, as a failed recording when nothing was written.
  p.on('error', (e) => end(null, `${err}\nCould not run ffmpeg: ${e.message}`));
  // Not on the copy the conflict flags counted it on (a busy tuner, or a resumed part that moved): check them again.
  // After the handlers above, and caught: a failure here mustn't leave this ffmpeg without them.
  if (moved) {
    try {
      cache.plan = recomputeConflicts();
    } catch (e) {
      cache.plan = undefined;
      log.warn(`Checking recording conflicts again failed: ${(e as Error).message}`);
    }
  }
}

/**
 * startRecording for the scheduler: a recording that can't start (its folder can't be made) fails on its own instead
 * of stopping every recording after it in the same tick. A resumed one is tried again later, like a dropped stream.
 */
function tryStartRecording(r: Row, cache: PlanCache) {
  try {
    startRecording(r, cache);
  } catch (e) {
    if (active.has(r.id)) return;
    const msg = (e as Error).message;
    log.error(`Recording "${r.title}" could not start: ${msg}`);
    if (r.status === 'recording') {
      resumeNotBefore.set(r.id, Date.now() + 60000);
      return;
    }
    db.run("UPDATE recordings SET status = 'failed', error = ? WHERE id = ?", `Could not start: ${msg}`.slice(0, 300), r.id);
    logActivity('dvr.failed', `Recording failed: ${r.title}`, { severity: 'error' });
    bus.emit('recording.failed', toRecording(db.get('SELECT * FROM recordings WHERE id = ?', r.id)!));
    emit(r.id);
  }
}

/**
 * A recording's ffmpeg ended (or it ended while the server was down): join its parts into one file, import it, and
 * record any gap. Exported for tests.
 */
export async function finishRecording(id: string, code: number | null, err: string) {
  if (finishing.has(id)) return;
  finishing.add(id);
  try {
    await saveRecording(id, code, err);
  } finally {
    finishing.delete(id);
  }
}

/**
 * ffmpeg's last error lines, as stored in recordings.error: other DVR users, the WebSocket event and the webhooks see
 * them, and they name the provider URL (Xtream puts the username and password in its path). URLs are cut to scheme +
 * host before the tail is taken, so a cut can't leave a path without its "http://".
 */
const errorTail = (err: string) => redactUrl(err.trim()).slice(-300);

async function saveRecording(id: string, code: number | null, err: string) {
  const r = db.get('SELECT * FROM recordings WHERE id = ?', id);
  if (!r) return;
  const parts = partsOf(r);
  for (const p of parts) p.endedAt ??= mtimeIso(p.path);
  const kept = parts.filter((p) => sizeOf(p.path) > MIN_PART_BYTES);
  for (const p of parts) if (!kept.includes(p)) fs.rmSync(p.path, { force: true });
  if (!kept.length) {
    db.run("UPDATE recordings SET status = 'failed', error = ?, parts = NULL WHERE id = ?", errorTail(err) || (code === null ? 'Nothing was recorded' : `ffmpeg exited with ${code}`), id);
    logActivity('dvr.failed', `Recording failed: ${r.title}`, { severity: 'error' });
    bus.emit('recording.failed', toRecording(db.get('SELECT * FROM recordings WHERE id = ?', id)!));
    emit(id);
    return;
  }
  let file = kept[0].path;
  const leftovers = parseJson<string[]>(r.leftover_parts, []);
  const gap = gapBetween(parts);
  if (kept.length > 1) {
    const infos = await probeParts(kept.map((p) => p.path));
    const joined = await joinParts(kept.map((p) => p.path), infos);
    // Stopped by a shutdown: every part is still on disk and listed, so the next start saves it.
    if (shuttingDown) return;
    if (joined.ok) {
      for (const p of kept.slice(1)) fs.rmSync(p.path, { force: true });
      log.info(`Joined ${kept.length} parts of "${r.title}" (interrupted for ${gap ?? 0}s)`);
    } else {
      // Never lose recorded content: the longest readable part (else the biggest) becomes the recording, the others
      // stay on disk, listed with it (and deleted together with it).
      const len = (i: number) => Number(infos[i]?.format?.duration) || 0;
      let best = 0;
      for (let i = 1; i < kept.length; i++) if (len(i) > len(best) || (len(i) === len(best) && sizeOf(kept[i].path) > sizeOf(kept[best].path))) best = i;
      const main = kept[best];
      file = main.path;
      for (const p of kept) if (p !== main && !leftovers.includes(p.path)) leftovers.push(p.path);
      log.warn(`Could not join the ${kept.length} parts of "${r.title}" (${joined.error}); keeping the extra part(s) next to it: ${leftovers.join(', ')}`);
      logActivity('dvr.join', `Recording ${r.title} was interrupted and its parts could not be joined; the extra part(s) were kept`, { severity: 'warning' });
    }
  }
  const status = r.status === 'cancelled' ? 'cancelled' : 'completed';
  db.run('UPDATE recordings SET status = ?, path = ?, size_bytes = ?, error = ?, parts = NULL, gap_seconds = ?, leftover_parts = ? WHERE id = ?',
    status, file, sizeOf(file), code === 0 || code === null ? null : errorTail(err) || null, gap, leftovers.length ? JSON.stringify(leftovers) : null, id);
  const libId = ensureRecordingsLibrary(getSettings().dvr.recordingsPath);
  if (await runComskip(file)) log.info(`Commercial markers found for "${r.title}"`);
  await scanLibrary(libId);
  const item = db.get('SELECT i.id FROM items i JOIN media m ON m.item_id = i.id WHERE m.path = ?', file);
  if (item) db.run('UPDATE items SET overview = COALESCE(overview, ?), title = ? WHERE id = ?', r.description, r.title, item.id), db.run('UPDATE recordings SET item_id = ? WHERE id = ?', item.id, id);
  logActivity('dvr.complete', `Recording finished: ${r.title}${gap ? ` (interrupted for about ${Math.max(1, Math.round(gap / 60))} min)` : ''}`);
  bus.emit('recording.completed', toRecording(db.get('SELECT * FROM recordings WHERE id = ?', id)!));
  enforceKeepLatest(r.rule_id);
  emit(id);
}

const MUXERS: Record<string, string> = { '.ts': 'mpegts', '.m2ts': 'mpegts', '.mkv': 'matroska', '.mp4': 'mp4', '.m4v': 'mp4', '.mov': 'mov' };

function runJoinFfmpeg(args: string[]): Promise<{ ok: boolean; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(config.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    joining.add(p);
    let err = '';
    p.stderr?.on('data', (d) => (err = (err + d).slice(-2000)));
    p.on('error', (e) => (joining.delete(p), resolve({ ok: false, err: e.message })));
    p.on('exit', (code) => (joining.delete(p), resolve({ ok: code === 0, err: err.trim() || `ffmpeg exited with ${code}` })));
  });
}

/**
 * Concatenate parts (same container and streams, as written by startRecording) into the first part's path with the
 * concat demuxer and stream copy. The result is checked (readable, about as long as the parts together) before it
 * replaces the first part; the caller deletes the other parts only on success.
 */
async function probeParts(paths: string[]): Promise<(any | null)[]> {
  const out: (any | null)[] = [];
  for (const p of paths) out.push(await ffprobeJson(p, [], 120000).catch(() => null));
  return out;
}

async function joinParts(paths: string[], infos: (any | null)[]): Promise<{ ok: true } | { ok: false; error: string }> {
  const unreadable = infos.findIndex((i) => !i);
  if (unreadable >= 0) return { ok: false, error: `${path.basename(paths[unreadable])} cannot be read` };
  // The concat demuxer needs identical streams in every part.
  const sig = (i: any) => (i.streams ?? []).filter((s: any) => s.codec_type === 'video' || s.codec_type === 'audio').map((s: any) => `${s.codec_type}:${s.codec_name}`).join(',');
  const durations = infos.map((i) => Number(i.format?.duration));
  const bad = durations.findIndex((d) => !(d > 0));
  if (bad >= 0) return { ok: false, error: `${path.basename(paths[bad])} has no readable duration` };
  const odd = infos.findIndex((i) => !sig(i) || sig(i) !== sig(infos[0]));
  if (odd >= 0) return { ok: false, error: `${path.basename(paths[odd])} has different audio/video streams` };
  const target = paths[0];
  const ext = path.extname(target).toLowerCase();
  // Dot-files: the library scanner ignores them, so a half-written join never shows up as a video.
  const tmp = path.join(path.dirname(target), `.${path.basename(target, ext)}.joining${ext}`);
  const list = path.join(path.dirname(target), `.${path.basename(target, ext)}.parts.txt`);
  try {
    fs.writeFileSync(list, paths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
    const res = await runJoinFfmpeg(['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-map', '0', '-c', 'copy',
      ...(MUXERS[ext] ? ['-f', MUXERS[ext]] : []), tmp]);
    if (!res.ok) return { ok: false, error: res.err.slice(-300) };
    const want = durations.reduce((a, b) => a + b, 0);
    let got = 0;
    try {
      got = Number((await ffprobeJson(tmp, [], 120000)).format?.duration);
    } catch {
      /* checked below */
    }
    if (!(got >= want * 0.9 - 2)) return { ok: false, error: `the joined file is ${Math.round(got || 0)}s long, expected about ${Math.round(want)}s` };
    fs.renameSync(tmp, target);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    fs.rmSync(list, { force: true });
    fs.rmSync(tmp, { force: true });
  }
}

/** Every file a recording owns: the recording, unjoined parts and leftover parts (and library items made from them). */
function deleteRecordingFiles(r: Row) {
  // A file (and library item) another recording also lists stays: older versions could record a programme again
  // over the file of a cancelled recording of it.
  const others = filesOfOtherRecordings(r.id);
  for (const f of new Set(filesOf(r))) {
    if (others.has(f)) continue;
    fs.rmSync(f, { force: true });
    fs.rmSync(edlPathFor(f), { force: true });
    // A leftover part may have been imported into the library as a video of its own.
    db.run('DELETE FROM items WHERE id IN (SELECT item_id FROM media WHERE path = ?)', f);
  }
  if (r.item_id && !db.get('SELECT 1 FROM recordings WHERE id != ? AND item_id = ?', r.id, r.item_id)) db.run('DELETE FROM items WHERE id = ?', r.item_id);
}

/**
 * Before parts were tracked, a recording resumed after a restart was written to a new file named "<title> (resumed)
 * (<start>).ts" and the file recorded before the restart was forgotten. Those files can be attributed exactly (same
 * folder rule, same start stamp, next to the recording), so they are listed as the recording's leftover parts — kept,
 * shown with it and deleted with it. Nothing else is touched. Exported for tests.
 */
export function attachLegacyOrphanParts() {
  const rows = db.all("SELECT * FROM recordings WHERE path LIKE '%(resumed)%' AND status != 'recording'");
  for (const r of rows) {
    const resumed = (path.basename(r.path).match(/ \(resumed\)/g) ?? []).length;
    const root = path.dirname(path.dirname(r.path));
    const leftovers = parseJson<string[]>(r.leftover_parts, []);
    const found: string[] = [];
    for (let k = 0; k < resumed; k++) {
      const t = r.title + ' (resumed)'.repeat(k);
      const f = path.join(root, safe(t.split(' - ')[0]), `${safe(t)} (${stampOf(r.start)}).ts`);
      if (f !== r.path && !leftovers.includes(f) && fs.existsSync(f)) found.push(f);
    }
    if (!found.length) continue;
    db.run('UPDATE recordings SET leftover_parts = ? WHERE id = ?', JSON.stringify([...leftovers, ...found]), r.id);
    log.info(`Recording "${r.title}": found ${found.length} part(s) recorded before a restart; listed with the recording: ${found.join(', ')}`);
  }
}

function enforceKeepLatest(ruleId: string | null) {
  if (!ruleId) return;
  const rule = db.get('SELECT * FROM recording_rules WHERE id = ?', ruleId);
  if (!rule?.keep_latest) return;
  const done = db.all("SELECT * FROM recordings WHERE rule_id = ? AND status = 'completed' ORDER BY start DESC", ruleId);
  for (const old of done.slice(rule.keep_latest)) {
    deleteRecordingFiles(old);
    db.run('DELETE FROM recordings WHERE id = ?', old.id);
  }
}

/**
 * Server shutdown: end running recordings (ffmpeg would otherwise keep recording as an orphan, holding a provider
 * connection, while the next start "resumes" the same recording). Their rows stay 'recording', so the next tick resumes
 * them when the programme is still on and marks them completed otherwise.
 */
export function stopActiveRecordings() {
  shuttingDown = true;
  // A join in progress is stopped too; its parts are all still on disk, so the next start saves the recording.
  for (const p of joining) {
    try {
      p.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
  for (const p of active.values()) {
    try {
      p.removeAllListeners('exit');
      p.kill('SIGINT');
    } catch {
      /* already gone */
    }
  }
  active.clear();
}

/** Called every 15s by the scheduler. */
export async function tick() {
  const now = new Date().toISOString();
  // Highest priority first, as planned. The conflict flags are checked again before any starts: they may be out of date
  // (a source disabled or removed, the Live TV source mode or a tuner count changed since they were set).
  const due = db.all("SELECT * FROM recordings WHERE status = 'scheduled' AND start <= ? AND end > ? ORDER BY priority DESC, created_at", now, now);
  const cache: PlanCache = {};
  if (due.length) cache.plan = recomputeConflicts();
  for (const r of due) {
    if (active.has(r.id)) continue;
    // Whoever scheduled it must still be allowed to record this channel (permission revoked, account disabled,
    // profile turned into a Kids profile, channel or category hidden since).
    const recorder = currentRecorder(r.created_by);
    let channelOk = false;
    if (recorder) {
      try {
        accessibleChannelRow(recorder, r.channel_id);
        channelOk = true;
      } catch {
        /* not watchable by them any more */
      }
    }
    if (!channelOk) {
      db.run("UPDATE recordings SET status = 'cancelled', error = 'Not recorded: the account that scheduled it may no longer record this channel' WHERE id = ?", r.id);
      cache.plan = recomputeConflicts();
      emit(r.id);
      continue;
    }
    const fresh = db.get('SELECT conflict FROM recordings WHERE id = ?', r.id);
    if (fresh?.conflict) {
      db.run("UPDATE recordings SET status = 'failed', error = 'Not recorded: all tuners/provider connections were busy with higher-priority recordings' WHERE id = ?", r.id);
      emit(r.id);
      continue;
    }
    tryStartRecording(r, cache);
  }
  db.run("UPDATE recordings SET status = 'failed', error = 'Missed (server was offline)' WHERE status = 'scheduled' AND end <= ?", now);
  // Recordings marked 'recording' but no process (server restart): resume them as a new part while the programme is
  // still on, otherwise save what was recorded (joining the parts).
  for (const r of db.all("SELECT * FROM recordings WHERE status = 'recording'")) {
    if (active.has(r.id) || finishing.has(r.id) || shuttingDown) continue;
    if (r.end > now && Date.now() < (resumeNotBefore.get(r.id) ?? 0)) continue;
    if (r.end > now) tryStartRecording(r, cache);
    else void finishRecording(r.id, null, '').catch((e) => log.error(`Saving recording "${r.title}" failed`, e));
  }
  if (!legacyChecked) {
    legacyChecked = true;
    try {
      attachLegacyOrphanParts();
    } catch (e) {
      log.warn(`Checking for parts of earlier resumed recordings failed: ${(e as Error).message}`);
    }
  }
}

/* -------------------------------- rules ----------------------------- */

function ruleExtras(req: Partial<CreateRecordingRuleRequest>): Row {
  const out: Row = {};
  if (req.priority !== undefined) out.priority = Math.max(0, Math.min(99, Math.round(Number(req.priority) || 0)));
  if (req.daysOfWeek !== undefined) {
    const days = req.daysOfWeek === null ? null : [...new Set(req.daysOfWeek.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    out.days = days && days.length && days.length < 7 ? JSON.stringify(days) : null;
  }
  for (const [k, col] of [['timeFrom', 'time_from'], ['timeTo', 'time_to']] as const) {
    if (req[k] === undefined) continue;
    const v = req[k];
    if (v !== null && !HHMM.test(String(v))) throw badRequest('Times must be HH:MM (24-hour)');
    out[col] = v;
  }
  if (req.skipRepeats !== undefined) out.skip_repeats = !!req.skipRepeats;
  return out;
}

const clampPad = (v: unknown, d: number) => Math.max(0, Math.min(120, Number.isFinite(Number(v)) ? Number(v) : d));

/** Each user sees their own rules; admins see everyone's. */
export function listRules(user: User): RecordingRule[] {
  assertDvr(user);
  const rows = user.isAdmin ? db.all('SELECT * FROM recording_rules ORDER BY title_match') : db.all('SELECT * FROM recording_rules WHERE created_by = ? ORDER BY title_match', user.id);
  return rows.map(toRule);
}

/** A rule's title match: a string of 2–200 characters once trimmed (an empty one would match every programme). */
function titleMatchOf(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length < 2) throw badRequest('Title match is required (at least 2 characters)');
  return t.slice(0, 200);
}

/** `LIKE` pattern matching `text` anywhere, with `%`, `_` and `\` taken literally (use with ESCAPE '\'). */
const containsPattern = (text: string) => `%${text.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export function createRule(user: User, req: CreateRecordingRuleRequest): RecordingRule {
  assertDvr(user);
  const titleMatch = titleMatchOf(req.titleMatch);
  // A rule records as its owner: only channels they may watch (and only with Live TV allowed, any channel or not).
  if (req.channelId) accessibleChannelRow(user, req.channelId);
  else assertLive(user);
  const id = newId();
  const s = getSettings().dvr;
  db.insert('recording_rules', {
    id, title_match: titleMatch, channel_id: req.channelId ?? null, new_only: !!req.newOnly, keep_latest: req.keepLatest ? Math.max(1, Math.min(1000, req.keepLatest)) : null,
    padding_before: clampPad(req.paddingBeforeMin, s.paddingBeforeMin), padding_after: clampPad(req.paddingAfterMin, s.paddingAfterMin), enabled: req.enabled ?? true, created_by: user.id,
    ...ruleExtras(req),
  });
  applyRules();
  return toRule(db.get('SELECT * FROM recording_rules WHERE id = ?', id)!);
}

export function updateRule(user: User, id: string, req: Partial<CreateRecordingRuleRequest>): RecordingRule {
  assertDvr(user);
  const r = db.get('SELECT * FROM recording_rules WHERE id = ?', id);
  if (!r) throw notFound('Rule not found');
  if (r.created_by !== user.id && !user.isAdmin) throw forbidden('You can only change your own recording rules');
  const p: Row = {};
  if (req.titleMatch !== undefined) p.title_match = titleMatchOf(req.titleMatch);
  // Same checks as createRule: a rule may only target a channel the user can watch, and needs Live TV.
  assertLive(user);
  if (req.channelId !== undefined) {
    if (req.channelId && req.channelId !== r.channel_id) accessibleChannelRow(user, req.channelId);
    p.channel_id = req.channelId || null;
  }
  if (req.newOnly !== undefined) p.new_only = req.newOnly;
  if (req.keepLatest !== undefined) p.keep_latest = req.keepLatest ? Math.max(1, Math.min(1000, req.keepLatest)) : null;
  if (req.paddingBeforeMin !== undefined) p.padding_before = clampPad(req.paddingBeforeMin, 1);
  if (req.paddingAfterMin !== undefined) p.padding_after = clampPad(req.paddingAfterMin, 5);
  if (req.enabled !== undefined) p.enabled = req.enabled;
  Object.assign(p, ruleExtras(req));
  db.update('recording_rules', id, p);
  applyRules();
  return toRule(db.get('SELECT * FROM recording_rules WHERE id = ?', id)!);
}

export function deleteRule(user: User, id: string) {
  assertDvr(user);
  const r = db.get('SELECT created_by FROM recording_rules WHERE id = ?', id);
  if (!r) throw notFound('Rule not found');
  if (r.created_by !== user.id && !user.isAdmin) throw forbidden('You can only delete your own recording rules');
  db.run('DELETE FROM recording_rules WHERE id = ?', id);
  db.run("UPDATE recordings SET status = 'cancelled' WHERE rule_id = ? AND status = 'scheduled'", id);
  recomputeConflicts();
}

/** Schedule upcoming programmes that match series rules. */
export function applyRules() {
  const rules = db.all('SELECT * FROM recording_rules WHERE enabled = 1');
  const now = nowIso();
  const horizon = new Date(Date.now() + 7 * 86400000).toISOString();
  const owners = new Map<string, User | null>();
  let added = false;
  for (const rule of rules) {
    // The owner's permissions as they are now: a rule of an owner who may no longer record (disabled, DVR or Live TV
    // revoked, Kids profile, deleted) schedules nothing, and only channels the owner may watch are recorded.
    if (!owners.has(rule.created_by)) owners.set(rule.created_by, currentRecorder(rule.created_by));
    const owner = owners.get(rule.created_by) ?? null;
    let chans: Row[] = [];
    if (owner) {
      try {
        chans = ruleChannelRows(owner, rule.channel_id ?? null);
      } catch {
        chans = [];
      }
    }
    // Upcoming airings this rule scheduled on channels it may no longer record are dropped (not marked cancelled,
    // so they come back if the permission is given back before they air).
    const allowedIds = new Set(chans.map((c) => c.id));
    for (const old of db.all("SELECT * FROM recordings WHERE rule_id = ? AND status = 'scheduled'", rule.id)) {
      if (allowedIds.has(old.channel_id)) continue;
      emit(old.id, { status: 'cancelled' });
      db.run('DELETE FROM recordings WHERE id = ?', old.id);
    }
    if (!owner) continue;
    const epgToChannel = new Map<string, Row>();
    for (const c of chans) {
      const e = effEpg(c);
      if (e && !epgToChannel.has(e)) epgToChannel.set(e, c);
    }
    if (!epgToChannel.size) continue;
    // Only this rule's channels: a LIMIT over every channel could fill up with other channels' airings first.
    // (A rule for any channel keeps the plain query: its channel list is every visible channel.)
    const keys = [...epgToChannel.keys()];
    const chanSql = rule.channel_id && keys.length <= 500 ? `AND epg_channel_id IN (${keys.map(() => '?').join(',')})` : '';
    const progs = db.all(`SELECT * FROM programs WHERE title LIKE ? ESCAPE '\\' AND start > ? AND start < ? ${rule.new_only ? 'AND is_new = 1' : ''} ${chanSql} ORDER BY start LIMIT 200`,
      containsPattern(rule.title_match), now, horizon, ...(chanSql ? keys : []));
    const seenSlots = new Set<string>();
    for (const p of progs) {
      const ch = epgToChannel.get(p.epg_channel_id);
      if (!ch) continue;
      // Avoid duplicate recordings of the same airing on multiple channels/sources.
      const slot = `${p.title}|${p.start}`;
      if (seenSlots.has(slot)) continue;
      seenSlots.add(slot);
      const recStart = new Date(Date.parse(p.start) - rule.padding_before * 60000).toISOString();
      if (db.get("SELECT 1 FROM recordings WHERE (program_id = ? OR (title LIKE ? AND start = ?)) AND status != 'cancelled'", p.id, p.title + '%', recStart)) continue;
      // An airing of this rule the user cancelled stays cancelled (not rescheduled on the next guide refresh or rule edit).
      if (db.get("SELECT 1 FROM recordings WHERE rule_id = ? AND status = 'cancelled' AND (program_id = ? OR (channel_id = ? AND title LIKE ? AND start = ?))", rule.id, p.id, ch.id, p.title + '%', recStart)) continue;
      const days = parseJson<number[] | null>(rule.days, null);
      if (days && !days.includes(new Date(p.start).getDay())) continue;
      if (!inWindow(p.start, rule.time_from, rule.time_to)) continue;
      if (rule.skip_repeats !== 0) {
        if (p.episode_num && db.get("SELECT 1 FROM recordings r JOIN programs pp ON pp.id = r.program_id WHERE r.rule_id = ? AND pp.episode_num = ? AND pp.title = ? AND r.status IN ('completed','scheduled','recording','cancelled')", rule.id, p.episode_num, p.title)) continue;
        if (!p.episode_num && p.subtitle && db.get("SELECT 1 FROM recordings WHERE rule_id = ? AND title = ? AND status IN ('completed','scheduled','recording','cancelled')", rule.id, `${p.title} - ${p.subtitle}`)) continue;
      }
      try {
        addRecording(owner, { channelId: ch.id, programId: p.id, paddingBeforeMin: rule.padding_before, paddingAfterMin: rule.padding_after }, rule.id, rule.priority ?? 50, true);
        added = true;
      } catch (e) {
        log.debug(`Rule ${rule.title_match}: ${(e as Error).message}`);
      }
    }
  }
  // Once for every airing added above (not a whole plan per airing), and every time, not only when airings were added
  // or dropped: this runs after each source refresh, which can change a tuner count or which sources carry a channel.
  recomputeConflicts();
  // An airing whose padding has already begun starts now, not at the next scheduler tick.
  if (added) void tick();
}

bus.on('epg.refreshed', () => applyRules());

homeHooks.recordingsRow = (user, cfg): HomeRow | null => {
  if (!getBranding().features.dvr) return null;
  const rows = db.all("SELECT item_id FROM recordings WHERE status = 'completed' AND item_id IS NOT NULL ORDER BY start DESC LIMIT ?", cfg.limit ?? 20);
  // One query for the whole row (hidden or deleted items are skipped, as before).
  const items = itemsByIds(user, rows.map((r) => r.item_id));
  return items.length ? { id: cfg.id, type: 'recordings', title: cfg.title ?? 'Recordings', items } : null;
};
