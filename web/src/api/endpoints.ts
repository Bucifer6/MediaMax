import type { JellyfinAdminState, JellyfinDevice, JellyfinWebState, ActivitySummary, StatsBreakdown,
  ArtworkKind, ArtworkOptionsResponse, ActiveSession, ActivityEntry, AuthResponse, Branding, BrandingAssetKind, Channel, ChannelCategory,
  ChannelQuery, CreateCollectionRequest, CreateLibraryRequest, CreateLiveSourceRequest, CreatePlaylistRequest,
  CreateRecordingRequest, CreateRecordingRuleRequest, CreateUserRequest, BandwidthReport, DashboardStats, Device, DirectoryEntry, DownloadQuality, DvrDefaults,
  GuideResponse, HomeResponse, Item, LastfmAuthStart, LastfmStatus, Lyrics, PodcastSearchResult, PodcastSubscription, SubscribePodcastRequest, ItemQuery, ItemSort, Library, LivePlayRequest, LiveSource, LoginRequest,
  Paged, PinLoginRequest, DownloadRule, PlaybackInfo, PlaybackPrepareRequest, PlaybackPrepareResult, PlaybackRequest, Program, ProgressReport, PublicProfile, Recording,
  RecordingRule, RecordingStatus, RemoteSubtitle, ScheduledTask, SearchResponse, ServerSettings, ServerStats, SetupRequest, SystemInfo,
  TestSourceResponse, Theme, TraktDeviceCode, TraktStatus, TrickplayInfo, UpdateItemRequest, UpdateLibraryRequest, UpdateLiveSourceRequest, UpdateMeRequest,
  UpdateUserRequest, User, UserItemData, UserStats,
  ArrOptions, CreateMediaRequest, DjMix, DjMixRequest, DjStatus, TrackAnalysis, DjHostRequest, DjHostLine, DjFeedback, StarterLook, ApiKey, CreatedApiKey, TotpSetup, TotpEnabled, Invite, CreateInviteRequest, InvitePreview, AcceptInviteRequest,
  CalendarResponse, NotificationsResponse,
  BackupInfo, UpdateStatus, RemoteAccessStatus, Bookmark, PluginCatalogEntry, PluginInfo, CreateSmartListRequest, DiscoverResponse, MediaRequest, RequestStatus, SmartFilter,
} from '@mediamax/shared';
import type { BeatModelStatus, MusicVideosResponse, TrackMusicVideoResponse } from '@mediamax/shared';
import type { SourceBrowseRow, SourceCatalogRow, SourcePlay, SourceSearchKind, SourceSearchResponse, SourceStartRequest, SourceStartResponse, SourceStreamsResponse } from '@mediamax/shared';
import type { ComputersAsking, CreatedTranscodeWorker, TranscodeWorkerInfo, UseIt } from '@mediamax/shared';
import type { JfQuickConnectPreview, LinkCodeResponse, LinkPollResponse, LinkPreview } from '@mediamax/shared';
import type { EpisodeRatings, SimklPin, SimklStatus, TraktComment, TrackingSyncResult } from '@mediamax/shared';
import type { SelfImportInfo, SelfImportJob, SelfImportPlexPin, SelfImportPlexPinState, SelfImportRequest } from '@mediamax/shared';
import type { PlaylistImportInfo, PlaylistImportJob, PlaylistImportOpened, PlaylistImportSignInStart, PlaylistImportSignInState, SourcePlaylistInfo } from '@mediamax/shared';
import type { AutoSyncRequest, AutoSyncResponse, ParentalGuide, SubmitMarkerRequest, SubmitMarkerResponse, SubtitleDownloadAnswer, SubtitleOcrItemStatus, SubtitleOcrJob } from '@mediamax/shared';
import type { DjOrderRequest, DjOrderResponse, DjTransitionsRequest, DjTransitionsResponse } from '@mediamax/shared';
import type { PlaylistKind, PlaylistScope, UpdatePlaylistRequest } from '@mediamax/shared';
import type { ManualRendererRequest, Renderer, RendererAction, RendererAdminView, RendererCommandRequest, RendererPlayRequest, RendererSettings, RendererState } from '@mediamax/shared';
import type { ApplyMatchRequest, MatchSearchResponse, MetadataProviderId, MetadataSettings, MetadataSettingsResponse, MetadataTestResult } from '@mediamax/shared';
import type {
  AcoustIdCandidate, DiscographyResponse, IdentifyResponse, LbRecommendations, ListenBrainzStatus, ListenBrainzUpdate, MadeForYouResponse, MusicSettings, NewReleasesResponse, ChartMissingResponse, MusicSettingsResponse, RelatedArtistsResponse,
} from '@mediamax/shared';
import type { DjBreakRequest, DjBreakResponse, DjRulesResponse, DjSession, DjSessionStartRequest, DjSuggestions } from '@mediamax/shared';
import type { DjRequestResult } from '../player/djTypes';
import { API_BASE, http, request, requestWithin, upload } from './client';
import { deviceInfo } from './device';

type Ok = { ok: true };
export type PlaylistImportSignIn = PlaylistImportSignInStart;
const enc = encodeURIComponent;
/** So long may the server take to answer about the other computers. It has all of that in its memory. */
const COMPUTERS_MS = 20_000;

