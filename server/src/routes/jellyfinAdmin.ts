/** Admin → Jellyfin apps: the on/off switch and the address to give people; Quick Connect approval for anyone signed in. */
import type { FastifyInstance } from 'fastify';
import { noCache, remoteAddr, requireAdmin, requireAdminDevice, requireUser } from '../http.js';
import { qcApprove, qcPreview } from '../services/jellyfin/quickConnect.js';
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

  // Quick Connect: a profile session is enough (the Jellyfin app is signed in to the profile that approves).
  app.get<{ Querystring: { code?: string } }>('/jellyfin/quick-connect/preview', async (req, reply) => {
    noCache(reply);
    return qcPreview(requireUser(req), String(req.query.code ?? ''), remoteAddr(req));
  });
  app.post<{ Body: { code?: unknown } }>('/jellyfin/quick-connect', async (req) => {
    const { deviceName } = qcApprove(requireUser(req), String(req.body?.code ?? ''), remoteAddr(req));
    return { ok: true as const, deviceName };
  });
}
