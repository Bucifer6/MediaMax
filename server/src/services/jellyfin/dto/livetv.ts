/** Jellyfin apps: Live TV shapes (TvChannel and Program items, and a channel's live MediaSourceInfo). */
import type { Channel, CreateRecordingRuleRequest, Program, Recording, RecordingRule, ServerSettings } from '@mediamax/shared';
import type { JfQuery } from '../../../routes/jellyfin/router.js';
import { badRequest, notFound } from '../../../util/errors.js';
import { imageUrl, registerRemoteImage } from '../../images.js';
import { serverGuid, toGuid } from '../ids.js';
import { msToTicks } from '../ticks.js';
import { imageTag, type JfItem } from './item.js';

/** Same shape as the module-local alias in dto/media.ts. */
type JfMediaSource = Record<string, unknown>;

export type ProgramFlags = {
  IsMovie: boolean; IsNews: boolean; IsSports: boolean; IsKids: boolean;
  IsSeries: boolean; IsPremiere: boolean; IsRepeat: boolean; IsLive: false;
};

/** Lower-case words looked for inside a programme's category (the guide query builds its SQL from these too). */
export const FLAG_WORDS: Readonly<Record<'movie' | 'news' | 'sports' | 'kids', readonly string[]>> = {
  movie: ['movie', 'film'],
  news: ['news'],
  sports: ['sport'],
  kids: ['child', 'kids', 'animation', 'family'],
};

const has = (s: string | null | undefined): boolean => typeof s === 'string' && s.trim() !== '';

export function programFlags(p: Pick<Program, 'category' | 'episodeNum' | 'subtitle' | 'isNew'>): ProgramFlags {
  const cat = (p.category ?? '').toLowerCase();
  const any = (words: readonly string[]) => words.some((w) => cat.includes(w));
  const IsMovie = any(FLAG_WORDS.movie);
  const IsSeries = (has(p.episodeNum) || has(p.subtitle)) && !IsMovie;
  const isNew = !!p.isNew;
  return {
    IsMovie,
    IsNews: any(FLAG_WORDS.news),
    IsSports: any(FLAG_WORDS.sports),
    IsKids: any(FLAG_WORDS.kids),
    IsSeries,
    IsPremiere: isNew,
    IsRepeat: !isNew && IsSeries,
    IsLive: false,
  };
}

export type FlagFilter = Partial<Record<'IsMovie' | 'IsSeries' | 'IsNews' | 'IsKids' | 'IsSports', boolean>>;

/** Flags asked `true` are OR-ed (one must hold); every flag asked `false` must not hold. */
export function matchesFlags(f: ProgramFlags, filter: FlagFilter): boolean {
  let wanted = false;
  let hit = false;
  for (const k of ['IsMovie', 'IsSeries', 'IsNews', 'IsKids', 'IsSports'] as const) {
    const v = filter[k];
    if (v === true) {
      wanted = true;
      if (f[k]) hit = true;
    } else if (v === false && f[k]) return false;
  }
  return !wanted || hit;
}

const XMLTV_NS = /^\s*(\d*)\s*(?:\/\s*\d*\s*)?\.\s*(\d*)\s*(?:\/\s*\d*\s*)?\.[^.]*$/;
const SXXEYY = /\bs(\d{1,4})\s*e(\d{1,5})\b/i;

/** Season and episode from a guide's episode number: XMLTV `xmltv_ns` (zero-based) or `S03E05` text. */
export function episodeNumbers(raw: string | null): { season?: number; episode?: number } {
  if (!raw) return {};
  const ns = XMLTV_NS.exec(raw);
  if (ns) {
    const out: { season?: number; episode?: number } = {};
    if (ns[1] !== '') out.season = Number(ns[1]) + 1;
    if (ns[2] !== '') out.episode = Number(ns[2]) + 1;
    return out;
  }
  const se = SXXEYY.exec(raw);
  return se ? { season: Number(se[1]), episode: Number(se[2]) } : {};
}

