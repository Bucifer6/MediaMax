import { Stack, router, useCanGoBack, useRootNavigationState, useSegments, type ErrorBoundaryProps } from 'expo-router';
import { clearPlanned, watchEpisodeAlerts } from '@/player/episodeAlerts';
import { clearWatchNext } from '@/player/watchNext';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { addHingeListener, getHinge, isAvailable as isHingeAvailable } from 'expo-hinge';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, Platform, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CarBridge } from '@/car/CarBridge';
import { CastProvider } from '@/cast';
import { BrandSplash } from '@/components/BrandSplash';
import { CrashScreen } from '@/components/CrashScreen';
import { KeyboardProvider } from '@/components/KeyboardAware';
import { NavBar } from '@/components/NavBar';
import { ToastHost } from '@/components/Toast';
import { BleedProvider, SafeSides, useBleed } from '@/components/Screen';
import { ScreenChrome } from '@/components/StackSpace';
import { RAIL_WIDTH, railMode } from '@/components/TabBar';
import { T } from '@/components/Text';
import { syncLocale, t as tr } from '@/i18n';
import { nextNowPlayingPresentation, nowPlayingPresentation, type NowPlayingPresentation } from '@/player/npPresentation';
import { DjProvider } from '@/state/dj';
import { DownloadsProvider } from '@/state/downloads';
import { MusicProvider } from '@/state/music';
import { RemoteProvider, useRemote } from '@/state/remote';
import { SessionProvider, useSession } from '@/state/session';
import { SyncPlayProvider } from '@/state/syncplay';
import { ThemeProvider, ThemeWidthInset, useTheme } from '@/theme';
import { useResolvedTheme } from '@/theme/appearance';
import { useTVMenuKeyManager } from '@/tv';
import { AmbientMode } from '@/tv/Ambient';
import { bleedBesideRail } from '@/utils/bleed';
import { appStack, besideRail, routeChrome } from '@/utils/chrome';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** Root error boundary (expo-router wraps the root layout with it): a friendly restart screen instead of a crash. */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  SplashScreen.hideAsync().catch(() => undefined);
  return <CrashScreen {...props} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      {/* Keyboard insets for forms and sheets (Android 15+ is edge-to-edge, so the window no longer resizes). */}
      <KeyboardProvider>
        <SessionProvider>
          <ThemedApp />
        </SessionProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

function ThemedApp() {
  const { branding, user, api, status } = useSession();
  /** The profile alerts were last planned for: another profile signing in re-plans at once (not after 6 hours). */
  const plannedFor = useRef<string | null>(null);
  // New-episode alerts (opt-in per device): re-planned from the server's calendar when the app comes to the front.
  useEffect(() => {
    if (api && user) {
      const switched = plannedFor.current !== null && plannedFor.current !== user.id;
      plannedFor.current = user.id;
      if (switched) clearWatchNext();
      return watchEpisodeAlerts(api, switched);
    }
    // Only when really signed out: `user` is also null while the session boots (every cold start) or reconnects,
    // and clearing then would drop the planned alerts and the home screen's Play Next row for no reason.
    if (status !== 'signed-out' && status !== 'no-server') return undefined;
    plannedFor.current = null;
    // Signed out: nothing of the previous profile stays on the home screen or in alerts.
    clearWatchNext();
    void clearPlanned().catch(() => undefined);
    return undefined;
  }, [api, user?.id, status]);
  // Interface language: the profile's choice, else this device's. Screens re-mount when it changes.
  const locale = syncLocale(user?.preferences?.uiLanguage);
  // Theme: the profile's pick, else (with "Match system", see Settings → Theme) the server's light/dark theme matching the device.
  const theme = useResolvedTheme(branding, user?.preferences?.themeId);
  return (
    <ThemeProvider theme={theme}>
      <CastProvider>
        <DownloadsProvider>
          <MusicProvider>
            {/* DJ mode: two-deck automatic mixes (phone / TV; CarPlay and Android Auto stay on MusicProvider) */}
            <DjProvider>
              {/* CarPlay / Android Auto (renders nothing; absent in Expo Go and TV builds) */}
              <CarBridge locale={locale} />
              {/* Remote control ("Play on…"): reports player state, applies commands from your other devices */}
              <RemoteProvider>
                <SyncPlayProvider>
                  <Navigation key={locale} />
                </SyncPlayProvider>
              </RemoteProvider>
            </DjProvider>
          </MusicProvider>
        </DownloadsProvider>
      </CastProvider>
    </ThemeProvider>
  );
}

/** Now Playing's presentation for this device (see src/player/npPresentation.ts). */
function deviceNowPlayingPresentation(): NowPlayingPresentation {
  let hasHinge = false;
  try {
    hasHinge = isHingeAvailable() && getHinge() != null;
  } catch {
    // no native module (Expo Go, web)
  }
  return nowPlayingPresentation({ isTV: Platform.isTV, isPad: (Platform as { isPad?: boolean }).isPad === true, hasHinge, screen: Dimensions.get('screen') });
}

