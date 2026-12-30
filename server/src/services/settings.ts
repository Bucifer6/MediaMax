import { isDeepStrictEqual } from 'node:util';
import type { DjAnalysisSettings, ArrInstance, ArrKind, ArrService, ServerSettings, RatingPosterSettings, SignInScreenSettings, SkipSegmentSettings, SubtitleOcrSettings, SubtitleSettings, ToneMapAlgorithm, ToneMapFormat, TranscodeBalancing, TranscodeTarget, TranscodeTargetConditions } from '@mediamax/shared';
import { db } from '../db.js';
import { config } from '../config.js';
import { newId } from '../util/ids.js';
import { badRequest } from '../util/errors.js';
import { productName } from '../util/product.js';
import { maskAgents, mergeAgents } from './notify/kinds.js';
import { aiFromStored, mergeAi, publicProviders, resolveProviderKeys, DEFAULT_AI } from './ai/settings.js';
import { trimTrailingSlashes } from '../util/misc.js';
import { keptSecret } from '../util/secrets.js';

const kvVersions = new Map<string, number>();

/** Monotonic counter bumped whenever `setKv(key, ...)` writes `key`, for safe in-memory caching of parsed KV rows. */
export const kvVersion = (key: string): number => kvVersions.get(key) ?? 0;

export function getKv<T>(key: string, fallback: T): T {
  const row = db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return fallback;
  }
}

export function setKv(key: string, value: unknown) {
  db.upsert('settings', { key, value: JSON.stringify(value) }, 'key');
  kvVersions.set(key, (kvVersions.get(key) ?? 0) + 1);
}

/** DJ analysis options, normalised: the beat model off unless turned on, threads 1–64 or automatic (null). */
function djAnalysisOf(v: Partial<DjAnalysisSettings> | undefined | null): DjAnalysisSettings {
  const t = Number(v?.beatModelThreads);
  return { beatModel: v?.beatModel === true, beatModelThreads: v?.beatModelThreads != null && Number.isFinite(t) && t >= 1 ? Math.min(64, Math.round(t)) : null };
}

export const DEFAULT_SETTINGS: ServerSettings = {
  serverName: 'Vibe',
  publicUrl: null,
  tmdbApiKey: process.env.TMDB_API_KEY ?? null,
  metadataLanguage: 'en-US',
  scanIntervalMinutes: 360,
  epgRefreshHours: 12,
  liveTvSourceMode: 'failover',
  transcoding: {
    enabled: true,
    hwAccel: (process.env.MEDIAMAX_HWACCEL as ServerSettings['transcoding']['hwAccel']) ?? 'none',
    vaapiDevice: '/dev/dri/renderD128',
    maxConcurrent: 4,
    defaultBitrate: 8000,
    preset: 'veryfast',
    threads: 0,
    segmentSeconds: 4,
    toneMapHdr: true,
    gpuIndex: 0,
    qsvApi: 'd3d11',
    preferredCodecs: ['hevc', 'h264'],
    allowHevcEncoding: true,
    allowAv1Encoding: false,
    hardwareToneMapping: true,
    toneMapAlgorithm: 'auto',
    toneMapAlgorithms: {},
    toneMapImages: true,
    mode: 'basic',
    targets: [],
    targetsRev: 0,
    balancing: 'priority',
    softwareFallback: true,
  },
  dvr: { recordingsPath: config.recordingsDir, paddingBeforeMin: 1, paddingAfterMin: 5, commercialDetection: false, comskipPath: null, comskipIni: null },
  webhooks: [],
  cinema: { enabled: false, trailers: 2, unwatchedOnly: true, prerollLibraryId: null },
  aiDj: {
    enabled: true, chattiness: 'normal', hostName: 'Max',
    llm: { provider: 'none', url: null, model: null, apiKey: null, maxRequestsPerDay: 300 },
    tts: { provider: 'device', piperPath: null, voiceModel: null, speaker: null, url: null, model: null, voice: null, apiKey: null },
  },
  allowPasswordlessProfiles: true,
  blockUnratedForRestricted: false,
  allowSelfImport: true,
  trickplay: { enabled: false, intervalSeconds: 10, width: 320 },
  openSubtitles: { apiKey: process.env.OPENSUBTITLES_API_KEY ?? null, username: null, password: null, autoLanguages: [] },
  subtitles: {
    providers: [{ id: 'opensubtitles', enabled: true }, { id: 'subsro', enabled: true }],
    subsRo: { apiKey: process.env.SUBSRO_API_KEY ?? null, baseUrl: 'https://api.subs.ro/v1.0' },
    languages: [],
    sync: false,
    minScore: 0,
    saveMode: 'data',
    ocr: { scheduled: false, preferOverBurnIn: true },
  },
  trakt: { clientId: process.env.TRAKT_CLIENT_ID ?? null, clientSecret: process.env.TRAKT_CLIENT_SECRET ?? null },
  dlna: { enabled: false, friendlyName: null, userId: null },
  lastfm: { apiKey: process.env.LASTFM_API_KEY ?? null, sharedSecret: process.env.LASTFM_SECRET ?? null },
  plugins: { repositories: [] },
  remoteAccess: { upnp: false, externalPort: null },
  backups: { intervalDays: 7, keep: 5 },
  updates: { autoCheck: true, autoInstall: true, includePrereleases: false },
  requests: { enabled: true, autoApproveUserIds: [], weeklyLimit: 10, radarr: null, sonarr: null },
  arr: [],
  notificationAgents: [],
  oidc: { enabled: false, issuer: null, clientId: null, clientSecret: null, buttonLabel: 'Sign in with SSO', autoCreateUsers: true, groupsClaim: 'groups', adminGroup: null, allowedGroup: null },
  sessionTimeoutDays: 90,
  defaultDateAdded: 'created',
  signInScreen: { showUsers: true, homeNetworkOnly: true },
  karaoke: { stemsEnabled: false, stemsModelUrl: null, stemsModelSha256: null, writeLrcSidecars: false },
  djAnalysis: { beatModel: false, beatModelThreads: null },
  skipSegments: { introDb: false, aniSkip: false, introDbApiKey: null, parentalGuideUrl: null },
  simkl: { clientId: null },
  mdblist: { apiKey: null, ratings: false },
  ratingPosters: { urlTemplate: null, home: false, search: false, detail: false },
  playlistImport: { enabled: true, spotify: { clientId: null, clientSecret: null }, tidal: { clientId: null, clientSecret: null }, google: { clientId: null, clientSecret: null, apiKey: null } },
  ai: DEFAULT_AI,
};

