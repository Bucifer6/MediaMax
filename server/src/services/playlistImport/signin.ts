import crypto from 'node:crypto';
import type { PlaylistImportSignInError, PlaylistImportSignInStart, PlaylistImportSignInState, PlaylistImportSource, SourcePlaylistData, SourcePlaylistInfo, User } from '@mediamax/shared';
import { badRequest, forbidden, HttpError, notFound } from '../../util/errors.js';
import { trimTrailingSlashes } from '../../util/misc.js';
import { type Conn, UpstreamError } from '../import/common.js';
import type { PlexResource } from '../import/plex.js';
import { plexPins } from '../import/self.js';
import { baseUrl as providerBase, providerFetch, ProviderError } from '../metadata/http.js';
import { getSettings } from '../settings.js';
import { googleDevicePoll, googleDeviceStart, listGoogle, readGoogle } from './google.js';
import { listPlex, readPlex } from './plex.js';
import { listSpotify, readSpotify } from './spotify.js';
import { listTidal, readTidal } from './tidal.js';
import { youTubeVideoTracks } from './youtube.js';

/**
 * Playlist import sessions: a user signs in to their OWN Spotify / Tidal / Google / Plex account, lists their
 * playlists and reads the ones they tick. Link and file imports use the same sessions (openStaticSession).
 *
 * - Tokens are never stored: they live in this process's memory, in the session, which is dropped when the import ends
 *   (endSession) or after 30 minutes, whichever is first. Refresh tokens are discarded at once.
 * - A session belongs to the user who opened it. Any other user (or an unknown id) gets 404, so ids can't be probed.
 * - Redirect sign-ins (Spotify, Tidal) use Authorization Code + PKCE (S256). The verifier never leaves the server;
 *   `state` is 256 random bits, single use, valid only for its own service and session, and compared in constant time.
 *   The callback is unauthenticated: `state` alone identifies the session, and the session's user is returned.
 * - At most 3 open sessions per user (all kinds count). Opening a 4th drops the user's oldest one that no running
 *   import uses, sessions that never got signed in first; a session a job reads from is never dropped for this.
 * - A sign-in session ends at 30 minutes even while an import reads from it: its token is wiped, a read under way
 *   stops at its next request to the service, and the import reports the playlists it hadn't read yet as ended.
 *   Only a session without a token (an uploaded file or a pasted link) outlives its 30 minutes while an import reads
 *   from it (a Google Takeout file's video lookups can take longer); the import ends it when it is done.
 */

export type SignInSource = 'spotify' | 'tidal' | 'youtube' | 'plex';
export type SignInStart = PlaylistImportSignInStart;

/** What a signed-in session knows: the access token plus small per-source caches (names from the listing, ids). */
export interface SourceCtx {
  token: string;
  names: Map<string, string>;
  me?: string;
  country?: string;
  likes?: string | null;
  servers?: PlexResource[];
  conns?: Map<string, Conn>;
}

interface Session {
  id: string;
  userId: string;
  source: PlaylistImportSource;
  expires: number;
  timer: NodeJS.Timeout;
  redirect?: { state: string | null; verifier: string | null; redirectUri: string };
  device?: { code: string; interval: number; nextPollAt: number };
  plexPinId?: string;
  ctx: SourceCtx | null;
  error?: string;
  /** The stable reason for `error`, for the client to translate. */
  errorCode?: PlaylistImportSignInError;
  playlists?: SourcePlaylistData[];
  /** Google Takeout files: playlist id → its YouTube video ids, looked up when the import reads the playlist. */
  videoIds?: Map<string, string[]>;
  /** A running import reads from this session (claimSession): it is not evicted to make room. */
  busy?: boolean;
}

const SESSION_TTL_MS = 30 * 60_000;
/** Google Takeout video ids looked up per playlist without an API key (one request each, 250 ms apart: ~10 minutes). */
export const KEYLESS_VIDEO_IDS = 2500;
const MAX_PER_USER = 3;
const LABEL: Record<PlaylistImportSource, string> = { spotify: 'Spotify', tidal: 'Tidal', youtube: 'Google', deezer: 'Deezer', plex: 'Plex', file: 'File' };
const SPOTIFY_SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read';
const TIDAL_SCOPES = 'playlists.read collection.read';
const DENIED = "You didn't allow access";

