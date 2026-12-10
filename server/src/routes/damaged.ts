/** Damaged tracks (services/damaged.ts): anyone reports, admins list, dismiss and delete. */
import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireUser } from '../http.js';
import { cancelDamaged, damagedState, deleteDamaged, dismissDamaged, findUnreadable, listDamaged, reportDamaged } from '../services/damaged.js';
import { assertCanSee } from '../services/items.js';

export default async function damagedRoutes(app: FastifyInstance) {
  app.post<{ Params: { id: string }; Body: { reason?: string; note?: string } }>('/items/:id/damaged', async (req) => reportDamaged(requireUser(req).user, req.params.id, req.body ?? {}));
  app.get<{ Params: { id: string } }>('/items/:id/damaged', async (req) => {
    const user = requireUser(req).user;
    assertCanSee(user, req.params.id);
    return damagedState(user, req.params.id);
  });
  app.delete<{ Params: { id: string } }>('/items/:id/damaged', async (req) => cancelDamaged(requireUser(req).user, req.params.id));
  app.get('/damaged', async (req) => listDamaged(requireAdmin(req).user));
  app.post('/damaged/scan', async (req) => {
    requireAdmin(req);
    return findUnreadable();
  });
  app.post<{ Body: { itemIds?: unknown } }>('/damaged/dismiss', async (req) => {
    requireAdmin(req);
    return dismissDamaged(req.body?.itemIds);
  });
  app.post<{ Body: { itemIds?: unknown } }>('/damaged/delete', async (req) => deleteDamaged(requireAdmin(req).user, req.body?.itemIds));
}
