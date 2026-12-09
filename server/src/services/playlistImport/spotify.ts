import type { SourcePlaylistData, SourcePlaylistInfo, SourceTrack } from '@mediamax/shared';
import { UpstreamError } from '../import/common.js';
import { baseUrl, providerFetch, ProviderError, url } from '../metadata/http.js';
import { MAX_PLAYLIST_TRACKS } from './deezer.js';
import { clipTrack } from './normalise.js';
import type { SourceCtx } from './signin.js';

/**
 * Spotify, read with the user's own sign-in (Web API, Feb 2026 rules): their Liked Songs, the playlists they own or
 * collaborate on (others are listed but Spotify won't hand over their items), and each playlist's tracks.
 */

export const SPOTIFY_UNREADABLE = 'Spotify only shares playlists you own or collaborate on: copy it into a playlist of your own in Spotify, or export it with TuneMyMusic and upload the file';
export const SPOTIFY_LIKED_UNREADABLE = "Spotify didn't share your Liked Songs with this server: download your account data from Spotify (Account → Privacy settings) and upload YourLibrary.json instead";
const LIST_PAGE = 50;
const ITEMS_PAGE = 100;
const LIKED_PAGE = 50;
const MAX_LIST_PAGES = 40;

const expired = () => new UpstreamError('Spotify sign-in has expired: sign in again', 'signin_expired', 401);

async function api(ctx: SourceCtx, path: string, params: Record<string, string | number> = {}): Promise<any> {
  if (!ctx.token) throw expired(); // the session ended (30 minutes are up)
  let r;
  try {
    r = await providerFetch<any>('spotify', url(baseUrl('spotify'), path, params), { ttlHours: 0, headers: { Authorization: `Bearer ${ctx.token}` } });
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.status === 401) throw expired();
    throw new UpstreamError(`Spotify did not answer (${e.message})`, 'upstream_error', e.status ?? 0);
  }
  if (r.status === 404 || !r.data) throw new UpstreamError('Spotify did not find this playlist', 'upstream_error', 404);
  return r.data;
}

const refused = (e: unknown) => e instanceof UpstreamError && (e.upstream === 403 || e.upstream === 404);

async function meId(ctx: SourceCtx): Promise<string> {
  ctx.me ??= String((await api(ctx, '/v1/me'))?.id ?? '');
  return ctx.me;
}

const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

export async function listSpotify(ctx: SourceCtx): Promise<SourcePlaylistInfo[]> {
  const me = await meId(ctx);
  const out: SourcePlaylistInfo[] = [];
  try {
    const d = await api(ctx, '/v1/me/tracks', { limit: 1 });
    out.push({ id: 'liked', name: 'Liked Songs', trackCount: count(d?.total), readable: true });
  } catch (e) {
    if (!refused(e)) throw e;
    out.push({ id: 'liked', name: 'Liked Songs', trackCount: null, readable: false, reason: SPOTIFY_LIKED_UNREADABLE });
  }
  let offset = 0;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const d = await api(ctx, '/v1/me/playlists', { limit: LIST_PAGE, offset });
    const items: any[] = Array.isArray(d?.items) ? d.items : [];
    for (const p of items) {
      if (!p?.id) continue;
      const id = String(p.id);
      const name = String(p.name ?? '').slice(0, 200) || 'Spotify playlist';
      ctx.names.set(id, name);
      const readable = (!!me && p.owner?.id === me) || p.collaborative === true;
      // Feb 2026: the playlist's `tracks` became `items` ({ href, total }); accept both.
      const info: SourcePlaylistInfo = { id, name, trackCount: count(p.items?.total ?? p.tracks?.total), readable };
      if (!readable) info.reason = SPOTIFY_UNREADABLE;
      out.push(info);
    }
    offset += items.length;
    if (!items.length || (typeof d?.total === 'number' ? offset >= d.total : items.length < LIST_PAGE)) break;
  }
  return out;
}

function track(t: any): SourceTrack | null {
  if (!t || t.is_local || (t.type && t.type !== 'track') || !t.id || !t.name) return null;
  const out: SourceTrack = {
    key: String(t.id),
    title: String(t.name),
    artists: (Array.isArray(t.artists) ? t.artists : []).map((a: any) => String(a?.name ?? '')).filter(Boolean),
    album: t.album?.name ? String(t.album.name) : null,
    durationMs: count(t.duration_ms) || null,
  };
  if (t.external_ids?.isrc) out.isrc = String(t.external_ids.isrc);
  return clipTrack(out);
}

/** Page through a Spotify list of `{ item | track }` entries up to the cap. */
async function pages(ctx: SourceCtx, path: string, params: Record<string, string | number>, size: number): Promise<{ tracks: SourceTrack[]; truncated: boolean }> {
  const tracks: SourceTrack[] = [];
  let offset = 0;
  for (let page = 0; page <= MAX_PLAYLIST_TRACKS / size + 1; page++) {
    if (tracks.length >= MAX_PLAYLIST_TRACKS) return { tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), truncated: true };
    const d = await api(ctx, path, { ...params, limit: size, offset });
    const items: any[] = Array.isArray(d?.items) ? d.items : [];
    for (const it of items) {
      const t = track(it?.item ?? it?.track);
      if (t) tracks.push(t);
    }
    offset += items.length;
    if (!items.length || (typeof d?.total === 'number' ? offset >= d.total : items.length < size)) break;
  }
  return { tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), truncated: tracks.length > MAX_PLAYLIST_TRACKS };
}

export async function readSpotify(ctx: SourceCtx, id: string): Promise<SourcePlaylistData> {
  if (id === 'liked') {
    let r;
    try {
      r = await pages(ctx, '/v1/me/tracks', {}, LIKED_PAGE);
    } catch (e) {
      if (refused(e)) throw new UpstreamError(SPOTIFY_LIKED_UNREADABLE, 'source_unreadable', 403);
      throw e;
    }
    return withTruncated({ id: 'liked', name: 'Liked Songs', tracks: r.tracks }, r.truncated);
  }
  if (!/^[A-Za-z0-9]{1,64}$/.test(id)) throw new UpstreamError('Spotify did not find this playlist', 'upstream_error', 404);
  const name = ctx.names.get(id) ?? (String((await api(ctx, `/v1/playlists/${id}`, { fields: 'name' }))?.name ?? '').slice(0, 200) || 'Spotify playlist');
  let r;
  try {
    r = await pages(ctx, `/v1/playlists/${id}/items`, { additional_types: 'track' }, ITEMS_PAGE);
  } catch (e) {
    if (e instanceof UpstreamError && e.upstream === 403) throw new UpstreamError(SPOTIFY_UNREADABLE, 'source_unreadable', 403);
    throw e;
  }
  return withTruncated({ id, name, tracks: r.tracks }, r.truncated);
}

const withTruncated = (d: SourcePlaylistData, truncated: boolean): SourcePlaylistData => (truncated ? { ...d, truncated: true } : d);