/** ISO 8601 UTC with Z; a value Date can't read is passed through rather than dropped (never null). */
export const isoDate = (s: string): string => {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString();
};

export function channelUserData(c: Pick<Channel, 'id' | 'favorite'>): Record<string, unknown> {
  const id = toGuid('channel', c.id);
  return { IsFavorite: !!c.favorite, Played: false, PlaybackPositionTicks: 0, PlayCount: 0, Key: id, ItemId: id };
}

export function channelDto(c: Channel, opts: { currentProgram?: boolean } = {}): JfItem {
  const tag = imageTag(c.logoUrl);
  const d: JfItem = {
    Id: toGuid('channel', c.id),
    ServerId: serverGuid(),
    Name: c.name,
    SortName: c.name,
    Type: 'TvChannel',
    MediaType: 'Video',
    ChannelType: c.radio ? 'Radio' : 'TV',
    IsFolder: false,
    LocationType: 'Remote',
    PlayAccess: 'Full',
    ImageTags: tag ? { Primary: tag } : {},
    BackdropImageTags: [],
    UserData: channelUserData(c),
  };
  if (c.number != null) d.Number = d.ChannelNumber = String(c.number);
  if (tag) d.PrimaryImageAspectRatio = 1;
  if (opts.currentProgram && c.nowPlaying) d.CurrentProgram = programDto(c.nowPlaying, c, {});
  return d;
}

export function programDto(
  p: Program,
  ch: Pick<Channel, 'id' | 'name' | 'logoUrl'>,
  opts: { images?: boolean; timer?: { id: string; ruleId: string | null } | null },
): JfItem {
  const id = toGuid('program', p.id);
  const imageTags: Record<string, string> = {};
  if (opts.images !== false && p.iconUrl) {
    const tag = imageTag(imageUrl(registerRemoteImage(p.iconUrl, { untrusted: true })));
    if (tag) imageTags.Primary = tag;
  }
  const d: JfItem = {
    Id: id,
    ServerId: serverGuid(),
    Name: p.title,
    Type: 'Program',
    MediaType: 'Video',
    IsFolder: false,
    LocationType: 'Remote',
    ChannelId: toGuid('channel', ch.id),
    ChannelName: ch.name,
    StartDate: isoDate(p.start),
    EndDate: isoDate(p.end),
    RunTimeTicks: msToTicks(Date.parse(p.end) - Date.parse(p.start)),
    ...programFlags(p),
    Genres: p.category ? [p.category] : [],
    ImageTags: imageTags,
    BackdropImageTags: [],
    UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0, PlayCount: 0, Key: id, ItemId: id },
  };
  if (p.subtitle) d.EpisodeTitle = p.subtitle;
  if (p.description) d.Overview = p.description;
  const chTag = imageTag(ch.logoUrl);
  if (chTag) d.ChannelPrimaryImageTag = chTag;
  const ep = episodeNumbers(p.episodeNum);
  if (ep.season !== undefined) d.ParentIndexNumber = ep.season;
  if (ep.episode !== undefined) d.IndexNumber = ep.episode;
  if (opts.timer) {
    d.TimerId = toGuid('timer', opts.timer.id);
    if (opts.timer.ruleId) d.SeriesTimerId = toGuid('seriestimer', opts.timer.ruleId);
  }
  return d;
}

/**
 * A channel's MediaSourceInfo. Unopened (`play` null) it asks the app to open it; playing, it points at Vibe's own
 * HLS for the Vibe session, which is also the LiveStreamId and PlaySessionId. No provider address is ever in it.
 */
