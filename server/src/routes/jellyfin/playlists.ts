/** Jellyfin apps: playlists, reading (the Playlists view is in query.ts). */
import type { User } from '@mediamax/shared';
import {
  addToContainer, assertPlaylistTakes, assertWritablePlaylist, createContainer, deletePlaylistRow, getChildren, getContainer,
  playlistKindForItems, removeFromContainer, reorderPlaylist, updatePlaylist,
} from '../../services/items.js';
import { db, type Row } from '../../db.js';
import { itemDtos, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { deleteRecording, isRecordingItem } from '../../services/jellyfin/livetv.js';
import { fromGuid, toGuid, vibeIdOf } from '../../services/jellyfin/ids.js';
import { badRequest, notFound } from '../../util/errors.js';
import { toInt } from '../../util/misc.js';
import { bodyField, manageInVibe, route, type JfCall } from './router.js';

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

/* ------------------------------- writing ------------------------------- */

/** The item ids a body field (array or comma-joined string) or the query names: unknown GUIDs and other kinds dropped, no repeats. */
function ids(c: JfCall, name: string): string[] {
  const b = bodyField(c.body, name);
  let raw: string[];
  if (b === undefined || b === null) raw = c.q.list(name);
  else if (typeof b === 'string') raw = b.split(',').map((v) => v.trim()).filter(Boolean);
  else if (Array.isArray(b) && b.every((x) => typeof x === 'string')) raw = b as string[];
  else throw badRequest(`${name} must be a list of item ids`);
  const out: string[] = [];
  for (const g of raw) {
    const id = vibeIdOf(g, 'item');
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** A smart playlist is filled by its rules. */
function assertListPlaylist(row: Row): void {
  if (row.smart) throw badRequest('A smart playlist is filled by its rules');
}

/** A UserId (query or body) that isn't the caller's. */
function assertCaller(c: JfCall): void {
  const b = bodyField(c.body, 'UserId');
  const raw = typeof b === 'string' ? b : c.q.get('userId');
  if (raw === undefined || raw === '') return;
  const f = fromGuid(raw);
  if (f?.kind !== 'user' || f.vibeId !== user(c).id) throw manageInVibe('/playlists');
}

function bodyName(c: JfCall): string | undefined {
  const n = bodyField(c.body, 'Name');
  if (n === undefined || n === null) return undefined;
  if (typeof n !== 'string') throw badRequest('Name must be text');
  return n;
}

const visibleOrder = (c: JfCall, id: string) => getChildren(user(c), id, { limit: 2000 }).items.map((i) => i.id);

/** A writable, list-filled playlist of this caller. */
function writable(c: JfCall) {
  const row = playlistOf(c, c.params.playlistId);
  assertWritablePlaylist(row, user(c));
  assertListPlaylist(row);
  return row;
}

route('POST', '/Playlists', (c) => {
  const u = user(c);
  assertCaller(c);
  const name = bodyName(c) ?? c.q.get('name');
  const list = ids(c, 'ids');
  const mt = bodyField(c.body, 'MediaType');
  const mediaType = typeof mt === 'string' ? mt : c.q.get('mediaType');
  const isPublic = bodyField(c.body, 'IsPublic');
  const mine = playlistKindForItems(list);
  let kind: 'music' | 'podcasts' | 'audiobooks' | 'video' | null = null;
  if (mediaType?.toLowerCase() === 'audio') kind = mine === 'music' || mine === 'podcasts' || mine === 'audiobooks' ? mine : 'music';
  else if (mediaType?.toLowerCase() === 'video') kind = 'video';
  if (kind && mine && mine !== kind) throw badRequest(`These items don't belong in a ${kind} playlist`);
  const id = createContainer('playlist', name as string, u.id, list, undefined, u, kind);
  if (isPublic === true) updatePlaylist(u, id, { shared: true });
  return { Id: toGuid('item', id) };
});

route('POST', '/Playlists/{playlistId}', (c) => {
  const u = user(c);
  const row = playlistOf(c, c.params.playlistId);
  assertWritablePlaylist(row, u);
  const name = bodyName(c);
  const pub = bodyField(c.body, 'IsPublic');
  const hasIds = bodyField(c.body, 'Ids') !== undefined && bodyField(c.body, 'Ids') !== null;
  const list = hasIds ? ids(c, 'Ids') : [];
  if (hasIds) {
    assertListPlaylist(row);
    assertPlaylistTakes(row.id, list);
  }
  if (name !== undefined || typeof pub === 'boolean') updatePlaylist(u, row.id, { title: name, shared: typeof pub === 'boolean' ? pub : undefined });
  if (hasIds) {
    db.tx(() => {
      removeFromContainer(row.id, visibleOrder(c, row.id));
      addToContainer(row.id, list, u);
    });
  }
  return undefined;
});

route('POST', '/Playlists/{playlistId}/Items', (c) => {
  const u = user(c);
  assertCaller(c);
  const row = writable(c);
  const list = ids(c, 'ids');
  assertPlaylistTakes(row.id, list);
  const pos = c.q.get('position');
  if (pos !== undefined && !/^\d{1,9}$/.test(pos.trim())) throw badRequest('position must be a whole number');
  addToContainer(row.id, list, u);
  if (pos !== undefined) {
    const added = new Set(list);
    const order = visibleOrder(c, row.id);
    const spliced = list.filter((x) => order.includes(x));
    const rest = order.filter((x) => !added.has(x));
    rest.splice(Math.min(parseInt(pos, 10), rest.length), 0, ...spliced);
    reorderPlaylist(u, row.id, rest);
  }
  return undefined;
});

route('DELETE', '/Playlists/{playlistId}/Items', (c) => {
  const row = writable(c);
  const list = ids(c, 'entryIds');
  if (list.length) removeFromContainer(row.id, list);
  return undefined;
});

route('POST', '/Playlists/{playlistId}/Items/{itemId}/Move/{newIndex}', (c) => {
  const row = writable(c);
  if (!/^\d{1,9}$/.test(c.params.newIndex)) throw badRequest('newIndex must be a whole number');
  const order = visibleOrder(c, row.id);
  const entry = vibeIdOf(c.params.itemId, 'item');
  if (!entry || !order.includes(entry)) throw notFound('Item not found in this playlist');
  const rest = order.filter((x) => x !== entry);
  rest.splice(Math.min(parseInt(c.params.newIndex, 10), order.length - 1), 0, entry);
  reorderPlaylist(user(c), row.id, rest);
  return undefined;
});

for (const method of ['POST', 'DELETE'] as const) {
  route(method, '/Playlists/{playlistId}/Users/{userId}', (c) => {
    playlistOf(c, c.params.playlistId);
    throw manageInVibe('/playlists');
  });
}

route('DELETE', '/Items/{itemId}', (c) => {
  const u = user(c);
  const r = resolveItemGuid(u, c.params.itemId);
  if (!r) throw notFound('Item not found');
  // Channels, programmes and recordings folders are never deleted here, and are not library titles either.
  if (r.kind === 'channel' || r.kind === 'program' || r.kind === 'recordingFolder') throw notFound('Item not found');
  // A recording's item: Vibe's cancelRecording deletes its files, item and row (the owner or an admin; 403 otherwise).
  if (r.kind === 'item' && isRecordingItem(u, r.item.id)) {
    deleteRecording(u, toGuid('item', r.item.id));
    return undefined;
  }
  if (r.kind === 'item' && r.item.type === 'playlist') {
    assertWritablePlaylist(playlistOf(c, c.params.itemId), u);
    deletePlaylistRow(r.item.id, u.id);
    return undefined;
  }
  throw manageInVibe('/');
});
