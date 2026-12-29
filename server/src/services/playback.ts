import fs from 'node:fs';
import { clientLabel } from '../util/clientLabel.js';
import { notePlay } from './activity.js';
import path from 'node:path';
import type {
  ActiveSession, SessionDetails, AudioComforts, AudioStream, DeviceProfile, HlsRendition, Item, MediaSource, PlayMethod, PlaybackInfo, PlaybackPrepareRequest, PlaybackPrepareResult, PlaybackRequest,
  SubtitleStream, Marker, User,
  TranscodeVideoCodec,
} from '@mediamax/shared';
import { config } from '../config.js';
import { db, type Row } from '../db.js';
import { newId } from '../util/ids.js';
import { HttpError, badRequest, forbidden, notFound } from '../util/errors.js';
import { nowIso, parseJson } from '../util/misc.js';
import { logger } from '../util/log.js';
import { dirBytes, freeSpace } from '../util/freeSpace.js';
import { diskSilent, lookAt } from '../util/onDisk.js';
import { TranscodeJob, basicCardAside, chooseMachine, dirsBeingRemoved, encoderWorks, entriesLeft, filmEndNow, filmNotes, filmTiming, firstTarget, goesByRule, hasEncoder, isFilm, makersFor, staysAt, streamStopped, targetHeight, workKind, workText, type Chosen, type TranscodeOptions } from './transcoder.js';
import { onHelperChange } from './workers/helpers.js';
import { workerName } from './workers/registry.js';
import { deviceAside, onCardChange } from './cardsAside.js';
import { conversionsOn, filmsHere, hasRoom, placesAtStart, type Leaving, type ResolvedTarget } from './gpuSelect.js';
import { noteChoice, takesFilms, usesRule } from './placing.js';
import { againTiming } from './deviceSpeed.js';
import { FASTER_PRESET, beginning, cutToSize, isAsFast, speedMemory } from './keepUp.js';
import { conversionsHere, countEncoders, freesPlace, roomHere } from './conversionLimit.js';
import { conversionTest } from './pauseControl.js';
import { chooseVideoCodec } from './hwaccel.js';
import { getSettings } from './settings.js';
import { assertCanSee, getItem, mediaRowToSource, nextItem, originalLanguageOf, reportProgress } from './items.js';
import { pickAudio, pickSubtitle } from './playerPrefs.js';
import { MAX_COPIES, chooseFile, interchangeable, matchAudio, matchSubtitle, sizeClass, type Assessed, type CopyRow, type FileChoice, type NotUsed } from './fileChoice.js';
import { markersForPlayback } from './skipSegments.js';
import type { AuthContext } from './auth.js';
import { events, bus } from './events.js';
import { TEXT_SUB_CODECS, probe } from './probe.js';
import { rereadChanged } from './scanner.js';
import { isLocalAddress } from './dlna.js';
import { outputRange, rangeDecision, type RangeDecision } from './hdr.js';
import { doviCodecStyle, doviMuxCapability, doviMuxSupported, doviSignal, type DoviSignal } from './dovi.js';
import { refreshVideoRange } from './hdrBackfill.js';
import { extractSubtitle, prefetchSubtitle, subtitleTrackList, utf8Sidecar } from './subtitles.js';
/** Platforms of the phone / TV app, which loads subtitle tracks as .vtt (the web player loads them in their own format). */
const APP_PLATFORMS = new Set(['ios', 'android', 'androidtv', 'tvos']);
import { anyComfort, copiedChannels, decisionInfo, masterAudioFor, normalizeComforts, planAudio, refreshAudioStreams, type AudioPlan } from './audio.js';
import { copyNotUsed, mediaDetails, stallText, versionLabel, withJob, withStalls, withSubtitle, type ClientHints } from './sessionDetails.js';
import { bitrateCaps, buildLadder, createRenditionManager, pickStartRendition, streamingSettings, type RenditionManager } from './abr.js';
import { forgetThroughput, throughputOf } from './throughput.js';
import { FilmInHand, isSkip } from './filmInHand.js';
import { wakeRoom, type FilmFor } from './room.js';
import { partLimits } from './filmRuns.js';
import { PlanCache, WarmSlots, bandwidthBucket, canWarm, stableJson, type WarmJobHandle } from './warmup.js';
import { ffmpegInput, remoteInputArgs } from './untrustedMedia.js';
import { assertWatchingAllowed, outsideScheduleMessage, watchingAllowed } from './parental.js';
/** Input options for remote (IPTV) files (kept here for the routes that import it from playback). */
export { remoteInputArgs };

const log = logger('playback');

/* ------------------------------ sessions ---------------------------- */

export interface PlaySession {
  id: string;
  ctx: AuthContext;
  itemId: string | null;
  channelId: string | null;
  mediaId: string | null;
  method: PlayMethod;
  job: TranscodeJob | null;
  /** Adaptive transcode: lazily encoded renditions of a multi-variant master playlist (abr.ts). `job` is the active one. */
  abr?: RenditionManager | null;
  title: string;
  subtitle: string | null;
  posterUrl: string | null;
  durationMs: number | null;
  positionMs: number;
  state: 'playing' | 'paused' | 'buffering';
  startedAt: number;
  lastActivity: number;
  remoteAddr: string | null;
  historyId: number | null;
  /** Live sessions may hold an upstream provider connection. */
  onStop?: () => void;
  /**
   * A live channel's conversion, which others may be watching too: it ends with the last of them. `reencoded`: its picture too, in the quality that this
   * viewer asked for.
   */
  shared?: { jobId: string; viewers: () => number; reencoded?: boolean };
  /** Live multiview tile: several may run side by side on one device. */
  multiview?: boolean;
  /** Muted trailer preview (home hero / card hover): runs beside other playback, no history, scrobbles or webhooks. */
  preview?: boolean;
  /** Dashboard breakdown decided at start (sessionDetails.ts); the encoder's live state is merged in when listing. */
  details?: SessionDetails | null;
  /** Subtitle streams of the playing file, to name the one the player reports. */
  subs?: SubtitleStream[];
  /** Audio output bitrate when the audio is encoded (kbps), for the stream's total output bitrate. */
  audioOutKbps?: number | null;
  /** The player's stalls so far (count, total ms), from its progress reports. */
  stalls?: { count: number; ms: number };
  /** Time paused so far (ms), and since when it is paused now: a listen doesn't count it (scrobble.ts listenedMs). */
  pausedMs?: number;
  pausedSince?: number | null;
  /** A film that is converted: how much of it the player has in hand. */
  hand?: FilmInHand;
  /** The same film: what the player has asked for (partAsked). */
  asked?: Asked;
  /**
   * When its conversion was last done, there was no room on this server even without it. So nobody else got any by that, and the place that it had here
   * is still this session's (leavingWith).
   */
  keepsPlace?: boolean;
}

/** A part of a film's conversion, and in which of its qualities; null: it has only one. */
export interface AskedPart { part: number; quality: number | null }

/** Where a player's requests have got to: the furthest part since the last start, skip or change of quality, not the latest. */
interface Asked extends AskedPart {
  /** When its last request came. */
  at: number;
  /** How many came together with that one, itself included, and the most that ever did (up to MOST_AT_ONCE). */
  together: number;
  atOnce: number;
  /**
   * With a header for each part: the parts since the last skip or change of quality that only one of their two requests has
   * come for, and whether that was the one for the header.
   */
  half?: Map<number, boolean>;
}

/**
 * No more parts than this count as asked for at a time: about as many connections as a browser or a phone opens to one
 * server. More of them soon after each other were ready, and fetched one by one.
 */
const MOST_AT_ONCE = 6;

const MAX_MULTIVIEW = 4;

const sessions = new Map<string, PlaySession>();

export const getSession = (id: string) => sessions.get(id);

/** The id of the newest non-preview session on a device (of the given item, when set): for players that report without a PlaySessionId. */
export function deviceSession(deviceRowId: string, itemId?: string): string | undefined {
  let best: PlaySession | undefined;
  for (const s of sessions.values()) {
    if (s.preview || s.ctx.deviceRowId !== deviceRowId || (itemId && s.itemId !== itemId)) continue;
    if (!best || s.startedAt >= best.startedAt) best = s;
  }
  return best?.id;
}

/** Ids of this device's sessions that a new one will replace (registerSession): previews replace previews; multiview tiles keep the other tiles. */
export const replacedSessionIds = (deviceRowId: string, opts: { multiview?: boolean; preview?: boolean } = {}): Set<string> =>
  new Set([...sessions.values()].filter((o) => o.ctx.deviceRowId === deviceRowId && (opts.preview ? !!o.preview : !o.preview && !(opts.multiview && o.multiview))).map((o) => o.id));

/** Whether a conversion (by job id) is that of this session or prepared start. In Auto each of its qualities is one. */
const isOf = ({ job, abr }: Pick<PlaySession, 'job' | 'abr'>, jobId: string) => job?.id === jobId || (!!abr && jobId.startsWith(`${abr.o.sessionId}-r`));

/** Whether a conversion (by job id) ends when these sessions do. */
function endingWith(ids: Set<string>): (jobId: string) => boolean {
  const leaving = [...ids].flatMap((id) => sessions.get(id) ?? []);
  return (jobId) => {
    if (leaving.some((s) => isOf(s, jobId))) return true;
    const watching = leaving.flatMap((s) => (s.shared?.jobId === jobId ? s.shared : []));
    return watching.length > 0 && watching[0].viewers() <= watching.length;
  };
}

export function touchSession(id: string) {
  const s = sessions.get(id);
  if (s) {
    s.lastActivity = Date.now();
    s.job?.tick();
    s.abr?.tick();
  }
  return s;
}

function toActive(s: PlaySession): ActiveSession {
  return {
    id: s.id, userId: s.ctx.user.id, userName: s.ctx.user.parentUserId && s.ctx.user.ownerName ? `${s.ctx.user.ownerName} › ${s.ctx.user.displayName}` : s.ctx.user.displayName, deviceName: s.ctx.device.deviceName, platform: s.ctx.device.platform,
    itemId: s.itemId, channelId: s.channelId, title: s.title, subtitle: s.subtitle, posterUrl: s.posterUrl, method: s.method, state: s.state,
    positionMs: s.positionMs, durationMs: s.durationMs, startedAt: new Date(s.startedAt).toISOString(), remoteAddress: s.remoteAddr,
    transcodeInfo: s.job?.info && s.method !== 'direct' ? s.job.info : null,
    details: s.details ? withStalls(withJob(s.details, s.method !== 'direct' && s.method !== 'live' ? s.job?.info : null, s.audioOutKbps ?? null), s.stalls) : null,
    throughput: throughputOf(s.id),
  };
}

export const listSessions = (): ActiveSession[] => [...sessions.values()].filter((s) => !s.preview).map(toActive);
/**
 * Transcode directories (named by job id under transcodeDir) in use by sessions and warm jobs. An adaptive session's
 * renditions are "<its id>-r<rendition>-<n>", matched by prefix. Live remuxes: livetv's liveJobIds().
 */
export function transcodeDirInUse(): (name: string) => boolean {
  const ids = new Set<string>();
  const prefixes: string[] = [];
  const add = (job: { id: string } | null | undefined, abr: RenditionManager | null | undefined) => {
    if (job) ids.add(job.id);
    if (abr) prefixes.push(`${abr.o.sessionId}-r`);
  };
  for (const s of sessions.values()) add(s.job, s.abr);
  for (const e of warmSlots.entries()) add(e.job.spawned.job, e.job.spawned.abr);
  return (name) => ids.has(name) || prefixes.some((p) => name.startsWith(p));
}
const converts = (s: PlaySession): s is PlaySession & { job: TranscodeJob } => !!s.job && s.method === 'transcode';
/** Running transcodes, wherever they are made. */
export const transcodeCount = () => [...sessions.values()].filter(converts).length;

export { countEncoders };
/**
 * What the sessions add to the films that have their place on this server. Sound and muted previews count as long as somebody has them. A
 * film without a place counts when this server is the last machine that it had: it was given up, or is about to be, and its player will start
 * it again. Nobody else is to get its place meanwhile. (Not when all of it is made. One of unknown length never has such a place, and
 * counts while it is converted here.)
 */
countEncoders('sessions', (except, without) => {
  const placed = filmsHere();
  return [...sessions.values()].filter(converts).filter(({ id, preview, job }) => {
    const { film, hasVideo } = job.opts;
    if (except?.has(id)) return false;
    if (preview || !hasVideo) return true;
    return !(film && (film === without || placed.has(film))) && !job.entry.workerId && (job.busy || !!job.failed);
  }).length;
});
/**
 * A session hears from its conversion: when the dashboard has something new to show, and each time that it is done (it can go on later), for it is only
 * known then whether others get room by that.
 */
function follow(s: PlaySession, job: TranscodeJob) {
  job.onInfoChange = broadcastSessions;
  job.onDone = () => void (s.keepsPlace = !roomHere());
}
/**
 * What a start leaves behind that ends these sessions. A film is made minutes before it has been watched, and doesn't count from then on: `kept` says that
 * one of them still has the place that it had here. (Copied video needed none, nor did a film on another computer. And one that counts again has its
 * place by that.)
 */
function leavingWith(ids: Set<string>): Leaving & { sessions: Set<string> } {
  const leaving = { ending: endingWith(ids), sessions: ids };
  const keeps = [...ids].map((id) => sessions.get(id)).some((s) => s?.keepsPlace && converts(s) && !s.job.entry.workerId);
  return { ...leaving, kept: keeps && conversionsHere(leaving) === conversionsHere() };
}
/**
 * What a start on this device leaves behind: the sessions that it replaces (`opts`: replacedSessionIds). And one that has ended before, while the device
 * keeps its place.
 */
export function leftBehind(deviceRowId: string, opts?: Parameters<typeof replacedSessionIds>[1]): Leaving & { sessions: Set<string> } {
  const leaving = leavingWith(replacedSessionIds(deviceRowId, opts));
  const kept = keptPlaces.get(deviceRowId);
  if (!kept || !isRecent(kept.endedAt)) return leaving;
  leaving.sessions.add(kept.session);
  return { ...leaving, kept: true };
}
/** Encoders at work on this server now, leaving out what ends with the `except` sessions. */
export const encoderLoad = (except?: Set<string>) => conversionsHere(except && leavingWith(except));

/** The last film or channel that was converted for a device, and when that session ended (by filmTiming.now). */
const lastFilms = new Map<string, { id: string; endedAt: number }>();
/**
 * The place on this server that a device keeps, by the session that had it. Vibe's own players end their session before they ask for the next title or
 * channel. When the server stands so far above its limit that nobody else gets room by that, the place is still the device's: for one start, the next one.
 */
