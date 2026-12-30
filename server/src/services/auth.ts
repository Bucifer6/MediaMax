import { securityEvent } from '../util/securityLog.js';
import { normaliseHostPrefs } from './dj/rulesNormalise.js';
import crypto from 'node:crypto';
import type { LinkPreview,
  ApiKey, AuthResponse, CreatedApiKey, CreateUserRequest, TotpEnabled, TotpSetup, Device, DeviceInfo, LinkCodeResponse, LinkPollResponse, Platform,
  AudioComforts, AutoSkipPrefs, MusicEq, PosterBadgeKind, PosterBadges, ProfileSettings, PublicProfile, SubtitleStyle, SubtitleTextFilter, UpdateMeRequest, UpdateUserRequest, User, UserPreferences,
} from '@mediamax/shared';
import { NOTIFICATION_TOPICS, POSTER_BADGE_KINDS, POSTER_RATING_SOURCES, type NotificationPrefs } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { newId, newToken, sha256, shortCode } from '../util/ids.js';
import { badRequest, conflict, forbidden, HttpError, notFound, retryLater, unauthorized } from '../util/errors.js';
import { base32Decode, hotp, newTotpSecret, otpauthUrl } from '../util/totp.js';
import { nowIso, parseJson, ratingLevel } from '../util/misc.js';
import { getSettings, signInScreenOf } from './settings.js';
import { isLocalAddress } from '../util/net.js';
import { getBranding } from './branding.js';
import { logActivity } from './activity.js';
import { bus } from './events.js';
import { imageUrl, registerImage } from './images.js';
import { capProfilesToOwner, defaultPermissions, defaultQuotas, normalizePermissions, normalizeQuotas, ownerPermissions, storedPermissions, storedQuotas } from './requestPerms.js';
import { builtinAvatarUrl, isBuiltinAvatar } from './avatars.js';
import { isHexColor } from './playerPrefs.js';
import { isLocale } from './i18n/core.js';
import { normalizeComforts } from './audio.js';
import { limitAddress, Pending, sweepExpired, type Failure } from '../util/lockout.js';
import { invalidateAllowed } from './music/allowed.js';
import { clearLastJob } from './playlistImport/store.js';
import { combineTags, parentalPatch, storedParental } from './parental.js';
import { qcRevoke } from './jellyfin/quickConnect.js';
import { scrypt } from '../util/scryptThreads.js';

/* ----------------------------- hashing ----------------------------- */

export async function hashSecret(secret: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(secret, salt, 32);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifySecret(secret: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const [algo, saltB64, keyB64] = stored.split('$');
  if (algo !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const test = await scrypt(secret, Buffer.from(saltB64, 'base64'), key.length);
  return crypto.timingSafeEqual(key, test);
}

/**
 * Hashes for a request's new password / PIN (`undefined`: not being changed, `null`: being cleared). Computed before
 * the synchronous read-check-write of a user row, so no await splits it.
 */
export async function hashUserSecrets(req: { password?: string | null; pin?: string | null }) {
  const h = (v: string | null | undefined) => (v === undefined ? undefined : v ? hashSecret(v) : null);
  const [password_hash, pin_hash] = await Promise.all([h(req.password), h(req.pin)]);
  return { password_hash, pin_hash };
}
export type UserSecretHashes = Awaited<ReturnType<typeof hashUserSecrets>>;

/* ------------------------------ users ------------------------------ */

const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = { size: 'medium', color: 'white', background: 'shadow', font: 'default', position: 'bottom' };

const DEFAULT_PREFS: UserPreferences = {
  audioLanguage: null, subtitleLanguage: null, subtitleMode: 'auto', autoplayNext: true, skipIntros: false, maxBitrate: null, themeId: null,
  replayGain: 'auto', subtitleStyle: DEFAULT_SUBTITLE_STYLE, musicCrossfadeSec: 0,
};

/**
 * Stored preferences of a new user or profile: Original quality instead of Auto, which reads any server pause as a
 * slow connection and drops to 360p. Away from home the admin's remote limit still applies. Not in DEFAULT_PREFS,
 * so existing users on Auto keep it.
 */
export const NEW_USER_PREFS = JSON.stringify({ maxBitrate: null, autoQuality: false } satisfies Partial<UserPreferences>);

const SUBTITLE_CHOICES: { [K in keyof SubtitleStyle]: readonly SubtitleStyle[K][] } = {
  size: ['small', 'medium', 'large', 'xlarge'],
  color: ['white', 'yellow', 'cyan', 'green'],
  background: ['none', 'shadow', 'box', 'boxSolid'],
  font: ['default', 'serif', 'mono', 'rounded'],
  position: ['bottom', 'raised'],
  // Client-rendered subtitles (web/src/player/subtitles): 0 = automatic lift (follows `position`).
  verticalOffset: [0, 5, 10, 15, 20],
  edge: ['outline', 'shadow', 'none'],
  assStyles: ['auto', 'file', 'user'],
};

/** Free-form subtitle style fields: whole-number ranges, colours (#rrggbb) and switches. */
const SUBTITLE_RANGES: Partial<Record<keyof SubtitleStyle, [number, number]>> = {
  fontScale: [50, 200], backgroundOpacity: [0, 100], outlineWidth: [1, 5], shadowOpacity: [0, 100], shadowBlur: [0, 10], cornerRadius: [0, 16], hdrBrightness: [0, 100],
};
const SUBTITLE_COLOURS: (keyof SubtitleStyle)[] = ['textColor', 'backgroundColor', 'outlineColor', 'hdrTextColor'];
const SUBTITLE_SWITCHES: (keyof SubtitleStyle)[] = ['bold', 'rtlFix', 'stripSdh', 'hdrStyleEnabled', 'hdrDimPlayerControls'];

/**
 * Fill in / validate a (possibly partial) subtitle style; unknown values fall back to the current or default value.
 * A free-form field sent as null is cleared (back to the preset look).
 */
export function normalizeSubtitleStyle(input: unknown, base: SubtitleStyle = DEFAULT_SUBTITLE_STYLE): SubtitleStyle {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out = { ...DEFAULT_SUBTITLE_STYLE, ...base } as Record<string, unknown>;
  for (const k of Object.keys(SUBTITLE_CHOICES) as (keyof SubtitleStyle)[]) {
    const v = src[k];
    if ((SUBTITLE_CHOICES[k] as readonly unknown[]).includes(v)) out[k] = v;
  }
  const clear = (k: string) => src[k] === null && delete out[k];
  for (const [k, [lo, hi]] of Object.entries(SUBTITLE_RANGES) as [string, [number, number]][]) {
    const v = src[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(lo, Math.min(hi, Math.round(v)));
    else clear(k);
    if (out[k] !== undefined && (typeof out[k] !== 'number' || !Number.isFinite(out[k] as number))) delete out[k];
  }
  for (const k of SUBTITLE_COLOURS) {
    if (isHexColor(src[k])) out[k] = (src[k] as string).toLowerCase();
    else clear(k);
    if (out[k] !== undefined && !isHexColor(out[k])) delete out[k];
  }
  for (const k of SUBTITLE_SWITCHES) {
    if (typeof src[k] === 'boolean') out[k] = src[k];
    else clear(k);
    if (out[k] !== undefined && typeof out[k] !== 'boolean') delete out[k];
  }
  return out as unknown as SubtitleStyle;
}

/** Subtitle text filter limits: replacement rules per profile and characters per side of a rule. */
const TEXT_FILTER_MAX_RULES = 50;
const TEXT_FILTER_MAX_CHARS = 60;

/** One replacement side: plain text on one line, spaces collapsed, control characters removed. */
const filterText = (v: unknown) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TEXT_FILTER_MAX_CHARS) : null);

/**
 * Validate / merge the subtitle text filter (swear words, word replacements). Fields sent as null are cleared; the
 * replacement list is replaced as a whole (empty `from` dropped, duplicates by letter case dropped, at most 50 rules).
 */
export function normalizeTextFilter(input: unknown, base: SubtitleTextFilter = {}): SubtitleTextFilter {
  const src = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const out = { ...base } as Record<string, unknown>;
  for (const [k, ok] of [['profanity', (v: unknown) => typeof v === 'boolean'], ['mask', (v: unknown) => v === 'first' || v === 'full']] as const) {
    if (ok(src[k])) out[k] = src[k];
    else if (src[k] === null) delete out[k];
    if (out[k] !== undefined && !ok(out[k])) delete out[k];
  }
  if (src.replacements === null) delete out.replacements;
  else if (Array.isArray(src.replacements)) out.replacements = src.replacements;
  if (out.replacements !== undefined) {
    const seen = new Set<string>();
    const list: { from: string; to: string }[] = [];
    for (const r of Array.isArray(out.replacements) ? out.replacements : []) {
      const from = filterText((r as { from?: unknown })?.from);
      const to = filterText((r as { to?: unknown })?.to) ?? '';
      if (!from || seen.has(from.toLowerCase())) continue;
      seen.add(from.toLowerCase());
      list.push({ from, to });
      if (list.length >= TEXT_FILTER_MAX_RULES) break;
    }
    out.replacements = list;
  }
  return out as SubtitleTextFilter;
}

const LANGUAGE_PREF = /^(original|[a-z]{2,3}(-[a-z0-9]{2,8})?)$/i;
/** A language preference: an ISO code, 'original' where allowed, or null; anything else → null. */
const languagePref = (v: unknown, allowOriginal: boolean): string | null =>
  typeof v === 'string' && LANGUAGE_PREF.test(v) && (allowOriginal || v.toLowerCase() !== 'original') ? v.toLowerCase() : null;
const SKIP_KEYS = ['intro', 'recap', 'preview', 'commercial', 'credits'] as const;

/**
 * Stored preferences merged over the defaults (nested objects merged field by field). `kids`: the profile is a Kids
 * profile, whose subtitle swear-word filter is on unless the profile turned it off.
 */
/** Music equaliser preference (web player): 10 bands clamped to ±12 dB in 0.5 dB steps. */
const MUSIC_EQ_BANDS = 10;
function normalizeMusicEq(v: unknown): MusicEq | null {
  if (!v || typeof v !== 'object') return null;
  const e = v as Partial<MusicEq>;
  const src = Array.isArray(e.gains) ? e.gains : [];
  const gains = Array.from({ length: MUSIC_EQ_BANDS }, (_, i) => {
    const g = Number(src[i]);
    return Number.isFinite(g) ? Math.max(-12, Math.min(12, Math.round(g * 2) / 2)) : 0;
  });
  const preset = typeof e.preset === 'string' && /^[a-z0-9-]{1,32}$/.test(e.preset) ? e.preset : 'custom';
  return { enabled: e.enabled === true, preset, gains };
}

/** Quality badges the old "quality" switch turned on. */
const LEGACY_QUALITY_BADGES: PosterBadgeKind[] = ['resolution', 'hdr', 'dolbyVision', 'atmos'];

/**
 * A profile's poster overlays, every field checked: known rating sources and badges only, without repeats, in the order
 * given (at most 4 ratings, 10 badges); positions, styles and sizes from their lists; 1–8 badges shown. Settings saved
 * before the overlays were split (`quality` / `newTag`) turn into the matching badges. Null: no overlays.
 */
function normalizePosterBadges(v: unknown): PosterBadges | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const pb = v as Partial<PosterBadges>;
  const pick = <T extends string>(x: unknown, list: readonly T[], dflt: T): T => (list.includes(x as T) ? (x as T) : dflt);
  const uniq = <T extends string>(x: unknown, list: readonly T[], max: number): T[] => (Array.isArray(x) ? [...new Set(x.filter((r): r is T => list.includes(r as T)))].slice(0, max) : []);
  const ratings = uniq(pb.ratings, POSTER_RATING_SOURCES, 4);
  const legacy = pb.badgesOn === undefined && pb.badges === undefined;
  const badges = legacy ? [...(pb.newTag === true ? ['new' as const] : []), ...(pb.quality === true ? LEGACY_QUALITY_BADGES : [])] : uniq(pb.badges, POSTER_BADGE_KINDS, POSTER_BADGE_KINDS.length);
  const max = Number(pb.maxBadges);
  return {
    ratingsOn: pb.ratingsOn === undefined ? ratings.length > 0 : pb.ratingsOn === true,
    ratings,
    fillGaps: pb.fillGaps === undefined ? true : pb.fillGaps === true,
    ratingsPosition: pick(pb.ratingsPosition, ['bottom', 'top'] as const, 'bottom'),
    ratingsStyle: pick(pb.ratingsStyle, ['bar', 'blocks', 'minimal'] as const, 'bar'),
    badgesOn: legacy ? badges.length > 0 : pb.badgesOn === true,
    badges,
    badgePosition: pick(pb.badgePosition, ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const, 'topLeft'),
    badgeSize: pick(pb.badgeSize, ['small', 'normal', 'large'] as const, 'normal'),
    maxBadges: Number.isFinite(max) ? Math.max(1, Math.min(8, Math.round(max))) : 4,
    landscape: pb.landscape === true,
  };
}

