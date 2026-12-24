/**
 * The music library's Home (app/library/[id].tsx, the first chip of a music library): your playlists, one-tap Radio by
 * mood, the library's big genres and a genre search, Shuffle all and Made for you. Every tile starts its radio and
 * opens Now Playing; combining choices (mood + beat + decade + genres) lives in the Mix it sheet (RadioMixSheet).
 * Which sections show, the genre tiles and the search results come from src/player/musicHome.ts.
 */
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, View } from 'react-native';
import type { Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { t as tx } from '@/i18n';
import { genreTiles, homeSections, searchGenres, type HomeSection } from '@/player/musicHome';
import { RADIO_MOODS, radioLabel, radioRequest, type RadioChoice } from '@/player/radioOptions';
import { useMusic } from '@/state/music';
import { useTheme } from '@/theme';
import { openItem, openNowPlaying } from '@/utils/nav';
import { Button } from './Button';
import { Focusable } from './Focusable';
import { Icon, type IconName } from './Icon';
import { Input } from './Input';
import { MadeForYouSection } from './MadeForYou';
import { MediaCard } from './MediaCard';
import { NewPlaylistSheet } from './NewPlaylistSheet';
import { RadioMixSheet } from './RadioMixSheet';
import { T } from './Text';

type Where = 'radio' | 'genres' | 'shuffle';

/** A section title with an optional link on the right ("See all", "Mix it"); the link is focusable on TV too. */
function SectionHeader({ title, link }: { title: string; link?: { label: string; onPress: () => void } }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: t.space.gutter, marginBottom: t.space.sm }}>
      <T variant="heading" numberOfLines={1} style={{ flex: 1 }} accessibilityRole="header">
        {title}
      </T>
      {link ? (
        // paddingVertical 12 (cancelled by the negative margin) makes the touch target 44+ tall without moving the row.
        <Focusable onPress={link.onPress} accessibilityRole="button" accessibilityLabel={`${link.label}, ${title}`} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 12, marginVertical: -8, paddingLeft: 12 }}>
          <T variant="small" tone="primary" weight="700">
            {link.label}
          </T>
          <Icon name="chevron-forward" size={16} color={t.ink.primary} />
        </Focusable>
      ) : null}
    </View>
  );
}

/** A one-tap tile (a mood, a big genre, More genres): a spinner replaces its icon while its radio starts. */
function Tile({ label, icon, width, busy, onPress, accessibilityLabel }: { label: string; icon: IconName; width: number; busy?: boolean; onPress: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  const iconSize = t.isTV ? t.s(24) : 20;
  return (
    <Focusable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ busy: !!busy }}
      ringRadius={t.radius}
      style={{
        width,
        minHeight: t.isTV ? t.s(84) : 68,
        paddingHorizontal: t.space.xs,
        paddingVertical: t.space.sm,
        gap: 4,
        borderRadius: t.radius,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: t.alpha(t.colors.primary, t.dark ? 0.22 : 0.14),
      }}
    >
      {busy ? <ActivityIndicator size="small" color={t.colors.primary} style={{ height: iconSize }} /> : <Icon name={icon} size={iconSize} color={t.colors.primary} />}
      <T variant="small" weight="700" numberOfLines={2} style={{ textAlign: 'center' }}>
        {label}
      </T>
    </Focusable>
  );
}

/** The failure under a row ("not enough music", or the server's own message); tapping the tile again retries. */
function Failure({ message }: { message: string | null }) {
  const t = useTheme();
  if (!message) return null;
  return (
    <T tone="danger" weight="600" accessibilityLiveRegion="polite" style={{ paddingHorizontal: t.space.gutter, marginTop: t.space.sm }}>
      {message}
    </T>
  );
}

