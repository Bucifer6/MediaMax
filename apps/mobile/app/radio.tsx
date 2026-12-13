/**
 * Radio from the music library (like the web player's song / album / artist radio), plus radio by genre, mood, beat
 * and decade, and Random play (random library tracks as a normal player, never blended). Playback is the normal music
 * player (src/state/music.tsx startRadio / playRandom), which tops the radio up as it plays.
 *
 * Route params (all optional): seed, seedTitle (a song, album or artist to start from), libraryId.
 */
import { useLocalSearchParams } from 'expo-router';
import { openNowPlaying } from '@/utils/nav';
import React, { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import type { IconName } from '@/components/Icon';
import { useStackBottomSpace } from '@/components/StackSpace';
import { Screen, ScreenHeader } from '@/components/Screen';
import { T } from '@/components/Text';
import { decadeLabel, RADIO_BEATS, RADIO_DECADES, RADIO_MOODS, radioLabel, radioRequest, type RadioChoice } from '@/player/radioOptions';
import { useMusic } from '@/state/music';
import { useTheme } from '@/theme';
import { t as tx } from '@/i18n';

type SeedKey = 'none' | 'param' | 'song' | 'album' | 'artist';

function Label({ children }: { children: React.ReactNode }) {
  return (
    <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
      {children}
    </T>
  );
}

export default function RadioScreen() {
  const t = useTheme();
  const music = useMusic();
  const insets = useSafeAreaInsets();
  const bottom = useStackBottomSpace(insets.bottom + t.space.xxl);
  const params = useLocalSearchParams<{ seed?: string; seedTitle?: string; libraryId?: string }>();
  const cur = music.current?.type === 'track' ? music.current : null;
  const [seed, setSeed] = useState<SeedKey>(params.seed ? 'param' : 'none');
  const [genres, setGenres] = useState<string[]>([]);
  const [mood, setMood] = useState<string | null>(null);
  const [beat, setBeat] = useState<string | null>(null);
  const [decade, setDecade] = useState<number | null>(null);
  const [busy, setBusy] = useState<'radio' | 'random' | null>(null);
  /** Which start came back empty-handed (its message is worked out when shown, below). */
  const [failed, setFailed] = useState<{ kind: 'radio' | 'random'; reason: string | null } | null>(null);

  // Genres of the music libraries (the same list as the DJ setup).
  const genreList = useQuery(
    'dj:genres',
    async (a) => {
      const libs = await a.libraries();
      const lists = await Promise.all(libs.filter((l) => l.type === 'music').map((l) => a.genres(l.id).catch(() => [] as string[])));
      return [...new Set(lists.flat())].sort((x, y) => x.localeCompare(y));
    },
    { staleMs: 300000 },
  );

  const seeds: { key: SeedKey; label: string; icon: IconName; id?: string; title?: string }[] = [
    { key: 'none', label: tx('app.radio.fromMyChoices'), icon: 'options-outline' },
    ...(params.seed ? [{ key: 'param' as const, label: params.seedTitle ?? tx('app.dj.thisItem'), icon: 'radio-outline' as IconName, id: params.seed, title: params.seedTitle ?? '' }] : []),
    ...(cur ? [{ key: 'song' as const, label: tx('app.radio.songRadio', { title: cur.title }), icon: 'musical-note-outline' as IconName, id: cur.id, title: cur.title }] : []),
    ...(cur?.parentId ? [{ key: 'album' as const, label: tx('web.miniPlayer.albumRadio'), icon: 'disc-outline' as IconName, id: cur.parentId, title: cur.parentTitle ?? tx('web.miniPlayer.thisAlbum') }] : []),
    ...(cur?.grandparentId ? [{ key: 'artist' as const, label: tx('web.miniPlayer.artistRadio'), icon: 'person-outline' as IconName, id: cur.grandparentId, title: cur.grandparentTitle ?? tx('web.miniPlayer.thisArtist') }] : []),
  ];
  const chosen = seeds.find((s) => s.key === seed);
  const choice: RadioChoice = {
    seed: chosen?.id ? { id: chosen.id, title: chosen.title ?? '' } : null,
    genres,
    mood,
    beat,
    decade,
    libraryId: params.libraryId ?? null,
  };

  const start = async () => {
    setFailed(null);
    setBusy('radio');
    try {
      let reason: string | null = null;
      const ok = await music.startRadio(radioRequest(choice), radioLabel(choice), { onError: (m) => (reason = m) });
      if (ok) openNowPlaying({ replace: true });
      else setFailed({ kind: 'radio', reason });
    } finally {
      setBusy(null);
    }
  };

  const random = async () => {
    setFailed(null);
    setBusy('random');
    try {
      // Random play takes a library and one genre (the library's own filter); moods and beats are radio choices.
      const genre = genres.length === 1 ? genres[0] : undefined;
      let reason: string | null = null;
      const ok = await music.playRandom({ libraryId: params.libraryId, genre, label: genre ? tx('app.radio.randomOf', { name: genre }) : undefined, onError: (m) => (reason = m) });
      if (ok) openNowPlaying({ replace: true });
      else setFailed({ kind: 'random', reason });
    } finally {
      setBusy(null);
    }
  };
  // startRadio / playRandom resolve false both when nothing matched and when the request failed (network, server): a
  // failure's own message is the real reason, so it is shown instead of "not enough music". Pressing Start again retries.
  const err = !failed ? null : failed.reason ?? (failed.kind === 'radio' ? tx('web.music.notEnoughMusicTo') : tx('app.libraryItem.nothingMatches'));

  const section = { marginBottom: t.space.lg, gap: t.space.sm } as const;
  const chips = { flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm } as const;
  const toggle = <V,>(cur: V | null, v: V) => (cur === v ? null : v);

  return (
    <Screen>
      <ScreenHeader title={tx('app.radio.title')} subtitle={tx('app.radio.subtitle')} />
      {/* Clear of the tab bar and the now-playing bar; a readable column on tablets and unfolded foldables. */}
      <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottom, paddingTop: t.space.sm, width: '100%', maxWidth: t.isTV ? t.s(980) : t.wide ? 760 : undefined, alignSelf: 'center' }}>
        <View style={section}>
          <Label>{tx('web.dj.startFrom')}</Label>
          <View style={chips}>
            {seeds.map((s, i) => (
              <Chip key={s.key} label={s.label} icon={s.icon} selected={seed === s.key} onPress={() => setSeed(s.key)} hasTVPreferredFocus={i === 0} />
            ))}
          </View>
        </View>

        <View style={section}>
          <Label>{tx('app.radio.mood')}</Label>
          <View style={chips}>
            {RADIO_MOODS.map((m) => (
              <Chip key={m.key} label={m.label} icon={m.icon as IconName} selected={mood === m.key} onPress={() => setMood(toggle(mood, m.key))} />
            ))}
          </View>
        </View>

        <View style={section}>
          <Label>{tx('app.radio.beat')}</Label>
          <View style={chips}>
            {RADIO_BEATS.map((b) => (
              <Chip key={b.key} label={b.label} selected={beat === b.key} onPress={() => setBeat(toggle(beat, b.key))} />
            ))}
          </View>
        </View>

        <View style={section}>
          <Label>{tx('app.radio.decade')}</Label>
          <View style={chips}>
            {RADIO_DECADES.map((d) => (
              <Chip key={d} label={decadeLabel(d)} selected={decade === d} onPress={() => setDecade(toggle(decade, d))} />
            ))}
          </View>
        </View>

        {genreList.data?.length ? (
          <View style={section}>
            <Label>{genres.length ? `${tx('roulette.genres')} ${tx('app.dj.selected', { genres: genres.length })}` : tx('roulette.genres')}</Label>
            <View style={chips}>
              {genreList.data.map((g) => (
                <Chip key={g} label={g} selected={genres.includes(g)} onPress={() => setGenres((c) => (c.includes(g) ? c.filter((x) => x !== g) : [...c, g]))} />
              ))}
              {genres.length ? <Chip label={tx('admin.users.clear')} icon="close" onPress={() => setGenres([])} /> : null}
            </View>
          </View>
        ) : null}

        {err ? (
          <T tone="danger" weight="600" style={{ marginBottom: t.space.md }} accessibilityLiveRegion="polite">
            {err}
          </T>
        ) : null}
        <View style={{ gap: t.space.sm }}>
          <Button label={tx('web.miniPlayer.startRadio')} icon="radio-outline" size="lg" block onPress={() => void start()} loading={busy === 'radio'} disabled={!!busy} />
          <Button label={tx('app.radio.randomPlay')} icon="shuffle-outline" variant="secondary" size="lg" block onPress={() => void random()} loading={busy === 'random'} disabled={!!busy} />
          <T variant="small" tone="muted">
            {tx('app.radio.randomPlayNote')}
          </T>
        </View>
      </ScrollView>
    </Screen>
  );
}
