import type { FastifyInstance } from 'fastify';
import { requireAdmin } from '../http.js';
import { badRequest } from '../util/errors.js';
import { assertCanSee } from '../services/items.js';
import { reqT } from '../services/translate.js';
import { cancelOcrJob, clearFinishedOcr, enqueueOcr, kickOcrQueue, ocrItemStatus, ocrStatus, stopOcr } from '../services/subocr/queue.js';

/** Bitmap subtitles → text (OCR): queue status, per-title "Convert to text", run / stop. Admins only. */
export default async function subtitleOcrRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { refresh?: string } }>('/admin/subtitles/ocr', async (req) => {
    requireAdmin(req);
    return ocrStatus(reqT(req), req.query.refresh === '1');
  });

  app.get<{ Params: { id: string } }>('/items/:id/subtitles/ocr', async (req) => {
    const { user } = requireAdmin(req);
    assertCanSee(user, req.params.id);
    return ocrItemStatus(req.params.id, reqT(req));
  });

  // Queue a title's bitmap tracks (or one, `index`) and start reading at once (one track at a time, low priority).
  app.post<{ Body: { itemId?: string; index?: number | null } }>('/admin/subtitles/ocr/queue', async (req) => {
    const { user } = requireAdmin(req);
    const { itemId, index } = req.body ?? {};
    if (!itemId || typeof itemId !== 'string') throw badRequest('itemId is required');
    if (index != null && !Number.isInteger(index)) throw badRequest('index must be a whole number');
    assertCanSee(user, itemId);
    let jobs;
    try {
      jobs = enqueueOcr(itemId, index ?? null);
    } catch (e) {
      throw badRequest((e as Error).message);
    }
    kickOcrQueue();
    return jobs;
  });

  app.post('/admin/subtitles/ocr/run', async (req) => {
    requireAdmin(req);
    kickOcrQueue();
    return { ok: true };
  });

  app.post('/admin/subtitles/ocr/stop', async (req) => {
    requireAdmin(req);
    stopOcr();
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/admin/subtitles/ocr/jobs/:id', async (req) => {
    requireAdmin(req);
    cancelOcrJob(req.params.id);
    return { ok: true };
  });

  app.post<{ Body: { status?: 'done' | 'error' | 'skipped' | 'all' } }>('/admin/subtitles/ocr/clear', async (req) => {
    requireAdmin(req);
    const st = req.body?.status ?? 'all';
    if (!['done', 'error', 'skipped', 'all'].includes(st)) throw badRequest('Invalid status');
    clearFinishedOcr(st);
    return { ok: true };
  });
}
