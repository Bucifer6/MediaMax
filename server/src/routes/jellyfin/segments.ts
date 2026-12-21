/** Jellyfin apps: media segments (skip intro and credits) from Vibe's own and crowd markers. */
import type { User } from '@mediamax/shared';
import { resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { segmentDtos } from '../../services/jellyfin/dto/segments.js';
import { crowdMarkers } from '../../services/playback.js';
import { notFound } from '../../util/errors.js';
import { route } from './router.js';

// Android TV asks with the item GUID, the website with MediaSource.Id; both resolve to the item (with its markers).
route('GET', '/MediaSegments/{itemId}', async (c) => {
  const r = resolveItemGuid(c.auth!.user as User, c.params.itemId, true);
  if (r?.kind !== 'item') throw notFound('Item not found');
  const markers = await crowdMarkers(r.item.id, r.item.markers ?? []);
  const Items = segmentDtos(r.item.id, markers, c.q.list('includeSegmentTypes'));
  return { Items, TotalRecordCount: Items.length, StartIndex: 0 };
});
