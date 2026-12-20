import type { ActivitySummary, ActivitySummaryUser, ServerStats, StatsBreakdown, StatsKind, StatsTopEntry, StatsTopGroupEntry, UserStats } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { imageUrl } from './images.js';
import { parseJson } from '../util/misc.js';

/** Minutes for a history row: wall-clock session time, capped by the item's runtime (pauses shouldn't count). */
function minutesOf(r: Row): number {
  let ms = r.duration_ms ?? 0;
  if (!ms && !r.ended_at) ms = Math.max(0, Date.now() - Date.parse(r.started_at));
  if (r.item_duration) ms = Math.min(ms, r.item_duration * 1.1);
  return Math.max(0, ms / 60000);
}

const HISTORY_SELECT = `SELECT h.*, i.type itype, i.title ititle, i.genres igenres, i.duration_ms item_duration, i.poster iposter,
    i.grandparent_id, g.title gtitle, g.poster gposter, g.genres ggenres, p.title ptitle, p.poster pposter,
    c.name cname, c.logo clogo
  FROM play_history h
  LEFT JOIN items i ON i.id = h.item_id
  LEFT JOIN items p ON p.id = i.parent_id
  LEFT JOIN items g ON g.id = i.grandparent_id
  LEFT JOIN channels c ON c.id = h.channel_id`;

function top(map: Map<string, StatsTopEntry>, n = 10): StatsTopEntry[] {
  return [...map.values()].sort((a, b) => b.minutes - a.minutes || b.plays - a.plays).slice(0, n).map((e) => ({ ...e, minutes: Math.round(e.minutes) }));
}

function bump(map: Map<string, StatsTopEntry>, key: string, base: Omit<StatsTopEntry, 'plays' | 'minutes'>, minutes: number) {
  const e = map.get(key) ?? { ...base, plays: 0, minutes: 0 };
  e.plays++;
  e.minutes += minutes;
  map.set(key, e);
}