let cache: ServerSettings | null = null;

const ARR_KINDS: ArrKind[] = ['radarr', 'sonarr', 'lidarr', 'readarr', 'bazarr'];
const ARR_NAMES: Record<ArrKind, string> = { radarr: 'Radarr', sonarr: 'Sonarr', lidarr: 'Lidarr', readarr: 'Readarr', bazarr: 'Bazarr' };

/** The old single Radarr/Sonarr config as instances (used for the one-time migration and as a fallback). */
export function legacyArrInstances(req: Partial<ServerSettings['requests']> | undefined, ids: { radarr?: string; sonarr?: string } = {}): ArrInstance[] {
  const out: ArrInstance[] = [];
  for (const kind of ['radarr', 'sonarr'] as const) {
    const svc = req?.[kind] as ArrService | null | undefined;
    if (!svc?.url) continue;
    out.push({
      id: ids[kind] ?? `legacy-${kind}`, kind, name: ARR_NAMES[kind], url: svc.url, apiKey: svc.apiKey ?? '', enabled: true, is4k: false,
      qualityProfileId: svc.qualityProfileId ?? null, rootFolderPath: svc.rootFolder ?? null, searchOnAdd: svc.searchOnAdd ?? true,
      seasonFolders: true, tags: [], pathMappings: [],
    });
  }
  return out;
}

/** Validate and normalise *arr instances coming from the admin UI; "••••" keeps the stored API key (for the same address). */
function normaliseArr(list: unknown, current: ArrInstance[]): ArrInstance[] {
  if (!Array.isArray(list)) return current;
  const seen = new Set<string>();
  return list.slice(0, 50).flatMap((raw): ArrInstance[] => {
    const x = (raw ?? {}) as Partial<ArrInstance>;
    if (!ARR_KINDS.includes(x.kind as ArrKind)) return [];
    let id = typeof x.id === 'string' && /^[\w-]{1,64}$/.test(x.id) ? x.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const prev = current.find((c) => c.id === id);
    const num = (v: unknown) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));
    const str = (v: unknown, max = 1000) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const kind = x.kind as ArrKind;
    const url = trimTrailingSlashes(str(x.url) ?? '');
    return [{
      id, kind, name: str(x.name, 80) ?? ARR_NAMES[kind],
      url,
      apiKey: x.apiKey === SECRET_MASK ? keptSecret(prev?.apiKey ?? '', url, prev?.url, `${ARR_NAMES[kind]} API key`) : str(x.apiKey, 200) ?? '',
      enabled: x.enabled !== false,
      is4k: !!x.is4k,
      qualityProfileId: num(x.qualityProfileId),
      rootFolderPath: str(x.rootFolderPath),
      languageProfileId: num(x.languageProfileId),
      metadataProfileId: num(x.metadataProfileId),
      tags: Array.isArray(x.tags) ? x.tags.map(Number).filter((n) => Number.isInteger(n)).slice(0, 50) : [],
      seasonFolders: x.seasonFolders !== false,
      monitor: str(x.monitor, 40) ?? undefined,
      searchOnAdd: x.searchOnAdd !== false,
      pathMappings: Array.isArray(x.pathMappings)
        ? x.pathMappings.map((m) => ({ remotePath: str(m?.remotePath) ?? '', localPath: str(m?.localPath) ?? '' })).filter((m) => m.remotePath && m.localPath).slice(0, 20)
        : [],
    }];
  });
}

/** Sign-in screen settings with every field a boolean (defaults for anything missing). */
export function signInScreenOf(v: Partial<SignInScreenSettings> | undefined): SignInScreenSettings {
  const d = DEFAULT_SETTINGS.signInScreen!;
  return { showUsers: typeof v?.showUsers === 'boolean' ? v.showUsers : d.showUsers, homeNetworkOnly: typeof v?.homeNetworkOnly === 'boolean' ? v.homeNetworkOnly : d.homeNetworkOnly };
}

export function getSettings(): ServerSettings {
  if (cache) return cache;
  const stored = getKv<Partial<ServerSettings>>('server', {});
  // One-time migration: the single Radarr/Sonarr under `requests` becomes the first entries of `arr`.
  // The old fields stay in place (and are still read as a fallback if `arr` is missing).
  if (stored.arr === undefined && (stored.requests?.radarr?.url || stored.requests?.sonarr?.url)) {
    stored.arr = legacyArrInstances(stored.requests, { radarr: newId(), sonarr: newId() });
    setKv('server', stored);
  }
  cache = {
    ...DEFAULT_SETTINGS,
    ...stored,
    transcoding: { ...DEFAULT_SETTINGS.transcoding, ...(stored.transcoding ?? {}) },
    dvr: { ...DEFAULT_SETTINGS.dvr, ...(stored.dvr ?? {}) },
    cinema: { ...DEFAULT_SETTINGS.cinema, ...(stored.cinema ?? {}) },
    aiDj: { ...DEFAULT_SETTINGS.aiDj, ...(stored.aiDj ?? {}), llm: { ...DEFAULT_SETTINGS.aiDj.llm, ...(stored.aiDj?.llm ?? {}) }, tts: { ...DEFAULT_SETTINGS.aiDj.tts, ...(stored.aiDj?.tts ?? {}) } },
    trickplay: { ...DEFAULT_SETTINGS.trickplay, ...(stored.trickplay ?? {}) },
    openSubtitles: { ...DEFAULT_SETTINGS.openSubtitles, ...(stored.openSubtitles ?? {}) },
    // Before subtitle providers existed, the automatic languages lived under openSubtitles.
    subtitles: normaliseSubtitles({ ...DEFAULT_SETTINGS.subtitles!, languages: stored.openSubtitles?.autoLanguages ?? [] }, stored.subtitles),
    trakt: { ...DEFAULT_SETTINGS.trakt, ...(stored.trakt ?? {}) },
    dlna: { ...DEFAULT_SETTINGS.dlna, ...(stored.dlna ?? {}) },
    lastfm: { ...DEFAULT_SETTINGS.lastfm, ...(stored.lastfm ?? {}) },
    requests: { ...DEFAULT_SETTINGS.requests, ...(stored.requests ?? {}) },
    plugins: { ...DEFAULT_SETTINGS.plugins, ...(stored.plugins ?? {}) },
    remoteAccess: { ...DEFAULT_SETTINGS.remoteAccess, ...(stored.remoteAccess ?? {}) },
    backups: { ...DEFAULT_SETTINGS.backups, ...(stored.backups ?? {}) },
    updates: { ...DEFAULT_SETTINGS.updates, ...(stored.updates ?? {}) },
    oidc: { ...DEFAULT_SETTINGS.oidc, ...(stored.oidc ?? {}) },
    karaoke: { ...DEFAULT_SETTINGS.karaoke!, ...(stored.karaoke ?? {}) },
    djAnalysis: djAnalysisOf(stored.djAnalysis),
    skipSegments: { ...DEFAULT_SETTINGS.skipSegments!, ...(stored.skipSegments ?? {}) },
    simkl: { ...DEFAULT_SETTINGS.simkl!, ...(stored.simkl ?? {}) },
    mdblist: { ...DEFAULT_SETTINGS.mdblist!, ...(stored.mdblist ?? {}) },
    ratingPosters: { ...DEFAULT_SETTINGS.ratingPosters!, ...(stored.ratingPosters ?? {}) },
    playlistImport: mergePlaylistImport(DEFAULT_SETTINGS.playlistImport, stored.playlistImport),
    webhooks: stored.webhooks ?? [],
    arr: Array.isArray(stored.arr) ? stored.arr : legacyArrInstances(stored.requests),
    notificationAgents: Array.isArray(stored.notificationAgents) ? stored.notificationAgents : [],
    // Admin → AI; built from the DJ's language model the first time (aiDj.llm then mirrors ai.llm).
    ai: aiFromStored(stored),
  };
  cache.aiDj = { ...cache.aiDj, llm: { ...cache.ai!.llm } };
  // A server still carrying the former stock name shows the current one (a renamed server keeps its own name).
  cache.serverName = productName(cache.serverName);
  return cache;
}

