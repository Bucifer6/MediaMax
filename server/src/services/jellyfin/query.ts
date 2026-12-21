/** Jellyfin apps: `GET /Items` query parameters → Vibe's item queries. */
import type { Item, ItemSort, ItemType, PlaylistKind, User } from '@mediamax/shared';
import type { Paged } from '@mediamax/shared';
import { db, type Param } from '../../db.js';
import { accessClause, genres, getChildren, itemsByIds, listContainers, queryItems, queryWhere, selectItems } from '../items.js';
import { toInt } from '../../util/misc.js';
import type { JfQuery } from '../../routes/jellyfin/router.js';
import { FOLDERS, KIND, resolveItemGuid } from './dto/item.js';
import { vibeIdOf } from './ids.js';

/** Jellyfin type name (lower case) → Vibe types. `Series` is `show`, `BoxSet` is `collection`. */
const TYPES = new Map<string, ItemType[]>();
for (const [vibe, jf] of Object.entries(KIND)) TYPES.set(jf.toLowerCase(), [...(TYPES.get(jf.toLowerCase()) ?? []), vibe as ItemType]);

const SORT: Record<string, ItemSort> = {
  sortname: 'title', name: 'title', datecreated: 'addedAt', premieredate: 'releaseDate', productionyear: 'year',
  communityrating: 'rating', dateplayed: 'lastPlayed', random: 'random', indexnumber: 'index', parentindexnumber: 'index',
};

export const sortOf = (v: string | undefined): ItemSort | undefined => (v ? SORT[v.toLowerCase()] : undefined);
const guids = (q: JfQuery, name: string, kind: 'item' | 'person' | 'genre' | 'studio'): string[] =>
  q.list(name).map((g) => vibeIdOf(g, kind)).filter((x): x is string => !!x);

/**
 * A list of names: each value also split on `|` (the website joins `Genres`, `OfficialRatings` and `Tags` with `|`, the
 * Kotlin SDK with `,`), trimmed, empties dropped. A name holding a comma can't be asked for this way.
 */
function nameList(q: JfQuery, name: string): string[] {
  return q.list(name).flatMap((v) => v.split('|')).map((v) => v.trim()).filter(Boolean);
}

/**
 * The scope of a filter list: `ParentId` as a library the user may open (any other `ParentId`, a view included, leaves
 * nothing: `none`), `IncludeItemTypes` as Vibe types (names with none leave nothing).
 */
export function libraryScope(user: User, q: JfQuery): { libraryId?: string; types?: ItemType[]; none: boolean } {
  let libraryId: string | undefined;
  const parent = q.get('parentId');
  if (parent) {
    const r = resolveItemGuid(user, parent);
    if (r?.kind !== 'library') return { none: true };
    libraryId = r.lib.id;
  }
  const asked = q.list('includeItemTypes');
  if (!asked.length) return { libraryId, none: false };
  const types = [...new Set(asked.flatMap((t) => TYPES.get(t.toLowerCase()) ?? []))];
  return types.length ? { libraryId, types, none: false } : { none: true };
}

/** `WHERE` body and params for titles this user can see in a filter scope (library, types). */
function scopeWhere(user: User, s: { libraryId?: string; types?: ItemType[] }): { sql: string; params: Param[] } {
  const a = accessClause(user);
  let sql = a.sql;
  const params: Param[] = [...a.params];
  if (s.libraryId) { sql += ' AND i.library_id = ?'; params.push(s.libraryId); }
  if (s.types?.length) { sql += ' AND i.type IN (SELECT value FROM json_each(?))'; params.push(JSON.stringify(s.types)); }
  return { sql, params };
}

/** The genres, years (newest first) and ratings of the titles this user can see in a scope. */
export function filterValues(user: User, s: { libraryId?: string; types?: ItemType[] }): { genres: string[]; years: number[]; ratings: string[] } {
  const w = scopeWhere(user, s);
  const years = db.all<{ year: number }>(`SELECT DISTINCT i.year FROM items i WHERE ${w.sql} AND i.year IS NOT NULL ORDER BY i.year DESC`, ...w.params);
  const ratings = db.all<{ r: string }>(
    `SELECT DISTINCT i.content_rating r FROM items i WHERE ${w.sql} AND i.content_rating IS NOT NULL AND i.content_rating <> '' ORDER BY i.content_rating`, ...w.params);
  return { genres: genres(user, s.libraryId), years: years.map((r) => r.year), ratings: ratings.map((r) => r.r) };
}

