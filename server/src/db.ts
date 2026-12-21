import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { config } from './config.js';
import { logger } from './util/log.js';
import { ratingLevel } from './util/misc.js';
import { ownerOnly } from './util/ownerOnly.js';
import fs from 'node:fs';

const log = logger('db');

export type Row = Record<string, any>;
export type Param = SQLInputValue | boolean | undefined;

/**
 * Perf mode (MEDIAMAX_PERF=1, used by scripts/perf): counts statements (exposed per request as X-MM-Queries)
 * and logs statements slower than MEDIAMAX_PERF_SLOW_MS (default 20 ms). Off by default: zero overhead.
 */
export const dbPerf = { enabled: process.env.MEDIAMAX_PERF === '1', queries: 0, slowMs: Number(process.env.MEDIAMAX_PERF_SLOW_MS ?? 20) };

/**
 * Set by the watchdog (util/watchdog.ts): called around every statement, so a query that holds the main thread for
 * minutes is named in the log while it is still running, and slow ones are logged when they finish.
 */
export const dbTrace: { start?: (sql: string) => void; end?: (sql: string, ms: number) => void } = {};

/**
 * Prepared statements kept at most; past it the least recently used is dropped. SQL built with a `?` per id makes a
 * new statement for every list length (about 0.1 MB each), so without a cap the cache grew for as long as the server ran.
 */
const STMT_CACHE_MAX = 2000;

class Database {
  readonly raw: DatabaseSync;
  /** Least recently used first (a Map keeps insertion order; a hit moves its statement to the end). */
  private stmtCache = new Map<string, ReturnType<DatabaseSync['prepare']>>();

