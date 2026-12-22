import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import type React from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AppProvider, useApp } from './state/app';
import { getLocaleRevision, onLocaleChange, syncLocale, t as tr } from './i18n';
import { ToastProvider } from './state/toast';
import { ServerMessages } from './components/ServerMessages';
import { ConfirmProvider, PageLoader } from './components/ui';
import { MusicProvider } from './player/music';
import { KaraokeProvider } from './player/karaoke';
import { NowPlayingProvider } from './player/NowPlaying';
import { Layout } from './components/Layout';
import { Icon } from './components/Icon';
import { BrandLogo } from './components/BrandLogo';
import { PRODUCT_NAME } from './brand/product';
import { Home } from './pages/Home';
import { ShortcutsHost } from './components/Shortcuts';
import { RemoteHost } from './remote/RemoteHost';
import { SelectListHost } from './tv/SelectList';
import './livetv/reminders'; // arms programme-reminder timers app-wide so they survive a reload

/** Lazy-load a route chunk; after a server upgrade old chunk names 404, so reload once. */
function lazyPage<T extends { default: React.ComponentType<any> }>(load: () => Promise<T>) {
  const key = 'mm.chunkReload';
  return lazy(() =>
    load().then(
      (m) => {
        try { sessionStorage.removeItem(key); } catch { /* ignore */ }
        return m;
      },
      (e) => {
        try {
          if (!sessionStorage.getItem(key)) {
            sessionStorage.setItem(key, '1');
            location.reload();
          }
        } catch { /* ignore */ }
        throw e;
      },
    ),
  );
}

// Home is in the main chunk (it is the first screen); everything else is a route chunk. utils/prefetch.ts warms the
// likely next ones (detail, library, search, the player) when the browser is idle or a play button is focused.
const Login = lazyPage(() => import('./pages/Login').then((m) => ({ default: m.Login })));
const NotFound = lazyPage(() => import('./pages/NotFound').then((m) => ({ default: m.NotFound })));
const SetupWizard = lazyPage(() => import('./pages/SetupWizard').then((m) => ({ default: m.SetupWizard })));
const LibraryPage = lazyPage(() => import('./pages/Library').then((m) => ({ default: m.LibraryPage })));
const ItemPage = lazyPage(() => import('./pages/ItemDetail').then((m) => ({ default: m.ItemPage })));
const SearchPage = lazyPage(() => import('./pages/Search').then((m) => ({ default: m.SearchPage })));
const LinkDevicePage = lazyPage(() => import('./pages/LinkDevice').then((m) => ({ default: m.LinkDevicePage })));
const VideoPlayer = lazyPage(() => import('./player/VideoPlayer'));
const SourcePlayerPage = lazyPage(() => import('./components/Sources'));
const LivePlayer = lazyPage(() => import('./player/LivePlayer'));
const Multiview = lazyPage(() => import('./player/Multiview'));
const LiveTvPage = lazyPage(() => import('./pages/LiveTv'));
const GuidePage = lazyPage(() => import('./pages/Guide'));
const DvrPage = lazyPage(() => import('./pages/Dvr'));
const SettingsPage = lazyPage(() => import('./pages/Settings'));
const ContainersPage = lazyPage(() => import('./pages/Containers'));
const PlaylistImportPage = lazyPage(() => import('./pages/PlaylistImport'));
const WrappedPage = lazyPage(() => import('./pages/Wrapped'));
const PodcastsPage = lazyPage(() => import('./pages/Podcasts'));
const DjPage = lazyPage(() => import('./pages/Dj'));
const DiscoverPage = lazyPage(() => import('./pages/Discover'));
const RequestsPage = lazyPage(() => import('./pages/Requests'));
const DiscoverPersonPage = lazyPage(() => import('./pages/DiscoverPerson'));
const IssuesPage = lazyPage(() => import('./pages/Issues'));
const AdminRoutes = lazyPage(() => import('./admin/AdminRoutes'));
const InvitePage = lazyPage(() => import('./pages/Invite'));
const SetPasswordPage = lazyPage(() => import('./pages/SetPassword'));
const MyListPage = lazyPage(() => import('./pages/MyList'));
const NewReleasesPage = lazyPage(() => import('./components/NewReleases'));
const CalendarPage = lazyPage(() => import('./pages/Calendar'));
const ProfilePickerPage = lazyPage(() => import('./pages/ProfilePicker'));
const HelpPage = lazyPage(() => import('./pages/Help'));
const PairPage = lazyPage(() => import('./pages/Pair'));
const PhoneRemotePage = lazyPage(() => import('./pages/PhoneRemote'));
const RoulettePage = lazyPage(() => import('./pages/Roulette'));
const MatchPage = lazyPage(() => import('./pages/Match'));
const PublicHelpShell = lazyPage(() => import('./pages/Help').then((m) => ({ default: m.PublicHelpShell })));

