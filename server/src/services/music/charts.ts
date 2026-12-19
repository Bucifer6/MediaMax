/**
 * Weekly charts, once per server: a Top 100 per configured country from Apple's public most-played feed and Top
 * Worldwide from Deezer's chart, both free and keyless. Each song is matched to the library (the playlist import
 * matcher, over every music track: what each person may hear is applied when their chart playlist is built), and a
 * song the library lacks gets the MusicBrainz release group of its album, so it can be requested. Stored in
 * `music_charts` as `ChartEntry[]` in chart order, with the chart's English title.
 *
 * A chart that can't be fetched, isn't JSON or comes back empty keeps last week's row. MusicBrainz lookups (about a
 * second each, up to a few hundred a week) stop at the first failure of a run, leaving the rest without a release
 * group until the next run; one already found for the same artist and title (in any stored chart) is reused instead
 * of asked again. The run never throws.
 *
 * Each person's chart playlists (`chart-<key>`, publish.ts) hold the matched songs they may hear, in chart order
 * (chartTrackIds); what a chart has that their playlist lacks is listed by chartMissing, with what can be requested.
 */
import type { ChartEntry, ChartMissingResponse, MusicSettings, User } from '@mediamax/shared';
import { db } from '../../db.js';
import { nowIso, parseJson } from '../../util/misc.js';
import { logger } from '../../util/log.js';
import { notFound } from '../../util/errors.js';
import { accessClause } from '../items.js';
import { baseUrl, inBackground, norm, providerFetch, url } from '../metadata/http.js';
import { LibraryIndex, matchTrack } from '../playlistImport/match.js';
import { instanceFor } from '../arr/client.js';
import { findAvailable } from '../requests.js';
import { requestLevel } from '../requestPerms.js';
import { translator } from '../translate.js';
import { allowedTracks } from './allowed.js';
import { getFeatureMap } from './featureMap.js';
import { mbGet } from './musicbrainz.js';
import { getMusicSettings } from './settings.js';
import { isMbid } from './tags.js';

const log = logger('charts');

const WORLD = 'world';
const SIZE = 100;
/** A MusicBrainz search result scoring lower is taken for another song. */
const MIN_SCORE = 90;
/** The names these charts go by; other countries by their English name ("Romania"). */
const SHORT_NAMES: Record<string, string> = { us: 'USA', gb: 'UK' };

/** The charts this server keeps: one per configured country, then `world`. */
export function chartKeys(settings: MusicSettings = getMusicSettings()): string[] {
  return [...settings.charts.countries, WORLD];
}

function countryName(code: string): string {
  if (SHORT_NAMES[code]) return SHORT_NAMES[code];
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code.toUpperCase()) ?? code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}

/**
 * A chart's title as a translation key: "Top Worldwide", or "Top 100 {country}" with the country's English name
 * (clients show `titleVars` as they are).
 */
export function chartTitle(key: string): { titleKey: string; titleVars?: Record<string, string> } {
  return key === WORLD ? { titleKey: 'music.made.topWorldwide' } : { titleKey: 'music.made.topCountry', titleVars: { country: countryName(key) } };
}

/** The stored chart for a key, null before its first successful fetch. */
export function storedChart(key: string): { title: string; fetchedAt: string; entries: ChartEntry[] } | null {
  const r = db.get<{ title: string; fetched_at: string; entries: string }>('SELECT title, fetched_at, entries FROM music_charts WHERE key = ?', key);
  return r ? { title: r.title, fetchedAt: r.fetched_at, entries: parseJson<ChartEntry[]>(r.entries, []) } : null;
}

type Song = Pick<ChartEntry, 'rank' | 'title' | 'artist' | 'album' | 'coverUrl'> & { durationMs: number | null };

/** Longest title, artist or album name kept from a feed. */
const MAX_TEXT = 300;
/** Longest cover URL kept from a feed. */
const MAX_URL = 1000;

