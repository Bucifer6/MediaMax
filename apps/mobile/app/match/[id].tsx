/**
 * Movie Match session on the phone (and Android TV / Apple TV): swipe the shared deck (drag with spring-back,
 * or the buttons / D-pad), see who's still swiping, and get "It's a match!" with confetti on every device at once,
 * with "Play on…" the device that hosts the session.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Easing, Modal, PanResponder, ScrollView, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import type { Item, MatchResult, MatchSessionState, MatchVote } from '@/api/types';
import { ApiError } from '@/api/client';
import { decide, swipeVote } from '@/api/decide';
import { useApi, useSession } from '@/state/session';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Screen, ScreenHeader } from '@/components/Screen';
import { EmptyState, Loading } from '@/components/States';
import { T } from '@/components/Text';
import { playItem } from '@/utils/nav';
import { useTheme } from '@/theme';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { useReduceMotion } from '@/components/useA11yPrefs';
import { formatRating } from '@/utils/format';
import { DECK_PAGE, deckLoad, deckSpot, deckThrough, nextDeckOffset } from '@/utils/matchDeck';
import { appendNew } from '@/utils/paging';

/** Fills the card slot (StyleSheet.absoluteFillObject is gone from current React Native). */
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

/** Only a missing / forbidden session ends the screen; a network blip or server hiccup is retried by the next poll. */
const sessionGone = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 403);