const keptPlaces = new Map<string, { session: string; endedAt: number }>();
/** How long both go on after the end: many players end their session right before they start the film again. */
const STILL_PLAYING_MS = 60_000;
const isRecent = (endedAt: number) => filmTiming.now() - endedAt < STILL_PLAYING_MS;
const MAX_REMEMBERED = 1000;
/** For so many devices. (The one that has been there the longest is the first to go.) */
function remember<T>(of: Map<string, T>, deviceRowId: string, what: T) {
  of.delete(deviceRowId);
  of.set(deviceRowId, what);
  if (of.size > MAX_REMEMBERED) of.delete(of.keys().next().value!);
}
/** A film, or a channel that is re-encoded. */
const convertsFilm = (s: PlaySession) => !s.preview && (converts(s) ? s.job.opts.hasVideo : !!s.shared?.reencoded);
/** The title or the channel that it plays. */
const playedId = (s: PlaySession) => s.itemId ?? s.channelId;

/** Whether this title (or channel) is being converted as a film for this device, wherever, or was until a moment ago. */
export function wasPlaying(deviceRowId: string, id: string): boolean {
  if ([...sessions.values()].some((s) => s.ctx.deviceRowId === deviceRowId && playedId(s) === id && convertsFilm(s))) return true;
  const last = lastFilms.get(deviceRowId);
  return last?.id === id && isRecent(last.endedAt);
}

let broadcastTimer: NodeJS.Timeout | null = null;
function broadcastSessions() {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null;
    events.toAdmins({ type: 'sessions.updated', sessions: listSessions() });
  }, 300);
}

/**
 * Per-user limits: remote streaming permission and max simultaneous streams.
 * A new session on the same device replaces the old one, so it doesn't count against the limit.
 */
/**
 * "Allow remote streaming" off: media bytes (direct streams, downloads, Subsonic, karaoke mixes, live TV) are only
 * served to the home network, not just new playback sessions.
 */
export function assertRemoteAllowed(u: Pick<User, 'allowRemote' | 'isAdmin'>, remoteAddr: string | null | undefined) {
  if (!u.allowRemote && !u.isAdmin && remoteAddr && !isLocalAddress(remoteAddr)) {
    throw new HttpError(403, 'Your account can only stream on the home network', 'remote_not_allowed');
  }
}

export function assertCanStartSession(ctx: AuthContext, remoteAddr: string | null, multiview = false) {
  const u = ctx.user;
  assertRemoteAllowed(u, remoteAddr);
  // Outside the user's viewing schedule nothing starts: films, episodes, music, Live TV, source-plugin streams.
  assertWatchingAllowed(u);
  if (u.maxStreams && !u.isAdmin) {
    // Other devices count; on this device only multiview tiles that will keep running alongside the new one count.
    // The limit is per account: the owner and all of its profiles share it.
    const account = u.parentUserId || u.id;
    const active = [...sessions.values()].filter((x) => !x.preview && (x.ctx.user.parentUserId || x.ctx.user.id) === account && (x.ctx.deviceRowId !== ctx.deviceRowId || (multiview && x.multiview))).length;
    if (active >= u.maxStreams) {
      const who = u.parentUserId ? 'Your account already has' : 'You already have';
      throw new HttpError(429, `${who} ${active} stream${active === 1 ? '' : 's'} playing (limit ${u.maxStreams}). Stop one and try again.`, 'stream_limit');
    }
  }
}

export function registerSession(s: Omit<PlaySession, 'id' | 'startedAt' | 'lastActivity' | 'historyId' | 'state' | 'positionMs'> & { positionMs?: number }): PlaySession {
  assertCanStartSession(s.ctx, s.remoteAddr, !!s.multiview);
  // The place that the device has kept goes with this start, whether that needed it or not.
  keptPlaces.delete(s.ctx.deviceRowId);
  if (s.preview) {
    // Previews only replace an earlier preview on this device and stay out of history, stats and integrations.
    for (const old of [...sessions.values()]) if (old.preview && old.ctx.deviceRowId === s.ctx.deviceRowId) stopSession(old.id, 'replaced', false);
    const session: PlaySession = { ...s, id: newId(), positionMs: s.positionMs ?? 0, state: 'buffering', startedAt: Date.now(), lastActivity: Date.now(), historyId: null };
    sessions.set(session.id, session);
    return session;
  }
  // One active playback per device: replace the previous session. Multiview tiles coexist with each other (up to 4).
  const mine = [...sessions.values()].filter((o) => o.ctx.deviceRowId === s.ctx.deviceRowId && !o.preview).sort((a, b) => a.startedAt - b.startedAt);
  const keep = s.multiview ? mine.filter((o) => o.multiview).slice(-(MAX_MULTIVIEW - 1)) : [];
  for (const old of mine) if (!keep.includes(old)) stopSession(old.id, 'replaced', false);
  const id = newId();
  const hist = db.run('INSERT INTO play_history (user_id, item_id, channel_id, started_at, method, platform) VALUES (?, ?, ?, ?, ?, ?)',
    s.ctx.user.id, s.itemId, s.channelId, nowIso(), s.method, s.ctx.device.platform);
  const session: PlaySession = { ...s, id, positionMs: s.positionMs ?? 0, state: 'buffering', startedAt: Date.now(), lastActivity: Date.now(), historyId: Number(hist.lastInsertRowid) };
  sessions.set(id, session);
  try {
    // Recent activity: who is playing what (music at most once per person per half hour).
    const itemType = s.itemId ? db.get<{ type: string }>('SELECT type FROM items WHERE id = ?', s.itemId)?.type ?? null : null;
    notePlay({ userId: s.ctx.user.id, userName: s.ctx.user.displayName, itemType, itemId: s.itemId, channelId: s.channelId, title: s.title, subtitle: s.subtitle, device: s.ctx.device.deviceName || s.ctx.device.platform || null });
  } catch (e) {
    log.warn(`Could not note the play in activity: ${(e as Error).message}`);
  }
  bus.emit('playback.start', session);
  broadcastSessions();
  return session;
}

export function stopSession(id: string, reason = 'stopped', notify = true) {
  const s = sessions.get(id);
  if (!s) return;
  const { deviceRowId } = s.ctx;
  const endedAt = filmTiming.now();
  const leaving = leavingWith(new Set([id]));
  // (What replaces a session has its place.)
  if (reason !== 'replaced' && freesPlace(leaving) && !roomHere(leaving)) remember(keptPlaces, deviceRowId, { session: id, endedAt });
  sessions.delete(id);
  const played = playedId(s);
  if (played && convertsFilm(s)) remember(lastFilms, deviceRowId, { id: played, endedAt });
  forgetThroughput(id);
  // (With several qualities `job` is the one that is played, which has to be the last: RenditionManager.stop.)
  s.abr?.stop();
  s.job?.stop();
  s.onStop?.();
  if (s.preview) return;
  if (s.historyId) db.run('UPDATE play_history SET ended_at = ?, duration_ms = ? WHERE id = ?', nowIso(), Date.now() - s.startedAt, s.historyId);
  // One line per session that struggled: "it keeps buffering" reports can be matched to a user, device and title.
  if (s.stalls?.count) log.info(`${s.ctx.user.displayName} on ${clientLabel(s.ctx.device)}, "${s.title}" (${s.method}): ${stallText(s.stalls.count, s.stalls.ms)}`);
  if (notify && reason !== 'stopped' && reason !== 'replaced') events.toUser(s.ctx.user.id, { type: 'session.terminated', sessionId: id, reason });
  bus.emit('playback.stop', s);
  broadcastSessions();
}

/**
 * Where the player says that the viewer is, for what it has in hand. Without a position that can be one it says nothing
 * about that: taken for the start of the film, all that was sent would be in hand.
 */
function placeInHand(s: PlaySession, positionMs: unknown, state: unknown, playbackRate: unknown) {
  if (typeof positionMs === 'number' && Number.isFinite(positionMs) && positionMs >= 0) s.hand?.position(positionMs, state !== 'paused', playbackRate, filmTiming.now());
}

/**
 * The viewer has just skipped to here (ProgressReport.seeked). Only what the player has in hand is reckoned from there:
 * nothing is kept or told of it, or a look at the end of a film would mark it as watched.
 */
export function sessionSeeked(ctx: AuthContext, id: string, r: { positionMs?: unknown; state?: unknown; playbackRate?: unknown }) {
  const s = sessions.get(id);
  if (!s) return { ok: false };
  if (s.ctx.user.id !== ctx.user.id) throw forbidden();
  s.lastActivity = Date.now();
  placeInHand(s, r.positionMs, r.state, r.playbackRate);
  return { ok: true };
}

/** `sentMs`: the position as the player sent it. One that can't be read is kept as 0, the start. */
export function sessionProgress(ctx: AuthContext, id: string, sentMs: unknown, state: 'playing' | 'paused' | 'stopped', durationMs?: number, subtitleIndex?: number | null, itemId?: string, diag: { stalls?: unknown; stallMs?: unknown; playbackRate?: unknown } = {}) {
  const positionMs = Number(sentMs) || 0;
  const s = sessions.get(id);
  if (!s) {
    // Sessions live in memory: after a server restart the player keeps reporting for a session we no longer know.
    // Still keep the resume point (and watched state) when it says which item it is playing.
    if (itemId) {
      try {
        reportProgress(ctx.user, itemId, Math.max(0, positionMs), durationMs, state);
      } catch {
        /* unknown or hidden item: nothing to keep */
      }
    }
    return { ok: false };
  }
  if (s.ctx.user.id !== ctx.user.id) throw forbidden();
  s.lastActivity = Date.now();
  if (subtitleIndex !== undefined && s.details && s.subs) s.details = withSubtitle(s.details, s.subs, subtitleIndex == null ? null : Number(subtitleIndex));
  // Player stalls (cumulative for this session); anything but two non-negative numbers is ignored.
  const count = diag.stalls;
  const ms = diag.stallMs;
  if (typeof count === 'number' && typeof ms === 'number' && Number.isFinite(count) && Number.isFinite(ms) && count >= 0 && ms >= 0) {
    s.stalls = { count: Math.round(count), ms: Math.round(ms) };
  }
  const prev = s.state;
  if (state === 'paused') s.pausedSince ??= s.lastActivity;
  else if (s.pausedSince != null) {
    s.pausedMs = (s.pausedMs ?? 0) + Math.max(0, s.lastActivity - s.pausedSince);
    s.pausedSince = null;
  }
  s.positionMs = Math.max(0, positionMs);
  placeInHand(s, sentMs, state, diag.playbackRate);
  // Sessions started without a known length (source-plugin streams) learn it from the player.
  if (s.durationMs == null && typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) s.durationMs = Math.round(durationMs);
  if (state !== 'stopped') s.state = state;
  if (s.preview) {
    if (state === 'stopped') stopSession(id);
    return { ok: true };
  }
  if (s.itemId) reportProgress(ctx.user, s.itemId, s.positionMs, durationMs ?? s.durationMs, state);
  if (prev !== s.state) bus.emit(s.state === 'paused' ? 'playback.pause' : 'playback.resume', s);
  if (state === 'stopped') stopSession(id);
  else broadcastSessions();
  return { ok: true };
}

/**
 * The player of a converted film asks for a part of it. Called before the request waits for that part: a skip or another
 * quality counts from the moment on when the viewer or the player wanted it. After a skip what the player had in hand is
 * forgotten, with another quality only from this part on. (When the converter starts a run by itself nothing changes for
 * the player.) `header`: the request is for the header of that part (TranscodeJob.partHeader).
 */
export function partAsked(s: PlaySession, { part, quality, header = false }: AskedPart & { header?: boolean }) {
  const { hand, asked, job } = s;
  if (!hand || !asked || !job) return;
  // A part and its header are asked for at once, in any order. The first of the two requests counts and the second changes nothing:
  // the part may have gone out by then.
  if (quality === asked.quality && asked.half?.get(part) === !header) {
    asked.half.delete(part);
    return;
  }
  const now = filmTiming.now();
  const l = partLimits(job.segmentSeconds);
  // Parts that a player asks for together arrive in any order: the first of them can come after the last, also after a skip.
  const soon = now - asked.at < l.togetherMs;
  const near = Math.abs(part - asked.part) <= Math.max(l.waitAhead + 1, MOST_AT_ONCE);
  const change = quality !== asked.quality ? `quality ${asked.quality} → ${quality}` : null;
  const from = part * job.segmentSeconds * 1000;
  // hls.js that is told to change quality throws away what it has ahead of the viewer and goes on from there: no skip.
  const goesBack = !!change && part < asked.part && hand.reaches(from);
  const skip = isSkip(asked.part, part, l, asked.atOnce) && !(soon && near) && !goesBack ? `skip from part ${asked.part} to ${part}` : null;
  const why = change ? (skip ? `${change}, ${skip}` : `${change} from part ${part}`) : skip;
  // The next ones follow the furthest of them, whichever arrived last.
  const together = soon ? asked.together + 1 : 1;
  const half = job.headerPerPart ? new Map(why ? [] : asked.half).set(part, header) : undefined;
  s.asked = { part: why ? part : Math.max(asked.part, part), quality, at: now, together, atOnce: Math.max(asked.atOnce, Math.min(together, MOST_AT_ONCE)), half };
  if (skip) hand.started(now, from);
  else if (change) hand.changed(from, now);
  hand.asked(from);
  if (!why) return;
  log.debug(`Session ${s.id}: ${why}`);
  // Like a start: the film may need room now.
  wakeRoom();
}

/** How late a file play's stop report may arrive (sent again after a lost connection) and keep its own time. */
const FILE_PLAY_LATE_MS = 7 * 86_400_000;

/**
 * A song the app played from a file on the phone (downloaded or kept ready) has no server session, so its history row
 * (stats, taste, Your DJ, Your Year) comes with its stop report: `listenedMs` (else the position) ending at `endedAt`
 * (else now). Like a Subsonic scrobble it also goes to Last.fm / ListenBrainz and Your DJ ('playback.file'); it never
 * shows as playing now (no webhooks or Home Assistant). Call after the visibility check.
 */
