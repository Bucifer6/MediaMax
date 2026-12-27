import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { lowPriority } from '../util/lowPriority.js';
import type { DateAddedSource, ExtraType, Library, LibraryType, SubtitleStream } from '@mediamax/shared';
import { db, refreshPlannerStats, syncExplicit, type Row } from '../db.js';
import { config } from '../config.js';
import { stableId } from '../util/ids.js';
import { nowIso, parseJson, pool, sortTitle } from '../util/misc.js';
import { logger } from '../util/log.js';
import { withTimeout } from '../util/timeout.js';
import { probeRoot } from '../util/rootProbe.js';
import { displayName, isIgnoredName, isValidUtf8Name } from '../util/fsnames.js';
import { confinedPathAsync } from '../util/servablePaths.js';
import { probe, type ProbeResult } from './probe.js';
import { registerImage } from './images.js';
import { readNfoAsync, type NfoData } from './metadata/nfo.js';
import { importSidecarEdlAsync } from './edl.js';
import { parseReplayGain, gainTags } from '../util/replaygain.js';
import {
  AUDIO_EXT, IMAGE_EXT, VIDEO_EXT, ext, isExtra, parseEpisodeName, parseMovieName, parseSeasonFolder, parseShowFolder,
  stripExt,
} from './parser.js';
import { events, bus } from './events.js';
import { enrichLibrary } from './metadata/index.js';
import { logActivity } from './activity.js';
import { externalSubsAsync } from './subtitleProviders/storage.js';
import { applyPluginMetadata } from './plugins.js';
import { mbTagSubset, parseMbTags, tagsWithId3, type MbTags } from './music/tags.js';
import { rebuildCredits } from './music/credits.js';
import { invalidate as invalidateFeatures, refreshFeatureMap } from './music/featureMap.js';
import { autoIdentifyAfterScan } from './music/acoustid.js';
import { musicVideoExtra, parseMusicVideoName } from './musicVideos.js';

const log = logger('scanner');

/* ------------------------------ helpers ---------------------------- */

interface FileEntry {
  path: string;
  rel: string;
  root: string;
  size: number;
  mtime: number;
  /** Creation time in ms; 0 where the filesystem does not record one. */
  birthtime: number;
}

/** A file (or a folder of media files) left out of a scan because its name is not valid UTF-8. */
interface SkippedName {
  /** Printable path: invalid bytes shown as \xNN. */
  path: string;
  /** Media files inside, for a skipped folder. */
  files?: number;
}

/** Count media files below a folder whose own name can't be used (walked by raw bytes, without blocking). */
async function countMediaBelow(dir: Buffer, accept: (e: string) => boolean, depth = 0): Promise<number> {
  if (depth > 20) return 0;
  let entries: fs.Dirent<Buffer>[];
  try {
    entries = await timed(fs.promises.readdir(dir, { withFileTypes: true, encoding: 'buffer' }));
  } catch (e) {
    if (e instanceof NotResponding) throw e;
    return 0;
  }
  let n = 0;
  for (const e of entries) {
    const name = e.name.toString('utf8');
    if (isIgnoredName(name)) continue;
    const p = Buffer.concat([dir, Buffer.from(path.sep), e.name]);
    if (e.isDirectory() || (e.isSymbolicLink() && (await timed(isDirOrNot(p))))) n += await countMediaBelow(p, accept, depth + 1);
    else if (accept(ext(name))) n++;
  }
  return n;
}

/**
 * Every media file under `root`. Asynchronous (readdir/stat run on libuv's thread pool) so walking ten drives of
 * media doesn't freeze the server. Names are read as raw bytes: a string readdir silently turns legacy-codepage bytes
 * into U+FFFD, giving paths that don't exist; such names are reported in `skipped` instead.
 */
interface WalkOpts {
  /** Folder to start from (default: the root). Paths stay relative to the root. */
  start?: string;
  /** Only the files directly in the start folder, no sub-folders. */
  shallow?: boolean;
  /** Real paths already walked (or not to walk into). */
  visited?: Set<string>;
  /** Folders (and files) that could not be read: what was under them must not count as deleted. */
  failed?: string[];
  /** Set when the share stopped answering: the walk gave up (and put the folder it started from in `failed`). */
  stalled?: boolean;
}

const STAT_CONCURRENCY = 16;

/** `fn` over `items`, at most `limit` at once; results in input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const k = next++;
      out[k] = await fn(items[k]);
    }
  }));
  return out;
}

async function walk(root: string, accept: (e: string) => boolean, skipped: SkippedName[] = [], o: WalkOpts = {}): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  const stack = [o.start ?? root];
  // Real paths of the folders walked so far: symlinked folders are followed, but a link back up the tree ("loop -> .")
  // or two links to one folder must not import the same files again (or loop until the path gets too long).
  const visited = o.visited ?? new Set<string>();
  let dir = o.start ?? root;
  try {
    while (stack.length) {
      dir = stack.pop()!;
      let entries: fs.Dirent<Buffer>[];
      try {
        const real = await timed(fs.promises.realpath(dir));
        if (visited.has(real)) continue;
        visited.add(real);
        entries = await timed(fs.promises.readdir(dir, { withFileTypes: true, encoding: 'buffer' }));
      } catch (e) {
        if (e instanceof NotResponding) throw e;
        // EACCES, or a transient EIO on a network share: its files are unknown, not gone (a folder that vanished is gone).
        // The folder the walk starts from counts as unreadable whatever the error: it answered a moment ago (rootExists,
        // or access() for a changed folder), so ENOENT there is a share that dropped for a moment (autofs remounting, a
        // mapped drive reconnecting). Taken as deleted, every item below it went with its watch history once the folder
        // listed again for the check after the walk. A folder really gone fails that check, or the next scan sees it.
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || dir === (o.start ?? root)) o.failed?.push(dir);
        log.warn(`Cannot read ${dir}: ${(e as Error).message}`);
        continue;
      }
      if (entries.some((e) => IGNORE_MARKERS.includes(e.name.toString('utf8')))) continue;
      const files: string[] = [];
      for (const e of entries) {
        const raw = e.name;
        const lossy = raw.toString('utf8');
        if (isIgnoredName(lossy)) continue;
        if (!isValidUtf8Name(raw)) {
          const rawPath = Buffer.concat([Buffer.from(dir + path.sep), raw]);
          const shown = path.join(dir, displayName(raw));
          if (e.isDirectory() || (e.isSymbolicLink() && (await timed(isDirOrNot(rawPath))))) {
            const files = await countMediaBelow(rawPath, accept);
            if (files) skipped.push({ path: shown + path.sep, files });
          } else if (accept(ext(lossy))) skipped.push({ path: shown });
          continue;
        }
        const p = path.join(dir, lossy);
        let folder = e.isDirectory();
        if (!folder && e.isSymbolicLink()) {
          try {
            folder = await timed(isDir(p));
          } catch (err) {
            if (err instanceof NotResponding) throw err;
            // A link whose target answers with an error (a dead FUSE or rclone mount, EIO, EACCES): what is behind it
            // is unknown, not gone. Skipped silently, its films and their watch history were removed.
            o.failed?.push(p);
            log.warn(`Cannot read ${p}: ${(err as Error).message}`);
            continue;
          }
        }
        if (folder) {
          if (!o.shallow) stack.push(p);
        } else if (accept(ext(lossy))) files.push(p);
      }
      // Keep the order of a synchronous walk (directory listing order) while statting a folder's files in parallel, at
      // most STAT_CONCURRENCY at once: each pending stat holds a libuv thread, and on a share that stopped answering a
      // folder of a thousand files would otherwise leave no thread for anything else (static files, HLS segments).
      // After the first file that gets no answer the rest are not asked: each would wait the whole time limit.
      let stalled = false as boolean;
      const stats = await mapLimit(files, STAT_CONCURRENCY, (p) => (stalled ? Promise.resolve(null) : timed(fs.promises.stat(p)).catch((e: NodeJS.ErrnoException) => {
        if (e instanceof NotResponding) stalled = true;
        else if (e.code !== 'ENOENT') o.failed?.push(p);
        return null;
      })));
      if (stalled) throw new NotResponding();
      files.forEach((p, k) => {
        const st = stats[k];
        if (st) out.push({ path: p, rel: path.relative(root, p), root, size: st.size, mtime: Math.floor(st.mtimeMs), birthtime: Math.floor(st.birthtimeMs || 0) });
      });
    }
  } catch (e) {
    if (!(e instanceof NotResponding)) throw e;
    // The share stopped answering (an NFS hard mount, a stalled SMB session): every further call would wait as long,
    // and a scan that never ends holds up every scheduled scan after it. Stop here; nothing of what this walk was to
    // read counts as deleted.
    o.failed?.push(o.start ?? root);
    o.stalled = true;
    log.warn(`Stopped reading ${o.start ?? root}, its items are kept: ${dir} ${e.message}`);
  }
  return out;
}

/** Warn about skipped names without flooding the log: the first few one by one, then a summary. */
function logSkippedNames(libName: string, skipped: SkippedName[]) {
  if (!skipped.length) return;
  const MAX = 10;
  for (const s of skipped.slice(0, MAX)) {
    log.warn(`Library "${libName}": skipped ${s.files ? `folder (${s.files} media file${s.files === 1 ? '' : 's'})` : 'file'} with a name that is not valid UTF-8 (legacy character set?) - rename it to import: ${s.path}`);
  }
  if (skipped.length > MAX) log.warn(`Library "${libName}": ...and ${skipped.length - MAX} more file(s)/folder(s) with names that are not valid UTF-8 (listed under Admin > Libraries)`);
}

/**
 * Whether a path (a symlink's target) is a folder, without blocking. A target that is not there (a dangling link) is
 * not one; any other error is thrown, since what is behind the link is unknown.
 */
const isDir = (p: string | Buffer) => fs.promises.stat(p).then((st) => st.isDirectory(), (e: NodeJS.ErrnoException) => {
  if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false;
  throw e;
});
/** isDir for names that are only counted (not valid UTF-8, never imported): false when it can't be read. */
const isDirOrNot = (p: Buffer) => isDir(p).catch(() => false);

/** What one scan (or one re-read of a title's local metadata) keeps while it reads the files it found. */
interface ScanFiles {
  /**
   * Folder listings for findFile (artwork lookups list the same folder several times per file). The scan writes no
   * files into media folders, so a listing can't go stale because of the scan itself.
   */
  listings: Map<string, Map<string, string> | null>;
  /** A call got no answer in time (see scanCall). */
  stalled: boolean;
}
const scanFiles = new AsyncLocalStorage<ScanFiles>();
const newScanFiles = (): ScanFiles => ({ listings: new Map(), stalled: false });

/** Async existence check: on a sleeping or unreachable network share a blocking one can freeze the server for minutes. */
const exists = (p: string) => fs.promises.access(p).then(() => true, () => false);

/**
 * How long a library root gets to answer before it counts as offline. Windows waits on an SMB share whose PC is asleep
 * for a minute or more; the scan reports it (and skips it, or keeps its items) instead of waiting that long.
 */
export const rootTiming = { timeoutMs: 15000 };

const withinRootTimeout = <T>(p: Promise<T>, fallback: T, onTimeout?: () => void) => withTimeout(p, rootTiming.timeoutMs, fallback, onTimeout);

/** A call on a library folder that got no answer within rootTiming: the share stopped answering. */
class NotResponding extends Error {
  constructor(what?: string) {
    super(`${what ? `${what}: ` : ''}not responding after ${rootTiming.timeoutMs / 1000}s (network share offline or asleep?)`);
  }
}

const NO_ANSWER = Symbol('no answer');

/** `p`'s result, or NotResponding when it takes longer than rootTiming allows (a read that never returns, NFS hard mount). */
async function timed<T>(p: Promise<T>): Promise<T> {
  const r = await withinRootTimeout<T | typeof NO_ANSWER>(p, NO_ANSWER);
  if (r === NO_ANSWER) throw new NotResponding();
  return r;
}

/**
 * A call on `p` while a scan reads the files its walk found (folder listings for artwork, NFOs, subtitles), with the
 * time limit. The walk gives up on a share that stops answering (an NFS hard mount whose server went off), but this
 * pass waited for it for good: the scan never finished, and every heavy task waited behind it. After the first call
 * that gets no answer the later ones fail at once (each would wait as long and hold a thread for good), and the scan
 * stops with the error before removing anything.
 */
async function scanCall<T>(p: string, call: () => Promise<T>): Promise<T> {
  const store = scanFiles.getStore();
  if (!store?.stalled) {
    const r = await withinRootTimeout<T | typeof NO_ANSWER>(call(), NO_ANSWER);
    if (r !== NO_ANSWER) return r;
    if (store) store.stalled = true;
  }
  throw new NotResponding(p);
}

/**
 * Root existence check with a time limit: an unreachable share is reported offline rather than waited for. One check
 * at a time per root (shared with polling): on a share that never answers each would hold a thread for good.
 */