export function userStats(userId: string, year: number | null): UserStats {
  const where = year ? `WHERE h.user_id = ? AND h.started_at >= ? AND h.started_at < ?` : 'WHERE h.user_id = ?';
  const params = year ? [userId, `${year}-01-01`, `${year + 1}-01-01`] : [userId];
  const rows = db.all(`${HISTORY_SELECT} ${where} ORDER BY h.started_at`, ...params);
  const byMonth = Array(12).fill(0);
  const byWeekday = Array(7).fill(0);
  const byHour = Array(24).fill(0);
  const genres = new Map<string, number>();
  const movies = new Map<string, StatsTopEntry>();
  const shows = new Map<string, StatsTopEntry>();
  const artists = new Map<string, StatsTopEntry>();
  const channels = new Map<string, StatsTopEntry>();
  const days = new Set<string>();
  let total = 0;
  let live = 0;
  const watchedMovies = new Set<string>();
  const watchedEpisodes = new Set<string>();
  let tracks = 0;
  for (const r of rows) {
    const min = minutesOf(r);
    if (min < 0.5) continue;
    const d = new Date(r.started_at);
    total += min;
    byMonth[d.getMonth()] += min;
    byWeekday[d.getDay()] += min;
    byHour[d.getHours()] += min;
    days.add(r.started_at.slice(0, 10));
    // Episodes usually have no genres of their own ('[]', not NULL): fall back to the show's.
    const own = parseJson<string[]>(r.igenres, []);
    for (const g of (own.length ? own : parseJson<string[]>(r.ggenres, [])).slice(0, 3)) genres.set(g, (genres.get(g) ?? 0) + min);
    if (r.channel_id) {
      live += min;
      bump(channels, r.channel_id, { itemId: null, title: r.cname ?? 'Live TV', subtitle: null, posterUrl: imageUrl(r.clogo) }, min);
    } else if (r.itype === 'movie' || r.itype === 'video') {
      watchedMovies.add(r.item_id);
      bump(movies, r.item_id, { itemId: r.item_id, title: r.ititle, subtitle: null, posterUrl: imageUrl(r.iposter) }, min);
    } else if (r.itype === 'episode' && r.grandparent_id) {
      watchedEpisodes.add(r.item_id);
      bump(shows, r.grandparent_id, { itemId: r.grandparent_id, title: r.gtitle ?? r.ititle, subtitle: null, posterUrl: imageUrl(r.gposter) }, min);
    } else if (r.source === 'external' && !r.item_id && r.title) {
      // A source-plugin stream: no library item, named by the title kept on the history row.
      bump(movies, `ext:${r.title}`, { itemId: null, title: r.title, subtitle: null, posterUrl: null }, min);
    } else if (r.itype === 'track') {
      tracks++;
      if (r.grandparent_id) bump(artists, r.grandparent_id, { itemId: r.grandparent_id, title: r.gtitle ?? 'Unknown artist', subtitle: null, posterUrl: imageUrl(r.gposter ?? r.pposter) }, min);
    }
  }
  // Longest streak of consecutive days.
  const sorted = [...days].sort();
  let streak = 0;
  let best = 0;
  let prev: number | null = null;
  for (const day of sorted) {
    const t = Date.parse(day);
    streak = prev !== null && t - prev === 86400000 ? streak + 1 : 1;
    best = Math.max(best, streak);
    prev = t;
  }
  const topGenres = [...genres.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([genre, m]) => ({ genre, minutes: Math.round(m) }));
  const topShows = top(shows);
  const topMovies = top(movies);
  const topArtists = top(artists);
  const highlights: string[] = [];
  const hours = Math.round(total / 60);
  if (hours) highlights.push(`You spent ${hours.toLocaleString()} hour${hours === 1 ? '' : 's'} watching and listening${year ? ` in ${year}` : ''}.`);
  if (topShows[0]) highlights.push(`Your most-watched show was ${topShows[0].title} (${Math.round(topShows[0].minutes / 60)}h).`);
  if (topMovies[0]) highlights.push(`Your top movie was ${topMovies[0].title}.`);
  if (topGenres[0]) highlights.push(`${topGenres[0].genre} was your genre of choice.`);
  if (best > 1) highlights.push(`Your longest streak was ${best} days in a row.`);
  const peakHour = byHour.indexOf(Math.max(...byHour));
  if (total > 0) highlights.push(peakHour >= 22 || peakHour < 5 ? 'You are a certified night owl 🦉' : peakHour < 12 ? 'You like to start the day with something good ☀️' : 'Prime time is your time 📺');
  if (topArtists[0]) highlights.push(`On repeat: ${topArtists[0].title}.`);
  return {
    year, totalMinutes: Math.round(total), totalPlays: rows.length, moviesWatched: watchedMovies.size, episodesWatched: watchedEpisodes.size,
    tracksPlayed: tracks, liveTvMinutes: Math.round(live), longestStreakDays: best,
    minutesByMonth: year ? byMonth.map(Math.round) : [], minutesByWeekday: byWeekday.map(Math.round), minutesByHour: byHour.map(Math.round),
    topGenres, topMovies, topShows, topArtists, topChannels: top(channels), highlights,
  };
}