const text = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, MAX_TEXT).trim() : '');
/** A feed's cover URL, kept only when it is https and of a sane length (every client shows it). */
const cover = (v: unknown) => (typeof v === 'string' && /^https:\/\//i.test(v.trim()) && v.trim().length <= MAX_URL ? v.trim() : null);

/**
 * A chart's songs as the source lists them (rank = place in its list). Not cached: the chart changes every week, and
 * a cached answer would be the one read next week. Throws when the source fails or doesn't answer JSON.
 */
async function fetchChart(key: string): Promise<Song[]> {
  let songs: Song[];
  if (key === WORLD) {
    const r = await providerFetch('deezer', url(baseUrl('deezer'), '/chart/0/tracks', { limit: SIZE }), { ttlHours: 0 });
    const list: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
    songs = list.map((t, i) => ({
      rank: i + 1, title: text(t?.title), artist: text(t?.artist?.name), album: text(t?.album?.title) || null,
      coverUrl: cover(t?.album?.cover_medium), durationMs: Number(t?.duration) > 0 ? Number(t.duration) * 1000 : null,
    }));
  } else {
    const r = await providerFetch('appleCharts', url(baseUrl('appleCharts'), `/api/v2/${encodeURIComponent(key)}/music/most-played/${SIZE}/songs.json`), { ttlHours: 0 });
    const list: any[] = Array.isArray(r.data?.feed?.results) ? r.data.feed.results : [];
    songs = list.map((t, i) => ({ rank: i + 1, title: text(t?.name), artist: text(t?.artistName), album: null, coverUrl: cover(t?.artworkUrl100), durationMs: null }));
  }
  return songs.filter((s) => s.title && s.artist).slice(0, SIZE);
}

const quote = (s: string) => `"${s.replace(/(["\\])/g, '\\$1')}"`;

/** The release group of the album of MusicBrainz's best match for the song, null when none is confident. Throws on failure. */
async function releaseGroupOf(artist: string, title: string): Promise<string | null> {
  const data = await mbGet('/recording', { query: `recording:${quote(title)} AND artist:${quote(artist)}`, limit: 5 });
  const best = data?.recordings?.[0];
  if (!best || !(Number(best.score) >= MIN_SCORE)) return null;
  const releases: any[] = Array.isArray(best.releases) ? best.releases : [];
  const id = releases.map((r) => r?.['release-group']?.id).find(isMbid);
  return id ?? null;
}

const songKey = (artist: string, title: string) => `${norm(artist)}\u0000${norm(title)}`;

/** Release groups already found for a song (artist + title), in any stored chart. */
function knownReleaseGroups(): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of db.all<{ entries: string }>('SELECT entries FROM music_charts')) {
    for (const e of parseJson<ChartEntry[]>(r.entries, [])) if (e.releaseGroup) out.set(songKey(e.artist, e.title), e.releaseGroup);
  }
  return out;
}

/** One run over every chart; returns how many charts were stored. */
async function refresh(): Promise<number> {
  let stored = 0;
  const known = knownReleaseGroups();
  const en = translator('en');
  let index: LibraryIndex | null = null;
  let mbFailed = false;
  for (const key of chartKeys()) {
    let songs: Song[];
    try {
      songs = await fetchChart(key);
    } catch (e) {
      log.warn(`chart ${key}: not fetched (${(e as Error).message}); last week's is kept`);
      continue;
    }
    if (!songs.length) {
      log.warn(`chart ${key}: the source listed no songs; last week's is kept`);
      continue;
    }
    index ??= await LibraryIndex.buildAll();
    const entries: ChartEntry[] = [];
    for (const s of songs) {
      const m = matchTrack(index, { key: String(s.rank), title: s.title, artists: [s.artist], album: s.album, durationMs: s.durationMs });
      // A loose match (`check`) is kept, as the playlist importer keeps it: the library has the song.
      const itemId = m.status !== 'missing' ? m.itemId : null;
      let releaseGroup: string | null = null;
      if (!itemId) {
        const k = songKey(s.artist, s.title);
        releaseGroup = known.get(k) ?? null;
        if (!releaseGroup && !mbFailed) {
          try {
            releaseGroup = await releaseGroupOf(s.artist, s.title);
            if (releaseGroup) known.set(k, releaseGroup);
          } catch (e) {
            mbFailed = true;
            log.warn(`MusicBrainz: album lookups for chart songs stopped until the next run (${(e as Error).message})`);
          }
        }
      }
      entries.push({ rank: s.rank, title: s.title, artist: s.artist, album: s.album, coverUrl: s.coverUrl, itemId, releaseGroup });
    }
    const { titleKey, titleVars } = chartTitle(key);
    db.run('INSERT OR REPLACE INTO music_charts (key, title, fetched_at, entries) VALUES (?, ?, ?, ?)', key, en(titleKey, titleVars), nowIso(), JSON.stringify(entries));
    stored++;
  }
  return stored;
}

