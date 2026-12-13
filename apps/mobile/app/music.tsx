import { LinearGradient } from 'expo-linear-gradient';
import { router, useIsFocused } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Item } from '@/api/types';
import { Visualizer } from '@/player/Visualizer';
import { npMode, panelChipActive, phoneArtSize, settleScroll, shortLayout, wideArtSize, wideColumnWidth, type NpMode } from '@/player/npLayout';
import { CastButton } from '@/cast';
import { FocusRingColor, Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { LikeButton } from '@/components/LikeButton';
import { OptionSheet } from '@/components/OptionSheet';
import { Button } from '@/components/Button';
import { confirmAction, notify, showError } from '@/admin/ui';
import { PlayOnSheet } from '@/components/PlayOnSheet';
import { SongMenu } from '@/components/SongMenu';
import { EmptyState } from '@/components/States';
import { T } from '@/components/Text';
import { BookmarksPanel } from '@/player/Bookmarks';
import { LyricsView, useLyrics } from '@/player/Lyrics';
import { Scrubber } from '@/player/Scrubber';
import { HostCaption, YourDjPanel, YourDjStrip } from '@/player/YourDjPanel';
import { SKIP_BACK_MS, SKIP_FORWARD_MS } from '@/car/policy';
import { SPEEDS, useMusic, useMusicRef, type SleepOption } from '@/state/music';
import { useRemote } from '@/state/remote';
import { useSession } from '@/state/session';
import { useAdvancedDj } from '@/state/dj';
import { DARK_BACKDROP, OnDarkTheme, useTheme } from '@/theme';
import { useTVRemote } from '@/tv';
import { formatClock } from '@/utils/format';
import { markNowPlayingOpen, openDj } from '@/utils/nav';
import { t as tr } from '@/i18n';
import { ExplicitBadge } from '@/components/ExplicitBadge';
import { isStation } from '@/player/station';

type Panel = 'queue' | 'lyrics' | 'chapters' | 'bookmarks' | 'yourdj' | 'visualizer';
const speedLabel = (r: number) => `${r}x`;
const SLEEP_MINUTES = [5, 15, 30, 45, 60];

/** Now Playing is drawn on black in every theme: its shared controls take dark-mode colours (theme/onDarkTheme). */
// A full-screen modal on iPads, TVs and foldables (npPresentation): a crash there gets Close, not only Restart.
export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

export default function NowPlaying() {
  return (
    <OnDarkTheme>
      <NowPlayingScreen />
    </OnDarkTheme>
  );
}

function NowPlayingScreen() {
  const t = useTheme();
  // Lets openNowPlaying() go back to this screen instead of stacking a second Now Playing.
  useEffect(() => markNowPlayingOpen(), []);
  const m = useMusic();
  const insets = useSafeAreaInsets();
  const [panel, setPanel] = useState<Panel>('queue');
  const [speedSheet, setSpeedSheet] = useState(false);
  const [sleepSheet, setSleepSheet] = useState(false);
  /** The song the menu was opened for (kept: in a mix the song playing can change while it is open). */
  const [songMenu, setSongMenu] = useState<Item | null>(null);
  /** Tracks reported as damaged from here (one tap; the chip stays lit for them). */
  const [reported, setReported] = useState<Set<string>>(new Set());
  /** Phone Up Next: rows shown (Load more adds to it). */
  const [queueCap, setQueueCap] = useState(150);
  const [playOn, setPlayOn] = useState(false);
  /** Phone stacked layout: measured heights, so the artwork shrinks and the controls never fall off a small screen. */
  const [areaH, setAreaH] = useState(0);
  const [controlsH, setControlsH] = useState(0);
  /** Wide layout: measured height of the artwork + controls column. */
  const [wideH, setWideH] = useState(0);
  /**
   * The screen's own measured size. Layout follows the space Now Playing really has (a sheet, an iPad / iPhone Duo
   * Split View pane, a resized window), not the window; until the first layout, the window.
   */
  const [box, setBox] = useState({ w: 0, h: 0 });
  /** Short layout: measured height of the row under the header, and whether the panel replaces the artwork. */
  const [shortH, setShortH] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  /** The seek bar is being dragged: the scroll around it stays put (it took the touch, and the seek was lost). */
  const [scrubbing, setScrubbing] = useState(false);
  /**
   * The phone / wide layout's main scroll: its offset, content and view heights, where the panel starts in it, how far
   * into the panel the listener has scrolled, and in which layout, so a fold or unfold keeps them at the same place in
   * Up Next (settleScroll).
   */
  const mainScroll = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const place = useRef({ y: 0, top: 0, into: 0, contentH: 0, viewH: 0, mode: null as NpMode | null, want: null as { y: number; tries: number } | null });
  const setMainScroll = useCallback((r: React.ComponentRef<typeof ScrollView> | null) => {
    mainScroll.current = r;
    place.current.y = 0;
  }, []);
  const settleMain = useCallback(() => {
    const p = place.current;
    // A place to get back to is tried for this layout pass and the next content size (they arrive in either order).
    const want = p.want;
    if (want && --want.tries <= 0) p.want = null;
    const y = settleScroll({ y: p.y, want: want?.y ?? null, contentH: p.contentH, viewH: p.viewH });
    if (y == null) return;
    p.y = y;
    mainScroll.current?.scrollTo({ y, animated: false });
  }, []);
  // Actions for the memoised queue rows: the value itself changes with every position report.
  const musicRef = useMusicRef();
  const jumpTo = useCallback((i: number) => musicRef.current.jumpTo(i), [musicRef]);
  // Up Next: the current track and what comes after it (a long mix's played tracks used to fill the top of the list,
  // so what was coming up was out of view). `index` stays the real queue position.
  const upNext = useMemo(() => m.queue.slice(Math.max(0, m.index)).map((item, i) => ({ item, index: Math.max(0, m.index) + i })), [m.queue, m.index]);
  const remote = useRemote();
  const { status, api } = useSession();
  const advancedDj = useAdvancedDj();
  const cur = m.current;
  const isTrack = cur?.type === 'track';
  /** ±15/30 s buttons: spoken audio, and music longer than LONG_TRACK_MS (mixes, live sets…). */
  const intervalSkip = m.spoken || m.longTrack;
  const lyrics = useLyrics(isTrack && panel === 'lyrics' ? cur.id : null);
  // A panel that no longer applies (track ↔ episode) falls back to the queue.
  useEffect(() => {
    if (((panel === 'lyrics' || panel === 'visualizer') && !isTrack) || (panel === 'chapters' && !m.chapters.length) || (panel === 'bookmarks' && !m.spoken) || (panel === 'yourdj' && !m.yourDj)) setPanel('queue');
  }, [panel, isTrack, m.chapters.length, m.spoken, m.yourDj]);
  // Whether this listener already reported the track playing (the Report chip is lit, a tap cancels).
  const curId = isTrack ? cur?.id : undefined;
  useEffect(() => {
    if (!curId || !api) return;
    let live = true;
    api.damagedState(curId).then((r) => {
      if (live) setReported((s) => {
        const n = new Set(s);
        if (r.reported) n.add(curId);
        else n.delete(curId);
        return n;
      });
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [curId, api]);
  // The TV remote handler is global: Now Playing stays mounted under a video or the DJ booth pushed on top of it,
  // and must not also toggle the music there.
  const focused = useIsFocused();
  useTVRemote((e) => {
    if (e.eventType === 'playPause') m.toggle();
    if (e.eventType === 'fastForward') (m.spoken || m.longTrack ? m.skip(SKIP_FORWARD_MS) : m.next());
    if (e.eventType === 'rewind') (m.spoken || m.longTrack ? m.skip(-SKIP_BACK_MS) : m.previous());
  }, focused);
  if (!cur) return <View style={{ flex: 1, backgroundColor: t.colors.background }}><EmptyState icon="musical-notes-outline" title={tr('web.phoneRemote.nothingPlaying')} action={tr('player.close')} onAction={() => router.back()} /></View>;

  const art = cur.posterUrl ?? cur.thumbUrl;
  const boxW = box.w || t.width;
  const boxH = box.h || t.height;
  // Side safe areas, each on its own side: a landscape notch / Dynamic Island, an Android cutout or side nav bar, the
  // iPhone Duo's side rail (status bar and camera) on the right.
  const padL = t.isTV ? 0 : insets.left;
  const padR = t.isTV ? 0 : insets.right;
  const innerW = Math.max(0, boxW - padL - padR);
  const mode = npMode(innerW, boxH, t.space.gutter, t.space.xxl);
  const wideMode = mode === 'wide';
  const wideColW = wideColumnWidth(innerW, t.space.gutter, t.space.xxl);
  const short = shortLayout(innerW - t.space.gutter * 2, shortH, t.space.xl);
  const size = t.isTV
    ? t.s(panel === 'queue' ? 420 : 300)
    : mode === 'wide'
      ? wideArtSize({ colW: wideColW, height: boxH, areaH: wideH, controlsH, gap: t.space.xl })
      : mode === 'short'
        ? short.art
        : phoneArtSize({ width: boxW, height: boxH, areaH, controlsH, gap: t.space.xl, panel, padTop: t.space.lg, padX: 64 + padL + padR });
  /** Panel chips: in the short layout a chip opens the panel in place of the artwork; the open one closes it. */
  const choosePanel = (p: Panel) => {
    if (mode === 'short') {
      const open = !(panelOpen && panel === p);
      setPanelOpen(open);
      setPanel(open ? p : 'queue');
      return;
    }
    setPanel(panel === p && p !== 'queue' ? 'queue' : p);
  };
  /** A panel chip is lit only while its panel is on screen (in the short layout: open in place of the artwork). */
  const chipOn = (p: Panel) => panelChipActive(p, panel, mode, panelOpen);
  /** TV artwork: its own column, so it may use most of the height but must leave room for the controls and the queue. */
  const tvArt = Math.round(Math.min(t.s(420), t.height * 0.55, t.width * 0.24));
  /** TV side panel height. Lists and scroll views there get it explicitly: on Fire TV a FlatList / ScrollView measured
   *  itself 2 px tall under flex alone (its content rendered, clipped), while plain views filled the panel. */
  const tvPanelH = t.height - t.space.gutter * 2;
  /** Panel height: TV gets its fixed side-panel height; the stacked phone layout scrolls as a whole, and the panel
   *  under the controls is a full screen tall, so scrolling down shows all of Up Next, the whole visualiser or the
   *  lyrics (its own list then scrolls inside it). */
  const panelH = t.isTV ? tvPanelH : mode === 'stacked' && areaH > 0 ? Math.max(320, areaH - t.space.xl) : undefined;
  const panelBox = panelH != null ? { height: panelH } : { flex: 1 };
  const transportIcon = t.isTV ? t.s(34) : 32;
  const canPlayOn = remote.enabled && status === 'signed-in';
  const sleepLabel = m.sleep ? (m.sleepRemainingMs != null ? tr('app.music.sleep', { value: formatClock(m.sleepRemainingMs) }) : m.sleep.mode === 'time' ? tr('app.music.sleep2') : tr('app.music.sleepEnd')) : tr('app.music.sleep2');
  const sleepKey = !m.sleep ? 'off' : m.sleep.mode === 'time' ? `m${m.sleep.minutes}` : 'chapter';

  const controls = (
    <View style={{ width: t.isTV ? t.s(520) : '100%', gap: t.space.lg }}>
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
            <T variant={t.isTV ? 'title' : 'heading'} color="#fff" numberOfLines={2} style={{ flexShrink: 1 }}>{cur.title}</T>
            <ExplicitBadge item={cur} color="#ffffff" size="lg" />
          </View>
          {isTrack ? <LikeButton item={cur} size={t.isTV ? t.s(30) : 28} mutedColor="rgba(255,255,255,0.7)" /> : null}
        </View>
        <Focusable onPress={() => cur.grandparentId && router.push(`/item/${cur.grandparentId}` as never)} focusScale={1}>
          <T color="rgba(255,255,255,0.75)" numberOfLines={1}>{[cur.grandparentTitle, cur.parentTitle].filter(Boolean).join(' — ')}</T>
        </Focusable>
        {m.blend ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }} accessibilityLiveRegion="polite">
            <Icon name="infinite-outline" size={14} color={t.colors.primary} />
            <T variant="small" weight="700" color={t.colors.primary} on={DARK_BACKDROP} numberOfLines={1} style={{ flexShrink: 1 }}>
              {tr('app.music.mixingIntoTitle', { title: m.blend.into.title })}
            </T>
            <T variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1}>· {m.blend.label}</T>
          </View>
        ) : m.mix ? (
          <T variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1} style={{ marginTop: 2 }}>
            {tr('app.music.mix')} {m.mix.label}{m.endless ? ` ${tr('app.music.endless')}` : ''}
          </T>
        ) : null}
      </View>
      {m.yourDj ? <YourDjStrip /> : <HostCaption variant="np" />}
      {isStation(cur) ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 5, backgroundColor: t.colors.danger }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#fff' }} />
          <T variant="caption" weight="800" color="#fff" style={{ letterSpacing: 1 }}>{tr('web.livePlayer.live')}</T>
        </View>
      ) : (
        <Scrubber positionMs={m.positionMs} durationMs={m.durationMs} onSeek={m.seek} onScrubbing={setScrubbing} />
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {intervalSkip ? (
          <Focusable onPress={() => m.skip(-SKIP_BACK_MS)} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('app.music.backSeconds', { value: SKIP_BACK_MS / 1000 })}>
            <Icon name="play-back-outline" size={t.isTV ? t.s(28) : 26} color="#fff" />
            <T variant="caption" color="rgba(255,255,255,0.8)" center style={{ letterSpacing: 0 }}>{SKIP_BACK_MS / 1000}</T>
          </Focusable>
        ) : (
          <Focusable onPress={() => m.setShuffle(!m.shuffle)} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('item.shuffle')} accessibilityRole="switch" accessibilityState={{ checked: m.shuffle }}>
            <Icon name="shuffle" size={t.isTV ? t.s(26) : 24} color={m.shuffle ? t.colors.primary : 'rgba(255,255,255,0.7)'} />
          </Focusable>
        )}
        <Focusable onPress={m.previous} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('web.nowPlayingScreen.previous')}>
          <Icon name="play-skip-back" size={transportIcon} color="#fff" />
        </Focusable>
        <Focusable onPress={m.toggle} hasTVPreferredFocus ringRadius={999} style={{ width: t.s(76), height: t.s(76), borderRadius: t.s(38), backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={m.playing ? tr('player.pause') : tr('common.play')}>
          <Icon name={m.playing ? 'pause' : 'play'} size={t.s(38)} color="#000" />
        </Focusable>
        <Focusable onPress={m.next} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('player.next')}>
          <Icon name="play-skip-forward" size={transportIcon} color="#fff" />
        </Focusable>
        {intervalSkip ? (
          <Focusable onPress={() => m.skip(SKIP_FORWARD_MS)} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('app.music.forwardSeconds', { value: SKIP_FORWARD_MS / 1000 })}>
            <Icon name="play-forward-outline" size={t.isTV ? t.s(28) : 26} color="#fff" />
            <T variant="caption" color="rgba(255,255,255,0.8)" center style={{ letterSpacing: 0 }}>{SKIP_FORWARD_MS / 1000}</T>
          </Focusable>
        ) : (
          <Focusable onPress={m.cycleRepeat} ringRadius={999} style={{ padding: 10, borderRadius: 999 }} accessibilityLabel={tr('app.music.repeat')} accessibilityRole="switch" accessibilityState={{ checked: m.repeat !== 'off' }} accessibilityValue={m.repeat === 'one' ? { text: tr('web.nowPlayingScreen.repeatOne') } : undefined}>
            <View>
              <Icon name="repeat" size={t.isTV ? t.s(26) : 24} color={m.repeat !== 'off' ? t.colors.primary : 'rgba(255,255,255,0.7)'} />
              {m.repeat === 'one' ? <T variant="caption" color={t.colors.primary} on={DARK_BACKDROP} style={{ position: 'absolute', right: -6, top: -6 }}>1</T> : null}
            </View>
          </Focusable>
        )}
      </View>
      <ChipRow>
        <PanelChip icon="list" label={tr('item.upNext')} active={chipOn('queue')} onPress={() => choosePanel('queue')} />
        {m.yourDj ? <PanelChip icon="disc-outline" label={tr('home.yourDj')} active={chipOn('yourdj')} onPress={() => choosePanel('yourdj')} /> : null}
        {isTrack ? <PanelChip icon="chatbubble-ellipses-outline" label={tr('settings.lyrics')} active={chipOn('lyrics')} onPress={() => choosePanel('lyrics')} /> : null}
        {isTrack ? <PanelChip icon="pulse-outline" label={tr('settings.visualiser')} active={chipOn('visualizer')} onPress={() => choosePanel('visualizer')} /> : null}
        {m.chapters.length ? <PanelChip icon="bookmarks-outline" label={tr('item.chapters')} active={chipOn('chapters')} onPress={() => choosePanel('chapters')} /> : null}
        {/* Long music: the ±15/30 s buttons took the shuffle / repeat places on the transport row. */}
        {m.longTrack ? <PanelChip icon="shuffle" label={tr('item.shuffle')} active={m.shuffle} onPress={() => m.setShuffle(!m.shuffle)} /> : null}
        {m.longTrack ? <PanelChip icon="repeat" label={m.repeat === 'one' ? tr('web.nowPlayingScreen.repeatOne') : tr('app.music.repeat')} active={m.repeat !== 'off'} onPress={m.cycleRepeat} /> : null}
        {m.spoken ? <PanelChip icon="bookmark-outline" label={tr('web.nowPlayingScreen.bookmarks')} active={chipOn('bookmarks')} onPress={() => choosePanel('bookmarks')} /> : null}
        {m.spoken ? <PanelChip icon="speedometer-outline" label={speedLabel(m.rate)} active={m.rate !== 1} onPress={() => setSpeedSheet(true)} /> : null}
        <PanelChip icon={m.sleep ? 'moon' : 'moon-outline'} label={sleepLabel} active={!!m.sleep} onPress={() => setSleepSheet(true)} />
        {/* Normal / DJ mix: the plain choice behind Automix (the `automix` preference). */}
        {isTrack && !m.castingTo ? <PanelChip icon="musical-notes-outline" label={tr('music.mode.normal')} active={!m.automix} onPress={() => m.automix && m.setAutomix(false)} /> : null}
        {isTrack && !m.castingTo ? <PanelChip icon="infinite-outline" label={tr('music.mode.djMix')} active={m.automix} onPress={() => !m.automix && m.setAutomix(true)} /> : null}
        {m.mix && !m.castingTo ? <PanelChip icon="sync-outline" label={tr('app.music.endless2')} active={m.endless} onPress={() => m.setEndless(!m.endless)} /> : null}
        {isTrack ? <PanelChip icon="radio-outline" label={m.radio ? m.radio.label : tr('app.radio.title')} active={!!m.radio} onPress={() => router.push('/radio' as never)} /> : null}
        {isTrack ? <PanelChip icon="flag-outline" label={reported.has(cur.id) ? tr('app.damaged.reported') : tr('app.damaged.report')} active={reported.has(cur.id)} onPress={() => reportDamaged(cur.id)} /> : null}
        {isTrack ? <PanelChip icon="ellipsis-horizontal" label={tr('web.nowPlayingScreen.moreOptions')} active={false} onPress={() => setSongMenu(cur)} /> : null}
        {isTrack && !m.castingTo && advancedDj ? <PanelChip icon="disc-outline" label={tr('settings.advancedDj')} active={false} onPress={() => openDj(cur)} /> : null}
        {canPlayOn && t.isTV ? <PanelChip icon="phone-portrait-outline" label={tr('app.music.playOn')} active={false} onPress={() => setPlayOn(true)} /> : null}
        {/* Phones stop from the header (hidden on TV, where Back only leaves the screen and the music keeps going). */}
        {t.isTV ? <PanelChip icon="stop-circle-outline" label={tr('settings.downloadRules.stop')} active={false} onPress={() => { m.stop(); router.back(); }} /> : null}
      </ChipRow>
      {m.error ? <T tone="danger">{m.error}</T> : null}
    </View>
  );

  /** One tap puts the track on the damaged list (admins: Admin > Damaged tracks); a second tap cancels it. */
  const reportDamaged = (id: string) => {
    const was = reported.has(id);
    const set = (on: boolean) => setReported((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
    set(!was);
    (was ? api?.cancelDamaged(id) : api?.reportDamaged(id))
      ?.then(() => notify(tr(was ? 'app.damaged.cancelled' : 'app.damaged.thanks')))
      .catch((e: unknown) => {
        set(was);
        showError(e);
      });
  };
  /**
   * The header's Stop also clears the queue. With more than this song in it (or a radio, mix or Your DJ that would carry
   * on) it asks first: a tap meant for Cast or Close lost a long queue for good.
   */
  const stopAndClose = () => {
    const stop = () => {
      musicRef.current.stop();
      router.back();
    };
    if (upNext.length <= 1 && !m.radio && !m.mix && !m.yourDj) return stop();
    void confirmAction(tr('app.music.stopTitle'), tr('app.music.stopMessage'), tr('settings.downloadRules.stop')).then((ok) => ok && stop());
  };
  const chapterIdx = m.chapters.reduce((best, c, i) => (c.startMs <= m.positionMs + 500 ? i : best), -1);
  const chapterList = (
    <FlatList
      data={m.chapters}
      keyExtractor={(c, i) => `${c.startMs}-${i}`}
      style={panelBox}
      nestedScrollEnabled
      contentContainerStyle={{ paddingBottom: insets.bottom + t.space.lg }}
      ListHeaderComponent={<T variant="heading" color="#fff" style={{ marginBottom: t.space.sm }}>{tr('item.chapters')}</T>}
      renderItem={({ item: c, index }) => (
        <Focusable onPress={() => m.seek(c.startMs)} hasTVPreferredFocus={t.isTV && index === chapterIdx} focusScale={t.isTV ? 1.02 : 1} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius, backgroundColor: index === chapterIdx ? 'rgba(255,255,255,0.12)' : 'transparent' }}>
          {index === chapterIdx ? <Icon name="volume-high" size={16} color={t.colors.primary} /> : <T variant="small" color="rgba(255,255,255,0.6)" style={{ width: 16 }}>{index + 1}</T>}
          <T weight={index === chapterIdx ? '800' : '600'} color="#fff" numberOfLines={2} style={{ flex: 1 }}>{c.title || tr('web.itemDetail.chapter', { value: index + 1 })}</T>
          <T variant="small" color="rgba(255,255,255,0.6)">{formatClock(c.startMs)}</T>
        </Focusable>
      )}
    />
  );
  const lyricsPanel = <LyricsView lyrics={lyrics} positionMs={m.positionMs} onSeek={m.seek} height={panelH} />;
  const djPanel = (
    <ScrollView style={panelBox} nestedScrollEnabled contentContainerStyle={{ paddingBottom: insets.bottom + t.space.lg }} keyboardShouldPersistTaps="handled">
      <YourDjPanel />
    </ScrollView>
  );
  const sidePanel = panel === 'visualizer' ? <View style={panelBox}><Visualizer art={art} /></View> : panel === 'lyrics' ? lyricsPanel : panel === 'chapters' ? chapterList : panel === 'bookmarks' ? <BookmarksPanel height={panelH} /> : panel === 'yourdj' && m.yourDj ? djPanel : null;

  const queueHeading = <T variant="heading" color="#fff" style={{ marginBottom: t.space.sm }}>{m.radio ? m.radio.label : tr('item.upNext')}</T>;
  const queueEmpty = <T variant="small" color="rgba(255,255,255,0.6)">{tr('app.music.nothingQueued')}</T>;
  const queueRow = (x: (typeof upNext)[number]) => <QueueRow key={`${x.item.id}-${x.index}`} item={x.item} index={x.index} current={x.index === m.index} onJump={jumpTo} />;
  // Phones and tablets: plain rows in the scroll they share with the artwork and controls (a list inside it would
  // scroll on its own), the first queueCap of them.
  const queueRows = (
    <View style={{ minHeight: panelH }}>
      {queueHeading}
      {upNext.length ? upNext.slice(0, queueCap).map(queueRow) : queueEmpty}
      {upNext.length > queueCap ? <Button label={tr('admin.activity.loadMore')} variant="ghost" size="sm" onPress={() => setQueueCap((n) => n + 150)} style={{ alignSelf: 'center', marginTop: t.space.sm }} /> : null}
    </View>
  );
  // The TV side panel and the short layout's panel scroll on their own: a list.
  const queueList = (
    <FlatList
      data={upNext}
      keyExtractor={(x) => `${x.item.id}-${x.index}`}
      style={panelBox}
      contentContainerStyle={{ paddingBottom: insets.bottom + t.space.lg }}
      ListHeaderComponent={queueHeading}
      ListEmptyComponent={queueEmpty}
      renderItem={({ item }) => queueRow(item)}
    />
  );
  const artwork = size > 0 ? (
    <View style={[{ width: size, height: size, borderRadius: t.radius, overflow: 'hidden', backgroundColor: '#222', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 30 }, wideMode ? null : { alignSelf: 'center', elevation: 16 }]}>
      {art ? <Img path={art} width={size} style={{ width: '100%', height: '100%' }} /> : null}
    </View>
  ) : null;
  const controlsBox = <View onLayout={(e) => setControlsH(Math.round(e.nativeEvent.layout.height))}>{controls}</View>;

  return (
    // Now Playing is dark whatever the theme: a white TV focus ring (sheets switch back to the theme's).
    <FocusRingColor.Provider value="#FFFFFF">
    <View
      style={{ flex: 1, backgroundColor: '#000' }}
      onLayout={(e) => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (Math.round(w) !== box.w || Math.round(h) !== box.h) setBox({ w: Math.round(w), h: Math.round(h) });
      }}
    >
      {art ? <Img path={art} width={400} blurRadius={50} style={{ position: 'absolute', width: '100%', height: '100%', opacity: 0.7 }} /> : null}
      <LinearGradient colors={['rgba(0,0,0,0.3)', 'rgba(0,0,0,0.85)']} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
      {!t.isTV ? (
        <View style={{ paddingTop: insets.top + 6, paddingLeft: padL + t.space.sm, paddingRight: padR + t.space.sm, flexDirection: 'row', alignItems: 'center' }}>
          <Focusable onPress={() => router.back()} style={{ padding: 8 }} accessibilityLabel={tr('player.close')}>
            <Icon name="chevron-down" color="#fff" size={28} />
          </Focusable>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <T variant="caption" color="rgba(255,255,255,0.7)" style={{ textTransform: 'uppercase' }}>{tr('web.phoneRemote.nowPlaying')}</T>
            {m.castingTo ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="tv-outline" size={13} color={t.colors.primary} />
                <T variant="caption" color={t.colors.primary} on={DARK_BACKDROP} numberOfLines={1}>{tr('app.player.castingToName', { name: m.castingTo })}</T>
              </View>
            ) : null}
          </View>
          {canPlayOn ? (
            <Focusable onPress={() => setPlayOn(true)} style={{ padding: 8 }} accessibilityLabel={tr('app.music.playOnAnotherDevice')}>
              <Icon name="phone-portrait-outline" color="#fff" size={24} />
            </Focusable>
          ) : null}
          <CastButton tint="#fff" size={30} style={{ marginHorizontal: 4 }} />
          <Focusable onPress={stopAndClose} style={{ padding: 8 }} accessibilityLabel={tr('settings.downloadRules.stop')}>
            <Icon name="stop-circle-outline" color="#fff" size={26} />
          </Focusable>
        </View>
      ) : null}
      {t.isTV ? (
        // TV: artwork, controls and the queue / lyrics panel side by side. Stacked, the artwork plus the controls (with
        // the Your DJ card) were taller than the screen and the art and transport were cut off.
        // Children stretch to the full height (the side panel needs it: with alignSelf 'stretch' in a centred row it
        // collapsed to 2 px on Android TV, invisible but still taking the focus); art and controls centre themselves.
        <View style={{ flex: 1, flexDirection: 'row', padding: t.space.gutter, gap: t.space.xl, alignItems: 'stretch' }}>
          {panel !== 'visualizer' ? (
          <View style={{ justifyContent: 'center' }}>
            <View style={{ width: tvArt, height: tvArt, borderRadius: t.radius, overflow: 'hidden', backgroundColor: '#222', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 30 }}>
              {art ? <Img path={art} width={tvArt} style={{ width: '100%', height: '100%' }} /> : null}
            </View>
          </View>
          ) : null}
          {/* Centred when it fits; with the 10-foot type, a long title, the Your DJ card and three rows of chips can be
              taller than a 540 dp Android TV screen, so it scrolls (to the focused control) instead of being cut off.
              Explicit height: under flex alone Fire TV measured scroll views 2 px tall (see tvPanelH). */}
          <ScrollView style={{ width: t.s(520), height: tvPanelH, flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} showsVerticalScrollIndicator={false}>
            {controls}
          </ScrollView>
          {/* Pinned to the row's edges: flex stretching and an explicit height both still left this panel 2 px tall on
              Fire TV (seen in the view hierarchy), so it is positioned absolutely, right of the controls. */}
          <View style={{ flex: 1 }} />
          <View style={{ position: 'absolute', top: t.space.gutter, bottom: t.space.gutter, right: t.space.gutter, left: t.space.gutter + (panel === 'visualizer' ? 0 : tvArt + t.space.xl) + t.s(520) + t.space.xl }}>{sidePanel ?? queueList}</View>
        </View>
      ) : mode === 'short' ? (
        // Short landscape (phones in landscape, the iPhone Duo's outer display turned sideways): artwork on the left,
        // controls on the right (scrolling if they are taller than the screen). The panel is closed; a chip opens it
        // in place of the artwork, and tapping that chip again closes it.
        <View key="short" style={{ flex: 1, flexDirection: 'row', paddingTop: t.space.sm, paddingBottom: Math.max(insets.bottom, t.space.sm), paddingLeft: padL + t.space.gutter, paddingRight: padR + t.space.gutter, gap: t.space.xl }} onLayout={(e) => setShortH(Math.round(e.nativeEvent.layout.height - t.space.sm - Math.max(insets.bottom, t.space.sm)))}>
          {panelOpen ? (
            <View style={{ width: short.colW }}>{sidePanel ?? queueList}</View>
          ) : size > 0 ? (
            <View style={{ width: short.colW, justifyContent: 'center', alignItems: 'center' }}>
              <View style={{ width: size, height: size, borderRadius: t.radius, overflow: 'hidden', backgroundColor: '#222', shadowColor: '#000', shadowOpacity: 0.6, shadowRadius: 30, elevation: 16 }}>
                {art ? <Img path={art} width={size} style={{ width: '100%', height: '100%' }} /> : null}
              </View>
            </View>
          ) : null}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center' }} bounces={false} showsVerticalScrollIndicator={false} scrollEnabled={!scrubbing}>
            {controls}
          </ScrollView>
        </View>
      ) : (
        // Phone (stacked) and wide (tablets, unfolded foldables) are one tree with the layout switched by styles, so a
        // fold or unfold (the iPhone Duo is stacked outside, wide inside) keeps Up Next and the lyrics mounted and the
        // listener's place in them.
        // Stacked: artwork, controls, then the panel, in one scroll. The artwork is sized from the measured space
        // (phoneArtSize) so the transport stays visible on small screens.
        // Wide: artwork and controls in a column on the left, the artwork sized from the measured column (wideArtSize)
        // and the column scrolling if even the controls alone are taller than the screen; the panel on the right.
        <View
          key="main"
          style={wideMode ? { flex: 1, flexDirection: 'row', paddingVertical: t.space.gutter, paddingLeft: padL + t.space.gutter, paddingRight: padR + t.space.gutter, gap: t.space.xxl } : { flex: 1, paddingTop: t.space.lg }}
          onLayout={(e) => setAreaH(Math.round(e.nativeEvent.layout.height))}
        >
          {wideMode ? (
            <ScrollView
              style={{ width: wideColW, flexGrow: 0 }}
              contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: t.space.xl }}
              onLayout={(e) => setWideH(Math.round(e.nativeEvent.layout.height))}
              bounces={false}
              scrollEnabled={!scrubbing}
            >
              {artwork}
              {controlsBox}
            </ScrollView>
          ) : null}
          <ScrollView
            ref={setMainScroll}
            style={{ flex: 1 }}
            contentContainerStyle={wideMode ? { flexGrow: 1, paddingBottom: sidePanel ? 0 : insets.bottom + t.space.lg } : { paddingLeft: padL + 32, paddingRight: padR + 32, gap: t.space.xl, paddingBottom: insets.bottom + t.space.lg }}
            showsVerticalScrollIndicator={wideMode}
            // Wide: only Up Next scrolls here; the other panels fill the column and scroll themselves.
            scrollEnabled={wideMode ? !sidePanel : !scrubbing}
            scrollEventThrottle={100}
            onScroll={(e) => {
              const p = place.current;
              p.y = e.nativeEvent.contentOffset.y;
              p.into = p.y - p.top;
            }}
            onScrollBeginDrag={() => (place.current.want = null)}
            onLayout={(e) => {
              place.current.viewH = e.nativeEvent.layout.height;
              settleMain();
            }}
            onContentSizeChange={(_, h) => {
              place.current.contentH = h;
              settleMain();
            }}
          >
            {wideMode ? null : artwork}
            {wideMode ? null : controlsBox}
            <View
              // Wide: at least the column's height (lyrics, chapters… fill it), taller with a long Up Next.
              style={wideMode ? { flexGrow: 1 } : undefined}
              onLayout={(e) => {
                // Where the panel starts in the scroll. After a switch of layout with the listener scrolled into the
                // panel, back to the same place in it (the artwork and controls above it came or went).
                const p = place.current;
                const switched = p.mode != null && p.mode !== mode;
                p.top = e.nativeEvent.layout.y;
                p.mode = mode;
                if (switched && p.into > 0) p.want = { y: p.top + p.into, tries: 2 };
                settleMain();
              }}
            >
              {sidePanel ?? queueRows}
            </View>
          </ScrollView>
        </View>
      )}
      <OptionSheet
        visible={speedSheet}
        title={tr('player.speedLabel')}
        options={SPEEDS.map((r) => ({ key: String(r), label: r === 1 ? tr('app.music.1xNormal') : speedLabel(r), selected: r === m.rate }))}
        onSelect={(k) => {
          m.setRate(Number(k));
          setSpeedSheet(false);
        }}
        onClose={() => setSpeedSheet(false)}
      />
      <OptionSheet
        visible={sleepSheet}
        title={m.sleep && m.sleepRemainingMs != null ? tr('app.music.sleepTimerLeft', { value: formatClock(m.sleepRemainingMs) }) : tr('web.marathon.sleepTimer')}
        options={[
          { key: 'off', label: tr('player.off'), icon: 'close-circle-outline', selected: sleepKey === 'off' },
          ...SLEEP_MINUTES.map((n) => ({ key: `m${n}`, label: tr('web.playRules.minutes', { count: n }), icon: 'time-outline' as const, selected: sleepKey === `m${n}` })),
          {
            key: 'chapter',
            label: m.chapters.length ? tr('web.miniPlayer.endOfChapter') : m.spoken ? tr('app.music.endOfThisPart') : tr('app.music.endOfThisTrack'),
            description: m.chapters.length ? tr('app.music.fallsBackToThe') : undefined,
            icon: 'bookmark-outline',
            selected: sleepKey === 'chapter',
          },
        ]}
        onSelect={(k) => {
          const opt: SleepOption | null = k === 'off' ? null : k === 'chapter' ? 'chapter' : { minutes: Number(k.slice(1)) };
          m.setSleep(opt);
          setSleepSheet(false);
        }}
        onClose={() => setSleepSheet(false)}
      />
      <SongMenu song={songMenu} playing={songMenu?.id === cur?.id} onClose={() => setSongMenu(null)} />
      {canPlayOn ? (
        <PlayOnSheet visible={playOn} what={{ itemId: cur.id, positionMs: m.spoken ? m.positionMs : undefined, title: cur.title }} onClose={() => setPlayOn(false)} onSent={() => m.pause()} />
      ) : null}
    </View>
    </FocusRingColor.Provider>
  );
}