const rootExists = (p: string) =>
  probeRoot(p, 'access', () => exists(p), rootTiming.timeoutMs, false, () => log.warn(`Library path not responding after ${rootTiming.timeoutMs / 1000}s (network share offline or asleep?): ${p}`));

/** Whether a root lists anything (an unmounted share leaves an empty mount-point folder), the same way. */
const rootLists = (p: string) => probeRoot(p, 'list', () => fs.promises.readdir(p).then((e) => e.length > 0, () => false), rootTiming.timeoutMs, false);

/**
 * List, without blocking, the folders findFile will look in for a file's artwork and NFOs: its own folder and the ones
 * above it up to the library root (show, season, artist and album folders). Each folder is listed once per scan.
 */
async function prefetchListings(f: FileEntry): Promise<void> {
  const cache = scanFiles.getStore()?.listings;
  if (!cache) return;
  const dirs: string[] = [];
  for (let d = path.dirname(f.path); ; d = path.dirname(d)) {
    dirs.push(d);
    if (d === f.root || path.dirname(d) === d || !d.startsWith(f.root)) break;
  }
  await Promise.all(dirs.filter((d) => !cache.has(d)).map(async (d) => {
    // null: the folder could not be read.
    const lower = await scanCall(d, () => fs.promises.readdir(d, { encoding: 'buffer' }).then((raw) => {
      const names = raw.filter(isValidUtf8Name).map((b) => b.toString('utf8'));
      return new Map(names.map((n) => [n.toLowerCase(), n]));
    }, () => null));
    if (!cache.has(d)) cache.set(d, lower);
  }));
}

/** The NFO named `name` in `dir`, read without blocking; null when the folder listing has no such file. */
async function nfoIn(dir: string, names: string[]): Promise<NfoData | null> {
  const p = findFile(dir, names);
  return p ? scanCall(p, () => readNfoAsync(p)) : null;
}

/**
 * A file named one of `names` (any case) in `dir`, from the listing prefetchListings made: every folder looked in is
 * the file's own or one above it, so it was listed (asynchronously) beforehand. It never lists a folder itself: a
 * blocking readdir on a sleeping network share froze the whole server.
 */
function findFile(dir: string, names: string[]): string | null {
  const lower = scanFiles.getStore()?.listings.get(dir);
  if (lower === undefined) log.debug(`No folder listing for ${dir} (not prefetched)`);
  if (!lower) return null;
  for (const n of names) {
    const hit = lower.get(n.toLowerCase());
    if (hit) return path.join(dir, hit);
  }
  return null;
}

/**
 * Bounds of the paths below a folder, for `path >= lo AND path < hi`: exact and case-sensitive (LIKE treats % and _
 * in folder names as wildcards and ignores ASCII case), and it can use the path index. Every path in the range starts
 * with "dir/": the bounds differ only in the separator, and no character sorts between it and the next one.
 */
function under(dir: string): [string, string] {
  return [dir + path.sep, dir + String.fromCharCode(path.sep.charCodeAt(0) + 1)];
}

const imgNames = (bases: string[]) => bases.flatMap((b) => ['jpg', 'jpeg', 'png', 'webp', 'tbn'].map((e) => `${b}.${e}`));

const camel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

interface EnsureOpts {
  /** Columns the item's NFO set: they replace what an online provider wrote, and providers leave them alone after. */
  nfo?: string[];
  /** Keys merged into the item's extra JSON (undefined removes a key). */
  extra?: Record<string, unknown>;
}

/**
 * Upsert a structural item. Metadata fields are only written on creation or when not yet enriched/locked, except the
 * ones the NFO sets (`opts.nfo`): local metadata comes first, so they are written even over enriched values.
 */
function ensureItem(fields: Row & { id: string; library_id: string; type: string; title: string }, opts: EnsureOpts = {}): Row {
  const existing = db.get('SELECT * FROM items WHERE id = ?', fields.id);
  const now = nowIso();
  const nfo = new Set(opts.nfo ?? []);
  // Fields from an NFO, kept with the item so the metadata providers don't overwrite them (see protectedFields).
  const extraPatch: Record<string, unknown> = { ...opts.extra, nfoFields: nfo.size ? [...nfo].map(camel) : undefined };
  const mergeExtra = (base: Record<string, unknown>) => {
    const out = { ...base };
    for (const [k, v] of Object.entries(extraPatch)) {
      if (v === undefined) delete out[k];
      else out[k] = v;
    }
    return out;
  };
  if (!existing) {
    const extra = mergeExtra(parseJson<Record<string, unknown>>(fields.extra, {}));
    db.insert('items', { sort_title: sortTitle(fields.title), added_at: now, updated_at: now, ...fields, ...(Object.keys(extra).length ? { extra: JSON.stringify(extra) } : {}) });
    return db.get('SELECT * FROM items WHERE id = ?', fields.id)!;
  }
  const locked = new Set(parseJson<string[]>(existing.locked_fields, []));
  const patch: Row = {};
  const structural = ['parent_id', 'grandparent_id', 'path', 'library_id'];
  for (const [k, v] of Object.entries(fields)) {
    if (k === 'id' || k === 'extra' || v === undefined) continue;
    if (structural.includes(k)) {
      if (existing[k] !== v) patch[k] = v;
      continue;
    }
    if (k === 'idx' || k === 'parent_idx') {
      if (existing[k] !== v && v !== null) patch[k] = v;
      continue;
    }
    // Don't clobber enriched metadata or user-locked fields.
    if (locked.has(camel(k)) || locked.has(k)) continue;
    if (k === 'external_ids') {
      // Ids found on disk are added to the ones the providers found, not swapped for them.
      const merged = JSON.stringify({ ...parseJson<Record<string, unknown>>(existing.external_ids, {}), ...parseJson<Record<string, unknown>>(v as string, {}) });
      if (merged !== existing.external_ids) patch.external_ids = merged;
      continue;
    }
    if (existing.metadata_fetched_at && !nfo.has(k) && ['title', 'overview', 'year', 'genres', 'people', 'studios', 'community_rating', 'content_rating', 'tagline', 'original_title', 'release_date', 'trailer_url'].includes(k)) continue;
    if (['poster', 'backdrop', 'logo', 'thumb'].includes(k) && existing[k] && !v) continue;
    if (existing[k] !== v && v !== null) patch[k] = v;
  }
  if (patch.title && !locked.has('sortTitle')) patch.sort_title = sortTitle(patch.title);
  const extra = JSON.stringify(mergeExtra(fields.extra !== undefined ? parseJson<Record<string, unknown>>(fields.extra, {}) : parseJson<Record<string, unknown>>(existing.extra, {})));
  if (extra !== (existing.extra ?? '{}')) patch.extra = extra;
  if (Object.keys(patch).length) {
    patch.updated_at = now;
    db.update('items', fields.id, patch);
  }
  return { ...existing, ...patch };
}

function nfoFields(n: NfoData | null): Row {
  if (!n) return {};
  const f: Row = {};
  if (n.title) f.title = n.title;
  if (n.originalTitle) f.original_title = n.originalTitle;
  if (n.year) f.year = n.year;
  if (n.overview) f.overview = n.overview;
  if (n.tagline) f.tagline = n.tagline;
  if (n.rating) f.community_rating = n.rating;
  if (n.contentRating) f.content_rating = n.contentRating;
  if (n.genres?.length) f.genres = JSON.stringify(n.genres);
  if (n.studios?.length) f.studios = JSON.stringify(n.studios);
  if (n.people?.length) f.people = JSON.stringify(n.people);
  if (n.releaseDate) f.release_date = n.releaseDate;
  if (n.ids && Object.values(n.ids).some(Boolean)) f.external_ids = JSON.stringify(n.ids);
  if (n.trailer && /^https?:/.test(n.trailer)) f.trailer_url = n.trailer;
  return f;
}

/** The metadata columns an NFO's fields fill (not its ids, which are merged with the providers' ones). */
const nfoColumns = (f: Row) => Object.keys(f).filter((k) => k !== 'external_ids');

/* ------------------------- local metadata (NFO, artwork, theme media) ------------------------- */

const THEME_AUDIO = ['mp3', 'flac', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'wav'];
const THEME_VIDEO = ['mp4', 'm4v', 'webm', 'mov', 'mkv'];
const MAX_THEMES = 10;

/** Theme media of a title (Emby/Jellyfin/Kodi layout): theme.mp3 or theme-music/*, and backdrops/* videos. */
interface ThemeMedia {
  songs: string[];
  videos: string[];
}

async function themesIn(dir: string): Promise<ThemeMedia | undefined> {
  const songs: string[] = [];
  const videos: string[] = [];
  const own = findFile(dir, THEME_AUDIO.map((e) => `theme.${e}`));
  if (own) songs.push(own);
  const sub = async (folder: string, exts: string[], out: string[]) => {
    const d = findFile(dir, [folder]);
    if (!d) return;
    // Nothing when it is not a folder, or unreadable.
    const raw = await scanCall(d, () => fs.promises.readdir(d, { encoding: 'buffer' }).catch(() => [] as Buffer[]));
    const names = raw.filter(isValidUtf8Name).map((b) => b.toString('utf8'));
    for (const n of names.sort()) if (!n.startsWith('.') && exts.includes(ext(n))) out.push(path.join(d, n));
  };
  await sub('theme-music', THEME_AUDIO, songs);
  await sub('backdrops', THEME_VIDEO, videos);
  return songs.length || videos.length ? { songs: songs.slice(0, MAX_THEMES), videos: videos.slice(0, MAX_THEMES) } : undefined;
}

interface Local {
  fields: Row;
  opts: EnsureOpts;
}

/** A movie file's NFO, artwork and (in its own folder) theme media. Folder listings must be prefetched. */
async function movieLocal(file: string, ownFolder: boolean): Promise<Local> {
  const dir = path.dirname(file);
  const base = stripExt(path.basename(file));
  const nfo = nfoFields(await nfoIn(dir, [`${base}.nfo`, ...(ownFolder ? ['movie.nfo'] : [])]));
  const poster = findFile(dir, imgNames([`${base}-poster`, ...(ownFolder ? ['poster', 'folder', 'cover', 'movie'] : [])]));
  const backdrop = findFile(dir, imgNames([`${base}-fanart`, `${base}-backdrop`, ...(ownFolder ? ['fanart', 'backdrop', 'background', 'art'] : [])]));
  const logo = findFile(dir, imgNames([`${base}-logo`, `${base}-clearlogo`, ...(ownFolder ? ['logo', 'clearlogo'] : [])]));
  return {
    fields: { ...nfo, poster: registerImage(poster), backdrop: registerImage(backdrop), logo: registerImage(logo) },
    opts: { nfo: nfoColumns(nfo), extra: { themes: ownFolder ? await themesIn(dir) : undefined } },
  };
}

/** A show folder's tvshow.nfo, artwork and theme media. */
async function showLocal(showDir: string): Promise<Local> {
  const nfo = nfoFields(await nfoIn(showDir, ['tvshow.nfo']));
  return {
    fields: {
      ...nfo,
      poster: registerImage(findFile(showDir, imgNames(['poster', 'folder', 'cover', 'show']))),
      backdrop: registerImage(findFile(showDir, imgNames(['fanart', 'backdrop', 'background', 'art']))),
      logo: registerImage(findFile(showDir, imgNames(['logo', 'clearlogo']))),
    },
    opts: { nfo: nfoColumns(nfo), extra: { themes: await themesIn(showDir) } },
  };
}

function seasonPoster(seasonDir: string | null, showDir: string | null, num: number): string | null {
  const pad = String(num).padStart(2, '0');
  return (seasonDir && findFile(seasonDir, imgNames(['poster', 'folder', 'cover'])))
    || (showDir ? findFile(showDir, imgNames([`season${pad}-poster`, `season${num}-poster`, num === 0 ? 'season-specials-poster' : '__none'])) : null);
}

/** An episode file's NFO and thumbnail. */
async function episodeLocal(file: string): Promise<Local> {
  const dir = path.dirname(file);
  const base = stripExt(path.basename(file));
  const nfo = nfoFields(await nfoIn(dir, [`${base}.nfo`]));
  return { fields: { ...nfo, thumb: registerImage(findFile(dir, imgNames([`${base}-thumb`, base]))) }, opts: { nfo: nfoColumns(nfo) } };
}

/**
 * Read a movie's or show's NFOs, artwork and theme media from disk again (a show with its seasons and episodes), as
 * a scan does. Run by a manual metadata refresh before the online providers, so files added since the last scan are
 * picked up, and come first.
 */
