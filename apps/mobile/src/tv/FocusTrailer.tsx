/**
 * TV focus trailer (web: TrailerPreview in a focused PosterCard): when focus rests on a movie or show on the TV home,
 * its trailer plays over the spotlight's backdrop, muted unless Settings › Playback › TV › With sound is on. It uses a
 * `preview` playback session (doesn't replace other playback, isn't recorded in history, isn't scrobbled), stopped
 * when focus moves on, the trailer ends, the home screen is covered or this unmounts. Nothing shows until the trailer
 * actually plays, so a title without one keeps its still backdrop.
 */
import { useEventListener } from 'expo';
import { useIsFocused } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, type StyleProp, type ViewStyle } from 'react-native';
import type { Item } from '@/api/types';
import { videoDeviceProfile } from '@/api/profiles';
import { useSession } from '@/state/session';
import { FOCUS_TRAILER_DELAY_MS, FOCUS_TRAILER_MAX_KBPS, focusTrailerTarget, pickTrailer } from './trailerPlan';

/** Trailer extras per item, looked up once per app run. */
const trailerCache = new Map<string, Promise<Item | null>>();

export function FocusTrailer({ item, sound, style }: { item: Item | null; sound: boolean; style?: StyleProp<ViewStyle> }) {
  const { api } = useSession();
  const screenFocused = useIsFocused();
  const target = screenFocused ? focusTrailerTarget(item) : null;
  const [playing, setPlaying] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;
  const session = useRef<string | null>(null);
  const player = useVideoPlayer(null, (p) => {
    p.loop = false;
    p.muted = true;
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
  });

  useEffect(() => {
    player.muted = !sound;
  }, [player, sound]);

  useEffect(() => {
    setPlaying(false);
    if (!target || !api) return;
    let cancelled = false;
    const stop = () => {
      try {
        player.pause();
        player.replace(null);
      } catch {
        /* released */
      }
      if (session.current) api.stopSession(session.current).catch(() => undefined);
      session.current = null;
    };
    const timer = setTimeout(async () => {
      try {
        let found = trailerCache.get(target);
        if (!found) {
          found = api.extras(target).then(pickTrailer).catch(() => null);
          trailerCache.set(target, found);
        }
        const trailer = await found;
        if (cancelled || !trailer) return;
        const pi = await api.playback(trailer.id, { deviceProfile: videoDeviceProfile(FOCUS_TRAILER_MAX_KBPS), preview: true });
        // Focus moved on while the session started: end just that session (the player may be the next title's).
        if (cancelled) return void api.stopSession(pi.sessionId).catch(() => undefined);
        session.current = pi.sessionId;
        player.replace({ uri: api.absolute(pi.url), contentType: pi.isHls ? 'hls' : 'auto', headers: api.headersFor(pi.url) });
        player.play();
      } catch {
        if (!cancelled) stop();
      }
    }, FOCUS_TRAILER_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      stop();
    };
  }, [target, api, player]);

  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) setPlaying(true);
  });
  // Played to the end: back to the still backdrop, and the preview session ends (web: onEnded).
  useEventListener(player, 'playToEnd', () => {
    setPlaying(false);
    if (session.current) api?.stopSession(session.current).catch(() => undefined);
    session.current = null;
  });
  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') setPlaying(false);
  });

  useEffect(() => {
    Animated.timing(fade, { toValue: playing ? 1 : 0, duration: playing ? 600 : 250, useNativeDriver: true }).start();
  }, [playing, fade]);

  return (
    <Animated.View pointerEvents="none" style={[style, { opacity: fade }]}>
      <VideoView player={player} style={{ flex: 1 }} contentFit="cover" nativeControls={false} focusable={false} />
    </Animated.View>
  );
}
