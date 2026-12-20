import { refreshFeatureMap } from '../services/music/featureMap.js';
import { invalidateAllowed } from '../services/music/allowed.js';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { User, CopyPlaylistRequest, MusicVideosResponse, TrackMusicVideoResponse, CreateCollectionRequest, CreateLibraryRequest, CreatePlaylistRequest, ItemQuery, ItemSort, SearchResponse, UpdateItemRequest, UpdateLibraryRequest, UpdatePlaylistRequest, PlaylistScope } from '@mediamax/shared';
import { db } from '../db.js';
import { config } from '../config.js';
import { requireAdmin, requireUser } from '../http.js';
import { allowedLibraryIds, assertCanSee, assertPlaylistTakes, isPlaylistKind, playlistKindForItems, assertNotGenerated, assertNotOthersPlaylist, assertWritablePlaylist, addToContainer, buildHome, cardItem, copyPlaylist, createContainer, deletePlaylistRow, genres, getChildren, getContainer, getItem, listContainers, nextItem, queryItems, removeFromContainer, reorderPlaylist, searchItems, setFavorite, setPlayed, setRating, similarItems, updateItem, updatePlaylist, reportProgress } from '../services/items.js';
import { isDateAddedSource, recalculateDateAdded, scanLibrary, toLibrary } from '../services/scanner.js';
import { getSettings } from '../services/settings.js';
import { refreshItem } from '../services/metadata/index.js';
import { ARTWORK_KINDS, artworkOptions, chooseArtwork } from '../services/metadata/artworkOptions.js';
import { registerImage, resolvePublicImage } from '../services/images.js';
import { ensureIptvDetails, searchLive } from '../services/livetv/livetv.js';
import { logActivity } from '../services/activity.js';
import { badRequest, notFound } from '../util/errors.js';
import { networkPathHint } from '../util/winpaths.js';
import { recordFilePlay } from '../services/playback.js';
import { newId } from '../util/ids.js';
import { nowIso, parseJson, toInt } from '../util/misc.js';
import { detectSeason } from '../services/introdetect.js';
import { similarTo } from '../services/recommend.js';
import { similarSongs } from '../services/dj/mix.js';
import { fileExists } from '../util/fileAsync.js';
import { imageExtension } from '../util/sniff.js';
import { syncWatchers } from '../services/watcher.js';
import { musicVideoForTrack, musicVideosForArtist } from '../services/musicVideos.js';

const LIB_TYPES = ['movies', 'shows', 'music', 'photos', 'videos', 'musicvideos', 'audiobooks'];

/**
 * Lazily fetch an IPTV item's details (provider request + DB write) only for a user whose libraries include it. The
 * rating and tag limits are left to getItem/getChildren afterwards: an IPTV title's rating and genres are only known
 * once fetched.
 */
async function iptvDetailsFor(user: User, id: string) {
  assertCanSee({ ...user, maxContentRating: null, hideUnrated: false, blockedTags: [], allowedTags: [] }, id);
  await ensureIptvDetails(id);
}

/** A list of folder paths as sent (strings only). */
const isPathList = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string');

/** Library types whose scans take the same files: video, audio or pictures. */
const FILE_KIND: Record<string, string> = { movies: 'video', shows: 'video', videos: 'video', musicvideos: 'video', music: 'audio', audiobooks: 'audio', photos: 'image' };

/** Folder a is folder b or inside it. */
const within = (a: string, b: string) => {
  const r = path.relative(b, a);
  return r === '' || (r !== '..' && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r));
};

/**
 * Why these folders can't go in a library of this type: another library of the same kind of files has a folder that
 * is the same, inside one or around one. Two such libraries take each other's files on every scan, and the watch
 * state follows the files back and forth.
 */
