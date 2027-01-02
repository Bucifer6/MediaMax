/**
 * Server administration endpoints (Admin area of the phone app; the web admin's calls in web/src/api). Kept out of
 * client.ts: `adminApi(client)` wraps a signed-in MediaMaxClient, `useAdminApi()` gives the current one.
 * Every route here needs an administrator (the server answers 403 otherwise).
 */
import { useMemo } from 'react';
import { t as tr } from '@/i18n';
import { useApi } from '@/state/session';
import { ApiError, API_PREFIX, type MediaMaxClient } from './client';
import { liveTvAdminApi } from './adminLiveTv';
import type {
  ActiveSession,
  ActivityEntry,
  BackupInfo,
  BulkUpdateUsersRequest,
  CreateInviteRequest,
  CreateLibraryRequest,
  CreateProfileRequest,
  CreateUserRequest,
  BandwidthReport,
  ComputersAsking,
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
/** So long may the server take to answer about the other computers. It has all of that in its memory. */
const COMPUTERS_MS = 20_000;
/** What is said of new computers for a server that doesn't know of any yet. */
const NOBODY_ASKS: ComputersAsking = { out: false, mayAsk: false, requests: [], seen: [], limited: [], download: null };

/** A request that is given up when its whole answer isn't there after `ms`: the client's own limit only holds until the answer begins. */
async function requestWithin<T>(api: MediaMaxClient, ms: number, method: string, path: string, body?: unknown): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ms);
  try {
    return await api.request<T>(method, path, { body, signal: limit.signal });
  } catch (e) {
    throw limit.signal.aborted ? new ApiError(0, 'network', tr('app.api.networkError')) : e;
  } finally {
    clearTimeout(timer);
  }
}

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
    /* ----- Live TV sources, channels, guide providers and matching (./adminLiveTv.ts) ----- */
    ...liveTvAdminApi(api),
    /* ----- Overview ----- */
    stats: () => api.get<DashboardStats>('/system/stats'),
    bandwidth: () => api.get<BandwidthReport>('/system/bandwidth'),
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

    /* ----- Playback: transcoding hardware, other computers, subtitles, AI, karaoke stems, play-to devices ----- */
    hwDetectReport: () => api.get<{ report: import('./types').HwDetectReport | null; cardsAside?: import('./types').CardAsideInfo[] }>('/admin/transcoding/detect'),
    runHwDetect: () => api.post<{ report: import('./types').HwDetectReport; cardsAside?: import('./types').CardAsideInfo[] }>('/admin/transcoding/detect', undefined, { timeoutMs: 180000 }),
    /** `balancings`: the ways of balancing that this server knows. Older servers don't say it. */
    transcodeLoad: () => api.get<{ counts: Record<string, number>; balancings?: string[] }>('/admin/transcoding/load'),
    /* ----- Damaged tracks ----- */
    damaged: () => api.get<import('./types').DamagedReport[]>('/damaged'),
    damagedScan: () => api.post<{ added: number }>('/damaged/scan'),
    damagedDismiss: (itemIds: string[]) => api.post<Ok>('/damaged/dismiss', { itemIds }),
    damagedDelete: (itemIds: string[]) => api.post<import('./types').DamagedDeleteResult>('/damaged/delete', { itemIds }, { timeoutMs: 120000 }),
    workers: () => requestWithin<import('./types').TranscodeWorkerInfo[]>(api, COMPUTERS_MS, 'GET', '/admin/workers'),
    pairWorker: (name: string) => requestWithin<import('./types').CreatedTranscodeWorker>(api, COMPUTERS_MS, 'POST', '/admin/workers', { name }),
    updateWorker: (id: string, body: { name?: string; use?: import('./types').UseIt; paused?: boolean }) =>
      requestWithin<import('./types').TranscodeWorkerInfo>(api, COMPUTERS_MS, 'PATCH', `/admin/workers/${enc(id)}`, body),
    detectWorker: (id: string) => requestWithin<Ok>(api, COMPUTERS_MS, 'POST', `/admin/workers/${enc(id)}/detect`, {}),
    removeWorker: (id: string) => requestWithin<Ok>(api, COMPUTERS_MS, 'DELETE', `/admin/workers/${enc(id)}`),
    /** It is asked to come to this server's version. */
    bringUpToDate: (id: string) => requestWithin<Ok>(api, COMPUTERS_MS, 'POST', `/admin/workers/${enc(id)}/update`, {}),
    /** The same setting as "Install updates automatically": this alone is sent, and the server keeps the others beside it. */
    updateComputersAlone: (on: boolean) => requestWithin<ServerSettings>(api, COMPUTERS_MS, 'PUT', '/settings', { updates: { autoInstall: on } }),
    /** (An older server answers 404. That is no failure: computers are paired there by the command, and none asks.) */
    computersAsking: () =>
      requestWithin<ComputersAsking>(api, COMPUTERS_MS, 'GET', '/admin/workers/asking').catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return NOBODY_ASKS;
        throw e;
      }),
    letComputersAsk: (on: boolean) => requestWithin<ComputersAsking>(api, COMPUTERS_MS, 'PUT', '/admin/workers/asking', { mayAsk: on }),
    /** `id`, here and below: of the request (JoinRequest). */
    approveComputer: (id: string) => requestWithin<import('./types').TranscodeWorkerInfo>(api, COMPUTERS_MS, 'POST', `/admin/workers/asking/${enc(id)}/approve`, {}),
    declineComputer: (id: string) => requestWithin<Ok>(api, COMPUTERS_MS, 'POST', `/admin/workers/asking/${enc(id)}/decline`, {}),
    subtitleProviders: () => api.get<import('./types').SubtitleProviderInfo[]>('/admin/subtitles/providers'),
    subtitleTools: (refresh = false) => api.get<import('./types').SubtitleToolsReport>('/admin/subtitles/tools', refresh ? { refresh: '1' } : undefined),
    ocrStatus: (refresh = false) => api.get<import('./types').SubtitleOcrStatus>('/admin/subtitles/ocr', refresh ? { refresh: '1' } : undefined),
    ocrRun: () => api.post<Ok>('/admin/subtitles/ocr/run'),
    ocrStop: () => api.post<Ok>('/admin/subtitles/ocr/stop'),
    ocrRemove: (id: string) => api.del<Ok>(`/admin/subtitles/ocr/jobs/${enc(id)}`),
    ocrClear: () => api.post<Ok>('/admin/subtitles/ocr/clear', { status: 'all' }),
    aiStatus: () => api.get<import('./types').AiStatus>('/ai/status'),
    aiHealth: () => api.get<import('./types').AiHealthResponse>('/ai/health'),
    aiTestProvider: (kind: 'llm' | 'tts', providerId: string) => api.post<import('./types').AiProviderTestResponse>('/ai/providers/test', { kind, providerId }, { timeoutMs: 60000 }),
    aiSubtitles: () => api.get<import('./types').AutoSubtitleStatus & { models: Record<import('./types').WhisperModelSize, { file: string; mb: number; note: string }> }>('/ai/subtitles'),
    aiRunSubtitles: () => api.post<Ok>('/ai/subtitles/run'),
    aiStopSubtitles: () => api.post<Ok>('/ai/subtitles/stop'),
    aiRemoveJob: (id: string) => api.del<Ok>(`/ai/subtitles/jobs/${enc(id)}`),
    aiClearJobs: () => api.post<Ok>('/ai/subtitles/clear', { status: 'all' }),
    aiDownloadWhisper: (what: 'binary' | 'model', model?: import('./types').WhisperModelSize) => api.post<Ok>('/ai/whisper/download', { what, model }),
    aiBuildEmbeddings: () => api.post<Ok>('/ai/embeddings/build'),
    djAiTest: (kind: 'llm' | 'tts') => api.post<{ ok: true; reply?: string; ms?: number; audioUrl?: string; usage?: { used: number; max: number } }>('/dj/ai/test', { kind }, { timeoutMs: 60000 }),
    stemsStatus: () => api.get<import('./types').StemsStatus>('/stems/status'),
    stemsDownloadModel: () => api.post<{ ready: boolean; started?: boolean }>('/stems/model/download'),
    stemsCancelModel: () => api.post<Ok>('/stems/model/cancel'),
    renderersAdmin: () => api.get<import('./types').RendererAdminView>('/admin/renderers'),
    saveRendererSettings: (s: Partial<import('./types').RendererSettings>) => api.put<import('./types').RendererAdminView>('/admin/renderers/settings', s),
    addRenderer: (body: import('./types').ManualRendererRequest) => api.post<import('./types').RendererAdminView>('/admin/renderers/manual', body, { timeoutMs: 30000 }),
    removeRenderer: (id: string) => api.del<import('./types').RendererAdminView>(`/admin/renderers/manual/${enc(id)}`),
    discoverRenderers: () => api.post<unknown>('/renderers/discover', {}, { timeoutMs: 15000 }),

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
    backupDownloadUrl: async (id: string) => {
      const { ticket } = await api.post<{ ticket: string }>(`/admin/backups/${enc(id)}/download-ticket`);
      return api.absolute(`${API_PREFIX}/admin/backups/${enc(id)}/download?ticket=${enc(ticket)}`);
    },
    updates: () => api.get<UpdateStatus>('/admin/updates'),
    checkUpdates: () => api.post<UpdateStatus>('/admin/updates/check'),
    installUpdate: () => api.post<UpdateStatus>('/admin/updates/install'),
    remoteAccess: () => api.get<RemoteAccessStatus>('/admin/remote-access'),
    refreshRemoteAccess: () => api.post<RemoteAccessStatus>('/admin/remote-access/refresh'),

    /* ----- Server settings extras: metadata providers, music identification, *arr instances, notification agents ----- */
    metadataSettings: () => api.get<import('./types').MetadataSettingsResponse>('/admin/metadata'),
    saveMetadataSettings: (s: Partial<import('./types').MetadataSettings>) => api.put<import('./types').MetadataSettingsResponse>('/admin/metadata', s),
    testMetadataProvider: (id: import('./types').MetadataProviderId, body: { apiKey?: string | null; pin?: string | null } = {}) =>
      api.post<import('./types').MetadataTestResult>(`/admin/metadata/${enc(id)}/test`, body),
    clearMetadataCache: () => api.del<Ok>('/admin/metadata/cache'),
    musicSettings: () => api.get<import('./types').MusicSettingsResponse>('/admin/music'),
    saveMusicSettings: (s: Partial<import('./types').MusicSettings>) => api.put<import('./types').MusicSettingsResponse>('/admin/music', s),
    identifyUntagged: () => api.post<Ok>('/admin/music/identify-untagged'),
    arrTestInstance: (body: import('./types').ArrTestRequest) => api.post<import('./types').ArrOptions>('/arr/test', body),
    arrWebhookInfo: () => api.get<import('./types').ArrWebhookInfo>('/arr/webhook'),
    regenerateArrWebhook: () => api.post<import('./types').ArrWebhookInfo>('/arr/webhook/regenerate'),
    notificationAgentKinds: () => api.get<import('./types').NotificationAgentKindInfo[]>('/notify/agents/kinds'),
    testNotificationAgent: (a: Partial<import('./types').NotificationAgent>) => api.post<import('./types').NotificationTestResult>('/notify/agents/test', a),

    /* ----- Extras: storage (disk spin-down), smart home, downloads (*arr), plugins ----- */
    storage: () => api.get<import('./types').StorageStatus>('/storage'),
    saveStorage: (s: Partial<import('./types').StorageSettings>) => api.put<import('./types').StorageStatus>('/storage', s),
    runDeferred: (diskKey?: string) => api.post<Ok & { disks: number }>('/storage/run-deferred', diskKey ? { diskKey } : {}),
    homeAssistant: () => api.get<{ settings: import('./types').HomeAssistantSettings; status: import('./types').HomeAssistantStatus }>('/integrations/home-assistant'),
    saveHomeAssistant: (s: import('./types').HomeAssistantSettings) =>
      api.put<{ settings: import('./types').HomeAssistantSettings; status: import('./types').HomeAssistantStatus }>('/integrations/home-assistant', s),
    testMqtt: (s: import('./types').HomeAssistantSettings) => api.post<import('./types').HomeAssistantTestResult>('/integrations/home-assistant/test', s),
    publishDiscovery: () => api.post<Ok & { entities: number; status: import('./types').HomeAssistantStatus }>('/integrations/home-assistant/discovery'),
    addHaWebhook: (haUrl: string, webhookId: string) => api.post<{ webhook: import('./types').Webhook; webhooks: import('./types').Webhook[] }>('/integrations/home-assistant/webhook', { haUrl, webhookId }),
    testHaWebhook: (url: string) => api.post<{ ok: boolean; status: number | null; error?: string }>('/integrations/home-assistant/webhook/test', { url }),
    arrHealth: () => api.get<import('./types').ArrHealthResponse>('/arr/health'),
    arrQueue: () => api.get<import('./types').ArrListResponse<import('./types').ArrQueueItem>>('/arr/queue'),
    arrCalendar: (days = 14) => api.get<import('./types').ArrListResponse<import('./types').ArrCalendarEntry>>('/arr/calendar', { days }),
    arrWanted: () => api.get<import('./types').ArrListResponse<import('./types').ArrWantedEntry>>('/arr/wanted'),
    arrSearch: (instanceId: string, body: import('./types').ArrSearchRequest) => api.post<Ok & { command: string; commandId: number | null }>(`/arr/${enc(instanceId)}/search`, body),
    plugins: () => api.get<import('./types').PluginInfo[]>('/admin/plugins'),
    pluginCatalog: (refresh = false) => api.get<import('./types').PluginCatalogEntry[]>('/admin/plugins/catalog', { refresh: refresh || undefined }),
    installPlugin: (id: string, version?: string) => api.post<import('./types').PluginInfo>('/admin/plugins/install', { id, version }),
    uploadPlugin: (file: PickedFile) => uploadFile<import('./types').PluginInfo>(api, '/admin/plugins/upload', file),
    setPluginEnabled: (id: string, enabled: boolean) => api.post<import('./types').PluginInfo>(`/admin/plugins/${enc(id)}/${enabled ? 'enable' : 'disable'}`),
    savePluginSettings: (id: string, values: Record<string, string | number | boolean | null>) => api.put<import('./types').PluginInfo>(`/admin/plugins/${enc(id)}/settings`, values),
    uninstallPlugin: (id: string) => api.del<Ok>(`/admin/plugins/${enc(id)}`),
    savePluginRepositories: (repositories: string[]) => api.put<ServerSettings>('/settings', { plugins: { repositories } }),

    /* ----- System: network, security dashboard, release notes ----- */
    network: () => api.get<import('./types').NetworkStatus>('/admin/network'),
    saveNetwork: (s: Partial<import('./types').NetworkSettings>) => api.put<import('./types').NetworkSettings>('/admin/network', s),
    security: (refresh = false) => api.get<import('./types').SecurityOverview>('/admin/security', refresh ? { refresh: '1' } : undefined),
    securitySettings: () => api.get<import('./types').SecurityDashboardSettings>('/admin/security/settings'),
    saveSecuritySettings: (s: Partial<import('./types').SecurityDashboardSettings>) => api.put<import('./types').SecurityDashboardSettings>('/admin/security/settings', s),
    ban: (b: import('./types').SecurityBanRequest) => api.post<Ok>('/admin/security/ban', b),
    unban: (b: import('./types').SecurityBanRequest) => api.post<Ok & { removedFrom: string[] }>('/admin/security/unban', b),
    whatsNew: () => api.get<import('./types').HelpWhatsNew>('/help/whats-new'),

    /* ----- Branding studio (every route answers with the whole Branding) ----- */
    branding: () => api.get<import('./types').Branding>('/branding'),
    updateBranding: (patch: Partial<Omit<import('./types').Branding, 'revision'>>) => api.put<import('./types').Branding>('/branding', patch),
    uploadBrandingAsset: (kind: import('./types').BrandingAssetKind, file: PickedFile) => uploadFile<import('./types').Branding>(api, `/branding/assets/${enc(kind)}`, file),
    deleteBrandingAsset: (kind: import('./types').BrandingAssetKind) => api.del<import('./types').Branding>(`/branding/assets/${enc(kind)}`),
    createTheme: (theme: Omit<import('./types').Theme, 'id'> & { id?: string }) => api.post<import('./types').Branding>('/branding/themes', theme),
    updateTheme: (theme: import('./types').Theme) => api.put<import('./types').Branding>(`/branding/themes/${enc(theme.id)}`, theme),
    deleteTheme: (id: string) => api.del<import('./types').Branding>(`/branding/themes/${enc(id)}`),
    looks: () => api.get<import('./types').StarterLook[]>('/branding/looks'),
    applyLook: (id: string) => api.post<import('./types').Branding>(`/branding/looks/${enc(id)}/apply`),

    /* ----- Import from Emby / Jellyfin / Plex ----- */
    importConfig: (s: import('./types').ImportSource) => api.get<import('./types').ImportConfig>(`/admin/import/${s}/config`),
    saveImportConfig: (s: import('./types').ImportSource, body: Partial<import('./types').ImportConfig>) => api.put<import('./types').ImportConfig>(`/admin/import/${s}/config`, body),
    testImport: (s: import('./types').ImportSource, body: { url?: string; apiKey?: string }) => api.post<import('./types').ImportTestResult>(`/admin/import/${s}/test`, body),
    importPreview: (s: import('./types').ImportSource, o: import('./types').ImportOptions, quick: boolean) =>
      api.get<import('./types').ImportPreview>(`/admin/import/${s}/preview`, {
        quick,
        updateExisting: !!o.updateExisting,
        mergeExisting: o.mergeExisting !== false,
        includeDisabled: o.includeDisabled !== false,
        importWatched: o.importWatched !== false,
        importResume: o.importResume !== false,
        importFavorites: o.importFavorites !== false,
        importPlaylists: o.importPlaylists !== false,
        importCollections: o.importCollections !== false,
        importHistory: o.importHistory !== false,
      }),
    runImport: (s: import('./types').ImportSource, o: import('./types').ImportOptions) => api.post<import('./types').ImportJob>(`/admin/import/${s}/run`, o),
    importJob: () => api.get<import('./types').ImportJob | null>('/admin/import/job'),
  };
}

export type AdminApi = ReturnType<typeof adminApi>;

/** The admin endpoints of the signed-in server. */
export function useAdminApi(): AdminApi {
  const api = useApi();
  return useMemo(() => adminApi(api), [api]);
}