/** Screens reachable without being signed in. */
const PUBLIC = new Set(['connect', 'login']);
/** Account links (invite, set-password): public too, and they open before a server is added (they bring their own). */
const LINKS = new Set(['invite', 'set-password']);
const isPublicRoute = (name: string) => PUBLIC.has(name) || LINKS.has(name.split('/')[0]);
/**
 * Screens drawn edge to edge that apply the side safe areas to their own controls (not wrapped in SafeSides). Other
 * screens keep their content inside SafeSides and extend only their artwork under the safe areas (FullBleed, bleedScroll).
 */
const FULL_BLEED = new Set(['player/[id]', 'live/[id]', 'source-player', 'music', 'photo/[id]', 'settings/wrapped']);

function useAuthGuard() {
  const { status, needsProfilePick } = useSession();
  const segments = useSegments();
  const nav = useRootNavigationState();
  const first = segments[0] as string | undefined;
  const second = (segments as string[])[1];
  const prevStatus = useRef(status);

  useEffect(() => {
    // The last settled status (a Retry passes through 'booting').
    const was = prevStatus.current;
    if (status !== 'booting') prevStatus.current = status;
    if (!nav?.key || status === 'booting') return;
    const atRoot = !first || first === 'index';
    if (status === 'no-server') {
      if (first !== 'connect' && !(first && LINKS.has(first))) router.replace('/connect');
    } else if (status === 'signed-out') {
      if (!first || !isPublicRoute(first)) router.replace('/login');
    } else if (status === 'signed-in') {
      // Into the app with dismissTo: back to the tabs still under the sign-in (a sign-out replaces only the screen on
      // top) rather than a second tabs navigator over them; with none under it, it replaces the screen as replace does.
      if (needsProfilePick) {
        if (first !== 'profiles' && first !== 'profile-edit') router.replace('/profiles');
      } else if (atRoot || first === 'login' || first === 'profiles') router.dismissTo('/(tabs)');
      // Back online after starting offline: a TV was sent to the Downloads tab, which TVs don't support (empty).
      else if (Platform.isTV && was === 'offline' && first === '(tabs)' && second === 'downloads') router.replace('/(tabs)');
    } else if (status === 'offline') {
      if (atRoot || first === 'login') router.dismissTo('/(tabs)/downloads');
    }
  }, [status, first, second, nav?.key, needsProfilePick]);
}

