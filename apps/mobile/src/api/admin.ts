/**
 * Server administration endpoints (Admin area of the phone app; the web admin's calls in web/src/api). Kept out of
 * client.ts: `adminApi(client)` wraps a signed-in MediaMaxClient, `useAdminApi()` gives the current one.
 * Every route here needs an administrator (the server answers 403 otherwise).
 */
import { useMemo } from 'react';
import { useApi } from '@/state/session';
import { ApiError, API_PREFIX, type MediaMaxClient } from './client';
import type {
  ActiveSession,
  ActivityEntry,
  BackupInfo,
  BulkUpdateUsersRequest,
  CreateInviteRequest,
  CreateLibraryRequest,
  CreateProfileRequest,
  CreateUserRequest,
  DashboardStats,
  Device,
  DirectoryEntry,
  DjRules,
  Invite,
  Library,
  Paged,
  Profile,
  RemoteAccessStatus,
  ScheduledTask,
  ServerSettings,
  ServerStats,
  UpdateLibraryRequest,
  UpdateProfileRequest,
  UpdateStatus,
  UpdateUserRequest,
  User,
} from './types';

type Ok = { ok: true };
const enc = encodeURIComponent;

/** A local file picked on the phone (expo-image-picker / expo-document-picker). */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}

/** Multipart upload (field `file`) of a local file to an admin endpoint. */
export async function uploadFile<T>(api: MediaMaxClient, path: string, file: PickedFile, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
  const form = new FormData();
  // React Native's FormData takes { uri, name, type } file parts.
  form.append('file', file as unknown as Blob);
  let res: Response;
  try {
    res = await fetch(`${api.baseUrl}${API_PREFIX}${path}`, { method, headers: api.headers(false), body: form });
  } catch {
    throw new ApiError(0, 'network', 'Network error');
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'http', data?.message ?? `HTTP ${res.status}`);
  return data as T;
}

