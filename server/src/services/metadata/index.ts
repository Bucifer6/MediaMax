import { db, type Row } from '../../db.js';
import { nowIso, parseJson, sortTitle } from '../../util/misc.js';
import { stableId } from '../../util/ids.js';
import { registerImage } from '../images.js';
import { logger } from '../../util/log.js';
import * as tmdb from './tmdb.js';
import { applyPluginMetadata } from '../plugins.js';
import { saveSchedule } from '../schedule.js';
import { invalidate as invalidateFeatures, invalidateChangedParents, parentFieldsKey } from '../music/featureMap.js';
import { invalidateAllowed } from '../music/allowed.js';
import { protectedFields } from './protected.js';
import { askedAgain, inBackground } from './http.js';
import { applyBuiltinProviders, episodeOrderOf, isLocalImage, prefersArtFrom, providerReady, providersFor } from './builtin.js';

const log = logger('metadata');

/** Fields TMDB sets (reported to the built-in providers so a Fix-match refresh doesn't overwrite them again). */
const TMDB_FIELDS = ['title', 'originalTitle', 'overview', 'tagline', 'year', 'releaseDate', 'communityRating', 'contentRating', 'genres', 'studios', 'people', 'trailerUrl'];

/** TMDB artwork replaces remote art only when TMDB is the admin's preferred source; local art always stays. */
const takeArt = (item: Row, kind: 'poster' | 'backdrop' | 'logo', locked: Set<string>, url: string | null | undefined) =>
  !!url && !locked.has(kind) && (!item[kind] || (prefersArtFrom(item.type, 'tmdb') && !isLocalImage(item[kind])));

function applyMeta(item: Row, meta: tmdb.RemoteMeta, touched?: Set<string>) {
  const locked = protectedFields(item);
  const ids = { ...parseJson<Record<string, string>>(item.external_ids, {}), tmdb: meta.tmdbId, ...(meta.imdbId ? { imdb: meta.imdbId } : {}), ...(meta.tvdbId ? { tvdb: meta.tvdbId } : {}) };
  const patch: Row = { external_ids: JSON.stringify(ids), metadata_fetched_at: nowIso(), updated_at: nowIso() };
  const set = (field: string, col: string, v: unknown) => {
    if (locked.has(field) || v === undefined || v === null || (Array.isArray(v) && !v.length)) return;
    patch[col] = Array.isArray(v) ? JSON.stringify(v) : v;
  };
  set('title', 'title', meta.title);
  if (patch.title && !locked.has('sortTitle')) patch.sort_title = sortTitle(meta.title);
  set('originalTitle', 'original_title', meta.originalTitle);
  set('overview', 'overview', meta.overview);
  set('tagline', 'tagline', meta.tagline);
  set('year', 'year', meta.year);
  set('releaseDate', 'release_date', meta.releaseDate);
  set('communityRating', 'community_rating', meta.rating);
  set('contentRating', 'content_rating', meta.contentRating);
  set('genres', 'genres', meta.genres);
  set('studios', 'studios', meta.studios);
  set('people', 'people', meta.people);
  set('trailerUrl', 'trailer_url', meta.trailerUrl);
  // Local artwork wins over remote unless missing.
  if (takeArt(item, 'poster', locked, meta.poster)) patch.poster = registerImage(meta.poster);
  if (takeArt(item, 'backdrop', locked, meta.backdrop)) patch.backdrop = registerImage(meta.backdrop);
  if (takeArt(item, 'logo', locked, meta.logo)) patch.logo = registerImage(meta.logo);
  // Kept in the extra JSON (no columns needed): the original language drives the "Original" audio preference; the
  // studios / networks with logos are shown on detail pages (logos registered as images, served by the proxy).
  const extra = parseJson<Record<string, unknown>>(item.extra, {});
  const nextExtra = { ...extra };
  if (meta.originalLanguage && /^[a-z]{2,3}$/i.test(meta.originalLanguage)) nextExtra.originalLanguage = meta.originalLanguage.toLowerCase();
  if (meta.companies?.length) nextExtra.companies = meta.companies.map((c) => ({ id: c.id, name: c.name, kind: c.kind, logo: registerImage(c.logo) }));
  if (JSON.stringify(nextExtra) !== JSON.stringify(extra)) patch.extra = JSON.stringify(nextExtra);
  if (meta.rating && !locked.has('ratings')) patch.ratings = JSON.stringify({ ...parseJson<Record<string, number>>(item.ratings, {}), tmdb: meta.rating });
  db.update('items', item.id, patch);
  Object.assign(item, patch);
  if (touched) {
    const vals: Record<string, unknown> = {
      title: meta.title, originalTitle: meta.originalTitle, overview: meta.overview, tagline: meta.tagline, year: meta.year, releaseDate: meta.releaseDate,
      communityRating: meta.rating, contentRating: meta.contentRating, genres: meta.genres, studios: meta.studios, people: meta.people, trailerUrl: meta.trailerUrl,
    };
    for (const f of TMDB_FIELDS) if (vals[f] != null && vals[f] !== '' && !(Array.isArray(vals[f]) && !(vals[f] as unknown[]).length)) touched.add(f);
    for (const k of ['poster', 'backdrop', 'logo']) if (patch[k]) touched.add(k);
  }
}

