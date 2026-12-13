// Playlist transfer: the import job. A user ticks playlists in one of their import sessions (signed in, a pasted link or
// an uploaded file); each playlist is read, its songs matched to the tracks the user may access, and the matches saved
// as a normal MediaMax playlist, or appended to the one an earlier import of the same source playlist made.
import crypto from 'node:crypto';
import type { PlaylistImportInfo, PlaylistImportJob, PlaylistImportPlaylistResult, PlaylistImportSource, PlaylistImportTrackResult, SourcePlaylistData, SourceTrack, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { badRequest, conflict, HttpError } from '../../util/errors.js';
import { logger } from '../../util/log.js';
import { nowIso } from '../../util/misc.js';
import { logActivity } from '../activity.js';
import { events } from '../events.js';
import { inBackground } from '../metadata/http.js';
import { addToContainer, createContainer } from '../items.js';
import { LibraryIndex, matchTrack } from './match.js';
import { userT } from '../translate.js';
import { assertAllowed, claimSession, endSession, readSourcePlaylist, sourcePlaylistName, sourcesAvailable } from './signin.js';
import { clipTrack } from './normalise.js';
import { pacer } from './pace.js';
import { addedKeys, clearLastJob, findImport, type ImportRows, lastJob, lastRows, markAdded, recordImport, saveLastJob, saveLastRows } from './store.js';

/**
 * - One running job per user (409), 3 server-wide (429); at most 50 playlists per job and 10,000 songs per playlist.
 * - The library is indexed once per job (LibraryIndex.buildAsync) and songs are matched with a turn of the event loop
 *   every SLICE_MS (10 ms) of work (pace.ts), so a large or hostile import never holds the server up.
 * - Re-import: only source songs not added by an earlier import are appended (songs the user removed don't come back;
 *   the name and order are theirs). A deleted playlist is made again. A playlist's additions and the record of them
 *   are written in one transaction: nothing is half-saved.
 * - One playlist that can't be read or saved is reported in its result and the job goes on; the job fails only when
 *   none could be imported. The session (and the sign-in token in it) is ended when the job ends, either way.
 * - While running, the job's `results` stay empty (progress only); they come with the finished job, which is kept
 *   until the user dismisses it. A result carries the first 100 "check" and "missing" songs and their totals; the full
 *   lists (at most 50,000 rows a job) are kept apart and read only by the CSV download, so neither the job nor its
 *   events grow with the size of the import.
 */

const log = logger('playlist-import');
const MAX_PLAYLISTS = 50;
const MAX_TRACKS = 10_000;
const MAX_RUNNING = 3;
const EMIT_EVERY_MS = 250;
/** "check" / "missing" songs carried per playlist result (the rest are counted, and listed in the CSV). */
export const PREVIEW = 100;
/** Rows kept for the CSV per job. */
export const MAX_ROWS = 50_000;

/** How the description names the source: "Imported from Spotify on 2026-12-09", "Imported from a file on …". */
const SOURCE_NAME: Record<PlaylistImportSource, string> = { spotify: 'Spotify', tidal: 'Tidal', youtube: 'YouTube', deezer: 'Deezer', plex: 'Plex', file: 'a file' };
/** The service a liked list comes from (a file's liked list is Spotify's YourLibrary.json). */
const LIKED_SERVICE: Record<PlaylistImportSource, string> = { spotify: 'Spotify', tidal: 'Tidal', youtube: 'YouTube', deezer: 'Deezer', plex: 'Plex', file: 'Spotify' };
const LIKED_ID = 'liked';

/**
 * The playlist a source's liked list becomes: "Liked Songs (Spotify)", in the user's interface language, so it isn't
 * taken for MediaMax's own Liked Songs. (Re-imports find it by source + `liked`, whatever it is called.)
 */
const likedPlaylistName = (user: User, source: PlaylistImportSource): string =>
  userT(user)('music.playlistImport.likedName', { service: LIKED_SERVICE[source] });

const running = new Map<string, PlaylistImportJob>();
let gate: Promise<void> | null = null;

/** Tests: hold every job before it starts until `p` settles (null: don't). */
export function _setJobGate(p: Promise<void> | null) {
  gate = p;
}

/** Tests. */
export function _resetPlaylistImport() {
  running.clear();
  gate = null;
}

const snapshot = (job: PlaylistImportJob): PlaylistImportJob => (job.state === 'running' ? { ...job, results: [] } : job);

/** The user's running job, else the last finished one (until dismissed), else null. */
function currentJob(user: User): PlaylistImportJob | null {
  const j = running.get(user.id);
  return j ? snapshot(j) : lastJob(user.id);
}

export function playlistImportInfo(user: User): PlaylistImportInfo {
  let enabled = true;
  try {
    assertAllowed(user);
  } catch {
    enabled = false;
  }
  return { enabled, sources: sourcesAvailable(), job: enabled ? currentJob(user) : null };
}

/** Dismiss the last result (not while a job runs). */
export function dismissJob(user: User): void {
  if (running.has(user.id)) throw conflict('Your playlist import is still running');
  clearLastJob(user.id);
}

function checkIds(sessionId: unknown, playlistIds: unknown): string[] {
  if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 200) throw badRequest('sessionId must be the id of an import');
  if (!Array.isArray(playlistIds) || !playlistIds.length) throw badRequest('Choose at least one playlist');
  if (playlistIds.length > MAX_PLAYLISTS) throw badRequest(`Choose at most ${MAX_PLAYLISTS} playlists at a time`);
  if (playlistIds.some((id) => typeof id !== 'string' || !id || id.length > 300)) throw badRequest('playlistIds must be playlist ids');
  return [...new Set(playlistIds as string[])];
}

