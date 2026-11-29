/**
 * Request & issue lifecycle notifications: in-app notifications (bell), notification agents (Discord, Telegram, email…)
 * and the existing JSON webhooks (dispatched in webhooks.ts).
 *
 * new request → managers · approved / declined (with reason) / available → requester · failed → managers ·
 * comments → the other side · issues: new → managers, comment/resolved/reopened → reporter (or managers).
 */
import type { Issue, MediaRequest, NotifyEvent, User } from '@mediamax/shared';
import { bus } from './events.js';
import { notify, type NewNotification, type NotifyText } from './notifications.js';
import { render, translator, tx } from './translate.js';
import { requestManagers } from './requestPerms.js';
import { dispatch, publicLink, type NotifyMessage } from './notify/agents.js';
import { logger } from '../util/log.js';

const log = logger('request-events');

const TYPE: Record<string, string> = { movie: 'Movie', show: 'Show', artist: 'Artist', album: 'Album', book: 'Book' };
/** English, for chat apps, email and webhooks (the bell shows each reader's language). */
const english = (v: NotifyText) => (typeof v === 'string' ? v : render(translator('en'), v));
const typeKey = (r: MediaRequest) => (['movie', 'show', 'artist', 'album', 'book'].includes(r.mediaType) ? r.mediaType : 'title');
const label = (r: MediaRequest) => `${r.title}${r.year ? ` (${r.year})` : ''}`;
const reqLink = (r: MediaRequest) => `/requests?id=${encodeURIComponent(r.id)}`;
const issueLink = (i: Issue) => `/issues/${encodeURIComponent(i.id)}`;
const seasonsText = (r: MediaRequest) => (r.mediaType !== 'show' ? null : r.seasonMode === 'specific' ? `Season${r.seasons.length > 1 ? 's' : ''} ${r.seasons.join(', ')}` : r.seasonMode === 'all' ? 'All seasons' : `${r.seasonMode[0].toUpperCase()}${r.seasonMode.slice(1)} season`);

function reqFields(r: MediaRequest): { name: string; value: string }[] {
  return [
    { name: 'Requested by', value: r.requestedBy.displayName },
    { name: 'Type', value: `${TYPE[r.mediaType] ?? r.mediaType}${r.also4k ? ' (+4K)' : ''}` },
    ...(seasonsText(r) ? [{ name: 'Seasons', value: seasonsText(r)! }] : []),
    { name: 'Status', value: r.status },
  ];
}

function send(m: Omit<NotifyMessage, 'url'> & { path: string }) {
  void dispatch({ ...m, url: publicLink(m.path) }).catch(() => undefined);
}

const toMany = (ids: string[], except: string | null, n: NewNotification) => {
  for (const uid of new Set(ids)) if (uid !== except) notify(uid, n);
};

function safe<T>(fn: (x: T) => void) {
  return (x: T) => {
    try {
      fn(x);
    } catch (e) {
      log.warn('Notification failed', (e as Error).message);
    }
  };
}