/** Studios credited on a title this user can see in a scope, optionally whose name contains `search`, by name. */
export function visibleStudios(user: User, s: { libraryId?: string; types?: ItemType[]; search?: string }): string[] {
  const w = scopeWhere(user, s);
  let sql = `SELECT DISTINCT j.value name FROM items i, json_each(i.studios) j WHERE ${w.sql} AND i.studios IS NOT NULL AND j.value <> ''`;
  const params = [...w.params];
  if (s.search) {
    sql += " AND j.value LIKE ? ESCAPE '\\'";
    params.push(`%${s.search.replace(/[\\%_]/g, '\\$&')}%`);
  }
  return db.all<{ name: string }>(`${sql} ORDER BY j.value`, ...params).map((r) => r.name);
}

const AUDIO_TYPES = new Set<string>(['track', 'bookpart', 'podcastepisode']);
const VIDEO_TYPES = ['movie', 'episode', 'video'];
/** `MediaTypes` values → Vibe types. Values missing here (Book and others) are ignored. */
const MEDIA_TYPES: Record<string, string[]> = { audio: [...AUDIO_TYPES], video: VIDEO_TYPES, photo: ['photo'] };
const TITLE_KEYS = new Set(['sortname', 'name', 'indexnumber', 'parentindexnumber']);
const MUSIC_KEYS = new Set(['album', 'albumartist', 'artist', 'playcount']);

/**
 * An ORDER BY body for music lists (disc → track, album, artist, play count, several keys), or null when the
 * single-key path of `queryItems` is enough. Disc → track order stands in for the title only within one album
 * (`oneAlbum`, or after an `Album` key, which also keeps each album's songs together); wider song lists sort by title.
 * Several keys take this path too, except a DatePlayed list without a music key.
 * Built from column terms only: no bound parameters.
 */
export function musicOrder(keys: string[], orders: string[], oneAlbum = false): string | null {
  const lower = keys.map((k) => k.toLowerCase());
  // Without a music key, a DatePlayed list (the website's shows "Date played" is `DatePlayed,SortName`) takes the
  // single-key path, whose last-played sort dates a show by its episodes.
  const several = lower.length > 1 && !lower.includes('dateplayed');
  if (!(lower.some((k) => MUSIC_KEYS.has(k)) || several || (oneAlbum && lower.some((k) => TITLE_KEYS.has(k))))) return null;
  const terms: string[] = [];
  let byTrack = oneAlbum;
  lower.forEach((k, n) => {
    const dir = (orders[n] ?? orders[orders.length - 1] ?? '').toLowerCase() === 'descending' ? 'DESC' : 'ASC';
    let t: string | null = null;
    if (k === 'indexnumber' || k === 'parentindexnumber' || ((k === 'sortname' || k === 'name') && byTrack)) t = `COALESCE(i.parent_idx, 0) ${dir}, COALESCE(i.idx, 0) ${dir}`;
    else if (k === 'sortname' || k === 'name') t = `i.sort_title ${dir}`;
    else if (k === 'album') {
      // Two albums with the same title (two artists' "Greatest Hits") must not interleave their songs.
      t = `CASE WHEN i.type = 'track' THEN p.sort_title ELSE i.sort_title END ${dir}, i.parent_id ${dir}`;
      byTrack = true;
    }
    else if (k === 'albumartist' || k === 'artist') t = `CASE i.type WHEN 'track' THEN g.sort_title WHEN 'album' THEN p.sort_title ELSE i.sort_title END ${dir}`;
    else if (k === 'playcount') t = `COALESCE(ud.play_count, 0) ${dir}`;
    else if (k === 'dateplayed') t = `COALESCE(ud.last_played_at, '') ${dir}`;
    else if (k === 'datecreated') t = `i.added_at ${dir}`;
    else if (k === 'premieredate') t = `COALESCE(i.release_date, '') ${dir}`;
    else if (k === 'productionyear') t = `COALESCE(i.year, 0) ${dir}`;
    else if (k === 'communityrating') t = `COALESCE(i.community_rating, 0) ${dir}`;
    else if (k === 'random') t = 'RANDOM()';
    if (t && !terms.includes(t)) terms.push(t);
  });
  if (!terms.length) return null;
  if (!/^i\.sort_title (ASC|DESC)$/.test(terms[terms.length - 1])) terms.push('i.sort_title ASC');
  return terms.join(', ');
}