  constructor(file: string) {
    // Password hashes, two-factor secrets and service keys: readable by the server's account only. SQLite gives the
    // -wal and -shm files the database file's permissions, so it is set before opening (and on older files after).
    if (file !== ':memory:') {
      if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, 'a', 0o600));
      for (const f of [file, `${file}-wal`, `${file}-shm`]) ownerOnly(f, 0o600);
    }
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    // SQLite's default page cache is 2 MB; a 20k-title library's tables and indexes are a few hundred MB, so browsing
    // re-read pages from the OS on every query. 64 MB of cache plus memory-mapped reads keep the hot pages in process,
    // and sorts / temp b-trees stay in memory.
    this.raw.exec('PRAGMA cache_size = -65536; PRAGMA mmap_size = 268435456; PRAGMA temp_store = MEMORY;');
  }

  /** How many prepared statements are cached (tests: SQL text that changes with its arguments keeps adding them). */
  get preparedCount(): number {
    return this.stmtCache.size;
  }

  private stmt(sql: string) {
    let s = this.stmtCache.get(sql);
    if (s) {
      this.stmtCache.delete(sql);
      this.stmtCache.set(sql, s);
      return s;
    }
    s = this.raw.prepare(sql);
    if (this.stmtCache.size >= STMT_CACHE_MAX) this.stmtCache.delete(this.stmtCache.keys().next().value!);
    this.stmtCache.set(sql, s);
    return s;
  }

  private norm(params: Param[]): SQLInputValue[] {
    return params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));
  }

  private timed<R>(sql: string, fn: () => R): R {
    dbPerf.queries++;
    const t = performance.now();
    const r = fn();
    const ms = performance.now() - t;
    if (ms >= dbPerf.slowMs) log.warn(`slow query ${ms.toFixed(1)}ms: ${sql.replace(/\s+/g, ' ').slice(0, 400)}`);
    return r;
  }

  private traced<R>(sql: string, fn: () => R): R {
    const t = performance.now();
    dbTrace.start?.(sql);
    try {
      return fn();
    } finally {
      dbTrace.end?.(sql, performance.now() - t);
    }
  }

  all<T = Row>(sql: string, ...params: Param[]): T[] {
    if (dbPerf.enabled) return this.timed(sql, () => this.stmt(sql).all(...this.norm(params)) as T[]);
    if (dbTrace.start) return this.traced(sql, () => this.stmt(sql).all(...this.norm(params)) as T[]);
    return this.stmt(sql).all(...this.norm(params)) as T[];
  }
  /** Stream rows one at a time (no result array): for whole-table scans. */
  iterate<T = Row>(sql: string, ...params: Param[]): IterableIterator<T> {
    return this.stmt(sql).iterate(...this.norm(params)) as IterableIterator<T>;
  }
  get<T = Row>(sql: string, ...params: Param[]): T | undefined {
    if (dbPerf.enabled) return this.timed(sql, () => this.stmt(sql).get(...this.norm(params)) as T | undefined);
    if (dbTrace.start) return this.traced(sql, () => this.stmt(sql).get(...this.norm(params)) as T | undefined);
    return this.stmt(sql).get(...this.norm(params)) as T | undefined;
  }
  run(sql: string, ...params: Param[]) {
    if (dbPerf.enabled) return this.timed(sql, () => this.stmt(sql).run(...this.norm(params)));
    if (dbTrace.start) return this.traced(sql, () => this.stmt(sql).run(...this.norm(params)));
    return this.stmt(sql).run(...this.norm(params));
  }
  exec(sql: string) {
    this.raw.exec(sql);
  }
  /** Run fn inside a transaction (nesting-safe via savepoints). */
  private depth = 0;
  tx<T>(fn: () => T): T {
    const sp = `sp${this.depth++}`;
    this.raw.exec(`SAVEPOINT ${sp}`);
    try {
      const r = fn();
      this.raw.exec(`RELEASE ${sp}`);
      return r;
    } catch (e) {
      this.raw.exec(`ROLLBACK TO ${sp}; RELEASE ${sp}`);
      throw e;
    } finally {
      this.depth--;
    }
  }
  /** Insert or replace a row from an object. */
  upsert(table: string, row: Row, conflict = 'id') {
    const cols = Object.keys(row);
    const updates = cols.filter((c) => !conflict.split(',').includes(c)).map((c) => `${c}=excluded.${c}`);
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
      ON CONFLICT(${conflict}) DO ${updates.length ? 'UPDATE SET ' + updates.join(',') : 'NOTHING'}`;
    return this.run(sql, ...cols.map((c) => row[c]));
  }
  insert(table: string, row: Row) {
    const cols = Object.keys(row);
    return this.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => row[c]));
  }
  update(table: string, id: string, patch: Row) {
    const cols = Object.keys(patch);
    if (!cols.length) return;
    return this.run(`UPDATE ${table} SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`, ...cols.map((c) => patch[c]), id);
  }
}

/* Device names generated for browsers become language-neutral: "Chrome on Windows" → "Chrome · Windows", and a
   browser name stored in another language ("Navegador") → "Browser", translated when shown. Web sign-ins only. */
export const DEVICE_NAME_MIGRATION = ['devices', 'download_rules'].map((t) => [
  ...['Windows', 'macOS', 'Linux', 'Android', 'iOS', 'iPhone', 'iPad', 'ChromeOS', 'Fire TV'].map((os) =>
    `UPDATE ${t} SET device_name = substr(device_name, 1, length(device_name) - ${(' on ' + os).length}) || ' · ${os}' WHERE platform = 'web' AND device_name LIKE '% on ${os}';`),
  ...['Navegador', 'Navigateur'].map((w) =>
    `UPDATE ${t} SET device_name = 'Browser' || substr(device_name, ${w.length + 1}) WHERE platform = 'web' AND (device_name = '${w}' OR device_name LIKE '${w} · %');`),
].join('\n')).join('\n');

/* Likes get a date (Liked Songs sorts by it): existing likes take their last play, else the time of this migration. */
export const LIKES_BACKFILL = `UPDATE user_data SET favorited_at = COALESCE(last_played_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) WHERE favorite = 1 AND favorited_at IS NULL;`;

/**
 * A track's explicit flag from its advisory: its own tags (extra.advisory) win, else the provider's (provider_meta.advisory,
 * Deezer). Same rule as items.ts musicInfo. Malformed JSON counts as no advisory.
 */
export const EXPLICIT_SQL = `(COALESCE(CASE WHEN json_valid(extra) THEN json_extract(extra, '$.advisory') END,
  CASE WHEN json_valid(provider_meta) THEN json_extract(provider_meta, '$.advisory') END) IS 'explicit')`;

/**
 * Songs whose duration was stored as 0 or unknown: the DJ analysis took that 0 as their length (cue out at 0) and the
 * sound measurement found no excerpt, and both failures counted as done. Drop those rows once so they are redone.
 */
export const UNKNOWN_DURATION_RETRY = `
  DELETE FROM track_sound WHERE error IS NOT NULL
    AND item_id IN (SELECT item_id FROM media WHERE duration_ms IS NULL OR duration_ms <= 0);
  DELETE FROM track_analysis WHERE error IS NULL AND duration_ms = 0;
`;

/**
 * Every HDHomeRun is due for a refresh: channels.video_codec (and the tuner count as max_connections) are read from its
 * lineup only at a refresh, up to 12 h after an upgrade, and until then players that say what they decode got MPEG-2
 * channels copied (sound, black picture). The scheduler's next Live TV refresh, shortly after start, reads them; a
 * lineup read never tunes a tuner.
 */
export const HDHR_REFRESH_DUE = `UPDATE live_sources SET last_refresh_at = NULL WHERE type = 'hdhomerun';`;

const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE users (
    id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT NOT NULL,
    password_hash TEXT, pin_hash TEXT, is_admin INTEGER NOT NULL DEFAULT 0, avatar TEXT,
    max_rating TEXT, library_ids TEXT, allow_live_tv INTEGER NOT NULL DEFAULT 1,
    allow_downloads INTEGER NOT NULL DEFAULT 1, allow_transcode INTEGER NOT NULL DEFAULT 1,
    allow_dvr INTEGER NOT NULL DEFAULT 1, disabled INTEGER NOT NULL DEFAULT 0,
    preferences TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, last_seen_at TEXT
  );

  CREATE TABLE devices (
    id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL, device_name TEXT NOT NULL, platform TEXT NOT NULL, app_version TEXT,
    remote_addr TEXT, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL
  );
  CREATE INDEX devices_user ON devices(user_id);

  CREATE TABLE libraries (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, paths TEXT NOT NULL DEFAULT '[]',
    source_id TEXT, fetch_metadata INTEGER NOT NULL DEFAULT 1, sort_order INTEGER NOT NULL DEFAULT 0,
    last_scan_at TEXT, created_at TEXT NOT NULL
  );

  CREATE TABLE items (
    id TEXT PRIMARY KEY, library_id TEXT REFERENCES libraries(id) ON DELETE CASCADE, type TEXT NOT NULL,
    title TEXT NOT NULL, sort_title TEXT NOT NULL, original_title TEXT, year INTEGER, overview TEXT, tagline TEXT,
    community_rating REAL, content_rating TEXT, duration_ms INTEGER, genres TEXT NOT NULL DEFAULT '[]',
    studios TEXT NOT NULL DEFAULT '[]', people TEXT NOT NULL DEFAULT '[]',
    poster TEXT, backdrop TEXT, logo TEXT, thumb TEXT,
    parent_id TEXT, grandparent_id TEXT, idx INTEGER, parent_idx INTEGER,
    added_at TEXT NOT NULL, release_date TEXT, external_ids TEXT NOT NULL DEFAULT '{}',
    path TEXT, remote_ref TEXT, owner_id TEXT, locked_fields TEXT NOT NULL DEFAULT '[]',
    markers TEXT NOT NULL DEFAULT '[]', trailer_url TEXT, extra TEXT NOT NULL DEFAULT '{}',
    metadata_fetched_at TEXT, updated_at TEXT NOT NULL
  );
  CREATE INDEX items_library ON items(library_id, type);
  CREATE INDEX items_parent ON items(parent_id, idx);
  CREATE INDEX items_grandparent ON items(grandparent_id);
  CREATE INDEX items_added ON items(added_at);
  CREATE INDEX items_sort ON items(sort_title);
  CREATE INDEX items_path ON items(path);
  CREATE INDEX items_remote ON items(library_id, remote_ref);

  CREATE TABLE media (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    path TEXT, remote_url TEXT, container TEXT, duration_ms INTEGER, size INTEGER, bitrate INTEGER,
    width INTEGER, height INTEGER, video_codec TEXT, hdr INTEGER NOT NULL DEFAULT 0,
    audio TEXT NOT NULL DEFAULT '[]', subs TEXT NOT NULL DEFAULT '[]', mtime INTEGER, probed_at TEXT
  );
  CREATE INDEX media_item ON media(item_id);
  CREATE UNIQUE INDEX media_path ON media(path) WHERE path IS NOT NULL;

  CREATE TABLE user_data (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    played INTEGER NOT NULL DEFAULT 0, play_count INTEGER NOT NULL DEFAULT 0, position_ms INTEGER NOT NULL DEFAULT 0,
    favorite INTEGER NOT NULL DEFAULT 0, last_played_at TEXT, rating REAL,
    PRIMARY KEY (user_id, item_id)
  );
  CREATE INDEX user_data_recent ON user_data(user_id, last_played_at);

  CREATE TABLE collection_items (
    collection_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (collection_id, item_id)
  );

  CREATE TABLE images (
    id TEXT PRIMARY KEY, source TEXT NOT NULL, cached TEXT, created_at TEXT NOT NULL
  );

  CREATE TABLE live_sources (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, url TEXT NOT NULL, username TEXT, password TEXT,
    epg_url TEXT, enabled INTEGER NOT NULL DEFAULT 1, proxy_streams INTEGER NOT NULL DEFAULT 1,
    import_vod INTEGER NOT NULL DEFAULT 1, import_series INTEGER NOT NULL DEFAULT 1, user_agent TEXT,
    refresh_hours INTEGER NOT NULL DEFAULT 12, max_connections INTEGER, last_refresh_at TEXT, last_error TEXT,
    account_info TEXT, created_at TEXT NOT NULL
  );

  CREATE TABLE channel_categories (
    id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES live_sources(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'live', name TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX channel_categories_source ON channel_categories(source_id, kind);

  CREATE TABLE channels (
    id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES live_sources(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL, number REAL, name TEXT NOT NULL, logo TEXT, category_id TEXT,
    stream_url TEXT NOT NULL, has_archive INTEGER NOT NULL DEFAULT 0, archive_days INTEGER NOT NULL DEFAULT 0,
    epg_channel_id TEXT, hidden INTEGER NOT NULL DEFAULT 0, custom TEXT NOT NULL DEFAULT '{}', sort_order INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX channels_source ON channels(source_id);
  CREATE INDEX channels_category ON channels(category_id);
  CREATE INDEX channels_epg ON channels(epg_channel_id);

  CREATE TABLE channel_favorites (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, channel_id)
  );

  CREATE TABLE programs (
    id TEXT PRIMARY KEY, source_id TEXT NOT NULL, epg_channel_id TEXT NOT NULL,
    title TEXT NOT NULL, subtitle TEXT, description TEXT, start TEXT NOT NULL, end TEXT NOT NULL,
    category TEXT, icon TEXT, episode_num TEXT, is_new INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX programs_channel ON programs(epg_channel_id, start);
  CREATE INDEX programs_end ON programs(end);
  CREATE INDEX programs_title ON programs(title);

  CREATE TABLE recordings (
    id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, channel_name TEXT NOT NULL, program_id TEXT,
    title TEXT NOT NULL, description TEXT, start TEXT NOT NULL, end TEXT NOT NULL, status TEXT NOT NULL,
    item_id TEXT, rule_id TEXT, error TEXT, size_bytes INTEGER, path TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX recordings_status ON recordings(status, start);

  CREATE TABLE recording_rules (
    id TEXT PRIMARY KEY, title_match TEXT NOT NULL, channel_id TEXT, new_only INTEGER NOT NULL DEFAULT 0,
    keep_latest INTEGER, padding_before INTEGER NOT NULL DEFAULT 1, padding_after INTEGER NOT NULL DEFAULT 5,
    enabled INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL
  );

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, user_name TEXT,
    type TEXT NOT NULL, message TEXT NOT NULL, severity TEXT NOT NULL DEFAULT 'info'
  );
  CREATE INDEX activity_at ON activity(at);

  CREATE TABLE play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, item_id TEXT, channel_id TEXT,
    started_at TEXT NOT NULL, ended_at TEXT, duration_ms INTEGER, method TEXT, platform TEXT
  );
  CREATE INDEX play_history_user ON play_history(user_id, started_at);
  `,
  /* 2: PIN length for PIN pads */ `
  ALTER TABLE users ADD COLUMN pin_length INTEGER;
  `,
  /* 3: Trakt accounts */ `
  CREATE TABLE trakt_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    access_token TEXT NOT NULL, refresh_token TEXT NOT NULL, expires_at TEXT NOT NULL,
    username TEXT, scrobble INTEGER NOT NULL DEFAULT 1
  );
  `,
  /* 4: SSO identities, podcasts, chapters */ `
  ALTER TABLE users ADD COLUMN oidc_sub TEXT;
  CREATE UNIQUE INDEX users_oidc_sub ON users(oidc_sub) WHERE oidc_sub IS NOT NULL;
  ALTER TABLE media ADD COLUMN chapters TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE podcast_feeds (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, feed_url TEXT NOT NULL UNIQUE,
    auto_download INTEGER NOT NULL DEFAULT 0, etag TEXT, last_refresh_at TEXT, last_error TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  `,
  /* 5: Last.fm accounts */ `
  CREATE TABLE lastfm_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, session_key TEXT, username TEXT,
    pending_token TEXT, scrobble INTEGER NOT NULL DEFAULT 1
  );
  `,
  /* 6: mark images that came from untrusted feeds */ `
  ALTER TABLE images ADD COLUMN untrusted INTEGER NOT NULL DEFAULT 0;
  `,
  /* 7: media requests and smart lists */ `
  CREATE TABLE media_requests (
    id TEXT PRIMARY KEY, tmdb_id TEXT NOT NULL, media_type TEXT NOT NULL, title TEXT NOT NULL, year INTEGER, poster TEXT,
    seasons TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL, requested_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requested_at TEXT NOT NULL, decided_by TEXT, decided_at TEXT, note TEXT, item_id TEXT, error TEXT
  );
  CREATE INDEX media_requests_tmdb ON media_requests(media_type, tmdb_id);
  CREATE INDEX media_requests_status ON media_requests(status);
  ALTER TABLE items ADD COLUMN smart TEXT;
  `,
  /* 8: API keys, two-factor, invites, per-user limits, bookmarks */ `
  ALTER TABLE users ADD COLUMN allow_remote INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE users ADD COLUMN max_streams INTEGER;
  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN recovery_codes TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE api_keys (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT
  );
  CREATE TABLE invites (
    code TEXT PRIMARY KEY, note TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT,
    max_uses INTEGER, uses INTEGER NOT NULL DEFAULT 0, template TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE bookmarks (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, position_ms INTEGER NOT NULL, note TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX bookmarks_user_item ON bookmarks(user_id, item_id);
  `,
  /* 9: movie editions */ `
  ALTER TABLE media ADD COLUMN edition TEXT;
  `,
  /* 10: DVR priorities, conflicts and rule constraints */ `
  ALTER TABLE recordings ADD COLUMN priority INTEGER NOT NULL DEFAULT 100;
  ALTER TABLE recordings ADD COLUMN conflict INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE recording_rules ADD COLUMN priority INTEGER NOT NULL DEFAULT 50;
  ALTER TABLE recording_rules ADD COLUMN days TEXT;
  ALTER TABLE recording_rules ADD COLUMN time_from TEXT;
  ALTER TABLE recording_rules ADD COLUMN time_to TEXT;
  ALTER TABLE recording_rules ADD COLUMN skip_repeats INTEGER NOT NULL DEFAULT 1;
  `,
  /* 11: DJ mode track analysis */ `
  CREATE TABLE track_analysis (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    media_mtime INTEGER, version INTEGER NOT NULL,
    bpm REAL, bpm_confidence REAL NOT NULL DEFAULT 0, beat_offset_ms INTEGER, key_name TEXT, camelot TEXT, energy REAL NOT NULL DEFAULT 0, loudness_db REAL,
    cue_in_ms INTEGER NOT NULL DEFAULT 0, cue_out_ms INTEGER NOT NULL DEFAULT 0, intro_end_ms INTEGER, outro_start_ms INTEGER,
    duration_ms INTEGER NOT NULL DEFAULT 0, analyzed_at TEXT NOT NULL, error TEXT
  );
  CREATE INDEX track_analysis_bpm ON track_analysis(bpm);
  CREATE INDEX track_analysis_camelot ON track_analysis(camelot);
  `,
  /* 12: AI DJ — timbre fingerprints and listener feedback */ `
  ALTER TABLE track_analysis ADD COLUMN timbre TEXT;
  CREATE TABLE dj_feedback (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX dj_feedback_user ON dj_feedback(user_id, at);
  `,
  /* 13: discovery — My List, "not interested", TV schedules, in-app notifications */ `
  CREATE TABLE watchlist (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (user_id, item_id)
  );
  CREATE INDEX watchlist_user ON watchlist(user_id, added_at);
  CREATE INDEX watchlist_item ON watchlist(item_id);
  ALTER TABLE user_data ADD COLUMN not_interested INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX user_data_item ON user_data(item_id);
  CREATE INDEX play_history_started ON play_history(started_at);
  CREATE TABLE show_schedule (
    show_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    status TEXT, in_production INTEGER, last_air_date TEXT,
    next_air_date TEXT, next_season INTEGER, next_episode INTEGER, next_title TEXT, next_overview TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX show_schedule_next ON show_schedule(next_air_date);
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, item_id TEXT, title TEXT NOT NULL, body TEXT, created_at TEXT NOT NULL, read_at TEXT
  );
  CREATE INDEX notifications_user ON notifications(user_id, created_at);
  -- Cast & crew of movies/shows as rows (kept in sync by triggers) so "titles with these people" is an index lookup.
  CREATE TABLE item_people (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, name TEXT NOT NULL, kind TEXT, ord INTEGER NOT NULL
  );
  CREATE INDEX item_people_name ON item_people(name);
  CREATE INDEX item_people_item ON item_people(item_id);
  CREATE TRIGGER items_people_ins AFTER INSERT ON items WHEN new.type IN ('movie','show') BEGIN
    INSERT INTO item_people (item_id, name, kind, ord)
      SELECT new.id, json_extract(j.value, '$.name'), json_extract(j.value, '$.kind'), CAST(j.key AS INTEGER)
      FROM json_each(CASE WHEN json_valid(new.people) THEN new.people ELSE '[]' END) j
      WHERE json_extract(j.value, '$.name') IS NOT NULL
        AND ((json_extract(j.value, '$.kind') = 'actor' AND CAST(j.key AS INTEGER) < 10) OR json_extract(j.value, '$.kind') IN ('director', 'writer'));
  END;
  CREATE TRIGGER items_people_upd AFTER UPDATE OF people ON items WHEN new.type IN ('movie','show') BEGIN
    DELETE FROM item_people WHERE item_id = new.id;
    INSERT INTO item_people (item_id, name, kind, ord)
      SELECT new.id, json_extract(j.value, '$.name'), json_extract(j.value, '$.kind'), CAST(j.key AS INTEGER)
      FROM json_each(CASE WHEN json_valid(new.people) THEN new.people ELSE '[]' END) j
      WHERE json_extract(j.value, '$.name') IS NOT NULL
        AND ((json_extract(j.value, '$.kind') = 'actor' AND CAST(j.key AS INTEGER) < 10) OR json_extract(j.value, '$.kind') IN ('director', 'writer'));
  END;
  INSERT INTO item_people (item_id, name, kind, ord)
    SELECT i.id, json_extract(j.value, '$.name'), json_extract(j.value, '$.kind'), CAST(j.key AS INTEGER)
    FROM items i, json_each(CASE WHEN json_valid(i.people) THEN i.people ELSE '[]' END) j
    WHERE i.type IN ('movie','show') AND json_extract(j.value, '$.name') IS NOT NULL
      AND ((json_extract(j.value, '$.kind') = 'actor' AND CAST(j.key AS INTEGER) < 10) OR json_extract(j.value, '$.kind') IN ('director', 'writer'));
  `,
  /* 14: *arr suite — music/book/4K requests, per-user 4K permission */ `
  ALTER TABLE media_requests ADD COLUMN subtitle TEXT;
  ALTER TABLE media_requests ADD COLUMN also_4k INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE media_requests ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE users ADD COLUMN allow_request_4k INTEGER NOT NULL DEFAULT 0;
  `,
  /* 15: metadata providers — response cache, third-party ratings, provider extras */ `
  CREATE TABLE IF NOT EXISTS metadata_cache (
    key TEXT PRIMARY KEY, provider TEXT NOT NULL, status INTEGER NOT NULL, body TEXT, expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS metadata_cache_expires ON metadata_cache(expires_at);
  ALTER TABLE items ADD COLUMN ratings TEXT;
  ALTER TABLE items ADD COLUMN provider_meta TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE items ADD COLUMN providers_fetched_at TEXT;
  `,
  /* 16: EPG providers — guide sources, guide channel lists, channel↔guide matching, Schedules Direct caches */ `
  CREATE TABLE epg_sources (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, config TEXT NOT NULL DEFAULT '{}', secret TEXT, state TEXT NOT NULL DEFAULT '{}',
    priority INTEGER NOT NULL DEFAULT 50, enabled INTEGER NOT NULL DEFAULT 1, live_source_ids TEXT,
    owner_source_id TEXT REFERENCES live_sources(id) ON DELETE CASCADE, managed_by TEXT, refresh_hours INTEGER NOT NULL DEFAULT 12,
    last_refresh_at TEXT, last_success_at TEXT, last_error TEXT, channel_count INTEGER NOT NULL DEFAULT 0, stats TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE epg_channels (
    epg_source_id TEXT NOT NULL REFERENCES epg_sources(id) ON DELETE CASCADE, id TEXT NOT NULL, name TEXT NOT NULL,
    alt_names TEXT NOT NULL DEFAULT '[]', callsign TEXT, number TEXT, icon TEXT, programmes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (epg_source_id, id)
  );
  CREATE TABLE epg_match_candidates (
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE, epg_source_id TEXT NOT NULL REFERENCES epg_sources(id) ON DELETE CASCADE,
    guide_channel_id TEXT NOT NULL, confidence REAL NOT NULL, method TEXT NOT NULL, offset_minutes INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (channel_id, epg_source_id)
  );
  CREATE INDEX epg_match_candidates_source ON epg_match_candidates(epg_source_id);
  CREATE TABLE epg_sd_lineups (
    epg_source_id TEXT NOT NULL REFERENCES epg_sources(id) ON DELETE CASCADE, lineup TEXT NOT NULL, modified TEXT, data TEXT NOT NULL,
    PRIMARY KEY (epg_source_id, lineup)
  );
  CREATE TABLE epg_sd_schedules (
    epg_source_id TEXT NOT NULL REFERENCES epg_sources(id) ON DELETE CASCADE, station_id TEXT NOT NULL, date TEXT NOT NULL, md5 TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (epg_source_id, station_id, date)
  );
  CREATE TABLE epg_sd_programs (program_id TEXT PRIMARY KEY, md5 TEXT NOT NULL, data TEXT NOT NULL, artwork TEXT, fetched_at TEXT NOT NULL);
  ALTER TABLE channels ADD COLUMN guide_key TEXT;
  ALTER TABLE channels ADD COLUMN guide_source_id TEXT;
  ALTER TABLE channels ADD COLUMN guide_channel_id TEXT;
  ALTER TABLE channels ADD COLUMN guide_confidence REAL;
  ALTER TABLE channels ADD COLUMN guide_method TEXT;
  ALTER TABLE channels ADD COLUMN guide_status TEXT;
  ALTER TABLE channels ADD COLUMN guide_offset INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX channels_guide_key ON channels(guide_key);
  CREATE INDEX programs_source ON programs(source_id);
  `,
  /* HDR: HDR format / Dolby Vision profile / mastering metadata per media file (JSON VideoRangeInfo) */ `
  ALTER TABLE media ADD COLUMN video_range TEXT;
  `,
  /* Requests (Overseerr parity): per-user request permissions/quotas, request timeline & comments, blacklist, issues, Discover watchlist */ `
  ALTER TABLE users ADD COLUMN request_perms TEXT;
  ALTER TABLE users ADD COLUMN request_quotas TEXT;
  ALTER TABLE media_requests ADD COLUMN updated_at TEXT;
  ALTER TABLE notifications ADD COLUMN link TEXT;
  CREATE INDEX IF NOT EXISTS media_requests_user ON media_requests(requested_by, requested_at);
  CREATE TABLE request_activity (
    id TEXT PRIMARY KEY, request_id TEXT NOT NULL REFERENCES media_requests(id) ON DELETE CASCADE,
    user_id TEXT, kind TEXT NOT NULL, body TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX request_activity_req ON request_activity(request_id, created_at);
  CREATE TABLE request_blacklist (
    media_type TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, reason TEXT, created_by TEXT, created_at TEXT NOT NULL,
    PRIMARY KEY (media_type, external_id)
  );
  CREATE TABLE issues (
    id TEXT PRIMARY KEY, item_id TEXT REFERENCES items(id) ON DELETE SET NULL, root_item_id TEXT, media_type TEXT NOT NULL, title TEXT NOT NULL, poster TEXT,
    kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', season INTEGER, episode INTEGER, message TEXT NOT NULL,
    created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, resolved_by TEXT, resolved_at TEXT
  );
  CREATE INDEX issues_status ON issues(status, created_at);
  CREATE TABLE issue_comments (
    id TEXT PRIMARY KEY, issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE, user_id TEXT, body TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX issue_comments_issue ON issue_comments(issue_id, created_at);
  CREATE TABLE discover_watchlist (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, media_type TEXT NOT NULL, external_id TEXT NOT NULL,
    title TEXT NOT NULL, year INTEGER, poster TEXT, added_at TEXT NOT NULL, request_id TEXT, auto_error TEXT,
    PRIMARY KEY (user_id, media_type, external_id)
  );
  `,
  /* Hardware tuner / set-top-box live sources (TVHeadend, SAT>IP, Enigma2): per-source driver options */ `
  ALTER TABLE live_sources ADD COLUMN options TEXT NOT NULL DEFAULT '{}';
  `,
  /* Account profiles (Plex Home style): a profile is a users row owned by an account (parent_user_id); existing users are owners */ `
  ALTER TABLE users ADD COLUMN parent_user_id TEXT REFERENCES users(id) ON DELETE CASCADE;
  ALTER TABLE users ADD COLUMN profile_kids INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE users ADD COLUMN profile_color TEXT;
  ALTER TABLE users ADD COLUMN avatar_builtin TEXT;
  ALTER TABLE users ADD COLUMN hide_unrated INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX users_parent ON users(parent_user_id);
  `,
  /* MusicBrainz: MBID lookups for grouping, track → credited artists, ListenBrainz accounts + offline listen queue, AcoustID results */ `
  CREATE INDEX items_mb_artist ON items(library_id, json_extract(external_ids, '$.musicbrainzArtist')) WHERE type = 'artist';
  CREATE INDEX items_mb_release ON items(parent_id, json_extract(external_ids, '$.musicbrainzRelease')) WHERE type = 'album';
  CREATE INDEX items_mb_recording ON items(json_extract(external_ids, '$.musicbrainzRecording')) WHERE type = 'track';
  CREATE TABLE track_artists (
    track_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE, position INTEGER NOT NULL,
    name TEXT NOT NULL, artist_id TEXT, mbid TEXT, join_phrase TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (track_id, position)
  );
  CREATE INDEX track_artists_artist ON track_artists(artist_id);
  CREATE INDEX track_artists_name ON track_artists(name COLLATE NOCASE);
  CREATE TABLE listenbrainz_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token TEXT NOT NULL, username TEXT,
    server_url TEXT, scrobble INTEGER NOT NULL DEFAULT 1, feedback INTEGER NOT NULL DEFAULT 0, last_error TEXT, connected_at TEXT NOT NULL
  );
  CREATE TABLE listenbrainz_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listened_at INTEGER NOT NULL, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, last_error TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX listenbrainz_queue_user ON listenbrainz_queue(user_id, id);
  CREATE TABLE acoustid_results (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, candidates TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending', error TEXT, checked_at TEXT NOT NULL, applied_at TEXT
  );
  `,
  /* Lyrics editor (admin edits win over every other source) and per-user per-track lyrics offsets */ `
  CREATE TABLE IF NOT EXISTS lyrics_edits (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, lrc TEXT NOT NULL, edited_by TEXT, edited_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lyrics_offsets (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    offset_ms INTEGER NOT NULL, PRIMARY KEY (user_id, item_id)
  );
  `,
  /* "Date added" per library: scan | created | modified. Existing libraries keep the scan time they always used. */ `
  ALTER TABLE libraries ADD COLUMN date_added TEXT NOT NULL DEFAULT 'created';
  UPDATE libraries SET date_added = 'scan';
  `,
  /* Public sign-in screen: only users an admin opts in are ever listed (default hidden) */ `
  ALTER TABLE users ADD COLUMN show_on_signin INTEGER NOT NULL DEFAULT 0;
  `,
  /* Emby migration: one-time set-password links, Emby id → Vibe id map (re-runs) */ `
  CREATE TABLE password_links (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL,
    created_by TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT
  );
  CREATE INDEX password_links_user ON password_links(user_id);
  CREATE TABLE emby_import_map (
    kind TEXT NOT NULL, emby_id TEXT NOT NULL, local_id TEXT NOT NULL, imported_at TEXT NOT NULL,
    PRIMARY KEY (kind, emby_id)
  );
  `,
  /* Subtitle providers: every downloaded subtitle file (data folder or sidecar), so sidecars Vibe wrote can be listed and deleted */ `
  CREATE TABLE IF NOT EXISTS subtitle_downloads (
    path TEXT PRIMARY KEY, media_id TEXT NOT NULL, provider TEXT NOT NULL, provider_file_id TEXT, language TEXT, release TEXT,
    score INTEGER, synced INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_subtitle_downloads_media ON subtitle_downloads(media_id);
  `,
  /* Import from another server (Emby / Jellyfin / Plex): the id map gains a source; existing rows are Emby's */ `
  CREATE TABLE import_map (
    source TEXT NOT NULL, kind TEXT NOT NULL, source_id TEXT NOT NULL, local_id TEXT NOT NULL, imported_at TEXT NOT NULL,
    PRIMARY KEY (source, kind, source_id)
  );
  INSERT INTO import_map (source, kind, source_id, local_id, imported_at) SELECT 'emby', kind, emby_id, local_id, imported_at FROM emby_import_map;
  DROP TABLE emby_import_map;
  CREATE INDEX import_map_local ON import_map(kind, local_id);
  `,
  /* Phone ↔ TV pairings (QR pairing: phone remote + second screen). Device rows go away on sign-out, and so do their pairings. */ `
  CREATE TABLE IF NOT EXISTS remote_pairings (
    id TEXT PRIMARY KEY,
    tv_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tv_device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    ctl_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ctl_device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    cross_user INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT
  );
  CREATE INDEX IF NOT EXISTS remote_pairings_tv ON remote_pairings(tv_device_id);
  CREATE INDEX IF NOT EXISTS remote_pairings_ctl ON remote_pairings(ctl_device_id);
  `,
  /* AI: automatic subtitle jobs (resumable), Ask search embeddings (float32 blobs), per-user series recaps */ `
  CREATE TABLE IF NOT EXISTS ai_subtitle_jobs (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL, media_id TEXT NOT NULL, language TEXT NOT NULL, status TEXT NOT NULL,
    phase TEXT, progress INTEGER NOT NULL DEFAULT 0, eta_s INTEGER, spoken_language TEXT, translated INTEGER NOT NULL DEFAULT 0,
    cues INTEGER, error TEXT, source TEXT NOT NULL DEFAULT 'task', priority INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_subtitle_jobs_media_lang ON ai_subtitle_jobs(media_id, language);
  CREATE INDEX IF NOT EXISTS idx_ai_subtitle_jobs_queue ON ai_subtitle_jobs(status, priority, created_at);
  CREATE TABLE IF NOT EXISTS item_embeddings (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, model TEXT NOT NULL, hash TEXT NOT NULL,
    dims INTEGER NOT NULL, vec BLOB NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recap_cache (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, show_id TEXT NOT NULL, last_episode_id TEXT NOT NULL,
    source TEXT NOT NULL, text TEXT, bullets TEXT NOT NULL DEFAULT '[]', episodes TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, show_id, last_episode_id)
  );
  `,
  /* Smart downloads: per-device, per-show rules ("keep the next N unwatched episodes on this phone") */ `
  CREATE TABLE IF NOT EXISTS download_rules (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL, device_name TEXT NOT NULL, platform TEXT NOT NULL,
    show_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    keep_count INTEGER NOT NULL DEFAULT 3, delete_watched_after_hours INTEGER,
    wifi_only INTEGER NOT NULL DEFAULT 1, charging_only INTEGER NOT NULL DEFAULT 0, quality TEXT NOT NULL DEFAULT 'original',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_sync_at TEXT,
    UNIQUE (user_id, device_id, show_id)
  );
  CREATE INDEX IF NOT EXISTS download_rules_user ON download_rules(user_id);
  `,
  /* Performance (scripts/perf): library browsing sorted by title / date added / rating walks an index instead of
     sorting the whole library; type-wide queries (hero, recently added, calendar, recommendations) no longer scan
     every row; recommendation candidates walk titles best-rated first; "recently added shows" finds each show's newest
     episode by index. */ `
  CREATE INDEX IF NOT EXISTS items_lib_type_sort ON items(library_id, type, sort_title);
  CREATE INDEX IF NOT EXISTS items_lib_type_added ON items(library_id, type, added_at);
  CREATE INDEX IF NOT EXISTS items_lib_type_rating ON items(library_id, type, COALESCE(community_rating, 0));
  CREATE INDEX IF NOT EXISTS items_type_added ON items(type, added_at);
  CREATE INDEX IF NOT EXISTS items_type_rating ON items(type, COALESCE(community_rating, 0));
  CREATE INDEX IF NOT EXISTS items_grandparent_added ON items(grandparent_id, added_at);
  ANALYZE;
  `,
  /* Files a library scan skipped because their names aren't valid UTF-8; recordings resumed after a restart:
     parts recorded so far, the time lost between them, and parts kept separately when joining them failed */ `
  ALTER TABLE libraries ADD COLUMN skipped_names TEXT;
  ALTER TABLE recordings ADD COLUMN parts TEXT;
  ALTER TABLE recordings ADD COLUMN gap_seconds INTEGER;
  ALTER TABLE recordings ADD COLUMN leftover_parts TEXT;
  `,
  /* Performance: library browsing sorted by year (newest first, title tie-break: the web's default order for "Year")
     walks an index instead of sorting the whole library. Oldest-first sorts only the titles within each year. */ `
  CREATE INDEX IF NOT EXISTS items_lib_type_year ON items(library_id, type, COALESCE(year, 0) DESC, sort_title);
  `,
  /* Guide refreshes stage programmes here (final ids, one index, no key: duplicates are merged by programs' primary key on the way in) and move them into programs channel by channel,
     instead of staging "tmp:" rows inside programs and renaming them all in one long transaction. Leftover staging
     rows from an older version's interrupted refresh are cleared. */ `
  CREATE TABLE IF NOT EXISTS programs_staging (
    id TEXT NOT NULL, source_id TEXT NOT NULL, epg_channel_id TEXT NOT NULL,
    title TEXT NOT NULL, subtitle TEXT, description TEXT, start TEXT NOT NULL, end TEXT NOT NULL,
    category TEXT, icon TEXT, episode_num TEXT, is_new INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS programs_staging_channel ON programs_staging(source_id, epg_channel_id);
  DELETE FROM programs WHERE id >= 'tmp:' AND id < 'tmp;';
  `,
  /* AI DJ: plays chosen by Your DJ are flagged (they don't count as "you play this a lot"), tracks a Your DJ session
     handed out (anti-repeat cooldown, play attribution), admin-enforced DJ restrictions per user, the radio host's
     anti-repeat log (jokes, facts, phrases) and cached online music facts / weather. */ `
  ALTER TABLE play_history ADD COLUMN source TEXT;
  CREATE TABLE IF NOT EXISTS dj_restrictions (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, rules TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS dj_served (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    artist_id TEXT, session_id TEXT, at TEXT NOT NULL, played_at TEXT
  );
  CREATE INDEX IF NOT EXISTS dj_served_user ON dj_served(user_id, at);
  CREATE INDEX IF NOT EXISTS dj_served_item ON dj_served(user_id, item_id);
  CREATE TABLE IF NOT EXISTS dj_host_log (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS dj_host_log_user ON dj_host_log(user_id, kind, at);
  CREATE TABLE IF NOT EXISTS dj_cache (key TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at TEXT NOT NULL);
  `,
  /* Live TV: radio stations (audio-only services from a tuner lineup or radio="true" in an M3U) are listed apart from TV. */ `
  ALTER TABLE channels ADD COLUMN radio INTEGER NOT NULL DEFAULT 0;
  `,
  /* Two-way tracking: Trakt pull sync state; SIMKL accounts. */ `
  ALTER TABLE trakt_accounts ADD COLUMN pull INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trakt_accounts ADD COLUMN push INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE trakt_accounts ADD COLUMN last_pull_at TEXT;
  ALTER TABLE trakt_accounts ADD COLUMN last_pull TEXT;
  CREATE TABLE IF NOT EXISTS simkl_accounts (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    access_token TEXT NOT NULL, push INTEGER NOT NULL DEFAULT 1, pull INTEGER NOT NULL DEFAULT 1,
    last_pull_at TEXT, last_pull TEXT
  );
  `,
  /* Bring your own sources: users the admin allows to use source plugins (off by default). */ `
  ALTER TABLE users ADD COLUMN allow_external_sources INTEGER NOT NULL DEFAULT 0;
  `,
  /* Notifications: the title and body as translation keys, rendered in the reader's language when read. */ `
  ALTER TABLE notifications ADD COLUMN i18n TEXT;
  `,
  /* Subtitle OCR: one job per bitmap subtitle track (PGS / VobSub / DVB) to read into a text track with Tesseract. */ `
  CREATE TABLE IF NOT EXISTS subtitle_ocr_jobs (
    id TEXT PRIMARY KEY, item_id TEXT NOT NULL, media_id TEXT NOT NULL, stream_index INTEGER NOT NULL, language TEXT,
    format TEXT NOT NULL, status TEXT NOT NULL, phase TEXT, progress INTEGER NOT NULL DEFAULT 0, ocr_language TEXT,
    cues INTEGER, error TEXT, source TEXT NOT NULL DEFAULT 'task', priority INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_subtitle_ocr_jobs_track ON subtitle_ocr_jobs(media_id, stream_index);
  CREATE INDEX IF NOT EXISTS idx_subtitle_ocr_jobs_queue ON subtitle_ocr_jobs(status, priority, created_at);
  `,
  DEVICE_NAME_MIGRATION,
  /* Music: playlist sharing, generated (made-for-you) playlists, like dates, per-user new-release cache. */ `
  ALTER TABLE items ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE items ADD COLUMN generated TEXT;
  ALTER TABLE items ADD COLUMN generated_at TEXT;
  CREATE INDEX items_owner_generated ON items(owner_id, generated);
  ALTER TABLE user_data ADD COLUMN favorited_at TEXT;
  ${LIKES_BACKFILL}
  CREATE TABLE music_new_releases (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, data TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX play_history_user_item ON play_history(user_id, item_id);
  `,
  /* Source-plugin streams in play history (source = 'external'): no library item, so the title is kept on the row. */ `
  ALTER TABLE play_history ADD COLUMN title TEXT;
  `,
  /* Live TV: each profile's own channel order (livetv.ts listChannels; channels not listed follow the server order). */ `
  CREATE TABLE user_channel_order (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    PRIMARY KEY (user_id, channel_id)
  );
  `,
  /* Skip explicit music (per profile): users.hide_explicit, and items.explicit kept by scanner.ts / builtin.ts (syncExplicit). */ `
  ALTER TABLE users ADD COLUMN hide_explicit INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET hide_explicit = 1 WHERE profile_kids = 1;
  ALTER TABLE items ADD COLUMN explicit INTEGER NOT NULL DEFAULT 0;
  UPDATE items SET explicit = ${EXPLICIT_SQL} WHERE type = 'track';
  `,
  /* Permission to send what this person types or plays to hosted AI services (services/ai/hosted.ts): NULL not asked. */ `
  ALTER TABLE users ADD COLUMN ai_consent INTEGER;
  `,
  /* Music: occasion override per album/track (NULL auto, 'christmas', 'none'); see music/occasion.ts. */ `
  ALTER TABLE items ADD COLUMN occasion TEXT;
  `,
  /* Music recognition: per-song online genre tags, per-source check log, artist similarity; see music/trackGenres.ts. */ `
  CREATE TABLE track_genres (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    tag TEXT NOT NULL,
    count REAL,
    PRIMARY KEY (item_id, source, tag)
  );
  CREATE TABLE recognition_checks (
    item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    ref TEXT,
    PRIMARY KEY (item_id, source)
  );
  CREATE TABLE artist_similarity (
    artist_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    similar_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    score REAL NOT NULL,
    PRIMARY KEY (artist_id, similar_id)
  );
  CREATE INDEX idx_artist_similarity_similar ON artist_similarity(similar_id);
  `,
  `
  CREATE TABLE track_sound (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    media_mtime INTEGER,
    version INTEGER NOT NULL,
    vector BLOB,
    analyzed_at TEXT NOT NULL,
    error TEXT
  );
  `,
  UNKNOWN_DURATION_RETRY,
  /* Playlist transfer: which MediaMax playlist an imported source playlist became, and the tracks already added (re-import top-ups). */ `
  CREATE TABLE playlist_imports (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    source_id TEXT NOT NULL,
    playlist_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, source, source_id)
  );
  CREATE TABLE playlist_import_keys (
    import_id INTEGER NOT NULL REFERENCES playlist_imports(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    PRIMARY KEY (import_id, key)
  ) WITHOUT ROWID;
  `,
  /* Playlists hold one kind of media (music, podcasts, audiobooks, video); items.ts playlistKindOf. Existing plain
     playlists take the kind most of their members have; Made for you is music; smart playlists are worked out from
     their rules when first listed (items.ts resolvePlaylistKinds); empty ones take the kind of what is added first. */ `
  ALTER TABLE items ADD COLUMN playlist_kind TEXT;
  UPDATE items SET playlist_kind = 'music' WHERE type = 'playlist' AND generated IS NOT NULL;
  UPDATE items SET playlist_kind = (
    SELECT CASE WHEN m.type IN ('track', 'album', 'artist') THEN 'music' WHEN m.type IN ('podcast', 'podcastepisode') THEN 'podcasts'
      WHEN m.type IN ('audiobook', 'bookpart') THEN 'audiobooks' ELSE 'video' END k
    FROM collection_items ci JOIN items m ON m.id = ci.item_id WHERE ci.collection_id = items.id
    GROUP BY k ORDER BY COUNT(*) DESC, k LIMIT 1)
  WHERE type = 'playlist' AND generated IS NULL AND smart IS NULL;
  `,
  /* Damaged tracks reported by listeners (or found unreadable): services/damaged.ts. */ `
  CREATE TABLE damaged_reports (
    item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reason TEXT NOT NULL, note TEXT, reported_at TEXT NOT NULL
  );
  `,
  /* Playlists no longer copy a member's backdrop (items.ts addToContainer): people a playlist is shared with may not be
     allowed to see that member. Drop the ones copied before. */ `
  UPDATE items SET backdrop = NULL WHERE type = 'playlist' AND backdrop IN (
    SELECT COALESCE(i.backdrop, g.backdrop) FROM collection_items ci JOIN items i ON i.id = ci.item_id
    LEFT JOIN items g ON g.id = i.grandparent_id WHERE ci.collection_id = items.id);
  `,
  /* The DVR's recordings library is marked: only people with DVR permission see it (owner, 2026-12-11; items.ts
     allowedLibraryIds, dvr.ts ensureRecordingsLibrary). The ones made before are those already holding a recording. */ `
  ALTER TABLE libraries ADD COLUMN dvr INTEGER NOT NULL DEFAULT 0;
  UPDATE libraries SET dvr = 1 WHERE id IN (SELECT i.library_id FROM recordings r JOIN items i ON i.id = r.item_id);
  `,
  /* Last.fm scrobbles that couldn't be sent (Last.fm down, no connection): sent again later (lastfm.ts). */ `
  CREATE TABLE lastfm_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payload TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX lastfm_queue_user ON lastfm_queue(user_id, id);
  `,
  /* A live channel's video codec as ffprobe names it (mpeg2video, h264, hevc), from the source's own lineup (HDHomeRun
     VideoCodec): players that say what they decode get the channel copied when they can decode it (livetv.ts
     liveNeedsReencode). Null when the source doesn't say. */ `
  ALTER TABLE channels ADD COLUMN video_codec TEXT;
  `,
  /* That codec (and an HDHomeRun's tuner count) read at the first Live TV refresh after the upgrade, not at each
     HDHomeRun's next due refresh (up to 12 h later). */
  HDHR_REFRESH_DUE,
  /* DVR in fallback mode: the copy of the channel a recording records from, maybe another source's (dvr.ts
     recordingCopy). A running recording counts against that source's tuners (dvr.ts planRecordings); each new part
     sets it again. Kept when the recording ends (the copy it was last recorded from), but only a running recording's is
     read. Null for recordings that never started and for those from before. */ `
  ALTER TABLE recordings ADD COLUMN via_channel_id TEXT;
  `,
  /* Fallback mode finds a channel's copies on other sources by name and number (livetv.ts DUP_KEY, written exactly as
     here or SQLite won't use the index): the DVR's plan for every recording and live playback's backups read the whole
     channels table without it. */ `
  CREATE INDEX channels_dup_key ON channels(lower(trim(name)) || '|' || COALESCE(number, ''));
  `,
  /* Fallback mode matches a channel's copies by name first, then number (livetv.ts NAME_KEY, copiesBySource: two devices
     number the same channel differently), written exactly as here or SQLite won't use the index. The name-and-number
     index stays for the channel list's merge and backup counts (DUP_KEY). */ `
  CREATE INDEX channels_name_key ON channels(lower(trim(name)));
  `,
  /* Weekly charts, once per server (music/charts.ts): key 'us', 'gb'… or 'world', its English title and its songs
     (ChartEntry[] as JSON) matched to the library. A failed fetch keeps the row of the week before. */ `
  CREATE TABLE music_charts (key TEXT PRIMARY KEY, title TEXT NOT NULL, fetched_at TEXT NOT NULL, entries TEXT NOT NULL);
  `,
  /* Parental controls (parental.ts): blocked and allowed tags (JSON string arrays, matched against genres) and the
     viewing schedule (JSON ViewingWindow[]). Null = none. */ `
  ALTER TABLE users ADD COLUMN blocked_tags TEXT;
  ALTER TABLE users ADD COLUMN allowed_tags TEXT;
  ALTER TABLE users ADD COLUMN viewing_schedule TEXT;
  `,
  /* Jellyfin apps: Vibe id <-> Jellyfin GUID */ `
  CREATE TABLE jellyfin_ids (guid TEXT PRIMARY KEY, kind TEXT NOT NULL, vibe_id TEXT NOT NULL);
  CREATE UNIQUE INDEX jellyfin_ids_kind ON jellyfin_ids(kind, vibe_id);
  `,
  /* Jellyfin apps: which signed-in devices are Jellyfin apps, and the app's own name (the Client= header value). */ `
  CREATE TABLE jellyfin_devices (device_row_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE, client TEXT NOT NULL);
  `,
  /* Jellyfin apps: display preferences and user configuration saved by the website. */ `
  CREATE TABLE jellyfin_prefs (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, pref_id TEXT NOT NULL, client TEXT NOT NULL, data TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, pref_id, client));
  `,
  /* Jellyfin apps: which songs are known to have lyrics (HasLyrics is never guessed). source: local or lrclib. */ `
  CREATE TABLE jellyfin_lyrics (item_id TEXT PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE, has INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'local', checked_at TEXT NOT NULL);
  `,
];