async function enrichMovie(item: Row, touched?: Set<string>): Promise<boolean> {
  const ids = parseJson<Record<string, string>>(item.external_ids, {});
  let id: string | null = ids.tmdb ?? null;
  if (!id && ids.imdb) id = (await tmdb.findByImdb(ids.imdb)).movie ?? null;
  if (!id) id = await tmdb.searchMovie(item.title, item.year);
  if (!id) {
    db.run('UPDATE items SET metadata_fetched_at = ? WHERE id = ?', nowIso(), item.id);
    return false;
  }
  const meta = await tmdb.movieDetails(id);
  if (!meta) return false;
  applyMeta(item, meta, touched);
  // Automatic box-set collections (Emby-style).
  if (meta.collection) {
    const cid = 'tc' + stableId('tmdb-collection', meta.collection.id);
    if (!db.get('SELECT 1 FROM items WHERE id = ?', cid)) {
      const now = nowIso();
      db.insert('items', {
        id: cid, library_id: null, type: 'collection', title: meta.collection.name, sort_title: sortTitle(meta.collection.name),
        poster: registerImage(meta.collection.poster), backdrop: registerImage(meta.collection.backdrop), added_at: now, updated_at: now,
        external_ids: JSON.stringify({ tmdb: meta.collection.id }), extra: JSON.stringify({ auto: true }),
      });
    }
    const n = db.get<{ n: number }>('SELECT COUNT(*) n FROM collection_items WHERE collection_id = ?', cid)!.n;
    db.run('INSERT OR IGNORE INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, ?)', cid, item.id, item.year ?? n + 1);
  }
  return true;
}