export const SECRET_MASK = '••••';

/** The mask sent back keeps the stored secret; text typed next to it (plain fields show the mask) replaces it. Keys never contain "•". */
function unmask(v: unknown, old: unknown): unknown {
  if (typeof v !== 'string' || !v.includes('•')) return v;
  return v.replace(/•/g, '').trim() || old;
}

type PlaylistImportSettings = ServerSettings['playlistImport'];
const PLAYLIST_IMPORT_SECRETS: [keyof Omit<PlaylistImportSettings, 'enabled'>, string][] = [['spotify', 'clientSecret'], ['tidal', 'clientSecret'], ['google', 'clientSecret'], ['google', 'apiKey']];

/** Playlist transfer settings: each service merged over what is stored; a masked secret in the patch keeps the stored one. */
function mergePlaylistImport(cur: PlaylistImportSettings, patch?: Partial<{ [K in keyof PlaylistImportSettings]: PlaylistImportSettings[K] extends object ? Partial<PlaylistImportSettings[K]> : PlaylistImportSettings[K] }>): PlaylistImportSettings {
  const text = (v: unknown, old: string | null): string | null => (v === undefined ? old : String(v ?? '').trim().slice(0, 400) || null);
  const out: Record<string, any> = { enabled: typeof patch?.enabled === 'boolean' ? patch.enabled : cur.enabled !== false };
  for (const sec of ['spotify', 'tidal', 'google'] as const) {
    const o: Record<string, string | null> = {};
    for (const key of Object.keys(DEFAULT_SETTINGS.playlistImport[sec])) {
      const old = (cur[sec] as Record<string, string | null> | undefined)?.[key] ?? null;
      const v = (patch?.[sec] as Record<string, unknown> | undefined)?.[key];
      o[key] = text(unmask(v, old), old);
    }
    out[sec] = o;
  }
  return out as PlaylistImportSettings;
}

function checkWebhook<T extends { url: string }>(w: T): T {
  const url = String(w?.url ?? '').trim();
  if (!isWebUrl(url)) throw badRequest('Webhook addresses must start with http:// or https://');
  if (URL.parse(url)!.username || URL.parse(url)!.password) throw badRequest('A webhook address cannot hold a user name and password: use a token in the address instead');
  return { ...w, url };
}

/** Other write-only secrets: [section, key] (section null = top level). Sent masked, a masked value back keeps them. */
const SECRET_FIELDS: [keyof ServerSettings | null, string][] = [
  [null, 'tmdbApiKey'], ['openSubtitles', 'apiKey'], ['openSubtitles', 'password'], ['trakt', 'clientSecret'], ['lastfm', 'sharedSecret'], ['oidc', 'clientSecret'],
  ['skipSegments', 'introDbApiKey'], ['mdblist', 'apiKey'], ['ratingPosters', 'urlTemplate'],
];
/** SECRET_FIELDS that go to an address the admin sets ("section.key" → that address's key in the section). */
const SECRET_ADDRESS: Record<string, string> = { 'oidc.clientSecret': 'issuer' };

/** Settings as sent to the admin UI: service keys, passwords and client secrets are write-only. */
export function publicSettings(s: ServerSettings = getSettings()): ServerSettings {
  const maskSvc = (v: ArrService | null) => (v ? { ...v, apiKey: v.apiKey ? SECRET_MASK : '' } : v);
  const masked: Record<string, any> = { ...s };
  for (const [sec, key] of SECRET_FIELDS) {
    if (sec === null) masked[key] = masked[key] ? SECRET_MASK : masked[key];
    else if (masked[sec]?.[key]) masked[sec] = { ...masked[sec], [key]: SECRET_MASK };
  }
  const pi = s.playlistImport;
  for (const [sec, key] of PLAYLIST_IMPORT_SECRETS) {
    const svc = (masked.playlistImport as Record<string, any>)[sec];
    if (pi && svc?.[key]) masked.playlistImport = { ...masked.playlistImport, [sec]: { ...svc, [key]: SECRET_MASK } };
  }
  return {
    ...(masked as ServerSettings),
    requests: { ...s.requests, radarr: maskSvc(s.requests.radarr), sonarr: maskSvc(s.requests.sonarr) },
    arr: s.arr.map((a) => ({ ...a, apiKey: a.apiKey ? SECRET_MASK : '' })),
    notificationAgents: maskAgents(s.notificationAgents),
    aiDj: { ...s.aiDj, llm: { ...s.aiDj.llm, apiKey: s.aiDj.llm.apiKey ? SECRET_MASK : null }, tts: { ...s.aiDj.tts, apiKey: s.aiDj.tts.apiKey ? SECRET_MASK : null } },
    ...(s.subtitles ? { subtitles: { ...s.subtitles, subsRo: { ...s.subtitles.subsRo, apiKey: s.subtitles.subsRo.apiKey ? SECRET_MASK : null } } } : {}),
    ...(s.ai ? {
      ai: {
        ...s.ai, llm: { ...s.ai.llm, apiKey: s.ai.llm.apiKey ? SECRET_MASK : null }, autoSubtitles: { ...s.ai.autoSubtitles, apiKey: s.ai.autoSubtitles.apiKey ? SECRET_MASK : null },
        // Provider chains: keys are never sent, only whether one is stored.
        llmProviders: publicProviders(s.ai.llmProviders), ttsProviders: publicProviders(s.ai.ttsProviders),
      },
    } : {}),
  };
}

