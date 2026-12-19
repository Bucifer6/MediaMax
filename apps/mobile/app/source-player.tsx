/**
 * A stream from a source plugin, played through the server's proxy (/api/v1/sources/play/<token>). Opened with `u`
 * (a stream picked in the stream picker) or `ref` + `tk` (a plugin's search result: a film, an episode or a live
 * channel, started with POST /sources/start; HLS plays natively).
 */
import { useEffect, useRef, useState } from 'react';
import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEventListener } from 'expo';
import { Platform, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Button } from '@/components/Button';
import { FocusRingColor, Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { T } from '@/components/Text';
import { TakeOverAudio } from '@/player/TakeOverAudio';
import { useApi } from '@/state/session';
import { t as tr } from '@/i18n';
import { keepSourceSession } from '@/utils/sourceSession';
import { STORE_BUILD } from '@/storeBuild';
import { leave } from '@/utils/leave';

export { ScreenErrorBoundary as ErrorBoundary } from '@/components/ScreenErrorBoundary';

/** Store builds leave source plugins out (see src/storeBuild.ts): a link to this screen goes home without playing. */
export default function SourcePlayer() {
  if (STORE_BUILD) return <Redirect href="/" />;
  return <SourcePlayerScreen />;
}

function SourcePlayerScreen() {
  const api = useApi();
  const params = useLocalSearchParams<{ u?: string; t?: string; sid?: string; ref?: string; tk?: string }>();
  const { t, ref } = params;
  const [started, setStarted] = useState<{ u: string; sid: string } | null>(null);
  const u = typeof ref === 'string' ? started?.u : params.u;
  const sid = typeof ref === 'string' ? started?.sid : params.sid;
  const ok = typeof u === 'string' && /^\/api\/v1\/sources\/play\/[\w-]+$/.test(u);
  // The sign-in header too: the address's media token can be one the server stopped accepting (a restart).
  const player = useVideoPlayer(ok ? { uri: api.withAuthQuery(u!), headers: api.headersFor(u!), metadata: { title: t ?? '' } } : null, (p) => {
    p.play();
  });
  const insets = useSafeAreaInsets();
  // A dead upstream or an expired stream token: say so, with Retry and Back, instead of a black screen.
  const [failed, setFailed] = useState<string | null>(null);
  // A search result: start it (an expired token is found again by its ref), then play what the server answers.
  useEffect(() => {
    if (typeof ref !== 'string') return;
    let alive = true;
    api.sourceStart({ token: typeof params.tk === 'string' ? params.tk : undefined, ref }).then((pi) => {
      if (!alive) {
        api.stopSession(pi.sessionId).catch(() => undefined);
        return;
      }
      const path = pi.url.replace(/\?.*$/, '');
      setStarted({ u: path, sid: pi.sessionId });
      try {
        player.replace({ uri: api.withAuthQuery(path), headers: api.headersFor(path), metadata: { title: t ?? '' } });
        player.play();
      } catch {
        /* player released */
      }
    }).catch((e) => alive && setFailed(e instanceof Error ? e.message : tr('app.externalPlayerScreen.playbackFailed')));
    return () => {
      alive = false;
    };
  }, [ref]); // eslint-disable-line react-hooks/exhaustive-deps
  useEventListener(player, 'statusChange', ({ status, error }) => {
    if (status === 'error') setFailed(error?.message || tr('app.externalPlayerScreen.playbackFailed'));
    else if (status === 'readyToPlay') setFailed(null);
  });
  const retry = () => {
    // A search result that could not start: nothing to retry here (the search finds it again).
    if (!ok) return leave();
    setFailed(null);
    try {
      player.replace({ uri: api.withAuthQuery(u!), headers: api.headersFor(u!), metadata: { title: t ?? '' } });
      player.play();
    } catch {
      /* player released */
    }
  };
  // Refs: the effect below must only end the session when the screen closes, not when these change identity.
  const live = useRef({ api, player });
  live.current = { api, player };
  // The stream's play session (stream limit, now playing): kept by stream token while this screen is open (registered
  // again by the server if it ended while the stream plays on), ended when it closes (utils/sourceSession.ts).
  useEffect(() => {
    if (!ok) return;
    const streamToken = decodeURIComponent(u!.slice(u!.lastIndexOf('/') + 1));
    const keeper = keepSourceSession(streamToken, typeof sid === 'string' ? sid : null, {
      send: (id, report) => live.current.api.sessionProgress(id, report),
      read: () => {
        const { player } = live.current;
        try {
          return {
            positionMs: Math.round((player?.currentTime ?? 0) * 1000),
            durationMs: player?.duration ? Math.round(player.duration * 1000) : undefined,
            playing: !!player?.playing,
          };
        } catch {
          /* player released */
          return { positionMs: 0, playing: false };
        }
      },
    });
    return keeper.release;
    // The session id from the route only seeds it: the server names the live one from then on.
  }, [ok, u]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <FocusRingColor.Provider value="#FFFFFF">
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar hidden />
      {/* The stream takes over from the music (as the other players do): no two soundtracks at once. */}
      <TakeOverAudio />
      {typeof ref === 'string' && !started && !failed ? <View style={{ flex: 1 }} /> : ok || started ? <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls contentFit="contain" /> : failed ? null : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
          <T color="#fff">{tr('web.sources.thatStreamLinkIs')}</T>
          <Button label={tr('player.back')} onPress={() => leave()} />
        </View>
      )}
      {failed ? (
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, backgroundColor: 'rgba(0,0,0,0.85)' }]} accessibilityLiveRegion="polite">
          <T color="#fff" center>{failed}</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
            <Button label={tr('settings.retry')} icon="refresh" onPress={retry} hasTVPreferredFocus />
            <Button label={tr('player.back')} variant="overlay" onPress={() => leave()} />
          </View>
        </View>
      ) : null}
      {/* The native iOS controls have no Done button inline: a visible way out besides the edge swipe. */}
      {ok && !Platform.isTV ? (
        <Focusable onPress={() => leave()} accessibilityRole="button" accessibilityLabel={tr('player.close')} ringRadius={999} containerStyle={{ position: 'absolute', top: Math.max(insets.top, 12), left: Math.max(insets.left, 12) }} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          <Icon name="chevron-down" size={22} color="#fff" />
        </Focusable>
      ) : null}
    </View>
    </FocusRingColor.Provider>
  );
}