async function enrichShow(item: Row, touched?: Set<string>): Promise<boolean> {
  const ids = parseJson<Record<string, string>>(item.external_ids, {});
  let id: string | null = ids.tmdb ?? null;
  if (!id && ids.imdb) id = (await tmdb.findByImdb(ids.imdb)).tv ?? null;
  if (!id) id = await tmdb.searchTv(item.title, item.year);
  if (!id) {
    db.run('UPDATE items SET metadata_fetched_at = ? WHERE id = ?', nowIso(), item.id);
    markEpisodesAsked(item.id);
    return false;
  }
  const meta = await tmdb.tvDetails(id);
  if (!meta) return false;
  applyMeta(item, meta, touched);
  // DVD / absolute ordering: episodes are matched by TheTVDB instead (TMDB only knows the aired order).
  const tvdbEpisodes = episodeOrderOf(item) !== 'aired' && providerReady('tvdb');
  if (meta.schedule) saveSchedule(item.id, meta.schedule);
  if (meta.contentRating) {
    db.run('UPDATE items SET content_rating = ? WHERE (parent_id = ? OR grandparent_id = ?) AND content_rating IS NULL', meta.contentRating, item.id, item.id);
  }
  const seasons = db.all('SELECT * FROM items WHERE parent_id = ? AND type = ?', item.id, 'season');
  for (const season of seasons) {
    const sd = await tmdb.seasonDetails(id, season.idx ?? 1);
    if (!sd) continue;
    const sp: Row = { metadata_fetched_at: nowIso() };
    const seasonLocked = parseJson<string[]>(season.locked_fields, []);
    if (sd.poster && !seasonLocked.includes('poster') && (!season.poster || (prefersArtFrom('show', 'tmdb') && !isLocalImage(season.poster)))) sp.poster = registerImage(sd.poster);
    if (sd.overview) sp.overview = sd.overview;
    if (sd.name && !/^season \d+$/i.test(sd.name) && season.idx !== 0) sp.title = sd.name;
    db.update('items', season.id, sp);
    if (tvdbEpisodes) continue;
    const eps = db.all('SELECT * FROM items WHERE parent_id = ? AND type = ?', season.id, 'episode');
    for (const ep of eps) {
      const re = sd.episodes.find((e) => e.episode === ep.idx);
      if (!re) continue;
      const locked = protectedFields(ep);
      const p: Row = { metadata_fetched_at: nowIso(), updated_at: nowIso() };
      if (!locked.has('title') && re.title) {
        p.title = re.title;
        p.sort_title = sortTitle(re.title);
      }
      if (!locked.has('overview') && re.overview) p.overview = re.overview;
      if (re.airDate && !locked.has('releaseDate')) p.release_date = re.airDate;
      if (re.airDate && !locked.has('year')) p.year = +re.airDate.slice(0, 4);
      if (re.rating && !locked.has('communityRating')) p.community_rating = Math.round(re.rating * 10) / 10;
      if (re.people.length && !locked.has('people')) p.people = JSON.stringify(re.people);
      if (!ep.thumb && re.still && !locked.has('thumb')) p.thumb = registerImage(re.still);
      db.update('items', ep.id, p);
    }
  }
  markEpisodesAsked(item.id);
  return true;
}

/** How long a show waits before it is asked again for episodes its sources didn't have. */
const EPISODE_RETRY_MS = 24 * 3600_000;

/**
 * Episodes still without metadata once a show's sources answered (not listed there yet, a special, no number in the
 * file name) are marked as asked: the show is asked again for them a day later. Each scan (each watcher scan too)
 * fetched the whole show from TMDB and every provider again for them.
 */
function markEpisodesAsked(showId: string) {
  db.run(`UPDATE items SET extra = json_set(${json('extra')}, '$.metaAskedAt', ?) WHERE grandparent_id = ? AND type = 'episode' AND metadata_fetched_at IS NULL`,
    nowIso(), showId);
}

/**
 * Refresh one item: TMDB (movies/shows), then the enabled built-in providers in priority order, then plugin providers.
 * Seasons and episodes refresh their show. `replace` (after Fix match) lets providers overwrite unlocked fields.
 */
export async function refreshItem(itemId: string, opts: { replace?: boolean } = {}) {
  const item = db.get('SELECT * FROM items WHERE id = ?', itemId);
  if (!item) return;
  // What the feature map reads of an album or artist, to reload its tracks only when that changed (not for artwork).
  const mapBefore = item.type === 'album' || item.type === 'artist' ? new Map([[item.id as string, parentFieldsKey(item)]]) : null;
  let target = item;
  if (item.type === 'season' || item.type === 'episode') {
    const showId = item.type === 'season' ? item.parent_id : item.grandparent_id;
    target = (showId && db.get('SELECT * FROM items WHERE id = ?', showId)) || item;
  }
  // Local metadata first: NFOs, artwork and theme media added since the last scan.
  await rereadLocal(target.id);
  target = db.get('SELECT * FROM items WHERE id = ?', target.id) ?? target;
  const touched = new Set<string>();
  if (tmdb.tmdbEnabled()) {
    try {
      if (target.type === 'movie') await enrichMovie(target, touched);
      else if (target.type === 'show') await enrichShow(target, touched);
    } catch (e) {
      log.warn(`Metadata refresh failed for ${item.title}`, (e as Error).message);
    }
  }
  try {
    await applyBuiltinProviders(target.id, { replace: opts.replace, touched });
  } catch (e) {
    log.warn(`Provider refresh failed for ${item.title}`, (e as Error).message);
  }
  await applyPluginMetadata(itemId);
  if (mapBefore) invalidateChangedParents(mapBefore);
  else if (item.type === 'track') invalidateFeatures([itemId]);
  invalidateAllowed(); // ratings and genres may have changed
}