export function recordFilePlay(ctx: AuthContext, itemId: string, positionMs: number, opts: { listenedMs?: unknown; endedAt?: unknown } = {}) {
  const row = db.get<{ type: string; duration_ms: number | null }>('SELECT type, duration_ms FROM items WHERE id = ?', itemId);
  const listened = typeof opts.listenedMs === 'number' && Number.isFinite(opts.listenedMs) && opts.listenedMs >= 0 ? opts.listenedMs : positionMs;
  if (row?.type !== 'track' || !(listened > 0)) return;
  const ms = Math.round(Math.min(listened, row.duration_ms && row.duration_ms > 0 ? row.duration_ms : 86_400_000));
  const now = Date.now();
  const told = typeof opts.endedAt === 'string' ? Date.parse(opts.endedAt) : NaN;
  const end = Number.isFinite(told) && told <= now && told >= now - FILE_PLAY_LATE_MS ? told : now;
  const r = db.run('INSERT INTO play_history (user_id, item_id, started_at, ended_at, duration_ms, method, platform) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ctx.user.id, itemId, new Date(end - ms).toISOString(), new Date(end).toISOString(), ms, 'file', ctx.device.platform);
  bus.emit('playback.file', { userId: ctx.user.id, itemId, historyId: Number(r.lastInsertRowid), startedAt: end - ms, listenedMs: ms });
}

const EARLIEST_LISTEN = Date.UTC(2002, 9, 1);

/**
 * A song a Subsonic app finished (a scrobble with submission): its history row (method and platform 'subsonic') and
 * 'playback.file', as for the app's file plays. `startedAt` is the app's `time` (apps keep offline plays for a long
 * while); one before 2002 (ListenBrainz's earliest; also a time sent in seconds), or too late for the song to have
 * ended by now, gives way to now minus the song.
 * Returns false, adding nothing, when this play is already there (an app sending the scrobble again): two plays of
 * one song can't start closer than half of it.
 */
export function recordSubsonicPlay(userId: string, itemId: string, startedAt: number | null, durationMs: number | null): boolean {
  const ms = durationMs && durationMs > 0 ? Math.round(durationMs) : 240_000;
  const now = Date.now();
  const start = startedAt != null && Number.isFinite(startedAt) && startedAt >= EARLIEST_LISTEN && startedAt + ms <= now ? startedAt : now - ms;
  const iso = (t: number) => new Date(t).toISOString();
  if (db.get("SELECT 1 FROM play_history WHERE user_id = ? AND item_id = ? AND method = 'subsonic' AND started_at > ? AND started_at < ?",
    userId, itemId, iso(start - ms / 2), iso(start + ms / 2))) return false;
  const r = db.run('INSERT INTO play_history (user_id, item_id, started_at, ended_at, duration_ms, method, platform) VALUES (?, ?, ?, ?, ?, ?, ?)',
    userId, itemId, iso(start), iso(start + ms), ms, 'subsonic', 'subsonic');
  bus.emit('playback.file', { userId, itemId, historyId: Number(r.lastInsertRowid), startedAt: start, listenedMs: ms });
  return true;
}

/** Server shutdown: stop every session so no ffmpeg transcode outlives the server. */
export function stopAllSessions() {
  for (const id of [...sessions.keys()]) stopSession(id, 'shutdown', false);
  warmSlots.clear();
}

/** End every session of an account and its profiles (the account or profile is being deleted). */
export function stopUserSessions(userId: string, reason = 'user_deleted') {
  for (const s of [...sessions.values()]) {
    if (s.ctx.user.id === userId || s.ctx.user.parentUserId === userId) stopSession(s.id, reason, false);
  }
  warmSlots.clear((e) => e.userId === userId || e.ownerId === userId);
}

/** Reap idle sessions (no progress / segment requests). */
/**
 * Throttle every session's encoder (tasks.ts, every 5 s). The throttle otherwise only ran on segment requests, so a
 * paused player that stopped fetching let ffmpeg encode to the end of the film.
 */
export function tickSessions() {
  for (const s of sessions.values()) {
    s.job?.tick();
    s.abr?.tick();
  }
}

export function reapSessions() {
  const now = Date.now();
  for (const s of sessions.values()) {
    const idleLimit = s.state === 'paused' ? 30 * 60000 : s.method === 'direct' ? 5 * 60000 : 2 * 60000;
    if (now - s.lastActivity > idleLimit) {
      log.info(`Reaping idle session ${s.id} (${s.title})`);
      stopSession(s.id, 'idle', false);
    }
  }
  stopSessionsOutsideSchedule();
}

/**
 * A viewing window has ended (or an admin has just set a schedule): stop the user's streams, telling the player why.
 * Run with the reaper (every 30 s); stream requests are refused in between (routes/playback.ts).
 */
export function stopSessionsOutsideSchedule(now?: Date) {
  const allowed = new Map<string, boolean>();
  for (const s of [...sessions.values()]) {
    if (s.preview) continue;
    const u = s.ctx.user;
    let ok = allowed.get(u.id);
    if (ok === undefined) allowed.set(u.id, (ok = watchingAllowed(u, now)));
    if (!ok) {
      log.info(`Stopping ${u.displayName}'s stream of ${s.title}: outside their viewing schedule`);
      stopSession(s.id, outsideScheduleMessage(u));
    }
  }
}

/* ------------------------------ decisions --------------------------- */

const DEFAULT_PROFILE: DeviceProfile & Required<Pick<DeviceProfile, 'maxBitrate' | 'maxWidth' | 'videoCodecs' | 'audioCodecs' | 'containers' | 'supportsHls'>> = {
  maxBitrate: null,
  maxWidth: null,
  videoCodecs: ['h264'],
  audioCodecs: ['aac', 'mp3', 'opus', 'flac'],
  containers: ['mp4', 'm4v', 'mov', 'webm', 'mp3', 'flac', 'm4a', 'ogg', 'aac', 'wav'],
  supportsHls: true,
};

/** The reason of a file sent as it is although the device probably can't play it. */
const NOT_PERMITTED = 'transcoding not permitted';

export interface Decision {
  method: PlayMethod;
  videoCopy: boolean;
  audioCopy: boolean;
  reasons: string[];
  /** HDR → SDR tone-mapping when transcoding (undefined = legacy client: admin setting decides). See hdr.ts. */
  toneMap?: boolean;
  /** Bitstream filter for copied video (Dolby Vision profile 7 → HDR10 base layer). */
  videoBsf?: string | null;
  /** How the source's dynamic range reaches the client. */
  range?: RangeDecision;
  /** Remux keeps real Dolby Vision (DV configuration box + DV codec strings in the master playlist). See dovi.ts. */
  dolbyVision?: DoviSignal | null;
  /** Audio delivery for the selected track (audio.ts); null for audio-only items and files without audio. */
  audio?: AudioPlan | null;
}

export function decide(media: MediaSource, profile: DeviceProfile | undefined, opts: {
  audio: AudioStream | null; burnSubs: boolean; forceTranscode: boolean; allowTranscode: boolean; userMaxBitrate: number | null; isAudioOnly: boolean;
  /** FFmpeg keeps Dolby Vision configuration when remuxing (dovi.ts doviMuxSupported); defaults to the cached check. */
  doviMux?: boolean;
  /** Listening comforts to apply when the audio is encoded; with `forceAudioProcessing` the audio is re-encoded for them. */
  audioProcessing?: AudioComforts | null; forceAudioProcessing?: boolean;
  /** Jellyfin apps (PlaybackRequest.keepAudioCodecs): audio codecs still copied when `forceTranscode` encodes the video. */
  keepAudioCodecs?: string[];
}): Decision {
  const p = { ...DEFAULT_PROFILE, ...(profile ?? {}) };
  const norm = (c: string | null) => (c ?? '').toLowerCase().replace('h265', 'hevc').replace('avc', 'h264');
  const vcodecs = (p.videoCodecs ?? []).map(norm);
  const acodecs = (p.audioCodecs ?? []).map(norm);
  const containers = (p.containers ?? []).map((c) => c.toLowerCase());
  const reasons: string[] = [];
  const maxBitrate = [p.maxBitrate, opts.userMaxBitrate].filter((x): x is number => !!x).reduce((a, b) => Math.min(a, b), Infinity);

  const videoOk = opts.isAudioOnly || !media.videoCodec || vcodecs.includes(norm(media.videoCodec));
  if (!videoOk) reasons.push(`video codec ${media.videoCodec} not supported`);
  // HDR / Dolby Vision vs. the client's video-range capabilities, 10-bit decode and max height (hdr.ts).
  const range = rangeDecision(media.videoRange, media.hdr, p.videoRange);
  const rangeOk = opts.isAudioOnly || range.ok;
  if (!rangeOk) reasons.push(...range.reasons);
  const tenBitOk = opts.isAudioOnly || !p.tenBitCodecs || !media.videoRange?.bitDepth || media.videoRange.bitDepth <= 8 || p.tenBitCodecs.map(norm).includes(norm(media.videoCodec));
  if (!tenBitOk && videoOk) reasons.push(`10-bit ${media.videoCodec} not supported`);
  const heightOk = !p.maxHeight || !media.height || media.height <= p.maxHeight;
  if (!heightOk) reasons.push(`resolution exceeds ${p.maxHeight}p`);
  const videoPlayable = videoOk && rangeOk && tenBitOk && heightOk;
  // Formats the client bitstreams to an AV receiver count as supported audio.
  for (const a of p.audioPassthrough ?? []) if (!acodecs.includes(norm(a))) acodecs.push(norm(a));
  // Audio decision (audio.ts): copy / DTS core / E-AC-3 / AAC 7.1·5.1·stereo. Music keeps the plain codec check.
  const comforts = normalizeComforts(opts.audioProcessing);
  const planOpts = { comforts, forceProcessing: !!opts.forceAudioProcessing && anyComfort(comforts), hasEncoder };
  let audioPlan = opts.audio && !opts.isAudioOnly ? planAudio(opts.audio, p, planOpts) : null;
  const audioOk = !opts.audio || (audioPlan ? audioPlan.copyOk : acodecs.includes(norm(opts.audio.codec)));
  // Smart clients (and processing requests) get the specific reason, e.g. "TrueHD Atmos → E-AC-3 5.1: device can't play TrueHD".
  if (!audioOk) reasons.push(audioPlan?.reason && (p.maxAudioChannels || planOpts.forceProcessing) ? audioPlan.reason : `audio codec ${opts.audio?.codec} not supported`);
  const containerOk = !!media.container && containers.includes(media.container.toLowerCase());
  if (!containerOk) reasons.push(`container ${media.container} not supported`);
  const bitrateOk = !media.bitrate || media.bitrate <= maxBitrate;
  if (!bitrateOk) reasons.push(`bitrate ${media.bitrate}k exceeds ${maxBitrate}k`);
  const widthOk = !p.maxWidth || !media.width || media.width <= p.maxWidth;
  if (!widthOk) reasons.push(`resolution exceeds ${p.maxWidth}`);
  // Non-default audio track: most players can't switch tracks in a progressive file.
  const audioTrackOk = !opts.audio || opts.audio.default || opts.isAudioOnly || !!p.canSelectAudioTrack;
  if (!audioTrackOk) reasons.push('non-default audio track selected');

  const canTranscode = opts.allowTranscode && getSettings().transcoding.enabled;
  // Dual-layer Dolby Vision for an HDR10 client: the video can be copied, but only with its DV layers stripped.
  const needsRemux = !opts.isAudioOnly && range.needsRemux;
  if (needsRemux) reasons.push(...range.reasons.filter((r) => !reasons.includes(r)));
  // Transcoding an HDR source: the transcoder outputs 8-bit SDR, so tone-map (legacy clients: admin setting decides).
  // A Dolby Vision stream with an SDR base layer (8.2 / 9) is already SDR: tone-mapping it would distort the picture.
  const sdrBaseLayer = !!media.videoRange?.dolbyVision && media.videoRange.fallback === 'sdr';
  const hdrOut = range.delivery === 'tonemap' || (!sdrBaseLayer && outputRange(media.videoRange, media.hdr, range.delivery) !== 'sdr');
  const toneMap = range.legacy ? undefined : !opts.isAudioOnly && hdrOut;
  if (!opts.forceTranscode && !opts.burnSubs && videoPlayable && !needsRemux && audioOk && containerOk && bitrateOk && widthOk && audioTrackOk) {
    return { method: 'direct', videoCopy: true, audioCopy: true, reasons: [], range, audio: audioPlan };
  }
  if (!canTranscode) {
    // Best effort: direct play even if probably unsupported.
    return { method: 'direct', videoCopy: true, audioCopy: true, reasons: [...reasons, NOT_PERMITTED], range, audio: audioPlan };
  }
  // Remux when only the container (or audio) is the problem and HLS is available.
  if (!opts.forceTranscode && !opts.burnSubs && videoPlayable && bitrateOk && widthOk && p.supportsHls !== false && !opts.isAudioOnly) {
    const dv = media.videoRange?.dolbyVision;
    if (range.delivery !== 'passthrough' || !dv || !p.videoRange) {
      return { method: 'remux', videoCopy: true, audioCopy: audioOk, reasons, range, videoBsf: range.videoBsf, audio: audioPlan };
    }
    // Dolby Vision to a DV client through a remux: keep the DV configuration box and announce the DV codec (dovi.ts).
    const signal = doviSignal(dv, { videoCodec: media.videoCodec, height: media.height, frameRate: media.videoRange?.frameRate, transfer: media.videoRange?.colorTransfer });
    if (signal && (opts.doviMux ?? doviMuxCapability() ?? false)) {
      return { method: 'remux', videoCopy: true, audioCopy: audioOk, reasons, range, videoBsf: null, dolbyVision: signal, audio: audioPlan };
    }
    // This FFmpeg can't carry Dolby Vision through the remux: decide as for a device without Dolby Vision.
    const base = rangeDecision(media.videoRange, media.hdr, { ...p.videoRange, dolbyVision: false });
    const why = `Dolby Vision ${signal?.profile ?? ''} can't be remuxed with its Dolby Vision signalling by this FFmpeg`.replace('  ', ' ');
    if (base.ok) return { method: 'remux', videoCopy: true, audioCopy: audioOk, reasons: [...reasons, why], range: base, videoBsf: base.videoBsf, audio: audioPlan };
    reasons.push(why, ...base.reasons);
    const tm: RangeDecision = { ...base, delivery: 'tonemap', toneMap: true };
    return { method: 'transcode', videoCopy: false, audioCopy: audioOk && !opts.forceTranscode, reasons, toneMap: true, range: tm, audio: audioPlan };
  }
  const willToneMap = toneMap ?? (hdrOut && !opts.isAudioOnly && getSettings().transcoding.toneMapHdr);
  const tmRange: RangeDecision = willToneMap ? { ...range, delivery: 'tonemap', toneMap: true }
    : sdrBaseLayer && range.delivery === 'passthrough' ? { ...range, delivery: 'base-layer' } : range;
  const keep = !!opts.audio && (opts.keepAudioCodecs ?? []).map(norm).includes(norm(opts.audio.codec));
  const audioCopy = audioOk && (!opts.forceTranscode || keep) && !opts.isAudioOnly;
  // Forced transcodes re-encode the audio too (as before, unless its codec is kept), with the same target choice.
  if (audioPlan && !audioCopy && audioPlan.delivery === 'copy') audioPlan = planAudio(opts.audio!, p, { ...planOpts, noCopy: true });
  // "remuxed to its HDR10 base layer" doesn't apply once the video is encoded.
  const why = needsRemux ? reasons.filter((r) => !range.reasons.includes(r)) : reasons;
  return { method: 'transcode', videoCopy: false, audioCopy, reasons: why, toneMap, range: tmRange, audio: audioPlan };
}

/**
 * Tallest output a transcode may produce for a client: its `maxHeight`, the height at which the source's aspect
 * ratio reaches its `maxWidth` (a 2.39:1 film at 1920 wide is ~804 lines, not 1080), and its screen
 * (`maxOutputHeight`). Null = no limit.
 */
export function outputMaxHeight(p: Pick<DeviceProfile, 'maxWidth' | 'maxHeight' | 'maxOutputHeight'>, sourceWidth: number | null, sourceHeight: number | null): number | null {
  const aspect = sourceWidth && sourceHeight ? sourceWidth / sourceHeight : 16 / 9;
  // Narrower-than-16:9 sources keep the old 16:9 assumption (maxWidth usually describes a 16:9 screen).
  const wide = Math.max(aspect, 16 / 9);
  // The screen's own size (a 16:9 box maxOutputHeight tall): a phone that decodes 4K still shows ~1179 rows, so a 4K
  // transcode for it only costs the server and the connection. Transcode output only: direct play goes by maxHeight.
  const screen = p.maxOutputHeight ? Math.round((p.maxOutputHeight * 16) / 9 / wide) : null;
  const limits = [p.maxHeight, p.maxWidth ? Math.round(p.maxWidth / wide) : null, screen]
    .filter((x): x is number => typeof x === 'number' && x > 0);
  // Even: 4:2:0 encoders reject odd frame heights.
  return limits.length ? Math.max(2, Math.floor(Math.min(...limits) / 2) * 2) : null;
}

/**
 * Output codec for a transcode: HEVC/AV1 with the hardware encoder when the client plays it (see chooseVideoCodec). `film`: what is to
 * be converted, for the entries that are only there for some films. `headerPerPart`: its player takes a header with each part of it.
 */
export function transcodeCodecFor(profile: DeviceProfile | undefined, film: TranscodeOptions, headerPerPart = false) {
  const t = getSettings().transcoding;
  const base = { clientCodecs: profile?.videoCodecs ?? DEFAULT_PROFILE.videoCodecs, preferred: t.preferredCodecs ?? ['h264'], allowHevc: t.allowHevcEncoding ?? false, allowAv1: t.allowAv1Encoding ?? false };
  if (t.mode !== 'advanced' && !usesRule(t)) return basicCardAside(t) ? 'h264' : chooseVideoCodec({ ...base, hw: t.hwAccel, codecWorks: (c) => encoderWorks(t.hwAccel, c) });
  // Otherwise a codec is possible when any card makes it that the film could go to now: in the list, in Basic mode also one of a computer that
  // helps. A worker's makes it by the rule of the choice: only while the film could go on elsewhere. (A processor makes H.264 alone.)
  const known = new Map<TranscodeVideoCodec, ResolvedTarget[]>();
  const makers = (c: TranscodeVideoCodec) => {
    if (!known.has(c)) known.set(c, makersFor(c, film, headerPerPart));
    return known.get(c)!;
  };
  const plan = (counts: (e: ResolvedTarget) => boolean) => chooseVideoCodec({ ...base, hw: 'any', codecWorks: (c) => makers(c).some((e) => e.hw !== 'none' && e.codec === c && counts(e)) });
  const codec = plan(() => true);
  // An entry whose card is set aside makes H.264, on the processor. But with CPU fallback off and nothing else left for this film the
  // card is used all the same (buildChain), for what it always makes: an entry for HEVC alone would otherwise be left out after all.
  if (codec === 'h264' || !makers(codec).some(deviceAside) || !deviceAside(firstTarget({ ...film, videoCodec: codec }))) return plan((e) => !deviceAside(e));
  // Nothing else is left only when the list has no other entry for any codec: one that works may be there for another codec alone.
  const left = (c: TranscodeVideoCodec) => entriesLeft({ ...film, videoCodec: c });
  const other = chooseVideoCodec({ ...base, hw: 'any', codecWorks: (c) => left(c).some((e) => e.codec === c) });
  return left(other).length ? other : codec;
}

/* -------------------------------- start ----------------------------- */

const tokenQuery = (ctx: AuthContext, sessionId?: string) => `?token=${encodeURIComponent(ctx.token)}${sessionId ? `&session=${sessionId}` : ''}`;

const MIME_BY_CONTAINER: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', ts: 'video/mp2t', avi: 'video/x-msvideo',
  mp3: 'audio/mpeg', flac: 'audio/flac', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', wav: 'audio/wav', opus: 'audio/ogg',
};