export async function refreshLocalMetadata(itemId: string): Promise<void> {
  const item = db.get('SELECT * FROM items WHERE id = ?', itemId);
  if (!item?.library_id || (item.type !== 'movie' && item.type !== 'show')) return;
  const lib = db.get<{ paths: string }>('SELECT paths FROM libraries WHERE id = ?', item.library_id);
  const roots = parseJson<string[]>(lib?.paths, []).map((r) => path.resolve(r));
  const rootOf = (p: string) => roots.find((r) => p.startsWith(r + path.sep)) ?? path.dirname(p);
  /** List `dir` and the folders above it up to the library folder (what findFile looks in). */
  const list = (dir: string) => prefetchListings({ path: path.join(dir, '_'), root: rootOf(dir) } as FileEntry);
  const base = (r: Row) => ({ id: r.id as string, library_id: r.library_id as string, type: r.type as string, title: r.title as string });
  await scanFiles.run(newScanFiles(), async () => {
    if (item.type === 'movie') {
      for (const m of db.all<{ path: string }>('SELECT path FROM media WHERE item_id = ? AND path IS NOT NULL ORDER BY path', item.id)) {
        if (!(await exists(m.path))) continue;
        await list(path.dirname(m.path));
        const local = await movieLocal(m.path, item.path === path.dirname(m.path));
        ensureItem({ ...base(db.get('SELECT * FROM items WHERE id = ?', item.id)!), ...local.fields }, local.opts);
      }
      return;
    }
    // A show keyed by name ("root|title") has no folder of its own.
    const showDir = item.path && !String(item.path).includes('|') ? String(item.path) : null;
    if (showDir && (await exists(showDir))) {
      await list(showDir);
      const local = await showLocal(showDir);
      ensureItem({ ...base(item), ...local.fields }, local.opts);
    }
    for (const season of db.all("SELECT * FROM items WHERE parent_id = ? AND type = 'season'", item.id)) {
      const seasonDir = season.path && !String(season.path).includes('|') ? String(season.path) : null;
      if (seasonDir) await list(seasonDir);
      const poster = seasonPoster(seasonDir, showDir, season.idx ?? 1);
      if (poster) ensureItem({ ...base(season), poster: registerImage(poster) });
    }
    const eps = db.all<Row & { media_path: string }>(
      "SELECT i.*, m.path media_path FROM items i JOIN media m ON m.item_id = i.id WHERE i.grandparent_id = ? AND i.type = 'episode' AND m.path IS NOT NULL", item.id);
    for (const ep of eps) {
      if (!(await exists(ep.media_path))) continue;
      await list(path.dirname(ep.media_path));
      const local = await episodeLocal(ep.media_path);
      const { media_path: _, ...row } = ep;
      ensureItem({ ...base(row), ...local.fields }, local.opts);
    }
  });
}

/** Upsert the media row for a file, probing when new or changed. Returns probe result (fresh or cached). */
async function upsertMedia(itemId: string, f: Pick<FileEntry, 'path' | 'size' | 'mtime'>, force = false, preProbed?: ProbeResult | null): Promise<{ mediaId: string; probe: ProbeResult | null; changed: boolean }> {
  const existing = db.get('SELECT * FROM media WHERE path = ?', f.path);
  const id = existing?.id ?? stableId('media', f.path);
  // The folder listing the artwork lookups already made (null: the folder could not be read; undefined: not listed).
  const listed = scanFiles.getStore()?.listings.get(path.dirname(f.path));
  const subsSide = await scanCall(f.path, () => (listed === null ? externalSubsAsync(id, null) : externalSubsAsync(id, f.path, listed ? [...listed.values()] : undefined)));
  if (existing && existing.mtime === f.mtime && existing.size === f.size && !force && existing.probed_at) {
    // Keep sidecar subtitles fresh even when the file itself is unchanged.
    const embedded = parseJson<SubtitleStream[]>(existing.subs, []).filter((s) => !s.external);
    const subs = JSON.stringify([...embedded, ...subsSide]);
    // Only when something changed: a no-op rescan must not rewrite every media row.
    db.run('UPDATE media SET item_id = ?, subs = ? WHERE id = ? AND (item_id IS NOT ? OR subs IS NOT ?)', itemId, subs, id, itemId, subs);
    await scanCall(f.path, () => importSidecarEdlAsync(itemId, f.path));
    return { mediaId: id, probe: null, changed: false };
  }
  let pr: ProbeResult | null = preProbed ?? null;
  if (!pr) try {
    pr = await probe(f.path, f.path);
  } catch (e) {
    log.warn(`Probe failed for ${f.path}: ${(e as Error).message}`);
  }
  const row: Row = {
    id, item_id: itemId, path: f.path, remote_url: null, container: pr?.container ?? ext(f.path), duration_ms: pr?.durationMs ?? null,
    size: f.size, bitrate: pr?.bitrate ?? null, width: pr?.width ?? null, height: pr?.height ?? null, video_codec: pr?.videoCodec ?? null,
    hdr: pr?.hdr ?? false, video_range: pr?.videoRange ? JSON.stringify(pr.videoRange) : null, audio: JSON.stringify(pr?.audio ?? []), subs: JSON.stringify([...(pr?.subs ?? []), ...subsSide]),
    mtime: f.mtime, probed_at: pr ? nowIso() : null, chapters: JSON.stringify(pr?.chapters ?? []),
  };
  db.upsert('media', row);
  await scanCall(f.path, () => importSidecarEdlAsync(itemId, f.path));
  return { mediaId: id, probe: pr, changed: true };
}

function itemDuration(itemId: string) {
  const d = db.get<{ d: number | null }>('SELECT MAX(duration_ms) d FROM media WHERE item_id = ?', itemId)?.d;
  if (d) db.run('UPDATE items SET duration_ms = ? WHERE id = ? AND (duration_ms IS NULL OR duration_ms != ?)', d, itemId, d);
}

/** Files being read again (rereadChanged), by media id: a prepared start and Play share one read. */
const rereads = new Map<string, Promise<boolean>>();

/**
 * Read a film's or episode's file again if it isn't the one its row describes: `now` has another date or size than the
 * last scan saw (a tool took tracks out of it, or it was swapped, and no scan has come by since). True when the row was
 * renewed. A file that can't be read (still being written) keeps its row. Songs and music videos wait for the scan: it
 * reads their tags as well, and only from files whose row is out of date.
 */
export async function rereadChanged(media: Row, now: fs.Stats): Promise<boolean> {
  const f = { path: media.path as string, size: now.size, mtime: Math.floor(now.mtimeMs) };
  if (!f.path || media.mtime == null || (media.mtime === f.mtime && media.size === f.size)) return false;
  const running = rereads.get(media.id);
  if (running) return running;
  const item = db.get<{ type: string; library: string | null }>('SELECT i.type, l.type library FROM items i LEFT JOIN libraries l ON l.id = i.library_id WHERE i.id = ?', media.item_id);
  if (!item || !['movie', 'episode', 'video'].includes(item.type) || item.library === 'musicvideos') return false;
  const read = (async () => {
    try {
      await upsertMedia(media.item_id, f, false, await probe(f.path, f.path, [], 20000));
      itemDuration(media.item_id);
      log.info(`Read again, it has changed since the last scan: ${f.path}`);
      return true;
    } catch (e) {
      log.warn(`${f.path} has changed since the last scan and could not be read again: ${(e as Error).message}`);
      return false;
    }
  })().finally(() => rereads.delete(media.id));
  rereads.set(media.id, read);
  return read;
}

/* ------------------------------ scanners --------------------------- */

interface ScanCtx {
  lib: Row;
  seenMedia: Set<string>;
  seenItems: Set<string>;
  newItems: string[];
  force: boolean;
  /** Movies and episodes (and their seasons and shows) whose files this scan gave another id (old → new), for carryOverRekeyed. */
  rekeyed: Map<string, string>;
  /** Whether a media path is kept without this scan reading it (an unread or left-out folder, outside a partial scan). */
  kept: (p: string) => boolean;
  progress: (done: number, total: number) => void;
}