export function MusicHome({ libraryId, bottom, onSeeAllPlaylists }: { libraryId: string; bottom: number; /** Opens the Playlists chip. */ onSeeAllPlaylists?: () => void }) {
  const t = useTheme();
  const music = useMusic();
  const mine = useQuery('playlists:music:mine', (a) => a.playlists('mine', 'music'));
  const families = useQuery(`genre-families:${libraryId}`, (a) => a.genreFamilies(libraryId), { staleMs: 300000 });
  const tags = useQuery(`genres:${libraryId}`, (a) => a.genres(libraryId), { staleMs: 300000 });
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [mixing, setMixing] = useState(false);
  const [creating, setCreating] = useState(false);
  /** The tile whose radio is starting (one at a time), and where the last start came back empty-handed. */
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ where: Where; message: string } | null>(null);

  const playlists = (mine.data ?? []).filter((p) => !p.playlistKind || p.playlistKind === 'music');
  const familyList = families.data ?? [];
  const sections = homeSections({ playlists: playlists.length, families: familyList });
  const { tiles, more } = genreTiles(familyList, expanded);
  // Genre search also when there are no big genres (no tiles) but the library still has genre tags.
  const shown: (HomeSection | 'findGenre')[] = sections.includes('genres') || !tags.data?.length ? sections : sections.flatMap((s) => (s === 'shuffle' ? ['findGenre' as const, s] : [s]));
  const matches = searchGenres(query, tags.data ?? [], familyList);

  // Tiles wrap into rows (phones, tablets and TV alike): 4 across on a phone, more on wider screens.
  const gap = t.space.sm;
  const avail = t.width - t.space.gutter * 2;
  const minTile = t.isTV ? t.s(150) : t.wide ? 110 : 76;
  const cols = Math.max(2, Math.floor((avail + gap) / (minTile + gap)));
  const tileW = Math.floor((avail - gap * (cols - 1)) / cols);
  const tileRow = { flexDirection: 'row', flexWrap: 'wrap', gap, paddingHorizontal: t.space.gutter } as const;
  const section = { marginBottom: t.space.lg } as const;

  // startRadio / playRandom resolve false both when nothing matched and when the request failed (network, server): a
  // failure's own message is the real reason, so it is shown instead of "not enough music" (as app/radio.tsx does).
  // Null: something else was started meanwhile, so there is nothing to show.
  const play = async (key: string, where: Where, choice: RadioChoice) => {
    if (busy) return;
    setFailed(null);
    setBusy(key);
    try {
      let reason: string | null = null;
      const ok = await music.startRadio(radioRequest(choice), radioLabel(choice), { onError: (m) => (reason = m) });
      if (ok) openNowPlaying();
      else if (ok === false) setFailed({ where, message: reason ?? tx('web.music.notEnoughMusicTo') });
    } finally {
      setBusy(null);
    }
  };

  const shuffle = async () => {
    if (busy) return;
    setFailed(null);
    setBusy('shuffle');
    try {
      let reason: string | null = null;
      const ok = await music.playRandom({ libraryId, label: tx('app.musicHome.shuffleAll'), onError: (m) => (reason = m) });
      if (ok) openNowPlaying();
      else if (ok === false) setFailed({ where: 'shuffle', message: reason ?? tx('app.libraryItem.nothingMatches') });
    } finally {
      setBusy(null);
    }
  };

  const failure = (where: Where) => <Failure message={failed?.where === where ? failed.message : null} />;
  const size = t.card.squareSize;

  // The genre search: shown under the Genres tiles, and on its own (findGenre) when the library has tags but no big genres.
  const searchBlock = (
    <View style={{ paddingHorizontal: t.space.gutter, marginTop: t.space.md, gap: t.space.xs }}>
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
      {/* Nothing is listed until something is typed: raw tags only ever show as search results. */}
      {matches.map((m) => {
        const choice: RadioChoice = m.kind === 'family' ? { families: [m.name], libraryId } : { genres: [m.name], libraryId };
        const key = `${m.kind}:${m.name}`;
        return (
          <Focusable
            key={key}
            onPress={() => void play(key, 'genres', choice)}
            accessibilityRole="button"
            accessibilityLabel={radioLabel(choice)}
            accessibilityState={{ busy: busy === key }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.space.sm, paddingHorizontal: t.space.xs, borderRadius: t.radius }}
          >
            <Icon name={m.kind === 'family' ? 'albums-outline' : 'pricetag-outline'} size={18} color={t.colors.textMuted} />
            <T weight={m.kind === 'family' ? '700' : '400'} numberOfLines={1} style={{ flex: 1 }}>
              {m.name}
            </T>
            {busy === key ? <ActivityIndicator size="small" color={t.colors.primary} /> : <Icon name="play" size={16} color={t.colors.primary} />}
          </Focusable>
        );
      })}
      {query.trim() && !matches.length ? (
        <T tone="muted" style={{ paddingVertical: t.space.sm }}>
          {tx('app.musicHome.noGenreMatch', { query: query.trim() })}
        </T>
      ) : null}
    </View>
  );

  const render = {
    playlists: (
      <View key="playlists" style={section}>
        <SectionHeader title={tx('app.musicHome.yourPlaylists')} link={onSeeAllPlaylists ? { label: tx('app.musicHome.seeAll'), onPress: onSeeAllPlaylists } : undefined} />
        <FlatList<Item | null>
          horizontal
          data={[null, ...playlists]}
          keyExtractor={(p) => p?.id ?? '__new'}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.card.gap, paddingVertical: t.isTV ? t.s(14) : 0 }}
          renderItem={({ item }) =>
            item ? (
              <MediaCard item={item} variant="square" />
            ) : (
              // "+ New": a plain playlist (asks for a name); smart playlists are built from the Playlists view.
              <Focusable onPress={() => setCreating(true)} accessibilityRole="button" accessibilityLabel={tx('app.addToPlaylistSheet.newPlaylist')} ringRadius={t.radius} style={{ width: size, gap: 6 }}>
                <View style={{ width: size, height: size, borderRadius: t.radius, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surfaceAlt }}>
                  <Icon name="add" size={t.isTV ? t.s(36) : 32} color={t.colors.primary} />
                </View>
                <T variant="small" weight="700" numberOfLines={2}>
                  {tx('app.addToPlaylistSheet.newPlaylist')}
                </T>
              </Focusable>
            )
          }
        />
      </View>
    ),
    radio: (
      <View key="radio" style={section}>
        <SectionHeader title={tx('app.musicHome.radio')} link={{ label: tx('app.musicHome.mixIt'), onPress: () => setMixing(true) }} />
        <View style={tileRow}>
          {RADIO_MOODS.map((m) => {
            const choice: RadioChoice = { mood: m.key, libraryId };
            const key = `mood:${m.key}`;
            return <Tile key={key} label={m.label} icon={m.icon as IconName} width={tileW} busy={busy === key} accessibilityLabel={radioLabel(choice)} onPress={() => void play(key, 'radio', choice)} />;
          })}
        </View>
        {failure('radio')}
      </View>
    ),
    genres: (
      <View key="genres" style={section}>
        <SectionHeader title={tx('app.musicHome.genres')} />
        <View style={tileRow}>
          {tiles.map((f) => {
            const choice: RadioChoice = { families: [f.family], libraryId };
            const key = `family:${f.family}`;
            return <Tile key={key} label={f.family} icon="musical-notes-outline" width={tileW} busy={busy === key} accessibilityLabel={radioLabel(choice)} onPress={() => void play(key, 'genres', choice)} />;
          })}
          {more ? <Tile label={tx('app.musicHome.moreGenres')} icon="chevron-down" width={tileW} onPress={() => setExpanded(true)} /> : null}
        </View>
        {searchBlock}
        {failure('genres')}
      </View>
    ),
    findGenre: (
      <View key="findGenre" style={section}>
        <SectionHeader title={tx('app.musicHome.genres')} />
        {searchBlock}
        {failure('genres')}
      </View>
    ),
    shuffle: (
      <View key="shuffle" style={section}>
        <View style={{ paddingHorizontal: t.space.gutter, alignItems: 'flex-start' }}>
          <Button label={tx('app.musicHome.shuffleAll')} icon="shuffle-outline" variant="secondary" onPress={() => void shuffle()} loading={busy === 'shuffle'} disabled={!!busy} />
        </View>
        {failure('shuffle')}
      </View>
    ),
    madeForYou: <MadeForYouSection key="madeForYou" />,
  };

  return (
    <>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottom, paddingTop: t.space.sm }}
        refreshControl={
          t.isTV ? undefined : (
            <RefreshControl
              refreshing={mine.refreshing || families.refreshing}
              onRefresh={() => {
                void mine.refresh();
                void families.refresh();
                void tags.refresh();
              }}
              tintColor={t.colors.primary}
            />
          )
        }
      >
        {shown.map((s) => render[s])}
      </ScrollView>
      <RadioMixSheet visible={mixing} onClose={() => setMixing(false)} libraryId={libraryId} />
      <NewPlaylistSheet
        visible={creating}
        onClose={() => setCreating(false)}
        onCreated={(pl) => {
          void mine.refresh();
          openItem(pl);
        }}
      />
    </>
  );
}