/* ------------------------------ planning ---------------------------- */

type RawSub = SubtitleStream & { path?: string };

/**
 * Everything startPlayback decides before it creates a session: the media, audio/subtitle choice, the playback
 * decision and the job options. Cached briefly (instant play, warmup.ts) so a prepare → start pair decides once.
 */
export interface PlaybackPlan {
  key: string;
  itemId: string;
  preview: boolean;
  mediaRow: Row;
  media: MediaSource;
  rawSubs: RawSub[];
  audio: AudioStream | null;
  effectiveBurn: RawSub | null;
  /** The subtitle chosen for an app that sends `tracksFrom`, burned in or drawn by the app (null: off, or an app that chooses itself). */
  subtitleIndex: number | null;
  isAudioOnly: boolean;
  isLocal: boolean;
  caps: ReturnType<typeof bitrateCaps>;
  decision: Decision;
  bandwidthLimited: boolean;
  /** Remux / transcode job options (null for direct play). */
  opts: TranscodeOptions | null;
  /** Set at the start (withRealEnd): where the film ends, in seconds, when that is sooner than its file says. */
  realEnd?: number;
  /** Adaptive rendition ladder (more than one rung = multi-variant master playlist). */
  ladder: HlsRendition[];
  startRendition: number | null;
  /** How the file was chosen (null: the request names it, or gets the main file in any case). */
  choice: FileChoice | null;
  /**
   * When a file is converted: the copies that had no room for repackaging, or whose disk didn't answer (`silent`). A start
   * a moment later may get one after all (resolvePlan).
   */
  leftOut: { row: Row; silent: boolean }[];
  /** For the answer to an app that sends `tracksFrom`. */
  mainFile: PlaybackInfo['mainFile'];
  /** The request's track numbers in the file as it is now, when it had changed since the app read them (renumbered). */
  numbers: TrackNumbers | null;
  /** For cache validation: the settings object the plan was made with, and the media row's signature. */
  settings: ReturnType<typeof getSettings>;
  mediaSig: string;
}

/**
 * Cache key: the same user, device, item and (decision-relevant parts of the) request decide the same way. (Not `headerPerPart`, by which only the
 * wished codec can be another one: Play takes over what was prepared without it.)
 */
function playbackPlanKey(ctx: AuthContext, itemId: string, req: PlaybackRequest, isLocal: boolean): string {
  const u = ctx.user;
  const follows = typeof req.tracksFrom === 'string';
  return stableJson({
    u: u.id, d: ctx.deviceRowId, i: itemId, m: req.mediaId ?? null, a: req.audioStreamIndex ?? null, s: req.subtitleStreamIndex ?? null,
    b: !!req.burnSubtitles, f: !!req.forceTranscode, p: req.deviceProfile ?? null, bw: bandwidthBucket(req.measuredBandwidth), ad: !!req.adaptive,
    ap: req.audioProcessing ?? null, fap: !!req.forceAudioProcessing, sf: req.subtitleFormats ?? null, pv: !!req.preview, l: isLocal,
    ka: req.keepAudioCodecs ?? null,
    // Where the track numbers are from says nothing without a number: a prepared start still fits Play.
    tf: follows ? (hasTrackNumber(req) ? req.tracksFrom : 'none') : undefined, ss: req.subtitleShown, ft: follows && req.fullTimeline ? true : undefined,
    // User-level inputs of the decision: a changed preference or permission must not reuse an old plan.
    ut: u.allowTranscode, ub: u.preferences.maxBitrate ?? null, ul: u.preferences.audioLanguage ?? null,
    ul2: u.preferences.secondaryAudioLanguage ?? null, um: u.preferences.subtitleMode ?? null, us: u.preferences.subtitleLanguage ?? null,
    us2: u.preferences.secondarySubtitleLanguage ?? null,
  });
}

const hasTrackNumber = (req: PlaybackRequest) => req.audioStreamIndex != null || req.subtitleStreamIndex != null || req.subtitleShown != null;

const mediaSignature = (r: Row | undefined) =>
  r ? `${r.mtime ?? ''}|${r.size ?? ''}|${r.probed_at ?? ''}|${r.video_range ?? ''}|${r.audio ?? ''}|${r.subs ?? ''}` : '';

const PLAN_TTL_MS = 60_000;
/** Decisions cached by prepare / start. Invalid once the settings change or the file is rescanned (new probe data). */
export const planCache = new PlanCache<PlaybackPlan>({
  ttlMs: PLAN_TTL_MS,
  maxEntries: 500,
  validate: (p) => p.settings === getSettings()
    && mediaSignature(db.get('SELECT mtime, size, probed_at, video_range, audio, subs FROM media WHERE id = ?', p.media.id)) === p.mediaSig,
});
// (They have a codec for the cards that were there to make it, and for the computers that took films.)
onCardChange(() => void planCache.invalidate());
onHelperChange(() => void planCache.invalidate());

/** What a request gets from one file of a title. */
type FilePlan = Omit<PlaybackPlan, 'key' | 'itemId' | 'preview' | 'isLocal' | 'caps' | 'choice' | 'leftOut' | 'mainFile' | 'numbers' | 'settings' | 'mediaSig'> & {
  /** The wanted track this file has no match for: the viewer's settings chose another one. */
  missing: NotUsed | null;
  /** The decision without the measured connection speed. */
  atFullSpeed: () => Decision;
};

/**
 * Bring `row` up to date with a file that has changed on disk since its last scan (scanner.ts rereadChanged). Returns
 * the row as it was, for the track numbers an app read from it; null when nothing changed.
 */
async function catchUp(row: Row, now: fs.Stats | null): Promise<Row | null> {
  if (!now || !(await rereadChanged(row, now))) return null;
  const old = { ...row };
  Object.assign(row, db.get('SELECT * FROM media WHERE id = ?', row.id));
  return old;
}

type TrackNumbers = Pick<PlaybackRequest, 'audioStreamIndex' | 'subtitleStreamIndex' | 'subtitleShown'>;

/** The track numbers of a request, read from `old`, as those of the same tracks in `now`. One that is gone is not named: the viewer's settings choose. */
function renumbered(req: PlaybackRequest, old: Row, now: Row): TrackNumbers {
  const at = <T extends { index: number }>(n: number | null | undefined, from: string, to: string, match: (from: T, to: T[]) => T | null) => {
    const track = n == null ? undefined : parseJson<T[]>(from, []).find((t) => t.index === n);
    return track ? match(track, parseJson<T[]>(to, []))?.index : n ?? undefined;
  };
  const subtitle = (n: number | null | undefined) => (n === null ? null : at<RawSub>(n, old.subs, now.subs, (from, to) =>
    // (Files next to the film keep their numbers.)
    to.find((t) => from.external && t.index === from.index) ?? matchSubtitle(from, to)));
  return {
    audioStreamIndex: at<AudioStream>(req.audioStreamIndex, old.audio, now.audio, matchAudio),
    subtitleStreamIndex: subtitle(req.subtitleStreamIndex), subtitleShown: subtitle(req.subtitleShown),
  };
}

/** Read what the scanner didn't store about a file, once: `row` and the database are brought up to date. */
async function refreshProbes(item: Item, mediaRow: Row) {
  // IPTV (Xtream) films and episodes are stored without probing: probe the URL once, on first play. Without it the
  // film was taken for audio-only (its video dropped) and, with no duration, got a one-segment playlist.
  if (mediaRow.remote_url && !mediaRow.path && !mediaRow.video_codec && (item.type === 'movie' || item.type === 'episode')) {
    try {
      const pr = await probe(ffmpegInput(mediaRow)!, undefined, remoteInputArgs(mediaRow).slice(0, 2), 20000);
      db.run(`UPDATE media SET video_codec = ?, width = ?, height = ?, bitrate = ?, hdr = ?, video_range = ?, audio = ?, subs = ?,
        duration_ms = COALESCE(?, duration_ms), container = COALESCE(?, container), probed_at = ? WHERE id = ?`,
        pr.videoCodec ?? null, pr.width ?? null, pr.height ?? null, pr.bitrate ?? null, pr.hdr ? 1 : 0, pr.videoRange ? JSON.stringify(pr.videoRange) : null,
        JSON.stringify(pr.audio ?? []), JSON.stringify(pr.subs ?? []), pr.durationMs ?? null, pr.container ?? null, new Date().toISOString(), mediaRow.id);
      Object.assign(mediaRow, db.get('SELECT * FROM media WHERE id = ?', mediaRow.id));
    } catch (e) {
      log.warn(`Could not probe ${item.title} from its provider: ${(e as Error).message}`);
    }
  }
  // Files scanned before HDR detection: identify the HDR format now (one quick ffprobe, stored for next time).
  if (mediaRow.hdr && mediaRow.video_range == null && mediaRow.path) {
    try {
      const vr = await refreshVideoRange(mediaRow.id);
      if (vr) mediaRow.video_range = JSON.stringify(vr);
      else throw new Error('no video stream');
    } catch {
      // Keep the plain HDR flag, and mark the file as probed (as the backfill task does) so it isn't probed on every play.
      db.run("UPDATE media SET video_range = 'null' WHERE id = ? AND video_range IS NULL", mediaRow.id);
      mediaRow.video_range = 'null';
    }
  }
  // Files scanned before audio-format detection: read profiles / layouts / Atmos flags now (one quick ffprobe, stored).
  if (item.type !== 'track' && mediaRow.path && mediaRow.video_codec !== null && parseJson<AudioStream[]>(mediaRow.audio, []).some((a) => a.formatLabel === undefined)) {
    try {
      const streams = await refreshAudioStreams(mediaRow.id);
      if (streams) mediaRow.audio = JSON.stringify(streams);
    } catch {
      /* keep what was stored */
    }
  }
}

/** The sound track to start with: preferred languages (primary, secondary; 'original' = the title's own) → default. */
export const usualAudio = (ctx: AuthContext, item: Item, streams: AudioStream[]): AudioStream | null =>
  pickAudio(streams, ctx.user.preferences, originalLanguageOf(item)) ?? streams.find((a) => a.default) ?? streams[0] ?? null;

/** The subtitles this app draws itself, and those it needs burned in. A bitmap track with an OCR'd text copy is shown as text (Server settings → Subtitles). */
const subtitlesFor = (query: string, mediaId: string, rawSubs: RawSub[], req: PlaybackRequest) =>
  subtitleTrackList(query, mediaId, rawSubs, req.subtitleFormats, { preferOcr: getSettings().subtitles?.ocr?.preferOverBurnIn !== false });

