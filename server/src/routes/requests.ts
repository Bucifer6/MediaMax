/**
 * Requests (Overseerr/Jellyseerr parity): Discover, requests with permissions/quotas and the approval workflow,
 * blacklist, issues, notification agents and bulk user permissions.
 */
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type {
  BulkRequestAction, BulkUpdateUsersRequest, CreateIssueRequest, CreateMediaRequest, EditMediaRequest, NotificationAgent, RequestListQuery, RequestMediaType, User,
} from '@mediamax/shared';
import { requireAdmin, requireActingUser } from '../http.js';
import { badRequest, forbidden, notFound } from '../util/errors.js';
import { toInt } from '../util/misc.js';
import { db } from '../db.js';
import * as requests from '../services/requests.js';
import * as discoverPlus from '../services/discoverPlus.js';
import { trailerOf } from '../services/metadata/tmdb.js';
import * as issues from '../services/issues.js';
import { allQuotaStatus, capProfilesToOwner, effectivePermissions, ownerPermissions } from '../services/requestPerms.js';
import { getUser, getUserRow, requestPermsPatch } from '../services/auth.js';
import { getSettings } from '../services/settings.js';
import { AGENT_KINDS, mergeAgents } from '../services/notify/kinds.js';
import { testAgent } from '../services/notify/agents.js';
import { initRequestNotifications } from '../services/requestEvents.js';
import { newId } from '../util/ids.js';

const bool = (v: unknown) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' ? false : undefined);

/** The viewer of a Discover route. A Kids profile without any request permission has no Discover, as in the apps. */
function discoverUser(req: FastifyRequest): User {
  const { user } = requireActingUser(req);
  const p = effectivePermissions(user);
  if (user.isKids && [p.movie, p.show, p.music, p.book].every((l) => l === 'none')) throw forbidden('Discover is not available on this profile');
  return user;
}

