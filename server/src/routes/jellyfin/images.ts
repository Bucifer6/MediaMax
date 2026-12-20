/** Jellyfin apps: artwork. A valid signed tag is the permission; without one the item must be visible to the caller. */
import fs from 'node:fs';
import { resolvePublicImage } from '../../services/images.js';
import { imageTag, resolveItemGuid } from '../../services/jellyfin/dto/item.js';
import { HttpError, notFound } from '../../util/errors.js';
import { route, type JfCall } from './router.js';

type Resolved = { path: string; mime: string };

/** The tag for the requested image of an item, picked the way itemDto names them. */
function tagFor(c: JfCall, type: string, index: number): string | null {
  const r = resolveItemGuid(c.auth!.user, c.params.itemId);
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

async function image(c: JfCall) {
  const width = c.q.int('maxWidth') ?? c.q.int('width') ?? c.q.int('fillWidth');
  const w = width && width > 0 ? Math.min(width, 4000) : 0;
  const index = c.params.imageIndex === undefined ? 0 : /^\d+$/.test(c.params.imageIndex) ? parseInt(c.params.imageIndex, 10) : -1;
  let img: Resolved | null = null;
  const tag = c.q.get('tag');
  if (tag) {
    try {
      img = await resolvePublicImage(tag, w || undefined);
    } catch (e) {
      if (!(e instanceof HttpError && e.statusCode === 404)) throw e;
    }
  }
  if (!img && c.auth && index >= 0) {
    const t = tagFor(c, c.params.imageType, index);
    if (t) img = await resolvePublicImage(t, w || undefined);
  }
  if (!img) throw notFound('Image not found');
  // Same headers as Vibe's own /images/:id: artwork can be refreshed behind a stable id, so revalidate by ETag.
  const st = await fs.promises.stat(img.path);
  const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  c.reply.header('Cache-Control', 'public, max-age=604800').header('ETag', etag).header('Last-Modified', st.mtime.toUTCString())
    .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox").type(img.mime);
  const inm = c.req.headers['if-none-match'];
  if (inm && inm.split(',').some((t) => t.trim() === etag)) return c.reply.code(304).send();
  c.reply.header('Content-Length', String(st.size));
  return fs.createReadStream(img.path);
}

route('GET', '/Items/{itemId}/Images/{imageType}', image, { public: true, media: true });
route('GET', '/Items/{itemId}/Images/{imageType}/{imageIndex}', image, { public: true, media: true });
