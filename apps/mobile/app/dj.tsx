/**
 * DJ mode: set up an automatic, beat- and key-aware mix (seed, genres, energy
 * curve, length, harmonic mixing, BPM range) and watch it play in the "booth"
 * (two decks, crossfader, upcoming transitions). Playback lives in
 * src/state/dj.tsx so it keeps going when you leave this screen.
 *
 * AI DJ (when the server has it on, DjStatus.ai.enabled): "Ask the DJ" builds a
 * mix from a plain-language prompt, the "DJ voice" host talks between tracks
 * (subtitle bubble in the booth) and ♥ Love / Skip next send feedback.
 *
 * Route params (all optional): seed (item id), seedTitle, seedType.
 */
import { useDownloads } from '@/state/downloads';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, Easing, Keyboard, ScrollView, View } from 'react-native';
import { notify } from '@/admin/ui';
import type { DjEnergyCurve, DjMixRequest, DjMixTrack, DjPhraseType, DjStatus, DjTransition, DjTransitionPreference, Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { useStackBottomSpace } from '@/components/StackSpace';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { Focusable } from '@/components/Focusable';
import { automixLabel } from '@/player/automix';
import { useAdvancedDj, useDj, type DeckView } from '@/state/dj';
import { djBpm, djDecimal, djMixPlaylistName } from '@/player/djFormat';
import { DEFAULT_CHOICE, DJ_TEMPOS, availableSets, availableTypes, choiceOfSet, djEras, djMixRequest, isSetChoice, relaxedRequest, seedOfSet, toggleType, typeSelected, type DjChoice, type DjLength, type DjSeedKind as SeedKind, type DjSet } from '@/player/djPresets';
import { RADIO_MOODS } from '@/player/radioOptions';
import { useMusic } from '@/state/music';
import { useApi, useSession } from '@/state/session';
import { useTheme, type AppTheme } from '@/theme';
import { useTVRemote } from '@/tv';
import { formatClock } from '@/utils/format';
import { openItem } from '@/utils/nav';
import { getLocale, t as tx } from '@/i18n';

const CURVES: { key: DjEnergyCurve; label: string; icon: IconName; description: string }[] = [
  { key: 'steady', get label() { return tx('web.dj.steady'); }, icon: 'remove-outline', get description() { return tx('app.dj.keepsTheEnergyLevel'); } },
  { key: 'build', get label() { return tx('web.dj.build'); }, icon: 'trending-up-outline', get description() { return tx('app.dj.startsRelaxedAndClimbs'); } },
  { key: 'peak', get label() { return tx('app.dj.peak'); }, icon: 'triangle-outline', get description() { return tx('app.dj.warmsUpPeaksIn'); } },
  { key: 'wave', get label() { return tx('app.dj.wave'); }, icon: 'pulse-outline', get description() { return tx('app.dj.rollsBetweenHighsAnd'); } },
  { key: 'chill', get label() { return tx('web.dj.chill'); }, icon: 'cafe-outline', get description() { return tx('app.dj.lowKeyMellowTracks'); } },
];

const LENGTHS: { key: DjLength; label: string }[] = [
  { key: 30, get label() { return tx('web.dj.30Min'); } },
  { key: 60, get label() { return tx('app.dj.60Min'); } },
  { key: 90, get label() { return tx('web.dj.90Min'); } },
  { key: 'continuous', get label() { return tx('app.dj.continuous'); } },
];

export default function DjScreen() {
  const dj = useDj();
  const params = useLocalSearchParams<{ seed?: string }>();
  const setup = useSetupState(params.seed ? 'item' : 'anything');
  const showBooth = dj.active || (dj.phase === 'ended' && dj.tracks.length > 0);
  // Only while this screen is in front (the remote handler is global; a screen pushed on top owns the keys).
  const focused = useIsFocused();
  useTVRemote((e) => {
    if (!dj.active) return;
    if (e.eventType === 'playPause') dj.toggle();
    if (e.eventType === 'fastForward') dj.mixNow();
  }, focused);
  return (
    <Screen>
      <ScreenHeader title={tx('web.dj.djMode')} subtitle={showBooth ? (dj.continuous ? tx('app.dj.continuousMix') : tx('app.dj.tracks', { tracks: dj.tracks.length })) : tx('app.dj.automaticBeatMatchedMixes')} />
      {showBooth ? <Booth /> : <Setup state={setup} />}
    </Screen>
  );
}

/**
 * What the setup holds, kept above the Setup / Booth switch: a start shows the booth while the mix loads, so a start
 * that fails brings the setup back as it was (and the next one starts from the last mix's choices).
 */
function useSetupState(initialSeed: SeedKind) {
  const { user } = useSession();
  /** The setup before anything is picked: Settings → Playback → Transition style. A set fills in its own style (or keeps
   *  this one), and the chip is what is sent. */
  const base: DjChoice = { ...DEFAULT_CHOICE, transitions: user?.preferences.automixStyle ?? DEFAULT_CHOICE.transitions };
  const [choice, setChoice] = useState<DjChoice>(() => base);
  const [seed, setSeed] = useState<SeedKind>(initialSeed);
  /** The prebuilt set last chosen (its card stays lit while the setup is still what it filled in). */
  const [setKey, setSetKey] = useState<string | null>(null);
  const [genreText, setGenreText] = useState('');
  const [fineTune, setFineTune] = useState(false);
  const [bpmMin, setBpmMin] = useState('');
  const [bpmMax, setBpmMax] = useState('');
  /** What was typed into "Ask the DJ". */
  const [prompt, setPrompt] = useState('');
  const [err, setErr] = useState<string | null>(null);
  /** Which button the last attempt came from (errors show next to it). */
  const [via, setVia] = useState<'ask' | 'build'>('build');
  return { base, seed, setSeed, choice, setChoice, setKey, setSetKey, genreText, setGenreText, fineTune, setFineTune, bpmMin, setBpmMin, bpmMax, setBpmMax, prompt, setPrompt, err, setErr, via, setVia };
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function Setup({ state }: { state: ReturnType<typeof useSetupState> }) {
  const t = useTheme();
  const api = useApi();
  const dj = useDj();
  const music = useMusic();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const params = useLocalSearchParams<{ seed?: string; seedTitle?: string; seedType?: string }>();
  const currentTrack = music.current?.type === 'track' ? music.current : null;
  const { base, seed, setSeed, choice, setChoice, setKey, setSetKey, genreText, setGenreText, fineTune, setFineTune, bpmMin, setBpmMin, bpmMax, setBpmMax, prompt, setPrompt, err, setErr, via, setVia } = state;
  const [genreFilter, setGenreFilter] = useState('');
  const [allGenres, setAllGenres] = useState(false);
  const [starting, setStarting] = useState(false);
  const update = (patch: Partial<DjChoice>) => setChoice((c) => ({ ...c, ...patch }));

  // Genres of the music libraries (GET /genres?libraryId=…); free text when there are none.
  const genreList = useQuery(
    'dj:genres',
    async (a) => {
      const libs = await a.libraries();
      const music = libs.filter((l) => l.type === 'music');
      const lists = await Promise.all(music.map((l) => a.genres(l.id).catch(() => [] as string[])));
      return [...new Set(lists.flat())].sort((x, y) => x.localeCompare(y));
    },
    { staleMs: 300000 },
  );
  const status = useQuery('dj:status', (a) => a.djStatus(), { staleMs: 30000 });
  const libraryGenres = genreList.data ?? [];
  const hasGenres = libraryGenres.length > 0;
  const types = useMemo(() => availableTypes(libraryGenres), [libraryGenres]);
  const sets = useMemo(() => availableSets(libraryGenres, new Date()), [libraryGenres]);
  const eras = useMemo(() => djEras(new Date().getFullYear()), []);
  const activeSet = setKey ? sets.find((s) => s.key === setKey && isSetChoice(s, choice, libraryGenres, base)) ?? null : null;
  // Older servers have no `ai` block: treat as off. The AI DJ (prompt, spoken host) is part of the opt-in
  // Advanced DJ: without it this screen never talks to the language model or a speech service.
  const advancedDj = useAdvancedDj();
  const ai = advancedDj && status.data?.ai?.enabled ? status.data.ai : null;
  const playingArtist = music.playing && currentTrack ? currentTrack.grandparentTitle ?? currentTrack.parentTitle ?? null : null;
  const analysedShare = status.data && status.data.total > 0 ? status.data.analyzed / status.data.total : 1;

  const ask = async (prompt: string) => {
    const p = prompt.trim();
    if (!p) return;
    Keyboard.dismiss();
    setVia('ask');
    setErr(null);
    setStarting(true);
    try {
      await dj.start({ prompt: p }, { ai });
    } catch (e) {
      setErr(e instanceof Error ? e.message : tx('app.dj.couldNotStart'));
    } finally {
      setStarting(false);
    }
  };

  const go = async (c: DjChoice = choice, from: SeedKind = seed) => {
    if (starting) return;
    Keyboard.dismiss();
    setVia('build');
    setErr(null);
    setStarting(true);
    try {
      const withTyped = !hasGenres ? { ...c, genres: genreText.split(',').map((x) => x.trim()).filter(Boolean) } : c;
      const custom = c.tempo === 'custom' ? { bpmMin: Number(bpmMin) || undefined, bpmMax: Number(bpmMax) || undefined } : {};
      const req: DjMixRequest = djMixRequest({ ...withTyped, ...custom }, { year: new Date().getFullYear(), analysedShare });
      if (from === 'anything') req.preferFavorites = false;
      if (from === 'item' && params.seed) req.seedItemId = params.seed;
      if (from === 'current' && currentTrack) req.seedItemId = currentTrack.id;
      if (from === 'favourites') {
        req.preferFavorites = true;
        const fav = await api.items({ type: 'track', favorite: true, sort: 'random', limit: 1 }).catch(() => null);
        if (fav?.items[0]) req.seedItemId = fav.items[0].id;
      }
      // A mood or tempo that nothing analysed matches: the DJ widens it once (genres and era stay) rather than give up.
      // The booth says so (dj.relaxed): it has replaced this screen by the time the mix is in.
      // The chip's style, Auto included (djMixRequest leaves Auto out, and a request without one gets the setting).
      req.transitions = c.transitions;
      await dj.start(req, { continuous: c.length === 'continuous', ai, fallback: relaxedRequest(req) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : tx('app.dj.couldNotStart'));
    } finally {
      setStarting(false);
    }
  };

  const pickSet = (s: DjSet) => {
    setSetKey(s.key);
    setChoice(choiceOfSet(s, libraryGenres, base));
    setSeed(seedOfSet(s, seed));
  };
  const playSet = (s: DjSet) => {
    const c = choiceOfSet(s, libraryGenres, base);
    setSetKey(s.key);
    setChoice(c);
    const from = seedOfSet(s, seed);
    setSeed(from);
    void go(c, from);
  };

  const seedOptions: { key: SeedKind; label: string; icon: IconName }[] = [
    ...(params.seed ? [{ key: 'item' as const, label: params.seedTitle ?? tx('app.dj.thisItem'), icon: 'disc-outline' as IconName }] : []),
    ...(currentTrack ? [{ key: 'current' as const, label: tx('app.dj.nowPlaying', { title: currentTrack.title }), icon: 'musical-note-outline' as IconName }] : []),
    { key: 'favourites', label: tx('app.dj.myFavourites'), icon: 'heart-outline' },
    { key: 'anything', label: tx('app.dj.surpriseMe'), icon: 'shuffle-outline' },
  ];
  const curveInfo = CURVES.find((c) => c.key === choice.curve)!;
  const transitionInfo = TRANSITIONS.find((x) => x.key === choice.transitions);
  const section = { marginBottom: t.space.lg, gap: t.space.sm } as const;
  const chips = { flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm } as const;
  const busy = starting || dj.phase === 'loading';
  const startLabel = busy ? tx('app.dj.buildingYourMix') : activeSet ? tx('app.djSets.startSet', { name: activeSet.label }) : tx('app.dj.startDjMix');

  // Genres: the chosen ones first, then the rest; a short list until "Show all", a search box for long libraries.
  const q = genreFilter.trim().toLowerCase();
  const ordered = [...choice.genres.filter((g) => libraryGenres.includes(g)), ...libraryGenres.filter((g) => !choice.genres.includes(g))];
  const filtered = q ? ordered.filter((g) => g.toLowerCase().includes(q)) : ordered;
  const shownGenres = allGenres || q ? filtered : filtered.slice(0, Math.max(GENRES_FOLDED, choice.genres.length));
  const toggleGenre = (g: string) => update({ genres: choice.genres.includes(g) ? choice.genres.filter((x) => x !== g) : [...choice.genres, g] });

  // The booth stands in for this screen while a mix loads, so a failed start comes back to the top of a fresh scroll:
  // its error goes there (under the Ask box for "Ask the DJ"), not by the Start button at the bottom.
  const startError = err ?? dj.error;
  const errorLine = startError ? (
    <T tone="danger" weight="600" style={{ marginBottom: t.space.md }} accessibilityLiveRegion="polite">
      {startError}
    </T>
  ) : null;

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, paddingTop: t.space.sm, width: '100%', maxWidth: formMaxWidth(t), alignSelf: 'center' }}
    >
      {!ai || via === 'build' ? errorLine : null}

      {ai ? <AskDj ai={ai} artist={playingArtist} busy={busy} text={prompt} onText={setPrompt} onAsk={(p) => void ask(p)} /> : null}

      {ai && via === 'ask' ? errorLine : null}

      <AnalysisNote status={status.data} />

      {sets.length ? (
        <View style={section}>
          <Label>{tx('app.djSets.sets')}</Label>
          <SetGrid sets={sets} active={activeSet?.key ?? null} busy={busy} onPick={pickSet} onPlay={playSet} preferFocus={!ai} />
        </View>
      ) : null}

      {ai ? (
        <T variant="heading" style={{ marginBottom: t.space.md }} accessibilityRole="header">
          {tx('app.dj.orBuildItYourself')}
        </T>
      ) : null}

      <View style={section}>
        <Label>{tx('web.dj.startFrom')}</Label>
        <View style={chips}>
          {seedOptions.map((o) => (
            <Chip key={o.key} label={o.label} icon={o.icon} selected={seed === o.key} onPress={() => setSeed(o.key)} />
          ))}
        </View>
      </View>

      {types.length ? (
        <View style={section}>
          <Label>{tx('app.djSets.musicTypes')}</Label>
          <View style={chips}>
            {types.map(({ type, genres }) => (
              <Chip
                key={type.key}
                label={type.label}
                icon={type.icon as IconName}
                selected={typeSelected(genres, choice.genres)}
                onPress={() => update({ genres: toggleType(genres, choice.genres) })}
                accessibilityLabel={tx('app.djSets.typeA11y', { name: type.label, count: genres.length })}
              />
            ))}
          </View>
        </View>
      ) : null}

      <View style={section}>
        <Label>
          {tx('roulette.genres')} {choice.genres.length ? tx('app.dj.selected', { genres: choice.genres.length }) : tx('web.match.any')}
        </Label>
        {hasGenres ? (
          <>
            {allGenres && libraryGenres.length > GENRES_FOLDED ? (
              <Input icon="search-outline" placeholder={tx('app.djSets.findGenre')} value={genreFilter} onChangeText={setGenreFilter} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
            ) : null}
            <View style={chips}>
              {shownGenres.map((g) => (
                <Chip key={g} label={g} selected={choice.genres.includes(g)} onPress={() => toggleGenre(g)} />
              ))}
              {!q && filtered.length > shownGenres.length ? (
                <Chip label={tx('app.djSets.showAllGenres', { count: libraryGenres.length })} icon="chevron-down" onPress={() => setAllGenres(true)} />
              ) : null}
              {allGenres && !q && libraryGenres.length > GENRES_FOLDED ? (
                <Chip label={tx('app.djSets.showFewerGenres')} icon="chevron-up" onPress={() => { setAllGenres(false); setGenreFilter(''); }} />
              ) : null}
              {choice.genres.length ? <Chip label={tx('admin.users.clear')} icon="close" onPress={() => update({ genres: [] })} /> : null}
            </View>
            {q && !filtered.length ? (
              <T variant="small" tone="muted">
                {tx('app.djSets.noGenreMatch', { query: genreFilter.trim() })}
              </T>
            ) : null}
          </>
        ) : (
          <Input icon="pricetags-outline" placeholder={tx('app.dj.eGHouseDisco')} value={genreText} onChangeText={setGenreText} autoCapitalize="words" />
        )}
      </View>

      <View style={section}>
        <Label>{tx('app.djSets.era')}</Label>
        <View style={chips}>
          <Chip label={tx('web.dj.any')} selected={!choice.era} onPress={() => update({ era: null })} />
          {eras.map((e) => (
            <Chip key={e.key} label={e.label} selected={choice.era === e.key} onPress={() => update({ era: choice.era === e.key ? null : e.key })} />
          ))}
        </View>
      </View>

      <View style={section}>
        <Label>{tx('app.djSets.mood')}</Label>
        <View style={chips}>
          <Chip label={tx('web.dj.any')} selected={!choice.mood} onPress={() => update({ mood: null })} />
          {RADIO_MOODS.map((m) => (
            <Chip key={m.key} label={m.label} icon={m.icon as IconName} selected={choice.mood === m.key} onPress={() => update({ mood: choice.mood === m.key ? null : m.key })} />
          ))}
        </View>
      </View>

      <View style={section}>
        <Label>{tx('web.dj.energyCurve')}</Label>
        <View style={chips}>
          {CURVES.map((c) => (
            <Chip key={c.key} label={c.label} icon={c.icon} selected={choice.curve === c.key} onPress={() => update({ curve: c.key })} />
          ))}
        </View>
        <T variant="small" tone="muted">
          {curveInfo.description}
        </T>
      </View>

      <View style={section}>
        <Label>{tx('web.dj.length')}</Label>
        <View style={chips}>
          {LENGTHS.map((l) => (
            <Chip key={String(l.key)} label={l.label} icon={l.key === 'continuous' ? 'infinite-outline' : 'time-outline'} selected={choice.length === l.key} onPress={() => update({ length: l.key })} />
          ))}
        </View>
        {choice.length === 'continuous' ? (
          <T variant="small" tone="muted">
            {tx('app.dj.keepsPickingTheNext')}
          </T>
        ) : null}
      </View>

      {/* Progressive disclosure: tempo, transitions and harmonic mixing are for those who want them. */}
      <Focusable
        onPress={() => setFineTune((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: fineTune }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, paddingVertical: t.space.sm, marginBottom: fineTune ? t.space.sm : t.space.lg }}
      >
        <Icon name="options-outline" size={t.isTV ? t.s(22) : 20} color={t.colors.primary} />
        <T weight="700" style={{ flex: 1 }}>
          {tx('app.djSets.fineTune')}
        </T>
        <T variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {fineTuneSummary(choice)}
        </T>
        <Icon name={fineTune ? 'chevron-up' : 'chevron-down'} size={18} color={t.colors.textMuted} />
      </Focusable>

      {fineTune ? (
        <>
          <View style={section}>
            <Label>{tx('app.dj.tempoBpm')}</Label>
            <View style={chips}>
              {DJ_TEMPOS.map((p) => (
                <Chip key={p.key} label={p.label ?? tx('app.dj.anyTempo')} selected={choice.tempo === p.key} onPress={() => update({ tempo: p.key })} />
              ))}
              {!t.isTV ? <Chip label={tx('app.dj.custom')} icon="create-outline" selected={choice.tempo === 'custom'} onPress={() => update({ tempo: 'custom' })} /> : null}
            </View>
            {choice.tempo === 'custom' && !t.isTV ? (
              <View style={{ flexDirection: 'row', gap: t.space.sm }}>
                <View style={{ flex: 1 }}>
                  <Input placeholder={tx('web.playRules.min')} keyboardType="number-pad" value={bpmMin} onChangeText={setBpmMin} accessibilityLabel={`${tx('app.dj.tempoBpm')} ${tx('web.playRules.min')}`} />
                </View>
                <View style={{ flex: 1 }}>
                  <Input placeholder={tx('web.playRules.max')} keyboardType="number-pad" value={bpmMax} onChangeText={setBpmMax} accessibilityLabel={`${tx('app.dj.tempoBpm')} ${tx('web.playRules.max')}`} />
                </View>
              </View>
            ) : null}
          </View>

          <View style={section}>
            <Label>{tx('web.dj.transitions')}</Label>
            <View style={chips}>
              {TRANSITIONS.map((x) => (
                <Chip key={x.key} label={x.label} selected={choice.transitions === x.key} onPress={() => update({ transitions: x.key })} />
              ))}
            </View>
            {transitionInfo ? (
              <T variant="small" tone="muted">
                {transitionInfo.hint}
              </T>
            ) : null}
          </View>

          <SettingSection>
            <SettingRow icon="git-merge-outline" label={tx('web.dj.harmonicMixing')} value={choice.harmonic ? tx('app.dj.keyCompatibleNeighbours') : tx('app.dj.anyKey')} toggle={choice.harmonic} onToggle={(v) => update({ harmonic: v })} />
          </SettingSection>
        </>
      ) : null}

      {ai ? (
        <SettingSection>
          <VoiceRow ai={ai} />
        </SettingSection>
      ) : null}

      <Button label={startLabel} icon="disc-outline" size="lg" block onPress={() => void go()} loading={starting} />
    </ScrollView>
  );
}