/** The scanner's re-read of a movie's or show's NFOs and artwork (imported lazily: the scanner imports this module). */
async function rereadLocal(itemId: string) {
  try {
    await (await import('../scanner.js')).refreshLocalMetadata(itemId);
  } catch (e) {
    log.warn(`Reading local metadata failed for ${itemId}`, (e as Error).message);
  }
}

/** Missing-metadata retries: first after a day, then doubling up to a month; at most this many titles per run. */
const RETRY_BASE_MS = 24 * 3600_000;
const RETRY_MAX_MS = 30 * 24 * 3600_000;
const RETRY_PER_RUN = 200;

/** How long after its `n`th unsuccessful retry a title without metadata is tried again. */
export const retryDelayMs = (n: number) => Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, n));

/**
 * Movies and shows whose metadata never arrived (no TMDB match, or no poster) are asked for again, with a backoff:
 * a lookup that failed, a title TMDB added later or a provider that was down meanwhile fills in by itself instead of
 * waiting for a manual "Refresh all metadata". Only libraries that fetch metadata, never locked posters. Returns how
 * many titles were tried.
 */
export function retryMissingMetadata(onProgress?: (done: number, total: number) => void, now = Date.now()): Promise<number> {
  return inBackground(() => retryMetadata(onProgress, now)); // a background job: may wait longer for a busy service
}

async function retryMetadata(onProgress: ((done: number, total: number) => void) | undefined, now: number): Promise<number> {
  if (!tmdb.tmdbEnabled()) return 0;
  const rows = db.all<{ id: string; library_id: string; metadata_fetched_at: string; extra: string | null }>(
    `SELECT i.id, i.library_id, i.metadata_fetched_at, i.extra FROM items i JOIN libraries l ON l.id = i.library_id
     WHERE l.fetch_metadata = 1 AND l.type IN ('movies', 'shows') AND i.type IN ('movie', 'show')
       AND i.metadata_fetched_at IS NOT NULL
       AND (i.poster IS NULL OR json_extract(i.external_ids, '$.tmdb') IS NULL)
       AND COALESCE(i.locked_fields, '') NOT LIKE '%"poster"%'
     ORDER BY i.metadata_fetched_at`);
  const due = rows.filter((r) => {
    const n = Number(parseJson<Record<string, unknown>>(r.extra, {}).metaRetries) || 0;
    return now - Date.parse(r.metadata_fetched_at) >= retryDelayMs(n);
  }).slice(0, RETRY_PER_RUN);
  let done = 0;
  for (const r of due) {
    const extra = parseJson<Record<string, unknown>>(r.extra, {});
    extra.metaRetries = (Number(extra.metaRetries) || 0) + 1;
    db.run('UPDATE items SET metadata_fetched_at = NULL, providers_fetched_at = NULL, extra = ? WHERE id = ?', JSON.stringify(extra), r.id);
    // TMDB and the providers only: no re-read of the title's folder (that may wake a sleeping disk for nothing).
    const row = db.get('SELECT * FROM items WHERE id = ?', r.id);
    if (!row) continue;
    try {
      if (row.type === 'movie') await enrichMovie(row);
      else await enrichShow(row);
    } catch (e) {
      log.debug(`Metadata retry failed for ${row.title}`, (e as Error).message);
    }
    try {
      await applyBuiltinProviders(r.id);
    } catch (e) {
      log.debug(`Provider retry failed for ${row.title}`, (e as Error).message);
    }
    await applyPluginMetadata(r.id);
    // Still nothing (or the lookup failed): count it as tried now, so the backoff runs from here.
    const after = db.get<{ poster: string | null; metadata_fetched_at: string | null; external_ids: string | null }>('SELECT poster, metadata_fetched_at, external_ids FROM items WHERE id = ?', r.id);
    if (after && !after.metadata_fetched_at) db.run('UPDATE items SET metadata_fetched_at = ? WHERE id = ?', new Date(now).toISOString(), r.id);
    if (after?.poster && parseJson<Record<string, string>>(after.external_ids, {}).tmdb) {
      const e = parseJson<Record<string, unknown>>(db.get<{ extra: string | null }>('SELECT extra FROM items WHERE id = ?', r.id)?.extra, {});
      delete e.metaRetries;
      db.run('UPDATE items SET extra = ? WHERE id = ?', JSON.stringify(e), r.id);
    }
    onProgress?.(++done, due.length);
  }
  if (due.length) log.info(`Asked again for the metadata of ${due.length} title(s) that had none`);
  return due.length;
}