export default async function requestRoutes(app: FastifyInstance) {
  initRequestNotifications();

  /* ------------------------------ Discover ------------------------------ */
  app.get<{ Querystring: { q?: string; type?: 'movie' | 'show' | 'all'; page?: string; hideAvailable?: string } }>('/discover', async (req) =>
    requests.discover(discoverUser(req), req.query.q ?? '', req.query.type ?? 'all', toInt(req.query.page, 1, 1, 50), { hideAvailable: bool(req.query.hideAvailable) }));
  app.get<{ Querystring: { hideAvailable?: string } }>('/discover/sliders', async (req) => discoverPlus.sliders(discoverUser(req), bool(req.query.hideAvailable)));
  app.get<{ Params: { key: string }; Querystring: { page?: string; hideAvailable?: string } }>('/discover/list/:key', async (req) =>
    discoverPlus.listPage(discoverUser(req), req.params.key, toInt(req.query.page, 1, 1, 50), bool(req.query.hideAvailable)));
  app.get('/discover/genres', async (req) => {
    discoverUser(req);
    return discoverPlus.genres();
  });
  app.get<{ Params: { id: string } }>('/discover/person/:id', async (req) => discoverPlus.personPage(discoverUser(req), req.params.id));
  app.get<{ Querystring: { q?: string } }>('/discover/people', async (req) => {
    discoverUser(req);
    return discoverPlus.searchPeople(String(req.query.q ?? '').slice(0, 200));
  });
  // Trailer of a Discover title (not in the library yet): a YouTube link from TMDB, or null.
  app.get<{ Params: { type: string; tmdbId: string } }>('/discover/trailer/:type/:tmdbId', async (req) => {
    discoverUser(req);
    const { type, tmdbId } = req.params;
    if ((type !== 'movie' && type !== 'show') || !/^\d{1,10}$/.test(tmdbId)) throw badRequest('Unknown title');
    return { url: await trailerOf(type, tmdbId) };
  });
  app.get('/discover/watchlist', async (req) => discoverPlus.watchlist(discoverUser(req)));
  app.post<{ Body: { mediaType: 'movie' | 'show'; tmdbId: string } }>('/discover/watchlist', async (req) => discoverPlus.addToWatchlist(discoverUser(req), req.body));
  app.delete<{ Params: { type: string; id: string } }>('/discover/watchlist/:type/:id', async (req) => {
    discoverPlus.removeFromWatchlist(discoverUser(req), req.params.type, req.params.id);
    return { ok: true };
  });

  /* ------------------------------ requests ------------------------------ */
  app.get<{ Querystring: Record<string, string | undefined> }>('/requests', async (req) => {
    const q = req.query;
    const filter: RequestListQuery = {
      status: (q.status || undefined) as RequestListQuery['status'], mine: q.mine === 'true', mediaType: (q.mediaType || undefined) as RequestMediaType | undefined,
      userId: q.userId || undefined, sort: (q.sort || undefined) as RequestListQuery['sort'], order: (q.order || undefined) as RequestListQuery['order'],
    };
    return requests.listRequests(requireActingUser(req).user, filter);
  });
  app.get('/requests/quota', async (req) => allQuotaStatus(requireActingUser(req).user));
  app.get<{ Params: { tmdbId: string } }>('/requests/tv/:tmdbId', async (req) => {
    const { user } = requireActingUser(req);
    return requests.tvInfo(req.params.tmdbId, user);
  });
  app.post<{ Body: CreateMediaRequest }>('/requests', async (req) => requests.createRequest(requireActingUser(req).user, req.body ?? ({} as CreateMediaRequest)));
  app.post<{ Body: BulkRequestAction }>('/requests/bulk', async (req) => requests.bulkRequests(requireActingUser(req).user, req.body ?? ({} as BulkRequestAction)));

  app.get('/requests/blacklist', async (req) => requests.listBlacklist(requireActingUser(req).user));
  app.post<{ Body: { mediaType: RequestMediaType; externalId: string; title?: string; reason?: string } }>('/requests/blacklist', async (req) =>
    requests.addToBlacklist(requireActingUser(req).user, req.body ?? ({} as never)));
  app.delete<{ Params: { type: string; id: string } }>('/requests/blacklist/:type/:id', async (req) => {
    requests.removeFromBlacklist(requireActingUser(req).user, req.params.type, req.params.id);
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>('/requests/:id', async (req) => requests.getRequest(requireActingUser(req).user, req.params.id));
  app.patch<{ Params: { id: string }; Body: EditMediaRequest }>('/requests/:id', async (req) => requests.editRequest(requireActingUser(req).user, req.params.id, req.body ?? {}));
  app.post<{ Params: { id: string }; Body: EditMediaRequest | undefined }>('/requests/:id/approve', async (req) => requests.approveRequest(requireActingUser(req).user, req.params.id, req.body ?? undefined));
  app.post<{ Params: { id: string } }>('/requests/:id/retry', async (req) => requests.approveRequest(requireActingUser(req).user, req.params.id));
  app.post<{ Params: { id: string }; Body: { note?: string; reason?: string } }>('/requests/:id/decline', async (req) =>
    requests.declineRequest(requireActingUser(req).user, req.params.id, req.body?.reason ?? req.body?.note));
  app.delete<{ Params: { id: string }; Querystring: { removeFromArr?: string } }>('/requests/:id', async (req) =>
    requests.deleteRequest(requireActingUser(req).user, req.params.id, { removeFromArr: req.query.removeFromArr === 'true' }));
  app.get<{ Params: { id: string } }>('/requests/:id/activity', async (req) => requests.requestActivity(requireActingUser(req).user, req.params.id));
  app.post<{ Params: { id: string }; Body: { body: string } }>('/requests/:id/comments', async (req) => requests.addComment(requireActingUser(req).user, req.params.id, req.body?.body));
  app.get<{ Params: { id: string } }>('/requests/:id/arr-options', async (req) => requests.requestArrChoices(requireActingUser(req).user, req.params.id));

  /* ------------------------------ issues ------------------------------ */
  app.get<{ Querystring: { status?: string; mine?: string; kind?: string } }>('/issues', async (req) =>
    issues.listIssues(requireActingUser(req).user, { status: req.query.status, mine: req.query.mine === 'true', kind: req.query.kind }));
  app.get('/issues/count', async (req) => ({ open: issues.openIssueCount(requireActingUser(req).user) }));
  app.post<{ Body: CreateIssueRequest }>('/issues', async (req) => issues.createIssue(requireActingUser(req).user, req.body ?? ({} as CreateIssueRequest)));
  app.get<{ Params: { id: string } }>('/issues/:id', async (req) => issues.getIssue(requireActingUser(req).user, req.params.id));
  app.post<{ Params: { id: string }; Body: { body: string } }>('/issues/:id/comments', async (req) => issues.commentIssue(requireActingUser(req).user, req.params.id, req.body?.body));
  app.post<{ Params: { id: string } }>('/issues/:id/resolve', async (req) => issues.setIssueStatus(requireActingUser(req).user, req.params.id, 'resolved'));
  app.post<{ Params: { id: string } }>('/issues/:id/reopen', async (req) => issues.setIssueStatus(requireActingUser(req).user, req.params.id, 'open'));
  app.delete<{ Params: { id: string } }>('/issues/:id', async (req) => {
    issues.deleteIssue(requireActingUser(req).user, req.params.id);
    return { ok: true };
  });

  /* ------------------------------ notification agents ------------------------------ */
  app.get('/notify/agents/kinds', async (req) => {
    requireAdmin(req);
    return AGENT_KINDS;
  });
  /** Test a saved agent (by id, with the stored secrets) or an unsaved draft. */
  app.post<{ Body: Partial<NotificationAgent> }>('/notify/agents/test', async (req) => {
    requireAdmin(req);
    const cur = getSettings().notificationAgents ?? [];
    const [agent] = mergeAgents([req.body ?? {}], cur, newId);
    if (!agent) throw badRequest('Unknown agent kind');
    return testAgent(agent);
  });

  /* ------------------------------ users: bulk permissions ------------------------------ */
  app.patch<{ Body: BulkUpdateUsersRequest }>('/users/bulk', async (req) => {
    requireAdmin(req);
    const b = req.body ?? ({} as BulkUpdateUsersRequest);
    const ids = Array.isArray(b.userIds) ? [...new Set(b.userIds.map(String))].slice(0, 1000) : [];
    if (!ids.length) throw badRequest('Pick at least one user');
    const updated: User[] = [];
    db.tx(() => {
      for (const id of ids) {
        const cur = getUserRow(id);
        if (!cur) throw notFound('User not found');
        const patch = requestPermsPatch(cur, { requestPermissions: b.requestPermissions, requestQuotas: b.requestQuotas });
        for (const [k, col] of [['allowLiveTv', 'allow_live_tv'], ['allowDownloads', 'allow_downloads'], ['allowTranscode', 'allow_transcode'], ['allowDvr', 'allow_dvr'], ['allowRemote', 'allow_remote']] as const) {
          if (b[k] !== undefined) patch[col] = !!b[k];
        }
        const permsBefore = !cur.parent_user_id && patch.request_perms !== undefined ? ownerPermissions(cur) : null;
        db.update('users', id, patch);
        if (permsBefore) capProfilesToOwner(id, permsBefore);
      }
    });
    for (const id of ids) updated.push(getUser(id));
    return updated;
  });
}
