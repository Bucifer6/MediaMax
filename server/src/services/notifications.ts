/**
 * In-app notifications, pushed live over the WebSocket as a `notification` event. New episodes of a show a viewer
 * watches (or has on My List) make one per show per scan; new movies, series, albums and books one per kind per scan
 * (named when there are a few, counted when there are more). Each person chooses the topics they hear about
 * (preferences.notifications; NOTIFICATION_TOPIC maps a kind to its topic).
 */
import { DEFAULT_NOTIFICATION_PREFS, NOTIFICATION_TOPIC } from '@mediamax/shared';
import type { AppNotification, I18nText, NotificationKind, NotificationTopic, NotificationsResponse, User } from '@mediamax/shared';
import { db, type Row } from '../db.js';
import { events, bus } from './events.js';
import { accessClause } from './items.js';
import { getUser } from './auth.js';
import { imageUrl } from './images.js';
import { newId } from '../util/ids.js';
import { nowIso, toInt } from '../util/misc.js';
import { logger } from '../util/log.js';
import { render, translator, tx, userT } from './translate.js';
import type { Translate } from './i18n/core.js';

const log = logger('notifications');
/** Keep at most this many notifications per user. */
const KEEP = 200;

/** Title and body in the reader's language (a stored key), else as stored (older rows, and people's own words). */
function toNotification(r: Row, t: Translate): AppNotification {
  let i18n: { title?: I18nText; body?: I18nText } = {};
  try {
    if (r.i18n) i18n = JSON.parse(r.i18n);
  } catch {
    /* stored text only */
  }
  return {
    id: r.id, kind: r.kind, itemId: r.item_id ?? null,
    title: i18n.title ? render(t, i18n.title) : r.title, body: i18n.body ? render(t, i18n.body) : r.body ?? null,
    imageUrl: imageUrl(r.img ?? null), createdAt: r.created_at, readAt: r.read_at ?? null, link: r.link ?? null,
  };
}

const SELECT = `SELECT n.*, COALESCE(i.thumb, i.poster, g.poster, p.poster) img FROM notifications n
  LEFT JOIN items i ON i.id = n.item_id LEFT JOIN items g ON g.id = i.grandparent_id LEFT JOIN items p ON p.id = i.parent_id`;

const unreadCount = (userId: string) => db.get<{ n: number }>('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL', userId)!.n;

export function listNotifications(user: User, limit = 50, unreadOnly = false, t: Translate = userT(user)): NotificationsResponse {
  const rows = db.all(`${SELECT} WHERE n.user_id = ? ${unreadOnly ? 'AND n.read_at IS NULL' : ''} ORDER BY n.created_at DESC, n.rowid DESC LIMIT ?`, user.id, toInt(limit, 50, 1, 200));
  return { items: rows.map((r) => toNotification(r, t)), unread: unreadCount(user.id) };
}