/** Genre chips shown before "Show all". */
const GENRES_FOLDED = 15;
/** Forms stay readable on wide windows (tablets, the iPhone Duo's inner display): about 75 characters a line. */
const FORM_MAX_WIDTH = 760;
const formMaxWidth = (t: AppTheme) => (t.isTV ? t.s(980) : FORM_MAX_WIDTH);

const TRANSITIONS: { key: DjTransitionPreference; label: string; hint: string }[] = [
  { key: 'auto', get label() { return tx('player.auto'); }, get hint() { return tx('web.dj.picksPerPairOf'); } },
  { key: 'smooth', get label() { return tx('settings.smooth'); }, get hint() { return tx('web.dj.longBlendsAndFilter'); } },
  { key: 'energetic', get label() { return tx('settings.energetic'); }, get hint() { return tx('web.dj.bassSwapsAndEcho'); } },
  { key: 'minimal', get label() { return tx('settings.minimal'); }, get hint() { return tx('web.dj.shortPlainCrossfades'); } },
];

/** One line under "Fine-tune": what is set there, so a closed section still says what it does. */
function fineTuneSummary(c: DjChoice): string {
  const tempo = c.tempo === 'custom' ? tx('app.dj.custom') : DJ_TEMPOS.find((x) => x.key === c.tempo)?.label ?? tx('app.dj.anyTempo');
  return [tempo, TRANSITIONS.find((x) => x.key === c.transitions)?.label, c.harmonic ? tx('web.dj.harmonicMixing') : null].filter(Boolean).join(' · ');
}

