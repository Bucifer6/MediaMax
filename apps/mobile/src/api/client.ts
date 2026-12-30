/**
 * Typed Vibe REST client. One instance per (server, token) pair.
 * All shapes come from ./types (synced verbatim from shared/src/types.ts).
 */
import type {
  AutoSyncRequest,
  AutoSyncResponse,
  GenreFamily,
  MadeForYouResponse,
  NewReleasesResponse,
  ChartMissingResponse,
  PlaylistKind,
  PlaylistScope,
  PlaylistTrackIds,
  UpdatePlaylistRequest,
  ApiError as ApiErrorBody,
  EpisodeRatings,
  SourcePlay,
  SourceStreamsResponse,
  PlaylistImportInfo,
  PlaylistImportSignInStart,
  PlaylistImportSignInState,
  SourcePlaylistInfo,
  PlaylistImportOpened,
  PlaylistImportJob,
  SourceBrowseRow,
  SourceSearchKind,
  SourceSearchResponse,
  SourceStartRequest,
  SourceStartResponse,
  ParentalGuide,
  TraktComment,
  TrackingSyncResult,
  BuiltinAvatar,
  CreateProfileRequest,
  Profile,
  ProfileSettings,
  UpdateProfileRequest,
  DownloadPlan,
  DownloadPlanRequest,
  DownloadRule,
  DownloadRuleInput,
  OfflineSyncEntry,
  OfflineSyncResult,
  PlaybackPrepareRequest,
  PlaybackPrepareResult,
  AuthResponse,
  Bookmark,
  Branding,
  Channel,
  ChannelCategory,
  ChannelQuery,
  CreateRecordingRequest,
  CreateMediaRequest,
  CreateRecordingRuleRequest,
  CreateSmartListRequest,
  Device,
  DeviceInfo,
  DiscoverResponse,
  DjMix,
  DjFeedback,
  DjMixRequest,
  DownloadQuality,
  DvrDefaults,
  GuideResponse,
  HomeResponse,
  Item,
  ItemQuery,
  ItemSort,
  Library,
  LinkCodeResponse,
  LinkPollResponse,
  LinkPreview,
  LastfmAuthStart,
  LastfmStatus,
  LivePlayRequest,
  Lyrics,
  LoginRequest,
  MediaRequest,
  Paged,
  CalendarResponse,
  HelpArticle,
  PairStartResponse,
  NotificationsResponse,
  Pairing,
  HelpIndex,
  HelpSearchResponse,
  PinLoginRequest,
  PlaybackInfo,
  PlaybackRequest,
  PodcastSearchResult,
  PodcastSubscription,
  Program,
  ProgressReport,
  PublicProfile,
  AccountProfile,
  Recording,
  RecordingRule,
  RecordingStatus,
  RemoteSubtitle,
  SubtitleDownloadAnswer,
  RemoteTarget,
  RequestMediaType,
  RequestOptions as MediaRequestOptions,
  RequestTvInfo,
  RequestStatus,
  SearchResponse,
  SmartFilter,
  SystemInfo,
  TrackAnalysis,
  TraktDeviceCode,
  TraktStatus,
  TrickplayInfo,
  UpdateMeRequest,
  User,
  UserItemData,
  UserStats, TrackStems, StemsStatus, MusicVideosResponse, TrackMusicVideoResponse } from './types';
import { getLocale, t as tr, type MessageKey } from '../i18n';

export const API_PREFIX = '/api/v1';

