import type { PlaylistImportSignInError, SourcePlaylistData, SourcePlaylistInfo } from '@mediamax/shared';
import { UpstreamError } from '../import/common.js';
import { baseUrl, providerFetch, ProviderError, url } from '../metadata/http.js';
import type { SourceCtx } from './signin.js';
import { readYouTubePlaylist } from './youtube.js';

/**
 * YouTube / YouTube Music with the user's own Google sign-in: OAuth device flow ("enter this code at
 * google.com/device"), scope youtube.readonly. Lists their liked videos (as Liked Songs) and their playlists; reading
 * goes through the YouTube Data API reader with the user's token.
 */

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/youtube.readonly';
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const MAX_LIST_PAGES = 40;
export const YOUTUBE_LIKED_UNREADABLE = "YouTube didn't share your liked videos with this server: make a playlist of them in YouTube and import that, or upload a Google Takeout file";

const expired = () => new UpstreamError('Google sign-in has expired: sign in again', 'signin_expired', 401);
const clean = (s: unknown) => String(s ?? '').replace(/[^\w .:-]/g, '').slice(0, 80);

export interface DeviceStart { deviceCode: string; userCode: string; verificationUrl: string; expiresIn: number; interval: number }

async function oauth(path: string, form: Record<string, string>) {
  try {
    return await providerFetch<any>('googleOauth', url(baseUrl('googleOauth'), path), { method: 'POST', form, ttlHours: 0, errorBodies: true });
  } catch (e) {
    if (e instanceof ProviderError) throw new UpstreamError(`Google did not answer (${e.message})`, 'upstream_error', e.status ?? 0);
    throw e;
  }
}

/** Ask Google for a device code (only the client id and the scope are sent). */
export async function googleDeviceStart(clientId: string): Promise<DeviceStart> {
  const r = await oauth('/device/code', { client_id: clientId, scope: GOOGLE_SCOPE });
  const d = r.data;
  if (r.status !== 200 || !d?.device_code || !d?.user_code) {
    throw new UpstreamError(`Google did not give a sign-in code${d?.error ? ` (${clean(d.error)})` : ''}: check the Google client id in the server settings`, 'upstream_error', r.status);
  }
  const verificationUrl = String(d.verification_url ?? d.verification_uri ?? 'https://www.google.com/device');
  return {
    deviceCode: String(d.device_code), userCode: String(d.user_code),
    verificationUrl: /^https:\/\//i.test(verificationUrl) ? verificationUrl : 'https://www.google.com/device',
    expiresIn: Number(d.expires_in) > 0 ? Number(d.expires_in) : 1800, interval: Number(d.interval) > 0 ? Number(d.interval) : 5,
  };
}

export type DevicePoll = { token: string } | { pending: true; slowDown?: boolean } | { error: string; code: PlaylistImportSignInError };

/** One poll of the token endpoint. The client secret is sent only when the admin set one. */
export async function googleDevicePoll(clientId: string, clientSecret: string | null, deviceCode: string): Promise<DevicePoll> {
  const form: Record<string, string> = { client_id: clientId, device_code: deviceCode, grant_type: DEVICE_GRANT };
  if (clientSecret) form.client_secret = clientSecret;
  const r = await oauth('/token', form);
  if (r.status === 200 && typeof r.data?.access_token === 'string' && r.data.access_token) return { token: r.data.access_token };
  const err = String(r.data?.error ?? '');
  if (err === 'authorization_pending') return { pending: true };
  if (err === 'slow_down') return { pending: true, slowDown: true };
  if (err === 'access_denied') return { error: "You didn't allow access", code: 'denied' };
  if (err === 'expired_token') return { error: 'The sign-in code has expired: start again', code: 'expired' };
  return { error: `Google sign-in failed (${clean(err) || `HTTP ${r.status}`}): start again`, code: 'failed' };
}

async function api(ctx: SourceCtx, path: string, params: Record<string, string | number | null | undefined>): Promise<{ status: number; data: any }> {
  if (!ctx.token) throw expired(); // the session ended (30 minutes are up)
  try {
    const r = await providerFetch<any>('youtube', url(baseUrl('youtube'), path, params), { ttlHours: 0, headers: { Authorization: `Bearer ${ctx.token}` } });
    return { status: r.status, data: r.data };
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.status === 401) throw expired();
    throw new UpstreamError(`YouTube did not answer (${e.message})`, 'upstream_error', e.status ?? 0);
  }
}

/** The id of the user's liked-videos playlist (normally LL), or null when YouTube won't say. */
async function likesId(ctx: SourceCtx): Promise<string | null> {
  if (ctx.likes !== undefined) return ctx.likes;
  let likes: string | null = null;
  try {
    const r = await api(ctx, '/channels', { mine: 'true', part: 'contentDetails' });
    const id = r.data?.items?.[0]?.contentDetails?.relatedPlaylists?.likes;
    likes = typeof id === 'string' && /^[\w-]{2,128}$/.test(id) ? id : null;
  } catch (e) {
    if (!(e instanceof UpstreamError) || (e.upstream !== 403 && e.upstream !== 404)) throw e;
  }
  ctx.likes = likes;
  return likes;
}

export async function listGoogle(ctx: SourceCtx): Promise<SourcePlaylistInfo[]> {
  const out: SourcePlaylistInfo[] = [];
  out.push((await likesId(ctx))
    ? { id: 'liked', name: 'Liked Songs', trackCount: null, readable: true }
    : { id: 'liked', name: 'Liked Songs', trackCount: null, readable: false, reason: YOUTUBE_LIKED_UNREADABLE });
  let pageToken: string | null = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const r = await api(ctx, '/playlists', { part: 'snippet,contentDetails', mine: 'true', maxResults: 50, pageToken });
    for (const p of r.data?.items ?? []) {
      if (!p?.id) continue;
      const name = String(p.snippet?.title ?? '').slice(0, 200) || 'YouTube playlist';
      ctx.names.set(String(p.id), name);
      const n = Number(p.contentDetails?.itemCount);
      out.push({ id: String(p.id), name, trackCount: Number.isFinite(n) && n >= 0 ? n : null, readable: true });
    }
    pageToken = typeof r.data?.nextPageToken === 'string' ? r.data.nextPageToken : null;
    if (!pageToken) break;
  }
  return out;
}

export async function readGoogle(ctx: SourceCtx, id: string): Promise<SourcePlaylistData> {
  const liked = id === 'liked';
  const target = liked ? await likesId(ctx) : id;
  if (!target) throw new UpstreamError(YOUTUBE_LIKED_UNREADABLE, 'source_unreadable', 403);
  if (!/^[\w-]{2,128}$/.test(target)) throw new UpstreamError('YouTube did not find this playlist', 'upstream_error', 404);
  try {
    const data = await readYouTubePlaylist(target, { accessToken: ctx.token, ended: () => !ctx.token, name: liked ? 'Liked Songs' : ctx.names.get(target) ?? null });
    return liked ? { ...data, id: 'liked', name: 'Liked Songs' } : data;
  } catch (e) {
    if (e instanceof UpstreamError && e.upstream === 401) throw expired();
    throw e;
  }
}
