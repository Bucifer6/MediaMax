import type {
  DjRules, HomeLayout, HomeRow, HomeRowConfig, HomeRowType, Item, MusicInfo, SubtitleStream, Chapter, ItemQuery, ItemSort, MediaSource, Marker, Paged, Person, PlaylistKind, PlaylistScope, User, UserItemData, UpdateItemRequest, VideoRangeInfo,
} from '@mediamax/shared';
import { PLAYLIST_KINDS, playlistKindOf } from '@mediamax/shared';
import { db, itemsVersion, type Param, type Row } from '../db.js';
import { imageUrl, registerImage } from './images.js';
import { stableId } from '../util/ids.js';
import { badRequest, forbidden, notFound } from '../util/errors.js';
import { nowIso, parseJson, ratingLevel, resolutionLabel, sortTitle, toInt } from '../util/misc.js';
import { getBranding } from './branding.js';
import { events, bus } from './events.js';
import { getSettings } from './settings.js';
import { creditsFor } from './music/credits.js';
import { invalidate as invalidateFeatures, invalidateChangedParents, parentFieldsKey } from './music/featureMap.js';
import { invalidateAllowed } from './music/allowed.js';
import { syncLiked } from './music/liked.js';
import { getEnforced, rulesEmpty, ruleSetWhere } from './dj/rules.js';
import { mdblistRowIds } from './mdblist.js';
import { BUILTIN_ROW_TITLE_KEYS } from './i18n/core.js';
import { genreMixTitle } from './music/genreMixes.js';
import { subtitleKey } from './subtitleProviders/storage.js';
import { chartKeyOf, chartTitle } from './music/charts.js';
import { tagKey } from './parental.js';
import { artistIdFor, recentMusicVideos, type MusicVideoExtra } from './musicVideos.js';

/* ----------------------------- access ------------------------------ */

export function allowedLibraryIds(user: User): string[] {
  const feats = getBranding().features;
  let rows = db.all<{ id: string; type: string; dvr: number }>('SELECT id, type, dvr FROM libraries');
  // The DVR's recordings: only for people allowed to record, and the kids profiles of accounts that may (owner,
  // 2026-12-11; kids never record themselves, auth.ts). Kids see them within their rating limit, as in any library.
  if (!user.isAdmin && !user.allowDvr && !(user.isKids && user.parentUserId && db.get('SELECT 1 FROM users WHERE id = ? AND (is_admin = 1 OR allow_dvr = 1)', user.parentUserId))) {
    rows = rows.filter((r) => !r.dvr);
  }
  if (!feats.iptvVod) rows = rows.filter((r) => !r.type.startsWith('iptv-'));
  if (!feats.music) rows = rows.filter((r) => r.type !== 'music');
  if (!feats.photos) rows = rows.filter((r) => r.type !== 'photos');
  const ids = rows.map((r) => r.id);
  if (user.libraryIds === null || user.isAdmin) return ids;
  return ids.filter((id) => user.libraryIds!.includes(id));
}

/** SQL fragment restricting `alias` items to what `user` may see. */
export function accessClause(user: User, alias = 'i', opts: { libraryId?: string | null } = {}): { sql: string; params: Param[] } {
  const libs = allowedLibraryIds(user);
  const parts: string[] = [];
  const params: Param[] = [];
  // A query already restricted to one library the user may see (`library_id = X`) needs no library check: the clause
  // is true for every such row, and leaving it out lets SQLite answer from the (library_id, type, …) indexes.
  if (!(opts.libraryId && libs.includes(opts.libraryId))) {
    const libSql = libs.length ? `${alias}.library_id IN (${libs.map(() => '?').join(',')})` : '0';
    // Playlists: the owner's, plain playlists their owner shared with everyone, and everyone's Liked Songs (shown to
    // others as "<name>'s Liked Songs"). Never other generated or smart ones, and no admin exception: a private
    // playlist is its owner's alone. A shared playlist whose owner is disabled (or gone) is hidden until the account is back.
    parts.push(`(${libSql} OR ${alias}.type = 'collection' OR (${alias}.type = 'playlist' AND (${alias}.owner_id = ? OR (((${alias}.shared = 1 AND ${alias}.generated IS NULL AND ${alias}.smart IS NULL) OR ${alias}.generated = 'liked')
      AND EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${alias}.owner_id AND ou.disabled = 0)))))`);
    params.push(...libs, user.id);
  }
  const capped = ratingLevel(user.maxContentRating);
  // hideUnrated hides unrated items even without a rating cap (any rating passes then).
  const max = capped !== null && capped >= 0 ? capped : user.hideUnrated ? 99 : null;
  if (max !== null) {
    // Effective rating: the item's own, else its show's/parent's. mm_rating_level() → age, NULL (unrated) or -1 (unknown).
    // Effective rating = own rating, else the show's/parent's (subquery only runs when the item has none).
    const eff = `COALESCE(${alias}.content_rating, CASE WHEN ${alias}.parent_id IS NOT NULL THEN (SELECT x.content_rating FROM items x WHERE x.id = COALESCE(${alias}.grandparent_id, ${alias}.parent_id)) END)`;
    // Unrated and unrecognised ratings are allowed by default, or hidden when blockUnratedForRestricted is on
    // (containers like collections/playlists and music stay visible).
    const unratedOk = (capped !== null && capped >= 0 && getSettings().blockUnratedForRestricted) || user.hideUnrated ? `${alias}.type IN ('collection','playlist','season','artist','album','track','photo')` : '1';
    parts.push(`mm_rating_ok(${eff}, ?, ${unratedOk}) = 1`);
    params.push(max);
  }
  // Skip explicit music: explicit tracks, and albums with tracks but no clean one (an album with one explicit song
  // stays, showing its other songs). Everything that plays music goes through this clause, so they never play.
  if (user.hideExplicit) {
    parts.push(`NOT (${alias}.type = 'track' AND ${alias}.explicit = 1)`);
    parts.push(`NOT (${alias}.type = 'album' AND EXISTS (SELECT 1 FROM items xt WHERE xt.parent_id = ${alias}.id AND xt.type = 'track')
      AND NOT EXISTS (SELECT 1 FROM items xt WHERE xt.parent_id = ${alias}.id AND xt.type = 'track' AND xt.explicit = 0))`);
  }
  // Blocked / allowed tags (parental.ts): an item's genres or those of its parent and grandparent (season and show,
  // album and artist), one EXISTS over primary-key lookups. Administrators are never restricted.
  if (!user.isAdmin) {
    const tagged = (n: number) => `EXISTS (SELECT 1 FROM items xg, json_each(xg.genres) jg WHERE xg.id IN (${alias}.id, ${alias}.parent_id, ${alias}.grandparent_id)
      AND lower(jg.value) IN (${Array(n).fill('?').join(',')}))`;
    const blocked = user.blockedTags ?? [];
    if (blocked.length) {
      parts.push(`NOT ${tagged(blocked.length)}`);
      params.push(...blocked.map(tagKey));
    }
    const allowed = user.allowedTags ?? [];
    if (allowed.length) {
      // Collections and playlists have no genres of their own: they stay, showing only the members allowed.
      parts.push(`(${alias}.type IN ('collection','playlist') OR ${tagged(allowed.length)})`);
      params.push(...allowed.map(tagKey));
    }
  }
  return { sql: parts.length ? parts.join(' AND ') : '1', params };
}

export function assertCanSee(user: User, itemId: string): Row {
  const a = accessClause(user);
  const row = db.get(`SELECT i.* FROM items i WHERE i.id = ? AND ${a.sql}`, itemId, ...a.params);
  if (!row) throw notFound('Item not found');
  return row;
}

/* ----------------------------- mapping ----------------------------- */

const SELECT_COLS = (userParam = '?') => `
  SELECT i.*, p.title p_title, g.title g_title, p.poster p_poster, g.poster g_poster, p.backdrop p_backdrop, g.backdrop g_backdrop,
    p.logo p_logo, g.logo g_logo, p.content_rating p_rating, g.content_rating g_rating,
    ud.played u_played, ud.play_count u_play_count, ud.position_ms u_position, ud.favorite u_favorite, ud.last_played_at u_last, ud.rating u_rating,
    ud.not_interested u_not_interested, wl.added_at u_watchlist,
    CASE WHEN i.type = 'playlist' THEN (SELECT u.display_name FROM users u WHERE u.id = i.owner_id) END owner_name,
    CASE WHEN i.type = 'playlist' THEN i.owner_id = ${userParam} END owner_mine,
    CASE WHEN i.type IN ('collection','playlist') THEN (SELECT COUNT(*) FROM collection_items ci WHERE ci.collection_id = i.id)
         WHEN i.type IN ('show','season','artist','album','audiobook','podcast') THEN (SELECT COUNT(*) FROM items c WHERE c.parent_id = i.id) ELSE 0 END child_count,
    CASE WHEN i.type = 'show' THEN (SELECT COUNT(*) FROM items e LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = ${userParam} WHERE e.grandparent_id = i.id AND e.type = 'episode' AND COALESCE(eu.played, 0) = 0)
         WHEN i.type = 'season' THEN (SELECT COUNT(*) FROM items e LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = ${userParam} WHERE e.parent_id = i.id AND e.type = 'episode' AND COALESCE(eu.played, 0) = 0)
         ELSE NULL END unplayed,
    CASE WHEN i.type IN ('movie','episode','video') THEN (SELECT json_array(m.width, m.height, m.hdr, json_extract(m.video_range, '$.hdrFormat'), instr(m.audio, '"atmos":true') > 0,
        m.video_codec, (SELECT json_array(json_extract(a.value, '$.codec'), json_extract(a.value, '$.profile'), json_extract(a.value, '$.channels'), json_extract(a.value, '$.dtsX'))
          FROM json_each(m.audio) a ORDER BY COALESCE(json_extract(a.value, '$.channels'), 0) DESC LIMIT 1), m.edition)
      FROM media m WHERE m.item_id = i.id ORDER BY COALESCE(m.height, 0) DESC LIMIT 1) END q_media`;

/** The joins every item query uses: parent/grandparent (art, titles), the viewer's user data (`ud`) and watchlist (`wl`). Binds the user id twice. */
const JOINS = (userParam = '?') => `
  FROM items i
  LEFT JOIN items p ON p.id = i.parent_id
  LEFT JOIN items g ON g.id = i.grandparent_id
  LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ${userParam}
  LEFT JOIN watchlist wl ON wl.item_id = i.id AND wl.user_id = ${userParam}`;

/**
 * Only the joins a filter/sort actually references. SQLite doesn't drop an unused LEFT JOIN here, so counting or
 * paging a 20k-title library probed user_data and the watchlist once per title for nothing (30+ ms per query).
 */
function neededJoins(sql: string, user: User): { sql: string; params: Param[] } {
  const parts = ['FROM items i'];
  const params: Param[] = [];
  if (/\bp\./.test(sql)) parts.push('LEFT JOIN items p ON p.id = i.parent_id');
  if (/\bg\./.test(sql)) parts.push('LEFT JOIN items g ON g.id = i.grandparent_id');
  if (/\bud\./.test(sql)) {
    parts.push('LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?');
    params.push(user.id);
  }
  if (/\bwl\./.test(sql)) {
    parts.push('LEFT JOIN watchlist wl ON wl.item_id = i.id AND wl.user_id = ?');
    params.push(user.id);
  }
  return { sql: parts.join(' '), params };
}

/** COUNT(*) of items matching a WHERE (same joins rule as paging). */
function countWhere(user: User, whereSql: string, params: Param[]): number {
  const j = neededJoins(whereSql, user);
  return db.get<{ n: number }>(`SELECT COUNT(*) n ${j.sql} WHERE ${whereSql}`, ...j.params, ...params)!.n;
}

/** ORDER BY terms with the title tie-break, unless the sort already ends on it (a repeated term defeats the index). */
const orderBy = (terms: string[], dir: string) => [...terms.map((t) => `${t} ${dir}`), ...(terms[terms.length - 1] === 'i.sort_title' ? [] : ['i.sort_title'])].join(', ');

const SELECT = (userParam = '?') => `${SELECT_COLS(userParam)}${JOINS(userParam)}`;

/**
 * Paged item queries run in two steps: first the matching ids (filter + sort + LIMIT, with only the joins the
 * filter needs), then the full rows for just that page. SQLite computes every selected column, including the
 * child/unplayed count subqueries, for each row it sorts, so a one-step `ORDER BY … LIMIT 20` over a big library
 * ran those subqueries for every title instead of for the 20 it returned.
 */
function pagedRows(user: User, whereSql: string, params: Param[], tail: string, tailParams: Param[] = []): Row[] {
  const j = neededJoins(`${whereSql} ${tail}`, user);
  const ids = db.all<{ id: string }>(`SELECT i.id ${j.sql} WHERE ${whereSql} ${tail}`, ...j.params, ...params, ...tailParams).map((r) => r.id);
  return rowsByIds(user, ids);
}