export default function MatchSessionScreen() {
  const t = useTheme();
  const api = useApi();
  const d = useMemo(() => decide(api), [api]);
  const { socket, user } = useSession();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [state, setState] = useState<MatchSessionState | null>(null);
  const [cards, setCards] = useState<Item[]>([]);
  const [offset, setOffset] = useState(0);
  const [found, setFound] = useState<MatchResult | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const [tab, setTab] = useState<'swipe' | 'matches'>('swipe');
  const loading = useRef(false);
  /** Votes on their way to the server (the deck is not reloaded under them). */
  const voting = useRef(0);
  /** The spot (cursor and deck size) a reload from the cursor last came back empty from: it is not repeated. */
  const [spent, setSpent] = useState<string | null>(null);
  const listBottom = useStackBottomSpace(t.space.gutter);

  const load = useCallback(async (from: number, replace = false) => {
    if (loading.current) return;
    loading.current = true;
    try {
      const r = await d.deck(id, from, DECK_PAGE);
      const fresh = r.cards.filter((c) => !r.myVotes[c.id]);
      setCards((c) => (replace ? fresh : appendNew(c, fresh)));
      setOffset(nextDeckOffset(r));
      if (replace && !fresh.length) setSpent(deckSpot(from, r.total));
    } catch (e) {
      if (sessionGone(e)) setEnded((e as Error).message);
    } finally {
      loading.current = false;
    }
  }, [d, id]);

  const refresh = useCallback(() => d.match(id).then((s) => { setState(s); return s; }).catch((e) => { if (sessionGone(e)) setEnded((e as Error).message); return null; }), [d, id]);

  useEffect(() => {
    void refresh().then((s) => s && load(s.myCursor, true));
    const iv = setInterval(() => void refresh(), 20000);
    return () => clearInterval(iv);
  }, [refresh, load]);

  useEffect(() => {
    if (!socket) return;
    const off = socket.subscribe((ev) => {
      if (ev.type === 'match.state' && ev.session.id === id) setState(ev.session);
      else if (ev.type === 'match.found' && ev.sessionId === id) setFound(ev.match);
      else if (ev.type === 'match.ended' && ev.sessionId === id) setEnded(ev.reason === 'host' ? tr('app.match.hostEnded') : tr('app.match.timedOut'));
    });
    const offOpen = socket.onOpen(() => void refresh());
    return () => {
      off();
      offOpen();
    };
  }, [socket, id, refresh]);

  useEffect(() => {
    // The next page, or one reload from the cursor when out of cards while the server still waits for a vote.
    const next = state && deckLoad(state, cards.length, offset, voting.current > 0, spent);
    if (next) void load(next.from, next.replace);
  }, [state, cards.length, offset, spent, load]);

  const vote = useCallback(async (item: Item, v: MatchVote) => {
    setCards((c) => c.filter((x) => x.id !== item.id));
    voting.current++;
    try {
      const r = await d.vote(id, item.id, v);
      setState(r.state);
      if (r.match) setFound(r.match);
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        // The card is not in the deck (an older server takes out a card that was deleted or is out of reach for someone
        // in the group; current ones take such a vote and ignore it): it stays gone, and the session is fetched again
        // for the deck as it is now.
        void refresh();
      } else {
        // The vote didn't count: the card goes back on top, so it can be voted on again.
        setCards((c) => [item, ...c.filter((x) => x.id !== item.id)]);
        Alert.alert(tr('nav.movieMatch'), (e as Error).message);
      }
    } finally {
      voting.current--;
    }
  }, [d, id, refresh]);

  const isHost = state?.hostUserId === user?.id;
  const leave = () => {
    Alert.alert(isHost ? tr('web.match.endThisSession') : tr('app.matchItem.leaveThisSession'), undefined, [
      { text: tr('player.cancel'), style: 'cancel' },
      { text: isHost ? tr('web.itemModals.end') : tr('web.match.leave'), style: 'destructive', onPress: () => { void (isHost ? d.end(id) : d.leave(id)).catch(() => undefined); router.back(); } },
    ]);
  };
  const playOnHost = async (m: MatchResult) => {
    try {
      const r = await d.playOnHost(id, m.itemId);
      setFound(null);
      Alert.alert(tr('nav.movieMatch'), tr('app.match.startingOn', { name: r.deviceName }));
    } catch (e) {
      Alert.alert(tr('nav.movieMatch'), (e as Error).message);
    }
  };

  if (ended) return <Screen><ScreenHeader title={tr('nav.movieMatch')} /><EmptyState icon="people-outline" title={tr('web.match.sessionOver')} message={ended} action={tr('web.match.newSession')} onAction={() => router.replace('/match' as never)} /></Screen>;
  if (!state) return <Screen><ScreenHeader title={tr('nav.movieMatch')} /><Loading /></Screen>;

  const hostName = state.hostDeviceOnline ? state.hostDeviceName : null;
  const through = deckThrough(state, offset, spent);
  return (
    <Screen>
      <ScreenHeader title={tr('web.match.codeCode', { code: state.code })} subtitle={`${tr('app.match.doneCount', { done: state.members.filter((m) => m.done).length, total: state.members.length })} · ${state.settings.rule === 'all' ? tr('web.match.everyoneMustSayYes') : tr('web.match.majorityWins')}`}
        right={<Button icon={isHost ? 'close' : 'exit-outline'} variant="ghost" size="sm" onPress={leave} accessibilityLabel={isHost ? tr('web.match.endSession') : tr('web.match.leave')} />} />
      {/* Without flexGrow 0 the strip took half the height from the deck below. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: t.space.sm, paddingHorizontal: t.space.gutter, paddingBottom: t.space.sm }}>
        {state.members.map((m) => (
          <View key={m.userId} style={{ alignItems: 'center', opacity: m.online ? 1 : 0.5, width: 64 }}>
            <View style={{ width: 40, height: 40, borderRadius: 20, overflow: 'hidden', borderWidth: 2, borderColor: m.done ? t.colors.success : m.online ? t.colors.primary : 'transparent', backgroundColor: t.alpha(t.colors.text, 0.1), alignItems: 'center', justifyContent: 'center' }}>
              {m.avatarUrl ? <Img path={m.avatarUrl} width={40} style={{ width: 40, height: 40 }} /> : <T weight="700">{m.displayName.slice(0, 1).toUpperCase()}</T>}
            </View>
            <T variant="caption" numberOfLines={1}>{m.displayName}</T>
            <T variant="caption" tone={m.done ? 'success' : 'muted'}>{!m.online ? tr('web.match.memberAway') : m.done ? tr('web.match.memberDone') : tr('app.matchItem.swiping')}</T>
          </View>
        ))}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: t.space.sm, paddingHorizontal: t.space.gutter }}>
        <Chip label={tr('web.match.swipe')} selected={tab === 'swipe'} onPress={() => setTab('swipe')} />
        <Chip label={tr('app.matchItem.matches', { value: state.matches.length ? ` · ${state.matches.length}` : '' })} selected={tab === 'matches'} onPress={() => setTab('matches')} />
      </View>
      {tab === 'swipe' ? (
        cards[0] ? <Deck cards={cards} onVote={vote} /> : (
          <EmptyState icon="checkmark-circle-outline" title={through ? tr('web.match.youreThroughTheDeck') : tr('web.match.loadingCards')}
            action={through ? tr('web.match.moreCards') : undefined} onAction={() => d.extend(id).then(setState).catch(() => undefined)} />
        )
      ) : (
        <ScrollView contentContainerStyle={{ padding: t.space.gutter, paddingBottom: listBottom, gap: t.space.sm }}>
          {state.matches.length === 0 && <T tone="muted">{tr('app.matchItem.noMatchesYetKeep')}</T>}
          {state.matches.map((m, i) => (
            <View key={m.itemId} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, padding: t.space.sm, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.text, 0.06) }}>
              <T variant="heading" tone="primary">{i + 1}</T>
              <Img path={m.posterUrl} width={48} style={{ width: 48, aspectRatio: 2 / 3, borderRadius: 6 }} />
              <View style={{ flex: 1 }}>
                <T weight="700" numberOfLines={1}>{m.title}</T>
                <T variant="small" tone="muted">{m.superLikes ? `${m.superLikes}★ · ` : ''}{tr('web.match.yesN', { value: m.yes })}{m.no ? ` ${tr('web.match.no3', { no: m.no })}` : ''}</T>
              </View>
              {hostName && <Button icon="tv-outline" size="sm" onPress={() => playOnHost(m)} accessibilityLabel={tr('web.match.playOnHostname', { hostName })} />}
              <Button icon="play" size="sm" variant="secondary" onPress={() => playItem(m.itemId, { restart: true })} accessibilityLabel={tr('web.match.playHere')} />
            </View>
          ))}
        </ScrollView>
      )}
      <MatchReveal match={found} hostName={hostName} onPlayOnHost={() => found && playOnHost(found)} onPlayHere={() => { if (found) playItem(found.itemId, { restart: true }); setFound(null); }} onClose={() => setFound(null)} />
    </Screen>
  );
}

function Deck({ cards, onVote }: { cards: Item[]; onVote: (item: Item, v: MatchVote) => void }) {
  const t = useTheme();
  const { width, height } = useWindowDimensions();
  // The tab bar and the now-playing bar cover the bottom: the card and its buttons fit in what is left.
  const cover = useStackBottomSpace(0);
  // Sized from the room the deck really has (under the header, members and chips), not from the window.
  const [box, setBox] = useState({ w: 0, h: 0 });
  const btn = 64 * (t.isTV ? 1.25 : 1); // RoundButton's full size
  const room = box.h - cover - t.space.md * 2 - 12; // some air, and the next card peeking out under this one
  const maxW = t.isTV ? t.s(380) : 360;
  const stackedW = Math.min(box.w - t.space.gutter * 2, maxW, (room - btn - t.space.md) * (2 / 3));
  const besideW = Math.min(box.w - t.space.gutter * 2 - btn - t.space.xl, maxW, room * (2 / 3));
  // Short and wide (a phone in landscape): the buttons go beside the card, which then gets the whole height.
  const beside = !t.isTV && box.w > box.h && besideW > stackedW;
  const cardW = Math.max(90, Math.floor(beside ? besideW : stackedW));
  const pos = useRef(new Animated.ValueXY()).current;
  const top = cards[0];
  const topRef = useRef(top);
  topRef.current = top;
  // One fling at a time: a second OK press / swipe during the animation must not vote twice on the same card.
  const flinging = useRef(false);
  const fling = useCallback((v: MatchVote) => {
    const item = topRef.current;
    if (!item || flinging.current) return;
    flinging.current = true;
    const to = v === 'super' ? { x: 0, y: -height } : { x: (v === 'yes' ? 1 : -1) * width * 1.5, y: 40 };
    Animated.timing(pos, { toValue: to, duration: 260, easing: Easing.out(Easing.quad), useNativeDriver: true }).start(({ finished }) => {
      flinging.current = false;
      pos.setValue({ x: 0, y: 0 });
      if (finished) onVote(item, v);
    });
  }, [pos, width, height, onVote]);
  const responder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 6 || Math.abs(g.dy) > 6,
    onPanResponderMove: Animated.event([null, { dx: pos.x, dy: pos.y }], { useNativeDriver: false }),
    onPanResponderRelease: (_e, g) => {
      const v = swipeVote(g.dx, g.dy, g.vx, g.vy, cardW);
      if (v) fling(v);
      else Animated.spring(pos, { toValue: { x: 0, y: 0 }, friction: 5, tension: 60, useNativeDriver: false }).start();
    },
  }), [pos, cardW, fling]);
  const rotate = pos.x.interpolate({ inputRange: [-cardW, 0, cardW], outputRange: ['-18deg', '0deg', '18deg'] });
  const yes = pos.x.interpolate({ inputRange: [0, cardW * 0.3], outputRange: [0, 1], extrapolate: 'clamp' });
  const no = pos.x.interpolate({ inputRange: [-cardW * 0.3, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  const sup = pos.y.interpolate({ inputRange: [-cardW * 0.3, 0], outputRange: [1, 0], extrapolate: 'clamp' });
  if (!top) return null;
  const next = cards[1];
  const meta = [top.year, top.contentRating, top.communityRating ? `★ ${formatRating(top.communityRating)}` : null].filter(Boolean).join(' · ');
  return (
    <View
      style={{ flex: 1, flexDirection: beside ? 'row' : 'column', alignItems: 'center', justifyContent: 'center', gap: beside ? t.space.xl : t.space.md, paddingBottom: cover }}
      onLayout={(e) => {
        const { width: w, height: h } = e.nativeEvent.layout;
        setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
      }}
    >
      {box.h > 0 ? (
        <>
          <View style={{ width: cardW, aspectRatio: 2 / 3 }}>
            {next && (
              <View style={{ ...FILL, transform: [{ scale: 0.95 }, { translateY: 12 }], borderRadius: t.radius * 1.5, overflow: 'hidden', opacity: 0.8 }}>
                <Img path={next.posterUrl} width={cardW} style={{ width: '100%', height: '100%' }} />
              </View>
            )}
            <Animated.View {...responder.panHandlers} style={{ ...FILL, borderRadius: t.radius * 1.5, overflow: 'hidden', backgroundColor: t.alpha(t.colors.text, 0.08), transform: [{ translateX: pos.x }, { translateY: pos.y }, { rotate }] }}>
              <Img path={top.posterUrl} width={cardW} style={{ width: '100%', height: '100%' }} />
              <Animated.View style={{ position: 'absolute', top: 24, left: 20, opacity: yes, transform: [{ rotate: '-14deg' }], borderWidth: 4, borderColor: t.colors.success, borderRadius: 10, paddingHorizontal: 10 }}><T variant="title" color={t.colors.success}>{tr('app.match.stampYes')}</T></Animated.View>
              <Animated.View style={{ position: 'absolute', top: 24, right: 20, opacity: no, transform: [{ rotate: '14deg' }], borderWidth: 4, borderColor: t.colors.danger, borderRadius: 10, paddingHorizontal: 10 }}><T variant="title" color={t.colors.danger}>{tr('app.match.stampNope')}</T></Animated.View>
              <Animated.View style={{ position: 'absolute', bottom: '40%', alignSelf: 'center', opacity: sup, borderWidth: 4, borderColor: t.colors.accent, borderRadius: 10, paddingHorizontal: 10 }}><T variant="title" color={t.colors.accent}>{tr('app.match.stampSuper')}</T></Animated.View>
              <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 14, backgroundColor: 'rgba(0,0,0,0.65)' }}>
                <T variant="heading" color="#fff" numberOfLines={1}>{top.title}</T>
                {meta ? <T variant="small" color="#ddd">{meta}</T> : null}
                {top.overview && cardW >= 180 ? <T variant="small" color="#ddd" numberOfLines={2}>{top.overview}</T> : null}
              </View>
            </Animated.View>
          </View>
          <View style={{ flexDirection: beside ? 'column' : 'row', gap: t.space.lg, alignItems: 'center' }}>
            <RoundButton icon="close" color={t.colors.danger} label={tr('web.match.no')} onPress={() => fling('no')} />
            <RoundButton icon="star" color={t.colors.accent} label={tr('web.match.superLike')} onPress={() => fling('super')} small />
            <RoundButton icon="heart" color={t.colors.success} label={tr('web.match.yes')} onPress={() => fling('yes')} preferred />
          </View>
        </>
      ) : null}
    </View>
  );
}

function RoundButton({ icon, color, label, onPress, small, preferred }: { icon: React.ComponentProps<typeof Icon>['name']; color: string; label: string; onPress: () => void; small?: boolean; preferred?: boolean }) {
  const t = useTheme();
  const size = (small ? 52 : 64) * (t.isTV ? 1.25 : 1);
  return (
    <Focusable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hasTVPreferredFocus={preferred} ringRadius={size / 2}
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(t.colors.text, 0.06) }}>
      <Icon name={icon} size={size * 0.45} color={color} />
    </Focusable>
  );
}

const CONFETTI = 36;
function MatchReveal({ match, hostName, onPlayOnHost, onPlayHere, onClose }: { match: MatchResult | null; hostName: string | null; onPlayOnHost: () => void; onPlayHere: () => void; onClose: () => void }) {
  const t = useTheme();
  const { width, height } = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const pop = useRef(new Animated.Value(0)).current;
  const fall = useRef(new Animated.Value(0)).current;
  const pieces = useMemo(() => Array.from({ length: CONFETTI }, (_, i) => ({
    x: Math.random() * width, drift: (Math.random() - 0.5) * 120, delay: Math.random() * 0.3, size: 6 + Math.random() * 6,
    color: [t.colors.primary, t.colors.accent, t.colors.success, t.colors.warning][i % 4], spin: `${Math.round(Math.random() * 720)}deg`,
  })), [match?.itemId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!match) return;
    fall.setValue(0);
    // Reduce Motion: no confetti and no pop, the title is simply there (the modal still fades in).
    if (reduceMotion) return void pop.setValue(1);
    pop.setValue(0);
    Animated.parallel([
      Animated.spring(pop, { toValue: 1, friction: 5, tension: 80, useNativeDriver: true }),
      Animated.timing(fall, { toValue: 1, duration: 2600, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start();
  }, [match?.itemId, reduceMotion]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal visible={!!match} transparent animationType="fade" onRequestClose={onClose} supportedOrientations={['portrait', 'landscape']}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.88)', alignItems: 'center', justifyContent: 'center', padding: t.space.gutter, gap: t.space.md }}>
        {reduceMotion ? null : pieces.map((p, i) => (
          <Animated.View key={i} pointerEvents="none" style={{
            position: 'absolute', top: -20, left: p.x, width: p.size, height: p.size * 0.5, backgroundColor: p.color,
            transform: [
              { translateY: fall.interpolate({ inputRange: [0, 1], outputRange: [0, height + 40] }) },
              { translateX: fall.interpolate({ inputRange: [0, 1], outputRange: [0, p.drift] }) },
              { rotate: fall.interpolate({ inputRange: [0, 1], outputRange: ['0deg', p.spin] }) },
            ],
          }} />
        ))}
        <Animated.View style={{ transform: [{ scale: pop }], alignItems: 'center', gap: t.space.md }}>
          <T variant="hero" tone="primary" center>{tr('web.match.itsAMatch')}</T>
          {match && <Img path={match.posterUrl} width={200} style={{ width: 180, aspectRatio: 2 / 3, borderRadius: t.radius * 1.5 }} />}
          {match && <T variant="heading" center>{match.title}{match.year ? ` (${match.year})` : ''}</T>}
        </Animated.View>
        <View style={{ gap: t.space.sm, width: '100%', maxWidth: 360 }}>
          {hostName ? <Button label={tr('web.match.playOnHostname', { hostName })} icon="tv-outline" size="lg" block onPress={onPlayOnHost} hasTVPreferredFocus /> : null}
          <Button label={hostName ? tr('web.match.playHere') : tr('player.playNow')} icon="play" size="lg" block variant={hostName ? 'secondary' : 'primary'} onPress={onPlayHere} hasTVPreferredFocus={!hostName} />
          <Button label={tr('web.match.keepSwiping')} variant="ghost" block onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}