export function serverStats(days: number): ServerStats {
  const nowMs = Date.now();
  const since = new Date(nowMs - days * 86400000).toISOString();
  // Exact same per-row minutes calculation as minutesOf(), evaluated in SQLite so tens of thousands of play_history
  // rows don't have to be materialized into JS objects.
  const rawMs = `CASE WHEN COALESCE(h.duration_ms, 0) > 0 THEN h.duration_ms WHEN h.ended_at IS NULL THEN MAX(0, CAST((julianday('now') - julianday(h.started_at)) * 86400000 AS REAL)) ELSE 0 END`;
  const minsExpr = `MAX(0.0, CASE WHEN i.duration_ms > 0 THEN MIN(${rawMs}, i.duration_ms * 1.1) ELSE ${rawMs} END / 60000.0)`;

  const totals = db.get<{ plays: number; minutes: number }>(
    `SELECT COUNT(*) AS plays, COALESCE(SUM(${minsExpr}), 0) AS minutes
     FROM play_history h LEFT JOIN items i ON i.id = h.item_id WHERE h.started_at >= ?`,
    since,
  ) ?? { plays: 0, minutes: 0 };

  const byUser = db.all<{ userId: string; userName: string; plays: number; minutes: number }>(
    `SELECT h.user_id AS userId,
            COALESCE(CASE WHEN o.id IS NOT NULL THEN o.display_name || ' › ' || u.display_name ELSE u.display_name END, 'Deleted user') AS userName,
            COUNT(*) AS plays,
            ROUND(COALESCE(SUM(${minsExpr}), 0)) AS minutes
     FROM play_history h
     LEFT JOIN items i ON i.id = h.item_id
     LEFT JOIN users u ON u.id = h.user_id
     LEFT JOIN users o ON o.id = u.parent_user_id
     WHERE h.started_at >= ?
     GROUP BY h.user_id
     ORDER BY SUM(${minsExpr}) DESC`,
    since,
  );

  const byPlatform = db.all<{ platform: string; plays: number }>(
    `SELECT COALESCE(platform, 'other') AS platform, COUNT(*) AS plays
     FROM play_history WHERE started_at >= ?
     GROUP BY COALESCE(platform, 'other')
     ORDER BY plays DESC`,
    since,
  );

  const byMethod = db.all<{ method: string; plays: number }>(
    `SELECT COALESCE(method, 'direct') AS method, COUNT(*) AS plays
     FROM play_history WHERE started_at >= ?
     GROUP BY COALESCE(method, 'direct')
     ORDER BY plays DESC`,
    since,
  );

  const dayRows = db.all<{ date: string; plays: number; minutes: number }>(
    `SELECT substr(h.started_at, 1, 10) AS date, COUNT(*) AS plays, ROUND(COALESCE(SUM(${minsExpr}), 0)) AS minutes
     FROM play_history h LEFT JOIN items i ON i.id = h.item_id
     WHERE h.started_at >= ?
     GROUP BY substr(h.started_at, 1, 10)`,
    since,
  );
  const byDay = new Map(dayRows.map((d) => [d.date, d]));
  const playsByDay: ServerStats['playsByDay'] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(nowMs - i * 86400000).toISOString().slice(0, 10);
    const d = byDay.get(date);
    playsByDay.push({ date, plays: d?.plays ?? 0, minutes: d?.minutes ?? 0 });
  }

  const topRows = db.all<{ itemId: string | null; title: string; subtitle: string | null; poster: string | null; plays: number; minutes: number }>(
    `SELECT
       CASE
         WHEN i.type = 'episode' AND i.grandparent_id IS NOT NULL THEN i.grandparent_id
         WHEN h.item_id IS NOT NULL AND i.title IS NOT NULL THEN h.item_id
         ELSE NULL
       END AS itemId,
       CASE
         WHEN i.type = 'episode' AND i.grandparent_id IS NOT NULL THEN g.title
         WHEN h.item_id IS NOT NULL AND i.title IS NOT NULL THEN i.title
         WHEN h.source = 'external' AND h.title IS NOT NULL THEN h.title
         ELSE COALESCE(c.name, 'Live TV')
       END AS title,
       CASE
         WHEN i.type = 'episode' AND i.grandparent_id IS NOT NULL THEN NULL
         WHEN h.item_id IS NOT NULL AND i.title IS NOT NULL THEN CASE WHEN i.type = 'track' THEN g.title ELSE NULL END
         WHEN h.source = 'external' AND h.title IS NOT NULL THEN NULL
         ELSE 'Live TV'
       END AS subtitle,
       CASE
         WHEN i.type = 'episode' AND i.grandparent_id IS NOT NULL THEN g.poster
         WHEN h.item_id IS NOT NULL AND i.title IS NOT NULL THEN COALESCE(i.poster, p.poster)
         WHEN h.source = 'external' AND h.title IS NOT NULL THEN NULL
         ELSE c.logo
       END AS poster,
       COUNT(*) AS plays,
       SUM(${minsExpr}) AS minutes
     FROM play_history h
     LEFT JOIN items i ON i.id = h.item_id
     LEFT JOIN items p ON p.id = i.parent_id
     LEFT JOIN items g ON g.id = i.grandparent_id
     LEFT JOIN channels c ON c.id = h.channel_id
     WHERE h.started_at >= ?
       AND (
         (i.type = 'episode' AND i.grandparent_id IS NOT NULL)
         OR (h.item_id IS NOT NULL AND i.title IS NOT NULL)
         OR (h.source = 'external' AND h.title IS NOT NULL)
         OR h.channel_id IS NOT NULL
       )
     GROUP BY
       CASE
         WHEN i.type = 'episode' AND i.grandparent_id IS NOT NULL THEN i.grandparent_id
         WHEN h.item_id IS NOT NULL AND i.title IS NOT NULL THEN h.item_id
         WHEN h.source = 'external' AND h.title IS NOT NULL THEN 'ext:' || h.title
         ELSE 'ch:' || h.channel_id
       END
     ORDER BY minutes DESC, plays DESC
     LIMIT 15`,
    since,
  );
  const topItems: StatsTopEntry[] = topRows.map((r) => ({
    itemId: r.itemId,
    title: r.title,
    subtitle: r.subtitle,
    posterUrl: imageUrl(r.poster),
    plays: r.plays,
    minutes: Math.round(r.minutes),
  }));

  return {
    days,
    totalPlays: totals.plays,
    totalMinutes: Math.round(totals.minutes),
    byUser: byUser.map((u) => ({ userId: u.userId, userName: u.userName, plays: u.plays, minutes: Math.round(u.minutes) })),
    byPlatform: byPlatform.map((p) => ({ platform: p.platform, plays: p.plays })),
    byMethod: byMethod.map((m) => ({ method: m.method, plays: m.plays })),
    topItems,
    playsByDay,
  };
}

