/**
 * Per-user request permissions and quotas (Overseerr/Jellyseerr-style).
 *
 * Users store `request_perms` (JSON RequestPermissions). Users created before permissions existed have none stored:
 * their permissions are derived from the legacy fields — `allow_request_4k` and `ServerSettings.requests.autoApproveUserIds`
 * — so upgrading changes nothing for anyone. New users get `requests.defaultPermissions`.
 */
import type {
  RequestMediaType, RequestPermissionKind, RequestPermissionLevel, RequestPermissions, RequestQuota, RequestQuotaKind, RequestQuotas,
  RequestQuotaStatus, ServerSettings, User,
} from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { parseJson } from '../util/misc.js';
import { getSettings } from './settings.js';

const LEVELS: RequestPermissionLevel[] = ['none', 'request', 'auto'];
const PERMISSION_KINDS: RequestPermissionKind[] = ['movie', 'show', 'movie4k', 'show4k', 'music', 'book'];
const QUOTA_KINDS: RequestQuotaKind[] = ['movie', 'show', 'music', 'book'];

export const DEFAULT_PERMISSIONS: RequestPermissions = {
  movie: 'request', show: 'request', movie4k: 'none', show4k: 'none', music: 'request', book: 'request',
  manageRequests: false, reportIssues: true, watchlistAutoRequest: false,
};
const ADMIN_PERMISSIONS: RequestPermissions = {
  movie: 'auto', show: 'auto', movie4k: 'auto', show4k: 'auto', music: 'auto', book: 'auto', manageRequests: true, reportIssues: true, watchlistAutoRequest: true,
};

/** Fill in / validate (possibly partial) permissions over a base. */
export function normalizePermissions(input: unknown, base: RequestPermissions = DEFAULT_PERMISSIONS): RequestPermissions {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out: RequestPermissions = { ...DEFAULT_PERMISSIONS, ...base };
  for (const k of PERMISSION_KINDS) if (LEVELS.includes(src[k] as RequestPermissionLevel)) out[k] = src[k] as RequestPermissionLevel;
  for (const k of ['manageRequests', 'reportIssues', 'watchlistAutoRequest'] as const) if (typeof src[k] === 'boolean') out[k] = src[k] as boolean;
  return out;
}

const quota = (q: unknown, base: RequestQuota): RequestQuota => {
  const src = q && typeof q === 'object' ? (q as Record<string, unknown>) : {};
  const limit = Number(src.limit);
  const days = Number(src.days);
  return {
    limit: Number.isFinite(limit) ? Math.max(0, Math.min(10000, Math.round(limit))) : base.limit,
    days: Number.isFinite(days) && days >= 1 ? Math.min(365, Math.round(days)) : base.days,
  };
};

/** Quotas seeded from the legacy "weekly limit" (which counted every request): the same number per kind per 7 days. */
const quotasFromWeekly = (weekly: number): RequestQuotas => {
  const q = { limit: Math.max(0, Math.round(weekly || 0)), days: 7 };
  return { movie: { ...q }, show: { ...q }, music: { ...q }, book: { ...q } };
};

export function normalizeQuotas(input: unknown, base: RequestQuotas): RequestQuotas {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  return { movie: quota(src.movie, base.movie), show: quota(src.show, base.show), music: quota(src.music, base.music), book: quota(src.book, base.book) };
}

type ReqSettings = ServerSettings['requests'];
export const defaultPermissions = (s: ReqSettings = getSettings().requests) => normalizePermissions(s.defaultPermissions);
export const defaultQuotas = (s: ReqSettings = getSettings().requests): RequestQuotas =>
  s.defaultQuotas ? normalizeQuotas(s.defaultQuotas, quotasFromWeekly(s.weeklyLimit ?? 0)) : quotasFromWeekly(s.weeklyLimit ?? 0);

/** Permissions for a user row with nothing stored: what the old `allowRequest4k` + auto-approve list meant. */
function legacyPermissions(r: Row): RequestPermissions {
  const auto = (getSettings().requests.autoApproveUserIds ?? []).includes(r.id);
  const base: RequestPermissionLevel = auto ? 'auto' : 'request';
  const uhd: RequestPermissionLevel = r.allow_request_4k ? base : 'none';
  return { ...DEFAULT_PERMISSIONS, movie: base, show: base, music: base, book: base, movie4k: uhd, show4k: uhd };
}

/**
 * Stored (or legacy-derived) permissions of a user row. Profiles without their own permissions inherit their owner's
 * (an admin owner's profiles may request anything); profiles never manage other people's requests.
 */