/**
 * Prebuilt sets: a row of cards that scrolls sideways on narrow windows and wraps into a grid on wide ones (tablets,
 * the iPhone Duo's inner display). Tapping a card fills in the setup below (so it can be changed before starting);
 * its play button starts it straight away.
 */
function SetGrid({ sets, active, busy, onPick, onPlay, preferFocus }: { sets: DjSet[]; active: string | null; busy: boolean; onPick: (s: DjSet) => void; onPlay: (s: DjSet) => void; preferFocus: boolean }) {
  const t = useTheme();
  const gap = t.space.sm;
  // The setup form's own width (wider on TV), less its padding.
  const avail = Math.min(t.width, formMaxWidth(t)) - t.space.gutter * 2;
  const cols = t.isTV ? 4 : t.wide ? Math.max(3, Math.floor((avail + gap) / (190 + gap))) : 0;
  const width = cols ? (avail - gap * (cols - 1)) / cols : Math.min(176, Math.round(t.width * 0.44));
  const cards = sets.map((s, i) => <SetCard key={s.key} set={s} width={width} active={active === s.key} busy={busy} onPick={onPick} onPlay={onPlay} preferFocus={preferFocus && i === 0} />);
  if (cols) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{cards}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -t.space.gutter }} contentContainerStyle={{ gap, paddingHorizontal: t.space.gutter }}>
      {cards}
    </ScrollView>
  );
}

