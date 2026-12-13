/**
 * Roulette — "Can't decide? Spin" (phone + TV). Movie or series, mood presets and quick filters; a poster reel
 * that accelerates and decelerates onto the pick (native-driver transform; reduced motion = fade), then a reveal
 * with Play, Spin again, Not this one and Marathon (random titles back to back).
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, Animated, Easing, PixelRatio, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import type { RouletteFilters, RouletteMood, RouletteSpinResponse } from '@/api/types';
import { decide } from '@/api/decide';
import { useApi } from '@/state/session';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Img } from '@/components/Img';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { playItem } from '@/utils/nav';
import { useTheme } from '@/theme';
import { STILL } from '@/player/marathon';
import { seerr } from '@/api/seerr';
import { useQuery } from '@/api/useQuery';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { formatRating } from '@/utils/format';

const MOODS: { id: RouletteMood; label: string }[] = [
  { id: 'feel-good', get label() { return tr('roulette.mood.feel-good'); } }, { id: 'edge', get label() { return tr('roulette.mood.edge'); } }, { id: 'mind-bending', get label() { return tr('roulette.mood.mind-bending'); } },
  { id: 'laugh', get label() { return tr('roulette.mood.laugh'); } }, { id: 'family', get label() { return tr('roulette.mood.family'); } }, { id: 'short', get label() { return tr('roulette.mood.short'); } },
];
const CARD_W = 110;
const GAP = 10;

export default function RouletteScreen() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const api = useApi();
  const d = decide(api);
  // The width between the side safe areas (the root stack insets every screen), so the pointer and the reel line up.
  const width = t.width;
  const [filters, setFilters] = useState<RouletteFilters>({ kind: 'movie', weighted: true });
  const [res, setRes] = useState<RouletteSpinResponse | null>(null);
  const [order, setOrder] = useState<{ id: string; path: string | null }[]>([]);
  const [spinning, setSpinning] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [excluded, setExcluded] = useState<string[]>([]);
  // Which button started a marathon that is still on its way (a second tap started a second one).
  const [starting, setStarting] = useState<'shuffle' | 'reveal' | null>(null);
  const startingRef = useRef(false);
  const x = useRef(new Animated.Value(0)).current;
  const fade = useRef(new Animated.Value(0)).current;
  const reduce = useRef(false);
  const cardW = t.isTV ? t.s(160) : CARD_W;
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((v) => (reduce.current = v)).catch(() => undefined);
  }, []);

  const set = (p: Partial<RouletteFilters>) => setFilters((f) => ({ ...f, ...p }));
  // The server's mood presets (which moods exist and the genres each one picks from); labels in the app's language.
  const presets = useQuery('roulette:moods', (a) => seerr(a).moods(), { staleMs: 3600000 });
  const moods = presets.data?.length
    ? presets.data.map((m) => ({ id: m.id, genres: m.genres ?? [], label: MOODS.find((x) => x.id === m.id)?.label ?? m.label }))
    : MOODS.map((m) => ({ ...m, genres: [] as string[] }));
  const moodGenres = moods.find((m) => m.id === filters.mood)?.genres ?? [];

  const spin = async (extra: string[] = []) => {
    if (spinning) return;
    setSpinning(true);
    setRevealed(false);
    fade.setValue(0);
    try {
      const r = await d.spin({ ...filters, excludeIds: [...excluded, ...extra] });
      setRes(r);
      if (!r.pick) {
        AccessibilityInfo.announceForAccessibility(tr('app.roulette.nothingMatchesTryLoosening'));
        return setSpinning(false);
      }
      const picked = r.pick;
      const decoys = r.decoys.length ? r.decoys : [{ id: r.pick.id, title: r.pick.title, posterUrl: r.pick.posterUrl }];
      const strip: { id: string; path: string | null }[] = [];
      const n = Math.max(24, decoys.length * 3);
      for (let i = 0; i < n; i++) strip.push({ id: decoys[i % decoys.length].id, path: decoys[i % decoys.length].posterUrl });
      const target = strip.length;
      strip.push({ id: picked.id, path: picked.posterUrl });
      for (let i = 0; i < 3; i++) strip.push({ id: decoys[i % decoys.length].id, path: decoys[i % decoys.length].posterUrl });
      // Load the posters before the reel moves: otherwise most of the spin was grey placeholders, each poster only
      // starting to load as it flew past (seen on a Fire TV). Never wait more than 1.5 s.
      const px = PixelRatio.getPixelSizeForLayoutSize(cardW);
      const uris = [...new Set(strip.map((c) => c.path).filter((p): p is string => !!p))].map((p) => api.image(p, px)).filter((u): u is string => !!u);
      if (uris.length) await Promise.race([Image.prefetch(uris, 'memory-disk').catch(() => false), new Promise((r) => setTimeout(r, 1500))]);
      setOrder(strip);
      const finalX = -(target * (cardW + GAP) + cardW / 2 - width / 2);
      x.setValue(0);
      const done = () => {
        setSpinning(false);
        setRevealed(true);
        Animated.timing(fade, { toValue: 1, duration: 250, useNativeDriver: true }).start();
        // The reveal appears silently below the Spin button: say what was picked.
        AccessibilityInfo.announceForAccessibility(tr('app.roulette.pickAnnounce', { title: picked.title }));
      };
      if (reduce.current) {
        x.setValue(finalX);
        done();
      } else {
        Animated.timing(x, { toValue: finalX, duration: 4000, easing: Easing.bezier(0.35, 0, 0.08, 1), useNativeDriver: true }).start(done);
      }
    } catch (e) {
      setSpinning(false);
      Alert.alert(tr('nav.roulette'), (e as Error).message);
    }
  };

  const marathon = async (from: 'shuffle' | 'reveal', firstId?: string) => {
    if (startingRef.current) return;
    startingRef.current = true;
    setStarting(from);
    try {
      const r = await d.startMarathon({ ...filters, randomEpisode: filters.kind === 'series' ? true : filters.randomEpisode, stillWatching: { ...STILL } });
      const id = firstId ?? r.item?.id;
      if (!id) return Alert.alert(tr('nav.roulette'), tr('app.roulette.nothingMatches'));
      router.push(`/player/${id}?start=0&marathon=${encodeURIComponent(r.marathon.id)}` as never);
    } catch (e) {
      Alert.alert(tr('nav.roulette'), (e as Error).message);
    } finally {
      startingRef.current = false;
      setStarting(null);
    }
  };

  const pick = res?.pick ?? null;
  const target = pick ? (res?.episode ?? (pick.type === 'movie' ? pick : null)) : null;

  return (
    <Screen>
      <ScreenHeader title={tr('roulette.title')} />
      <ScrollView contentContainerStyle={{ paddingBottom: bottomSpace, gap: t.space.md }}>
        <View style={{ flexDirection: 'row', gap: t.space.sm, paddingHorizontal: t.space.gutter }}>
          <Chip label={tr('roulette.movie')} icon="film-outline" selected={filters.kind === 'movie'} onPress={() => set({ kind: 'movie' })} hasTVPreferredFocus />
          <Chip label={tr('roulette.series')} icon="tv-outline" selected={filters.kind === 'series'} onPress={() => set({ kind: 'series' })} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter }}>
          {moods.map((m) => (
            <Chip key={m.id} label={m.label} accessibilityLabel={m.genres.length ? `${m.label}: ${m.genres.join(', ')}` : m.label} selected={filters.mood === m.id} onPress={() => set({ mood: filters.mood === m.id ? null : m.id })} />
          ))}
        </ScrollView>
        {moodGenres.length ? (
          <T variant="small" tone="muted" numberOfLines={2} style={{ paddingHorizontal: t.space.gutter, marginTop: -t.space.xs }}>
            {moodGenres.join(' · ')}
          </T>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, paddingHorizontal: t.space.gutter }}>
          <Chip label={tr('roulette.unwatchedOnly')} icon="eye-off-outline" selected={!!filters.unwatchedOnly} onPress={() => set({ unwatchedOnly: !filters.unwatchedOnly })} />
          <Chip label={tr('roulette.fromMyList')} icon="bookmark-outline" selected={!!filters.fromMyList} onPress={() => set({ fromMyList: !filters.fromMyList })} />
          <Chip label={tr('app.roulette.favourTopRatedNew')} icon="star-outline" selected={filters.weighted !== false} onPress={() => set({ weighted: filters.weighted === false })} />
          {filters.kind === 'series' && <Chip label={tr('roulette.randomEpisode')} icon="shuffle" selected={!!filters.randomEpisode} onPress={() => set({ randomEpisode: !filters.randomEpisode })} />}
        </View>

        <View style={{ height: cardW * 1.5 + 24, overflow: 'hidden', justifyContent: 'center' }}>
          {order.length ? (
            <Animated.View style={{ flexDirection: 'row', gap: GAP, transform: [{ translateX: x }] }}>
              {order.map((c, i) => (
                <View key={i} style={{ width: cardW, aspectRatio: 2 / 3, borderRadius: t.radius, overflow: 'hidden', backgroundColor: t.alpha(t.colors.text, 0.08) }}>
                  <Img path={c.path} width={cardW} style={{ width: '100%', height: '100%' }} />
                </View>
              ))}
            </Animated.View>
          ) : (
            <T tone="muted" center>{tr('app.roulette.pickAMoodThen')}</T>
          )}
          {order.length ? <View pointerEvents="none" style={{ position: 'absolute', left: width / 2 - 1.5, top: 0, bottom: 0, width: 3, backgroundColor: t.colors.primary }} /> : null}
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: t.space.sm, flexWrap: 'wrap', paddingHorizontal: t.space.gutter }}>
          {/* The reveal card (and its focused button) unmounts while spinning or when nothing matched: keep TV focus here. */}
          <Button label={res ? tr('roulette.spinAgain') : tr('roulette.spin')} icon="shuffle" size="lg" loading={spinning} onPress={() => spin()} hasTVPreferredFocus={!!res && (spinning || !pick)} />
          <Button label={tr('roulette.shufflePlay')} icon="play" size="lg" variant="secondary" loading={starting === 'shuffle'} disabled={starting === 'reveal'} onPress={() => void marathon('shuffle', revealed ? target?.id : undefined)} />
        </View>
        {res && !pick && !spinning && <T tone="muted" center>{tr('app.roulette.nothingMatchesTryLoosening')}</T>}

        {pick && revealed && (
          <Animated.View style={{ opacity: fade, marginHorizontal: t.space.gutter, padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.text, 0.06), gap: t.space.sm }}>
            <View style={{ flexDirection: 'row', gap: t.space.md }}>
              <Img path={pick.posterUrl} width={100} style={{ width: 100, aspectRatio: 2 / 3, borderRadius: t.radius }} />
              <View style={{ flex: 1, gap: 4 }}>
                <T variant="caption" tone="primary">{tr('app.roulette.tonightsPick')}</T>
                <T variant="title" numberOfLines={2}>{pick.title}</T>
                <T variant="small" tone="muted">{[pick.year, pick.contentRating, pick.communityRating ? `★ ${formatRating(pick.communityRating)}` : null].filter(Boolean).join(' · ')}</T>
                {res?.episode && <T variant="small" tone="primary">S{res.episode.parentIndex} · E{res.episode.index} — {res.episode.title}</T>}
              </View>
            </View>
            {pick.overview ? <T variant="small" numberOfLines={5}>{pick.overview}</T> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {target && <Button label={tr('common.play')} icon="play" onPress={() => playItem(target.id, { restart: !target.userData.positionMs })} hasTVPreferredFocus />}
              <Button label={tr('roulette.notThisOne')} icon="close" variant="secondary" onPress={() => { setExcluded((e) => [...e, pick.id]); void spin([pick.id]); }} hasTVPreferredFocus={!target} />
              {target && <Button label={tr('roulette.marathon')} icon="repeat" variant="ghost" loading={starting === 'reveal'} disabled={starting === 'shuffle'} onPress={() => void marathon('reveal', target.id)} />}
              <Button label={tr('common.details')} icon="information-circle-outline" variant="ghost" onPress={() => router.push(`/item/${pick.id}` as never)} />
            </View>
          </Animated.View>
        )}
      </ScrollView>
    </Screen>
  );
}
