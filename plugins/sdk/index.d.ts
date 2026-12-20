/**
 * Vibe plugin SDK — type definitions for plugin authors.
 *
 * A plugin is a folder (packaged as .tar.gz) with a `plugin.json` manifest and an ES module entry that
 * exports `activate(ctx)` (and optionally `deactivate()`). Plugins run inside the server process with
 * full trust — the same model as Jellyfin and Emby — so admins should only install plugins they trust.
 *
 *   export async function activate(ctx) {
 *     ctx.events.on('playback.start', (s) => ctx.log.info(`${s.ctx.user.displayName} started ${s.title}`));
 *     ctx.http.route('GET', '/hello', () => ({ hello: 'world' }), { auth: 'user' }); // → GET /api/v1/plugins/<id>/hello
 *   }
 */
import type { Item, PluginManifest, User } from '../../shared/src/types';

export type { PluginManifest };

export interface PluginRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  /** Signed-in user, or null for `auth: 'public'` routes called anonymously. */
  user: User | null;
  headers: Record<string, string | string[] | undefined>;
}

export interface PluginTask {
  id: string;
  name: string;
  description?: string;
  /** Run automatically every N minutes (omit for manual-only). */
  intervalMinutes?: number | null;
  run(progress: (percent: number) => void): Promise<void>;
}

export interface PluginMetadata {
  overview?: string;
  tagline?: string;
  genres?: string[];
  communityRating?: number;
  contentRating?: string;
  posterUrl?: string;
  backdropUrl?: string;
  logoUrl?: string;
  externalIds?: Record<string, string>;
}

export interface MetadataProvider {
  name: string;
  types: ('movie' | 'show' | 'episode' | 'album' | 'artist' | 'audiobook')[];
  /** Return fields to fill. Only empty, unlocked fields are written. */
  fetch(item: Pick<Item, 'id' | 'type' | 'title' | 'year' | 'externalIds'> & { parentTitle: string | null; index: number | null; parentIndex: number | null }): Promise<PluginMetadata | null>;
}

/** What Vibe knows about the title a subtitle search is for. */
export interface SubtitleQuery {
  item: { id: string; type: string; title: string; year: number | null };
  media: { id: string; path: string | null; size: number | null } | null;
  /** ISO 639-1 codes, lower case (e.g. ["ro", "en"]). Never empty. */
  languages: string[];
  /** The item's own ids (imdb with its "tt"); for an episode these are often missing. */
  imdbId: string | null;
  tmdbId: string | null;
  /** For episodes: the show's ids and title. */
  showImdbId: string | null;
  showTmdbId: string | null;
  showTitle: string | null;
  season: number | null;
  episode: number | null;
  /** Movie title, or the show title for an episode. */
  title: string;
  year: number | null;
  /** Media file name, e.g. "Show.S01E02.1080p.WEB-DL.DDP5.1.H.264-NTb.mkv" — Vibe scores releases against it. */
  releaseName: string | null;
  /** OpenSubtitles-style movie hash of the media file, when available. */
  movieHash: string | null;
}

export interface SubtitleSearchResult {
  /** Your id for this subtitle; passed back to download(). */
  id: string;
  /** ISO 639-1 where possible ("ro"). */
  language: string;
  /** Release text the subtitle was made for (used for scoring: group, source, resolution, SxxEyy). */
  release: string | null;
  fileName?: string | null;
  downloads?: number;
  hearingImpaired?: boolean;
  forced?: boolean;
  aiTranslated?: boolean;
  rating?: number | null;
  /** You matched the file hash: scored 100. */
  hashMatch?: boolean;
  /** Known archive type of the download ('rar' results are flagged when the server has no unrar/7z). */
  archive?: 'zip' | 'rar' | '7z' | null;
  /** Anything else you need at download time. */
  extra?: Record<string, unknown>;
}

/**
 * A subtitle source. Vibe fans searches out to every enabled provider (admin-ordered in Server settings →
 * Subtitles), scores and merges the results, and runs every download through the same pipeline: archives are
 * unpacked (ZIP built in; RAR/7z with unrar/7z), the right episode is picked from season packs, the text is
 * converted to UTF-8 with diacritics and adverts fixed, optionally synced with alass, then saved.
 */
