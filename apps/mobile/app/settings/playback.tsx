import React, { useState } from 'react';
import { View } from 'react-native';
import { QUALITY_OPTIONS } from '@/api/profiles';
import type { DjTransitionPreference, HostChattiness, RadioHostPrefs, UserPreferences, YourDjCommentary } from '@/api/types';
import { OptionSheet } from '@/components/OptionSheet';
import { Screen, ScreenHeader } from '@/components/Screen';
import { SettingRow, SettingSection } from '@/components/SettingRow';
import { T } from '@/components/Text';
import { Input } from '@/components/Input';
import { KeyboardAwareScrollView } from '@/components/KeyboardAware';
import { showError } from '@/admin/ui';
import { useCapabilities, useSession } from '@/state/session';
import { useTheme } from '@/theme';
import { languageName } from '@/utils/format';
import { LIP_SYNC_OPTIONS, formatDelay } from '@/api/audio';
import { deviceInfoSync } from '@/api/device';
import { setTrickplayMode, useTrickplayMode, type TrickplayMode } from '@/player/Trickplay';
import { AUTOMIX_DEFAULT } from '@/player/automix';
import { EnforcedChips, PlayRulesSheet, useEnforcedRules, useRulePresets } from '@/components/PlayRulesSheet';
import { rulesSummary } from '@/player/djRules';
import { DEVICE_VOICE, radioHostPrefs, wantsDeviceVoice, withHostPatch } from '@/player/radioHost';
import { yourDjCommentary } from '@/player/yourDj';
import { useMusic } from '@/state/music';
import { EXTERNAL_PLAYERS, externalPlayerLabel } from '@/player/external';
import { externalPlayerSupported, frameRateMatchingSupported, playerEngineSupported, setExternalPlayer, setLiveDecode, setMatchFrameRate, setDisplayMode, setPlayerEngine, useDisplayMode, useExternalPlayer, useLiveDecode, useMatchFrameRate, usePlayerEngine } from '@/player/deviceSettings';
import { mpvAvailable } from '../../modules/mediamax-player';
import { MediaMaxMedia } from '../../modules/mediamax-media';
import { shouldAutoSkip, type SkipType } from '@/player/playerPrefs';
import { router } from 'expo-router';
import { t as tr } from '@/i18n';
import { useStackBottomSpace } from '@/components/StackSpace';
import { STORE_BUILD } from '@/storeBuild';

const ENGINE_LABEL = { get auto() { return tr('settings.automatic'); }, exo: 'ExoPlayer', mpv: 'mpv' } as const;
const HWDEC_LABEL = { get 'auto-safe'() { return tr('app.playback.automaticSafe'); }, get 'hw-copy'() { return tr('app.playback.hardwareCopy'); }, get 'hw-direct'() { return tr('app.playback.hardwareDirect'); }, get sw() { return tr('app.playback.software'); } } as const;

const TRICKPLAY_MODES: { key: TrickplayMode; label: string; description: string }[] = [
  { key: 'always', get label() { return tr('settings.subtitles.always'); }, get description() { return tr('app.playback.loadPreviewImagesWhen'); } },
  { key: 'saver', get label() { return tr('app.playback.dataSaver'); }, get description() { return tr('app.playback.onlyLoadPreviewsOnce'); } },
  { key: 'off', get label() { return tr('player.off'); }, get description() { return tr('app.playback.noPreviewImagesOn'); } },
];

const SKIP_SEGMENTS: [SkipType, () => string][] = [
  ['intro', () => tr('app.playback.skipIntrosAutomatically')],
  ['recap', () => tr('app.playback.skipRecapsAutomatically')],
  ['commercial', () => tr('app.playback.skipAdBreaksAutomatically')],
  ['preview', () => tr('app.playback.skipPreviewsAutomatically')],
  ['credits', () => tr('app.playback.skipEndCreditsAutomatically')],
];

/** Music player choices (web pages/Settings.tsx, music section). */
const NP_VIEWS: { key: NonNullable<UserPreferences['nowPlayingView']>; label: () => string }[] = [
  { key: 'cover', label: () => tr('settings.cover') },
  { key: 'lyrics', label: () => tr('settings.lyrics') },
  { key: 'visualizer', label: () => tr('settings.visualiser') },
  { key: 'karaoke', label: () => tr('settings.karaoke') },
];
const VIS_STYLES: { key: NonNullable<UserPreferences['visualizerStyle']>; label: () => string }[] = [
  { key: 'ring', label: () => tr('settings.coverRing') },
  { key: 'bars', label: () => tr('settings.bars') },
  { key: 'wave', label: () => tr('settings.waveform') },
  { key: 'particles', label: () => tr('settings.starfield') },
  { key: 'ambient', label: () => tr('settings.ambient') },
];
const LYRICS_OFFSETS = [-1000, -500, -300, -200, -100, 0, 100, 200, 300, 500, 1000];
const lyricsOffsetLabel = (v: number) => `${v > 0 ? '+' : ''}${(v / 1000).toFixed(1)} s`;
const VOCAL_LEVELS = [0, 5, 10, 15, 20, 30, 50];
const vocalLabel = (v: number) => (v === 0 ? tr('settings.vocalsOff') : `${v} %`);
const SCREENSAVER_MINUTES = [0, 1, 3, 5, 10, 30];
const screensaverLabel = (v: number) => (v ? tr('settings.minutes', { n: v }) : tr('settings.off'));
const crossfadeLabel = (n: number) => (n ? tr('settings.crossfadeSec', { n }) : tr('settings.crossfadeOff'));
const POST_PLAY = [90, 94, 96, 98, 100];
const postPlayLabel = (v: number) => (v === 100 ? tr('settings.never') : tr('settings.atPercent', { n: v }));
const SOURCE_AUTO: { key: 'manual' | 'first' | 'regex'; label: () => string }[] = [
  { key: 'manual', label: () => tr('settings.letMeChoose') },
  { key: 'first', label: () => tr('settings.playTheBestStream') },
  { key: 'regex', label: () => tr('settings.playTheFirstMatching') },
];

