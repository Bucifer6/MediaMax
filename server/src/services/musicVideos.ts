import type { Item, User } from '@mediamax/shared';
import { db } from '../db.js';
import { parseJson } from '../util/misc.js';
import { accessClause, assertCanSee, selectItems } from './items.js';

/**
 * Music video libraries (Emby's "Music videos"): video items with an artist, linked to the music library's artist
 * pages and songs by name (or MusicBrainz artist id). Items stay plain `video` items so the player, detail page,
 * watch state and every list that already handles home videos work unchanged; what makes them music videos is the
 * `musicVideo` block in their extra JSON:
 *   { artist, album, artistKeys: [...], titleKey, mbArtist? }
 * The keys are written at scan time so the artist page and the song lookup are plain indexed-JSON comparisons
 * instead of normalising every title in JavaScript.
 */

/** Stored in items.extra under `musicVideo`. */
export interface MusicVideoExtra {
  artist: string;
  album: string | null;
  /** musicKey of the whole artist credit and of each artist in it ("A & B feat. C" → [a&b…, a, b, c]). */
  artistKeys: string[];
  titleKey: string;
  mbArtist?: string;
}

/** Case-, accent- and punctuation-insensitive key ("Beyoncé" = "beyonce", "AC/DC" = "acdc", "&" = "and"). */
export function musicKey(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Key for a song or video title: the bracketed parts ("(Official Video)", "[4K Remaster]") and a trailing
 * "feat. …" are left out, so a video named "Song (Official Music Video)" matches the song "Song".
 */
export function songKey(title: string): string {
  const bare = title.replace(/\s*[([{][^)\]}]*[)\]}]/g, ' ').replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, '');
  return musicKey(bare) || musicKey(title);
}

/** Every artist named in a credit: the credit itself and each part split on &, and, feat., ft., x, comma, slash. */
export function artistKeys(credit: string): string[] {
  const parts = credit.split(/\s*(?:&|,|;|\/|\s+and\s+|\s+x\s+|\s+(?:feat\.?|ft\.?|featuring|with|vs\.?)\s+)\s*/i);
  return [...new Set([musicKey(credit), ...parts.map(musicKey)].filter(Boolean))];
}

/**
 * Artist, title and year from a music video's file name: "Artist - Title (Year)" (Kodi / Emby / Plex). Without the
 * " - ", the title is the whole name and the artist the folder it is in ("Artist/Title.mkv"), when there is one.
 */
export function parseMusicVideoName(base: string, folder: string | null): { artist: string | null; title: string; year: number | null } {
  // Dotted scene-style names ("Artist.-.Title.2010") have no spaces; a name with spaces keeps its dots ("Mr. Brightside").
  let s = (base.includes(' ') ? base.replace(/_/g, ' ') : base.replace(/[._]+/g, ' ')).trim();
  let year: number | null = null;
  const y = s.match(/\s*[([]((?:19|20)\d{2})[)\]].*$/);
  if (y) {
    year = Number(y[1]);
    s = s.slice(0, y.index).trim();
  }
  const dash = s.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim(), year };
  return { artist: folder?.trim() || null, title: s, year };
}

/** The extra block for a music video. */
export function musicVideoExtra(artist: string, title: string, album: string | null, mbArtist: string | null): MusicVideoExtra {
  return { artist, album, artistKeys: artistKeys(artist), titleKey: songKey(title), ...(mbArtist ? { mbArtist } : {}) };
}

const MV_LIBS = "i.library_id IN (SELECT id FROM libraries WHERE type = 'musicvideos')";
const MV_WHERE = `i.type = 'video' AND i.parent_id IS NULL AND ${MV_LIBS}`;