let running: Promise<number> | null = null;

/**
 * Fetch every chart, match it to the library and store it (see the header). Takes minutes when many songs need a
 * MusicBrainz lookup: start it without waiting where nobody waits for it. A call while a run is going joins that run.
 * Resolves to how many charts were stored (0 when every source failed or the run failed).
 */
export function refreshCharts(): Promise<number> {
  running ??= inBackground(refresh)
    .catch((e) => {
      log.warn(`charts: refresh failed (${(e as Error).message})`);
      return 0;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/* ------------------------- per person ------------------------- */

/** A chart playlist with fewer songs the person may hear is not made (or is removed). */
export const MIN_CHART_SONGS = 10;
const CHART_PREFIX = 'chart-';

/** The chart key of a generated kind (`chart-us` → `us`), null for other kinds. */
export const chartKeyOf = (kind: string): string | null => (kind.startsWith(CHART_PREFIX) ? kind.slice(CHART_PREFIX.length) || null : null);

/** Whether a track may be heard by the person: allowedTracks (library access, rating limit, enforced restrictions). */
function hearable(user: User): (id: string) => boolean {
  const allowed = allowedTracks(user);
  const map = getFeatureMap(); // after allowedTracks, which may reload it
  return (id) => {
    const t = map.byId(id);
    return !!t && !!allowed[t.idx];
  };
}

/**
 * The person's playlist of a stored chart: the matched songs they may hear, in chart order; [] (no playlist) when
 * there are fewer than 10 or the chart was never fetched.
 */
export function chartTrackIds(user: User, key: string, mayHear: (id: string) => boolean = hearable(user)): string[] {
  const ids = (storedChart(key)?.entries ?? []).map((e) => e.itemId).filter((id): id is string => !!id && mayHear(id));
  const unique = [...new Set(ids)];
  return unique.length >= MIN_CHART_SONGS ? unique : [];
}

/**
 * An album request's state for the missing list: in the library, requested, or neither. An album counts as in the
 * library only where the person can see it (one in a library they can't open, found directly or through a delivered
 * request, is `none`: the list never tells them what such a library holds).
 */
function albumStatus(user: User, releaseGroup: string | null): 'none' | 'requested' | 'available' {
  if (!releaseGroup) return 'none';
  const acc = accessClause(user, 'i');
  const visible = (id: string | null | undefined) => !!id && !!db.get(`SELECT 1 FROM items i WHERE i.id = ? AND ${acc.sql}`, id, ...acc.params);
  if (visible(findAvailable(releaseGroup, 'album'))) return 'available';
  // The latest request still live (declined or failed ones can be asked again), as New releases shows it.
  const req = db.get<{ status: string; item_id: string | null }>(
    "SELECT status, item_id FROM media_requests WHERE media_type = 'album' AND tmdb_id = ? AND status NOT IN ('declined','failed') ORDER BY requested_at DESC LIMIT 1", releaseGroup);
  if (!req) return 'none';
  if (req.status === 'available') return visible(req.item_id) ? 'available' : 'none';
  return 'requested';
}

/**
 * GET /music/charts/:playlistId/missing: the chart songs the person's own chart playlist lacks (see
 * ChartMissingResponse). Not found unless the playlist is the person's own chart playlist. A song in the library that
 * the person may not hear is listed without its id.
 */
export function chartMissing(user: User, playlistId: string): ChartMissingResponse {
  const row = db.get<{ owner_id: string | null; generated: string | null }>("SELECT owner_id, generated FROM items WHERE id = ? AND type = 'playlist'", playlistId);
  const key = row?.owner_id === user.id && row.generated ? chartKeyOf(row.generated) : null;
  if (!key) throw notFound('Playlist not found');
  const mayHear = hearable(user);
  const mayRequest = requestLevel(user, 'album') !== 'none' && !!instanceFor('lidarr');
  const entries = (storedChart(key)?.entries ?? [])
    .filter((e) => !e.itemId || !mayHear(e.itemId))
    .map((e) => {
      const status = albumStatus(user, e.releaseGroup);
      // Nothing to ask for once it is requested or in the library.
      return { ...e, itemId: null, request: { status, canRequest: mayRequest && !!e.releaseGroup && status === 'none' } };
    });
  return { entries };
}