export function mergePrefs(stored: Partial<UserPreferences>, patch: Partial<UserPreferences> = {}, opts: { kids?: boolean } = {}): UserPreferences {
  const prefs: UserPreferences = { ...DEFAULT_PREFS, ...stored, ...patch };
  const base = normalizeSubtitleStyle(stored.subtitleStyle);
  prefs.subtitleStyle = patch.subtitleStyle ? normalizeSubtitleStyle(patch.subtitleStyle, base) : base;
  // Subtitle text filter: swear words and the viewer's own replacements.
  if (prefs.subtitleFilter !== undefined || opts.kids) {
    const stf = normalizeTextFilter(stored.subtitleFilter);
    prefs.subtitleFilter = patch.subtitleFilter === null ? {} : patch.subtitleFilter !== undefined ? normalizeTextFilter(patch.subtitleFilter, stf) : stf;
    if (opts.kids && prefs.subtitleFilter.profanity === undefined) prefs.subtitleFilter.profanity = true;
  }
  // Track languages: primary + secondary, 'original' (the title's own language) for audio only.
  // Checked when they change, so a value stored by an older version is never dropped on read.
  for (const [k, original] of [['audioLanguage', true], ['secondaryAudioLanguage', true], ['subtitleLanguage', false], ['secondarySubtitleLanguage', false]] as const) {
    if (k in patch) prefs[k] = languagePref(patch[k], original);
  }
  if (!['off', 'auto', 'default', 'always', 'forced'].includes(prefs.subtitleMode as string)) prefs.subtitleMode = 'auto';
  // Interface language: a supported code, or null for "the device's language".
  if (prefs.uiLanguage !== undefined && !isLocale(prefs.uiLanguage)) prefs.uiLanguage = null;
  // Per-segment auto-skip: merged key by key, only booleans kept.
  if (prefs.autoSkip !== undefined) {
    const merged: AutoSkipPrefs = {};
    const src = { ...(stored.autoSkip ?? {}), ...(patch.autoSkip && typeof patch.autoSkip === 'object' ? patch.autoSkip : {}) } as Record<string, unknown>;
    for (const k of SKIP_KEYS) if (typeof src[k] === 'boolean') merged[k] = src[k] as boolean;
    prefs.autoSkip = merged;
  }
  // Stream picker auto-play: a mode, and keywords ("2160p|remux") matched as plain text.
  if (prefs.sourceAutoplay !== undefined && !['manual', 'first', 'regex'].includes(prefs.sourceAutoplay)) delete prefs.sourceAutoplay;
  if (prefs.sourceAutoplayRegex !== undefined && prefs.sourceAutoplayRegex !== null) prefs.sourceAutoplayRegex = String(prefs.sourceAutoplayRegex).slice(0, 200);
  for (const k of ['showOnlyPreferredSubtitles', 'blurUnwatchedEpisodes', 'blurNextUp', 'parentalGuideOverlay', 'focusTrailers', 'trailerSound', 'themeSongs', 'themeVideos'] as const) {
    if (prefs[k] !== undefined && typeof prefs[k] !== 'boolean') delete prefs[k];
  }
  // Poster overlays: validated field by field (unknown values fall back to the defaults); null or junk removes them.
  if (prefs.posterBadges !== undefined) {
    const pb = normalizePosterBadges(prefs.posterBadges);
    if (pb) prefs.posterBadges = pb;
    else delete prefs.posterBadges;
  }
  // Notification topics: only known topics, only booleans; merged key by key (a patch names just what it changes).
  if (prefs.notifications !== undefined) {
    const src = { ...(stored.notifications ?? {}), ...(patch.notifications && typeof patch.notifications === 'object' ? patch.notifications : {}) } as Record<string, unknown>;
    const merged: Partial<NotificationPrefs> = {};
    for (const k of NOTIFICATION_TOPICS) if (typeof src[k] === 'boolean') merged[k] = src[k] as boolean;
    prefs.notifications = merged;
  }
  const xf = Number(prefs.musicCrossfadeSec);
  prefs.musicCrossfadeSec = Number.isFinite(xf) ? Math.max(0, Math.min(12, Math.round(xf))) : 0;
  if (!['off', 'track', 'album', 'auto'].includes(prefs.replayGain as string)) prefs.replayGain = 'auto';
  // Help Centre: the server version whose "What's new" card was dismissed.
  if (prefs.whatsNewSeen !== undefined) prefs.whatsNewSeen = typeof prefs.whatsNewSeen === 'string' && /^[\w.+-]{1,32}$/.test(prefs.whatsNewSeen) ? prefs.whatsNewSeen : null;
  // Now playing / lyrics / karaoke / visualiser preferences (web, TV and mobile music players).
  const num = (v: unknown, lo: number, hi: number) => (v === undefined || v === null || !Number.isFinite(Number(v)) ? undefined : Math.max(lo, Math.min(hi, Math.round(Number(v)))));
  if (prefs.nowPlayingView !== undefined && !['cover', 'lyrics', 'visualizer', 'karaoke'].includes(prefs.nowPlayingView)) delete prefs.nowPlayingView;
  if (prefs.visualizerStyle !== undefined && !['ring', 'bars', 'wave', 'particles', 'ambient'].includes(prefs.visualizerStyle)) delete prefs.visualizerStyle;
  for (const [k, lo, hi] of [['lyricsOffsetMs', -5000, 5000], ['karaokeVocalLevel', 0, 100], ['musicScreensaverMinutes', 0, 120], ['postPlayThreshold', 80, 100], ['ambientMinutes', 0, 120]] as const) {
    if (prefs[k] === undefined) continue;
    const v = num(prefs[k], lo, hi);
    if (v === undefined) delete prefs[k];
    else prefs[k] = v;
  }
  // Music equaliser: 10 bands, −12…+12 dB in 0.5 dB steps; null (or junk) removes it.
  if (prefs.musicEq !== undefined) {
    const eq = normalizeMusicEq(prefs.musicEq);
    if (eq) prefs.musicEq = eq;
    else delete prefs.musicEq;
  }
  // AI DJ: rule presets, Radio Host and Your DJ options.
  normaliseHostPrefs(prefs);
  // Listening comforts (audio.ts): validated; per-device entries merge field by field, an empty one removes the device.
  if (prefs.audio !== undefined) prefs.audio = normalizeComforts(prefs.audio);
  if (prefs.audioDevices !== undefined) {
    const merged: Record<string, AudioComforts> = {};
    const src = { ...(stored.audioDevices ?? {}), ...(patch.audioDevices ?? {}) };
    for (const id of Object.keys(src).slice(-50)) {
      const old = normalizeComforts(stored.audioDevices?.[id]);
      const next = patch.audioDevices && id in patch.audioDevices ? normalizeComforts(patch.audioDevices[id]) : null;
      if (next && !Object.keys(next).length) continue;
      merged[id.slice(0, 128)] = { ...old, ...(next ?? {}) };
    }
    prefs.audioDevices = merged;
  }
  return prefs;
}

