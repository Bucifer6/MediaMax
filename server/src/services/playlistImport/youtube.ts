import type { SourcePlaylistData, SourceTrack } from '@mediamax/shared';
import { UpstreamError } from '../import/common.js';
import { baseUrl, providerFetch, ProviderError, url } from '../metadata/http.js';
import { MAX_PLAYLIST_TRACKS } from './deezer.js';
import { cleanYouTubeTitle, clipTrack } from './normalise.js';

export interface YouTubeOpts {
  apiKey?: string | null;
  accessToken?: string | null;
  /** Signed-in reads: true once the session (and its token) has ended; the next request is then refused. */
  ended?: () => boolean;
  /** The playlist's title when the caller already knows it (signed-in listing): skips the /playlists lookup, which
   *  does not return special lists such as liked videos (LL). */
  name?: string | null;
  /** Video lookups (youTubeVideoTracks): called as they go, with how many of the ids are done. */
  onProgress?: (done: number, total: number) => void;
}

const CONTEXT = { client: { clientName: 'WEB', clientVersion: '2.20250101.00.00' } };
const MAX_PAGES = 150;
const UNAVAILABLE = /^\[?\s*(deleted|private)\s+video\s*\]?$/i;

const upstream = (e: unknown, what: string): never => {
  if (e instanceof UpstreamError) throw e;
  if (e instanceof ProviderError) throw new UpstreamError(`YouTube ${what} failed: ${e.message}`, 'upstream_error', e.status ?? 0);
  throw e;
};

const text = (v: any): string | null => {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (typeof v.simpleText === 'string') return v.simpleText;
  if (typeof v.content === 'string') return v.content;
  if (Array.isArray(v.runs)) return v.runs.map((r: any) => r?.text ?? '').join('') || null;
  return null;
};