async function scanMovies(ctx: ScanCtx, files: FileEntry[]) {
  let done = 0;
  const perDir = new Map<string, number>();
  for (const f of files) perDir.set(path.dirname(f.path), (perDir.get(path.dirname(f.path)) ?? 0) + 1);
  const sameTitle = (a: string, b: string) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  await pool(files, 4, async (f) => {
    await prefetchListings(f);
    const dir = path.dirname(f.path);
    const inOwnFolder = dir !== f.root;
    const folderParse = inOwnFolder ? parseMovieName(path.basename(dir), { folder: true }) : null;
    const fileParse = parseMovieName(path.basename(f.path));
    // A folder without a year that holds several differently named videos is a shared folder ("Pixar/Cars.mkv",
    // "Pixar/Up.mkv"), not one film with versions.
    const sharedNoYear = !!folderParse && !folderParse.year && !fileParse.year && (perDir.get(dir) ?? 1) > 1 && !sameTitle(folderParse.title, fileParse.title);
    // Prefer the folder name when it looks like "Title (Year)".
    const p = folderParse?.year ? folderParse : fileParse.year || !folderParse || sharedNoYear ? fileParse : folderParse;
    // The folder is the movie's own folder (all its files are versions of it) when its name was chosen, or when the
    // file names the same title ("Avatar/Avatar (2009).mkv"). Otherwise it's a shared folder ("Marvel/Iron Man (2008).mp4",
    // "Marvel/Thor (2011).mp4"): each title + year is its own movie.
    const ownFolder = inOwnFolder && !!folderParse?.title && (p === folderParse || sameTitle(folderParse.title, fileParse.title));
    const key = ownFolder ? dir : `${p.title.toLowerCase()}|${p.year ?? ''}`;
    const id = stableId(ctx.lib.id, 'movie', key);
    // The file's movie until now: when this scan keys it differently, its viewers' state follows (see carryOverRekeyed).
    const before = db.get<{ item_id: string }>('SELECT item_id FROM media WHERE path = ?', f.path)?.item_id;
    if (before && before !== id && !ctx.rekeyed.has(before)) ctx.rekeyed.set(before, id);
    const base = stripExt(path.basename(f.path));
    const local = await movieLocal(f.path, ownFolder);
    const ids = { ...(p.tmdbId ? { tmdb: p.tmdbId } : {}), ...(p.imdbId ? { imdb: p.imdbId } : {}) };
    const existed = !!db.get('SELECT 1 FROM items WHERE id = ?', id);
    ensureItem({
      id, library_id: ctx.lib.id, type: 'movie', title: p.title || base, year: p.year, path: key,
      ...(Object.keys(ids).length ? { external_ids: JSON.stringify(ids) } : {}),
      ...local.fields,
    }, local.opts);
    if (!existed) ctx.newItems.push(id);
    const m = await upsertMedia(id, f, ctx.force);
    const edition = fileParse.edition ?? stripExt(path.basename(f.path)).match(/\s-\s(director'?s cut|extended(?: edition| cut)?|theatrical(?: cut)?|unrated|ultimate edition|imax|remastered|final cut)\s*$/i)?.[1] ?? null;
    db.run('UPDATE media SET edition = ? WHERE id = ? AND edition IS NOT ?', edition, m.mediaId, edition);
    ctx.seenMedia.add(m.mediaId);
    ctx.seenItems.add(id);
    itemDuration(id);
    ctx.progress(++done, files.length);
  });
}

const EXTRA_FOLDERS: [RegExp, ExtraType][] = [
  [/^trailers?$/i, 'trailer'], [/^featurettes?$/i, 'featurette'], [/^behind the scenes$/i, 'behindthescenes'], [/^deleted scenes$/i, 'deleted'],
  [/^interviews?$/i, 'interview'], [/^scenes$/i, 'scene'], [/^shorts$/i, 'short'], [/^(extras?|other)$/i, 'other'],
];
const EXTRA_SUFFIX: Record<string, ExtraType> = { trailer: 'trailer', featurette: 'featurette', behindthescenes: 'behindthescenes', deleted: 'deleted', interview: 'interview', scene: 'scene', short: 'short', other: 'other' };

/**
 * Local extras (Plex/Jellyfin naming): "Movie (2010)/Trailers/x.mkv", "Movie (2010)/Extras/x.mkv",
 * "Movie (2010)/Movie (2010)-trailer.mkv", "Show/Featurettes/x.mkv". Attached to the owning movie/show as videos.
 */
async function scanExtras(ctx: ScanCtx, extras: FileEntry[]) {
  for (const f of extras) {
    if (/[-._ ]sample$/i.test(stripExt(path.basename(f.path))) || /(^|[\\/])samples?([\\/]|$)/i.test(f.rel)) continue;
    let dir = path.dirname(f.path);
    let extraType: ExtraType | null = null;
    const folder = path.basename(dir);
    const hit = EXTRA_FOLDERS.find(([re]) => re.test(folder));
    if (hit) {
      extraType = hit[1];
      dir = path.dirname(dir);
    } else {
      const suffix = stripExt(path.basename(f.path)).match(/-(trailer|featurette|behindthescenes|deleted|interview|scene|short|other)$/i)?.[1]?.toLowerCase();
      if (suffix) extraType = EXTRA_SUFFIX[suffix];
    }
    if (!extraType) continue;
    // Never the library folder itself: every film in it would match, and the extra went to whichever came first.
    if (path.resolve(dir) === path.resolve(f.root)) continue;
    // Owner: the movie keyed by its folder, or the show keyed by its top folder.
    const owner = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = ? AND type IN ('movie','show') AND path = ?", ctx.lib.id, dir)
      ?? db.get<{ id: string }>("SELECT i.id FROM items i JOIN media m ON m.item_id = i.id WHERE i.library_id = ? AND i.type = 'movie' AND m.path >= ? AND m.path < ? LIMIT 1", ctx.lib.id, ...under(dir));
    if (!owner) continue;
    const id = stableId(ctx.lib.id, 'extra', f.path);
    const title = stripExt(path.basename(f.path)).replace(/-(trailer|featurette|behindthescenes|deleted|interview|scene|short|other)$/i, '').replace(/[._]/g, ' ').trim();
    const LABEL: Record<ExtraType, string> = { trailer: 'Trailer', featurette: 'Featurette', behindthescenes: 'Behind the Scenes', deleted: 'Deleted Scene', interview: 'Interview', scene: 'Scene', short: 'Short', other: 'Extra' };
    // Folder-based extras keep their file name; suffix-based ones ("Movie (2010)-trailer") get a readable label.
    ensureItem({ id, library_id: ctx.lib.id, type: 'video', title: hit ? title : LABEL[extraType], parent_id: owner.id, path: f.path, extra: JSON.stringify({ extraType }) });
    const m = await upsertMedia(id, f, ctx.force);
    ctx.seenMedia.add(m.mediaId);
    ctx.seenItems.add(id);
    itemDuration(id);
  }
}

async function scanShows(ctx: ScanCtx, files: FileEntry[]) {
  let done = 0;
  // A show is created once; the other episodes of it wait for that (its NFO is read asynchronously) before their season.
  const showCache = new Map<string, Promise<void>>();
  const seasonCache = new Map<string, string>();
  // A show split across library folders ("/tv/Show/Season 1", "/tv2/Show/Season 2") is one show: its key is its folder
  // in the first library folder that has it. A show in one library folder keeps its own folder as key (same ids).
  const roots = parseJson<string[]>(ctx.lib.paths, []).map((r) => path.resolve(r));
  const rootOrder = (r: string) => { const i = roots.indexOf(path.resolve(r)); return i < 0 ? roots.length : i; };
  const primaryShowDir = new Map<string, string>();
  for (const f of files) {
    const top = f.rel.split(path.sep);
    if (top.length < 2) continue;
    const k = top[0].toLowerCase();
    const cur = primaryShowDir.get(k);
    const dir = path.join(f.root, top[0]);
    if (!cur || rootOrder(f.root) < rootOrder(path.dirname(cur))) primaryShowDir.set(k, dir);
  }
  // A partial or disk-filtered scan (or one with a library folder not answering) doesn't see the show's folder in an
  // earlier library folder: the show keeps that folder as its key while its files there are kept. Keyed by the folder
  // in the later one, the show became a second show, and its episodes there new items without their watch state.
  if (primaryShowDir.size) {
    const known = new Map<string, string[]>();
    for (const r of db.all<{ path: string }>("SELECT path FROM items WHERE library_id = ? AND type = 'show' AND path IS NOT NULL", ctx.lib.id)) {
      const k = path.basename(r.path).toLowerCase();
      if (primaryShowDir.has(k)) known.set(k, [...(known.get(k) ?? []), r.path]);
    }
    for (const [k, dirs] of known) {
      for (const dir of dirs) {
        if (rootOrder(path.dirname(dir)) >= rootOrder(path.dirname(primaryShowDir.get(k)!))) continue;
        const [lo, hi] = under(dir);
        const below = db.all<{ path: string }>('SELECT m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? AND m.path >= ? AND m.path < ?', ctx.lib.id, lo, hi);
        if (below.some((m) => ctx.kept(m.path))) primaryShowDir.set(k, dir);
      }
    }
  }
  // Process sequentially per show folder to avoid races creating parents; probe in parallel.
  await pool(files, 4, async (f) => {
    await prefetchListings(f);
    const parts = f.rel.split(path.sep);
    const showFolder = parts.length > 1 ? parts[0] : null;
    const ep = parseEpisodeName(path.basename(f.path));
    const showName = showFolder ?? ep.show ?? 'Unknown Show';
    const showDir = showFolder ? path.join(f.root, showFolder) : f.root;
    const showKey = showFolder ? primaryShowDir.get(showFolder.toLowerCase()) ?? showDir : `${f.root}|${showName.toLowerCase()}`;
    const showId = stableId(ctx.lib.id, 'show', showKey);
    let show = showCache.get(showId);
    if (!show) {
      show = (async () => {
        const sp = parseShowFolder(showName);
        const local = showFolder ? await showLocal(showDir) : null;
        const ids = { ...(sp.tvdbId ? { tvdb: sp.tvdbId } : {}), ...(sp.tmdbId ? { tmdb: sp.tmdbId } : {}) };
        const existed = !!db.get('SELECT 1 FROM items WHERE id = ?', showId);
        ensureItem({
          id: showId, library_id: ctx.lib.id, type: 'show', title: sp.title || showName, year: sp.year, path: showKey,
          ...(Object.keys(ids).length ? { external_ids: JSON.stringify(ids) } : {}),
          poster: null, backdrop: null, logo: null,
          ...local?.fields,
        }, local?.opts);
        if (!existed) ctx.newItems.push(showId);
      })();
      showCache.set(showId, show);
    }
    await show;
    ctx.seenItems.add(showId);
    // Season: from folder ("Season 2") or episode tag.
    const seasonFolder = parts.length > 2 ? parts[parts.length - 2] : null;
    let seasonNum = seasonFolder ? parseSeasonFolder(seasonFolder) : null;
    if (seasonNum === null) seasonNum = ep.season ?? 1;
    const seasonId = stableId(showId, 'season', seasonNum);
    if (!seasonCache.has(seasonId)) {
      seasonCache.set(seasonId, seasonId);
      const seasonDir = seasonFolder ? path.dirname(f.path) : null;
      const poster = seasonPoster(seasonDir, showFolder ? showDir : null, seasonNum);
      ensureItem({
        id: seasonId, library_id: ctx.lib.id, type: 'season', title: seasonNum === 0 ? 'Specials' : `Season ${seasonNum}`, idx: seasonNum,
        parent_id: showId, path: seasonDir ?? `${showKey}|s${seasonNum}`, poster: registerImage(poster),
      });
    }
    ctx.seenItems.add(seasonId);
    const epNum = ep.episode ?? null;
    const epKey = epNum !== null ? `e${epNum}` : `f:${stripExt(path.basename(f.path)).toLowerCase()}`;
    const epId = stableId(seasonId, 'episode', epKey);
    // The file's episode until now: when this scan keys it differently (its show now keyed by a folder in another
    // library folder, a fix in how names are read), its viewers' state follows, its season's and show's too.
    const before = db.get<{ item_id: string; parent_id: string | null; grandparent_id: string | null }>(
      'SELECT m.item_id, i.parent_id, i.grandparent_id FROM media m JOIN items i ON i.id = m.item_id WHERE m.path = ?', f.path);
    if (before && before.item_id !== epId) {
      const moved: [string | null, string][] = [[before.item_id, epId], [before.parent_id, seasonId], [before.grandparent_id, showId]];
      for (const [from, to] of moved) if (from && from !== to && !ctx.rekeyed.has(from)) ctx.rekeyed.set(from, to);
    }
    const base = stripExt(path.basename(f.path));
    const local = await episodeLocal(f.path);
    const existed = !!db.get('SELECT 1 FROM items WHERE id = ?', epId);
    ensureItem({
      id: epId, library_id: ctx.lib.id, type: 'episode', title: ep.title || (epNum !== null ? `Episode ${epNum}` : base),
      idx: epNum, parent_idx: seasonNum, parent_id: seasonId, grandparent_id: showId, path: f.path,
      release_date: ep.airDate, ...local.fields,
      ...(ep.episodeEnd ? { extra: JSON.stringify({ episodeEnd: ep.episodeEnd }) } : {}),
    }, local.opts);
    if (!existed) ctx.newItems.push(epId);
    const m = await upsertMedia(epId, f, ctx.force);
    ctx.seenMedia.add(m.mediaId);
    ctx.seenItems.add(epId);
    itemDuration(epId);
    ctx.progress(++done, files.length);
  });
}

function extractCover(file: string, dest: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = lowPriority(spawn(config.ffmpeg, ['-v', 'error', '-y', '-i', file, '-an', '-map', '0:v:0', '-frames:v', '1', dest]));
    p.on('error', () => resolve(false));
    p.on('exit', (c) => resolve(c === 0 && fs.existsSync(dest)));
  });
}