/** A web address (http or https): what the public URL and webhooks must be. */
export const isWebUrl = (u: string) => /^https?:$/.test(URL.parse(u)?.protocol ?? '');
/** Where plugins may come from: https, or plain http on this computer only (for testing). */
export const isPluginRepository = (u: string) => /^https:\/\//i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(u);

let changes = 0;
/** How often the transcoding settings have been saved with other contents since this server began. What it does itself to the list (changeTargets) doesn't count. */
export const transcodingChanges = (): number => changes;
/**
 * Whether these are still the transcoding settings, by their contents: each save makes a new object. (Stored ones may date from before a field existed.) The
 * number of the list is no setting: it also goes up when a device came in and is gone again. `since`: transcodingChanges() as it was when they were the
 * settings. Then they also are as long as only this server itself has changed the list.
 */
export function transcodingUnchanged(t: ServerSettings['transcoding'], since?: number): boolean {
  const now = getSettings().transcoding;
  const contents = (x: ServerSettings['transcoding']) => JSON.stringify({ ...normaliseTranscoding(x), targetsRev: undefined });
  return t === now || since === changes || contents(t) === contents(now);
}
const transcodingListeners: (() => void)[] = [];
/** Called when the transcoding settings were saved with other contents. */
export function onTranscodingChange(fn: () => void): void {
  transcodingListeners.push(fn);
}

/** The number of an Advanced list. 0: none. */
const revOf = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
/**
 * The number with which this server has put an entry on the list by itself. 0: somebody has made it, or has given it to another computer than the one that it came
 * in for (this one counts as another, too): then it is his own.
 */
const addedAt = (x: Partial<TranscodeTarget> | null | undefined): number => (x?.workerId && x.workerId === x.addedFor ? revOf(x.added) : 0);

/**
 * This server itself changes the list of Advanced mode: devices of a computer come in, or go with it. Nobody has set anything else for those that were there, so
 * what films have shown about speed stays (onTranscodingChange isn't told). The list has a new number after it, and each entry that has come in has it too: by that a page
 * which was opened before doesn't take them out when it is saved (listFrom).
 */
export function changeTargets(change: (list: TranscodeTarget[]) => TranscodeTarget[]): void {
  const cur = getSettings();
  const before = cur.transcoding.targets ?? [];
  const targetsRev = revOf(cur.transcoding.targetsRev) + 1;
  const there = new Set(before.map((x) => x.id));
  const targets = normaliseTargets(change(before)).map((x) => (there.has(x.id) ? x : { ...x, added: targetsRev, addedFor: x.workerId ?? undefined }));
  if (isDeepStrictEqual(targets, before)) return;
  setKv('server', { ...cur, transcoding: { ...cur.transcoding, targets, targetsRev } });
  // (Read again when it is needed next: whoever stores this together with something else can still fail, and then the list is as before.)
  cache = null;
}

/**
 * The list that a page has sent, with its number: what has come in since that number is at its end. And what this server had put on the list stays out when it
 * is no longer there: its computer was removed, or somebody has taken it out on another page. (Entries that somebody has made, or has given to another computer,
 * always count: addedAt.) Without a number, as older phone apps send it, it counts as it is. The number that is stored is this server's own, whatever a page says.
 */
function listFrom(sent: Partial<ServerSettings['transcoding']> | undefined, stored: ServerSettings['transcoding']): Pick<ServerSettings['transcoding'], 'targets' | 'targetsRev'> {
  const targetsRev = revOf(stored.targetsRev);
  if (!sent || !('targets' in sent)) return { targets: stored.targets, targetsRev };
  const { targets, targetsRev: known } = sent;
  if (!Array.isArray(targets) || typeof known !== 'number') return { targets, targetsRev };
  const its = new Set(targets.map((x) => x?.id));
  const now = stored.targets ?? [];
  const there = new Set(now.map((x) => x.id));
  return { targets: [...targets.filter((x) => !addedAt(x) || there.has(x.id)), ...now.filter((x) => addedAt(x) > known && !its.has(x.id))], targetsRev };
}

const cutListeners: ((cut: TranscodeTarget[], list: TranscodeTarget[]) => void)[] = [];
/**
 * Called when a page's list is stored and entries that this server had put there have found no room on it (MOST_TARGETS), with those and with the list as it is
 * then. It is in the same `db.tx`: when this fails, nothing is stored.
 */
export function onTargetsCut(fn: (cut: TranscodeTarget[], list: TranscodeTarget[]) => void): void {
  cutListeners.push(fn);
}