const sessions = new Map<string, Session>();
let now = () => Date.now();

/** Tests: a fake clock (null restores the real one). */
export function _setNow(fn: (() => number) | null) {
  now = fn ?? (() => Date.now());
}

const random = (bytes: number) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest();
const sameSecret = (a: string, b: string) => crypto.timingSafeEqual(sha256(a), sha256(b));
const clean = (s: unknown) => String(s ?? '').replace(/[^\w .:-]/g, '').slice(0, 80);

function drop(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  clearTimeout(s.timer);
  if (s.plexPinId) plexPins.drop(s.userId, s.plexPinId);
  if (s.ctx) {
    // A read already under way holds this object: with the token gone, its next request to the service is refused.
    s.ctx.token = '';
    s.ctx.servers = undefined;
    s.ctx.conns = undefined;
  }
  s.ctx = null;
  s.redirect = undefined;
  s.device = undefined;
  s.playlists = undefined;
  s.videoIds = undefined;
}

/**
 * The session's 30 minutes are up: dropped. A sign-in (it holds a token) always is; only a token-less file or link
 * session that an import is still reading from gets another 30 minutes.
 */
function expire(id: string) {
  const s = sessions.get(id);
  if (!s) return;
  if (!s.busy || s.ctx || !s.playlists) return drop(id);
  s.expires = now() + SESSION_TTL_MS;
  clearTimeout(s.timer);
  s.timer = arm(id);
}

function arm(id: string): NodeJS.Timeout {
  const timer = setTimeout(() => expire(id), SESSION_TTL_MS);
  timer.unref();
  return timer;
}

function sweep() {
  const t = now();
  for (const [id, s] of sessions) if (s.expires <= t) expire(id);
}

export function assertAllowed(user: User) {
  if (getSettings().playlistImport?.enabled === false) throw forbidden('Playlist import is turned off on this server');
  if (user.isKids) throw forbidden('Kids profiles cannot import playlists');
}

const isLinked = (s: Session) => !!(s.ctx || s.playlists);

/**
 * Reserve a session for the user (before any outbound call, so the per-user cap can't be raced). At the cap, the
 * user's oldest idle session goes (one never signed in before a signed-in or file one); never one a job is using.
 */
function open(user: User, source: PlaylistImportSource, fill: Partial<Session> = {}): Session {
  sweep();
  const mine = [...sessions.values()].filter((s) => s.userId === user.id);
  if (mine.length >= MAX_PER_USER) {
    const idle = mine.filter((s) => !s.busy).sort((a, b) => Number(isLinked(a)) - Number(isLinked(b)) || a.expires - b.expires);
    if (!idle.length) throw new HttpError(429, 'You already have 3 imports open: finish or close one first', 'rate_limited');
    drop(idle[0].id);
  }
  const id = random(32);
  const timer = arm(id);
  const s: Session = { id, userId: user.id, source, expires: now() + SESSION_TTL_MS, timer, ctx: null, ...fill };
  sessions.set(id, s);
  return s;
}

/** The user's own live session; anything else reads as not found. */
function own(user: User, sessionId: string): Session {
  sweep();
  const s = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (!s || s.userId !== user.id) throw notFound('That import has ended: start again');
  return s;
}

const linked = (token: string): SourceCtx => ({ token, names: new Map() });

export function sourcesAvailable(): Record<PlaylistImportSource, boolean> {
  const pi = getSettings().playlistImport;
  return { spotify: !!pi?.spotify?.clientId, tidal: !!pi?.tidal?.clientId, youtube: !!pi?.google?.clientId, deezer: true, plex: true, file: true };
}

