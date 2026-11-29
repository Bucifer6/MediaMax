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
import { AppState, Platform, Pressable, StatusBar, StyleSheet, View } from 'react-native';
import type { DeviceProfile, PlaybackInfo } from '@/api/types';
import { Button } from '@/components/Button';
import { Icon } from '@/components/Icon';
import { Loading } from '@/components/States';
import { T } from '@/components/Text';
import { useApi, useSession } from '@/state/session';
import { useBackHandler, useTVRemote } from '@/tv';
import { formatClock } from '@/utils/format';
import { NativePlayerView, mpvAvailable, type NativePlayerHandle } from '../../modules/mediamax-player';
import { usePlayerEngine } from './deviceSettings';
import { pickAudio, pickSubtitle } from './playerPrefs';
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

export function VibeEngineScreen({ itemId, startMs, mediaId }: { itemId: string; startMs?: number; mediaId?: string }) {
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
  const [subsOn, setSubsOn] = useState(true);
  const [controls, setControls] = useState(true);
  const [active, setActive] = useState(AppState.currentState !== 'background');
  /** Bumped by remote keys so the controls stay up while you use them. */
  const [poked, setPoked] = useState(0);
  const posRef = useRef(0);
  const durRef = useRef(0);
  const infoRef = useRef<PlaybackInfo | null>(null);
  const mpv = mpvAvailable() && setting.engine !== 'exo';

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const pi = await api.playback(itemId, {
          mediaId,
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
        api.sessionProgress(pi.sessionId, { positionMs: Math.round(posRef.current), durationMs: pi.durationMs ?? undefined, state: 'stopped', sessionId: pi.sessionId }).catch(() => undefined);
        api.stopSession(pi.sessionId).catch(() => undefined);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Home / another app: pause (the native view keeps playing otherwise) and stop reporting until we're back.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') {
        setPaused(true);
        setActive(false);
      } else if (s === 'active') setActive(true);
    });
    return () => sub.remove();
  }, []);

  // Frame-rate / resolution matching (Settings › Playback), as the standard player does.
  useEffect(() => (Platform.isTV ? matchDisplayFor(info) : undefined), [info?.sessionId]);

  // Progress reports (resume point, watched state, the server's session list).
  useEffect(() => {
    if (!info || !active) return;
    const t = setInterval(() => {
      api.sessionProgress(info.sessionId, { positionMs: Math.round(posRef.current), durationMs: info.durationMs ?? undefined, state: paused ? 'paused' : 'playing', sessionId: info.sessionId }).catch(() => undefined);
    }, REPORT_MS);
    return () => clearInterval(t);
  }, [info, paused, api, active]);

  // Controls fade after a few seconds.
  useEffect(() => {
    if (!controls || paused) return;
    const t = setTimeout(() => setControls(false), 4000);
    return () => clearTimeout(t);
  }, [controls, paused, poked]);

  const onEnd = useCallback(() => {
    // Only a stream that actually played can have ended (the standard player saw an empty player report "ended").
    if (!(durRef.current > 0 || posRef.current > 0)) return;
    const next = infoRef.current?.nextItemId;
    if (next && user?.preferences.autoplayNext !== false) router.replace(`/player/${next}?start=0` as never);
    else router.back();
  }, [user?.preferences.autoplayNext]);

  useBackHandler(() => {
    router.back();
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
  const audioLang = info ? (pickAudio(info.audioStreams, user?.preferences ?? {}, info.originalLanguage ?? null) ?? info.audioStreams.find((a) => a.default) ?? info.audioStreams[0])?.language ?? null : null;
  const pick = info ? pickSubtitle(info.subtitles, user?.preferences ?? {}, audioLang) : null;
  const source = useMemo(() => {
    if (!info) return null;
    const subs = pick
      ? [{ uri: api.withAuthQuery(pick.url), rawUri: pick.rawUrl ? api.withAuthQuery(pick.rawUrl) : null, image: !!pick.isImage, language: pick.language, title: pick.title }]
      : [];
    return { uri: api.withAuthQuery(info.url), startMs: Math.max(0, (info.startMs ?? 0) - (info.streamStartMs ?? 0)), title: info.title, subtitles: subs };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, pick?.url, pick?.rawUrl, api]);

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
        <Button label={tr('player.back')} onPress={() => router.back()} />
      </View>
    );
  }
  if (!info || !source || !NativePlayerView) return <Loading style={{ flex: 1, backgroundColor: '#000' }} label={tr('app.vibeEngineScreen.startingThePlayer')} />;

  const offset = info.streamStartMs ?? 0;

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar hidden />
      <NativePlayerView
        ref={ref}
        style={StyleSheet.absoluteFill}
        source={source}
        subtitlesVisible={subsOn}
        engine={setting.engine}
        hwdec={setting.hwdec}
        autoSwitch
        paused={paused}
        onStatus={(e) => {
          posRef.current = e.nativeEvent.positionMs + offset;
          setPos(e.nativeEvent.positionMs + offset);
          if (e.nativeEvent.durationMs) {
            durRef.current = e.nativeEvent.durationMs + offset;
            setDur(durRef.current);
          }
        }}
        onEngine={(e) => setEngine(e.nativeEvent.engine)}
        onError={(e) => setError(e.nativeEvent.message)}
        onEnd={onEnd}
      />
      {/* On TV this layer only holds focus: OK is handled by the remote handler above (play / pause). */}
      <Pressable style={StyleSheet.absoluteFill} onPress={() => (Platform.isTV ? undefined : setControls((c) => !c))} accessibilityLabel={tr('app.vibeEngineScreen.showControls')} />
      {controls ? (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 20, gap: 12, backgroundColor: 'rgba(0,0,0,0.55)' }}>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)' }}>
            <View style={{ width: `${dur ? Math.min(100, (pos / dur) * 100) : 0}%`, height: 4, borderRadius: 2, backgroundColor: '#fff' }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }}>
            <Pressable onPress={() => void ref.current?.seekTo(Math.max(0, pos - offset - 10000))} accessibilityLabel={tr('player.back10')}><Icon name="play-back" size={28} color="#fff" /></Pressable>
            <Pressable onPress={() => setPaused((p) => !p)} accessibilityLabel={paused ? tr('common.play') : tr('player.pause')} hasTVPreferredFocus><Icon name={paused ? 'play' : 'pause'} size={34} color="#fff" /></Pressable>
            <Pressable onPress={() => void ref.current?.seekTo(pos - offset + 10000)} accessibilityLabel={tr('player.forward10')}><Icon name="play-forward" size={28} color="#fff" /></Pressable>
            <T color="#fff" variant="small">{formatClock(pos)} / {formatClock(dur)}</T>
            <View style={{ flex: 1 }} />
            {pick ? <Pressable onPress={() => setSubsOn((s) => !s)} accessibilityLabel={subsOn ? tr('web.videoPlayer.subtitlesOff') : tr('app.vibeEngineScreen.subtitlesOn')}><Icon name={subsOn ? 'chatbox' : 'chatbox-outline'} size={24} color="#fff" /></Pressable> : null}
            {engine ? <T variant="caption" color="rgba(255,255,255,0.7)">{engine === 'mpv' ? 'mpv' : 'ExoPlayer'}</T> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