export interface SubtitleProvider {
  /** Unique within your plugin; stored as "<plugin id>:<id>". */
  id: string;
  name: string;
  /** Return false while credentials are missing (the provider is then skipped). */
  configured?(): boolean;
  search(query: SubtitleQuery): Promise<SubtitleSearchResult[]>;
  /** The subtitle file or an archive (zip/rar/7z) of them; fileName's extension helps format detection. */
  download(result: SubtitleSearchResult): Promise<{ data: Buffer | Uint8Array; fileName: string }>;
}

/* ------------------------------ bring your own sources ------------------------------ */

/** A movie, or one episode of a show (ids are the movie's / the show's). */
export interface SourceQuery {
  type: 'movie' | 'episode';
  imdbId: string | null;
  tmdbId: string | null;
  title: string;
  year: number | null;
  season?: number;
  episode?: number;
}

/**
 * A stream you offer. Give a direct http(s) `url`, or `resolve` for something a resolver plugin turns into one
 * (`kind`: a name you choose, e.g. "library-file-id"). Vibe never hands your URL or headers to clients: they get an opaque token
 * and play through the server, which adds your headers and (unless your provider sets allowPrivateUrls) refuses
 * private / LAN addresses, re-checking every redirect.
 */
export interface SourceStream {
  name: string;
  description?: string | null;
  url?: string;
  resolve?: { kind: string; value: string; fileIdx?: number };
  headers?: Record<string, string>;
  quality?: '2160p' | '1440p' | '1080p' | '720p' | '480p' | 'sd' | null;
  hdr?: string[];
  audio?: string[];
  sizeBytes?: number | null;
  /** Ready to play now, without a resolver step. Direct URLs count as ready. */
  cached?: boolean;
  bingeGroup?: string | null;
  /** https subtitle files that belong to this stream. */
  subtitles?: { url: string; language?: string | null }[];
}

export interface StreamProvider {
  /** Unique within your plugin. */
  id: string;
  name: string;
  /** Called with a 10 s budget; throw or return [] when you have nothing. */
  streams(query: SourceQuery): Promise<SourceStream[]>;
  /** Your URLs may be on the home network (e.g. the admin's other media server). Default false. */
  allowPrivateUrls?: boolean;
}

export interface CatalogProvider {
  id: string;
  name: string;
  /** Rows of titles (Discover / Home). Titles that are in the library link to it. */
  rows(): Promise<{ id: string; title: string; type: 'movie' | 'show'; items: { id: string; type: 'movie' | 'show'; title: string; year?: number | null; posterUrl?: string | null; imdbId?: string | null; tmdbId?: string | null }[] }[]>;
}

export interface Resolver {
  id: string;
  name: string;
  /** The `resolve.kind` values you handle. */
  kinds: string[];
  /** Called with a 60 s budget when a viewer plays a stream that needs you. */
  resolve(input: { kind: string; value: string; fileIdx?: number }): Promise<{ url: string; headers?: Record<string, string> } | null>;
  allowPrivateUrls?: boolean;
}

/** What a search provider finds. Songs join the music player's queue; films, episodes and channels open the video player. */
export type SearchKind = 'track' | 'movie' | 'episode' | 'channel';

export interface SearchResult {
  /** Stable within your plugin: Vibe calls play(id) / item(id) with it, also days later for a remembered queue. */
  id: string;
  kind: SearchKind;
  title: string;
  /** Song: the artist; episode: the show; channel: what is on. */
  subtitle?: string | null;
  artist?: string | null;
  album?: string | null;
  year?: number | null;
  durationMs?: number | null;
  /** https only. */
  posterUrl?: string | null;
  overview?: string | null;
  /** A live stream (channels are always live): no seeking. */
  live?: boolean;
  season?: number | null;
  episode?: number | null;
  /** A direct http(s) URL to play. Leave it out and implement play(id) when getting it is slow (it is then fetched only when played). */
  url?: string;
  headers?: Record<string, string>;
  /** The URL is an HLS playlist (else guessed from a .m3u8 path). Vibe proxies playlists, segments and keys. */
  hls?: boolean;
}

/**
 * Results in the viewer's normal Search, played exactly like library items: a song plays in the music player
 * (queue, Now Playing, lock screen, resume), a film or channel in the video player. Everything goes through the server.
 */
