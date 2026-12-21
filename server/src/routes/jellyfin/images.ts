/** Jellyfin apps: artwork. A valid signed tag is the permission; without one the item must be visible to the caller. */
import { resolvePublicImage, sendImageFile } from '../../services/images.js';
import { imageTag, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { programDto } from '../../services/jellyfin/dto/livetv.js';
import { HttpError, notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

type Resolved = { path: string; mime: string };

/** The tag for the requested image of an item, picked the way itemDto names them. */
function tagFor(c: JfCall, type: string, index: number): string | null {
  const r = resolveItemGuid(c.auth!.user, c.params.itemId);
  if (r?.kind === 'channel') return type.toLowerCase() === 'primary' ? imageTag(r.channel.logoUrl) : null;
  if (r?.kind === 'program') {
    if (type.toLowerCase() !== 'primary') return null;
    const tags = programDto(r.program, r.channel, {}).ImageTags as Record<string, string>;
    return tags.Primary ?? null;
  }
  if (!r || r.kind !== 'item') return null;
  const it = r.item;
  switch (type.toLowerCase()) {
    case 'primary': return imageTag(it.type === 'episode' ? it.thumbUrl : null) ?? imageTag(it.posterUrl);
    case 'backdrop': return index === 0 ? imageTag(it.backdropUrl) : null;
    case 'logo': return imageTag(it.logoUrl);
    case 'thumb': return imageTag(it.thumbUrl);
    default: return null;
  }
}

export async function serveItemImage(c: JfCall) {
  const width = c.q.int('maxWidth') ?? c.q.int('width') ?? c.q.int('fillWidth');
  const w = width && width > 0 ? Math.min(width, 4000) : 0;
  const index = c.params.imageIndex === undefined ? 0 : /^\d+$/.test(c.params.imageIndex) ? parseInt(c.params.imageIndex, 10) : -1;
  let img: Resolved | null = null;
  let viaTag = false;
  const tag = c.q.get('tag');
  if (tag) {
    try {
      img = await resolvePublicImage(tag, w || undefined);
      viaTag = true;
    } catch (e) {
      if (!(e instanceof HttpError && e.statusCode === 404)) throw e;
    }
  }
  if (!img && c.auth && index >= 0) {
    const t = tagFor(c, c.params.imageType, index);
    if (t) img = await resolvePublicImage(t, w || undefined);
  }
  if (!img) throw notFound('Image not found');
  // Same headers as Vibe's own /images/:id: artwork can be refreshed behind a stable id, so revalidate by ETag. Only a
  // signed tag (the permission itself) may sit in a shared cache; artwork opened by the caller's token stays private.
  return sendImageFile(c.reply, c.req.headers['if-none-match'], img, viaTag ? 'public, max-age=604800' : 'private, max-age=604800');
}

route('GET', '/Items/{itemId}/Images/{imageType}', serveItemImage, { public: true, media: true });
route('GET', '/Items/{itemId}/Images/{imageType}/{imageIndex}', serveItemImage, { public: true, media: true });
