/**
 * Requests (Overseerr parity), Discover extras and issues, as the web portal calls them (web api/seerr.ts). Kept
 * apart from client.ts like decide.ts; the older request calls the app already had stay on the client.
 */
import type {
  BlacklistEntry,
  CreateIssueRequest,
  DiscographyResponse,
  DiscoverGenres,
  DiscoverPerson,
  DiscoverResponse,
  DiscoverResult,
  DiscoverSlider,
  DiscoverWatchlistEntry,
  EditMediaRequest,
  Issue,
  MediaRequest,
  RelatedArtistsResponse,
  RequestActivity,
  RequestArrChoices,
  RequestListQuery,
  RequestMediaType,
  RequestQuotaKind,
  RequestQuotaStatus,
  RequestTvInfo,
  RouletteMoodPreset,
} from './types';
import type { MediaMaxClient } from './client';

const enc = encodeURIComponent;

export type DiscoverPersonHit = { id: string; name: string; profileUrl: string | null; knownFor: string | null };

export const seerr = (api: MediaMaxClient) => ({
  requests: (q: RequestListQuery = {}) => api.get<MediaRequest[]>('/requests', q as Record<string, string | boolean | undefined>),
  request: (id: string) => api.get<MediaRequest>(`/requests/${enc(id)}`),
  quota: () => api.get<Record<RequestQuotaKind, RequestQuotaStatus>>('/requests/quota'),
  edit: (id: string, body: EditMediaRequest) => api.patch<MediaRequest>(`/requests/${enc(id)}`, body),
  approve: (id: string, body?: EditMediaRequest) => api.post<MediaRequest>(`/requests/${enc(id)}/approve`, body ?? {}),
  retry: (id: string) => api.post<MediaRequest>(`/requests/${enc(id)}/retry`),
  decline: (id: string, reason?: string) => api.post<MediaRequest>(`/requests/${enc(id)}/decline`, { reason: reason || undefined }),
  remove: (id: string, removeFromArr = false) => api.del<{ ok: true; removedFrom: string[] }>(`/requests/${enc(id)}`, removeFromArr ? { removeFromArr: true } : undefined),
  activity: (id: string) => api.get<RequestActivity[]>(`/requests/${enc(id)}/activity`),
  comment: (id: string, body: string) => api.post<RequestActivity>(`/requests/${enc(id)}/comments`, { body }),
  /** Seasons of a show with what the library and other requests already cover. */
  tv: (tmdbId: string) => api.get<RequestTvInfo>(`/requests/tv/${enc(tmdbId)}`),
  arrChoices: (id: string) => api.get<RequestArrChoices>(`/requests/${enc(id)}/arr-options`),

  blacklist: () => api.get<BlacklistEntry[]>('/requests/blacklist'),
  addBlacklist: (b: { mediaType: RequestMediaType; externalId: string; title?: string; reason?: string }) => api.post<BlacklistEntry>('/requests/blacklist', b),
  removeBlacklist: (type: string, id: string) => api.del<{ ok: true }>(`/requests/blacklist/${enc(type)}/${enc(id)}`),

  search: (q: { q?: string; type?: 'movie' | 'show' | 'all'; page?: number; hideAvailable?: boolean }, signal?: AbortSignal) =>
    api.request<DiscoverResponse>('GET', '/discover', { query: q, signal, timeoutMs: 30000 }),
  /** Lidarr / Readarr lookups (Discover's Music and Books tabs). */
  searchArr: (kind: 'music' | 'books', q: string, signal?: AbortSignal) => api.request<DiscoverResponse>('GET', '/discover/arr', { query: { kind, q }, signal, timeoutMs: 30000 }),
  sliders: (hideAvailable?: boolean) => api.request<DiscoverSlider[]>('GET', '/discover/sliders', { query: hideAvailable ? { hideAvailable: true } : undefined, timeoutMs: 30000 }),
  list: (key: string, page = 1, hideAvailable?: boolean) =>
    api.request<DiscoverResponse & { title: string }>('GET', `/discover/list/${enc(key)}`, { query: { page, ...(hideAvailable ? { hideAvailable: true } : {}) }, timeoutMs: 30000 }),
  genres: () => api.get<DiscoverGenres>('/discover/genres'),
  /** YouTube trailer of a Discover movie / show from TMDB (null: none found). */
  trailer: (type: 'movie' | 'show', tmdbId: string) => api.get<{ url: string | null }>(`/discover/trailer/${type}/${encodeURIComponent(tmdbId)}`),
  person: (id: string) => api.get<DiscoverPerson>(`/discover/person/${enc(id)}`),
  people: (q: string, signal?: AbortSignal) => api.get<DiscoverPersonHit[]>('/discover/people', { q }, signal),
  watchlist: () => api.get<DiscoverWatchlistEntry[]>('/discover/watchlist'),
  addWatchlist: (r: Pick<DiscoverResult, 'mediaType' | 'tmdbId'>) => api.post<DiscoverWatchlistEntry>('/discover/watchlist', { mediaType: r.mediaType, tmdbId: r.tmdbId }),
  removeWatchlist: (type: string, id: string) => api.del<{ ok: true }>(`/discover/watchlist/${enc(type)}/${enc(id)}`),

  issues: (q: { status?: string; mine?: boolean; kind?: string } = {}) => api.get<Issue[]>('/issues', q),
  issueCount: () => api.get<{ open: number }>('/issues/count'),
  issue: (id: string) => api.get<Issue>(`/issues/${enc(id)}`),
  createIssue: (b: CreateIssueRequest) => api.post<Issue>('/issues', b),
  commentIssue: (id: string, body: string) => api.post<Issue>(`/issues/${enc(id)}/comments`, { body }),
  resolveIssue: (id: string) => api.post<Issue>(`/issues/${enc(id)}/resolve`),
  reopenIssue: (id: string) => api.post<Issue>(`/issues/${enc(id)}/reopen`),
  deleteIssue: (id: string) => api.del<{ ok: true }>(`/issues/${enc(id)}`),

  /** Roulette mood chips (labels in the server's language list). */
  moods: () => api.get<RouletteMoodPreset[]>('/roulette/moods'),
  /** MusicBrainz discography / related artists of a library artist. */
  discography: (artistId: string) => api.get<DiscographyResponse>(`/music/artists/${enc(artistId)}/discography`),
  related: (artistId: string) => api.get<RelatedArtistsResponse>(`/music/artists/${enc(artistId)}/related`),
});