export function liveMediaSourceDto(ch: Channel, play: { sessionId: string; token: string } | null): JfMediaSource {
  const id = toGuid('channel', ch.id);
  const d: JfMediaSource = {
    Id: id,
    Protocol: 'Http',
    Type: 'Default',
    IsRemote: false,
    Container: 'ts',
    Name: ch.name,
    IsInfiniteStream: true,
    RequiresOpening: play === null,
    RequiresClosing: true,
    RequiresLooping: false,
    ReadAtNativeFramerate: false,
    SupportsProbing: false,
    SupportsDirectPlay: false,
    SupportsDirectStream: false,
    SupportsTranscoding: true,
    TranscodingSubProtocol: 'hls',
    TranscodingContainer: 'ts',
    HasSegments: false,
    MediaStreams: [],
    ETag: id,
  };
  if (!play) {
    d.OpenToken = id;
  } else {
    const sid = play.sessionId;
    d.LiveStreamId = sid;
    d.TranscodingUrl = '/videos/' + id + '/hls/' + sid + '/index.m3u8?ApiKey=' + encodeURIComponent(play.token)
      + '&PlaySessionId=' + sid + '&LiveStreamId=' + sid;
  }
  return d;
}

export function recordingStatus(r: Recording): 'New' | 'InProgress' | 'Completed' | 'Cancelled' | 'ConflictedNotOk' | 'Error' {
  switch (r.status) {
    case 'scheduled': return r.conflict ? 'ConflictedNotOk' : 'New';
    case 'recording': return 'InProgress';
    case 'completed': return 'Completed';
    case 'cancelled': return 'Cancelled';
    default: return 'Error';
  }
}

/**
 * A Vibe recording as a Jellyfin timer. With its programme, the times are the programme's and the padding is how far
 * the recording reaches beyond them; without, the recording's own times and no padding.
 */
