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
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DjEnergyCurve, DjMixRequest, DjMixTrack, DjStatus, DjTransition, Item } from '@/api/types';
import { useQuery } from '@/api/useQuery';
import { Button } from '@/components/Button';
import { Chip } from '@/components/Chip';
import { Icon, type IconName } from '@/components/Icon';
import { Img } from '@/components/Img';
import { Input } from '@/components/Input';
import { ProgressBar } from '@/components/ProgressBar';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { Focusable } from '@/components/Focusable';
import { automixLabel } from '@/player/automix';
import { useAdvancedDj, useDj, type DeckView } from '@/state/dj';
import { useMusic } from '@/state/music';
import { useApi } from '@/state/session';
import { useTheme } from '@/theme';
import { useTVRemote } from '@/tv';
import { formatClock } from '@/utils/format';
import { openItem } from '@/utils/nav';
import { t as tx } from '@/i18n';

const CURVES: { key: DjEnergyCurve; label: string; icon: IconName; description: string }[] = [
  { key: 'steady', get label() { return tx('web.dj.steady'); }, icon: 'remove-outline', get description() { return tx('app.dj.keepsTheEnergyLevel'); } },
  { key: 'build', get label() { return tx('web.dj.build'); }, icon: 'trending-up-outline', get description() { return tx('app.dj.startsRelaxedAndClimbs'); } },
  { key: 'peak', get label() { return tx('app.dj.peak'); }, icon: 'triangle-outline', get description() { return tx('app.dj.warmsUpPeaksIn'); } },
  { key: 'wave', get label() { return tx('app.dj.wave'); }, icon: 'pulse-outline', get description() { return tx('app.dj.rollsBetweenHighsAnd'); } },
  { key: 'chill', get label() { return tx('web.dj.chill'); }, icon: 'cafe-outline', get description() { return tx('app.dj.lowKeyMellowTracks'); } },
];

type Length = 30 | 60 | 90 | 'continuous';
const LENGTHS: { key: Length; label: string }[] = [
  { key: 30, get label() { return tx('web.dj.30Min'); } },
  { key: 60, get label() { return tx('app.dj.60Min'); } },
  { key: 90, get label() { return tx('web.dj.90Min'); } },
  { key: 'continuous', get label() { return tx('app.dj.continuous'); } },
];

const BPM_PRESETS: { key: string; label: string; min?: number; max?: number }[] = [
  { key: 'any', get label() { return tx('app.dj.anyTempo'); } },
  { key: 'slow', label: '< 100', max: 100 },
  { key: 'mid', label: '100–120', min: 100, max: 120 },
  { key: 'house', label: '120–130', min: 120, max: 130 },
  { key: 'fast', label: '130+', min: 130 },
];

type SeedKind = 'anything' | 'item' | 'current' | 'favourites';

export default function DjScreen() {
  const dj = useDj();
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
      {showBooth ? <Booth /> : <Setup />}
    </Screen>
  );
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