export function updateSettings(patch: Partial<ServerSettings>): ServerSettings {
  const cur = getSettings();
  // A settings page sends a changed part whole, and an older one every field on each save: only new or changed values are
  // checked, so one saved before a check existed doesn't block saving the rest.
  // The public URL is shown before sign-in (/system/info) and starts invite and app links.
  if (patch.publicUrl != null) {
    const u = String(patch.publicUrl).trim();
    if (u && u !== cur.publicUrl && !isWebUrl(u)) throw badRequest('Public URL must be a web address starting with http:// or https://');
    patch = { ...patch, publicUrl: u || null };
  }
  const repos = patch.plugins?.repositories;
  if (repos != null && !Array.isArray(repos)) throw badRequest('Plugin repositories must be a list');
  if (patch.webhooks != null && !Array.isArray(patch.webhooks)) throw badRequest('Webhooks must be a list');
  if (repos?.some((u) => !cur.plugins.repositories.includes(u) && String(u).trim() && !isPluginRepository(String(u).trim()))) {
    throw badRequest('Plugin repositories must start with https:// (http:// only on this computer, for testing)');
  }
  // A key left out of the patch is kept too (the sections merge over the stored ones): not for a new address either.
  const leftOut = (next: { apiKey?: unknown; url?: unknown } | undefined, stored: { apiKey?: string | null; url?: string | null } | undefined, what: string) => {
    if (next && next.apiKey === undefined && next.url !== undefined) keptSecret(stored?.apiKey ?? null, next.url, stored?.url, what);
  };
  leftOut(patch.aiDj?.llm, cur.aiDj.llm, 'language model API key');
  leftOut(patch.aiDj?.tts, cur.aiDj.tts, 'voice API key');
  leftOut(patch.ai?.llm, cur.ai?.llm, 'language model API key');
  const subs = patch.ai?.autoSubtitles;
  if (subs && subs.apiKey === undefined && subs.apiUrl !== undefined) keptSecret(cur.ai?.autoSubtitles.apiKey ?? null, subs.apiUrl, cur.ai?.autoSubtitles.apiUrl, 'speech-to-text API key');
  if (patch.oidc && patch.oidc.clientSecret === undefined && patch.oidc.issuer !== undefined) keptSecret(cur.oidc.clientSecret ?? null, patch.oidc.issuer, cur.oidc.issuer, 'client secret');
  // The masked placeholder means "keep the stored key", for the address it was saved with (keptSecret).
  const sameUrl = <T extends { url?: string | null }>(next: T | undefined, before: { url?: string | null } | undefined) => (next?.url === undefined ? before?.url : next.url);
  if (patch.aiDj?.llm?.apiKey === SECRET_MASK) patch = { ...patch, aiDj: { ...patch.aiDj, llm: { ...patch.aiDj.llm, apiKey: keptSecret(cur.aiDj.llm.apiKey, sameUrl(patch.aiDj.llm, cur.aiDj.llm), cur.aiDj.llm.url, 'language model API key') } } };
  if (patch.aiDj?.tts?.apiKey === SECRET_MASK) patch = { ...patch, aiDj: { ...patch.aiDj!, tts: { ...patch.aiDj!.tts!, apiKey: keptSecret(cur.aiDj.tts.apiKey, sameUrl(patch.aiDj!.tts, cur.aiDj.tts), cur.aiDj.tts.url, 'voice API key') } } };
  if (patch.ai?.llm?.apiKey === SECRET_MASK) patch = { ...patch, ai: { ...patch.ai, llm: { ...patch.ai.llm, apiKey: keptSecret(cur.ai!.llm.apiKey, sameUrl(patch.ai.llm, cur.ai!.llm), cur.ai!.llm.url, 'language model API key') } } };
  if (patch.ai?.autoSubtitles?.apiKey === SECRET_MASK) {
    const sub = patch.ai!.autoSubtitles!;
    const apiKey = keptSecret(cur.ai!.autoSubtitles.apiKey, sub.apiUrl === undefined ? cur.ai!.autoSubtitles.apiUrl : sub.apiUrl, cur.ai!.autoSubtitles.apiUrl, 'speech-to-text API key');
    patch = { ...patch, ai: { ...patch.ai!, autoSubtitles: { ...sub, apiKey } } };
  }
  if (Array.isArray(patch.ai?.llmProviders)) patch = { ...patch, ai: { ...patch.ai!, llmProviders: resolveProviderKeys(patch.ai!.llmProviders, cur.ai?.llmProviders ?? [], SECRET_MASK) } };
  if (Array.isArray(patch.ai?.ttsProviders)) patch = { ...patch, ai: { ...patch.ai!, ttsProviders: resolveProviderKeys(patch.ai!.ttsProviders, cur.ai?.ttsProviders ?? [], SECRET_MASK) } };
  for (const [sec, key] of SECRET_FIELDS) {
    const p = patch as Record<string, any>;
    const c = cur as Record<string, any>;
    if (sec === null) {
      if (typeof p[key] === 'string') patch = { ...patch, [key]: unmask(p[key], c[key]) };
    } else if (typeof p[sec]?.[key] === 'string') {
      const old = c[sec]?.[key] ?? null;
      let v = unmask(p[sec][key], old);
      // A secret sent to an address of the admin's choosing (the SSO client secret goes to the issuer) stays with it.
      const at = SECRET_ADDRESS[`${sec}.${key}`];
      if (at && p[sec][key].includes('•') && v === old) v = keptSecret(old, p[sec][at] === undefined ? c[sec]?.[at] : p[sec][at], c[sec]?.[at], 'client secret');
      patch = { ...patch, [sec]: { ...p[sec], [key]: v } };
    }
  }
  for (const k of ['radarr', 'sonarr'] as const) {
    const svc = patch.requests?.[k];
    if (svc && svc.apiKey === SECRET_MASK) {
      const before = cur.requests[k];
      patch = { ...patch, requests: { ...patch.requests!, [k]: { ...svc, apiKey: keptSecret(before?.apiKey ?? '', svc.url === undefined ? before?.url : svc.url, before?.url, `${k === 'radarr' ? 'Radarr' : 'Sonarr'} API key`) } } };
    }
  }
  const list = listFrom(patch.transcoding, cur.transcoding);
  const next: ServerSettings = {
    ...cur,
    ...patch,
    transcoding: normaliseTranscoding({ ...cur.transcoding, ...(patch.transcoding ?? {}), ...list }),
    dvr: { ...cur.dvr, ...(patch.dvr ?? {}) },
    cinema: { ...cur.cinema, ...(patch.cinema ?? {}) },
    aiDj: { ...cur.aiDj, ...(patch.aiDj ?? {}), llm: { ...cur.aiDj.llm, ...(patch.aiDj?.llm ?? {}) }, tts: { ...cur.aiDj.tts, ...(patch.aiDj?.tts ?? {}) } },
    trickplay: { ...cur.trickplay, ...(patch.trickplay ?? {}) },
    openSubtitles: { ...cur.openSubtitles, ...(patch.openSubtitles ?? {}) },
    subtitles: normaliseSubtitles(cur.subtitles ?? DEFAULT_SETTINGS.subtitles!, patch.subtitles),
    trakt: { ...cur.trakt, ...(patch.trakt ?? {}) },
    dlna: { ...cur.dlna, ...(patch.dlna ?? {}) },
    lastfm: { ...cur.lastfm, ...(patch.lastfm ?? {}) },
    requests: { ...cur.requests, ...(patch.requests ?? {}) },
    remoteAccess: { ...cur.remoteAccess, ...(patch.remoteAccess ?? {}) },
    backups: { ...cur.backups, ...(patch.backups ?? {}) },
    updates: {
      autoCheck: !!(patch.updates?.autoCheck ?? cur.updates.autoCheck),
      autoInstall: !!(patch.updates?.autoInstall ?? cur.updates.autoInstall),
      includePrereleases: !!(patch.updates?.includePrereleases ?? cur.updates.includePrereleases),
    },
    plugins: { repositories: (patch.plugins?.repositories ?? cur.plugins.repositories).map((u) => String(u).trim()).filter(Boolean).slice(0, 20) },
    oidc: { ...cur.oidc, ...(patch.oidc ?? {}) },
    signInScreen: signInScreenOf({ ...cur.signInScreen, ...(patch.signInScreen ?? {}) }),
    karaoke: { ...DEFAULT_SETTINGS.karaoke!, ...(cur.karaoke ?? {}), ...(patch.karaoke ?? {}) },
    djAnalysis: djAnalysisOf({ ...(cur.djAnalysis ?? {}), ...(patch.djAnalysis ?? {}) }),
    skipSegments: normaliseSkipSegments(cur.skipSegments ?? DEFAULT_SETTINGS.skipSegments!, patch.skipSegments),
    simkl: { clientId: patch.simkl?.clientId !== undefined ? (String(patch.simkl.clientId ?? '').trim().slice(0, 200) || null) : cur.simkl?.clientId ?? null },
    mdblist: {
      apiKey: patch.mdblist?.apiKey !== undefined ? (String(patch.mdblist.apiKey ?? '').trim().slice(0, 200) || null) : cur.mdblist?.apiKey ?? null,
      ratings: typeof patch.mdblist?.ratings === 'boolean' ? patch.mdblist.ratings : !!cur.mdblist?.ratings,
    },
    ratingPosters: normaliseRatingPosters(cur.ratingPosters ?? DEFAULT_SETTINGS.ratingPosters!, patch.ratingPosters),
    playlistImport: mergePlaylistImport(cur.playlistImport ?? DEFAULT_SETTINGS.playlistImport, patch.playlistImport),
    webhooks: (patch.webhooks ? patch.webhooks.map((w) => (cur.webhooks.some((c) => c.url === w?.url) ? w : checkWebhook(w))) : cur.webhooks).map((w) => ({ ...w, id: w.id || newId() })),
    arr: patch.arr !== undefined ? normaliseArr(patch.arr, cur.arr) : cur.arr,
    notificationAgents: patch.notificationAgents !== undefined ? mergeAgents(patch.notificationAgents, cur.notificationAgents, newId) : cur.notificationAgents ?? [],
    ai: mergeAi(cur.ai ?? DEFAULT_AI, patch, cur.aiDj.llm, cur.aiDj.tts),
  };
  // The DJ's language model is the shared one (kept in step for older apps and backups).
  next.aiDj = { ...next.aiDj, llm: { ...next.ai!.llm } };
  // Keep the legacy field in step so older code paths and backups see the same automatic languages.
  if (patch.subtitles?.languages) next.openSubtitles = { ...next.openSubtitles, autoLanguages: next.subtitles!.languages };
  else if (patch.openSubtitles?.autoLanguages && !patch.subtitles) next.subtitles = { ...next.subtitles!, languages: next.openSubtitles.autoLanguages };
  normaliseNumbers(next);
  const targets = next.transcoding.targets ?? [];
  const noRoom = new Set((Array.isArray(list.targets) ? list.targets : []).slice(MOST_TARGETS).map((x) => x?.id));
  const cut = (cur.transcoding.targets ?? []).filter((x) => addedAt(x) && noRoom.has(x.id) && !targets.some((y) => y.id === x.id));
  db.tx(() => {
    setKv('server', next);
    if (cut.length) for (const hears of cutListeners) hears(cut, targets);
  });
  cache = next;
  // (Older settings pages send every field on each save.)
  if (!transcodingUnchanged(cur.transcoding)) {
    changes++;
    for (const changed of transcodingListeners) changed();
  }
  return next;
}