/** The tracks an app that sends `tracksFrom` is to get, each with the file it was found in; other files need one like it. */
interface WantedTracks {
  audio: { file: string; track: AudioStream } | null;
  /** Null: off. `burn`: the number to burn in, to be found among all subtitles of a file, not only those the app draws. */
  subtitle: { file: string; track: Pick<SubtitleStream, 'index' | 'language' | 'title' | 'forced'>; burn: boolean } | null;
}

/** `from`: the file the request's track numbers were read from. What they don't say, the viewer's settings choose in `base`. */
function wantedTracks(ctx: AuthContext, item: Item, req: PlaybackRequest, base: Row, from: Row | null): WantedTracks {
  const picked = req.audioStreamIndex != null ? parseJson<AudioStream[]>(from?.audio, []).find((a) => a.index === req.audioStreamIndex) : undefined;
  const usual = picked ? null : usualAudio(ctx, item, mediaRowToSource(base).audioStreams);
  const audio: WantedTracks['audio'] = picked ? { file: from!.id, track: picked } : usual && { file: base.id, track: usual };

  const burn = req.subtitleStreamIndex != null;
  if (!burn && req.subtitleShown === null) return { audio, subtitle: null };
  const number = burn ? req.subtitleStreamIndex : req.subtitleShown;
  const shown = number != null ? parseJson<RawSub[]>(from?.subs, []).find((t) => t.index === number) : undefined;
  if (shown) return { audio, subtitle: { file: from!.id, track: shown, burn } };
  const rules = pickSubtitle(subtitlesFor('', base.id, parseJson<RawSub[]>(base.subs, []), req).tracks, ctx.user.preferences, audio?.track.language);
  return { audio, subtitle: rules && { file: base.id, track: rules, burn: false } };
}

/** The wanted tracks as numbers of one file. `burn`: what `subtitleStreamIndex` means there. */
function tracksIn(ctx: AuthContext, item: Item, media: MediaSource, rawSubs: RawSub[], wanted: WantedTracks, req: PlaybackRequest) {
  const find = <T extends { index: number }, F extends { index: number }>(w: { file: string; track: F }, tracks: T[], match: (from: F, to: T[]) => T | null) =>
    (w.file === media.id ? tracks.find((t) => t.index === w.track.index) : match(w.track, tracks)) ?? null;
  const audio = wanted.audio && find(wanted.audio, media.audioStreams, matchAudio);
  const drawn = subtitlesFor('', media.id, rawSubs, req).tracks;
  const sub = wanted.subtitle && find(wanted.subtitle, wanted.subtitle.burn ? rawSubs : drawn, matchSubtitle<RawSub | (typeof drawn)[number]>);
  const missing: NotUsed | null = wanted.audio && !audio ? { why: 'audio' } : wanted.subtitle && !sub ? { why: 'subtitle' } : null;
  const heard = audio ?? usualAudio(ctx, item, media.audioStreams);
  const shown = wanted.subtitle && !sub ? pickSubtitle(drawn, ctx.user.preferences, heard?.language) : sub;
  return { audio: heard, burn: wanted.subtitle?.burn ? sub?.index : null, subtitleIndex: shown?.index ?? null, missing };
}

/**
 * The playback decision and the job options for one file of a title. `wanted` null: the track numbers of the request are
 * this file's own (apps that don't send `tracksFrom`).
 */
async function planFile(ctx: AuthContext, item: Item, mediaRow: Row, req: PlaybackRequest, caps: PlaybackPlan['caps'], wanted: WantedTracks | null): Promise<FilePlan> {
  const media = mediaRowToSource(mediaRow);
  const rawSubs = parseJson<RawSub[]>(mediaRow.subs, []);
  const prefs = ctx.user.preferences;
  const preview = !!req.preview;
  const { audio, burn, subtitleIndex, missing } = wanted ? tracksIn(ctx, item, media, rawSubs, wanted, req) : {
    audio: (req.audioStreamIndex != null ? media.audioStreams.find((a) => a.index === req.audioStreamIndex) : null) ?? usualAudio(ctx, item, media.audioStreams),
    burn: req.subtitleStreamIndex, subtitleIndex: null, missing: null,
  };
  // Image-based subtitles can only be shown by burning them in.
  const effectiveBurn = burn != null ? rawSubs.find((s) => s.index === burn && (req.burnSubtitles || !TEXT_SUB_CODECS.has(s.codec))) ?? null : null;

  // A provider film that could not be probed is still a film: never drop its video for want of a codec name.
  const isAudioOnly = item.type === 'track' || (!media.videoCodec && !(mediaRow.remote_url && (item.type === 'movie' || item.type === 'episode')));
  const decideProfile = Number.isFinite(caps.decisionKbps) ? { ...(req.deviceProfile ?? {}), maxBitrate: Math.round(caps.decisionKbps) } : req.deviceProfile;
  // Real Dolby Vision through a remux depends on this FFmpeg build (checked once, ~100 ms; dovi.ts).
  if (media.videoRange?.dolbyVision && req.deviceProfile?.videoRange?.dolbyVision) await doviMuxSupported().catch(() => false);
  const audioProcessing = req.audioProcessing ? normalizeComforts(req.audioProcessing) : null;
  const decideOpts = {
    audio, burnSubs: !!effectiveBurn, forceTranscode: !!req.forceTranscode, allowTranscode: ctx.user.allowTranscode,
    userMaxBitrate: prefs.maxBitrate, isAudioOnly, audioProcessing, forceAudioProcessing: !!req.forceAudioProcessing,
    keepAudioCodecs: req.keepAudioCodecs,
  };
  const decision = decide(media, decideProfile, decideOpts);
  const atFullSpeed = () => decide(media, Number.isFinite(caps.capKbps) ? { ...(req.deviceProfile ?? {}), maxBitrate: caps.capKbps } : req.deviceProfile, decideOpts);
  // Transcoding only because of measured bandwidth (without it: direct play or remux)? Then the client may go back up.
  const bandwidthLimited = decision.method === 'transcode' && caps.bandwidthLimited && !!media.bitrate && media.bitrate > caps.decisionKbps
    && atFullSpeed().method !== 'transcode';

  let opts: TranscodeOptions | null = null;
  let ladder: HlsRendition[] = [];
  let startRendition: number | null = null;
  if (decision.method !== 'direct') {
    const p = { ...DEFAULT_PROFILE, ...(req.deviceProfile ?? {}) };
    // Adaptive (multi-rendition) transcodes let the player climb to the hard cap; single-variant streams start at the measured fit.
    const adaptive = decision.method === 'transcode' && !!req.adaptive && streamingSettings().adaptive && !isAudioOnly && !preview && !!media.durationMs;
    const maxBitrate = adaptive ? caps.capKbps : caps.decisionKbps;
    const target = Math.min(Number.isFinite(maxBitrate) ? maxBitrate : getSettings().transcoding.defaultBitrate, media.bitrate ? Math.max(media.bitrate, 1500) : Infinity, getSettings().transcoding.defaultBitrate * 4);
    opts = {
      // Always encode against the full timeline (segments are produced on demand),
      // the client seeks to startMs. This keeps PTS == playlist time for every player.
      input: ffmpegInput(mediaRow)!, inputArgs: mediaRow.remote_url ? remoteInputArgs(mediaRow) : [], startSec: 0, durationSec: media.durationMs ? media.durationMs / 1000 : null,
      mode: decision.method === 'remux' ? 'remux' : 'transcode',
      audioIndex: audio?.index ?? null, audioCopy: decision.audioCopy, videoCopy: decision.videoCopy,
      bitrate: Math.round(target), maxHeight: outputMaxHeight(p, media.width, media.height), sourceHeight: media.height, sourceWidth: media.width, sourceKbps: media.bitrate,
      // Decoding Dolby Vision 8.2 / 9 gives its SDR base layer: nothing to tone-map.
      // Frame rate (GOP, H.264 level), Dolby Vision profile (tone-map choice) and field order (deinterlacing).
      videoRange: media.videoRange ?? null,
      sourceCodec: media.videoCodec, hdr: media.hdr && !(media.videoRange?.dolbyVision && media.videoRange.fallback === 'sdr'), audioChannels: audio?.channels, hasVideo: !isAudioOnly,
      burnSubtitle: effectiveBurn
        ? effectiveBurn.external
          ? { kind: 'external', file: effectiveBurn.path ? utf8Sidecar(effectiveBurn.path, effectiveBurn.language ?? null) : effectiveBurn.path }
          : TEXT_SUB_CODECS.has(effectiveBurn.codec)
            ? { kind: 'embedded-text', relIndex: rawSubs.filter((s) => !s.external).findIndex((s) => s.index === effectiveBurn.index) }
            : { kind: 'embedded-image', streamIndex: effectiveBurn.index }
        : null,
    };
    opts.selection = { operation: 'playback', userId: ctx.user.parentUserId ?? ctx.user.id, libraryId: item.libraryId ?? null };
    if (!decision.videoCopy && !isAudioOnly) opts.videoCodec = transcodeCodecFor(req.deviceProfile, opts, req.headerPerPart === true);
    if (decision.toneMap !== undefined) opts.toneMap = decision.toneMap;
    if (decision.videoCopy && decision.videoBsf) opts.videoBsf = decision.videoBsf;
    if (decision.videoCopy && decision.dolbyVision) {
      opts.dolbyVision = {
        ...decision.dolbyVision, style: doviCodecStyle(req.deviceProfile?.player),
        bandwidthKbps: media.bitrate ?? null, width: media.width, height: media.height, frameRate: media.videoRange?.frameRate ?? null,
      };
    }
    if (decision.audio) opts.audioPlan = decision.audio;
    ladder = adaptive
      ? buildLadder({ sourceWidth: media.width, sourceHeight: media.height, sourceKbps: media.bitrate, capKbps: caps.capKbps, maxHeight: opts.maxHeight, audioKbps: decision.audio?.bitrateKbps ?? (opts.audioCopy ? 320 : (audio?.channels ?? 2) > 2 ? 384 : 192) })
      : [];
    if (ladder.length > 1) startRendition = pickStartRendition(ladder, req.measuredBandwidth);
  }
  return { mediaRow, media, rawSubs, audio, effectiveBurn, subtitleIndex, isAudioOnly, decision, bandwidthLimited, opts, ladder, startRendition, missing, atFullSpeed };
}

const pictureOf = (d: Decision): Assessed['picture'] => (!d.videoCopy ? 'converted' : d.reasons.includes(NOT_PERMITTED) ? 'refused' : 'kept');

/** The size of the picture that leaves the server: what a conversion really makes, not just the screen's limit. */
function outputSize({ decision, media, opts, ladder }: FilePlan): { width: number | null; height: number | null } {
  if (decision.method !== 'transcode' || !opts) return media;
  if (ladder.length > 1) return ladder[0];
  const height = targetHeight(opts.bitrate, media.height, opts.maxHeight);
  return { width: height && media.width && media.height ? Math.round((height * media.width) / media.height) : null, height };
}

/** Whether the segment folder has room for a file repackaged from a position to its end. */
type Room = (media: MediaSource, startMs: number) => boolean;

/**
 * The room for this device's next start. What that start frees doesn't count as used: it takes the prepared job over or
 * removes it, and ends what the device is playing. A session that has just ended (a player often does so right before the
 * next start) still has its folder for a moment.
 */
function roomFor(ctx: AuthContext): Room {
  let free: number | null = null;
  let freed: number | null = null;
  const countFreed = () => {
    const playing = [...replacedSessionIds(ctx.deviceRowId)].map((id) => sessions.get(id)?.job);
    const prepared = warmSlots.entries().find((e) => e.device === ctx.deviceRowId)?.job.spawned.job;
    const dirs = new Set([...playing, prepared].flatMap((job) => job?.dir ?? []).concat(dirsBeingRemoved()));
    return [...dirs].reduce((n, dir) => n + dirBytes(dir), 0);
  };
  return (media, startMs) => {
    const needed = media.size * (media.durationMs ? Math.max(0, 1 - startMs / media.durationMs) : 1);
    free ??= freeSpace.bytes(config.transcodeDir);
    // Counted once, and only when it matters: a repackaged film is thousands of files.
    return free >= needed || free + (freed ??= countFreed()) >= needed;
  };
}

/** The facts chooseFile compares. */
function assess(f: FilePlan, order: number, req: PlaybackRequest, startMs: number, room: Room): Assessed {
  const { media, decision, audio } = f;
  const picture = pictureOf(decision);
  const out = outputSize(f);
  const hdr = outputRange(media.videoRange, media.hdr, decision.range?.delivery ?? 'sdr') !== 'sdr';
  return {
    id: media.id, order, sizeClass: sizeClass(media.width, media.height), bitrate: media.bitrate ?? 0, method: decision.method as Assessed['method'], picture,
    hdrShown: hdr && picture === 'kept' && !!req.deviceProfile?.videoRange,
    sourceHdr: media.hdr && !(media.videoRange?.dolbyVision && media.videoRange.fallback === 'sdr'),
    out: { sizeClass: sizeClass(out.width, out.height), hdr },
    channels: !audio ? 0 : decision.audioCopy ? copiedChannels(audio, req.deviceProfile) : decision.audio?.channels ?? audio.channels,
    objects: decision.audio?.objects === 'kept', tracks: f.missing,
    space: decision.method !== 'remux' || room(media, startMs),
  };
}

/** Why a file can't stand in for the main one, whatever the device plays (null: it can). */
async function unusable(main: Row, row: Row): Promise<NotUsed | null> {
  const other = interchangeable(main as CopyRow, row as CopyRow);
  if (other) return other;
  if (row.size === 0 || !row.video_codec) return { why: 'unread' };
  const now = await lookAt(row.path);
  if (!now) return { why: 'missing' };
  // Another film may have taken its place.
  return (await catchUp(row, now)) ? interchangeable(main as CopyRow, row as CopyRow) : null;
}

/** How long a start still waits for the disks of other copies when one that needs no converting is ready. */
const OTHER_COPIES_WAIT_MS = 1000;