export function storedPermissions(r: Row): RequestPermissions {
  const stored = parseJson<Partial<RequestPermissions> | null>(r.request_perms, null);
  if (r.parent_user_id) {
    if (stored) return { ...normalizePermissions(stored), manageRequests: false };
    const owner = db.get('SELECT * FROM users WHERE id = ?', r.parent_user_id);
    const base = !owner ? { ...DEFAULT_PERMISSIONS } : owner.is_admin ? { ...ADMIN_PERMISSIONS } : storedPermissions(owner);
    return { ...base, manageRequests: false };
  }
  return stored ? normalizePermissions(stored) : legacyPermissions(r);
}

/** Request permissions for new kids profiles: nothing. */
export const NO_REQUEST_PERMISSIONS: RequestPermissions = {
  movie: 'none', show: 'none', movie4k: 'none', show4k: 'none', music: 'none', book: 'none', manageRequests: false, reportIssues: false, watchlistAutoRequest: false,
};

const LEVEL_RANK: Record<RequestPermissionLevel, number> = { none: 0, request: 1, auto: 2 };
/** Cap permissions at a ceiling (an owner can give a profile at most what the owner has). */
export function capPermissions(p: RequestPermissions, ceiling: RequestPermissions): RequestPermissions {
  const out = { ...p };
  for (const k of PERMISSION_KINDS) if (LEVEL_RANK[out[k]] > LEVEL_RANK[ceiling[k]]) out[k] = ceiling[k];
  for (const k of ['reportIssues', 'watchlistAutoRequest'] as const) out[k] = out[k] && ceiling[k];
  out.manageRequests = false;
  return out;
}

/** What an owner row may do (admins: everything). */
export const ownerPermissions = (owner: Row): RequestPermissions => (owner.is_admin ? { ...ADMIN_PERMISSIONS } : storedPermissions(owner));

/**
 * After an owner's permissions or admin rights changed (`before`: what the owner could do until now): the permissions
 * the owner's profiles store are cut to what the owner just lost, so a profile can't keep requesting what its owner no
 * longer may. Only what was lost: a profile an administrator raised on purpose keeps the rest.
 */
export function capProfilesToOwner(ownerId: string, before: RequestPermissions) {
  const owner = db.get('SELECT * FROM users WHERE id = ?', ownerId);
  if (!owner || owner.parent_user_id) return;
  const after = ownerPermissions(owner);
  const lost = PERMISSION_KINDS.filter((k) => LEVEL_RANK[after[k]] < LEVEL_RANK[before[k]]);
  const lostFlags = (['reportIssues', 'watchlistAutoRequest'] as const).filter((k) => before[k] && !after[k]);
  if (!lost.length && !lostFlags.length) return;
  for (const r of db.all<{ id: string; request_perms: string }>('SELECT id, request_perms FROM users WHERE parent_user_id = ? AND request_perms IS NOT NULL', ownerId)) {
    const p = { ...normalizePermissions(parseJson(r.request_perms, {})), manageRequests: false };
    for (const k of lost) if (LEVEL_RANK[p[k]] > LEVEL_RANK[after[k]]) p[k] = after[k];
    for (const k of lostFlags) p[k] = false;
    db.run('UPDATE users SET request_perms = ?, allow_request_4k = ? WHERE id = ?', JSON.stringify(p), p.movie4k !== 'none' || p.show4k !== 'none', r.id);
  }
}

/**
 * Whose quota a request counts against. Profiles share their owner's quota (and the owner's exemption) unless an
 * admin gave the profile its own; the shared quota counts the requests of the owner and every sharing profile.
 */
function quotaScope(user: User): { quotaUser: User; ids: string[] } {
  const row = db.get('SELECT id, parent_user_id, request_quotas FROM users WHERE id = ?', user.id);
  if (!row) return { quotaUser: user, ids: [user.id] };
  if (row.parent_user_id && row.request_quotas) return { quotaUser: user, ids: [user.id] };
  const accountId = row.parent_user_id || row.id;
  const owner = row.parent_user_id ? db.get('SELECT * FROM users WHERE id = ?', accountId) : null;
  const quotaUser: User = owner
    ? ({ ...user, id: owner.id, isAdmin: !!owner.is_admin, requestPermissions: storedPermissions(owner), requestQuotas: storedQuotas(owner) } as User)
    : user;
  const ids = db.all<{ id: string }>('SELECT id FROM users WHERE id = ? OR (parent_user_id = ? AND request_quotas IS NULL)', accountId, accountId).map((r) => r.id);
  return { quotaUser, ids };
}

