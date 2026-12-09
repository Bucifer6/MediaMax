import type { SourcePlaylistData, SourcePlaylistInfo, SourceTrack } from '@mediamax/shared';
import { UpstreamError } from '../import/common.js';
import { baseUrl, providerFetch, ProviderError } from '../metadata/http.js';
import { MAX_PLAYLIST_TRACKS } from './deezer.js';
import { clipTrack } from './normalise.js';
import type { SourceCtx } from './signin.js';
import { isoDurationMs } from './youtube.js';

/**
 * Tidal, read with the user's own sign-in through the official API (openapi.tidal.com/v2, JSON:API): their collection
 * tracks ("My tracks", listed as Liked Songs) and the playlists in their collection. Pages are followed by cursor.
 * Parsing is defensive: a track whose artists did not come with the page is looked up in batches.
 */

const ACCEPT = 'application/vnd.api+json';
const MAX_PAGES = 1000;
const LOOKUP_BATCH = 20;
export const TIDAL_LIKED_UNREADABLE = "Tidal didn't share your collection tracks with this server: export them with TuneMyMusic and upload the file";

const expired = () => new UpstreamError('Tidal sign-in has expired: sign in again', 'signin_expired', 401);

type Params = Record<string, string | string[] | number | null | undefined>;

async function api(ctx: SourceCtx, path: string, params: Params = {}): Promise<any> {
  if (!ctx.token) throw expired(); // the session ended (30 minutes are up)
  const u = new URL(baseUrl('tidal') + path);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    for (const one of Array.isArray(v) ? v : [v]) u.searchParams.append(k, String(one));
  }
  let r;
  try {
    r = await providerFetch<any>('tidal', u.toString(), { ttlHours: 0, headers: { Authorization: `Bearer ${ctx.token}`, Accept: ACCEPT } });
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.status === 401) throw expired();
    throw new UpstreamError(`Tidal did not answer (${e.message})`, 'upstream_error', e.status ?? 0);
  }
  if (r.status === 404 || !r.data) throw new UpstreamError('Tidal did not find this playlist', 'upstream_error', 404);
  return r.data;
}

const refused = (e: unknown) => e instanceof UpstreamError && (e.upstream === 403 || e.upstream === 404);

async function me(ctx: SourceCtx): Promise<string> {
  if (!ctx.me) {
    const d = (await api(ctx, '/v2/users/me'))?.data;
    if (!d?.id) throw new UpstreamError('Tidal did not say who is signed in', 'upstream_error', 0);
    ctx.me = String(d.id);
    ctx.country = /^[A-Z]{2}$/.test(String(d.attributes?.country ?? '')) ? String(d.attributes.country) : 'US';
  }
  return ctx.me;
}

/** The `page[cursor]` of a JSON:API `links.next` (relative or absolute), or null at the end. */
function nextCursor(d: any): string | null {
  const next = d?.links?.next;
  if (typeof next !== 'string' || !next) return null;
  try {
    return new URL(next, 'https://tidal.invalid/v2/').searchParams.get('page[cursor]') || null;
  } catch {
    return null;
  }
}

type Res = { id: string; type: string; attributes?: any; relationships?: any };
const keyOf = (type: unknown, id: unknown) => `${String(type)}:${String(id)}`;
const index = (included: unknown, into = new Map<string, Res>()) => {
  for (const r of Array.isArray(included) ? included : []) if (r?.id != null && r?.type) into.set(keyOf(r.type, r.id), r);
  return into;
};
const rel = (r: Res | undefined, name: string): { id: string; type: string }[] => {
  const d = r?.relationships?.[name]?.data;
  return Array.isArray(d) ? d : d ? [d] : [];
};

function toTrack(r: Res | undefined, inc: Map<string, Res>): SourceTrack | null {
  const a = r?.attributes;
  if (!r || !a?.title) return null;
  const artists = rel(r, 'artists').map((x) => inc.get(keyOf('artists', x.id))?.attributes?.name).filter((n): n is string => !!n).map(String);
  if (!artists.length) return null;
  const album = rel(r, 'albums').map((x) => inc.get(keyOf('albums', x.id))?.attributes?.title).find(Boolean);
  const version = typeof a.version === 'string' && a.version.trim() ? a.version.trim() : null;
  const out: SourceTrack = {
    key: String(r.id),
    title: version && !String(a.title).includes(version) ? `${a.title} (${version})` : String(a.title),
    artists,
    album: album ? String(album) : null,
    durationMs: isoDurationMs(a.duration),
  };
  if (a.isrc) out.isrc = String(a.isrc);
  return clipTrack(out);
}