export const api = {
  system: {
    info: () => http.get<SystemInfo>('/system/info'),
    setup: (body: SetupRequest) => http.post<AuthResponse>('/setup', body),
    stats: () => http.get<DashboardStats>('/system/stats'),
    bandwidth: () => http.get<BandwidthReport>('/system/bandwidth'),
    browse: (path?: string) => http.get<DirectoryEntry[]>('/system/browse', { path }),
    logs: (lines = 500) => http.get<{ lines: string[] }>('/system/logs', { lines }),
  },

  branding: {
    get: () => http.get<Branding>('/branding'),
    update: (patch: Partial<Omit<Branding, 'revision'>>) => http.put<Branding>('/branding', patch),
    uploadAsset: (kind: BrandingAssetKind, file: File) => upload<Branding>(`/branding/assets/${kind}`, file),
    deleteAsset: (kind: BrandingAssetKind) => http.del<Branding>(`/branding/assets/${kind}`),
    createTheme: (theme: Omit<Theme, 'id'> & { id?: string }) => http.post<Branding>('/branding/themes', theme),
    updateTheme: (theme: Theme) => http.put<Branding>(`/branding/themes/${enc(theme.id)}`, theme),
    deleteTheme: (id: string) => http.del<Branding>(`/branding/themes/${enc(id)}`),
    looks: () => http.get<StarterLook[]>('/branding/looks'),
    applyLook: (id: string) => http.post<Branding>(`/branding/looks/${enc(id)}/apply`),
  },

  auth: {
    login: (username: string, password: string, totpCode?: string) =>
      request<AuthResponse>('POST', '/auth/login', { body: { ...deviceInfo(), username, password, totpCode } satisfies LoginRequest, silent401: true }),
    profiles: () => http.get<PublicProfile[]>('/auth/profiles'),
    profileLogin: (userId: string, pin?: string, totpCode?: string) =>
      request<AuthResponse>('POST', '/auth/profile-login', { body: { ...deviceInfo(), userId, pin, totpCode } satisfies PinLoginRequest, silent401: true }),
    previewLink: (code: string) => http.get<LinkPreview>(`/auth/link/preview?code=${encodeURIComponent(code)}`),
    approveLink: (code: string) => http.post<{ ok: true; deviceName: string }>('/auth/link/approve', { code }),
    /** Quick Connect for Jellyfin apps (a 6-digit code): any signed-in profile can approve. */
    previewJellyfin: (code: string) => http.get<JfQuickConnectPreview>(`/jellyfin/quick-connect/preview?code=${encodeURIComponent(code)}`),
    approveJellyfin: (code: string) => http.post<{ ok: true; deviceName: string }>('/jellyfin/quick-connect', { code }),
    /** TV sign-in with a code: ask for one (this device's details go with it), then poll until a signed-in device approves it. */
    linkRequest: () => request<LinkCodeResponse>('POST', '/auth/link/request', { body: deviceInfo(), silent401: true }),
    linkPoll: (pollToken: string) => request<LinkPollResponse>('GET', `/auth/link/poll?pollToken=${enc(pollToken)}`, { silent401: true }),
    logout: () => request<Ok>('POST', '/auth/logout', { body: {}, silent401: true }),
    me: () => request<User>('GET', '/auth/me', { silent401: true }),
    updateMe: (body: UpdateMeRequest) => http.patch<User>('/auth/me', body),
    deleteMe: (confirm: { password?: string; username?: string }) => http.post<{ ok: true }>('/auth/me/delete', confirm),
    uploadAvatar: (file: File) => upload<User>('/auth/me/avatar', file),
    deleteAvatar: () => http.del<User>('/auth/me/avatar'),
    devices: (all = false) => http.get<Device[]>('/auth/devices', all ? { all: true } : undefined),
    revokeDevice: (id: string) => http.del<Ok>(`/auth/devices/${enc(id)}`),
    totpSetup: () => http.post<TotpSetup>('/auth/me/2fa/setup'),
    totpEnable: (code: string, currentPassword?: string) => http.post<TotpEnabled>('/auth/me/2fa/enable', { code, currentPassword }),
    totpDisable: (code: string) => http.post<User>('/auth/me/2fa/disable', { code }),
    apiKeys: () => http.get<ApiKey[]>('/auth/api-keys'),
    createApiKey: (name: string) => http.post<CreatedApiKey>('/auth/api-keys', { name }),
    deleteApiKey: (id: string) => http.del<Ok>(`/auth/api-keys/${enc(id)}`),
  },

  invites: {
    list: () => http.get<Invite[]>('/invites'),
    create: (body: CreateInviteRequest) => http.post<Invite>('/invites', body),
    remove: (code: string) => http.del<Ok>(`/invites/${enc(code)}`),
    preview: (code: string) => request<InvitePreview>('GET', `/invites/${enc(code)}/preview`, { silent401: true }),
    accept: (code: string, body: Pick<AcceptInviteRequest, 'username' | 'password' | 'displayName'>) =>
      request<AuthResponse>('POST', `/invites/${enc(code)}/accept`, { body: { ...deviceInfo(), ...body } satisfies AcceptInviteRequest, silent401: true }),
  },

  users: {
    list: () => http.get<User[]>('/users'),
    create: (body: CreateUserRequest) => http.post<User>('/users', body),
    update: (id: string, body: UpdateUserRequest) => http.patch<User>(`/users/${enc(id)}`, body),
    remove: (id: string) => http.del<Ok>(`/users/${enc(id)}`),
    uploadAvatar: (id: string, file: File) => upload<User>(`/users/${enc(id)}/avatar`, file),
    deleteAvatar: (id: string) => http.del<User>(`/users/${enc(id)}/avatar`),
    resetTotp: (id: string) => http.del<User>(`/users/${enc(id)}/2fa`),
  },

  libraries: {
    list: () => http.get<Library[]>('/libraries'),
    create: (body: CreateLibraryRequest) => http.post<Library>('/libraries', body),
    update: (id: string, body: UpdateLibraryRequest) => http.patch<Library>(`/libraries/${enc(id)}`, body),
    remove: (id: string) => http.del<Ok>(`/libraries/${enc(id)}`),
    scan: (id: string, refreshMetadata = false) => http.post<Ok>(`/libraries/${enc(id)}/scan`, { refreshMetadata }),
    scanAll: () => http.post<Ok>('/libraries/scan'),
    recalculateDateAdded: (id: string) => http.post<Ok & { changed: number }>(`/libraries/${enc(id)}/recalculate-date-added`),
  },

  items: {
    /** `cards`: only what poster cards show (no synopsis, tagline, studios…; server cardItem). TV mode's grids. */
    query: (q: ItemQuery, signal?: AbortSignal, opts: { cards?: boolean } = {}) => http.get<Paged<Item>>('/items', opts.cards ? { ...q, cards: 1 } : q, signal),
    get: (id: string) => http.get<Item>(`/items/${enc(id)}`),
    children: (id: string, q: { sort?: ItemSort; order?: 'asc' | 'desc'; limit?: number; offset?: number } = {}) =>
      http.get<Paged<Item>>(`/items/${enc(id)}/children`, q),
    similar: (id: string, limit = 12) => http.get<Item[]>(`/items/${enc(id)}/similar`, { limit }),
    next: (id: string) => http.get<Item | null>(`/items/${enc(id)}/next`),
    setPlayed: (id: string, played: boolean) =>
      played ? http.post<UserItemData>(`/items/${enc(id)}/played`) : http.del<UserItemData>(`/items/${enc(id)}/played`),
    setFavorite: (id: string, fav: boolean) =>
      fav ? http.post<UserItemData>(`/items/${enc(id)}/favorite`) : http.del<UserItemData>(`/items/${enc(id)}/favorite`),
    rate: (id: string, rating: number | null) => http.post<UserItemData>(`/items/${enc(id)}/rating`, { rating }),
    progress: (id: string, body: ProgressReport) => http.post<UserItemData>(`/items/${enc(id)}/progress`, body),
    update: (id: string, body: UpdateItemRequest) => http.patch<Item>(`/items/${enc(id)}`, body),
    refresh: (id: string) => http.post<Item>(`/items/${enc(id)}/refresh`),
    uploadImage: (id: string, kind: 'poster' | 'backdrop' | 'logo' | 'thumb', file: File) =>
      upload<Item>(`/items/${enc(id)}/images/${kind}`, file),
    /** Choose artwork: alternatives from TMDB / fanart.tv (admins). */
    artworkOptions: (id: string, kind: ArtworkKind) => http.get<ArtworkOptionsResponse>(`/items/${enc(id)}/artwork/${kind}`),
    chooseArtwork: (id: string, kind: ArtworkKind, optionId: string) => http.post<Item>(`/items/${enc(id)}/artwork/${kind}`, { optionId }),
    remove: (id: string) => http.del<Ok>(`/items/${enc(id)}`),
    genres: (libraryId?: string) => http.get<string[]>('/genres', { libraryId }),
    /** `tv`: the lean TV Home (fewer rows and cards). */
    home: (view?: 'tv', opts: { cards?: boolean } = {}) => http.get<HomeResponse>('/home', { ...(view ? { view } : {}), ...(opts.cards ? { cards: 1 } : {}) }),
    search: (q: string, limit = 24, signal?: AbortSignal, opts: { cards?: boolean } = {}) => http.get<SearchResponse>('/search', { q, limit, ...(opts.cards ? { cards: 1 } : {}) }, signal),
    lyrics: (id: string, signal?: AbortSignal) => http.get<Lyrics>(`/items/${enc(id)}/lyrics`, undefined, signal),
    trickplay: (id: string, mediaId?: string, signal?: AbortSignal) => http.get<TrickplayInfo>(`/items/${enc(id)}/trickplay`, { mediaId }, signal),
    intros: (id: string) => http.get<Item[]>(`/items/${enc(id)}/intros`),
    extras: (id: string) => http.get<Item[]>(`/items/${enc(id)}/extras`),
    /** A music library artist's music videos. */
    musicVideos: (id: string) => http.get<MusicVideosResponse>(`/items/${enc(id)}/music-videos`),
    /** The music video of a song (same artist and title), or null. */
    musicVideo: (id: string) => http.get<TrackMusicVideoResponse>(`/items/${enc(id)}/music-video`),
    bookmarks: (id: string, signal?: AbortSignal) => http.get<Bookmark[]>(`/items/${enc(id)}/bookmarks`, undefined, signal),
    addBookmark: (id: string, body: { positionMs: number; note?: string }) => http.post<Bookmark>(`/items/${enc(id)}/bookmarks`, body),
    removeBookmark: (id: string, bookmarkId: string) => http.del<Ok>(`/items/${enc(id)}/bookmarks/${enc(bookmarkId)}`),
    setWatchlist: (id: string, on: boolean) =>
      on ? http.post<UserItemData>(`/items/${enc(id)}/watchlist`) : http.del<UserItemData>(`/items/${enc(id)}/watchlist`),
    setNotInterested: (id: string, on: boolean) =>
      on ? http.post<UserItemData>(`/items/${enc(id)}/not-interested`) : http.del<UserItemData>(`/items/${enc(id)}/not-interested`),
  },

  discovery: {
    watchlist: (q: { limit?: number; offset?: number } = {}) => http.get<Paged<Item>>('/watchlist', q),
    calendar: (q: { from?: string; to?: string } = {}, signal?: AbortSignal) => http.get<CalendarResponse>('/calendar', q, signal),
    notifications: (limit = 30) => http.get<NotificationsResponse>('/notifications', { limit }),
    markRead: (ids?: string[]) => http.post<{ unread: number }>('/notifications/read', ids ? { ids } : {}),
  },

  /** `mediaId`: the file being played, whose subtitles these are (without it the title's main file). */
  subtitles: {
    search: (itemId: string, languages: string, mediaId?: string, signal?: AbortSignal) =>
      http.get<RemoteSubtitle[]>(`/items/${enc(itemId)}/subtitles/search`, { languages, mediaId }, signal),
    download: (itemId: string, body: { fileId: string; language: string; mediaId?: string; provider?: string; hearingImpaired?: boolean; forced?: boolean; release?: string | null; score?: number | null }) =>
      http.post<SubtitleDownloadAnswer>(`/items/${enc(itemId)}/subtitles/download`, body),
    remove: (itemId: string, index: number, mediaId?: string) => http.del<Item>(`/items/${enc(itemId)}/subtitles/${index}`, { mediaId }),
    /** Retime a track against a correctly timed one of the same file; the players apply the returned map in place. */
    autoSync: (itemId: string, body: AutoSyncRequest) => http.post<AutoSyncResponse>(`/items/${enc(itemId)}/subtitles/autosync`, body),
    /** Admins: the title's bitmap tracks with their OCR text copy and job; queue one (or all) for reading. */
    ocr: (itemId: string, mediaId?: string) => http.get<SubtitleOcrItemStatus>(`/items/${enc(itemId)}/subtitles/ocr`, { mediaId }),
    ocrQueue: (itemId: string, index?: number, mediaId?: string) => http.post<SubtitleOcrJob[]>('/admin/subtitles/ocr/queue', { itemId, index, mediaId }),
  },

  segments: {
    /** Admins: save this segment's timestamps for everyone (optionally sent on to IntroDB). */
    submit: (itemId: string, body: SubmitMarkerRequest) => http.post<SubmitMarkerResponse>(`/items/${enc(itemId)}/markers`, body),
    parentalGuide: (itemId: string, signal?: AbortSignal) => http.get<ParentalGuide>(`/items/${enc(itemId)}/parental-guide`, undefined, signal),
  },

  podcasts: {
    list: () => http.get<PodcastSubscription[]>('/podcasts'),
    search: (q: string, signal?: AbortSignal) => http.get<PodcastSearchResult[]>('/podcasts/search', { q }, signal),
    subscribe: (body: SubscribePodcastRequest) => http.post<PodcastSubscription>('/podcasts', body),
    update: (id: string, body: { autoDownload: boolean }) => http.patch<PodcastSubscription>(`/podcasts/${enc(id)}`, body),
    refresh: (id: string) => http.post<PodcastSubscription>(`/podcasts/${enc(id)}/refresh`),
    remove: (id: string) => http.del<Ok>(`/podcasts/${enc(id)}`),
    importOpml: (opml: string) => http.post<{ added: number; skipped: number; failed: number | string[] }>('/podcasts/import', { opml }),
  },

  stats: {
    me: (year?: number | null, signal?: AbortSignal) => http.get<UserStats>('/stats/me', { year: year ?? undefined }, signal),
    user: (userId: string, year?: number | null, signal?: AbortSignal) =>
      http.get<UserStats>(`/stats/users/${enc(userId)}`, { year: year ?? undefined }, signal),
    server: (days: number, signal?: AbortSignal) => http.get<ServerStats>('/stats/server', { days }, signal),
    breakdown: (days: number, userId: string | null, signal?: AbortSignal) => http.get<StatsBreakdown>('/stats/breakdown', userId ? { days, userId } : { days }, signal),
  },

  lastfm: {
    status: () => http.get<LastfmStatus>('/lastfm'),
    connect: () => http.post<LastfmAuthStart>('/lastfm/connect'),
    update: (body: { scrobble: boolean }) => http.patch<LastfmStatus>('/lastfm', body),
    disconnect: () => http.del<LastfmStatus>('/lastfm'),
  },

  trakt: {
    status: () => http.get<TraktStatus>('/trakt'),
    connect: () => http.post<TraktDeviceCode>('/trakt/connect'),
    update: (body: { scrobble?: boolean; pull?: boolean; push?: boolean }) => http.patch<TraktStatus>('/trakt', body),
    disconnect: () => http.del<TraktStatus>('/trakt'),
    /** Pull history, resume points, watchlist and ratings now. */
    sync: () => http.post<TrackingSyncResult>('/trakt/sync'),
  },

  /** Settings → Import my watch history (your own, from Plex / Jellyfin / Emby). */
  historyImport: {
    info: () => http.get<SelfImportInfo>('/me/history-import'),
    plexPin: () => http.post<SelfImportPlexPin>('/me/history-import/plex/pin'),
    plexPinState: (pinId: string) => http.get<SelfImportPlexPinState>(`/me/history-import/plex/pin/${encodeURIComponent(pinId)}`),
    run: (body: SelfImportRequest) => http.post<SelfImportJob>('/me/history-import/run', body),
  },

  /** Playlists → Import playlists (your own, from Spotify, Tidal, YouTube, Deezer, Plex or an export file). */
  playlistImport: {
    info: () => http.get<PlaylistImportInfo>('/playlist-import'),
    /** Start a sign-in: redirect (Spotify, Tidal), a device code (Google) or a plex.tv PIN. */
    signIn: (source: 'spotify' | 'tidal' | 'youtube' | 'plex') => http.post<PlaylistImportSignIn>(`/playlist-import/signin/${enc(source)}`),
    signInState: (sessionId: string) => http.get<PlaylistImportSignInState>(`/playlist-import/signin/${enc(sessionId)}`),
    playlists: (sessionId: string) => http.get<SourcePlaylistInfo[]>(`/playlist-import/sessions/${enc(sessionId)}/playlists`),
    link: (url: string) => http.post<PlaylistImportOpened>('/playlist-import/link', { url }),
    file: (file: File) => upload<PlaylistImportOpened>('/playlist-import/file', file),
    run: (sessionId: string, playlistIds: string[]) => http.post<PlaylistImportJob>('/playlist-import/run', { sessionId, playlistIds }),
    /** Dismiss the finished import's results. */
    dismiss: () => http.del<Ok>('/playlist-import/job'),
    /** The full "check" / "missing" lists (open with withToken()). */
    csvUrl: () => `${API_BASE}/playlist-import/job.csv`,
  },

  simkl: {
    status: () => http.get<SimklStatus>('/simkl'),
    connect: () => http.post<SimklPin>('/simkl/connect'),
    cancelConnect: () => http.del<SimklStatus>('/simkl/connect'),
    update: (body: { push?: boolean; pull?: boolean }) => http.patch<SimklStatus>('/simkl', body),
    sync: () => http.post<TrackingSyncResult>('/simkl/sync'),
    disconnect: () => http.del<SimklStatus>('/simkl'),
  },

  sources: {
    streams: (q: { itemId: string } | { imdbId: string; type: 'movie' | 'episode'; title?: string; season?: number; episode?: number }, signal?: AbortSignal) =>
      http.get<SourceStreamsResponse & { autoPlayToken?: string | null }>('/sources/streams', q, signal),
    /** Starts the stream's play session too (`session: true`); keep it with heartbeat(). */
    resolve: (token: string) => http.post<SourcePlay>('/sources/resolve', { token, session: true }),
    /** The stream's play session: kept, or registered again when it ended; answers the live session id. */
    heartbeat: (token: string, body: { positionMs: number; durationMs?: number; state: 'playing' | 'paused' | 'stopped' }, keepalive = false) =>
      request<{ ok: boolean; sessionId: string | null }>('POST', '/sources/heartbeat', { body: { token, ...body }, keepalive, silent401: true }),
    catalogs: () => http.get<SourceCatalogRow[]>('/sources/catalogs'),
    /** Plugins' search results (songs, films, episodes, live channels). `discover`: searched inside Discover. */
    search: (q: string, kinds?: SourceSearchKind[], signal?: AbortSignal, scope?: 'discover') =>
      http.get<SourceSearchResponse>('/sources/search', { q, ...(kinds?.length ? { kinds: kinds.join(',') } : {}), ...(scope ? { scope } : {}) }, signal),
    /** Plugins' browse rows for one kind (a Discover tab before a search). */
    browse: (kind: SourceSearchKind, signal?: AbortSignal) => http.get<SourceBrowseRow[]>('/sources/browse', { kind }, signal),
    /** A search result as a normal play session (same shape as POST /playback/:itemId). */
    start: (body: SourceStartRequest) => http.post<SourceStartResponse>('/sources/start', body),
    speedtest: (token: string) => http.post<{ bytes: number; seconds: number; mbps: number }>('/sources/speedtest', { token }),
  },

  community: {
    comments: (itemId: string, sort: 'likes' | 'newest' = 'likes', signal?: AbortSignal) => http.get<TraktComment[]>(`/items/${enc(itemId)}/comments`, { sort }, signal),
    episodeRatings: (showId: string, signal?: AbortSignal) => http.get<EpisodeRatings>(`/items/${enc(showId)}/episode-ratings`, undefined, signal),
  },

  collections: {
    list: () => http.get<Item[]>('/collections'),
    create: (body: CreateCollectionRequest) => http.post<Item>('/collections', body),
    addItems: (id: string, itemIds: string[]) => http.post<Ok>(`/collections/${enc(id)}/items`, { itemIds }),
    removeItem: (id: string, itemId: string) => http.del<Ok>(`/collections/${enc(id)}/items/${enc(itemId)}`),
    remove: (id: string) => http.del<Ok>(`/collections/${enc(id)}`),
  },

  dj: {
    mix: (body: DjMixRequest) => http.post<DjMix>('/dj/mix', body),
    status: () => http.get<DjStatus>('/dj/status'),
    analyze: () => http.post<Ok>('/dj/analyze'),
    /** Admin: the optional Beat This! model (Server settings → AI DJ → Beat detection). */
    beatModel: () => http.get<BeatModelStatus>('/dj/beat-model'),
    downloadBeatModel: () => http.post<BeatModelStatus>('/dj/beat-model/download'),
    cancelBeatModel: () => http.post<BeatModelStatus>('/dj/beat-model/cancel'),
    deleteBeatModel: () => http.del<BeatModelStatus>('/dj/beat-model'),
    analysis: (itemId: string) => http.get<TrackAnalysis | null>(`/items/${enc(itemId)}/analysis`),
    /** Lite automix: plan many transitions at once from stored analyses (local only, no AI). */
    transitions: (body: DjTransitionsRequest) => http.post<DjTransitionsResponse>('/dj/transitions', body),
    /** Put a source or a list of tracks in a mix-friendly order (local only, no AI); page with `history`. */
    order: (body: DjOrderRequest) => http.post<DjOrderResponse>('/dj/order', body),
    host: (body: DjHostRequest) => http.post<DjHostLine>('/dj/host', body),
    feedback: (body: DjFeedback) => http.post<Ok>('/dj/feedback', body),
    /* Your DJ: a personal set in themed segments (server picks; local only unless an admin configured AI). */
    session: (body: DjSessionStartRequest = {}) => http.post<DjSession>('/dj/session', { hour: new Date().getHours(), ...body }),
    sessionMore: (id: string, history: string[]) => http.post<DjSession>(`/dj/session/${enc(id)}/more`, { history, hour: new Date().getHours() }),
    sessionSwitch: (id: string, history: string[]) => http.post<DjSession>(`/dj/session/${enc(id)}/switch`, { history, hour: new Date().getHours() }),
    sessionRequest: (id: string, text: string, history: string[]) => http.post<DjRequestResult>(`/dj/session/${enc(id)}/request`, { text, history, hour: new Date().getHours() }),
    suggestions: () => http.get<DjSuggestions>('/dj/session/suggestions', { hour: new Date().getHours() }),
    /* Radio Host: ask for a talk break before a transition (null = stay quiet). */
    hostBreak: (body: DjBreakRequest, signal?: AbortSignal) => request<DjBreakResponse>('POST', '/dj/break', { body, signal }),
    /* DJ rules: the effective, admin-enforced and saved presets. */
    rules: () => http.get<DjRulesResponse>('/dj/rules'),
    aiTest: (kind: 'llm' | 'tts') => http.post<{ ok: true; reply?: string; ms?: number; audioUrl?: string; usage?: { used: number; max: number } }>('/dj/ai/test', { kind }),
  },

  playlists: {
    /** mine (default: own, Liked Songs first) | shared (shared by others, with ownerName) | made (made for you). */
    /** `kind`: only playlists of that kind (plus empty ones without a kind yet). */
    list: (scope: PlaylistScope = 'mine', kind?: PlaylistKind) => {
      const q = new URLSearchParams({ ...(scope !== 'mine' ? { scope } : {}), ...(kind ? { kind } : {}) }).toString();
      return http.get<Item[]>(`/playlists${q ? `?${q}` : ''}`);
    },
    /** Owner only: rename, description, share with everyone (plain playlists only). */
    update: (id: string, body: UpdatePlaylistRequest) => http.patch<Item>(`/playlists/${enc(id)}`, body),
    /** Owner only: the new order of the songs (ones not named keep their order after them). */
    reorder: (id: string, itemIds: string[]) => http.put<Ok>(`/playlists/${enc(id)}/order`, { itemIds }),
    /** Save a copy: a new private playlist of the songs the caller may see. */
    copy: (id: string, title?: string) => http.post<Item>(`/playlists/${enc(id)}/copy`, title ? { title } : {}),
    create: (body: CreatePlaylistRequest) => http.post<Item>('/playlists', body),
    addItems: (id: string, itemIds: string[]) => http.post<Ok>(`/playlists/${enc(id)}/items`, { itemIds }),
    removeItem: (id: string, itemId: string) => http.del<Ok>(`/playlists/${enc(id)}/items/${enc(itemId)}`),
    remove: (id: string) => http.del<Ok>(`/playlists/${enc(id)}`),
  },

  discover: {
    search: (q: { q?: string; type?: 'movie' | 'show' | 'all'; page?: number; hideAvailable?: boolean }, signal?: AbortSignal) =>
      http.get<DiscoverResponse>('/discover', q, signal),
  },

  requests: {
    list: (q: { status?: RequestStatus; mine?: boolean } = {}) => http.get<MediaRequest[]>('/requests', q),
    create: (body: CreateMediaRequest) => http.post<MediaRequest>('/requests', body),
    approve: (id: string) => http.post<MediaRequest>(`/requests/${enc(id)}/approve`),
    decline: (id: string, note?: string) => http.post<MediaRequest>(`/requests/${enc(id)}/decline`, { note }),
    remove: (id: string) => http.del<Ok>(`/requests/${enc(id)}`),
    testArr: (url: string, apiKey: string) => http.post<ArrOptions>('/requests/arr/test', { url, apiKey }),
  },

  smart: {
    preview: (filter: SmartFilter, limit = 24) => http.post<Paged<Item>>('/smart/preview', { filter, limit }),
    create: (body: CreateSmartListRequest) => http.post<Item>('/smart', body),
    update: (id: string, body: { title?: string; overview?: string; filter?: SmartFilter }) => http.put<Item>(`/smart/${enc(id)}`, body),
  },

  downloads: {
    /** Smart download rules of all the user's devices. */
    rules: () => http.get<DownloadRule[]>('/downloads/rules'),
    removeRule: (id: string) => http.del<Ok>(`/downloads/rules/${enc(id)}`),
  },

  playback: {
    start: (itemId: string, body: PlaybackRequest) => http.post<PlaybackInfo>(`/playback/${enc(itemId)}`, body),
    /** Instant play: decide now and warm up the stream (no session is created). */
    prepare: (itemId: string, body: PlaybackPrepareRequest) => request<PlaybackPrepareResult>('POST', `/playback/${enc(itemId)}/prepare`, { body, silent401: true }),
    progress: (sessionId: string, body: ProgressReport, keepalive = false) =>
      request<Ok>('POST', `/playback/sessions/${enc(sessionId)}/progress`, { body, keepalive, silent401: true }),
    stop: (sessionId: string, keepalive = false) =>
      request<Ok>('DELETE', `/playback/sessions/${enc(sessionId)}`, { keepalive, silent401: true }),
    sessions: () => http.get<ActiveSession[]>('/sessions'),
    kill: (id: string, reason?: string) => http.del<Ok>(`/sessions/${enc(id)}`, { reason }),
    command: (id: string, body: { action: 'pause' | 'play' | 'togglePause' | 'message'; text?: string; header?: string }) =>
      http.post<Ok & { delivered: number }>(`/sessions/${enc(id)}/command`, body),
    downloadUrl: (itemId: string, quality: DownloadQuality = 'original') =>
      `/api/v1/stream/download/${enc(itemId)}${quality === 'original' ? '' : `?quality=${quality}`}`,
  },

  livetv: {
    sources: () => http.get<LiveSource[]>('/livetv/sources'),
    createSource: (body: CreateLiveSourceRequest) => http.post<LiveSource>('/livetv/sources', body),
    updateSource: (id: string, body: UpdateLiveSourceRequest) => http.patch<LiveSource>(`/livetv/sources/${enc(id)}`, body),
    removeSource: (id: string) => http.del<Ok>(`/livetv/sources/${enc(id)}`),
    testSource: (body: CreateLiveSourceRequest) => http.post<TestSourceResponse>('/livetv/sources/test', body),
    /** SAT>IP (SSDP) and HDHomeRun (UDP) devices on the server's LAN. */
    discoverTuners: () => http.get<import('@mediamax/shared').DiscoveredTuner[]>('/livetv/tuners/discover'),
    /** TVHeadend sources: finished recordings on the backend. */
    tunerRecordings: (sourceId: string) => http.get<import('@mediamax/shared').TunerRecording[]>(`/livetv/sources/${enc(sourceId)}/recordings`),
    refreshSource: (id: string) => http.post<Ok>(`/livetv/sources/${enc(id)}/refresh`),
    categories: (sourceId?: string) => http.get<ChannelCategory[]>('/livetv/categories', { sourceId }),
    updateCategory: (id: string, body: { hidden?: boolean; sortOrder?: number; name?: string }) =>
      http.patch<ChannelCategory>(`/livetv/categories/${enc(id)}`, body),
    channels: (q: ChannelQuery = {}, signal?: AbortSignal) => http.get<Paged<Channel>>('/livetv/channels', q, signal),
    channel: (id: string) => http.get<Channel>(`/livetv/channels/${enc(id)}`),
    updateChannel: (id: string, body: { number?: number | null; name?: string; hidden?: boolean; epgChannelId?: string | null; logoUrl?: string | null }) =>
      http.patch<Channel>(`/livetv/channels/${enc(id)}`, body),
    setFavorite: (id: string, fav: boolean) =>
      fav ? http.post<{ favorite: boolean }>(`/livetv/channels/${enc(id)}/favorite`) : http.del<{ favorite: boolean }>(`/livetv/channels/${enc(id)}/favorite`),
    programs: (id: string, start?: string, end?: string) => http.get<Program[]>(`/livetv/channels/${enc(id)}/programs`, { start, end }),
    guide: (q: { start?: string; end?: string; categoryId?: string; favorite?: boolean; offset?: number; limit?: number; kind?: 'tv' | 'radio' }, signal?: AbortSignal) =>
      http.get<GuideResponse>('/livetv/guide', q, signal),
    play: (id: string, body: LivePlayRequest = {}) => http.post<PlaybackInfo>(`/livetv/channels/${enc(id)}/play`, body),
    /** This profile's own channel order (ids first to last; empty = the server's order). */
    channelOrder: () => http.get<{ channelIds: string[] }>('/livetv/channel-order'),
    setChannelOrder: (channelIds: string[]) => http.put<{ channelIds: string[] }>('/livetv/channel-order', { channelIds }),
  },

  dvr: {
    defaults: () => http.get<DvrDefaults>('/dvr/defaults'),
    recordings: (status?: RecordingStatus) => http.get<Recording[]>('/dvr/recordings', { status }),
    record: (body: CreateRecordingRequest) => http.post<Recording>('/dvr/recordings', body),
    removeRecording: (id: string) => http.del<Ok>(`/dvr/recordings/${enc(id)}`),
    rules: () => http.get<RecordingRule[]>('/dvr/rules'),
    createRule: (body: CreateRecordingRuleRequest) => http.post<RecordingRule>('/dvr/rules', body),
    updateRecording: (id: string, body: { priority?: number }) => http.patch<Recording>(`/dvr/recordings/${enc(id)}`, body),
    updateRule: (id: string, body: Partial<RecordingRule>) => http.patch<RecordingRule>(`/dvr/rules/${enc(id)}`, body),
    removeRule: (id: string) => http.del<Ok>(`/dvr/rules/${enc(id)}`),
  },

  admin: {
    settings: () => http.get<ServerSettings>('/settings'),
    testWebhook: (url: string) => http.post<{ ok: boolean; status?: number | null; error?: string; message?: string }>('/settings/webhooks/test', { url }),
    tasks: () => http.get<ScheduledTask[]>('/tasks'),
    runTask: (id: string) => http.post<Ok>(`/tasks/${enc(id)}/run`),
    activity: (limit = 50, offset = 0) => http.get<Paged<ActivityEntry>>('/activity', { limit, offset }),
    activitySummary: (days = 7) => http.get<ActivitySummary>('/activity/summary', { days }),
    saveRepositories: (repositories: string[]) => http.put<ServerSettings>('/settings', { plugins: { repositories } }),
    saveSettingsPatch: (patch: Partial<ServerSettings>) => http.put<ServerSettings>('/settings', patch),
    restart: () => http.post<Ok>('/admin/restart'),
    updates: () => http.get<UpdateStatus>('/admin/updates'),
    checkUpdates: () => http.post<UpdateStatus>('/admin/updates/check'),
    installUpdate: () => http.post<UpdateStatus>('/admin/updates/install'),
    backups: () => http.get<BackupInfo[]>('/admin/backups'),
    createBackup: () => http.post<BackupInfo>('/admin/backups'),
    removeBackup: (id: string) => http.del<Ok>(`/admin/backups/${enc(id)}`),
    restoreBackup: (id: string) => http.post<{ restartRequired: boolean }>(`/admin/backups/${enc(id)}/restore`),
    restoreUpload: (file: File) => upload<{ restartRequired: boolean }>('/admin/backups/restore-upload', file),
    backupDownloadUrl: async (id: string) => {
      const { ticket } = await http.post<{ ticket: string }>(`/admin/backups/${enc(id)}/download-ticket`);
      return `/api/v1/admin/backups/${enc(id)}/download?ticket=${enc(ticket)}`;
    },
    remoteAccess: () => http.get<RemoteAccessStatus>('/admin/remote-access'),
    refreshRemoteAccess: () => http.post<RemoteAccessStatus>('/admin/remote-access/refresh'),
    jellyfin: () => http.get<JellyfinAdminState>('/admin/jellyfin'),
    setJellyfin: (enabled: boolean) => http.put<JellyfinAdminState>('/admin/jellyfin', { enabled }),
    jellyfinWebDownload: () => http.post<JellyfinWebState>('/admin/jellyfin/web/download'),
    jellyfinWebUpload: (file: File) => upload<JellyfinWebState>('/admin/jellyfin/web/upload', file, 'file'),
    jellyfinWebFromFile: () => http.post<JellyfinWebState>('/admin/jellyfin/web/from-file'),
    jellyfinDevices: () => http.get<JellyfinDevice[]>('/admin/jellyfin/devices'),
    // (With an end, as in the app: while one is on its way, a computer's card sends no other.)
    workers: () => requestWithin<TranscodeWorkerInfo[]>(COMPUTERS_MS, 'GET', '/admin/workers'),
    pairWorker: (name: string) => requestWithin<CreatedTranscodeWorker>(COMPUTERS_MS, 'POST', '/admin/workers', { name }),
    updateWorker: (id: string, body: { name?: string; use?: UseIt; paused?: boolean }) => requestWithin<TranscodeWorkerInfo>(COMPUTERS_MS, 'PATCH', `/admin/workers/${enc(id)}`, body),
    detectWorker: (id: string) => requestWithin<Ok>(COMPUTERS_MS, 'POST', `/admin/workers/${enc(id)}/detect`, {}),
    removeWorker: (id: string) => requestWithin<Ok>(COMPUTERS_MS, 'DELETE', `/admin/workers/${enc(id)}`),
    /** It is asked to come to this server's version. */
    bringUpToDate: (id: string) => requestWithin<Ok>(COMPUTERS_MS, 'POST', `/admin/workers/${enc(id)}/update`, {}),
    /** The same setting as "Install updates automatically": this alone is sent, and the server keeps the others beside it. */
    updateComputersAlone: (on: boolean) => requestWithin<ServerSettings>(COMPUTERS_MS, 'PUT', '/settings', { updates: { autoInstall: on } }),
    computersAsking: () => requestWithin<ComputersAsking>(COMPUTERS_MS, 'GET', '/admin/workers/asking'),
    letComputersAsk: (on: boolean) => requestWithin<ComputersAsking>(COMPUTERS_MS, 'PUT', '/admin/workers/asking', { mayAsk: on }),
    /** `id`, here and below: of the request (JoinRequest). */
    approveComputer: (id: string) => requestWithin<TranscodeWorkerInfo>(COMPUTERS_MS, 'POST', `/admin/workers/asking/${enc(id)}/approve`, {}),
    declineComputer: (id: string) => requestWithin<Ok>(COMPUTERS_MS, 'POST', `/admin/workers/asking/${enc(id)}/decline`, {}),
  },

  /** Built-in metadata providers (Server settings → Metadata) and Fix match. */
  metadata: {
    get: () => http.get<MetadataSettingsResponse>('/admin/metadata'),
    save: (s: Partial<MetadataSettings>) => http.put<MetadataSettingsResponse>('/admin/metadata', s),
    test: (id: MetadataProviderId, body: { apiKey?: string | null; pin?: string | null } = {}) => http.post<MetadataTestResult>(`/admin/metadata/${enc(id)}/test`, body),
    clearCache: (provider?: MetadataProviderId) => http.del<Ok>('/admin/metadata/cache', { provider }),
    searchMatch: (itemId: string, q: { provider?: MetadataProviderId; q?: string; year?: number | '' }) => http.get<MatchSearchResponse>(`/items/${enc(itemId)}/match`, q),
    applyMatch: (itemId: string, body: ApplyMatchRequest) => http.post<Item>(`/items/${enc(itemId)}/match`, body),
  },

  /** MusicBrainz discography / related artists, AcoustID "Identify by sound", ListenBrainz. */
  music: {
    discography: (artistId: string) => http.get<DiscographyResponse>(`/music/artists/${enc(artistId)}/discography`),
    related: (artistId: string) => http.get<RelatedArtistsResponse>(`/music/artists/${enc(artistId)}/related`),
    identifyStored: (itemId: string) => http.get<IdentifyResponse>(`/items/${enc(itemId)}/identify`),
    identify: (itemId: string) => http.post<IdentifyResponse>(`/items/${enc(itemId)}/identify`),
    applyIdentify: (itemId: string, candidate: AcoustIdCandidate) => http.post<Item>(`/items/${enc(itemId)}/identify/apply`, { candidate }),
    settings: () => http.get<MusicSettingsResponse>('/admin/music'),
    saveSettings: (s: Partial<MusicSettings>) => http.put<MusicSettingsResponse>('/admin/music', s),
    identifyUntagged: () => http.post<Ok>('/admin/music/identify-untagged'),
    /** Liked Songs + the listener's own generated playlists, the New releases card, mixes still locked. */
    madeForYou: () => http.get<MadeForYouResponse>('/music/made-for-you'),
    /** The listener's weekly New releases (Fridays), each with its album request, if any. */
    newReleases: () => http.get<NewReleasesResponse>('/music/new-releases'),
    /** A chart playlist's songs the listener can't play (own chart playlists only; 404 otherwise), each with its album request. */
    chartMissing: (playlistId: string) => http.get<ChartMissingResponse>(`/music/charts/${enc(playlistId)}/missing`),
  },
  listenbrainz: {
    status: () => http.get<ListenBrainzStatus>('/listenbrainz'),
    save: (body: ListenBrainzUpdate) => http.put<ListenBrainzStatus>('/listenbrainz', body),
    disconnect: () => http.del<ListenBrainzStatus>('/listenbrainz'),
    flush: () => http.post<ListenBrainzStatus>('/listenbrainz/flush'),
    recommendations: (refresh = false) => http.get<LbRecommendations>('/listenbrainz/recommendations', refresh ? { refresh: '1' } : undefined),
    saveAsPlaylist: (listId: string) => http.post<{ id: string; count: number }>(`/listenbrainz/recommendations/${enc(listId)}/playlist`),
  },

  /** "Play to" network renderers (DLNA/UPnP TVs, Sonos, Kodi). */
  renderers: {
    list: () => http.get<Renderer[]>('/renderers'),
    discover: () => http.post<Renderer[]>('/renderers/discover'),
    state: (id: string) => http.get<RendererState>(`/renderers/${enc(id)}/state`),
    play: (id: string, body: RendererPlayRequest) => http.post<RendererState>(`/renderers/${enc(id)}/play`, body),
    command: (id: string, action: RendererAction, body: RendererCommandRequest = {}) => http.post<RendererState>(`/renderers/${enc(id)}/${action}`, body),
    admin: () => http.get<RendererAdminView>('/admin/renderers'),
    saveSettings: (s: Partial<RendererSettings>) => http.put<RendererAdminView>('/admin/renderers/settings', s),
    addManual: (body: ManualRendererRequest) => http.post<RendererAdminView>('/admin/renderers/manual', body),
    removeManual: (id: string) => http.del<RendererAdminView>(`/admin/renderers/manual/${enc(id)}`),
  },

  plugins: {
    list: () => http.get<PluginInfo[]>('/admin/plugins'),
    catalog: (refresh = false) => http.get<PluginCatalogEntry[]>('/admin/plugins/catalog', { refresh: refresh || undefined }),
    install: (id: string, version?: string) => http.post<PluginInfo>('/admin/plugins/install', { id, version }),
    upload: (file: File) => upload<PluginInfo>('/admin/plugins/upload', file),
    setEnabled: (id: string, enabled: boolean) => http.post<PluginInfo>(`/admin/plugins/${enc(id)}/${enabled ? 'enable' : 'disable'}`),
    saveSettings: (id: string, values: Record<string, string | number | boolean | null>) => http.put<PluginInfo>(`/admin/plugins/${enc(id)}/settings`, values),
    uninstall: (id: string) => http.del<Ok>(`/admin/plugins/${enc(id)}`),
  },
};