function SetCard({ set, width, active, busy, onPick, onPlay, preferFocus }: { set: DjSet; width: number; active: boolean; busy: boolean; onPick: (s: DjSet) => void; onPlay: (s: DjSet) => void; preferFocus: boolean }) {
  const t = useTheme();
  const tint = active ? t.colors.primary : t.colors.accent;
  const play = t.isTV ? t.s(40) : 36;
  return (
    <View style={{ width }}>
      <Focusable
        onPress={() => onPick(set)}
        hasTVPreferredFocus={preferFocus}
        ringRadius={t.radius}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={`${set.label}. ${set.description}`}
        accessibilityHint={tx('app.djSets.pickHint')}
        style={{
          minHeight: t.isTV ? t.s(150) : 124,
          padding: t.space.md,
          paddingRight: t.space.md + play,
          gap: t.space.xs,
          borderRadius: t.radius,
          backgroundColor: active ? t.alpha(t.colors.primary, 0.16) : t.colors.surface,
          borderWidth: active ? 2 : 1,
          borderColor: active ? t.colors.primary : t.colors.border,
        }}
      >
        <View style={{ width: t.isTV ? t.s(40) : 34, height: t.isTV ? t.s(40) : 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: t.alpha(tint, 0.18) }}>
          <Icon name={(active ? 'checkmark' : set.icon) as IconName} size={t.isTV ? t.s(22) : 18} color={tint} />
        </View>
        <T weight="700" numberOfLines={2}>
          {set.label}
        </T>
        <T variant="small" tone="muted" numberOfLines={3}>
          {set.description}
        </T>
      </Focusable>
      {/* Its own target (the card's corner), not nested inside the card's. */}
      <Focusable
        onPress={busy ? undefined : () => onPlay(set)}
        ringRadius={999}
        accessibilityRole="button"
        accessibilityState={{ disabled: busy }}
        accessibilityLabel={tx('app.djSets.playSet', { name: set.label })}
        containerStyle={{ position: 'absolute', top: t.space.sm, right: t.space.sm }}
        style={{ width: play, height: play, borderRadius: 999, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary, opacity: busy ? 0.5 : 1 }}
      >
        <Icon name="play" size={t.isTV ? t.s(20) : 17} color={t.colors.primaryText} />
      </Focusable>
    </View>
  );
}

