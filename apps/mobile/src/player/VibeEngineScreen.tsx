/**
 * Playback through Vibe's own player view (modules/mediamax-player, Android): ExoPlayer, or mpv for what ExoPlayer
 * can't play. The server is asked for direct play with everything mpv handles (MKV, HEVC / AV1, DTS / TrueHD, ASS and
 * PGS subtitles drawn on the device), so it neither transcodes nor burns subtitles in. Progress is reported like the
 * standard player; at the end the next episode follows when autoplay is on.
 *
 * Deliberately small for now: play / pause, ±10 s, a progress bar, subtitles on / off. The standard player keeps the
 * full feature set (Settings → Playback → Player engine switches back).
 */
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Platform, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DeviceProfile, PlaybackInfo } from '@/api/types';
import { Button } from '@/components/Button';
import { Focusable } from '@/components/Focusable';
import { OptionSheet, type SheetOption } from '@/components/OptionSheet';
import { Icon } from '@/components/Icon';
import { Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { DARK_BACKDROP } from '@/theme';
import { useBackHandler, useTVRemote } from '@/tv';
import { formatClock, languageName } from '@/utils/format';
import { leave } from '@/utils/leave';
import { NativePlayerView, mpvAvailable, type NativePlayerHandle } from '../../modules/mediamax-player';
import { usePlayerEngine } from './deviceSettings';
import { fileFields, newFollow } from './fileFollow';
import { sidePadding } from './playerLayout';
import { pickAudio, pickSubtitle } from './playerPrefs';
import { textFilterKey, withTextFilter } from './profanity';
import { TakeOverAudio } from './TakeOverAudio';
import { matchDisplayFor } from './remoteKeys';
import { t as tr } from '@/i18n';

const REPORT_MS = 10_000;

/** What the device plays itself: broad with mpv (FFmpeg decodes almost anything); Media3's usual set without it. */
export function vibeEngineProfile(mpv: boolean, maxBitrate: number | null): DeviceProfile {
  return {
    maxBitrate,
    maxWidth: null,
    videoCodecs: mpv ? ['h264', 'hevc', 'av1', 'vp9', 'vp8', 'mpeg2video', 'mpeg4', 'vc1', 'msmpeg4v3', 'wmv3', 'theora'] : ['h264', 'hevc', 'av1', 'vp9'],
    audioCodecs: mpv
      ? ['aac', 'mp3', 'mp2', 'ac3', 'eac3', 'eac3-joc', 'dts', 'dts-hd', 'truehd', 'flac', 'alac', 'opus', 'vorbis', 'pcm', 'wmav2', 'wmapro']
      : ['aac', 'mp3', 'ac3', 'eac3', 'flac', 'opus', 'vorbis'],
    containers: mpv ? ['mkv', 'mp4', 'm4v', 'mov', 'webm', 'ts', 'm2ts', 'avi', 'wmv', 'asf', 'flv', 'ogv', 'mpg', 'mpeg', 'vob'] : ['mp4', 'm4v', 'mkv', 'webm', 'ts'],
    supportsHls: true,
    player: mpv ? 'mpv' : 'exoplayer',
  };
}

type VibeEngineProps = { itemId: string; startMs?: number; mediaId?: string; /** Chosen on the title screen, with the file that listed them. */ audio?: number; sub?: number | 'off'; from?: string };

export function VibeEngineScreen(props: VibeEngineProps) {
  return (
    <>
      {/* The film takes over from the music (the standard player does the same): no two soundtracks at once. */}
      <TakeOverAudio source={props.itemId} />
      <VibeEngine {...props} />
    </>
  );
}

function VibeEngine({ itemId, startMs, mediaId, audio, sub, from }: VibeEngineProps) {
  const api = useApi();
  const { user } = useSession();
  const setting = usePlayerEngine();
  const ref = useRef<NativePlayerHandle>(null);
  const [info, setInfo] = useState<PlaybackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [engine, setEngine] = useState<string | null>(null);
  /** The viewer's subtitle: null = the default choice (preferences), 'off', or a track index. */
  const [subChoice, setSubChoice] = useState<number | 'off' | null>(sub ?? null);
  const [subSheet, setSubSheet] = useState(false);
  const [controls, setControls] = useState(true);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  /** Bumped by remote keys so the controls stay up while you use them. */
  const [poked, setPoked] = useState(0);
  const posRef = useRef(0);
  const durRef = useRef(0);
  const infoRef = useRef<PlaybackInfo | null>(null);
  const mpv = mpvAvailable() && setting.engine !== 'exo';
  const insets = useSafeAreaInsets();
  // With a screen reader on, the controls stay up: they'd otherwise vanish while being read (as in the standard player).
  const [screenReader, setScreenReader] = useState(false);
  useEffect(() => {
    if (Platform.isTV) return;
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => sub.remove();
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const pi = await api.playback(itemId, {
          ...fileFields(newFollow({ picked: mediaId, from, audio, subtitle: sub === 'off' ? null : sub }), 'start'),
          startMs: startMs != null ? Math.round(startMs) : undefined,
          subtitleStreamIndex: null,
          deviceProfile: vibeEngineProfile(mpv, user?.preferences.maxBitrate ?? null),
          // mpv draws text and bitmap subtitles itself; ExoPlayer side-loads text ones.
          subtitleFormats: mpv ? ['srt', 'vtt', 'ass', 'pgs', 'vobsub', 'dvb'] : ['srt', 'vtt'],
        });
        if (!alive) {
          api.stopSession(pi.sessionId).catch(() => undefined);
          return;
        }
        infoRef.current = pi;
        const initPos = pi.startMs ?? startMs ?? 0;
        if (initPos > 0) {
          posRef.current = initPos;
          setPos(initPos);
        }
        // The number that the picked subtitle has in the file that plays (an older server doesn't say: it is the file asked for).
        if (typeof sub === 'number' && pi.subtitleIndex !== undefined) setSubChoice(pi.subtitleIndex ?? 'off');
        setInfo(pi);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : tr('app.externalPlayerScreen.playbackFailed'));
      }
    })();
    return () => {
      alive = false;
      const pi = infoRef.current;
      infoRef.current = null;
      if (pi) {
        const sid = pi.sessionId;
        const flush = posRef.current > 0
          ? api.sessionProgress(sid, { positionMs: Math.round(posRef.current), durationMs: pi.durationMs ?? undefined, state: 'stopped', sessionId: sid, itemId }).catch(() => undefined)
          : Promise.resolve();
        void flush.finally(() => api.stopSession(sid).catch(() => undefined));
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Home / another app: pause, flush resume position right away, and stop periodic reporting until we're back.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' || s === 'inactive') {
        const pi = infoRef.current;
        if (pi && posRef.current > 0) {
          api.sessionProgress(pi.sessionId, { positionMs: Math.round(posRef.current), durationMs: pi.durationMs ?? undefined, state: 'paused', sessionId: pi.sessionId, itemId }).catch(() => undefined);
        }
        if (s === 'background') {
          setPaused(true);
          setActive(false);
        }
      } else if (s === 'active') setActive(true);
    });
    return () => sub.remove();
  }, [api, itemId]);

  // Frame-rate / resolution matching (Settings › Playback), as the standard player does.
  useEffect(() => (Platform.isTV ? matchDisplayFor(info) : undefined), [info?.sessionId]);

  // Progress reports (resume point, watched state, the server's session list) — flush immediately on pause too.
  useEffect(() => {
    if (!info || !active) return;
    const send = () => {
      if (posRef.current <= 0 && !durRef.current) return;
      api.sessionProgress(info.sessionId, { positionMs: Math.round(posRef.current), durationMs: info.durationMs ?? undefined, state: paused ? 'paused' : 'playing', sessionId: info.sessionId, itemId }).catch(() => undefined);
    };
    if (paused) send();
    const t = setInterval(send, REPORT_MS);
    return () => clearInterval(t);
  }, [info, paused, api, active, itemId]);

  // Controls fade after a few seconds.
  useEffect(() => {
    if (!controls || paused || subSheet || screenReader) return;
    const t = setTimeout(() => setControls(false), 4000);
    return () => clearTimeout(t);
  }, [controls, paused, poked, subSheet, screenReader]);

  const onEnd = useCallback(() => {
    // Only a stream that actually played can have ended (the standard player saw an empty player report "ended").
    if (!(durRef.current > 0 || posRef.current > 0)) return;
    const next = infoRef.current?.nextItemId;
    if (next && user?.preferences.autoplayNext !== false) router.replace(`/player/${next}?start=0` as never);
    else leave();
  }, [user?.preferences.autoplayNext]);

  // Back, else Home: opened from a Play Next tile (a cold-start deep link) there is nothing behind the player.
  useBackHandler(() => {
    leave();
    return true;
  });

  // TV remote, as in the standard player: play/pause key; with the controls hidden OK plays / pauses and
  // left / right seek 10 s (long press / rewind / fast-forward 30 s). With them up the focused button handles OK.
  const seekBy = (delta: number) => {
    const offset = infoRef.current?.streamStartMs ?? 0;
    void ref.current?.seekTo(Math.max(0, posRef.current - offset + delta));
  };
  const showControls = () => {
    setControls(true);
    setPoked((n) => n + 1);
  };
  useTVRemote((evt) => {
    const type = evt.eventType;
    if (subSheet) return; // the subtitle list has the keys
    if (type === 'playPause') {
      setPaused((p) => !p);
      return showControls();
    }
    if (controls) {
      if (['up', 'down', 'left', 'right', 'select'].includes(type)) showControls();
      return;
    }
    if (type === 'select') setPaused((p) => !p);
    else if (type === 'left' || type === 'right') seekBy(type === 'right' ? 10000 : -10000);
    else if (type === 'longLeft' || type === 'longRight' || type === 'rewind' || type === 'fastForward') seekBy(type === 'longRight' || type === 'fastForward' ? 30000 : -30000);
    else if (type !== 'up' && type !== 'down') return;
    showControls();
  }, !error);

  // The viewer's subtitle choice. ExoPlayer gets the server's WebVTT (`url`), mpv the original format (`rawUrl`).
  // Stable per session: the on / off button only flips `subtitlesVisible`, so it never reloads the stream.
  // With the audio's language, like the standard player: a file's forced track for another dub (Spanish forced on an
  // English soundtrack) is not switched on.
  const audioLang = info ? (info.audioStreams.find((a) => a.index === (info.audioIndex ?? audio)) ?? pickAudio(info.audioStreams, user?.preferences ?? {}, info.originalLanguage ?? null) ?? info.audioStreams.find((a) => a.default) ?? info.audioStreams[0])?.language ?? null : null;
  const pick = info ? pickSubtitle(info.subtitles, user?.preferences ?? {}, audioLang) : null;
  // ExoPlayer only shows text subtitles; mpv also draws image ones (PGS, VobSub, DVB).
  const onMpv = engine === 'mpv' || (engine == null && setting.engine === 'mpv' && mpv);
  const choosable = (info?.subtitles ?? []).filter((s) => onMpv || !s.isImage);
  const shown = subChoice === 'off' ? null : subChoice != null ? choosable.find((s) => s.index === subChoice) ?? null : pick;
  // Turning subtitles off keeps the last track loaded and only hides it (no reload); picking another one reloads the
  // subtitle on the engine that is playing, at the current position (MediaMaxPlayerView.setSource).
  const loadedRef = useRef<typeof shown>(null);
  if (shown) loadedRef.current = shown;
  const track = shown ?? loadedRef.current;
  // A new subtitle starts from where we are (the native view keeps the position too; this covers a full reload).
  const startRef = useRef<number | null>(null);
  const seekSettledRef = useRef(false);
  useEffect(() => {
    seekSettledRef.current = false;
  }, [info?.sessionId]);
  const source = useMemo(() => {
    if (!info) return null;
    const offset = info.streamStartMs ?? 0;
    const from = startRef.current == null ? Math.max(0, (info.startMs ?? 0) - offset) : Math.max(0, posRef.current - offset);
    startRef.current = from;
    // ExoPlayer / mpv load the subtitle file themselves: ask the server for it with the viewer's word filter applied.
    const filtered = (u: string) => (track?.isImage ? u : withTextFilter(u, user?.preferences.subtitleFilter));
    const subs = track
      ? [{ uri: api.withAuthQuery(filtered(track.url)), rawUri: track.rawUrl ? api.withAuthQuery(filtered(track.rawUrl)) : null, image: !!track.isImage, language: track.language, title: track.title }]
      : [];
    return { uri: api.withAuthQuery(info.url), startMs: from, title: info.title, subtitles: subs };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, track?.url, track?.rawUrl, api, textFilterKey(user?.preferences.subtitleFilter)]);
  const subOptions: SheetOption<string>[] = [
    { key: 'off', label: tr('player.off'), selected: !shown, icon: 'close-circle-outline' },
    ...choosable.map((s) => ({
      key: String(s.index),
      label: s.title ?? languageName(s.language),
      description: [s.language ? languageName(s.language) : null, s.forced ? tr('item.forced') : null, s.isImage ? tr('app.vibeEngineScreen.imageSubtitle') : null].filter(Boolean).join(' · ') || undefined,
      selected: shown?.index === s.index,
    })),
  ];

  if (error) {
    // Hand the same title to the standard player (server transcoding, full feature set) from where we were.
    const standard = () => {
      const at = posRef.current || startMs || info?.startMs;
      const from = at != null ? { start: String(Math.round(at)) } : { nointro: '1' }; // no start: the server's resume point
      router.replace({ pathname: '/player/[id]', params: { id: itemId, engine: 'standard', ...from, ...(mediaId ? { media: mediaId } : {}) } } as never);
    };
    return (
      <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 }}>
        <T color="#fff" center>{error}</T>
        <Button label={tr('app.vibeEngineScreen.playWithTheStandard')} onPress={standard} hasTVPreferredFocus />
        <Button label={tr('player.back')} onPress={() => leave()} />
      </View>
    );
  }
  if (!info || !source || !NativePlayerView) return <Loading style={{ flex: 1, backgroundColor: '#000' }} on={DARK_BACKDROP} label={tr('app.vibeEngineScreen.startingThePlayer')} />;

  const offset = info.streamStartMs ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar hidden />
      <NativePlayerView
        ref={ref}
        style={StyleSheet.absoluteFill}
        source={source}
        subtitlesVisible={!!shown}
        engine={setting.engine}
        hwdec={setting.hwdec}
        autoSwitch
        paused={paused}
        onStatus={(e) => {
          const rawMs = e.nativeEvent.positionMs;
          const expectedLocal = startRef.current ?? 0;
          // Ignore early 0ms status events emitted by mpv/ExoPlayer before the initial startMs seek settles.
          if (!seekSettledRef.current && expectedLocal > 1000) {
            if (rawMs < 500) return;
            if (Math.abs(rawMs - expectedLocal) <= 5000) seekSettledRef.current = true;
          }
          posRef.current = rawMs + offset;
          setPos(rawMs + offset);
          if (e.nativeEvent.durationMs) {
            durRef.current = info.durationMs || e.nativeEvent.durationMs + offset;
            setDur(durRef.current);
          }
        }}
        onEngine={(e) => setEngine(e.nativeEvent.engine)}
        onError={(e) => setError(e.nativeEvent.message)}
        onEnd={onEnd}
      />
      {/* On TV this layer only holds focus: OK is handled by the remote handler above (play / pause). */}
      {/* TV: only while the controls are hidden, so it holds focus for the remote keys; once they show, focus goes to
          Pause (it kept focus before, and the buttons could not be reached). Phones: tap to show / hide. */}
      {!Platform.isTV || !controls ? (
        <Pressable style={StyleSheet.absoluteFill} onPress={() => (Platform.isTV ? undefined : setControls((c) => !c))} accessibilityRole="button" accessibilityLabel={tr('app.vibeEngineScreen.showControls')} {...(Platform.isTV ? { hasTVPreferredFocus: true } : null)} />
      ) : null}
      {controls ? (
        // Clear of the Android navigation bar, the home indicator and landscape cutouts (the route is full-bleed).
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 20, ...(Platform.isTV ? null : sidePadding(insets, 20)), paddingBottom: Platform.isTV ? 20 : Math.max(insets.bottom, 20), gap: 12, backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' }}>
            <View style={{ width: `${dur ? Math.min(100, (pos / dur) * 100) : 0}%`, height: 4, borderRadius: 2, backgroundColor: '#fff' }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
            {/* Focusable: the TV focus ring shows which control OK will press. */}
            <Focusable onPress={() => void ref.current?.seekTo(Math.max(0, pos - offset - 10000))} accessibilityLabel={tr('player.back10')} ringRadius={999} style={{ padding: 6, borderRadius: 999 }}><Icon name="play-back" size={28} color="#fff" /></Focusable>
            <Focusable onPress={() => setPaused((p) => !p)} accessibilityLabel={paused ? tr('common.play') : tr('player.pause')} hasTVPreferredFocus ringRadius={999} style={{ padding: 6, borderRadius: 999 }}><Icon name={paused ? 'play' : 'pause'} size={34} color="#fff" /></Focusable>
            <Focusable onPress={() => void ref.current?.seekTo(pos - offset + 10000)} accessibilityLabel={tr('player.forward10')} ringRadius={999} style={{ padding: 6, borderRadius: 999 }}><Icon name="play-forward" size={28} color="#fff" /></Focusable>
            <T color="#fff" variant="small">{formatClock(pos)} / {formatClock(dur)}</T>
            <View style={{ flex: 1 }} />
            {choosable.length ? (
              <Focusable onPress={() => setSubSheet(true)} accessibilityLabel={tr('settings.subtitles')} ringRadius={999} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' }}>
                <Icon name={shown ? 'chatbox' : 'chatbox-outline'} size={22} color="#fff" />
                <T variant="small" color="#fff">{shown ? (shown.title ?? languageName(shown.language)) : tr('settings.subtitles')}</T>
              </Focusable>
            ) : null}
            {engine ? <T variant="caption" color="rgba(255,255,255,0.7)">{engine === 'mpv' ? 'mpv' : 'ExoPlayer'}</T> : null}
          </View>
        </View>
      ) : null}
      <OptionSheet
        visible={subSheet}
        title={tr('settings.subtitles')}
        options={subOptions}
        onSelect={(k) => {
          setSubSheet(false);
          setSubChoice(k === 'off' ? 'off' : Number(k));
          showControls();
        }}
        onClose={() => setSubSheet(false)}
      />
    </View>
  );
}