export interface SearchProvider {
  /** Unique within your plugin. */
  id: string;
  name: string;
  kinds: SearchKind[];
  /**
   * Called with a 10 s budget; `kinds` holds only kinds you declared. Return at most `limit` results. `scope` is
   * 'discover' when the viewer searched inside Discover (they asked for your results, so answer even if you keep out
   * of ordinary searches), else 'search' (the main Search page, mixed with the library).
   */
  search(query: { text: string; kinds: SearchKind[]; limit: number; signal?: AbortSignal; scope?: 'search' | 'discover' }): Promise<SearchResult[]>;
  /** The URL to play (60 s budget). Required unless every result carries `url`. */
  play?(id: string, signal?: AbortSignal): Promise<{ url: string; headers?: Record<string, string>; hls?: boolean } | null>;
  /** One result again by id, for a queue remembered across a server restart. Optional but recommended. */
  item?(id: string): Promise<SearchResult | null>;
  /**
   * Rows to show before anything is searched, e.g. "Trending" or "New releases" (10 s budget). A provider that finds
   * songs ('track') gets a Music tab in Discover, one that finds films or episodes fills the Movies and TV tabs; these
   * rows fill the tab's start page. Up to 8 rows, `limit` results each, of the kinds asked for. Optional.
   */
  browse?(query: { kinds: SearchKind[]; limit: number; signal?: AbortSignal }): Promise<{ id: string; title: string; results: SearchResult[] }[]>;
  allowPrivateUrls?: boolean;
}

/** Server events plugins can listen to. Payloads are the server's own event objects (e.g. playback events carry `ctx.user`); see plugins/examples. */
export type PluginEvent =
  | 'playback.start' | 'playback.pause' | 'playback.resume' | 'playback.stop' | 'playback.scrobble'
  | 'library.new' | 'items.played' | 'user.login'
  | 'recording.completed' | 'recording.failed' | 'request.created' | 'request.updated' | 'request.available'
  | 'epg.refreshed';

export interface PluginContext {
  id: string;
  version: string;
  serverVersion: string;
  /** Private writable folder for this plugin. */
  dataDir: string;
  log: { debug(m: string): void; info(m: string): void; warn(m: string): void; error(m: string, e?: unknown): void };
  /** Values of the settings declared in plugin.json (edited by admins in the dashboard). */
  settings: { get<T = unknown>(key: string): T; all(): Record<string, unknown>; onChange(cb: (all: Record<string, unknown>) => void): void };
  /** Small persistent key/value store. */
  storage: { get<T = unknown>(key: string, fallback?: T): T; set(key: string, value: unknown): void; delete(key: string): void };
  events: { on(event: PluginEvent | string, handler: (payload: any) => void | Promise<void>): void };
  /** Routes are mounted at /api/v1/plugins/<id>/<path>; `:param` segments are supported. Default auth: 'user'. */
  http: { route(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, handler: (req: PluginRequest) => unknown | Promise<unknown>, opts?: { auth?: 'public' | 'user' | 'admin' }): void };
  /** Tasks appear in Admin → Scheduled tasks. */
  tasks: { register(task: PluginTask): void };
  metadata: { registerProvider(provider: MetadataProvider): void };
  /** Subtitle sources appear in Admin → Server settings → Subtitles next to OpenSubtitles and Subs.ro. */
  subtitles: { registerProvider(provider: SubtitleProvider): void };
  /**
   * Bring your own sources. Viewers only see them when an admin allows it (Users → External sources; never Kids
   * profiles). Everything is played through the server.
   */
  sources: {
    registerStreamProvider(provider: StreamProvider): void;
    registerCatalogProvider(provider: CatalogProvider): void;
    registerResolver(resolver: Resolver): void;
    /** Results in Search (songs, films, episodes, live channels), played like library items. */
    registerSearchProvider(provider: SearchProvider): void;
  };
  /** Fetch for URLs that come from remote content (add-on answers, feeds): private / LAN addresses are refused. */
  net: { safeFetch(url: string, init?: RequestInit): Promise<Response> };
  /** Read-only library access (as the server's first administrator). */
  library: { getItem(id: string): Item | null; search(query: string, limit?: number): Item[] };
}

export type ActivateFn = (ctx: PluginContext) => void | Promise<void>;
