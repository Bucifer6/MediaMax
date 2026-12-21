/**
 * Jellyfin apps: playback progress reports, watched and favourites. Progress goes to Vibe's own session (the Jellyfin
 * PlaySessionId is the Vibe playback session id) and, with the ItemId, still saves the resume point when the session is
 * gone (after a server restart).
 */
import type { MediaSource } from '@mediamax/shared';
import { getItem, setFavorite, setPlayed } from '../../services/items.js';
import { deviceSession, getSession, sessionProgress } from '../../services/playback.js';
import { jfStreamIndex } from '../../services/jellyfin/dto/media.js';
import { userDataDto } from '../../services/jellyfin/dto/item.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { ticksToMs } from '../../services/jellyfin/ticks.js';
import { HttpError, notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

const unauthorized = () => new HttpError(401, 'Authentication required', 'unauthorized');

/** A body field by name, matched without regard to case. */
function field(body: unknown, name: string): unknown {
  if (!body || typeof body !== 'object') return undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(body)) if (k.toLowerCase() === want) return v;
  return undefined;
}

function report(c: JfCall, stopped: boolean) {
  if (!c.auth) throw unauthorized();
  const itemGuid = field(c.body, 'ItemId');
  const itemId = typeof itemGuid === 'string' ? vibeIdOf(itemGuid, 'item') ?? undefined : undefined;
  let sid = field(c.body, 'PlaySessionId');
  // The website sends none (or a stale one): this device's newest session for the item stands in (R2-8).
  if (typeof sid !== 'string' || !sid || !getSession(sid)) sid = deviceSession(c.auth.deviceRowId, itemId) ?? sid;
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

/** Apply a change to the item (404 when it isn't one the user may see) and answer with its user data. */
function change(c: JfCall, apply: (user: NonNullable<JfCall['auth']>['user'], id: string) => unknown) {
  if (!c.auth) throw unauthorized();
  const id = vibeIdOf(c.params.itemId, 'item');
  if (!id) throw notFound('Item not found');
  apply(c.auth.user, id);
  return userDataDto(getItem(c.auth.user, id, false));
}

for (const [method, played] of [['POST', true], ['DELETE', false]] as const) {
  const h = (c: JfCall) => change(c, (u, id) => setPlayed(u, id, played));
  route(method, '/UserPlayedItems/{itemId}', h);
  route(method, '/Users/{userId}/PlayedItems/{itemId}', h);
  const f = (c: JfCall) => change(c, (u, id) => setFavorite(u, id, played));
  route(method, '/UserFavoriteItems/{itemId}', f);
  route(method, '/Users/{userId}/FavoriteItems/{itemId}', f);
}

route('GET', '/UserItems/{itemId}/UserData', (c) => change(c, () => undefined));