async function scanMusic(ctx: ScanCtx, files: FileEntry[]) {
  let done = 0;
  const coverDir = path.join(config.cacheDir, 'covers');
  fs.mkdirSync(coverDir, { recursive: true });
  const albumArtDone = new Set<string>();
  await pool(files, 4, async (f) => {
    await prefetchListings(f);
    const m0 = db.get('SELECT * FROM media WHERE path = ?', f.path);
    const unchanged = m0 && m0.mtime === f.mtime && m0.size === f.size && m0.probed_at && !ctx.force;
    let pr: ProbeResult | null = null;
    let tags: Record<string, string> = {};
    let mbRaw: Record<string, string> = {};
    const cachedExtra = unchanged ? parseJson<{ tags?: Record<string, string>; mbTags?: Record<string, string>; tagv?: number }>(db.get('SELECT extra FROM items WHERE id = ?', m0.item_id)?.extra, {}) : null;
    if (cachedExtra && cachedExtra.tagv === MUSIC_TAG_VERSION) {
      tags = cachedExtra.tags ?? {};
      mbRaw = cachedExtra.mbTags ?? {};
    } else {
      // New or changed files, and files scanned before MusicBrainz tags were read (one re-probe fills their MBIDs).
      try {
        pr = await probe(f.path, f.path);
        tags = pr.tags;
        mbRaw = mbTagSubset(await tagsWithId3(f.path, pr.tags), f.path);
      } catch (e) {
        log.warn(`Probe failed for ${f.path}: ${(e as Error).message}`);
        if (cachedExtra) tags = cachedExtra.tags ?? {};
      }
    }
    const mb = parseMbTags(mbRaw);
    const parts = f.rel.split(path.sep);
    const folderArtist = parts.length >= 3 ? parts[parts.length - 3] : parts.length === 2 ? parts[0] : 'Unknown Artist';
    const folderAlbum = parts.length >= 2 ? parts[parts.length - 2] : 'Unknown Album';
    // Without an album-artist tag: a compilation is "Various Artists", and a guest credit ("Band feat. Guest") is not
    // another album artist (each split the album into one album per artist).
    const compilation = /^(1|true|yes)$/i.test(String(tags.compilation ?? tags.TCMP ?? tags.cpil ?? '').trim());
    const trackArtist = tags.artist ? tags.artist.replace(/\s+[([]?(?:feat\.?|ft\.?|featuring)\s+.*$/i, '').trim() || tags.artist : '';
    const artistName = tags.album_artist || tags.albumartist || tags['album artist'] || (compilation ? 'Various Artists' : trackArtist) || folderArtist;
    const albumName = tags.album || folderAlbum;
    const trackNo = parseInt(tags.track ?? '', 10) || parseEpisodeName(path.basename(f.path)).episode || null;
    const discNo = parseInt(tags.disc ?? tags.discnumber ?? '', 10) || 1;
    const year = parseInt((tags.date ?? tags.year ?? '').slice(0, 4), 10) || null;
    const genre = tags.genre ? tags.genre.split(/[;/]/).map((g) => g.trim()).filter(Boolean) : [];
    // MusicBrainz ids (Picard tags) decide grouping when present; libraries without them group by name as before.
    const hasAlbumArtistTag = !!(tags.album_artist || tags.albumartist || tags['album artist']);
    const artistMbid = mb.albumArtists[0] ?? (!hasAlbumArtistTag && mb.artists.length === 1 ? mb.artists[0] : null);
    const artistId = resolveMusicArtist(ctx.lib.id, artistName, artistMbid);
    const albumId = resolveMusicAlbum(artistId, albumName, mb.release);
    const albumDir = path.dirname(f.path);
    // Name variants merged by MBID ("Beyonce" / "Beyoncé") keep the title the artist was first seen with.
    const artistTitle = artistId !== stableId(ctx.lib.id, 'artist', artistName.toLowerCase()) ? db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', artistId)?.title ?? artistName : artistName;
    ensureItem({ id: artistId, library_id: ctx.lib.id, type: 'artist', title: artistTitle, path: `artist:${artistTitle.toLowerCase()}`,
      poster: registerImage(parts.length >= 3 ? findFile(path.join(f.root, ...parts.slice(0, parts.length - 2)), imgNames(['artist', 'folder', 'poster'])) : null),
      backdrop: registerImage(parts.length >= 3 ? findFile(path.join(f.root, ...parts.slice(0, parts.length - 2)), imgNames(['fanart', 'backdrop'])) : null) });
    if (artistMbid) setTagIds(artistId, { musicbrainzArtist: artistMbid }, { mbTag: true });
    const albumExisted = !!db.get('SELECT 1 FROM items WHERE id = ?', albumId);
    // Create the album before any await so concurrent tracks of the same release find it by MBID.
    ensureItem({ id: albumId, library_id: ctx.lib.id, type: 'album', title: albumName, year, parent_id: artistId, path: `album:${artistId}:${albumName.toLowerCase()}` });
    if (mb.release || mb.releaseGroup) setTagIds(albumId, { musicbrainzRelease: mb.release, musicbrainzReleaseGroup: mb.releaseGroup }, null);
    setAlbumMusic(albumId, mb, discNo);
    let cover = findFile(albumDir, imgNames(['cover', 'folder', 'front', 'album', 'albumart']));
    if (!cover && !albumArtDone.has(albumId) && pr?.coverArtIndex != null) {
      albumArtDone.add(albumId);
      const dest = path.join(coverDir, `${albumId}.jpg`);
      if (fs.existsSync(dest) || (await extractCover(f.path, dest))) cover = dest;
    } else if (!cover && fs.existsSync(path.join(coverDir, `${albumId}.jpg`))) cover = path.join(coverDir, `${albumId}.jpg`);
    ensureItem({ id: albumId, library_id: ctx.lib.id, type: 'album', title: albumName, year, parent_id: artistId, path: `album:${artistId}:${albumName.toLowerCase()}`,
      poster: registerImage(cover), ...(genre.length ? { genres: JSON.stringify(genre) } : {}) });
    if (!albumExisted) ctx.newItems.push(albumId);
    const trackId = stableId(albumId, 'track', f.path);
    ensureItem({
      id: trackId, library_id: ctx.lib.id, type: 'track', title: tags.title || stripExt(path.basename(f.path)).replace(/^\d+[\s.-]+/, ''),
      idx: trackNo, parent_idx: discNo, parent_id: albumId, grandparent_id: artistId, path: f.path, year,
      ...(genre.length ? { genres: JSON.stringify(genre) } : {}),
      extra: JSON.stringify({ tags: { artist: tags.artist ?? null, album: tags.album ?? null, title: tags.title ?? null, track: tags.track ?? null, disc: tags.disc ?? null, date: tags.date ?? null, genre: tags.genre ?? null, album_artist: tags.album_artist ?? null, ...gainTags(tags) }, replayGain: parseReplayGain(tags), ...(Object.keys(mbRaw).length ? { mbTags: mbRaw } : {}), ...(mb.advisory ? { advisory: mb.advisory } : {}), tagv: MUSIC_TAG_VERSION }),
    });
    syncExplicit(trackId);
    if (mb.recording || mb.releaseTrack || mb.work || mb.acoustid) setTagIds(trackId, { musicbrainzRecording: mb.recording, musicbrainzReleaseTrack: mb.releaseTrack, musicbrainzWork: mb.work, acoustid: mb.acoustid }, null);
    const res = await upsertMedia(trackId, f, ctx.force, pr);
    // The track moved (to its own album once MBIDs split two editions, an album's tags corrected): everything that
    // belongs to it follows after this pass (carryOverRekeyed), lyrics edits and sound analysis as much as plays.
    if (m0 && m0.item_id !== trackId && !ctx.rekeyed.has(m0.item_id)) ctx.rekeyed.set(m0.item_id, trackId);
    invalidateFeatures(m0 && m0.item_id !== trackId ? [trackId, m0.item_id] : [trackId]);
    ctx.seenMedia.add(res.mediaId);
    ctx.seenItems.add(trackId).add(albumId).add(artistId);
    itemDuration(trackId);
    ctx.progress(++done, files.length);
  });
  // Album durations.
  db.run(`UPDATE items SET duration_ms = (SELECT SUM(duration_ms) FROM items t WHERE t.parent_id = items.id) WHERE library_id = ? AND type = 'album'`, ctx.lib.id);
  // Track → credited artists ("A feat. B & C"), now that every artist of the library exists.
  try {
    rebuildCredits(ctx.lib.id);
  } catch (e) {
    log.warn(`Artist credits: ${(e as Error).message}`);
  }
}

/** Bump to make the next scan re-read the tags of unchanged music files (v2: MusicBrainz tags, v3: explicit advisory). */
const MUSIC_TAG_VERSION = 3;

/**
 * Artist item for a name + optional MusicBrainz artist id. Without an MBID: the name-based id (as always).
 * With one: the library artist that already has it (name variants merge), else the name-based id unless that one
 * belongs to a different MBID from tags (two artists sharing a name stay apart).
 */
function resolveMusicArtist(libraryId: string, name: string, mbid: string | null): string {
  const nameId = stableId(libraryId, 'artist', name.toLowerCase());
  if (!mbid) return nameId;
  const byMb = db.get<{ id: string }>("SELECT id FROM items WHERE library_id = ? AND type = 'artist' AND json_extract(external_ids, '$.musicbrainzArtist') = ? LIMIT 1", libraryId, mbid);
  if (byMb) return byMb.id;
  const ex = db.get<{ external_ids: string; extra: string }>('SELECT external_ids, extra FROM items WHERE id = ?', nameId);
  if (!ex) return nameId;
  const exMb = parseJson<Record<string, string>>(ex.external_ids, {}).musicbrainzArtist;
  // An MBID found by a name search (not from tags) yields to the tagged one.
  if (!exMb || exMb === mbid || !parseJson<{ mbTag?: boolean }>(ex.extra, {}).mbTag) return nameId;
  return stableId(libraryId, 'artist', 'mbid', mbid);
}

/** Album item under an artist: by release MBID when tagged (deluxe and standard editions stay apart), else by name. */
function resolveMusicAlbum(artistId: string, name: string, releaseMbid: string | null): string {
  const nameId = stableId(artistId, 'album', name.toLowerCase());
  if (!releaseMbid) return nameId;
  const byMb = db.get<{ id: string }>("SELECT id FROM items WHERE parent_id = ? AND type = 'album' AND json_extract(external_ids, '$.musicbrainzRelease') = ? LIMIT 1", artistId, releaseMbid);
  if (byMb) return byMb.id;
  const ex = db.get<{ external_ids: string }>('SELECT external_ids FROM items WHERE id = ?', nameId);
  if (!ex) return nameId;
  const exRel = parseJson<Record<string, string>>(ex.external_ids, {}).musicbrainzRelease;
  if (!exRel || exRel === releaseMbid) return nameId;
  return stableId(artistId, 'album', 'mbrel', releaseMbid);
}

/** Merge ids read from tags into an item's external_ids (tags win over ids found by searching). */
function setTagIds(itemId: string, ids: Record<string, string | null>, extraFlags: Record<string, unknown> | null) {
  const row = db.get<{ external_ids: string; extra: string }>('SELECT external_ids, extra FROM items WHERE id = ?', itemId);
  if (!row) return;
  const cur = parseJson<Record<string, string>>(row.external_ids, {});
  const next = { ...cur };
  for (const [k, v] of Object.entries(ids)) if (v) next[k] = v;
  const patch: Row = {};
  if (JSON.stringify(next) !== JSON.stringify(cur)) patch.external_ids = JSON.stringify(next);
  if (extraFlags) {
    const ex = parseJson<Record<string, unknown>>(row.extra, {});
    const merged = { ...ex, ...extraFlags };
    if (JSON.stringify(merged) !== JSON.stringify(ex)) patch.extra = JSON.stringify(merged);
  }
  if (Object.keys(patch).length) db.update('items', itemId, patch);
}

/** Release facts from tags on the album (extra.music): types, status, original year, label, catalogue no., barcode, disc titles. */
function setAlbumMusic(albumId: string, mb: MbTags, disc: number) {
  const row = db.get<{ extra: string }>('SELECT extra FROM items WHERE id = ?', albumId);
  if (!row) return;
  const ex = parseJson<Record<string, any>>(row.extra, {});
  const cur = ex.music ?? {};
  const m: Record<string, unknown> = { ...cur };
  if (mb.releaseTypes.length) m.releaseTypes = mb.releaseTypes;
  if (mb.releaseStatus) m.releaseStatus = mb.releaseStatus;
  if (mb.originalYear) m.originalYear = mb.originalYear;
  if (mb.originalDate) m.originalDate = mb.originalDate;
  if (mb.label) m.label = mb.label;
  if (mb.catalogNumber) m.catalogNumber = mb.catalogNumber;
  if (mb.barcode) m.barcode = mb.barcode;
  if (mb.compilation) m.compilation = true;
  // One explicit track makes the album explicit (as on the stores); a clean edit says so only when no track is explicit.
  if (mb.advisory === 'explicit' || (mb.advisory === 'clean' && !m.advisory)) m.advisory = mb.advisory;
  if (mb.discSubtitle) m.discTitles = { ...(cur.discTitles ?? {}), [String(disc)]: mb.discSubtitle };
  if (JSON.stringify(m) !== JSON.stringify(cur)) db.update('items', albumId, { extra: JSON.stringify({ ...ex, music: m }) });
}

/**
 * Audiobooks: "Author/Book Title/01 - Part.mp3", "Author/Book Title.m4b", or "Book Title/part.mp3".
 * Each book is an `audiobook` item with `bookpart` children (one per file); chapters come from the files.
 */
async function scanAudiobooks(ctx: ScanCtx, files: FileEntry[]) {
  let done = 0;
  const coverDir = path.join(config.cacheDir, 'covers');
  fs.mkdirSync(coverDir, { recursive: true });
  // Group files by book.
  const books = new Map<string, FileEntry[]>();
  for (const f of files) {
    const parts = f.rel.split(path.sep);
    const single = parts.length <= 2 && ['m4b', 'm4a'].includes(ext(f.path));
    const key = single ? f.path : path.dirname(f.path);
    const list = books.get(key) ?? [];
    list.push(f);
    books.set(key, list);
  }
  for (const [key, list] of books) {
    list.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true }));
    const first = list[0];
    await prefetchListings(first);
    let pr: ProbeResult | null = null;
    try {
      pr = await probe(first.path, first.path);
    } catch {
      /* tags optional */
    }
    const tags = pr?.tags ?? {};
    const rel = path.relative(first.root, key).split(path.sep);
    const isFile = key === first.path;
    const last = rel[rel.length - 1] ?? 'Unknown book';
    const folderTitle = isFile ? stripExt(last) : last; // a folder's dots aren't an extension ("Vol. 2")
    // Author/Series/01 - Book  →  author = first folder, series = middle folder.
    const folderAuthor = rel.length >= 3 ? rel[0] : rel.length >= 2 ? rel[rel.length - 2] : null;
    const folderSeries = rel.length >= 3 ? rel[rel.length - 2] : null;
    const tagSeries = tags.series || tags.mvnm || tags['movementname'] || tags.grouping || null;
    const tagSeriesIdx = parseFloat(tags['series-part'] || tags.mvin || tags['movement'] || '') || null;
    const folderIdx = parseFloat(rel[rel.length - 1]?.match(/^(?:book\s*)?(\d+(?:\.\d+)?)\b/i)?.[1] ?? '') || null;
    const series = tagSeries ? { name: tagSeries, index: tagSeriesIdx } : folderSeries ? { name: folderSeries, index: folderIdx } : null;
    const title = tags.album || (isFile ? tags.title : null) || folderTitle.replace(/^\d{4}\s*-\s*/, '');
    const author = tags.album_artist || tags.artist || folderAuthor || 'Unknown author';
    const narrator = tags.composer || tags.narrator || null;
    const year = parseInt((tags.date ?? tags.year ?? '').slice(0, 4), 10) || null;
    const bookId = stableId(ctx.lib.id, 'audiobook', key);
    const existed = !!db.get('SELECT 1 FROM items WHERE id = ?', bookId);
    const dir = isFile ? path.dirname(key) : key;
    let cover = findFile(dir, imgNames(isFile ? [stripExt(path.basename(key)), 'cover', 'folder'] : ['cover', 'folder', 'front', 'book']));
    if (!cover && pr?.coverArtIndex != null) {
      const dest = path.join(coverDir, `${bookId}.jpg`);
      if (fs.existsSync(dest) || (await extractCover(first.path, dest))) cover = dest;
    }
    const descFile = findFile(dir, ['desc.txt', 'description.txt']);
    const desc = descFile ? await scanCall(descFile, async () => ((await confinedPathAsync(descFile)) ? fs.promises.readFile(descFile, 'utf8').catch(() => null) : null)) : null;
    const people = [{ name: author, role: 'Author', kind: 'writer' }, ...(narrator ? [{ name: narrator, role: 'Narrator', kind: 'actor' }] : [])];
    ensureItem({
      id: bookId, library_id: ctx.lib.id, type: 'audiobook', title, year, path: key, poster: registerImage(cover),
      people: JSON.stringify(people), studios: JSON.stringify(tags.publisher ? [tags.publisher] : []),
      genres: JSON.stringify(tags.genre ? tags.genre.split(/[;/,]/).map((g) => g.trim()).filter(Boolean) : ['Audiobook']),
      overview: desc != null ? desc.trim().slice(0, 4000) : tags.comment || tags.description || null,
      extra: JSON.stringify({ parentTitle: author, author, narrator, ...(series ? { series } : {}) }),
    });
    if (!existed) ctx.newItems.push(bookId);
    ctx.seenItems.add(bookId);
    let n = 0;
    for (const f of list) {
      n++;
      const partId = stableId(bookId, 'part', f.path);
      const ptags = f === first ? tags : {};
      ensureItem({
        id: partId, library_id: ctx.lib.id, type: 'bookpart', title: list.length === 1 ? title : ptags.title || stripExt(path.basename(f.path)).replace(/^\d+[\s._-]+/, '') || `Part ${n}`,
        idx: n, parent_id: bookId, path: f.path,
      });
      const m = await upsertMedia(partId, f, ctx.force, f === first ? pr : null);
      ctx.seenMedia.add(m.mediaId);
      ctx.seenItems.add(partId);
      itemDuration(partId);
      ctx.progress(++done, files.length);
    }
    db.run(`UPDATE items SET duration_ms = (SELECT SUM(duration_ms) FROM items p WHERE p.parent_id = ?) WHERE id = ?`, bookId, bookId);
  }
}

