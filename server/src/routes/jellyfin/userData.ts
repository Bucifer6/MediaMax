/**
 * Jellyfin apps: playback progress reports, watched and favourites. Progress goes to Vibe's own session (the Jellyfin
 * PlaySessionId is the Vibe playback session id) and, with the ItemId, still saves the resume point when the session is
 * gone (after a server restart).
 */
import type { MediaSource } from '@mediamax/shared';
import { getItem, setFavorite, setPlayed } from '../../services/items.js';
import { accessibleChannelRow, setChannelFavorite } from '../../services/livetv/livetv.js';
import { deviceSession, getSession, sessionProgress } from '../../services/playback.js';
import { jfStreamIndex } from '../../services/jellyfin/dto/media.js';
import { userDataDto } from '../../services/jellyfin/dto/item.js';
import { channelUserData } from '../../services/jellyfin/dto/livetv.js';
import { db } from '../../db.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { ticksToMs } from '../../services/jellyfin/ticks.js';
import { HttpError, notFound } from '../../util/errors.js';
import { bodyField as field, route, type JfCall } from './router.js';

const unauthorized = () => new HttpError(401, 'Authentication required', 'unauthorized');

function report(c: JfCall, stopped: boolean) {
  if (!c.auth) throw unauthorized();
  const itemGuid = field(c.body, 'ItemId');
  const itemId = typeof itemGuid === 'string' ? vibeIdOf(itemGuid, 'item') ?? undefined : undefined;
  const channelId = typeof itemGuid === 'string' ? vibeIdOf(itemGuid, 'channel') : null;
  const userId = c.auth.user.id;
  const mine = (v: unknown): v is string => typeof v === 'string' && !!v && getSession(v)?.ctx.user.id === userId;
  const playSession = field(c.body, 'PlaySessionId');
  const liveStream = field(c.body, 'LiveStreamId');
  let sid: unknown;
  if (mine(playSession)) sid = playSession;
  // A live stream's id is its Vibe session too (an app that sends only that).
  else if (mine(liveStream)) sid = liveStream;
  else if (channelId) {
    // This device's session only when it plays that channel: after a flip, a late report for the old channel must
    // not reach the new one. Nothing else stands in for a channel.
    const d = deviceSession(c.auth.deviceRowId);
    if (!d || getSession(d)?.channelId !== channelId) return undefined;
    sid = d;
  } else {
    sid = playSession;
    // The website sends none (or a stale one): this device's newest session for the item stands in (R2-8).
    if (typeof sid !== 'string' || !sid || !getSession(sid)) sid = deviceSession(c.auth.deviceRowId, itemId) ?? sid;
  }
  const rawSub = field(c.body, 'SubtitleStreamIndex');
  // null, '' or missing: unchanged.
  const sub = rawSub === null || rawSub === undefined || rawSub === '' ? NaN : Number(rawSub);
  const state = stopped ? 'stopped' : field(c.body, 'IsPaused') === true ? 'paused' : 'playing';
  let subtitle: number | null | undefined;
  if (Number.isFinite(sub)) {
    if (sub < 0) subtitle = null;
    else {
      // The report names the track by Jellyfin position: translate it with the map of the session's media.
      const s = typeof sid === 'string' ? getSession(sid) : undefined;
      let media: MediaSource | undefined;
      try {
        media = s?.itemId ? getItem(c.auth.user, s.itemId, true).media?.find((m) => m.id === s.mediaId) : undefined;
      } catch {
        /* an item the user can no longer see: unchanged */
      }
      subtitle = media ? jfStreamIndex(media).toVibe(sub) : undefined;
    }
  }
  sessionProgress(c.auth, typeof sid === 'string' ? sid : '', ticksToMs(field(c.body, 'PositionTicks')) ?? 0, state, undefined, subtitle, itemId);
  return undefined;
}

route('POST', '/Sessions/Playing', (c) => report(c, false));
route('POST', '/Sessions/Playing/Progress', (c) => report(c, false));
route('POST', '/Sessions/Playing/Stopped', (c) => report(c, true));
route('POST', '/Sessions/Playing/Ping', () => undefined);

/**
 * A channel's user data (only the favourite is kept), after `fav` is applied when given. Vibe's accessibleChannelRow
 * decides who may see the channel; no Live TV, or a hidden channel, is 404 as for an item the user can't see.
 */
function channelData(c: JfCall, channelId: string, fav?: boolean) {
  if (!c.auth) throw unauthorized();
  const user = c.auth.user;
  try {
    accessibleChannelRow(user, channelId);
  } catch (e) {
    if (e instanceof HttpError && (e.statusCode === 403 || e.statusCode === 404)) throw notFound('Item not found');
    throw e;
  }
  if (fav !== undefined) setChannelFavorite(user, channelId, fav);
  const favorite = !!db.get('SELECT 1 FROM channel_favorites WHERE user_id = ? AND channel_id = ?', user.id, channelId);
  return channelUserData({ id: channelId, favorite });
}

/** Apply a change to the item (404 when it isn't one the user may see) and answer with its user data. */
function change(c: JfCall, apply: (user: NonNullable<JfCall['auth']>['user'], id: string) => unknown) {
  if (!c.auth) throw unauthorized();
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  apply(c.auth.user, id);
  return userDataDto(getItem(c.auth.user, id, false));
}

for (const [method, played] of [['POST', true], ['DELETE', false]] as const) {
  // Played state has no meaning for a channel: a channel GUID stays 404 there.
  const h = (c: JfCall) => change(c, (u, id) => setPlayed(u, id, played));
  route(method, '/UserPlayedItems/{itemId}', h);
  route(method, '/Users/{userId}/PlayedItems/{itemId}', h);
  const f = (c: JfCall) => {
    const ch = vibeIdOf(c.params.itemId, 'channel');
    return ch ? channelData(c, ch, played) : change(c, (u, id) => setFavorite(u, id, played));
  };
  route(method, '/UserFavoriteItems/{itemId}', f);
  route(method, '/Users/{userId}/FavoriteItems/{itemId}', f);
}

route('GET', '/UserItems/{itemId}/UserData', (c) => {
  const ch = vibeIdOf(c.params.itemId, 'channel');
  return ch ? channelData(c, ch) : change(c, () => undefined);
});
