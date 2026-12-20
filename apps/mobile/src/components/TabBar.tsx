import type { Tabs } from 'expo-router';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { formatTime } from '@/utils/format';
import { setTabBarFocused } from '@/tv/focusGate';
import { getTabBarCover, subscribeTabBarCover, tabBarBottomSpace } from '@/utils/stackSpace';
import { clearTabsBridge, setTabsBridge } from '@/state/tabsBridge';
import { Focusable, type FocusableRef } from './Focusable';
import { Icon, type IconName } from './Icon';
import { BrandWordmark } from './BrandWordmark';
import { NotificationBell } from './NotificationBell';
import { Img } from './Img';
import { MiniPlayer } from './MiniPlayer';
import { T } from './Text';
import { t as tr } from '@/i18n';
import { tabVisible } from '@/utils/tabs';

type BottomTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

export const TAB_META: Record<string, { label: string; icon: IconName; iconActive: IconName }> = {
  index: { get label() { return tr('nav.home'); }, icon: 'home-outline', iconActive: 'home' },
  libraries: { get label() { return tr('roulette.library'); }, icon: 'albums-outline', iconActive: 'albums' },
  live: { get label() { return tr('nav.liveTv'); }, icon: 'tv-outline', iconActive: 'tv' },
  search: { get label() { return tr('nav.search'); }, icon: 'search-outline', iconActive: 'search' },
  discover: { get label() { return tr('nav.discover'); }, icon: 'compass-outline', iconActive: 'compass' },
  downloads: { get label() { return tr('settings.downloads'); }, icon: 'download-outline', iconActive: 'download' },
  settings: { get label() { return tr('nav.settings'); }, icon: 'settings-outline', iconActive: 'settings' },
  listen: { get label() { return tr('nav.music'); }, icon: 'musical-notes-outline', iconActive: 'musical-notes' },
  mylist: { get label() { return tr('nav.myList'); }, icon: 'bookmark-outline', iconActive: 'bookmark' },
  more: { get label() { return tr('nav.more'); }, icon: 'grid-outline', iconActive: 'grid' },
};

export function useVisibleTabs() {
  const caps = useCapabilities();
  // Rules in src/utils/tabs.ts: five tabs at most on phones (Music or My List, and More always), TVs keep their own bar.
  return (name: string) => name in TAB_META && tabVisible(name, caps, Platform.isTV);
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(timer);
  }, []);
  return <T variant="heading" tone="muted">{formatTime(now)}</T>;
}