/** Example prompts for "Ask the DJ". */
function examplePrompts(artist: string | null): string[] {
  return [tx('web.dj.example1'), tx('web.dj.example2'), tx('web.dj.example3'), ...(artist ? [tx('web.dj.somethingLike', { artist })] : []), tx('web.dj.example4'), tx('app.dj.exampleDinner')].slice(0, 6);
}

function AskDj({ ai, artist, busy, text, onText: setText, onAsk }: { ai: DjStatus['ai']; artist: string | null; busy: boolean; text: string; onText: (text: string) => void; onAsk: (prompt: string) => void }) {
  const t = useTheme();
  const submit = (p: string) => {
    if (busy || !p.trim()) return;
    onAsk(p);
  };
  return (
    <View style={{ gap: t.space.md, padding: t.space.lg, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.primary, 0.1), borderWidth: 1, borderColor: t.alpha(t.colors.primary, 0.35), marginBottom: t.space.lg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
        <Icon name="sparkles-outline" color={t.colors.primary} size={t.isTV ? t.s(26) : 22} />
        <View style={{ flex: 1 }}>
          <T variant="heading">{tx('app.dj.askTheDj')}</T>
          <T variant="small" tone="muted">
            {ai.llm ? tx('app.dj.describeAMoodEra') : tx('app.dj.describeAGenreDecade')}
          </T>
        </View>
      </View>
      <Input
        icon="chatbubble-ellipses-outline"
        placeholder={tx('web.dj.whatDoYouFeel')}
        value={text}
        onChangeText={setText}
        returnKeyType="go"
        onSubmitEditing={() => submit(text)}
        autoCapitalize="sentences"
        maxLength={300}
        editable={!busy}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {examplePrompts(artist).map((p, i) => (
          <Chip
            key={p}
            label={p}
            icon={artist && p === tx('web.dj.somethingLike', { artist }) ? 'musical-notes-outline' : undefined}
            hasTVPreferredFocus={i === 0}
            onPress={() => {
              setText(p);
              submit(p);
            }}
          />
        ))}
      </View>
      <Button label={busy ? tx('app.dj.buildingYourMix') : tx('app.dj.askTheDj')} icon="sparkles-outline" onPress={() => submit(text)} loading={busy} disabled={!text.trim()} block />
    </View>
  );
}

function VoiceRow({ ai }: { ai: DjStatus['ai'] }) {
  const dj = useDj();
  const how = { rare: tx('app.dj.everyFewTracks'), normal: tx('app.dj.everyOtherTrack'), chatty: tx('app.dj.betweenEveryTrack') }[ai.chattiness] ?? tx('app.dj.betweenTracks');
  return <SettingRow icon="mic-outline" label={tx('web.dj.djVoice')} value={dj.voice ? tx('app.dj.hostTalks', { name: ai.hostName || tx('app.dj.theHost'), how }) : tx('player.off')} toggle={dj.voice} onToggle={dj.setVoice} />;
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <T variant="caption" tone="muted" style={{ textTransform: 'uppercase' }}>
      {children}
    </T>
  );
}

function AnalysisNote({ status }: { status?: { analyzed: number; total: number; running: boolean } }) {
  const t = useTheme();
  if (!status || status.total === 0 || status.analyzed >= status.total) return null;
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'center', padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.warning, 0.12), marginBottom: t.space.lg }}>
      <Icon name="analytics-outline" color={t.colors.warning} size={t.isTV ? t.s(22) : 18} />
      <T variant="small" style={{ flex: 1 }}>
        {tx('app.dj.analysed')} {tx('app.dj.xOfYTracks', { value: status.analyzed.toLocaleString(getLocale()), total: status.total.toLocaleString(getLocale()) })}{status.running ? ` ${tx('app.dj.inProgress')}` : ''}. {tx('app.dj.mixesTighter')}
      </T>
    </View>
  );
}

/* ------------------------------------------------------------------ */
/* Booth                                                               */
/* ------------------------------------------------------------------ */