/**
 * Crowdsourced skip segments: switches, a write-only IntroDB key and an http(s) parental-guide URL template that
 * must contain {imdb}. A bad template is refused rather than silently stored.
 */
function normaliseSkipSegments(cur: SkipSegmentSettings, patch: Partial<SkipSegmentSettings> | undefined | null): SkipSegmentSettings {
  const p = patch && typeof patch === 'object' ? patch : {};
  const key = p.introDbApiKey === undefined ? cur.introDbApiKey : typeof p.introDbApiKey === 'string' && p.introDbApiKey.trim() ? p.introDbApiKey.trim().slice(0, 200) : null;
  let url = cur.parentalGuideUrl;
  if (p.parentalGuideUrl !== undefined) {
    const v = typeof p.parentalGuideUrl === 'string' ? p.parentalGuideUrl.trim() : '';
    if (!v) url = null;
    else if (/^https?:\/\/[^\s]+$/i.test(v) && v.includes('{imdb}') && v.length <= 500) url = v;
    else throw badRequest('The parental guide URL must start with http:// or https:// and contain {imdb}');
  }
  return {
    introDb: typeof p.introDb === 'boolean' ? p.introDb : !!cur.introDb,
    aniSkip: typeof p.aniSkip === 'boolean' ? p.aniSkip : !!cur.aniSkip,
    introDbApiKey: key,
    parentalGuideUrl: url,
  };
}

/** Rating posters: an http(s) template with {imdb} or {tmdb} (it usually holds the service's key, so it is write-only). */
function normaliseRatingPosters(cur: RatingPosterSettings, patch: Partial<RatingPosterSettings> | undefined | null): RatingPosterSettings {
  const p = patch && typeof patch === 'object' ? patch : {};
  let url = cur.urlTemplate;
  if (p.urlTemplate !== undefined) {
    const v = typeof p.urlTemplate === 'string' ? p.urlTemplate.trim() : '';
    if (!v) url = null;
    else if (/^https?:\/\/\S+$/i.test(v) && (v.includes('{imdb}') || v.includes('{tmdb}')) && v.length <= 500) url = v;
    else throw badRequest('The poster URL must start with http:// or https:// and contain {imdb} or {tmdb}');
  }
  const flag = (k: 'home' | 'search' | 'detail') => (typeof p[k] === 'boolean' ? (p[k] as boolean) : !!cur[k]);
  return { urlTemplate: url, home: flag('home'), search: flag('search'), detail: flag('detail') };
}