export function TabBar({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const t = useTheme();
  const visible = useVisibleTabs();
  const { branding, user, switchProfile } = useSession();
  const routes = state.routes.filter((r) => visible(r.name));
  const itemRefs = useRef<Record<string, FocusableRef | null>>({});
  const lastSwitch = useRef(0);
  // For a moment after a tab opens, the other tabs show no ring or zoom: focus that Android drops on them (usually
  // Home) is sent straight back (see onFocus) and shouldn't flash on the way.
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (settleTimer.current) clearTimeout(settleTimer.current);
  }, []);
  const go = (key: string, focused: boolean) => {
    const event = emitter.emit({ type: 'tabPress', target: key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) navigateToTab(key);
  };

  if (t.isTV) {
    const logo = branding?.logoWideUrl ?? branding?.logoUrl;
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: t.space.gutter, paddingTop: t.tvSafe.top, paddingBottom: t.s(8), gap: t.space.lg, backgroundColor: 'transparent' }}>
        {logo ? <Img path={logo} width={t.s(160)} contentFit="contain" style={{ width: t.s(150), height: t.s(40) }} /> : <BrandWordmark name={branding?.serverName} width={t.s(150)} textVariant="heading" />}
        <View style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', gap: t.s(8) }}>
          {routes.map((route) => {
            const focused = state.routes[state.index]?.key === route.key;
            const meta = TAB_META[route.name];
            return (
              <Focusable
                key={route.key}
                ref={(v: FocusableRef | null) => {
                  itemRefs.current[route.key] = v;
                }}
                onPress={() => {
                  if (!focused) {
                    lastSwitch.current = Date.now();
                    setSettling(true);
                    if (settleTimer.current) clearTimeout(settleTimer.current);
                    settleTimer.current = setTimeout(() => setSettling(false), 1200);
                  }
                  go(route.key, focused);
                }}
                // Tabs open on OK (not on resting focus: passing over them loaded each screen and felt janky).
                // A screen that just opened can make Android drop focus onto another tab (often Home); right
                // after a switch, focus landing on a tab that isn't the open one goes back to the open one.
                onFocus={() => {
                  setTabBarFocused(true);
                  if (!focused && Date.now() - lastSwitch.current < 1200) {
                    const active = state.routes[state.index]?.key;
                    (active ? itemRefs.current[active] : null)?.requestTVFocus?.();
                  }
                }}
                onBlur={() => setTabBarFocused(false)}
                ring={!(settling && !focused)}
                ringRadius={999}
                focusScale={settling && !focused ? 1 : 1.06}
                // A long translation, or the mini player in the right cluster, shrinks a tab instead of overflowing.
                containerStyle={{ flexShrink: 1, minWidth: 0 }}
                style={{ paddingHorizontal: t.s(20), paddingVertical: t.s(10), borderRadius: 999, backgroundColor: focused ? t.alpha(t.colors.text, 0.14) : 'transparent', flexDirection: 'row', alignItems: 'center', gap: t.s(8) }}
              >
                {route.name === 'search' ? <Icon name="search" size={t.s(22)} color={focused ? t.colors.text : t.colors.textMuted} /> : null}
                {route.name !== 'search' ? (
                  // `small` (15 dp Android TV / 27 pt tvOS): body grew with the 10-foot minimums and the one-line
                  // bar (logo, six tabs, mini player, bell, clock, avatar) ran out of width at 960 dp.
                  <T variant="small" weight={focused ? '800' : '700'} tone={focused ? 'default' : 'muted'} numberOfLines={1} style={{ flexShrink: 1 }}>
                    {meta.label}
                  </T>
                ) : null}
              </Focusable>
            );
          })}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
          <MiniPlayer top />
          <NotificationBell />
          <Clock />
          {/* The avatar switches profile (or opens profile management when the account has none yet). */}
          <Focusable
            onPress={() => void switchProfile(user?.profileCount || user?.parentUserId ? undefined : { manage: true })}
            onFocus={() => setTabBarFocused(true)}
            onBlur={() => setTabBarFocused(false)}
            ringRadius={999}
            accessibilityLabel={tr('settings.profiles.switchProfile')}
            style={{ width: t.s(40), height: t.s(40), borderRadius: t.s(20), overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary }}
          >
            {user?.avatarUrl ? (
              <Img path={user.avatarUrl} width={t.s(40)} style={{ width: t.s(40), height: t.s(40), borderRadius: t.s(20) }} />
            ) : (
              <T variant="small" weight="800" color={t.colors.primaryText}>
                {user?.displayName?.slice(0, 1).toUpperCase() ?? '?'}
              </T>
            )}
          </Focusable>
        </View>
      </View>
    );
  }

  // Phones and tablets: the app-wide NavBar (drawn over the root stack) shows the tabs instead.
  return null;
}

/**
 * The tabs navigator's tab bar on phones and tablets: draws nothing, but hands the open tab and tab presses to the
 * app-wide NavBar (src/components/NavBar.tsx) through src/state/tabsBridge.ts. Presses emit 'tabPress' like a real
 * tab bar, so useScrollToTop works on the tab screens.
 */
export function TabsBridge({ state, emitter, navigateToTab }: BottomTabBarProps) {
  const latest = useRef({ state, emitter, navigateToTab });
  latest.current = { state, emitter, navigateToTab };
  // One function for the bridge's lifetime (the bar re-renders only when the open tab changes).
  const press = useCallback((name: string) => {
    const { state: s, emitter: em, navigateToTab: go } = latest.current;
    const route = s.routes.find((r) => r.name === name);
    if (!route) return;
    const focused = s.routes[s.index]?.key === route.key;
    const event = em.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!focused && !event.defaultPrevented) go(route.key);
  }, []);
  const active = state.routes[state.index]?.name ?? 'index';
  useLayoutEffect(() => {
    setTabsBridge({ active, press });
  }, [active, press]);
  useEffect(() => () => clearTabsBridge(press), [press]);
  return null;
}

/** Width of the side navigation rail. */
export const RAIL_WIDTH = 84;

/** Whether the tabs show as a side navigation rail (expanded width or a short landscape window) instead of a bottom bar. */
export function railMode(t: { isTV: boolean; expanded: boolean; shortLandscape: boolean }): boolean {
  return !t.isTV && (t.expanded || t.shortLandscape);
}

/**
 * Bottom padding tab screens need so content clears what floats over the bottom: the tab bar plus the mini player
 * (measured, so nothing is reserved for a hidden mini player), or on the side rail just the mini player.
 */
export function useTabBarSpace() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const cover = useSyncExternalStore(subscribeTabBarCover, getTabBarCover, getTabBarCover);
  if (t.isTV) return t.space.xl;
  // Before the first measurement: the bottom bar alone (about 52 + the bottom inset), or nothing on the rail.
  const fallback = railMode(t) ? 0 : 52 + Math.max(insets.bottom, 8);
  return tabBarBottomSpace(cover, fallback, insets.bottom);
}
