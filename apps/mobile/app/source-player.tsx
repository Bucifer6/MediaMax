/** A stream from a source plugin, played through the server's proxy (/api/v1/sources/play/<token>). */
import { useEffect, useRef } from 'react';
import { Redirect, useLocalSearchParams, router } from 'expo-router';
import { StatusBar, StyleSheet, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { t as tr } from '@/i18n';
import { keepSourceSession } from '@/utils/sourceSession';
import { STORE_BUILD } from '@/storeBuild';

/** Store builds leave source plugins out (see src/storeBuild.ts): a link to this screen goes home without playing. */
export default function SourcePlayer() {
  if (STORE_BUILD) return <Redirect href="/" />;
  return <SourcePlayerScreen />;
}

function SourcePlayerScreen() {
  const api = useApi();
  const { u, t, sid } = useLocalSearchParams<{ u?: string; t?: string; sid?: string }>();
  const ok = typeof u === 'string' && /^\/api\/v1\/sources\/play\/[\w-]+$/.test(u);
  // The sign-in header too: the address's media token can be one the server stopped accepting (a restart).
  const player = useVideoPlayer(ok ? { uri: api.withAuthQuery(u!), headers: api.headersFor(u!), metadata: { title: t ?? '' } } : null, (p) => {
    p.play();
  });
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
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar hidden />
      {ok ? <VideoView player={player} style={StyleSheet.absoluteFill} nativeControls contentFit="contain" /> : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
          <T color="#fff">{tr('web.sources.thatStreamLinkIs')}</T>
          <Button label={tr('player.back')} onPress={() => router.back()} />
        </View>
      )}
    </View>
  );
}