/** The Help Centre is readable signed out too (login screen, phone and TV apps open it in a browser). */
function HelpShell() {
  const { user } = useApp();
  return user ? <Layout /> : <PublicHelpShell />;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error(error);
  }
  render() {
    if (this.state.error) {
      return (
        <div className="fullscreen-center">
          <div className="empty-state">
            <div className="empty-icon"><Icon name="alert" size={34} /></div>
            <h3>{tr('web.app.somethingBroke')}</h3>
            <p className="muted">{this.state.error.message}</p>
            <button className="btn btn-primary" onClick={() => location.reload()}>{tr('admin.activity.reload')}</button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function Splash() {
  const { branding } = useApp();
  return (
    <div className="splash" style={{ background: branding.splash.backgroundColor }}>
      {branding.splash.logoUrl ? <img src={branding.splash.logoUrl} alt="" className="splash-logo" /> : <BrandLogo height={48} />}
      <div className="splash-bar"><span /></div>
    </div>
  );
}

function Offline() {
  const { retryBoot, branding } = useApp();
  return (
    <div className="fullscreen-center offline">
      <div className="empty-state">
        <BrandLogo height={40} />
        <div className="empty-icon" style={{ marginTop: 24 }}><Icon name="server" size={34} /></div>
        <h3>{tr('web.app.cantReachTheServer')}</h3>
        <p className="muted">{branding.serverName || PRODUCT_NAME} {tr('web.app.isntRespondingRightNow')}</p>
        <button className="btn btn-primary" onClick={retryBoot}>
          <Icon name="refresh" size={16} /> {tr('settings.retry')}
        </button>
      </div>
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { user } = useApp();
  const loc = useLocation();
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useApp();
  if (!user?.isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function Gate() {
  const { status, system, user } = useApp();
  const [localeRev, setLocaleRev] = useState(getLocaleRevision);
  useEffect(() => onLocaleChange(() => setLocaleRev(getLocaleRevision())), []);
  // Before anything below renders: the viewer's interface language (signed out: the last one used here).
  const locale = syncLocale(user ? user.preferences.uiLanguage ?? null : undefined);
  if (status === 'loading') return <Splash />;
  if (status === 'offline') return <Offline />;
  if (system?.setupRequired) return <Suspense fallback={<PageLoader />}><SetupWizard /></Suspense>;
  return (
    // Keyed by language + catalog revision: switching language or finishing a lazy catalog load re-mounts screens so every t() call re-runs.
    <Suspense key={`${locale}:${localeRev}`} fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        {/* Public: invite links are opened by people who don't have an account yet. */}
        <Route path="/invite/:code" element={<InvitePage />} />
        {/* Public: one-time set-password links for accounts moved over from Emby, Jellyfin or Plex. */}
        <Route path="/set-password/:token" element={<SetPasswordPage />} />
        <Route path="/profiles" element={<RequireAuth><ProfilePickerPage /></RequireAuth>} />
        <Route path="/play/:itemId" element={<RequireAuth><VideoPlayer /></RequireAuth>} />
        <Route path="/watch/source" element={<RequireAuth><SourcePlayerPage /></RequireAuth>} />
        <Route path="/watch/multiview" element={<RequireAuth><Multiview /></RequireAuth>} />
        <Route path="/watch/live/:channelId" element={<RequireAuth><LivePlayer /></RequireAuth>} />
        {/* Phone remote: QR pairing landing page and the full-screen remote / second screen. */}
        <Route path="/pair" element={<RequireAuth><PairPage /></RequireAuth>} />
        <Route path="/remote" element={<RequireAuth><PhoneRemotePage /></RequireAuth>} />
        <Route path="/remote/:deviceId" element={<RequireAuth><PhoneRemotePage /></RequireAuth>} />
        <Route path="/help" element={<HelpShell />}>
          <Route index element={<HelpPage />} />
          <Route path=":slug" element={<HelpPage />} />
        </Route>
        <Route element={<RequireAuth><Layout /></RequireAuth>}>
          <Route index element={<Home />} />
          <Route path="library/:libraryId" element={<LibraryPage />} />
          <Route path="item/:itemId" element={<ItemPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="livetv" element={<LiveTvPage />} />
          <Route path="livetv/guide" element={<GuidePage />} />
          <Route path="dvr" element={<DvrPage />} />
          <Route path="playlists" element={<ContainersPage kind="playlists" />} />
          <Route path="playlists/import" element={<PlaylistImportPage />} />
          <Route path="collections" element={<ContainersPage kind="collections" />} />
          <Route path="link" element={<LinkDevicePage />} />
          <Route path="wrapped" element={<WrappedPage />} />
          <Route path="podcasts" element={<PodcastsPage />} />
          <Route path="dj" element={<DjPage />} />
          <Route path="discover" element={<DiscoverPage />} />
          <Route path="requests" element={<RequestsPage />} />
          <Route path="discover/person/:personId" element={<DiscoverPersonPage />} />
          <Route path="issues" element={<IssuesPage />} />
          <Route path="issues/:issueId" element={<IssuesPage />} />
          <Route path="my-list" element={<MyListPage />} />
          <Route path="music/new-releases" element={<NewReleasesPage />} />
          <Route path="calendar" element={<CalendarPage />} />
          <Route path="roulette" element={<RoulettePage />} />
          <Route path="match" element={<MatchPage />} />
          <Route path="match/join/:code" element={<MatchPage />} />
          <Route path="match/:id" element={<MatchPage />} />
          <Route path="settings/*" element={<SettingsPage />} />
          <Route path="admin/*" element={<RequireAdmin><AdminRoutes /></RequireAdmin>} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <ShortcutsHost />
      <ServerMessages />
      <RemoteHost />
    </Suspense>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <ConfirmProvider>
          <AppProvider>
            <MusicProvider>
              <KaraokeProvider>
                <NowPlayingProvider>
                  <Gate />
                  <SelectListHost />
                </NowPlayingProvider>
              </KaraokeProvider>
            </MusicProvider>
          </AppProvider>
        </ConfirmProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