/** Collections holding at least one member the user can see (optionally one in `libraryId`): never a name they may not know. */
export function visibleCollections(user: User, libraryId?: string): Item[] {
  const a = accessClause(user, 'm');
  const where = `i.type = 'collection' AND EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id${libraryId ? ' AND m.library_id = ?' : ''} AND ${a.sql})`;
  return selectItems(user, where, [...(libraryId ? [libraryId] : []), ...a.params], 'ORDER BY i.sort_title');
}

/** True when `visibleCollections(user)` would list something. */
export function hasVisibleCollection(user: User): boolean {
  const a = accessClause(user, 'm');
  const where = `i.type = 'collection' AND EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND ${a.sql})`;
  return selectItems(user, where, a.params, 'LIMIT 1').length > 0;
}

/** The ids among `ids` (playlists) that hold at least one member this user can see. */
function withVisibleMember(user: User, ids: string[]): Set<string> {
  if (!ids.length) return new Set();
  const a = accessClause(user, 'm');
  const rows = db.all<{ collection_id: string }>(
    `SELECT DISTINCT ci.collection_id FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id IN (SELECT value FROM json_each(?)) AND ${a.sql}`,
    JSON.stringify(ids), ...a.params);
  return new Set(rows.map((r) => r.collection_id));
}

/**
 * Playlists this user may list: their own (even empty), their made-for-you ones, and other people's Liked Songs and shared
 * playlists only when one member is visible to them (access rules let everyone see those rows, but not every song).
 */
export function visiblePlaylists(user: User, kind?: PlaylistKind): Item[] {
  const seen = new Set<string>();
  const all: Item[] = [];
  for (const scope of ['mine', 'made', 'shared'] as const) {
    for (const it of listContainers(user, 'playlist', scope, kind)) {
      if (!seen.has(it.id)) { seen.add(it.id); all.push(it); }
    }
  }
  const others = withVisibleMember(user, all.filter((it) => !it.mine).map((it) => it.id));
  return all.filter((it) => it.mine || others.has(it.id));
}

/** True when `visiblePlaylists(user)` would list something. */
export function hasVisiblePlaylist(user: User): boolean {
  const a = accessClause(user, 'm');
  const where = `i.type = 'playlist' AND (i.owner_id = ? OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND ${a.sql}))`;
  return selectItems(user, where, [user.id, ...a.params], 'LIMIT 1').length > 0;
}

/** The playlist kind a library's Playlists tab shows; a library type missing here has none. */
const LIBRARY_PLAYLIST_KIND: Record<string, PlaylistKind> = {
  music: 'music', movies: 'video', shows: 'video', videos: 'video', musicvideos: 'video',
  'iptv-movies': 'video', 'iptv-shows': 'video', 'iptv-videos': 'video', 'iptv-musicvideos': 'video',
  audiobooks: 'audiobooks', podcasts: 'podcasts',
};

/** A playlist list, filtered, sorted and paged in memory. */
function playlistPage(user: User, q: JfQuery, kind: PlaylistKind | undefined, limit: number, offset: number): Paged<Item> {
  let list = visiblePlaylists(user, kind);
  const search = q.get('searchTerm')?.toLowerCase();
  if (search) list = list.filter((it) => it.title.toLowerCase().includes(search));
  const by = q.list('sortBy')[0]?.toLowerCase();
  if (by === 'sortname' || by === 'name') list = [...list].sort((a, b) => (a.sortTitle < b.sortTitle ? -1 : a.sortTitle > b.sortTitle ? 1 : 0));
  else if (by === 'datecreated') list = [...list].sort((a, b) => (a.addedAt < b.addedAt ? -1 : a.addedAt > b.addedAt ? 1 : 0));
  if (q.get('sortOrder')?.toLowerCase() === 'descending') list = [...list].reverse();
  return { items: list.slice(offset, offset + limit), total: list.length, limit, offset };
}

/** The lower-cased single entry of `IncludeItemTypes` when exactly one is given, else null. */
export function soleType(q: JfQuery): string | null {
  const asked = q.list('includeItemTypes');
  return asked.length === 1 ? asked[0].toLowerCase() : null;
}

/**
 * `IncludeItemTypes`, `ExcludeItemTypes` and `MediaTypes` as Vibe types: `include` absent means any type; null means the
 * filters leave nothing. Names with no Vibe type (Person, TvChannel, LiveTvProgram, Book, ...) are ignored, except that
 * an include list naming only such types leaves nothing.
 */