/** The file to play when the request names none: the main one, or an equal copy that spares the server converting it (fileChoice.ts). */
async function chooseCopy(ctx: AuthContext, item: Item, main: FilePlan, req: PlaybackRequest, caps: PlaybackPlan['caps'], wanted: WantedTracks, from: string | null): Promise<{ file: FilePlan; choice: FileChoice; leftOut: PlaybackPlan['leftOut'] }> {
  const o = { byHand4k: !req.adaptive && (req.deviceProfile?.maxBitrate ?? 0) > 20_000, from };
  const startMs = Math.max(0, req.startMs ?? item.userData.positionMs ?? 0);
  const room = roomFor(ctx);
  const self = assess(main, 0, req, startMs, room);
  // Nothing to gain: the copies aren't even looked for on their disks.
  if (self.picture === 'kept' && !self.tracks) return { file: main, choice: chooseFile(self, [], o), leftOut: [] };

  // A main file that lacks nothing but the tracks gives way to the copy they came from, not to another one.
  const rows = db.all('SELECT * FROM media WHERE item_id = ? AND id != ? ORDER BY COALESCE(width,0) DESC', item.id, main.media.id)
    .filter((r) => self.picture !== 'kept' || r.id === from);
  // A copy counts as missing until its disk has answered.
  const looks: { ruledOut: NotUsed | null; plan: FilePlan | null }[] = rows.map(() => ({ ruledOut: { why: 'missing' }, plan: null }));
  await new Promise<void>((done, failed) => {
    Promise.all(rows.map(async (row, i) => {
      const ruledOut = await unusable(main.mediaRow, row);
      const plan = ruledOut ? null : await planFile(ctx, item, row, req, caps, wanted);
      looks[i] = { ruledOut, plan };
      const rule = plan && chooseFile(self, [assess(plan, i + 1, req, startMs, room)], o).rule;
      if (rule === 'tracks') done();
      else if (rule === 3) setTimeout(done, OTHER_COPIES_WAIT_MS).unref();
    })).then(() => done(), failed);
  });
  // What answers from here on is too late for this start.
  const ruledOut = looks.map((l) => l.ruledOut);
  // The copy that is playing counts wherever it stands: the main file may lack its tracks.
  const copies = looks.flatMap(({ plan }, i) => (plan ? [{ row: rows[i], order: i + 1, plan }] : [])).filter((c, n) => n < MAX_COPIES || c.row.id === from);
  const upToDate = new Set<string>([main.media.id]);
  for (;;) {
    const assessed = copies.map((c) => assess(c.plan, c.order, req, startMs, room));
    const choice = chooseFile(self, assessed, o);
    const copy = copies.find((c) => c.plan.media.id === choice.id);
    if (!upToDate.has(choice.id) && copy) {
      // Decided on what the scanner stored: read the rest before playing this copy, and look again.
      upToDate.add(choice.id);
      await refreshProbes(item, copy.row);
      copy.plan = await planFile(ctx, item, copy.row, req, caps, wanted);
      continue;
    }
    if (choice.rule === 6) {
      choice.notUsed = rows.flatMap((r, i) => {
        const why = ruledOut[i] ?? choice.notUsed.find((n) => n.id === r.id)?.why;
        return why ? [{ id: r.id as string, why }] : [];
      });
    }
    const file = copy?.plan ?? main;
    const names = [versionLabel(file.media), versionLabel(main.media)];
    const why = choice.rule === 3 ? `Playing the ${names[0]} version: the ${names[1]} file would need converting`
      : choice.rule === 5 ? `Converting the ${names[0]} version: the ${names[1]} file takes more work` : null;
    if (why) file.decision = { ...file.decision, reasons: [why, ...file.decision.reasons] };
    const leftOut = choice.rule !== 5 && choice.rule !== 6 ? [] : [
      ...copies.filter((_, n) => !assessed[n].space).map(({ row }) => ({ row, silent: false })),
      ...rows.filter((r, i) => ruledOut[i]?.why === 'missing' && diskSilent(r.path)).map((row) => ({ row, silent: true })),
    ];
    return { file, choice, leftOut };
  }
}

/** Run the playback decision for a request (lazy probes included). No session, job or history: see startPlayback. */
async function planPlayback(ctx: AuthContext, itemId: string, req: PlaybackRequest, remoteAddr: string | null, key?: string): Promise<PlaybackPlan> {
  const item = getItem(ctx.user, itemId, true);
  const preview = !!req.preview;
  if (preview && !(item.type === 'video' && item.parentId && item.extraType === 'trailer')) throw badRequest('Previews are only available for trailers');
  if (!item.media?.length) {
    if (item.type === 'show' || item.type === 'season') {
      // Play the next-up/first episode of a container.
      throw badRequest('Choose an episode to play');
    }
    throw notFound('No playable media for this item');
  }
  // An app that says where its track numbers are from can play another file than the main one. Every other app gets
  // exactly the file it names, else the main (widest) one.
  const follows = typeof req.tracksFrom === 'string' && !preview && (item.type === 'movie' || item.type === 'episode' || item.type === 'video');
  const fileOf = (id: string | null | undefined) => (id ? db.get('SELECT * FROM media WHERE id = ? AND item_id = ?', id, itemId) : undefined);
  const mainRow = () => db.get('SELECT * FROM media WHERE item_id = ? ORDER BY COALESCE(width,0) DESC LIMIT 1', itemId);
  const named = fileOf(req.mediaId);
  // A named file that is gone (rescanned, deleted): such an app carries on with what a new start would play.
  const mediaRow = named ?? (req.mediaId && !follows ? undefined : mainRow());
  if (!mediaRow) throw notFound('Media not found');
  if (item.type === 'photo') throw badRequest('Photos are not playable');
  const old = mediaRow.path && !mediaRow.remote_url ? await catchUp(mediaRow, await lookAt(mediaRow.path)) : null;
  const numbers = old && (!follows || req.tracksFrom === 'none' || req.tracksFrom === mediaRow.id) ? renumbered(req, old, mediaRow) : null;
  if (numbers) req = { ...req, ...numbers };
  // Empty or unreadable local files (ffprobe failed at scan time): say so instead of handing the player a broken stream.
  if (mediaRow.path && !mediaRow.remote_url && (mediaRow.size === 0 || (!mediaRow.probed_at && !mediaRow.video_codec && !parseJson<unknown[]>(mediaRow.audio, []).length))) {
    throw new HttpError(422, 'This file could not be read. It may be damaged or still being copied; rescan the library once it is complete.', 'unreadable_media');
  }
  // Bitrate limits: device profile, user preference, the remote cap (non-LAN clients) and — for the direct-play
  // decision only — the client's measured bandwidth (abr.ts). LAN clients are unlimited unless they measured otherwise.
  const isLocal = !!remoteAddr && isLocalAddress(remoteAddr);
  const caps = bitrateCaps({ profileMax: req.deviceProfile?.maxBitrate, userMax: ctx.user.preferences.maxBitrate, isLocal, measuredKbps: req.measuredBandwidth, remoteMax: streamingSettings().remoteMaxBitrate });
  await refreshProbes(item, mediaRow);

  let file: FilePlan;
  let choice: FileChoice | null = null;
  let leftOut: PlaybackPlan['leftOut'] = [];
  let mainFile: PlaybackInfo['mainFile'];
  if (!follows) file = await planFile(ctx, item, mediaRow, req, caps, null);
  else {
    const from = hasTrackNumber(req) ? fileOf(req.tracksFrom === 'none' ? mediaRow.id : req.tracksFrom) ?? null : null;
    const wanted = wantedTracks(ctx, item, req, mediaRow, from);
    file = await planFile(ctx, item, mediaRow, req, caps, wanted);
    const main = named ? mainRow()! : mediaRow;
    const mainPlan = main.id === mediaRow.id ? file : await planFile(ctx, item, main, req, caps, wanted);
    // A provider's file, a request that must convert and a player that seeks by itself (Jellyfin apps) keep the main file.
    if (!named && !req.forceTranscode && !req.fullTimeline && main.path && !main.remote_url) {
      ({ file, choice, leftOut } = await chooseCopy(ctx, item, mainPlan, req, caps, wanted, from?.id ?? null));
    }
    mainFile = {
      mediaId: main.id, bitrate: mainPlan.media.bitrate,
      speedOnly: file !== mainPlan && !mainPlan.missing && !!mainPlan.media.videoCodec && pictureOf(mainPlan.atFullSpeed()) === 'kept',
    };
  }
  const { missing: _missing, atFullSpeed: _atFullSpeed, ...plan } = file;
  return {
    ...plan, key: key ?? playbackPlanKey(ctx, itemId, req, isLocal), itemId, preview, isLocal, caps, choice, leftOut, mainFile, numbers,
    settings: getSettings(), mediaSig: mediaSignature(plan.mediaRow),
  };
}

/** Where a request starts: its own position, else where the viewer left off. */
const startOf = (ctx: AuthContext, itemId: string, req: PlaybackRequest): number =>
  Math.max(0, req.startMs ?? db.get<{ position_ms: number }>('SELECT position_ms FROM user_data WHERE user_id = ? AND item_id = ?', ctx.user.id, itemId)?.position_ms ?? 0);

/** Whether a cached choice of a file could come out differently now: the start position isn't part of the key, and disks wake up. */
function choiceOutdated(ctx: AuthContext, plan: PlaybackPlan, req: PlaybackRequest): boolean {
  const repackaged = plan.choice?.rule === 3 && plan.decision.method === 'remux';
  if (!repackaged && !plan.leftOut.length) return false;
  const room = roomFor(ctx);
  const startMs = startOf(ctx, plan.itemId, req);
  if (repackaged) return !room(plan.media, startMs);
  return plan.leftOut.some(({ row, silent }) => (silent ? !diskSilent(row.path) : room(mediaRowToSource(row), startMs)));
}

/** The cached plan for this request, or a fresh one (then cached). */
async function resolvePlan(ctx: AuthContext, itemId: string, req: PlaybackRequest, remoteAddr: string | null): Promise<{ plan: PlaybackPlan; cached: boolean }> {
  const isLocal = !!remoteAddr && isLocalAddress(remoteAddr);
  const key = playbackPlanKey(ctx, itemId, req, isLocal);
  const hit = planCache.get(key);
  if (hit && !choiceOutdated(ctx, hit, req)) return { plan: hit, cached: true };
  const plan = await planPlayback(ctx, itemId, req, remoteAddr, key);
  planCache.set(key, plan);
  return { plan, cached: false };
}

/* ---------------------------- job spawning --------------------------- */

interface SpawnedJob {
  job: TranscodeJob;
  abr: RenditionManager | null;
  /** Session the adaptive manager reports rendition switches to (set once the session exists). */
  holder: { s: PlaySession | null };
  startSegment: number;
  /** Media position (ms) that HLS timeline 0 corresponds to (non-zero for mid-file remuxes). */
  streamStartMs: number;
  /** The qualities its player can choose from, without those that are too much for the machine that converts it, and the one it starts with. */
  ladder: HlsRendition[];
  startRendition: number | null;
  /** For the viewer: that it begins with a smaller picture for that reason. */
  note: string | null;
}

/**
 * A plan whose file ends sooner than it says, with the length an earlier conversion has found (filmEnd): the film then
 * simply ends there. Any other plan as it is. (Plans are kept for a while, so not when it is made.) Can wait for the
 * file's disk, so it comes before anything is decided on what else is playing.
 */
async function withRealEnd(plan: PlaybackPlan): Promise<PlaybackPlan> {
  const end = plan.decision.method === 'transcode' && plan.opts?.durationSec ? await filmEndNow(plan.opts.input) : null;
  return end !== null && end < plan.opts!.durationSec! ? { ...plan, opts: { ...plan.opts!, durationSec: end }, realEnd: end } : plan;
}

/** The part a conversion starts at: the one that holds the position, the last one at most. */
function startPart(plan: PlaybackPlan, startMs: number, segmentSeconds: number): number {
  if (plan.decision.method !== 'transcode' || startMs <= 0) return 0;
  const last = plan.opts?.durationSec ? Math.ceil(plan.opts.durationSec / segmentSeconds) - 1 : Infinity;
  return Math.max(0, Math.min(Math.floor(startMs / 1000 / segmentSeconds), last));
}

/**
 * Whose film a conversion will be. When Play takes over a prepared one, the player can be another than was thought (startInTurn).
 * In Auto the player stays in charge of the size, also of a film in one quality: it changes that itself then, by starting again.
 */
const filmFor = (ctx: AuthContext, req: PlaybackRequest | PlaybackPrepareRequest): FilmFor => ({
  viewer: ctx.deviceRowId, handCounts: !req.adaptive || ctx.device.platform === 'web', midFilm: req.midFilmSize === true && !req.adaptive,
  headerPerPart: req.headerPerPart === true,
  hand: new FilmInHand(getSettings().transcoding.segmentSeconds * 1000, filmTiming.now()),
});

/** What a conversion is asked for. (In a copy: the plan is kept for the next start. Sound alone and muted trailer previews are nobody's film.) */
const optionsFor = (plan: PlaybackPlan, who: FilmFor): TranscodeOptions => (isFilm(plan.opts!) && !plan.isAudioOnly && !plan.preview ? { ...plan.opts!, film: who } : plan.opts!);

/** What this device is playing ends with a start, so it doesn't count when the machine is chosen. (With a prepared one it ends at Play: preparePlayback.) */
const replacedBy = (plan: PlaybackPlan, device: string) => leftBehind(device, { preview: !!plan.preview });

/**
 * What a film begins with, at the machine that was chosen for it (`opts.chain`) and with as many running as there would be: earlier ones may have
 * shown that this is too much for that device (keepUp.ts speedMemory). Here and not in the plan, which is kept for later
 * starts, and by which Play finds what was prepared.
 */
function levelFor(plan: PlaybackPlan, opts: TranscodeOptions, id: string, leaving: Leaving): { opts: TranscodeOptions } & Pick<SpawnedJob, 'ladder' | 'startRendition' | 'note'> {
  const { ladder, startRendition } = plan;
  const asPlanned = { opts, ladder, startRendition, note: null };
  const target = opts.film && conversionTest.keepUp ? opts.chain?.[0] : undefined;
  if (!target) return asPlanned;
  const kind = workKind(opts, target.hw, target.codec);
  const { running } = conversionsOn(target.physicalKey, opts.film!, leaving.ending);
  // Where everybody was asked, a size that was learned more than a week ago is why the film is there again (placing.ts needsSmaller): to show whether it
  // needs that still. (By a list it holds until a film has plenty to spare, as ever.)
  if (goesByRule(opts)) speedMemory.forgetSizes(target.physicalKey, kind, againTiming.speedMs);
  const { faster: needsFaster, height } = speedMemory.level(target.physicalKey, kind, running);
  const faster = needsFaster && !isAsFast(opts.preset ?? getSettings().transcoding.preset);
  const source = { width: opts.sourceWidth, height: opts.sourceHeight };
  const cut = ladder.length > 1 ? cutToSize(ladder, height, source) : null;
  const own = ladder.length > 1 ? null : targetHeight(opts.bitrate, opts.sourceHeight, opts.maxHeight);
  const smaller = cut ? cut.begins : own ? beginning(height, own, source) : null;
  if (!faster && !smaller) return asPlanned;
  log.debug(`Conversion ${id}: begins ${[faster && `with ${FASTER_PRESET}`, smaller && `no larger than ${smaller.size}`].filter(Boolean).join(' and ')} (${workText(target.physicalKey, kind, running)})`);
  // A player in Auto whose connection only allows a smaller one begins with that, as ever, and there is nothing to say.
  const startsLower = !!cut && !cut.ladder.some((r) => r.id === startRendition);
  const tooSlowAt = target.workerId ? workerName(target.workerId) : undefined;
  return {
    opts: { ...opts, ...(faster ? { faster, tooSlowAt } : {}), ...(smaller ? { smaller } : {}) },
    ladder: cut?.ladder ?? ladder, startRendition: startsLower ? cut!.ladder[0].id : startRendition,
    note: startsLower ? filmNotes.startsSmaller(cut!.begins, tooSlowAt, [cut!.above.label, cut!.ladder[0].label]) : smaller && !cut ? filmNotes.startsSmaller(smaller, tooSlowAt) : null,
  };
}

