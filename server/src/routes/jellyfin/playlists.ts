/** Jellyfin apps: playlists, reading (the Playlists view is in query.ts). */
import type { User } from '@mediamax/shared';
import { getChildren, getContainer } from '../../services/items.js';
import { itemDtos } from '../../services/jellyfin/dto/item.js';
import { fromGuid, toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { route, type JfCall } from './router.js';

const user = (c: JfCall) => c.auth!.user as User;

/** The playlist row this GUID names and this viewer may read; anything else (including someone's private playlist) is 404. */
function playlistOf(c: JfCall, guid: string | undefined) {
  const id = vibeIdOf(guid, 'item');
  if (!id) throw notFound('Playlist not found');
  return getContainer(id, 'playlist', user(c));
}

route('GET', '/Playlists/{playlistId}', (c) => {
  const row = playlistOf(c, c.params.playlistId);
  const members = getChildren(user(c), row.id, { limit: 2000 }).items;
  return { OpenAccess: !!row.shared, Shares: [], ItemIds: members.map((i) => toGuid('item', i.id)) };
});

route('GET', '/Playlists/{playlistId}/Items', (c) => {
  const u = user(c);
  const row = playlistOf(c, c.params.playlistId);
  const limit = toInt(c.q.int('limit'), 200, 1, 2000);
  const offset = toInt(c.q.int('startIndex'), 0, 0);
  const r = getChildren(u, row.id, { limit, offset });
  const Items = itemDtos(u, r.items).map((d) => ({ ...d, PlaylistItemId: d.Id }));
  return { Items, TotalRecordCount: r.total, StartIndex: offset };
});

route('GET', '/Playlists/{playlistId}/Users', (c) => {
  playlistOf(c, c.params.playlistId);
  return [];
});

route('GET', '/Playlists/{playlistId}/Users/{userId}', (c) => {
  const row = playlistOf(c, c.params.playlistId);
  const me = user(c);
  const m = fromGuid(c.params.userId);
  if (m?.kind !== 'user' || m.vibeId !== me.id) throw notFound('User not found');
  return { UserId: toGuid('user', me.id), CanEdit: row.owner_id === me.id && !row.generated && !row.smart };
});
