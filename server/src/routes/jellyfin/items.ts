/** Jellyfin apps: library views and single items. */
import { db } from '../../db.js';
import { allowedLibraryIds } from '../../services/items.js';
import { toLibrary } from '../../services/scanner.js';
import { itemDtos, libraryDto, nameItemDto, resolveItemGuid, viewDto } from '../../services/jellyfin/dto/item.js';
import { serverGuid } from '../../services/jellyfin/ids.js';
import { hasVisibleCollection, hasVisiblePlaylist } from '../../services/jellyfin/query.js';
import { notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

function views(c: JfCall) {
  const allowed = new Set(allowedLibraryIds(c.auth!.user));
  const Items = db.all('SELECT * FROM libraries ORDER BY sort_order, name').filter((l) => allowed.has(l.id)).map((l) => libraryDto(toLibrary(l)));
  if (hasVisibleCollection(c.auth!.user)) Items.push(viewDto('collections'));
  if (hasVisiblePlaylist(c.auth!.user)) Items.push(viewDto('playlists'));
  return { Items, TotalRecordCount: Items.length, StartIndex: 0 };
}

route('GET', '/UserViews', views);
route('GET', '/Users/{userId}/Views', views);

route('GET', '/Items/Root', () => ({ Id: serverGuid(), Type: 'UserRootFolder', Name: 'Media Folders', IsFolder: true }));

function single(c: JfCall) {
  const r = resolveItemGuid(c.auth!.user, c.params.itemId, true);
  if (!r) throw notFound('Item not found');
  if (r.kind === 'item') return itemDtos(c.auth!.user, [r.item], { full: true })[0];
  if (r.kind === 'library') return libraryDto(r.lib);
  if (r.kind === 'view') return viewDto(r.view);
  return nameItemDto(r.kind, r.name);
}

route('GET', '/Items/{itemId}', single);
route('GET', '/Users/{userId}/Items/{itemId}', single);