/** Tracks the page did not fully describe, looked up with their artists and albums. */
async function lookup(ctx: SourceCtx, ids: string[], inc: Map<string, Res>) {
  for (let i = 0; i < ids.length; i += LOOKUP_BATCH) {
    const d = await api(ctx, '/v2/tracks', { 'filter[id]': ids.slice(i, i + LOOKUP_BATCH), include: 'artists,albums', countryCode: ctx.country });
    index(d?.data, inc);
    index(d?.included, inc);
  }
}

/** Walk a JSON:API relationship list of tracks (videos and anything else skipped), in order, up to the cap. */
async function readTracks(ctx: SourceCtx, path: string, include: string): Promise<{ tracks: SourceTrack[]; truncated: boolean }> {
  const tracks: SourceTrack[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const d = await api(ctx, path, { countryCode: ctx.country, include, 'page[cursor]': cursor });
    const inc = index(d?.included);
    const refs = (Array.isArray(d?.data) ? d.data : []).filter((x: any) => x?.type === 'tracks' && x?.id != null).map((x: any) => String(x.id));
    const missing = refs.filter((id: string) => !toTrack(inc.get(keyOf('tracks', id)), inc));
    if (missing.length) await lookup(ctx, missing, inc);
    for (const id of refs) {
      const t = toTrack(inc.get(keyOf('tracks', id)), inc);
      if (t) tracks.push(t);
    }
    cursor = nextCursor(d);
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
    if (tracks.length >= MAX_PLAYLIST_TRACKS) return { tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), truncated: true };
  }
  return { tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), truncated: tracks.length > MAX_PLAYLIST_TRACKS };
}

export async function listTidal(ctx: SourceCtx): Promise<SourcePlaylistInfo[]> {
  const id = encodeURIComponent(await me(ctx));
  const out: SourcePlaylistInfo[] = [];
  try {
    await api(ctx, `/v2/userCollections/${id}/relationships/tracks`, { countryCode: ctx.country });
    out.push({ id: 'liked', name: 'Liked Songs', trackCount: null, readable: true });
  } catch (e) {
    if (!refused(e)) throw e;
    out.push({ id: 'liked', name: 'Liked Songs', trackCount: null, readable: false, reason: TIDAL_LIKED_UNREADABLE });
  }
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const d = await api(ctx, `/v2/userCollections/${id}/relationships/playlists`, { countryCode: ctx.country, include: 'playlists', 'page[cursor]': cursor });
    const inc = index(d?.included);
    for (const ref of Array.isArray(d?.data) ? d.data : []) {
      if (ref?.type !== 'playlists' || ref?.id == null) continue;
      const a = inc.get(keyOf('playlists', ref.id))?.attributes;
      const name = String(a?.name ?? '').slice(0, 200) || 'Tidal playlist';
      ctx.names.set(String(ref.id), name);
      const n = Number(a?.numberOfItems);
      out.push({ id: String(ref.id), name, trackCount: Number.isFinite(n) && n >= 0 ? n : null, readable: true });
    }
    cursor = nextCursor(d);
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  }
  return out;
}

export async function readTidal(ctx: SourceCtx, id: string): Promise<SourcePlaylistData> {
  const user = encodeURIComponent(await me(ctx));
  if (id === 'liked') {
    let r;
    try {
      r = await readTracks(ctx, `/v2/userCollections/${user}/relationships/tracks`, 'tracks');
    } catch (e) {
      if (refused(e)) throw new UpstreamError(TIDAL_LIKED_UNREADABLE, 'source_unreadable', 403);
      throw e;
    }
    return { id: 'liked', name: 'Liked Songs', tracks: r.tracks, ...(r.truncated ? { truncated: true } : {}) };
  }
  if (!/^[\w-]{1,64}$/.test(id)) throw new UpstreamError('Tidal did not find this playlist', 'upstream_error', 404);
  const name = ctx.names.get(id) ?? (String((await api(ctx, `/v2/playlists/${id}`, { countryCode: ctx.country }))?.data?.attributes?.name ?? '').slice(0, 200) || 'Tidal playlist');
  const r = await readTracks(ctx, `/v2/playlists/${id}/relationships/items`, 'items,items.artists,items.albums');
  return { id, name, tracks: r.tracks, ...(r.truncated ? { truncated: true } : {}) };
}
