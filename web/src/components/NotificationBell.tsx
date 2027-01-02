import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AppNotification, NotificationKind } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { useServerEvent } from '../hooks';
import { Icon, type IconName } from './Icon';
import { Img } from './ui';
import { relativeTime } from '../utils/format';
import { t as tr } from '../i18n';

/** The placeholder picture of a notification without artwork. */
const KIND_ICON: Record<NotificationKind, IconName> = { 'new-episode': 'shows', 'new-movie': 'film', 'new-show': 'shows', 'new-album': 'music', 'new-book': 'book', request: 'inbox', issue: 'flag', computer: 'monitor' };

/** Top-bar bell: unread count, a dropdown of recent notifications, live updates over the WebSocket. */
export function NotificationBell() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = () =>
    api.discovery.notifications(30).then((r) => {
      setItems(r.items);
      setUnread(r.unread);
    }).catch(() => undefined);
  useEffect(() => {
    void load();
  }, []);
  useServerEvent((ev) => {
    if (ev.type === 'notification') {
      setItems((l) => [ev.notification, ...l.filter((n) => n.id !== ev.notification.id)].slice(0, 30));
      setUnread(ev.unread);
      // The live copy is in the account's saved language; reload for this device's language.
      void load();
    }
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };
  const markAll = async () => {
    try {
      const r = await api.discovery.markRead();
      setUnread(r.unread);
      const now = new Date().toISOString();
      setItems((l) => l.map((n) => (n.readAt ? n : { ...n, readAt: now })));
    } catch {
      /* ignore */
    }
  };
  const openOne = (n: AppNotification) => {
    setOpen(false);
    if (!n.readAt) {
      setItems((l) => l.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)));
      api.discovery.markRead([n.id]).then((r) => setUnread(r.unread)).catch(() => undefined);
    }
  };

  return (
    <div className="notif" ref={ref}>
      <button className={`btn-icon notif-btn ${open ? 'active' : ''}`} onClick={toggle} aria-label={unread ? tr('web.notificationBell.notificationsUnread', { unread }) : tr('admin.serverSettings.notifications')} aria-expanded={open} aria-haspopup="dialog">
        <Icon name="bell" size={20} />
        {unread > 0 && <span className="notif-count">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="dialog" aria-label={tr('admin.serverSettings.notifications')}>
          <header className="notif-head">
            <strong>{tr('admin.serverSettings.notifications')}</strong>
            {unread > 0 && <button className="btn btn-sm" onClick={markAll}>{tr('web.notificationBell.markAllRead')}</button>}
          </header>
          {items.length ? (
            <ul className="notif-list">
              {items.map((n) => (
                <li key={n.id} className={n.readAt ? '' : 'unread'}>
                  <Link to={n.link || (n.itemId ? `/item/${n.itemId}` : '/calendar')} onClick={() => openOne(n)} className="notif-item">
                    <span className="notif-art"><Img src={n.imageUrl} width={160} alt="" fallback={<Icon name={KIND_ICON[n.kind] ?? 'bell'} size={18} />} /></span>
                    <span className="notif-text">
                      <span className="notif-title">{n.title}</span>
                      {n.body && <span className="notif-body">{n.body}</span>}
                      <span className="notif-time">{relativeTime(n.createdAt)}</span>
                    </span>
                    {!n.readAt && <span className="notif-dot" aria-label={tr('web.notificationBell.unread')} />}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="notif-empty">
              <Icon name="bell" size={26} />
              <p>{tr('web.notificationBell.noNotificationsYet')}</p>
              <small className="muted">{tr('web.notificationBell.youllHearHereWhen')}</small>
            </div>
          )}
          <footer className="notif-foot">
            <Link to="/calendar" onClick={() => setOpen(false)}><Icon name="calendar" size={14} /> {tr('web.notificationBell.openCalendar')}</Link>
            <Link to="/settings/notifications" onClick={() => setOpen(false)}><Icon name="settings" size={14} /> {tr('settings.notifications')}</Link>
          </footer>
        </div>
      )}
    </div>
  );
}
