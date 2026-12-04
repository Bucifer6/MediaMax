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
