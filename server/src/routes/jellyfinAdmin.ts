/** Admin → Jellyfin apps: the on/off switch and the address to give people. */
import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireAdminDevice } from '../http.js';
import { jellyfinAddress, jellyfinEnabled, setJellyfinEnabled } from '../services/jellyfin/settings.js';
import { badRequest } from '../util/errors.js';

const state = () => ({ enabled: jellyfinEnabled(), address: jellyfinAddress() });

export default async function jellyfinAdminRoutes(app: FastifyInstance) {
  app.get('/admin/jellyfin', async (req) => {
    requireAdmin(req);
    return state();
  });
  app.put<{ Body: { enabled?: unknown } }>('/admin/jellyfin', async (req) => {
    const { user } = requireAdminDevice(req);
    const enabled = req.body?.enabled;
    if (typeof enabled !== 'boolean') throw badRequest('enabled must be true or false');
    if (enabled !== jellyfinEnabled()) setJellyfinEnabled(enabled, user);
    return state();
  });
}
