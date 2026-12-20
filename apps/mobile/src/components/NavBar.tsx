/**
 * The app-wide navigation on phones, tablets and foldables: the bottom tab bar (or, on expanded and short landscape
 * windows, a side navigation rail) with the now-playing bar just above it. It is drawn once, over the root stack
 * (app/_layout.tsx), so it stays put while screens are pushed under it (a title, a library, Settings pages…), as
 * on iOS and Android, instead of being covered by them. src/utils/chrome.ts decides per screen whether it shows the
 * bar, only the mini player, or nothing (players, Now Playing, viewers, sign-in).
 *
 * Tabs: on the tab screens a press goes through the tabs navigator (TabsBridge, so 'tabPress' listeners such as
 * useScrollToTop work: pressing the open tab again scrolls it to the top); on a screen above the tabs a press goes
 * back to the tabs and opens that tab (pressing the tab you came from goes back to its first screen).
 *
 * TVs keep their own top bar (TabBar in app/(tabs)/_layout.tsx).
 */
import { BlurView } from 'expo-blur';
import { router, useRootNavigationState } from 'expo-router';
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, ScrollView, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t as tr } from '@/i18n';
import { useCapabilities } from '@/state/session';
import { getTabsBridge, subscribeTabsBridge } from '@/state/tabsBridge';
import { DENSE_CHROME_MAX_FONT_SCALE, useTheme } from '@/theme';
import { activeTab, appStack, bottomChrome, nativeModalOpen, stackNames, tabHref } from '@/utils/chrome';
import { setBottomBarShown, setMiniPlayerCover, setTabBarCover } from '@/utils/stackSpace';
import { TAB_ORDER, highlightedTab } from '@/utils/tabs';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { MiniPlayer } from './MiniPlayer';
import { RAIL_WIDTH, TAB_META, railMode, useVisibleTabs } from './TabBar';
import { T } from './Text';

/**
 * Keyboard on screen: the bar (on the rail, only its mini player) steps aside (Android may resize the window, which
 * would lift it over the field).
 */
function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setShown(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setShown(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return shown;
}

/**
 * Rendered by the root layout on phones and tablets (never on TV). Drawn afresh each time a full-screen player, Now
 * Playing or a viewer closes: on iOS those are native modals, and after one is dismissed (often after rotating) the
 * bar's native view could stay hidden behind the screens until the app went to the background and back.
 */
export function NavBar() {
  const names = stackNames(appStack(useRootNavigationState()));
  const modal = nativeModalOpen(names);
  const [round, setRound] = useState(0);
  const was = useRef(modal);
  useEffect(() => {
    if (was.current && !modal) setRound((n) => n + 1);
    was.current = modal;
  }, [modal]);
  return <NavBarContent key={round} />;
}

function NavBarContent() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // The container's state wraps the app's root Stack in expo-router's '__root' route (src/utils/chrome.ts appStack).
  const app = appStack(useRootNavigationState());
  const names = stackNames(app);
  const chrome = bottomChrome(names, Platform.OS === 'ios');
  const top = names[names.length - 1];
  const bridge = useSyncExternalStore(subscribeTabsBridge, getTabsBridge, getTabsBridge);
  const onTabs = top === '(tabs)';
  const open = (onTabs ? bridge?.active : undefined) ?? activeTab(app);
  const keyboard = useKeyboardShown();

  // Nothing at the bottom: a toast drops to the window's edge. The screens keep their bottom space (the ones under a
  // player come back as they were) and those that never have the bar reserve nothing (src/utils/stackSpace.ts).
  useEffect(() => setBottomBarShown(chrome !== 'none'), [chrome]);

  if (chrome === 'none') return null;

  const press = (name: string) => {
    if (onTabs) {
      if (bridge) bridge.press(name);
      else router.navigate(tabHref(name) as never);
      return;
    }
    // Above the tabs: back to them, on that tab (the screens opened on top are closed, as a tab bar does).
    router.dismissTo(tabHref(name) as never);
  };

  if (chrome === 'mini') {
    const bottom = insets.bottom + 4;
    return (
      <View
        pointerEvents="box-none"
        onLayout={(e) => {
          if (keyboard) return;
          const h = e.nativeEvent.layout.height;
          setMiniPlayerCover(h > 0 ? h + bottom : 0);
        }}
        style={{ position: 'absolute', left: insets.left, right: insets.right, bottom, display: keyboard ? 'none' : 'flex' }}
      >
        <MiniPlayer />
      </View>
    );
  }

  return <Bar open={open} onPress={press} hidden={keyboard} />;
}