/**
 * Who watched and listened to what over the last `days` (Admin → Overview and Activity, and the weekly line in Recent
 * activity): per person, plays, minutes watched and listened, and the title they spent longest on (a show for
 * episodes, an artist for songs). Busiest first.
 */
export function activitySummary(days = 7, nowMs = Date.now()): ActivitySummary {
  const since = new Date(nowMs - days * 86400000).toISOString();
  const rawMs = `CASE WHEN COALESCE(h.duration_ms, 0) > 0 THEN h.duration_ms WHEN h.ended_at IS NULL THEN MAX(0, CAST((julianday('now') - julianday(h.started_at)) * 86400000 AS REAL)) ELSE 0 END`;
  const minsExpr = `MAX(0.0, CASE WHEN i.duration_ms > 0 THEN MIN(${rawMs}, i.duration_ms * 1.1) ELSE ${rawMs} END / 60000.0)`;
  const rows = db.all<{ userId: string; userName: string; kind: 'listen' | 'watch'; top_title: string | null; plays: number; minutes: number }>(
    `SELECT h.user_id AS userId,
            COALESCE(CASE WHEN o.id IS NOT NULL THEN o.display_name || ' › ' || u.display_name ELSE u.display_name END, 'Deleted user') AS userName,
            CASE WHEN i.type IN ('track', 'bookpart', 'podcastepisode') THEN 'listen' ELSE 'watch' END AS kind,
            CASE WHEN i.type = 'episode' THEN COALESCE(g.title, i.title)
                 WHEN i.type = 'track' THEN COALESCE(g.title, i.title)
                 WHEN i.type IN ('bookpart', 'podcastepisode') THEN COALESCE(p.title, i.title)
                 WHEN i.title IS NOT NULL THEN i.title
                 WHEN h.channel_id IS NOT NULL THEN COALESCE(c.name, 'Live TV')
                 ELSE NULL END AS top_title,
            COUNT(*) AS plays, COALESCE(SUM(${minsExpr}), 0) AS minutes
     FROM play_history h
     LEFT JOIN items i ON i.id = h.item_id
     LEFT JOIN items p ON p.id = i.parent_id
     LEFT JOIN items g ON g.id = i.grandparent_id
     LEFT JOIN channels c ON c.id = h.channel_id
     LEFT JOIN users u ON u.id = h.user_id
     LEFT JOIN users o ON o.id = u.parent_user_id
     WHERE h.started_at >= ?
     GROUP BY h.user_id, kind, top_title`,
    since,
  );
  const people = new Map<string, ActivitySummaryUser & { best: number }>();
  for (const r of rows) {
    let p = people.get(r.userId);
    if (!p) people.set(r.userId, p = { userId: r.userId, userName: r.userName, plays: 0, watchMinutes: 0, listenMinutes: 0, top: null, best: -1 });
    p.plays += r.plays;
    if (r.kind === 'listen') p.listenMinutes += r.minutes;
    else p.watchMinutes += r.minutes;
    if (r.top_title && r.minutes > p.best) {
      p.best = r.minutes;
      p.top = r.top_title;
    }
  }
  const users = [...people.values()]
    .map(({ best: _best, ...p }) => ({ ...p, watchMinutes: Math.round(p.watchMinutes), listenMinutes: Math.round(p.listenMinutes) }))
    .sort((a, b) => b.watchMinutes + b.listenMinutes - (a.watchMinutes + a.listenMinutes) || b.plays - a.plays);
  return { days, from: since, to: new Date(nowMs).toISOString(), users };
}