function Setup() {
  const t = useTheme();
  const api = useApi();
  const dj = useDj();
  const music = useMusic();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ seed?: string; seedTitle?: string; seedType?: string }>();
  const currentTrack = music.current?.type === 'track' ? music.current : null;
  const [seed, setSeed] = useState<SeedKind>(params.seed ? 'item' : 'anything');
  const [genres, setGenres] = useState<string[]>([]);
  const [genreText, setGenreText] = useState('');
  const [curve, setCurve] = useState<DjEnergyCurve>('steady');
  const [length, setLength] = useState<Length>(60);
  const [harmonic, setHarmonic] = useState(true);
  const [bpm, setBpm] = useState('any');
  const [bpmMin, setBpmMin] = useState('');
  const [bpmMax, setBpmMax] = useState('');
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** Which button the last attempt came from (errors show next to it). */
  const [via, setVia] = useState<'ask' | 'build'>('build');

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
  const hasGenres = !!genreList.data?.length;
  // Older servers have no `ai` block: treat as off. The AI DJ (prompt, spoken host) is part of the opt-in
  // Advanced DJ: without it this screen never talks to the language model or a speech service.
  const advancedDj = useAdvancedDj();
  const ai = advancedDj && status.data?.ai?.enabled ? status.data.ai : null;
  const playingArtist = music.playing && currentTrack ? currentTrack.grandparentTitle ?? currentTrack.parentTitle ?? null : null;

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

  const go = async () => {
    setVia('build');
    setErr(null);
    setStarting(true);
    try {
      const req: DjMixRequest = { curve, harmonic };
      if (seed === 'item' && params.seed) req.seedItemId = params.seed;
      if (seed === 'current' && currentTrack) req.seedItemId = currentTrack.id;
      if (seed === 'favourites') {
        req.preferFavorites = true;
        const fav = await api.items({ type: 'track', favorite: true, sort: 'random', limit: 1 }).catch(() => null);
        if (fav?.items[0]) req.seedItemId = fav.items[0].id;
      }
      const g = hasGenres ? genres : genreText.split(',').map((x) => x.trim()).filter(Boolean);
      if (g.length) req.genres = g;
      const preset = BPM_PRESETS.find((p) => p.key === bpm);
      const min = bpm === 'custom' ? Number(bpmMin) || undefined : preset?.min;
      const max = bpm === 'custom' ? Number(bpmMax) || undefined : preset?.max;
      if (min) req.bpmMin = min;
      if (max) req.bpmMax = max;
      if (length !== 'continuous') req.durationMin = length;
      await dj.start(req, { continuous: length === 'continuous', ai });
    } catch (e) {
      setErr(e instanceof Error ? e.message : tx('app.dj.couldNotStart'));
    } finally {
      setStarting(false);
    }
  };

  const seedOptions: { key: SeedKind; label: string; icon: IconName }[] = [
    ...(params.seed ? [{ key: 'item' as const, label: params.seedTitle ?? tx('app.dj.thisItem'), icon: 'disc-outline' as IconName }] : []),
    ...(currentTrack ? [{ key: 'current' as const, label: tx('app.dj.nowPlaying', { title: currentTrack.title }), icon: 'musical-note-outline' as IconName }] : []),
    { key: 'favourites', label: tx('app.dj.myFavourites'), icon: 'heart-outline' },
    { key: 'anything', label: tx('app.dj.surpriseMe'), icon: 'shuffle-outline' },
  ];
  const curveInfo = CURVES.find((c) => c.key === curve)!;
  const section = { marginBottom: t.space.lg, gap: t.space.sm } as const;
  const chips = { flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm } as const;

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: insets.bottom + t.space.xxl * 2, paddingTop: t.space.sm, maxWidth: t.isTV ? t.s(980) : undefined }}>
      {ai ? <AskDj ai={ai} artist={playingArtist} busy={starting || dj.phase === 'loading'} onAsk={(p) => void ask(p)} /> : null}

      {ai && via === 'ask' && (err || dj.error) ? (
        <T tone="danger" weight="600" style={{ marginBottom: t.space.md }}>
          {err ?? dj.error}
        </T>
      ) : null}

      <AnalysisNote status={status.data} />

      {ai ? (
        <T variant="heading" style={{ marginBottom: t.space.md }}>
          {tx('app.dj.orBuildItYourself')}
        </T>
      ) : null}

      <View style={section}>
        <Label>{tx('web.dj.startFrom')}</Label>
        <View style={chips}>
          {seedOptions.map((o, i) => (
            <Chip key={o.key} label={o.label} icon={o.icon} selected={seed === o.key} onPress={() => setSeed(o.key)} hasTVPreferredFocus={!ai && i === 0} />
          ))}
        </View>
      </View>

      <View style={section}>
        <Label>{tx('roulette.genres')} {genres.length ? tx('app.dj.selected', { genres: genres.length }) : tx('web.match.any')}</Label>
        {hasGenres ? (
          <View style={chips}>
            {genreList.data!.map((g) => (
              <Chip key={g} label={g} selected={genres.includes(g)} onPress={() => setGenres((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]))} />
            ))}
            {genres.length ? <Chip label={tx('admin.users.clear')} icon="close" onPress={() => setGenres([])} /> : null}
          </View>
        ) : (
          <Input icon="pricetags-outline" placeholder={tx('app.dj.eGHouseDisco')} value={genreText} onChangeText={setGenreText} autoCapitalize="words" />
        )}
      </View>

      <View style={section}>
        <Label>{tx('web.dj.energyCurve')}</Label>
        <View style={chips}>
          {CURVES.map((c) => (
            <Chip key={c.key} label={c.label} icon={c.icon} selected={curve === c.key} onPress={() => setCurve(c.key)} />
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
            <Chip key={String(l.key)} label={l.label} icon={l.key === 'continuous' ? 'infinite-outline' : 'time-outline'} selected={length === l.key} onPress={() => setLength(l.key)} />
          ))}
        </View>
        {length === 'continuous' ? (
          <T variant="small" tone="muted">
            {tx('app.dj.keepsPickingTheNext')}
          </T>
        ) : null}
      </View>

      <View style={section}>
        <Label>{tx('app.dj.tempoBpm')}</Label>
        <View style={chips}>
          {BPM_PRESETS.map((p) => (
            <Chip key={p.key} label={p.label} selected={bpm === p.key} onPress={() => setBpm(p.key)} />
          ))}
          {!t.isTV ? <Chip label={tx('app.dj.custom')} icon="create-outline" selected={bpm === 'custom'} onPress={() => setBpm('custom')} /> : null}
        </View>
        {bpm === 'custom' && !t.isTV ? (
          <View style={{ flexDirection: 'row', gap: t.space.sm }}>
            <View style={{ flex: 1 }}>
              <Input placeholder={tx('web.playRules.min')} keyboardType="number-pad" value={bpmMin} onChangeText={setBpmMin} />
            </View>
            <View style={{ flex: 1 }}>
              <Input placeholder={tx('web.playRules.max')} keyboardType="number-pad" value={bpmMax} onChangeText={setBpmMax} />
            </View>
          </View>
        ) : null}
      </View>

      <SettingSection>
        <SettingRow icon="git-merge-outline" label={tx('web.dj.harmonicMixing')} value={harmonic ? tx('app.dj.keyCompatibleNeighbours') : tx('app.dj.anyKey')} toggle={harmonic} onToggle={setHarmonic} />
        {ai ? <VoiceRow ai={ai} /> : null}
      </SettingSection>

      {(!ai || via === 'build') && (err || dj.error) ? (
        <T tone="danger" weight="600" style={{ marginBottom: t.space.md }}>
          {err ?? dj.error}
        </T>
      ) : null}
      <Button label={dj.phase === 'loading' || starting ? tx('app.dj.buildingYourMix') : tx('app.dj.startDjMix')} icon="disc-outline" size="lg" block onPress={() => void go()} loading={starting} />
    </ScrollView>
  );
}