export function jfTypeFilter(q: JfQuery): { include?: ItemType[]; exclude: ItemType[] } | null {
  const asked = q.list('includeItemTypes');
  const exclude = [...new Set(q.list('excludeItemTypes').flatMap((t) => TYPES.get(t.toLowerCase()) ?? []))];
  const media = [...new Set(q.list('mediaTypes').flatMap((t) => MEDIA_TYPES[t.toLowerCase()] ?? []))] as ItemType[];
  let include: ItemType[] | undefined;
  if (asked.length) {
    include = [...new Set(asked.flatMap((t) => TYPES.get(t.toLowerCase()) ?? []))];
    if (media.length) include = include.filter((t) => media.includes(t));
  } else if (media.length) include = media;
  if (!include) return { exclude };
  include = include.filter((t) => !exclude.includes(t));
  return include.length ? { include, exclude } : null;
}

/**
 * People whose name contains `term`, credited on a title the user can see (at most 500 such titles), by name, paged.
 * `total` counts every distinct name.
 */
export function searchPersons(user: User, term: string, page: { startIndex: number; limit: number }): { names: string[]; total: number } {
  if (!term) return { names: [], total: 0 };
  const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
  // Titles the user can see that have a matching person, then those titles' people.
  const seen = queryWhere(user, "EXISTS (SELECT 1 FROM item_people p WHERE p.item_id = i.id AND p.name LIKE ? ESCAPE '\\')", [like], 'title', 'asc', 500, 0);
  if (!seen.items.length) return { names: [], total: 0 };
  const ids = JSON.stringify(seen.items.map((i) => i.id));
  const from = "FROM item_people WHERE item_id IN (SELECT value FROM json_each(?)) AND name LIKE ? ESCAPE '\\'";
  const total = db.get<{ n: number }>(`SELECT COUNT(DISTINCT name) n ${from}`, ids, like)!.n;
  const rows = db.all<{ name: string }>(`SELECT DISTINCT name ${from} ORDER BY name LIMIT ? OFFSET ?`, ids, like, Math.max(0, page.limit), Math.max(0, page.startIndex));
  return { names: rows.map((r) => r.name), total };
}

