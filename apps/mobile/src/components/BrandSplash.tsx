/**
 * Runtime ("dynamic") splash: the native splash is fixed at build time, so as
 * soon as the cached server branding is known we cover it with the server's own
 * splash colour + logo and fade into the app.
 */
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSession } from '@/state/session';
import { isValidColor, useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { BrandWordmark } from './BrandWordmark';
import { Img } from './Img';
import { T } from './Text';

export function BrandSplash() {
  const t = useTheme();
  const { status, branding } = useSession();
  const opacity = useRef(new Animated.Value(1)).current;
  const scale = useRef(new Animated.Value(0.92)).current;
  const [gone, setGone] = useState(false);
  const booting = status === 'booting';
  // Phones and tablets: only the cold start gets the splash. A later 'booting' is a reconnect (Retry on the offline
  // Downloads banner or the sign-in screen), which keeps the screens open (downloads, a playing video) and shows a
  // small notice instead. TV keeps the splash for every boot.
  const booted = useRef(false);
  if (!booting) booted.current = true;
  const reconnecting = booting && booted.current && !t.isTV;
  const splash = booting && !reconnecting;

  useEffect(() => {
    if (branding || !booting) SplashScreen.hideAsync().catch(() => undefined);
  }, [branding, booting]);

  useEffect(() => {
    if (gone) return;
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(scale, { toValue: 0.94, duration: 900, useNativeDriver: true }),
      ]),
    );
    pulse.start();
    return () => pulse.stop();
  }, [scale, gone]);

  useEffect(() => {
    if (splash) {
      setGone(false);
      opacity.setValue(1);
      return;
    }
    Animated.timing(opacity, { toValue: 0, duration: 450, delay: 150, useNativeDriver: true }).start(() => setGone(true));
  }, [splash, opacity]);

  if (gone) return reconnecting ? <ReconnectingNotice /> : null;
  const bg = isValidColor(branding?.splash?.backgroundColor) ? branding!.splash.backgroundColor : t.colors.background;
  const logo = branding?.splash?.logoUrl ?? branding?.logoUrl ?? null;
  return (
    <Animated.View pointerEvents={splash ? 'auto' : 'none'} style={[StyleSheet.absoluteFill, { backgroundColor: bg, alignItems: 'center', justifyContent: 'center', opacity }]}>
      <Animated.View style={{ transform: [{ scale }], alignItems: 'center', gap: t.space.lg }}>
        {logo ? (
          <Img path={logo} width={t.s(240)} contentFit="contain" style={{ width: t.isTV ? t.s(320) : 200, height: t.isTV ? t.s(160) : 100 }} transition={0} />
        ) : (
          <BrandWordmark name={branding?.serverName} width={t.isTV ? t.s(420) : 260} />
        )}
        <ActivityIndicator color={t.colors.primary} />
      </Animated.View>
    </Animated.View>
  );
}

/** A reconnect in progress, over the app without blocking it (the open screens stay usable). */
function ReconnectingNotice() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const text = tr('app.playOnSheet.connectingToTheServer');
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: insets.top + 8, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: t.space.sm, backgroundColor: t.alpha(t.colors.surface, 0.95), borderColor: t.colors.border, borderWidth: 1, paddingHorizontal: t.space.lg, paddingVertical: t.space.sm, borderRadius: 999 }}>
      <ActivityIndicator size="small" color={t.colors.primary} />
      <T variant="small" weight="700">
        {text}
      </T>
    </View>
  );
}
