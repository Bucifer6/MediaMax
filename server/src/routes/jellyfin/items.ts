/** Jellyfin apps: library views and single items. */
import type { Item } from '@mediamax/shared';
import { db } from '../../db.js';
import { allowedLibraryIds, getItem } from '../../services/items.js';
import { toLibrary } from '../../services/scanner.js';
import { itemDtos, libraryDto, nameItemDto, resolveItemGuid, viewDto } from '../../services/jellyfin/dto/item.js';
import { activeTimersForPrograms } from '../../services/dvr.js';
import { channelDto, programDto } from '../../services/jellyfin/dto/livetv.js';
import { serverGuid } from '../../services/jellyfin/ids.js';
import { liveTvAllowed, recordingFolderDto } from '../../services/jellyfin/livetv.js';
import { hasVisibleCollection, hasVisiblePlaylist } from '../../services/jellyfin/query.js';
import { HttpError, notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

function views(c: JfCall) {
  const allowed = new Set(allowedLibraryIds(c.auth!.user));
  const Items = db.all('SELECT * FROM libraries ORDER BY sort_order, name').filter((l) => allowed.has(l.id)).map((l) => libraryDto(toLibrary(l)));
  if (hasVisibleCollection(c.auth!.user)) Items.push(viewDto('collections'));
  if (hasVisiblePlaylist(c.auth!.user)) Items.push(viewDto('playlists'));
  if (liveTvAllowed(c.auth!.user)) Items.push(viewDto('livetv'));
  return { Items, TotalRecordCount: Items.length, StartIndex: 0 };
}

route('GET', '/UserViews', views);
route('GET', '/Users/{userId}/Views', views);

route('GET', '/Items/Root', () => ({ Id: serverGuid(), Type: 'UserRootFolder', Name: 'Media Folders', IsFolder: true }));

function single(c: JfCall) {
  const r = resolveItemGuid(c.auth!.user, c.params.itemId, true);
  if (!r) throw notFound('Item not found');
  if (r.kind === 'item') return itemDtos(c.auth!.user, [r.item], { full: true, trickplay: true })[0];
  if (r.kind === 'library') return libraryDto(r.lib);
  if (r.kind === 'view') return viewDto(r.view);
  if (r.kind === 'channel') return channelDto(r.channel, { currentProgram: true });
  if (r.kind === 'program') {
    const timer = activeTimersForPrograms(c.auth!.user, [r.program.id]).get(r.program.id) ?? null;
    return programDto(r.program, r.channel, { timer });
  }
  if (r.kind === 'recordingFolder') return recordingFolderDto(c.auth!.user, r.rule);
  return nameItemDto(r.kind, r.name);
}

route('GET', '/Items/{itemId}', single);
route('GET', '/Users/{userId}/Items/{itemId}', single);

/**
 * The item's parents, closest first, then its library: a parent the viewer cannot see ends the walk, and the library
 * is listed only when it is one of theirs. Collections, playlists, libraries and name items have none.
 */
function ancestors(c: JfCall) {
  const user = c.auth!.user;
  const r = resolveItemGuid(user, c.params.itemId);
  if (!r) throw notFound('Item not found');
  if (r.kind !== 'item' || r.item.type === 'collection' || r.item.type === 'playlist') return [];
  const parents: Item[] = [];
  for (const id of [r.item.parentId, r.item.grandparentId]) {
    if (!id || parents.some((p) => p.id === id)) continue;
    try {
      parents.push(getItem(user, id, false));
    } catch (e) {
      if (e instanceof HttpError && e.statusCode === 404) break;
      throw e;
    }
  }
  const out: unknown[] = parents.length ? itemDtos(user, parents) : [];
  const libId = r.item.libraryId;
  if (libId && allowedLibraryIds(user).includes(libId)) {
    const row = db.get('SELECT * FROM libraries WHERE id = ?', libId);
    if (row) out.push(libraryDto(toLibrary(row)));
  }
  return out;
}

route('GET', '/Items/{itemId}/Ancestors', ancestors);
