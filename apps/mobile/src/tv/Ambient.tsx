/**
 * TV ambient mode (web: tv/Ambient.tsx): after the viewer's idle time (Settings › Playback › TV › Ambient mode,
 * preferences.ambientMinutes) the screen turns into a slow slideshow of backdrops (with logos) from their own
 * libraries, with the time. Any remote key brings the screen back, and that key does nothing else: the slideshow is an
 * overlay holding the only focus stop (focus can't leave it), select and Back / Menu are handled by it, and arrows
 * just wake it. Only on TVs, never during playback, on Live TV or while music plays (Now Playing has its own look).
 */
import { useSegments } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, View } from 'react-native';
import type { Item } from '@/api/types';
import { Img } from '@/components/Img';
import { T } from '@/components/Text';
import { useDjSounding } from '@/state/dj';
import { useMusic } from '@/state/music';
import { useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { FocusTrap, useBackHandler, useTVEventHandlerSafe } from '@/tv';
import { ambientBlocked, AMBIENT_SLIDE_MS, nextAmbientIndex } from './ambientPlan';

export function AmbientMode() {
  const t = useTheme();
  const { api, user } = useSession();
  const music = useMusic();
  const segments = useSegments() as string[];
  const minutes = user?.preferences.ambientMinutes ?? 0;
  const djSounding = useDjSounding();
  const blocked = ambientBlocked({ isTV: t.isTV, minutes, segments, musicPlaying: !!music.playing || djSounding });
  const [on, setOn] = useState(false);
  const [slides, setSlides] = useState<Item[]>([]);
  const [i, setI] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Idle timer: every remote event (D-pad, select, play/pause, focus moves) restarts it and wakes the screen.
  const arm = useRef(() => undefined as void);
  arm.current = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = blocked ? null : setTimeout(() => setOn(true), minutes * 60_000);
  };
  const wake = () => {
    setOn(false);
    arm.current();
  };
  useEffect(() => {
    if (blocked) setOn(false);
    arm.current();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [blocked, minutes]);
  useTVEventHandlerSafe((evt) => {
    if (!evt || blocked) return;
    // The slideshow's own focus stop getting / losing focus is not the viewer.
    if (on && (evt.eventType === 'focus' || evt.eventType === 'blur')) return;
    wake();
  });

  useEffect(() => {
    if (!on || !api) return;
    let alive = true;
    api
      .items({ type: 'movie,show', sort: 'random', limit: 30 })
      .then((r) => alive && setSlides(r.items.filter((x) => x.backdropUrl)))
      .catch(() => alive && setSlides([]));
    setI(0);
    const iv = setInterval(() => setI((n) => n + 1), AMBIENT_SLIDE_MS);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [on, api]);

  const shown = on && !blocked && slides.length > 0;
  // Back (Android TV) / Menu (tvOS) only wakes the screen while the slideshow shows.
  useBackHandler(() => {
    wake();
    return true;
  }, shown);
  if (!shown) return null;
  const cur = slides[nextAmbientIndex(i, slides.length)]!;
  return (
    <FocusTrap style={{ position: 'absolute', inset: 0, zIndex: 1000, elevation: 1000 }}>
      {/* One focus stop for the whole screen: select wakes it; arrows reach the event handler above. */}
      <Pressable onPress={wake} hasTVPreferredFocus style={{ flex: 1, backgroundColor: '#000' }} accessibilityRole="button" accessibilityLabel={cur.title}>
        <Slide key={cur.id} item={cur} width={t.width} />
        <View pointerEvents="none" style={{ position: 'absolute', left: t.tvSafe.side, right: t.tvSafe.side, bottom: t.tvSafe.bottom + t.s(24), flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
          {cur.logoUrl ? (
            <Img path={cur.logoUrl} width={t.s(420)} contentFit="contain" style={{ width: t.s(420), height: t.s(120) }} />
          ) : (
            <T variant="title" color="#FFFFFF" on={false} style={{ textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 12 }}>{cur.title}</T>
          )}
          <Clock />
        </View>
      </Pressable>
    </FocusTrap>
  );
}

/** A backdrop fading in and drifting slowly (web: ambientIn + ambientDrift). */
function Slide({ item, width }: { item: Item; width: number }) {
  const fade = useRef(new Animated.Value(0)).current;
  const drift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 2000, useNativeDriver: true }).start();
    Animated.timing(drift, { toValue: 1, duration: AMBIENT_SLIDE_MS + 2000, easing: Easing.linear, useNativeDriver: true }).start();
  }, [fade, drift]);
  const scale = drift.interpolate({ inputRange: [0, 1], outputRange: [1.04, 1.12] });
  return (
    <Animated.View style={{ position: 'absolute', inset: 0, opacity: fade, transform: [{ scale }] }}>
      <Img path={item.backdropUrl} width={Math.min(1920, Math.round(width * 1.5))} transition={0} style={{ width: '100%', height: '100%' }} />
    </Animated.View>
  );
}

function Clock() {
  const t = useTheme();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const iv = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(iv);
  }, []);
  return (
    <T color="#FFFFFF" on={false} style={{ fontSize: t.s(48), lineHeight: t.s(56), fontWeight: '300', fontVariant: ['tabular-nums'], opacity: 0.85, textShadowColor: 'rgba(0,0,0,0.8)', textShadowRadius: 12 }}>
      {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
    </T>
  );
}