function Bar({ open, onPress, hidden }: { open: string | undefined; onPress: (name: string) => void; hidden: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const visible = useVisibleTabs();
  const caps = useCapabilities();
  const names = TAB_ORDER.filter((n) => visible(n));
  // While a screen listed in More is open (Settings, Discover, Downloads), More stays lit.
  const lit = highlightedTab(open, caps, false);
  /** Report what the bar covers to tab screens (useTabBarSpace) and stack screens (useStackBottomSpace). */
  const cover = (px: number) => {
    if (hidden) return;
    setTabBarCover(px);
    setMiniPlayerCover(px);
  };

  const tab = (name: string, rail: boolean) => {
    const highlighted = name === open || name === lit;
    const meta = TAB_META[name];
    const icon = <Icon name={highlighted ? meta.iconActive : meta.icon} size={24} color={highlighted ? t.colors.primary : t.colors.textMuted} />;
    return (
      <Focusable
        key={name}
        onPress={() => onPress(name)}
        containerStyle={rail ? undefined : { flex: 1 }}
        accessibilityRole="tab"
        accessibilityState={{ selected: highlighted }}
        accessibilityLabel={meta.label}
        // The whole slot answers (≥ 48 pt tall with the label), not just the icon.
        style={rail ? { alignItems: 'center', gap: 4, paddingVertical: 4, width: RAIL_WIDTH - 8, minHeight: 56 } : { alignItems: 'center', justifyContent: 'center', gap: 3, paddingVertical: 2, minHeight: 48 }}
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
    // display in landscape): a rail at the left keeps the scarce height for content. Screens are laid out to its
    // right (app/(tabs)/_layout.tsx for the tabs, RailSpace in app/_layout.tsx for the others); the mini player
    // floats at the bottom of the content area. The keyboard hides only the mini player: the rail, at the side, never
    // meets it, and the screens keep their room for it.
    return (
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
        <View style={{ position: 'absolute', left: insets.left, top: 0, bottom: 0, width: RAIL_WIDTH, borderRightWidth: 0.5, borderRightColor: t.colors.border, overflow: 'hidden' }}>
          {surface(
            <ScrollView
              accessibilityRole="tablist"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }}
            >
              {names.map((n) => tab(n, true))}
            </ScrollView>,
            { flex: 1 },
          )}
        </View>
        <View
          pointerEvents="box-none"
          onLayout={(e) => {
            const h = e.nativeEvent.layout.height;
            cover(h > 0 ? h + insets.bottom + 8 : 0);
          }}
          style={{ position: 'absolute', left: insets.left + RAIL_WIDTH, right: insets.right, bottom: insets.bottom + 8, display: hidden ? 'none' : 'flex' }}
        >
          <MiniPlayer />
        </View>
      </View>
    );
  }

  return (
    <View
      // What the bar covers (bar + the mini player while one shows) is measured, not assumed.
      onLayout={(e) => cover(e.nativeEvent.layout.height)}
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingLeft: insets.left, paddingRight: insets.right, display: hidden ? 'none' : 'flex' }}
    >
      <MiniPlayer />
      <View style={{ borderTopWidth: 0.5, borderTopColor: t.colors.border, overflow: 'hidden', marginLeft: -insets.left, marginRight: -insets.right }}>
        {surface(
          <View accessibilityRole="tablist" accessibilityLabel={tr('nav.main')} style={{ flexDirection: 'row', paddingBottom: Math.max(insets.bottom, 8), paddingTop: 6, paddingLeft: t.space.sm + insets.left, paddingRight: t.space.sm + insets.right }}>
            {names.map((n) => tab(n, false))}
          </View>,
        )}
      </View>
    </View>
  );
}