function Navigation() {
  const t = useTheme();
  const { api, status } = useSession();
  useAuthGuard();
  useTVMenuKeyManager(useCanGoBack());
  // Boot gate: a cold-start deep link (Android TV "Play Next" tile, a pairing QR link…) renders its screen at once,
  // before the session has read the saved server and token, and every signed-in screen calls useApi(), which throws
  // without a server. Screens wait (under the splash) until the first boot is over and a client exists; later
  // reconnects (status 'booting' again) keep the screens that are already open.
  const booted = useRef(false);
  if (status !== 'booting') booted.current = true;
  const ready = !!api && booted.current;
  const background = t.colors.background;
  const screenLayout = useCallback(
    ({ route, children }: { route: { name: string }; children: React.ReactElement }) =>
      ready || isPublicRoute(route.name) ? (
        // Each screen knows whether it has the app's bar, to size its bottom space (src/components/StackSpace.ts).
        <ScreenChrome.Provider value={routeChrome(route.name)}>
          {/* Every screen stays out of the side safe areas (landscape notch, cutouts, the iPhone Duo's side rail),
              except the full-bleed players / Now Playing / photo viewer / Wrapped, which inset their own controls.
              Screens that keep the app's navigation are laid out beside its rail on wide windows (RailSpace). */}
          {FULL_BLEED.has(route.name) ? (
            children
          ) : (
            <SafeSides>{besideRail(route.name) && !Platform.isTV ? <RailSpace>{children}</RailSpace> : children}</SafeSides>
          )}
        </ScreenChrome.Provider>
      ) : (
        <View style={{ flex: 1, backgroundColor: background }} />
      ),
    [ready, background],
  );

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(t.colors.background).catch(() => undefined);
  }, [t.colors.background]);

  // Now Playing's presentation: from device traits, upgraded (never downgraded) only while it is not in the stack.
  const rootNav = useRootNavigationState();
  // The app's stack is inside expo-router's '__root' route of the container state (src/utils/chrome.ts appStack).
  const nowPlayingMounted = !!appStack(rootNav)?.routes?.some((r) => r.name === 'music');
  const [npPresentation, setNpPresentation] = useState(deviceNowPlayingPresentation);
  // expo-hinge attaches to the key window asynchronously, so the first read can miss the hinge on a folded iPhone Duo.
  // Re-check once it reports (a boolean, so hinge angle changes don't re-render the whole stack).
  const [hingeSeen, setHingeSeen] = useState(false);
  useEffect(() => {
    try {
      if (!isHingeAvailable()) return;
      if (getHinge() != null) setHingeSeen(true);
      const sub = addHingeListener((e) => {
        if (e.hinge != null) setHingeSeen(true);
      });
      return () => sub.remove();
    } catch {
      return; // no native module (Expo Go, web)
    }
  }, []);
  useEffect(() => {
    setNpPresentation((cur) => nextNowPlayingPresentation(cur, deviceNowPlayingPresentation(), nowPlayingMounted));
  }, [t.width, t.height, nowPlayingMounted, hingeSeen]);

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }}>
      <StatusBar style={t.dark ? 'light' : 'dark'} />
      <Stack
        screenLayout={screenLayout}
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: t.colors.background },
          animation: t.isTV ? 'fade' : Platform.OS === 'android' ? 'fade_from_bottom' : 'default',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="connect" options={{ animation: 'fade' }} />
        <Stack.Screen name="login" options={{ animation: 'fade' }} />
        <Stack.Screen name="profiles" options={{ animation: 'fade' }} />
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="player/[id]" options={{ presentation: 'fullScreenModal', animation: 'fade', orientation: t.isTV ? undefined : 'all' }} />
        <Stack.Screen name="live/[id]" options={{ presentation: 'fullScreenModal', animation: 'fade', orientation: t.isTV ? undefined : 'all' }} />
        <Stack.Screen name="live/multiview" options={{ presentation: 'fullScreenModal', animation: 'fade', orientation: t.isTV ? undefined : 'all' }} />
        {/* Now Playing fills the window. On iOS 'modal' is a page sheet, which on regular-width windows (iPad, the
            iPhone Duo's inner display, unfolded Folds) is a smaller centred card; devices that can have such a
            window get a full-screen modal (Now Playing has its own close button). Phones keep the swipe-down sheet.
            Chosen from device traits, not the window, so it never changes while Now Playing is mounted. */}
        <Stack.Screen name="music" options={{ presentation: npPresentation, animation: t.isTV ? 'fade' : 'slide_from_bottom' }} />
        <Stack.Screen name="photo/[id]" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
        <Stack.Screen name="settings/wrapped" options={{ presentation: 'fullScreenModal', animation: 'fade', orientation: t.isTV ? undefined : 'all' }} />
      </Stack>
      {/* Phones and tablets: the tab bar / rail and the mini player, kept over every screen opened from a tab. */}
      {t.isTV ? null : <NavBar />}
      {t.isTV ? null : <ToastHost />}
      <RemoteNotice />
      {t.isTV ? <AmbientMode /> : null}
      <BrandSplash />
    </View>
  );
}

const ACTION_TEXT: Record<string, string> = {
  get play() { return tr('common.play'); },
  get pause() { return tr('player.pause'); },
  get togglePause() { return tr('web.phoneRemote.playPause'); },
  get stop() { return tr('settings.downloadRules.stop'); },
  get seek() { return tr('app.app.seek'); },
  get next() { return tr('player.next'); },
  get previous() { return tr('web.nowPlayingScreen.previous'); },
  get setVolume() { return tr('web.controls.volume'); },
  get playItem() { return tr('app.app.playing'); },
  get playChannel() { return tr('app.app.playingChannel'); },
};

/** Brief notice when another of your devices sends a command (the video player shows its own). */
function RemoteNotice() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { lastCommand } = useRemote();
  const segments = useSegments() as string[];
  const inVideo = segments[0] === 'player' || (segments[0] === 'live' && segments[1] === '[id]');
  if (!lastCommand || inVideo) return null;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: t.isTV ? t.space.lg : insets.top + 8, alignSelf: 'center', backgroundColor: t.alpha(t.colors.surface, 0.95), borderColor: t.colors.border, borderWidth: 1, paddingHorizontal: t.space.lg, paddingVertical: t.space.sm, borderRadius: 999 }}>
      <T variant="small" weight="700">
        {tr('app.app.commandFrom', { action: ACTION_TEXT[lastCommand.action] ?? tr('app.app.remoteCommand'), device: lastCommand.from })}
      </T>
    </View>
  );
}

/**
 * A screen opened from a tab, laid out to the right of the navigation rail while the window is wide enough for one
 * (NavBar draws the rail over the root stack). The same tree in both modes, so folding or rotating never remounts it.
 */
function RailSpace({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const rail = railMode(t);
  const bleed = bleedBesideRail(useBleed(), rail);
  return (
    <View style={{ flex: 1, paddingLeft: rail ? RAIL_WIDTH : 0 }}>
      <BleedProvider value={bleed}>
        <ThemeWidthInset inset={rail ? RAIL_WIDTH : 0}>{children}</ThemeWidthInset>
      </BleedProvider>
    </View>
  );
}