const clock = (s: string | null): number | null => {
  const m = s && /^(?:(\d+):)?(\d{1,2}):(\d{2})$/.exec(s.trim());
  return m ? ((Number(m[1] ?? 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 : null;
};

/** ISO 8601 duration (PT1H2M3S) → ms. */
export function isoDurationMs(d: unknown): number | null {
  const m = typeof d === 'string' ? /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(d) : null;
  if (!m) return null;
  const ms = (((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 60 + Number(m[4] ?? 0)) * 1000;
  return ms > 0 ? Math.round(ms) : null;
}

function makeTrack(id: string, title: string | null, channel: string | null, durationMs: number | null): SourceTrack | null {
  if (!id || typeof title !== 'string' || !title || UNAVAILABLE.test(title.trim())) return null;
  const c = cleanYouTubeTitle(title, channel);
  const t: SourceTrack = { key: id, title: c.title, artists: c.artist ? [c.artist] : [], album: null };
  if (durationMs) t.durationMs = durationMs;
  return clipTrack(t);
}

interface Walk { videos: SourceTrack[]; token: string | null; found: boolean; name: string | null }

/** Walk a youtubei response in document order, collecting video entries, the continuation token and the title. */
function walk(node: any, w: Walk) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) return void node.forEach((n) => walk(n, w));
  if (node.playlistVideoListRenderer) w.found = true;
  if (node.playlistMetadataRenderer && !w.name) w.name = text(node.playlistMetadataRenderer.title);
  if (node.playlistHeaderRenderer && !w.name) w.name = text(node.playlistHeaderRenderer.title);
  const r = node.playlistVideoRenderer;
  if (r?.videoId) {
    w.found = true;
    const t = makeTrack(String(r.videoId), text(r.title), text(r.shortBylineText) ?? text(r.longBylineText), Number(r.lengthSeconds) > 0 ? Number(r.lengthSeconds) * 1000 : null);
    if (t) w.videos.push(t);
    return;
  }
  const l = node.lockupViewModel;
  if (l?.contentId && (!l.contentType || /VIDEO/.test(l.contentType))) {
    w.found = true;
    const m = l.metadata?.lockupMetadataViewModel;
    const channel = text(m?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text);
    const badge = JSON.stringify(l.contentImage ?? {}).match(/"text":"((?:\d+:)?\d{1,2}:\d{2})"/)?.[1] ?? null;
    const t = makeTrack(String(l.contentId), text(m?.title), channel, clock(badge));
    if (t) w.videos.push(t);
    return;
  }
  const tok = node.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
  if (typeof tok === 'string') { w.token = tok; return; }
  for (const k of Object.keys(node)) walk(node[k], w);
}

async function readKeyless(id: string): Promise<SourcePlaylistData> {
  const endpoint = url(baseUrl('youtubeWeb'), '/youtubei/v1/browse', { prettyPrint: 'false' });
  const tracks: SourceTrack[] = [];
  let name: string | null = null;
  let body: unknown = { context: CONTEXT, browseId: 'VL' + id };
  let truncated = false;
  const seen = new Set<string>();
  let empty = 0;
  for (let page = 0; body; page++) {
    if (page >= MAX_PAGES) { truncated = true; break; }
    let data: any;
    try {
      const r = await providerFetch<any>('youtubeWeb', endpoint, { ttlHours: 0, method: 'POST', body });
      if (r.status === 404 || !r.data) throw new UpstreamError('YouTube did not find this playlist (it may be private)', 'upstream_error', 404);
      data = r.data;
    } catch (e) {
      return upstream(e, 'playlist page');
    }
    const w: Walk = { videos: [], token: null, found: false, name: null };
    walk(data, w);
    if (!w.found) {
      if (page === 0 || !data.onResponseReceivedActions) throw new UpstreamError('YouTube answered in a format MediaMax does not recognise', 'upstream_error', 0);
    }
    name ??= w.name;
    tracks.push(...w.videos);
    empty = w.videos.length ? 0 : empty + 1;
    body = null;
    if (w.token && !seen.has(w.token) && empty < 3) {
      seen.add(w.token);
      if (tracks.length >= MAX_PLAYLIST_TRACKS) truncated = true;
      else body = { context: CONTEXT, continuation: w.token };
    }
  }
  const out: SourcePlaylistData = { id, name: String(name ?? 'YouTube playlist').slice(0, 200), tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS) };
  if (truncated || tracks.length > MAX_PLAYLIST_TRACKS) out.truncated = true;
  return out;
}

async function dataApi(path: string, params: Record<string, string | number | null | undefined>, o: YouTubeOpts): Promise<any> {
  if (o.ended?.()) throw new UpstreamError('YouTube sign-in has expired: sign in again', 'signin_expired', 401);
  const headers: Record<string, string> = o.accessToken ? { Authorization: `Bearer ${o.accessToken}` } : {};
  try {
    const r = await providerFetch<any>('youtube', url(baseUrl('youtube'), path, { ...params, key: o.accessToken ? null : o.apiKey }), { ttlHours: 0, headers });
    return r.data;
  } catch (e) {
    return upstream(e, 'Data API');
  }
}

async function readDataApi(id: string, o: YouTubeOpts): Promise<SourcePlaylistData> {
  let name = o.name ?? null;
  if (!name) {
    const head = await dataApi('/playlists', { part: 'snippet', id }, o);
    name = head?.items?.[0]?.snippet?.title ?? null;
    if (!head?.items?.length) throw new UpstreamError('YouTube did not find this playlist (is it private?)', 'upstream_error', 404);
  }
  const found: { id: string; title: string; channel: string | null }[] = [];
  let pageToken: string | null = null;
  let truncated = false;
  do {
    const data: any = await dataApi('/playlistItems', { part: 'snippet', maxResults: 50, playlistId: id, pageToken }, o);
    if (data === null && !found.length) throw new UpstreamError('YouTube did not find this playlist (is it private?)', 'upstream_error', 404);
    for (const it of data?.items ?? []) {
      const vid = it?.snippet?.resourceId?.videoId;
      if (vid) found.push({ id: String(vid), title: String(it.snippet.title ?? ''), channel: it.snippet.videoOwnerChannelTitle ?? null });
    }
    pageToken = data?.nextPageToken ?? null;
    if (pageToken && found.length >= MAX_PLAYLIST_TRACKS) { truncated = true; break; }
  } while (pageToken);
  const live = found.filter((f) => !UNAVAILABLE.test(f.title.trim()));
  if (live.length > MAX_PLAYLIST_TRACKS) truncated = true;
  const kept = live.slice(0, MAX_PLAYLIST_TRACKS);
  const durations = await videoDurations(kept.map((k) => k.id), o);
  const tracks = kept.map((k) => makeTrack(k.id, k.title, k.channel, durations.get(k.id) ?? null)).filter((t): t is SourceTrack => !!t);
  const out: SourcePlaylistData = { id, name: String(name ?? 'YouTube playlist').slice(0, 200), tracks };
  if (truncated) out.truncated = true;
  return out;
}

async function videoDurations(ids: string[], o: YouTubeOpts): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 50) {
    const data = await dataApi('/videos', { part: 'contentDetails', id: ids.slice(i, i + 50).join(',') }, o);
    for (const v of data?.items ?? []) {
      const d = isoDurationMs(v?.contentDetails?.duration);
      if (v?.id && d) m.set(String(v.id), d);
    }
  }
  return m;
}