/**
 * A missing-artwork run asks again for at most this many music titles, for at most this long: with TheAudioDB's
 * 2 s gap and MusicBrainz's 1 s an album takes several seconds, and scans share those queues meanwhile.
 */
export const musicArtRetryLimits = { perRun: 1000, maxRunMs: 30 * 60_000 };

const json = (col: string) => `CASE WHEN json_valid(${col}) THEN ${col} ELSE '{}' END`;

/**
 * Artists and albums still without a picture (or with one borrowed from the first of several credited artists) are
 * asked again, with the same growing delay as retryMissingMetadata: a source added in an update (Deezer's artist
 * photos came after many libraries were fetched) or one that was down fills them in, where a fetch otherwise runs
 * once per title. Only the providers that give that type artwork are asked, plus MusicBrainz for an artist without
 * its id (fanart.tv needs it). Cached "nothing found" answers are not reused. Never locked or NFO posters. Oldest
 * tries first, artists and albums alike. A title a busy provider turned away (429/503) is not counted as a try: it
 * stays due and goes first in the next run. Returns how many titles were tried.
 */
export function retryMissingMusicArt(onProgress?: (done: number, total: number) => void, now = Date.now()): Promise<number> {
  return inBackground(() => retryMusicArt(onProgress, now)); // a background job: may wait longer for a busy service
}