async function scanFlat(ctx: ScanCtx, files: FileEntry[], type: 'photo' | 'video') {
  let done = 0;
  await pool(files, type === 'photo' ? 8 : 4, async (f) => {
    const id = stableId(ctx.lib.id, type, f.path);
    const existed = !!db.get('SELECT 1 FROM items WHERE id = ?', id);
    const folder = path.basename(path.dirname(f.path));
    const date = new Date(f.mtime).toISOString();
    const p = type === 'video' ? parseMovieName(path.basename(f.path)) : null;
    ensureItem({
      id, library_id: ctx.lib.id, type, title: p?.title || stripExt(path.basename(f.path)), year: p?.year ?? new Date(f.mtime).getFullYear(), path: f.path,
      release_date: date.slice(0, 10), extra: JSON.stringify({ parentTitle: folder === path.basename(f.root) ? null : folder }),
      ...(type === 'photo' ? { poster: registerImage(f.path), thumb: registerImage(f.path) } : {}),
    });
    if (!existed) ctx.newItems.push(id);
    if (type === 'video') {
      const m = await upsertMedia(id, f, ctx.force);
      ctx.seenMedia.add(m.mediaId);
      itemDuration(id);
    } else {
      const mid = stableId('media', f.path);
      db.upsert('media', { id: mid, item_id: id, path: f.path, container: ext(f.path), size: f.size, mtime: f.mtime, probed_at: nowIso() });
      ctx.seenMedia.add(mid);
    }
    ctx.seenItems.add(id);
    ctx.progress(++done, files.length);
  });
}

/** Embedded tags a music video keeps between scans (an unchanged file is not probed again). */
interface MusicVideoTags {
  artist?: string;
  title?: string;
  album?: string;
  date?: string;
}

/**
 * Music video libraries: one `video` item per file, with its artist and album (see services/musicVideos.ts). Local
 * metadata comes first, as for movies: the `<musicvideo>` NFO beside the file, then the file's own tags, then its
 * name ("Artist - Title (Year)", or "Artist/Title.mkv"). Artwork: "<name>-poster", "<name>-thumb", "<name>-fanart"
 * or an image with the file's own name.
 */
async function scanMusicVideos(ctx: ScanCtx, files: FileEntry[]) {
  let done = 0;
  await pool(files, 4, async (f) => {
    await prefetchListings(f);
    const id = stableId(ctx.lib.id, 'video', f.path);
    const existing = db.get<{ extra: string | null }>('SELECT extra FROM items WHERE id = ?', id);
    const dir = path.dirname(f.path);
    const base = stripExt(path.basename(f.path));
    const nfo = await nfoIn(dir, [`${base}.nfo`]);
    const nfoRow = nfoFields(nfo);
    const folder = dir === f.root ? null : path.basename(dir);
    const named = parseMusicVideoName(base, folder);
    const thumb = findFile(dir, imgNames([`${base}-thumb`, `${base}-poster`, base]));
    const poster = findFile(dir, imgNames([`${base}-poster`, `${base}-thumb`, base]));
    const backdrop = findFile(dir, imgNames([`${base}-fanart`, `${base}-backdrop`]));
    const local = { poster: registerImage(poster), thumb: registerImage(thumb), backdrop: registerImage(backdrop) };
    // Created first (with what the name says) so the media row has its item; filled in once the tags are known.
    if (!existing) {
      ensureItem({ id, library_id: ctx.lib.id, type: 'video', title: named.title || base, year: named.year, path: f.path, ...local });
      ctx.newItems.push(id);
    }
    const m = await upsertMedia(id, f, ctx.force);
    ctx.seenMedia.add(m.mediaId);
    // A probe only runs for a new or changed file: otherwise the tags it found last time are used again.
    let tags: MusicVideoTags = parseJson<{ mvTags?: MusicVideoTags }>(existing?.extra, {}).mvTags ?? {};
    if (m.probe) {
      const t = m.probe.tags;
      const pick = (v: string | undefined) => v?.trim() || undefined;
      // Through JSON: the tags the file hasn't got are left out, not kept as undefined.
      tags = JSON.parse(JSON.stringify({ artist: pick(t.artist) ?? pick(t.album_artist), title: pick(t.title), album: pick(t.album), date: pick(t.date) }));
    }
    const artist = nfo?.artist || tags.artist || named.artist || null;
    const title = nfo?.title || tags.title || named.title || base;
    const tagYear = Number(tags.date?.slice(0, 4));
    const year = nfo?.year ?? (tagYear >= 1900 && tagYear <= 2100 ? tagYear : null) ?? named.year;
    const album = nfo?.album || tags.album || null;
    ensureItem({
      // title and year already prefer the NFO's; nfoRow adds its plot, genres, ids… and marks them as local.
      id, library_id: ctx.lib.id, type: 'video', title, year, path: f.path, ...nfoRow, ...local,
    }, {
      nfo: nfoColumns(nfoRow),
      extra: {
        parentTitle: artist,
        mvTags: Object.keys(tags).length ? tags : undefined,
        musicVideo: artist ? musicVideoExtra(artist, title, album, nfo?.musicbrainzArtist ?? null) : undefined,
      },
    });
    ctx.seenItems.add(id);
    itemDuration(id);
    ctx.progress(++done, files.length);
  });
}

/* ---------------------------- date added --------------------------- */

const DATE_ADDED: DateAddedSource[] = ['scan', 'created', 'modified'];
export const isDateAddedSource = (v: unknown): v is DateAddedSource => DATE_ADDED.includes(v as DateAddedSource);
const libraryDateAdded = (v: unknown): DateAddedSource => (isDateAddedSource(v) ? v : 'scan');

/**
 * The date added a file gets under a rule, in ms (null = keep the scan time). `created` falls back to the modification
 * time when the filesystem records no creation time (birthtime 0, as on some Linux filesystems); never in the future.
 */
export function fileAddedMs(rule: DateAddedSource, f: { birthtime: number; mtime: number }, now = Date.now()): number | null {
  if (rule === 'scan') return null;
  const t = rule === 'created' && f.birthtime > 0 ? f.birthtime : f.mtime;
  if (!Number.isFinite(t) || t <= 0) return null;
  return Math.min(t, now);
}

const LEAF_TYPES = "('movie','episode','track','photo','video','bookpart')";
/** Parents take the earliest date of these children; inner levels first, so shows see their seasons' new dates. */
const PARENT_LEVELS: [string, string][] = [['season', 'episode'], ['album', 'track'], ['audiobook', 'bookpart'], ['show', 'season'], ['artist', 'album']];

/**
 * Apply a library's "date added" rule. `since` = only items added at or after it (the ones a scan just created),
 * null = every item (Recalculate date added). `files` saves a stat per file during a scan. Returns items changed.
 */
async function applyDateAdded(libId: string, since: string | null, files?: Map<string, { birthtime: number; mtime: number }>): Promise<number> {
  const lib = db.get<{ type: string; date_added: string }>('SELECT type, date_added FROM libraries WHERE id = ?', libId);
  if (!lib || lib.type.startsWith('iptv-') || lib.type === 'podcasts') return 0;
  const rule = libraryDateAdded(lib.date_added);
  if (rule === 'scan') return 0;
  const now = Date.now();
  const sinceSql = since ? ' AND i.added_at >= ?' : '';
  const sinceParams = since ? [since] : [];
  const rows = db.all<{ id: string; path: string; added_at: string }>(
    `SELECT i.id, m.path, i.added_at FROM items i JOIN media m ON m.item_id = i.id WHERE i.library_id = ? AND i.type IN ${LEAF_TYPES} AND m.path IS NOT NULL${sinceSql}`,
    libId, ...sinceParams);
  // Items with several files (movie versions) take the earliest file.
  const best = new Map<string, { ms: number; cur: string }>();
  // Files the scan didn't stat (all of them for Recalculate date added) are statted without blocking, a few at a time:
  // they're often on a network share. The rows are then handled in their original order, as before.
  const stats = new Map<string, { birthtime: number; mtime: number } | null>();
  const toStat = [...new Set(rows.filter((r) => !files?.get(r.path)).map((r) => r.path))];
  await pool(toStat, 8, async (p) => {
    const s = await fs.promises.stat(p).catch(() => null);
    stats.set(p, s ? { birthtime: Math.floor(s.birthtimeMs || 0), mtime: Math.floor(s.mtimeMs) } : null);
  });
  for (const r of rows) {
    const st = files?.get(r.path) ?? stats.get(r.path) ?? null;
    if (!st) continue;
    const ms = fileAddedMs(rule, st, now);
    if (ms === null) continue;
    const b = best.get(r.id);
    if (!b || ms < b.ms) best.set(r.id, { ms, cur: r.added_at });
  }
  let changed = 0;
  db.tx(() => {
    for (const [id, b] of best) {
      const iso = new Date(b.ms).toISOString();
      if (iso === b.cur) continue;
      db.run('UPDATE items SET added_at = ? WHERE id = ?', iso, id);
      changed++;
    }
    for (const [parent, child] of PARENT_LEVELS) {
      const r = db.run(
        `UPDATE items SET added_at = (SELECT MIN(c.added_at) FROM items c WHERE c.parent_id = items.id AND c.type = '${child}')
         WHERE library_id = ? AND type = '${parent}'${since ? ' AND added_at >= ?' : ''}
           AND EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id AND c.type = '${child}')
           AND added_at IS NOT (SELECT MIN(c.added_at) FROM items c WHERE c.parent_id = items.id AND c.type = '${child}')`,
        libId, ...sinceParams);
      changed += Number(r.changes);
    }
  });
  return changed;
}

/** Re-apply the "date added" rule to every item of one library (or all libraries) without rescanning. */
export async function recalculateDateAdded(libId?: string): Promise<number> {
  const ids = libId ? [libId] : db.all<{ id: string }>('SELECT id FROM libraries').map((l) => l.id);
  let n = 0;
  for (const id of ids) n += await applyDateAdded(id, null);
  if (n) for (const id of ids) events.broadcast({ type: 'library.updated', libraryId: id });
  return n;
}

/* ------------------------------ public ----------------------------- */

const scanning = new Map<string, Promise<ScanResult>>();
/** Skipped names kept per library for the admin page (the count is always exact). */
const MAX_SKIPPED_LISTED = 200;
export const isScanning = (libId: string) => scanning.has(libId);

const ACCEPT: Record<string, (e: string) => boolean> = {
  movies: (e) => VIDEO_EXT.has(e),
  shows: (e) => VIDEO_EXT.has(e),
  videos: (e) => VIDEO_EXT.has(e),
  musicvideos: (e) => VIDEO_EXT.has(e),
  music: (e) => AUDIO_EXT.has(e),
  audiobooks: (e) => AUDIO_EXT.has(e),
  photos: (e) => IMAGE_EXT.has(e),
};

export interface ScanOptions {
  refreshMetadata?: boolean;
  force?: boolean;
  /**
   * Only these files/folders changed (watcher scans): walk just the library folders that hold them and remove only
   * media below those. Each path is widened to its top-level folder under the library root (a show, a movie folder,
   * an artist), so grouping comes out as a full scan's; the root itself (or a file directly in it) means the files
   * directly in the root. Paths outside the roots, or more than MAX_SCAN_PATHS folders, fall back to a full scan.
   */
  paths?: string[];
  /**
   * Only the library folders that pass (disk-friendly mode: those on disks that are awake), so a library spread over
   * several disks is scanned one disk at a time. The others are not touched at all, and nothing below them is removed.
   */
  rootFilter?: (root: string) => boolean;
}

/** Files modified this recently before a scan started may still be being copied: the watcher looks at them again. */
const RECENT_MS = 2 * 60000;

