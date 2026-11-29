/** A stream from a source plugin, played through the server's proxy (/api/v1/sources/play/<token>). */
import { useLocalSearchParams, router } from 'expo-router';
import { StatusBar, StyleSheet, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Button } from '@/components/Button';
import { T } from '@/components/Text';
import { useApi } from '@/state/session';
import { t as tr } from '@/i18n';

export default function SourcePlayer() {
  const api = useApi();
  const { u, t } = useLocalSearchParams<{ u?: string; t?: string }>();
  const ok = typeof u === 'string' && /^\/api\/v1\/sources\/play\/[\w-]+$/.test(u);
  const player = useVideoPlayer(ok ? { uri: api.withAuthQuery(u!), metadata: { title: t ?? '' } } : null, (p) => {
    p.play();
  });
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
