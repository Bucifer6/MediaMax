/**
 * Jellyfin apps: Live TV (`/LiveTv/*`). Every answer goes through Vibe's own Live TV services, so hidden channels and
 * categories, disabled sources and the Live TV permission hold here exactly as in Vibe.
 */
import type { User } from '@mediamax/shared';
import { db } from '../../db.js';
import { assertLive, getChannel } from '../../services/livetv/livetv.js';
import { channelDto } from '../../services/jellyfin/dto/livetv.js';
import { toGuid, toGuids, vibeIdOf } from '../../services/jellyfin/ids.js';
import { guideRange, jfChannels } from '../../services/jellyfin/livetv.js';
import { notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { route, type JfCall } from './router.js';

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

/* Tuner and guide administration is Vibe's (Admin → Live TV): read-only stand-ins; the writes are in dashboard.ts. */
route('GET', '/LiveTv/TunerHosts/Types', () => []);
route('GET', '/LiveTv/ListingProviders/Default', () => ({}));
