/** A stream from a source plugin, played through the server's proxy (/api/v1/sources/play/<token>). */
import { useEffect, useRef } from 'react';
import { useLocalSearchParams, router } from 'expo-router';
import { StatusBar, StyleSheet, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { t as tr } from '@/i18n';

export default function SourcePlayer() {
  const api = useApi();
  const { u, t, sid } = useLocalSearchParams<{ u?: string; t?: string; sid?: string }>();
  const ok = typeof u === 'string' && /^\/api\/v1\/sources\/play\/[\w-]+$/.test(u);
  const player = useVideoPlayer(ok ? { uri: api.withAuthQuery(u!), metadata: { title: t ?? '' } } : null, (p) => {
    p.play();
  });
  // Refs: the effect below must only end the session when the screen closes, not when these change identity.
  const live = useRef({ api, player });
  live.current = { api, player };
  // The stream's play session (stream limit, now playing): kept alive while this screen is open, ended when it closes.
  useEffect(() => {
    if (!ok || typeof sid !== 'string' || !sid) return;
    const report = () => {
      const { api, player } = live.current;
      let positionMs = 0;
      let durationMs: number | undefined;
      let playing = true;
      try {
        positionMs = Math.round((player?.currentTime ?? 0) * 1000);
        durationMs = player?.duration ? Math.round(player.duration * 1000) : undefined;
        playing = !!player?.playing;
      } catch {
        /* player released */
      }
      api.sessionProgress(sid, { positionMs, durationMs, state: playing ? 'playing' : 'paused' }).catch(() => undefined);
    };
    const timer = setInterval(report, 15000);
    return () => {
      clearInterval(timer);
      live.current.api.stopSession(sid).catch(() => undefined);
    };
  }, [ok, sid]);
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
