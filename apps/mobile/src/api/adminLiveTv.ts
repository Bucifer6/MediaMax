/**
 * Live TV administration endpoints (sources, categories, channels, guide providers and channel ↔ guide matching).
 * Spread into `adminApi()` in ./admin.ts; same calls as the web admin's api.livetv / epgApi.
 */
import type { MediaMaxClient } from './client';
import type {
  Channel,
  ChannelCategory,
  ChannelMatch,
  ChannelQuery,
  CreateEpgSourceRequest,
  CreateLiveSourceRequest,
  DiscoveredTuner,
  EpgGuideChannel,
  EpgPreset,
  EpgSource,
  LiveSource,
  MatchingResponse,
  Paged,
  Program,
  SdHeadend,
  SdStatus,
  SetChannelMatchRequest,
  TestSourceResponse,
  TunerRecording,
  UpdateEpgSourceRequest,
  UpdateLiveSourceRequest,
} from './types';

type Ok = { ok: true };
const enc = encodeURIComponent;

export function liveTvAdminApi(api: MediaMaxClient) {
  return {
    /* ----- Live TV sources ----- */
    liveSources: () => api.get<LiveSource[]>('/livetv/sources'),
    createLiveSource: (body: CreateLiveSourceRequest) => api.post<LiveSource>('/livetv/sources', body),
    updateLiveSource: (id: string, body: UpdateLiveSourceRequest) => api.patch<LiveSource>(`/livetv/sources/${enc(id)}`, body),
    deleteLiveSource: (id: string) => api.del<Ok>(`/livetv/sources/${enc(id)}`),
    testLiveSource: (body: CreateLiveSourceRequest) => api.post<TestSourceResponse>('/livetv/sources/test', body),
    refreshLiveSource: (id: string) => api.post<Ok>(`/livetv/sources/${enc(id)}/refresh`),
    /** SAT>IP (SSDP) and HDHomeRun (UDP) devices on the server's network. */
    discoverTuners: () => api.get<DiscoveredTuner[]>('/livetv/tuners/discover'),
    /** TVHeadend: finished recordings on the backend. */
    tunerRecordings: (sourceId: string) => api.get<TunerRecording[]>(`/livetv/sources/${enc(sourceId)}/recordings`),
    channelCategories: (sourceId?: string) => api.get<ChannelCategory[]>('/livetv/categories', { sourceId }),
    updateChannelCategory: (id: string, body: { hidden?: boolean; sortOrder?: number; name?: string }) => api.patch<ChannelCategory>(`/livetv/categories/${enc(id)}`, body),

    /* ----- Channels ----- */
    adminChannels: (q: ChannelQuery) => api.get<Paged<Channel>>('/livetv/channels', { ...q }),
    updateChannel: (id: string, body: { number?: number | null; name?: string; hidden?: boolean; epgChannelId?: string | null; logoUrl?: string | null }) =>
      api.patch<Channel>(`/livetv/channels/${enc(id)}`, body),

    /* ----- Guide (EPG) providers ----- */
    epgSources: () => api.get<EpgSource[]>('/livetv/epg-sources'),
    createEpgSource: (body: CreateEpgSourceRequest) => api.post<EpgSource>('/livetv/epg-sources', body),
    updateEpgSource: (id: string, body: UpdateEpgSourceRequest) => api.patch<EpgSource>(`/livetv/epg-sources/${enc(id)}`, body),
    deleteEpgSource: (id: string) => api.del<Ok>(`/livetv/epg-sources/${enc(id)}`),
    refreshEpgSource: (id: string) => api.post<Ok>(`/livetv/epg-sources/${enc(id)}/refresh`),
    epgPresets: () => api.get<EpgPreset[]>('/livetv/epg-presets'),
    autoEpg: () => api.post<{ added: string[]; scores: { file: string; score: number }[]; reason?: 'no-channels' | 'unreachable' | 'no-match' }>('/livetv/epg-sources/auto'),
    sdStatus: (id: string) => api.get<SdStatus>(`/livetv/epg-sources/${enc(id)}/sd/status`),
    sdHeadends: (id: string, country: string, postalcode: string) => api.get<SdHeadend[]>(`/livetv/epg-sources/${enc(id)}/sd/headends`, { country, postalcode }),
    sdAddLineup: (id: string, lineup: string) => api.put<{ status: SdStatus; changesRemaining: number | null }>(`/livetv/epg-sources/${enc(id)}/sd/lineups/${enc(lineup)}`),
    sdRemoveLineup: (id: string, lineup: string) => api.del<{ status: SdStatus; changesRemaining: number | null }>(`/livetv/epg-sources/${enc(id)}/sd/lineups/${enc(lineup)}`),

    /* ----- Channel ↔ guide matching ----- */
    guideChannels: (q: string, epgSourceId?: string) => api.get<EpgGuideChannel[]>('/livetv/epg-channels', { q, epgSourceId, limit: 30 }),
    guidePreview: (epgSourceId: string, epgChannelId: string, offsetHours = 0) =>
      api.get<{ now: Program | null; next: Program | null; upcoming: Program[] }>('/livetv/epg-preview', { epgSourceId, epgChannelId, offsetHours }),
    guideMatching: (q: { filter?: string; sourceId?: string; search?: string; offset?: number; limit?: number }) => api.get<MatchingResponse>('/livetv/matching', q),
    setGuideMatch: (channelId: string, body: SetChannelMatchRequest) => api.put<ChannelMatch>(`/livetv/channels/${enc(channelId)}/match`, body),
    acceptAllMatches: (sourceId?: string) => api.post<{ accepted: number }>('/livetv/matching/accept-all', { sourceId }),
    rematchGuide: () => api.post<Ok>('/livetv/matching/rematch'),
  };
}