/** Full item rows (SELECT columns) for ids, in the given order. Callers have already applied access rules. */
function rowsByIds(user: User, ids: string[]): Row[] {
  if (!ids.length) return [];
  const byId = new Map<string, Row>();
  for (let k = 0; k < ids.length; k += 400) {
    const chunk = ids.slice(k, k + 400);
    for (const r of db.all(`${SELECT()} WHERE i.id IN (${chunk.map(() => '?').join(',')})`, ...userParams(user), ...chunk)) byId.set(r.id, r);
  }
  return visibleChildCounts(user, ids.map((id) => byId.get(id)).filter((r): r is Row => !!r));
}

/**
 * Collections and playlists count only the titles this viewer may see (a Kids profile was told "5 items" and shown 2,
 * which also gave away how many restricted titles there are).
 */
function visibleChildCounts(user: User, rows: Row[]): Row[] {
  const lists = rows.filter((r) => r.type === 'collection' || r.type === 'playlist');
  if (!lists.length) return rows;
  const ctx = { access: accessClause(user, 'i'), enforced: getEnforced(user.id) };
  for (const r of lists) {
    const m = memberWhere(user, r, ctx);
    r.child_count = db.get<{ n: number }>(`SELECT COUNT(*) n FROM collection_items ci JOIN items i ON i.id = ci.item_id WHERE ci.collection_id = ? AND ${m.sql}`, r.id, ...m.params)?.n ?? r.child_count;
  }
  return rows;
}

/**
 * Which members of a collection or playlist (`list`, an items row) a viewer gets, as SQL on the member alias `i`:
 * what they may see (library access, rating limit); for someone else's (shared) playlist also the DJ restrictions an
 * admin enforces for the viewer (clean only, excluded genres/artists…), which are what really protect a kids' profile
 * since music is rarely rated. Owners see their own plain list filtered by access only; their generated lists (Made
 * for you, Liked Songs) also by the restrictions enforced for them.
 */
function memberWhere(user: User, list: Row, ctx?: { access: { sql: string; params: Param[] }; enforced: DjRules }): { sql: string; params: Param[] } {
  const a = ctx?.access ?? accessClause(user, 'i');
  // Generated playlists (Liked Songs included) are filtered for their owner too: a song liked or picked before an
  // admin restriction must not stay playable through them.
  if (list.type !== 'playlist' || (list.owner_id === user.id && !list.generated)) return a;
  const enforced = ctx?.enforced ?? getEnforced(user.id);
  if (rulesEmpty(enforced)) return a;
  const w = ruleSetWhere(user, enforced);
  // The restrictions are about songs; other members (videos…) are covered by the access clause.
  return { sql: `${a.sql} AND (i.type <> 'track' OR (${w.where.join(' AND ')}))`, params: [...a.params, ...w.params] };
}

/** SELECT() binds the viewer's id this many times, before any other parameter. */
const userParams = (user: User): Param[] => [user.id, user.id, user.id, user.id, user.id];

function userData(r: Row): UserItemData {
  const ud: UserItemData = {
    played: !!r.u_played,
    playCount: r.u_play_count ?? 0,
    positionMs: r.u_position ?? 0,
    favorite: !!r.u_favorite,
    lastPlayedAt: r.u_last ?? null,
    rating: r.u_rating ?? null,
    inWatchlist: r.u_watchlist != null,
    notInterested: !!r.u_not_interested,
  };
  if (r.unplayed !== null && r.unplayed !== undefined) {
    ud.unplayedCount = r.unplayed;
    ud.played = r.unplayed === 0 && r.child_count > 0;
  }
  return ud;
}

/** Generated playlists keep an English title in `items.title`; clients show this translation key instead. */
const GENERATED_TITLE_KEYS: Record<string, string> = {
  liked: 'music.liked.title',
  'discover-weekly': 'music.made.discoverWeekly',
  'on-repeat': 'music.made.onRepeat',
  'christmas-mix': 'music.made.christmasMix',
  'new-on-server': 'music.made.newOnServer',
  'new-releases-songs': 'music.made.newReleasesSongs',
};

/**
 * The translation key (and its values) of a generated playlist's title. Newly added still sends the server name:
 * older apps translate the same key as "New on {server}". A genre mix: a special one (Latino, Romanian …) has a key of its
 * own, a big genre's is "{name} Mix" with the genre's name; older apps show the English title instead. A chart: "Top 100
 * {country}" with the country's English name, or "Top Worldwide" (charts.ts chartTitle).
 */
/** `otherOwner`: the owner's name when the viewer is someone else (their Liked Songs reads "<name>'s Liked Songs"). */
function generatedTitle(kind: string, otherOwner?: string | null): Pick<Item, 'titleKey' | 'titleVars'> {
  if (kind === 'liked' && otherOwner) return { titleKey: 'music.liked.ofUser', titleVars: { name: otherOwner } };
  const mix = /^daily-mix-(\d)$/.exec(kind);
  if (mix) return { titleKey: 'music.made.dailyMix', titleVars: { n: mix[1] } };
  const genre = genreMixTitle(kind);
  if (genre) return genre.vars ? { titleKey: genre.key, titleVars: genre.vars } : { titleKey: genre.key };
  const chart = chartKeyOf(kind);
  if (chart) return chartTitle(chart);
  if (kind === 'new-on-server') return { titleKey: GENERATED_TITLE_KEYS[kind], titleVars: { server: getBranding().serverName } };
  return GENERATED_TITLE_KEYS[kind] ? { titleKey: GENERATED_TITLE_KEYS[kind] } : {};
}