export class ApiError extends Error {
  status: number;
  code: string;
  /** Seconds until a retry can succeed (lockouts, rate limits), when the server says. */
  retryAfter?: number;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Sign-in errors the interface translates by code (server messages stay English); wait in minutes, rounded up. */
const SIGN_IN_ERRORS: Record<string, { key: MessageKey; defaultMinutes?: number }> = {
  invalid_credentials: { key: 'web.login.invalidCredentials' },
  pin_invalid: { key: 'web.login.incorrectPin' },
  account_locked: { key: 'web.login.accountLocked', defaultMinutes: 15 },
  too_many_attempts: { key: 'web.login.tooManyAttempts', defaultMinutes: 10 },
  pin_locked: { key: 'web.login.pinLocked', defaultMinutes: 15 },
  password_invalid: { key: 'admin.security.wrongPassword' },
  pin_needed: { key: 'web.profilePicker.needsAPin' },
};

/** A sign-in / PIN error in the interface language by its code (with the wait), or null for other errors. */
export function signInErrorText(e: unknown): string | null {
  const m = e instanceof ApiError ? SIGN_IN_ERRORS[e.code] : undefined;
  if (!m || !(e instanceof ApiError)) return null;
  if (m.defaultMinutes == null) return tr(m.key);
  return tr(m.key, { count: e.retryAfter ? Math.max(1, Math.ceil(e.retryAfter / 60)) : m.defaultMinutes });
}

type Query = Record<string, string | number | boolean | null | undefined>;

export function buildQuery(q?: Query): string {
  if (!q) return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/**
 * Backslashes, whitespace and control characters: URL parsers disagree on them (the WHATWG URL and Android's OkHttp end
 * the host at a backslash, iOS reads it as part of a user name), so an address with them could name one host to a check
 * and another to fetch.
 */
const AMBIGUOUS_URL = /[\\\s\x00-\x1f\x7f]/;

/**
 * A server address parsed the way fetch reads it, or null when it can't be one: not http(s), unreadable, with
 * characters parsers disagree on, or with a user name or password (`https://vibe.example.com@evil.example`).
 */
function parseAddress(url: string): URL | null {
  if (AMBIGUOUS_URL.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password ? u : null;
}

const hostName = (u: URL) => u.hostname.replace(/^\[|\]$/g, '');

/** The host of a server address ("http://[fd00::1]:8484/x" -> "fd00::1"), lower-case; '' when parseAddress refuses it. */
export function hostOf(url: string): string {
  const u = parseAddress(url);
  return u ? hostName(u) : '';
}

/**
 * Scheme, host and port of a server address ("HTTPS://Vibe.example.com:443/x" -> "https://vibe.example.com"), lower-case
 * and without a default port; '' when parseAddress refuses it.
 */
export function originOf(url: string): string {
  return parseAddress(url)?.origin ?? '';
}

/** Whether two server addresses are the same origin, so a sign-in saved for one may be used with the other. */
export function sameOrigin(a: string, b: string): boolean {
  const o = originOf(a);
  return o !== '' && o === originOf(b);
}

/**
 * A host on the local network, where plain HTTP may be used: loopback, private, link-local and CGNAT addresses
 * (Tailscale's 100.64.0.0/10, encrypted by WireGuard), localhost, single-label names and local-only domains (.local,
 * .lan, .home.arpa, .internal, and Tailscale's .ts.net).
 */
export function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (v4) {
    const a = Number(v4[1]);
    const b = Number(v4[2]);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (h.includes(':')) return h === '::1' || /^f[cd]/.test(h) || /^fe[89ab]/.test(h);
  if (h === 'localhost' || !h.includes('.')) return !!h;
  return /\.(local|lan|home\.arpa|internal|localdomain|localhost|ts\.net)$/.test(h);
}

/**
 * Hosts iPhone, iPad and Apple TV let the app reach over plain HTTP. App Transport Security with
 * NSAllowsLocalNetworking (app.config.ts) allows IP addresses, one-word names and .local names only, so other local
 * names (.lan, .home.arpa, .internal, .ts.net) need HTTPS there. Keep this in step with app.config.ts.
 */
export function appleAllowsHttp(host: string): boolean {
  const h = host.toLowerCase();
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':') || (!!h && !h.includes('.')) || h.endsWith('.local');
}

/** Options for candidateBaseUrls / probeServer. `apple`: the app runs on iOS or tvOS (appleAllowsHttp applies). */
export interface ConnectOptions {
  allowHttp?: boolean;
  apple?: boolean;
}

/** Plain HTTP to a local host that iOS / tvOS would refuse anyway: say what works there instead of failing later. */
const appleRefusesHttp = (host: string, opts: ConnectOptions) => !!opts.apple && isLocalHost(host) && !appleAllowsHttp(host);

/**
 * Normalise what a user typed ("media.local:8096", "https://x/api/v1/") into the base URLs to try, in order: scheme,
 * host, port and path as parseAddress reads them (a query or fragment is dropped), and unreachable when it refuses the
 * address. A server on the internet is only reached over HTTPS: `http://` to a public address is refused. On the local
 * network HTTPS is tried first, and plain HTTP only when the person chose it: typed `http://`, or `allowHttp` after
 * they agreed to connect without encryption (probeServer's `needs_http`).
 */
export function candidateBaseUrls(input: string, opts: ConnectOptions = {}): string[] {
  const s = input.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(s)?.[1].toLowerCase();
  // Parsed, and returned the way it was parsed: the address saved and checked is exactly the one fetch contacts.
  const base = (address: string) => {
    const u = parseAddress(address);
    if (!u) throw new ApiError(0, 'unreachable', tr('app.connect.couldNotReachServer'));
    return { url: `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api\/v1$/i, '')}`, host: hostName(u) };
  };
  if (scheme === 'https') return [base(s).url];
  if (scheme === 'http') {
    const { url, host } = base(s);
    if (!isLocalHost(host)) throw new ApiError(0, 'https_required', tr('app.connect.httpsRequired'));
    if (appleRefusesHttp(host, opts)) throw new ApiError(0, 'https_required', tr('app.connect.appleNeedsHttps', { host }));
    return [url];
  }
  if (scheme) throw new ApiError(0, 'unreachable', tr('app.connect.couldNotReachServer'));
  const secure = base(`https://${s}`);
  return opts.allowHttp && isLocalHost(secure.host) && !appleRefusesHttp(secure.host, opts) ? [secure.url, base(`http://${s}`).url] : [secure.url];
}

/** `timeoutMs` holds until the answer begins. `ctrl` ends the request at any time, also while its answer is being read. */
async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, ctrl = new AbortController()): Promise<Response> {
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Waits before each retry of a GET that failed at the network level. */
const NETWORK_RETRY_DELAYS_MS = [600, 2000];

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** A request that failed before reaching the server (no connection, DNS, timeout). */
export function isNetworkError(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'network';
}

/**
 * Validate a server by calling /system/info. Returns the working base URL. When a local server answered no HTTPS and
 * plain HTTP wasn't allowed, throws `needs_http`: the connect screen asks, then calls again with `allowHttp`.
 */
export async function probeServer(input: string, opts: ConnectOptions = {}): Promise<{ baseUrl: string; info: SystemInfo }> {
  let lastErr: unknown = null;
  const candidates = candidateBaseUrls(input, opts);
  for (const base of candidates) {
    try {
      const res = await fetchWithTimeout(`${base}${API_PREFIX}/system/info`, { headers: { Accept: 'application/json' } }, 7000);
      if (!res.ok) throw new ApiError(res.status, 'http', tr('app.connect.serverAnswered', { status: res.status }));
      const info = (await res.json()) as SystemInfo;
      if (!info || typeof info.id !== 'string' || !info.features) throw new ApiError(0, 'not_mediamax', tr('app.connect.notAVibeServer'));
      return { baseUrl: base, info };
    } catch (e) {
      lastErr = e;
    }
  }
  // A bare local address that has no HTTPS: plain HTTP is the person's choice, never a silent fallback.
  if (!opts.allowHttp && candidates.length === 1 && candidates[0].startsWith('https://') && !/^https:\/\//i.test(input.trim()) && isLocalHost(hostOf(candidates[0]))) {
    const host = hostOf(candidates[0]);
    // On iOS / tvOS the offer would be agreed to and then fail: App Transport Security blocks this name over HTTP.
    if (appleRefusesHttp(host, opts)) throw new ApiError(0, 'unreachable', `${tr('app.connect.noSecureConnection', { host })} ${tr('app.connect.appleNeedsHttps', { host })}`);
    throw new ApiError(0, 'needs_http', tr('app.connect.noSecureConnection', { host }));
  }
  if (lastErr instanceof ApiError) throw lastErr;
  throw new ApiError(0, 'unreachable', tr('app.connect.couldNotReachServer'));
}

export interface ClientOptions {
  baseUrl: string;
  token: string | null;
  device: DeviceInfo;
  /** A request was refused as not signed in; `token` is the token that request used. */
  onUnauthorized?: (token: string | null) => void;
  /**
   * Runs before any request that can reach the server's AI services (isAiRequest): the app asks the person whether
   * hosted AI services may receive their data (src/ai/consentGate.ts). Never throws; the server enforces the answer.
   */
  beforeAi?: (client: MediaMaxClient) => Promise<void>;
}

/**
 * Requests whose handling can call the server's AI services: Ask, recaps, and the AI DJ with its voice (a DJ mix only
 * when it carries a spoken request). Transition planning, DJ rules, feedback and status never do.
 */
export function isAiRequest(method: string, path: string, body?: unknown): boolean {
  const p = path.split('?')[0];
  if (p === '/ask' || /^\/items\/[^/]+\/recap$/.test(p)) return true;
  if (p === '/dj/host' || p === '/dj/break' || p === '/dj/session' || p.startsWith('/dj/session/')) return true;
  if (p === '/dj/mix' && method === 'POST') return !!(body && typeof body === 'object' && (body as { prompt?: unknown }).prompt);
  return false;
}

export interface RequestOptions {
  query?: Query;
  body?: unknown;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Do not trigger onUnauthorized for a 401 (e.g. login attempts). */
  allow401?: boolean;
}

/**
 * Short-lived, signed tokens for media URLs (GET /auth/url-token), per server and session: URLs handed to players,
 * Cast receivers and downloaders carry these instead of the long-lived session token. Until one arrives (or on an
 * older server) the session token is used as before.
 */
const urlTokens = new Map<string, { token: string; refreshAt: number; expiresAt: number }>();
const urlTokenLoads = new Map<string, Promise<void>>();

export class MediaMaxClient {
  readonly baseUrl: string;
  readonly token: string | null;
  readonly device: DeviceInfo;
  private onUnauthorized?: (token: string | null) => void;
  private beforeAi?: (client: MediaMaxClient) => Promise<void>;

  constructor(opts: ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    this.token = opts.token;
    this.device = opts.device;
    this.onUnauthorized = opts.onUnauthorized;
    this.beforeAi = opts.beforeAi;
  }

  withToken(token: string | null): MediaMaxClient {
    return new MediaMaxClient({ baseUrl: this.baseUrl, token, device: this.device, onUnauthorized: this.onUnauthorized, beforeAi: this.beforeAi });
  }

  /** Headers for any request, including native players/downloaders. */
  headers(json = true): Record<string, string> {
    const h: Record<string, string> = {
      Accept: 'application/json',
      'X-Kinora-Device-Id': this.device.deviceId,
      'X-Kinora-Device-Name': this.device.deviceName,
      'X-Kinora-Platform': this.device.platform,
      'X-Kinora-Version': this.device.appVersion ?? '0',
      // The interface language, so text the server writes (notifications, Wrapped, AI status) comes back in it.
      'Accept-Language': getLocale(),
    };
    if (json) h['Content-Type'] = 'application/json';
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  /**
   * Request headers for a media URL handed to a native player or fetch: the session headers only when the URL is on
   * this server. A live channel may play straight from its provider (a source with "proxy streams" off), and players
   * send these headers on every playlist and segment request: never hand the provider or its CDN our token.
   */
  headersFor(pathOrUrl: string): Record<string, string> | undefined {
    return sameOrigin(this.absolute(pathOrUrl), this.baseUrl) ? this.headers(false) : undefined;
  }

  /** Make a server-relative path absolute. Leaves absolute URLs untouched. */
  absolute(pathOrUrl: string): string {
    if (/^[a-z]+:\/\//i.test(pathOrUrl)) return pathOrUrl;
    return `${this.baseUrl}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
  }

  /** Absolute image URL with optional width hint (server resizes & caches). */
  image(path: string | null | undefined, width?: number): string | null {
    if (!path) return null;
    const abs = this.absolute(path);
    if (!width || !abs.startsWith(this.baseUrl)) return abs;
    return `${abs}${abs.includes('?') ? '&' : '?'}w=${Math.round(width)}`;
  }

  /** Fetch (or renew) the short-lived media token for this session. */
  refreshUrlToken(): Promise<void> {
    if (!this.token) return Promise.resolve();
    const key = `${this.baseUrl}|${this.token}`;
    let p = urlTokenLoads.get(key);
    if (!p) {
      p = this.request<{ token?: string; expiresAt?: string }>('GET', '/auth/url-token', { allow401: true, timeoutMs: 10000 })
        .then((j) => {
          const exp = Date.parse(j?.expiresAt ?? '');
          if (j?.token && Number.isFinite(exp)) {
            if (urlTokens.size > 20) urlTokens.clear();
            urlTokens.set(key, { token: j.token, refreshAt: exp - (exp - Date.now()) / 2, expiresAt: exp - 15_000 });
          }
        })
        .catch(() => undefined)
        .finally(() => urlTokenLoads.delete(key));
      urlTokenLoads.set(key, p);
    }
    return p;
  }

  private mediaToken(): string | null {
    if (!this.token) return null;
    const now = Date.now();
    const fresh = urlTokens.get(`${this.baseUrl}|${this.token}`);
    if (!fresh || now > fresh.refreshAt) void this.refreshUrlToken();
    return fresh && now < fresh.expiresAt ? fresh.token : null;
  }

  /** Append ?token= for same-origin URLs handed to native components that cannot send headers. */
  withAuthQuery(pathOrUrl: string): string {
    const abs = this.absolute(pathOrUrl);
    const token = this.mediaToken();
    if (!token || /[?&]token=/.test(abs) || !sameOrigin(abs, this.baseUrl)) return abs;
    return `${abs}${abs.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  }

  async wsUrl(): Promise<string> {
    const { ticket } = await this.post<{ ticket: string }>('/auth/ws-ticket');
    return `${this.baseUrl.replace(/^http/i, 'ws')}${API_PREFIX}/ws?ticket=${encodeURIComponent(ticket)}`;
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    if (this.beforeAi && isAiRequest(method, path, opts.body)) await this.beforeAi(this);
    const url = `${this.baseUrl}${API_PREFIX}${path}${buildQuery(opts.query)}`;
    const init: RequestInit = { method, headers: this.headers(opts.body !== undefined) };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    // Reads are retried on a network failure. After a device has been idle (TV sticks and phones that
    // slept, Wi-Fi that is still reconnecting, a keep-alive connection the server or a proxy closed) the
    // first request often fails although the server is fine; the next attempt reconnects.
    const retryDelays = method === 'GET' || method === 'HEAD' ? NETWORK_RETRY_DELAYS_MS : [];
    let res!: Response;
    let text = '';
    let ctrl = new AbortController();
    // `signal` counts until the whole answer is there: one that breaks off half-way would be read for good.
    const onAbort = () => ctrl.abort();
    opts.signal?.addEventListener('abort', onAbort);
    try {
      for (let attempt = 0; ; attempt++) {
        ctrl = new AbortController();
        if (opts.signal?.aborted) ctrl.abort();
        try {
          res = await fetchWithTimeout(url, init, opts.timeoutMs ?? 20000, ctrl);
          break;
        } catch (e) {
          if (opts.signal?.aborted) throw e;
          const delay = retryDelays[attempt];
          if (delay === undefined) throw new ApiError(0, 'network', tr('app.api.networkError'));
          await sleep(delay, opts.signal);
          if (opts.signal?.aborted) throw e;
        }
      }
      if (res.status !== 204) text = await res.text();
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
    if (res.status === 204) return undefined as T;
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!res.ok) {
      const body = (data && typeof data === 'object' ? data : {}) as Partial<ApiErrorBody>;
      if (res.status === 401 && !opts.allow401) this.onUnauthorized?.(this.token);
      const retryAfter = typeof body.retryAfter === 'number' && body.retryAfter > 0 ? body.retryAfter : Number(res.headers.get('retry-after')) || undefined;
      throw new ApiError(res.status, body.error ?? 'http', body.message ?? tr('web.help.requestFailed', { status: res.status }), retryAfter);
    }
    return data as T;
  }

  get<T>(path: string, query?: Query, signal?: AbortSignal) {
    return this.request<T>('GET', path, { query, signal });
  }
  post<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) {
    return this.request<T>('POST', path, { ...opts, body: body ?? {} });
  }
  patch<T>(path: string, body?: unknown) {
    return this.request<T>('PATCH', path, { body: body ?? {} });
  }
  del<T>(path: string, query?: Query) {
    return this.request<T>('DELETE', path, { query });
  }
  put<T>(path: string, body?: unknown) {
    return this.request<T>('PUT', path, { body: body ?? {} });
  }

  /* ----------------------------- System ----------------------------- */
  systemInfo() {
    return this.get<SystemInfo>('/system/info');
  }
  branding() {
    return this.get<Branding>('/branding');
  }

  /* ------------------------------ Auth ------------------------------ */
  /** 401 `totp_required` when the account has two-factor on: call again with `totpCode` (6 digits or a recovery code). */
  login(username: string, password: string, totpCode?: string) {
    const body: LoginRequest = { ...this.device, username, password, totpCode: totpCode || undefined };
    return this.post<AuthResponse>('/auth/login', body, { allow401: true });
  }
  profiles() {
    return this.get<PublicProfile[]>('/auth/profiles');
  }
  profileLogin(userId: string, pin?: string, totpCode?: string) {
    const body: PinLoginRequest = { ...this.device, userId, pin, totpCode: totpCode || undefined };
    return this.post<AuthResponse>('/auth/profile-login', body, { allow401: true });
  }
  /** "Who's watching?": the signed-in account's profiles (owner first). */
  accountProfiles() {
    return this.get<AccountProfile[]>('/auth/account/profiles');
  }
  /** Profiles the account owner manages (owner only), the server's profile rules and the built-in avatars. */
  manageableProfiles() {
    return this.get<Profile[]>('/profiles');
  }
  profileSettings() {
    return this.get<ProfileSettings>('/profiles/settings');
  }
  avatars() {
    return this.get<BuiltinAvatar[]>('/avatars');
  }
  createProfile(body: CreateProfileRequest) {
    return this.post<Profile>('/profiles', body);
  }
  updateProfile(id: string, body: UpdateProfileRequest) {
    return this.patch<Profile>(`/profiles/${encodeURIComponent(id)}`, body);
  }
  deleteProfile(id: string) {
    return this.del<{ ok: boolean }>(`/profiles/${encodeURIComponent(id)}`);
  }
  /** Switch this device to another profile of the account (401 `pin_required` / `pin_invalid` for PIN profiles; `password_required` / `password_invalid` for the owner's password when a kids profile leaves for one with no PIN). */
  switchProfile(id: string, pin?: string, password?: string) {
    return this.post<AuthResponse>(`/auth/profiles/${encodeURIComponent(id)}/switch`, { pin, password }, { allow401: true });
  }
  linkRequest() {
    return this.post<LinkCodeResponse>('/auth/link/request', { ...this.device });
  }
  linkPoll(pollToken: string) {
    return this.request<LinkPollResponse>('GET', '/auth/link/poll', { query: { pollToken }, allow401: true });
  }
  /** The device a link code would sign in and where it asked from, shown before linkApprove. */
  linkPreview(code: string) {
    return this.get<LinkPreview>('/auth/link/preview', { code });
  }
  linkApprove(code: string) {
    return this.post<{ ok: true; deviceName: string }>('/auth/link/approve', { code });
  }
  logout() {
    return this.post<{ ok: true }>('/auth/logout', {}, { allow401: true });
  }
  me() {
    return this.get<User>('/auth/me');
  }
  updateMe(body: UpdateMeRequest) {
    return this.patch<User>('/auth/me', body);
  }
  /** Settings → Account security → Delete my account. Confirm with the password, or the username without one. */
  deleteMe(confirm: { password?: string; username?: string }) {
    return this.post<{ ok: true }>('/auth/me/delete', confirm);
  }
  /** Upload a new avatar (multipart field `file`). `uri` is a local file URI, e.g. from expo-image-picker. */
  async uploadAvatar(file: { uri: string; name: string; type: string }): Promise<User> {
    const form = new FormData();
    // React Native's FormData accepts { uri, name, type } file parts.
    form.append('file', file as unknown as Blob);
    const headers = this.headers(false);
    let res: Response;
    try {
      res = await fetchWithTimeout(`${this.baseUrl}${API_PREFIX}/auth/me/avatar`, { method: 'POST', headers, body: form }, 60000);
    } catch {
      throw new ApiError(0, 'network', tr('app.api.networkError'));
    }
    const data = (await res.json().catch(() => null)) as (User & Partial<ApiErrorBody>) | null;
    if (!res.ok) {
      if (res.status === 401) this.onUnauthorized?.(this.token);
      throw new ApiError(res.status, data?.error ?? 'http', data?.message ?? tr('app.api.uploadFailed', { status: res.status }));
    }
    return data as User;
  }
  /* ----- Playlist import (Spotify, Tidal, YouTube, Plex, Deezer / YouTube links, export files) ----- */
  playlistImportInfo() {
    return this.get<PlaylistImportInfo>('/playlist-import');
  }
  /** A device code (Google), a plex.tv PIN, or a redirect (Spotify, Tidal: finished in a browser on the website). */
  playlistImportSignIn(source: 'spotify' | 'tidal' | 'youtube' | 'plex') {
    return this.post<PlaylistImportSignInStart>(`/playlist-import/signin/${encodeURIComponent(source)}`);
  }
  playlistImportSignInState(sessionId: string) {
    return this.get<PlaylistImportSignInState>(`/playlist-import/signin/${encodeURIComponent(sessionId)}`);
  }
  playlistImportPlaylists(sessionId: string) {
    return this.get<SourcePlaylistInfo[]>(`/playlist-import/sessions/${encodeURIComponent(sessionId)}/playlists`);
  }
  playlistImportLink(url: string) {
    return this.post<PlaylistImportOpened>('/playlist-import/link', { url });
  }
  playlistImportRun(sessionId: string, playlistIds: string[]) {
    return this.post<PlaylistImportJob>('/playlist-import/run', { sessionId, playlistIds });
  }
  playlistImportDismiss() {
    return this.del<{ ok: boolean }>('/playlist-import/job');
  }
  /** An export file (multipart field `file`), from expo-document-picker. */
  async playlistImportFile(file: { uri: string; name: string; type: string }): Promise<PlaylistImportOpened> {
    const form = new FormData();
    form.append('file', file as unknown as Blob);
    let res: Response;
    try {
      res = await fetchWithTimeout(`${this.baseUrl}${API_PREFIX}/playlist-import/file`, { method: 'POST', headers: this.headers(false), body: form }, 120000);
    } catch {
      throw new ApiError(0, 'network', tr('app.api.networkError'));
    }
    const data = (await res.json().catch(() => null)) as (PlaylistImportOpened & Partial<ApiErrorBody>) | null;
    if (!res.ok) {
      if (res.status === 401) this.onUnauthorized?.(this.token);
      throw new ApiError(res.status, data?.error ?? 'http', data?.message ?? tr('app.api.uploadFailed', { status: res.status }));
    }
    return data as PlaylistImportOpened;
  }
  removeAvatar() {
    return this.del<User>('/auth/me/avatar');
  }
  devices() {
    return this.get<Device[]>('/auth/devices');
  }
  revokeDevice(id: string) {
    return this.del<{ ok: true }>(`/auth/devices/${encodeURIComponent(id)}`);
  }

  /* ---------------------------- Libraries --------------------------- */
  libraries() {
    return this.get<Library[]>('/libraries');
  }
  items(q: ItemQuery, signal?: AbortSignal) {
    return this.get<Paged<Item>>('/items', q as Query, signal);
  }
  item(id: string) {
    return this.get<Item>(`/items/${encodeURIComponent(id)}`);
  }
  /** Local trailers, featurettes, deleted scenes… attached to a movie. */
  extras(id: string) {
    return this.get<Item[]>(`/items/${encodeURIComponent(id)}/extras`);
  }
  /** A music library artist's music videos (from music video libraries). */
  musicVideos(id: string) {
    return this.get<MusicVideosResponse>(`/items/${encodeURIComponent(id)}/music-videos`);
  }
  /** The music video of a song (same artist and title), or null. */
  musicVideo(id: string) {
    return this.get<TrackMusicVideoResponse>(`/items/${encodeURIComponent(id)}/music-video`);
  }
  /** Cinema mode: trailers / pre-roll to play before a movie ([] when off). */
  intros(id: string) {
    return this.get<Item[]>(`/items/${encodeURIComponent(id)}/intros`);
  }
  children(id: string, q: { sort?: ItemSort; order?: 'asc' | 'desc'; limit?: number; offset?: number } = {}) {
    return this.get<Paged<Item>>(`/items/${encodeURIComponent(id)}/children`, q);
  }
  similar(id: string, limit = 12) {
    return this.get<Item[]>(`/items/${encodeURIComponent(id)}/similar`, { limit });
  }
  next(id: string) {
    return this.get<Item | null>(`/items/${encodeURIComponent(id)}/next`);
  }
  setPlayed(id: string, played: boolean) {
    return played ? this.post<UserItemData>(`/items/${encodeURIComponent(id)}/played`) : this.del<UserItemData>(`/items/${encodeURIComponent(id)}/played`);
  }
  setFavorite(id: string, favorite: boolean) {
    return favorite ? this.post<UserItemData>(`/items/${encodeURIComponent(id)}/favorite`) : this.del<UserItemData>(`/items/${encodeURIComponent(id)}/favorite`);
  }
  /** My List (watchlist). */
  setWatchlist(id: string, on: boolean) {
    return on ? this.post<UserItemData>(`/items/${encodeURIComponent(id)}/watchlist`) : this.del<UserItemData>(`/items/${encodeURIComponent(id)}/watchlist`);
  }
  /** "Not interested": hidden from recommendation, because-you-watched and trending rows. */
  setNotInterested(id: string, on: boolean) {
    return on ? this.post<UserItemData>(`/items/${encodeURIComponent(id)}/not-interested`) : this.del<UserItemData>(`/items/${encodeURIComponent(id)}/not-interested`);
  }
  /** In-app notifications (new episodes of followed shows, request and issue updates), newest first. */
  notifications(q: { limit?: number; unread?: boolean } = {}) {
    return this.get<NotificationsResponse>('/notifications', q as Query);
  }
  /** Mark these (or, with no ids, all) as read; returns the new unread count. */
  markNotificationsRead(ids?: string[]) {
    return this.post<{ unread: number }>('/notifications/read', ids ? { ids } : {});
  }
  /** TV side of phone pairing: a fresh QR code / 6-character code (expires after a few minutes). */
  pairStart() {
    return this.post<PairStartResponse>('/pair/start');
  }
  /** Phones paired with this device (role 'tv': phones that control it). */
  pairings() {
    return this.get<Pairing[]>('/pair/pairings');
  }
  unpair(id: string) {
    return this.del<{ ok: true }>(`/pair/pairings/${encodeURIComponent(id)}`);
  }
  /** A guest (other account) asked to control this TV: accept or decline. */
  respondPair(id: string, accept: boolean) {
    return this.post<{ status: string }>(`/pair/requests/${encodeURIComponent(id)}`, { accept });
  }
  /** Help Centre: sections and article titles the caller may read. */
  helpIndex(signal?: AbortSignal) {
    return this.get<HelpIndex>('/help', undefined, signal);
  }
  helpSearch(q: string, signal?: AbortSignal) {
    return this.get<HelpSearchResponse>('/help/search', { q }, signal);
  }
  helpArticle(slug: string, signal?: AbortSignal) {
    return this.get<HelpArticle>(`/help/${encodeURIComponent(slug)}`, undefined, signal);
  }
  /** Upcoming episodes (TMDB) and recently added ones, by day (default: the last 7 days to 30 days ahead). */
  calendar(q: { from?: string; to?: string } = {}, signal?: AbortSignal) {
    return this.get<CalendarResponse>('/calendar', q, signal);
  }
  /** The viewer's My List, newest first. */
  watchlist(q: { limit?: number; offset?: number } = {}) {
    return this.get<Paged<Item>>('/watchlist', q);
  }
  rate(id: string, rating: number | null) {
    return this.post<UserItemData>(`/items/${encodeURIComponent(id)}/rating`, { rating });
  }
  itemProgress(id: string, report: ProgressReport) {
    return this.post<UserItemData>(`/items/${encodeURIComponent(id)}/progress`, report);
  }
  genres(libraryId?: string) {
    return this.get<string[]>('/genres', { libraryId });
  }
  /** The music library's big genres (families with 20+ songs), biggest first. */
  genreFamilies(libraryId?: string) {
    return this.get<GenreFamily[]>('/music/genre-families', { libraryId });
  }
  /** Every music playlist of the person (their own and Made for you) with its song ids, in order: the Downloads screen rebuilds old saves from it. */
  playlistTrackIds() {
    return this.get<PlaylistTrackIds[]>('/music/playlists/track-ids');
  }
  /** `tv`: the lean TV Home (the slideshow, Continue watching / Next up, What's new, Live TV and recommendations). */
  home(view?: 'tv') {
    return this.get<HomeResponse>(view ? `/home?view=${view}` : '/home');
  }
  search(q: string, limit = 40, signal?: AbortSignal) {
    return this.get<SearchResponse>('/search', { q, limit }, signal);
  }
  collections() {
    return this.get<Item[]>('/collections');
  }
  /** Liked Songs + the listener's own generated playlists (spec order), the New releases card, mixes still locked. */
  madeForYou() {
    return this.get<MadeForYouResponse>('/music/made-for-you');
  }
  /** The listener's weekly New releases (Fridays), each with its album request, if any. */
  newReleases() {
    return this.get<NewReleasesResponse>('/music/new-releases');
  }
  /** A chart playlist's songs the listener can't play (own chart playlists only; 404 otherwise), each with its album request. */
  chartMissing(playlistId: string) {
    return this.get<ChartMissingResponse>(`/music/charts/${encodeURIComponent(playlistId)}/missing`);
  }
  /** mine (default: own, Liked Songs first) | shared (shared by others, with ownerName) | made (made for you). */
  /** `kind`: only playlists of that kind (plus empty ones without a kind yet). */
  playlists(scope: PlaylistScope = 'mine', kind?: PlaylistKind) {
    const q = { ...(scope === 'mine' ? {} : { scope }), ...(kind ? { kind } : {}) };
    return this.get<Item[]>('/playlists', Object.keys(q).length ? q : undefined);
  }
  /** Owner only: rename, description, share with everyone (plain playlists only). */
  updatePlaylist(id: string, body: UpdatePlaylistRequest) {
    return this.patch<Item>(`/playlists/${encodeURIComponent(id)}`, body);
  }
  /** Owner only: the new order of the songs (ones not named keep their order after them). */
  reorderPlaylist(id: string, itemIds: string[]) {
    return this.put<{ ok: true }>(`/playlists/${encodeURIComponent(id)}/order`, { itemIds });
  }
  /** Save a copy: a new private playlist of the songs the caller may see. */
  copyPlaylist(id: string, title?: string) {
    return this.post<Item>(`/playlists/${encodeURIComponent(id)}/copy`, title ? { title } : {});
  }
  createPlaylist(title: string, itemIds: string[] = [], kind?: PlaylistKind) {
    return this.post<Item>('/playlists', { title, itemIds, ...(kind ? { kind } : {}) });
  }
  addToPlaylist(id: string, itemIds: string[]) {
    return this.post<{ ok: true }>(`/playlists/${encodeURIComponent(id)}/items`, { itemIds });
  }
  removeFromPlaylist(id: string, itemId: string) {
    return this.del<{ ok: true }>(`/playlists/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`);
  }
  deletePlaylist(id: string) {
    return this.del<{ ok: true }>(`/playlists/${encodeURIComponent(id)}`);
  }

  /* ---------------------------- Smart lists -------------------------- */
  /** Live preview of a smart filter: `total` is the full match count, `items` the first `limit`. */
  smartPreview(filter: SmartFilter, limit = 20) {
    return this.post<Paged<Item>>('/smart/preview', { filter, limit });
  }
  createSmartList(body: CreateSmartListRequest) {
    return this.post<Item>('/smart', body);
  }
  updateSmartList(id: string, body: { title?: string; overview?: string; filter?: SmartFilter }) {
    return this.request<Item>('PUT', `/smart/${encodeURIComponent(id)}`, { body });
  }

  /* ------------------------- Requests (Discover) ---------------------- */
  /** Trending when `q` is empty. */
  discover(q: { q?: string; type?: RequestMediaType | 'all'; page?: number }, signal?: AbortSignal) {
    return this.request<DiscoverResponse>('GET', '/discover', { query: q, signal, timeoutMs: 30000 });
  }
  /** What this user may request (permissions, 4K, remaining quota). */
  requestOptions() {
    return this.get<MediaRequestOptions>('/requests/options');
  }
  /** Seasons of a show with library/request status (request sheet). */
  requestTvInfo(tmdbId: string) {
    return this.get<RequestTvInfo>(`/requests/tv/${encodeURIComponent(tmdbId)}`);
  }
  /** Non-admins always get their own; admins get everyone's unless `mine`. */
  mediaRequests(q: { status?: RequestStatus; mine?: boolean } = {}) {
    return this.get<MediaRequest[]>('/requests', { status: q.status, mine: q.mine ? true : undefined });
  }
  createMediaRequest(body: CreateMediaRequest) {
    return this.post<MediaRequest>('/requests', body);
  }
  approveMediaRequest(id: string) {
    return this.post<MediaRequest>(`/requests/${encodeURIComponent(id)}/approve`);
  }
  declineMediaRequest(id: string, note?: string) {
    return this.post<MediaRequest>(`/requests/${encodeURIComponent(id)}/decline`, { note: note || undefined });
  }
  deleteMediaRequest(id: string) {
    return this.del<{ ok: true }>(`/requests/${encodeURIComponent(id)}`);
  }

  /* --------------------- Trickplay / subtitles ---------------------- */
  /** Scrub-preview sprite sheets. 404 (ApiError.status) until generated. */
  /** Content rating + parental guide severities (when the server has a guide source). */
  parentalGuide(itemId: string, signal?: AbortSignal) {
    return this.get<ParentalGuide>(`/items/${encodeURIComponent(itemId)}/parental-guide`, undefined, signal);
  }
  trickplay(itemId: string, mediaId?: string, signal?: AbortSignal) {
    return this.get<TrickplayInfo>(`/items/${encodeURIComponent(itemId)}/trickplay`, { mediaId }, signal);
  }
  /** `mediaId`: the file of the title it is for (without it the main one), here and for the download. */
  searchSubtitles(itemId: string, languages: string[], mediaId?: string) {
    return this.request<RemoteSubtitle[]>('GET', `/items/${encodeURIComponent(itemId)}/subtitles/search`, { query: { languages: languages.join(','), mediaId }, timeoutMs: 30000 });
  }
  downloadSubtitle(itemId: string, body: { fileId: string; language: string; hearingImpaired?: boolean; forced?: boolean; mediaId?: string }) {
    return this.post<SubtitleDownloadAnswer>(`/items/${encodeURIComponent(itemId)}/subtitles/download`, body, { timeoutMs: 45000 });
  }
  /** AutoSync: retime a subtitle track against another (embedded) track of the same file. */
  autoSyncSubtitles(itemId: string, body: AutoSyncRequest) {
    return this.post<AutoSyncResponse>(`/items/${encodeURIComponent(itemId)}/subtitles/autosync`, body, { timeoutMs: 120000 });
  }

  /* ---------------------- Podcasts / lyrics ------------------------ */
  podcasts() {
    return this.get<PodcastSubscription[]>('/podcasts');
  }
  searchPodcasts(q: string, signal?: AbortSignal) {
    return this.request<PodcastSearchResult[]>('GET', '/podcasts/search', { query: { q }, signal, timeoutMs: 30000 });
  }
  /** Subscribe to every feed in an OPML export from another podcast app. */
  importOpml(opml: string) {
    return this.post<{ added: number; skipped: number; failed: string[] }>('/podcasts/import', { opml }, { timeoutMs: 180000 });
  }
  subscribePodcast(feedUrl: string, autoDownload = false) {
    return this.post<PodcastSubscription>('/podcasts', { feedUrl, autoDownload }, { timeoutMs: 60000 });
  }
  updatePodcast(id: string, body: { autoDownload: boolean }) {
    return this.patch<PodcastSubscription>(`/podcasts/${encodeURIComponent(id)}`, body);
  }
  refreshPodcast(id: string) {
    return this.post<unknown>(`/podcasts/${encodeURIComponent(id)}/refresh`, {}, { timeoutMs: 60000 });
  }
  unsubscribePodcast(id: string) {
    return this.del<{ ok: true }>(`/podcasts/${encodeURIComponent(id)}`);
  }
  /* ----------------------- Audiobook bookmarks ---------------------- */
  bookmarks(itemId: string, signal?: AbortSignal) {
    return this.get<Bookmark[]>(`/items/${encodeURIComponent(itemId)}/bookmarks`, undefined, signal);
  }
  addBookmark(itemId: string, body: { positionMs: number; note?: string }) {
    return this.post<Bookmark>(`/items/${encodeURIComponent(itemId)}/bookmarks`, body);
  }
  removeBookmark(itemId: string, bookmarkId: string) {
    return this.del<{ ok: true }>(`/items/${encodeURIComponent(itemId)}/bookmarks/${encodeURIComponent(bookmarkId)}`);
  }

  /* -------------------------- Remote control ------------------------- */
  /** The user's other online devices (this one excluded) and what they're playing. */
  remoteTargets() {
    return this.get<RemoteTarget[]>('/remote/targets');
  }

  /** 404 (ApiError.status) when the track has no lyrics. */
  lyrics(itemId: string, signal?: AbortSignal) {
    return this.get<Lyrics>(`/items/${encodeURIComponent(itemId)}/lyrics`, undefined, signal);
  }
  /** Save this user's lyrics offset for a track (ms, + = lyrics earlier). */
  setLyricsOffset(itemId: string, offsetMs: number) {
    return this.request<{ offsetMs: number }>('PUT', `/items/${encodeURIComponent(itemId)}/lyrics/offset`, { body: { offsetMs } });
  }
  /** Karaoke stems prepared for a track, with the server's separation job while one is queued / running. */
  trackStems(itemId: string) {
    return this.get<TrackStems>(`/items/${encodeURIComponent(itemId)}/stems`);
  }
  /** AI stems availability; `engine: 'server'` means the server separates (admins can prepare from any app). */
  stemsStatus() {
    return this.get<StemsStatus>('/stems/status');
  }
  /** Admin: separate a track on the server (queued); poll trackStems() for progress. */
  prepareStemsOnServer(itemId: string) {
    return this.post<TrackStems>(`/items/${encodeURIComponent(itemId)}/stems/prepare`, {});
  }
  /** Admin: cancel that. */
  cancelStemsOnServer(itemId: string) {
    return this.del<{ cancelled: boolean }>(`/items/${encodeURIComponent(itemId)}/stems/prepare`);
  }
  /** Server-side karaoke mix (vocals 0–100 %), a seekable MP3 any device can play. */
  karaokeMixPath(itemId: string, vocals: number) {
    return `/api/v1/items/${encodeURIComponent(itemId)}/karaoke.mp3?vocals=${Math.round(vocals)}`;
  }

  /* --------------------------- damaged tracks -------------------------- */
  /** Report a track that stutters, skips or won't play (admins get the list: app/admin/damaged.tsx). */
  reportDamaged(itemId: string, reason?: import('./types').DamagedReason, note?: string) {
    return this.post<{ ok: true }>(`/items/${encodeURIComponent(itemId)}/damaged`, { reason, note });
  }
  /** Cancel a report pressed in error (the reporter's own). */
  cancelDamaged(itemId: string) {
    return this.del<{ ok: true; removed: boolean }>(`/items/${encodeURIComponent(itemId)}/damaged`);
  }
  damagedState(itemId: string) {
    return this.get<{ reported: boolean; reason: import('./types').DamagedReason | null }>(`/items/${encodeURIComponent(itemId)}/damaged`);
  }

  /* ------------------------------ DJ mode ----------------------------- */
  /**
   * Build a beat/key-aware mix (one-off), or the next `count` tracks after `history` (continuous).
   * With `prompt` (AI DJ) the reply carries `summary`, `understoodBy`, the resolved `request` (send that back for
   * top-ups instead of the prompt) and `continuous`. 403 when a prompt is sent and the AI DJ is off on the server.
   */
  djMix(body: DjMixRequest, signal?: AbortSignal) {
    return this.post<DjMix>('/dj/mix', body, { timeoutMs: 60000, signal });
  }
  /** "Not for me" on a track (an early skip during Radio): the server's skip penalty learns from it. */
  djFeedback(body: DjFeedback) {
    return this.post<{ ok: true }>('/dj/feedback', body);
  }
  /** BPM / key / energy / cue points of one track (analysed on demand). */
  trackAnalysis(itemId: string, signal?: AbortSignal) {
    return this.request<TrackAnalysis>('GET', `/items/${encodeURIComponent(itemId)}/analysis`, { signal, timeoutMs: 30000 });
  }

  /* ------------------------------- SSO ------------------------------ */
  /** Browser URL that starts an OpenID Connect sign-in. An app-scheme redirect needs `codeChallenge` and ends at `${redirect}#code=…` (see oidcExchange). */
  oidcStartUrl(redirect: string, codeChallenge?: string) {
    return `${this.baseUrl}${API_PREFIX}/auth/oidc/start${buildQuery({ redirect, codeChallenge, deviceId: this.device.deviceId, deviceName: this.device.deviceName, platform: this.device.platform })}`;
  }

  /** App sign-ins come back with `#code=`: redeem it with the PKCE verifier behind `codeChallenge`. */
  oidcExchange(code: string, codeVerifier: string) {
    return this.request<AuthResponse>('POST', '/auth/oidc/exchange', { body: { code, codeVerifier }, allow401: true });
  }

  /* ------------------------- Stats / Trakt -------------------------- */
  myStats(year?: number | null) {
    return this.get<UserStats>('/stats/me', { year: year ?? undefined });
  }
  trakt() {
    return this.get<TraktStatus>('/trakt');
  }
  traktConnect() {
    return this.post<TraktDeviceCode>('/trakt/connect');
  }
  traktSetScrobble(scrobble: boolean) {
    return this.patch<TraktStatus>('/trakt', { scrobble });
  }
  traktDisconnect() {
    return this.del<TraktStatus>('/trakt');
  }
  traktSetPush(push: boolean) {
    return this.patch<TraktStatus>('/trakt', { push });
  }
  traktSetPull(pull: boolean) {
    return this.patch<TraktStatus>('/trakt', { pull });
  }
  /** Pull history, resume points, watchlist and ratings from Trakt now. */
  traktSync() {
    return this.post<TrackingSyncResult>('/trakt/sync');
  }
  /** Streams from source plugins for a movie / episode (the server checks the user may use them). */
  sourceStreams(itemId: string) {
    return this.get<SourceStreamsResponse>('/sources/streams', { itemId });
  }
  /** Starts the stream's play session too (`session: true`; older servers start it anyway or not at all). */
  resolveSource(token: string) {
    return this.post<SourcePlay>('/sources/resolve', { token, session: true });
  }
  /** Plugins' search results (songs, films, episodes, live channels); the server checks the user may use them. */
  /** `discover`: searched inside Discover (plugins that keep out of ordinary searches answer too). */
  sourceSearch(q: string, signal?: AbortSignal, kinds?: SourceSearchKind[], scope?: 'discover') {
    return this.get<SourceSearchResponse>('/sources/search', { q, ...(kinds?.length ? { kinds: kinds.join(',') } : {}), ...(scope ? { scope } : {}) }, signal);
  }
  /** Plugins' browse rows for one kind (Discover → Music before a search). */
  sourceBrowse(kind: SourceSearchKind, signal?: AbortSignal) {
    return this.get<SourceBrowseRow[]>('/sources/browse', { kind }, signal);
  }
  /** A plugin search result as a normal play session (same PlaybackInfo as playback(); `ref` finds it again after its token expired). */
  sourceStart(body: SourceStartRequest) {
    return this.post<SourceStartResponse>('/sources/start', body);
  }
  /** Trakt community comments (spoilers flagged). */
  comments(itemId: string, signal?: AbortSignal) {
    return this.get<TraktComment[]>(`/items/${encodeURIComponent(itemId)}/comments`, undefined, signal);
  }
  episodeRatings(showId: string, signal?: AbortSignal) {
    return this.get<EpisodeRatings>(`/items/${encodeURIComponent(showId)}/episode-ratings`, undefined, signal);
  }
  /** Also completes a pending connection after the user approved in the browser. */
  lastfm() {
    return this.get<LastfmStatus>('/lastfm');
  }
  lastfmConnect() {
    return this.post<LastfmAuthStart>('/lastfm/connect');
  }
  lastfmSetScrobble(scrobble: boolean) {
    return this.patch<LastfmStatus>('/lastfm', { scrobble });
  }
  lastfmDisconnect() {
    return this.del<LastfmStatus>('/lastfm');
  }

  /* ---------------------------- Playback ---------------------------- */
  playback(itemId: string, body: PlaybackRequest) {
    return this.post<PlaybackInfo>(`/playback/${encodeURIComponent(itemId)}`, body, { timeoutMs: 45000 });
  }
  /** Instant play: decide now and warm up the stream (no session is created). */
  preparePlayback(itemId: string, body: PlaybackPrepareRequest) {
    return this.post<PlaybackPrepareResult>(`/playback/${encodeURIComponent(itemId)}/prepare`, body, { timeoutMs: 15000 });
  }
  /** With `sourceToken`, current servers answer the session to report to from now on (`sessionId`, null: none right now). */
  sessionProgress(sessionId: string, report: ProgressReport) {
    return this.post<{ ok: boolean; sessionId?: string | null }>(`/playback/sessions/${encodeURIComponent(sessionId)}/progress`, report);
  }
  stopSession(sessionId: string) {
    return this.del<{ ok: true }>(`/playback/sessions/${encodeURIComponent(sessionId)}`);
  }
  /* ------------------------- Smart downloads ------------------------ */
  downloadRules(scope: 'device' | 'all' = 'device') {
    return this.get<DownloadRule[]>('/downloads/rules', { scope });
  }
  putDownloadRule(showId: string, rule: DownloadRuleInput) {
    return this.put<DownloadRule>(`/downloads/rules/${encodeURIComponent(showId)}`, rule);
  }
  deleteDownloadRule(id: string) {
    return this.del<{ ok: true }>(`/downloads/rules/${encodeURIComponent(id)}`);
  }
  /** What this device should have for its rules, and the server state of the downloads it has. */
  downloadPlan(have: string[]) {
    return this.post<DownloadPlan>('/downloads/plan', { have } satisfies DownloadPlanRequest);
  }
  /** Replay offline progress / watched changes (newest change wins). */
  offlineSync(entries: OfflineSyncEntry[]) {
    return this.post<OfflineSyncResult>('/downloads/sync', { entries });
  }
  /**
   * Download URL. Non-original qualities are converted on the fly (fragmented MP4 / .m4a, no Content-Length).
   * No `?token=`: the transfer sends the Authorization header (headers()), and a token in the URL would end up in
   * server / proxy logs and in the iOS background URL session.
   */
  downloadUrl(itemId: string, quality: DownloadQuality = 'original') {
    const q = quality === 'original' ? '' : `?quality=${encodeURIComponent(quality)}`;
    return this.absolute(`${API_PREFIX}/stream/download/${encodeURIComponent(itemId)}${q}`);
  }

  /* ----------------------------- Live TV ---------------------------- */
  categories(sourceId?: string) {
    return this.get<ChannelCategory[]>('/livetv/categories', { sourceId });
  }
  channels(q: ChannelQuery = {}, signal?: AbortSignal) {
    return this.get<Paged<Channel>>('/livetv/channels', q as Query, signal);
  }
  channel(id: string) {
    return this.get<Channel>(`/livetv/channels/${encodeURIComponent(id)}`);
  }
  setChannelFavorite(id: string, favorite: boolean) {
    const p = `/livetv/channels/${encodeURIComponent(id)}/favorite`;
    return favorite ? this.post<{ favorite: boolean }>(p) : this.del<{ favorite: boolean }>(p);
  }
  channelPrograms(id: string, start?: string, end?: string) {
    return this.get<Program[]>(`/livetv/channels/${encodeURIComponent(id)}/programs`, { start, end });
  }
  guide(q: { start?: string; end?: string; categoryId?: string; favorite?: boolean; offset?: number; limit?: number; kind?: 'tv' | 'radio' }, signal?: AbortSignal) {
    return this.get<GuideResponse>('/livetv/guide', q, signal);
  }
  playChannel(id: string, body: LivePlayRequest = {}) {
    return this.post<PlaybackInfo>(`/livetv/channels/${encodeURIComponent(id)}/play`, body, { timeoutMs: 45000 });
  }
  /** This profile's own channel order (ids first to last; empty = the server's order). */
  channelOrder() {
    return this.get<{ channelIds: string[] }>('/livetv/channel-order');
  }
  setChannelOrder(channelIds: string[]) {
    return this.put<{ channelIds: string[] }>('/livetv/channel-order', { channelIds });
  }

  /* ------------------------------- DVR ------------------------------ */
  recordings(status?: RecordingStatus) {
    return this.get<Recording[]>('/dvr/recordings', { status });
  }
  createRecording(body: CreateRecordingRequest) {
    return this.post<Recording>('/dvr/recordings', body);
  }
  /** `priority: 100` = "Make top priority" (always wins a tuner conflict). */
  updateRecording(id: string, body: { priority?: number }) {
    return this.patch<Recording>(`/dvr/recordings/${encodeURIComponent(id)}`, body);
  }
  deleteRecording(id: string) {
    return this.del<{ ok: true }>(`/dvr/recordings/${encodeURIComponent(id)}`);
  }
  dvrDefaults() {
    return this.get<DvrDefaults>('/dvr/defaults');
  }
  rules() {
    return this.get<RecordingRule[]>('/dvr/rules');
  }
  createRule(body: CreateRecordingRuleRequest) {
    return this.post<RecordingRule>('/dvr/rules', body);
  }
  deleteRule(id: string) {
    return this.del<{ ok: true }>(`/dvr/rules/${encodeURIComponent(id)}`);
  }
}