/** What a scan could not do, for the scheduled scan's report and the watcher's next look. */
export interface ScanResult {
  /** Nothing was missed (`missed` is empty) and the scan did not stop part-way. */
  complete: boolean;
  /** Folders and files that could not be read, library folders that did not answer included (resolved paths). */
  unreadable: string[];
  /**
   * The ones of those that may hide media: library folders (did not answer, or the walk gave up on them), the changed
   * folders a partial scan was to read, and folders and files with the library's media at or below them. Another
   * folder that cannot be read (one the server may not open) is only logged: the scheduled scan, which reports these,
   * would otherwise fail on every run (and be tried again sooner) for a folder that never held anything.
   */
  missed: string[];
  /** Why the scan stopped part-way. */
  error: string | null;
  /** Files the walk saw that were modified within RECENT_MS of the scan's start. */
  recent: string[];
}

const scanResult = (unreadable: string[] = [], missed: string[] = [], error: string | null = null, recent: string[] = []): ScanResult =>
  ({ complete: !missed.length && !error, unreadable, missed, error, recent });

/** Scans requested while one runs for the same library: one follow-up scan with their options merged. */
const followUps = new Map<string, { opts: ScanOptions; promise: Promise<ScanResult> }>();
const MAX_SCAN_PATHS = 50;

function mergeScanOptions(a: ScanOptions, b: ScanOptions): ScanOptions {
  const [fa, fb] = [a.rootFilter, b.rootFilter];
  return {
    refreshMetadata: !!(a.refreshMetadata || b.refreshMetadata),
    force: !!(a.force || b.force),
    // A full scan covers any partial one.
    ...(a.paths && b.paths ? { paths: [...new Set([...a.paths, ...b.paths])] } : {}),
    // A scan of every disk covers one of some disks; two disk-filtered requests cover the disks of both.
    ...(fa && fb ? { rootFilter: (p: string) => fa(p) || fb(p) } : {}),
  };
}

/**
 * Scan a library. A request while a scan of it runs doesn't share that scan (its walk may have passed the change
 * already): it gets one more scan once the running one ends, shared by every request made meanwhile (and its result).
 * Never rejects: a scan that fails resolves with its error.
 */