/** Start importing the ticked playlists of one of the user's sessions; returns the running job at once. */
export function startPlaylistImport(user: User, sessionId: string, playlistIds: string[]): PlaylistImportJob {
  assertAllowed(user);
  const ids = checkIds(sessionId, playlistIds);
  if (running.has(user.id)) throw conflict('Your playlist import is still running');
  if (running.size >= MAX_RUNNING) throw new HttpError(429, 'Other playlist imports are running: try again in a few minutes', 'busy');
  const source = claimSession(user, sessionId);
  const job: PlaylistImportJob = {
    id: crypto.randomBytes(6).toString('hex'), source, state: 'running', phase: 'reading', progress: 0, startedAt: nowIso(), finishedAt: null, results: [], error: null,
  };
  running.set(user.id, job);
  const rows: ImportRows = { rows: [], dropped: 0 };
  let lastEmit = 0;
  const emit = (force = false) => {
    const t = Date.now();
    if (!force && t - lastEmit < EMIT_EVERY_MS) return;
    lastEmit = t;
    events.toUser(user.id, { type: 'playlistImport.updated', job: snapshot(job) });
  };
  emit(true);
  // A background job, not the request that started it: its lookups may wait for a held service (after a 429/503) as
  // long as a scan's, instead of failing after a few seconds and skipping songs.
  void inBackground(() => runJob(user, sessionId, ids, job, rows, emit))
    .catch((e) => {
      job.state = 'failed';
      job.error = messageOf(e);
      log.warn(`playlist import for ${user.username} failed: ${(e as Error)?.message}`);
    })
    .finally(() => {
      job.progress = 1;
      job.finishedAt = nowIso();
      endSession(user, sessionId);
      try {
        // Not for an account deleted while its import ran (its report would outlive it).
        if (db.get('SELECT 1 FROM users WHERE id = ?', user.id)) {
          saveLastRows(user.id, rows);
          saveLastJob(user.id, job);
        }
      } catch (e) {
        log.warn(`couldn't keep the playlist import result for ${user.username}: ${(e as Error).message}`);
      }
      if (running.get(user.id) === job) running.delete(user.id);
      emit(true);
    });
  return snapshot(job);
}

/** A reason fit to show the user: our own errors say what went wrong; anything else is a generic line (and logged). */
function messageOf(e: unknown): string {
  if (e instanceof HttpError) return e.message;
  log.warn(`playlist import: ${(e as Error)?.stack ?? e}`);
  return 'Something went wrong on the server';
}