/** Whole number in [min, max]; anything else (NaN, '', a cleared form field) keeps the current value or the default. */
function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return Math.max(min, Math.min(max, fallback));
  return Math.max(min, Math.min(max, Math.round(n)));
}

/**
 * Numeric settings from the admin UI (a cleared number field arrives as 0 or ''): a 0 s HLS segment or trickplay
 * interval would break playback, so keep every number in a sane range.
 */
function normaliseNumbers(s: ServerSettings) {
  const d = DEFAULT_SETTINGS;
  s.scanIntervalMinutes = clampInt(s.scanIntervalMinutes, 0, 7 * 24 * 60, d.scanIntervalMinutes);
  s.epgRefreshHours = clampInt(s.epgRefreshHours, 1, 24 * 7, d.epgRefreshHours);
  if (s.liveTvSourceMode !== 'separate') s.liveTvSourceMode = 'failover';
  s.sessionTimeoutDays = clampInt(s.sessionTimeoutDays, 0, 3650, d.sessionTimeoutDays ?? 90); // 0 = never expire
  const t = s.transcoding;
  t.maxConcurrent = clampInt(t.maxConcurrent, 1, 64, d.transcoding.maxConcurrent);
  t.defaultBitrate = clampInt(t.defaultBitrate, 300, 200000, d.transcoding.defaultBitrate);
  t.segmentSeconds = clampInt(t.segmentSeconds, 1, 10, d.transcoding.segmentSeconds);
  t.threads = clampInt(t.threads, 0, 128, d.transcoding.threads);
  if (!['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'].includes(t.preset)) t.preset = d.transcoding.preset;
  if (!['scan', 'created', 'modified'].includes(s.defaultDateAdded as string)) s.defaultDateAdded = d.defaultDateAdded;
  s.trickplay.intervalSeconds = clampInt(s.trickplay.intervalSeconds, 2, 60, d.trickplay.intervalSeconds);
  s.trickplay.width = clampInt(s.trickplay.width, 80, 640, d.trickplay.width);
  s.cinema.trailers = clampInt(s.cinema.trailers, 0, 5, d.cinema.trailers);
  s.dvr.paddingBeforeMin = clampInt(s.dvr.paddingBeforeMin, 0, 120, d.dvr.paddingBeforeMin);
  s.dvr.paddingAfterMin = clampInt(s.dvr.paddingAfterMin, 0, 240, d.dvr.paddingAfterMin);
  s.backups.intervalDays = clampInt(s.backups.intervalDays, 0, 365, d.backups.intervalDays);
  s.backups.keep = clampInt(s.backups.keep, 1, 100, d.backups.keep);
}

/**
 * Merge a (partial) subtitle settings patch onto `cur`: "••••" keeps the stored Subs.ro key, the provider list is
 * de-duplicated, numbers are clamped and languages lower-cased.
 */
export function normaliseSubtitles(cur: SubtitleSettings, patch: Partial<SubtitleSettings> | undefined | null): SubtitleSettings {
  const p = (patch ?? {}) as Partial<SubtitleSettings>;
  const subsRoPatch = (p.subsRo ?? {}) as Partial<SubtitleSettings['subsRo']>;
  const baseUrl = typeof subsRoPatch.baseUrl === 'string' && /^https?:\/\/\S+$/i.test(subsRoPatch.baseUrl.trim()) ? trimTrailingSlashes(subsRoPatch.baseUrl.trim()) : cur.subsRo.baseUrl || DEFAULT_SETTINGS.subtitles!.subsRo.baseUrl;
  // The stored key (masked or left out) goes only to the address it was saved with.
  const storedKey = () => keptSecret(cur.subsRo.apiKey, baseUrl, cur.subsRo.baseUrl || DEFAULT_SETTINGS.subtitles!.subsRo.baseUrl, 'Subs.ro API key');
  const apiKey = subsRoPatch.apiKey === SECRET_MASK ? storedKey() : subsRoPatch.apiKey !== undefined ? (typeof subsRoPatch.apiKey === 'string' && subsRoPatch.apiKey.trim() ? subsRoPatch.apiKey.trim().slice(0, 200) : null) : storedKey();
  const seen = new Set<string>();
  const providers = (Array.isArray(p.providers) ? p.providers : cur.providers ?? [])
    .filter((x) => x && typeof x.id === 'string' && /^[\w.:-]{1,200}$/.test(x.id) && !seen.has(x.id) && !!seen.add(x.id))
    .slice(0, 50)
    .map((x) => ({ id: x.id, enabled: x.enabled !== false }));
  for (const d of DEFAULT_SETTINGS.subtitles!.providers) if (!seen.has(d.id)) providers.push({ ...d });
  const languages = Array.isArray(p.languages) ? p.languages : cur.languages ?? [];
  const ocrPatch = (p.ocr ?? {}) as Partial<SubtitleOcrSettings>;
  const ocrCur = { ...DEFAULT_SETTINGS.subtitles!.ocr!, ...(cur.ocr ?? {}) };
  return {
    providers,
    subsRo: { apiKey, baseUrl },
    languages: [...new Set(languages.map((l) => String(l).trim().toLowerCase()).filter((l) => /^[a-z]{2,3}(-[a-z]{2})?$/.test(l)))].slice(0, 20),
    sync: p.sync !== undefined ? !!p.sync : !!cur.sync,
    minScore: clampInt(p.minScore !== undefined ? p.minScore : cur.minScore, 0, 100, cur.minScore ?? 0),
    saveMode: (p.saveMode ?? cur.saveMode) === 'sidecar' ? 'sidecar' : 'data',
    ocr: {
      scheduled: typeof ocrPatch.scheduled === 'boolean' ? ocrPatch.scheduled : !!ocrCur.scheduled,
      preferOverBurnIn: typeof ocrPatch.preferOverBurnIn === 'boolean' ? ocrPatch.preferOverBurnIn : ocrCur.preferOverBurnIn !== false,
    },
  };
}