export function scanLibrary(libId: string, opts: ScanOptions = {}): Promise<ScanResult> {
  const running = scanning.get(libId);
  if (!running) {
    const p = scanFiles.run(newScanFiles(), () => doScan(libId, opts)).finally(() => {
      scanning.delete(libId);
      // A first scan can grow the tables many times over after the statistics were taken (at start-up, on empty
      // tables); stale statistics make SQLite pick plans that take minutes at 50k tracks. Cheap when they're current.
      refreshPlannerStats();
      // Album tags, removals and moves a music scan made (other libraries hold no tracks: the map stays as it is).
      if (db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', libId)?.type === 'music') refreshFeatureMap();
    });
    scanning.set(libId, p);
    return p;
  }
  const queued = followUps.get(libId);
  if (queued) {
    queued.opts = mergeScanOptions(queued.opts, opts);
    return queued.promise;
  }
  const next: { opts: ScanOptions; promise: Promise<ScanResult> } = { opts, promise: null! };
  const go = () => {
    followUps.delete(libId);
    return scanLibrary(libId, next.opts);
  };
  next.promise = running.then(go, go);
  followUps.set(libId, next);
  return next.promise;
}

/** What a partial scan covers: top-level folders walked fully, roots of which only the files directly inside. */
interface ScanScope { deep: string[]; shallow: string[] }

/**
 * The folders a partial scan walks, or null for a full scan. A change below a root in `absent` (not answering, or left
 * out by a disk filter) is skipped: nothing there can be read now, and a full scan of the other roots would not find
 * it either. What is below it is kept, and the next scan that reaches the root sees the change.
 */
async function scanScope(roots: string[], absent: string[], changed: string[]): Promise<ScanScope | null> {
  const deep = new Set<string>();
  const shallow = new Set<string>();
  const win = process.platform === 'win32';
  const norm = (s: string) => (win ? s.toLowerCase() : s);
  const rootPrefix = (r: string) => (r.endsWith(path.sep) ? r : r + path.sep);
  // Roots whose share gave no answer to one of these checks: the rest of their changed folders are not asked about
  // (each would wait the whole time limit, one after another, and hold a thread for good). The walk finds out.
  const stalled = new Set<string>();
  for (const raw of changed) {
    const p = path.resolve(raw);
    const pn = norm(p);
    const root = roots.find((r) => pn === norm(r) || pn.startsWith(norm(rootPrefix(r))));
    if (!root) return null;
    if (absent.includes(root)) continue;
    if (pn === norm(root)) {
      shallow.add(root);
      continue;
    }
    const top = path.join(root, path.relative(root, p).split(path.sep)[0]);
    // Gone (null): whatever was below it is removed. Any other error (a share hiccup, no answer in time): the walk
    // finds out, and keeps what it cannot read.
    const st = stalled.has(root) ? undefined : await timed(fs.promises.lstat(top)).catch((e: NodeJS.ErrnoException) => {
      if (e instanceof NotResponding) stalled.add(root);
      return e.code === 'ENOENT' ? null : undefined;
    });
    if (st === undefined) {
      deep.add(top);
      continue;
    }
    // A symlinked folder may point anywhere in the library (even back at the root): a full walk sorts out duplicates.
    if (st?.isSymbolicLink()) return null;
    // A folder, or something that vanished (file or folder, no way to tell: whatever was below it goes). A file
    // directly in the root is not a folder to walk (reading it as one failed and kept its old items): root files only.
    if (!st || st.isDirectory()) deep.add(top);
    if (!st?.isDirectory()) shallow.add(root);
  }
  if (deep.size + shallow.size > MAX_SCAN_PATHS) return null;
  return { deep: [...deep], shallow: [...shallow] };
}

const IGNORE_MARKERS = ['.mediamaxignore', '.plexignore', '.ignore'];

async function doScan(libId: string, opts: ScanOptions): Promise<ScanResult> {
  const lib = db.get('SELECT * FROM libraries WHERE id = ?', libId);
  if (!lib) return scanResult();
  const type = lib.type as LibraryType;
  if (type.startsWith('iptv-')) {
    bus.emit('iptv.refreshLibrary', lib.source_id);
    return scanResult();
  }
  if (type === 'podcasts') {
    // Folder-less: "scanning" means refreshing the subscribed feeds. Never run removal logic here.
    bus.emit('podcasts.refresh');
    return scanResult();
  }
  const started = Date.now();
  const startedIso = new Date(started).toISOString();
  // Folders (and files) that could not be read, library folders that did not answer included: nothing below them
  // counts as deleted, and the caller hears about them (the scheduled scan reports them, a poll looks again).
  const failed: string[] = [];
  // Of those, the ones missed whether or not the library has media there (see ScanResult.missed).
  const mustRead = parseJson<string[]>(lib.paths, []).map((p) => path.resolve(p));
  const allFiles: FileEntry[] = [];
  let error: string | null = null;
  try {
    const libPaths = parseJson<string[]>(lib.paths, []);
    // Folders a disk filter leaves out (their disk is asleep) are not touched at all, and what is below them is kept.
    const eligible = opts.rootFilter ? libPaths.filter(opts.rootFilter) : libPaths;
    const leftOut = libPaths.filter((p) => !eligible.includes(p)).map((p) => path.resolve(p));
    // Checked in parallel and without blocking: a library spread over several NAS shares, one of them asleep or offline,
    // used to freeze the whole server (every request, the tray's health check) while each path timed out in turn.
    const present = await Promise.all(eligible.map(rootExists));
    const paths = eligible.filter((p, k) => {
      if (!present[k]) {
        log.warn(`Library path missing: ${p}`);
        // A share slow to wake may answer the check after the walk: what is on it is unknown, not gone.
        failed.push(path.resolve(p));
      }
      return present[k];
    });
    const scope = opts.paths ? await scanScope(libPaths.map((p) => path.resolve(p)), [...failed, ...leftOut], opts.paths) : null;
    if (scope) mustRead.push(...scope.deep);
    log.info(`Scanning library "${lib.name}" (${type})${scope ? `: ${[...scope.deep, ...scope.shallow.map((r) => `${r} (files only)`)].join(', ')}` : ''}`);
    events.toAdmins({ type: 'library.scan', libraryId: libId, status: 'started', progress: 0 });
    const accept = ACCEPT[type] ?? ((e: string) => VIDEO_EXT.has(e));
    const skipped: SkippedName[] = [];
    for (const root of paths) {
      if (!scope) {
        allFiles.push(...(await walk(root, accept, skipped, { failed })));
        continue;
      }
      const r = path.resolve(root);
      const deep = scope.deep.filter((d) => path.dirname(d) === r);
      if (!deep.length && !scope.shallow.includes(r)) continue;
      let rootEntries: string[];
      let realRoot: string;
      try {
        rootEntries = await timed(fs.promises.readdir(r));
        realRoot = await timed(fs.promises.realpath(r));
      } catch (e) {
        failed.push(r);
        log.warn(`Cannot read ${r}: ${(e as Error).message}`);
        continue;
      }
      // A full scan imports nothing below an ignore marker in the root.
      if (rootEntries.some((n) => IGNORE_MARKERS.includes(n))) continue;
      // The root counts as walked, as in a full scan (a link inside pointing back at it is not followed).
      const visited = new Set([realRoot]);
      const rootFiles: WalkOpts = { shallow: true, failed };
      if (scope.shallow.includes(r)) allFiles.push(...(await walk(root, accept, skipped, rootFiles)));
      // Once the share stopped answering, its other changed folders are kept rather than waited for one by one.
      let stalled = !!rootFiles.stalled;
      for (const d of deep) {
        if (stalled) {
          failed.push(d);
          continue;
        }
        // Only a folder that is not there any more is gone: after any other error (EIO, EACCES, a share hiccup) what is
        // below it is unknown, so it is kept.
        const err = await timed(fs.promises.access(d)).then(() => null, (e: NodeJS.ErrnoException) => e);
        if (err?.code === 'ENOENT') continue;
        if (err) {
          failed.push(d);
          log.warn(`Cannot read ${d}: ${err.message}`);
          stalled = err instanceof NotResponding;
          continue;
        }
        const o: WalkOpts = { start: d, visited, failed };
        allFiles.push(...(await walk(root, accept, skipped, o)));
        stalled = !!o.stalled;
      }
    }
    // Media a partial scan may remove: only below the folders it walked.
    const inScope = (p: string) => !scope || scope.deep.some((d) => p.startsWith(d + path.sep)) || scope.shallow.includes(path.dirname(p));
    logSkippedNames(lib.name, skipped);
    // Kept with the library (like last_scan_at) so the admin page can show it after a restart. A partial scan only
    // replaces the entries below the folders it walked.
    let skippedAll = skipped;
    let skippedCount = skipped.length;
    if (scope) {
      const prev = parseJson<{ count: number; paths: SkippedName[] } | null>(lib.skipped_names, null);
      const kept = (prev?.paths ?? []).filter((x) => !inScope(x.path.replace(/[\\/]$/, '')));
      skippedAll = [...kept, ...skipped];
      skippedCount = Math.max(skippedAll.length, (prev?.count ?? 0) - ((prev?.paths.length ?? 0) - kept.length) + skipped.length);
    }
    db.run('UPDATE libraries SET skipped_names = ? WHERE id = ?', skippedCount ? JSON.stringify({ count: skippedCount, paths: skippedAll.slice(0, MAX_SKIPPED_LISTED) }) : null, libId);
    const files = allFiles.filter((f) => type === 'photos' || type === 'music' || type === 'audiobooks' || !isExtra(f.rel));
    const extraFiles = type === 'movies' || type === 'shows' ? allFiles.filter((f) => isExtra(f.rel)) : [];
    // Below a folder that could not be read, or one a disk filter left out, nothing is known: nothing there counts as
    // deleted. Compared resolved (a folder saved with a trailing separator is the same folder), on Windows in any case.
    const norm = (p: string) => {
      const r = path.resolve(p);
      return (process.platform === 'win32' ? r.toLowerCase() : r) + (r.endsWith(path.sep) ? '' : path.sep);
    };
    /** Whether a path is below what `failed` (as it is now) or a disk filter left unread. */
    const unreadBelow = () => {
      const keep = [...failed, ...leftOut].map(norm);
      return (p: string | null) => {
        if (!p || !keep.length) return false;
        const r = norm(p);
        return keep.some((f) => r.startsWith(f));
      };
    };
    const unreadByWalk = unreadBelow(); // the walks are done: nothing is added to `failed` until the check after the pass
    let lastEmit = 0;
    const ctx: ScanCtx = {
      lib, seenMedia: new Set(), seenItems: new Set(), newItems: [], force: !!opts.force, rekeyed: new Map(),
      kept: (p) => unreadByWalk(p) || !inScope(p),
      progress: (done, total) => {
        if (Date.now() - lastEmit > 750 || done === total) {
          lastEmit = Date.now();
          events.toAdmins({ type: 'library.scan', libraryId: libId, status: 'progress', progress: total ? Math.round((done / total) * 80) : 80, message: `${done}/${total} files` });
        }
      },
    };
    // Extras (trailers, featurettes…) are attached after the main pass so their owners exist.
    if (type === 'movies') {
      await scanMovies(ctx, files);
      carryOverRekeyed(ctx);
      if (extraFiles.length) await scanExtras(ctx, extraFiles);
    } else if (type === 'shows') {
      await scanShows(ctx, files);
      carryOverRekeyed(ctx);
      if (extraFiles.length) await scanExtras(ctx, extraFiles);
    }
    else if (type === 'music') {
      await scanMusic(ctx, files);
      carryOverRekeyed(ctx);
      for (const from of ctx.rekeyed.keys()) db.run('DELETE FROM items WHERE id = ? AND NOT EXISTS (SELECT 1 FROM media WHERE item_id = ?)', from, from);
    }
    else if (type === 'audiobooks') await scanAudiobooks(ctx, files);
    else if (type === 'photos') await scanFlat(ctx, files, 'photo');
    else if (type === 'musicvideos') await scanMusicVideos(ctx, files);
    else await scanFlat(ctx, files, 'video');
    scanFiles.getStore()?.listings.clear(); // done with artwork lookups: free the folder listings

    // Remove vanished media / items, but only when every library folder answered the walk and still lists something
    // now. An unmounted NAS share usually leaves its empty mount-point folder behind (also when it goes away mid-walk),
    // and a folder skipped as not answering (a share slow to wake) may answer by now: taking either for "everything
    // was deleted" would drop every item along with everyone's watch history. A root that doesn't answer in time
    // counts as unreachable too.
    const listed = await Promise.all(paths.map(rootLists));
    const allRootsOk = paths.length > 0 && paths.length === eligible.length && listed.every(Boolean);
    paths.forEach((root, k) => {
      // Empty now while the library has media there: unmounted (or emptied), so this scan saw nothing of it.
      const [lo, hi] = under(path.resolve(root));
      if (!listed[k] && db.get('SELECT 1 FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? AND m.path >= ? AND m.path < ?', libId, lo, hi)) failed.push(root);
    });
    if (!allRootsOk && paths.length) log.warn(`Library "${lib.name}": a folder is missing or empty (unmounted?), so nothing was removed`);
    if (allRootsOk) {
      const unreadable = unreadBelow();
      if (failed.length) log.warn(`Library "${lib.name}": ${failed.length} folder(s)/file(s) could not be read; their items are kept until a scan can read them`);
      db.tx(() => {
        const media = db.all<{ id: string; item_id: string; path: string | null }>('SELECT m.id, m.item_id, m.path FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ?', libId);
        const gone = media.filter((m) => !(ctx.seenMedia.has(m.id) || unreadable(m.path) || (scope && !(m.path && inScope(m.path)))));
        if (gone.length) invalidateFeatures(gone.map((m) => m.item_id));
        carryOverMovedFiles(libId, gone.map((m) => m.id), ctx);
        for (const m of gone) db.run('DELETE FROM media WHERE id = ?', m.id);
        const leafTypes = "('movie','episode','track','photo','video','bookpart')";
        db.run(`DELETE FROM items WHERE library_id = ? AND type IN ${leafTypes} AND NOT EXISTS (SELECT 1 FROM media m WHERE m.item_id = items.id)`, libId);
        db.run(`DELETE FROM items WHERE library_id = ? AND type IN ('season','album','audiobook') AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)`, libId);
        db.run(`DELETE FROM items WHERE library_id = ? AND type IN ('show','artist') AND NOT EXISTS (SELECT 1 FROM items c WHERE c.parent_id = items.id)`, libId);
      });
    }
    // Items found by this scan take their date added from their files (per the library's rule).
    await applyDateAdded(libId, startedIso, new Map(allFiles.map((f) => [f.path, f])));
    events.toAdmins({ type: 'library.scan', libraryId: libId, status: 'progress', progress: 85, message: 'Fetching metadata' });
    if (lib.fetch_metadata) {
      await enrichLibrary(libId, { refresh: !!opts.refreshMetadata, onProgress: (d, t) => events.toAdmins({ type: 'library.scan', libraryId: libId, status: 'progress', progress: 85 + Math.round((d / Math.max(t, 1)) * 15), message: `Metadata ${d}/${t}` }) });
    }
    // Not when no library folder answered: the library was not scanned (and its first real scan is still its first,
    // which announces nothing as new).
    if (paths.length) db.run('UPDATE libraries SET last_scan_at = ? WHERE id = ?', nowIso(), libId);
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    log.info(`Scan of "${lib.name}" finished in ${secs}s: ${files.length} files, ${ctx.newItems.length} new items`);
    // Metadata-provider plugins fill gaps for new music/audiobooks/videos (movies/shows were handled by enrichLibrary).
    if (type !== 'movies' && type !== 'shows') for (const id of ctx.newItems.slice(0, 500)) await applyPluginMetadata(id);
    // AcoustID for untagged tracks (only when the admin enabled automatic identification).
    if (type === 'music') void autoIdentifyAfterScan().catch((e) => log.debug(`AcoustID: ${(e as Error).message}`));
    if (ctx.newItems.length) {
      logActivity('library.scan', `${ctx.newItems.length} new item(s) added to ${lib.name}`);
      // initial: the library's first scan (everything is "new"; new-content notifications skip it).
      bus.emit('library.new', { libraryId: libId, itemIds: ctx.newItems, initial: !lib.last_scan_at });
    }
  } catch (e) {
    error = (e as Error).message;
    log.error(`Scan of "${lib.name}" failed`, e);
    logActivity('library.scan', `Scan of ${lib.name} failed: ${error}`, { severity: 'error' });
  } finally {
    events.toAdmins({ type: 'library.scan', libraryId: libId, status: 'finished', progress: 100 });
    events.broadcast({ type: 'library.updated', libraryId: libId });
  }
  const unreadable = [...new Set(failed.map((f) => path.resolve(f)))];
  const hasMedia = (where: string, ...args: string[]) =>
    !!db.get(`SELECT 1 FROM media m JOIN items i ON i.id = m.item_id WHERE i.library_id = ? AND ${where} LIMIT 1`, libId, ...args);
  const missed = unreadable.filter((p) => mustRead.includes(p) || hasMedia('m.path = ?', p) || hasMedia('m.path >= ? AND m.path < ?', ...under(p)));
  return scanResult(unreadable, missed, error, allFiles.filter((f) => f.mtime >= started - RECENT_MS).map((f) => f.path));
}

/**
 * A movie or episode whose files this scan keyed differently (a fix in how folder names are read, "Vol. 2 (2017)", a
 * show now keyed by its folder in another library folder) is a new item: when the old one has no file left, its
 * viewers' state moves to the new one, as for a renamed file. An episode's old season and show follow when no file of
 * this scan is in them. Run right after the movie or show pass, whether or not the old item is removed in this scan
 * (its files have already left it).
 */
function carryOverRekeyed(ctx: ScanCtx) {
  const moves: [string, string][] = [];
  for (const [from, to] of ctx.rekeyed) {
    if (ctx.seenItems.has(from) || db.get('SELECT 1 FROM media WHERE item_id = ?', from)) continue;
    moves.push([from, to]);
    log.info(`Re-keyed: ${from} → ${to} (watched state, favourites and lists kept)`);
  }
  carryOver(moves);
}

/**
 * Rows that belong to an item and follow it to its new id (table, column): viewers' state (watched and resume state,
 * favourites, My List, playlists and collections, bookmarks, lyrics offsets, DJ likes and history), play history, an
 * admin's lyrics edit, damaged and problem reports, a show's download rules, and what was worked out from the file
 * (sound analysis, genres, recognition), so it isn't lost or done again. A test in `scanner-renames.test.ts` fails when a
 * table that refers to items is neither here nor named there as rebuilt.
 */
export const ITEM_ROWS: [string, string][] = [
  ['user_data', 'item_id'], ['watchlist', 'item_id'], ['watchlist_removed', 'item_id'], ['collection_items', 'item_id'],
  ['bookmarks', 'item_id'], ['lyrics_offsets', 'item_id'], ['lyrics_edits', 'item_id'], ['dj_feedback', 'item_id'],
  ['dj_served', 'item_id'], ['play_history', 'item_id'], ['damaged_reports', 'item_id'], ['issues', 'item_id'],
  ['download_rules', 'show_id'], ['track_analysis', 'item_id'], ['track_sound', 'item_id'], ['track_genres', 'item_id'],
  ['recognition_checks', 'item_id'], ['acoustid_results', 'item_id'], ['jellyfin_lyrics', 'item_id'],
];

/**
 * Move each old item's rows (ITEM_ROWS) to its new id, one statement per table for all of them (several tables have
 * no index on the item, and a reorganised music library moves thousands of tracks at once). A row the new item
 * already has stays with the old one and goes with it.
 */
function carryOver(pairs: Iterable<[string | null, string | null]>) {
  const moves = [...pairs].filter((p): p is [string, string] => !!p[0] && !!p[1] && p[0] !== p[1]);
  if (!moves.length) return;
  db.exec('CREATE TEMP TABLE IF NOT EXISTS mm_rekey (from_id TEXT PRIMARY KEY, to_id TEXT NOT NULL)');
  db.tx(() => {
    for (const [from, to] of moves) db.run('INSERT OR IGNORE INTO temp.mm_rekey (from_id, to_id) VALUES (?, ?)', from, to);
    for (const [t, c] of ITEM_ROWS) {
      try {
        db.run(`UPDATE OR IGNORE ${t} SET ${c} = (SELECT to_id FROM temp.mm_rekey r WHERE r.from_id = ${t}.${c}) WHERE ${c} IN (SELECT from_id FROM temp.mm_rekey)`);
      } catch {
        /* a table created by another module that hasn't been loaded yet: nothing in it */
      }
    }
    db.run('DELETE FROM temp.mm_rekey');
  });
}

/**
 * Renamed or moved titles ("Alpha (2001)" → "Alpha (2001) [tmdbid-1234]", a loose file moved into its own folder, a
 * show folder given its year, music tidied into other folders, a book folder renamed): item ids come from paths, so the
 * title is a new item. A file that vanished and a file found by this scan with the same size and the same modification
 * time or file name are the same file: its viewers' state moves to the new item (and, for an episode, its season's and
 * show's; for a book part, its book's), instead of being deleted with the old.
 */
function carryOverMovedFiles(libId: string, goneMediaIds: string[], ctx: ScanCtx) {
  if (!goneMediaIds.length) return;
  type M = { id: string; item_id: string; path: string | null; size: number | null; mtime: number | null; type: string; parent_id: string | null; grandparent_id: string | null };
  const rows = db.all<M>(`SELECT m.id, m.item_id, m.path, m.size, m.mtime, i.type, i.parent_id, i.grandparent_id FROM media m JOIN items i ON i.id = m.item_id
    WHERE i.library_id = ? AND i.type IN ('movie','episode','video','track','bookpart')`, libId);
  const goneIds = new Set(goneMediaIds);
  const byStamp = new Map<string, M>();
  const byName = new Map<string, M>();
  for (const r of rows) {
    if (goneIds.has(r.id) || !ctx.seenMedia.has(r.id) || !r.size) continue;
    byStamp.set(`${r.size}|${r.mtime}`, r);
    if (r.path) byName.set(`${r.size}|${path.basename(r.path).toLowerCase()}`, r);
  }
  const moves: [string | null, string | null][] = [];
  for (const g of rows) {
    if (!goneIds.has(g.id) || !g.size || ctx.seenItems.has(g.item_id)) continue;
    const n = byStamp.get(`${g.size}|${g.mtime}`) ?? (g.path ? byName.get(`${g.size}|${path.basename(g.path).toLowerCase()}`) : undefined);
    if (!n || n.item_id === g.item_id || n.type !== g.type) continue;
    moves.push([g.item_id, n.item_id]);
    if (g.type === 'episode') moves.push([g.parent_id, n.parent_id], [g.grandparent_id, n.grandparent_id]);
    // A track's album and artist come from its tags, not its path: they are the same items.
    if (g.type === 'bookpart') moves.push([g.parent_id, n.parent_id]);
    log.info(`Moved or renamed: ${g.path} → ${n.path} (watched state, favourites and lists kept)`);
  }
  carryOver(moves);
}

export function toLibrary(r: Row): Library {
  const count = db.get<{ n: number }>(
    `SELECT COUNT(*) n FROM items WHERE library_id = ? AND type IN ('movie','show','artist','photo','video','audiobook','podcast') AND NOT (type = 'video' AND parent_id IS NOT NULL)`, r.id)!.n;
  return {
    id: r.id, name: r.name, type: r.type, paths: parseJson(r.paths, []), sourceId: r.source_id ?? null, itemCount: count,
    lastScanAt: r.last_scan_at ?? null, scanning: isScanning(r.id), skippedNames: parseJson<Library['skippedNames']>(r.skipped_names, null), fetchMetadata: !!r.fetch_metadata, sortOrder: r.sort_order, createdAt: r.created_at,
    dateAdded: libraryDateAdded(r.date_added),
  };
}
