/**
 * Account endpoints the phone shares with the web portal's Settings (web api/endpoints.ts): sign-in security
 * (password / PIN via PATCH /auth/me, two-factor, API keys), linked services (Simkl, ListenBrainz) and the public
 * invite / set-password flows. Kept apart from client.ts like decide.ts.
 */
import type {
  AcceptInviteRequest,
  ApiKey,
  AuthResponse,
  CreatedApiKey,
  InvitePreview,
  ListenBrainzStatus,
  ListenBrainzUpdate,
  SimklPin,
  SimklStatus,
  TotpEnabled,
  TotpSetup,
  TrackingSyncResult,
  User,
  WrappedStory,
} from './types';
import type { MediaMaxClient } from './client';

const enc = encodeURIComponent;

export const account = (api: MediaMaxClient) => ({
  totpSetup: () => api.post<TotpSetup>('/auth/me/2fa/setup'),
  totpEnable: (code: string) => api.post<TotpEnabled>('/auth/me/2fa/enable', { code }),
  totpDisable: (code: string) => api.post<User>('/auth/me/2fa/disable', { code }),
  apiKeys: () => api.get<ApiKey[]>('/auth/api-keys'),
  createApiKey: (name: string) => api.post<CreatedApiKey>('/auth/api-keys', { name }),
  deleteApiKey: (id: string) => api.del<{ ok: true }>(`/auth/api-keys/${enc(id)}`),

  simkl: () => api.get<SimklStatus>('/simkl'),
  simklConnect: () => api.post<SimklPin>('/simkl/connect'),
  simklCancelConnect: () => api.del<SimklStatus>('/simkl/connect'),
  simklUpdate: (body: { push?: boolean; pull?: boolean }) => api.patch<SimklStatus>('/simkl', body),
  simklSync: () => api.post<TrackingSyncResult>('/simkl/sync'),
  simklDisconnect: () => api.del<SimklStatus>('/simkl'),

  listenbrainz: () => api.get<ListenBrainzStatus>('/listenbrainz'),
  listenbrainzSave: (body: ListenBrainzUpdate) => api.put<ListenBrainzStatus>('/listenbrainz', body),
  listenbrainzDisconnect: () => api.del<ListenBrainzStatus>('/listenbrainz'),
  listenbrainzFlush: () => api.post<ListenBrainzStatus>('/listenbrainz/flush'),

  /** The story-style Wrapped (people, binge record, personality, day-by-day heatmap, top tracks). */
  wrapped: (year: number | null) => api.get<WrappedStory>('/stats/me/wrapped', { year: year ?? 'all' }),

  /** Public (no token needed): what an invite link opens. */
  invitePreview: (code: string) => api.request<InvitePreview>('GET', `/invites/${enc(code)}/preview`, { allow401: true }),
  acceptInvite: (code: string, body: Pick<AcceptInviteRequest, 'username' | 'password' | 'displayName'>) =>
    api.request<AuthResponse>('POST', `/invites/${enc(code)}/accept`, { body: { ...api.device, ...body } satisfies AcceptInviteRequest, allow401: true }),
});

/** Groups a base32 secret in fours for easier typing. */
export const groupSecret = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();
