import { baseUrl, norm, providerFetch, url } from '../metadata/http.js';
import { mbGet, titleSimilarity } from './musicbrainz.js';

/**
 * Per-recording tag lookups (MusicBrainz, ListenBrainz, Last.fm). Only song identities go out (MBIDs, artist + title).
 * Contract: network errors and 5xx (after providerFetch's retries) throw; "not found" (404 or an empty result) returns empty.
 */

export interface RecordingTag { name: string; count: number }

const TTL_HOURS = 24 * 30;
const LB_BATCH = 25;

function cleanTags(list: unknown, nameKey = 'name'): RecordingTag[] {
  // Last.fm sends a lone tag as an object rather than a one-element array.
  const items: any[] = Array.isArray(list) ? list : list && typeof list === 'object' ? [list] : [];
  const out: RecordingTag[] = [];
  for (const t of items) {
    const name = typeof t?.[nameKey] === 'string' ? t[nameKey].trim() : '';
    const count = Number(t?.count);
    if (name && Number.isFinite(count) && count > 0) out.push({ name, count });
  }
  return out;
}

/** Genres and tags of a MusicBrainz recording, merged (a name in both keeps the higher count). */
export async function mbRecordingTags(mbid: string): Promise<RecordingTag[]> {
  const data = await mbGet(`/recording/${encodeURIComponent(mbid)}`, { inc: 'genres+tags' }, TTL_HOURS);
  if (!data) return [];
  const merged = new Map<string, RecordingTag>();
  for (const t of [...cleanTags(data.genres), ...cleanTags(data.tags)]) {
    const k = t.name.toLowerCase();
    const prev = merged.get(k);
    if (!prev || t.count > prev.count) merged.set(k, t);
  }
  return [...merged.values()];
}

const quote = (s: string) => `"${s.replace(/(["\\])/g, '\\$1')}"`;

/** The MusicBrainz recording that is confidently this song, else null. */
export async function mbFindRecording(q: { artist: string; title: string; durationMs: number | null }): Promise<string | null> {
  const data = await mbGet('/recording', { query: `recording:${quote(q.title)} AND artist:${quote(q.artist)}`, limit: 10 }, TTL_HOURS);
  const wantArtist = norm(q.artist);
  for (const r of data?.recordings ?? []) {
    if (!r?.id || !(Number(r.score) >= 95)) continue; // a missing score is not a confident match
    if (titleSimilarity(String(r.title ?? ''), q.title) < 0.9) continue;
    const credits: any[] = Array.isArray(r['artist-credit']) ? r['artist-credit'] : [];
    if (!credits.some((c) => norm(c?.name ?? c?.artist?.name) === wantArtist)) continue;
    const len = Number(r.length);
    if (q.durationMs && len && Math.abs(len - q.durationMs) > 7000) continue;
    return String(r.id);
  }
  return null;
}

/** ListenBrainz recording-level tags per MBID (artist tags are ignored). MBIDs without tags are absent from the map. */
export async function lbRecordingTags(mbids: string[]): Promise<Map<string, RecordingTag[]>> {
  const out = new Map<string, RecordingTag[]>();
  for (let i = 0; i < mbids.length; i += LB_BATCH) {
    const batch = mbids.slice(i, i + LB_BATCH);
    const r = await providerFetch('listenbrainz', url(baseUrl('listenbrainz'), '/1/metadata/recording/', { recording_mbids: batch.join(','), inc: 'tag' }), { ttlHours: TTL_HOURS });
    if (!r.data) continue;
    for (const id of batch) {
      const tags = cleanTags(r.data[id]?.tag?.recording, 'tag');
      if (tags.length) out.set(id, tags);
    }
  }
  return out;
}

/**
 * Last.fm top tags of a track; "track not found" (error 6) is an empty result, any other Last.fm error throws.
 * Not cached: Last.fm sends errors with HTTP 200, which the response cache would keep for 30 days, and the tags are
 * stored in track_genres anyway (rechecked every 90 days).
 */
export async function lastfmTrackTags(q: { artist: string; title: string; mbid?: string | null; apiKey: string }): Promise<RecordingTag[]> {
  const r = await providerFetch('lastfm', url(baseUrl('lastfm'), '/2.0/', {
    method: 'track.gettoptags', artist: q.artist, track: q.title, mbid: q.mbid, autocorrect: 1, api_key: q.apiKey, format: 'json',
  }), { ttlHours: 0 });
  const d = r.data;
  if (!d) return [];
  if (d.error) {
    if (Number(d.error) === 6) return [];
    throw new Error(`lastfm: error ${d.error}${d.message ? ` (${d.message})` : ''}`);
  }
  return cleanTags(d.toptags?.tag);
}
