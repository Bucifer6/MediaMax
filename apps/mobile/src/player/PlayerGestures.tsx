/**
 * Phone player touch layer: a tap toggles the controls (straight away; never delayed). A quick second tap on the left
 * or right third seeks −/+10 s with a ripple (the first tap's toggle is undone), and further taps keep seeking; for
 * that, after a side tap the player briefly makes its controls transparent to touches (onGuardTaps), so the second tap
 * reaches this layer instead of the centre transport the first tap just showed. A
 * vertical swipe on the left half sets the screen brightness, on the right half the player volume, with a small
 * level indicator; swipes that start in the top / bottom system-gesture zones (notification shade, Control Centre,
 * home indicator) are left to the system. Horizontal moves are left alone (the scrubber handles seeking). Brightness
 * is the app window's own (no system permission) and is restored when the player closes. Pure React Native
 * PanResponder: no gesture library. Never mounted on TV.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, PanResponder, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Brightness from 'expo-brightness';
import { Icon } from '@/components/Icon';
import { T } from '@/components/Text';
import { DOUBLE_TAP_SEEK_MS, classifyTap, inSystemGestureZone, tapGuardMs, type TapMemory } from './playerLayout';

const SWIPE_START = 12;

export function PlayerGestures({ onTap, onSeek, onGuardTaps, getVolume, setVolume, height }: {
  onTap: () => void;
  /** Double-tap seek by this many ms (negative = back). Omit when the stream can't seek (live TV). */
  onSeek?: (deltaMs: number) => void;
  /** After a side tap: for this many ms the controls should let touches through to this layer (see tapGuardMs). */
  onGuardTaps?: (ms: number) => void;
  getVolume: () => number;
  setVolume: (v: number) => void;
  /** Screen height before the layer has been measured: a full-height swipe moves the level from 0 to 1. */
  height: number;
}) {
  const insets = useSafeAreaInsets();
  const [hud, setHud] = useState<{ kind: 'brightness' | 'volume'; value: number } | null>(null);
  const [ripple, setRipple] = useState<{ side: 'back' | 'forward'; seconds: number } | null>(null);
  const rippleOpacity = useRef(new Animated.Value(0)).current;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rippleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ kind: 'brightness' | 'volume' | 'system'; value: number } | null>(null);
  const lastTap = useRef<TapMemory | null>(null);
  const brightness = useRef<number | null>(null);
  const original = useRef<number | null>(null);
  /** The layer's own size (Split View / pop-up windows: not the window's). */
  const size = useRef({ width: 0, height: 0 });
  const live = useRef({ onTap, onSeek, onGuardTaps, getVolume, setVolume, height, insets });
  live.current = { onTap, onSeek, onGuardTaps, getVolume, setVolume, height, insets };

  useEffect(() => {
    Brightness.getBrightnessAsync().then((b) => {
      original.current = b;
      brightness.current = b;
    }).catch(() => undefined);
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (rippleTimer.current) clearTimeout(rippleTimer.current);
      // Hand the screen back when the player closes: Android follows the system again; on iOS the change was the
      // system brightness itself, so the value from before is put back.
      if (Platform.OS === 'ios') {
        if (original.current != null && brightness.current !== original.current) void Brightness.setBrightnessAsync(original.current).catch(() => undefined);
      } else void Brightness.restoreSystemBrightnessAsync?.().catch(() => undefined);
    };
  }, []);

  const show = (kind: 'brightness' | 'volume', value: number) => {
    setHud({ kind, value });
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHud(null), 900);
  };

  const showRipple = (side: 'back' | 'forward', run: boolean) => {
    setRipple((r) => ({ side, seconds: run && r?.side === side ? r.seconds + DOUBLE_TAP_SEEK_MS / 1000 : DOUBLE_TAP_SEEK_MS / 1000 }));
    rippleOpacity.stopAnimation();
    rippleOpacity.setValue(1);
    if (rippleTimer.current) clearTimeout(rippleTimer.current);
    rippleTimer.current = setTimeout(() => {
      Animated.timing(rippleOpacity, { toValue: 0, duration: 250, useNativeDriver: true }).start(({ finished }) => {
        if (finished) setRipple(null);
      });
    }, 550);
  };

  const layerHeight = () => size.current.height || live.current.height;

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > SWIPE_START && Math.abs(g.dy) > Math.abs(g.dx) * 1.5,
    onPanResponderGrant: () => {
      start.current = null;
    },
    onPanResponderMove: (_, g) => {
      if (Math.abs(g.dy) < SWIPE_START || Math.abs(g.dy) < Math.abs(g.dx) * 1.5) return;
      if (!start.current) {
        // Started where the system's own edge swipes live: not ours.
        if (inSystemGestureZone(g.y0, layerHeight(), live.current.insets)) {
          start.current = { kind: 'system', value: 0 };
          return;
        }
        const width = size.current.width || g.x0 * 2;
        const kind = g.x0 < width / 2 ? 'brightness' : 'volume';
        start.current = { kind, value: kind === 'brightness' ? brightness.current ?? 0.5 : live.current.getVolume() };
      }
      if (start.current.kind === 'system') return;
      const delta = -g.dy / Math.max(200, layerHeight() * 0.8);
      const value = Math.max(0, Math.min(1, start.current.value + delta));
      if (start.current.kind === 'brightness') {
        brightness.current = value;
        void Brightness.setBrightnessAsync(value).catch(() => undefined);
      } else live.current.setVolume(value);
      show(start.current.kind, value);
    },
    onPanResponderRelease: (_, g) => {
      const wasSwipe = !!start.current;
      start.current = null;
      if (wasSwipe || Math.abs(g.dx) >= SWIPE_START || Math.abs(g.dy) >= SWIPE_START) return;
      const tap = { t: Date.now(), x: g.x0, y: g.y0 };
      const seek = live.current.onSeek;
      const { action, zone } = classifyTap(lastTap.current, tap, size.current.width, !!seek);
      if (action === 'toggle') live.current.onTap();
      else {
        // The first tap of the pair already toggled the controls: put them back as they were.
        if (action === 'seekUndo') live.current.onTap();
        seek?.(zone === 'back' ? -DOUBLE_TAP_SEEK_MS : DOUBLE_TAP_SEEK_MS);
        showRipple(zone === 'back' ? 'back' : 'forward', action === 'seek');
      }
      lastTap.current = { ...tap, zone, seeking: action !== 'toggle' };
      // The next tap may continue the run: keep the controls from catching it for a moment.
      const guard = tapGuardMs(zone, !!seek);
      if (guard > 0) live.current.onGuardTaps?.(guard);
    },
    onPanResponderTerminationRequest: () => true,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);

  return (
    <View
      style={StyleSheet.absoluteFill}
      onLayout={(e) => {
        size.current = { width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height };
      }}
      {...responder.panHandlers}
    >
      {ripple ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute', top: 0, bottom: 0, width: '36%', opacity: rippleOpacity,
            ...(ripple.side === 'back' ? { left: 0, borderTopRightRadius: 9999, borderBottomRightRadius: 9999 } : { right: 0, borderTopLeftRadius: 9999, borderBottomLeftRadius: 9999 }),
            backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', gap: 4,
          }}
        >
          <Icon name={ripple.side === 'back' ? 'play-back' : 'play-forward'} size={30} color="#fff" />
          <T variant="small" weight="700" color="#fff" maxFontSizeMultiplier={1.5}>{`${ripple.side === 'back' ? '−' : '+'}${ripple.seconds} s`}</T>
        </Animated.View>
      ) : null}
      {hud ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: '40%', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.7)' }}>
          <Icon name={hud.kind === 'brightness' ? 'sunny' : hud.value === 0 ? 'volume-mute' : 'volume-high'} size={20} color="#fff" />
          <View style={{ width: 120, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' }}>
            <View style={{ width: `${Math.round(hud.value * 100)}%`, height: 4, borderRadius: 2, backgroundColor: '#fff' }} />
          </View>
          <T variant="small" color="#fff" style={{ width: 40, textAlign: 'right' }}>{Math.round(hud.value * 100)}%</T>
        </View>
      ) : null}
    </View>
  );
}