function migrate(db: Database) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const row = db.get<{ version: number }>('SELECT version FROM schema_version');
  let version = row?.version ?? 0;
  if (!row) db.run('INSERT INTO schema_version (version) VALUES (0)');
  while (version < MIGRATIONS.length) {
    log.info(`Applying migration ${version + 1}`);
    db.tx(() => {
      db.exec(MIGRATIONS[version]);
      db.run('UPDATE schema_version SET version = ?', version + 1);
    });
    version++;
  }
}

export const db = new Database(process.env.MEDIAMAX_DB ?? config.dbPath);
// SQL helper used by parental-control filters.
const levelCache = new Map<string, number | null>();
const cachedLevel = (r: unknown): number | null => {
  if (r == null) return null;
  const k = String(r);
  let v = levelCache.get(k);
  if (v === undefined) {
    v = ratingLevel(k);
    if (levelCache.size < 5000) levelCache.set(k, v);
  }
  return v;
};
db.raw.function('mm_rating_level', { deterministic: true }, (r: unknown) => cachedLevel(r));
/** A stable shuffle key (FNV-1a of id + seed): one "Random" order that every page of a list agrees on. */
db.raw.function('mm_shuffle', { deterministic: true }, (id: unknown, seed: unknown) => {
  let h = 0x811c9dc5;
  for (const ch of `${id}|${seed}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return h >>> 0;
});
/** 1 if a rating is allowed for a max age: known ratings compare by age; unrated/unknown use `unratedOk`. */
db.raw.function('mm_rating_ok', { deterministic: true }, (r: unknown, max: unknown, unratedOk: unknown) => {
  const lvl = cachedLevel(r);
  if (lvl === null || lvl < 0) return Number(unratedOk) ? 1 : 0;
  return lvl <= Number(max) ? 1 : 0;
});
migrate(db);

/**
 * Re-analyses tables whose query-planner statistics no longer match their size. The performance migration runs
 * ANALYZE once, which on a new install records the tables as empty; those figures were never refreshed, so the
 * planner kept picking indexes that suit an empty library. On a library with tens of thousands of tracks one startup
 * query (the DJ analysis count) then scanned every media path once per track and blocked the server for minutes.
 * Checks every table (0x10000) and only re-analyses the stale ones: about 1 ms when nothing is stale.
 */
export function refreshPlannerStats(d: Database = db): void {
  const started = Date.now();
  try {
    d.exec('PRAGMA optimize=0x10002');
  } catch (e) {
    log.warn(`Refreshing query planner statistics failed: ${(e as Error).message}`);
    return;
  }
  const ms = Date.now() - started;
  if (ms >= 250) log.info(`Refreshed stale query planner statistics (${ms} ms)`);
}
refreshPlannerStats();

/*
 * A counter bumped by any change to the item rows that list-wide caches depend on (membership, type, library, genres,
 * ratings). Temp triggers live only on this connection, which is the only one that writes.
 */
db.exec(`
  CREATE TEMP TABLE IF NOT EXISTS mm_items_version (v INTEGER NOT NULL);
  INSERT INTO mm_items_version SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM mm_items_version);
  CREATE TEMP TRIGGER IF NOT EXISTS mm_items_v_ins AFTER INSERT ON main.items BEGIN UPDATE mm_items_version SET v = v + 1; END;
  CREATE TEMP TRIGGER IF NOT EXISTS mm_items_v_del AFTER DELETE ON main.items BEGIN UPDATE mm_items_version SET v = v + 1; END;
  CREATE TEMP TRIGGER IF NOT EXISTS mm_items_v_upd AFTER UPDATE OF type, library_id, genres, content_rating, parent_id, grandparent_id, owner_id ON main.items
    BEGIN UPDATE mm_items_version SET v = v + 1; END;
`);
export const itemsVersion = (): number => db.get<{ v: number }>('SELECT v FROM temp.mm_items_version')?.v ?? 0;

/** Recompute items.explicit of tracks from their advisory (EXPLICIT_SQL), after their tags or provider data change. */
export function syncExplicit(...ids: string[]): void {
  for (const id of ids) db.run(`UPDATE items SET explicit = ${EXPLICIT_SQL} WHERE id = ? AND type = 'track' AND explicit IS NOT ${EXPLICIT_SQL}`, id);
}