/**
 * The panel chips. Phones: one row that scrolls sideways (centred when it fits), so up to a dozen chips never push the
 * controls taller on short screens (iPhone Duo outer display, Flip cover, landscape). TV: wrapped rows, which the
 * remote's focus moves through.
 */
function ChipRow({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  if (t.isTV) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm, justifyContent: 'center' }}>{children}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: t.space.sm, paddingHorizontal: 2 }}>
      {children}
    </ScrollView>
  );
}

function PanelChip({ icon, label, active, onPress }: { icon: React.ComponentProps<typeof Icon>['name']; label: string; active: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Focusable onPress={onPress} ringRadius={999} accessibilityLabel={label} accessibilityRole="button" accessibilityState={{ selected: active }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: t.isTV ? t.s(14) : 12, paddingVertical: t.isTV ? t.s(8) : 6, borderRadius: 999, backgroundColor: active ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.08)' }}>
      <Icon name={icon} size={t.isTV ? t.s(18) : 16} color={active ? t.colors.primary : '#fff'} />
      <T variant="small" weight="700" color="#fff">
        {label}
      </T>
    </Focusable>
  );
}

/**
 * One Up Next row. Memoised: Now Playing re-renders with every position report (4×/s), a row only when its song, or
 * whether it is the one playing, changes (up to 150 rows were rebuilt on each report).
 */
