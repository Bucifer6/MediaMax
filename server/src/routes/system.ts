import fs from 'node:fs';
import { hasSourcePlugins, searchKinds } from '../services/sources.js';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { BandwidthReport, DashboardStats, DirectoryEntry, ServerSettings, SetupRequest, SystemInfo } from '@mediamax/shared';
import { db } from '../db.js';
import { config } from '../config.js';
import { authStillHolds, requireAdmin, requireAdminDevice, requireUser, deviceFromRequest, remoteAddr, noCache } from '../http.js';
import { getSettings, updateSettings, serverId, publicSettings } from '../services/settings.js';
import { getBranding, updateBranding } from '../services/branding.js';
import { consumeDeviceTicket, issueDeviceTicket, createUserHashed, hashUserSecrets, issueToken, userCount } from '../services/auth.js';
import { listSessions, transcodeCount } from '../services/playback.js';
import { bandwidthReport } from '../services/bandwidth.js';
import { listTasks, runTask } from '../services/tasks.js';
import { reqT } from '../services/translate.js';
import { listActivity, logActivity } from '../services/activity.js';
import { activitySummary } from '../services/stats.js';
import { sendWebhook } from '../services/webhooks.js';
import { syncDlna } from '../services/dlna.js';
import { oidcEnabled } from '../services/oidc.js';
import * as backup from '../services/backup.js';
import * as remote from '../services/remote.js';
import * as updates from '../services/updates.js';
import { offerAll } from '../services/workers/entries.js';
import { mappedDrives, networkPathHint, serverAccount, statWithin } from '../util/winpaths.js';
import { recentLogLines } from '../util/log.js';
import { badRequest, forbidden, notFound } from '../util/errors.js';
import { assertNotCrossSite, isOpenedOnHomeNetwork } from '../util/crossSite.js';
import { checkSetupCode, forgetSetupCode } from '../services/setupCode.js';
import { toInt } from '../util/misc.js';

const ACCESS_SETTINGS = ['oidc', 'signInScreen', 'allowPasswordlessProfiles', 'remoteAccess', 'dlna', 'plugins'] as const;

