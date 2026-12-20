/** Jellyfin apps: library views and single items. */
import { db } from '../../db.js';
import { allowedLibraryIds } from '../../services/items.js';
import { toLibrary } from '../../services/scanner.js';
import { itemDto, libraryDto, nameItemDto, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { serverGuid } from '../../services/jellyfin/ids.js';
import { notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

function views(c: JfCall) {
  const allowed = new Set(allowedLibraryIds(c.auth!.user));
  const Items = db.all('SELECT * FROM libraries ORDER BY sort_order, name').filter((l) => allowed.has(l.id)).map((l) => libraryDto(toLibrary(l)));
  return { Items, TotalRecordCount: Items.length, StartIndex: 0 };
}

route('GET', '/UserViews', views);
route('GET', '/Users/{userId}/Views', views);

route('GET', '/Items/Root', () => ({ Id: serverGuid(), Type: 'UserRootFolder', Name: 'Media Folders', IsFolder: true }));

function single(c: JfCall) {
  const r = resolveItemGuid(c.auth!.user, c.params.itemId, true);
  if (!r) throw notFound('Item not found');
  if (r.kind === 'item') return itemDto(r.item, { full: true });
  if (r.kind === 'library') return libraryDto(r.lib);
  return nameItemDto(r.kind, r.name);
}

route('GET', '/Items/{itemId}', single);
route('GET', '/Users/{userId}/Items/{itemId}', single);
