/**
 * Jellyfin apps: Live TV (`/LiveTv/*`). Every answer goes through Vibe's own Live TV services, so hidden channels and
 * categories, disabled sources and the Live TV permission hold here exactly as in Vibe.
 */
import type { User } from '@mediamax/shared';
import { db } from '../../db.js';
import { activeTimersForPrograms, cancelRecording, createRule, deleteRule, listRules, scheduleRecording, setRecordingPadding, updateRecording, updateRule } from '../../services/dvr.js';
import { assertLive, getChannel } from '../../services/livetv/livetv.js';
import { channelDto, programDto, seriesTimerDto, seriesTimerToRule, timerDefaultsDto, timerDto } from '../../services/jellyfin/dto/livetv.js';
import { toGuid, toGuids, vibeIdOf } from '../../services/jellyfin/ids.js';
import {
  deletableRecordingItems, deleteRecording, guideRange, jfChannels, jfRecording, jfRecordings, jfSeriesTimers, jfTimer, jfTimers, liveTvManagement,
  programById, queryPrograms, recordingFolders, recordingItemDto, type SeriesTimerRow, type TimerRow,
} from '../../services/jellyfin/livetv.js';
import { getSettings } from '../../services/settings.js';
import { badRequest, forbidden, notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { bodyQuery } from './params.js';
import { route, type JfCall, type JfQuery } from './router.js';

/** The caller, once Vibe's assertLive lets them watch Live TV (403 with its message otherwise). */
function liveUser(c: JfCall): User {
  const user = c.auth!.user;
  assertLive(user);
  return user;
}

route('GET', '/LiveTv/Info', (c) => {
  const user = liveUser(c);
  return {
    Services: [{ Name: 'Vibe', HomePageUrl: '', Status: 'Ok', StatusMessage: null, Version: '12.4.0', HasUpdateAvailable: false, IsVisible: true, Tuners: [] }],
    IsEnabled: !!db.get('SELECT 1 FROM live_sources WHERE enabled = 1 LIMIT 1'),
    EnabledUsers: [toGuid('user', user.id)],
  };
});

route('GET', '/LiveTv/GuideInfo', (c) => guideRange(liveUser(c)));

route('GET', '/LiveTv/Channels', (c) => {
  const user = liveUser(c);
  const type = c.q.get('type')?.toLowerCase();
  const limit = c.q.int('limit');
  const currentProgram = c.q.bool('addCurrentProgram') ?? true;
  const startIndex = toInt(c.q.int('startIndex'), 0, 0);
  const r = jfChannels(user, {
    type: type === 'tv' || type === 'radio' ? type : undefined,
    isFavorite: c.q.bool('isFavorite'),
    startIndex,
    limit: limit === undefined ? undefined : Math.max(0, limit),
    sortBy: c.q.list('sortBy')[0],
    descending: c.q.list('sortOrder')[0]?.toLowerCase() === 'descending',
    favoritesFirst: c.q.bool('enableFavoriteSorting') === true,
    currentProgram,
    flags: { IsMovie: c.q.bool('isMovie'), IsSeries: c.q.bool('isSeries'), IsNews: c.q.bool('isNews'), IsKids: c.q.bool('isKids'), IsSports: c.q.bool('isSports') },
  });
  // GUIDs for the whole page in one go, and the page's DTOs (programme icon registrations) in one transaction.
  const Items = db.tx(() => {
    toGuids('channel', r.items.map((ch) => ch.id));
    if (currentProgram) toGuids('program', r.items.flatMap((ch) => (ch.nowPlaying ? [ch.nowPlaying.id] : [])));
    return r.items.map((ch) => channelDto(ch, { currentProgram }));
  });
  return { Items, TotalRecordCount: r.total, StartIndex: startIndex };
});

route('GET', '/LiveTv/Channels/{channelId}', (c) => {
  const user = liveUser(c);
  const id = vibeIdOf(c.params.channelId, 'channel');
  if (!id) throw notFound('Channel not found');
  // getChannel answers 404 for a hidden channel, one in a hidden category or on a disabled source.
  return channelDto(getChannel(user, id), { currentProgram: true });
});

/** A date the app sent, as ISO 8601 UTC; 400 when Date can't read it. */
function dateParam(q: JfQuery, name: string): string | undefined {
  const v = q.get(name);
  if (v === undefined || v.trim() === '') return undefined;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest('Invalid date');
  return d.toISOString();
}

/** The guide: programmes on channels the user may watch, filtered as the app asks (query string or JSON body). */
function programs(c: JfCall, defaultLimit: number) {
  const user = liveUser(c);
  const q = bodyQuery(c);
  const asked = q.list('channelIds');
  // Unknown GUIDs and GUIDs of other kinds are dropped; when every one is, nothing matches.
  const channelIds = asked.length ? asked.map((g) => vibeIdOf(g, 'channel')).filter((id): id is string => !!id) : undefined;
  const genres = [
    ...q.list('genres').flatMap((g) => g.split('|')).map((g) => g.trim()).filter(Boolean),
    ...q.list('genreIds').map((g) => vibeIdOf(g, 'genre')).filter((g): g is string => !!g),
  ];
  const stRaw = q.get('seriesTimerId');
  const seriesTimerId = stRaw === undefined || stRaw === '' ? undefined : vibeIdOf(stRaw, 'seriestimer') ?? '';
  const startIndex = toInt(q.int('startIndex'), 0, 0);
  const sortBy = q.list('sortBy')[0]?.toLowerCase();
  const r = queryPrograms(user, {
    channelIds,
    minStartDate: dateParam(q, 'minStartDate'),
    maxStartDate: dateParam(q, 'maxStartDate'),
    minEndDate: dateParam(q, 'minEndDate'),
    maxEndDate: dateParam(q, 'maxEndDate'),
    hasAired: q.bool('hasAired'),
    isAiring: q.bool('isAiring'),
    flags: { IsMovie: q.bool('isMovie'), IsSeries: q.bool('isSeries'), IsNews: q.bool('isNews'), IsKids: q.bool('isKids'), IsSports: q.bool('isSports') },
    genres: genres.length ? genres : undefined,
    seriesTimerId,
    startIndex,
    limit: toInt(q.int('limit'), defaultLimit, 0, 5000),
    sortByName: sortBy === 'sortname' || sortBy === 'name',
    descending: q.list('sortOrder')[0]?.toLowerCase() === 'descending',
    withTotal: q.bool('enableTotalRecordCount') !== false,
  });
  const images = q.bool('enableImages') !== false;
  const timers = activeTimersForPrograms(user, r.rows.map((x) => x.program.id));
  // GUIDs for the whole page in one go, and the page's DTOs (programme icon registrations) in one transaction.
  const Items = db.tx(() => {
    toGuids('program', r.rows.map((x) => x.program.id));
    toGuids('channel', r.rows.map((x) => x.channel.id));
    return r.rows.map((x) => programDto(x.program, x.channel, { images, timer: timers.get(x.program.id) ?? null }));
  });
  return { Items, TotalRecordCount: r.total, StartIndex: startIndex };
}

route('GET', '/LiveTv/Programs', (c) => programs(c, 5000));
route('POST', '/LiveTv/Programs', (c) => programs(c, 5000));
route('GET', '/LiveTv/Programs/Recommended', (c) => programs(c, 50));

route('GET', '/LiveTv/Programs/{programId}', (c) => {
  const user = liveUser(c);
  const id = vibeIdOf(c.params.programId, 'program');
  const found = id ? programById(user, id) : null;
  if (!found) throw notFound('Programme not found');
  return programDto(found.program, found.channel, { timer: activeTimersForPrograms(user, [found.program.id]).get(found.program.id) ?? null });
});

/* --------------------------- timers (Vibe's one-off recordings) --------------------------- */

/** The caller, once they may both watch Live TV and record (403 otherwise). */
function recordingUser(c: JfCall): User {
  const user = liveUser(c);
  if (!liveTvManagement(user)) throw forbidden('Recording is not enabled for your account');
  return user;
}

/** Timer DTOs for these rows, their GUIDs made in one go and the DTOs built in one transaction. */
function timerDtos(rows: TimerRow[]) {
  return db.tx(() => {
    toGuids('timer', rows.map((t) => t.recording.id));
    toGuids('channel', rows.map((t) => t.recording.channelId));
    toGuids('program', rows.flatMap((t) => (t.program ? [t.program.id] : [])));
    return rows.map((t) => timerDto(t.recording, t));
  });
}

/** A number the app sent (a JSON number or numeric text); NaN when it isn't a finite one (counts as absent). */
function numberField(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
}

/** Padding seconds as Vibe's whole minutes, rounding up; undefined when absent. */
const minutesOf = (seconds: number): number | undefined => (Number.isNaN(seconds) ? undefined : Math.ceil(seconds / 60));

/** A GUID filter: undefined when absent, the Vibe id when it is one of this kind, '' (matches nothing) otherwise. */
function guidFilter(v: string | undefined, kind: 'channel' | 'seriestimer'): string | undefined {
  if (v === undefined || v.trim() === '') return undefined;
  return vibeIdOf(v, kind) ?? '';
}

route('GET', '/LiveTv/Timers', (c) => {
  const user = liveUser(c);
  const rows = jfTimers(user, {
    channelId: guidFilter(c.q.get('channelId'), 'channel'),
    ruleId: guidFilter(c.q.get('seriesTimerId'), 'seriestimer'),
    isActive: c.q.bool('isActive'),
    isScheduled: c.q.bool('isScheduled'),
  });
  return { Items: timerDtos(rows), TotalRecordCount: rows.length, StartIndex: 0 };
});

route('GET', '/LiveTv/Timers/Defaults', (c) => {
  const user = liveUser(c);
  const id = vibeIdOf(c.q.get('programId'), 'program');
  const found = id ? programById(user, id) : null;
  if (!found) throw notFound('Programme not found');
  return timerDefaultsDto(found.program, found.channel, getSettings().dvr);
});

route('POST', '/LiveTv/Timers', (c) => {
  const user = recordingUser(c);
  const q = bodyQuery(c);
  const channelId = vibeIdOf(q.get('ChannelId'), 'channel');
  if (!channelId) throw notFound('Channel not found');
  const paddingBeforeMin = minutesOf(numberField(q.raw('PrePaddingSeconds')));
  const paddingAfterMin = minutesOf(numberField(q.raw('PostPaddingSeconds')));
  const programGuid = q.get('ProgramId');
  if (programGuid !== undefined && programGuid !== '') {
    const programId = vibeIdOf(programGuid, 'program');
    // A stale programme GUID (the guide moved or pruned it) is a 404, and nothing is scheduled.
    if (!programId || !programById(user, programId)) throw notFound('Programme not found');
    scheduleRecording(user, { channelId, programId, paddingBeforeMin, paddingAfterMin });
  } else {
    scheduleRecording(user, { channelId, title: q.get('Name'), start: q.get('StartDate'), end: q.get('EndDate'), paddingBeforeMin, paddingAfterMin });
  }
  return undefined;
});

route('GET', '/LiveTv/Timers/{timerId}', (c) => {
  const user = liveUser(c);
  const id = vibeIdOf(c.params.timerId, 'timer');
  const t = id ? jfTimer(user, id) : null;
  if (!t) throw notFound('Timer not found');
  return timerDtos([t])[0];
});

route('POST', '/LiveTv/Timers/{timerId}', (c) => {
  const id = vibeIdOf(c.params.timerId, 'timer');
  if (!id) throw notFound('Timer not found');
  const user = recordingUser(c);
  const q = bodyQuery(c);
  const pre = numberField(q.raw('PrePaddingSeconds'));
  const post = numberField(q.raw('PostPaddingSeconds'));
  // Padding first: a refused padding change leaves the priority untouched too.
  if (!Number.isNaN(pre) || !Number.isNaN(post)) setRecordingPadding(user, id, Math.ceil(pre / 60), Math.ceil(post / 60));
  const priority = numberField(q.raw('Priority'));
  if (!Number.isNaN(priority)) updateRecording(user, id, { priority });
  return undefined;
});

route('DELETE', '/LiveTv/Timers/{timerId}', (c) => {
  const id = vibeIdOf(c.params.timerId, 'timer');
  if (!id) throw notFound('Timer not found');
  cancelRecording(recordingUser(c), id);
  return undefined;
});

/* ------------------------ series timers (Vibe's recording rules) ------------------------ */

/** Series timer DTOs for these rows, their GUIDs made in one go. */
function seriesTimerDtos(rows: SeriesTimerRow[]) {
  return db.tx(() => {
    toGuids('seriestimer', rows.map((r) => r.rule.id));
    toGuids('channel', rows.flatMap((r) => (r.rule.channelId ? [r.rule.channelId] : [])));
    return rows.map((r) => seriesTimerDto(r.rule, r));
  });
}

const channelOf = (guid: string): string | null => vibeIdOf(guid, 'channel');

/** The Vibe id of a series timer GUID the user may change (their own rule; an admin's any), else 404. */
function ownRule(c: JfCall) {
  const id = vibeIdOf(c.params.timerId, 'seriestimer');
  if (!id) throw notFound('Series timer not found');
  const user = recordingUser(c);
  const rule = listRules(user).find((r) => r.id === id);
  if (!rule) throw notFound('Series timer not found');
  return { user, rule };
}

route('GET', '/LiveTv/SeriesTimers', (c) => {
  const rows = jfSeriesTimers(liveUser(c));
  if (c.q.get('sortOrder')?.toLowerCase() === 'descending') rows.reverse();
  return { Items: seriesTimerDtos(rows), TotalRecordCount: rows.length, StartIndex: 0 };
});

route('POST', '/LiveTv/SeriesTimers', (c) => {
  const user = recordingUser(c);
  const pad = getSettings().dvr;
  createRule(user, {
    titleMatch: '', channelId: null, newOnly: false, keepLatest: null, paddingBeforeMin: pad.paddingBeforeMin, paddingAfterMin: pad.paddingAfterMin,
    ...seriesTimerToRule(bodyQuery(c), channelOf, null),
  });
  return undefined;
});

route('GET', '/LiveTv/SeriesTimers/{timerId}', (c) => {
  const user = liveUser(c);
  const id = vibeIdOf(c.params.timerId, 'seriestimer');
  const row = id ? jfSeriesTimers(user).find((r) => r.rule.id === id) : undefined;
  if (!row) throw notFound('Series timer not found');
  return seriesTimerDtos([row])[0];
});

route('POST', '/LiveTv/SeriesTimers/{timerId}', (c) => {
  const { user, rule } = ownRule(c);
  updateRule(user, rule.id, seriesTimerToRule(bodyQuery(c), channelOf, rule));
  return undefined;
});

route('DELETE', '/LiveTv/SeriesTimers/{timerId}', (c) => {
  const { user, rule } = ownRule(c);
  deleteRule(user, rule.id);
  return undefined;
});

/* ------------------------- recordings (completed, as library items) ------------------------- */

route('GET', '/LiveTv/Recordings', (c) => {
  const user = liveUser(c);
  const q = bodyQuery(c);
  const startIndex = toInt(q.int('startIndex'), 0, 0);
  const r = jfRecordings(user, {
    channelId: guidFilter(q.get('channelId'), 'channel'),
    seriesTimerId: guidFilter(q.get('seriesTimerId'), 'seriestimer'),
    inProgress: q.bool('isInProgress'),
    flags: { IsMovie: q.bool('isMovie'), IsSeries: q.bool('isSeries'), IsNews: q.bool('isNews'), IsKids: q.bool('isKids'), IsSports: q.bool('isSports') },
    startIndex,
    limit: toInt(q.int('limit'), 100, 0, 500),
  });
  return { Items: r.items, TotalRecordCount: r.total, StartIndex: startIndex };
});

route('GET', '/LiveTv/Recordings/Folders', (c) => {
  const Items = recordingFolders(liveUser(c));
  return { Items, TotalRecordCount: Items.length, StartIndex: 0 };
});

route('GET', '/LiveTv/Recordings/{recordingId}', (c) => {
  const user = liveUser(c);
  const found = jfRecording(user, c.params.recordingId);
  if (!found) throw notFound('Recording not found');
  return recordingItemDto(user, found.item, found.recording, deletableRecordingItems(user, [found.item.id]).has(found.item.id));
});

route('DELETE', '/LiveTv/Recordings/{recordingId}', (c) => {
  deleteRecording(recordingUser(c), c.params.recordingId);
  return undefined;
});

/* Tuner and guide administration is Vibe's (Admin → Live TV): read-only stand-ins; the writes are in dashboard.ts. */
route('GET', '/LiveTv/TunerHosts/Types', () => []);
route('GET', '/LiveTv/ListingProviders/Default', () => ({}));