const LANGS = ['en', 'fr', 'de', 'es', 'it', 'pt', 'nl', 'sv', 'da', 'no', 'fi', 'pl', 'ru', 'ja', 'ko', 'zh', 'ar', 'hi', 'tr'];
const SUB_MODES: { key: UserPreferences['subtitleMode']; label: string; description: string }[] = [
  { key: 'auto', get label() { return tr('item.smart'); }, get description() { return tr('app.playback.yourSubtitleLanguageOn'); } },
  { key: 'default', get label() { return tr('item.default'); }, get description() { return tr('app.playback.theSubtitlesTheFile'); } },
  { key: 'always', get label() { return tr('settings.subtitles.always'); }, get description() { return tr('app.playback.showSubtitlesInYour'); } },
  { key: 'forced', get label() { return tr('settings.subtitles.forced'); }, get description() { return tr('app.playback.onlyForeignLanguageParts'); } },
  { key: 'off', get label() { return tr('settings.subtitles.off'); }, get description() { return tr('app.playback.neverShowSubtitlesAutomatically'); } },
];

const RG_MODES: { key: NonNullable<UserPreferences['replayGain']>; label: string; description: string }[] = [
  { key: 'auto', get label() { return tr('settings.automatic'); }, get description() { return tr('app.playback.albumGainForWhole'); } },
  { key: 'track', get label() { return tr('app.playback.track'); }, get description() { return tr('app.playback.everyTrackAtThe'); } },
  { key: 'album', get label() { return tr('web.smartListModal.album'); }, get description() { return tr('app.playback.keepTheLoudnessDifferences'); } },
  { key: 'off', get label() { return tr('player.off'); }, get description() { return tr('app.playback.playFilesAtTheir'); } },
];

/** Automix transition feel: the same choices (and preference) as the web app. */
const MIX_STYLES: { key: DjTransitionPreference; label: string; description: string }[] = [
  { key: 'auto', get label() { return tr('settings.automatic'); }, get description() { return tr('app.playback.picksPerPairBeat'); } },
  { key: 'smooth', get label() { return tr('settings.smooth'); }, get description() { return tr('app.playback.longGentleBlends'); } },
  { key: 'energetic', get label() { return tr('settings.energetic'); }, get description() { return tr('app.playback.shortBlendsAndQuick'); } },
  { key: 'minimal', get label() { return tr('settings.minimal'); }, get description() { return tr('web.dj.shortPlainCrossfades'); } },
];

/** Radio Host levels (same choices as the web app). */
const HOST_LEVELS: { key: HostChattiness; label: string; description: string }[] = [
  { key: 'off', get label() { return tr('player.off'); }, get description() { return tr('settings.radioHost.noHost'); } },
  { key: 'intros', get label() { return tr('settings.radioHost.justIntros'); }, get description() { return tr('settings.radioHost.aFewWordsAbout'); } },
  { key: 'light', get label() { return tr('settings.light'); }, get description() { return tr('settings.radioHost.introsPlusTheOccasional'); } },
  { key: 'chatty', get label() { return tr('settings.radioHost.chatty'); }, get description() { return tr('settings.radioHost.moreOftenWithA'); } },
];
const HOST_CATEGORIES: { key: keyof RadioHostPrefs['categories']; label: string; icon: React.ComponentProps<typeof SettingRow>['icon'] }[] = [
  { key: 'announce', get label() { return tr('settings.radioHost.songAnnouncements'); }, icon: 'megaphone-outline' },
  { key: 'facts', get label() { return tr('settings.radioHost.musicFacts'); }, icon: 'bulb-outline' },
  { key: 'jokes', get label() { return tr('settings.radioHost.jokes'); }, icon: 'happy-outline' },
  { key: 'weather', get label() { return tr('settings.radioHost.weather'); }, icon: 'partly-sunny-outline' },
  { key: 'time', get label() { return tr('settings.radioHost.timeChecks'); }, icon: 'time-outline' },
  { key: 'stats', get label() { return tr('settings.radioHost.yourListeningStats'); }, icon: 'stats-chart-outline' },
];
const COMMENTARY: { key: YourDjCommentary; label: string; description: string }[] = [
  { key: 'off', get label() { return tr('player.off'); }, get description() { return tr('app.playback.noTalkingACaption'); } },
  { key: 'intros', get label() { return tr('settings.skip.intro'); }, get description() { return tr('app.playback.aFewWordsWhen'); } },
  { key: 'full', get label() { return tr('settings.full'); }, get description() { return tr('app.playback.introsPlusALittle'); } },
];

