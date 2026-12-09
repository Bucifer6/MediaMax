import type { SourcePlaylistData, SourceTrack } from '@mediamax/shared';
import { badRequest } from '../../util/errors.js';
import { UpstreamError } from '../import/common.js';
import { baseUrl, providerFetch, ProviderError, url } from '../metadata/http.js';
import { clipTrack } from './normalise.js';

export const MAX_PLAYLIST_TRACKS = 10_000;
const PAGE = 100;
const PRIVATE_MSG = 'This Deezer playlist is private: make it public in Deezer, or upload an export file';

export const isDeezerHost = (h: string) => h === 'deezer.com' || h.endsWith('.deezer.com');

/** /<lang>/playlist/<id> on a deezer.com host → the playlist id. */
export function deezerPlaylistId(u: URL): string | null {
  if (!isDeezerHost(u.hostname.toLowerCase())) return null;
  return /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?playlist\/(\d+)\/?$/i.exec(u.pathname)?.[1] ?? null;
}

/** A link.deezer.com short link → the deezer.com URL it redirects to (one hop, never followed blindly). */
export async function resolveDeezerShortLink(u: URL): Promise<URL | null> {
  if (u.hostname.toLowerCase() !== 'link.deezer.com') return null;
  try {
    const r = await providerFetch('deezerLink', url(baseUrl('deezerLink'), u.pathname, {}) + u.search, { ttlHours: 0, manualRedirect: true, timeoutMs: 8000 });
    if (!r.location) return null;
    const target = new URL(r.location, u);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return null;
    return isDeezerHost(target.hostname.toLowerCase()) && target.hostname.toLowerCase() !== 'link.deezer.com' ? target : null;
  } catch {
    return null;
  }
}

const isPrivate = (data: any) => data?.error?.code === 800 || data?.error?.code === 200 || data?.error?.type === 'OAuthException';

async function get(path: string, params: Record<string, string | number> = {}) {
  let r;
  try {
    r = await providerFetch<any>('deezer', url(baseUrl('deezer'), path, params), { ttlHours: 0 });
  } catch (e) {
    if (e instanceof ProviderError) {
      if (e.status === 403 || e.status === 401) throw badRequest(PRIVATE_MSG);
      throw new UpstreamError(`Deezer did not answer: ${e.message}`, 'upstream_error', e.status ?? 0);
    }
    throw e;
  }
  if (r.status === 404 || r.data === null) throw badRequest('This Deezer playlist was not found');
  if (isPrivate(r.data)) throw badRequest(PRIVATE_MSG);
  if (r.data.error) throw new UpstreamError(`Deezer: ${r.data.error.message ?? 'error'}`, 'upstream_error', 0);
  return r.data;
}

export async function readDeezerPlaylist(id: string): Promise<SourcePlaylistData> {
  const head = await get(`/playlist/${encodeURIComponent(id)}`);
  const tracks: SourceTrack[] = [];
  let total = Infinity;
  let truncated = false;
  for (let index = 0; index < total; ) {
    if (tracks.length >= MAX_PLAYLIST_TRACKS) { truncated = true; break; }
    const page = await get(`/playlist/${encodeURIComponent(id)}/tracks`, { index, limit: PAGE });
    const data: any[] = Array.isArray(page.data) ? page.data : [];
    if (typeof page.total === 'number') total = page.total;
    for (const t of data) {
      if (t?.id === undefined || !t.title) continue;
      const out: SourceTrack = {
        key: String(t.id),
        title: String(t.title),
        artists: t.artist?.name ? [String(t.artist.name)] : [],
        album: t.album?.title ?? null,
        durationMs: Number.isFinite(t.duration) && t.duration > 0 ? Math.round(t.duration * 1000) : null,
      };
      if (t.isrc) out.isrc = String(t.isrc);
      tracks.push(clipTrack(out));
    }
    if (!data.length) break;
    index += data.length;
    if (!Number.isFinite(total) && data.length < PAGE) break;
  }
  const res: SourcePlaylistData = { id: String(id), name: String(head.title ?? 'Deezer playlist').slice(0, 200), tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS) };
  if (truncated || tracks.length > MAX_PLAYLIST_TRACKS) res.truncated = true;
  return res;
}
