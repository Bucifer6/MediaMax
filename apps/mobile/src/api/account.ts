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
  PasswordLinkPreview,
  ListenBrainzStatus,
  SelfImportInfo,
  SelfImportJob,
  SelfImportPlexPin,
  SelfImportPlexPinState,
  SelfImportRequest,
  ListenBrainzUpdate,
  Profile,
  SimklPin,
  SimklStatus,
  TotpEnabled,
  TotpSetup,
  TrackingSyncResult,
  UsePasswordLinkRequest,
  User,
  WrappedStory,
} from './types';
import { API_PREFIX, ApiError, type MediaMaxClient } from './client';

const enc = encodeURIComponent;

export const account = (api: MediaMaxClient) => ({
  totpSetup: () => api.post<TotpSetup>('/auth/me/2fa/setup'),
  totpEnable: (code: string, currentPassword?: string) => api.post<TotpEnabled>('/auth/me/2fa/enable', { code, currentPassword }),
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

  /** Import my own watch history from Plex / Jellyfin / Emby (web HistoryImportCard). */
  historyImport: () => api.get<SelfImportInfo>('/me/history-import'),
  historyImportPlexPin: () => api.post<SelfImportPlexPin>('/me/history-import/plex/pin'),
  historyImportPlexPinState: (pinId: string) => api.get<SelfImportPlexPinState>(`/me/history-import/plex/pin/${enc(pinId)}`),
  historyImportRun: (body: SelfImportRequest) => api.post<SelfImportJob>('/me/history-import/run', body),

  /** The story-style Wrapped (people, binge record, personality, day-by-day heatmap, top tracks). */
  wrapped: (year: number | null) => api.get<WrappedStory>('/stats/me/wrapped', { year: year ?? 'all' }),

  /** A profile's own picture (multipart field `file`; `uri` from expo-image-picker). */
  uploadProfileAvatar: async (id: string, file: { uri: string; name: string; type: string }): Promise<Profile> => {
    const form = new FormData();
    form.append('file', file as unknown as Blob);
    const res = await fetch(`${api.baseUrl}${API_PREFIX}/profiles/${enc(id)}/avatar`, { method: 'POST', headers: api.headers(false), body: form });
    const data = (await res.json().catch(() => null)) as (Profile & { error?: string; message?: string }) | null;
    if (!res.ok) throw new ApiError(res.status, data?.error ?? 'http', data?.message ?? `HTTP ${res.status}`);
    return data as Profile;
  },

  /** Public (no token needed): what an invite link opens. */
  invitePreview: (code: string) => api.request<InvitePreview>('GET', `/invites/${enc(code)}/preview`, { allow401: true }),
  acceptInvite: (code: string, body: Pick<AcceptInviteRequest, 'username' | 'password' | 'displayName'>) =>
    api.request<AuthResponse>('POST', `/invites/${enc(code)}/accept`, { body: { ...api.device, ...body } satisfies AcceptInviteRequest, allow401: true }),

  /** Public: a one-time set-password link (accounts moved over from Emby, Jellyfin or Plex). */
  passwordLink: (token: string) => api.request<PasswordLinkPreview>('GET', `/auth/password-link/${enc(token)}`, { allow401: true }),
  usePasswordLink: (token: string, password: string) =>
    api.request<AuthResponse>('POST', `/auth/password-link/${enc(token)}`, { body: { ...api.device, password } satisfies UsePasswordLinkRequest, allow401: true }),
});

/** Groups a base32 secret in fours for easier typing. */
export const groupSecret = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();
