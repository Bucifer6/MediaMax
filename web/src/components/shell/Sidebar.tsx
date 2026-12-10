import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import type { Library } from '@mediamax/shared';
import { Icon, type IconName } from '../Icon';
import { BrandLogo } from '../BrandLogo';
import { libraryIcon } from '../../utils/items';
import { useApp } from '../../state/app';
import { advancedDjEnabled } from '../../player/djAccess';
import { t } from '../../i18n';
import { safeExternalUrl } from '../../api/client';

/** One sidebar destination. Collapsed (icon rail) the label becomes the tooltip. */
export function NavItem({ to, icon, label, end, badge, title }: { to: string; icon: IconName; label: string; end?: boolean; badge?: ReactNode; title?: string }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`} title={title ?? label} data-nav>
      <span className="nav-icon"><Icon name={icon} size={20} /></span>
      <span className="nav-label">{label}</span>
      {badge}
    </NavLink>
  );
}

function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="nav-section-head">
      <span className="nav-section-label">{children}</span>
      {action}
    </div>
  );
}

/** A collapsible group ("More"). Open state is remembered per device. */
function NavGroup({ id, label, icon, open, onToggle, children }: { id: string; label: string; icon: IconName; open: boolean; onToggle: (id: string) => void; children: ReactNode }) {
  return (
    <div className={`nav-group ${open ? 'open' : ''}`}>
      <button type="button" className="nav-item nav-group-head" aria-expanded={open} aria-controls={`nav-${id}`} onClick={() => onToggle(id)} title={label} data-nav>
        <span className="nav-icon"><Icon name={icon} size={20} /></span>
        <span className="nav-label">{label}</span>
        <Icon name="chevronDown" size={16} className="nav-group-chev" />
      </button>
      <div className="nav-group-body" id={`nav-${id}`} role="group" aria-label={label} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

/** Reorder the pinned libraries: up / down buttons per row (keyboard friendly), Done / Reset. */
function LibraryEditor({ libraries, onSave, onReset, onDone }: { libraries: Library[]; onSave: (ids: string[]) => void; onReset: () => void; onDone: () => void }) {
  const [ids, setIds] = useState(() => libraries.map((l) => l.id));
  const byId = new Map(libraries.map((l) => [l.id, l]));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    const next = [...ids];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setIds(next);
    onSave(next);
  };
  return (
    <div className="nav-edit" role="group" aria-label={t('nav.reorderList')}>
      <ol className="nav-edit-list">
        {ids.map((id, i) => {
          const l = byId.get(id);
          if (!l) return null;
          return (
            <li key={id} className="nav-edit-row">
              <span className="nav-icon"><Icon name={libraryIcon(l.type)} size={18} /></span>
              <span className="nav-label">{l.name}</span>
              <button type="button" className="btn-icon btn-icon-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('nav.moveUp', { name: l.name })}>
                <Icon name="chevronUp" size={16} />
              </button>
              <button type="button" className="btn-icon btn-icon-sm" onClick={() => move(i, 1)} disabled={i === ids.length - 1} aria-label={t('nav.moveDown', { name: l.name })}>
                <Icon name="chevronDown" size={16} />
              </button>
            </li>
          );
        })}
      </ol>
      <div className="nav-edit-actions">
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => { onReset(); onDone(); }}>{t('common.reset')}</button>
        <button type="button" className="btn btn-xs btn-primary" onClick={onDone}>{t('common.done')}</button>
      </div>
    </div>
  );
}

export interface SidebarModel {
  libraries: Library[];
  iptv: Library[];
  liveTv: boolean;
  dvr: boolean;
  music: boolean;
  djPlaying: boolean;
  showRequests: boolean;
  requestsLabel: string;
  pending: number;
  discover: boolean;
  showIssues: boolean;
  issuesLabel: string;
  openIssues: number;
  isAdmin: boolean;
  serverLabel: string;
  footerText?: string;
  supportUrl?: string | null;
  wsOpen: boolean;
}

const count = (n: number, key: 'nav.pending' | 'nav.open') => (n > 0 ? <span className="nav-count" aria-label={t(key, { count: n })}>{n > 99 ? '99+' : n}</span> : undefined);

/**
 * The Vibe sidebar: 248 px with labels, or a 72 px icon rail when collapsed (desktop), an off-canvas drawer under
 * 900 px. Home · Search · My List, the viewer's libraries in their own order (Edit), Live TV, listening and requests,
 * a "More" group for everything else, then Settings / Admin / Help and the collapse toggle.
 */
export function Sidebar({
  model, collapsed, onToggleCollapsed, groups, onToggleGroup, onSaveOrder, onResetOrder,
}: {
  model: SidebarModel; collapsed: boolean; onToggleCollapsed: () => void; groups: Record<string, boolean>; onToggleGroup: (id: string) => void;
  onSaveOrder: (ids: string[]) => void; onResetOrder: () => void;
}) {
  const m = model;
  // The DJ page is the advanced DJ (opt-in, Settings → Playback); a mix that is playing keeps its entry visible.
  const advancedDj = advancedDjEnabled(useApp().user);
  const [editing, setEditing] = useState(false);
  const hasLive = m.liveTv || m.iptv.length > 0;
  return (
    <aside className="sidebar rail" aria-label={t('nav.main')}>
      <div className="sidebar-head">
        <Link to="/" className="sidebar-brand rail-brand" aria-label={t('nav.serverHome', { name: m.serverLabel })} title={m.serverLabel}>
          <span className="brand-full"><BrandLogo height={26} /></span>
          <span className="brand-compact"><BrandLogo height={28} wide={false} /></span>
        </Link>
      </div>
      <nav className="sidebar-nav rail-nav">
        <div className="nav-section">
          <NavItem to="/" end icon="home" label={t('nav.home')} />
          <NavItem to="/search" icon="search" label={t('nav.search')} />
          <NavItem to="/my-list" icon="plus" label={t('nav.myList')} />
        </div>

        {m.libraries.length > 0 && (
          <div className="nav-section">
            <SectionLabel
              action={m.libraries.length > 1 && !collapsed && (
                <button type="button" className="nav-section-action" onClick={() => setEditing((e) => !e)} aria-pressed={editing} title={t('nav.reorderLibraries')}>
                  {editing ? t('common.done') : t('common.edit')}
                </button>
              )}
            >
              {t('nav.libraries')}
            </SectionLabel>
            {editing && !collapsed ? (
              <LibraryEditor libraries={m.libraries} onSave={onSaveOrder} onReset={onResetOrder} onDone={() => setEditing(false)} />
            ) : (
              m.libraries.map((l) => (
                <NavItem
                  key={l.id}
                  to={`/library/${l.id}`}
                  icon={libraryIcon(l.type)}
                  label={l.name}
                  badge={l.scanning ? <span className="nav-dot pulse" title={t('nav.scanning')} /> : undefined}
                />
              ))
            )}
          </div>
        )}

        {hasLive && (
          <div className="nav-section">
            <SectionLabel>{t('nav.live')}</SectionLabel>
            {m.liveTv && <NavItem to="/livetv" end icon="tv" label={t('nav.liveTv')} />}
            {m.liveTv && <NavItem to="/livetv/guide" icon="guide" label={t('nav.guide')} />}
            {m.liveTv && m.dvr && <NavItem to="/dvr" icon="recordOutline" label={t('nav.recordings')} />}
            {m.iptv.map((l) => (
              <NavItem key={l.id} to={`/library/${l.id}`} icon={libraryIcon(l.type)} label={l.name} badge={<span className="nav-tag">IPTV</span>} />
            ))}
          </div>
        )}

        <div className="nav-section">
          <SectionLabel>{t('nav.listenDiscover')}</SectionLabel>
          {m.music && (advancedDj || m.djPlaying) && <NavItem to="/dj" icon="music" label={t('nav.dj')} badge={m.djPlaying ? <span className="live-dot nav-live" aria-label={t('nav.mixPlaying')} /> : undefined} />}
          <NavItem to="/podcasts" icon="podcast" label={t('nav.podcasts')} />
          {m.showRequests && <NavItem to="/requests" icon="inbox" label={m.requestsLabel} badge={count(m.pending, 'nav.pending')} />}
          {m.discover && <NavItem to="/discover" icon="compass" label={t('nav.discover')} />}
          <NavGroup id="more" label={t('nav.more')} icon="grid" open={!!groups.more} onToggle={onToggleGroup}>
            <NavItem to="/calendar" icon="calendar" label={t('nav.calendar')} />
            <NavItem to="/playlists" icon="playlist" label={t('nav.playlists')} />
            <NavItem to="/collections" icon="collection" label={t('nav.collections')} />
            <NavItem to="/roulette" icon="shuffle" label={t('nav.roulette')} />
            <NavItem to="/match" icon="together" label={t('nav.movieMatch')} />
            {m.showIssues && <NavItem to="/issues" icon="flag" label={m.issuesLabel} badge={count(m.openIssues, 'nav.open')} />}
          </NavGroup>
        </div>
      </nav>
      <div className="sidebar-foot">
        <NavItem to="/settings" icon="settings" label={t('nav.settings')} />
        {m.isAdmin && <NavItem to="/admin" icon="shield" label={t('nav.admin')} />}
        <NavItem to="/help" icon="help" label={t('nav.help')} />
        <div className="sidebar-meta">
          {m.footerText && <p className="footer-text">{m.footerText}</p>}
          {safeExternalUrl(m.supportUrl, { allowMailto: true }) && (
            <a href={safeExternalUrl(m.supportUrl, { allowMailto: true })} target="_blank" rel="noopener noreferrer" className="footer-link">
              <Icon name="info" size={13} /> {t('nav.contactSupport')}
            </a>
          )}
          <div className="sidebar-meta-row">
            <span className={`ws-status ${m.wsOpen ? 'on' : ''}`} title={m.wsOpen ? t('nav.liveUpdatesOn') : t('nav.liveUpdatesOff')}>
              <span className="ws-dot" /> <span className="ws-label">{m.wsOpen ? t('nav.connected') : t('nav.offline')}</span>
            </span>
            <button type="button" className="btn-icon btn-icon-sm sidebar-collapse" onClick={onToggleCollapsed} aria-pressed={collapsed} aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')} aria-keyshortcuts="[" title={`${collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}  [`} data-nav>
              <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={18} />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