/** Ambient mode idle times (web: Settings › Playback › TV). */
const AMBIENT_MINUTES = [0, 2, 5, 10, 20, 30];
const ambientLabel = (n: number) => (n ? tr('settings.afterMinutes', { n }) : tr('settings.off'));

type Sheet = 'crossfade' | 'npView' | 'visualizer' | 'lyricsOffset' | 'vocal' | 'screensaver' | 'postPlay' | 'sourceAuto' | 'quality' | 'subMode' | 'audioLang' | 'audioLang2' | 'subLang' | 'subLang2' | 'engine' | 'hwdec' | 'rg' | 'lipSync' | 'trickplay' | 'mixStyle' | 'hostLevel' | 'hostVoice' | 'commentary' | 'externalPlayer' | 'ambient' | null;

/** External players offered: "Ask every time" plus the ones installed (all of them on builds that can't tell). */
function externalChoices(): typeof EXTERNAL_PLAYERS {
  const pkgs = EXTERNAL_PLAYERS.flatMap((p) => (p.packageName ? [p.packageName] : []));
  let installed: string[] | null = null;
  try {
    installed = MediaMaxMedia?.installedPlayers?.(pkgs) ?? null;
  } catch {
    installed = null;
  }
  return installed ? EXTERNAL_PLAYERS.filter((p) => !p.packageName || installed.includes(p.packageName)) : EXTERNAL_PLAYERS;
}