function Booth() {
  const t = useTheme();
  const dj = useDj();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const status = useQuery('dj:status', (a) => a.djStatus(), { staleMs: 30000 });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Item | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const ai = status.data?.ai?.enabled ? status.data.ai : null;
  const ended = dj.phase === 'ended';
  const upcoming = dj.tracks.slice(dj.currentIndex + 1).map((tr, i) => ({ tr, index: dj.currentIndex + 1 + i }));
  const played = Math.max(0, dj.currentIndex);
  const nextReady = dj.tracks[dj.currentIndex + 1] && dj.currentIndex >= 0;
  const stacked = !t.isTV && !t.wide;
  // Tablets and the Duo's inner display: the decks and controls on the left, Up next beside them. Not phones in
  // landscape (wide enough, but too short: the decks would get about 220 pt).
  const twoColumns = t.expanded && !t.compactHeight;

  const save = async (): Promise<boolean> => {
    setSaving(true);
    setSaveErr(null);
    try {
      setSaved(await dj.saveAsPlaylist(djMixPlaylistName(new Date())));
      return true;
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : tx('app.dj.couldNotSavePlaylist'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Stopping throws the mix away (the setup comes back), so a mix not saved yet can be saved on the way out.
  const stop = () => {
    if (t.isTV || saved || !dj.tracks.length) return dj.stop();
    Alert.alert(tx('app.dj.stopMixTitle'), tx('app.dj.stopMixMessage'), [
      { text: tx('player.cancel'), style: 'cancel' },
      {
        text: tx('app.dj.saveAndStop'),
        onPress: () =>
          void save().then((ok) => {
            if (!ok) return;
            notify(tx('web.dj.savedAsAPlaylist'));
            dj.stop();
          }),
      },
      { text: tx('settings.downloadRules.stop'), style: 'destructive', onPress: dj.stop },
    ], { cancelable: true });
  };

  const deck = (
    <>
      <View style={{ flexDirection: stacked ? 'column' : 'row', gap: t.space.md }}>
        <DeckCard deck={dj.decks.A} />
        <DeckCard deck={dj.decks.B} />
      </View>

      {dj.hostLine ? <HostBubble name={dj.hostName} text={dj.hostLine.text} /> : null}

      <Crossfader value={dj.crossfader} mixing={dj.mixing} />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
        {!ended ? (
          <>
            <Button label={dj.phase === 'paused' ? tx('common.resume') : tx('player.pause')} icon={dj.phase === 'paused' ? 'play' : 'pause'} onPress={dj.toggle} hasTVPreferredFocus />
            <Button label={tx('web.dj.mixNow')} icon="git-merge-outline" variant="secondary" onPress={dj.mixNow} disabled={!nextReady || dj.mixing} />
            {ai ? <LoveButton /> : null}
            <Button label={tx('web.dj.skipNext')} icon="play-skip-forward-outline" variant="secondary" onPress={dj.skipNext} disabled={!upcoming.length} />
            <Button label={tx('settings.downloadRules.stop')} icon="stop" variant="secondary" onPress={stop} />
          </>
        ) : (
          <Button label={tx('app.dj.newMix')} icon="disc-outline" onPress={dj.stop} hasTVPreferredFocus />
        )}
        <Button label={saved ? tx('settings.profiles.saved') : tx('settings.listenbrainz.saveAsPlaylist')} icon={saved ? 'checkmark' : 'list-outline'} variant="secondary" onPress={() => void save()} loading={saving} disabled={!dj.tracks.length || !!saved} />
        {saved ? <Button label={tx('app.dj.openPlaylist')} icon="open-outline" variant="ghost" onPress={() => openItem(saved)} /> : null}
      </View>
      {ai && !ended ? (
        <SettingSection>
          <VoiceRow ai={ai} />
        </SettingSection>
      ) : null}
      {saveErr ? (
        <T tone="danger" variant="small">
          {saveErr}
        </T>
      ) : null}
      {ended ? (
        <T tone="muted">{tx('app.dj.thatsTheEndOf')}</T>
      ) : null}
    </>
  );

  const upNext = (
    <View style={{ gap: t.space.sm }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: t.space.sm }}>
        <T variant="heading">{tx('item.upNext')}</T>
        <T variant="small" tone="muted">
          {played ? `${tx('app.dj.played', { played })} ` : ''}
          {tx('app.dj.queued', { value: upcoming.length })}{dj.toppingUp ? ` ${tx('app.dj.findingMore')}` : ''}
        </T>
      </View>
      {upcoming.length ? (
        upcoming.map(({ tr, index }, i) => <QueueRow key={`${tr.item.id}-${index}`} tr={tr} first={i === 0} />)
      ) : (
        <T tone="muted" variant="small">
          {dj.continuous ? tx('app.dj.pickingTheNextTracks') : tx('app.dj.noMoreTracksIn')}
        </T>
      )}
    </View>
  );

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, gap: t.space.lg, paddingTop: t.space.sm }}>
      {dj.summary || dj.prompt ? <AskedFor prompt={dj.prompt} summary={dj.summary} understoodBy={dj.understoodBy} /> : null}
      <AnalysisNote status={status.data} />
      {dj.error ? (
        <T tone="warning" variant="small" weight="600">
          {dj.error}
        </T>
      ) : null}
      {dj.relaxed ? (
        <T variant="small" tone="muted" accessibilityLiveRegion="polite">
          {tx('app.djSets.relaxed')}
        </T>
      ) : null}

      {dj.phase === 'loading' && dj.currentIndex < 0 ? (
        <View style={{ gap: t.space.sm }}>
          <T weight="700">{dj.tracks.length ? tx('app.dj.cueingTheFirstTrack') : tx('app.dj.buildingYourMix')}</T>
          <ProgressBar value={0} indeterminate />
        </View>
      ) : null}

      {twoColumns ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space.xl }}>
          <View style={{ flex: 3, gap: t.space.lg }}>{deck}</View>
          <View style={{ flex: 2 }}>{upNext}</View>
        </View>
      ) : (
        <>
          {deck}
          {upNext}
        </>
      )}
    </ScrollView>
  );
}