async function runJob(user: User, sessionId: string, ids: string[], job: PlaylistImportJob, rows: ImportRows, emit: (force?: boolean) => void) {
  // The listing's names, kept now: a sign-in session ends at 30 minutes, and a playlist it then can't read is still
  // reported under its name.
  const listedNames = new Map(ids.map((id) => [id, sourcePlaylistName(user, sessionId, id)]));
  if (gate) await gate;
  const results = job.results; // filled as playlists finish (kept if the job fails part way)
  const n = ids.length;
  let index: LibraryIndex | null = null;
  const at = (i: number, part: number) => {
    job.progress = Math.min(1, Math.max(job.progress, (i + part) / n));
  };
  for (let i = 0; i < n; i++) {
    const id = ids[i];
    job.phase = 'reading';
    at(i, 0);
    emit(true);
    // A read that reports progress (a Google Takeout file's video lookups) takes the first half of the playlist's share.
    let readShare = 0.1;
    let data: SourcePlaylistData;
    try {
      data = await readSourcePlaylist(user, sessionId, id, (part) => {
        readShare = 0.5;
        at(i, 0.5 * part);
        emit();
      });
    } catch (e) {
      results.push(failedResult(id, id === LIKED_ID ? likedPlaylistName(user, job.source) : listedNames.get(id) ?? id, e));
      continue;
    }
    if (data.id === LIKED_ID) data = { ...data, name: likedPlaylistName(user, job.source) };
    const truncated = !!data.truncated || (Array.isArray(data.tracks) && data.tracks.length > MAX_TRACKS);
    const tracks = uniqueTracks(data.tracks);
    job.phase = 'matching';
    at(i, readShare);
    emit(true);
    index ??= await LibraryIndex.buildAsync(user);
    const found: { key: string; itemId: string }[] = [];
    const check: PlaylistImportTrackResult[] = [];
    const missing: PlaylistImportTrackResult[] = [];
    const pace = pacer();
    for (let k = 0; k < tracks.length; k++) {
      // A turn of the event loop every SLICE_MS of matching (one hostile song can cost a few milliseconds).
      if (pace.due()) {
        at(i, readShare + (0.9 - readShare) * (k / tracks.length));
        emit();
        await pace.pause();
      }
      const t = tracks[k];
      const m = matchTrack(index, t);
      if (m.itemId) found.push({ key: t.key, itemId: m.itemId });
      if (m.status === 'check') check.push(trackResult(t, m.itemId, 'check', m.note));
      else if (m.status === 'missing') missing.push(trackResult(t, null, 'missing'));
    }
    job.phase = 'saving';
    at(i, 0.9);
    emit(true);
    const lists = listed(rows, data.name, check, missing);
    const cut = truncated ? { truncated: true, ...(data.lookupLimit ? { lookupLimit: data.lookupLimit } : {}) } : {};
    try {
      const saved = save(user, job.source, data, found);
      results.push({ sourceId: data.id, name: data.name, ...saved, matched: found.length, ...lists, ...cut });
    } catch (e) {
      results.push({ ...failedResult(data.id, data.name, e), matched: found.length, ...lists, ...cut });
    }
  }
  const ok = results.filter((r) => !r.error);
  if (!ok.length) {
    job.state = 'failed';
    job.error = results.find((r) => r.error)?.error ?? 'Nothing was imported';
    return;
  }
  job.state = 'done';
  const added = ok.reduce((s, r) => s + r.added, 0);
  logActivity('playlist.import', `${user.displayName} imported ${ok.length} playlist${ok.length === 1 ? '' : 's'} from ${SOURCE_NAME[job.source]} (${added} songs added)`, { userId: user.id, userName: user.displayName });
}

function failedResult(sourceId: string, name: string, e: unknown): PlaylistImportPlaylistResult {
  return { sourceId, name, playlistId: null, created: false, added: 0, matched: 0, check: [], checkTotal: 0, missing: [], missingTotal: 0, error: messageOf(e) };
}

/** A playlist's lists for its result (the first PREVIEW of each, with totals); every song goes to the CSV rows (capped). */
function listed(rows: ImportRows, name: string, check: PlaylistImportTrackResult[], missing: PlaylistImportTrackResult[]) {
  for (const t of [...check, ...missing]) {
    if (rows.rows.length >= MAX_ROWS) rows.dropped++;
    else rows.rows.push([name, t.status, t.artists.join(', '), t.title, t.album ?? '']);
  }
  return { check: check.slice(0, PREVIEW), checkTotal: check.length, missing: missing.slice(0, PREVIEW), missingTotal: missing.length };
}