/** Example prompts for "Ask the DJ". */
function examplePrompts(artist: string | null): string[] {
  return [tx('web.dj.example1'), tx('web.dj.example2'), tx('web.dj.example3'), ...(artist ? [tx('web.dj.somethingLike', { artist })] : []), tx('web.dj.example4'), tx('app.dj.exampleDinner')].slice(0, 6);
}

function AskDj({ ai, artist, busy, onAsk }: { ai: DjStatus['ai']; artist: string | null; busy: boolean; onAsk: (prompt: string) => void }) {
  const t = useTheme();
  const [text, setText] = useState('');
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
        {tx('app.dj.analysed')} {tx('app.dj.xOfYTracks', { value: status.analyzed.toLocaleString(), total: status.total.toLocaleString() })}{status.running ? ` ${tx('app.dj.inProgress')}` : ''}. {tx('app.dj.mixesTighter')}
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
  const insets = useSafeAreaInsets();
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

  const save = async () => {
    setSaving(true);
    setSaveErr(null);
    try {
      const d = new Date();
      const pl = await dj.saveAsPlaylist(`DJ mix · ${d.toLocaleDateString()} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`);
      setSaved(pl);
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : tx('app.dj.couldNotSavePlaylist'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: insets.bottom + t.space.xxl * 2, gap: t.space.lg, paddingTop: t.space.sm }}>
      {dj.summary || dj.prompt ? <AskedFor prompt={dj.prompt} summary={dj.summary} understoodBy={dj.understoodBy} /> : null}
      <AnalysisNote status={status.data} />
      {dj.error ? (
        <T tone="warning" variant="small" weight="600">
          {dj.error}
        </T>
      ) : null}

      {dj.phase === 'loading' && dj.currentIndex < 0 ? (
        <View style={{ gap: t.space.sm }}>
          <T weight="700">{dj.tracks.length ? tx('app.dj.cueingTheFirstTrack') : tx('app.dj.buildingYourMix')}</T>
          <ProgressBar value={0} indeterminate />
        </View>
      ) : null}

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
            <Button label={tx('settings.downloadRules.stop')} icon="stop" variant="secondary" onPress={dj.stop} />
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

      <View style={{ gap: t.space.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.space.sm }}>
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
          {it && (it.posterUrl || it.thumbUrl) ? <Img path={it.posterUrl ?? it.thumbUrl} width={art} style={{ width: '100%', height: '100%' }} /> : <Icon name="disc-outline" size={art / 2.5} color={t.colors.textMuted} />}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <T weight="700" numberOfLines={1}>
            {it?.title ?? '—'}
          </T>
          <T variant="small" tone="muted" numberOfLines={1}>
            {it ? it.grandparentTitle ?? it.parentTitle ?? '' : tx('app.dj.waitingForTheNext')}
          </T>
          <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap', marginTop: 2 }}>
            {bpmNow ? <Badge label={`${bpmNow.toFixed(1)} BPM${Math.abs(deck.rate - 1) > 0.002 ? ` (${deck.rate > 1 ? '+' : ''}${((deck.rate - 1) * 100).toFixed(1)}%)` : ''}`} /> : null}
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
        <T variant="caption" tone={mixing ? 'accent' : 'muted'}>
          {mixing ? 'MIXING' : 'CROSSFADER'}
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
const FX_LABEL: Record<NonNullable<DjTransition['fx']>, string | null> = { get bassSwap() { return tx('app.dj.bassSwap'); }, get filter() { return tx('app.dj.filterFade'); }, get echo() { return tx('app.dj.echoOut'); }, none: null };
const KEY_LABEL: Record<DjTransition['keyMatch'], string | null> = { get perfect() { return tx('web.dj.sameKey'); }, get compatible() { return tx('app.dj.keyMatch'); }, get energy() { return tx('web.dj.energyBoost'); }, get clash() { return tx('app.dj.keyClash'); }, unknown: null };

function QueueRow({ tr, first }: { tr: DjMixTrack; first: boolean }) {
  const t = useTheme();
  const it = tr.item;
  const x = tr.transition;
  const size = t.isTV ? t.s(52) : 44;
  return (
    <Focusable
      onPress={() => openItem(it)}
      focusScale={t.isTV ? 1.02 : 1}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.md, padding: t.space.sm, borderRadius: t.radius, backgroundColor: first ? t.alpha(t.colors.primary, 0.08) : 'transparent' }}
    >
      <View style={{ width: size, height: size, borderRadius: 6, overflow: 'hidden', backgroundColor: t.colors.surfaceAlt }}>
        {it.posterUrl || it.thumbUrl ? <Img path={it.posterUrl ?? it.thumbUrl} width={size} style={{ width: '100%', height: '100%' }} /> : null}
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <T weight="600" numberOfLines={1}>
          {it.title}
        </T>
        <T variant="small" tone="muted" numberOfLines={1}>
          {[it.grandparentTitle ?? it.parentTitle, tr.analysis?.bpm ? `${Math.round(tr.analysis.bpm)} BPM` : null, tr.analysis?.camelot].filter(Boolean).join(' · ')}
        </T>
        {x ? (
          <View style={{ flexDirection: 'row', gap: t.space.xs, flexWrap: 'wrap' }}>
            <Badge icon={STYLE_ICON[x.style]} label={FX_LABEL[x.fx ?? 'none'] ?? automixLabel(x)} tone={x.style === 'blend' ? 'primary' : 'muted'} />
            {x.phraseAligned && x.outPhrase && x.inPhrase ? <Badge label={`${x.outPhrase} → ${x.inPhrase}`} /> : null}
            {KEY_LABEL[x.keyMatch] ? <Badge label={KEY_LABEL[x.keyMatch]!} tone={x.keyMatch === 'clash' ? 'danger' : x.keyMatch === 'perfect' || x.keyMatch === 'compatible' ? 'success' : 'muted'} /> : null}
            {x.bpmDelta != null ? <Badge label={`${x.bpmDelta > 0 ? '+' : ''}${x.bpmDelta.toFixed(1)} BPM`} /> : null}
            {x.crossfadeMs > 0 && x.style !== 'cut' ? <Badge label={tx('app.dj.sMix', { value: Math.round(x.crossfadeMs / 1000) })} /> : null}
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