/** `chosen`: who makes it (chooseMachine), and the form that comes of it; null: there is no picture to convert. */
function spawnJob(plan: PlaybackPlan, startMs: number, who: FilmFor, chosen: Chosen | null, id: string): SpawnedJob {
  const planned = optionsFor(plan, who);
  if (chosen) noteChoice(id, chosen.chain[0], planned, chosen.why, chosen.place);
  const { opts, ladder, startRendition, note } = levelFor(plan, chosen ? { ...planned, form: chosen.form, chain: chosen.chain } : planned, id, replacedBy(plan, who.viewer));
  const holder: { s: PlaySession | null } = { s: null };
  if (plan.ladder.length > 1) {
    const startSegment = startPart(plan, startMs, getSettings().transcoding.segmentSeconds);
    const abr = createRenditionManager(id, opts, ladder, startRendition ?? ladder[0].id, startSegment, {
      masterAudio: masterAudioFor(plan.decision.audio, plan.audio),
      onActiveChange: (j) => {
        if (!holder.s) return;
        holder.s.job = j as TranscodeJob;
        follow(holder.s, holder.s.job);
        broadcastSessions();
      },
    });
    return { job: abr.activeJob as TranscodeJob, abr, holder, startSegment, streamStartMs: 0, ladder, startRendition, note };
  }
  const isRemuxResume = plan.decision.method === 'remux' && startMs > 0;
  // Remux writes a growing EVENT playlist starting from ffmpeg's startSec. Seeking to 0s and letting the player jump
  // to startMs fails because the EVENT playlist only has ~4-8 s at start; start ffmpeg at startMs and report streamStartMs.
  const jobOpts = isRemuxResume ? { ...opts, startSec: startMs / 1000 } : opts;
  const job = new TranscodeJob(id, jobOpts);
  const startSegment = startPart(plan, startMs, job.segmentSeconds);
  job.start(startSegment);
  return { job, abr: null, holder, startSegment, streamStartMs: isRemuxResume ? startMs : 0, ladder, startRendition, note };
}

/* ------------------------------ warm-up ----------------------------- */

/** Unused warm jobs are stopped after this. */
const WARM_TTL_MS = 40_000;
/** Warm jobs server-wide (each device holds at most one). */
const WARM_MAX_JOBS = 2;
/** Minimum time between two new warm jobs of one device (tests lower it). */
export const warmTuning = { minIntervalMs: 1000 };
const lastWarmSpawn = new Map<string, number>();
/** Segments a warm job encodes ahead of the start position before it is paused until adopted. */
const WARM_AHEAD_SEGMENTS = 2;

interface WarmHandle extends WarmJobHandle { spawned: SpawnedJob; release(): void }

function warmHandle(sp: SpawnedJob): WarmHandle {
  const job = () => (sp.abr ? (sp.abr.activeJob as TranscodeJob | null) : sp.job);
  job()?.hold(sp.startSegment + WARM_AHEAD_SEGMENTS);
  // The encoder only pauses itself when polled.
  const timer = setInterval(() => job()?.tick(), 250);
  timer.unref?.();
  return {
    spawned: sp,
    elsewhere: () => !!job()?.entry.workerId,
    stop: () => {
      clearInterval(timer);
      if (sp.abr) sp.abr.stop();
      else sp.job.stop();
    },
    dead: () => !!job()?.failed,
    release: () => {
      clearInterval(timer);
      job()?.release();
    },
  };
}

export const warmSlots = new WarmSlots<WarmHandle>({
  maxJobs: WARM_MAX_JOBS,
  ttlMs: WARM_TTL_MS,
  onEvent: (ev, e) => log.debug(`warm ${e.kind} for item ${e.itemId}: ${ev}`),
});

/** What a warm job was made for. The same request can get another file a moment later (a copy came or went, the disk filled up). */
const warmKey = (p: PlaybackPlan) => `${p.key}|${p.media.id}|${p.decision.method}`;

/** Free transcoder capacity held by warm jobs (other devices first) before a real transcode or conversion starts. */
export function reclaimWarmTranscodes(busyAfterStart: number, exceptDevice?: string) {
  return warmSlots.reclaim(busyAfterStart, getSettings().transcoding.maxConcurrent, exceptDevice);
}

/** Which conversions (by job id) that would end. */
function reclaimable(busyAfterStart: number, exceptDevice: string): (jobId: string) => boolean {
  const ends = warmSlots.overLimit(busyAfterStart, getSettings().transcoding.maxConcurrent, exceptDevice);
  return (jobId) => ends.some((e) => isOf(e.job.spawned, jobId));
}

/** Which conversion (by job id) this device has prepared itself. When it plays something only a muted preview finds one still there: any other start has taken it over, or ended it. */
function preparedBy(device: string): (jobId: string) => boolean {
  const own = warmSlots.entries().find((e) => e.device === device);
  return (jobId) => !!own && isOf(own.job.spawned, jobId);
}

/**
 * A film really starts at this entry. Where that, or its card, is full only with prepared ones, as many of them end as it takes. (Without those that end
 * for this server's limit in any case, `endsHere`: each of them is here, so it holds no place at another computer. Nor what its own `device` has prepared.)
 */
function makeRoomAt(first: ResolvedTarget, leaving: Leaving, endsHere: (jobId: string) => boolean, device: string) {
  const isFull = () => !hasRoom(first, placesAtStart(leaving, (jobId) => !endsHere(jobId)));
  if (!hasRoom(first, placesAtStart(leaving, preparedBy(device)))) return;
  /** What its card's limit is counted over. */
  const cards = ({ limitKey, physicalKey }: ResolvedTarget) => limitKey ?? physicalKey;
  const holdPlaces = warmSlots.entries().filter((e) => {
    const { entry } = e.job.spawned.job;
    return e.kind === 'transcode' && e.device !== device && (entry.entryId === first.entryId || (first.physicalLimit !== null && cards(entry) === cards(first)));
  });
  warmSlots.giveUp(holdPlaces, isFull);
}

