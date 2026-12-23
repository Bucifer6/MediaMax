/**
 * Mix it: a radio from several choices at once — mood, beat, decade and genres (the library's big genres plus a search
 * of its own tags), optionally from a song, album or artist (the seed). The choices scroll; Start radio stays pinned
 * at the bottom of the sheet, always visible. Opened from the music Home (src/components/MusicHome.tsx).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useQuery } from '@/api/useQuery';
import { t as tx } from '@/i18n';
import { genreTiles, searchGenres } from '@/player/musicHome';
import { decadeLabel, RADIO_BEATS, RADIO_DECADES, RADIO_MOODS, radioLabel, radioRequest, type RadioChoice } from '@/player/radioOptions';
import { useMusic } from '@/state/music';
import { useTheme } from '@/theme';
import { openNowPlaying } from '@/utils/nav';
import { Button } from './Button';
import { Chip } from './Chip';
import type { IconName } from './Icon';
import { Input } from './Input';
import { Sheet } from './Sheet';
import { T } from './Text';

function Label({ children }: { children: ReactNode }) {
  return (
    <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
      {children}
    </T>
  );
}

const toggle = <V,>(cur: V | null, v: V) => (cur === v ? null : v);
const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export function RadioMixSheet({
  visible,
  onClose,
  libraryId,
  seed,
}: {
  visible: boolean;
  onClose: () => void;
  libraryId?: string | null;
  seed?: { id: string; title: string } | null;
}) {
  const t = useTheme();
  const music = useMusic();
  const [useSeed, setUseSeed] = useState(true);
  const [mood, setMood] = useState<string | null>(null);
  const [beat, setBeat] = useState<string | null>(null);
  const [decade, setDecade] = useState<number | null>(null);
  const [families, setFamilies] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setFailed(null);
    setUseSeed(true);
  }, [visible]);

  // This library's big genres and tags; without a library (Now Playing), those of every music library.
  const familyList = useQuery(visible ? `genre-families:${libraryId ?? 'all'}` : null, (a) => a.genreFamilies(libraryId ?? undefined), { staleMs: 300000 });
  const tagList = useQuery(
    visible ? (libraryId ? `genres:${libraryId}` : 'dj:genres') : null,
    async (a) => {
      if (libraryId) return a.genres(libraryId);
      const libs = await a.libraries();
      const lists = await Promise.all(libs.filter((l) => l.type === 'music').map((l) => a.genres(l.id).catch(() => [] as string[])));
      return [...new Set(lists.flat())].sort((x, y) => x.localeCompare(y));
    },
    { staleMs: 300000 },
  );
  const fams = familyList.data ?? [];
  const { tiles, more } = genreTiles(fams, expanded);
  const matches = searchGenres(query, tagList.data ?? [], fams);
  // Chosen tags stay on show (and can be unticked) whatever is typed next.
  const shownTags = [...genres.filter((g) => !matches.some((m) => m.kind === 'tag' && m.name === g)), ...matches.filter((m) => m.kind === 'tag').map((m) => m.name)];
  // A family found by the search but past "More genres" is offered too.
  const shownFamilies = [...tiles.map((f) => f.family), ...matches.filter((m) => m.kind === 'family' && !tiles.some((f) => f.family === m.name)).map((m) => m.name)];

  const choice: RadioChoice = { seed: seed && useSeed ? seed : null, mood, beat, decade, families, genres, libraryId: libraryId ?? null };

  // startRadio resolves false both when nothing matched and when the request failed: the failure's own message wins.
  // Null when something else was started meanwhile.
  const start = async () => {
    setFailed(null);
    setBusy(true);
    try {
      let reason: string | null = null;
      const ok = await music.startRadio(radioRequest(choice), radioLabel(choice), { onError: (m) => (reason = m) });
      if (ok) {
        onClose();
        openNowPlaying();
      } else if (ok === false) setFailed(reason ?? tx('web.music.notEnoughMusicTo'));
    } finally {
      setBusy(false);
    }
  };

  const section = { gap: t.space.sm } as const;
  const chips = { flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm } as const;

  return (
    <Sheet visible={visible} title={tx('app.musicHome.mixIt')} onClose={onClose} scroll={false} width={720}>
      <ScrollView style={{ maxHeight: t.height * 0.55 }} contentContainerStyle={{ gap: t.space.lg, paddingBottom: t.space.sm }} keyboardShouldPersistTaps="handled">
        {seed ? (
          <View style={section}>
            <Label>{tx('web.dj.startFrom')}</Label>
            <View style={chips}>
              <Chip label={seed.title} icon="radio-outline" selected={useSeed} onPress={() => setUseSeed(true)} hasTVPreferredFocus />
              <Chip label={tx('app.radio.fromMyChoices')} icon="options-outline" selected={!useSeed} onPress={() => setUseSeed(false)} />
            </View>
          </View>
        ) : null}

        <View style={section}>
          <Label>{tx('app.radio.mood')}</Label>
          <View style={chips}>
            {RADIO_MOODS.map((m, i) => (
              <Chip key={m.key} label={m.label} icon={m.icon as IconName} selected={mood === m.key} onPress={() => setMood(toggle(mood, m.key))} hasTVPreferredFocus={!seed && i === 0} />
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

        <View style={section}>
          <Label>{tx('app.musicHome.genres')}</Label>
          {shownFamilies.length || more ? (
            <View style={chips}>
              {shownFamilies.map((f) => (
                <Chip key={f} label={f} selected={families.includes(f)} onPress={() => setFamilies((c) => flip(c, f))} />
              ))}
              {more ? <Chip label={tx('app.musicHome.moreGenres')} icon="chevron-down" onPress={() => setExpanded(true)} /> : null}
            </View>
          ) : null}
          <Input
            icon="search"
            placeholder={tx('app.musicHome.findGenre')}
            accessibilityLabel={tx('app.musicHome.findGenre')}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            autoCapitalize="none"
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
          {shownTags.length ? (
            <View style={chips}>
              {shownTags.map((g) => (
                <Chip key={g} label={g} icon="pricetag-outline" selected={genres.includes(g)} onPress={() => setGenres((c) => flip(c, g))} />
              ))}
            </View>
          ) : null}
          {query.trim() && !matches.length ? (
            <T tone="muted">{tx('app.musicHome.noGenreMatch', { query: query.trim() })}</T>
          ) : null}
        </View>
      </ScrollView>

      {failed ? (
        <T tone="danger" weight="600" accessibilityLiveRegion="polite">
          {failed}
        </T>
      ) : null}
      <Button label={tx('web.miniPlayer.startRadio')} icon="radio-outline" size="lg" block onPress={() => void start()} loading={busy} disabled={busy} />
    </Sheet>
  );
}
