/** Request / issue permissions and small helpers shared by the Requests, Issues and Discover screens (pure). */
import type { IssueStatus, RequestStatus } from '@/api/types';

type PermUser = { isAdmin: boolean; requestPermissions?: { manageRequests?: boolean; reportIssues?: boolean } } | null | undefined;

/** May this user approve / decline / edit everyone's requests and manage issues and the blacklist (web utils/requests.ts)? */
export const canManageRequests = (u: PermUser) => !!u && (u.isAdmin || !!u.requestPermissions?.manageRequests);

/** May this user report problems with library items (on unless the admin turned it off)? */
export const canReportIssues = (u: PermUser) => !!u && (u.isAdmin || u.requestPermissions?.reportIssues !== false);

/** Item types a problem can be reported for (web components/ReportIssue.tsx). */
export const REPORTABLE_TYPES = new Set(['movie', 'show', 'season', 'episode', 'album', 'track', 'audiobook', 'book', 'video']);

/** "1, 2, 4-6" → [1,2,4,5,6]; null when the text can't be parsed. */
export function parseSeasons(text: string): number[] | null {
  const out = new Set<number>();
  for (const part of text.split(/[,\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d{1,3})(?:-(\d{1,3}))?$/);
    if (!m) return null;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 100) return null;
    for (let n = a; n <= b; n++) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

/** "S01E02", "Season 1" (via `season`), or null when the issue is about the whole title. */
export function issueWhere(i: { season: number | null; episode: number | null }, season: (n: number) => string): string | null {
  if (i.season == null) return null;
  if (i.episode != null) return `S${String(i.season).padStart(2, '0')}E${String(i.episode).padStart(2, '0')}`;
  return season(i.season);
}

export type StatusTone = 'primary' | 'success' | 'warning' | 'danger' | 'muted';
export const REQUEST_STATUS_TONE: Record<RequestStatus, StatusTone> = {
  pending: 'warning',
  approved: 'primary',
  processing: 'primary',
  available: 'success',
  declined: 'muted',
  failed: 'danger',
};
export const ISSUE_STATUS_TONE: Record<IssueStatus, StatusTone> = { open: 'warning', resolved: 'success' };

/** Quota line parts: null when unlimited / exempt (nothing to show). */
export function quotaSummary(q: { limit: number; days: number; used: number; remaining: number | null; exempt: boolean } | undefined): { remaining: number; limit: number; days: number } | null {
  if (!q || q.exempt || !q.limit || q.remaining == null) return null;
  return { remaining: Math.max(0, q.remaining), limit: q.limit, days: q.days };
}

type ReqLike = { status: RequestStatus; mediaType: string; requestedBy: { id: string } };

/** What a viewer may do with one request (web pages/Requests.tsx RequestRow). */
export function requestActions(r: ReqLike & { itemId: string | null }, viewer: { id?: string | null; manager: boolean }) {
  const mine = !!viewer.id && r.requestedBy.id === viewer.id;
  const m = viewer.manager;
  return {
    open: r.status === 'available' && !!r.itemId,
    /** Approve as requested (pending). */
    quickApprove: m && r.status === 'pending',
    /** Review / edit sheet: seasons, 4K, instance, quality, root folder, tags. */
    review: m && (r.status === 'pending' || r.status === 'failed' || r.status === 'declined'),
    retry: m && r.status === 'failed',
    decline: m && (r.status === 'pending' || r.status === 'failed' || r.status === 'approved'),
    remove: m || (mine && r.status === 'pending'),
    /** The requester taking back their own pending request (no manager rights). */
    withdraw: !m && mine && r.status === 'pending',
  };
}

/** Deleting may also remove the title from Radarr / Sonarr (managers, movies and shows already sent). */
export const canRemoveFromArr = (list: ReqLike[]) =>
  list.some((r) => (r.mediaType === 'movie' || r.mediaType === 'show') && ['approved', 'processing', 'available', 'failed'].includes(r.status));

/** Ticking one season in the review sheet: null = all seasons. */
export function toggleSeason(cur: number[] | null, all: number[], n: number, on: boolean): number[] {
  const base = cur ?? all;
  return (on ? [...new Set([...base, n])] : base.filter((x) => x !== n)).sort((a, b) => a - b);
}

/** Season part of the approve / edit body (web ApproveModal). */
export function seasonsBody(req: { mediaType: string; seasonMode: 'all' | 'first' | 'latest' | 'specific' }, seasons: number[] | null) {
  if (req.mediaType !== 'show') return {};
  if (seasons) return { seasonMode: 'specific' as const, seasons };
  return { seasonMode: req.seasonMode === 'specific' ? ('all' as const) : req.seasonMode };
}
