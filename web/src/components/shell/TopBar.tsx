import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../../state/app';
import { Icon } from '../Icon';
import { Avatar, Dropdown } from '../ui';
import { BrandLogo } from '../BrandLogo';
import { NotificationBell } from '../NotificationBell';
import { ProfileAvatar } from '../ProfileAvatar';
import { openPairDialog } from '../../remote/api';
import { openShortcuts } from '../Shortcuts';
import { t as tr } from '../../i18n';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** Profile avatar menu: who is signed in, switch profile, account, devices, admin, sign out. */
export function UserMenu() {
  const { user, logout, features } = useApp();
  const navigate = useNavigate();
  if (!user) return null;
  // Account profiles: "Switch profile" opens "Who's watching?" without signing out.
  const hasProfiles = !!user.parentUserId || !!user.profileCount;
  const name = user.displayName || user.username;
  return (
    <Dropdown
      className="user-menu"
      trigger={({ onClick, open }) => (
        <button className="user-btn" onClick={onClick} aria-label={tr('web.topBar.accountMenuName', { name })} aria-haspopup="menu" aria-expanded={open} title={name} data-nav>
          {hasProfiles
            ? <ProfileAvatar name={name} url={user.avatarUrl} color={user.profileColor} size={32} kids={false} />
            : <Avatar name={name} url={user.avatarUrl} size={32} />}
          {user.isKids && <span className="user-kids" aria-label={tr('admin.users.kidsProfile')}>{tr('web.topBar.kids')}</span>}
        </button>
      )}
      items={[
        { label: <span className="um-profile"><strong>{name}</strong><small>{user.parentUserId ? `${user.isKids ? tr('admin.users.kidsProfile') : tr('settings.profile')} · ${user.ownerName}` : user.isAdmin ? tr('admin.users.administrator') : tr('web.topBar.signedIn')}</small></span>, disabled: true },
        ...(hasProfiles ? [{ get label() { return tr('settings.profiles.switchProfile'); }, icon: 'users' as const, onClick: () => navigate('/profiles') }] : []),
        { get label() { return tr('web.topBar.accountSettings'); }, icon: 'settings', onClick: () => navigate('/settings') },
        { divider: true, label: '' },
        { get label() { return tr('settings.yourYear'); }, icon: 'sparkles', onClick: () => navigate('/wrapped') },
        // Phone remote (QR pairing): the TV shows a code; a phone opens the remote.
        { label: document.documentElement.classList.contains('tv') ? tr('player.phoneRemote') : tr('web.topBar.pairAPhoneAs'), icon: 'device', onClick: openPairDialog },
        { get label() { return tr('settings.deviceCaps.remoteControl'); }, icon: 'tv', onClick: () => navigate('/remote') },
        ...(features.linkCodes && !user.parentUserId ? [{ get label() { return tr('settings.linkADevice'); }, icon: 'link' as const, onClick: () => navigate('/link') }] : []),
        { get label() { return tr('web.help.keyboardShortcuts'); }, icon: 'keyboard', onClick: openShortcuts },
        ...(user.isAdmin ? [{ get label() { return tr('web.topBar.adminDashboard'); }, icon: 'shield' as const, onClick: () => navigate('/admin') }] : []),
        ...(features.profilePicker && !hasProfiles ? [{ get label() { return tr('web.topBar.switchUser'); }, icon: 'users' as const, onClick: () => void logout().then(() => navigate('/login?profiles=1')) }] : []),
        { divider: true, label: '' },
        { get label() { return tr('settings.signOut'); }, icon: 'logout', danger: true, onClick: () => void logout().then(() => navigate('/login')) },
      ]}
    />
  );
}

/**
 * Sticky translucent top bar: (phones: menu, back, brand) · global search field (opens the command palette; ⌘K / Ctrl K
 * / "/") · notifications · profile menu. Transparent over a hero until the page scrolls.
 */
export function TopBar({ scrolled, onSearch, onMenu, serverLabel, drawerOpen }: { scrolled: boolean; onSearch: () => void; onMenu: () => void; serverLabel: string; drawerOpen: boolean }) {
  const navigate = useNavigate();
  const loc = useLocation();
  // Every page but Home has a way back: the previous page, or Home when this one was opened directly (a link).
  const canGoBack = loc.pathname !== '/';
  const goBack = () => (loc.key === 'default' ? navigate('/') : navigate(-1));
  return (
    <header className={`topbar ${scrolled ? 'scrolled' : ''}`}>
      <div className="topbar-start">
        <button className="btn-icon topbar-menu" onClick={onMenu} aria-label={tr('web.topBar.menuLibrariesAndPages')} aria-expanded={drawerOpen} title={tr('web.topBar.menu')}>
          <Icon name="menu" size={20} />
        </button>
        {canGoBack && (
          <button className="btn-icon topbar-back" onClick={goBack} aria-label={tr('player.back')} title={tr('player.back')}>
            <Icon name="chevronLeft" size={22} />
          </button>
        )}
        <Link to="/" className="topbar-brand" aria-label={tr('web.topBar.serverlabelHome', { serverLabel })}>
          <BrandLogo height={24} />
        </Link>
      </div>
      <button className="topbar-search cmd-trigger" onClick={onSearch} aria-label={tr('web.topBar.searchTitlesPeopleAnd')} aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K /" data-nav>
        <Icon name="search" size={17} />
        <span className="topbar-search-text">{tr('web.commandPalette.searchTitlesPeoplePages')}</span>
        <kbd className="topbar-kbd">{isMac ? '⌘' : tr('web.topBar.ctrl')} K</kbd>
      </button>
      <div className="topbar-end">
        <NotificationBell />
        <UserMenu />
      </div>
    </header>
  );
}