const VIDEO_CODECS: Record<string, string> = { hevc: 'HEVC', h265: 'HEVC', h264: 'H.264', avc: 'H.264', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1' };
const AUDIO_CODECS: Record<string, string> = { truehd: 'TrueHD', eac3: 'DD+', ac3: 'DD', aac: 'AAC', flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', alac: 'ALAC' };

/** Badge text for an audio track: "TrueHD", "DTS-HD MA", "DTS:X", "DD+", "PCM"… Pure. */
export function audioLabel(codec: string | null | undefined, profile?: string | null, dtsX?: boolean | number | null): string | null {
  const c = (codec ?? '').toLowerCase();
  if (!c) return null;
  if (c === 'dts') return dtsX ? 'DTS:X' : /\bMA\b|Master/i.test(profile ?? '') ? 'DTS-HD MA' : /HRA|High Res/i.test(profile ?? '') ? 'DTS-HD HRA' : 'DTS';
  if (c.startsWith('pcm')) return 'PCM';
  return AUDIO_CODECS[c] ?? c.toUpperCase().slice(0, 8);
}

/** "7.1", "5.1", "2.0" from a channel count. Pure. */
export const channelLabel = (n: number | null | undefined): string | null => (!n || n < 1 ? null : n === 8 ? '7.1' : n === 6 ? '5.1' : n === 7 ? '6.1' : n <= 2 ? `${n}.0` : `${n}ch`);

/**
 * The best file's quality from the q_media column ([width, height, hdr, hdrFormat, atmos, videoCodec,
 * [audioCodec, audioProfile, channels, dtsX], edition]); nothing without a file.
 */
export function qualityOf(q: string | null | undefined): Pick<Item, 'quality'> {
  type Audio = [string | null, string | null, number | null, number | boolean | null] | null;
  const a = q ? parseJson<[number | null, number | null, number | null, string | null, number | null, string | null, Audio | string, string | null] | null>(q, null) : null;
  if (!a) return {};
  const [w, h, hdr, fmt, atmos, vcodec, audioRaw, edition] = a;
  const height = h ?? 0;
  const width = w ?? 0;
  const res = height >= 1600 || width >= 3200 ? '4K' : height >= 1000 || width >= 1800 ? '1080p' : height >= 700 || width >= 1200 ? '720p' : height || width ? 'SD' : null;
  const range = fmt === 'dolbyvision' ? 'dv' : hdr || (fmt && fmt !== 'sdr') ? 'hdr' : null;
  // json_array nests a sub-select's JSON as text on some SQLite builds.
  const audio: Audio = typeof audioRaw === 'string' ? parseJson<Audio>(audioRaw, null) : (audioRaw ?? null);
  const vc = (vcodec ?? '').toLowerCase();
  return {
    quality: {
      res, hdr: range, atmos: !!atmos,
      videoCodec: vc ? VIDEO_CODECS[vc] ?? vc.toUpperCase().slice(0, 8) : null,
      audioCodec: audio ? audioLabel(audio[0], audio[1], audio[3]) : null,
      channels: audio ? channelLabel(audio[2]) : null,
      edition: edition || null,
    },
  };
}

export function rowToItem(r: Row): Item {
  const isEpisodeLike = r.type === 'episode' || r.type === 'track' || r.type === 'bookpart' || r.type === 'podcastepisode';
  const isSeason = r.type === 'season';
  const extra = parseJson<Record<string, unknown>>(r.extra, {});
  // Drawn from a video frame when no artwork was found (tasks.ts episode-thumbnails); real artwork always wins.
  const fb = (extra.fallbackArt ?? null) as { poster?: string; backdrop?: string } | null;
  const poster = r.poster ?? (isSeason ? r.p_poster : null) ?? (isEpisodeLike ? (r.type === 'episode' ? r.g_poster ?? r.p_poster : r.p_poster) : null) ?? fb?.poster ?? null;
  const backdrop = r.backdrop ?? r.p_backdrop ?? r.g_backdrop ?? fb?.backdrop ?? null;
  return {
    id: r.id,
    libraryId: r.library_id,
    type: r.type,
    title: r.type === 'playlist' && r.generated === 'liked' && !r.owner_mine && r.owner_name ? `${r.owner_name}'s ${r.title}` : r.title,
    sortTitle: r.sort_title,
    originalTitle: r.original_title ?? null,
    year: r.year ?? null,
    overview: r.overview ?? null,
    tagline: r.tagline ?? null,
    communityRating: r.community_rating ?? null,
    contentRating: r.content_rating ?? r.p_rating ?? r.g_rating ?? null,
    durationMs: r.duration_ms ?? null,
    genres: parseJson<string[]>(r.genres, []),
    studios: parseJson<string[]>(r.studios, []),
    // Cast & crew is detail-only (getItem): lists (Home rows, library pages, search…) left it at a third of their payload
    // and no list view shows it.
    posterUrl: imageUrl(poster),
    backdropUrl: imageUrl(backdrop),
    logoUrl: imageUrl(r.logo ?? r.p_logo ?? r.g_logo ?? null),
    thumbUrl: imageUrl(r.thumb ?? (r.type === 'episode' ? null : r.backdrop) ?? null),
    parentId: r.parent_id ?? null,
    grandparentId: r.grandparent_id ?? null,
    parentTitle: r.p_title ?? (extra.parentTitle as string) ?? null,
    grandparentTitle: r.g_title ?? null,
    index: r.idx ?? null,
    parentIndex: r.parent_idx ?? null,
    childCount: r.child_count ?? 0,
    addedAt: r.added_at,
    releaseDate: r.release_date ?? null,
    externalIds: parseJson(r.external_ids, {}),
    userData: userData(r),
    trailerUrl: r.trailer_url ?? null,
    ...themeCounts(extra.themes),
    ...(r.type === 'playlist' ? { shared: !!r.shared, generated: r.generated ?? null, playlistKind: (r.playlist_kind as PlaylistKind | null) ?? null, ownerName: r.owner_name ?? null, mine: !!r.owner_mine, ...(r.generated ? generatedTitle(r.generated, r.owner_mine ? null : r.owner_name) : {}) } : {}),
    ...(r.smart ? { smart: parseJson(r.smart, null) } : {}),
    ...((extra as any).series ? { series: (extra as any).series } : {}),
    ...((extra as any).extraType ? { extraType: (extra as any).extraType } : {}),
    ...((extra as any).replayGain ? { replayGain: (extra as any).replayGain } : {}),
    ...(!(extra as any).series && r.provider_meta && r.provider_meta !== '{}' && parseJson<any>(r.provider_meta, {}).series ? { series: parseJson<any>(r.provider_meta, {}).series } : {}),
    ...(r.ratings ? { ratings: parseJson(r.ratings, null) } : {}),
    ...qualityOf(r.q_media),
    ...(typeof extra.originalLanguage === 'string' ? { originalLanguage: extra.originalLanguage } : {}),
    ...(Array.isArray(extra.companies) ? { companies: (extra.companies as { id: string; name: string; kind: 'studio' | 'network'; logo: string | null }[]).map((c) => ({ id: c.id, name: c.name, kind: c.kind, logoUrl: imageUrl(c.logo) })) } : {}),
    ...ratingPoster(r),
    ...(r.type === 'album' || r.type === 'track' ? { occasion: (r.occasion ?? null) as Item['occasion'] } : {}),
    ...(r.type === 'album' || r.type === 'track' ? musicInfo(r, extra) : {}),
    ...(r.type === 'video' && (extra as any).musicVideo?.artist ? { musicVideo: { artist: String((extra as any).musicVideo.artist), album: (extra as any).musicVideo.album ?? null } } : {}),
    ...(r.type === 'show' ? { episodeOrder: (extra as any).episodeOrder === 'dvd' || (extra as any).episodeOrder === 'absolute' ? (extra as any).episodeOrder : 'aired' } : {}),
  };
}

/** Image ids already registered by this process (rating posters), so lists don't write a row per item per request. */
const posterIds = new Set<string>();

/**
 * Poster with rating badges from the admin's poster service (ServerSettings.ratingPosters): the URL (which usually
 * holds the service's key) is registered as a server image, so clients only ever see /api/v1/images/<id>.
 */
function ratingPoster(r: Row): { ratingPosterUrl?: string } {
  if (r.type !== 'movie' && r.type !== 'show') return {};
  const rp = getSettings().ratingPosters;
  const t = rp?.urlTemplate;
  if (!t || !(rp.home || rp.search || rp.detail)) return {};
  const ids = parseJson<Record<string, string>>(r.external_ids, {});
  if ((t.includes('{imdb}') && !ids.imdb) || (t.includes('{tmdb}') && !ids.tmdb)) return {};
  const url = t.replaceAll('{imdb}', encodeURIComponent(ids.imdb ?? '')).replaceAll('{tmdb}', encodeURIComponent(ids.tmdb ?? '')).replaceAll('{type}', r.type === 'show' ? 'tv' : 'movie');
  const id = stableId('img', url);
  if (!posterIds.has(id)) {
    registerImage(url);
    posterIds.add(id);
  }
  return { ratingPosterUrl: imageUrl(id)! };
}

/** A title's original language; episodes and seasons use their show's. null when TMDB never said. */
export function originalLanguageOf(item: Pick<Item, 'type' | 'originalLanguage' | 'parentId' | 'grandparentId'>): string | null {
  if (item.originalLanguage) return item.originalLanguage;
  const showId = item.type === 'episode' ? item.grandparentId : item.type === 'season' ? item.parentId : null;
  if (!showId) return null;
  const row = db.get<{ extra: string }>('SELECT extra FROM items WHERE id = ?', showId);
  const lang = parseJson<Record<string, unknown>>(row?.extra, {}).originalLanguage;
  return typeof lang === 'string' ? lang : null;
}

export function mediaRowToSource(m: Row): MediaSource {
  return {
    id: m.id,
    container: m.container,
    durationMs: m.duration_ms ?? 0,
    size: m.size ?? 0,
    bitrate: m.bitrate,
    width: m.width,
    height: m.height,
    videoCodec: m.video_codec,
    resolutionLabel: resolutionLabel(m.width, m.height),
    hdr: !!m.hdr,
    videoRange: parseJson<VideoRangeInfo | null>(m.video_range, null),
    audioStreams: parseJson(m.audio, []),
    subtitleStreams: parseJson<(SubtitleStream & { path?: string })[]>(m.subs, []).map(({ path, ...s }) => (path ? { ...s, key: subtitleKey(path) } : s)),
    remote: !m.path && !!m.remote_url,
    edition: m.edition ?? null,
  };
}

/* ----------------------------- queries ----------------------------- */

const SORTS: Record<ItemSort, string[]> = {
  title: ['i.sort_title'],
  addedAt: ['i.added_at'],
  year: ['COALESCE(i.year, 0)'],
  releaseDate: ["COALESCE(i.release_date, '')"],
  rating: ['COALESCE(i.community_rating, 0)'],
  // A show was last played when one of its episodes was (it has no plays of its own). Binds the viewer's id.
  lastPlayed: ["COALESCE(CASE WHEN i.type = 'show' THEN (SELECT MAX(eu.last_played_at) FROM items e JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = ? WHERE e.grandparent_id = i.id) ELSE ud.last_played_at END, '')"],
  random: ['RANDOM()'],
  index: ['COALESCE(i.parent_idx, 0)', 'COALESCE(i.idx, 0)'],
  // Music videos by artist (then title); anything without one sorts by its title among them.
  artist: ["lower(COALESCE(json_extract(i.extra, '$.musicVideo.artist'), i.sort_title))", 'COALESCE(i.year, 0)'],
};

/** `extra`: one more caller-built condition (bound params only) ANDed with every rule below, e.g. for filters ItemQuery lacks. `extra.orderBy` is a full ORDER BY body (column terms only, no parameters) that replaces the computed order. */
export function queryItems(user: User, q: ItemQuery, extra?: { where: string; params: Param[]; orderBy?: string }): Paged<Item> {
  const a = accessClause(user, 'i', { libraryId: q.libraryId });
  const where: string[] = [a.sql];
  const params: Param[] = [...userParams(user), ...a.params];
  const limit = toInt(q.limit, 50, 1, 500);
  const offset = toInt(q.offset, 0, 0);
  if (q.libraryId) {
    where.push('i.library_id = ?');
    params.push(q.libraryId);
  }
  if (q.parentId) {
    where.push('i.parent_id = ?');
    params.push(q.parentId);
  }
  if (q.ancestorId) {
    where.push('(i.parent_id = ? OR i.grandparent_id = ?)');
    params.push(q.ancestorId, q.ancestorId);
  }
  const types = q.type ? String(q.type).split(',').map((s) => s.trim()).filter(Boolean) : [];
  if (types.length) {
    where.push(`i.type IN (${types.map(() => '?').join(',')})`);
    params.push(...types);
  } else if (!q.parentId && !q.ancestorId && !q.search) {
    // Library browsing defaults to top-level items.
    where.push("i.type IN ('movie','show','artist','photo','video','album','audiobook','podcast')");
    if (q.libraryId) {
      const lib = db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', q.libraryId);
      if (lib?.type === 'music') where.push("i.type = 'artist'");
    }
  }
  // Extras (videos attached to a movie/show) only appear via their owner (GET /items/:id/extras).
  // (Redundant when the requested types exclude videos; leaving it out keeps the indexed browse queries covering.)
  if (!q.parentId && (!types.length || types.includes('video'))) where.push("NOT (i.type = 'video' AND i.parent_id IS NOT NULL)");
  if (q.genre) {
    where.push('EXISTS (SELECT 1 FROM json_each(i.genres) WHERE json_each.value = ?)');
    params.push(q.genre);
  }
  if (q.year) {
    where.push('i.year = ?');
    params.push(Number(q.year));
  }
  if (q.search) {
    where.push("(i.title LIKE ? ESCAPE '\\' OR i.original_title LIKE ? ESCAPE '\\')");
    params.push(`%${likeText(q.search)}%`, `%${likeText(q.search)}%`);
  }
  if (q.series) {
    where.push("json_extract(i.extra, '$.series.name') = ?");
    params.push(String(q.series));
  }
  if (q.letter) {
    if (q.letter === '#') where.push("substr(i.sort_title,1,1) NOT BETWEEN 'a' AND 'z'");
    else {
      where.push('substr(i.sort_title,1,1) = ?');
      params.push(q.letter.toLowerCase().slice(0, 1));
    }
  }
  // `ud.x = 1` (not COALESCE(ud.x,0) = 1, same rows) lets SQLite start from the viewer's user_data rows.
  // A show is watched when all its episodes are (marking it watched marks them; it has no state of its own).
  if (q.played !== undefined) {
    const showDone = `(EXISTS (SELECT 1 FROM items e WHERE e.grandparent_id = i.id AND e.type = 'episode') AND NOT EXISTS (SELECT 1 FROM items e
      LEFT JOIN user_data eu ON eu.item_id = e.id AND eu.user_id = ? WHERE e.grandparent_id = i.id AND e.type = 'episode' AND COALESCE(eu.played, 0) = 0))`;
    where.push(String(q.played) === 'true' ? `(CASE WHEN i.type = 'show' THEN ${showDone} ELSE ud.played = 1 END)` : `(CASE WHEN i.type = 'show' THEN NOT ${showDone} ELSE COALESCE(ud.played,0) = 0 END)`);
    params.push(user.id);
  }
  if (q.favorite !== undefined && String(q.favorite) === 'true') where.push('ud.favorite = 1');
  if (extra) {
    where.push(`(${extra.where})`);
    params.push(...extra.params);
  }
  // Own keys only: `sort=constructor` must not pick up Object.prototype members.
  let sort = (q.sort && Object.hasOwn(SORTS, q.sort) ? SORTS[q.sort as ItemSort] : null) ?? (q.parentId || q.ancestorId ? SORTS.index : SORTS.title);
  if (q.series && !q.sort) sort = ["COALESCE(json_extract(i.extra, '$.series.index'), 9999)", 'i.year'];
  // Across several parents (an artist's albums, a show's seasons), keep each parent's children together.
  if (q.ancestorId && sort === SORTS.index) {
    sort = ['(SELECT COALESCE(x.year, 0) FROM items x WHERE x.id = i.parent_id)', '(SELECT x.sort_title FROM items x WHERE x.id = i.parent_id)', ...SORTS.index];
  }
  const dir = q.order === 'desc' ? 'DESC' : q.order === 'asc' ? 'ASC' : q.sort === 'addedAt' || q.sort === 'rating' || q.sort === 'lastPlayed' ? 'DESC' : 'ASC';
  const whereParams = params.slice(userParams(user).length);
  const total = countWhere(user, where.join(' AND '), whereParams);
  // A seeded shuffle: pages of one "Random" list agree (RANDOM() reshuffled every page: repeats and gaps).
  const seed = Number(q.seed);
  if (!extra?.orderBy && sort === SORTS.random && q.seed !== undefined && Number.isFinite(seed)) sort = ['mm_shuffle(i.id, ?)'];
  const sortParams: Param[] = extra?.orderBy ? [] : sort === SORTS.lastPlayed ? [user.id] : sort[0] === 'mm_shuffle(i.id, ?)' ? [Math.trunc(seed)] : [];
  const order = extra?.orderBy ?? orderBy(sort, dir);
  const rows = offset >= total ? [] : pagedRows(user, where.join(' AND '), whereParams, `ORDER BY ${order} LIMIT ? OFFSET ?`, [...sortParams, limit, offset]);
  return { items: rows.map(rowToItem), total, limit, offset };
}

/** Paged query with a caller-built WHERE (values must be bound params). Used by smart lists. */
export function queryWhere(user: User, whereSql: string, params: Param[], sort: ItemSort, order: 'asc' | 'desc', limit: number, offset: number, maxTotal: number | null = null): Paged<Item> {
  const a = accessClause(user);
  const where = `${a.sql} AND (${whereSql})`;
  let total = countWhere(user, where, [...a.params, ...params]);
  if (maxTotal) total = Math.min(total, maxTotal);
  const lim = Math.max(0, Math.min(limit, total - offset));
  if (lim <= 0) return { items: [], total, limit, offset };
  const s = (Object.hasOwn(SORTS, sort) ? SORTS[sort] : null) ?? SORTS.title;
  const dir = order === 'desc' ? 'DESC' : 'ASC';
  const rows = pagedRows(user, where, [...a.params, ...params], `ORDER BY ${orderBy(s, dir)} LIMIT ? OFFSET ?`, [...(s === SORTS.lastPlayed ? [user.id] : []), lim, offset]);
  return { items: rows.map(rowToItem), total, limit, offset };
}

/** Items matching a caller-built WHERE (bound params only), with access rules applied. `ud` and `wl` are the viewer's user data / watchlist rows. */
export function selectItems(user: User, whereSql: string, params: Param[], tail = ''): Item[] {
  const a = accessClause(user);
  // Sorted/limited selections fetch ids first (see pagedRows); unbounded ones are loaded in one go.
  if (/\bLIMIT\b/i.test(tail)) return pagedRows(user, `${a.sql} AND (${whereSql})`, [...a.params, ...params], tail).map(rowToItem);
  return visibleChildCounts(user, db.all(`${SELECT()} WHERE ${a.sql} AND (${whereSql}) ${tail}`, ...userParams(user), ...a.params, ...params)).map(rowToItem);
}

/** Items by id, in the given order (unknown or hidden ids are skipped). */
export function itemsByIds(user: User, ids: string[]): Item[] {
  if (!ids.length) return [];
  const out = new Map<string, Item>();
  // One JSON parameter, not a `?` per id: one prepared statement whatever the number of ids (each length made its own,
  // kept for as long as the server runs).
  for (const it of selectItems(user, 'i.id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)])) out.set(it.id, it);
  return ids.map((id) => out.get(id)).filter((x): x is Item => !!x);
}

/** Release facts (albums) and the tagged artist string (tracks); credits are attached separately (withCredits). */
/** Theme songs / videos found in the title's folder (the scanner keeps their paths in extra.themes). */
function themeCounts(t: unknown): Pick<Item, 'themes'> {
  const songs = Array.isArray((t as any)?.songs) ? (t as any).songs.length : 0;
  const videos = Array.isArray((t as any)?.videos) ? (t as any).videos.length : 0;
  return songs || videos ? { themes: { songs, videos } } : {};
}

function musicInfo(r: Row, extra: Record<string, any>): Pick<Item, 'music'> {
  const pm = r.provider_meta && r.provider_meta !== '{}' ? parseJson<Record<string, any>>(r.provider_meta, {}) : {};
  if (r.type === 'album') {
    const m = extra.music ?? {};
    const mb = pm.mb ?? {};
    const music: MusicInfo = {
      releaseTypes: m.releaseTypes?.length ? m.releaseTypes : mb.types ?? [],
      releaseStatus: m.releaseStatus ?? mb.status ?? null,
      originalYear: m.originalYear ?? mb.firstYear ?? null,
      originalDate: m.originalDate ?? mb.firstDate ?? null,
      label: m.label ?? mb.label ?? pm.deezer?.label ?? null,
      catalogNumber: m.catalogNumber ?? mb.catalogNumber ?? null,
      barcode: m.barcode ?? mb.barcode ?? null,
      compilation: !!(m.compilation || (mb.types ?? []).includes('compilation')),
      advisory: m.advisory ?? pm.deezer?.advisory ?? null,
      ...(m.discTitles ? { discTitles: m.discTitles } : {}),
    };
    return { music };
  }
  const advisory: 'explicit' | 'clean' | null = extra.advisory ?? pm.advisory ?? null;
  return { music: { displayArtist: extra.tags?.artist || pm.identified?.artist || null, ...(pm.identified ? { identified: true } : {}), ...(advisory ? { advisory } : {}) } };
}

/** Attach multi-artist credits to the tracks of a list (one query). */
export function withCredits(items: Item[]): Item[] {
  const ids = items.filter((i) => i.type === 'track').map((i) => i.id);
  if (!ids.length) return items;
  const map = creditsFor(ids);
  for (const it of items) {
    const c = map.get(it.id);
    if (c?.length) it.music = { ...(it.music ?? {}), credits: c };
  }
  return items;
}

export function getItem(user: User, id: string, withMedia = true): Item {
  const a = accessClause(user, 'i');
  const raw = db.get(`${SELECT()} WHERE i.id = ? AND ${a.sql}`, ...userParams(user), id, ...a.params);
  if (!raw) throw notFound('Item not found');
  const [row] = visibleChildCounts(user, [raw]);
  const item = rowToItem(row);
  item.people = parseJson<Person[]>(row.people, []);
  if (item.type === 'track') withCredits([item]);
  if (item.smart && smartHooks.evaluate) item.childCount = smartHooks.evaluate(user, item.smart, 1, 0).total;
  if (withMedia) {
    const mediaRows = db.all('SELECT * FROM media WHERE item_id = ? ORDER BY COALESCE(width,0) DESC', id);
    item.media = mediaRows.map(mediaRowToSource);
    item.markers = parseJson<Marker[]>(row.markers, []);
    item.lockedFields = parseJson<string[]>(row.locked_fields, []);
    const chRow = mediaRows.find((m) => m.chapters && m.chapters !== '[]');
    if (chRow) item.chapters = parseJson<Chapter[]>(chRow.chapters, []);
    // Built-in metadata providers: Audnexus chapters (audiobooks), fanart.tv/TheAudioDB extra art, artist facts.
    const pm = parseJson<{ chapters?: Chapter[]; art?: Record<string, string>; artistInfo?: Item['artistInfo'] }>(row.provider_meta, {});
    if (!item.chapters?.length && pm.chapters?.length && item.type === 'audiobook') item.chapters = pm.chapters;
    if (pm.art && Object.keys(pm.art).length) item.extraArt = { clearArtUrl: imageUrl(pm.art.clearart), discArtUrl: imageUrl(pm.art.discart), bannerUrl: imageUrl(pm.art.banner) };
    if (pm.artistInfo && item.type === 'artist') item.artistInfo = pm.artistInfo;
    if (item.musicVideo) {
      const mv = parseJson<{ musicVideo?: MusicVideoExtra }>(row.extra, {}).musicVideo;
      item.musicVideo.artistId = mv ? artistIdFor(user, mv) : null;
    }
    if (item.type === 'show' || item.type === 'season') {
      // Aggregate duration hint for containers.
      item.media = [];
    }
  }
  return item;
}

/** Set by services/smart.ts (avoids a circular import). */
export const smartHooks: { evaluate?: (user: User, filter: any, limit: number, offset: number) => Paged<Item> } = {};
/** Told when a playlist's members, order or name change (its automatic cover is redrawn: music/autoCovers.ts). */
export const playlistHooks: { changed?: (id: string) => void; removedCover?: (imageId: string) => void } = {};

/** Delete a playlist (its members go with it); a drawn cover nothing else shows is removed too. */
export function deletePlaylistRow(id: string, ownerId?: string): boolean {
  const poster = db.get<{ poster: string | null }>("SELECT poster FROM items WHERE id = ? AND type = 'playlist'", id)?.poster ?? null;
  const gone = ownerId ? db.run('DELETE FROM items WHERE id = ? AND owner_id = ?', id, ownerId).changes : db.run('DELETE FROM items WHERE id = ?', id).changes;
  if (gone && poster) playlistHooks.removedCover?.(poster);
  return !!gone;
}

export function getChildren(user: User, id: string, q: { sort?: ItemSort; order?: 'asc' | 'desc'; limit?: number; offset?: number }): Paged<Item> {
  const parent = assertCanSee(user, id);
  const limit = toInt(q.limit, 500, 1, 2000);
  const offset = toInt(q.offset, 0, 0);
  if (parent.smart && smartHooks.evaluate) return smartHooks.evaluate(user, parseJson(parent.smart, null), limit, offset);
  if (parent.type === 'collection' || parent.type === 'playlist') {
    const a = memberWhere(user, parent);
    const rows = db.all(
      `${SELECT()} JOIN collection_items ci ON ci.item_id = i.id AND ci.collection_id = ? WHERE ${a.sql} ORDER BY ci.sort, i.sort_title LIMIT ? OFFSET ?`,
      ...userParams(user), id, ...a.params, limit, offset);
    // Count only what the viewer may see: a raw COUNT(*) told them how many hidden titles the collection holds.
    const total = db.get<{ n: number }>(`SELECT COUNT(*) n FROM collection_items ci JOIN items i ON i.id = ci.item_id WHERE ci.collection_id = ? AND ${a.sql}`, id, ...a.params)!.n;
    return { items: withCredits(rows.map(rowToItem)), total, limit, offset };
  }
  const res = queryItems(user, { parentId: id, sort: q.sort ?? 'index', order: q.order, limit, offset, type: undefined });
  if (parent.type === 'album') withCredits(res.items);
  return res;
}

export function similarItems(user: User, id: string, limit = 12): Item[] {
  const row = assertCanSee(user, id);
  const genres = parseJson<string[]>(row.genres, []).slice(0, 6);
  const lim = toInt(limit, 12, 1, 50);
  if (!genres.length) return selectItems(user, 'i.type = ? AND i.id != ?', [row.type, id], `ORDER BY RANDOM() LIMIT ${lim}`);
  // Score by number of shared genres, then rating.
  const score = genres.map(() => '(EXISTS (SELECT 1 FROM json_each(i.genres) WHERE value = ?))').join(' + ');
  return selectItems(user, `i.type = ? AND i.id != ? AND (${score}) > 0`, [row.type, id, ...genres, ...genres],
    `ORDER BY (${score}) DESC, COALESCE(i.community_rating,0) DESC LIMIT ${lim}`);
}

/** Next episode (or track) after `id`. */
export function nextItem(user: User, id: string): Item | null {
  const row = assertCanSee(user, id);
  if (row.type === 'show' || row.type === 'season') {
    // Next up: resume an in-progress episode, else the first unplayed after the last watched, else the first episode.
    const col = row.type === 'show' ? 'grandparent_id' : 'parent_id';
    const order = 'ORDER BY COALESCE(i.parent_idx,0) = 0, COALESCE(i.parent_idx,0), COALESCE(i.idx,0)';
    const inProgress = selectItems(user, `i.${col} = ? AND i.type = 'episode' AND ud.position_ms > 0`, [id], 'ORDER BY ud.last_played_at DESC LIMIT 1');
    if (inProgress[0]) return inProgress[0];
    const last = db.get(`SELECT i.parent_idx, i.idx FROM items i JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ? WHERE i.${col} = ? AND ud.played = 1 ORDER BY COALESCE(i.parent_idx,0) DESC, COALESCE(i.idx,0) DESC LIMIT 1`, user.id, id);
    if (last) {
      const n = selectItems(user, `i.${col} = ? AND i.type = 'episode' AND COALESCE(ud.played,0) = 0 AND (COALESCE(i.parent_idx,0) > ? OR (COALESCE(i.parent_idx,0) = ? AND COALESCE(i.idx,0) > ?))`, [id, last.parent_idx ?? 0, last.parent_idx ?? 0, last.idx ?? 0], `${order} LIMIT 1`);
      if (n[0]) return n[0];
    }
    return selectItems(user, `i.${col} = ? AND i.type = 'episode' AND COALESCE(ud.played,0) = 0`, [id], `${order} LIMIT 1`)[0] ?? null;
  }
  if (row.type === 'episode' && row.grandparent_id) {
    const r = selectItems(user, `i.grandparent_id = ? AND i.type = 'episode' AND (COALESCE(i.parent_idx,0) > ? OR (COALESCE(i.parent_idx,0) = ? AND COALESCE(i.idx,0) > ?))`,
      [row.grandparent_id, row.parent_idx ?? 0, row.parent_idx ?? 0, row.idx ?? 0], 'ORDER BY COALESCE(i.parent_idx,0), COALESCE(i.idx,0) LIMIT 1');
    return r[0] ?? null;
  }
  if (row.type === 'bookpart' && row.parent_id) {
    const r = selectItems(user, `i.parent_id = ? AND i.type = 'bookpart' AND COALESCE(i.idx,0) > ?`, [row.parent_id, row.idx ?? 0], 'ORDER BY COALESCE(i.idx,0) LIMIT 1');
    return r[0] ?? null;
  }
  if (row.type === 'audiobook' || row.type === 'podcast') {
    // Resume where the listener left off, else start at the first part / newest unplayed episode.
    const inProgress = selectItems(user, `i.parent_id = ? AND ud.position_ms > 0`, [id], 'ORDER BY ud.last_played_at DESC LIMIT 1');
    if (inProgress[0]) return inProgress[0];
    const order = row.type === 'audiobook' ? 'ORDER BY COALESCE(i.idx,0)' : "ORDER BY COALESCE(i.release_date,'') DESC";
    return selectItems(user, `i.parent_id = ? AND COALESCE(ud.played,0) = 0`, [id], `${order} LIMIT 1`)[0] ?? null;
  }
  if (row.type === 'track' && row.parent_id) {
    const r = selectItems(user, `i.parent_id = ? AND i.type = 'track' AND (COALESCE(i.parent_idx,0) > ? OR (COALESCE(i.parent_idx,0) = ? AND COALESCE(i.idx,0) > ?))`,
      [row.parent_id, row.parent_idx ?? 0, row.parent_idx ?? 0, row.idx ?? 0], 'ORDER BY COALESCE(i.parent_idx,0), COALESCE(i.idx,0) LIMIT 1');
    return r[0] ?? null;
  }
  return null;
}

/** Genre lists per (library, access rules), valid until an item is added, removed or re-tagged (itemsVersion). */
const genreCache = new Map<string, { v: number; list: string[] }>();

export function genres(user: User, libraryId?: string): string[] {
  const a = accessClause(user);
  // The viewer's id is only bound for their own playlists, which genre lists never include: viewers with the same
  // libraries and rating limit share an entry.
  const key = `${libraryId ?? ''}|${a.sql}|${JSON.stringify(a.params.filter((p) => p !== user.id))}`;
  const v = itemsVersion();
  const hit = genreCache.get(key);
  if (hit && hit.v === v) return [...hit.list];
  const list = genresUncached(a, libraryId);
  if (genreCache.size > 500) genreCache.clear();
  genreCache.set(key, { v, list });
  return [...list];
}

function genresUncached(a: { sql: string; params: Param[] }, libraryId?: string): string[] {
  const rows = db.all<{ value: string }>(
    `SELECT DISTINCT j.value FROM items i, json_each(i.genres) j WHERE ${a.sql} ${libraryId ? 'AND i.library_id = ?' : ''} AND i.type IN ('movie','show','album','artist') ORDER BY j.value`,
    ...a.params, ...(libraryId ? [libraryId] : []));
  return rows.map((r) => r.value);
}

/* ---------------------------- user data ---------------------------- */

function ensureUd(userId: string, itemId: string) {
  db.run('INSERT OR IGNORE INTO user_data (user_id, item_id) VALUES (?, ?)', userId, itemId);
}

function currentUd(user: User, itemId: string): UserItemData {
  return getItem(user, itemId, false).userData;
}

/** A like or other user-data change made outside these setters (the DJ's "love"): tell listeners and open apps. */
export function notifyUserData(user: User, itemId: string): UserItemData {
  bus.emit('userdata.changed', { userId: user.id, itemId });
  return emitUd(user, itemId);
}

function emitUd(user: User, itemId: string): UserItemData {
  const ud = currentUd(user, itemId);
  events.toUser(user.id, { type: 'userdata.updated', itemId, userData: ud });
  return ud;
}

/** Leaf items (playable) under an item, for cascade operations. */
function leafIds(itemId: string, type: string): string[] {
  if (type === 'show' || type === 'artist') return db.all<{ id: string }>("SELECT id FROM items WHERE grandparent_id = ? AND type IN ('episode','track')", itemId).map((r) => r.id);
  if (type === 'season' || type === 'album' || type === 'audiobook' || type === 'podcast') return db.all<{ id: string }>('SELECT id FROM items WHERE parent_id = ?', itemId).map((r) => r.id);
  if (type === 'collection' || type === 'playlist') return db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', itemId).map((r) => r.item_id);
  return [itemId];
}

export function setPlayed(user: User, itemId: string, played: boolean): UserItemData {
  const row = assertCanSee(user, itemId);
  const ids = leafIds(itemId, row.type);
  const now = nowIso();
  db.tx(() => {
    for (const id of ids) {
      ensureUd(user.id, id);
      if (played) db.run('UPDATE user_data SET played = 1, play_count = play_count + 1, position_ms = 0, last_played_at = ? WHERE user_id = ? AND item_id = ?', now, user.id, id);
      else db.run('UPDATE user_data SET played = 0, position_ms = 0 WHERE user_id = ? AND item_id = ?', user.id, id);
    }
  });
  if (played) bus.emit('items.played', { user, itemIds: ids });
  return emitUd(user, itemId);
}

export function setFavorite(user: User, itemId: string, fav: boolean): UserItemData {
  const row = assertCanSee(user, itemId);
  // One transaction: the like and Liked Songs never disagree.
  db.tx(() => {
    ensureUd(user.id, itemId);
    // favorited_at dates the like (Liked Songs order): set when it turns on, kept on a repeat like, cleared on unlike.
    db.run(`UPDATE user_data SET favorited_at = CASE WHEN ? THEN CASE WHEN favorite = 1 AND favorited_at IS NOT NULL THEN favorited_at ELSE ? END END, favorite = ?
            WHERE user_id = ? AND item_id = ?`, fav, nowIso(), fav, user.id, itemId);
    if (row.type === 'track') syncLiked(user.id, itemId, fav);
  });
  bus.emit('userdata.changed', { userId: user.id, itemId });
  return emitUd(user, itemId);
}

export function setRating(user: User, itemId: string, rating: number | null): UserItemData {
  assertCanSee(user, itemId);
  ensureUd(user.id, itemId);
  const r = rating === null ? null : Math.max(0, Math.min(10, Number(rating)));
  db.run('UPDATE user_data SET rating = ? WHERE user_id = ? AND item_id = ?', r, user.id, itemId);
  bus.emit('userdata.changed', { userId: user.id, itemId });
  bus.emit('rating.changed', { user, itemId, rating: r });
  return emitUd(user, itemId);
}

/** Add to / remove from the viewer's watchlist ("My List"). */
export function setWatchlist(user: User, itemId: string, on: boolean): UserItemData {
  assertCanSee(user, itemId);
  if (on) db.run('INSERT OR IGNORE INTO watchlist (user_id, item_id, added_at) VALUES (?, ?, ?)', user.id, itemId, nowIso());
  else db.run('DELETE FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, itemId);
  if (on) {
    // Wanting to watch something overrides an earlier "not interested".
    db.run('UPDATE user_data SET not_interested = 0 WHERE user_id = ? AND item_id = ?', user.id, itemId);
  }
  bus.emit('userdata.changed', { userId: user.id, itemId });
  bus.emit('watchlist.changed', { user, itemId, on });
  return emitUd(user, itemId);
}

/** "Not interested": hides the title from recommendation, because-you-watched and trending rows for this viewer. */
export function setNotInterested(user: User, itemId: string, on: boolean): UserItemData {
  assertCanSee(user, itemId);
  ensureUd(user.id, itemId);
  db.run('UPDATE user_data SET not_interested = ? WHERE user_id = ? AND item_id = ?', on, user.id, itemId);
  if (on) db.run('DELETE FROM watchlist WHERE user_id = ? AND item_id = ?', user.id, itemId);
  bus.emit('userdata.changed', { userId: user.id, itemId });
  return emitUd(user, itemId);
}

/** The viewer's watchlist, newest first. */
export function listWatchlist(user: User, limit = 100, offset = 0): Paged<Item> {
  const lim = toInt(limit, 100, 1, 500);
  const off = toInt(offset, 0, 0);
  const a = accessClause(user);
  const total = db.get<{ n: number }>(`SELECT COUNT(*) n FROM watchlist wl JOIN items i ON i.id = wl.item_id WHERE wl.user_id = ? AND ${a.sql}`, user.id, ...a.params)!.n;
  // Page through the (small, indexed) watchlist first, then load just those items.
  const ids = db.all<{ item_id: string }>(`SELECT wl.item_id FROM watchlist wl JOIN items i ON i.id = wl.item_id WHERE wl.user_id = ? AND ${a.sql} ORDER BY wl.added_at DESC, wl.rowid DESC LIMIT ? OFFSET ?`,
    user.id, ...a.params, lim, off).map((r) => r.item_id);
  return { items: itemsByIds(user, ids), total, limit: lim, offset: off };
}

/**
 * Songs keep no resume point, so a repeat play can't be told from the last one by its position. Per person and song
 * (in memory): a report short of the end marks a play under way, and the next report past 90 % counts it. A play
 * counted before its stop is remembered for a while, so that stop doesn't count it again.
 */
const songPlays = new Map<string, { counted: boolean; at: number }>();
const SONG_PLAYS_MAX = 10_000;
const COUNTED_HOLD_MS = 10 * 60_000;
function noteSongPlay(key: string, counted: boolean) {
  songPlays.delete(key);
  if (songPlays.size >= SONG_PLAYS_MAX) songPlays.delete(songPlays.keys().next().value!);
  songPlays.set(key, { counted, at: Date.now() });
}

/**
 * `newPlay`: a song's report that is a whole play by itself (the app's stop report for a file play, a Subsonic
 * scrobble), so it counts without a report before it.
 */
export function reportProgress(user: User, itemId: string, positionMs: number, durationMs?: number | null, state?: string, opts: { newPlay?: boolean } = {}): UserItemData {
  const row = assertCanSee(user, itemId);
  // Trust the library's duration first: while a transcode is still running the player only knows the length
  // transcoded so far, which would make a mid-film position look finished (and wipe the resume point).
  const dur = row.duration_ms || durationMs || 0;
  const pos = Math.max(0, Math.round(positionMs));
  ensureUd(user.id, itemId);
  const now = nowIso();
  const ud = db.get('SELECT * FROM user_data WHERE user_id = ? AND item_id = ?', user.id, itemId)!;
  const isAudio = row.type === 'track';
  const songKey = `${user.id}\0${itemId}`;
  if (dur > 0 && pos / dur >= 0.9) {
    // Scrobble once per completion.
    const prev = isAudio ? songPlays.get(songKey) : undefined;
    const justCounted = !!prev?.counted && Date.now() - prev.at < COUNTED_HOLD_MS;
    const songPlay = isAudio && ((!!prev && !prev.counted) || (!!opts.newPlay && !justCounted));
    const fresh = ud.position_ms > 0 || !ud.played || songPlay;
    if (isAudio) {
      if (state === 'stopped') songPlays.delete(songKey);
      else if (fresh) noteSongPlay(songKey, true);
    }
    if (fresh || state === 'stopped') {
      db.run('UPDATE user_data SET played = 1, play_count = play_count + ?, position_ms = 0, last_played_at = ? WHERE user_id = ? AND item_id = ?',
        fresh ? 1 : 0, now, user.id, itemId);
      if (fresh) bus.emit('playback.scrobble', { user, itemId });
    }
  } else if (isAudio) {
    if (state === 'stopped') songPlays.delete(songKey);
    else noteSongPlay(songKey, false);
    db.run('UPDATE user_data SET last_played_at = ? WHERE user_id = ? AND item_id = ?', now, user.id, itemId);
  } else if (pos > 30000 || (dur > 0 && pos / dur > 0.02)) {
    db.run('UPDATE user_data SET position_ms = ?, last_played_at = ? WHERE user_id = ? AND item_id = ?', pos, now, user.id, itemId);
  } else {
    db.run('UPDATE user_data SET last_played_at = ? WHERE user_id = ? AND item_id = ?', now, user.id, itemId);
  }
  return state === 'stopped' || state === 'paused' ? emitUd(user, itemId) : currentUd(user, itemId);
}

/* -------------------------- admin editing -------------------------- */

export function updateItem(id: string, req: UpdateItemRequest): void {
  const cur = db.get('SELECT * FROM items WHERE id = ?', id);
  if (!cur) throw notFound('Item not found');
  const patch: Row = { updated_at: nowIso() };
  const locked = new Set(parseJson<string[]>(cur.locked_fields, []));
  const inRange = (what: string, min: number, max: number) => (v: unknown) => {
    if (v == null || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw badRequest(`${what} must be between ${min} and ${max}`);
    return n;
  };
  const map: [keyof UpdateItemRequest, string, (v: any) => any][] = [
    ['title', 'title', String], ['sortTitle', 'sort_title', (v) => String(v).toLowerCase()], ['originalTitle', 'original_title', (v) => v],
    ['year', 'year', inRange('Year', 1800, 2200)], ['overview', 'overview', (v) => v], ['tagline', 'tagline', (v) => v],
    ['contentRating', 'content_rating', (v) => v || null], ['communityRating', 'community_rating', inRange('Rating', 0, 10)],
    ['genres', 'genres', (v) => JSON.stringify(v ?? [])], ['studios', 'studios', (v) => JSON.stringify(v ?? [])],
  ];
  if (req.title !== undefined && (typeof req.title !== 'string' || !req.title.trim())) throw badRequest('Title can\'t be empty');
  if (req.occasion !== undefined) {
    if (req.occasion !== null && req.occasion !== 'christmas' && req.occasion !== 'none') throw badRequest('occasion must be christmas, none or null');
    if (cur.type === 'album' || cur.type === 'track') patch.occasion = req.occasion; // not a locked field: scans never touch it
  }
  for (const [k, col, fn] of map) {
    if (req[k] !== undefined) {
      patch[col] = fn(req[k]);
      locked.add(k);
    }
  }
  if (req.title !== undefined && req.sortTitle === undefined) patch.sort_title = sortTitle(req.title);
  if (req.lockedFields) {
    locked.clear();
    req.lockedFields.forEach((f) => locked.add(f));
  }
  patch.locked_fields = JSON.stringify([...locked]);
  if (req.markers) patch.markers = JSON.stringify(req.markers.filter((m) => m.endMs > m.startMs));
  if (req.episodeOrder !== undefined && cur.type === 'show' && ['aired', 'dvd', 'absolute'].includes(req.episodeOrder)) {
    patch.extra = JSON.stringify({ ...parseJson<Record<string, unknown>>(cur.extra, {}), episodeOrder: req.episodeOrder });
  }
  db.update('items', id, patch);
  // Tracks inherit the album's genres, year, title and occasion (the artist's genres): reload just them, when those changed.
  if (cur.type === 'album' || cur.type === 'artist') invalidateChangedParents(new Map([[id, parentFieldsKey(cur)]]));
  else if (cur.type === 'track') invalidateFeatures([id]);
  // A new rating or genre can forbid the item to someone right away (radio must not wait for the cache to expire).
  invalidateAllowed();
}

/* ------------------------- collections/playlists ------------------- */

/**
 * `kind` (playlists): what it holds; without one it is the kind of `itemIds` (playlistKindForItems), and a playlist
 * created empty takes the kind of what is added first (addToContainer).
 */
export function createContainer(type: 'collection' | 'playlist', title: string, ownerId: string | null, itemIds: string[] = [], overview?: string, viewer?: User, kind?: PlaylistKind | null): string {
  if (typeof title !== 'string' || !title.trim()) throw badRequest('Title required');
  title = title.trim().slice(0, 200);
  if (overview !== undefined && overview !== null && typeof overview !== 'string') throw badRequest('Overview must be text');
  if (kind != null && !isPlaylistKind(kind)) throw badRequest('kind must be music, podcasts, audiobooks or video');
  const id = `${type === 'collection' ? 'c' : 'p'}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const now = nowIso();
  const playlistKind = type === 'playlist' ? kind ?? (Array.isArray(itemIds) ? playlistKindForItems(itemIds) : null) : null;
  db.insert('items', { id, library_id: null, type, title, sort_title: sortTitle(title), overview: overview ?? null, added_at: now, updated_at: now, owner_id: ownerId, playlist_kind: playlistKind });
  addToContainer(id, itemIds, viewer);
  return id;
}

/* ------------------------------ playlist kinds ------------------------------ */

export const isPlaylistKind = (v: unknown): v is PlaylistKind => typeof v === 'string' && (PLAYLIST_KINDS as readonly string[]).includes(v);

/** The kind most of these items have (ties: music, podcasts, audiobooks, video), or null when none of them exists. */
export function playlistKindForItems(itemIds: string[]): PlaylistKind | null {
  const counts = new Map<PlaylistKind, number>();
  for (let i = 0; i < itemIds.length; i += 400) {
    const chunk = itemIds.slice(i, i + 400).filter((x) => typeof x === 'string');
    if (!chunk.length) continue;
    for (const r of db.all<{ type: string; n: number }>(`SELECT type, COUNT(*) n FROM items WHERE id IN (${chunk.map(() => '?').join(',')}) GROUP BY type`, ...chunk)) {
      const k = playlistKindOf(r.type);
      counts.set(k, (counts.get(k) ?? 0) + r.n);
    }
  }
  let best: PlaylistKind | null = null;
  for (const k of PLAYLIST_KINDS) if ((counts.get(k) ?? 0) > (best ? counts.get(best)! : 0)) best = k;
  return best;
}

const KIND_WORDS: Record<PlaylistKind, string> = { music: 'music', podcasts: 'podcasts', audiobooks: 'audiobooks', video: 'movies, shows and videos' };

/**
 * A playlist holds one kind of media: adding something of another kind is refused (the clients only offer playlists of
 * the right kind). A playlist without a kind yet (empty) takes anything; addToContainer then gives it one.
 */
export function assertPlaylistTakes(playlistId: string, itemIds: unknown): void {
  const kind = db.get<{ playlist_kind: string | null }>("SELECT playlist_kind FROM items WHERE id = ? AND type = 'playlist'", playlistId)?.playlist_kind;
  if (!kind || !isPlaylistKind(kind) || !Array.isArray(itemIds)) return;
  const ids = itemIds.filter((x): x is string => typeof x === 'string');
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const other = db.all<{ type: string }>(`SELECT DISTINCT type FROM items WHERE id IN (${chunk.map(() => '?').join(',')})`, ...chunk).map((r) => playlistKindOf(r.type)).find((k) => k !== kind);
    if (other) throw badRequest(`This playlist is for ${KIND_WORDS[kind]}; add ${KIND_WORDS[other]} to a playlist of ${KIND_WORDS[other]}`);
  }
}

/** A smart playlist's kind: the one its `type is …` rules all name, else the kind most of its first matches have. */
export function smartPlaylistKind(user: User, filter: any): PlaylistKind | null {
  const types = Array.isArray(filter?.rules) ? filter.rules.filter((r: any) => r?.field === 'type' && r?.op === 'is').map((r: any) => playlistKindOf(String(r.value))) : [];
  if (types.length && types.every((k: PlaylistKind) => k === types[0]) && (filter.match === 'all' || types.length === filter.rules.length)) return types[0];
  if (!smartHooks.evaluate) return null;
  return playlistKindForItems(smartHooks.evaluate(user, filter, 100, 0).items.map((i) => i.id));
}

/** Smart playlists listed before they had a kind (made before kinds existed) get theirs, worked out once and kept. */
function resolvePlaylistKinds(user: User, items: Item[]): void {
  for (const it of items) {
    if (it.type !== 'playlist' || it.playlistKind || !it.smart) continue;
    const kind = smartPlaylistKind(user, it.smart);
    if (!kind) continue;
    // Only the owner's view decides (others may see fewer matches).
    if (it.mine) db.run('UPDATE items SET playlist_kind = ? WHERE id = ? AND playlist_kind IS NULL', kind, it.id);
    it.playlistKind = kind;
  }
}

/** Add items to a playlist or collection. With `viewer`, items that person can't see are skipped (like unknown ids). */
export function addToContainer(id: string, itemIds: string[], viewer?: User) {
  if (!Array.isArray(itemIds) || itemIds.some((x) => typeof x !== 'string')) throw badRequest('itemIds must be a list of item ids');
  const access = viewer ? accessClause(viewer, 'i') : null;
  const max = db.get<{ m: number | null }>('SELECT MAX(sort) m FROM collection_items WHERE collection_id = ?', id)?.m ?? 0;
  let sort = max ?? 0;
  db.tx(() => {
    for (const itemId of itemIds) {
      if (!(access ? db.get(`SELECT 1 FROM items i WHERE i.id = ? AND ${access.sql}`, itemId, ...access.params) : db.get('SELECT 1 FROM items WHERE id = ?', itemId))) continue;
      db.run('INSERT OR IGNORE INTO collection_items (collection_id, item_id, sort) VALUES (?, ?, ?)', id, itemId, ++sort);
    }
    // A playlist without a kind yet (created empty) takes the kind of what it now holds.
    if (db.get("SELECT 1 FROM items WHERE id = ? AND type = 'playlist' AND playlist_kind IS NULL", id)) {
      const members = db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ?', id).map((r) => r.item_id);
      const kind = playlistKindForItems(members);
      if (kind) db.run('UPDATE items SET playlist_kind = ? WHERE id = ?', kind, id);
    }
    // A collection without artwork uses its first member's. Playlists get a drawn cover instead (music/autoCovers.ts):
    // a member's art could show a title to people the playlist is shared with who may not see that title.
    const c = db.get('SELECT type, poster FROM items WHERE id = ?', id);
    if (c && c.type === 'collection' && !c.poster) {
      const first = db.get(`SELECT COALESCE(i.poster, g.poster) poster, COALESCE(i.backdrop, g.backdrop) backdrop FROM collection_items ci JOIN items i ON i.id = ci.item_id LEFT JOIN items g ON g.id = i.grandparent_id WHERE ci.collection_id = ? ORDER BY ci.sort LIMIT 1`, id);
      if (first) db.run('UPDATE items SET poster = ?, backdrop = COALESCE(backdrop, ?) WHERE id = ?', first.poster, first.backdrop, id);
    }
  });
  playlistHooks.changed?.(id);
}

/** One id or a list; a list goes in one transaction and redraws the cover once. */
export function removeFromContainer(id: string, itemIds: string | string[]) {
  const list = Array.isArray(itemIds) ? itemIds : [itemIds];
  db.tx(() => db.run('DELETE FROM collection_items WHERE collection_id = ? AND item_id IN (SELECT value FROM json_each(?))', id, JSON.stringify(list)));
  playlistHooks.changed?.(id);
}

/** Playlist writes (add, remove, rename, reorder, delete, share): owner only, never a generated playlist. */
export function assertWritablePlaylist(row: Row, user: User): void {
  if (row.generated) throw forbidden('This playlist is made for you and can’t be changed');
  if (row.owner_id !== user.id) throw forbidden('Only the owner can change this playlist');
}

/** Server-generated playlists (Liked Songs, Made for you) are never edited or deleted by hand, admins included. */
export function assertNotGenerated(itemId: string): void {
  if (db.get('SELECT 1 FROM items WHERE id = ? AND generated IS NOT NULL', itemId)) throw forbidden('This playlist is made for you and can’t be changed');
}

/**
 * May this user see the playlist row? Their own, a plain playlist shared with everyone, or someone's Liked Songs
 * (no admin exception).
 */
function playlistVisible(row: Row, user: User): boolean {
  if (row.owner_id === user.id) return true;
  const open = (!!row.shared && !row.generated && !row.smart) || row.generated === 'liked';
  return open && !!db.get('SELECT 1 FROM users WHERE id = ? AND disabled = 0', row.owner_id);
}

/** A collection or playlist row for reading (shared playlists included); writes add assertWritablePlaylist. */
export function getContainer(id: string, type: 'collection' | 'playlist', user: User): Row {
  const row = db.get('SELECT * FROM items WHERE id = ? AND type = ?', id, type);
  if (!row) throw notFound(`${type} not found`);
  // Someone else's private playlist answers exactly like a missing one (no hint that it exists).
  if (type === 'playlist' && !playlistVisible(row, user)) throw notFound(`${type} not found`);
  return row;
}

/**
 * Admin item edits (PATCH/DELETE /items/:id) never touch a playlist that isn't the admin's own: it answers as if
 * unseen (404), so a private playlist can't be renamed or deleted blind.
 */
export function assertNotOthersPlaylist(itemId: string, user: User): void {
  const row = db.get<{ owner_id: string | null }>("SELECT owner_id FROM items WHERE id = ? AND type = 'playlist'", itemId);
  if (row && row.owner_id !== user.id) throw notFound('Item not found');
}

/**
 * ORDER BY terms for generated playlists (alias `i`), in the order Made for you shows them: Liked Songs, Daily Mix 1–4,
 * Discover Weekly, On Repeat, Newly added, New releases, the Christmas Mix, the genre mixes (in the person's order),
 * the charts (countries as configured, then Top Worldwide), then anything else. New releases and the Christmas Mix come
 * before the genre mixes and charts so a busy account's Home row (20 lists) still shows them. publish.ts keeps the order
 * of the genre mixes and of the charts at the front of their sort_title.
 */
export const GENERATED_ORDER = `CASE WHEN i.generated = 'liked' THEN 0 WHEN i.generated LIKE 'daily-mix-%' THEN 1 WHEN i.generated = 'discover-weekly' THEN 2
  WHEN i.generated = 'on-repeat' THEN 3 WHEN i.generated = 'new-on-server' THEN 4 WHEN i.generated = 'new-releases-songs' THEN 5
  WHEN i.generated = 'christmas-mix' THEN 6 WHEN i.generated LIKE 'genre-%' THEN 7 WHEN i.generated LIKE 'chart-%' THEN 8 ELSE 9 END,
  CASE WHEN i.generated LIKE 'genre-%' OR i.generated LIKE 'chart-%' THEN i.sort_title END, i.generated, i.sort_title`;

/**
 * Collections, or playlists by scope: `mine` = the user's own (not generated) with Liked Songs first; `shared` =
 * other people's Liked Songs (by name), then plain playlists other people shared; `made` = the user's generated playlists other than Liked Songs. With `kind`,
 * only playlists of that kind (and empty ones without a kind yet, which take anything).
 */
export function listContainers(user: User, type: 'collection' | 'playlist', scope: PlaylistScope = 'mine', kind?: PlaylistKind): Item[] {
  const items = type === 'collection'
    ? selectItems(user, "i.type = 'collection'", [], 'ORDER BY i.sort_title')
    : scope === 'shared'
      ? selectItems(user, "i.type = 'playlist' AND i.owner_id IS NOT ? AND ((i.shared = 1 AND i.generated IS NULL AND i.smart IS NULL) OR i.generated = 'liked') AND EXISTS (SELECT 1 FROM users ou WHERE ou.id = i.owner_id AND ou.disabled = 0)", [user.id],
        "ORDER BY CASE WHEN i.generated = 'liked' THEN 0 ELSE 1 END, (SELECT ou.display_name FROM users ou WHERE ou.id = i.owner_id) COLLATE NOCASE, i.sort_title")
      : scope === 'made'
        ? selectItems(user, "i.type = 'playlist' AND i.owner_id = ? AND i.generated IS NOT NULL AND i.generated <> 'liked'", [user.id], `ORDER BY ${GENERATED_ORDER}`)
        : selectItems(user, "i.type = 'playlist' AND i.owner_id = ? AND (i.generated IS NULL OR i.generated = 'liked')", [user.id], "ORDER BY CASE WHEN i.generated = 'liked' THEN 0 ELSE 1 END, i.sort_title");
  if (type === 'playlist') resolvePlaylistKinds(user, items);
  const kept = type === 'playlist' && kind ? items.filter((it) => !it.playlistKind || it.playlistKind === kind) : items;
  for (const it of kept) if (it.smart && smartHooks.evaluate) it.childCount = smartHooks.evaluate(user, it.smart, 1, 0).total;
  return kept;
}

/**
 * Every music playlist of the user's own (Liked Songs and generated ones included; smart ones have no stored members)
 * with the songs they may hear, in playlist order. Members follow memberWhere: access for plain playlists, access plus
 * the enforced restrictions for generated ones. One query for all members.
 */
export function playlistTrackIds(user: User): { id: string; type: 'playlist'; title: string; trackIds: string[] }[] {
  const plain = memberWhere(user, { type: 'playlist', owner_id: user.id, generated: null });
  const made = memberWhere(user, { type: 'playlist', owner_id: user.id, generated: 'made' });
  const same = plain.sql === made.sql;
  const cond = same ? plain.sql : `((p.generated IS NULL AND ${plain.sql}) OR (p.generated IS NOT NULL AND ${made.sql}))`;
  const params = same ? plain.params : [...plain.params, ...made.params];
  const rows = db.all<{ pid: string; title: string; tid: string | null }>(
    `SELECT p.id pid, p.title title, i.id tid FROM items p
     LEFT JOIN collection_items ci ON ci.collection_id = p.id
     LEFT JOIN items i ON i.id = ci.item_id AND i.type = 'track' AND ${cond}
     WHERE p.type = 'playlist' AND p.owner_id = ? AND p.playlist_kind = 'music' AND p.smart IS NULL
     ORDER BY CASE WHEN p.generated = 'liked' THEN 0 WHEN p.generated IS NULL THEN 1 ELSE 2 END, p.sort_title, p.id, ci.sort, i.sort_title`,
    ...params, user.id);
  const out = new Map<string, { id: string; type: 'playlist'; title: string; trackIds: string[] }>();
  for (const r of rows) {
    let e = out.get(r.pid);
    if (!e) out.set(r.pid, e = { id: r.pid, type: 'playlist', title: r.title, trackIds: [] });
    if (r.tid) e.trackIds.push(r.tid);
  }
  return [...out.values()];
}

/** Ids of the members a viewer gets (see memberWhere), in playlist order; a smart list's current matches. */
function visibleMemberIds(user: User, row: Row): string[] {
  if (row.smart && smartHooks.evaluate) return smartHooks.evaluate(user, parseJson(row.smart, null), 2000, 0).items.map((i) => i.id);
  const m = memberWhere(user, row);
  return db.all<{ id: string }>(`SELECT i.id FROM collection_items ci JOIN items i ON i.id = ci.item_id WHERE ci.collection_id = ? AND ${m.sql} ORDER BY ci.sort, i.sort_title`, row.id, ...m.params).map((r) => r.id);
}

/** Owner edits of a playlist: rename, description, share with everyone (plain playlists only). */
export function updatePlaylist(user: User, id: string, req: { title?: unknown; overview?: unknown; shared?: unknown }): void {
  const row = getContainer(id, 'playlist', user);
  assertWritablePlaylist(row, user);
  const patch: Row = {};
  if (req.title !== undefined) {
    if (typeof req.title !== 'string' || !req.title.trim()) throw badRequest('Title can\'t be empty');
    patch.title = req.title.trim().slice(0, 200);
    patch.sort_title = sortTitle(patch.title);
  }
  if (req.overview !== undefined) {
    if (req.overview !== null && typeof req.overview !== 'string') throw badRequest('Overview must be text');
    patch.overview = req.overview ? req.overview.slice(0, 5000) : null;
  }
  if (req.shared !== undefined) {
    if (typeof req.shared !== 'boolean') throw badRequest('shared must be true or false');
    // Smart playlists evaluate their rules with the viewer's own data, so they mean something different to each person.
    if (row.smart) throw badRequest('Only your own playlists can be shared');
    patch.shared = req.shared ? 1 : 0;
  }
  if (!Object.keys(patch).length) return;
  patch.updated_at = nowIso();
  db.update('items', id, patch);
  // A new title, or new viewers (sharing): the drawn cover only uses art everyone who can open it may see.
  if (patch.title || patch.shared !== undefined) playlistHooks.changed?.(id);
}

/**
 * Owner reorder: `itemIds` (members, no repeats) come first in that order; members not named (for example ones the
 * owner can no longer see) keep their relative order after them.
 */
export function reorderPlaylist(user: User, id: string, itemIds: unknown): void {
  const row = getContainer(id, 'playlist', user);
  assertWritablePlaylist(row, user);
  if (row.smart) throw badRequest('A smart playlist is ordered by its rules');
  if (!Array.isArray(itemIds) || itemIds.length > 20000 || itemIds.some((x) => typeof x !== 'string')) throw badRequest('itemIds must be a list of item ids');
  const current = db.all<{ item_id: string }>('SELECT item_id FROM collection_items WHERE collection_id = ? ORDER BY sort', id).map((r) => r.item_id);
  const members = new Set(current);
  const named = new Set<string>();
  for (const x of itemIds as string[]) {
    if (!members.has(x)) throw badRequest('Every id must be a song in this playlist');
    if (named.has(x)) throw badRequest('An id appears more than once');
    named.add(x);
  }
  const order = [...named, ...current.filter((x) => !named.has(x))];
  db.tx(() => {
    order.forEach((itemId, i) => db.run('UPDATE collection_items SET sort = ? WHERE collection_id = ? AND item_id = ?', i + 1, id, itemId));
    db.run('UPDATE items SET updated_at = ? WHERE id = ?', nowIso(), id);
  });
  playlistHooks.changed?.(id);
}

/** Save a copy: a new private playlist of the viewer's, holding the members they may see, in order. */
export function copyPlaylist(user: User, id: string, title?: unknown): string {
  const row = getContainer(id, 'playlist', user);
  if (title !== undefined && title !== null && typeof title !== 'string') throw badRequest('Title must be text');
  const name = typeof title === 'string' && title.trim() ? title : row.title;
  return createContainer('playlist', name, user.id, visibleMemberIds(user, row), row.overview ?? undefined, undefined, isPlaylistKind(row.playlist_kind) ? row.playlist_kind : null);
}

/* ------------------------------- home ------------------------------ */

/** A movie joins Continue watching only once this share of it is watched (its resume point is kept either way). */
const MOVIE_CONTINUE_MIN = 0.1;

export function continueWatching(user: User, limit = 20): Item[] {
  // Movies with an unknown length are kept (nothing to measure against).
  return selectItems(user,
    `ud.position_ms > 0 AND i.type IN ('movie','episode','video','bookpart','podcastepisode')
     AND (i.type <> 'movie' OR COALESCE(i.duration_ms, 0) <= 0 OR ud.position_ms >= i.duration_ms * ${MOVIE_CONTINUE_MIN})`,
    [], `ORDER BY ud.last_played_at DESC LIMIT ${toInt(limit, 20, 1, 100)}`);
}

export function nextUp(user: User, limit = 20): Item[] {
  // Shows the viewer watched recently, each with the furthest episode they finished (season × 1e6 + episode).
  const recentShows = db.all<{ show: string; last: string; k: number }>(
    `SELECT i.grandparent_id show, MAX(ud.last_played_at) last, MAX(COALESCE(i.parent_idx,0) * 1000000 + COALESCE(i.idx,0)) k
     FROM user_data ud JOIN items i ON i.id = ud.item_id
     WHERE ud.user_id = ? AND i.type = 'episode' AND ud.played = 1 AND i.grandparent_id IS NOT NULL
     GROUP BY i.grandparent_id ORDER BY last DESC LIMIT 60`, user.id);
  if (!recentShows.length) return [];
  // For all of them at once: the first untouched episode after that one (one query instead of two per show).
  const a = accessClause(user);
  const next = db.all<{ show: string; id: string }>(
    `WITH w AS (SELECT json_extract(j.value, '$[0]') show, json_extract(j.value, '$[1]') k FROM json_each(?) j)
     SELECT i.grandparent_id show, i.id, MIN(COALESCE(i.parent_idx,0) * 1000000 + COALESCE(i.idx,0)) nk
     FROM w JOIN items i ON i.grandparent_id = w.show
     LEFT JOIN user_data ud ON ud.item_id = i.id AND ud.user_id = ?
     WHERE i.type = 'episode' AND COALESCE(ud.played,0) = 0 AND COALESCE(ud.position_ms,0) = 0 AND COALESCE(i.parent_idx,0) > 0
       AND COALESCE(i.parent_idx,0) * 1000000 + COALESCE(i.idx,0) > w.k AND ${a.sql}
     GROUP BY i.grandparent_id`,
    JSON.stringify(recentShows.map((r) => [r.show, r.k])), user.id, ...a.params);
  const byShow = new Map(next.map((r) => [r.show, r.id]));
  const ids = recentShows.map((r) => byShow.get(r.show)).filter((x): x is string => !!x).slice(0, limit);
  return rowsByIds(user, ids).map(rowToItem);
}

export function recentlyAdded(user: User, libraryId: string | null, limit: number, libraryType?: string): Item[] {
  const t = libraryType ?? (libraryId ? db.get<{ type: string }>('SELECT type FROM libraries WHERE id = ?', libraryId)?.type : undefined);
  if (t === 'podcasts') return selectItems(user, `i.type = 'podcastepisode' AND i.library_id = ?`, [libraryId], `ORDER BY COALESCE(i.release_date, i.added_at) DESC LIMIT ${limit}`);
  const types = t === 'shows' || t === 'iptv-shows' ? "('show')" : t === 'music' ? "('album')" : t === 'audiobooks' ? "('audiobook')" : t === 'photos' ? "('photo')" : t === 'videos' || t === 'musicvideos' ? "('video')" : t ? "('movie')" : "('movie','show','album')";
  if (t === 'shows') {
    // Order shows by most recently added episode.
    return selectItems(user, `i.type = 'show' AND i.library_id = ?`, [libraryId],
      `ORDER BY (SELECT MAX(e.added_at) FROM items e WHERE e.grandparent_id = i.id) DESC LIMIT ${limit}`);
  }
  return selectItems(user, `i.type IN ${types}${libraryId ? ' AND i.library_id = ?' : ''}`, libraryId ? [libraryId] : [], `ORDER BY i.added_at DESC LIMIT ${limit}`);
}

const DEFAULT_TITLES: Record<string, string> = {
  hero: 'Featured', continue: 'Continue Watching', nextup: 'Next Up', recent: 'Recently Added', favorites: 'Favourites', 'live-now': 'On Now',
  'favorite-channels': 'Favourite Channels', recordings: 'Recordings', collection: 'Collection', genre: 'Genre', playlist: 'Playlist', 'library-recent': 'Recently Added',
  // {title} = the title a "because" row is based on; {server} = the server name.
  recommended: 'Recommended for you', because: 'Because you watched {title}', top10: 'Top 10 on {server} this week', trending: 'Popular right now',
  watchlist: 'My List', upcoming: 'Coming soon', spotlight: 'Spotlight', madeforyou: 'Made for you', musicvideos: 'Recently added music videos',
};

/** A built-in row title (the defaults above or branding.ts DEFAULT_HOME_ROWS) → its interface-translation key. */
const builtInTitleKey = (cfg: HomeRowConfig): string | undefined =>
  BUILTIN_ROW_TITLE_KEYS[cfg.title || DEFAULT_TITLES[cfg.type] || (cfg.type === 'mdblist' ? 'From MDBList' : '')];

/** 32-bit FNV-1a, for seeding the daily spotlight shuffle. */
function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
/** mulberry32: small seeded PRNG (same seed → same sequence). */
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * "Random spotlight" row: random movies/shows from the chosen libraries, limited to what the viewer may see (library
 * access, rating limit). `daily` shuffles with a seed from the server date and the row id, so picks hold all day.
 */
export function spotlightItems(user: User, cfg: Pick<HomeRowConfig, 'id' | 'libraryIds' | 'itemTypes' | 'rotation'>, limit: number, now = new Date()): Item[] {
  const allowed = allowedLibraryIds(user);
  const chosen = Array.isArray(cfg.libraryIds) && cfg.libraryIds.length ? allowed.filter((id) => cfg.libraryIds!.includes(id)) : allowed;
  if (!chosen.length) return [];
  const types = (Array.isArray(cfg.itemTypes) ? cfg.itemTypes : []).filter((t) => t === 'movie' || t === 'show');
  const typeList = types.length ? [...new Set(types)] : ['movie', 'show'];
  const where = `i.type IN (${typeList.map(() => '?').join(',')}) AND i.library_id IN (${chosen.map(() => '?').join(',')})`;
  const params = [...typeList, ...chosen];
  if (cfg.rotation !== 'daily') return selectItems(user, where, params, `ORDER BY RANDOM() LIMIT ${limit}`);
  const a = accessClause(user);
  const ids = db.all<{ id: string }>(`SELECT i.id FROM items i WHERE ${a.sql} AND ${where} ORDER BY i.id`, ...a.params, ...params).map((r) => r.id);
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  const rnd = seededRandom(hash32(`${day}|${cfg.id}`));
  // Partial Fisher–Yates: only the first `limit` positions are needed.
  for (let i = 0; i < Math.min(limit, ids.length); i++) {
    const j = i + Math.floor(rnd() * (ids.length - i));
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  }
  return itemsByIds(user, ids.slice(0, limit));
}

/** Home rows that depend on Live TV/DVR are filled by the live module via this hook. */
export const homeHooks: {
  liveRow?: (user: User, cfg: HomeRowConfig) => HomeRow | null;
  recordingsRow?: (user: User, cfg: HomeRowConfig) => HomeRow | null;
  /** recommended / because / top10 / trending / upcoming — filled by services/recommend.ts and services/calendar.ts. */
  discoveryRow?: (user: User, cfg: HomeRowConfig) => HomeRow | null;
  /** madeforyou — filled by services/music/madeForYouView.ts. */
  madeForYouRow?: (user: User, cfg: HomeRowConfig) => HomeRow | null;
} = {};

/** Clean a stored "Customize Home" layout: string ids only, de-duplicated, bounded. */
function cleanLayout(input: unknown): HomeLayout | null {
  if (!input || typeof input !== 'object') return null;
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 200))].slice(0, 500);
  const l = input as Partial<HomeLayout>;
  return { hidden: ids(l.hidden), order: ids(l.order) };
}

/**
 * Apply a profile's "Customize Home" layout to the built rows: hidden rows are dropped, then rows named in `order` come
 * first in that order and the rest keep their server order after them. A row matches an id exactly, or by its base id
 * (the part before ':'), so 'lib-recent' covers every 'lib-recent:<libraryId>' row. An exact id wins over a base id.
 */
export function applyHomeLayout(rows: HomeRow[], layout: unknown): HomeRow[] {
  const l = cleanLayout(layout);
  if (!l || (!l.hidden.length && !l.order.length)) return rows;
  const base = (id: string) => (id.includes(':') ? id.slice(0, id.indexOf(':')) : id);
  const hidden = new Set(l.hidden);
  const visible = rows.filter((r) => !hidden.has(r.id) && !hidden.has(base(r.id)));
  const rank = new Map(l.order.map((id, i) => [id, i]));
  const keyed = visible.map((r, i) => ({ r, i, k: rank.get(r.id) ?? rank.get(base(r.id)) }));
  keyed.sort((a, b) => {
    if (a.k !== undefined && b.k !== undefined) return a.k - b.k || a.i - b.i;
    if (a.k !== undefined) return -1;
    if (b.k !== undefined) return 1;
    return a.i - b.i;
  });
  return keyed.map((x) => x.r);
}

/**
 * Which Home a client wants. `full`: every row the admin configured. `tv`: the lean TV Home (GET /home?view=tv) — the
 * slideshow, Continue Watching / Next Up, What's new, Live TV and the recommendation rows, with fewer cards per row, so
 * TV chips render and navigate a fraction of the posters.
 */
export type HomeView = 'full' | 'tv';

/**
 * An item as the web app's poster cards use it (`cards=1` on GET /items, /search and /home, sent by TV mode): without
 * the synopsis, tagline, studios, original title and outside ids, which no card shows and which are most of an
 * item's size. The title page fetches the full item (GET /items/:id). The fields stay, emptied, so the shape doesn't
 * change. Opt-in: the Android TV app's Home shows the focused card's synopsis.
 */
export function cardItem(item: Item): Item {
  if (item.overview == null && item.tagline == null && !item.studios.length && item.originalTitle == null && !Object.keys(item.externalIds).length) return item;
  return { ...item, overview: null, tagline: null, studios: [], originalTitle: null, externalIds: {} };
}

/** Row types the TV Home keeps, in the order it shows them (unless the profile arranged its own order). */
const TV_ROW_ORDER: HomeRowType[] = ['hero', 'continue', 'nextup', 'recent', 'library-recent', 'live-now', 'favorite-channels', 'recommended', 'because'];
/** Libraries whose "Recently added" rows the TV Home shows (no music, audiobook, podcast or photo rows). */
const TV_LIBRARY_TYPES = new Set(['movies', 'shows', 'videos', 'musicvideos', 'iptv-movies', 'iptv-shows']);
/** The slideshow shows at most 6 titles (web Hero carousel); the other rows end after this many cards. */
const TV_HERO_LIMIT = 6;
const TV_ROW_LIMIT = 15;

/** `cards`: the rows' items as cards (cardItem), except the slideshow's, which shows each title's synopsis. */
export function buildHome(user: User, view: HomeView = 'full', cards = false): HomeRow[] {
  const rows = buildHomeView(user, view);
  return cards ? rows.map((r) => (r.type === 'hero' ? r : { ...r, items: r.items.map(cardItem) })) : rows;
}

function buildHomeView(user: User, view: HomeView): HomeRow[] {
  if (view !== 'tv') return applyHomeLayout(buildHomeRows(user), user.preferences?.homeLayout);
  const rank = (r: HomeRow) => TV_ROW_ORDER.indexOf(r.type);
  // Stable sort by type keeps the admin's order between rows of the same type (one "Recently added" row per library).
  const rows = buildHomeRows(user, 'tv').map((r, i) => ({ r, i })).sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i).map((x) => x.r);
  // A profile's own Customize Home layout still applies (hidden rows stay hidden, its order wins).
  return applyHomeLayout(rows, user.preferences?.homeLayout);
}

function buildHomeRows(user: User, view: HomeView = 'full'): HomeRow[] {
  const b = getBranding();
  const rows: HomeRow[] = [];
  const tv = view === 'tv';
  const hidden = new Set(user.preferences?.homeLayout?.hidden ?? []);
  for (const cfg of b.homeRows) {
    if (!cfg.enabled) continue;
    if (tv && !TV_ROW_ORDER.includes(cfg.type)) continue;
    // Skip rows hidden in the viewer's Customize Home layout before running their SQL queries.
    if (cfg.type !== 'library-recent' && hidden.has(cfg.id)) continue;
    const limit = tv ? Math.min(toInt(cfg.limit, 20, 1, 60), cfg.type === 'hero' ? TV_HERO_LIMIT : TV_ROW_LIMIT) : toInt(cfg.limit, 20, 1, 60);
    const title = cfg.title || DEFAULT_TITLES[cfg.type] || '';
    const before = rows.length;
    try {
      switch (cfg.type) {
        case 'hero': {
          // Never feature what the viewer said they don't want (not interested / thumbs down).
          // Titles added in the last 30 days first (random order), then random older ones: the recent ones come from a
          // small index range, so the whole library is only shuffled when there aren't enough new titles.
          const eligible = "i.type IN ('movie','show') AND i.backdrop IS NOT NULL AND COALESCE(ud.played,0) = 0 AND COALESCE(ud.not_interested,0) = 0 AND COALESCE(ud.rating, 10) > 4";
          const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
          let items = selectItems(user, `${eligible} AND i.added_at > ?`, [cutoff], `ORDER BY RANDOM() LIMIT ${limit}`);
          if (items.length < limit) items = [...items, ...selectItems(user, `${eligible} AND NOT (i.added_at > ?)`, [cutoff], `ORDER BY RANDOM() LIMIT ${limit - items.length}`)];
          if (items.length) rows.push({ id: cfg.id, type: 'hero', title, items });
          break;
        }
        case 'continue': {
          const items = continueWatching(user, limit);
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items });
          break;
        }
        case 'nextup': {
          const items = nextUp(user, limit);
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items });
          break;
        }
        case 'recent': {
          const items = recentlyAdded(user, null, limit);
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items, link: { sort: 'addedAt' } });
          break;
        }
        case 'library-recent': {
          const libs = cfg.libraryId ? [cfg.libraryId] : allowedLibraryIds(user);
          const ordered = db.all<{ id: string; name: string; type: string }>(`SELECT id, name, type FROM libraries ORDER BY sort_order, name`).filter((l) => libs.includes(l.id) && (!tv || TV_LIBRARY_TYPES.has(l.type)));
          for (const l of ordered) {
            if (hidden.has(`${cfg.id}:${l.id}`)) continue;
            const items = recentlyAdded(user, l.id, limit, l.type);
            if (!items.length) continue;
            const own = !!(cfg.title && cfg.libraryId);
            rows.push({
              id: `${cfg.id}:${l.id}`, type: cfg.type, title: own ? cfg.title! : `Recently Added in ${l.name}`, items, link: { libraryId: l.id, sort: 'addedAt' },
              ...(own ? {} : { titleKey: 'home.row.libraryRecent', titleVars: { name: l.name } }),
            });
          }
          break;
        }
        case 'musicvideos': {
          const items = recentMusicVideos(user, limit);
          if (!items.length) break;
          // One music video library: "See all" opens it sorted by date added.
          const libs = [...new Set(items.map((i) => i.libraryId))];
          rows.push({ id: cfg.id, type: cfg.type, title, items, ...(libs.length === 1 && libs[0] ? { link: { libraryId: libs[0], sort: 'addedAt' as const } } : {}) });
          break;
        }
        case 'favorites': {
          const items = selectItems(user, "ud.favorite = 1 AND i.type IN ('movie','show','episode','album','artist','video')", [], `ORDER BY i.sort_title LIMIT ${limit}`);
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items });
          break;
        }
        case 'collection':
        case 'playlist': {
          if (!cfg.itemId) break;
          const c = db.get('SELECT title FROM items WHERE id = ?', cfg.itemId);
          if (!c) break;
          const items = getChildren(user, cfg.itemId, { limit }).items;
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title: cfg.title || c.title, items, link: { itemId: cfg.itemId } });
          break;
        }
        case 'genre': {
          if (!cfg.genre) break;
          const items = queryItems(user, { genre: cfg.genre, libraryId: cfg.libraryId, sort: 'random', limit }).items;
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title: cfg.title || cfg.genre, items, link: { genre: cfg.genre, libraryId: cfg.libraryId } });
          break;
        }
        case 'live-now':
        case 'favorite-channels': {
          const r = homeHooks.liveRow?.(user, { ...cfg, title, limit });
          if (r) rows.push(r);
          break;
        }
        case 'recordings': {
          const r = homeHooks.recordingsRow?.(user, { ...cfg, title, limit });
          if (r) rows.push(r);
          break;
        }
        case 'spotlight': {
          const items = spotlightItems(user, cfg, limit);
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items });
          break;
        }
        case 'watchlist': {
          const items = listWatchlist(user, limit).items;
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title, items, link: { page: 'watchlist' } });
          break;
        }
        case 'mdblist': {
          // A public MDBList list: its titles that this viewer can see, in list order (fetched in the background).
          const ids = mdblistRowIds(cfg.mdblistList);
          const items = ids.length ? itemsByIds(user, ids).slice(0, limit) : [];
          if (items.length) rows.push({ id: cfg.id, type: cfg.type, title: title || 'From MDBList', items });
          break;
        }
        case 'madeforyou': {
          const r = homeHooks.madeForYouRow?.(user, { ...cfg, title, limit });
          if (r) rows.push(r);
          break;
        }
        case 'recommended':
        case 'because':
        case 'top10':
        case 'trending':
        case 'upcoming': {
          const r = homeHooks.discoveryRow?.(user, { ...cfg, title, limit });
          if (r) rows.push(r);
          break;
        }
      }
      const key = builtInTitleKey(cfg);
      if (key && cfg.type !== 'library-recent') {
        for (let i = before; i < rows.length; i++) rows[i] = { ...rows[i]!, titleKey: rows[i]!.titleKey ?? key, titleVars: { server: getBranding().serverName, ...rows[i]!.titleVars } };
      }
    } catch {
      /* a broken row config must never break the home screen */
    }
  }
  return rows;
}

/** Text for a LIKE pattern with ESCAPE '\\': "100%" and "_" match themselves, not any text. */
const likeText = (s: string) => s.replace(/[\\%_]/g, '\\$&');

export function searchItems(user: User, q: string, limit = 30): Item[] {
  const term = q.trim();
  if (!term) return [];
  const lit = likeText(term);
  const like = `%${lit}%`;
  // People match by name inside the cast JSON. A plain substring test on the raw JSON first skips the JSON parse for
  // the (nearly all) rows that can't match; it is exact for terms without characters JSON escapes (quotes, backslashes, control characters).
  // eslint-disable-next-line no-control-regex
  const rawOk = !/["\\\u0000-\u001f]/.test(term);
  // Tracks are also found by their featured / credited artists (track_artists, position > 0).
  return withCredits(selectItems(user,
    `(i.title LIKE ? ESCAPE '\\' OR i.original_title LIKE ? ESCAPE '\\' OR (${rawOk ? "i.people LIKE ? ESCAPE '\\' AND " : '? IS NOT NULL AND '}EXISTS (SELECT 1 FROM json_each(i.people) WHERE json_extract(json_each.value,'$.name') LIKE ? ESCAPE '\\')) OR (i.type = 'track' AND EXISTS (SELECT 1 FROM track_artists ta WHERE ta.track_id = i.id AND ta.position > 0 AND ta.name LIKE ? ESCAPE '\\'))) AND i.type IN ('movie','show','episode','artist','album','track','collection','video','audiobook','podcast','podcastepisode') AND NOT (i.type = 'video' AND i.parent_id IS NOT NULL)`,
    [like, like, like, like, like, lit, `${lit}%`],
    `ORDER BY CASE WHEN i.title LIKE ? ESCAPE '\\' THEN 0 WHEN i.title LIKE ? ESCAPE '\\' THEN 1 ELSE 2 END, CASE i.type WHEN 'movie' THEN 0 WHEN 'show' THEN 0 WHEN 'artist' THEN 1 ELSE 2 END, i.sort_title LIMIT ${toInt(limit, 30, 1, 200)}`))

}