/** "Hours" for the weekly activity line: "45 min", "3 h 10 min". Pure. */
export function minutesText(min: number): string {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}

/** The weekly Recent activity line: "This week: Ana 5 h 10 min (most: The Bear), Petrica 40 min (most: Adele)". Pure. */
export function weeklyMessage(s: ActivitySummary): string | null {
  if (!s.users.length) return null;
  const parts = s.users.slice(0, 8).map((u) => `${u.userName} ${minutesText(u.watchMinutes + u.listenMinutes)}${u.top ? ` (most: ${u.top})` : ''}`);
  const more = s.users.length > 8 ? ` and ${s.users.length - 8} more` : '';
  return `This week: ${parts.join(', ')}${more}`;
}

/** What a play counts as on the Statistics page: films, TV episodes, music, live TV, or anything else (videos, books…). */
export const STATS_KINDS = ['movies', 'tv', 'music', 'live', 'other'] as const;

const KIND_SQL = `CASE WHEN h.item_id IS NULL AND h.channel_id IS NOT NULL THEN 'live' WHEN i.type = 'movie' THEN 'movies'
  WHEN i.type = 'episode' THEN 'tv' WHEN i.type = 'track' THEN 'music' ELSE 'other' END`;
const RAW_MS = `CASE WHEN COALESCE(h.duration_ms, 0) > 0 THEN h.duration_ms WHEN h.ended_at IS NULL THEN MAX(0, CAST((julianday('now') - julianday(h.started_at)) * 86400000 AS REAL)) ELSE 0 END`;
const MINS = `MAX(0.0, CASE WHEN i.duration_ms > 0 THEN MIN(${RAW_MS}, i.duration_ms * 1.1) ELSE ${RAW_MS} END / 60000.0)`;

const emptyKinds = (): Record<StatsKind, number> => ({ movies: 0, tv: 0, music: 0, live: 0, other: 0 });

