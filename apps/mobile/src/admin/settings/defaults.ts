/**
 * Pure helpers for the Server settings screens: defaults for sub-objects older servers may not have stored yet (the
 * same defaults the web admin fills in), *arr instance helpers and the metadata provider order rule.
 */
import type { ArrInstance, ArrKind, ArrWebhookInfo, MetadataProviderId, ServerSettings, Webhook, WebhookEvent } from '@/api/types';

export const TRICKPLAY_DEFAULTS: ServerSettings['trickplay'] = { enabled: false, intervalSeconds: 10, width: 320 };
export const TRAKT_DEFAULTS: ServerSettings['trakt'] = { clientId: null, clientSecret: null };
export const LASTFM_DEFAULTS: ServerSettings['lastfm'] = { apiKey: null, sharedSecret: null };
export const DLNA_DEFAULTS: ServerSettings['dlna'] = { enabled: false, friendlyName: null, userId: null };
export const SEGMENT_DEFAULTS: NonNullable<ServerSettings['skipSegments']> = { introDb: false, aniSkip: false, introDbApiKey: null, parentalGuideUrl: null };
export const OIDC_DEFAULTS: ServerSettings['oidc'] = {
  enabled: false,
  issuer: null,
  clientId: null,
  clientSecret: null,
  buttonLabel: 'Sign in with SSO',
  autoCreateUsers: true,
  groupsClaim: 'groups',
  adminGroup: null,
  allowedGroup: null,
};
export const REQUESTS_DEFAULTS: ServerSettings['requests'] = { enabled: true, autoApproveUserIds: [], weeklyLimit: 10, radarr: null, sonarr: null };
export const SIGN_IN_SCREEN_DEFAULTS: NonNullable<ServerSettings['signInScreen']> = { showUsers: true, homeNetworkOnly: true };
export const MDBLIST_DEFAULTS: NonNullable<ServerSettings['mdblist']> = { apiKey: null, ratings: false };
export const RATING_POSTER_DEFAULTS: NonNullable<ServerSettings['ratingPosters']> = { urlTemplate: null, home: false, search: false, detail: false };

/**
 * The settings with every sub-object a settings screen edits filled in, so a nested field edit never stores a
 * half-filled object. Fields already stored win over the defaults; top-level keys that are already complete keep
 * their identity (so an untouched key is not reported as changed).
 */
export function withSettingsDefaults(s: ServerSettings): ServerSettings {
  const fill = <K extends keyof ServerSettings>(key: K, defaults: NonNullable<ServerSettings[K]>): ServerSettings[K] => {
    const cur = s[key] as object | undefined | null;
    if (cur && Object.keys(defaults as object).every((k) => k in cur)) return s[key];
    return { ...(defaults as object), ...(cur ?? {}) } as ServerSettings[K];
  };
  return {
    ...s,
    trickplay: fill('trickplay', TRICKPLAY_DEFAULTS),
    trakt: fill('trakt', TRAKT_DEFAULTS),
    lastfm: fill('lastfm', LASTFM_DEFAULTS),
    dlna: fill('dlna', DLNA_DEFAULTS),
    oidc: fill('oidc', OIDC_DEFAULTS),
    requests: fill('requests', REQUESTS_DEFAULTS),
    skipSegments: fill('skipSegments', SEGMENT_DEFAULTS),
    signInScreen: fill('signInScreen', SIGN_IN_SCREEN_DEFAULTS),
    mdblist: fill('mdblist', MDBLIST_DEFAULTS),
    ratingPosters: fill('ratingPosters', RATING_POSTER_DEFAULTS),
    webhooks: s.webhooks ?? [],
    arr: s.arr ?? [],
    notificationAgents: s.notificationAgents ?? [],
  };
}

/** Add or remove one event of a list (webhook events, notification agent events), keeping the order stable. */
export function toggleEvent<E extends string>(events: readonly E[], ev: E, on: boolean): E[] {
  if (on) return events.includes(ev) ? [...events] : [...events, ev];
  return events.filter((x) => x !== ev);
}

export const WEBHOOK_EVENTS: WebhookEvent[] = [
  'playback.start',
  'playback.pause',
  'playback.resume',
  'playback.stop',
  'playback.scrobble',
  'library.new',
  'user.login',
  'recording.completed',
  'recording.failed',
  'request.created',
  'request.approved',
  'request.declined',
  'request.available',
  'request.failed',
  'issue.created',
  'issue.resolved',
];

/** A new webhook as the web admin makes it (start and stop events, on). */
export function newWebhook(id: string): Webhook {
  return { id, url: '', events: ['playback.start', 'playback.stop'], enabled: true };
}

export const ARR_NAME: Record<ArrKind, string> = { radarr: 'Radarr', sonarr: 'Sonarr', lidarr: 'Lidarr', readarr: 'Readarr', bazarr: 'Bazarr' };
export const ARR_PORT: Record<ArrKind, number> = { radarr: 7878, sonarr: 8989, lidarr: 8686, readarr: 8787, bazarr: 6767 };
export const ARR_KINDS: ArrKind[] = ['radarr', 'sonarr', 'lidarr', 'readarr', 'bazarr'];

export function blankArr(kind: ArrKind, id: string): ArrInstance {
  return {
    id,
    kind,
    name: ARR_NAME[kind],
    url: '',
    apiKey: '',
    enabled: true,
    is4k: false,
    qualityProfileId: null,
    rootFolderPath: null,
    metadataProfileId: null,
    languageProfileId: null,
    tags: [],
    seasonFolders: true,
    searchOnAdd: true,
    pathMappings: [],
  };
}

/** An instance can be kept once it has a name, an http(s) URL and an API key. */
export function arrValid(i: Pick<ArrInstance, 'name' | 'url' | 'apiKey'>): boolean {
  return /^https?:\/\/\S+$/i.test(i.url.trim()) && !!i.apiKey.trim() && !!i.name.trim();
}

/** What is stored for an edited instance: trimmed name and URL (no trailing slash), only complete path mappings. */
export function cleanArr(i: ArrInstance): ArrInstance {
  return {
    ...i,
    name: i.name.trim(),
    url: i.url.trim().replace(/\/+$/, ''),
    pathMappings: (i.pathMappings ?? []).filter((m) => m.remotePath.trim() && m.localPath.trim()),
  };
}

/** Insert or replace an instance in the list (by id). */
export function upsertById<T extends { id: string }>(list: readonly T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];
}

/** The *arr webhook URL to paste into the apps: the server's own full URL, else the public URL (or server address) + path. */
export function arrHookUrl(info: ArrWebhookInfo, publicUrl: string | null | undefined, serverUrl: string): string {
  return info.url ?? (publicUrl || serverUrl).replace(/\/+$/, '') + info.path;
}

/** OIDC redirect URI to register with the identity provider. */
export function oidcCallbackUrl(publicUrl: string | null | undefined, serverUrl: string): string {
  return `${(publicUrl || serverUrl).replace(/\/+$/, '')}/api/v1/auth/oidc/callback`;
}

/**
 * Move a metadata provider one place up or down in the priority order. TMDB always stays first (it runs first for
 * movies and shows), so nothing moves above it and it does not move. Returns the same array when nothing changes.
 */
export function moveProvider(order: readonly MetadataProviderId[], id: MetadataProviderId, dir: -1 | 1): MetadataProviderId[] {
  const i = order.indexOf(id);
  const j = i + dir;
  if (i < 0 || id === 'tmdb' || j < 1 || j >= order.length) return order as MetadataProviderId[];
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Write-only secret fields: a stored value comes back as this mask. */
export const SECRET_MASK = '••••';