/** The music library artist a music video is by (MusicBrainz id first, then the name), that the viewer can see. */
export function artistIdFor(user: User, mv: Pick<MusicVideoExtra, 'artist' | 'artistKeys' | 'mbArtist'>): string | null {
  const a = accessClause(user, 'i');
  const base = `SELECT i.id, i.title FROM items i WHERE i.type = 'artist' AND ${a.sql}`;
  if (mv.mbArtist) {
    const hit = db.get<{ id: string }>(`${base} AND json_extract(i.external_ids, '$.musicbrainzArtist') = ? LIMIT 1`, ...a.params, mv.mbArtist);
    if (hit) return hit.id;
  }
  // Exact name (any case) uses the title index; the punctuation-insensitive comparison only runs over the artists
  // whose names start like the credit's first artist.
  const exact = db.get<{ id: string }>(`${base} AND i.title = ? COLLATE NOCASE LIMIT 1`, ...a.params, mv.artist);
  if (exact) return exact.id;
  const keys = mv.artistKeys.length ? mv.artistKeys : artistKeys(mv.artist);
  const first = mv.artist.trim().charAt(0);
  if (!first) return null;
  const candidates = db.all<{ id: string; title: string }>(`${base} AND (substr(i.title, 1, 1) = ? COLLATE NOCASE OR substr(i.title, 1, 4) = 'The ' COLLATE NOCASE) LIMIT 2000`, ...a.params, first);
  // The whole credit first, then the first-named artist (a duet's video belongs to its lead artist's page).
  for (const k of keys) {
    const hit = candidates.find((c) => musicKey(c.title) === k);
    if (hit) return hit.id;
  }
  return null;
}

/** The music videos of a music library artist (by MusicBrainz id or name), oldest first. */
export function musicVideosForArtist(user: User, artistId: string): Item[] {
  const artist = assertCanSee(user, artistId);
  if (artist.type !== 'artist') return [];
  const key = musicKey(String(artist.title ?? ''));
  const mb = parseJson<Record<string, string>>(artist.external_ids, {}).musicbrainzArtist ?? null;
  if (!key && !mb) return [];
  return selectItems(user,
    `${MV_WHERE} AND (EXISTS (SELECT 1 FROM json_each(i.extra, '$.musicVideo.artistKeys') k WHERE k.value = ?)
      OR (? IS NOT NULL AND json_extract(i.extra, '$.musicVideo.mbArtist') = ?))`,
    [key, mb, mb], 'ORDER BY COALESCE(i.year, 9999), i.sort_title LIMIT 200');
}

/** The music video of a song: same artist (any artist the song credits) and title, ignoring case and punctuation. */
export function musicVideoForTrack(user: User, trackId: string): Item | null {
  const track = assertCanSee(user, trackId);
  if (track.type !== 'track') return null;
  const titleKey = songKey(String(track.title ?? ''));
  if (!titleKey) return null;
  const names = new Set<string>();
  const tagged = parseJson<{ tags?: { artist?: string | null } }>(track.extra, {}).tags?.artist;
  if (tagged) names.add(tagged);
  for (const r of db.all<{ name: string }>('SELECT name FROM track_artists WHERE track_id = ?', trackId)) names.add(r.name);
  const album = track.parent_id ? db.get<{ parent_id: string | null }>('SELECT parent_id FROM items WHERE id = ?', track.parent_id) : null;
  const artistId = track.grandparent_id ?? album?.parent_id ?? null;
  const artist = artistId ? db.get<{ title: string; external_ids: string }>('SELECT title, external_ids FROM items WHERE id = ?', artistId) : null;
  if (artist?.title) names.add(artist.title);
  const keys = [...new Set([...names].flatMap(artistKeys))];
  const mb = artist ? parseJson<Record<string, string>>(artist.external_ids, {}).musicbrainzArtist ?? null : null;
  if (!keys.length && !mb) return null;
  const [hit] = selectItems(user,
    `${MV_WHERE} AND json_extract(i.extra, '$.musicVideo.titleKey') = ?
      AND (EXISTS (SELECT 1 FROM json_each(i.extra, '$.musicVideo.artistKeys') k WHERE k.value IN (SELECT value FROM json_each(?)))
        OR (? IS NOT NULL AND json_extract(i.extra, '$.musicVideo.mbArtist') = ?))`,
    [titleKey, JSON.stringify(keys), mb, mb], 'ORDER BY i.added_at LIMIT 1');
  return hit ?? null;
}

/** "Recently added music videos" (Home row): the newest across every music video library the viewer can see. */
export function recentMusicVideos(user: User, limit: number): Item[] {
  return selectItems(user, MV_WHERE, [], `ORDER BY i.added_at DESC LIMIT ${Math.max(1, Math.min(60, Math.trunc(limit) || 20))}`);
}