export function adminApi(api: MediaMaxClient) {
  return {
    client: api,
    /* ----- Overview ----- */
    stats: () => api.get<DashboardStats>('/system/stats'),
    sessions: () => api.get<ActiveSession[]>('/sessions'),
    killSession: (id: string, reason?: string) => api.del<Ok>(`/sessions/${enc(id)}`, { reason }),
    sessionCommand: (id: string, body: { action: 'pause' | 'play' | 'togglePause' | 'message'; text?: string; header?: string }) =>
      api.post<Ok & { delivered: number }>(`/sessions/${enc(id)}/command`, body),
    activity: (limit = 50, offset = 0) => api.get<Paged<ActivityEntry>>('/activity', { limit, offset }),
    logs: (lines = 500) => api.get<{ lines: string[] }>('/system/logs', { lines }),
    serverStats: (days: number) => api.get<ServerStats>('/stats/server', { days }),
    restart: () => api.post<Ok>('/admin/restart'),

    /* ----- Tasks ----- */
    tasks: () => api.get<ScheduledTask[]>('/tasks'),
    runTask: (id: string) => api.post<Ok>(`/tasks/${enc(id)}/run`),

    /* ----- Server settings ----- */
    settings: () => api.get<ServerSettings>('/settings'),
    /** Top-level keys are merged into the stored settings. */
    saveSettings: (patch: Partial<ServerSettings>) => api.put<ServerSettings>('/settings', patch),
    testWebhook: (url: string) => api.post<{ ok: boolean; status?: number | null; error?: string; message?: string }>('/settings/webhooks/test', { url }),

    /* ----- Users ----- */
    users: () => api.get<User[]>('/users'),
    createUser: (body: CreateUserRequest) => api.post<User>('/users', body),
    updateUser: (id: string, body: UpdateUserRequest) => api.patch<User>(`/users/${enc(id)}`, body),
    deleteUser: (id: string) => api.del<Ok>(`/users/${enc(id)}`),
    bulkUsers: (body: BulkUpdateUsersRequest) => api.patch<User[]>('/users/bulk', body),
    resetTotp: (id: string) => api.del<User>(`/users/${enc(id)}/2fa`),
    uploadUserAvatar: (id: string, file: PickedFile) => uploadFile<User>(api, `/users/${enc(id)}/avatar`, file),
    deleteUserAvatar: (id: string) => api.del<User>(`/users/${enc(id)}/avatar`),
    profile: (id: string) => api.get<Profile>(`/profiles/${enc(id)}`),
    createProfile: (ownerId: string, body: CreateProfileRequest) => api.post<Profile>(`/users/${enc(ownerId)}/profiles`, body),
    updateProfile: (id: string, body: UpdateProfileRequest) => api.patch<Profile>(`/profiles/${enc(id)}`, body),
    deleteProfile: (id: string) => api.del<Ok>(`/profiles/${enc(id)}`),
    djRestrictions: (id: string) => api.get<DjRules>(`/users/${enc(id)}/dj-restrictions`),
    setDjRestrictions: (id: string, rules: DjRules) => api.put<DjRules>(`/users/${enc(id)}/dj-restrictions`, rules),

    /* ----- Invites ----- */
    invites: () => api.get<Invite[]>('/invites'),
    createInvite: (body: CreateInviteRequest) => api.post<Invite>('/invites', body),
    deleteInvite: (code: string) => api.del<Ok>(`/invites/${enc(code)}`),

    /* ----- Devices ----- */
    devices: () => api.get<Device[]>('/auth/devices', { all: true }),
    revokeDevice: (id: string) => api.del<Ok>(`/auth/devices/${enc(id)}`),

    /* ----- Libraries ----- */
    libraries: () => api.get<Library[]>('/libraries'),
    createLibrary: (body: CreateLibraryRequest) => api.post<Library>('/libraries', body),
    updateLibrary: (id: string, body: UpdateLibraryRequest) => api.patch<Library>(`/libraries/${enc(id)}`, body),
    deleteLibrary: (id: string) => api.del<Ok>(`/libraries/${enc(id)}`),
    scanLibrary: (id: string, refreshMetadata = false) => api.post<Ok>(`/libraries/${enc(id)}/scan`, { refreshMetadata }),
    scanAll: () => api.post<Ok>('/libraries/scan'),
    recalculateDateAdded: (id: string) => api.post<Ok & { changed: number }>(`/libraries/${enc(id)}/recalculate-date-added`),
    browse: (path?: string) => api.get<DirectoryEntry[]>('/system/browse', { path }),

    /* ----- Backups, updates, remote access ----- */
    backups: () => api.get<BackupInfo[]>('/admin/backups'),
    createBackup: () => api.post<BackupInfo>('/admin/backups'),
    deleteBackup: (id: string) => api.del<Ok>(`/admin/backups/${enc(id)}`),
    restoreBackup: (id: string) => api.post<{ restartRequired: boolean }>(`/admin/backups/${enc(id)}/restore`),
    restoreUpload: (file: PickedFile) => uploadFile<{ restartRequired: boolean }>(api, '/admin/backups/restore-upload', file),
    backupDownloadUrl: (id: string) => api.withAuthQuery(`${API_PREFIX}/admin/backups/${enc(id)}/download`),
    updates: () => api.get<UpdateStatus>('/admin/updates'),
    checkUpdates: () => api.post<UpdateStatus>('/admin/updates/check'),
    installUpdate: () => api.post<UpdateStatus>('/admin/updates/install'),
    remoteAccess: () => api.get<RemoteAccessStatus>('/admin/remote-access'),
    refreshRemoteAccess: () => api.post<RemoteAccessStatus>('/admin/remote-access/refresh'),
  };
}

export type AdminApi = ReturnType<typeof adminApi>;

/** The admin endpoints of the signed-in server. */
export function useAdminApi(): AdminApi {
  const api = useApi();
  return useMemo(() => adminApi(api), [api]);
}
