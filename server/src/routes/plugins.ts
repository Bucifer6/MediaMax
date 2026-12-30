import fs from 'node:fs';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { authenticatePluginPage, pluginPageTokens } from '../services/auth.js';
import { authStillHolds, requireActingUser, requireAdmin, requireAdminDevice, extractToken, requireUser } from '../http.js';
import * as plugins from '../services/plugins.js';
import { notFound, badRequest } from '../util/errors.js';
import { mimeFor } from '../services/images.js';

const UI_MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

export default async function pluginRoutes(app: FastifyInstance) {
  /* ------------------------------ management ------------------------ */
  app.get('/admin/plugins', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return plugins.listPlugins(pluginPageTokens(requireAdmin(req)));
  });
  app.get<{ Querystring: { refresh?: string } }>('/admin/plugins/catalog', async (req) => {
    requireAdmin(req);
    return plugins.catalog(req.query.refresh === 'true');
  });
  app.post<{ Body: { id: string; version?: string } }>('/admin/plugins/install', async (req) => {
    const a = requireAdminDevice(req);
    if (!req.body?.id) throw badRequest('id required');
    return plugins.installFromCatalog(req.body.id, req.body.version, a.user, pluginPageTokens(a));
  });
  app.post('/admin/plugins/upload', async (req) => {
    requireAdminDevice(req);
    const file = await req.file({ limits: { fileSize: 50 * 1024 * 1024 } });
    if (!file) throw badRequest('Upload a .tar.gz plugin package (field "file")');
    const data = await file.toBuffer();
    await authStillHolds(req); // an upload takes its time
    const now = requireAdminDevice(req);
    return plugins.installUpload(data, now.user, pluginPageTokens(now));
  });
  app.post<{ Params: { id: string } }>('/admin/plugins/:id/enable', async (req) => {
    const a = requireAdmin(req);
    return plugins.setEnabled(req.params.id, true, a.user, pluginPageTokens(a));
  });
  app.post<{ Params: { id: string } }>('/admin/plugins/:id/disable', async (req) => {
    const a = requireAdmin(req);
    return plugins.setEnabled(req.params.id, false, a.user, pluginPageTokens(a));
  });
  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>('/admin/plugins/:id/settings', async (req) => {
    const a = requireAdmin(req);
    return plugins.updateSettings(req.params.id, req.body ?? {}, pluginPageTokens(a));
  });
  app.delete<{ Params: { id: string } }>('/admin/plugins/:id', async (req) => {
    const a = requireAdmin(req);
    await plugins.uninstall(req.params.id, a.user);
    return { ok: true };
  });

  /* --------------------------- plugin namespace --------------------- */
  // Admin page assets (sandboxed: plugin pages can't script the main app's origin storage).
  app.get<{ Params: { id: string; '*': string } }>('/plugins/:id/ui/*', async (req, reply) => {
    req.auth ??= authenticatePluginPage(extractToken(req), req.params.id);
    requireAdmin(req);
    const file = plugins.pluginUiFile(req.params.id, req.params['*'] || 'index.html');
    if (!file) throw notFound();
    const ext = file.slice(file.lastIndexOf('.')).toLowerCase();
    reply.header('Content-Security-Policy', "sandbox allow-scripts allow-forms; default-src 'self' 'unsafe-inline' data: blob:; connect-src 'self'")
      .header('Referrer-Policy', 'no-referrer').header('Cache-Control', 'no-store').type(UI_MIME[ext] ?? mimeFor(file));
    return fs.createReadStream(file);
  });

  const dispatch = async (req: FastifyRequest<{ Params: { id: string; '*': string } }>, reply: FastifyReply) => {
    const route = plugins.findRoute(req.params.id, req.method, req.params['*'] ?? '');
    if (!route) throw notFound('No such plugin route');
    req.auth ??= authenticatePluginPage(extractToken(req), req.params.id);
    if (route.auth === 'admin') requireAdmin(req);
    else if (route.auth !== 'public') requireUser(req);
    // Behind a media token an administrator is an ordinary user to the plugin too.
    const auth = req.auth && (route.auth === 'admin' ? req.auth : requireActingUser(req));
    const result = await route.handler({
      method: req.method, path: req.params['*'] ?? '', params: route.params, query: (req.query ?? {}) as Record<string, string>,
      body: req.body, user: auth?.user ?? null, headers: req.headers,
    });
    if (result === undefined) return reply.status(204).send();
    return result;
  };
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
    app.route({ method, url: '/plugins/:id/*', handler: dispatch });
  }
}
