/**
 * Jellyfin apps: Live TV (`/LiveTv/*`). Every answer goes through Vibe's own Live TV services, so hidden channels and
 * categories, disabled sources and the Live TV permission hold here exactly as in Vibe.
 */
import type { User } from '@mediamax/shared';
import { db } from '../../db.js';
import { activeTimersForPrograms } from '../../services/dvr.js';
import { assertLive, getChannel } from '../../services/livetv/livetv.js';
import { channelDto, programDto } from '../../services/jellyfin/dto/livetv.js';
import { toGuid, toGuids, vibeIdOf } from '../../services/jellyfin/ids.js';
import { guideRange, jfChannels, programById, queryPrograms } from '../../services/jellyfin/livetv.js';
import { badRequest, notFound } from '../../util/errors.js';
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

/* Tuner and guide administration is Vibe's (Admin → Live TV): read-only stand-ins; the writes are in dashboard.ts. */
route('GET', '/LiveTv/TunerHosts/Types', () => []);
route('GET', '/LiveTv/ListingProviders/Default', () => ({}));