function AskedFor({ prompt, summary, understoodBy }: { prompt: string | null; summary: string | null; understoodBy: 'llm' | 'rules' | null }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space.sm, alignItems: 'flex-start', padding: t.space.md, borderRadius: t.radius, backgroundColor: t.alpha(t.colors.primary, 0.1) }}>
      <Icon name="sparkles-outline" color={t.colors.primary} size={t.isTV ? t.s(22) : 18} />
      <View style={{ flex: 1, gap: 2 }}>
        <T weight="700">{tx('app.dj.youAskedFor')} {summary ?? prompt}</T>
        <T variant="small" tone="muted">
          {[summary && prompt ? `“${prompt}”` : null, understoodBy === 'llm' ? tx('app.dj.understoodByAi') : understoodBy === 'rules' ? tx('app.dj.understoodByBuiltIn') : null].filter(Boolean).join(' · ')}
        </T>
      </View>
    </View>
  );
}

/** Subtitle bubble for the host line being spoken. */
function HostBubble({ name, text }: { name: string | null; text: string }) {
  const t = useTheme();
  const anim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    anim.setValue(0);
    Animated.timing(anim, { toValue: 1, duration: 250, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [text, anim]);
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      style={{
        opacity: anim,
        transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
        flexDirection: 'row',
        gap: t.space.sm,
        alignItems: 'flex-start',
        padding: t.space.md,
        borderRadius: t.radius * 1.5,
        borderTopLeftRadius: 4,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: t.alpha(t.colors.accent, 0.5),
      }}
    >
      <Icon name="mic" color={t.colors.accent} size={t.isTV ? t.s(22) : 18} />
      <View style={{ flex: 1, gap: 2 }}>
        <T variant="caption" color={t.colors.accent} style={{ textTransform: 'uppercase' }}>
          {name || tx('home.yourDj')}
        </T>
        <T style={{ fontStyle: 'italic' }}>{text}</T>
      </View>
    </Animated.View>
  );
}