/** `all`: every user row, when the caller has them (listUsers), so owners and profile counts need no query per user. */
export function toUser(r: Row, all?: Row[]): User {
  const u: User = {
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    isAdmin: !!r.is_admin,
    avatarUrl: imageUrl(r.avatar),
    hasPin: !!r.pin_hash,
    pinLength: r.pin_hash ? r.pin_length ?? null : null,
    hasPassword: !!r.password_hash,
    maxContentRating: r.max_rating ?? null,
    libraryIds: parseJson<string[] | null>(r.library_ids, null),
    allowLiveTv: !!r.allow_live_tv,
    allowDownloads: !!r.allow_downloads,
    allowTranscode: !!r.allow_transcode,
    allowDvr: !!r.allow_dvr,
    allowRequest4k: !!r.allow_request_4k,
    allowExternalSources: !!r.allow_external_sources,
    requestPermissions: storedPermissions(r),
    requestQuotas: storedQuotas(r),
    disabled: !!r.disabled,
    allowRemote: r.allow_remote === undefined ? true : !!r.allow_remote,
    maxStreams: r.max_streams ?? null,
    totpEnabled: !!r.totp_enabled,
    showOnSignIn: !r.parent_user_id && !!r.show_on_signin,
    preferences: mergePrefs(parseJson<Partial<UserPreferences>>(r.preferences, {}), {}, { kids: !!r.profile_kids }),
    createdAt: r.created_at,
    lastSeenAt: r.last_seen_at ?? null,
    parentUserId: r.parent_user_id ?? null,
    isKids: !!r.profile_kids,
    profileColor: r.profile_color ?? null,
    avatarId: r.avatar ? null : r.avatar_builtin ?? null,
    hideUnrated: !!r.hide_unrated,
    hideExplicit: !!r.hide_explicit,
    // Administrators are never restricted, also when acting as an ordinary user behind a media URL (requireActingUser).
    ...(r.is_admin ? { blockedTags: [], allowedTags: [], viewingSchedule: [] } : storedParental(r)),
  };
  if (!r.avatar && isBuiltinAvatar(r.avatar_builtin)) u.avatarUrl = builtinAvatarUrl(r.avatar_builtin);
  if (r.parent_user_id) {
    const owner = all ? all.find((o) => o.id === r.parent_user_id) : db.get('SELECT * FROM users WHERE id = ?', r.parent_user_id);
    if (owner) applyAccountLimits(u, r, owner);
  } else {
    u.profileCount = all ? all.filter((o) => o.parent_user_id === r.id).length : db.get<{ n: number }>('SELECT COUNT(*) n FROM users WHERE parent_user_id = ?', r.id)!.n;
  }
  return u;
}

/** The stricter of two rating limits (null = unrestricted). */
function stricterRating(a: string | null | undefined, b: string | null | undefined): string | null {
  const la = ratingLevel(a);
  const lb = ratingLevel(b);
  if (la === null || la < 0) return lb === null || lb < 0 ? a || b || null : b!;
  if (lb === null || lb < 0) return a!;
  return la <= lb ? a! : b!;
}

/**
 * Effective limits of a profile: never more than its owner may do. Library access is the intersection, the rating
 * limit the stricter one, the stream limit and remote access are the owner's (shared by the whole account), and a
 * profile is never an administrator and has no password or two-factor of its own.
 */
function applyAccountLimits(u: User, r: Row, owner: Row) {
  const ownerLibs = parseJson<string[] | null>(owner.library_ids, null);
  const ownLibs = u.libraryIds;
  u.libraryIds = ownerLibs === null || owner.is_admin ? ownLibs : ownLibs === null ? ownerLibs : ownLibs.filter((id) => ownerLibs.includes(id));
  u.maxContentRating = owner.is_admin ? u.maxContentRating : stricterRating(u.maxContentRating, owner.max_rating);
  u.isAdmin = false;
  u.hasPassword = false;
  u.totpEnabled = false;
  const ownerAdmin = !!owner.is_admin;
  u.allowLiveTv = u.allowLiveTv && (ownerAdmin || !!owner.allow_live_tv) && (!u.isKids || profileSettings().kidsLiveTv);
  u.allowDownloads = u.allowDownloads && (ownerAdmin || !!owner.allow_downloads);
  // Never on Kids profiles; other profiles inherit the account owner's switch (profiles have no switch of their own).
  u.allowExternalSources = !u.isKids && (ownerAdmin || !!owner.allow_external_sources);
  u.allowTranscode = ownerAdmin || !!owner.allow_transcode;
  u.allowDvr = !u.isKids && (ownerAdmin || !!owner.allow_dvr) && !!r.allow_dvr;
  u.allowRemote = ownerAdmin || owner.allow_remote === undefined || !!owner.allow_remote;
  u.maxStreams = owner.max_streams ?? null;
  u.disabled = u.disabled || !!owner.disabled;
  u.ownerName = owner.display_name;
  // Tags: blocked by either list, allowed only by both. The owner's schedule is checked at playback (parental.ts).
  Object.assign(u, combineTags({ blockedTags: u.blockedTags ?? [], allowedTags: u.allowedTags ?? [] }, owner));
}

const DEFAULT_PROFILE_SETTINGS: ProfileSettings = { enabled: true, maxPerAccount: 6, kidsLiveTv: false, kidsDefaultRating: 'PG', kidsHideUnrated: true, kidsHideExplicit: true };
export function profileSettings(): ProfileSettings {
  const s = { ...DEFAULT_PROFILE_SETTINGS, ...(getSettings().profiles ?? {}) };
  s.maxPerAccount = Math.max(1, Math.min(20, Math.round(Number(s.maxPerAccount) || DEFAULT_PROFILE_SETTINGS.maxPerAccount)));
  return s;
}

/** "Owner › Profile" for profiles, the display name otherwise (activity, sessions, stats). */
export const qualifiedName = (u: Pick<User, 'displayName' | 'ownerName' | 'parentUserId'>) =>
  u.parentUserId && u.ownerName ? `${u.ownerName} › ${u.displayName}` : u.displayName;

/** The account (owner) user id of a user or profile. */
const accountIdOf = (u: Pick<User, 'id' | 'parentUserId'>) => u.parentUserId || u.id;

export const userCount = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM users')!.n;

export function getUserRow(id: string): Row {
  const r = db.get('SELECT * FROM users WHERE id = ?', id);
  if (!r) throw notFound('User not found');
  return r;
}
export const getUser = (id: string) => toUser(getUserRow(id));
export function listUsers(): User[] {
  const rows = db.all('SELECT * FROM users ORDER BY is_admin DESC, display_name');
  return rows.map((r) => toUser(r, rows));
}

function validatePin(pin: string) {
  if (!/^\d{4,8}$/.test(pin)) throw badRequest('PIN must be 4-8 digits');
}

/** A display name as typed, at most 40 characters (whole ones: never half an emoji). */
const cutName = (v: unknown) => [...String(v ?? '').trim()].slice(0, 40).join('');

export async function createUser(req: CreateUserRequest): Promise<User> {
  return createUserHashed(req, await hashUserSecrets(req));
}