export async function readYouTubePlaylist(id: string, opts: YouTubeOpts): Promise<SourcePlaylistData> {
  if (opts.accessToken) return readDataApi(id, opts);
  try {
    return await readKeyless(id);
  } catch (e) {
    if (!opts.apiKey) throw e;
  }
  return readDataApi(id, opts);
}

/**
 * Resolve video ids (Google Takeout) to tracks: Data API when a key/token is available (50 a request), else keyless
 * oEmbed (one a request; the youtubeWeb rate limit spaces them). Runs inside the import job, never in a request.
 */
export async function youTubeVideoTracks(ids: string[], opts: YouTubeOpts): Promise<SourceTrack[]> {
  if (opts.apiKey || opts.accessToken) {
    const byId = new Map<string, SourceTrack>();
    let failures = 0, batches = 0;
    let lastErr: unknown = null;
    for (let i = 0; i < ids.length; i += 50) {
      let data: any;
      try {
        data = await dataApi('/videos', { part: 'snippet,contentDetails', id: ids.slice(i, i + 50).join(',') }, opts);
      } catch (e) {
        failures++;
        lastErr = e;
        continue;
      }
      batches++;
      for (const v of data?.items ?? []) {
        const t = makeTrack(String(v?.id ?? ''), v?.snippet?.title ?? null, v?.snippet?.channelTitle ?? null, isoDurationMs(v?.contentDetails?.duration));
        if (t) byId.set(t.key, t);
      }
      opts.onProgress?.(Math.min(ids.length, i + 50), ids.length);
    }
    if (failures && !batches) throw lastErr;
    return ids.map((id) => byId.get(id)).filter((t): t is SourceTrack => !!t);
  }
  const out: (SourceTrack | null)[] = new Array(ids.length).fill(null);
  let next = 0, failed = 0, done = 0;
  let lastErr: unknown = null;
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(ids[i])}`;
      try {
        const r = await providerFetch<any>('youtubeWeb', url(baseUrl('youtubeWeb'), '/oembed', { url: watch, format: 'json' }), { ttlHours: 0 });
        if (r.data) out[i] = makeTrack(ids[i], r.data.title ?? null, r.data.author_name ?? null, null);
      } catch (e) {
        failed++;
        lastErr = e;
      }
      opts.onProgress?.(++done, ids.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
  // A video that cannot be looked up is skipped; only when every lookup failed hard is the call an error.
  if (ids.length && failed === ids.length && !(lastErr instanceof ProviderError && lastErr.status !== null && lastErr.status < 500 && lastErr.status !== 429)) upstream(lastErr, 'video lookup');
  return out.filter((t): t is SourceTrack => !!t);
}