export default async function systemRoutes(app: FastifyInstance) {
  app.get('/system/info', async (req, reply): Promise<SystemInfo> => {
    noCache(reply);
    const setupRequired = userCount() === 0;
    return { id: serverId(), name: getBranding().serverName, version: config.version, setupRequired, publicUrl: getSettings().publicUrl, features: getBranding().features,
      ...(setupRequired && !isOpenedOnHomeNetwork(req) ? { setupCodeRequired: true } : {}),
      oidc: oidcEnabled() ? { enabled: true, buttonLabel: getSettings().oidc.buttonLabel || 'Sign in with SSO' } : null,
      ...(() => {
        // Where clients swap in rating posters (only when a poster service is configured).
        const rp = getSettings().ratingPosters;
        return rp?.urlTemplate ? { ratingPosterScreens: { home: !!rp.home, search: !!rp.search, detail: !!rp.detail } } : {};
      })(),
      ...(hasSourcePlugins() ? { externalSources: true } : {}),
      ...(searchKinds().length ? { sourceSearchKinds: searchKinds() } : {}) };
  });

  app.post<{ Body: SetupRequest }>('/setup', async (req) => {
    // Claiming a fresh server is for whoever opened its own page, not for a website a person on the network visits.
    assertNotCrossSite(req);
    if (userCount() > 0) throw forbidden('Setup has already been completed');
    const b = req.body ?? ({} as SetupRequest);
    // Opened by any other name (one an attacker re-pointed at this server, a reverse proxy's domain) or from outside the
    // home network: the code the server printed in its log proves the person can see the server itself.
    if (!isOpenedOnHomeNetwork(req)) checkSetupCode(b.setupCode, remoteAddr(req));
    if (!b.username || !b.password) throw badRequest('Username and password are required');
    const req2 = { username: b.username, password: b.password, isAdmin: true, allowDvr: true };
    const hashes = await hashUserSecrets(req2);
    // Re-checked after the await: two racing setup requests must not both create an administrator.
    if (userCount() > 0) throw forbidden('Setup has already been completed');
    const user = createUserHashed(req2, hashes);
    forgetSetupCode();
    if (b.serverName) {
      updateSettings({ serverName: b.serverName });
      updateBranding({ serverName: b.serverName });
    }
    logActivity('setup', `Server set up by ${user.displayName}`);
    return issueToken(user.id, deviceFromRequest(req, req.body as any), remoteAddr(req) ?? undefined);
  });

  app.get('/system/bandwidth', async (req): Promise<BandwidthReport> => {
    requireAdmin(req);
    return bandwidthReport();
  });

  app.get('/system/stats', async (req): Promise<DashboardStats> => {
    requireAdmin(req);
    const count = (t: string) => db.get<{ n: number }>(`SELECT COUNT(*) n FROM items WHERE type = ?`, t)!.n;
    let diskFree: number | null = null;
    try {
      const st = fs.statfsSync(config.dataDir);
      diskFree = st.bavail * st.bsize;
    } catch {
      /* unsupported */
    }
    return {
      libraries: db.get<{ n: number }>('SELECT COUNT(*) n FROM libraries')!.n,
      movies: count('movie'), shows: count('show'), episodes: count('episode'), tracks: count('track'),
      channels: db.get<{ n: number }>('SELECT COUNT(*) n FROM channels')!.n,
      users: userCount(), activeSessions: listSessions().length, transcodes: transcodeCount(),
      recordingsScheduled: db.get<{ n: number }>("SELECT COUNT(*) n FROM recordings WHERE status IN ('scheduled','recording')")!.n,
      diskFreeBytes: diskFree, version: config.version, uptimeSeconds: Math.round((Date.now() - config.startedAt) / 1000),
    };
  });

  app.get<{ Querystring: { path?: string } }>('/system/browse', async (req): Promise<DirectoryEntry[]> => {
    requireAdmin(req);
    // A repeated ?path= arrives as an array: one folder at a time.
    if (req.query.path !== undefined && typeof req.query.path !== 'string') throw badRequest('Give one folder to open.');
    // Windows has no single root: with no path, list the drives (the picker goes "up" from C:\ to here).
    if (!req.query.path && process.platform === 'win32') return listWindowsDrives();
    const abs = path.resolve(req.query.path || '/');
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(abs, { withFileTypes: true });
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      const why = code === 'ENOENT' ? 'that folder does not exist' : code === 'ENOTDIR' ? 'that is a file, not a folder' : code === 'EACCES' || code === 'EPERM' ? 'the server is not allowed to read it' : (e as Error).message;
      throw badRequest(`Cannot open ${abs}: ${why}.${networkPathHint(abs)}`);
    }
    const out: DirectoryEntry[] = [];
    if (path.dirname(abs) !== abs) out.push({ name: '..', path: path.dirname(abs), isDirectory: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(abs, e.name);
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) {
        try {
          isDir = (await fs.promises.stat(full)).isDirectory();
        } catch {
          continue;
        }
      }
      if (isDir) out.push({ name: e.name, path: full, isDirectory: true });
    }
    return out;
  });

  app.get<{ Querystring: { lines?: string } }>('/system/logs', async (req) => {
    requireAdmin(req);
    return { lines: recentLogLines(toInt(req.query.lines, 500, 1, 2000)) };
  });

  // Settings carry text an administrator typed (server name, URLs, labels): always sent as JSON, never as a page.
  app.get('/settings', async (req, reply): Promise<ServerSettings> => {
    requireAdmin(req);
    reply.header('Content-Type', 'application/json; charset=utf-8');
    return publicSettings();
  });
  app.put<{ Body: Partial<ServerSettings> }>('/settings', async (req, reply) => {
    // Settings that decide who can sign in or reach the server (SSO can create administrators, passwordless profiles,
    // the sign-in screen, port forwarding, DLNA's user, plugin sources) need an administrator on a real device, like
    // the account settings: a leaked API key or media-URL token must not be able to mint itself an admin account.
    const body = (req.body ?? {}) as Record<string, unknown>;
    const a = ACCESS_SETTINGS.some((k) => body[k] !== undefined) ? requireAdminDevice(req) : requireAdmin(req);
    const { mode } = getSettings().transcoding;
    const s = updateSettings(req.body ?? {});
    // (Basic mode has no list, so what has come meanwhile comes in now.)
    if (mode !== 'advanced' && s.transcoding.mode === 'advanced') offerAll();
    syncDlna();
    if (req.body?.remoteAccess) void remote.refreshMapping();
    if (typeof req.body?.serverName === 'string') updateBranding({ serverName: s.serverName });
    logActivity('settings', 'Server settings updated', { userId: a.user.id, userName: a.user.displayName });
    reply.header('Content-Type', 'application/json; charset=utf-8');
    return publicSettings();
  });
  app.post<{ Body: { url: string } }>('/settings/webhooks/test', async (req) => {
    requireAdmin(req);
    if (!req.body?.url) throw badRequest('URL required');
    return sendWebhook(req.body.url, { event: 'test', at: new Date().toISOString(), server: { id: serverId(), name: getSettings().serverName } });
  });

  /* Backups */
  app.get('/admin/backups', async (req) => {
    requireAdmin(req);
    return backup.listBackups();
  });
  app.post('/admin/backups', async (req) => backup.createBackup('manual', requireAdmin(req).user));
  app.post<{ Params: { id: string } }>('/admin/backups/:id/download-ticket', async (req, reply) => {
    const ctx = requireAdminDevice(req);
    backup.backupPath(req.params.id);
    noCache(reply);
    return { ticket: issueDeviceTicket(ctx, 'backup:' + req.params.id) };
  });
  app.get<{ Params: { id: string }; Querystring: { ticket?: string } }>('/admin/backups/:id/download', async (req, reply) => {
    if (req.query.ticket !== undefined) req.auth = consumeDeviceTicket(req.query.ticket, 'backup:' + req.params.id);
    requireAdminDevice(req);
    noCache(reply);
    const p = backup.backupPath(req.params.id);
    reply.header('Content-Type', 'application/gzip').header('Content-Disposition', `attachment; filename="${req.params.id}"`);
    return fs.createReadStream(p);
  });
  app.delete<{ Params: { id: string } }>('/admin/backups/:id', async (req) => {
    requireAdmin(req);
    backup.deleteBackup(req.params.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/admin/backups/:id/restore', async (req) => {
    // Authorise before touching the file: no existence oracle, and no reading a multi-GB backup for anonymous callers.
    const a = requireAdminDevice(req);
    return backup.stageRestore(fs.readFileSync(backup.backupPath(req.params.id)), a.user);
  });
  app.post('/admin/backups/restore-upload', async (req) => {
    requireAdminDevice(req);
    const file = await req.file({ limits: { fileSize: 4 * 1024 * 1024 * 1024 } });
    if (!file) throw badRequest('Upload a Vibe backup (.tar.gz)');
    const data = await file.toBuffer();
    await authStillHolds(req); // an upload takes its time
    return backup.stageRestore(data, requireAdminDevice(req).user);
  });
  /** Exit so the supervisor (Docker restart policy / systemd) starts Vibe again. */
  app.post('/admin/restart', async (req) => {
    const a = requireAdmin(req);
    logActivity('server', 'Restart requested', { userId: a.user.id, userName: a.user.displayName, severity: 'warning' });
    setTimeout(() => process.kill(process.pid, 'SIGTERM'), 500);
    return { ok: true };
  });

  /* Server updates (Admin → Updates) */
  /** The newest Android app build (sideloaded phones / TVs check this at start-up; Settings shows "Update available"). */
  app.get<{ Querystring: { flavor?: string; channel?: string } }>('/apps/latest', async (req) => {
    requireUser(req);
    return { build: await updates.latestAppBuild(req.query.flavor === 'tv' ? 'tv' : 'phone', req.query.channel === 'beta') };
  });
  app.get('/admin/updates', async (req) => {
    requireAdmin(req);
    return updates.updateStatus();
  });
  app.post('/admin/updates/check', async (req) => {
    requireAdmin(req);
    return updates.checkForUpdates();
  });
  app.post('/admin/updates/install', async (req) => {
    const a = requireAdminDevice(req);
    return updates.installUpdate(a.user);
  });

  /* Remote access */
  app.get('/admin/remote-access', async (req) => {
    requireAdmin(req);
    return remote.remoteStatus();
  });
  app.post('/admin/remote-access/refresh', async (req) => {
    requireAdmin(req);
    await remote.refreshMapping();
    return remote.remoteStatus();
  });

  /* Prometheus-style metrics (admin auth or API key). */
  app.get('/metrics', async (req, reply) => {
    requireAdmin(req);
    const count = (sql: string) => db.get<{ n: number }>(sql)!.n;
    const sessions = listSessions();
    const lines = [
      '# HELP mediamax_up 1 if the server is running', '# TYPE mediamax_up gauge', 'mediamax_up 1',
      `mediamax_uptime_seconds ${Math.round((Date.now() - config.startedAt) / 1000)}`,
      `mediamax_sessions_active ${sessions.length}`,
      `mediamax_transcodes_active ${transcodeCount()}`,
      ...['movie', 'show', 'episode', 'track', 'audiobook', 'podcastepisode'].map((t) => `mediamax_items{type="${t}"} ${count(`SELECT COUNT(*) n FROM items WHERE type = '${t}'`)}`),
      `mediamax_users ${userCount()}`,
      `mediamax_channels ${count('SELECT COUNT(*) n FROM channels')}`,
      `mediamax_recordings_scheduled ${count("SELECT COUNT(*) n FROM recordings WHERE status IN ('scheduled','recording')")}`,
      `mediamax_requests_pending ${count("SELECT COUNT(*) n FROM media_requests WHERE status = 'pending'")}`,
    ];
    reply.type('text/plain; version=0.0.4');
    return lines.join('\n') + '\n';
  });

  app.get('/tasks', async (req) => {
    requireAdmin(req);
    return listTasks(reqT(req));
  });
  app.post<{ Params: { id: string } }>('/tasks/:id/run', async (req) => {
    requireAdmin(req);
    // An unknown id (a plugin task that went away) is a 404, not "started"; runTask logs a failed run itself.
    if (!listTasks().some((t) => t.id === req.params.id)) throw notFound('Task not found');
    void runTask(req.params.id).catch(() => undefined);
    return { ok: true };
  });

  app.get<{ Querystring: { limit?: string; offset?: string } }>('/activity', async (req) => {
    requireAdmin(req);
    return listActivity(toInt(req.query.limit, 50, 1, 500), toInt(req.query.offset, 0, 0));
  });

  // Who watched and listened to what (Overview's "This week" card and the Activity page).
  app.get<{ Querystring: { days?: string } }>('/activity/summary', async (req) => {
    requireAdmin(req);
    return activitySummary(toInt(req.query.days, 7, 1, 90));
  });
}