async function retryMusicArt(onProgress: ((done: number, total: number) => void) | undefined, now: number): Promise<number> {
  const artFrom = (type: 'artist' | 'album') => providersFor(type).filter((p) => p.artwork.includes(type)).map((p) => p.id);
  const artistArt = artFrom('artist');
  const albumArt = artFrom('album');
  const mbForArtists = providersFor('artist').some((p) => p.id === 'musicbrainz');
  const types = [artistArt.length ? "'artist'" : null, albumArt.length ? "'album'" : null].filter(Boolean);
  if (!types.length) return 0;
  // Due when the last try is older than the delay for its retry count (counts past 5 all wait the longest delay).
  const cutoffs = [0, 1, 2, 3, 4, 5].map((n) => new Date(now - retryDelayMs(n)).toISOString());
  const rows = db.all<{ id: string; type: 'artist' | 'album' }>(
    `SELECT i.id, i.type FROM items i JOIN libraries l ON l.id = i.library_id
     WHERE l.fetch_metadata = 1 AND l.type = 'music' AND i.type IN (${types.join(',')})
       AND i.providers_fetched_at IS NOT NULL
       AND (COALESCE(i.poster, '') = '' OR json_extract(${json('i.provider_meta')}, '$.borrowedPoster') = 1)
       AND COALESCE(i.locked_fields, '') NOT LIKE '%"poster"%'
       AND i.providers_fetched_at <= CASE MIN(5, MAX(0, CAST(COALESCE(json_extract(${json('i.extra')}, '$.artRetries'), 0) AS INTEGER)))
         WHEN 0 THEN ? WHEN 1 THEN ? WHEN 2 THEN ? WHEN 3 THEN ? WHEN 4 THEN ? ELSE ? END
     ORDER BY i.providers_fetched_at LIMIT ?`, ...cutoffs, musicArtRetryLimits.perRun);
  const stopAt = Date.now() + musicArtRetryLimits.maxRunMs;
  // Written in SQL, not from a copy read earlier: a scan may change the item's extra while this run works.
  const count = (id: string) => db.run(`UPDATE items SET extra = json_set(${json('extra')}, '$.artRetries', COALESCE(json_extract(${json('extra')}, '$.artRetries'), 0) + 1) WHERE id = ?`, id);
  let done = 0;
  let changed = 0;
  let waited = 0;
  const mapBefore = new Map<string, string>(); // what the feature map reads of each, to reload only real changes
  for (const r of rows) {
    if (Date.now() > stopAt) break;
    const row = db.get('SELECT * FROM items WHERE id = ?', r.id);
    if (!row) continue;
    mapBefore.set(r.id, parentFieldsKey(row));
    // An NFO's poster is the owner's choice: never replaced, only counted so it comes up less and less.
    if (protectedFields(row).has('poster')) count(r.id);
    else {
      // MusicBrainz for an artist without its id, but not by a tag naming several artists ("A; B"): no MusicBrainz
      // artist has that name, and every such search costs a second of its one-request-a-second limit.
      const only = r.type === 'album' ? albumArt
        : mbForArtists && !parseJson<Record<string, string>>(row.external_ids, {}).musicbrainzArtist && !String(row.title ?? '').includes(';')
          ? ['musicbrainz' as const, ...artistArt] : artistArt;
      let unavailable: string[] = [];
      try {
        // Sets providers_fetched_at when every provider answered: the next delay runs from now.
        const res = await askedAgain(() => applyBuiltinProviders(r.id, { only }));
        changed += res.changed;
        unavailable = res.unavailable;
      } catch (e) {
        log.debug(`Artwork retry failed for ${r.id}`, (e as Error).message);
      }
      const after = db.get<{ poster: string | null; provider_meta: string | null }>('SELECT poster, provider_meta FROM items WHERE id = ?', r.id);
      if (after?.poster && !parseJson<Record<string, unknown>>(after.provider_meta, {}).borrowedPoster) {
        // Found. A provider that was busy still owes its answer (an artist's MusicBrainz id): the next scan asks again.
        db.run(`UPDATE items SET extra = json_remove(${json('extra')}, '$.artRetries')${unavailable.length ? ', providers_fetched_at = NULL' : ''} WHERE id = ?`, r.id);
      } else if (unavailable.length) waited++; // turned away, not this title's failure: still due, and first in the next run
      else count(r.id);
    }
    done++; // not inside onProgress?.(...): its arguments aren't evaluated when there is no callback
    onProgress?.(done, rows.length);
  }
  if (changed) {
    invalidateChangedParents(mapBefore); // the tracks of those whose genres, year, title or occasion changed; not for artwork
    invalidateAllowed();
  }
  if (done) log.info(`Asked again for the artwork of ${done} artist(s) and album(s) that had none${waited ? `; ${waited} wait for the next run (a service was busy)` : ''}`);
  return done;
}

const LIB_TYPES: Record<string, string[]> = { movies: ['movie'], shows: ['show'], music: ['artist', 'album'], audiobooks: ['audiobook'] };

/**
 * Fetch metadata for a library: TMDB for movies/shows plus the built-in providers for every supported type
 * (movies, shows, artists, albums, audiobooks). Without `refresh`, only items that were never fetched (or shows with new episodes).
 * With `local`, each movie's and show's NFOs and artwork are read from disk again first.
 * A title a busy provider turned away stays unfetched, and the next scan asks again (`applyBuiltinProviders`).
 */
