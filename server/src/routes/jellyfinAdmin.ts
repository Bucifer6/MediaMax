/** Admin → Jellyfin apps: the on/off switch and the address to give people; Quick Connect approval for anyone signed in. */
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { JellyfinAdminState } from '@mediamax/shared';
import { logActivity } from '../services/activity.js';
import { noCache, remoteAddr, requireAdmin, requireAdminDevice, requireUser } from '../http.js';
import { qcApprove, qcPreview } from '../services/jellyfin/quickConnect.js';
import { listJellyfinDevices } from '../services/jellyfin/devices.js';
import { jellyfinWeb } from '../services/jellyfin/webArchive.js';
import { jellyfinAddress, jellyfinEnabled, setJellyfinEnabled } from '../services/jellyfin/settings.js';
import { badRequest, HttpError } from '../util/errors.js';

const MAX_UPLOAD = 400 * 1024 * 1024;
const state = (): JellyfinAdminState => {
  const address = jellyfinAddress();
  return { enabled: jellyfinEnabled(), address, webUrl: address + '/web/', web: jellyfinWeb().status(), offlinePath: jellyfinWeb().offlinePath };
};
/** A refused copy is the admin's to fix: 400, and the message always names the file to give. */
const refused = (e: unknown) =>
  e instanceof HttpError ? e : badRequest(e instanceof Error && e.message.includes('jellyfin_12.4.tar.gz') ? e.message : `${e instanceof Error ? e.message : e} (give the original jellyfin_12.4.tar.gz)`);
const busy = () => new HttpError(409, 'The Jellyfin website is already being installed', 'busy');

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
    if (enabled) jellyfinWeb().ensure().catch(() => {});
    return state();
  });
  app.post('/admin/jellyfin/web/download', async (req) => {
    requireAdminDevice(req);
    jellyfinWeb().ensure().catch(() => {});
    return jellyfinWeb().status();
  });
  app.post('/admin/jellyfin/web/upload', async (req) => {
    const { user } = requireAdminDevice(req);
    const file = await req.file({ limits: { fileSize: MAX_UPLOAD } });
    if (!file) throw badRequest('Upload jellyfin_12.4.tar.gz (field "file")');
    if (jellyfinWeb().busy()) {
      file.file.resume();
      throw busy();
    }
    await jellyfinWeb().installFrom(file.file, 'upload').catch((e) => {
      throw refused(e);
    });
    if (file.file.truncated) throw badRequest('That file is larger than allowed; give the original jellyfin_12.4.tar.gz');
    logActivity('settings', 'Jellyfin website installed from an uploaded copy', { userId: user.id });
    return jellyfinWeb().status();
  });
  // The offline copy is read from one fixed file in Vibe's data folder; the request body is never looked at.
  app.post('/admin/jellyfin/web/from-file', async (req) => {
    const { user } = requireAdminDevice(req);
    const p = jellyfinWeb().offlinePath;
    const missing = () => badRequest(`Put jellyfin_12.4.tar.gz in ${path.dirname(p)} first`);
    // lstat: a symlink (or a folder) in its place is refused, never followed.
    if (!fs.lstatSync(p, { throwIfNoEntry: false })?.isFile()) throw missing();
    if (jellyfinWeb().busy()) throw busy();
    let fd: number;
    try {
      // O_NOFOLLOW (where the platform has it) also refuses a symlink swapped in after the check above.
      fd = fs.openSync(p, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      if (!fs.fstatSync(fd).isFile()) {
        fs.closeSync(fd);
        throw new Error('not a file');
      }
    } catch {
      throw missing();
    }
    jellyfinWeb().installFrom(fs.createReadStream(p, { fd }), 'file').then(
      () => logActivity('settings', 'Jellyfin website installed from a copy on the server', { userId: user.id }),
      () => {},
    );
    return jellyfinWeb().status();
  });
  app.get('/admin/jellyfin/devices', async (req) => {
    requireAdmin(req);
    return listJellyfinDevices();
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