/**
 * Windows' top level: the drives present right now (local, and removable ones with media inserted), then the
 * network drives mapped by this account or any signed-in user, offered as their \\server\share path so they
 * work whichever account Vibe runs as.
 */
async function listWindowsDrives(): Promise<DirectoryEntry[]> {
  const mapped = await mappedDrives().catch(() => []);
  const mappedLetters = new Set(mapped.map((m) => m.letter));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').filter((l) => !mappedLetters.has(l));
  const found = await Promise.all(letters.map(async (l) => {
    const root = `${l}:\\`;
    return (await statWithin(root, 2000))?.isDirectory() ? root : null;
  }));
  const drives: DirectoryEntry[] = found.filter((r): r is string => r !== null).map((r) => ({ name: r, path: r, isDirectory: true, kind: 'drive' }));
  const account = serverAccount();
  const network = await Promise.all(mapped.map(async (m): Promise<DirectoryEntry> => {
    const ok = (await statWithin(m.remotePath))?.isDirectory() ?? false;
    return {
      name: `${m.letter}: ${m.remotePath}`, path: m.remotePath, isDirectory: true, kind: 'network',
      error: ok ? null : account === 'SYSTEM'
        ? 'Vibe runs as SYSTEM, which this share refuses. Run setup again and choose a Windows account for the service.'
        : `Vibe runs as ${account}, which can't open this share. Check that account can open it in File Explorer.`,
    };
  }));
  return [...drives, ...network];
}