/** `<publicUrl or request origin>/api/v1/playlist-import/callback/<source>`, as single sign-on does. */
function redirectUri(origin: string, source: 'spotify' | 'tidal'): string {
  const base = trimTrailingSlashes(getSettings().publicUrl ?? '') || trimTrailingSlashes(String(origin ?? ''));
  let u: URL;
  try {
    u = new URL(base);
  } catch {
    throw badRequest('Set the public address of this server first (Server settings → General → Public URL)');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw badRequest('Set the public address of this server first (Server settings → General → Public URL)');
  return `${base}/api/v1/playlist-import/callback/${source}`;
}

export async function startSignIn(user: User, source: SignInSource, origin: string): Promise<SignInStart> {
  assertAllowed(user);
  const pi = getSettings().playlistImport;
  if (source === 'spotify' || source === 'tidal') {
    const clientId = pi?.[source]?.clientId;
    if (!clientId) throw badRequest(`Ask your admin to set up ${LABEL[source]}`);
    const uri = redirectUri(origin, source);
    const verifier = random(64);
    const state = random(32);
    const s = open(user, source, { redirect: { state, verifier, redirectUri: uri } });
    const u = new URL(source === 'spotify' ? `${providerBase('spotifyAccounts')}/authorize` : `${providerBase('tidalAuth')}/authorize`);
    for (const [k, v] of Object.entries({
      response_type: 'code', client_id: clientId, redirect_uri: uri, scope: source === 'spotify' ? SPOTIFY_SCOPES : TIDAL_SCOPES,
      code_challenge_method: 'S256', code_challenge: sha256(verifier).toString('base64url'), state,
    })) u.searchParams.set(k, v);
    return { kind: 'redirect', sessionId: s.id, url: u.toString() };
  }
  if (source === 'youtube') {
    const clientId = pi?.google?.clientId;
    if (!clientId) throw badRequest('Ask your admin to set up Google sign-in');
    const s = open(user, 'youtube');
    try {
      const d = await googleDeviceStart(clientId);
      s.device = { code: d.deviceCode, interval: d.interval, nextPollAt: now() };
      return { kind: 'device', sessionId: s.id, userCode: d.userCode, verificationUrl: d.verificationUrl, expiresAt: new Date(now() + d.expiresIn * 1000).toISOString() };
    } catch (e) {
      drop(s.id);
      throw e;
    }
  }
  if (source === 'plex') {
    const s = open(user, 'plex');
    try {
      const pin = await plexPins.start(user.id);
      s.plexPinId = pin.pinId;
      return { kind: 'plex', sessionId: s.id, code: pin.code, authUrl: pin.authUrl, expiresAt: pin.expiresAt };
    } catch (e) {
      drop(s.id);
      throw e;
    }
  }
  throw badRequest('Choose Spotify, Tidal, YouTube or Plex');
}

/**
 * The browser comes back from Spotify / Tidal (unauthenticated): `state` finds the session, once. A wrong, used or
 * expired state is a 400 and touches no session. A refusal or failed exchange is recorded on the session, so the
 * page can show it.
 *
 * `browserSessionId`: the session id the starting browser was given (e.g. an HttpOnly SameSite=Lax cookie set by the
 * start route). When passed (null = no cookie), it must name the state's session; otherwise the sign-in is refused and
 * burnt. This stops someone forwarding their own sign-in link to another person and so linking that person's account
 * into their session (the service may skip its consent screen for an app the person already allowed).
 */
export async function finishRedirect(source: 'spotify' | 'tidal', state: string, code: string | null, error: string | null, browserSessionId?: string | null): Promise<{ userId: string; sessionId: string; error?: 'denied' | 'failed' }> {
  sweep();
  const given = typeof state === 'string' ? state : '';
  let s: Session | undefined;
  if (given && given.length <= 200 && (source === 'spotify' || source === 'tidal')) {
    for (const x of sessions.values()) if (x.source === source && x.redirect?.state && sameSecret(x.redirect.state, given)) s = x;
  }
  if (!s || !s.redirect) throw new HttpError(400, 'This sign-in has expired or was already used: start again', 'signin_expired');
  const r = s.redirect;
  const verifier = r.verifier;
  r.state = null;
  r.verifier = null;
  const label = LABEL[source];
  const done = { userId: s.userId, sessionId: s.id };
  const failed = { ...done, error: 'failed' as const };
  if (browserSessionId !== undefined && !(typeof browserSessionId === 'string' && sameSecret(browserSessionId, s.id))) {
    s.error = 'Finish signing in in the same browser you started in: start again';
    s.errorCode = 'failed';
    throw new HttpError(400, s.error, 'other_browser');
  }
  if (error) {
    s.error = error === 'access_denied' ? DENIED : `${label} sign-in failed (${clean(error) || 'unknown error'})`;
    s.errorCode = error === 'access_denied' ? 'denied' : 'failed';
    return error === 'access_denied' ? { ...done, error: 'denied' } : failed;
  }
  if (!code || typeof code !== 'string' || code.length > 4096 || !verifier) {
    s.error = `${label} sign-in failed: no sign-in code came back`;
    s.errorCode = 'failed';
    return failed;
  }
  const pi = getSettings().playlistImport;
  const form: Record<string, string> = { grant_type: 'authorization_code', code, redirect_uri: r.redirectUri, client_id: pi?.[source]?.clientId ?? '', code_verifier: verifier };
  // Spotify's PKCE flow needs no secret; Tidal's is sent when the admin set one.
  const secret = source === 'tidal' ? pi?.tidal?.clientSecret : null;
  if (secret) form.client_secret = secret;
  const service = source === 'spotify' ? 'spotifyAccounts' : 'tidalToken';
  const path = source === 'spotify' ? '/api/token' : '/v1/oauth2/token';
  let token: string | null = null;
  let why = '';
  try {
    const res = await providerFetch<any>(service, `${providerBase(service)}${path}`, { method: 'POST', form, ttlHours: 0, errorBodies: true });
    if (res.status === 200 && typeof res.data?.access_token === 'string' && res.data.access_token) token = res.data.access_token;
    else why = clean(res.data?.error) || `HTTP ${res.status}`;
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    why = `${label} did not answer`;
  }
  if (sessions.get(s.id) !== s) return failed; // ended meanwhile: keep nothing
  if (token) {
    s.ctx = linked(token);
    s.error = undefined;
    s.errorCode = undefined;
    return done;
  }
  s.error = `${label} sign-in failed (${why}): start again`;
  s.errorCode = 'failed';
  return failed;
}

const state = (s: Session): PlaylistImportSignInState => (
  s.ctx || s.playlists ? { linked: true } : s.error ? { linked: false, error: s.error, code: s.errorCode ?? 'failed' } : { linked: false }
);

/** Whether the session is signed in yet (polls Google's device flow and the Plex PIN, never faster than allowed). */
export async function signInState(user: User, sessionId: string): Promise<PlaylistImportSignInState> {
  const s = own(user, sessionId);
  if (s.ctx || s.playlists || s.error) return state(s);
  if (s.device) {
    const d = s.device;
    if (now() < d.nextPollAt) return state(s);
    d.nextPollAt = now() + d.interval * 1000; // set before the call: concurrent polls don't double up
    const pi = getSettings().playlistImport;
    const r = await googleDevicePoll(pi?.google?.clientId ?? '', pi?.google?.clientSecret ?? null, d.code);
    if (sessions.get(s.id) !== s) return { linked: false };
    if ('token' in r) {
      s.ctx = linked(r.token);
      s.device = undefined;
    } else if ('error' in r) {
      s.error = r.error;
      s.errorCode = r.code;
      s.device = undefined;
    } else if (r.slowDown) {
      d.interval += 5;
      d.nextPollAt = now() + d.interval * 1000;
    }
    return state(s);
  }
  if (s.plexPinId) {
    if (!plexPins.get(user.id, s.plexPinId)) {
      s.error = 'That Plex sign-in has expired: start again';
      s.errorCode = 'expired';
      return state(s);
    }
    const token = await plexPins.token(user.id, s.plexPinId);
    if (token && sessions.get(s.id) === s) {
      s.ctx = linked(token);
      plexPins.drop(user.id, s.plexPinId); // the token now lives only in this session
      s.plexPinId = undefined;
    }
  }
  return state(s);
}

/** Run a connector call; an expired sign-in unlinks the session so the page asks to sign in again. */
async function withCtx<T>(s: Session, fn: (ctx: SourceCtx) => Promise<T>): Promise<T> {
  if (!s.ctx) throw badRequest(s.error ?? 'Finish signing in first');
  try {
    return await fn(s.ctx);
  } catch (e) {
    if (e instanceof UpstreamError && e.code === 'signin_expired') {
      s.ctx = null;
      s.error = e.message;
      s.errorCode = 'expired';
    }
    throw e;
  }
}

export async function listSourcePlaylists(user: User, sessionId: string): Promise<SourcePlaylistInfo[]> {
  const s = own(user, sessionId);
  if (s.playlists) return s.playlists.map((p) => ({ id: p.id, name: p.name, trackCount: s.videoIds?.get(p.id)?.length ?? p.tracks.length, readable: true }));
  switch (s.source) {
    case 'spotify': return withCtx(s, listSpotify);
    case 'tidal': return withCtx(s, listTidal);
    case 'youtube': return withCtx(s, listGoogle);
    case 'plex': return withCtx(s, listPlex);
    default: throw notFound('That import has ended: start again');
  }
}

/**
 * Read one playlist of the session. `onProgress` (0 to 1) is called while a long read goes on (a Google Takeout file's
 * video lookups, which happen here, inside the import job, rather than when the file is uploaded).
 */
export async function readSourcePlaylist(user: User, sessionId: string, playlistId: string, onProgress?: (part: number) => void): Promise<SourcePlaylistData> {
  const s = own(user, sessionId);
  const id = typeof playlistId === 'string' ? playlistId : '';
  if (!id || id.length > 300) throw notFound('That playlist is not in this import');
  if (s.playlists) {
    const p = s.playlists.find((x) => x.id === id);
    if (!p) throw notFound('That playlist is not in this import');
    const all = s.videoIds?.get(id);
    if (!all?.length) return p;
    const apiKey = getSettings().playlistImport?.google?.apiKey ?? null;
    // Without the admin's API key each video is one oEmbed request, spaced by the youtubeWeb rate limit: at most
    // KEYLESS_VIDEO_IDS of them (~10 minutes), and the result says the playlist was cut.
    const cut = !apiKey && all.length > KEYLESS_VIDEO_IDS;
    const tracks = await youTubeVideoTracks(cut ? all.slice(0, KEYLESS_VIDEO_IDS) : all, {
      apiKey,
      onProgress: onProgress && ((done, total) => onProgress(total ? done / total : 1)),
    });
    return { ...p, tracks, ...(cut ? { truncated: true, lookupLimit: KEYLESS_VIDEO_IDS } : p.truncated ? { truncated: true } : {}) };
  }
  switch (s.source) {
    case 'spotify': return withCtx(s, (c) => readSpotify(c, id));
    case 'tidal': return withCtx(s, (c) => readTidal(c, id));
    case 'youtube': return withCtx(s, (c) => readGoogle(c, id));
    case 'plex': return withCtx(s, (c) => readPlex(c, id));
    default: throw notFound('That import has ended: start again');
  }
}

/**
 * Mark the user's session as read by a starting import (until endSession): it must be signed in (or hold a link /
 * file), and only one import can use it. Returns its source.
 */
export function claimSession(user: User, sessionId: string): PlaylistImportSource {
  const s = own(user, sessionId);
  if (s.busy) throw new HttpError(409, 'This import is already running', 'conflict');
  if (!isLinked(s)) throw badRequest(s.error ?? 'Finish signing in first');
  s.busy = true;
  return s.source;
}

/**
 * A session over playlists already read (a pasted link or an uploaded file). `videoIds`: Google Takeout playlists
 * whose songs are still YouTube video ids (their `tracks` are empty), looked up when the import reads them.
 */
export function openStaticSession(user: User, source: PlaylistImportSource, playlists: SourcePlaylistData[], videoIds?: Map<string, string[]>): string {
  assertAllowed(user);
  return open(user, source, { playlists: [...playlists], ...(videoIds?.size ? { videoIds: new Map(videoIds) } : {}) }).id;
}

/** The name a playlist had in the session's listing (for reporting one that then couldn't be read), else null. */
export function sourcePlaylistName(user: User, sessionId: string, playlistId: string): string | null {
  const s = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (!s || s.userId !== user.id) return null;
  return s.ctx?.names.get(playlistId) ?? s.playlists?.find((p) => p.id === playlistId)?.name ?? null;
}

/** Drop the session and everything in it (only the owner can). */
export function endSession(user: User, sessionId: string): void {
  const s = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
  if (s && s.userId === user.id) drop(s.id);
}

/** Tests. */
export function _resetSignIn() {
  for (const id of [...sessions.keys()]) drop(id);
}
