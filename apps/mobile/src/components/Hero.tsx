import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, FlatList, Platform, Pressable, View, type AccessibilityActionEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import type { Item } from '@/api/types';
import { useTheme } from '@/theme';
import { bleedMargins, bleedWidth } from '@/utils/bleed';
import { tvSpotlightOverviewLines } from '@/utils/tvLayout';
import { formatDuration, formatRating, itemSubtitle, progressFraction } from '@/utils/format';
import { openItem, playItem } from '@/utils/nav';
import { Button } from './Button';
import { Focusable } from './Focusable';
import { Icon } from './Icon';
import { useBleed } from './Screen';
import { useReduceMotion, useScreenReader } from './useA11yPrefs';
import { Img } from './Img';
import { ProgressBar } from './ProgressBar';
import { T } from './Text';
import { FocusTrailer } from '@/tv/FocusTrailer';
import { t as tr } from '@/i18n';

export function isDirectlyPlayable(item: Item) {
  return item.type === 'movie' || item.type === 'episode' || item.type === 'video';
}

export function playOrOpen(item: Item) {
  if (isDirectlyPlayable(item)) {
    const p = progressFraction(item);
    playItem(item.id, { startMs: p > 0.01 && p < 0.95 ? item.userData.positionMs : undefined });
  } else openItem(item);
}

export function MetaLine({ item, center }: { item: Item; center?: boolean }) {
  const t = useTheme();
  const parts = [
    item.type === 'episode' ? itemSubtitle(item) : item.year ? String(item.year) : null,
    item.contentRating,
    item.durationMs && item.type !== 'show' ? formatDuration(item.durationMs) : null,
    item.communityRating ? `★ ${formatRating(item.communityRating)}` : null,
    item.genres?.slice(0, 2).join(', ') || null,
  ].filter(Boolean);
  return (
    <T variant="small" weight="600" color={t.alpha(t.colors.text, 0.85)} center={center} numberOfLines={1}>
      {parts.join('  •  ')}
    </T>
  );
}

/** The title a hero slide shows (an episode's show). */
const heroTitle = (item: Item) => (item.type === 'episode' ? item.grandparentTitle ?? item.title : item.title);

function TitleOrLogo({ item, maxWidth, maxHeight, center }: { item: Item; maxWidth: number; maxHeight: number; center?: boolean }) {
  if (item.logoUrl) {
    // The logo is the title: screen readers read the title as the slide's heading. (Not on TV, where an accessible
    // view on Android takes D-pad focus.)
    return (
      <View accessible={!Platform.isTV} accessibilityRole="header" accessibilityLabel={heroTitle(item)} style={{ alignSelf: center ? 'center' : 'flex-start' }}>
        <Img path={item.logoUrl} width={maxWidth} contentFit="contain" style={{ width: maxWidth, height: maxHeight }} transition={400} />
      </View>
    );
  }
  return (
    <T variant="hero" accessibilityRole="header" numberOfLines={maxHeight < 90 ? 1 : 2} center={center} style={{ maxWidth, textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 12 }}>
      {heroTitle(item)}
    </T>
  );
}

/**
 * Phone/tablet hero: paged, auto-advancing carousel (or a single static slide).
 * Auto-advance (WCAG 2.2.2): never with Reduce Motion or a screen reader on; stops for good once the user swipes it, and the pause button next to the dots stops / restarts it.
 * Its pages span the side safe areas too (the home scroll view spreads `bleedScroll`); titles and buttons stay inside them.
 */