const HW_ACCELS = ['none', 'vaapi', 'nvenc', 'qsv', 'videotoolbox', 'v4l2m2m', 'amf', 'rkmpp'];
const OUT_CODECS = ['h264', 'hevc', 'av1'];
const TONEMAP_CURVES: ToneMapAlgorithm[] = ['auto', 'bt2390', 'bt2446a', 'spline', 'st2094-40', 'st2094-10', 'hable', 'reinhard', 'mobius', 'clip', 'linear', 'gamma'];
const TONEMAP_FORMATS: ToneMapFormat[] = ['hdr10', 'hdr10plus', 'hlg', 'dolbyVision'];
const curveOr = (v: unknown, d: ToneMapAlgorithm) => (TONEMAP_CURVES.includes(v as ToneMapAlgorithm) ? (v as ToneMapAlgorithm) : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);
const str = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && /^[\w.:-]{1,64}$/.test(x)))].slice(0, 200) : []);
const height = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Math.min(10000, Math.floor(Number(v))));

function normaliseConditions(c: unknown): TranscodeTargetConditions | undefined {
  if (!c || typeof c !== 'object') return undefined;
  const x = c as Record<string, unknown>;
  const out: TranscodeTargetConditions = {};
  // `operations` is not kept: Live TV is never re-encoded (it is copied), so a "Live TV only" entry was never used.
  const codecs = Array.isArray(x.codecs) ? [...new Set(x.codecs.filter((o) => OUT_CODECS.includes(o as string)))] : [];
  if (codecs.length) out.codecs = codecs as TranscodeTargetConditions['codecs'];
  if (x.range === 'hdr' || x.range === 'sdr') out.range = x.range;
  const min = height(x.minSourceHeight);
  const max = height(x.maxSourceHeight);
  if (min != null) out.minSourceHeight = min;
  if (max != null) out.maxSourceHeight = max;
  if (x.burnIn === 'with' || x.burnIn === 'without') out.burnIn = x.burnIn;
  const users = ids(x.userIds);
  const libs = ids(x.libraryIds);
  if (users.length) out.userIds = users;
  if (libs.length) out.libraryIds = libs;
  return Object.keys(out).length ? out : undefined;
}

/** The list of Advanced mode holds so many entries. */
export const MOST_TARGETS = 32;

/** Advanced-mode entries: known accelerators only, unique ids, bounded strings and numbers, at most MOST_TARGETS entries. */
export function normaliseTargets(list: unknown): TranscodeTarget[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: TranscodeTarget[] = [];
  for (const raw of list.slice(0, MOST_TARGETS)) {
    if (!raw || typeof raw !== 'object') continue;
    const x = raw as Record<string, unknown>;
    if (!HW_ACCELS.includes(x.hwAccel as string)) continue;
    let id = typeof x.id === 'string' && /^[\w-]{1,64}$/.test(x.id) ? x.id : newId();
    if (seen.has(id)) id = newId();
    seen.add(id);
    const t: TranscodeTarget = { id, enabled: x.enabled !== false, hwAccel: x.hwAccel as TranscodeTarget['hwAccel'] };
    const name = str(x.name, 80);
    if (name) t.name = name;
    const deviceKey = str(x.deviceKey, 300);
    if (deviceKey) t.deviceKey = deviceKey;
    const dev = str(x.vaapiDevice, 200);
    if (dev) t.vaapiDevice = dev;
    if (x.gpuIndex != null && Number.isFinite(Number(x.gpuIndex))) t.gpuIndex = Math.max(0, Math.min(15, Math.floor(Number(x.gpuIndex))));
    if (x.qsvApi === 'dxva2' || x.qsvApi === 'd3d11') t.qsvApi = x.qsvApi;
    const worker = str(x.workerId, 64);
    if (worker) t.workerId = worker;
    if (x.maxJobs != null && Number(x.maxJobs) > 0) t.maxJobs = Math.min(64, Math.floor(Number(x.maxJobs)));
    t.encoderProfile = oneOf(x.encoderProfile, ['default', 'speed', 'quality', 'lowLatency'] as const, 'default');
    t.softwareDecode = x.softwareDecode !== false;
    t.onFailure = x.onFailure === 'stop' ? 'stop' : 'next';
    const cond = normaliseConditions(x.conditions);
    if (cond) t.conditions = cond;
    const added = addedAt(x);
    if (added) Object.assign(t, { added, addedFor: worker });
    out.push(t);
  }
  return out;
}

/** The ways of balancing that this server knows. It tells the app (routes/transcoding.ts), which can be newer or older and offers only these. */
export const BALANCINGS: readonly TranscodeBalancing[] = ['automatic', 'priority', 'least-busy', 'proportional'];

function normaliseTranscoding(t: ServerSettings['transcoding']): ServerSettings['transcoding'] {
  const codecs = Array.isArray(t.preferredCodecs) ? t.preferredCodecs.filter((c) => OUT_CODECS.includes(c)) : DEFAULT_SETTINGS.transcoding.preferredCodecs;
  return {
    ...t,
    hwAccel: HW_ACCELS.includes(t.hwAccel) ? t.hwAccel : 'none',
    gpuIndex: Math.max(0, Math.min(15, Math.floor(Number(t.gpuIndex) || 0))),
    qsvApi: t.qsvApi === 'dxva2' ? 'dxva2' : 'd3d11',
    preferredCodecs: [...new Set(codecs)],
    toneMapAlgorithm: curveOr(t.toneMapAlgorithm, 'auto'),
    toneMapAlgorithms: Object.fromEntries(TONEMAP_FORMATS.flatMap((f) => {
      const v = (t.toneMapAlgorithms as Record<string, unknown> | undefined)?.[f];
      return TONEMAP_CURVES.includes(v as ToneMapAlgorithm) ? [[f, v as ToneMapAlgorithm]] : [];
    })),
    toneMapImages: t.toneMapImages !== false,
    mode: t.mode === 'advanced' ? 'advanced' : 'basic',
    targets: normaliseTargets(t.targets),
    balancing: oneOf(t.balancing, BALANCINGS, 'priority'),
    softwareFallback: t.softwareFallback !== false,
  };
}

export function serverId(): string {
  let id = getKv<string | null>('serverId', null);
  if (!id) {
    id = newId();
    setKv('serverId', id);
  }
  return id;
}