/** Bucket length for the play history chart: days for a week or two, weeks up to a quarter, else 30-day months. Pure. */
export function historyBucketDays(days: number): number {
  return days <= 14 ? 1 : days <= 120 ? 7 : 30;
}

/**
 * The Statistics page's breakdowns over the last `days`: each person's minutes by kind, the play history in buckets
 * (minutes by kind, oldest first, the last bucket ending now) and the most played films, shows and artists with how
 * many people played them. `userId` narrows the history and the top lists to one person (not the per-person minutes).
 */
export function statsBreakdown(days: number, userId: string | null = null, nowMs = Date.now()): StatsBreakdown {
  const since = new Date(nowMs - days * 86400000).toISOString();
  const kindRows = db.all<{ userId: string; kind: StatsKind; minutes: number }>(
    `SELECT h.user_id AS userId, ${KIND_SQL} AS kind, COALESCE(SUM(${MINS}), 0) AS minutes
     FROM play_history h LEFT JOIN items i ON i.id = h.item_id WHERE h.started_at >= ? GROUP BY h.user_id, kind`, since);
  const byUserKind: Record<string, Record<StatsKind, number>> = {};
  for (const r of kindRows) (byUserKind[r.userId] ??= emptyKinds())[r.kind] += Math.round(r.minutes);

  const who = userId ? ' AND h.user_id = ?' : '';
  const whoParams = userId ? [userId] : [];
  const step = historyBucketDays(days);
  const buckets = Math.max(1, Math.ceil(days / step));
  const history: StatsBreakdown['history'] = [];
  for (let b = buckets - 1; b >= 0; b--) {
    const end = nowMs - b * step * 86400000;
    history.push({ start: new Date(end - step * 86400000).toISOString(), end: new Date(end).toISOString(), minutes: emptyKinds() });
  }
  const histRows = db.all<{ bucket: number; kind: StatsKind; minutes: number }>(
    `SELECT CAST((julianday(?) - julianday(h.started_at)) / ? AS INTEGER) AS bucket, ${KIND_SQL} AS kind, COALESCE(SUM(${MINS}), 0) AS minutes
     FROM play_history h LEFT JOIN items i ON i.id = h.item_id WHERE h.started_at >= ?${who} GROUP BY bucket, kind`,
    new Date(nowMs).toISOString(), step, history[0].start, ...whoParams);
  for (const r of histRows) {
    const slot = history[buckets - 1 - r.bucket];
    if (slot) slot.minutes[r.kind] += Math.round(r.minutes);
  }

  const top = (group: string, title: string, poster: string, where: string): StatsTopGroupEntry[] =>
    db.all<{ itemId: string; title: string; poster: string | null; plays: number; users: number }>(
      `SELECT ${group} AS itemId, ${title} AS title, ${poster} AS poster, COUNT(*) AS plays, COUNT(DISTINCT h.user_id) AS users
       FROM play_history h JOIN items i ON i.id = h.item_id LEFT JOIN items g ON g.id = i.grandparent_id
       WHERE h.started_at >= ? AND ${where}${who}
       GROUP BY ${group} HAVING ${title} IS NOT NULL ORDER BY plays DESC, SUM(${MINS}) DESC LIMIT 6`,
      since, ...whoParams,
    ).map((r) => ({ itemId: r.itemId, title: r.title, posterUrl: imageUrl(r.poster), plays: r.plays, users: r.users }));

  return {
    byUserKind,
    history,
    bucketDays: step,
    topMovies: top('i.id', 'i.title', 'i.poster', "i.type = 'movie'"),
    topShows: top('i.grandparent_id', 'g.title', 'g.poster', "i.type = 'episode' AND i.grandparent_id IS NOT NULL"),
    topArtists: top('i.grandparent_id', 'g.title', 'COALESCE(g.poster, g.thumb)', "i.type = 'track' AND i.grandparent_id IS NOT NULL"),
  };
}