function folderClash(type: string, paths: string[], self?: string): string | null {
  const kind = FILE_KIND[type];
  if (!kind) return null;
  for (const l of db.all<{ id: string; name: string; type: string; paths: string }>('SELECT id, name, type, paths FROM libraries')) {
    if (l.id === self || FILE_KIND[l.type] !== kind) continue;
    for (const theirs of parseJson<string[]>(l.paths, []).map((p) => path.resolve(p))) {
      const hit = paths.find((p) => within(p, theirs) || within(theirs, p));
      if (hit) return `Folder ${hit} overlaps ${theirs}, which the library "${l.name}" already uses. Two libraries of the same kind of files can't share a folder.`;
    }
  }
  return null;
}

export default async function libraryRoutes(app: FastifyInstance) {
  /* ------------------------------ libraries ------------------------- */
  app.get('/libraries', async (req) => {
    const { user } = requireUser(req);
    const allowed = new Set(allowedLibraryIds(user));
    // Folders and the file names the scan skipped are an admin matter: they show the server's disk layout.
    return db.all('SELECT * FROM libraries ORDER BY sort_order, name').filter((l) => allowed.has(l.id)).map(toLibrary)
      .map((l) => (user.isAdmin ? l : { ...l, paths: [], skippedNames: undefined }));
  });

  app.post<{ Body: CreateLibraryRequest }>('/libraries', async (req) => {
    const a = requireAdmin(req);
    const b = req.body ?? ({} as CreateLibraryRequest);
    if (typeof b.name !== 'string' || !b.name.trim()) throw badRequest('Name is required');
    if (!LIB_TYPES.includes(b.type)) throw badRequest('Invalid library type');
    if (b.paths !== undefined && !isPathList(b.paths)) throw badRequest('paths must be a list of folders');
    const paths = (b.paths ?? []).map((p) => path.resolve(p.trim())).filter(Boolean);
    if (!paths.length) throw badRequest('At least one folder is required');
    for (const p of paths) if (!(await fileExists(p))) throw badRequest(`Folder not found on the server: ${p}.${networkPathHint(p)}`);
    const clash = folderClash(b.type, paths);
    if (clash) throw badRequest(clash);
    if (b.dateAdded !== undefined && !isDateAddedSource(b.dateAdded)) throw badRequest('Invalid "date added" option');
    const fallback = getSettings().defaultDateAdded;
    const dateAdded = b.dateAdded ?? (isDateAddedSource(fallback) ? fallback : 'created');
    const id = newId();
    const max = db.get<{ m: number | null }>('SELECT MAX(sort_order) m FROM libraries')?.m ?? 0;
    db.insert('libraries', { id, name: b.name.trim().slice(0, 100), type: b.type, paths: JSON.stringify(paths), fetch_metadata: b.fetchMetadata ?? true, sort_order: (max ?? 0) + 1, created_at: nowIso(), date_added: dateAdded });
    logActivity('library.create', `Library "${b.name}" created`, { userId: a.user.id, userName: a.user.displayName });
    if (process.env.MEDIAMAX_NO_WATCH !== '1') syncWatchers();
    void scanLibrary(id);
    return toLibrary(db.get('SELECT * FROM libraries WHERE id = ?', id)!);
  });

  app.patch<{ Params: { id: string }; Body: UpdateLibraryRequest }>('/libraries/:id', async (req) => {
    requireAdmin(req);
    const lib = db.get('SELECT * FROM libraries WHERE id = ?', req.params.id);
    if (!lib) throw notFound('Library not found');
    const b = req.body ?? {};
    const patch: Record<string, unknown> = {};
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) throw badRequest('Name is required');
    if (b.name !== undefined) patch.name = b.name.trim().slice(0, 100);
    if (b.fetchMetadata !== undefined) patch.fetch_metadata = b.fetchMetadata;
    if (b.sortOrder !== undefined) patch.sort_order = b.sortOrder;
    if (b.dateAdded !== undefined) {
      if (!isDateAddedSource(b.dateAdded)) throw badRequest('Invalid "date added" option');
      patch.date_added = b.dateAdded;
    }
    if (b.paths !== undefined && !isPathList(b.paths)) throw badRequest('paths must be a list of folders');
    if (b.paths && !String(lib.type).startsWith('iptv-')) {
      const paths = b.paths.map((p) => path.resolve(p.trim()));
      for (const p of paths) if (!(await fileExists(p))) throw badRequest(`Folder not found on the server: ${p}.${networkPathHint(p)}`);
      // Only folders new to this library are checked, so a library that already overlaps another can still be renamed.
      const had = parseJson<string[]>(lib.paths, []).map((p) => path.resolve(p));
      const clash = folderClash(lib.type, paths.filter((p) => !had.includes(p)), lib.id);
      if (clash) throw badRequest(clash);
      patch.paths = JSON.stringify(paths);
    }
    db.update('libraries', req.params.id, patch);
    if (patch.paths) {
      if (process.env.MEDIAMAX_NO_WATCH !== '1') syncWatchers();
      void scanLibrary(req.params.id);
    }
    return toLibrary(db.get('SELECT * FROM libraries WHERE id = ?', req.params.id)!);
  });

  app.delete<{ Params: { id: string } }>('/libraries/:id', async (req) => {
    const a = requireAdmin(req);
    const lib = db.get('SELECT * FROM libraries WHERE id = ?', req.params.id);
    if (!lib) throw notFound('Library not found');
    db.run('DELETE FROM libraries WHERE id = ?', req.params.id);
    refreshFeatureMap();
    invalidateAllowed();
    if (process.env.MEDIAMAX_NO_WATCH !== '1') syncWatchers();
    logActivity('library.delete', `Library "${lib.name}" removed`, { userId: a.user.id, userName: a.user.displayName });
    return { ok: true };
  });

  app.post<{ Params: { id: string }; Body: { refreshMetadata?: boolean } }>('/libraries/:id/scan', async (req) => {
    requireAdmin(req);
    if (!db.get('SELECT 1 FROM libraries WHERE id = ?', req.params.id)) throw notFound('Library not found');
    void scanLibrary(req.params.id, { refreshMetadata: !!req.body?.refreshMetadata });
    return { ok: true };
  });

  /** Re-apply the library's "date added" rule to the items it already has, without a rescan. */
  app.post<{ Params: { id: string } }>('/libraries/:id/recalculate-date-added', async (req) => {
    requireAdmin(req);
    if (!db.get('SELECT 1 FROM libraries WHERE id = ?', req.params.id)) throw notFound('Library not found');
    return { ok: true, changed: await recalculateDateAdded(req.params.id) };
  });

  app.post('/libraries/scan', async (req) => {
    requireAdmin(req);
    for (const l of db.all<{ id: string }>('SELECT id FROM libraries')) void scanLibrary(l.id);
    return { ok: true };
  });

  /* -------------------------------- items --------------------------- */
  app.get<{ Querystring: ItemQuery & Record<string, string> }>('/items', async (req) => {
    const { user } = requireUser(req);
    // A repeated parameter arrives as an array: every filter here is a single value, so ignore anything else.
    const { cards, ...q } = Object.fromEntries(Object.entries(req.query ?? {}).filter(([, v]) => typeof v === 'string')) as typeof req.query;
    const res = queryItems(user, {
      ...q,
      played: q.played === undefined ? undefined : String(q.played) === 'true',
      favorite: q.favorite === undefined ? undefined : String(q.favorite) === 'true',
      year: q.year ? Number(q.year) : undefined,
      seed: q.seed !== undefined && Number.isFinite(Number(q.seed)) ? Number(q.seed) : undefined,
      limit: toInt(q.limit, 50, 1, 500),
      offset: toInt(q.offset, 0, 0),
    });
    // ?cards=1: what poster cards show (services/items.ts cardItem).
    return cards === '1' ? { ...res, items: res.items.map(cardItem) } : res;
  });

  app.get<{ Params: { id: string } }>('/items/:id', async (req) => {
    const { user } = requireUser(req);
    await iptvDetailsFor(user, req.params.id);
    return getItem(user, req.params.id, true);
  });

  app.get<{ Params: { id: string }; Querystring: { sort?: ItemSort; order?: 'asc' | 'desc'; limit?: string; offset?: string } }>('/items/:id/children', async (req) => {
    const { user } = requireUser(req);
    await iptvDetailsFor(user, req.params.id);
    return getChildren(user, req.params.id, { sort: req.query.sort, order: req.query.order, limit: toInt(req.query.limit, 500, 1, 2000), offset: toInt(req.query.offset, 0, 0) });
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>('/items/:id/similar', async (req) => {
    const { user } = requireUser(req);
    const limit = toInt(req.query.limit, 12, 1, 50);
    // Songs use the radio picker (the seed's own style, no Christmas unless it is a carol); no playable match falls back to the old list.
    if (getItem(user, req.params.id, false).type === 'track') {
      try {
        return similarSongs(user, req.params.id, limit);
      } catch (e) {
        if ((e as { statusCode?: number }).statusCode !== 400) throw e;
        return similarItems(user, req.params.id, limit);
      }
    }
    // Movies and shows use the recommendation engine's similarity (genres, cast, crew, studio, era, co-watching).
    return similarTo(user, req.params.id, limit) ?? similarItems(user, req.params.id, limit);
  });
  // A music library artist's music videos (artist page row), and the music video of a song ("Watch the music video").
  app.get<{ Params: { id: string } }>('/items/:id/music-videos', async (req): Promise<MusicVideosResponse> => ({ items: musicVideosForArtist(requireUser(req).user, req.params.id) }));
  app.get<{ Params: { id: string } }>('/items/:id/music-video', async (req): Promise<TrackMusicVideoResponse> => ({ item: musicVideoForTrack(requireUser(req).user, req.params.id) }));
  app.get<{ Params: { id: string } }>('/items/:id/next', async (req) => nextItem(requireUser(req).user, req.params.id));

  app.post<{ Params: { id: string } }>('/items/:id/played', async (req) => setPlayed(requireUser(req).user, req.params.id, true));
  app.delete<{ Params: { id: string } }>('/items/:id/played', async (req) => setPlayed(requireUser(req).user, req.params.id, false));
  app.post<{ Params: { id: string } }>('/items/:id/favorite', async (req) => setFavorite(requireUser(req).user, req.params.id, true));
  app.delete<{ Params: { id: string } }>('/items/:id/favorite', async (req) => setFavorite(requireUser(req).user, req.params.id, false));
  app.post<{ Params: { id: string }; Body: { rating: number | null } }>('/items/:id/rating', async (req) => setRating(requireUser(req).user, req.params.id, req.body?.rating ?? null));
  app.post<{ Params: { id: string }; Body: { positionMs: number; durationMs?: number; state: 'playing' | 'paused' | 'stopped'; listenedMs?: number; endedAt?: string } }>('/items/:id/progress', async (req) => {
    const b = req.body ?? ({} as any);
    const durationMs = typeof b.durationMs === 'number' && Number.isFinite(b.durationMs) && b.durationMs > 0 ? b.durationMs : undefined;
    const a = requireUser(req);
    const positionMs = Number(b.positionMs) || 0;
    // Only the app's songs played from a file report a stop here (a streamed play stops through its session): that
    // stop is the whole play, so a song played again counts again.
    const ud = reportProgress(a.user, req.params.id, positionMs, durationMs, b.state, { newPlay: b.state === 'stopped' });
    if (b.state === 'stopped') recordFilePlay(a, req.params.id, positionMs, { listenedMs: b.listenedMs, endedAt: b.endedAt });
    return ud;
  });

  app.patch<{ Params: { id: string }; Body: UpdateItemRequest }>('/items/:id', async (req) => {
    const a = requireAdmin(req);
    assertNotOthersPlaylist(req.params.id, a.user);
    assertNotGenerated(req.params.id);
    const before = req.body?.episodeOrder !== undefined ? getItem(a.user, req.params.id, false).episodeOrder : undefined;
    updateItem(req.params.id, req.body ?? {});
    const item = getItem(a.user, req.params.id, true);
    // A new episode ordering re-matches the show's episodes (TheTVDB) in the background.
    if (before !== undefined && item.episodeOrder !== before) void refreshItem(req.params.id).catch(() => undefined);
    return item;
  });

  app.post<{ Params: { id: string } }>('/items/:id/refresh', async (req) => {
    const a = requireAdmin(req);
    assertNotOthersPlaylist(req.params.id, a.user);
    const row = db.get('SELECT type, parent_id FROM items WHERE id = ?', req.params.id);
    if (!row) throw notFound('Item not found');
    db.run('UPDATE items SET metadata_fetched_at = NULL WHERE id = ?', req.params.id);
    await refreshItem(req.params.id);
    await ensureIptvDetails(req.params.id);
    return getItem(a.user, req.params.id, true);
  });

  app.post<{ Params: { id: string } }>('/items/:id/detect-intros', async (req) => {
    const a = requireAdmin(req);
    assertNotOthersPlaylist(req.params.id, a.user);
    const row = db.get('SELECT type, parent_id FROM items WHERE id = ?', req.params.id);
    if (!row) throw notFound('Item not found');
    const seasonIds = row.type === 'season' ? [req.params.id] : row.type === 'episode' ? [row.parent_id] : row.type === 'show' ? db.all<{ id: string }>("SELECT id FROM items WHERE parent_id = ? AND type = 'season'", req.params.id).map((r) => r.id) : [];
    let n = 0;
    for (const s of seasonIds) n += await detectSeason(s, true);
    return { ok: true, updated: n, item: getItem(a.user, req.params.id, true) };
  });

  app.post<{ Params: { id: string; kind: string } }>('/items/:id/images/:kind', async (req) => {
    const a = requireAdmin(req);
    const kind = (['poster', 'backdrop', 'logo', 'thumb'] as const).find((k) => k === req.params.kind);
    if (!kind) throw badRequest('Invalid image kind');
    const itemId = db.get<{ id: string }>('SELECT id FROM items WHERE id = ?', req.params.id)?.id;
    if (!itemId) throw notFound('Item not found');
    assertNotOthersPlaylist(itemId, a.user); // same answer as a missing id, before reading the upload
    assertNotGenerated(itemId); // Made for you / Liked Songs keep the artwork the server gives them
    const file = await req.file();
    if (!file) throw badRequest('No file uploaded');
    const buf = await file.toBuffer();
    // Named by what the bytes are, not by the uploaded file name.
    const ext = imageExtension(buf);
    if (!ext || ext === '.gif') throw badRequest('Use a JPG, PNG or WebP image');
    const dir = path.join(config.dataDir, 'artwork');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, `${itemId.replace(/[^\w-]/g, '_')}-${kind}-${Date.now()}${ext}`);
    fs.writeFileSync(dest, buf);
    const locked = JSON.parse(db.get('SELECT locked_fields FROM items WHERE id = ?', req.params.id)!.locked_fields || '[]') as string[];
    db.run(`UPDATE items SET ${kind} = ?, locked_fields = ? WHERE id = ?`, registerImage(dest), JSON.stringify([...new Set([...locked, kind])]), req.params.id);
    return getItem(a.user, req.params.id, true);
  });

  // Choose artwork: the alternatives TMDB / fanart.tv have for this kind, then pick one of them (admins).
  const artKind = (k: string) => {
    const kind = ARTWORK_KINDS.find((x) => x === k);
    if (!kind) throw badRequest('Invalid image kind');
    return kind;
  };
  app.get<{ Params: { id: string; kind: string } }>('/items/:id/artwork/:kind', async (req) => {
    const a = requireAdmin(req);
    const kind = artKind(req.params.kind);
    if (!db.get('SELECT 1 FROM items WHERE id = ?', req.params.id)) throw notFound('Item not found');
    assertNotOthersPlaylist(req.params.id, a.user);
    return artworkOptions(req.params.id, kind);
  });
  app.post<{ Params: { id: string; kind: string }; Body: { optionId?: string } }>('/items/:id/artwork/:kind', async (req) => {
    const a = requireAdmin(req);
    const kind = artKind(req.params.kind);
    if (!db.get('SELECT 1 FROM items WHERE id = ?', req.params.id)) throw notFound('Item not found');
    assertNotOthersPlaylist(req.params.id, a.user);
    assertNotGenerated(req.params.id);
    if (typeof req.body?.optionId !== 'string') throw badRequest('optionId is required');
    chooseArtwork(req.params.id, kind, req.body.optionId);
    return getItem(a.user, req.params.id, true);
  });

  app.delete<{ Params: { id: string } }>('/items/:id', async (req) => {
    const a = requireAdmin(req);
    // Missing and someone else's playlist answer alike (assertNotOthersPlaylist): no existence oracle.
    if (!db.get('SELECT 1 FROM items WHERE id = ?', req.params.id)) throw notFound('Item not found');
    assertNotOthersPlaylist(req.params.id, a.user);
    assertNotGenerated(req.params.id);
    db.run('DELETE FROM items WHERE id = ? OR parent_id = ? OR grandparent_id = ?', req.params.id, req.params.id, req.params.id);
    return { ok: true };
  });

  app.get<{ Querystring: { libraryId?: string } }>('/genres', async (req) => genres(requireUser(req).user, req.query.libraryId));

  // ?view=tv: the lean TV Home (fewer rows and cards; services/items.ts buildHome). Anything else: the full Home.
  // ?cards=1: the rows' items as cards (services/items.ts cardItem; the web app's TV mode).
  app.get<{ Querystring: { view?: string; cards?: string } }>('/home', async (req) => ({ rows: buildHome(requireUser(req).user, req.query.view === 'tv' ? 'tv' : 'full', req.query.cards === '1') }));

  app.get<{ Querystring: { q?: string; limit?: string; cards?: string } }>('/search', async (req): Promise<SearchResponse> => {
    const { user } = requireUser(req);
    const q = (req.query.q ?? '').trim();
    if (q.length < 1) return { items: [], channels: [], programs: [] };
    const limit = toInt(req.query.limit, 30, 1, 100);
    const live = searchLive(user, q, Math.min(limit, 20));
    const items = searchItems(user, q, limit);
    return { items: req.query.cards === '1' ? items.map(cardItem) : items, channels: live.channels, programs: live.programs };
  });

  app.get<{ Params: { id: string }; Querystring: { w?: string } }>('/images/:id', async (req, reply) => {
    const img = await resolvePublicImage(req.params.id, req.query.w ? toInt(req.query.w, 0, 0, 4000) : undefined);
    // Artwork ids are stable while the file behind them can be refreshed: cache for a week, then revalidate by ETag.
    const st = await fs.promises.stat(img.path);
    const etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    reply.header('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400').header('ETag', etag).header('Last-Modified', st.mtime.toUTCString())
      .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox").type(img.mime);
    const inm = req.headers['if-none-match'];
    if (inm && inm.split(',').some((t) => t.trim() === etag)) return reply.code(304).send();
    reply.header('Content-Length', String(st.size));
    return fs.createReadStream(img.path);
  });

  /* ------------------------- collections/playlists ------------------ */
  app.get('/collections', async (req) => listContainers(requireUser(req).user, 'collection'));
  app.post<{ Body: CreateCollectionRequest }>('/collections', async (req) => {
    const a = requireAdmin(req);
    if (!req.body?.title) throw badRequest('Title required');
    const id = createContainer('collection', req.body.title, null, req.body.itemIds ?? [], req.body.overview);
    return getItem(a.user, id, false);
  });
  app.post<{ Params: { id: string }; Body: { itemIds: string[] } }>('/collections/:id/items', async (req) => {
    const a = requireAdmin(req);
    getContainer(req.params.id, 'collection', a.user);
    addToContainer(req.params.id, req.body?.itemIds ?? []);
    return getItem(a.user, req.params.id, false);
  });
  app.delete<{ Params: { id: string; itemId: string } }>('/collections/:id/items/:itemId', async (req) => {
    const a = requireAdmin(req);
    getContainer(req.params.id, 'collection', a.user);
    removeFromContainer(req.params.id, req.params.itemId);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/collections/:id', async (req) => {
    const a = requireAdmin(req);
    getContainer(req.params.id, 'collection', a.user);
    db.run('DELETE FROM items WHERE id = ?', req.params.id);
    return { ok: true };
  });

  // scope: mine (default; own playlists, Liked Songs first) | shared (shared by others) | made (made for you).
  // kind: music | podcasts | audiobooks | video — only playlists of that kind (and empty ones that have none yet).
  app.get<{ Querystring: { scope?: string; kind?: string } }>('/playlists', async (req) => {
    const { user } = requireUser(req);
    const scope = req.query.scope ?? 'mine';
    if (scope !== 'mine' && scope !== 'shared' && scope !== 'made') throw badRequest('scope must be mine, shared or made');
    const kind = req.query.kind;
    if (kind !== undefined && !isPlaylistKind(kind)) throw badRequest('kind must be music, podcasts, audiobooks or video');
    return listContainers(user, 'playlist', scope as PlaylistScope, kind);
  });
  app.post<{ Body: CreatePlaylistRequest }>('/playlists', async (req) => {
    const { user } = requireUser(req);
    if (!req.body?.title) throw badRequest('Title required');
    const kind = req.body.kind ?? null;
    if (kind !== null && !isPlaylistKind(kind)) throw badRequest('kind must be music, podcasts, audiobooks or video');
    if (kind && Array.isArray(req.body.itemIds) && req.body.itemIds.length) {
      const got = playlistKindForItems(req.body.itemIds);
      if (got && got !== kind) throw badRequest(`These items don't belong in a ${kind} playlist`);
    }
    const id = createContainer('playlist', req.body.title, user.id, req.body.itemIds ?? [], undefined, user, kind);
    return getItem(user, id, false);
  });
  app.post<{ Params: { id: string }; Body: { itemIds: string[] } }>('/playlists/:id/items', async (req) => {
    const { user } = requireUser(req);
    assertWritablePlaylist(getContainer(req.params.id, 'playlist', user), user);
    assertPlaylistTakes(req.params.id, req.body?.itemIds ?? []);
    addToContainer(req.params.id, req.body?.itemIds ?? [], user);
    return getItem(user, req.params.id, false);
  });
  app.delete<{ Params: { id: string; itemId: string } }>('/playlists/:id/items/:itemId', async (req) => {
    const { user } = requireUser(req);
    assertWritablePlaylist(getContainer(req.params.id, 'playlist', user), user);
    removeFromContainer(req.params.id, req.params.itemId);
    return { ok: true };
  });
  app.patch<{ Params: { id: string }; Body: UpdatePlaylistRequest }>('/playlists/:id', async (req) => {
    const { user } = requireUser(req);
    updatePlaylist(user, req.params.id, req.body ?? {});
    return getItem(user, req.params.id, false);
  });
  app.put<{ Params: { id: string }; Body: { itemIds: string[] } }>('/playlists/:id/order', async (req) => {
    const { user } = requireUser(req);
    reorderPlaylist(user, req.params.id, req.body?.itemIds);
    return { ok: true };
  });
  app.post<{ Params: { id: string }; Body: CopyPlaylistRequest }>('/playlists/:id/copy', async (req) => {
    const { user } = requireUser(req);
    return getItem(user, copyPlaylist(user, req.params.id, req.body?.title), false);
  });
  app.delete<{ Params: { id: string } }>('/playlists/:id', async (req) => {
    const { user } = requireUser(req);
    assertWritablePlaylist(getContainer(req.params.id, 'playlist', user), user);
    deletePlaylistRow(req.params.id);
    return { ok: true };
  });
}