let started = false;
export function initRequestNotifications() {
  if (started) return;
  started = true;

  bus.on('request.created', safe((r: MediaRequest & { autoApproved?: boolean }) => {
    const auto = !!r.autoApproved;
    const who = r.requestedBy.displayName;
    const title = auto ? tx('server.notif.requestedAuto', { user: who, title: label(r) }) : tx('server.notif.newRequest', { title: label(r) });
    let asked = tx(`server.notif.requested.${typeKey(r)}`, { user: who });
    if (r.also4k) asked = tx('server.notif.plus4k', { text: asked });
    if (r.note) asked = tx('server.notif.withNote', { text: asked, note: r.note });
    const body = auto ? tx(`server.notif.autoApproved.${typeKey(r)}`) : asked;
    toMany(requestManagers(), r.requestedBy.id, { kind: 'request', itemId: null, title, body, link: reqLink(r) });
    send({ event: auto ? 'request.auto_approved' : 'request.pending', title: english(title), body: r.note ? `Note: ${r.note}` : english(body), imageUrl: null, fields: reqFields(r), path: reqLink(r), data: { request: r } });
  }));

  bus.on('request.approved', safe(({ request: r, actor, auto }: { request: MediaRequest; actor: User; auto: boolean }) => {
    if (auto) return;
    if (actor.id !== r.requestedBy.id) notify(r.requestedBy.id, { kind: 'request', itemId: null, title: tx('server.notif.requestApproved', { title: label(r) }), body: tx(r.status === 'processing' ? 'server.notif.approvedBySent' : 'server.notif.approvedBy', { user: actor.displayName }), link: reqLink(r) });
    send({ event: 'request.approved', title: `Request approved: ${label(r)}`, body: `Approved by ${actor.displayName}`, fields: reqFields(r), path: reqLink(r), data: { request: r } });
  }));

  bus.on('request.declined', safe(({ request: r, actor, reason }: { request: MediaRequest; actor: User; reason: string | null }) => {
    if (actor.id !== r.requestedBy.id) notify(r.requestedBy.id, { kind: 'request', itemId: null, title: tx('server.notif.requestDeclined', { title: label(r) }), body: reason ? tx('server.notif.reason', { reason }) : tx('server.notif.declinedBy', { user: actor.displayName }), link: reqLink(r) });
    send({ event: 'request.declined', title: `Request declined: ${label(r)}`, body: reason ? `Reason: ${reason}` : `Declined by ${actor.displayName}`, fields: reqFields(r), path: reqLink(r), data: { request: r, reason } });
  }));

  bus.on('request.available', safe((r: MediaRequest) => {
    notify(r.requestedBy.id, { kind: 'request', itemId: r.itemId, title: tx('server.notif.nowAvailable', { title: label(r) }), body: tx('server.notif.readyToWatch'), link: r.itemId ? `/item/${r.itemId}` : reqLink(r) });
    send({ event: 'request.available', title: `Now available: ${label(r)}`, body: `Requested by ${r.requestedBy.displayName}`, fields: reqFields(r), path: r.itemId ? `/item/${r.itemId}` : reqLink(r), data: { request: r } });
  }));

  bus.on('request.failed', safe(({ request: r }: { request: MediaRequest }) => {
    toMany(requestManagers(), null, { kind: 'request', itemId: null, title: tx('server.notif.requestFailed', { title: label(r) }), body: r.error ?? tx('server.notif.sendFailed'), link: reqLink(r) });
    send({ event: 'request.failed', title: `Request failed: ${label(r)}`, body: r.error ?? 'Sending to the download manager failed', fields: reqFields(r), path: reqLink(r), data: { request: r } });
  }));

  bus.on('request.comment', safe(({ request: r, user, body }: { request: MediaRequest; user: User; body: string }) => {
    const n: NewNotification = { kind: 'request', itemId: null, title: tx('server.notif.commented', { user: user.displayName, title: label(r) }), body: body.slice(0, 200), link: reqLink(r) };
    if (user.id === r.requestedBy.id) toMany(requestManagers(), user.id, n);
    else notify(r.requestedBy.id, n);
    send({ event: 'request.comment', title: english(n.title), body, fields: reqFields(r), path: reqLink(r), data: { request: r } });
  }));

  const issueFields = (i: Issue) => [
    { name: 'Problem', value: i.kind },
    ...(i.season != null ? [{ name: 'Episode', value: i.episode != null ? `S${String(i.season).padStart(2, '0')}E${String(i.episode).padStart(2, '0')}` : `Season ${i.season}` }] : []),
    { name: 'Reported by', value: i.createdBy?.displayName ?? 'Unknown' },
  ];
  const issueEvent = (ev: NotifyEvent, i: Issue, title: string, body: string) => send({ event: ev, title, body, fields: issueFields(i), path: issueLink(i), data: { issue: i } });

  bus.on('issue.created', safe(({ issue: i, user }: { issue: Issue; user: User }) => {
    const title = tx(`server.notif.newIssue.${['video', 'audio', 'subtitle'].includes(i.kind) ? i.kind : 'other'}`, { title: i.title });
    toMany(requestManagers(), user.id, { kind: 'issue', itemId: i.itemId, title, body: i.message.slice(0, 200), link: issueLink(i) });
    issueEvent('issue.created', i, english(title), i.message);
  }));
  bus.on('issue.comment', safe(({ issue: i, user, body }: { issue: Issue; user: User; body: string }) => {
    const n: NewNotification = { kind: 'issue', itemId: i.itemId, title: tx('server.notif.issueReply', { user: user.displayName, title: i.title }), body: body.slice(0, 200), link: issueLink(i) };
    if (i.createdBy && user.id !== i.createdBy.id) notify(i.createdBy.id, n);
    else toMany(requestManagers(), user.id, n);
    issueEvent('issue.comment', i, english(n.title), body);
  }));
  for (const [ev, word] of [['issue.resolved', 'resolved'], ['issue.reopened', 'reopened']] as const) {
    bus.on(ev, safe(({ issue: i, user }: { issue: Issue; user: User }) => {
      const title = tx(`server.notif.issue.${word}`, { title: i.title });
      const by = tx(`server.notif.issue.${word}By`, { user: user.displayName });
      if (i.createdBy && user.id !== i.createdBy.id) notify(i.createdBy.id, { kind: 'issue', itemId: i.itemId, title, body: by, link: issueLink(i) });
      issueEvent(ev, i, english(title), english(by));
    }));
  }
}