/** At most 10,000 songs (the readers cap too), each source song once, every text cut to its limit (clipTrack). */
function uniqueTracks(tracks: SourceTrack[]): SourceTrack[] {
  const seen = new Set<string>();
  const out: SourceTrack[] = [];
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (out.length >= MAX_TRACKS) break;
    if (!t || typeof t.key !== 'string' || typeof t.title !== 'string' || seen.has(t.key)) continue;
    seen.add(t.key);
    out.push(clipTrack(t));
  }
  return out;
}

function trackResult(t: SourceTrack, itemId: string | null, status: 'check' | 'missing', note?: PlaylistImportTrackResult['note']): PlaylistImportTrackResult {
  const r: PlaylistImportTrackResult = { title: t.title, artists: t.artists ?? [], album: t.album ?? null, itemId, status };
  if (note) r.note = note;
  return r;
}

const members = (playlistId: string) => new Set(db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', playlistId).map((r) => r.item_id));

/**
 * Create or top up the MediaMax playlist for one source playlist, in one transaction. Only source songs not added
 * before go in, each library track once; the songs that made it in are remembered as added.
 */
function save(user: User, source: PlaylistImportSource, data: SourcePlaylistData, found: { key: string; itemId: string }[]): Pick<PlaylistImportPlaylistResult, 'playlistId' | 'created' | 'added'> {
  return db.tx(() => {
    const prev = findImport(user.id, source, data.id);
    if (prev) {
      const done = addedKeys(prev.id);
      const fresh = found.filter((f) => !done.has(f.key));
      if (!fresh.length) return { playlistId: prev.playlistId, created: false, added: 0 };
      const before = members(prev.playlistId);
      addToContainer(prev.playlistId, [...new Set(fresh.map((f) => f.itemId))], user);
      const after = members(prev.playlistId);
      markAdded(prev.id, fresh.filter((f) => after.has(f.itemId)).map((f) => f.key));
      recordImport(user.id, source, data.id, prev.playlistId);
      return { playlistId: prev.playlistId, created: false, added: after.size - before.size };
    }
    if (!found.length) return { playlistId: null, created: false, added: 0 };
    const name = (typeof data.name === 'string' && data.name.trim()) || 'Imported playlist';
    const playlistId = createContainer('playlist', name, user.id, [...new Set(found.map((f) => f.itemId))], `Imported from ${SOURCE_NAME[source]} on ${nowIso().slice(0, 10)}`, user);
    const importId = recordImport(user.id, source, data.id, playlistId);
    const inside = members(playlistId);
    markAdded(importId, found.filter((f) => inside.has(f.itemId)).map((f) => f.key));
    return { playlistId, created: true, added: inside.size };
  });
}

/* ---------------------------------- CSV ---------------------------------- */

/**
 * A CSV cell: quoted when needed. A cell a spreadsheet would run as a formula (first non-blank character = + - @, or
 * their full-width forms, or a leading tab / carriage return) is defused with an apostrophe.
 */
export function csvCell(v: string): string {
  let s = String(v ?? '');
  if (/^[\t\r]|^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * The finished job's "check" and "missing" songs, every playlist (`playlist,status,artist,title,album`), built a few
 * thousand rows per turn of the event loop. Rows over the cap are counted in a last note row.
 */
export async function jobCsv(user: User): Promise<string> {
  const job = running.has(user.id) ? null : lastJob(user.id);
  if (!job) throw new HttpError(404, 'No finished playlist import', 'not_found');
  const stored = lastRows(user.id);
  const rows = stored?.rows ?? job.results.flatMap((r) => [...r.check, ...r.missing].map((t) => [r.name, t.status, t.artists.join(', '), t.title, t.album ?? '']));
  const parts = ['\uFEFFplaylist,status,artist,title,album\r\n'];
  const pace = pacer();
  let chunk = '';
  for (const row of rows) {
    chunk += `${row.map(csvCell).join(',')}\r\n`;
    if (pace.due()) {
      parts.push(chunk);
      chunk = '';
      await pace.pause();
    }
  }
  parts.push(chunk);
  if (stored?.dropped) parts.push(`,note,,${stored.dropped} more songs were left out of this list,\r\n`);
  return parts.join('');
}