const preread = new Map<string, number>();
/** Pull the start and end of a file (headers, MP4 moov at either end) into the OS cache / spin the disk up. */
async function prereadFile(file: string | null | undefined) {
  if (!file || !path.isAbsolute(file)) return;
  const now = Date.now();
  if ((preread.get(file) ?? 0) > now - 30_000) return;
  preread.set(file, now);
  if (preread.size > 200) for (const [k, t] of preread) if (t < now - 30_000) preread.delete(k);
  let fh: fs.promises.FileHandle | null = null;
  try {
    fh = await fs.promises.open(file, 'r');
    const { size } = await fh.stat();
    const chunk = Math.min(1 << 20, size);
    const buf = Buffer.allocUnsafe(chunk);
    await fh.read(buf, 0, chunk, 0);
    if (size > chunk) await fh.read(buf, 0, chunk, Math.max(chunk, size - chunk));
  } catch {
    /* best effort */
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * POST /playback/:itemId/prepare — the user is about to press Play. Decide now (cached for startPlayback), read the
 * file's headers, and for remux / transcode start the job in a warm slot: no session, no history, no stream-limit use.
 */
export async function preparePlayback(ctx: AuthContext, itemId: string, req: PlaybackPrepareRequest, remoteAddr: string | null): Promise<PlaybackPrepareResult> {
  assertCanSee(ctx.user, itemId);
  assertRemoteAllowed(ctx.user, remoteAddr);
  const { plan } = await resolvePlan(ctx, itemId, req, remoteAddr);
  const method = plan.decision.method;
  const decisionOnly = (reason: PlaybackPrepareResult['reason'] = null): PlaybackPrepareResult => ({ method, warm: 'decision', reason, expiresInMs: PLAN_TTL_MS });
  if (method === 'direct') {
    void prereadFile(plan.mediaRow.path);
    return { ...decisionOnly(), preloadUrl: plan.mediaRow.path ? `/api/v1/stream/direct/${plan.media.id}${tokenQuery(ctx)}` : null };
  }
  void prereadFile(plan.mediaRow.path);
  // IPTV / remote files: a warm job would hold one of the provider's (few) connections.
  if (req.metered) return decisionOnly('metered');
  if (plan.preview) return decisionOnly('preview');
  if (plan.mediaRow.remote_url || !plan.opts) return decisionOnly('remote_source');
  const toItsEnd = await withRealEnd(plan);
  try {
    assertCanStartSession(ctx, remoteAddr);
  } catch {
    return decisionOnly('stream_limit');
  }
  const device = ctx.deviceRowId;
  if (warmSlots.refresh(device, warmKey(plan))) return { method, warm: 'job', reason: null, expiresInMs: WARM_TTL_MS };
  // A client flicking through items (TV focus) must not churn encoders: one new warm job per device per second. (Said before anybody asks who
  // would make it.)
  const slotFree = warmSlots.hasRoom(device);
  if (!slotFree || Date.now() - (lastWarmSpawn.get(device) ?? 0) < warmTuning.minIntervalMs) return decisionOnly('capacity');
  const kind = method === 'transcode' ? 'transcode' : 'remux';
  // From here on there is no `await` until it has its place.
  const [who, id] = [filmFor(ctx, req), newId()];
  const picture = kind === 'transcode' && !toItsEnd.isAudioOnly;
  const options = optionsFor(toItsEnd, who);
  // What this device plays goes on until Play. Where everybody is asked by what they have to spare, Play asks again, so here it counts. A list isn't asked
  // again: it gives the film the place that Play leaves. What was prepared for this device before ends with this one. (By its job: one of unknown length has
  // no film to know it by.)
  const byRule = picture && goesByRule(options);
  const before = preparedBy(device);
  const replaced: Leaving = byRule ? {} : replacedBy(toItsEnd, device);
  const leaving: Leaving = { ...replaced, ending: (jobId) => before(jobId) || !!replaced.ending?.(jobId) };
  const chosen = picture ? chooseMachine(id, options, { leaving, prepared: before }) : null;
  const room = canWarm(kind, {
    runningTranscodes: encoderLoad(), warmTranscodes: warmSlots.transcodeCount(device),
    maxConcurrent: getSettings().transcoding.maxConcurrent, slotFree, elsewhere: !!chosen?.chain[0].workerId,
    ...(byRule ? { comfortable: chosen?.place?.step === 3 } : {}),
  });
  if (!room.ok) return decisionOnly(room.reason);
  if (picture && !chosen) return decisionOnly('busy');
  lastWarmSpawn.set(device, Date.now());
  if (lastWarmSpawn.size > 1000) for (const [k, t] of lastWarmSpawn) if (t < Date.now() - 60_000) lastWarmSpawn.delete(k);
  // Stop the device's previous warm job before the new encoder starts.
  warmSlots.drop(device, 'replaced');
  const sp = spawnJob(toItsEnd, startOf(ctx, itemId, req), who, chosen, id);
  const entry = warmSlots.put({ key: warmKey(plan), device, userId: ctx.user.id, ownerId: ctx.user.parentUserId || ctx.user.id, itemId, kind, job: warmHandle(sp), startSegment: sp.startSegment });
  if (!entry) {
    sp.abr ? sp.abr.stop() : sp.job.stop();
    return decisionOnly('capacity');
  }
  return { method, warm: 'job', reason: null, expiresInMs: WARM_TTL_MS };
}

/* -------------------------------- start ----------------------------- */

/**
 * Crowd segments (IntroDB / AniSkip) for a play start. After a lookup runs out of time (the service is down or slow),
 * starts wait only briefly for a minute: answers already cached still arrive, and a down service doesn't add its full
 * wait to every play. The slow lookup keeps running in the background either way. Never rejects.
 */
const CROWD_WAIT_MS = 1200;
const CROWD_SLOW_WAIT_MS = 150;
const CROWD_SLOW_FOR_MS = 60_000;
let crowdSlowUntil = 0;

export async function crowdMarkers(itemId: string, local: Marker[]): Promise<Marker[]> {
  const wait = Date.now() < crowdSlowUntil ? CROWD_SLOW_WAIT_MS : CROWD_WAIT_MS;
  const started = Date.now();
  const out = await markersForPlayback(itemId, local, wait).catch(() => local);
  if (wait === CROWD_WAIT_MS && Date.now() - started >= CROWD_WAIT_MS - 50) crowdSlowUntil = Date.now() + CROWD_SLOW_FOR_MS;
  return out;
}

const couldNotStart = (e: Error) => new HttpError(500, `Could not start stream: ${e.message}`, 'stream_failed');

/**
 * A start that hasn't answered yet. `overtaken`: a newer start came on its device. An app that sends `tracksFrom` leaves
 * the older one's answer aside, so it ends at once; others may ask twice for one film and use either answer, so theirs
 * ends only when the newer one (whose `before` it is) gets to start its film first.
 */
interface StartTurn { overtaken: boolean; follows: boolean; before?: StartTurn }
/** The latest of them per device. */
const startTurns = new Map<string, StartTurn>();

export async function startPlayback(ctx: AuthContext, itemId: string, req: PlaybackRequest, remoteAddr: string | null, hints?: ClientHints): Promise<PlaybackInfo> {
  assertCanSee(ctx.user, itemId);
  assertCanStartSession(ctx, remoteAddr);
  const device = ctx.deviceRowId;
  const turn: StartTurn = { overtaken: false, follows: typeof req.tracksFrom === 'string' };
  // Trailer previews run beside playback.
  if (!req.preview) {
    turn.before = startTurns.get(device);
    if (turn.before?.follows) turn.before.overtaken = true;
    startTurns.set(device, turn);
  }
  try {
    return await startInTurn(ctx, itemId, req, remoteAddr, hints, turn);
  } finally {
    if (startTurns.get(device) === turn) startTurns.delete(device);
  }
}

async function startInTurn(ctx: AuthContext, itemId: string, req: PlaybackRequest, remoteAddr: string | null, hints: ClientHints | undefined, turn: StartTurn): Promise<PlaybackInfo> {
  let { plan } = await resolvePlan(ctx, itemId, req, remoteAddr);
  if (plan.numbers) req = { ...req, ...plan.numbers };
  // Fresh item (resume position, next up) even when the decision came from the cache.
  const item = getItem(ctx.user, itemId, true);
  let startMs = Math.max(0, req.startMs ?? item.userData.positionMs ?? 0);
  // Direct play not allowed (Jellyfin's retry after a failed direct play): decide again without the file's
  // container, so the result is a remux, or a transcode when a remux isn't possible.
  if (req.noDirectPlay && plan.decision.method === 'direct') {
    const p = { ...DEFAULT_PROFILE, ...(req.deviceProfile ?? {}) };
    const container = (plan.media.container ?? '').toLowerCase();
    const containers = p.containers.filter((c) => c.toLowerCase() !== container);
    plan = (await resolvePlan(ctx, itemId, { ...req, deviceProfile: { ...(req.deviceProfile ?? {}), containers } }, remoteAddr)).plan;
  }
  // Full-timeline clients (Jellyfin apps) start at media time 0 and seek themselves, whatever startMs is: a remux
  // playlist can't be seeked ahead (resume or mid-play seek past its end), so transcode.
  if (req.fullTimeline && plan.decision.method === 'remux') {
    plan = (await resolvePlan(ctx, itemId, { ...req, forceTranscode: true }, remoteAddr)).plan;
  }
  plan = await withRealEnd(plan);
  // Choosing a file can wait for a disk. What the viewer started meanwhile plays: this start ends as if it had been replaced.
  if (turn.overtaken) throw couldNotStart(streamStopped());
  for (let earlier = turn.before; earlier; earlier = earlier.before) earlier.overtaken = true;
  turn.before = undefined;
  const { media, decision, rawSubs, effectiveBurn, isAudioOnly, isLocal, caps, preview } = plan;
  const durationMs = plan.realEnd ? Math.round(plan.realEnd * 1000) : media.durationMs || item.durationMs;
  // Past that end there is nothing: the film starts with its last part, and is over.
  if (plan.realEnd) {
    const seg = getSettings().transcoding.segmentSeconds;
    startMs = Math.min(startMs, startPart(plan, plan.realEnd * 1000, seg) * seg * 1000);
  }
  // A warm job prepared for exactly this request and start position is adopted; any mismatched warm job is discarded.
  // (Muted trailer previews run beside playback and leave the device's warm job alone, with its place: `stays` below.)
  let warm = preview ? null : decision.method === 'direct' ? (warmSlots.drop(ctx.deviceRowId), null) : warmSlots.take(ctx.deviceRowId, warmKey(plan));
  if (warm) {
    const expectedSeg = startPart(plan, startMs, getSettings().transcoding.segmentSeconds);
    const warmMatch = decision.method === 'remux'
      // A remux cannot seek back before its first frame. In particular,
      // Start Over must never inherit a nonzero offset from a prepared resume.
      ? (warm.job.spawned.streamStartMs ?? 0) === startMs
      // (Its real length may have come out since it was prepared.)
      : warm.startSegment === expectedSeg && warm.job.spawned.job.opts.durationSec === plan.opts!.durationSec;
    if (!warmMatch) {
      warm.job.stop();
      warm = null;
    }
  }
  const [who, id] = [filmFor(ctx, req), newId()];
  let chosen: Chosen | null = null;
  if (decision.method === 'transcode') {
    // This device's current transcode (previous episode, another title) is replaced by this one: it doesn't count. And a film
    // that is already playing is never refused: the server goes above its limit then. A start that frees a place
    // here adds nothing: it goes ahead too, however far above the limit the server is, also when the player has ended
    // what it had here a moment ago (keptPlaces).
    const leaving = replacedBy(plan, ctx.deviceRowId);
    const playing = !preview && wasPlaying(ctx.deviceRowId, itemId);
    const roomForIt = playing || roomHere(leaving) || freesPlace(leaving);
    const options = optionsFor(plan, who);
    let asked = false;
    if (warm) {
      // The machine of a prepared film can be gone, or have other films to do by now. By what everybody has to spare it is asked anew, as if the film weren't
      // there. Else it stays where it is, unless that computer takes none any more, or this server has given its place to others meanwhile.
      const { entry } = warm.job.spawned.job;
      asked = goesByRule(options);
      if (asked) chosen = chooseMachine(id, options, { leaving, playing, at: entry.workerId });
      const goesOn = asked ? !!chosen && staysAt(entry, chosen) : entry.workerId ? takesFilms(getSettings().transcoding, entry.workerId) : roomForIt;
      if (!goesOn) {
        warm.job.stop();
        warm = null;
      }
    }
    if (!warm) {
      const busy = () => new HttpError(503, 'The server is busy transcoding other streams. Try again shortly or choose original quality.', 'transcoder_busy');
      // Sound and a muted preview count here wherever they are made.
      const countsHere = isAudioOnly || preview;
      if (countsHere && !roomForIt) throw busy();
      // What others have prepared ends after the choice, and for this server's limit only when the film is converted here. A list is asked as if those
      // had ended already: their places are free then.
      const busyAfterStart = encoderLoad(leaving.sessions) + 1;
      if (!isAudioOnly) {
        const endsHere = reclaimable(busyAfterStart, ctx.deviceRowId);
        if (!asked) chosen = chooseMachine(id, options, { leaving, playing, endsHere, stays: preparedBy(ctx.deviceRowId) });
        if (!chosen) throw busy();
        makeRoomAt(chosen.chain[0], leaving, endsHere, ctx.deviceRowId);
      }
      if (countsHere || !chosen?.chain[0].workerId) reclaimWarmTranscodes(busyAfterStart, ctx.deviceRowId);
    }
  }
  const next = item.type === 'episode' || item.type === 'track' ? nextItem(ctx.user, itemId) : null;
  // Crowd segments (IntroDB / AniSkip) fill the types the file has no marker for. The lookup runs alongside the
  // encoder start and is awaited only for the reply: an await here, between the capacity check above and
  // registerSession below, would let two plays both pass the check and would delay every start.
  const markersP: Promise<Marker[]> = preview ? Promise.resolve(item.markers ?? []) : crowdMarkers(itemId, item.markers ?? []);
  const subtitleText = item.type === 'episode'
    ? `${item.grandparentTitle ?? ''} · S${item.parentIndex ?? 0}E${item.index ?? 0}`
    : item.type === 'track' ? [item.grandparentTitle, item.parentTitle].filter(Boolean).join(' — ') : item.year ? String(item.year) : null;

  const audio = plan.audio;
  const details = mediaDetails({
    platform: ctx.device.platform, appVersion: ctx.device.appVersion, hints, local: isLocal, media, isAudioOnly,
    method: decision.method === 'live' ? 'direct' : decision.method, videoCopy: decision.videoCopy, audioCopy: decision.audioCopy,
    audio, audioPlan: decision.audio ?? null, reasons: decision.reasons, adaptive: plan.ladder.length > 1,
    burnSub: effectiveBurn || null, rangeDelivery: decision.range?.delivery ?? null,
  });
  // For the dashboard only: why the film is converted although the title has other files.
  const notUsed = (plan.choice?.notUsed ?? []).map((n) => copyNotUsed(versionLabel(item.media?.find((m) => m.id === n.id)), n.why));
  details.stream.reasons.push(...notUsed);
  const base = {
    ctx, itemId, channelId: null, mediaId: media.id, title: item.title, subtitle: subtitleText, posterUrl: item.posterUrl,
    durationMs, remoteAddr, positionMs: preview ? 0 : startMs, preview,
    details, subs: rawSubs.map(({ index, codec, language, title, default: d, forced, external }) => ({ index, codec, language, title, default: d, forced, external })),
    audioOutKbps: decision.audioCopy ? audio?.bitrate ?? null : decision.audio?.bitrateKbps ?? ((audio?.channels ?? 2) > 2 ? 384 : 192),
  };

  let session: PlaySession;
  let url: string;
  let mimeType: string;
  let isHls = false;
  const responseStart = startMs;
  let streamStartMs = 0;
  let abr: RenditionManager | null = null;
  let renditions: HlsRendition[] | undefined;
  let startRendition: number | null = null;
  // (In a new list: the plan and its decision are kept for the next start.)
  let { reasons } = decision;
  if (decision.method === 'direct') {
    session = registerSession({ ...base, method: 'direct', job: null });
    url = `/api/v1/stream/direct/${media.id}${tokenQuery(ctx, session.id)}`;
    mimeType = MIME_BY_CONTAINER[media.container ?? ''] ?? (isAudioOnly ? 'audio/mpeg' : 'video/mp4');
  } else {
    const sp = warm ? warm.job.spawned : spawnJob(plan, startMs, who, chosen, id);
    const job = sp.job;
    const { film } = job.opts;
    if (warm && film) {
      Object.assign(film, { handCounts: who.handCounts, midFilm: who.midFilm, headerPerPart: who.headerPerPart });
      // For a prepared film this is the start.
      film.hand.started(filmTiming.now());
    }
    warm?.job.release();
    if (sp.note) {
      reasons = [...reasons, sp.note];
      details.stream.reasons.push(sp.note);
    }
    streamStartMs = sp.streamStartMs;
    abr = sp.abr;
    try {
      session = registerSession({
        ...base, method: decision.method, job, ...(abr ? { abr } : {}),
        ...(film ? { hand: film.hand, asked: { part: sp.startSegment, quality: abr ? abr.activeId : null, at: filmTiming.now(), together: 0, atOnce: 0 } } : {}),
      });
    } catch (e) {
      if (abr) abr.stop();
      else job.stop();
      throw e;
    }
    sp.holder.s = session;
    if (abr) {
      renditions = sp.ladder;
      startRendition = sp.startRendition;
    }
    follow(session, job);
    if (decision.method === 'remux') {
      try {
        await job.waitForPlaylist();
      } catch (e) {
        // Ended on purpose while it was starting (a newer start on this device, an admin, the viewing schedule, shutdown):
        // the copy didn't fail, and another try would end the newer playback or bring back what was stopped.
        const failed = sessions.has(session.id) && !turn.overtaken;
        stopSession(session.id);
        const main = plan.mainFile?.mediaId;
        // The app can't do this: without an answer it doesn't know that another file was chosen.
        if (failed && main && plan.choice && plan.choice.id !== main) {
          log.warn(`The ${versionLabel(media)} version of "${item.title}" could not start, playing the main file: ${(e as Error).message}`);
          return startInTurn(ctx, itemId, { ...req, mediaId: main }, remoteAddr, hints, turn);
        }
        throw couldNotStart(e as Error);
      }
    }
    url = `/api/v1/stream/hls/${session.id}/master.m3u8${tokenQuery(ctx)}`;
    mimeType = 'application/x-mpegURL';
    isHls = true;
    // Names the device like the live TV lines (livetv.ts logLiveStart), so a transcode can be traced to the player.
    log.info(`${ctx.user.displayName} → ${decision.method}${warm ? ' (warm)' : ''} "${item.title}" on ${clientLabel(ctx.device)}: ${reasons.join('; ')}`);
  }
  if (session.asked) log.debug(`Session ${session.id}: start at part ${session.asked.part}`);
  if (plan.choice) log.debug(`Session ${session.id}: file choice ${plan.choice.id} (${versionLabel(media)}), rule ${plan.choice.rule}${notUsed.length ? `: ${notUsed.join('; ')}` : ''}`);
  const subs = subtitlesFor(tokenQuery(ctx), media.id, rawSubs, req);
  if (!effectiveBurn && !preview) {
    // The track this player will show (the one asked for, else the viewer's preferences): start extracting it now.
    const index = plan.mainFile ? plan.subtitleIndex : req.subtitleStreamIndex;
    const want = plan.mainFile || index != null ? subs.tracks.find((t) => t.index === index) : pickSubtitle(subs.tracks, ctx.user.preferences, audio?.language);
    if (want) prefetchSubtitle(media.id, want, APP_PLATFORMS.has(ctx.device.platform), startMs);
  }
  const markers = await markersP;
  return {
    sessionId: session.id,
    itemId,
    channelId: null,
    method: decision.method,
    url,
    mimeType,
    isHls,
    startMs: responseStart,
    streamStartMs,
    durationMs,
    audioStreams: media.audioStreams,
    subtitles: effectiveBurn ? [] : subs.tracks,
    burnInSubtitles: subs.burnIn,
    renditions,
    startRendition,
    adaptiveMode: abr ? 'renditions' : isAudioOnly || preview ? null : 'restart',
    maxBitrate: Number.isFinite(caps.capKbps) ? caps.capKbps : null,
    sourceBitrate: media.bitrate,
    isLocal,
    bandwidthLimited: plan.bandwidthLimited,
    markers,
    originalLanguage: originalLanguageOf(item),
    mediaId: media.id,
    ...(plan.mainFile ? { audioIndex: audio?.index ?? null, subtitleIndex: plan.subtitleIndex, mainFile: plan.mainFile } : {}),
    videoWidth: media.width ?? null,
    videoHeight: media.height ?? null,
    nextItemId: next?.id ?? null,
    title: item.title,
    subtitle: subtitleText,
    posterUrl: item.posterUrl,
    backdropUrl: item.backdropUrl,
    reasons,
    audio: decisionInfo(decision.audio ?? null, decision.method),
    videoRange: !isAudioOnly && (media.hdr || media.videoRange) && decision.range
      ? {
          source: media.videoRange?.hdrFormat ?? 'hdr10', label: media.videoRange?.label ?? 'HDR', delivery: decision.range.delivery,
          output: outputRange(media.videoRange, media.hdr, decision.range.delivery), frameRate: media.videoRange?.frameRate ?? null,
        }
      : null,
    dolbyVision: !isAudioOnly && media.videoRange?.dolbyVision && decision.range ? dolbyVisionPlayback(media, decision) : null,
  };
}

/** How a Dolby Vision source reaches this client (player info overlay). */
export function dolbyVisionPlayback(media: MediaSource, d: Decision): PlaybackInfo['dolbyVision'] {
  const dv = media.videoRange?.dolbyVision;
  if (!dv || !d.range) return null;
  const range = media.videoRange!;
  const profile = range.label.replace(/^Dolby Vision\s*/, '').replace(/\s*\+.*$/, '') || null;
  const delivery = d.range.delivery;
  const native = delivery === 'passthrough' && (d.method === 'direct' || !!d.dolbyVision);
  return {
    profile, level: dv.level,
    mode: native ? 'native' : delivery === 'strip-dovi' ? 'stripped' : delivery === 'tonemap' ? 'tonemap' : 'base-layer',
    baseLayer: range.fallback === 'hdr10' || range.fallback === 'hlg' || range.fallback === 'sdr' ? range.fallback : null,
    codec: d.dolbyVision?.dvCodec ?? null,
  };
}

/* ------------------------------ subtitles --------------------------- */

/**
 * A text track as WebVTT for DLNA and Play To renderers: the same extraction (cache file, shared run, clean-up) the
 * players get from GET /stream/subtitles.
 */
export async function subtitleVtt(mediaId: string, index: number): Promise<string> {
  return extractSubtitle(mediaId, index, 'vtt').done;
}