export function enrichLibrary(libId: string, opts: { refresh?: boolean; local?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<void> {
  return inBackground(() => enrich(libId, opts)); // a background job: may wait longer for a busy service
}

async function enrich(libId: string, opts: { refresh?: boolean; local?: boolean; onProgress?: (done: number, total: number) => void }) {
  const lib = db.get('SELECT type FROM libraries WHERE id = ?', libId);
  const types = lib ? LIB_TYPES[lib.type] : undefined;
  if (!types) return;
  const useTmdb = tmdb.tmdbEnabled() && (lib!.type === 'movies' || lib!.type === 'shows');
  const builtinTypes = types.filter((t) => providersFor(t as any).length);
  if (!useTmdb && !builtinTypes.length) return;
  const typeList = types.map((t) => `'${t}'`).join(',');
  // Episodes not fetched yet: new ones, and ones the show's sources didn't have a day or more ago (markEpisodesAsked).
  const askedBefore = new Date(Date.now() - EPISODE_RETRY_MS).toISOString();
  const newEpisodes = `(i.type = 'show' AND EXISTS (SELECT 1 FROM items e WHERE e.grandparent_id = i.id AND e.metadata_fetched_at IS NULL
    AND COALESCE(json_extract(${json('e.extra')}, '$.metaAskedAt'), '') < '${askedBefore}'))`;
  const needTmdb = useTmdb ? (opts.refresh ? '1' : `(i.metadata_fetched_at IS NULL OR ${newEpisodes})`) : '0';
  const needBuiltin = builtinTypes.length
    ? opts.refresh ? `i.type IN (${builtinTypes.map((t) => `'${t}'`).join(',')})` : `(i.type IN (${builtinTypes.map((t) => `'${t}'`).join(',')}) AND (i.providers_fetched_at IS NULL OR ${newEpisodes}))`
    : '0';
  // Artists before albums, so album lookups can use the artist's MBID-backed name match.
  const rows = db.all(
    `SELECT i.*, ${needTmdb} need_tmdb, ${needBuiltin} need_builtin FROM items i
     WHERE i.library_id = ? AND i.type IN (${typeList}) AND (${needTmdb} OR ${needBuiltin})
     ORDER BY CASE i.type WHEN 'artist' THEN 0 ELSE 1 END, i.sort_title`, libId);
  // Music: what the feature map reads of each artist and album, to reload only the tracks of those that changed.
  const mapBefore = new Map<string, string>(lib!.type === 'music' ? rows.map((r) => [r.id as string, parentFieldsKey(r)]) : []);
  let done = 0;
  for (const r of rows) {
    // `local`: read NFOs and artwork from disk again first (a refresh that didn't follow a scan).
    if (opts.local && (r.type === 'movie' || r.type === 'show')) {
      await rereadLocal(r.id);
      Object.assign(r, db.get('SELECT * FROM items WHERE id = ?', r.id) ?? {});
    }
    const touched = new Set<string>();
    try {
      if (r.need_tmdb) {
        if (r.type === 'movie') await enrichMovie(r, touched);
        else if (r.type === 'show') await enrichShow(r, touched);
      }
    } catch (e) {
      log.warn(`Enrich failed for ${r.title}`, (e as Error).message);
    }
    if (r.need_builtin || r.need_tmdb) {
      try {
        await applyBuiltinProviders(r.id);
      } catch (e) {
        log.warn(`Provider enrich failed for ${r.title}`, (e as Error).message);
      }
      // Without TMDB the providers are the show's only sources (enrichShow marks them otherwise).
      if (r.type === 'show' && !useTmdb) markEpisodesAsked(r.id);
    }
    // The scanner runs plugin providers for new music/audiobooks itself.
    if (r.type === 'movie' || r.type === 'show' || opts.refresh) await applyPluginMetadata(r.id);
    opts.onProgress?.(++done, rows.length);
  }
  // Only for music, and only tracks under what changed: a movie, show or DVR scan left the whole map stale before.
  invalidateChangedParents(mapBefore);
}