export function HeroCarousel({ items, style }: { items: Item[]; style: 'carousel' | 'static' }) {
  const t = useTheme();
  const bleed = useBleed();
  const list = style === 'static' ? items.slice(0, 1) : items.slice(0, 8);
  /** Page width: the content width plus the side safe areas the artwork extends under. */
  const width = bleedWidth(t.width, bleed);
  /** Short windows (phone landscape, a foldable's outer display on its side): smaller logo, no overview, so the slide's text fits. */
  const short = t.compactHeight;
  /** At least tall enough for the bottom-anchored title, meta line and buttons (plus the overview on taller wide windows). */
  const minHeight = t.wide ? (short ? 230 : 340) : 0;
  const height = Math.round(Math.max(Math.min(t.width * (t.wide ? 0.56 : 1.3), t.height * 0.7), minHeight));
  const ref = useRef<FlatList<Item>>(null);
  const [rawIndex, setIndex] = useState(0);
  const index = list.length ? Math.min(rawIndex, list.length - 1) : 0;
  const touching = useRef(false);
  const reduceMotion = useReduceMotion();
  const screenReader = useScreenReader();
  // Tabs stay mounted: don't advance slides (and re-render) while Home is behind another tab or screen.
  const focused = useIsFocused();
  // The user's pause button (or any interaction with the carousel) stops auto-advance.
  const [paused, setPaused] = useState(false);
  const autoAdvance = list.length > 1 && !paused && !reduceMotion && !screenReader && focused;

  // Rotation, a fold or unfold, or a Split View resize changes the page width; the list keeps its old offset
  // (index × old width), so put the current slide back in place.
  const indexRef = useRef(index);
  indexRef.current = index;
  useEffect(() => {
    ref.current?.scrollToOffset({ offset: indexRef.current * width, animated: false });
  }, [width]);

  useEffect(() => {
    if (!autoAdvance) return;
    const timer = setInterval(() => {
      if (touching.current) return;
      const next = (index + 1) % list.length;
      ref.current?.scrollToIndex({ index: next, animated: true });
      setIndex(next);
    }, 7000);
    return () => clearInterval(timer);
  }, [index, list.length, autoAdvance]);

  const goTo = (n: number) => {
    const next = (n + list.length) % list.length;
    ref.current?.scrollToIndex({ index: next, animated: !reduceMotion });
    setIndex(next);
  };

  const onMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    touching.current = false;
    setIndex(Math.max(0, Math.min(list.length - 1, Math.round(e.nativeEvent.contentOffset.x / width))));
  };
  const onDots = (e: AccessibilityActionEvent) => {
    setPaused(true);
    if (e.nativeEvent.actionName === 'increment') goTo(index + 1);
    else if (e.nativeEvent.actionName === 'decrement') goTo(index - 1);
  };

  if (!list.length) return null;
  return (
    <View style={[{ height, marginBottom: t.space.lg }, bleedMargins(bleed)]}>
      <FlatList
        ref={ref}
        horizontal
        pagingEnabled
        data={list}
        keyExtractor={(i) => i.id}
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => {
          touching.current = true;
          setPaused(true);
        }}
        onMomentumScrollEnd={onMomentumEnd}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        renderItem={({ item }) => (
          <View style={{ width, height }}>
            <Img path={t.wide ? item.backdropUrl ?? item.posterUrl : item.posterUrl ?? item.backdropUrl} width={width} style={{ position: 'absolute', width: '100%', height: '100%' }} priority="high" />
            <LinearGradient colors={['transparent', t.alpha(t.colors.overlay, 0.55), t.colors.background]} locations={[0.35, 0.7, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '75%' }} />
            <LinearGradient colors={[t.alpha(t.colors.background, 0.7), 'transparent']} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 120 }} />
            {/* Tapping the picture opens the title (film, show or episode), as Info does; a swipe still pages. Hidden from
                screen readers, which reach the same page through the Info button. */}
            <Pressable onPress={() => openItem(item)} accessible={false} importantForAccessibility="no-hide-descendants" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
            <View style={{ position: 'absolute', left: t.space.gutter + bleed.left, right: t.space.gutter + bleed.right, bottom: t.space.xl, alignItems: t.wide ? 'flex-start' : 'center', gap: t.space.sm }}>
              <TitleOrLogo item={item} maxWidth={Math.min(t.width * 0.7, 420)} maxHeight={short ? 56 : 90} center={!t.wide} />
              <MetaLine item={item} center={!t.wide} />
              {t.wide && !short && item.overview ? (
                <T tone="muted" numberOfLines={3} style={{ maxWidth: 560 }}>
                  {item.overview}
                </T>
              ) : null}
              <View style={{ flexDirection: 'row', gap: t.space.sm, marginTop: t.space.xs }}>
                {/* The spoken name starts with the visible word, so Voice Control's "Tap Play" / "Tap Info" still finds it. */}
                <Button label={progressFraction(item) > 0.01 ? tr('common.resume') : tr('common.play')} icon="play" onPress={() => playOrOpen(item)} accessibilityLabel={`${progressFraction(item) > 0.01 ? tr('common.resume') : tr('common.play')}, ${heroTitle(item)}`} />
                <Button label={tr('web.phoneRemote.info')} icon="information-circle-outline" variant="secondary" onPress={() => openItem(item)} accessibilityLabel={`${tr('web.phoneRemote.info')}, ${heroTitle(item)}`} />
              </View>
            </View>
          </View>
        )}
      />
      {list.length > 1 ? (
        <>
          {/* Page dots: one adjustable element for screen readers ("Slide 2 of 8", swipe up/down to change). */}
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={tr('a11y.heroSlides')}
            accessibilityValue={{ min: 1, max: list.length, now: index + 1, text: tr('a11y.slideOf', { index: index + 1, total: list.length }) }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={onDots}
            style={{ position: 'absolute', bottom: 10, alignSelf: 'center', flexDirection: 'row', gap: 6 }}
          >
            {list.map((i, n) => (
              <View key={i.id} style={{ width: n === index ? 18 : 6, height: 6, borderRadius: 3, backgroundColor: n === index ? t.colors.primary : t.alpha(t.colors.text, 0.35) }} />
            ))}
          </View>
          {!reduceMotion && !screenReader ? (
            <Focusable
              onPress={() => setPaused((p) => !p)}
              accessibilityLabel={paused ? tr('a11y.playSlideshow') : tr('a11y.pauseSlideshow')}
              ringRadius={999}
              containerStyle={{ position: 'absolute', bottom: 0, right: t.space.gutter - 6 + bleed.right }}
              style={{ width: 28, height: 28, margin: 8, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.background, 0.55) }}
            >
              <Icon name={paused ? 'play' : 'pause'} size={14} color={t.colors.text} />
            </Focusable>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/**
 * TV: full-screen backdrop that cross-fades to whatever card is focused, with
 * the focused title's logo, metadata and synopsis in the top-left — the
 * "10-foot" cinematic look.
 */
/**
 * The TV home's spotlight backdrop. With `trailer` (Settings › Playback › TV › focus trailers) the focused title's
 * trailer plays over the still once focus rests on it (tv/FocusTrailer).
 */
export function TVSpotlightBackground({ item, trailer }: { item: Item | null; trailer?: { sound: boolean } | null }) {
  const t = useTheme();
  const box = { position: 'absolute', top: 0, right: 0, width: '78%', height: '78%' } as const;
  return (
    <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} pointerEvents="none">
      {item ? <Img path={item.backdropUrl ?? item.thumbUrl ?? item.posterUrl} width={t.width} style={box} transition={350} priority="high" /> : null}
      {trailer ? <FocusTrailer item={item} sound={trailer.sound} style={box} /> : null}
      <LinearGradient
        colors={[t.colors.background, t.alpha(t.colors.background, 0.85), 'transparent']}
        locations={[0, 0.35, 0.75]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <LinearGradient colors={['transparent', t.alpha(t.colors.background, 0.9), t.colors.background]} locations={[0.3, 0.62, 0.8]} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
    </View>
  );
}

export function TVSpotlightInfo({ item, height, children }: { item: Item | null; height: number; children?: React.ReactNode }) {
  const t = useTheme();
  const fade = useRef(new Animated.Value(1)).current;
  const [shown, setShown] = useState(item);
  useEffect(() => {
    if (item?.id === shown?.id) return;
    Animated.timing(fade, { toValue: 0, duration: 120, useNativeDriver: true }).start(() => {
      setShown(item);
      Animated.timing(fade, { toValue: 1, duration: 260, useNativeDriver: true }).start();
    });
  }, [item, shown, fade]);
  const p = shown ? progressFraction(shown) : 0;
  return (
    <View style={{ height, justifyContent: 'flex-end', paddingHorizontal: t.space.gutter, paddingBottom: t.space.lg }}>
      {shown ? (
        <Animated.View style={{ opacity: fade, gap: t.space.sm, maxWidth: t.width * 0.48 }}>
          <TitleOrLogo item={shown} maxWidth={t.s(420)} maxHeight={t.s(120)} />
          <MetaLine item={shown} />
          {shown.overview ? (
            // As many lines (up to 3) as fit under a two-line title / logo with the 10-foot type, so nothing
            // spills above the spotlight (utils/tvLayout).
            <T tone="muted" numberOfLines={tvSpotlightOverviewLines(t.text, t.s, height, t.space.sm, t.space.lg)}>
              {shown.overview}
            </T>
          ) : null}
          {p > 0.01 ? <ProgressBar value={p} style={{ width: t.s(260), marginTop: t.space.xs }} /> : null}
        </Animated.View>
      ) : null}
      {children}
    </View>
  );
}