export function timerDto(r: Recording, ctx: { program: Program | null; channel: Channel | null }): JfItem {
  const p = ctx.program;
  const start = p ? p.start : r.start;
  const end = p ? p.end : r.end;
  const StartDate = isoDate(start);
  const EndDate = isoDate(end);
  const pre = p ? Math.max(0, Math.round((Date.parse(p.start) - Date.parse(r.start)) / 1000)) : 0;
  const post = p ? Math.max(0, Math.round((Date.parse(r.end) - Date.parse(p.end)) / 1000)) : 0;
  const d: JfItem = {
    Id: toGuid('timer', r.id),
    Type: 'Timer',
    ServerId: serverGuid(),
    ChannelId: toGuid('channel', r.channelId),
    ChannelName: ctx.channel?.name ?? r.channelName,
    ProgramId: p ? toGuid('program', p.id) : null,
    Name: r.title,
    Overview: r.description,
    StartDate,
    EndDate,
    PrePaddingSeconds: pre,
    PostPaddingSeconds: post,
    IsPrePaddingRequired: false,
    IsPostPaddingRequired: false,
    ServiceName: 'Vibe',
    Priority: r.priority,
    KeepUntil: 'UntilDeleted',
    Status: recordingStatus(r),
    SeriesTimerId: r.ruleId ? toGuid('seriestimer', r.ruleId) : null,
    RunTimeTicks: msToTicks(Date.parse(EndDate) - Date.parse(StartDate)),
  };
  const chTag = ctx.channel ? imageTag(ctx.channel.logoUrl) : null;
  if (chTag) d.ChannelPrimaryImageTag = chTag;
  if (p && ctx.channel) d.ProgramInfo = programDto(p, ctx.channel, { timer: { id: r.id, ruleId: r.ruleId } });
  return d;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/**
 * What a new recording of this programme would look like (Jellyfin's SeriesTimerInfoDto, used for one-off and series
 * recordings alike): Vibe's default padding, a series rule's default priority, and the programme's weekday in the
 * server's local time (as series rules match days).
 */
export function timerDefaultsDto(p: Program, ch: Channel, pad: Pick<ServerSettings['dvr'], 'paddingBeforeMin' | 'paddingAfterMin'>): JfItem {
  const day = WEEKDAYS[new Date(p.start).getDay()];
  return {
    Id: null,
    Type: 'SeriesTimer',
    ServerId: serverGuid(),
    ChannelId: toGuid('channel', ch.id),
    ChannelName: ch.name,
    ProgramId: toGuid('program', p.id),
    Name: p.title,
    Overview: p.description,
    StartDate: isoDate(p.start),
    EndDate: isoDate(p.end),
    PrePaddingSeconds: pad.paddingBeforeMin * 60,
    PostPaddingSeconds: pad.paddingAfterMin * 60,
    IsPrePaddingRequired: false,
    IsPostPaddingRequired: false,
    Priority: 50,
    KeepUntil: 'UntilDeleted',
    ServiceName: 'Vibe',
    RecordAnyTime: false,
    RecordAnyChannel: false,
    RecordNewOnly: false,
    SkipEpisodesInLibrary: true,
    KeepUpTo: 0,
    Days: day === undefined ? [] : [day],
    DayPattern: null,
    ImageTags: {},
  };
}

/** The GUID a series timer on any channel carries as its ChannelId (Jellyfin's empty GUID). */
export const ANY_CHANNEL = '0'.repeat(32);

const WEEKDAY_SETS: readonly [pattern: 'Weekdays' | 'Weekends', days: readonly number[]][] = [
  ['Weekdays', [1, 2, 3, 4, 5]],
  ['Weekends', [0, 6]],
];

/**
 * A Vibe recording rule as a Jellyfin series timer. The dates are those of the rule's next airing (its programme's
 * unpadded times when the guide still has it, else the recording's own), or now when nothing is scheduled; they are
 * shown only, and posting them back never moves the rule's time window.
 */
export function seriesTimerDto(rule: RecordingRule, ctx: { channel: Channel | null; next: Recording | null; nextProgram: Program | null }): JfItem {
  const now = new Date().toISOString();
  const start = ctx.nextProgram?.start ?? ctx.next?.start ?? now;
  const end = ctx.nextProgram?.end ?? ctx.next?.end ?? now;
  const days = rule.daysOfWeek;
  const key = days ? [...days].sort((a, b) => a - b).join(',') : null;
  const DayPattern = days === null ? 'Daily' : WEEKDAY_SETS.find(([, set]) => set.join(',') === key)?.[0] ?? null;
  return {
    Id: toGuid('seriestimer', rule.id),
    Type: 'SeriesTimer',
    ServerId: serverGuid(),
    ChannelId: rule.channelId == null ? ANY_CHANNEL : toGuid('channel', rule.channelId),
    ChannelName: ctx.channel?.name ?? null,
    ProgramId: null,
    Name: rule.titleMatch,
    Overview: null,
    StartDate: isoDate(start),
    EndDate: isoDate(end),
    ServiceName: 'Vibe',
    Priority: rule.priority,
    PrePaddingSeconds: rule.paddingBeforeMin * 60,
    PostPaddingSeconds: rule.paddingAfterMin * 60,
    IsPrePaddingRequired: false,
    IsPostPaddingRequired: false,
    KeepUntil: 'UntilDeleted',
    // Days narrow a rule as much as a time window does: a days-only rule is not "any time", or posting it back would make it daily.
    RecordAnyTime: rule.timeFrom == null && rule.daysOfWeek == null,
    RecordAnyChannel: rule.channelId == null,
    RecordNewOnly: rule.newOnly,
    SkipEpisodesInLibrary: rule.skipRepeats,
    KeepUpTo: rule.keepLatest ?? 0,
    Days: days === null ? [...WEEKDAYS] : WEEKDAYS.filter((_, i) => days.includes(i)),
    DayPattern,
    ImageTags: {},
  };
}

/** A number the app sent as text or a JSON number (JfQuery.get gives both as text); NaN when absent or not one. */
const numberOf = (b: JfQuery, name: string): number => {
  const v = b.get(name);
  return v === undefined || v.trim() === '' ? NaN : Number(v);
};

/** Server-local "HH:MM" of this time. */
const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * What a posted series timer changes in a Vibe recording rule. Only the names present in the body are read, and an
 * absent name leaves its field out (so updateRule keeps it). `RecordAnyTime` true clears days and time window; days and
 * a start time narrow a rule only when it is false. A time window (30 minutes either side of `StartDate`) is set only
 * for a rule that was "any time" (no window and no days), because the posted `StartDate` is the next airing shown, not
 * the rule's own window; a days-only rule posted back keeps its days and gets no window.
 */
export function seriesTimerToRule(b: JfQuery, channelOf: (guid: string) => string | null, existing: RecordingRule | null): Partial<CreateRecordingRuleRequest> {
  const out: Partial<CreateRecordingRuleRequest> = {};
  const name = b.get('Name');
  if (name !== undefined) out.titleMatch = name;

  const anyChannel = b.bool('RecordAnyChannel');
  const channelGuid = b.get('ChannelId');
  if (anyChannel === true || (channelGuid !== undefined && channelGuid.replace(/-/g, '') === ANY_CHANNEL)) out.channelId = null;
  else if (channelGuid !== undefined && channelGuid.trim() !== '') {
    const id = channelOf(channelGuid);
    if (!id) throw notFound('Channel not found');
    out.channelId = id;
  }

  const newOnly = b.bool('RecordNewOnly');
  if (newOnly !== undefined) out.newOnly = newOnly;
  if (b.get('KeepUpTo') !== undefined) {
    const keep = numberOf(b, 'KeepUpTo');
    out.keepLatest = keep > 0 ? Math.floor(keep) : null;
  }
  const skip = b.bool('SkipEpisodesInLibrary');
  if (skip !== undefined) out.skipRepeats = skip;
  const pre = numberOf(b, 'PrePaddingSeconds');
  if (Number.isFinite(pre)) out.paddingBeforeMin = Math.ceil(pre / 60);
  const post = numberOf(b, 'PostPaddingSeconds');
  if (Number.isFinite(post)) out.paddingAfterMin = Math.ceil(post / 60);
  const priority = numberOf(b, 'Priority');
  if (Number.isFinite(priority)) out.priority = Math.max(0, Math.min(99, Math.round(priority)));

  const anyTime = b.bool('RecordAnyTime');
  if (anyTime === true) {
    out.daysOfWeek = null;
    out.timeFrom = null;
    out.timeTo = null;
    return out;
  }
  const pattern = b.get('DayPattern')?.trim().toLowerCase();
  if (pattern === 'daily') out.daysOfWeek = null;
  else if (pattern === 'weekdays') out.daysOfWeek = [1, 2, 3, 4, 5];
  else if (pattern === 'weekends') out.daysOfWeek = [0, 6];
  else if (b.list('Days').length) {
    // Names only: anything else in the list (numbers, nulls, unknown names) is skipped.
    const names = WEEKDAYS.map((d) => d.toLowerCase());
    const days = [...new Set(b.list('Days').map((d) => names.indexOf(d.toLowerCase())).filter((i) => i >= 0))].sort((x, y) => x - y);
    // A list with no day names in it leaves the days alone; all seven is daily.
    if (days.length) out.daysOfWeek = days.length < 7 ? days : null;
  }
  // Only a rule shown as "any time" (no window, no days) gets a window from the posted StartDate when that is turned off.
  if (anyTime === false && (existing === null || (existing.timeFrom == null && existing.daysOfWeek == null))) {
    const raw = b.get('StartDate');
    if (raw !== undefined && raw.trim() !== '') {
      const t = new Date(raw).getTime();
      if (Number.isNaN(t)) throw badRequest('Invalid date');
      out.timeFrom = hhmm(t - 30 * 60_000);
      out.timeTo = hhmm(t + 30 * 60_000);
    }
  }
  return out;
}
