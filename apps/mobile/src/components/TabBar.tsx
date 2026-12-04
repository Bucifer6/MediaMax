import { BlurView } from 'expo-blur';
import type { Tabs } from 'expo-router';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, ScrollView, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCapabilities, useSession } from '@/state/session';
import { DENSE_CHROME_MAX_FONT_SCALE, useTheme } from '@/theme';
import { formatTime } from '@/utils/format';
import { setTabBarFocused } from '@/tv/focusGate';
import { getTabBarCover, setTabBarCover, subscribeTabBarCover, tabBarBottomSpace } from '@/utils/stackSpace';
import { Focusable, type FocusableRef } from './Focusable';
import { Icon, type IconName } from './Icon';
import { BrandWordmark } from './BrandWordmark';
import { NotificationBell } from './NotificationBell';
import { Img } from './Img';
import { MiniPlayer } from './MiniPlayer';
import { T } from './Text';
import { t as tr } from '@/i18n';
import { highlightedTab, tabVisible } from '@/utils/tabs';

type BottomTabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

export const TAB_META: Record<string, { label: string; icon: IconName; iconActive: IconName }> = {
  index: { get label() { return tr('nav.home'); }, icon: 'home-outline', iconActive: 'home' },
  libraries: { get label() { return tr('roulette.library'); }, icon: 'albums-outline', iconActive: 'albums' },
  live: { get label() { return tr('nav.liveTv'); }, icon: 'tv-outline', iconActive: 'tv' },
  search: { get label() { return tr('nav.search'); }, icon: 'search-outline', iconActive: 'search' },
  discover: { get label() { return tr('nav.discover'); }, icon: 'compass-outline', iconActive: 'compass' },
  downloads: { get label() { return tr('settings.downloads'); }, icon: 'download-outline', iconActive: 'download' },
  settings: { get label() { return tr('nav.settings'); }, icon: 'settings-outline', iconActive: 'settings' },
  mylist: { get label() { return tr('nav.myList'); }, icon: 'bookmark-outline', iconActive: 'bookmark' },
  more: { get label() { return tr('nav.more'); }, icon: 'grid-outline', iconActive: 'grid' },
};

export function useVisibleTabs() {
  const caps = useCapabilities();
  // Rules in src/utils/tabs.ts: five tabs at most on phones (My List and More always), TVs keep their own bar.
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
  const insets = useSafeAreaInsets();
  const visible = useVisibleTabs();
  const { branding, user, switchProfile } = useSession();
  const caps = useCapabilities();
  const routes = state.routes.filter((r) => visible(r.name));
  // Phones: while a screen listed in More is open (Settings, Discover, Downloads), More stays highlighted.
  const lit = highlightedTab(state.routes[state.index]?.name, caps, t.isTV);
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

  const tab = (route: (typeof routes)[number], rail: boolean) => {
    const focused = state.routes[state.index]?.key === route.key;
    const highlighted = focused || route.name === lit;
    const meta = TAB_META[route.name];
    const icon = <Icon name={highlighted ? meta.iconActive : meta.icon} size={24} color={highlighted ? t.colors.primary : t.colors.textMuted} />;
    return (
      <Focusable
        key={route.key}
        onPress={() => go(route.key, focused)}
        containerStyle={rail ? undefined : { flex: 1 }}
        accessibilityRole="tab"
        accessibilityState={{ selected: highlighted }}
        accessibilityLabel={meta.label}
        style={rail ? { alignItems: 'center', gap: 4, paddingVertical: 4, width: RAIL_WIDTH - 8 } : { alignItems: 'center', gap: 3, paddingVertical: 2 }}
      >
        {rail ? (
          // Material navigation rail: the open tab's icon sits in a pill.
          <View style={{ paddingHorizontal: 16, paddingVertical: 4, borderRadius: 999, backgroundColor: highlighted ? t.alpha(t.colors.primary, 0.16) : 'transparent' }}>{icon}</View>
        ) : (
          icon
        )}
        <T variant="caption" weight="700" color={highlighted ? t.colors.primary : t.colors.textMuted} style={{ letterSpacing: 0, paddingHorizontal: 2 }} numberOfLines={1} maxFontSizeMultiplier={DENSE_CHROME_MAX_FONT_SCALE}>
          {meta.label}
        </T>
      </Focusable>
    );
  };

  const surface = (children: React.ReactNode, style?: ViewStyle) =>
    Platform.OS === 'ios' ? (
      <BlurView intensity={80} tint={t.dark ? 'dark' : 'light'} style={[{ backgroundColor: t.alpha(t.colors.background, 0.55) }, style]}>
        {children}
      </BlurView>
    ) : (
      <View style={[{ backgroundColor: t.alpha(t.colors.surface, 0.97) }, style]}>{children}</View>
    );

  if (railMode(t)) {
    // Expanded width (tablets, unfolded foldables) or a short landscape window (phones, the iPhone Duo's outer
    // display in landscape): a navigation rail on the left keeps the scarce height for content. Tab screens are
    // shifted right by RAIL_WIDTH (sceneStyle in app/(tabs)/_layout.tsx); the mini player floats at the bottom of the
    // content area. Horizontal safe areas are applied by the root stack (contentStyle), so the rail starts at the
    // safe left edge; the top / bottom insets are kept clear here.
    return (
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: RAIL_WIDTH, borderRightWidth: 0.5, borderRightColor: t.colors.border, overflow: 'hidden' }}>
          {surface(
            <ScrollView
              accessibilityRole="tablist"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }}
            >
              {routes.map((route) => tab(route, true))}
            </ScrollView>,
            { flex: 1 },
          )}
        </View>
        <View
          pointerEvents="box-none"
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            setTabBarCover(h > 0 ? h + insets.bottom + 8 : 0);
          }}
          style={{ position: 'absolute', left: RAIL_WIDTH, right: 0, bottom: insets.bottom + 8 }}
        >
          <MiniPlayer />
        </View>
      </View>
    );
  }

  const bar = (
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', paddingBottom: Math.max(insets.bottom, 8), paddingTop: 8, paddingHorizontal: t.space.sm }}>
      {routes.map((route) => tab(route, false))}
    </View>
  );

  return (
    <View
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
      // Tab screens pad their content by what this covers (bar + the mini player while one shows), not a constant.
      onLayout={(e) => setTabBarCover(e.nativeEvent.layout.height)}
    >
      <MiniPlayer />
      <View style={{ borderTopWidth: 0.5, borderTopColor: t.colors.border, overflow: 'hidden' }}>{surface(bar)}</View>
    </View>
  );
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