export default function PlaybackSettings() {
  const t = useTheme();
  const bottomSpace = useStackBottomSpace(t.space.xxl);
  const { user, info, updatePreferences } = useSession();
  const [sheet, setSheet] = useState<Sheet>(null);
  const trickMode = useTrickplayMode();
  const ext = useExternalPlayer();
  const matchFrameRate = useMatchFrameRate();
  const engine = usePlayerEngine();
  const displayMode = useDisplayMode();
  const liveDecode = useLiveDecode();
  const caps = useCapabilities();
  const m = useMusic();
  const [rulesOpen, setRulesOpen] = useState(false);
  const { active: activeRules, prefs: rulePrefs } = useRulePresets();
  const enforced = useEnforcedRules(true);
  const p = user?.preferences;
  if (!p) return null;
  const host = radioHostPrefs(p);
  const setHost = (patch: Partial<RadioHostPrefs>) => set({ radioHost: withHostPatch(host, patch) });
  const commentary = yourDjCommentary(p);
  // Server only: offline, or with the AI DJ off on the server, these can't be used (settings still show what's saved).
  const hostUsable = m.djAi.radioHost;
  const hostNote = !m.djAi.on ? tr('app.playback.needsAiDj') : null;
  const autoVoiceLabel = m.djAi.serverVoice ? (m.djAi.hostName ? tr('app.playback.automaticVoice', { value: m.djAi.hostName }) : tr('app.playback.automaticServerVoice')) : tr('settings.radioHost.automaticThisDevice');

  // The change is undone when the save fails; say so where it can be seen, not at the top of a long page.
  const set = async (patch: Partial<UserPreferences>) => {
    setSheet(null);
    try {
      await updatePreferences(patch);
    } catch (e) {
      showError(e, tr('app.settings.couldNotSave'));
    }
  };
  const audio = p.audio ?? {};
  // "Auto" adapts to the connection (the player's own Auto); a fixed cap turns it off.
  const autoQ = p.maxBitrate == null && p.autoQuality !== false;
  const qualityLabel = autoQ ? tr('player.auto') : (QUALITY_OPTIONS.find((q) => q.kbps === p.maxBitrate)?.label ?? `${p.maxBitrate} kbps`);
  const sourcesAllowed = !STORE_BUILD && !!info?.externalSources && !!user && !user.isKids && (!!user.allowExternalSources || user.isAdmin);
  const deviceId = deviceInfoSync()?.deviceId ?? null;
  const lipSync = (deviceId && p.audioDevices?.[deviceId]?.delayMs) || 0;
  const langOptions = (sel: string | null, original = false) => [
    { key: '__none', label: tr('app.playback.noPreference'), selected: !sel },
    ...(original ? [{ key: 'original', label: tr('settings.originalLanguage'), description: tr('app.playback.theTitlesOwnLanguage'), selected: sel === 'original' }] : []),
    ...LANGS.map((l) => ({ key: l, label: languageName(l), selected: sel === l })),
  ];
  const langLabel = (v: string | null, none = tr('settings.langDefault')) => (v === 'original' ? tr('settings.originalLanguage') : v ? languageName(v) : none);

  return (
    <Screen>
      <ScreenHeader title={tr('player.stat.playback')} />
      <KeyboardAwareScrollView contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingBottom: bottomSpace, alignItems: t.isTV ? 'center' : undefined }}>
        <View style={{ width: '100%', maxWidth: t.isTV ? t.s(820) : undefined }}>
          <SettingSection title={tr('app.playback.streaming')}>
            <SettingRow icon="speedometer-outline" label={tr('settings.streamingQuality')} value={qualityLabel} onPress={() => setSheet('quality')} hasTVPreferredFocus />
          </SettingSection>
          <SettingSection title={tr('app.playback.watching')}>
            <SettingRow icon="play-skip-forward-outline" label={tr('settings.autoplayNextEpisode')} toggle={p.autoplayNext} onToggle={(v) => set({ autoplayNext: v })} />
            {SKIP_SEGMENTS.map(([type, label]) => (
              <SettingRow key={type} icon="flash-outline" label={label()} toggle={shouldAutoSkip(p, type)} onToggle={(v) => set({ autoSkip: { [type]: v } })} />
            ))}
            <SettingRow icon="sparkles-outline" label={tr('settings.suggestionsNearTheEnd')} value={postPlayLabel(p.postPlayThreshold ?? 96)} onPress={() => setSheet('postPlay')} />
            <SettingRow icon="eye-off-outline" label={tr('settings.blurUnwatchedEpisodes')} toggle={!!p.blurUnwatchedEpisodes} onToggle={(v) => set({ blurUnwatchedEpisodes: v })} />
            <SettingRow icon="eye-off-outline" label={tr('app.playback.blurContinueWatchingNext')} toggle={!!p.blurNextUp} onToggle={(v) => set({ blurNextUp: v })} />
            <SettingRow icon="shield-checkmark-outline" label={tr('app.playback.parentalGuideWhenA')} toggle={!!p.parentalGuideOverlay} onToggle={(v) => set({ parentalGuideOverlay: v })} />
            <SettingRow icon="film-outline" label={tr('app.playback.cinemaModeTrailersBefore')} toggle={p.cinemaMode !== false} onToggle={(v) => set({ cinemaMode: v })} />
            <SettingRow icon="images-outline" label={tr('app.playback.scrubPreviews')} value={TRICKPLAY_MODES.find((m) => m.key === trickMode)?.label} onPress={() => setSheet('trickplay')} />
            {playerEngineSupported ? (
              <>
                <SettingRow icon="hardware-chip-outline" label={tr('app.playback.playerEngine')} value={engine.player === 'vibe' ? tr('app.playback.vibe', { value: ENGINE_LABEL[engine.engine] }) : tr('app.playback.standard')} onPress={() => setSheet('engine')} />
                {engine.player === 'vibe' ? <SettingRow icon="speedometer-outline" label={tr('app.playback.hardwareDecoding')} value={HWDEC_LABEL[engine.hwdec]} onPress={() => setSheet('hwdec')} /> : null}
              </>
            ) : null}
            {frameRateMatchingSupported ? (
              <SettingRow icon="tv-outline" label={tr('app.playback.matchFrameRate')} toggle={matchFrameRate} onToggle={(v) => void setMatchFrameRate(v)} />
            ) : null}
            {frameRateMatchingSupported && matchFrameRate ? (
              <>
                <SettingRow icon="scan-outline" label={tr('app.playback.alsoMatchResolution')} toggle={displayMode.matchResolution} onToggle={(v) => void setDisplayMode({ ...displayMode, matchResolution: v })} />
                <SettingRow icon="repeat-outline" label={tr('app.playback.afterPlayback')} value={displayMode.afr === 'start' ? tr('app.playback.keepTheMode') : tr('app.playback.switchBack')} onPress={() => void setDisplayMode({ ...displayMode, afr: displayMode.afr === 'start' ? 'start-stop' : 'start' })} />
              </>
            ) : null}
          </SettingSection>
          {caps.liveTv ? (
            // Kept on this device: what the server sends this player for live TV (player/liveCaps.ts).
            <SettingSection title={tr('settings.thisDevice')}>
              <SettingRow icon="tv-outline" label={tr('settings.liveDecode.label')} toggle={liveDecode} onToggle={(v) => void setLiveDecode(v)} />
              <T variant="caption" tone="muted" style={{ paddingHorizontal: t.space.sm }}>{tr('settings.liveDecode.hint')}</T>
            </SettingSection>
          ) : null}
          {t.isTV ? (
            // As the web's Settings › Playback › TV: ambient slideshow (tv/Ambient) and focus trailers (tv/FocusTrailer).
            <SettingSection title={tr('settings.tv')}>
              <SettingRow icon="images-outline" label={tr('settings.ambientMode')} value={ambientLabel(p.ambientMinutes ?? 0)} onPress={() => setSheet('ambient')} />
              <T variant="caption" tone="muted" style={{ paddingHorizontal: t.space.sm }}>{tr('settings.onTvsASlideshow')}</T>
              <SettingRow icon="film-outline" label={tr('settings.playTrailersOnThe')} toggle={!!p.focusTrailers} onToggle={(v) => set({ focusTrailers: v })} />
              {p.focusTrailers ? <SettingRow icon="volume-high-outline" label={tr('settings.withSound')} toggle={!!p.trailerSound} onToggle={(v) => set({ trailerSound: v })} /> : null}
              <SettingRow icon="musical-notes-outline" label={tr('settings.browsing.playThemeSongs')} toggle={p.themeSongs !== false} onToggle={(v) => set({ themeSongs: v })} />
            </SettingSection>
          ) : null}
          {externalPlayerSupported ? (
            <SettingSection title={tr('app.playback.externalPlayer')}>
              <SettingRow icon="open-outline" label={tr('app.playback.openVideosInAnother')} toggle={ext.enabled} onToggle={(v) => void setExternalPlayer({ ...ext, enabled: v })} />
              {ext.enabled ? <SettingRow icon="apps-outline" label={tr('settings.deviceCaps.player')} value={externalPlayerLabel(ext.packageName)} onPress={() => setSheet('externalPlayer')} /> : null}
              <T tone="muted" style={{ marginTop: t.space.xs, marginHorizontal: t.space.sm }}>
                {tr('app.playback.forFilesTheBuilt')}
              </T>
            </SettingSection>
          ) : null}
          <SettingSection title={tr('item.audio')}>
            <SettingRow icon="moon-outline" label={tr('app.playback.nightModeSofterLoud')} toggle={!!audio.nightMode} onToggle={(v) => set({ audio: { ...audio, nightMode: v } })} />
            <SettingRow icon="chatbubbles-outline" label={tr('player.dialogueBoost')} toggle={!!audio.dialogueBoost} onToggle={(v) => set({ audio: { ...audio, dialogueBoost: v } })} />
            <SettingRow icon="pulse-outline" label={tr('player.normalize')} toggle={!!audio.normalize} onToggle={(v) => set({ audio: { ...audio, normalize: v } })} />
            {deviceId ? <SettingRow icon="timer-outline" label={tr('settings.audio.lipSyncOnThis')} value={formatDelay(lipSync)} onPress={() => setSheet('lipSync')} /> : null}
            <T tone="muted" style={{ marginTop: t.space.xs, marginHorizontal: t.space.sm }}>
              {tr('app.playback.theServerAppliesThese')}
            </T>
          </SettingSection>
          {sourcesAllowed ? (
            <SettingSection title={tr('settings.otherSources')}>
              <SettingRow icon="layers-outline" label={tr('settings.whenIPressMore')} value={SOURCE_AUTO.find((o) => o.key === (p.sourceAutoplay ?? 'manual'))?.label()} onPress={() => setSheet('sourceAuto')} />
              {p.sourceAutoplay === 'regex' ? (
                <View style={{ padding: t.space.md }}>
                  <Input
                    label={tr('settings.words')}
                    defaultValue={p.sourceAutoplayRegex ?? ''}
                    placeholder={tr('settings.separatedByEG')}
                    autoCapitalize="none"
                    onEndEditing={(e) => {
                      const v = e.nativeEvent.text.trim() || null;
                      if (v !== (p.sourceAutoplayRegex ?? null)) void set({ sourceAutoplayRegex: v });
                    }}
                  />
                </View>
              ) : null}
            </SettingSection>
          ) : null}
          <SettingSection title={tr('settings.music')}>
            <SettingRow icon="volume-medium-outline" label={tr('settings.volumeLevellingReplaygain')} value={RG_MODES.find((m) => m.key === (p.replayGain ?? 'auto'))?.label} onPress={() => setSheet('rg')} />
            <SettingRow icon="infinite-outline" label={tr('app.playback.automixBlendTracksLike')} toggle={p.automix ?? AUTOMIX_DEFAULT} onToggle={(v) => set({ automix: v })} />
            {/* Always shown: Your DJ, Play as mix and the DJ screen use the style while Automix is off too. */}
            <SettingRow icon="git-merge-outline" label={tr('app.playback.transitionStyle')} value={MIX_STYLES.find((m) => m.key === (p.automixStyle ?? 'auto'))?.label} onPress={() => setSheet('mixStyle')} />
            <SettingRow icon="disc-outline" label={tr('app.playback.advancedDjDjScreen')} toggle={!!p.advancedDj} onToggle={(v) => set({ advancedDj: v })} />
            <SettingRow icon="swap-horizontal-outline" label={tr('settings.crossfadeSeconds')} value={crossfadeLabel(p.musicCrossfadeSec ?? 0)} onPress={() => setSheet('crossfade')} />
            <SettingRow icon="expand-outline" label={tr('settings.fullScreenPlayerOpens')} value={NP_VIEWS.find((v) => v.key === (p.nowPlayingView ?? 'cover'))?.label()} onPress={() => setSheet('npView')} />
            <SettingRow icon="pulse-outline" label={tr('settings.visualiserStyle')} value={VIS_STYLES.find((v) => v.key === (p.visualizerStyle ?? 'ring'))?.label()} onPress={() => setSheet('visualizer')} />
            <SettingRow icon="text-outline" label={tr('settings.lyricsTimingAllTracks')} value={lyricsOffsetLabel(p.lyricsOffsetMs ?? 0)} onPress={() => setSheet('lyricsOffset')} />
            <SettingRow icon="mic-outline" label={tr('settings.karaokeVocalLevel')} value={vocalLabel(p.karaokeVocalLevel ?? 15)} onPress={() => setSheet('vocal')} />
            <SettingRow icon="tv-outline" label={tr('settings.tvMusicScreensaver')} value={screensaverLabel(p.musicScreensaverMinutes ?? 3)} onPress={() => setSheet('screensaver')} />
            <T tone="muted" style={{ marginTop: t.space.xs, marginHorizontal: t.space.sm }}>
              {tr('app.playback.automixPlaysAlbumsPlaylists')}
            </T>
          </SettingSection>
          <SettingSection title={tr('settings.radioHost.radioHost')}>
            <SettingRow icon="radio-outline" label={tr('settings.radioHost.radioHost')} value={HOST_LEVELS.find((l) => l.key === host.chattiness)?.label} onPress={hostUsable || host.enabled ? () => setSheet('hostLevel') : undefined} />
            {host.enabled
              ? HOST_CATEGORIES.map((c) =>
                  c.key === 'weather' && m.djAi.weather === false ? (
                    <SettingRow key={c.key} icon={c.icon} label={tr('settings.radioHost.weather')} value={tr('app.playback.needsALocationFrom')} chevron={false} />
                  ) : (
                    <SettingRow key={c.key} icon={c.icon} label={c.label} toggle={host.categories[c.key]} onToggle={(v) => setHost({ categories: { ...host.categories, [c.key]: v } })} />
                  ),
                )
              : null}
            {host.enabled || m.yourDj ? (
              <SettingRow icon="mic-outline" label={tr('settings.radioHost.voice')} value={wantsDeviceVoice(host.voice) ? tr('settings.thisDevice') : autoVoiceLabel} onPress={() => setSheet('hostVoice')} />
            ) : null}
            <SettingRow icon="volume-mute-outline" label={tr('settings.radioHost.muteTheHostOn')} toggle={m.host.muted} onToggle={m.host.setMuted} />
            <T tone="muted" style={{ marginTop: t.space.xs, marginHorizontal: t.space.sm }}>
              {tr('app.playback.likeListeningToThe')}
              {hostNote ? ` ${hostNote}` : ''}
            </T>
          </SettingSection>
          <SettingSection title={tr('home.yourDj')}>
            <SettingRow icon="chatbubble-ellipses-outline" label={tr('settings.radioHost.djCommentary')} value={COMMENTARY.find((c) => c.key === commentary)?.label} onPress={() => setSheet('commentary')} />
            <SettingRow icon="options-outline" label={tr('settings.radioHost.playRules')} value={activeRules ? activeRules.name : tr('web.playRules.everything')} onPress={() => setRulesOpen(true)} />
            <View style={{ padding: t.space.md, gap: t.space.sm }}>
              <T variant="small" tone="muted">
                {activeRules ? `${activeRules.name}: ${rulesSummary(activeRules.rules, 3)}.` : tr('settings.radioHost.everythingInLibrary')}
                {rulePrefs.presets.length ? ` ${tr('app.playback.presetSaved', { count: rulePrefs.presets.length })}` : ''} {tr('settings.radioHost.usedByYourDj')}
              </T>
              <EnforcedChips rules={enforced} />
            </View>
          </SettingSection>
          <SettingSection title={tr('admin.subtitleSettings.languages')}>
            <SettingRow icon="musical-note-outline" label={tr('app.playback.audioLanguage')} value={langLabel(p.audioLanguage)} onPress={() => setSheet('audioLang')} />
            <SettingRow icon="musical-notes-outline" label={tr('settings.secondAudioLanguage')} value={langLabel(p.secondaryAudioLanguage ?? null, tr('settings.none'))} onPress={() => setSheet('audioLang2')} />
            <SettingRow icon="chatbox-outline" label={tr('settings.subtitles')} value={SUB_MODES.find((m) => m.key === p.subtitleMode)?.label} onPress={() => setSheet('subMode')} />
            <SettingRow icon="language-outline" label={tr('app.playback.subtitleLanguage')} value={langLabel(p.subtitleLanguage)} onPress={() => setSheet('subLang')} />
            <SettingRow icon="language-outline" label={tr('settings.secondSubtitleLanguage')} value={langLabel(p.secondarySubtitleLanguage ?? null, tr('settings.none'))} onPress={() => setSheet('subLang2')} />
            <SettingRow icon="filter-outline" label={tr('settings.onlyListSubtitlesIn')} toggle={!!p.showOnlyPreferredSubtitles} onToggle={(v) => set({ showOnlyPreferredSubtitles: v })} />
            {/* Look, clean-up (hearing-impaired cues, swear words, word replacements) and HDR comfort: its own screen. */}
            <SettingRow icon="text-outline" label={tr('app.subtitles.appearance')} onPress={() => router.push('/settings/subtitles' as never)} />
          </SettingSection>
        </View>
      </KeyboardAwareScrollView>
      <OptionSheet visible={sheet === 'ambient'} title={tr('settings.ambientMode')} options={AMBIENT_MINUTES.map((n) => ({ key: String(n), label: ambientLabel(n), selected: n === (p.ambientMinutes ?? 0) }))} onSelect={(k) => set({ ambientMinutes: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet
        visible={sheet === 'quality'}
        title={tr('settings.streamingQuality')}
        options={[{ key: 'auto', label: tr('settings.autoAdaptsToYour'), selected: autoQ }, ...QUALITY_OPTIONS.map((q) => ({ key: String(q.kbps ?? 'orig'), label: q.label, selected: !autoQ && q.kbps === p.maxBitrate }))]}
        onSelect={(k) => set(k === 'auto' ? { maxBitrate: null, autoQuality: true } : { maxBitrate: k === 'orig' ? null : Number(k), autoQuality: false })}
        onClose={() => setSheet(null)}
      />
      <OptionSheet visible={sheet === 'postPlay'} title={tr('settings.suggestionsNearTheEnd')} options={POST_PLAY.map((v) => ({ key: String(v), label: postPlayLabel(v), description: v === 96 ? tr('settings.youMightAlsoLike') : undefined, selected: v === (p.postPlayThreshold ?? 96) }))} onSelect={(k) => set({ postPlayThreshold: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'sourceAuto'} title={tr('settings.whenIPressMore')} options={SOURCE_AUTO.map((o) => ({ key: o.key, label: o.label(), selected: o.key === (p.sourceAutoplay ?? 'manual') }))} onSelect={(k) => set({ sourceAutoplay: k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'crossfade'} title={tr('settings.crossfadeSeconds')} options={Array.from({ length: 13 }, (_, n) => ({ key: String(n), label: crossfadeLabel(n), selected: n === (p.musicCrossfadeSec ?? 0) }))} onSelect={(k) => set({ musicCrossfadeSec: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'npView'} title={tr('settings.fullScreenPlayerOpens')} options={NP_VIEWS.map((v) => ({ key: v.key, label: v.label(), selected: v.key === (p.nowPlayingView ?? 'cover') }))} onSelect={(k) => set({ nowPlayingView: k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'visualizer'} title={tr('settings.visualiserStyle')} options={VIS_STYLES.map((v) => ({ key: v.key, label: v.label(), selected: v.key === (p.visualizerStyle ?? 'ring') }))} onSelect={(k) => set({ visualizerStyle: k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'lyricsOffset'} title={tr('settings.lyricsTimingAllTracks')} options={LYRICS_OFFSETS.map((v) => ({ key: String(v), label: lyricsOffsetLabel(v), description: v === 100 ? tr('settings.positiveShowsLyricsEarlier') : undefined, selected: v === (p.lyricsOffsetMs ?? 0) }))} onSelect={(k) => set({ lyricsOffsetMs: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'vocal'} title={tr('settings.karaokeVocalLevel')} options={VOCAL_LEVELS.map((v) => ({ key: String(v), label: vocalLabel(v), selected: v === (p.karaokeVocalLevel ?? 15) }))} onSelect={(k) => set({ karaokeVocalLevel: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'screensaver'} title={tr('settings.tvMusicScreensaver')} options={SCREENSAVER_MINUTES.map((v) => ({ key: String(v), label: screensaverLabel(v), description: v === 3 ? tr('settings.tvModeShowThe') : undefined, selected: v === (p.musicScreensaverMinutes ?? 3) }))} onSelect={(k) => set({ musicScreensaverMinutes: Number(k) })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'lipSync'} title={tr('settings.audio.lipSyncOnThis')} options={LIP_SYNC_OPTIONS.map((ms) => ({ key: String(ms), label: formatDelay(ms), selected: ms === lipSync }))} onSelect={(k) => deviceId && set({ audioDevices: { [deviceId]: Number(k) ? { delayMs: Number(k) } : {} } })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'trickplay'} title={tr('app.playback.scrubPreviews')} options={TRICKPLAY_MODES.map((m) => ({ key: m.key, label: m.label, description: m.description, selected: m.key === trickMode }))} onSelect={(k) => { setSheet(null); void setTrickplayMode(k as TrickplayMode); }} onClose={() => setSheet(null)} />
      <OptionSheet
        visible={sheet === 'externalPlayer'}
        title={tr('app.playback.externalPlayer')}
        options={(sheet === 'externalPlayer' ? externalChoices() : EXTERNAL_PLAYERS).map((o) => ({
          key: o.packageName ?? '__ask',
          label: o.label,
          description: o.packageName ? (o.returnsPosition ? tr('app.playback.sendsYourPositionBack') : tr('app.playback.doesntSendYourPosition')) : tr('app.playback.androidAsksWhichApp'),
          selected: o.packageName === ext.packageName,
        }))}
        onSelect={(k) => {
          setSheet(null);
          void setExternalPlayer({ ...ext, packageName: k === '__ask' ? null : k });
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet visible={sheet === 'mixStyle'} title={tr('app.playback.transitionStyle')} options={MIX_STYLES.map((m) => ({ key: m.key, label: m.label, description: m.description, selected: m.key === (p.automixStyle ?? 'auto') }))} onSelect={(k) => set({ automixStyle: k as DjTransitionPreference })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'hostLevel'} title={tr('settings.radioHost.radioHost')} options={HOST_LEVELS.map((l) => ({ key: l.key, label: l.label, description: l.description, selected: l.key === host.chattiness }))} onSelect={(k) => setHost({ chattiness: k as HostChattiness })} onClose={() => setSheet(null)} />
      <OptionSheet
        visible={sheet === 'hostVoice'}
        title={tr('app.playback.hostVoice')}
        options={[
          { key: 'auto', label: autoVoiceLabel, description: m.djAi.serverVoice ? tr('app.playback.yourServersVoiceOr') : tr('app.playback.yourServerHasNo'), selected: !wantsDeviceVoice(host.voice) },
          { key: DEVICE_VOICE, label: tr('settings.radioHost.thisDevicesVoice'), description: tr('app.playback.alwaysSpeakWithThe'), selected: wantsDeviceVoice(host.voice) },
        ]}
        onSelect={(k) => setHost({ voice: k === DEVICE_VOICE ? DEVICE_VOICE : null })}
        onClose={() => setSheet(null)}
      />
      <OptionSheet visible={sheet === 'commentary'} title={tr('settings.radioHost.djCommentary')} options={COMMENTARY.map((c) => ({ key: c.key, label: c.label, description: c.description, selected: c.key === commentary }))} onSelect={(k) => set({ yourDj: { commentary: k as YourDjCommentary } })} onClose={() => setSheet(null)} />
      <PlayRulesSheet visible={rulesOpen} onClose={() => setRulesOpen(false)} />
      <OptionSheet visible={sheet === 'rg'} title={tr('app.playback.volumeLevelling')} options={RG_MODES.map((m) => ({ key: m.key, label: m.label, description: m.description, selected: m.key === (p.replayGain ?? 'auto') }))} onSelect={(k) => set({ replayGain: k })} onClose={() => setSheet(null)} />
      <OptionSheet
        visible={sheet === 'engine'}
        title={tr('app.playback.playerEngine')}
        options={[
          { key: 'default', label: tr('app.playback.standard'), description: tr('app.playback.theUsualPlayerFull'), selected: engine.player === 'default' },
          { key: 'auto', label: tr('app.playback.vibeAutomatic'), description: mpvAvailable() ? tr('app.playback.exoplayerMovingToMpv') : 'ExoPlayer', selected: engine.player === 'vibe' && engine.engine === 'auto' },
          { key: 'exo', label: tr('app.playback.vibeExoplayer'), description: tr('app.playback.bestForHdrDolby'), selected: engine.player === 'vibe' && engine.engine === 'exo' },
          ...(mpvAvailable() ? [{ key: 'mpv', label: tr('app.playback.vibeMpv'), description: tr('app.playback.playsAlmostAnythingDraws'), selected: engine.player === 'vibe' && engine.engine === 'mpv' }] : []),
        ]}
        onSelect={(k) => { setSheet(null); void setPlayerEngine(k === 'default' ? { ...engine, player: 'default' } : { ...engine, player: 'vibe', engine: k as 'auto' | 'exo' | 'mpv' }); }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet
        visible={sheet === 'hwdec'}
        title={tr('app.playback.hardwareDecodingMpv')}
        options={(['auto-safe', 'hw-copy', 'hw-direct', 'sw'] as const).map((k) => ({ key: k, label: HWDEC_LABEL[k], selected: engine.hwdec === k }))}
        onSelect={(k) => { setSheet(null); void setPlayerEngine({ ...engine, hwdec: k as typeof engine.hwdec }); }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet visible={sheet === 'subMode'} title={tr('settings.subtitles')} options={SUB_MODES.map((m) => ({ key: m.key, label: m.label, description: m.description, selected: m.key === p.subtitleMode }))} onSelect={(k) => set({ subtitleMode: k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'audioLang'} title={tr('app.playback.audioLanguage')} options={langOptions(p.audioLanguage, true)} onSelect={(k) => set({ audioLanguage: k === '__none' ? null : k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'audioLang2'} title={tr('settings.secondAudioLanguage')} options={langOptions(p.secondaryAudioLanguage ?? null, true)} onSelect={(k) => set({ secondaryAudioLanguage: k === '__none' ? null : k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'subLang'} title={tr('app.playback.subtitleLanguage')} options={langOptions(p.subtitleLanguage)} onSelect={(k) => set({ subtitleLanguage: k === '__none' ? null : k })} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'subLang2'} title={tr('settings.secondSubtitleLanguage')} options={langOptions(p.secondarySubtitleLanguage ?? null)} onSelect={(k) => set({ secondarySubtitleLanguage: k === '__none' ? null : k })} onClose={() => setSheet(null)} />
    </Screen>
  );
}
