/** Jellyfin apps: scrub-preview tiles, served from Vibe's own trickplay sheets for an item the user may see. */
import fs from 'node:fs';
import type { User } from '@mediamax/shared';
import { resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { vibeIdOf } from '../../services/jellyfin/ids.js';
import { sheetPath, trickplayInfo } from '../../services/trickplay.js';
import { notFound } from '../../util/errors.js';
import { route } from './router.js';

route('GET', '/Videos/{itemId}/Trickplay/{width}/{index}.jpg', (c) => {
  const r = resolveItemGuid(c.auth!.user as User, c.params.itemId!, true);
  if (r?.kind !== 'item' || !r.item.media?.length) throw notFound('Item not found');
  const media = r.item.media;
  // A MediaSourceId that is sent must name one of this item's files; only without one, the first file with sheets.
  const asked = c.q.get('mediaSourceId');
  let mediaId: string | undefined;
  if (asked !== undefined) {
    const id = vibeIdOf(asked, 'media');
    mediaId = id && media.some((m) => m.id === id) ? id : undefined;
  } else {
    mediaId = media.find((m) => trickplayInfo(m.id, '') !== null)?.id;
  }
  if (!mediaId) throw notFound('Media source not found');
  const info = trickplayInfo(mediaId, '');
  if (!info || Number(c.params.width) !== info.width) throw notFound('No trickplay at this width');
  const index = c.params.index!;
  if (!/^\d+$/.test(index) || Number(index) >= info.sheets.length) throw notFound('No such tile sheet');
  const p = sheetPath(mediaId, Number(index));
  if (!p || !fs.existsSync(p)) throw notFound('No such tile sheet');
  c.reply.type('image/jpeg').header('Cache-Control', 'private, max-age=604800');
  return fs.createReadStream(p);
}, { media: true });