/** createUser with the secrets already hashed (hashUserSecrets), for callers creating the user inside a transaction. */
export function createUserHashed(req: CreateUserRequest, hashes: UserSecretHashes): User {
  const username = (req.username ?? '').trim();
  if (!/^[\w.@ -]{1,64}$/.test(username)) throw badRequest('Invalid username');
  if (db.get('SELECT 1 FROM users WHERE username = ?', username)) throw conflict('Username already exists');
  if (req.password && req.password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (req.pin) validatePin(req.pin);
  const parental = parentalPatch(req);
  const id = newId();
  // New users start from the server's default request permissions; the legacy `allowRequest4k` flag still grants 4K.
  const base = defaultPermissions();
  if (req.allowRequest4k) Object.assign(base, { movie4k: base.movie4k === 'none' ? 'request' : base.movie4k, show4k: base.show4k === 'none' ? 'request' : base.show4k });
  const perms = normalizePermissions(req.requestPermissions ?? {}, base);
  db.insert('users', {
    id,
    username,
    display_name: cutName(req.displayName) || username,
    password_hash: req.password ? hashes.password_hash ?? null : null,
    pin_hash: req.pin ? hashes.pin_hash ?? null : null,
    pin_length: req.pin ? req.pin.length : null,
    is_admin: !!req.isAdmin,
    max_rating: req.maxContentRating ?? null,
    library_ids: req.libraryIds ? JSON.stringify(req.libraryIds) : null,
    allow_live_tv: req.allowLiveTv ?? true,
    allow_downloads: req.allowDownloads ?? true,
    allow_transcode: req.allowTranscode ?? true,
    allow_dvr: req.allowDvr ?? !!req.isAdmin,
    allow_external_sources: !!req.allowExternalSources,
    allow_request_4k: perms.movie4k !== 'none' || perms.show4k !== 'none',
    request_perms: JSON.stringify(perms),
    request_quotas: req.requestQuotas ? JSON.stringify(normalizeQuotas(req.requestQuotas, defaultQuotas())) : null,
    allow_remote: req.allowRemote ?? true,
    max_streams: req.maxStreams && req.maxStreams > 0 ? Math.min(100, Math.trunc(req.maxStreams)) : null,
    show_on_signin: !!req.showOnSignIn,
    preferences: NEW_USER_PREFS,
    created_at: nowIso(),
    ...parental,
  });
  return getUser(id);
}

export async function updateUser(id: string, req: UpdateUserRequest, actorId: string): Promise<User> {
  // Same rules as createUser, checked before the (slow) hashing.
  if (req.password != null && typeof req.password !== 'string') throw badRequest('Password must be a string');
  if (req.password && req.password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (req.pin) validatePin(req.pin);
  const parental = parentalPatch(req);
  const hashes = await hashUserSecrets(req);
  const cur = getUserRow(id);
  if (cur.parent_user_id && (req.isAdmin || req.password || req.username !== undefined)) throw badRequest('Profiles cannot be administrators, have a password or a username; edit them under the owner\'s profiles');
  const patch: Row = {};
  if (req.username !== undefined) {
    const u = String(req.username ?? '').trim();
    if (!/^[\w.@ -]{1,64}$/.test(u)) throw badRequest('Invalid username');
    if (db.get('SELECT 1 FROM users WHERE username = ? AND id != ?', u, id)) throw conflict('Username already exists');
    patch.username = u;
  }
  if (req.displayName !== undefined) patch.display_name = cutName(req.displayName) || cur.username;
  if (req.password !== undefined) patch.password_hash = hashes.password_hash ?? null;
  if (req.pin !== undefined) {
    if (req.pin) validatePin(req.pin);
    patch.pin_hash = hashes.pin_hash ?? null;
    patch.pin_length = req.pin ? req.pin.length : null;
  }
  if (req.isAdmin !== undefined) {
    if (!req.isAdmin && cur.is_admin && adminCount() <= 1) throw badRequest('Cannot remove the last administrator');
    if (!req.isAdmin && id === actorId) throw badRequest('You cannot remove your own admin rights');
    patch.is_admin = req.isAdmin;
  }
  if (req.maxContentRating !== undefined) patch.max_rating = req.maxContentRating || null;
  if (req.libraryIds !== undefined) patch.library_ids = req.libraryIds ? JSON.stringify(req.libraryIds) : null;
  for (const [k, col] of [['allowLiveTv', 'allow_live_tv'], ['allowDownloads', 'allow_downloads'], ['allowTranscode', 'allow_transcode'], ['allowDvr', 'allow_dvr'], ['allowRequest4k', 'allow_request_4k'], ['allowRemote', 'allow_remote'], ['allowExternalSources', 'allow_external_sources'], ['disabled', 'disabled'], ['showOnSignIn', 'show_on_signin']] as const) {
    if ((req as any)[k] !== undefined) patch[col] = !!(req as any)[k];
  }
  if (req.maxStreams !== undefined) patch.max_streams = req.maxStreams && req.maxStreams > 0 ? Math.min(100, Math.trunc(req.maxStreams)) : null;
  Object.assign(patch, requestPermsPatch(cur, req));
  Object.assign(patch, parental);
  if (patch.disabled && id === actorId) throw badRequest('You cannot disable yourself');
  // An empty password removes it (passwordless sign-in, see passwordlessAllowed), which administrators never get.
  const adminAfter = patch.is_admin !== undefined ? !!patch.is_admin : !!cur.is_admin;
  if (req.password !== undefined && !req.password && adminAfter && !cur.oidc_sub) throw badRequest('Administrators must keep a password');
  // A password reset is account recovery: a PIN someone else set must not keep working (unless one is set with it).
  if (patch.password_hash !== undefined && req.pin === undefined) Object.assign(patch, { pin_hash: null, pin_length: null });
  const permsBefore = !cur.parent_user_id && (patch.request_perms !== undefined || patch.is_admin !== undefined) ? ownerPermissions(cur) : null;
  db.update('users', id, patch);
  if (permsBefore) capProfilesToOwner(id, permsBefore);
  // Library access and rating caps bound what music a person (and, through the owner, their profiles) may hear.
  if (patch.library_ids !== undefined || patch.max_rating !== undefined || patch.is_admin !== undefined || patch.blocked_tags !== undefined || patch.allowed_tags !== undefined) invalidateAllowed();
  if (patch.pin_hash !== undefined) clearFailures(`p:${id}`);
  if (patch.disabled || patch.password_hash !== undefined) {
    // Signs the account out everywhere, including its profiles' sessions.
    db.run('DELETE FROM devices WHERE user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', id, id);
    // API keys too: a key made from a stolen session must not outlive the reset.
    db.run('DELETE FROM api_keys WHERE user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', id, id);
    qcRevoke(id);
  }
  return getUser(id);
}

/** Columns for a permissions/quotas change. Old clients that only send `allowRequest4k` toggle the 4K permissions. */
export function requestPermsPatch(cur: Row, req: Pick<UpdateUserRequest, 'requestPermissions' | 'requestQuotas' | 'allowRequest4k'>): Row {
  const patch: Row = {};
  let perms = storedPermissions(cur);
  let changed = false;
  if (req.requestPermissions) {
    perms = normalizePermissions(req.requestPermissions, perms);
    changed = true;
  } else if (req.allowRequest4k !== undefined) {
    const lvl = req.allowRequest4k ? 'request' : 'none';
    perms = { ...perms, movie4k: req.allowRequest4k && perms.movie4k !== 'none' ? perms.movie4k : lvl, show4k: req.allowRequest4k && perms.show4k !== 'none' ? perms.show4k : lvl };
    changed = true;
  }
  if (changed) {
    patch.request_perms = JSON.stringify(perms);
    patch.allow_request_4k = perms.movie4k !== 'none' || perms.show4k !== 'none';
  }
  if (req.requestQuotas !== undefined) patch.request_quotas = req.requestQuotas ? JSON.stringify(normalizeQuotas(req.requestQuotas, defaultQuotas())) : null;
  return patch;
}

const adminCount = () => db.get<{ n: number }>('SELECT COUNT(*) n FROM users WHERE is_admin = 1 AND disabled = 0')!.n;

/**
 * Inside an account/profile delete: the people's playlists (shared ones included, which would otherwise stay public
 * and un-removable; members and user data go with them by cascade), their Made-for-you schedule keys and their last
 * playlist import report (the import records themselves go by cascade with the user row).
 * `ownerSql` is the condition on owner_id (e.g. `= ?`), with its parameters.
 */
export function deleteOwnedPlaylists(ownerSql: string, params: string[]) {
  const ids = db.all<{ id: string }>(`SELECT id FROM users WHERE id ${ownerSql}`, ...params).map((r) => r.id);
  db.run(`DELETE FROM items WHERE type = 'playlist' AND owner_id ${ownerSql}`, ...params);
  // Keys `mfy:<id>:<step>` as a range (';' sorts right after ':'), so no LIKE escaping is needed.
  for (const u of ids) {
    db.run('DELETE FROM settings WHERE key >= ? AND key < ?', `mfy:${u}:`, `mfy:${u};`);
    clearLastJob(u);
  }
}

export function deleteUser(id: string, actorId: string) {
  const cur = getUserRow(id);
  if (id === actorId) throw badRequest('You cannot delete yourself');
  if (cur.is_admin && adminCount() <= 1) throw badRequest('Cannot delete the last administrator');
  removeAccount(id);
}

/**
 * Settings → Delete my account (required by the App Store and Google Play for apps that let people sign up).
 * The account's owner confirms with their password; an account without one (single sign-on) types its username.
 * A profile is removed by its account owner (Settings → Profiles), and the last administrator can't leave the
 * server without anyone to run it.
 */
export async function deleteOwnAccount(id: string, confirm: { password?: string; username?: string }) {
  const cur = getUserRow(id);
  if (cur.parent_user_id) throw badRequest('Profiles are removed by the account owner, in Settings, Profiles.');
  if (cur.is_admin && adminCount() <= 1) throw badRequest('You are the only administrator. Make someone else an administrator first, or uninstall the server to remove everything.');
  if (cur.password_hash) {
    if (!confirm.password || !(await confirmSecret(id, () => verifySecret(confirm.password!, cur.password_hash)))) throw badRequest('That password is not correct.');
  } else if ((confirm.username ?? '').trim().toLowerCase() !== String(cur.username).toLowerCase()) {
    throw badRequest('Type your username to confirm.');
  }
  removeAccount(id);
}

function removeAccount(id: string) {
  // Deleting an account deletes its profiles (also enforced by the foreign key).
  db.tx(() => {
    // Series rules and still-scheduled recordings of the account and its profiles (finished recordings stay).
    const members = 'SELECT id FROM users WHERE id = ? OR parent_user_id = ?';
    db.run(`DELETE FROM recording_rules WHERE created_by IN (${members})`, id, id);
    db.run(`UPDATE recordings SET status = 'cancelled' WHERE status = 'scheduled' AND created_by IN (${members})`, id, id);
    deleteOwnedPlaylists(`IN (${members})`, [id, id]);
    db.run('DELETE FROM users WHERE parent_user_id = ?', id);
    db.run('DELETE FROM users WHERE id = ?', id);
  });
  qcRevoke(id);
}

/** Cap on a user's stored preferences (serialized JSON, characters). */
export const MAX_PREFERENCES_BYTES = 64 * 1024;

/* -------------------------- recent sign-ins -------------------------- */

/** How long a sign-in made on a device stands in for a password the account doesn't have (secretConfirmed). */
export const RECENT_SIGN_IN_MS = 10 * 60_000;
export type SignInMethod = 'password' | 'pin' | 'passwordless' | 'sso';
/**
 * Sessions started by entering a credential, or by single sign-on, keyed by device row, for RECENT_SIGN_IN_MS. Not a
 * session approved from another device (link codes), a profile switch, an invite or first-run setup. In memory: a
 * restart only means signing in again before setting a first password.
 */
const recentSignIns = new Map<string, { method: SignInMethod; at: number }>();

function recentSignIn(row: Row, deviceRowId: string | undefined): boolean {
  const s = deviceRowId ? recentSignIns.get(deviceRowId) : undefined;
  if (!s || Date.now() - s.at > RECENT_SIGN_IN_MS) return false;
  // An SSO account is its provider's: only a sign-in there proves the person is the owner.
  return row.oidc_sub ? s.method === 'sso' : true;
}

function freshSignInRequired(row: Row): HttpError {
  return new HttpError(403, row.oidc_sub
    ? 'Sign out, sign in again with single sign-on, then try again within 10 minutes'
    : 'Sign out and sign in again on this device, then try again within 10 minutes', 'fresh_sign_in_required');
}

/**
 * May this session set or change a sign-in secret (password, PIN, two-step sign-in)? With a password: the current one,
 * or, for an SSO account, a single sign-on made on this device in the last 10 minutes (so the owner can replace a
 * password they don't know). Without one (single sign-on only, or a passwordless home profile) there is nothing to
 * type, so a stolen session could plant a secret and lock the owner out: a sign-in made on this device a moment ago
 * is needed instead. An administrator can still reset it from Settings → Users.
 */
async function secretConfirmed(row: Row, currentPassword: unknown, deviceRowId: string | undefined): Promise<boolean> {
  if (row.password_hash && !(row.oidc_sub && recentSignIn(row, deviceRowId))) {
    return confirmSecret(row.id, () => verifySecret(typeof currentPassword === 'string' ? currentPassword : '', row.password_hash));
  }
  return recentSignIn(row, deviceRowId);
}

/** `keepDeviceRowId`: the session making the change, which stays signed in when the password changes. */
export async function updateMe(userId: string, req: UpdateMeRequest, keepDeviceRowId?: string): Promise<User> {
  const before = getUserRow(userId);
  // A new password or PIN needs the current password: a stolen session must not plant a sign-in secret of its own.
  // Without a password, a sign-in made on this device a moment ago stands in for it (secretConfirmed).
  const changesSecret = req.password !== undefined || req.pin !== undefined;
  const currentOk = changesSecret ? await secretConfirmed(before, req.currentPassword, keepDeviceRowId) : true;
  const hashes = await hashUserSecrets(req);
  const cur = getUserRow(userId);
  // Profiles have no password; their name and PIN are managed by the account owner (Settings → Profiles).
  if (cur.parent_user_id && (req.password !== undefined || req.pin !== undefined || req.displayName !== undefined)) {
    throw new HttpError(403, 'Ask the account owner to change this profile\'s name or PIN', 'profile_session');
  }
  const patch: Row = {};
  if (req.displayName !== undefined) patch.display_name = cutName(req.displayName) || cur.username;
  if (changesSecret && !before.password_hash && !currentOk) throw freshSignInRequired(before);
  if (req.password !== undefined) {
    // Checked against the hash read before the awaits; a password changed meanwhile must be re-entered.
    if (cur.password_hash && (!currentOk || cur.password_hash !== before.password_hash)) throw forbidden('Current password is incorrect');
    if (req.password && req.password.length < 8) throw badRequest('Password must be at least 8 characters');
    if (!req.password && cur.is_admin && !cur.oidc_sub) throw badRequest('Administrators must keep a password');
    patch.password_hash = hashes.password_hash ?? null;
    // The PIN is a sign-in secret too (sign-in screen, profile switch): one planted from a stolen session must not
    // outlive the password change that is meant to end it. A PIN sent with the new password is kept.
    if (req.pin === undefined) Object.assign(patch, { pin_hash: null, pin_length: null });
  }
  if (req.pin !== undefined) {
    if (cur.password_hash && (!currentOk || cur.password_hash !== before.password_hash)) throw new HttpError(403, 'Enter your current password to change your PIN', 'current_password_required');
    if (req.pin) validatePin(req.pin);
    patch.pin_hash = hashes.pin_hash ?? null;
    patch.pin_length = req.pin ? req.pin.length : null;
  }
  if (req.avatarId !== undefined) {
    if (req.avatarId !== null && !isBuiltinAvatar(req.avatarId)) throw badRequest('Unknown avatar');
    patch.avatar_builtin = req.avatarId;
    if (req.avatarId) patch.avatar = null;
  }
  if (req.profileColor !== undefined) {
    if (req.profileColor !== null && !/^#[0-9a-f]{6}$/i.test(req.profileColor)) throw badRequest('Colour must be a #rrggbb value');
    patch.profile_color = req.profileColor;
  }
  if (req.preferences !== undefined && req.preferences !== null) {
    if (typeof req.preferences !== 'object' || Array.isArray(req.preferences)) throw badRequest('preferences must be an object');
    const prefs = mergePrefs(parseJson<Partial<UserPreferences>>(cur.preferences, {}), req.preferences, { kids: !!cur.profile_kids });
    if (prefs.themeId && !getBranding().themes.some((t) => t.id === prefs.themeId)) prefs.themeId = null;
    const json = JSON.stringify(prefs);
    // Parsed on every authenticated request (toUser): keep it small. A blob already over the cap may still shrink.
    if (json.length > MAX_PREFERENCES_BYTES && json.length > String(cur.preferences ?? '').length) {
      throw new HttpError(400, `Preferences are too large (over ${MAX_PREFERENCES_BYTES / 1024} KB)`, 'preferences_too_large');
    }
    patch.preferences = json;
  }
  db.update('users', userId, patch);
  if (patch.pin_hash !== undefined) clearFailures(`p:${userId}`);
  if (patch.password_hash !== undefined) {
    // A new password signs every other device out (the account's profiles included), like an admin reset does,
    // so a stolen session doesn't outlive the password change.
    db.run('DELETE FROM devices WHERE id != ? AND user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', keepDeviceRowId ?? '', userId, userId);
    db.run('DELETE FROM api_keys WHERE user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', userId, userId);
    qcRevoke(userId);
    logActivity('user.password', `${cur.display_name} changed their password; other devices were signed out and API keys revoked`, { userId });
  }
  return getUser(userId);
}

/* ----------------------------- sessions ---------------------------- */

export interface AuthContext {
  user: User;
  deviceRowId: string;
  device: DeviceInfo;
  /**
   * The token the server puts in media URLs (`?token=` on HLS, trickplay, fonts, plugin pages…): never the device's
   * long-lived session token or an API key, but a signed token that expires and dies with the session.
   */
  token: string;
  /** Signed in with such a URL token: enough to stream, never to change credentials or run the server (http.ts). */
  viaUrlToken?: boolean;
  /** Media only, no JSON answers (http.ts authHook): a token in the address (`?token=`), or a media token anywhere. */
  inAddress?: boolean;
}

const PLATFORMS: Platform[] = ['web', 'ios', 'android', 'tvos', 'androidtv', 'roku', 'other'];

export function normDevice(d: Partial<DeviceInfo>): DeviceInfo {
  return {
    deviceId: String(d.deviceId || newId()).slice(0, 128),
    deviceName: String(d.deviceName || 'Unknown device').slice(0, 128),
    platform: PLATFORMS.includes(d.platform as Platform) ? (d.platform as Platform) : 'other',
    appVersion: d.appVersion ? String(d.appVersion).slice(0, 32) : undefined,
  };
}

export function issueToken(userId: string, device: Partial<DeviceInfo>, remoteAddr?: string, opts: { switched?: boolean; signedInWith?: SignInMethod } = {}): AuthResponse {
  const user = getUser(userId);
  if (user.disabled) throw forbidden('This account is disabled');
  const d = normDevice(device);
  const token = newToken();
  const now = nowIso();
  // One token per (user, deviceId): replace the previous one.
  db.run('DELETE FROM devices WHERE user_id = ? AND device_id = ?', userId, d.deviceId);
  const rowId = newId();
  db.insert('devices', {
    id: rowId, token_hash: sha256(token), user_id: userId, device_id: d.deviceId, device_name: d.deviceName,
    platform: d.platform, app_version: d.appVersion ?? null, remote_addr: remoteAddr ?? null, created_at: now, last_seen_at: now,
  });
  if (opts.signedInWith) {
    for (const [k, v] of recentSignIns) if (Date.now() - v.at > RECENT_SIGN_IN_MS) recentSignIns.delete(k);
    recentSignIns.set(rowId, { method: opts.signedInWith, at: Date.now() });
  }
  db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', now, userId);
  const name = qualifiedName(user);
  if (opts.switched) logActivity('user.profile', `${name} is now watching on ${d.deviceName}`, { userId, userName: name });
  else logActivity('user.login', `${name} signed in on ${d.deviceName} (${d.platform})`, { userId, userName: name });
  bus.emit('user.login', { user, device: d });
  return { token, user };
}

const lastTouch = new Map<string, number>();

export function authenticate(token: string | undefined | null): AuthContext | null {
  if (!token) return null;
  if (token.startsWith(API_URL_TOKEN_PREFIX)) return authenticateApiUrlToken(token);
  if (token.startsWith(DEVICE_URL_TOKEN_PREFIX)) return authenticateDeviceUrlToken(token);
  return deviceContext(sha256(token), 'd.token_hash');
}

// Tickets are single-use and bound to both the device session and the requested operation.
const tickets = new Map<string, { device: string; account: string; purpose: string; expires: number }>();
/** Live tickets per account (its profiles included), so one account can't use up the server-wide pool. */
export const TICKETS_PER_ACCOUNT = 64;
export function issueDeviceTicket(ctx: AuthContext, purpose: string): string {
  if (ctx.viaUrlToken || ctx.deviceRowId.startsWith('apikey:')) throw forbidden('Device sign-in required');
  const now = Date.now();
  for (const [id, value] of tickets) {
    if (value.expires > now) break;
    tickets.delete(id);
  }
  const account = accountIdOf(ctx.user);
  let mine = 0;
  for (const t of tickets.values()) if (t.account === account) mine++;
  if (tickets.size >= 4096 || mine >= TICKETS_PER_ACCOUNT) throw new HttpError(429, 'Too many pending tickets', 'rate_limited');
  const ticket = newToken();
  tickets.set(ticket, { device: ctx.deviceRowId, account, purpose, expires: now + 30_000 });
  return ticket;
}

export function consumeDeviceTicket(ticket: unknown, purpose: string): AuthContext | null {
  if (typeof ticket !== 'string') return null;
  const value = tickets.get(ticket);
  if (!value || value.purpose !== purpose) return null;
  tickets.delete(ticket);
  return value.expires > Date.now() ? currentDeviceSession(value.device) : null;
}

export const currentDeviceSession = (id: string) => deviceContext(id, 'd.id');
/**
 * The app's version, sent with every request (X-Kinora-Version): kept on the device so Admin → Devices and the
 * sessions show the version running now, not the one it signed in with (an app updates without signing in again).
 * Session tokens in a header only; written only when it changes.
 */
export function noteAppVersion(ctx: AuthContext, header: string | undefined): void {
  if (!header || !ctx.deviceRowId || ctx.viaUrlToken || !ctx.device) return;
  const v = header.trim();
  if (v === '0' || v === ctx.device.appVersion || !/^[0-9A-Za-z.+-]{1,32}$/.test(v)) return;
  db.run('UPDATE devices SET app_version = ? WHERE id = ?', v, ctx.deviceRowId);
  ctx.device = { ...ctx.device, appVersion: v };
}


function deviceContext(key: string, column: 'd.token_hash' | 'd.id', incomingToken?: string): AuthContext | null {
  const row = db.get(
    `SELECT d.id did, d.device_id, d.device_name, d.platform, d.app_version, d.last_seen_at dlast, u.*
     FROM devices d JOIN users u ON u.id = d.user_id WHERE ${column} = ?`, key);
  if (!row || row.disabled) return null;
  const user = toUser(row);
  if (user.disabled) return null;
  const timeoutDays = getSettings().sessionTimeoutDays;
  if (timeoutDays > 0 && Date.parse(row.dlast) < Date.now() - timeoutDays * 86400000) {
    db.run('DELETE FROM devices WHERE id = ?', row.did);
    return null;
  }
  // Throttle last-seen writes to once a minute per device.
  const t = lastTouch.get(row.did) ?? 0;
  if (Date.now() - t > 60000) {
    lastTouch.set(row.did, Date.now());
    const now = nowIso();
    db.run('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, row.did);
    db.run('UPDATE users SET last_seen_at = ? WHERE id = ?', now, row.id);
  }
  return {
    user,
    deviceRowId: row.did,
    token: incomingToken ?? deviceUrlToken(row.did),
    ...(incomingToken ? { viaUrlToken: true } : {}),
    device: { deviceId: row.device_id, deviceName: row.device_name, platform: row.platform, appVersion: row.app_version ?? undefined },
  };
}

/*
 * URL tokens for device sessions: `mmd_<deviceRowId>.<expiry (unix s, base36)>.<HMAC>`, like the API-key ones below.
 * Media URLs end up in proxy logs, Cast receivers and browser history; these expire after a day and stop working as
 * soon as the device signs out, and they can't be used to change a password, PIN or 2FA.
 */
const DEVICE_URL_TOKEN_PREFIX = 'mmd_';
/** How long past its day a URL token keeps working while in use, and how long "in use" may pause. */
const URL_TOKEN_MAX_EXTENSION_MS = 6 * 24 * 3600_000;
const URL_TOKEN_IDLE_MS = 15 * 60_000;
export function deviceUrlToken(deviceRowId: string, now = Date.now()): string {
  const body = `${deviceRowId}.${Math.floor((now + API_URL_TOKEN_TTL_MS) / 1000).toString(36)}`;
  return `${DEVICE_URL_TOKEN_PREFIX}${body}.${urlTokenSig(`d:${body}`)}`;
}
function authenticateDeviceUrlToken(token: string): AuthContext | null {
  const m = /^mmd_([^.]{1,64})\.([0-9a-z]{1,10})\.([\w-]{43})$/.exec(token);
  if (!m) return null;
  const expected = Buffer.from(urlTokenSig(`d:${m[1]}.${m[2]}`));
  if (!crypto.timingSafeEqual(expected, Buffer.from(m[3]))) return null;
  const exp = parseInt(m[2], 36) * 1000;
  if (exp < Date.now()) {
    // A stream that plays on (live TV for a day, a long playlist) keeps reloading the URL it started with: past the
    // day, the token still works while the device keeps using it (seen in the last 15 minutes), up to a week.
    // A copied URL that sits unused stops working after a day.
    const last = db.get<{ last_seen_at: string }>('SELECT last_seen_at FROM devices WHERE id = ?', m[1])?.last_seen_at;
    if (Date.now() > exp + URL_TOKEN_MAX_EXTENSION_MS || !last || Date.now() - Date.parse(last) > URL_TOKEN_IDLE_MS) return null;
  }
  return deviceContext(m[1], 'd.id', token);
}

/*
 * Lockouts: 5 failures → 15 minutes. Keys: `u:<username>@<address>` (wrong passwords, per account and client address, so
 * nobody can lock the real owner out from elsewhere), `u:<username>` (wrong two-step codes from every address together:
 * they need the right password first) and `p:<userId>` (PIN, per profile: a 4-digit PIN has too few values to allow 5
 * tries per address). The PIN budget is shared by every way of entering a PIN (sign-in screen here, profile switching in
 * profiles.ts), so each path can't be guessed against separately.
 */
const failures = new Map<string, Failure>();
/** Wrong two-step codes for one account from all clients together before it locks for everyone (15 minutes). */
const ACCOUNT_WIDE_FAILURES = 50;
/** Attempts still being checked count as failures until they finish (the hash compare runs off-thread). */
const pending = new Pending();
function assertNotLocked(key: string, ip?: string, error?: (minutes: number, seconds: number) => Error, limit = 5) {
  const f = failures.get(key);
  const live = f && f.until > Date.now() ? f.n : 0;
  if (live + pending.count(key) >= limit) {
    securityEvent('AUTH_LOCKED', ip, { account: key });
    const seconds = Math.ceil(((live ? f!.until : Date.now() + 15 * 60000) - Date.now()) / 1000);
    const minutes = Math.ceil(seconds / 60);
    // Code `account_locked` (+ retryAfter seconds): clients show it in the interface language.
    throw error ? error(minutes, seconds) : retryLater(429, `Too many failed attempts. Try again in ${minutes} minute(s).`, 'account_locked', seconds);
  }
}
function recordFailure(key: string) {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) {
    sweepExpired(failures);
    failures.set(key, { n: 1, until: Date.now() + 15 * 60000 });
  } else f.n++;
}
const clearFailures = (key: string) => failures.delete(key);
/**
 * A signed-in user confirming with their current password or a two-step code (change password or PIN, delete the
 * account, turn two-step sign-in off): 5 wrong tries lock it for 15 minutes, as at sign-in, so a stolen session can't
 * guess its way to the password.
 */
export async function confirmSecret(userId: string, check: () => Promise<boolean>): Promise<boolean> {
  const key = `c:${userId}`;
  assertNotLocked(key);
  const ok = await pending.run(key, check);
  if (ok) clearFailures(key);
  else recordFailure(key);
  return ok;
}
/** The shared sign-in lockout, for the other PIN entry points (profiles.ts). */
export const signInLockout = { assertNotLocked, recordFailure, clear: clearFailures, pending, pinKey: (userId: string) => `p:${userId}` };
/** Tests only. */
export const _resetSignInLockouts = () => failures.clear();

/**
 * Accounts that may sign in without any secret: Plex-Home style kids/family profiles only.
 * Never administrators, never SSO-created accounts.
 */
let dummy: Promise<string> | null = null;
/** A hash nobody's password matches: compared when there is no account, so the answer takes as long. */
export const dummyHash = () => (dummy ??= hashSecret(crypto.randomBytes(16).toString('hex')).catch((e) => {
  dummy = null; // the next sign-in tries again
  throw e;
}));

const passwordlessAllowed = (r: Row) => !r.parent_user_id && !r.password_hash && !r.pin_hash && !r.is_admin && !r.oidc_sub && getSettings().allowPasswordlessProfiles;

/** The longest name an account can have (createUserHashed, updateUser). */
export const MAX_USERNAME = 64;

/**
 * Whether what a sign-in was checked against still holds: a check takes a moment, and what has changed in that moment counts.
 */
export function stillHolds(checked: Row, secret: 'password_hash' | 'pin_hash'): boolean {
  const now = db.get('SELECT password_hash, pin_hash, totp_enabled, totp_secret FROM users WHERE id = ?', checked.id);
  return !!now && [secret, 'totp_enabled', 'totp_secret'].every((k) => now[k] === checked[k]);
}

const wrongPassword = () => new HttpError(401, 'Invalid username or password', 'invalid_credentials');

export async function login(username: string, password: string, device: Partial<DeviceInfo>, remoteAddr?: string, totpCode?: string, lanTrusted = true): Promise<AuthResponse> {
  // Request bodies are untyped JSON: anything but a string is a malformed request, not a failed sign-in.
  if ((username != null && typeof username !== 'string') || (password != null && typeof password !== 'string') || (totpCode != null && typeof totpCode !== 'string')) {
    throw badRequest('username and password must be strings');
  }
  const given = String(username ?? '').trim();
  // Longer than any account's name: refused like every unknown name, but not kept as a lockout key or logged whole.
  const name = given.length > MAX_USERNAME ? '' : given;
  const account = `u:${name.toLowerCase()}`;
  // Wrong passwords lock the account only for the client that sent them (5 tries; the per-address limit in
  // routes/auth.ts covers every account), so someone else can't keep the real owner locked out (owner, 2026-12-11).
  // Wrong two-step codes, which need the right password, still add up across clients (checkSecondFactor).
  const key = `${account}@${limitAddress(remoteAddr)}`;
  assertNotLocked(key, remoteAddr);
  assertNotLocked(account, remoteAddr, undefined, ACCOUNT_WIDE_FAILURES);
  const row = await pending.run(key, async () => {
    const nobody = await dummyHash(); // for every name, before anything depends on it
    const row = db.get('SELECT * FROM users WHERE username = ?', name);
    // Passwordless accounts are home-network profiles: from anywhere else they can't be entered with no secret.
    const free = !!row && !password && passwordlessAllowed(row) && lanTrusted && isLocalAddress(remoteAddr);
    // Else always exactly one compare, whatever the name.
    const ok = free || (await verifySecret(password ?? '', row?.password_hash || nobody) && !!row?.password_hash);
    if (!row || !ok) {
      if (name === given) recordFailure(key);
      logActivity('user.login.failed', `Failed sign-in for "${given.slice(0, MAX_USERNAME)}" from ${remoteAddr ?? 'unknown'}`, { severity: 'warning' });
      securityEvent('AUTH_FAIL', remoteAddr, { user: given, reason: 'password' });
      // Own code so clients can say it in the user's language (the message stays English, like every server error).
      throw wrongPassword();
    }
    await checkSecondFactor(row, totpCode, key, remoteAddr, account);
    return row;
  });
  if (!stillHolds(row, 'password_hash')) throw wrongPassword();
  clearFailures(key);
  securityEvent('AUTH_OK', remoteAddr, { user: row.username });
  return issueToken(row.id, device, remoteAddr, { signedInWith: row.password_hash ? 'password' : 'passwordless' });
}

/** Second factor for accounts with TOTP enabled. Throws 401 `totp_required` when no code was sent. */
async function checkSecondFactor(row: Row, code: string | undefined, key: string, ip?: string, accountKey?: string) {
  if (!row.totp_enabled) return;
  if (!code) throw new HttpError(401, 'Enter the 6-digit code from your authenticator app', 'totp_required');
  if (row.totp_secret && acceptTotp(row.id, row.totp_secret, code)) return;
  // Recovery codes are single-use.
  const codes = parseJson<string[]>(row.recovery_codes, []);
  const norm = String(code).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  let hit: string | undefined;
  for (const h of codes) if (await verifySecret(norm, h)) { hit = h; break; }
  // Re-read after the awaits: a code used meanwhile by a concurrent sign-in is gone.
  const fresh = hit ? parseJson<string[]>(db.get('SELECT recovery_codes FROM users WHERE id = ?', row.id)?.recovery_codes, []) : [];
  const idx = hit ? fresh.indexOf(hit) : -1;
  if (idx >= 0) {
    fresh.splice(idx, 1);
    db.run('UPDATE users SET recovery_codes = ? WHERE id = ?', JSON.stringify(fresh), row.id);
    logActivity('user.2fa', `${row.display_name} used a recovery code (${fresh.length} left)`, { userId: row.id, severity: 'warning' });
    return;
  }
  recordFailure(key);
  if (accountKey) recordFailure(accountKey);
  securityEvent('AUTH_FAIL', ip, { user: row.username, reason: 'totp' });
  throw new HttpError(401, 'That code is not valid', 'totp_invalid');
}

/* ------------------------------ two-factor --------------------------- */

/**
 * Replay protection: the last time step whose code each user had accepted. A code is only accepted for a later step,
 * so one seen (shoulder-surfed, phished, logged) can't be used again within its ±30 s window. In memory: the server is
 * a single process, and after a restart the window has long passed.
 */
const lastTotpStep = new Map<string, number>();

/** The time step (current, or one either side for clock drift) whose code matches, or null. */
function totpStep(secretB32: string, code: string, at = Date.now()): number | null {
  const c = String(code ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secretB32);
  const counter = Math.floor(at / 1000 / 30);
  let hit: number | null = null;
  // Check every candidate (no early exit), and prefer the latest matching step.
  for (const d of [-1, 0, 1]) if (crypto.timingSafeEqual(Buffer.from(hotp(key, counter + d)), Buffer.from(c))) hit = counter + d;
  return hit;
}

/** Verify a TOTP code and consume its time step (synchronous: no await between the check and the write). */
function acceptTotp(userId: string, secretB32: string, code: string): boolean {
  const step = totpStep(secretB32, code);
  if (step === null) return false;
  const last = lastTotpStep.get(userId);
  if (last !== undefined && step <= last) return false;
  lastTotpStep.set(userId, step);
  return true;
}

export function totpSetup(userId: string): TotpSetup {
  const row = getUserRow(userId);
  if (row.totp_enabled) throw badRequest('Two-factor authentication is already on');
  const secret = newTotpSecret();
  db.run('UPDATE users SET totp_secret = ? WHERE id = ?', secret, userId);
  return { secret, otpauthUrl: otpauthUrl(secret, row.username, getBranding().serverName || 'Vibe') };
}

export async function totpEnable(userId: string, code: string, currentPassword?: string, deviceRowId?: string): Promise<TotpEnabled> {
  // Like a new password or PIN: a stolen session must not plant a second factor of its own and lock the owner out.
  const before = getUserRow(userId);
  if (!before.password_hash) {
    if (!recentSignIn(before, deviceRowId)) throw freshSignInRequired(before);
  } else if (!(before.oidc_sub && recentSignIn(before, deviceRowId))) {
    if (typeof currentPassword !== 'string' || !currentPassword) throw new HttpError(403, 'Enter your current password to turn on two-step sign-in', 'current_password_required');
    if (!(await secretConfirmed(before, currentPassword, deviceRowId))) throw forbidden('Current password is incorrect');
  }
  const row = getUserRow(userId);
  if (!row.totp_secret) throw badRequest('Start two-factor setup first');
  if (!acceptTotp(userId, row.totp_secret, code)) throw badRequest('That code is not valid. Check the time on your phone and try again.');
  const recoveryCodes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex'));
  const hashed = await Promise.all(recoveryCodes.map((c) => hashSecret(c)));
  db.run('UPDATE users SET totp_enabled = 1, recovery_codes = ? WHERE id = ?', JSON.stringify(hashed), userId);
  logActivity('user.2fa', `${row.display_name} turned on two-factor authentication`, { userId });
  return { recoveryCodes: recoveryCodes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
}

export async function totpDisable(userId: string, code: string, actorIsAdmin = false) {
  const row = getUserRow(userId);
  if (!row.totp_enabled) return;
  if (!actorIsAdmin) {
    // An authenticator or a recovery code, as at sign-in, with the same lockout as confirmSecret (checkSecondFactor
    // counts the wrong codes itself).
    const key = `c:${userId}`;
    assertNotLocked(key);
    try {
      await pending.run(key, () => checkSecondFactor(row, String(code ?? ''), key));
    } catch {
      throw badRequest('That code is not valid');
    }
    clearFailures(key);
  }
  db.run("UPDATE users SET totp_enabled = 0, totp_secret = NULL, recovery_codes = '[]' WHERE id = ?", userId);
  logActivity('user.2fa', `Two-factor authentication turned off for ${row.display_name}`, { userId, severity: 'warning' });
}

/* -------------------------------- API keys --------------------------- */

export function listApiKeys(userId: string): ApiKey[] {
  return db.all('SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC', userId)
    .map((r) => ({ id: r.id, name: r.name, prefix: r.prefix, createdAt: r.created_at, lastUsedAt: r.last_used_at ?? null }));
}

export function createApiKey(userId: string, name: string): CreatedApiKey {
  if (typeof name !== 'string' || !name.trim()) throw badRequest('Give the key a name');
  if (db.get<{ n: number }>('SELECT COUNT(*) n FROM api_keys WHERE user_id = ?', userId)!.n >= 50) throw badRequest('Too many API keys');
  const key = `mmk_${newToken()}`;
  const id = newId();
  const now = nowIso();
  db.insert('api_keys', { id, user_id: userId, name: name.trim().slice(0, 80), key_hash: sha256(key), prefix: key.slice(0, 10), created_at: now });
  logActivity('apikey', `API key "${name.trim()}" created`, { userId });
  return { id, name: name.trim().slice(0, 80), prefix: key.slice(0, 10), createdAt: now, lastUsedAt: null, key };
}

export function deleteApiKey(userId: string, id: string, isAdmin: boolean) {
  const r = db.get('SELECT user_id FROM api_keys WHERE id = ?', id);
  if (!r) throw notFound('API key not found');
  if (r.user_id !== userId && !isAdmin) throw forbidden();
  db.run('DELETE FROM api_keys WHERE id = ?', id);
}

/** Authenticate an `X-Api-Key` (acts as the key's owner, from a virtual "API" device). */
export function authenticateApiKey(key: string | null | undefined): AuthContext | null {
  if (!key || !key.startsWith('mmk_')) return null;
  const row = db.get('SELECT k.id kid, k.name kname, k.last_used_at klast, u.* FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?', sha256(key));
  return apiKeyContext(row);
}

function apiKeyContext(row: Row | undefined): AuthContext | null {
  if (!row || row.disabled) return null;
  const user = toUser(row);
  if (user.disabled) return null;
  if (!row.klast || Date.now() - Date.parse(row.klast) > 60000) db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', nowIso(), row.kid);
  // `token` ends up in media URLs (`?token=` on HLS, trickplay, subtitles…): never the long-lived key itself, but a
  // signed token naming the key that expires and dies with the key.
  return { user, deviceRowId: `apikey:${row.kid}`, token: apiUrlToken(row.kid), device: { deviceId: `apikey:${row.kid}`, deviceName: `API: ${row.kname}`, platform: 'other' } };
}

/*
 * URL tokens for API-key sessions: `mmu_<keyId>.<expiry (unix s, base36)>.<HMAC>`. Signed with a per-process secret,
 * so a restart invalidates outstanding URLs (clients ask for fresh ones, as after any session change). Long enough for
 * a film with pauses; the key being deleted or its user disabled ends it at once (checked on every use).
 */
const API_URL_TOKEN_PREFIX = 'mmu_';
export const API_URL_TOKEN_TTL_MS = 24 * 3600_000;
const urlTokenSecret = crypto.randomBytes(32);
const urlTokenSig = (body: string) => crypto.createHmac('sha256', urlTokenSecret).update(body).digest('base64url');
export function apiUrlToken(keyId: string, now = Date.now()): string {
  const body = `${keyId}.${Math.floor((now + API_URL_TOKEN_TTL_MS) / 1000).toString(36)}`;
  return `${API_URL_TOKEN_PREFIX}${body}.${urlTokenSig(body)}`;
}
/** A plugin page may call the same plugin for 30 minutes. These credentials are never accepted by authenticate(). */
export function pluginPageTokens(ctx: AuthContext): (pluginId: string) => string {
  if (!ctx.user.isAdmin || ctx.viaUrlToken) throw forbidden('Administrator sign-in required');
  const deadline = Math.floor(Date.now() / 1000) + 30 * 60;
  const body = ctx.deviceRowId + '.' + deadline;
  return pluginId => 'mmp_' + body + '.' + urlTokenSig(JSON.stringify(['plugin', pluginId, body]));
}

function currentApiKeyById(id: string) {
  return apiKeyContext(db.get('SELECT k.id kid, k.name kname, k.last_used_at klast, u.* FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.id = ?', id));
}

/** The session or the API key behind this id as it is now; null: it has ended. */
export const currentSession = (id: string) => (id.startsWith('apikey:') ? currentApiKeyById(id.slice(7)) : currentDeviceSession(id));

export function authenticatePluginPage(token: string | null, pluginId: string): AuthContext | null {
  const match = /^mmp_((?:apikey:)?[A-Za-z0-9_-]{1,64})\.(\d{1,12})\.([\w-]{43})$/.exec(token ?? '');
  if (!match || Number(match[2]) <= Date.now() / 1000) return null;
  const [, id, deadline, signature] = match;
  const expected = urlTokenSig(JSON.stringify(['plugin', pluginId, id + '.' + deadline]));
  if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const ctx = id.startsWith('apikey:') ? currentApiKeyById(id.slice(7)) : currentDeviceSession(id);
  return ctx?.user.isAdmin ? ctx : null;
}

function authenticateApiUrlToken(token: string): AuthContext | null {
  const m = /^mmu_([^.]{1,64})\.([0-9a-z]{1,10})\.([\w-]{43})$/.exec(token);
  if (!m) return null;
  const expected = Buffer.from(urlTokenSig(`${m[1]}.${m[2]}`));
  if (!crypto.timingSafeEqual(expected, Buffer.from(m[3])) || parseInt(m[2], 36) * 1000 < Date.now()) return null;
  const ctx = currentApiKeyById(m[1]);
  return ctx && { ...ctx, token, viaUrlToken: true };
}

/**
 * Whether the public sign-in screen may list users to this client at all: the profile picker is on, the admin lets
 * it show users, and (by default) the client is on the home network. Unauthenticated, so it never lists anyone else.
 */
function signInListAllowed(remoteAddr: string | null | undefined): boolean {
  if (!getBranding().features.profilePicker) return false;
  const s = signInScreenOf(getSettings().signInScreen);
  return s.showUsers && (!s.homeNetworkOnly || isLocalAddress(remoteAddr));
}

/** The public sign-in screen's users: only those an admin opted in ("Show on sign-in screen"). */
export function publicProfiles(remoteAddr?: string | null): PublicProfile[] {
  if (!signInListAllowed(remoteAddr)) return [];
  // Account profiles are entered through their owner's account, never from the server-wide picker.
  return db.all('SELECT * FROM users WHERE disabled = 0 AND parent_user_id IS NULL AND show_on_signin = 1 ORDER BY is_admin DESC, display_name').map((r) => ({
    id: r.id,
    username: r.username,
    displayName: r.display_name,
    avatarUrl: imageUrl(r.avatar),
    hasPin: !!r.pin_hash,
    pinLength: r.pin_hash ? r.pin_length ?? null : null,
    requiresPassword: !r.pin_hash && !passwordlessAllowed(r),
  }));
}

/** Profile-picker sign in: allowed with a PIN, or with nothing if the profile has neither password nor PIN. */
export async function profileLogin(userId: string, pin: string | undefined, device: Partial<DeviceInfo>, remoteAddr?: string, totpCode?: string): Promise<AuthResponse> {
  if (!getBranding().features.profilePicker) throw forbidden('Profile sign-in is disabled');
  if (typeof userId !== 'string' || (pin != null && typeof pin !== 'string') || (totpCode != null && typeof totpCode !== 'string')) throw badRequest('userId and pin must be strings');
  const row = getUserRow(userId);
  if (row.parent_user_id) throw unauthorized('Sign in with the account this profile belongs to');
  // Only users the sign-in screen lists to this client can be entered from it (PIN-only / passwordless sign-in).
  if (!row.show_on_signin || !signInListAllowed(remoteAddr)) throw unauthorized('Sign in with your username and password');
  const key = `p:${userId}`;
  assertNotLocked(key, remoteAddr);
  await pending.run(key, async () => {
    if (row.pin_hash) {
      if (!(await verifySecret(pin ?? '', row.pin_hash))) {
        recordFailure(key);
        logActivity('user.login.failed', `Wrong PIN for ${row.display_name}`, { severity: 'warning' });
        securityEvent('AUTH_FAIL', remoteAddr, { user: row.username, reason: 'pin' });
        // Same code as a wrong PIN when switching profile (clients translate it).
        throw new HttpError(401, 'Incorrect PIN', 'pin_invalid');
      }
    } else if (!passwordlessAllowed(row)) {
      throw unauthorized('This profile requires a password');
    }
    // A PIN never replaces the second factor.
    await checkSecondFactor(row, totpCode, key, remoteAddr);
  });
  if (!stillHolds(row, 'pin_hash')) throw new HttpError(401, 'Incorrect PIN', 'pin_invalid');
  clearFailures(key);
  return issueToken(userId, device, remoteAddr, { signedInWith: row.pin_hash ? 'pin' : 'passwordless' });
}

export function logout(ctx: AuthContext) {
  db.run('DELETE FROM devices WHERE id = ?', ctx.deviceRowId);
  recentSignIns.delete(ctx.deviceRowId);
  // Signing out of a profile signs the whole account out of this device (the owner's session included).
  if (!ctx.deviceRowId.startsWith('apikey:')) {
    const acct = accountIdOf(ctx.user);
    db.run('DELETE FROM devices WHERE device_id = ? AND user_id IN (SELECT id FROM users WHERE id = ? OR parent_user_id = ?)', ctx.device.deviceId, acct, acct);
  }
}

export function listDevices(ctx: AuthContext, all: boolean): Device[] {
  const SEL = `SELECT d.*, u.display_name uname, o.display_name oname FROM devices d JOIN users u ON u.id = d.user_id LEFT JOIN users o ON o.id = u.parent_user_id`;
  // Account owners also see (and can revoke) their profiles' sessions.
  const rows = all && ctx.user.isAdmin
    ? db.all(`${SEL} ORDER BY d.last_seen_at DESC`)
    : ctx.user.parentUserId
      ? db.all(`${SEL} WHERE d.user_id = ? ORDER BY d.last_seen_at DESC`, ctx.user.id)
      : db.all(`${SEL} WHERE d.user_id = ? OR u.parent_user_id = ? ORDER BY d.last_seen_at DESC`, ctx.user.id, ctx.user.id);
  return rows.map((r) => ({
    id: r.id, deviceId: r.device_id, deviceName: r.device_name, platform: r.platform, appVersion: r.app_version,
    userId: r.user_id, userName: r.oname ? `${r.oname} › ${r.uname}` : r.uname, lastSeenAt: r.last_seen_at, current: r.id === ctx.deviceRowId,
  }));
}

export function revokeDevice(ctx: AuthContext, id: string) {
  const r = db.get('SELECT d.user_id, u.parent_user_id FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ?', id);
  if (!r) throw notFound('Device not found');
  const ownersProfile = !ctx.user.parentUserId && r.parent_user_id === ctx.user.id;
  if (r.user_id !== ctx.user.id && !ownersProfile && !ctx.user.isAdmin) throw forbidden();
  db.run('DELETE FROM devices WHERE id = ?', id);
}

/* ---------------------------- link codes --------------------------- */

interface PendingLink {
  code: string;
  pollToken: string;
  device: DeviceInfo;
  expiresAt: number;
  ip?: string | null;
  result?: AuthResponse;
}
const links = new Map<string, PendingLink>();
/** Tests only. */
export const _resetLinks = () => {
  links.clear();
  linkMisses.clear();
};

function sweepLinks() {
  const now = Date.now();
  for (const [k, v] of links) if (v.expiresAt < now - 60000) links.delete(k);
}

/**
 * Anyone can ask for a link code, so pending codes are capped per client address and overall: bounds memory, and
 * keeps the 4-character code space sparse (a full one would also make the uniqueness loop below spin forever).
 */
export const LINK_LIMITS = { perIp: 5, total: 1000 };

export function requestLinkCode(device: Partial<DeviceInfo>, ip?: string | null): LinkCodeResponse {
  if (!getBranding().features.linkCodes) throw forbidden('Device linking is disabled');
  sweepLinks();
  const d = normDevice(device);
  // A device asking again (new code on screen) replaces its earlier, unused code.
  if (device.deviceId) for (const [k, l] of links) if (!l.result && l.device.deviceId === d.deviceId && l.ip === (ip ?? null)) links.delete(k);
  const busy = () => new HttpError(429, 'Too many devices are waiting to be linked. Try again in a few minutes.', 'rate_limited');
  if (links.size >= LINK_LIMITS.total) throw busy();
  // Per address as the sign-in limits count it (an IPv6 client by its /64), or one /64 could fill the whole list.
  if (ip && [...links.values()].filter((l) => l.ip && limitAddress(l.ip) === limitAddress(ip) && !l.result).length >= LINK_LIMITS.perIp) throw busy();
  const used = new Set([...links.values()].map((l) => l.code));
  let code = shortCode(4);
  while (used.has(code)) code = shortCode(4);
  const pending: PendingLink = { code, pollToken: newToken(), device: d, expiresAt: Date.now() + 10 * 60000, ip: ip ?? null };
  links.set(pending.pollToken, pending);
  return { code, pollToken: pending.pollToken, expiresAt: new Date(pending.expiresAt).toISOString() };
}

export function pollLinkCode(pollToken: string): LinkPollResponse {
  const l = links.get(pollToken);
  if (!l || l.expiresAt < Date.now()) {
    if (l && !l.result) links.delete(pollToken);
    if (!l?.result) return { status: 'expired' };
  }
  if (l!.result) {
    links.delete(pollToken);
    return { status: 'linked', token: l!.result.token, user: l!.result.user };
  }
  return { status: 'pending' };
}

/**
 * Wrong link codes (preview or approve) per account and per client address, in a 10-minute window. A code has 4
 * characters (a TV shows it), so endless guessing from a signed-in account would find a waiting TV's code and sign that
 * TV in to the guesser's account. Past the limit even the right code waits for the window to end, as in claimPairing
 * (pairing.ts).
 */
export const LINK_GUESS_LIMITS = { perAccount: 10, perAddress: 30, windowMs: 10 * 60000 };
const linkMisses = new Map<string, Failure>();

/** The code's device still waiting to be linked; a miss counts against the account and the address. */
function waitingLink(ctx: AuthContext, code: string, remoteAddr?: string | null): PendingLink {
  const keys: [string, number][] = [[`link:${accountIdOf(ctx.user)}`, LINK_GUESS_LIMITS.perAccount]];
  if (remoteAddr) keys.push([`link@${limitAddress(remoteAddr)}`, LINK_GUESS_LIMITS.perAddress]);
  const now = Date.now();
  for (const [key, limit] of keys) {
    const f = linkMisses.get(key);
    if (f && f.until > now && f.n >= limit) {
      securityEvent('AUTH_LOCKED', remoteAddr, { account: key });
      throw retryLater(429, 'Too many wrong codes. Wait a few minutes and try again.', 'rate_limited', (f.until - now) / 1000);
    }
  }
  const c = String(code ?? '').trim().toUpperCase();
  const l = [...links.values()].find((x) => x.code === c && x.expiresAt > now && !x.result);
  if (l) return l;
  for (const [key] of keys) {
    const f = linkMisses.get(key);
    if (!f || f.until < now) {
      sweepExpired(linkMisses);
      linkMisses.set(key, { n: 1, until: now + LINK_GUESS_LIMITS.windowMs });
    } else f.n++;
  }
  throw notFound('That code is invalid or has expired');
}

/**
 * What is about to be signed in, shown before approving: a code can arrive in a link someone else sent (/link?code=),
 * so the approver sees the device and where it asked from instead of approving blind.
 */
export function previewLinkCode(ctx: AuthContext, code: string, remoteAddr?: string | null): LinkPreview {
  const l = waitingLink(ctx, code, remoteAddr);
  return {
    deviceName: l.device.deviceName,
    platform: l.device.platform,
    homeNetwork: isLocalAddress(l.ip),
    sameNetwork: !!l.ip && l.ip === (remoteAddr ?? null),
    requestedAt: new Date(l.expiresAt - 10 * 60000).toISOString(),
  };
}

export function approveLinkCode(ctx: AuthContext, code: string, remoteAddr?: string) {
  const l = waitingLink(ctx, code, remoteAddr);
  l.result = issueToken(ctx.user.id, l.device, remoteAddr);
  return { ok: true, deviceName: l.device.deviceName };
}

/** Set or clear a user's avatar (image file already saved on disk). */
export function setAvatar(userId: string, file: string | null): User {
  getUserRow(userId);
  // An uploaded picture replaces a built-in avatar.
  if (file) db.run('UPDATE users SET avatar = ?, avatar_builtin = NULL WHERE id = ?', registerImage(file), userId);
  else db.run('UPDATE users SET avatar = NULL WHERE id = ?', userId);
  return getUser(userId);
}