/** Mark some (or, with no ids, all) of the viewer's notifications read. */
export function markRead(user: User, ids?: string[] | null): { unread: number } {
  const now = nowIso();
  if (ids?.length) {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400).map(String);
      db.run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${chunk.map(() => '?').join(',')})`, now, user.id, ...chunk);
    }
  } else db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', now, user.id);
  return { unread: unreadCount(user.id) };
}

/** Title and body: a translation key (rendered in each reader's language) or plain text (someone's own words). */
export type NotifyText = I18nText | string;
export interface NewNotification { kind: NotificationKind; itemId: string | null; title: NotifyText; body?: NotifyText | null; link?: string | null }

/** Does this person want notifications of this topic (their choice, else the default)? What has none reaches everybody. */
export function wantsTopic(user: Pick<User, 'preferences'> | null, topic: NotificationTopic | undefined): boolean {
  if (!topic) return true;
  const v = user?.preferences?.notifications?.[topic];
  return typeof v === 'boolean' ? v : DEFAULT_NOTIFICATION_PREFS[topic];
}

/**
 * Send one notification, unless its topic is turned off for this person or they are gone (then null). `loaded` is the
 * person when the caller has them already (a loop over many people).
 */
export function notify(userId: string, n: NewNotification, loaded?: User): AppNotification | null {
  let user: User | null = loaded?.id === userId ? loaded : null;
  if (!user) {
    try {
      user = getUser(userId);
    } catch {
      return null; // deleted meanwhile
    }
  }
  if (!wantsTopic(user, NOTIFICATION_TOPIC[n.kind])) return null;
  const id = newId();
  const en = translator('en');
  const plain = (v: NotifyText | null | undefined) => (v == null ? null : typeof v === 'string' ? v : render(en, v));
  const keys = { ...(typeof n.title === 'object' ? { title: n.title } : {}), ...(n.body && typeof n.body === 'object' ? { body: n.body } : {}) };
  db.insert('notifications', {
    id, user_id: userId, kind: n.kind, item_id: n.itemId, title: plain(n.title)!, body: plain(n.body), created_at: nowIso(), read_at: null,
    ...(n.link ? { link: n.link } : {}), ...(Object.keys(keys).length ? { i18n: JSON.stringify(keys) } : {}),
  });
  db.run(`DELETE FROM notifications WHERE user_id = ? AND id NOT IN (SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ${KEEP})`, userId, userId);
  const notification = toNotification(db.get(`${SELECT} WHERE n.id = ?`, id)!, userT(user));
  events.toUser(userId, { type: 'notification', notification, unread: unreadCount(userId) });
  return notification;
}

/** S01E02, or "Episode 2" without a season, or nothing. */
const code = (s: number | null, e: number | null): NotifyText | null => (s != null && e != null ? `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}` : e != null ? tx('server.notif.episodeNumber', { number: e }) : null);

/** Who should hear about new episodes of `showId`: viewers who watched/started it or put it on My List. */
function showFollowers(showId: string): string[] {
  return db.all<{ uid: string }>(
    `SELECT DISTINCT ud.user_id uid FROM items e JOIN user_data ud ON ud.item_id = e.id
     WHERE e.grandparent_id = ? AND e.type = 'episode' AND (ud.played = 1 OR ud.position_ms > 0)
     UNION SELECT user_id uid FROM watchlist WHERE item_id = ?`, showId, showId).map((r) => r.uid);
}

/** Create notifications for newly added episodes (called after a library scan). Returns how many were sent. */
export function notifyNewEpisodes(itemIds: string[]): number {
  if (!itemIds.length) return 0;
  const eps: Row[] = [];
  for (let i = 0; i < itemIds.length; i += 400) {
    const chunk = itemIds.slice(i, i + 400);
    eps.push(...db.all(`SELECT id, title, idx, parent_idx, grandparent_id FROM items WHERE type = 'episode' AND grandparent_id IS NOT NULL AND id IN (${chunk.map(() => '?').join(',')})`, ...chunk));
  }
  const byShow = new Map<string, Row[]>();
  for (const e of eps) {
    if (!byShow.has(e.grandparent_id)) byShow.set(e.grandparent_id, []);
    byShow.get(e.grandparent_id)!.push(e);
  }
  let sent = 0;
  for (const [showId, list] of byShow) {
    const show = db.get<{ title: string }>('SELECT title FROM items WHERE id = ?', showId);
    if (!show) continue;
    list.sort((a, b) => (a.parent_idx ?? 0) - (b.parent_idx ?? 0) || (a.idx ?? 0) - (b.idx ?? 0));
    for (const uid of showFollowers(showId)) {
      let user: User;
      try {
        user = getUser(uid);
      } catch {
        continue;
      }
      if (user.disabled) continue;
      // Respect library access and parental limits for the episodes themselves.
      const a = accessClause(user);
      const visible = list.filter((e) => db.get(`SELECT 1 FROM items i WHERE i.id = ? AND ${a.sql}`, e.id, ...a.params));
      if (!visible.length) continue;
      const v0 = visible[0];
      const c = code(v0.parent_idx, v0.idx);
      if (!wantsTopic(user, 'newEpisodes')) continue;
      const sentTo = notify(uid, visible.length === 1
        ? { kind: 'new-episode', itemId: v0.id, title: tx('server.notif.newEpisode', { show: show.title }), body: c && v0.title ? tx('server.notif.codeAndTitle', { code: c, title: v0.title }) : c ?? v0.title ?? null }
        : { kind: 'new-episode', itemId: v0.id, title: tx('server.notif.newEpisodes', { count: visible.length, show: show.title }), body: c ?? v0.title ? tx('server.notif.fromEpisode', { episode: c ?? v0.title }) : null }, user);
      if (sentTo) sent++;
    }
  }
  if (sent) log.info(`Sent ${sent} new-episode notification(s)`);
  return sent;
}

/* ------------------------------ new in the library ------------------------------ */

/** What counts as "new" for each topic: the item that was added (not its tracks or episodes). */
const NEW_KINDS: { type: string; kind: NotificationKind; one: string; many: string }[] = [
  { type: 'movie', kind: 'new-movie', one: 'server.notif.newMovie', many: 'server.notif.newMovies' },
  { type: 'show', kind: 'new-show', one: 'server.notif.newShow', many: 'server.notif.newShows' },
  { type: 'album', kind: 'new-album', one: 'server.notif.newAlbum', many: 'server.notif.newAlbums' },
  { type: 'audiobook', kind: 'new-book', one: 'server.notif.newBook', many: 'server.notif.newBooks' },
];
/** Up to this many are named one by one; more make one counted notification. */
const NAME_UP_TO = 3;

/** Let other work run (a big scan can mean thousands of people × kinds). */
const breathe = () => new Promise<void>((r) => setImmediate(r));

/**
 * Tell people about new movies, series, albums and audiobooks (after a library scan), each person only about what
 * they can see (libraries, parental limits) and only for topics they have on. People with the same access share one
 * visibility query per kind; the loop yields every few people. Returns how many were sent.
 */
export async function notifyNewContent(itemIds: string[]): Promise<number> {
  if (!itemIds.length) return 0;
  const rows: Row[] = [];
  for (let i = 0; i < itemIds.length; i += 400) {
    const chunk = itemIds.slice(i, i + 400);
    rows.push(...db.all(`SELECT i.id, i.type, i.title, i.year, ar.title artist FROM items i LEFT JOIN items ar ON ar.id = i.parent_id AND i.type = 'album'
      WHERE i.type IN (${NEW_KINDS.map(() => '?').join(',')}) AND i.id IN (${chunk.map(() => '?').join(',')})`, ...NEW_KINDS.map((k) => k.type), ...chunk));
  }
  if (!rows.length) return 0;
  // In the order they were added (the scan's), not the database's.
  const order = new Map(itemIds.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const ofType = new Map(NEW_KINDS.map((k) => [k.type, rows.filter((r) => r.type === k.type)]));
  /** Visible ids per access clause and kind (the clause's own user id only matters for playlists, not asked for here). */
  const seenBy = new Map<string, Set<string>>();
  const name = (r: Row) => (r.artist ? `${r.title} · ${r.artist}` : r.year ? `${r.title} (${r.year})` : r.title);
  let sent = 0;
  const users = db.all<{ id: string }>('SELECT id FROM users WHERE disabled = 0').map((r) => r.id);
  for (const [n, uid] of users.entries()) {
    if (n && n % 25 === 0) await breathe();
    let user: User;
    try {
      user = getUser(uid);
    } catch {
      continue;
    }
    const kinds = NEW_KINDS.filter((k) => wantsTopic(user, NOTIFICATION_TOPIC[k.kind]) && ofType.get(k.type)!.length);
    if (!kinds.length) continue;
    const a = accessClause(user);
    const sig = a.sql + JSON.stringify(a.params.map((p) => (p === user.id ? null : p)));
    for (const k of kinds) {
      const mine = ofType.get(k.type)!;
      const key = `${k.type}\u0000${sig}`;
      let seen = seenBy.get(key);
      if (!seen) {
        seen = new Set(db.all<{ id: string }>(`SELECT i.id FROM json_each(?) j CROSS JOIN items i ON i.id = j.value WHERE ${a.sql}`, JSON.stringify(mine.map((r) => r.id)), ...a.params).map((r) => r.id));
        seenBy.set(key, seen);
      }
      const visible = mine.filter((r) => seen.has(r.id));
      if (!visible.length) continue;
      const v0 = visible[0];
      const note: NewNotification = visible.length <= NAME_UP_TO
        ? visible.length === 1
          ? { kind: k.kind, itemId: v0.id, title: tx(k.one), body: name(v0), link: `/item/${v0.id}` }
          : { kind: k.kind, itemId: v0.id, title: tx(k.many, { count: visible.length }), body: visible.map(name).join(', ') }
        : { kind: k.kind, itemId: v0.id, title: tx(k.many, { count: visible.length }), body: tx('server.notif.titlesAndMore', { titles: visible.slice(0, 2).map(name).join(', '), count: visible.length - 2 }) };
      if (notify(uid, note, user)) sent++;
    }
  }
  if (sent) log.info(`Sent ${sent} new-in-the-library notification(s)`);
  return sent;
}

bus.on('library.new', ({ itemIds, initial }: { itemIds: string[]; initial?: boolean }) => {
  try {
    notifyNewEpisodes(itemIds);
  } catch (e) {
    log.warn('New-episode notifications failed', (e as Error).message);
  }
  // A library's first scan adds everything it holds: that is not news.
  if (initial) return;
  notifyNewContent(itemIds).catch((e) => log.warn('New-content notifications failed', (e as Error).message));
});