const QueueRow = React.memo(function QueueRow({ item, index, current, onJump }: { item: Item; index: number; current: boolean; onJump: (index: number) => void }) {
  const t = useTheme();
  const artist = item.grandparentTitle ?? item.parentTitle ?? '';
  const duration = item.durationMs ? formatClock(item.durationMs) : '';
  const lead = current ? <Icon name="volume-high" size={16} color={t.colors.primary} /> : <T variant="small" color="rgba(255,255,255,0.6)" style={{ width: 16 }}>{index + 1}</T>;
  const titles = (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <T weight={current ? '800' : '600'} color="#fff" numberOfLines={1} style={{ flexShrink: 1 }}>{item.title}</T>
        <ExplicitBadge item={item} color="#ffffff" />
      </View>
      <T variant="caption" color="rgba(255,255,255,0.6)" numberOfLines={1}>{artist}</T>
    </View>
  );
  const like = item.type === 'track' ? <LikeButton item={item} size={t.isTV ? t.s(22) : 20} mutedColor="rgba(255,255,255,0.6)" /> : null;
  const time = <T variant="small" color="rgba(255,255,255,0.6)">{duration}</T>;
  const background = current ? 'rgba(255,255,255,0.12)' : 'transparent';
  if (t.isTV) {
    return (
      <Focusable onPress={() => onJump(index)} focusScale={1.02} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingHorizontal: t.space.sm, borderRadius: t.radius, backgroundColor: background }}>
        {lead}
        {titles}
        {like}
        {time}
      </Focusable>
    );
  }
  // The heart sits beside the row's button, not inside it: VoiceOver reads a button as one element, so a heart inside
  // could not be reached and songs could not be liked from Up Next.
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.xs, paddingRight: t.space.xs, borderRadius: t.radius, backgroundColor: background }}>
      <Focusable
        onPress={() => onJump(index)}
        focusScale={1}
        containerStyle={{ flex: 1 }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, paddingVertical: t.space.sm, paddingLeft: t.space.sm, borderRadius: t.radius }}
        accessibilityLabel={[item.title, artist, duration].filter(Boolean).join(', ')}
        accessibilityState={{ selected: current }}
      >
        {lead}
        {titles}
        {time}
      </Focusable>
      {like}
    </View>
  );
});