export const storedQuotas = (r: Row): RequestQuotas | null => {
  const q = parseJson<RequestQuotas | null>(r.request_quotas, null);
  return q ? normalizeQuotas(q, defaultQuotas()) : null;
};

/** What a user may actually do: admins can do everything. */
export function effectivePermissions(user: User): RequestPermissions {
  if (user.isAdmin) return { ...ADMIN_PERMISSIONS };
  if (user.requestPermissions) return normalizePermissions(user.requestPermissions);
  const row = db.get('SELECT * FROM users WHERE id = ?', user.id);
  return row ? storedPermissions(row) : { ...DEFAULT_PERMISSIONS };
}

export const canManageRequests = (user: User) => user.isAdmin || effectivePermissions(user).manageRequests;

/** Permission kind for a request type (+4K copy). */
function permissionKind(type: RequestMediaType, uhd = false): RequestPermissionKind {
  if (type === 'movie') return uhd ? 'movie4k' : 'movie';
  if (type === 'show') return uhd ? 'show4k' : 'show';
  if (type === 'book') return 'book';
  return 'music';
}
export const quotaKind = (type: RequestMediaType): RequestQuotaKind => (type === 'movie' ? 'movie' : type === 'show' ? 'show' : type === 'book' ? 'book' : 'music');
const typesOf = (k: RequestQuotaKind): RequestMediaType[] => (k === 'music' ? ['artist', 'album'] : [k]);

/** Effective level for a request (the 4K copy needs its own permission; auto only if both are auto). */
export function requestLevel(user: User, type: RequestMediaType, also4k = false): RequestPermissionLevel {
  const p = effectivePermissions(user);
  const base = p[permissionKind(type)];
  if (!also4k || base === 'none') return base;
  const uhd = p[permissionKind(type, true)];
  if (uhd === 'none') return 'none';
  return base === 'auto' && uhd === 'auto' ? 'auto' : 'request';
}

const quotasFor = (user: User): RequestQuotas => (user.requestQuotas ? normalizeQuotas(user.requestQuotas, defaultQuotas()) : defaultQuotas());

/** Is this user exempt from the quota of a kind? */
function quotaExempt(user: User, kind: RequestQuotaKind): boolean {
  if (user.isAdmin) return true;
  const s = getSettings().requests;
  const p = effectivePermissions(user);
  if (s.quotaExemptManagers !== false && p.manageRequests) return true;
  if (s.quotaExemptAutoApprove && p[kind === 'music' ? 'music' : kind] === 'auto') return true;
  return false;
}

/**
 * Used quota: units (seasons for shows, 1 otherwise) of this user's requests of the kind inside the rolling window.
 * Declined requests don't count (Overseerr semantics).
 */
export function quotaStatus(user: User, kind: RequestQuotaKind, now = Date.now()): RequestQuotaStatus {
  const scope = quotaScope(user);
  const q = quotasFor(scope.quotaUser)[kind];
  const exempt = quotaExempt(scope.quotaUser, kind);
  if (!q.limit) return { limit: 0, days: q.days, used: 0, remaining: null, resetsAt: null, exempt };
  const since = new Date(now - q.days * 86400000).toISOString();
  const types = typesOf(kind);
  const rows = db.all<{ requested_at: string; units: number }>(
    `SELECT requested_at, COALESCE(json_extract(options, '$.units'), 1) units FROM media_requests
     WHERE requested_by IN (${scope.ids.map(() => '?').join(',')}) AND requested_at > ? AND status != 'declined' AND media_type IN (${types.map(() => '?').join(',')}) ORDER BY requested_at`,
    ...scope.ids, since, ...types);
  const used = rows.reduce((n, r) => n + Math.max(1, Number(r.units) || 1), 0);
  const resetsAt = rows.length ? new Date(Date.parse(rows[0].requested_at) + q.days * 86400000).toISOString() : null;
  return { limit: q.limit, days: q.days, used, remaining: exempt ? null : Math.max(0, q.limit - used), resetsAt, exempt };
}

export const allQuotaStatus = (user: User): Record<RequestQuotaKind, RequestQuotaStatus> =>
  Object.fromEntries(QUOTA_KINDS.map((k) => [k, quotaStatus(user, k)])) as Record<RequestQuotaKind, RequestQuotaStatus>;

/** Users who manage requests (admins + request managers), for notifications. */
export function requestManagers(): string[] {
  return db.all('SELECT * FROM users WHERE disabled = 0').filter((r) => r.is_admin || storedPermissions(r).manageRequests).map((r) => r.id as string);
}