export function itemsQuery(user: User, q: JfQuery): Paged<Item> {
  const limit = toInt(q.int('limit'), 100, 1, 500);
  const offset = toInt(q.int('startIndex'), 0, 0);
  const empty: Paged<Item> = { items: [], total: 0, limit, offset };

  if (q.get('ids') !== undefined) {
    const ids = guids(q, 'ids', 'item');
    const all = itemsByIds(user, ids);
    return { items: all.slice(offset, offset + limit), total: all.length, limit, offset };
  }

  const onlyBoxSets = (() => {
    const asked = q.list('includeItemTypes').flatMap((t) => TYPES.get(t.toLowerCase()) ?? []);
    return asked.length > 0 && asked.every((t) => t === 'collection');
  })();
  /** Browsing the Collections view: collections only, through the same filters as any other list. */
  let collectionsView = false;
  /** Browsing the Playlists view: playlists only, listed by `playlistPage`. */
  let playlistsView = false;

  let libraryId: string | undefined;
  let parentId: string | undefined;
  let ancestorId: string | undefined;
  let albumParent = false;
  const recursive = q.bool('recursive') === true;
  const parent = q.get('parentId');
  if (parent) {
    const m = vibeIdOf(parent, 'library');
    if (m) libraryId = m;
    else {
      // Resolved through the access rules: a parent the user can't see gives an empty list.
      const r = resolveItemGuid(user, parent);
      if (r?.kind === 'view') {
        if (r.view === 'playlists') playlistsView = true;
        else if (r.view === 'collections') collectionsView = true;
        else return empty;
      } else if (r?.kind !== 'item') return empty;
      else if (r.item.type === 'collection' || r.item.type === 'playlist') return getChildren(user, r.item.id, { limit, offset });
      else if (recursive && (r.item.type === 'show' || r.item.type === 'artist')) ancestorId = r.item.id;
      else {
        parentId = r.item.id;
        albumParent = r.item.type === 'album';
      }
    }
  }

  let types: string[] | undefined;
  const asked = q.list('includeItemTypes');
  const onlyPlaylists = asked.length > 0 && asked.every((t) => t.toLowerCase() === 'playlist');
  if (playlistsView) return asked.length && !onlyPlaylists ? empty : playlistPage(user, q, undefined, limit, offset);
  if (onlyPlaylists && !parentId && !ancestorId) {
    if (!libraryId) return playlistPage(user, q, undefined, limit, offset);
    const lib = db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', libraryId);
    const kind = lib ? LIBRARY_PLAYLIST_KIND[lib.type] : undefined;
    return kind ? playlistPage(user, q, kind, limit, offset) : empty;
  }
  const filters = q.list('filters').map((f) => f.toLowerCase());
  const mediaTypes = [...new Set(q.list('mediaTypes').flatMap((t) => MEDIA_TYPES[t.toLowerCase()] ?? []))];
  if (collectionsView) {
    types = asked.length && !onlyBoxSets ? [] : ['collection'];
    if (!types.length) return empty;
  } else if (asked.length) {
    types = [...new Set(asked.flatMap((t) => TYPES.get(t.toLowerCase()) ?? []))];
    if (!types.length) return empty;
  } else if (mediaTypes.length) {
    types = mediaTypes;
  } else if (filters.includes('isfolder') !== filters.includes('isnotfolder')) {
    const folder = filters.includes('isfolder');
    types = (Object.keys(KIND) as ItemType[]).filter((t) => FOLDERS.has(t) === folder);
  } else if (recursive && libraryId) {
    const lib = db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', libraryId);
    if (lib?.type === 'movies' || lib?.type === 'iptv-movies') types = ['movie'];
    else if (lib?.type === 'shows' || lib?.type === 'iptv-shows') types = ['show'];
  }

  if (mediaTypes.length && types) {
    types = types.filter((t) => mediaTypes.includes(t));
    if (!types.length) return empty;
  }
  // ExcludeItemTypes: removed from a typed list (nothing left → empty page), else one NOT IN condition below.
  const typeFilter = jfTypeFilter(q);
  if (!typeFilter) return empty;
  const excluded = typeFilter.exclude;
  if (excluded.length && types) {
    types = types.filter((t) => !(excluded as string[]).includes(t));
    if (!types.length) return empty;
  }
  const favorite = q.bool('isFavorite') === true || ['isfavorite', 'isfavoriteorlikes', 'likes'].some((f) => filters.includes(f)) ? true : undefined;
  let played: boolean | undefined = q.bool('isPlayed');
  if (played === undefined) played = filters.includes('isplayed') ? true : filters.includes('isunplayed') ? false : undefined;
  const resumable = filters.includes('isresumable');
  const people = guids(q, 'personIds', 'person');
  const genreNames = [...nameList(q, 'genres'), ...guids(q, 'genreIds', 'genre')];
  const genre = genreNames.length === 1 ? genreNames[0] : undefined;
  const years = [...new Set(q.list('years').filter((y) => /^-?\d+$/.test(y)).map(Number))];
  const ratings = [...new Set(nameList(q, 'officialRatings'))];
  const studios = [...new Set([...guids(q, 'studioIds', 'studio'), ...nameList(q, 'studios')])];
  // A list that is given but leaves nothing (no whole years, studio GUIDs that resolve to nothing) gives an empty page.
  if ((q.list('years').length && !years.length) || ((q.list('studioIds').length || q.list('studios').length) && !studios.length)) return empty;
  const search = q.get('searchTerm');
  const letter = q.get('nameStartsWith');
  const sort = sortOf(q.list('sortBy')[0]);
  const order = q.get('sortOrder')?.toLowerCase() === 'descending' ? 'desc' : q.get('sortOrder') ? 'asc' : undefined;
  const exclude = new Set(guids(q, 'excludeItemIds', 'item'));
  const done = (r: Paged<Item>): Paged<Item> => (exclude.size ? { ...r, items: r.items.filter((i) => !exclude.has(i.id)) } : r);

  // queryItems has no resumable or person filters: pass them as one extra condition, so every other rule stays shared.
  const conds: string[] = [];
  const extraParams: Param[] = [];
  if (resumable) conds.push('ud.position_ms > 0');
  if (excluded.length && !types) {
    conds.push('i.type NOT IN (SELECT value FROM json_each(?))');
    extraParams.push(JSON.stringify(excluded));
  }
  for (const name of people) {
    conds.push("EXISTS (SELECT 1 FROM json_each(i.people) j WHERE json_extract(j.value,'$.name') = ?)");
    extraParams.push(name);
  }
  if (years.length) {
    conds.push('i.year IN (SELECT value FROM json_each(?))');
    extraParams.push(JSON.stringify(years));
  }
  if (ratings.length) {
    conds.push('i.content_rating IN (SELECT value FROM json_each(?))');
    extraParams.push(JSON.stringify(ratings));
  }
  if (studios.length) {
    conds.push('EXISTS (SELECT 1 FROM json_each(i.studios) s WHERE s.value IN (SELECT value FROM json_each(?)))');
    extraParams.push(JSON.stringify(studios));
  }
  if (genreNames.length > 1) {
    conds.push('EXISTS (SELECT 1 FROM json_each(i.genres) j WHERE j.value IN (SELECT value FROM json_each(?)))');
    extraParams.push(JSON.stringify(genreNames));
  }
  // Album, artist and credit filters. Each id list is one JSON parameter; a list that resolves to nothing gives an empty page.
  const idList = (name: string): string | null | undefined => {
    if (!q.list(name).length) return undefined;
    const ids = [...new Set(guids(q, name, 'item'))];
    return ids.length ? JSON.stringify(ids) : null;
  };
  const albumIds = idList('albumIds');
  const albumArtistIds = idList('albumArtistIds');
  const artistIds = idList('artistIds');
  const contributingIds = idList('contributingArtistIds');
  if (albumIds === null || albumArtistIds === null || artistIds === null || contributingIds === null) return empty;
  const oneAlbum = albumParent || (!!albumIds && (JSON.parse(albumIds) as string[]).length === 1);
  const orderBody = musicOrder(q.list('sortBy'), q.list('sortOrder'), oneAlbum);
  const IN = 'IN (SELECT value FROM json_each(?))';
  const albumArtistCond = `((i.type = 'album' AND i.parent_id ${IN}) OR (i.type <> 'album' AND i.grandparent_id ${IN}))`;
  /** Credited on a song (any), or, for an album, on a song this viewer can see (the access params follow the two lists). */
  const credited = (json: string): { sql: string; params: Param[] } => {
    const a = accessClause(user, 'xt');
    const sql = `(EXISTS (SELECT 1 FROM track_artists ta WHERE ta.track_id = i.id AND ta.artist_id ${IN}) OR (i.type = 'album' AND EXISTS (SELECT 1 FROM items xt JOIN track_artists ta ON ta.track_id = xt.id WHERE xt.parent_id = i.id AND ta.artist_id ${IN} AND ${a.sql})))`;
    return { sql, params: [json, json, ...a.params] };
  };
  if (albumIds) {
    conds.push(`i.parent_id ${IN}`);
    extraParams.push(albumIds);
  }
  if (albumArtistIds) {
    conds.push(albumArtistCond);
    extraParams.push(albumArtistIds, albumArtistIds);
  }
  if (artistIds) {
    const c = credited(artistIds);
    conds.push(`(${albumArtistCond} OR ${c.sql})`);
    extraParams.push(artistIds, artistIds, ...c.params);
  }
  if (contributingIds) {
    const c = credited(contributingIds);
    conds.push(`(${c.sql} AND NOT ${albumArtistCond})`);
    extraParams.push(...c.params, contributingIds, contributingIds);
  }
  // Collections have no library of their own and pass accessClause: list one only when the user can see a member
  // (in `libraryId`, when given). Applies to every query that can return collections (typed, mixed or untyped).
  const boxSetsOnly = types?.length === 1 && types[0] === 'collection';
  if (!types || types.includes('collection')) {
    const a = accessClause(user, 'm');
    conds.push(`(i.type <> 'collection' OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id${libraryId && boxSetsOnly ? ' AND m.library_id = ?' : ''} AND ${a.sql}))`);
    if (libraryId && boxSetsOnly) extraParams.push(libraryId);
    extraParams.push(...a.params);
  }
  // Playlists have no library and pass accessClause too: someone else's is listed only with a member this viewer can see.
  if (!types || types.includes('playlist')) {
    const a = accessClause(user, 'm');
    conds.push(`(i.type <> 'playlist' OR i.owner_id = ? OR EXISTS (SELECT 1 FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = i.id AND ${a.sql}))`);
    extraParams.push(user.id, ...a.params);
  }
  const extra = conds.length || orderBody ? { where: conds.join(' AND ') || '1', params: extraParams, ...(orderBody ? { orderBy: orderBody } : {}) } : undefined;

  return done(queryItems(user, {
    libraryId: boxSetsOnly ? undefined : libraryId, parentId, ancestorId, type: types?.join(','), genre,
    search, letter, played, favorite, sort, order, limit, offset,
  }, extra));
}

/** The canonical spelling of a genre this user can see (compared without regard to case), else null. */
export function visibleGenre(user: User, name: string, libraryId?: string): string | null {
  const want = name.toLowerCase();
  return genres(user, libraryId).find((g) => g.toLowerCase() === want) ?? null;
}
