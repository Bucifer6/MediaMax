/**
 * Start a radio from a song, album or artist (the Radio button on their pages). Radio has no page of its own any more:
 * moods, big genres and their mix live in the music library's Home (src/components/MusicHome.tsx, RadioMixSheet), so
 * without a seed this screen goes straight to the music library. Playback is the normal music player
 * (src/state/music.tsx startRadio), which tops the radio up as it plays.
 *
 * Route params: seed, seedTitle (a song, album or artist to start from), libraryId.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { openNowPlaying } from '@/utils/nav';
import React, { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import type { IconName } from '@/components/Icon';
import { useStackBottomSpace } from '@/components/StackSpace';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { radioLabel, radioRequest, type RadioChoice } from '@/player/radioOptions';
import { useMusic } from '@/state/music';
import { useTheme } from '@/theme';
import { t as tx } from '@/i18n';

type SeedKey = 'param' | 'song' | 'album' | 'artist';

export default function RadioScreen() {
  const t = useTheme();
  const music = useMusic();
  const insets = useSafeAreaInsets();
  const bottom = useStackBottomSpace(insets.bottom + t.space.xxl);
  const params = useLocalSearchParams<{ seed?: string; seedTitle?: string; libraryId?: string }>();
  const cur = music.current?.type === 'track' ? music.current : null;
  const [seed, setSeed] = useState<SeedKey>('param');
  const [busy, setBusy] = useState(false);
  /** Why the start came back empty-handed (the server's own message, or null for "not enough music"). */
  const [failed, setFailed] = useState<{ reason: string | null } | null>(null);

  // No seed: this screen only leads on, to the only music library (else the Library tab).
  const libs = useQuery(params.seed ? null : 'libraries', (a) => a.libraries());
  useEffect(() => {
    if (params.seed || !libs.data) return;
    const musicLibs = libs.data.filter((l) => l.type === 'music');
    router.replace((musicLibs.length === 1 ? `/library/${musicLibs[0].id}` : '/(tabs)/libraries') as never);
  }, [params.seed, libs.data]);

  const seeds: { key: SeedKey; label: string; icon: IconName; id: string; title: string }[] = [
    ...(params.seed ? [{ key: 'param' as const, label: params.seedTitle ?? tx('app.dj.thisItem'), icon: 'radio-outline' as IconName, id: params.seed, title: params.seedTitle ?? '' }] : []),
    ...(cur ? [{ key: 'song' as const, label: tx('app.radio.songRadio', { title: cur.title }), icon: 'musical-note-outline' as IconName, id: cur.id, title: cur.title }] : []),
    ...(cur?.parentId ? [{ key: 'album' as const, label: tx('web.miniPlayer.albumRadio'), icon: 'disc-outline' as IconName, id: cur.parentId, title: cur.parentTitle ?? tx('web.miniPlayer.thisAlbum') }] : []),
    ...(cur?.grandparentId ? [{ key: 'artist' as const, label: tx('web.miniPlayer.artistRadio'), icon: 'person-outline' as IconName, id: cur.grandparentId, title: cur.grandparentTitle ?? tx('web.miniPlayer.thisArtist') }] : []),
  ];
  const chosen = seeds.find((s) => s.key === seed) ?? seeds[0];
  const choice: RadioChoice = { seed: chosen ? { id: chosen.id, title: chosen.title } : null, libraryId: params.libraryId ?? null };

  const start = async () => {
    setFailed(null);
    setBusy(true);
    try {
      let reason: string | null = null;
      const ok = await music.startRadio(radioRequest(choice), radioLabel(choice), { onError: (m) => (reason = m) });
      if (ok) openNowPlaying({ replace: true });
      else if (ok === false) setFailed({ reason });
    } finally {
      setBusy(false);
    }
  };
  // startRadio resolves false both when nothing matched and when the request failed (network, server): a failure's own
  // message is the real reason, so it is shown instead of "not enough music". Pressing Start again retries. Null when
  // something else was started meanwhile: nothing to show.
  const err = failed ? failed.reason ?? tx('web.music.notEnoughMusicTo') : null;

  if (!params.seed) return <Screen>{null}</Screen>;

  return (
    <Screen>
      <ScreenHeader title={tx('app.radio.title')} />
      {/* Clear of the tab bar and the now-playing bar; a readable column on tablets and unfolded foldables. */}
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, paddingTop: t.space.sm, width: '100%', maxWidth: t.isTV ? t.s(980) : t.wide ? 760 : undefined, alignSelf: 'center', gap: t.space.lg }}>
        <View style={{ gap: t.space.sm }}>
          <Button label={tx('web.miniPlayer.startRadio')} icon="radio-outline" size="lg" block onPress={() => void start()} loading={busy} disabled={busy} hasTVPreferredFocus />
          {err ? (
            <T tone="danger" weight="600" accessibilityLiveRegion="polite">
              {err}
            </T>
          ) : null}
        </View>
        {seeds.length > 1 ? (
          <View style={{ gap: t.space.sm }}>
            <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
              {tx('web.dj.startFrom')}
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
              {seeds.map((s) => (
                <Chip key={s.key} label={s.label} icon={s.icon} selected={chosen?.key === s.key} onPress={() => setSeed(s.key)} />
              ))}
            </View>
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