/** ♥ Love the audible track: AI DJ feedback (also favourites it on the server). */
function LoveButton() {
  const dj = useDj();
  const [loved, setLoved] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const pulse = useRef(new Animated.Value(1)).current;
  const id = dj.audibleItemId;
  const isLoved = !!id && loved.has(id);
  useEffect(() => setErr(false), [id]);
  const press = async () => {
    if (!id || isLoved || busy) return;
    setBusy(true);
    setErr(false);
    try {
      const done = await dj.love();
      if (done) {
        setLoved((s) => new Set(s).add(done));
        // No haptics module in this app: confirm with a quick pulse instead.
        pulse.setValue(1.25);
        Animated.spring(pulse, { toValue: 1, friction: 3, tension: 120, useNativeDriver: true }).start();
      }
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Animated.View style={{ transform: [{ scale: pulse }] }}>
      <Button
        label={isLoved ? tx('app.dj.loved') : err ? tx('web.discover.tryAgain') : tx('web.dj.love')}
        icon={isLoved ? 'heart' : 'heart-outline'}
        variant={isLoved ? 'danger' : 'secondary'}
        onPress={() => void press()}
        loading={busy}
        disabled={!id}
        accessibilityLabel={isLoved ? tx('app.dj.lovedThisTrack') : tx('app.dj.loveThisTrack')}
      />
    </Animated.View>
  );
}

function DeckCard({ deck }: { deck: DeckView }) {
  const t = useTheme();
  const tr = deck.track;
  const it = tr?.item;
  const cover = useDownloads().artwork(it);
  const a = tr?.analysis;
  const art = t.isTV ? t.s(120) : 72;
  const live = deck.role === 'live';
  const progress = deck.durationMs ? deck.positionMs / deck.durationMs : 0;
  const marker = deck.mixOutMs != null && deck.durationMs ? deck.mixOutMs / deck.durationMs : null;
  const bpmNow = a?.bpm ? a.bpm * deck.rate : null;
  return (
    <View
      style={{
        flex: 1,
        borderRadius: t.radius,
        padding: t.space.md,
        gap: t.space.sm,
        backgroundColor: t.colors.surface,
        borderWidth: live ? 2 : 1,
        borderColor: live ? t.colors.primary : t.colors.border,
        opacity: tr ? 1 : 0.6,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <T variant="caption" tone="muted">
          {tx('app.dj.deck', { id: deck.id })}
        </T>
        <Badge label={live ? (deck.playing ? tx('app.dj.deckLive') : tx('app.dj.deckPaused')) : deck.loading ? tx('app.dj.deckLoading') : tr ? tx('app.dj.deckCued') : tx('app.dj.deckEmpty')} tone={live ? 'primary' : 'muted'} />
      </View>
      <View style={{ flexDirection: 'row', gap: t.space.md, alignItems: 'center' }}>
        <View style={{ width: art, height: art, borderRadius: t.radius / 1.5, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
          {cover ? <Img path={cover} width={art} style={{ width: '100%', height: '100%' }} /> : <Icon name="disc-outline" size={art / 2.5} color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="700" numberOfLines={1}>
            {it?.title ?? '—'}
          </T>
          <T variant="small" tone="muted" numberOfLines={1}>
            {it ? it.grandparentTitle ?? it.parentTitle ?? '' : tx('app.dj.waitingForTheNext')}
          </T>
          <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap', marginTop: 2 }}>
            {bpmNow ? <Badge label={`${djBpm(bpmNow)}${Math.abs(deck.rate - 1) > 0.002 ? ` (${djDecimal(deck.rate - 1, { percent: true, signed: true })})` : ''}`} /> : null}
            {a?.camelot ? <Badge label={a.camelot} /> : null}
          </View>
        </View>
      </View>
      {a ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm }}>
          <T variant="caption" tone="muted" style={{ width: t.isTV ? t.s(70) : 52 }}>
            {tx('app.dj.energy')}
          </T>
          <ProgressBar value={a.energy} color={t.colors.accent} track={t.alpha(t.colors.text, 0.1)} style={{ flex: 1 }} />
        </View>
      ) : null}
      <View style={{ gap: 4 }}>
        <View>
          <ProgressBar value={progress} track={t.alpha(t.colors.text, 0.12)} height={t.isTV ? t.s(6) : 4} />
          {marker != null ? (
            <View pointerEvents="none" style={{ position: 'absolute', left: `${Math.min(1, marker) * 100}%`, top: -3, bottom: -3, width: 2, backgroundColor: t.colors.warning }} />
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <T variant="caption" tone="muted">
            {tr ? formatClock(deck.positionMs) : ''}
          </T>
          <T variant="caption" tone="muted">
            {deck.mixOutMs != null && live ? tx('app.dj.mixAt', { value: formatClock(deck.mixOutMs) }) : deck.durationMs ? formatClock(deck.durationMs) : ''}
          </T>
        </View>
      </View>
    </View>
  );
}

function Crossfader({ value, mixing }: { value: number; mixing: boolean }) {
  const t = useTheme();
  const [w, setW] = useState(0);
  const anim = useRef(new Animated.Value(value)).current;
  useEffect(() => {
    Animated.timing(anim, { toValue: value, duration: 260, easing: Easing.linear, useNativeDriver: true }).start();
  }, [value, anim]);
  const knob = t.isTV ? t.s(36) : 26;
  const h = t.isTV ? t.s(8) : 6;
  return (
    <View style={{ gap: t.space.xs }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T variant="caption" tone={value < 0.5 ? 'primary' : 'muted'}>
          A
        </T>
        <T variant="caption" tone={mixing ? 'accent' : 'muted'} style={{ textTransform: 'uppercase' }}>
          {mixing ? tx('app.dj.mixing') : tx('app.dj.crossfader')}
        </T>
        <T variant="caption" tone={value >= 0.5 ? 'primary' : 'muted'}>
          B
        </T>
      </View>
      <View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ height: knob, justifyContent: 'center' }}>
        <View style={{ height: h, borderRadius: h, backgroundColor: t.alpha(t.colors.text, 0.12) }} />
        <View style={{ position: 'absolute', left: '50%', width: 2, height: knob * 0.7, backgroundColor: t.alpha(t.colors.text, 0.25) }} />
        <Animated.View
          style={{
            position: 'absolute',
            left: 0,
            width: knob * 1.6,
            height: knob,
            borderRadius: t.radius / 2,
            backgroundColor: mixing ? t.colors.accent : t.colors.primary,
            transform: [{ translateX: anim.interpolate({ inputRange: [0, 1], outputRange: [0, Math.max(0, w - knob * 1.6)] }) }],
          }}
        />
      </View>
    </View>
  );
}

const STYLE_ICON: Record<DjTransition['style'], IconName> = { blend: 'git-merge-outline', fade: 'swap-horizontal-outline', cut: 'cut-outline' };
const PHRASE_LABEL: Record<DjPhraseType, string> = {
  get intro() { return tx('app.dj.phrase.intro'); }, get verse() { return tx('app.dj.phrase.verse'); }, get buildup() { return tx('app.dj.phrase.buildup'); },
  get drop() { return tx('app.dj.phrase.drop'); }, get breakdown() { return tx('app.dj.phrase.breakdown'); }, get outro() { return tx('app.dj.phrase.outro'); },
};
const KEY_LABEL: Record<DjTransition['keyMatch'], string | null> = { get perfect() { return tx('web.dj.sameKey'); }, get compatible() { return tx('app.dj.keyMatch'); }, get energy() { return tx('web.dj.energyBoost'); }, get clash() { return tx('app.dj.keyClash'); }, unknown: null };

function QueueRow({ tr, first }: { tr: DjMixTrack; first: boolean }) {
  const t = useTheme();
  const it = tr.item;
  const cover = useDownloads().artwork(it);
  const x = tr.transition;
  const size = t.isTV ? t.s(52) : 44;
  return (
    <Focusable
      onPress={() => openItem(it)}
      focusScale={t.isTV ? 1.02 : 1}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: first ? t.alpha(t.colors.primary, 0.08) : 'transparent' }}
    >
      <View style={{ width: size, height: size, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}>
        {cover ? <Img path={cover} width={size} style={{ width: '100%', height: '100%' }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <T weight="600" numberOfLines={1}>
          {it.title}
        </T>
        <T variant="small" tone="muted" numberOfLines={1}>
          {[it.grandparentTitle ?? it.parentTitle, tr.analysis?.bpm ? tx('app.dj.bpmValue', { value: Math.round(tr.analysis.bpm) }) : null, tr.analysis?.camelot].filter(Boolean).join(' · ')}
        </T>
        {x ? (
          <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
            <Badge icon={STYLE_ICON[x.style]} label={automixLabel(x)} tone={x.style === 'blend' ? 'primary' : 'muted'} />
            {x.phraseAligned && x.outPhrase && x.inPhrase ? <Badge label={`${PHRASE_LABEL[x.outPhrase] ?? x.outPhrase} → ${PHRASE_LABEL[x.inPhrase] ?? x.inPhrase}`} /> : null}
            {KEY_LABEL[x.keyMatch] ? <Badge label={KEY_LABEL[x.keyMatch]!} tone={x.keyMatch === 'clash' ? 'danger' : x.keyMatch === 'perfect' || x.keyMatch === 'compatible' ? 'success' : 'muted'} /> : null}
            {x.bpmDelta != null ? <Badge label={djBpm(x.bpmDelta, true)} /> : null}
            {x.crossfadeMs >= 1000 ? <Badge label={tx('app.dj.sMix', { value: Math.round(x.crossfadeMs / 1000) })} /> : null}
          </View>
        ) : null}
      </View>
      <T variant="small" tone="muted">
        {it.durationMs ? formatClock(it.durationMs) : ''}
      </T>
    </Focusable>
  );
}

function Badge({ label, icon, tone = 'muted' }: { label: string; icon?: IconName; tone?: 'muted' | 'primary' | 'success' | 'danger' }) {
  const t = useTheme();
  const color = { muted: t.colors.textMuted, primary: t.colors.primary, success: t.colors.success, danger: t.colors.danger }[tone];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: t.isTV ? t.s(8) : 6, paddingVertical: 2, borderRadius: 999, backgroundColor: t.alpha(color, 0.14) }}>
      {icon ? <Icon name={icon} size={t.isTV ? t.s(14) : 11} color={color} /> : null}
      <T variant="caption" color={color} style={{ letterSpacing: 0.2 }}>
        {label}
      </T>
    </View>
  );
}
