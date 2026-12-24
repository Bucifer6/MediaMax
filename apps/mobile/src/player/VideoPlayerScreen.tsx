/**
 * Full-screen video player for library items, offline downloads, live TV and
 * catch-up. Custom overlay controls (scrubber, audio / subtitle / quality
 * menus, skip intro/credits, up-next countdown), D-pad support on TV, PiP and
 * background audio on phones, and progress reporting every 10 s.
 *
 * Chromecast (phones): while a cast session is connected the stream is requested
 * with a Chromecast profile and loaded on the receiver; the local player pauses,
 * the controls drive the receiver and progress is reported from its status.
 *
 * Remote control: the player registers with src/state/remote.tsx while mounted,
 * so its state is reported to the user's other devices and their commands
 * (pause, seek, volume, stop…) are applied here. "Play on…" hands the current
 * item or channel to another device.
 */
import { reportProblem } from '@/utils/problemReports';
import { useEventListener } from 'expo';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { VideoAirPlayButton, VideoView, isPictureInPictureSupported, useVideoPlayer, type SubtitleTrack as NativeSubtitleTrack } from 'expo-video';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Dimensions, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useHinge } from 'expo-hinge';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { QUALITY_OPTIONS, castDeviceProfile } from '@/api/profiles';
import type { Channel, Chapter, Item, Marker, PlaybackInfo, ProgressReport, SongIdResponse, SubtitleDownloadAnswer, SubtitleTrack } from '@/api/types';
import { ApiError } from '@/api/client';
import { CastButton, castMediaInfo, isOurMedia, useCast } from '@/cast';
import { castPause } from '@/cast/pause';
import { Button } from '@/components/Button';
import { FocusRingColor, Focusable } from '@/components/Focusable';
import { Icon } from '@/components/Icon';
import { Img } from '@/components/Img';
import { OptionSheet, type SheetOption } from '@/components/OptionSheet';
import { PlayOnSheet } from '@/components/PlayOnSheet';
import { ProgressBar } from '@/components/ProgressBar';
import { T } from '@/components/Text';
import { useDownloads } from '@/state/downloads';
import { useVideoOwnsCast } from '@/state/music';
import { useRemote, type RemoteCommand } from '@/state/remote';
import { useApi, useCapabilities, useSession } from '@/state/session';
import { useSyncPlay } from '@/state/syncplay';
import { AA_NON_TEXT, DARK_BACKDROP, inkOn, useTheme } from '@/theme';
import { FocusGuide, useBackHandler, useTVRemote } from '@/tv';
import { Sheet } from '@/components/Sheet';
import { Chip } from '@/components/Chip';
import { on } from '@/utils/events';
import { formatClock, formatTime, languageName, programProgress } from '@/utils/format';
import { OnlineSubtitlesSheet } from './OnlineSubtitlesSheet';
import { Scrubber } from './Scrubber';
import { useTrickplay } from './Trickplay';
import { WatchTogetherSheet } from './WatchTogether';
import { createNumberEntry, matchDisplayFor, useNativeRemoteKeys } from './remoteKeys';
import { ChannelBanner } from './ChannelBanner';
import { BANNER_MS, SURF_TUNE_MS, channelLabel, matchNumber, stepChannel, surfList } from './surf';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { activeCues, parseVtt, type Cue } from './vtt';
import { applySyncMap, cleanCueText, hdrActive, hdrControlsOpacity, hdrSubtitleColor, pickAudio, pickSubtitle, shouldAutoSkip, visibleSubtitles, type SyncMap } from './playerPrefs';
import { formatSubDelay, nudgeSubDelay, SUB_DELAY_STEP, subtitleLift, subtitleLook, syncMovedKind } from './subtitleStyle';
import { textFilter, textFilterKey } from './profanity';
import { ParentalGuideCard } from './ParentalGuide';
import { TakeOverAudio } from './TakeOverAudio';
import { PlayerGestures } from './PlayerGestures';
import { createSeekCoalescer, seekBase, type SeekCoalescer } from './seekCoalesce';
import { skipReports } from './skipReports';
import { HINGE_CLEAR, bookSubtitleBox, foldLayout, rotationLockAvailable, sidePadding, skipButtonBottom, tabletopRegions } from './playerLayout';
import * as ScreenOrientation from 'expo-screen-orientation';
import { measureBandwidth } from './bandwidth';
import { useMarathon } from './marathon';
import { fileFields, fileFailed, fileGone, fileShown, fileStopped, fileTracks, mainLeft, newFollow, type FileKind } from './fileFollow';
import { answerOf, kindOver, linkedTracks, olderTracks, streamHas, subtitleRestarts, subtitlesChanged, tracksAfter } from './filmStart';
import { DRAWN_SUBTITLES, castPlaybackBody } from './playbackBody';
import { videoPlaybackRequest } from './warmup';
import { t as tx } from '@/i18n';
import { reconnectBudget, watchStall } from './reconnect';
import { LONG_STALL_MS, RESUME_AFTER_STALL_MS, SEEK_SETTLE_MS, progressStateFor, restartStreamKbps, stallLog, stepDownBps, stepDownDue, type StepDown } from './stallAbr';
import { sameSubtitleTrack } from './nativeTracks';
import { failureAction, type FailureSource } from './failurePolicy';
import { movieStartGuard } from './movieStart';
import { forgetLiveReencode, liveDecodeCapabilities, liveReencodeKey, liveReencodeRemembered, liveStartErrorText, rememberLiveReencode } from './liveCaps';
import { getLiveDecode } from './deviceSettings';
import { nativeCapabilities } from '../../modules/mediamax-media';
import { currentPlatform } from '@/api/device';
import { leave } from '@/utils/leave';

export type PlayerTarget =
  | { kind: 'vod'; itemId: string; startMs?: number; mediaId?: string; /** Chosen on the title screen, with the file that listed them. */ audio?: number; sub?: number | 'off'; from?: string }
  | { kind: 'live'; channelId: string; catchupStart?: string; durationMin?: number; categoryId?: string };

/** Server tracks are drawn by our own overlay; `embedded` (the platform renderer) is only offered offline / for live captions; `burn` = bitmap subtitles burned in by the server. */
type SubChoice = { kind: 'off' } | { kind: 'server'; track: SubtitleTrack } | { kind: 'embedded'; track: NativeSubtitleTrack } | { kind: 'burn'; index: number };
const FAV_ONLY_KEY = 'vibe.live.favOnly';
const FAV_TOGGLE = '__favOnly';
const LAST_CHANNEL = '__last';

type SheetKind = 'audio' | 'subs' | 'online' | 'quality' | 'channels' | 'together' | 'playon' | 'sleep' | 'songid' | 'speed' | 'episodes' | 'sync' | null;

/** Subtitle delay per title for this app session (web: per browser session), so reopening a title keeps it. */
const subDelays = new Map<string, number>();

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
/** Picture fit: the whole picture (fit), filling the screen (crop), or stretched. */
const FITS = ['contain', 'cover', 'fill'] as const;
const FIT_LABEL: Record<(typeof FITS)[number], string> = { get contain() { return tx('player.picture.fit'); }, get cover() { return tx('app.videoPlayerScreen.fillCrop'); }, get fill() { return tx('player.picture.stretch'); } };
const FIT_ICON: Record<(typeof FITS)[number], 'contract-outline' | 'expand-outline' | 'resize-outline'> = { contain: 'contract-outline', cover: 'expand-outline', fill: 'resize-outline' };

/** A live channel not playing this long after it attached gets the re-encoded retry an error would (web: 20 s too). */
const LIVE_START_MS = 20_000;

/** Cinema-mode intro (trailer / pre-roll) shown before a movie. */
export interface IntroChain {
  /** Continue to the next intro or the movie. */
  next: () => void;
  /** Go straight to the movie. */
  skip: () => void;
}

export function VideoPlayerScreen({ target, intro, marathonId = null }: { target: PlayerTarget; intro?: IntroChain; /** Random marathon id (see player/marathon.tsx). */ marathonId?: string | null }) {
  const t = useTheme();
  const api = useApi();
  const insets = useSafeAreaInsets();
  // Half-folded foldables (expo-hinge): tabletop puts the picture above the hinge and the controls below it; book
  // keeps the centre transport and subtitles off the hinge. `flat` (no change) on TV and every other device.
  const hinge = useHinge();
  const screenSize = Dimensions.get('screen');
  const fold = foldLayout({ status: hinge?.status, isTV: t.isTV, window: { width: t.width, height: t.height }, screen: screenSize, os: Platform.OS });
  const tabletop = fold.kind === 'tabletop' ? tabletopRegions(t.height, fold.hingeY) : null;
  // Rotation locks are ignored on iPad, the iPhone Duo's inner screen and Android sw ≥ 600 dp: no button there.
  const lockAvailable = rotationLockAvailable({ os: Platform.OS, isTV: t.isTV, isPad: (Platform as { isPad?: boolean }).isPad === true, window: { width: t.width, height: t.height }, screen: screenSize });
  /** Measured height of the bottom controls bar (phones), so the skip button sits above it even when it wraps. */
  const [barHeight, setBarHeight] = useState(0);
  // With a screen reader on, the controls stay up: they'd otherwise vanish while being read.
  const [screenReader, setScreenReader] = useState(false);
  const screenReaderRef = useRef(false);
  screenReaderRef.current = screenReader;
  useEffect(() => {
    if (Platform.isTV) return;
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader);
    return () => sub.remove();
  }, []);
  const { user, status } = useSession();
  const caps = useCapabilities();
  // The video owns the Chromecast while it is open: connecting one must not load the paused song over the video.
  useVideoOwnsCast();
  const downloads = useDownloads();
  // Callbacks read downloads through a ref: its value changes on every progress tick of a running
  // download, which would otherwise reset the progress and Up Next timers.
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  const prefs = user?.preferences;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const isLive = target.kind === 'live';
  const sync = useSyncPlay();
  const remote = useRemote();
  // Callbacks read the target through a ref: a route that builds a new target object on every render would
  // otherwise recreate them all and keep resetting the progress, Up Next and still-watching timers.
  const targetRef = useRef(target);
  targetRef.current = target;

  // ----- what we're playing -----
  const [channelId, setChannelId] = useState(target.kind === 'live' ? target.channelId : '');
  const channelIdRef = useRef(channelId);
  channelIdRef.current = channelId;
  const [catchup, setCatchup] = useState(target.kind === 'live' && target.catchupStart ? { start: target.catchupStart, durationMin: target.durationMin } : null);
  const downloadsReady = !downloads.supported || downloads.ready;
  const offlineRec = target.kind === 'vod' ? downloads.getVideo(target.itemId) : undefined;
  const offlineUri = offlineRec?.state === 'done' && offlineRec.fileUri ? offlineRec.fileUri : null;

  const [info, setInfo] = useState<PlaybackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The error showing, for listeners and timers (fail() and load() set it at once, before the next render). */
  const errorRef = useRef<string | null>(null);
  errorRef.current = error;
  const [loading, setLoading] = useState(true);
  const [maxBitrate, setMaxBitrate] = useState<number | null>(prefs?.maxBitrate ?? null);
  /** Auto quality (default): bandwidth probe + adaptive master playlist that AVPlayer / ExoPlayer adapt over natively. */
  const [autoQuality, setAutoQuality] = useState(prefs?.maxBitrate == null && prefs?.autoQuality !== false);
  const autoRef = useRef(autoQuality);
  /** The film's file, and its sound track and subtitle as numbers of that file (fileFollow.ts). */
  const follow = useRef(newFollow(target.kind === 'vod' ? { picked: target.mediaId, from: target.from, audio: target.audio, subtitle: target.sub === 'off' ? null : target.sub } : {}));
  /** The kind of the film's start that has no answer yet. */
  const openKind = useRef<FileKind | null>(null);
  /** The film's files that have shown a picture: a stream of one of those that shows nothing is the network's fault. */
  const shownFiles = useRef(new Set<string>());
  const hasShown = (mediaId: string | null | undefined) => shownFiles.current.has(mediaId ?? '');
  /** The number that a subtitle of `info` has by now: a download shifts them, and `info` is new only with the next answer. */
  const numberNow = useRef<(index: number) => number | null>((index) => index);
  /** The bitmap subtitle (VobSub / DVB / PGS on native) goes into the picture: as last asked for, and in the stream that plays. */
  const burnRef = useRef(false);
  const burnedRef = useRef(false);
  const [audioIndex, setAudioIndex] = useState<number | undefined>(undefined);
  const [sub, setSub] = useState<SubChoice>({ kind: 'off' });
  const [embeddedSubs, setEmbeddedSubs] = useState<NativeSubtitleTrack[]>([]);
  const [cues, setCues] = useState<Cue[]>([]);
  /** Subtitle delay (ms; positive = later), as the web player's Sync & delay. Server subtitles only. */
  const [subDelayMs, setSubDelayMs] = useState(() => (target.kind === 'vod' ? subDelays.get(target.itemId) ?? 0 : 0));
  /** AutoSync results per server subtitle track (index → time map), applied to the cue times. */
  const [syncMaps, setSyncMaps] = useState<Record<number, SyncMap | null>>({});
  const syncMap = sub.kind === 'server' ? syncMaps[sub.track.index] ?? null : null;
  /** AutoSync's reference track (an embedded text track of the same file) and whether a sync is running. */
  const [autoRefIndex, setAutoRefIndex] = useState<number | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  // The viewer's subtitle text filter (swear words, word replacements), applied once per loaded track.
  const filterKey = textFilterKey(prefs?.subtitleFilter);
  const shownCues = useMemo(() => {
    const f = textFilter(prefs?.subtitleFilter);
    const filtered = f ? cues.map((c) => ({ ...c, text: f(c.text) })) : cues;
    if (!syncMap) return filtered;
    return filtered.map((c) => ({ ...c, start: applySyncMap(c.start, syncMap), end: applySyncMap(c.end, syncMap) })).sort((a, b) => a.start - b.start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cues, filterKey, syncMap]);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [controls, setControls] = useState(true);
  /** Briefly true after a side tap on the tap layer: the controls let touches through so a double tap seeks. */
  const [tapGuard, setTapGuard] = useState(false);
  const tapGuardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (tapGuardTimer.current) clearTimeout(tapGuardTimer.current);
  }, []);
  const guardTaps = useCallback((ms: number) => {
    if (tapGuardTimer.current) clearTimeout(tapGuardTimer.current);
    setTapGuard(true);
    tapGuardTimer.current = setTimeout(() => setTapGuard(false), ms);
  }, []);
  const [sheet, setSheet] = useState<SheetKind>(null);
  /** "What's this song?" (POST /songid/items/:id): null = not asked, 'busy' while the server fingerprints the snippet. */
  const [song, setSong] = useState<SongIdResponse | 'busy' | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubFocused, setScrubFocused] = useState(false);
  const [pendingSeek, setPendingSeek] = useState<number | null>(null);
  const [osd, setOsd] = useState<string | null>(null);
  const [upNext, setUpNext] = useState<{ item: Item | null; secondsLeft: number } | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [channel, setChannel] = useState<Channel | null>(null);
  const [channelList, setChannelList] = useState<Channel[]>([]);
  // Surfing: the channel up/down landed on (tuned once you rest on it), the banner, digits typed so far, favourites-only.
  const [surfPreview, setSurfPreview] = useState<Channel | null>(null);
  const [banner, setBanner] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [favOnly, setFavOnly] = useState(false);
  const lastChannelRef = useRef<string | null>(null);
  const surfTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineItem = offlineRec?.item ?? null;
  const vodItemId = target.kind === 'vod' ? target.itemId : null;
  const trickplay = useTrickplay(vodItemId, {
    mediaId: info?.mediaId,
    // Downloads carry their own sprite sheets (local files), so previews work offline.
    offline: offlineUri ? offlineRec?.trickplay ?? null : null,
    // Until the server has said which file plays there is nothing to ask for.
    disabled: !!offlineUri || caps.offline || !info,
    active: scrubbing || pendingSeek != null,
    atMs: pendingSeek ?? pos,
  });
  /** The playing title (episodes sheet, pause overlay). */
  const [vodItem, setVodItem] = useState<Item | null>(offlineRec?.item ?? null);
  /** The title from the server, asked for once (the first start can need it too). */
  const titleAsked = useRef<Promise<Item> | null>(null);
  const askTitle = (id: string) => (titleAsked.current ??= api.item(id));
  const [episodes, setEpisodes] = useState<Item[]>([]);
  const [rate, setRate] = useState(1);
  const rateRef = useRef(1);
  rateRef.current = rate;
  const [fit, setFit] = useState<(typeof FITS)[number]>('contain');
  const [rotationLocked, setRotationLocked] = useState(false);
  const [pausedLong, setPausedLong] = useState(false);
  /** Chapter names for the scrub preview (PlaybackInfo doesn't carry them; the item does). */
  const [chapters, setChapters] = useState<Chapter[] | null>(offlineRec?.item?.chapters ?? null);
  useEffect(() => {
    if (!offlineItem) return;
    setVodItem((prev) => prev ?? offlineItem);
    if (offlineItem.chapters?.length) setChapters((prev) => prev ?? offlineItem.chapters ?? null);
  }, [offlineItem]);
  useEffect(() => {
    if (!vodItemId || !downloadsReady || offlineUri || caps.offline || !api) return;
    let cancelled = false;
    askTitle(vodItemId).then((it) => {
      if (cancelled) return;
      setChapters(it.chapters?.length ? it.chapters : null);
      setVodItem(it);
    }).catch(() => {
      titleAsked.current = null;
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vodItemId, downloadsReady, offlineUri, api]);
  /** Online playback of a library item: can search subtitles online / watch together. */
  const onlineVod = !!vodItemId && !offlineUri && status === 'signed-in';
  const syncOn = sync.enabled && onlineVod;
  const inRoom = syncOn && !!sync.room;

  // ----- Chromecast -----
  const cast = useCast();
  const canCast = cast.supported && !offlineUri && status === 'signed-in';
  const casting = canCast && cast.connected && !!cast.client;
  const castingRef = useRef(casting);
  castingRef.current = casting;
  const castClientRef = useRef(cast.client);
  castClientRef.current = cast.client;
  /** URL loaded on the receiver (to ignore status updates for someone else's media). */
  const castUrlRef = useRef<string | null>(null);
  /** Media position that receiver stream time 0 corresponds to. */
  const castOffsetRef = useRef(0);
  /**
   * A film: where the receiver was sent (a new stream or a seek), until it says so itself. 'loading': a new stream is on
   * its way; 'checking': whether the one it plays has the place; 'told': its next position is the new one.
   */
  const castGoing = useRef<{ state: 'loading' | 'checking' | 'told' } | null>(null);
  /** Whether the receiver is to stay paused when a skip needs a new stream (cast/pause.ts). */
  const castHold = useRef(castPause());
  const roomRef = useRef(sync.room);
  roomRef.current = inRoom ? sync.room : null;
  /** Bumped after each successful load on the receiver (re-applies the subtitle track). */
  const [castTick, setCastTick] = useState(0);
  const castStatus = casting && castUrlRef.current && isOurMedia(cast.mediaStatus, castUrlRef.current) ? cast.mediaStatus : null;
  /** What the receiver does with our stream; null: it doesn't have it. */
  const castState = useRef<string | null>(null);
  castState.current = castStatus?.playerState ?? null;

  const infoRef = useRef<PlaybackInfo | null>(null);
  const offsetRef = useRef(0);
  const pendingStartRef = useRef<number | null>(null);
  const movieStart = useRef<ReturnType<typeof movieStartGuard>>(null);
  const posRef = useRef(0);
  /** Reloading seeks (a new stream from there), coalesced (src/player/seekCoalesce.ts): `reloadAt` is set below, with `load`. */
  const seekReload = useRef<SeekCoalescer | null>(null);
  /** Base for a relative seek: a pending reload's target, else the position. */
  const seekFrom = () => seekBase(seekReload.current?.pending() ?? null, posRef.current);
  const reloadAt = useRef<((ms: number) => void) | null>(null);
  /** Outside what the server has made: a new stream from there, once the taps / presses stop. */
  const restartAt = useCallback((ms: number) => {
    seekReload.current ??= createSeekCoalescer((at) => reloadAt.current?.(at));
    seekReload.current.request(ms);
  }, []);
  useEffect(
    () => () => {
      seekReload.current?.cancel();
      skips.current.cancel();
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (osdTimer.current) clearTimeout(osdTimer.current);
      if (seekDialTimer.current) clearTimeout(seekDialTimer.current);
    },
    [],
  );
  const durRef = useRef(0);
  const firstLoad = useRef(true);
  const skipped = useRef(new Set<number>());
  const viewRef = useRef<VideoView>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const osdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seekDialTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  posRef.current = pos;
  durRef.current = dur;
  const playingRef = useRef(false);
  playingRef.current = playing;

  const player = useVideoPlayer(null, (p) => {
    p.timeUpdateEventInterval = 0.5;
    p.keepScreenOnWhilePlaying = true;
    p.showNowPlayingNotification = !Platform.isTV;
    p.staysActiveInBackground = !Platform.isTV;
    // AirPlay: the route picker (VideoAirPlayButton) needs external playback allowed.
    p.allowsExternalPlayback = true;
  });

  const flash = useCallback((text: string) => {
    setOsd(text);
    if (osdTimer.current) clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(null), 1600);
  }, []);

  // ----- progress reporting -----
  /** Stalls of the current load's session (stallAbr.ts), sent with its progress reports; each load starts a new one. */
  const stalls = useRef(stallLog());
  /** The viewer's skips within the stream, on their way to the server. */
  const skips = useRef(skipReports());
  /** `skippedTo`: the viewer has just skipped there (ProgressReport.seeked), and the player may not be there yet. */
  const report = useCallback(
    (state: ProgressReport['state'], skippedTo?: number) => {
      const positionMs = Math.round(skippedTo ?? posRef.current);
      // Never overwrite a saved resume position with 0 before the source has loaded.
      if (!sourceReady.current && positionMs === 0 && !castingRef.current) return;
      if (vodItemId && offlineUri) {
        downloadsRef.current.updateLocalPosition(vodItemId, positionMs);
        return;
      }
      const pi = infoRef.current;
      if (!pi) return;
      // The speed is this player's: a Cast device plays at its own.
      const speed = castingRef.current ? 1 : rateRef.current;
      api.sessionProgress(pi.sessionId, { positionMs, durationMs: durRef.current || undefined, state, sessionId: pi.sessionId, itemId: vodItemId ?? undefined, ...stalls.current.totals(), ...(speed !== 1 ? { playbackRate: speed } : {}), ...(skippedTo !== undefined ? { seeked: true } : {}) }).catch(() => undefined);
    },
    [api, vodItemId, offlineUri],
  );
  const stopSession = useCallback((sessionId: string) => void api.stopSession(sessionId).catch(() => undefined), [api]);
  /**
   * Stop a server session. One that stalled first gets its final stall count, so the server's end-of-session log line
   * and the admin's session details include the stalls that led to this reload or reconnect.
   */
  const endSession = useCallback(
    (pi: PlaybackInfo) => {
      const sid = pi.sessionId;
      const totals = stalls.current.totals();
      const state = playingRef.current || player.status === 'loading' ? 'playing' : 'paused';
      const flush = totals.stalls ? api.sessionProgress(sid, { positionMs: Math.round(posRef.current), state, sessionId: sid, itemId: vodItemId ?? undefined, ...totals }).catch(() => undefined) : Promise.resolve();
      void flush.finally(() => api.stopSession(sid).catch(() => undefined));
    },
    [api, vodItemId, player],
  );

  /** Live TV and catch-up: the viewer's settings choose the subtitles of the first load. */
  const applySubtitleDefaults = useCallback(
    (pi: PlaybackInfo) => {
      if (!firstLoad.current) return;
      firstLoad.current = false;
      // Shared rules (primary + secondary language; foreign audio turns full subtitles on in Auto).
      const audioNow = pickAudio(pi.audioStreams, prefs ?? {}, pi.originalLanguage ?? null) ?? pi.audioStreams.find((a) => a.default) ?? pi.audioStreams[0];
      const pick = pickSubtitle(pi.subtitles, prefs ?? {}, audioNow?.language ?? null);
      setSub(pick ? { kind: 'server', track: pick } : { kind: 'off' });
    },
    [prefs],
  );
  /** A film's stream takes over: show the sound and subtitle the server found in its file. `burn`: asked for in the picture. */
  const showTracks = useCallback((pi: PlaybackInfo, burn: boolean) => {
    const shown = tracksAfter(follow.current, pi, burn);
    follow.current = shown.follow;
    openKind.current = null;
    numberNow.current = (index) => index;
    burnRef.current = shown.burned;
    burnedRef.current = shown.burned;
    setAudioIndex(shown.audio);
    let on = shown.subtitle;
    if (on === undefined) {
      // An older server doesn't say which one is on: the viewer's settings choose, unless one is or it was switched off.
      on = olderTracks(shown.follow, pi, prefsRef.current ?? {}).subtitle;
      follow.current = fileTracks(shown.follow, { subtitle: on });
    }
    const track = pi.subtitles.find((x) => x.index === on);
    // The same text keeps its object: a new one would be fetched again on every seek that needs a new stream.
    if (shown.burned && on != null) setSub({ kind: 'burn', index: on });
    else setSub((v) => (!track ? { kind: 'off' } : v.kind === 'server' && v.track.index === track.index && v.track.url === track.url ? v : { kind: 'server', track }));
    if (shown.newFile) {
      // AutoSync results go by the numbers of the file they were made for.
      setSyncMaps({});
      setAutoRefIndex(null);
    }
  }, []);

  // ----- casting -----
  /** Request a Chromecast-friendly stream and load it on the receiver. */
  const castLoadRef = useRef<(startMs: number | undefined, opts: { bitrate?: number | null; burn?: boolean; kind?: FileKind; keepPause?: boolean }) => Promise<void>>(async () => undefined);
  castLoadRef.current = async (startMs, opts) => {
    const client = castClientRef.current;
    if (!client) return;
    seekReload.current?.cancel();
    const gen = ++loadGen.current;
    // Overtaken by another load (or the player closed), or no longer casting.
    const stale = () => gen !== loadGen.current || !castingRef.current;
    const loadStream = castHold.current.streamAsked(!!opts.keepPause);
    const going = { state: 'loading' as const };
    if (target.kind === 'vod') {
      castGoing.current = going;
      openKind.current = kindOver(openKind.current, opts.kind ?? 'carry');
      burnRef.current = opts.burn ?? burnRef.current;
    }
    const burn = burnRef.current;
    setLoading(true);
    setError(null);
    try {
      try {
        player.pause();
      } catch {
        /* nothing loaded */
      }
      const prev = infoRef.current;
      if (prev) {
        infoRef.current = null;
        endSession(prev);
      }
      const liveNow = target.kind === 'live' && !catchup;
      const ask =
        target.kind === 'live'
          ? api.playChannel(channelId, { ...(catchup ? { catchupStart: catchup.start, catchupDurationMin: catchup.durationMin } : {}), forceHls: true })
          : api.playback(target.itemId, castPlaybackBody({
              startMs, file: fileFields(follow.current, openKind.current ?? 'carry'), burn,
              deviceProfile: castDeviceProfile('video', opts.bitrate === undefined ? maxBitrate : opts.bitrate),
            }));
      const pi = await answerOf(ask, stale, stopSession);
      if (!pi) return;
      infoRef.current = pi;
      // The receiver's stalls aren't seen here: its reports must not carry the phone's (an open one grew in each).
      stalls.current = stallLog();
      setInfo(pi);
      if (target.kind === 'live') applySubtitleDefaults(pi);
      else showTracks(pi, burn);
      castOffsetRef.current = pi.streamStartMs ?? 0;
      if (pi.durationMs) setDur(pi.durationMs);
      const mediaInfo = castMediaInfo(api, pi, {
        live: liveNow,
        title: target.kind === 'live' && channel ? channel.name : pi.title,
        subtitle: target.kind === 'live' ? channel?.nowPlaying?.title ?? pi.subtitle : pi.subtitle,
        posterPath: pi.posterUrl ?? pi.backdropUrl ?? channel?.logoUrl,
      });
      castUrlRef.current = mediaInfo.contentUrl;
      const from = pi.startMs || startMs || 0;
      const paused = await loadStream(client, { mediaInfo, startTime: liveNow ? undefined : Math.max(0, (from - castOffsetRef.current) / 1000) }, () => roomRef.current);
      if (stale()) return;
      // Nothing changes on a TV that stays paused, so nothing else tells the server (which ends a silent 'playing' session).
      if (paused) report('paused');
      // A seek since then has a place of its own, and a stream for it is next.
      const moved = target.kind === 'vod' && castGoing.current !== going;
      if (!liveNow && !moved) setPos(from);
      if (target.kind === 'vod' && !moved) castGoing.current = { state: 'told' };
      setCastTick((n) => n + 1);
    } catch (e) {
      if (stale()) return;
      if (castGoing.current === going) castGoing.current = null;
      // A live channel's server codes (tuner_busy, no_signal, transcoder_busy) in the interface language, as without casting.
      setError(liveStartErrorText(e, tx('app.videoPlayerScreen.couldNotStartCasting')));
    } finally {
      if (gen === loadGen.current) setLoading(false);
    }
  };
  /** A seek on the Chromecast: in the stream it plays when that has the place, else in a new one from there. */
  const castSeekRef = useRef<(ms: number) => void>(() => undefined);
  const castSeek = (ms: number) => {
    const tell = () => void castClientRef.current?.seek({ position: Math.max(0, (ms - castOffsetRef.current) / 1000) }).catch(() => undefined);
    if (isLive) return tell();
    seekReload.current?.cancel();
    const pi = infoRef.current;
    // While it has no stream (one is on its way, or failed) there is nothing to seek in.
    const none = !pi || castGoing.current?.state === 'loading' || !castState.current;
    const going = { state: none ? 'loading' as const : 'checking' as const };
    castGoing.current = going;
    void (none ? Promise.resolve(false) : streamHas(pi, ms, (signal) => fetch(api.absolute(pi.url), { headers: api.headersFor(pi.url), signal }).then((r) => r.text()))).then((has) => {
      if (castGoing.current !== going || !castingRef.current) return; // another seek or stream since
      if (!has) return restartAt(ms);
      castGoing.current = { state: 'told' };
      tell();
    });
  };
  castSeekRef.current = castSeek;

  // ----- loading -----
  const loadGen = useRef(0);
  /** The load whose source is on the player (errors from an older source, whose session we stopped, are ignored). */
  const attachedGen = useRef(0);
  /** The current load's source has loaded: until then a "played to end" is not real (see the playToEnd listener). */
  const sourceReady = useRef(false);
  /** Where the last load was asked to start (undefined = the server's resume point), for reloads before the first timeUpdate. */
  const lastStartRef = useRef<number | undefined>(undefined);
  /** Position to reload at: posRef is still 0 until the first timeUpdate, which would lose the resume point. */
  const resumeAt = () => posRef.current || lastStartRef.current;
  /** The load generation that has played: a later error is a dropout to recover from, not a stream that can't start. */
  const playedGen = useRef(-1);
  /** Paused with the film's stream on screen: when the player starts another one by itself, that stays paused too. */
  const viewerPaused = useRef(false);
  const reconnects = useRef(reconnectBudget());
  /** When the current load first played: stalls in the next few seconds are the start-up fill. */
  const playingSince = useRef<number | null>(null);
  /** The measurement (bits/s) the current load was started with: a single transcode's bitrate follows from it. */
  const startedWithBps = useRef<number | null>(null);
  /** Last Auto-quality step-down check (cooldown), and the last step-down that reloaded (stallAbr.ts StepDown). */
  const stepCheckAt = useRef<number | null>(null);
  const steppedDown = useRef<StepDown | null>(null);
  /** Looks at a stall again once it has lasted LONG_STALL_MS (noteStall). */
  const longStall = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the user last seeked: the buffering that follows is the seek's, not a stall. */
  const seekAt = useRef(0);
  /** A live channel this device couldn't play as sent, now asked for with its video re-encoded (failurePolicy.ts). */
  const reencodeFor = useRef<string | null>(null);
  /**
   * The attached load's channel when it is a live channel asked for as sent (the app asked for no re-encode, not
   * catch-up), else null. The server may still have re-encoded it to fit the connection: its answer then names the
   * bitrate (maxBitrate).
   */
  const attachedCopy = useRef<string | null>(null);
  /**
   * A live channel whose copy has played on this screen: it decodes here, so a reconnect that fails before its first
   * frame is the network's and never marks the channel as needing the re-encode (failurePolicy.ts `copyPlayed`).
   */
  const copyPlayedFor = useRef<string | null>(null);
  /**
   * The same for a live channel's re-encode (the server's choice to fit the connection, or the app's ask): it played
   * here, so a reconnect of a re-encode that fails before its first frame is the network's too. It says nothing about
   * the copy, which may still not decode here.
   */
  const reencodePlayedFor = useRef<string | null>(null);
  /**
   * A failure nothing automatic will fix (failurePolicy.ts 'fail'): a steady error overlay. The player is unloaded and
   * the server session ended, which frees a live channel's shared job and its tuner; the old source's events and any
   * load still in flight no longer count. Only Retry, a quality or audio choice, another channel or Close clear it.
   * Not for the Chromecast's own errors (casting keeps setError: the local player isn't playing then).
   */
  const failRef = useRef<(message: string) => void>(() => undefined);
  failRef.current = (message) => {
    reportProblem(isLive ? 'live tv' : 'video', message, vodItemId);
    errorRef.current = message;
    setError(message);
    setLoading(false);
    // The resume point as it stands (the 10-s reports can be behind), as on leaving the screen.
    if (!isLive && sourceReady.current) report('paused');
    loadGen.current++;
    sourceReady.current = false;
    if (longStall.current) clearTimeout(longStall.current);
    try {
      player.pause();
      player.replace(null);
    } catch {
      /* released */
    }
    const pi = infoRef.current;
    if (pi) {
      infoRef.current = null;
      endSession(pi);
    }
  };
  const fail = (message: string) => failRef.current(message);
  /** A film from the server, whose files failurePolicy.ts can choose between. */
  const film = !isLive && !offlineUri;
  /** What failurePolicy.ts asks about them. A server that doesn't name the main file (an older one) plays only the one it is asked for. */
  const filesLeft = () => {
    const f = follow.current;
    const older = f.playing !== null && f.main === null;
    return { canPlayOther: film && !older && fileFailed(f) !== null, gone: fileGone(f), mainLeft: mainLeft(f) };
  };
  /** The film's file can't be played here, or is gone: go on at the same place with what comes next (fileFollow.ts `fileFailed`). */
  const nextFileRef = useRef<(startMs: number | undefined) => void>(() => undefined);
  nextFileRef.current = (startMs) => {
    follow.current = fileFailed(follow.current) ?? follow.current;
    flash(tx('player.switchingStream'));
    void load(startMs, { paused: viewerPaused.current });
  };
  /** The film's start was refused: whether another file is next. The file asked for; where the server chose, the one it chose before. */
  const startRefused = useRef<(e: unknown) => boolean>(() => false);
  startRefused.current = (e) => failureAction({
    source: 'request', played: hasShown(fileFields(follow.current, openKind.current ?? 'carry').mediaId ?? follow.current.playing),
    streamFailed: e instanceof ApiError && e.code === 'stream_failed', ...filesLeft(),
    liveNow: isLive, offline: !!offlineUri, casting: castingRef.current, reencoded: false, copyPlayed: false, take: () => false,
  }) === 'otherFile';
  const load = useCallback(
    async (startMs: number | undefined, opts: { bitrate?: number | null; paused?: boolean; auto?: boolean; burn?: boolean; measuredBps?: number | null; /** A film: fileFollow.ts. */ kind?: FileKind; /** Casting: cast/pause.ts. */ keepPause?: boolean } = {}) => {
      lastStartRef.current = startMs;
      // Any load supersedes a coalesced reload that has not run yet.
      seekReload.current?.cancel();
      skips.current.cancel();
      if (castingRef.current) return castLoadRef.current(startMs, opts);
      // Only the newest load may attach: a slower earlier one (fast zapping, a change while Auto
      // quality measures, leaving mid-request) stops its own session instead.
      const gen = ++loadGen.current;
      sourceReady.current = false;
      movieStart.current = null;
      const target = targetRef.current;
      const stale = (p: PlaybackInfo | null) => {
        if (gen === loadGen.current) return false;
        if (p) stopSession(p.sessionId);
        return true;
      };
      setLoading(true);
      errorRef.current = null;
      setError(null);
      try {
        const prev = infoRef.current;
        if (prev) {
          infoRef.current = null;
          endSession(prev);
        }
        let pi: PlaybackInfo | null = null;
        let measured: number | null = null;
        let uri: string;
        /** A live channel asked for as sent: its channel id (see attachedCopy). */
        let copy: string | null = null;
        if (target.kind === 'vod' && offlineUri) {
          uri = offlineUri;
        } else if (target.kind === 'live') {
          // What this device decodes: the server copies a channel it can play and re-encodes only one it can't. A
          // channel that needed the re-encode on this device (this screen or earlier this app session) asks for it.
          const capabilities = liveDecodeCapabilities(nativeCapabilities(), currentPlatform(), await getLiveDecode());
          // Auto quality: the server re-encodes a restreamed channel at what this connection carries (8 Mbps used to
          // go to everyone, and a phone on mobile data froze). A stall step-down passes its fresh measurement.
          measured = (opts.auto ?? autoRef.current) ? opts.measuredBps ?? (await measureBandwidth(api)) : null;
          if (stale(null)) return;
          const reencode = reencodeFor.current === channelId || liveReencodeRemembered(liveReencodeKey(api.baseUrl, channelId));
          pi = await api.playChannel(channelId, {
            ...(catchup ? { catchupStart: catchup.start, catchupDurationMin: catchup.durationMin } : {}),
            ...(capabilities ? { capabilities } : {}),
            ...(reencode ? { reencode: 'always' } : {}),
            ...(measured && measured >= 1000 ? { measuredBandwidth: Math.round(measured / 1000) } : {}),
          });
          if (stale(pi)) return;
          uri = api.absolute(pi.url);
          copy = catchup || reencode ? null : channelId;
        } else {
          const auto = opts.auto ?? autoRef.current;
          openKind.current = kindOver(openKind.current, opts.kind ?? 'carry');
          const burn = (burnRef.current = opts.burn ?? burnRef.current);
          // A stall step-down passes the fresh measurement it decided on.
          measured = auto ? opts.measuredBps ?? (await measureBandwidth(api)) : null;
          if (stale(null)) return;
          // Same builder as the instant-play warm-up (warmup.ts), so a prepared stream is adopted.
          pi = await answerOf(api.playback(target.itemId, videoPlaybackRequest({
            startMs, file: fileFields(follow.current, openKind.current), burn, auto,
            bitrate: opts.bitrate === undefined ? maxBitrate : opts.bitrate, measuredBps: measured, prefs: prefsRef.current,
            external: player.isExternalPlaybackActive,
          })), () => gen !== loadGen.current, stopSession);
          if (!pi) return;
          uri = api.absolute(pi.url);
          showTracks(pi, burn);
        }
        infoRef.current = pi;
        setInfo(pi);
        if (pi && target.kind === 'live') applySubtitleDefaults(pi);
        const initialStart = (pi ? pi.startMs ?? startMs : startMs) ?? null;
        pendingStartRef.current = initialStart;
        movieStart.current = movieStartGuard(target.kind === 'vod' && !!pi?.isHls, initialStart, pi?.streamStartMs);
        if (movieStart.current || (initialStart != null && initialStart > 0)) {
          posRef.current = initialStart ?? 0;
          setPos(initialStart ?? 0);
        }
        if (pi?.startMs != null) lastStartRef.current = pi.startMs;
        attachedGen.current = gen;
        attachedCopy.current = copy;
        if (!opts.paused) viewerPaused.current = false;
        stalls.current = stallLog();
        playingSince.current = null;
        startedWithBps.current = measured;
        offsetRef.current = pi?.streamStartMs ?? 0;
        if (pi?.durationMs) setDur(pi.durationMs);
        else if (offlineItem?.durationMs) setDur(offlineItem.durationMs);
        const artwork = offlineUri
          ? offlineRec?.posterUri ?? offlineRec?.backdropUri ?? undefined
          : pi?.posterUrl ? api.image(pi.posterUrl, 600) ?? undefined : undefined;
        player.replace({
          uri,
          contentType: pi?.isHls ? 'hls' : 'auto',
          headers: offlineUri ? undefined : api.headersFor(uri),
          metadata: { title: pi?.title ?? offlineItem?.title, artist: pi?.subtitle ?? undefined, artwork },
        });
        if (!opts.paused) player.play();
      } catch (e) {
        if (gen !== loadGen.current) return;
        if (startRefused.current(e)) return nextFileRef.current(startMs);
        // Any other failed play request is final (failurePolicy.ts): asking again at once, or re-encoded, takes another
        // tuner or encoder slot. Server codes (tuner_busy, no_signal, transcoder_busy) in the interface language.
        fail(liveStartErrorText(e, tx('app.externalPlayerScreen.playbackFailed')));
      }
    },
    [api, offlineUri, offlineRec?.posterUri, offlineRec?.backdropUri, channelId, catchup, maxBitrate, player, offlineItem, applySubtitleDefaults, showTracks, endSession, stopSession],
  );
  reloadAt.current = (ms) => void load(ms, { keepPause: true });

  /**
   * Playback went wrong after the request (failurePolicy.ts): reload a stream that had been playing (a bounded number of
   * times), try a live channel this device can't play as sent once more re-encoded by the server (as the web player
   * does), go on with another file of the film, wait, or fail with `message`. True when playback goes on. Timers and
   * the stall watch call it via recoverRef.
   */
  const recover = (source: Exclude<FailureSource, 'request'>, message: string): boolean => {
    const key = liveReencodeKey(api.baseUrl, channelId);
    // This load is already a re-encode (the server names its bitrate): asking for the re-encode would change nothing
    // and be remembered for the app session (a copy at home would then be re-encoded).
    const reencodeLoad = isLive && !!infoRef.current?.maxBitrate;
    if (film && source === 'player') follow.current = fileStopped(follow.current);
    const action = failureAction({
      source,
      // A film's reconnect that fails before its first picture is the network's, when the file has been shown before.
      played: playedGen.current === loadGen.current || (film && hasShown(infoRef.current?.mediaId)),
      streamFailed: false,
      ...filesLeft(),
      copyPlayed: copyPlayedFor.current === channelId || (reencodeLoad && reencodePlayedFor.current === channelId),
      liveNow: isLive && !catchup,
      offline: !!offlineUri,
      casting: castingRef.current,
      reencoded: reencodeLoad || reencodeFor.current === channelId || liveReencodeRemembered(key),
      take: () => reconnects.current.take(),
    });
    if (action === 'reconnect') {
      if (isLive && !catchup) void load(0);
      // For a silent stall, preserve native pause intent across replace() as on a quality change.
      // An explicit player error still needs play() on the new source, unless the viewer had paused.
      else void load(resumeAt(), { paused: viewerPaused.current || (source === 'stall' && !player.playing) });
      return true;
    }
    if (action === 'otherFile') {
      nextFileRef.current(resumeAt());
      return true;
    }
    if (action === 'reencode') {
      reencodeFor.current = channelId;
      // Remembered for the app session (the next tune of this channel asks for the re-encode at once), unless a
      // re-encode of it already played on this screen: the copy the server returned after it (a faster connection)
      // may have failed for the network, and a copy at home would then be re-encoded for the rest of the session.
      if (reencodePlayedFor.current !== channelId) rememberLiveReencode(key);
      void load(0);
      return true;
    }
    if (action === 'fail') fail(message);
    return false;
  };
  const recoverRef = useRef(recover);
  recoverRef.current = recover;

  /** Playback stopped to buffer while meant to play. Not a stall: a load or reload starting, a seek, casting. */
  const noteStall = () => {
    if (castingRef.current || attachedGen.current !== loadGen.current || playedGen.current !== loadGen.current) return;
    if (pendingStartRef.current != null || seekReload.current?.pending() != null || Date.now() - seekAt.current < SEEK_SETTLE_MS) return;
    stalls.current.begin();
    maybeStepDown();
    // One long stall says as much as two short ones: look again if this one is still open then.
    if (longStall.current) clearTimeout(longStall.current);
    longStall.current = setTimeout(maybeStepDown, LONG_STALL_MS);
  };

  /**
   * Auto quality on a stream the player can't adapt itself (adaptiveMode 'restart': direct play, a remux, a single
   * transcode), like the web player: after two stalls within a minute or one long one, measure again (past the
   * remembered figure) and, when the connection carries less than the stream needs, reload lower at the same spot.
   * Manual quality is left alone.
   */
  const maybeStepDown = () => {
    const pi = infoRef.current;
    // Live too: a re-encoded channel says its bitrate (maxBitrate) and is restarted lower like a single transcode. Not
    // catch-up: asking again starts the programme over from its start (1.0.32 servers still answer 'restart' for it).
    if (!autoRef.current || !pi || pi.adaptiveMode !== 'restart' || offlineUri || catchup) return;
    const now = Date.now();
    if (!stepDownDue(stalls.current.starts(), { now, playingSince: playingSince.current, lastTry: stepCheckAt.current, openSince: stalls.current.openSince() })) return;
    const streamKbps = restartStreamKbps(pi, startedWithBps.current);
    // Not known (a transcode started without a measurement): nothing to hold a measurement against.
    if (streamKbps == null) return;
    stepCheckAt.current = now;
    const gen = loadGen.current;
    // The answer takes up to 2.5 s: it counts only if nothing changed meanwhile (another load, Auto off, a cast).
    void measureBandwidth(api, { force: true }).then((fresh) => {
      if (gen !== loadGen.current || !autoRef.current || castingRef.current) return;
      const bps = stepDownBps(fresh, streamKbps, { last: steppedDown.current, gen });
      if (bps == null) return;
      flash(tx('web.useAdaptive.loweredQualityDueTo', { value: '' }));
      // play() only when playback is moving. Otherwise the player is stalled or paused, and a pause made during a stall
      // (lock screen, AirPods out, the media notification) raises no event and leaves status 'loading'. Without play(),
      // the native player keeps its own play or pause across replace() (AVPlayer.rate, ExoPlayer playWhenReady): a
      // stall plays on in the lower stream, a pause stays paused (the statusChange listener then reports it).
      void load(resumeAt(), { measuredBps: bps, paused: !playingRef.current });
      // load() took its generation before its first await: the guard holds for that load only.
      steppedDown.current = { gen: loadGen.current, fromKbps: streamKbps };
    });
  };

  // A live playlist can stop advancing without an error. On iOS a growing HLS movie/episode
  // can also stay loading indefinitely. Watch the latter only after playback actually started.
  useEffect(() => {
    if (catchup || (!isLive && (Platform.OS !== 'ios' || !info?.isHls || offlineUri))) return;
    const clock = {
      get currentTime() {
        try {
          return player.currentTime;
        } catch {
          return 0;
        }
      },
      // Buffering ('loading') or playing counts as meant to move; paused by the user or the system does not.
      get paused() {
        try {
          return !(player.playing || (player.status === 'loading' && (isLive || stalls.current.openSince() != null)));
        } catch {
          return true;
        }
      },
      ended: false,
    };
    return watchStall(clock, () => {
      recoverRef.current('stall', tx('web.player.streamStopped'));
    }, {
      checkMs: isLive ? undefined : 2000,
      active: () => playedGen.current === loadGen.current && !castingRef.current && !errorRef.current &&
        (isLive || (AppState.currentState === 'active' && sourceReady.current && pendingStartRef.current == null &&
          seekReload.current?.pending() == null && Date.now() - seekAt.current >= SEEK_SETTLE_MS)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLive, catchup, channelId, info?.sessionId, info?.isHls, offlineUri, player]);

  // Live: AVPlayer can also just keep loading a channel it can't take as sent, with no error. A load that hasn't
  // played after LIVE_START_MS gets the re-encoded retry; loaded but not playing is the viewer's pause, not that.
  useEffect(() => {
    if (!info || !isLive || catchup || casting) return;
    const gen = attachedGen.current;
    const timer = setTimeout(() => {
      if (gen === loadGen.current && playedGen.current !== gen && !castingRef.current && !errorRef.current && player.status !== 'readyToPlay') recoverRef.current('noPicture', tx('app.videoPlayerScreen.theVideoCouldNot'));
    }, LIVE_START_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info]);

  // Initial load + live channel changes.
  useEffect(() => {
    if (target.kind === 'vod' && !downloadsReady) return;
    if (target.kind === 'vod' && target.audio != null) setAudioIndex(target.audio);
    // No start given (Continue Watching deep links, the next episode): undefined lets the server resume.
    const begin = (burn = false) => void load(target.kind === 'vod' ? target.startMs : 0, { kind: 'start', burn });
    if (target.kind !== 'vod' || offlineUri || typeof target.sub !== 'number') return begin();
    // A subtitle chosen on the title screen: only the title says whether it is one our overlay (or a Chromecast) can't draw.
    let left = false;
    // Whatever begins the film before the answer (a quality, a Chromecast) starts it here too.
    lastStartRef.current = target.startMs;
    const asked = follow.current;
    const before = loadGen.current;
    void askTitle(target.itemId).catch(() => null).then((it) => {
      if (left) return;
      const { follow: linked, burn } = linkedTracks(target.from ? it?.media?.find((m) => m.id === target.from) : it?.media?.[0], target.audio, target.sub, DRAWN_SUBTITLES);
      // Unless a track was picked meanwhile, or an answer has the tracks.
      if (it && follow.current === asked) follow.current = { ...linked, picked: asked.picked };
      // The film has begun meanwhile, with the quality chosen now: it isn't started again.
      if (loadGen.current !== before) return;
      // Burning in is converting, which a viewer may not be allowed.
      begin(burn && user?.allowTranscode !== false);
    });
    return () => {
      left = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId, catchup, downloadsReady]);

  // Stop the server session when leaving: flush final progress before DELETE /sessions/:id so the resume point isn't dropped.
  useEffect(
    () => () => {
      loadGen.current++; // a load still in flight stops its own session
      if (longStall.current) clearTimeout(longStall.current);
      const pi = infoRef.current;
      const ms = posRef.current;
      // Live too: the stall count must arrive before the session is gone.
      if (pi && !offlineUri) {
        const sid = pi.sessionId;
        void api
          .sessionProgress(sid, {
            positionMs: Math.round(ms), durationMs: Math.round(durRef.current) || undefined, state: 'stopped', sessionId: sid,
            itemId: target.kind === 'vod' ? target.itemId : undefined, ...stalls.current.totals(),
          })
          .catch(() => undefined)
          .finally(() => api.stopSession(sid).catch(() => undefined));
      } else {
        report('stopped');
      }
      // The server session is gone, so stop the receiver too (the cast session itself stays connected).
      if (castingRef.current && castUrlRef.current) void castClientRef.current?.stop().catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // ----- player events -----
  /** The film's stream shows its picture: a later failure is a dropout to reconnect from. */
  const pictureShown = () => {
    shownFiles.current.add(infoRef.current?.mediaId ?? '');
    follow.current = fileShown(follow.current);
  };
  useEventListener(player, 'timeUpdate', ({ currentTime, bufferedPosition }) => {
    if (castingRef.current) return;
    if (movieStart.current) {
      const action = movieStart.current(sourceReady.current, currentTime);
      if (action === 'wait') return;
      if (action === 'rewind') {
        player.currentTime = 0;
        return; // Never save the live edge as watched progress.
      }
      movieStart.current = null;
    }
    const ms = currentTime * 1000 + offsetRef.current;
    // Don't let an initial 0s timeUpdate before the resume seek settles clobber posRef back to 0.
    const pending = pendingStartRef.current;
    if (pending != null) {
      if (Math.abs(ms - pending) <= 2500) pendingStartRef.current = null;
      else if (currentTime < 1) return;
    }
    // The old stream keeps playing until a coalesced reload runs: keep showing where the user seeked to.
    if (seekReload.current?.pending() == null) setPos(ms);
    setBuffered(bufferedPosition > 0 ? bufferedPosition * 1000 + offsetRef.current : 0);
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (castingRef.current) return;
    if (isPlaying && attachedGen.current === loadGen.current) {
      playedGen.current = loadGen.current;
      playingSince.current ??= Date.now();
      if (isLive && !catchup && infoRef.current?.maxBitrate) reencodePlayedFor.current = channelId;
      else if (attachedCopy.current) copyPlayedFor.current = attachedCopy.current;
      if (film) pictureShown();
    }
    // Not a stall ('loading') or an error, nor the old source while another one takes its place.
    if (isPlaying) viewerPaused.current = false;
    else if (film && player.status === 'readyToPlay' && sourceReady.current && attachedGen.current === loadGen.current) viewerPaused.current = true;
    // AVPlayer and ExoPlayer report a stall as status 'loading' before playing stops (counted there); make sure here.
    if (isPlaying) stalls.current.end();
    else if (player.status === 'loading') noteStall();
    setPlaying(isPlaying);
    // A stall is not a pause (no "paused" on the dashboard, no pause webhooks); playing again is reported at once.
    const state = progressStateFor(isPlaying, player.status);
    if (state && (infoRef.current || offlineUri)) report(state);
  });
  useEventListener(player, 'statusChange', ({ status: s, error: err }) => {
    if (castingRef.current) return;
    setLoading(s === 'loading');
    // Out of buffer while meant to play: a stall (diagnostics, Auto quality). Any other status ends one.
    if (s === 'loading') {
      if (playingRef.current) noteStall();
    } else {
      const stalled = stalls.current.openSince() != null;
      stalls.current.end();
      // A pause during a stall (lock screen, headphones out) raises no playingChange, as playing was already false. If
      // playback hasn't resumed shortly after the buffer is back, it was paused: say so, or the server keeps a
      // "playing" session that gets no reports and ends it as idle within minutes. Not at once: playingChange(true)
      // arrives just after this event when it plays on. A step-down reload keeps the player's own play or pause
      // (maybeStepDown), so its stream can come up paused with no playingChange either: the same check.
      if ((stalled || steppedDown.current?.gen === loadGen.current) && s === 'readyToPlay') {
        const gen = loadGen.current;
        setTimeout(() => {
          if (gen === loadGen.current && !castingRef.current && !player.playing && player.status === 'readyToPlay') report('paused');
        }, RESUME_AFTER_STALL_MS);
      }
    }
    // The old source can still fail after a quality / audio change stopped its session: only the attached load counts.
    if (s === 'error' && attachedGen.current === loadGen.current) {
      // Had been playing (fell behind the live window, network dropped, session ended): reconnect on its own. A live
      // channel that never played: once more re-encoded. Otherwise a steady error.
      recover('player', err?.message ?? tx('app.videoPlayerScreen.theVideoCouldNot'));
    }
    if (s === 'readyToPlay') {
      // Only the attached load clears an error: never a failed (unloaded) source, or the old one after a change.
      if (attachedGen.current === loadGen.current) setError(null);
      // A film that stays paused shows its picture without playing, and no playingChange comes to tell the server.
      if (film && viewerPaused.current && attachedGen.current === loadGen.current && playedGen.current !== loadGen.current && !player.playing) {
        pictureShown();
        report('paused');
      }
      // ExoPlayer / AVPlayer may ignore a seek issued during sourceLoad before readyToPlay: retry if still pending.
      const start = pendingStartRef.current;
      if (start != null) {
        const localS = (start - offsetRef.current) / 1000;
        if (localS > 0.5 && Math.abs(player.currentTime - localS) > 1.5) {
          player.currentTime = localS;
        } else {
          pendingStartRef.current = null;
        }
      }
    }
  });
  useEventListener(player, 'availableSubtitleTracksChange', ({ availableSubtitleTracks }) => setEmbeddedSubs(availableSubtitleTracks));
  useEventListener(player, 'sourceLoad', ({ duration, availableSubtitleTracks }) => {
    if (castingRef.current) return;
    sourceReady.current = true;
    if (attachedGen.current === loadGen.current) setError(null);
    setEmbeddedSubs(availableSubtitleTracks);
    const start = pendingStartRef.current;
    const pi = infoRef.current;
    const streamMs = duration * 1000;
    if (isLive && !catchup) {
      pendingStartRef.current = null;
      return;
    }
    if (catchup || !pi) {
      if (isFinite(streamMs) && streamMs > 0) setDur(streamMs);
      if (start && start > 500) player.currentTime = start / 1000;
      else pendingStartRef.current = null;
      if (!catchup) syncAfterLoad(start ?? 0);
      return;
    }
    // Work out whether the stream starts at 0 or at startMs (a transcode/remux started mid-file).
    const full = pi.durationMs ?? 0;
    let offset = 0;
    if (pi.streamStartMs !== undefined) offset = pi.streamStartMs;
    else if (start && start > 0) {
      if (isFinite(streamMs) && streamMs > 0 && full > 0) offset = Math.abs(streamMs - (full - start)) < Math.abs(streamMs - full) ? start : 0;
      else offset = pi.method === 'transcode' ? start : 0;
    }
    offsetRef.current = offset;
    setDur(full || (isFinite(streamMs) ? streamMs + offset : 0));
    if (start && start - offset > 500) {
      // Leave pendingStartRef armed so readyToPlay can retry if ExoPlayer/AVPlayer drops this early seek.
      player.currentTime = (start - offset) / 1000;
    } else {
      if (movieStart.current && player.currentTime > 2.5) player.currentTime = 0;
      pendingStartRef.current = null;
    }
    syncAfterLoad(start ?? 0);
  });
  const onEnded = () => {
    if (intro) return intro.next();
    // A live channel never ends: the provider closed its playlist, so tune in again.
    if (isLive && !catchup) return void recover('stall', tx('web.player.streamStopped'));
    if (marathon.onEnded()) return;
    const next = infoRef.current?.nextItemId;
    if (next && prefs?.autoplayNext !== false) goNext(next);
    else exit();
  };
  useEventListener(player, 'playToEnd', () => {
    // An unloaded (failed) player can report "ended": that must not move on to the next title or close the player.
    if (castingRef.current || errorRef.current) return;
    // expo-video's Android player is prepared empty when it is created, and an empty ExoPlayer reports "ended" at
    // once (seen ~0.6 s after mount, before the playback info arrived): a marathon then moved on to the next title.
    // Only a source that has loaded and has a length can really have ended.
    let length = 0;
    try {
      length = player.duration;
    } catch {
      /* released */
    }
    if (!sourceReady.current || !(length > 0 || posRef.current > 0)) return;
    onEnded();
  });
  // A broken cinema intro would leave the error panel up with no way on: go to the next intro or the movie.
  useEffect(() => {
    if (error && intro) intro.next();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  // ----- Chromecast session / status -----
  // Connect: move playback to the receiver at the current position. Disconnect: back to this device, paused.
  const wasCasting = useRef(casting);
  useEffect(() => {
    if (casting === wasCasting.current) return;
    wasCasting.current = casting;
    if (casting) {
      void castLoadRef.current(resumeAt(), { kind: 'start' });
    } else {
      castUrlRef.current = null;
      castGoing.current = null;
      viewerPaused.current = true;
      setControls(true);
      void load(resumeAt(), { kind: 'start', paused: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casting]);

  // Mirror the receiver's state into the UI and the progress reports.
  const castEndedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!castStatus) return;
    const st = castStatus.playerState;
    castHold.current.said(st);
    const nowPlaying = st === 'playing' || st === 'buffering';
    if (playingRef.current && st === 'paused') report('paused');
    setPlaying(nowPlaying);
    setLoading(st === 'loading' || st === 'buffering');
    const sid = infoRef.current?.sessionId ?? null;
    if (st === 'idle' && sid && castEndedFor.current !== sid) {
      if (castStatus.idleReason === 'finished') {
        castEndedFor.current = sid;
        report('stopped');
        onEnded();
      } else if (castStatus.idleReason === 'error') {
        castEndedFor.current = sid;
        setError(tx('app.videoPlayerScreen.theChromecastCouldNot'));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [castStatus]);
  useEffect(() => {
    if (!castStatus || (isLive && !catchup)) return;
    // Until it was told where to go, the receiver says where it was before.
    if (castGoing.current && castGoing.current.state !== 'told') return;
    // The start was refused: what the receiver still plays is the stream before, and Retry needs the place.
    if (film && !infoRef.current) return;
    castGoing.current = null;
    setPos(cast.positionMs + castOffsetRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast.positionMs, !!castStatus]);
  // Subtitles on the receiver: WebVTT text tracks 1..n in `info.subtitles` order.
  useEffect(() => {
    if (!casting || !castUrlRef.current) return;
    const subs = infoRef.current?.subtitles ?? [];
    const id = sub.kind === 'server' ? subs.findIndex((x) => x.index === sub.track.index) + 1 : 0;
    void castClientRef.current?.setActiveTrackIds(id > 0 ? [id] : []).catch(() => undefined);
  }, [casting, sub, castTick]);

  /** Play / pause whichever player is active. */
  const playAny = useCallback(() => {
    if (castingRef.current) {
      castHold.current.asked(false);
      void castClientRef.current?.play().catch(() => undefined);
    } else {
      viewerPaused.current = false;
      player.play();
    }
  }, [player]);
  const pauseAny = useCallback(() => {
    if (castingRef.current) {
      castHold.current.asked(true);
      void castClientRef.current?.pause().catch(() => undefined);
    } else {
      if (film) viewerPaused.current = true;
      player.pause();
    }
  }, [player, film]);

  // Session killed by an admin.
  useEffect(
    () =>
      on('sessionTerminated', (e) => {
        if (e.sessionId === infoRef.current?.sessionId) {
          const message = tx('app.videoPlayerScreen.playbackWasStoppedBy', { value: e.reason ? `: ${e.reason}` : '' });
          if (castingRef.current) {
            pauseAny();
            setError(message);
          } else fail(message);
        }
      }),
    [pauseAny],
  );

  // Progress every 10 s while playing, and flush immediately when backgrounded (OS may kill without unmount).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' || s === 'inactive') {
        const pausedHere = Platform.isTV && !castingRef.current;
        if (pausedHere) {
          try {
            player.pause();
          } catch {
            /* ignore */
          }
        }
        // A stall is not a pause (see playingChange): leaving mid-stall (Control Center, the app switcher, locking)
        // must not fire pause webhooks. A stall still open means to play, and the server was told 'playing' before it
        // began. On TV leaving pauses the player, which is a pause.
        const stalled = !castingRef.current && stalls.current.openSince() != null;
        report(playingRef.current || (stalled && !pausedHere) ? 'playing' : 'paused');
      }
    });
    return () => sub.remove();
  }, [player, report]);

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => report('playing'), 10000);
    return () => clearInterval(timer);
  }, [playing, report]);

  // Server subtitles: fetch + parse VTT.
  useEffect(() => {
    // Only when it changes: setting it on iOS waits for a loading stream (nativeTracks.ts).
    const nativeTrack = sub.kind === 'embedded' ? sub.track : null;
    try {
      if (!sameSubtitleTrack(player.subtitleTrack, nativeTrack)) player.subtitleTrack = nativeTrack;
    } catch {
      /* ignore */
    }
    if (sub.kind !== 'server') {
      setCues([]);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delay = 2000;
    // A track inside the video file is extracted as it is read: show what is there now and fetch again until the
    // server says it is complete, instead of waiting minutes for a long file to be read to the end.
    const base = api.withAuthQuery(sub.track.url);
    const url = `${base}${base.includes('?') ? '&' : '?'}partial=1`;
    const round = () => {
      fetch(url, { headers: api.headersFor(url) })
        .then(async (r) => {
          // An error reply (404, 401, a failed conversion…) is not a subtitle file: never parse its body as VTT.
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const complete = r.headers.get('X-Subtitle-Complete') !== '0';
          const txt = await r.text();
          if (!alive) return;
          setCues(parseVtt(txt));
          if (!complete) {
            timer = setTimeout(round, delay);
            delay = Math.min(10000, delay * 1.5);
          }
        })
        .catch(() => {
          if (!alive) return;
          setCues([]);
          flash(tx('app.videoPlayerScreen.subtitlesCouldNotBe'));
        });
    };
    round();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [sub, api, player, flash]);

  // Live: channel details + zapping list.
  useEffect(() => {
    if (!isLive) return;
    let alive = true;
    const fetchChannel = () => api.channel(channelId).then((c) => alive && setChannel(c)).catch(() => undefined);
    void fetchChannel();
    const timer = setInterval(fetchChannel, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [isLive, channelId, api]);
  useEffect(() => {
    if (target.kind !== 'live') return;
    // With now/next, for the surfing banner and the channel list; refreshed as programmes change.
    const load = () =>
      api
        .channels({ categoryId: target.categoryId, limit: 2000, withEpg: true })
        .then((r) => setChannelList(r.items))
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 5 * 60000);
    void AsyncStorage.getItem(FAV_ONLY_KEY).then((v) => setFavOnly(v === '1')).catch(() => undefined);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** What's on the tuned channel: the live details once they're in, else its entry in the list. */
  const tunedChannel = channel?.id === channelId ? channel : channelList.find((c) => c.id === channelId) ?? null;
  const surfChannels = useMemo(() => surfList(channelList, tunedChannel, favOnly), [channelList, tunedChannel?.id, tunedChannel?.radio, favOnly]);
  const showBanner = useCallback((ms: number | null = BANNER_MS) => {
    setBanner(true);
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
    bannerTimer.current = ms == null ? null : setTimeout(() => setBanner(false), ms);
  }, []);
  const tune = useCallback((id: string) => {
    if (surfTimer.current) clearTimeout(surfTimer.current);
    surfTimer.current = null;
    if (id !== channelIdRef.current) {
      lastChannelRef.current = channelIdRef.current;
      setCatchup(null);
      setChannelId(id);
    }
    setSurfPreview(null);
    setTyped(null);
    showBanner();
  }, [showBanner]);
  const cancelSurf = useCallback(() => {
    if (surfTimer.current) clearTimeout(surfTimer.current);
    surfTimer.current = null;
    setSurfPreview(null);
    setTyped(null);
    setBanner(false);
  }, []);
  // Every channel change brings the banner up for a few seconds, like a TV.
  useEffect(() => {
    if (isLive && channelId) showBanner();
  }, [isLive, channelId, showBanner]);
  useEffect(() => () => {
    if (surfTimer.current) clearTimeout(surfTimer.current);
    if (bannerTimer.current) clearTimeout(bannerTimer.current);
  }, []);
  const toggleFavOnly = () => {
    setFavOnly((v) => {
      void AsyncStorage.setItem(FAV_ONLY_KEY, v ? '0' : '1').catch(() => undefined);
      return !v;
    });
  };

  // ----- controls visibility -----
  const poke = useCallback(() => {
    setControls(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    if (screenReaderRef.current && !t.isTV) return;
    hideTimer.current = setTimeout(() => setControls(false), t.isTV ? 5000 : 4000);
  }, [t.isTV]);
  // A screen reader was turned on: bring the controls up (they then stay).
  useEffect(() => {
    if (screenReader && !t.isTV) poke();
  }, [screenReader, t.isTV, poke]);
  useEffect(() => {
    if (!playing || sheet || scrubbing || pendingSeek != null) {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      return;
    }
    if (controls) poke();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, sheet, scrubbing, pendingSeek]);

  // ----- actions -----
  const exit = useCallback(() => leave('/'), []);

  /** The error overlay's Retry: a fresh reconnect budget, and a live channel goes back to what this device decodes. */
  const retry = () => {
    reconnects.current.reset();
    if (isLive) {
      // Starting over: the copy is asked for again, and if it fails here again that is remembered (a re-encode that
      // played before Retry doesn't make it look like the network's).
      reencodeFor.current = null;
      reencodePlayedFor.current = null;
      forgetLiveReencode(liveReencodeKey(api.baseUrl, channelId));
    }
    void load(isLive && !catchup ? 0 : resumeAt());
  };

  const goNext = useCallback((nextId: string) => {
    report('stopped');
    if (inRoom) sync.broadcast('load', 0, nextId);
    router.replace(`/player/${nextId}` as never);
  }, [report, inRoom, sync]);

  // ----- random marathon, sleep timer, "are you still watching?" -----
  const marathon = useMarathon({ api, marathonId, itemId: vodItemId, itemType: offlineItem?.type ?? null, pos, dur, playing, player, report, exit });
  useEffect(() => {
    if (controls) marathon.noteInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controls]);

  const canSeek = !isLive || !!catchup;
  const seekTo = useCallback(
    (ms: number) => {
      if (!canSeek) return;
      seekAt.current = Date.now();
      // An explicit user seek supersedes any pending initial resume seek.
      movieStart.current = null;
      pendingStartRef.current = null;
      const d = durRef.current;
      const target = Math.max(0, d > 0 ? Math.min(ms, d - 1000) : ms);
      lastStartRef.current = target;
      const pi = infoRef.current;
      if (castingRef.current) {
        castSeekRef.current(target);
        setPos(target);
        setUpNextDismissed(false);
        return;
      }
      const streamS = (target - offsetRef.current) / 1000;
      const streamDur = player.duration;
      if (pi && pi.method !== 'direct' && (streamS < 0 || (isFinite(streamDur) && streamDur > 0 && streamS > streamDur - 1))) {
        skips.current.cancel();
        restartAt(target);
      } else {
        seekReload.current?.cancel();
        player.currentTime = Math.max(0, streamS);
        // The server reckons what a player of a converted film has in hand: from here on, not from the next report. One
        // that is older (it names no `mainFile`) would take it for such a report, and a look at the end for a film watched.
        if (film && pi?.method === 'transcode' && pi.mainFile) skips.current.skipped(() => report(viewerPaused.current ? 'paused' : 'playing', target));
      }
      setPos(target);
      setUpNextDismissed(false);
    },
    [canSeek, player, restartAt, film, report],
  );
  /** A seek the user asked for: also sent to the watch-together room. */
  const userSeek = useCallback(
    (ms: number) => {
      if (!canSeek) return;
      seekTo(ms);
      if (inRoom) sync.broadcast('seek', Math.max(0, ms));
    },
    [canSeek, seekTo, inRoom, sync],
  );
  const seekBy = useCallback((deltaMs: number) => {
    userSeek(seekFrom() + deltaMs);
    flash(`${deltaMs > 0 ? '+' : '−'}${Math.abs(deltaMs / 1000)}s`);
  }, [userSeek, flash]);

  const togglePlay = useCallback(() => {
    const isPlaying = castingRef.current ? playingRef.current : player.playing;
    if (isPlaying) {
      pauseAny();
      if (inRoom) sync.broadcast('pause', posRef.current);
    } else {
      playAny();
      if (inRoom) sync.broadcast('play', posRef.current);
    }
    AccessibilityInfo.announceForAccessibility(isPlaying ? tx('player.paused') : tx('player.a11y.playing'));
  }, [player, inRoom, sync, playAny, pauseAny]);

  // ----- watch together -----
  /** Apply a command from another room member. Never broadcasts (no echo). */
  const applyRemote = useCallback(
    (action: 'play' | 'pause' | 'seek', positionMs: number, by: string | null) => {
      const drift = Math.abs(positionMs - posRef.current);
      if (action === 'seek' || drift > 1500) {
        movieStart.current = null;
        // Source still loading: just move where it will start.
        if (pendingStartRef.current != null) pendingStartRef.current = positionMs;
        else seekTo(positionMs);
      }
      if (action === 'play') playAny();
      if (action === 'pause') pauseAny();
      if (by) flash(action === 'play' ? tx('app.videoPlayerScreen.pressedPlay', { by }) : action === 'pause' ? tx('app.videoPlayerScreen.paused', { by }) : tx('app.videoPlayerScreen.jumpedTo', { by, value: formatClock(positionMs) }));
    },
    [seekTo, playAny, pauseAny, flash],
  );
  const applyRef = useRef(applyRemote);
  applyRef.current = applyRemote;
  useEffect(() => {
    if (!syncOn || !vodItemId) return;
    return sync.register({
      itemId: vodItemId,
      // Live from the player, not posRef: that follows timeUpdate (every 0.5 s, plus a render), and a position up to
      // half a second stale makes the drift correction keep hunting. Casting / still loading: the last known one.
      getPositionMs: () => (castingRef.current || player.status !== 'readyToPlay' ? posRef.current : player.currentTime * 1000 + offsetRef.current),
      isPaused: () => (castingRef.current ? !playingRef.current : !player.playing),
      apply: (a, p, by) => applyRef.current(a, p, by),
      // Watch-together drift correction (a rate within ±5 % of normal) and buffering reports.
      setRate: (r) => {
        if (!castingRef.current) player.playbackRate = rateRef.current * r;
      },
      isBuffering: () => !castingRef.current && player.status === 'loading',
      // Only a stream that the receiver plays has a position. None after a refused start: that waits for Retry or a skip.
      isMoving: () => castingRef.current && (castGoing.current !== null || !infoRef.current || castState.current !== 'playing'),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncOn, vodItemId, sync.register, player]);

  /** Once a source has loaded inside a room: start everyone (if we sent the load) or catch up with the room. */
  const syncAfterLoadRef = useRef<(startMs: number) => void>(() => undefined);
  syncAfterLoadRef.current = (startMs: number) => {
    const room = sync.room;
    if (!inRoom || !room || !vodItemId) return;
    if (sync.consumeOwnLoad(vodItemId)) {
      sync.broadcast('play', startMs);
      return;
    }
    if (room.itemId && room.itemId !== vodItemId) return;
    const roomPos = sync.roomPosition();
    if (roomPos != null && Math.abs(roomPos - startMs) > 2000) seekTo(roomPos);
    if (room.state === 'playing') playAny();
    else pauseAny();
  };
  function syncAfterLoad(startMs: number) {
    syncAfterLoadRef.current(startMs);
  }

  /** Up/down: show the next channel in the banner and tune it once you rest on it (OK tunes it straight away). */
  const zap = useCallback(
    (dir: 1 | -1) => {
      
      if (!isLive || surfChannels.length < 2) return;
      const next = stepChannel(surfChannels, surfPreview?.id ?? channelId, dir);
      if (!next) return;
      if (next.id === channelId) return tune(next.id);
      setSurfPreview(next);
      showBanner(null);
      if (surfTimer.current) clearTimeout(surfTimer.current);
      surfTimer.current = setTimeout(() => tune(next.id), SURF_TUNE_MS);
    },
    [isLive, surfChannels, surfPreview, channelId, tune, showBanner],
  );

  // ----- player extras: speed, picture fit, rotation lock, episodes, pause overlay -----
  useEffect(() => {
    if (!castingRef.current) player.playbackRate = rate;
  }, [rate, player]);
  // Watch together runs on one clock at 1×: another speed would only make everyone seek.
  useEffect(() => {
    if (inRoom && rate !== 1) setRate(1);
  }, [inRoom, rate]);
  useEffect(() => {
    setPausedLong(false);
    if (playing || loading) return;
    const tm = setTimeout(() => setPausedLong(true), 5000);
    return () => clearTimeout(tm);
  }, [playing, loading]);
  useEffect(() => () => {
    void ScreenOrientation.unlockAsync().catch(() => undefined);
  }, []);
  const toggleRotationLock = useCallback(async () => {
    try {
      if (rotationLocked) await ScreenOrientation.unlockAsync();
      else await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
      setRotationLocked((x) => !x);
      AccessibilityInfo.announceForAccessibility(rotationLocked ? tx('player.a11y.rotationUnlocked') : tx('player.a11y.rotationLocked'));
    } catch {
      flash(tx('app.videoPlayerScreen.rotationLockIsNot'));
    }
  }, [rotationLocked, flash]);
  // Unfolded onto a display that ignores locks (or into Split View): drop the lock instead of showing a stale state.
  useEffect(() => {
    if (lockAvailable || !rotationLocked) return;
    setRotationLocked(false);
    void ScreenOrientation.unlockAsync().catch(() => undefined);
  }, [lockAvailable, rotationLocked]);
  useEffect(() => {
    if (sheet !== 'episodes' || !vodItem?.parentId) return;
    api.children(vodItem.parentId, { sort: 'index', order: 'asc', limit: 500 }).then((r) => setEpisodes(r.items)).catch(() => setEpisodes([]));
  }, [sheet, vodItem?.parentId, api]);

  // ----- markers & up next -----
  const markers: Marker[] = info?.markers ?? offlineItem?.markers ?? [];
  const activeMarker = !isLive ? markers.find((m) => pos >= m.startMs && pos < m.endMs - 800) : undefined;
  const credits = markers.find((m) => m.type === 'credits');
  const nextId = info?.nextItemId ?? null;

  useEffect(() => {
    if (!activeMarker) return;
    const key = activeMarker.startMs;
    if (!shouldAutoSkip(prefs, activeMarker.type) || skipped.current.has(key)) return;
    skipped.current.add(key);
    // End credits (when asked for): straight to the next episode, else past them.
    if (activeMarker.type === 'credits') {
      if (nextId && !marathon.active && prefs?.autoplayNext !== false) goNext(nextId);
      else seekTo(activeMarker.endMs);
      return;
    }
    seekTo(activeMarker.endMs);
    flash(({ commercial: tx('app.player.adBreakSkipped'), recap: tx('app.player.recapSkipped'), preview: tx('app.player.previewSkipped'), intro: tx('app.player.introSkipped') } as Record<string, string>)[activeMarker.type] ?? tx('admin.serverImport.skipped'));
  }, [activeMarker, prefs, seekTo, flash, nextId, goNext, marathon.active]);

  const inCredits = !isLive && dur > 0 && (credits ? pos >= credits.startMs : dur > 120000 && dur - pos < 25000);
  /** The Up Next card takes over in the credits (autoplay on, not dismissed, no marathon / sleep timer). */
  const upNextDue = inCredits && !!nextId && !upNextDismissed && prefs?.autoplayNext !== false && !marathon.active && !marathon.sleepOn;
  useEffect(() => {
    if (!upNextDue || upNext || !nextId) return;
    setUpNext({ item: null, secondsLeft: 10 });
    api.item(nextId).then((it) => setUpNext((u) => (u ? { ...u, item: it } : u))).catch(() => undefined);
  }, [upNextDue, upNext, nextId, api]);
  // Seeking back out of the credits takes the card away (it comes back when they do).
  useEffect(() => {
    if (upNext && !inCredits) setUpNext(null);
  }, [upNext, inCredits]);
  // The credits' Skip button hides only while the Up Next card is (about to be) showing.
  const skipShown = !!activeMarker && !error && !marathon.card && !(upNext || (activeMarker.type === 'credits' && upNextDue));

  useEffect(() => {
    if (!upNext || !playing) return;
    if (upNext.secondsLeft <= 0) {
      if (nextId) goNext(nextId);
      return;
    }
    const timer = setTimeout(() => setUpNext((u) => (u ? { ...u, secondsLeft: u.secondsLeft - 1 } : u)), 1000);
    return () => clearTimeout(timer);
  }, [upNext, playing, nextId, goNext]);

  /** TV: move the pending seek target (preview + time shown on the bar) and commit it after a short pause. */
  // The pending value lives in a ref too: the commit (a seek, a room broadcast) must not run inside a state updater.
  const pendingSeekRef = useRef<number | null>(null);
  const dialSeek = (delta: number) => {
    const base = pendingSeekRef.current ?? seekFrom();
    const next = Math.max(0, Math.min(durRef.current || base, base + delta));
    pendingSeekRef.current = next;
    setPendingSeek(next);
    if (seekDialTimer.current) clearTimeout(seekDialTimer.current);
    seekDialTimer.current = setTimeout(() => {
      const p = pendingSeekRef.current;
      pendingSeekRef.current = null;
      setPendingSeek(null);
      if (p != null) userSeek(p);
    }, 900);
  };

  // ----- remote control (TV) -----
  const lastZap = useRef(0);
  const zapOnce = useCallback((dir: 1 | -1) => {
    // Channel keys can arrive both from react-native-tvos and from the native key hook (within a few ms of each other).
    if (Date.now() - lastZap.current < 120) return;
    lastZap.current = Date.now();
    zap(dir);
  }, [zap]);
  /** Under the error overlay a channel key tunes the next channel at once (its banner would be hidden). */
  const tuneNext = useCallback((dir: 1 | -1) => {
    if (Date.now() - lastZap.current < 120) return;
    lastZap.current = Date.now();
    const next = isLive ? stepChannel(surfChannels, channelId, dir) : null;
    if (next) tune(next.id);
  }, [isLive, surfChannels, channelId, tune]);
  useTVRemote((evt) => {
    const type = evt.eventType;
    // The error overlay's focused buttons own OK and the arrows: no channel list or play toggle underneath. A channel
    // key still changes the channel (the viewer's own change, which clears the error).
    if (error) {
      if (type === 'channelUp' || type === 'pageUp') tuneNext(1);
      else if (type === 'channelDown' || type === 'pageDown') tuneNext(-1);
      return;
    }
    if (type === 'channelUp' || type === 'pageUp') return zapOnce(1);
    if (type === 'channelDown' || type === 'pageDown') return zapOnce(-1);
    if (type === 'playPause') {
      togglePlay();
      return poke();
    }
    if (sheet) return;
    if (!controls && isLive) {
      // Live TV, like a TV remote: OK tunes the channel you're surfing to, else opens the channel list;
      // left jumps back to the last channel, right shows what's on.
      if (type === 'select') {
        if (surfPreview) return tune(surfPreview.id);
        if (surfChannels.length > 1) return setSheet('channels');
        togglePlay();
        return poke();
      }
      if (!canSeek && (type === 'left' || type === 'right')) {
        if (type === 'left' && lastChannelRef.current) return tune(lastChannelRef.current);
        return showBanner();
      }
    }
    if (!controls) {
      if (type === 'select') {
        // A visible Skip / Up Next button has focus and handles select itself.
        if (skipShown || upNext || intro || marathon.card) return;
        togglePlay();
        return poke();
      }
      if (type === 'left' || type === 'right' || type === 'swipeLeft' || type === 'swipeRight') {
        if (!canSeek) return;
        const fwd = type === 'right' || type === 'swipeRight';
        // With previews: bring up the bar and dial the seek in (thumbnail shows where you'll land), commit on pause.
        if (trickplay) {
          dialSeek(fwd ? 10000 : -10000);
          return poke();
        }
        if (type === 'left' || type === 'right') seekBy(fwd ? 10000 : -10000);
        return;
      }
      if (type === 'longLeft' || type === 'longRight' || type === 'rewind' || type === 'fastForward') {
        if (!canSeek) return;
        const delta = type === 'longRight' || type === 'fastForward' ? 30000 : -30000;
        if (trickplay) {
          dialSeek(delta);
          return poke();
        }
        seekBy(delta);
        return;
      }
      if (isLive && (type === 'up' || type === 'down')) return zap(type === 'up' ? 1 : -1);
      if (type === 'up' || type === 'down' || type === 'swipeUp' || type === 'swipeDown') return poke();
      return;
    }
    // Controls visible: scrub with left/right while the seek bar is focused.
    if (scrubFocused && canSeek && (type === 'left' || type === 'right' || type === 'longLeft' || type === 'longRight' || type === 'swipeLeft' || type === 'swipeRight')) {
      const step = type.startsWith('long') ? 60000 : 10000;
      dialSeek(type.endsWith('ight') ? step : -step);
    }
    poke();
  });

  // ----- extra remote keys (Android TV: digits, colour keys, Info, Guide, channel/track keys) -----
  const numberEntry = useMemo(() => createNumberEntry(
    (num) => {
      const { exact } = matchNumber(channelList, num);
      if (exact) tune(exact.id);
      else {
        cancelSurf();
        flash(tx('app.videoPlayerScreen.noChannel', { num }));
      }
    },
    // Show the channel you're heading for as you type.
    (digits) => {
      if (surfTimer.current) clearTimeout(surfTimer.current);
      setTyped(digits);
      setSurfPreview(matchNumber(channelList, digits).preview);
      showBanner(null);
    },
  ), [channelList, flash, tune, cancelSurf, showBanner]);
  useEffect(() => () => numberEntry.cancel(), [numberEntry]);
  useNativeRemoteKeys((key) => {
    if (error) {
      if (key === 'ChannelUp' || key === 'ChannelDown') tuneNext(key === 'ChannelUp' ? 1 : -1);
      else if (key === 'MediaStop') exit();
      return;
    }
    if (/^[0-9]$/.test(key)) {
      if (isLive) numberEntry.push(key);
      else if (canSeek && dur) userSeek((Number(key) / 10) * dur);
      return;
    }
    switch (key) {
      case 'ChannelUp': return zapOnce(1);
      case 'ChannelDown': return zapOnce(-1);
      case 'MediaTrackNext': return isLive ? zapOnce(1) : nextId ? goNext(nextId) : undefined;
      case 'MediaTrackPrevious': return isLive ? zapOnce(-1) : canSeek ? seekBy(-30000) : undefined;
      case 'MediaStop': return exit();
      case 'Info': case 'ColorF3Blue': return isLive && key === 'ColorF3Blue' && channelList.length > 1 ? setSheet('channels') : poke();
      case 'Guide': return router.push('/live/guide' as never);
      case 'ColorF0Red': case 'ClosedCaptionToggle': return setSheet('subs');
      case 'ColorF1Green': case 'AudioTrack': return audioStreams.length > 1 ? setSheet('audio') : undefined;
      case 'ColorF2Yellow':
        if (activeMarker) userSeek(activeMarker.endMs);
        return;
    }
  }, Platform.isTV);
  // Apple TV: match the display's range / frame rate to the content while it plays.
  // Display-mode banner when the TV switched (Settings → Playback → Match frame rate / resolution).
  useEffect(() => (Platform.isTV ? matchDisplayFor(info, flash) : undefined), [info?.sessionId]);

  useBackHandler(() => {
    // The error overlay: Back leaves the player (an Up Next card hidden under it must not take the key), even with
    // nothing behind it (leave()).
    if (error) {
      exit();
      return true;
    }
    if (surfPreview || typed) {
      numberEntry.cancel();
      cancelSurf();
      return true;
    }
    if (sheet) {
      setSheet(null);
      return true;
    }
    if (upNext) {
      setUpNext(null);
      setUpNextDismissed(true);
      return true;
    }
    if (t.isTV && controls && playing) {
      setControls(false);
      return true;
    }
    return false;
  });

  // ----- menus -----
  const audioStreams = info?.audioStreams ?? offlineItem?.media?.[0]?.audioStreams ?? [];
  const currentAudio = audioIndex ?? audioStreams.find((a) => a.default)?.index ?? audioStreams[0]?.index;
  const audioOptions: SheetOption<number>[] = audioStreams.map((a) => ({
    key: a.index,
    label: a.title ?? languageName(a.language),
    description: [a.language ? languageName(a.language) : null, a.codec.toUpperCase(), a.channels >= 6 ? (a.channels >= 8 ? '7.1' : '5.1') : a.channels === 2 ? tx('settings.audio.stereo') : a.channels === 1 ? tx('web.audioBadge.mono') : null].filter(Boolean).join(' · '),
    selected: a.index === currentAudio,
  }));
  const selectAudio = (index: number) => {
    setSheet(null);
    if (index === currentAudio) return;
    setAudioIndex(index);
    follow.current = fileTracks(follow.current, { audio: index });
    const pi = infoRef.current;
    const native = player.availableAudioTracks;
    const pos0 = audioStreams.findIndex((a) => a.index === index);
    // Not while a start has no answer: that one is for the sound before.
    if (!castingRef.current && openKind.current === null && (!pi || pi.method === 'direct' || pi.method === 'remux') && native.length === audioStreams.length && native[pos0]) {
      player.audioTrack = native[pos0];
    } else {
      void load(resumeAt());
    }
  };

  const subSections = useMemo(() => {
    // Only the preferred languages when asked (the track showing now always stays listed).
    const all = info?.subtitles ?? [];
    const preferred = visibleSubtitles(all, prefs ?? {});
    const serverTracks = sub.kind === 'server' && !preferred.some((s) => s.index === sub.track.index) ? [...preferred, sub.track] : preferred;
    const sections: { title?: string; options: SheetOption<string>[] }[] = [
      { options: [{ key: 'off', label: tx('player.off'), selected: sub.kind === 'off', icon: 'close-circle-outline' }] },
    ];
    if (serverTracks.length)
      sections.push({
        title: tx('settings.subtitles'),
        options: serverTracks.map((s) => ({
          key: `s:${s.index}`,
          label: s.title ?? languageName(s.language),
          description: [s.language ? languageName(s.language) : null, s.forced ? tx('item.forced') : null, s.default ? tx('item.default') : null].filter(Boolean).join(' · ') || undefined,
          selected: sub.kind === 'server' && sub.track.index === s.index,
        })),
      });
    // Bitmap formats our overlay can't draw: an explicit burn-in choice (the server transcodes).
    const burnable = info?.burnInSubtitles ?? [];
    // (Not offered for a Chromecast, but listed while one is on.)
    if (burnable.length && (!casting || sub.kind === 'burn'))
      sections.push({
        title: tx('app.videoPlayerScreen.burnedInBitmap'),
        options: burnable.map((s) => ({
          key: `b:${s.index}`,
          label: s.title ?? languageName(s.language),
          description: [(s.format ?? s.codec ?? 'bitmap').toUpperCase(), tx('app.player.burnedInByServer')].join(' · '),
          selected: sub.kind === 'burn' && sub.index === s.index,
        })),
      });
    // The platform's own subtitle renderer is only used without a server (offline downloads) and for live captions.
    if (embeddedSubs.length && !casting && (!info || isLive))
      sections.push({
        title: tx('app.videoPlayerScreen.inStream'),
        options: embeddedSubs.map((s, i) => ({ key: `e:${i}`, label: s.label || languageName(s.language), selected: sub.kind === 'embedded' && sub.track.id === s.id && sub.track.language === s.language })),
      });
    const more: SheetOption<string>[] = [];
    // Sync & delay: our own overlay draws server subtitles, so they can be moved (and AutoSynced) like on the web.
    if (sub.kind === 'server' && !casting) {
      more.push({ key: 'sync', label: tx('player.syncDelay'), description: syncMaps[sub.track.index] ? `${formatSubDelay(subDelayMs)} · ${tx('player.autoSync')}` : formatSubDelay(subDelayMs), icon: 'timer-outline' });
    }
    if (onlineVod) more.push({ key: 'online', label: tx('player.searchOnline'), description: tx('app.videoPlayerScreen.findAndDownloadSubtitles'), icon: 'cloud-download-outline' });
    if (more.length) sections.push({ title: tx('nav.more'), options: more });
    return sections;
  }, [info, embeddedSubs, sub, onlineVod, casting, prefs, subDelayMs, syncMaps]);
  /** Move server subtitles earlier / later (null = reset); kept for this title for the rest of the app session. */
  const nudgeSubtitles = (delta: number | null) => {
    const next = nudgeSubDelay(subDelayMs, delta);
    setSubDelayMs(next);
    if (vodItemId) {
      if (next) subDelays.set(vodItemId, next);
      else subDelays.delete(vodItemId);
    }
  };
  // AutoSync (web player › Sync & delay): retime the showing track against an embedded text track of the same file.
  const autoSyncRefs = sub.kind === 'server' ? (info?.subtitles ?? []).filter((s) => s.index !== sub.track.index && !s.external && !s.isImage) : [];
  const syncRef = autoSyncRefs.some((r) => r.index === autoRefIndex) ? autoRefIndex! : autoSyncRefs[0]?.index ?? null;
  const runAutoSync = async () => {
    if (sub.kind !== 'server' || syncRef == null || !vodItemId || !info?.mediaId) return;
    const track = sub.track;
    setAutoBusy(true);
    try {
      const r = await api.autoSyncSubtitles(vodItemId, { mediaId: info.mediaId, subtitleIndex: track.index, referenceIndex: syncRef });
      if (infoRef.current?.mediaId !== info.mediaId) return; // another file plays by now: the number is another subtitle's
      if (r.score < 0.3) {
        flash(tx('player.autoSyncNoMatch'));
        return;
      }
      setSyncMaps((m) => ({ ...m, [track.index]: r.map }));
      const kind = syncMovedKind(r.map);
      const moved = kind === 'parts' ? tx('web.videoPlayer.syncInParts') : kind === 'rate' ? tx('web.videoPlayer.syncFrameRateFixed') : `${(r.map.offsetMs / 1000).toFixed(2)} s`;
      flash(tx('web.videoPlayer.subtitlesSynced', { moved }));
    } catch (e) {
      flash(tx('player.autoSyncError', { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setAutoBusy(false);
    }
  };
  const selectSub = (key: string) => {
    if (key === 'online') return setSheet('online');
    if (key === 'sync') return setSheet('sync');
    setSheet(null);
    const [kind, idx] = key.split(':');
    const burn = kind === 'b';
    if (burn && sub.kind === 'burn' && sub.index === Number(idx)) return;
    if (film && kind !== 'e') {
      follow.current = fileTracks(follow.current, { subtitle: key === 'off' ? null : numberNow.current(Number(idx)) });
      // Leaving or entering burn-in needs a new stream.
      const again = subtitleRestarts(follow.current, burn, burnedRef.current, openKind.current, burnRef.current);
      if (again) void load(resumeAt(), { burn, kind: again });
    }
    if (key === 'off') return setSub({ kind: 'off' });
    if (kind === 'b') {
      setSub({ kind: 'burn', index: Number(idx) });
    } else if (kind === 's') {
      const tr = info?.subtitles.find((s) => String(s.index) === idx);
      if (tr) setSub({ kind: 'server', track: tr });
    } else {
      const tr = embeddedSubs[Number(idx)];
      if (tr) setSub({ kind: 'embedded', track: tr });
    }
  };

  const qualityOptions: SheetOption<string>[] = [
    { key: 'auto', label: tx('player.auto'), selected: autoQuality, description: autoQuality && info ? tx('app.videoPlayerScreen.adaptsToYourConnection', { method: info.method }) : tx('player.adapts') },
    ...QUALITY_OPTIONS.map((q) => ({ key: String(q.kbps ?? 'orig'), label: q.label, selected: !autoQuality && q.kbps === maxBitrate, description: !autoQuality && q.kbps == null && info ? tx('app.videoPlayerScreen.currently', { method: info.method }) : undefined })),
  ];
  const selectQuality = (key: string) => {
    setSheet(null);
    if (key === 'auto') {
      if (autoQuality) return;
      setAutoQuality(true);
      autoRef.current = true;
      void load(resumeAt(), { kind: 'start', auto: true });
      return;
    }
    const kbps = key === 'orig' ? null : Number(key);
    if (!autoQuality && kbps === maxBitrate) return;
    setAutoQuality(false);
    autoRef.current = false;
    setMaxBitrate(kbps);
    void load(resumeAt(), { kind: 'start', bitrate: kbps, auto: false });
  };

  /**
   * A subtitle was downloaded for the file `mediaId`: re-request playback at the current position, so that it is listed and
   * shown. Always called through the ref: a download can take long, and only what plays when it is done counts.
   */
  const subtitleDownloadedRef = useRef<(updated: SubtitleDownloadAnswer, mediaId?: string) => void>(() => undefined);
  subtitleDownloadedRef.current = (updated, mediaId) => {
    setSheet((v) => (v === 'online' ? null : v));
    flash(tx('app.videoPlayerScreen.subtitlesDownloaded'));
    setVodItem(updated);
    // Without the title's list from before (it didn't load), the new list and the name of the new one do.
    const change = subtitlesChanged(follow.current, burnRef.current, vodItem?.media ?? updated.media, updated.media, mediaId, updated.addedSubtitle);
    if (!change) {
      // Nothing to compare the new list with: ask again all the same, so that it is listed.
      if (!vodItem) void load(resumeAt(), { paused: viewerPaused.current });
      return;
    }
    follow.current = change.follow;
    // The menu and AutoSync's results go by number. What is on screen stays until the answer.
    const earlier = numberNow.current;
    numberNow.current = (index) => {
      const n = earlier(index);
      return n === null ? null : change.numberNow(n);
    };
    setSyncMaps((maps) => {
      const moved: typeof maps = {};
      for (const [index, map] of Object.entries(maps)) {
        const n = change.numberNow(Number(index));
        if (n !== null && n !== change.added) moved[n] = map;
      }
      return moved;
    });
    if (change.follow.subtitle === null) setSub({ kind: 'off' });
    void load(resumeAt(), { burn: change.burn, paused: viewerPaused.current });
  };

  const recordNow = async () => {
    if (!channel?.nowPlaying) return;
    try {
      await api.createRecording({ channelId: channel.id, programId: channel.nowPlaying.id });
      flash(tx('app.videoPlayerScreen.recordingScheduled'));
    } catch (e) {
      flash(e instanceof Error ? e.message : tx('app.videoPlayerScreen.couldNotRecord'));
    }
  };

  // ----- render -----
  // The user's subtitle style (Settings → Subtitles), as on the web/TV players.
  const ss = prefs?.subtitleStyle;
  // Positive delay = later: the cue due `subDelayMs` ago shows now.
  const subtitleText = sub.kind === 'server' && !casting
    ? activeCues(shownCues, pos - subDelayMs).map((c) => cleanCueText(c.text, ss)).filter(Boolean).join('\n')
    : '';
  const hdrOn = hdrActive(info?.videoRange);
  // The same drawing rules as Settings › Subtitle appearance's preview (subtitleStyle.ts).
  const subLook = subtitleLook(ss, Platform.OS, hdrSubtitleColor(ss, hdrOn));
  const subLift = subtitleLift(ss, t.isTV ? t.s(1080) : 600, t.isTV ? t.s(80) : 50);
  const lastChannel = lastChannelRef.current ? channelList.find((c) => c.id === lastChannelRef.current) : undefined;
  const channelSheetOptions: SheetOption<string>[] = !isLive ? [] : [
    ...(lastChannel ? [{ key: LAST_CHANNEL, label: tx('app.videoPlayerScreen.backTo', { value: channelLabel(lastChannel) }), icon: 'return-up-back' as const }] : []),
    ...(channelList.some((c) => c.favorite) ? [{ key: FAV_TOGGLE, label: favOnly ? tx('app.videoPlayerScreen.showAllChannels') : tx('app.videoPlayerScreen.favouritesOnly'), icon: (favOnly ? 'list' : 'star') as 'list' | 'star' }] : []),
    ...surfChannels.map((c) => ({ key: c.id, label: `${c.number != null ? `${c.number}  ` : ''}${c.name}`, description: c.nowPlaying?.title, selected: c.id === channelId })),
  ];
  const title = info?.title ?? offlineItem?.title ?? channel?.name ?? '';
  // OSD clock: the time now and when this ends (at the current speed).
  const clockNow = new Date();
  const clockText = `${clockNow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${dur > 0 && !isLive ? ` · ${tx('player.ends', { time: new Date(clockNow.getTime() + Math.max(0, dur - pos) / (rate || 1)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}` : ''}`;
  const subtitle = isLive ? (catchup ? tx('web.livePlayer.catchUp2', { value: formatTime(catchup.start) }) : channel?.nowPlaying?.title ?? null) : info?.subtitle ?? null;
  // ----- remote control (other devices) -----
  const remoteInfo = useRef({ title, subtitle, poster: null as string | null });
  remoteInfo.current = { title, subtitle, poster: info?.posterUrl ?? offlineItem?.posterUrl ?? channel?.logoUrl ?? null };
  const remoteHandle = useRef<(cmd: RemoteCommand) => void>(() => undefined);
  remoteHandle.current = (cmd) => {
    switch (cmd.action) {
      case 'play':
        playAny();
        if (inRoom) sync.broadcast('play', posRef.current);
        break;
      case 'pause':
        pauseAny();
        if (inRoom) sync.broadcast('pause', posRef.current);
        break;
      case 'togglePause':
        togglePlay();
        break;
      case 'stop':
        exit();
        break;
      case 'seek':
        if (typeof cmd.positionMs === 'number') userSeek(cmd.positionMs);
        break;
      case 'next':
        if (isLive) zap(1);
        else if (nextId) goNext(nextId);
        break;
      case 'previous':
        if (isLive) zap(-1);
        else userSeek(0);
        break;
      case 'setVolume':
        if (typeof cmd.volume === 'number') {
          const v = Math.max(0, Math.min(1, cmd.volume / 100));
          if (castingRef.current) void castClientRef.current?.setStreamVolume(v).catch(() => undefined);
          else player.volume = v;
          flash(tx('web.videoPlayer.volume', { value: Math.round(v * 100) }));
        }
        break;
    }
    if (cmd.fromDeviceName && cmd.action !== 'setVolume' && cmd.action !== 'stop') flash(`${cmd.fromDeviceName}: ${cmd.action === 'togglePause' ? (playingRef.current ? tx('player.pause') : tx('common.play')).toLowerCase() : cmd.action}`);
  };
  const { registerPlayer } = remote;
  useEffect(
    () =>
      registerPlayer({
        getState: () => {
          const ri = remoteInfo.current;
          let volume: number | null = null;
          try {
            volume = castingRef.current ? null : Math.round(player.volume * 100);
          } catch {
            /* released */
          }
          return {
            itemId: vodItemId,
            mediaId: isLive ? undefined : infoRef.current?.mediaId ?? follow.current.playing ?? undefined,
            channelId: isLive ? channelIdRef.current : null,
            title: ri.title || null,
            subtitle: ri.subtitle,
            posterUrl: ri.poster,
            positionMs: Math.round(posRef.current),
            durationMs: durRef.current > 0 ? Math.round(durRef.current) : null,
            paused: !playingRef.current,
            volume,
          };
        },
        handle: (cmd) => remoteHandle.current(cmd),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [registerPlayer, player],
  );
  const canPlayOn = remote.enabled && status === 'signed-in' && (isLive ? !catchup : !!vodItemId && !offlineUri);

  const pipSupported = !t.isTV && !casting && isPictureInPictureSupported();
  // The receiver is the screen while casting: keep the remote-control UI up.
  const showControls = (controls || casting) && !error;
  const iconSize = t.isTV ? t.s(30) : 26;
  /** The bottom bar's transparent fade above the scrubber (its paddingTop). */
  const BAR_FADE = 50;
  // Subtitles: above the controls bar (measured on phones, so a wrapped row doesn't cover them); in tabletop, at the
  // foot of the picture above the hinge; in book pose, in the start half, clear of the hinge.
  const subBottom = tabletop
    ? t.height - tabletop.videoHeight + 12 + subLift
    : (controls ? (t.isTV ? t.s(190) : Math.max(130, barHeight - BAR_FADE + 8)) : t.isTV ? t.s(60) : Math.max(36, insets.bottom + 8)) + subLift;
  const subBox = fold.kind === 'book' ? bookSubtitleBox(t.width, fold.hingeX) : { left: '8%' as const, right: '8%' as const };
  const seekBack = canSeek ? (
    <Focusable onPress={() => seekBy(-10000)} style={{ padding: 10 }} accessibilityRole="button" accessibilityLabel={tx('player.back10')}>
      <Icon name="play-back" color="#fff" size={34} />
    </Focusable>
  ) : isLive ? (
    <Focusable onPress={() => zap(-1)} style={{ padding: 10 }} accessibilityRole="button" accessibilityLabel={tx('app.videoPlayerScreen.previousChannel')}>
      <Icon name="chevron-up" color="#fff" size={34} />
    </Focusable>
  ) : null;
  const playPause = (
    <Focusable onPress={togglePlay} style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' }} accessibilityRole="button" accessibilityLabel={playing ? tx('player.pause') : tx('common.play')}>
      <Icon name={playing ? 'pause' : 'play'} color="#fff" size={42} />
    </Focusable>
  );
  const seekForward = canSeek ? (
    <Focusable onPress={() => seekBy(10000)} style={{ padding: 10 }} accessibilityRole="button" accessibilityLabel={tx('player.forward10')}>
      <Icon name="play-forward" color="#fff" size={34} />
    </Focusable>
  ) : isLive ? (
    <Focusable onPress={() => zap(1)} style={{ padding: 10 }} accessibilityRole="button" accessibilityLabel={tx('app.videoPlayerScreen.nextChannel')}>
      <Icon name="chevron-down" color="#fff" size={34} />
    </Focusable>
  ) : null;

  return (
    // The video is dark whatever the theme: a white TV focus ring (sheets switch back to the theme's).
    <FocusRingColor.Provider value="#FFFFFF">
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <StatusBar hidden />
      {/* The video takes over from the music, again on a channel change: no two soundtracks at once. */}
      <TakeOverAudio source={channelId} />
      <VideoView
        ref={viewRef}
        player={player}
        style={tabletop ? { position: 'absolute', top: 0, left: 0, right: 0, height: tabletop.videoHeight } : StyleSheet.absoluteFill}
        contentFit={fit}
        nativeControls={false}
        allowsPictureInPicture={pipSupported}
        startsPictureInPictureAutomatically={pipSupported}
        focusable={false}
      />

      {casting ? <CastingPanel deviceName={cast.deviceName} title={title} art={info?.backdropUrl ?? info?.posterUrl ?? channel?.logoUrl ?? null} /> : null}

      {/* TV: with the controls hidden nothing else can hold focus, and react-native-tvos only reports remote keys
          (D-pad, OK) while a view has it: surfing, seeking and OK did nothing. This invisible layer holds it. */}
      {t.isTV && !showControls && !sheet && !upNext && !skipShown && !error && !intro && !marathon.card ? (
        <Pressable
          style={StyleSheet.absoluteFill}
          focusable
          {...({ hasTVPreferredFocus: true } as object)}
          onPress={() => undefined}
          accessibilityLabel={tx('settings.deviceCaps.player')}
        />
      ) : null}

      {/* Tap layer (phones) */}
      {!t.isTV ? (
        <PlayerGestures
          height={t.height}
          onTap={() => (controls ? setControls(false) : poke())}
          onSeek={canSeek ? (deltaMs) => userSeek(seekFrom() + deltaMs) : undefined}
          onGuardTaps={guardTaps}
          getVolume={() => player.volume}
          setVolume={(v) => {
            player.volume = v;
            player.muted = v === 0;
          }}
        />
      ) : null}

      {/* Paused for a while: what this is (title, episode, synopsis). */}
      {pausedLong && !showControls && !sheet && vodItem ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: t.isTV ? t.space.gutter : Math.max(insets.left, t.space.gutter), right: '30%', bottom: t.isTV ? t.s(120) : Math.max(60, insets.bottom + 24), gap: 4 }}>
          <T variant="caption" color="rgba(255,255,255,0.7)">{tx('player.paused')}</T>
          <T variant="title" color="#fff" numberOfLines={2}>{vodItem.title}</T>
          {vodItem.type === 'episode' ? <T color="rgba(255,255,255,0.85)">{[vodItem.grandparentTitle, tx('item.episodeCode', { s: vodItem.parentIndex ?? '?', e: vodItem.index ?? '?' })].filter(Boolean).join(' · ')}</T> : null}
          {vodItem.overview ? <T variant="small" color="rgba(255,255,255,0.8)" numberOfLines={4}>{vodItem.overview}</T> : null}
        </View>
      ) : null}

      {/* Subtitles */}
      {subtitleText ? (
        <View pointerEvents="none" style={{ position: 'absolute', left: subBox.left, right: subBox.right, bottom: subBottom, alignItems: 'center' }}>
          <T
            center
            on={false}
            weight={subLook.weight}
            color={subLook.color}
            style={{ fontSize: (t.isTV ? t.s(30) : t.wide ? 24 : 18) * subLook.scale, lineHeight: (t.isTV ? t.s(40) : t.wide ? 32 : 25) * subLook.scale, fontFamily: subLook.fontFamily, backgroundColor: subLook.backgroundColor, textShadowColor: subLook.textShadowColor, textShadowRadius: subLook.textShadowRadius, textShadowOffset: subLook.textShadowOffset, paddingHorizontal: 8, borderRadius: subLook.borderRadius, overflow: 'hidden' }}
          >
            {subtitleText}
          </T>
        </View>
      ) : null}

      {loading && !error ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <ActivityIndicator size="large" color={t.colors.primary} />
        </View>
      ) : null}

      {/* Radio: the station's logo and what's on, instead of a black screen. */}
      {isLive && tunedChannel?.radio && !casting ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', gap: t.space.md }]}>
          {tunedChannel.logoUrl ? (
            <Img path={tunedChannel.logoUrl} width={600} contentFit="contain" style={{ width: t.isTV ? t.s(320) : 200, height: t.isTV ? t.s(200) : 120 }} />
          ) : (
            <Icon name="radio-outline" size={t.isTV ? t.s(120) : 80} color="rgba(255,255,255,0.6)" />
          )}
          <T variant={t.isTV ? 'title' : 'heading'} color="#fff">{tunedChannel.name}</T>
          {tunedChannel.nowPlaying ? <T color="rgba(255,255,255,0.75)">{tunedChannel.nowPlaying.title}</T> : null}
        </View>
      ) : null}

      {/* Channel banner: after a change, while surfing or typing a number, or on demand (right / Info). */}
      {isLive && (banner || surfPreview || typed) && !showControls && !sheet ? (
        <ChannelBanner channel={surfPreview ?? (typed ? null : tunedChannel)} preview={!!surfPreview && !typed} typed={typed} bottom={insets.bottom} />
      ) : null}

      {/* OSD toast (seek amount, channel banner) */}
      {osd ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: t.isTV ? t.s(60) : insets.top + 50, alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.7)', paddingHorizontal: t.space.lg, paddingVertical: t.space.sm, borderRadius: 999 }}>
          <T variant="heading" color="#fff">
            {osd}
          </T>
        </View>
      ) : null}

      {/* Controls */}
      {prefs?.parentalGuideOverlay && vodItemId && !isLive ? <ParentalGuideCard itemId={vodItemId} positionMs={pos} /> : null}

      {showControls ? (
        <View style={[tabletop ? { position: 'absolute', left: 0, right: 0, bottom: 0, top: tabletop.controlsTop } : StyleSheet.absoluteFill, { opacity: hdrControlsOpacity(ss, hdrOn) }]} pointerEvents={tapGuard ? 'none' : 'box-none'}>
          <LinearGradient colors={['rgba(0,0,0,0.75)', 'transparent']} pointerEvents="box-none" style={{ paddingTop: t.isTV ? t.s(40) : tabletop ? 8 : insets.top + 8, ...(t.isTV ? { paddingHorizontal: t.space.gutter } : sidePadding(insets, 12)), paddingBottom: tabletop ? 16 : 40, flexDirection: 'row', alignItems: 'center', gap: t.space.md }}>
            {!t.isTV ? (
              <Focusable onPress={exit} style={{ padding: 6 }} accessibilityRole="button" accessibilityLabel={tx('web.miniPlayer.closePlayer')}>
                <Icon name="chevron-down" color="#fff" size={28} />
              </Focusable>
            ) : null}
            {isLive && channel?.logoUrl ? <Img path={channel.logoUrl} width={60} contentFit="contain" style={{ width: t.s(60), height: t.s(40) }} /> : null}
            <View style={{ flex: 1 }}>
              <T variant={t.isTV ? 'title' : 'heading'} color="#fff" numberOfLines={1}>
                {isLive && channel ? `${channel.number != null ? `${channel.number} · ` : ''}${channel.name}` : title}
              </T>
              {subtitle ? (
                <T variant="small" color="rgba(255,255,255,0.8)" numberOfLines={1}>
                  {subtitle}
                </T>
              ) : null}
            </View>
            <T variant="small" color="rgba(255,255,255,0.85)" accessibilityLabel={tx('app.videoPlayerScreen.time', { clockText })}>{clockText}</T>
            {isLive && !catchup ? (
              <View style={{ backgroundColor: t.colors.danger, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 4 }}>
                <T variant="caption" color="#fff">
                  {tx('web.livePlayer.live')}
                </T>
              </View>
            ) : null}
            {inRoom ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: t.alpha(t.colors.primary, 0.85), paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 }}>
                <Icon name="people" size={t.isTV ? t.s(16) : 14} color={t.colors.primaryText} />
                <T variant="caption" color={t.colors.primaryText}>
                  {sync.room!.code} · {sync.room!.members.length}
                </T>
              </View>
            ) : null}
            {canPlayOn && !t.isTV ? (
              <Focusable onPress={() => setSheet('playon')} style={{ padding: 6 }} accessibilityRole="button" accessibilityLabel={tx('app.music.playOnAnotherDevice')}>
                <Icon name="phone-portrait-outline" color="#fff" />
              </Focusable>
            ) : null}
            {canCast ? <CastButton tint={casting ? t.colors.primary : '#fff'} /> : null}
            {Platform.OS === 'ios' && !t.isTV && !casting ? <VideoAirPlayButton tint="#fff" activeTint={t.colors.primary} style={{ width: 34, height: 34 }} /> : null}
            {pipSupported ? (
              <Focusable onPress={() => viewRef.current?.startPictureInPicture().catch(() => undefined)} style={{ padding: 6 }} accessibilityRole="button" accessibilityLabel={tx('player.pip')}>
                <Icon name="albums-outline" color="#fff" />
              </Focusable>
            ) : null}
          </LinearGradient>

          {/* Centre transport (phones). Book pose: back + play end before the hinge, forward starts after it. */}
          {!t.isTV && fold.kind === 'book' ? (
            <View pointerEvents="box-none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
              <View pointerEvents="box-none" style={{ width: Math.max(0, fold.hingeX - HINGE_CLEAR), flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 48 }}>
                {seekBack}
                {playPause}
              </View>
              <View pointerEvents="none" style={{ width: HINGE_CLEAR * 2 }} />
              <View pointerEvents="box-none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
                {seekForward}
              </View>
            </View>
          ) : !t.isTV ? (
            <View pointerEvents="box-none" style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: tabletop ? 32 : 48 }}>
              {seekBack}
              {playPause}
              {seekForward}
            </View>
          ) : (
            <View style={{ flex: 1 }} pointerEvents="none" />
          )}

          <LinearGradient
            colors={['transparent', 'rgba(0,0,0,0.85)']}
            pointerEvents="box-none"
            onLayout={t.isTV ? undefined : (e) => setBarHeight(Math.round(e.nativeEvent.layout.height))}
            style={{ ...(t.isTV ? { paddingHorizontal: t.space.gutter } : sidePadding(insets, 16)), paddingBottom: t.isTV ? t.s(40) : Math.max(insets.bottom, 12), paddingTop: BAR_FADE, gap: t.space.sm }}
          >
            {isLive && !catchup ? (
              channel?.nowPlaying ? (
                <View style={{ gap: 6 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <T variant="small" color="#fff" weight="700">
                      {tx('app.channelBanner.now')} {channel.nowPlaying.title}
                    </T>
                    <T variant="small" color="rgba(255,255,255,0.75)">
                      {formatTime(channel.nowPlaying.start)} – {formatTime(channel.nowPlaying.end)}
                    </T>
                  </View>
                  <ProgressBar value={programProgress(channel.nowPlaying)} />
                  {channel.next ? (
                    <T variant="small" color="rgba(255,255,255,0.7)">
                      {tx('web.livePlayer.next')} {formatTime(channel.next.start)} {channel.next.title}
                    </T>
                  ) : null}
                </View>
              ) : null
            ) : dur > 0 ? (
              <Scrubber positionMs={pos} durationMs={dur} bufferedMs={buffered} markers={markers} onSeek={userSeek} onScrubbing={setScrubbing} onFocusChange={setScrubFocused} pendingMs={pendingSeek} trickplay={trickplay} chapters={chapters} />
            ) : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space.sm, flexWrap: 'wrap' }}>
              {t.isTV ? (
                <>
                  {/* overlay: on the dark bar whatever the theme (the theme's secondary is near-black in light themes) */}
                  <Button icon={playing ? 'pause' : 'play'} variant="overlay" onPress={togglePlay} hasTVPreferredFocus accessibilityLabel={playing ? tx('player.pause') : tx('common.play')} />
                  {canSeek ? <Button icon="play-back" variant="overlay" onPress={() => seekBy(-10000)} accessibilityLabel={tx('player.back10')} /> : null}
                  {canSeek ? <Button icon="play-forward" variant="overlay" onPress={() => seekBy(10000)} accessibilityLabel={tx('player.forward10')} /> : null}
                </>
              ) : null}
              <View style={{ flex: 1 }} />
              {!isLive && !inRoom ? <CtrlButton icon="speedometer" a11y={rate === 1 ? tx('player.speed') : `${tx('player.speed')} ${rate}×`} label={t.isTV || t.wide ? (rate === 1 ? tx('player.speed') : `${rate}×`) : rate === 1 ? undefined : `${rate}×`} onPress={() => setSheet('speed')} size={iconSize} /> : null}
              {!casting ? <CtrlButton icon={FIT_ICON[fit]} a11y={FIT_LABEL[fit]} label={t.isTV || t.wide ? FIT_LABEL[fit] : undefined} onPress={() => { const next = FITS[(FITS.indexOf(fit) + 1) % FITS.length]; setFit(next); flash(FIT_LABEL[next]); }} size={iconSize} /> : null}
              {!t.isTV && lockAvailable ? <CtrlButton icon={rotationLocked ? 'lock-closed' : 'phone-landscape-outline'} a11y={tx('player.a11y.rotationLock')} checked={rotationLocked} onPress={() => void toggleRotationLock()} size={iconSize} color={rotationLocked ? t.colors.primary : undefined} /> : null}
              {vodItem?.type === 'episode' && vodItem.parentId ? <CtrlButton icon="albums-outline" a11y={tx('item.episodes')} label={t.isTV || t.wide ? tx('item.episodes') : undefined} onPress={() => setSheet('episodes')} size={iconSize} /> : null}
              {audioStreams.length > 1 ? <CtrlButton icon="musical-note-outline" a11y={tx('item.audio')} label={t.isTV || t.wide ? tx('item.audio') : undefined} onPress={() => setSheet('audio')} size={iconSize} /> : null}
              {(info?.subtitles.length ?? 0) + embeddedSubs.length > 0 || onlineVod ? <CtrlButton icon={sub.kind === 'off' ? 'chatbox-outline' : 'chatbox'} a11y={tx('settings.subtitles')} label={t.isTV || t.wide ? tx('settings.subtitles') : undefined} onPress={() => setSheet('subs')} size={iconSize} /> : null}
              {!offlineUri && !isLive ? <CtrlButton icon="speedometer-outline" a11y={tx('player.quality')} label={t.isTV || t.wide ? (autoQuality ? tx('player.auto') : maxBitrate ? tx('app.videoPlayerScreen.mbps', { value: Math.round(maxBitrate / 1000) }) : tx('player.quality')) : undefined} onPress={() => setSheet('quality')} size={iconSize} /> : null}
              {isLive && channelList.length > 1 ? <CtrlButton icon="list" a11y={tx('admin.overview.channels')} label={t.isTV || t.wide ? tx('admin.overview.channels') : undefined} onPress={() => setSheet('channels')} size={iconSize} /> : null}
              {isLive ? <CtrlButton icon="grid-outline" a11y={tx('nav.guide')} label={t.isTV || t.wide ? tx('nav.guide') : undefined} onPress={() => router.push('/live/guide' as never)} size={iconSize} /> : null}
              {/* Multiview (TVs and tablets): this channel becomes its first tile; the player closes so its stream stops. */}
              {isLive && !catchup && !casting && (t.isTV || t.wide) && channelId ? <CtrlButton icon="apps-outline" a11y={tx('web.livePlayer.multiview')} label={tx('web.livePlayer.multiview')} onPress={() => router.replace(`/live/multiview?ch=${encodeURIComponent(channelId)}` as never)} size={iconSize} /> : null}
              {isLive && caps.dvr && channel?.nowPlaying && !catchup ? <CtrlButton icon="radio-button-on" a11y={tx('web.livePlayer.record')} label={t.isTV || t.wide ? tx('web.livePlayer.record') : undefined} onPress={recordNow} size={iconSize} color={t.colors.danger} /> : null}
              {syncOn ? <CtrlButton icon={inRoom ? 'people' : 'people-outline'} a11y={inRoom ? tx('app.videoPlayerScreen.together', { members: sync.room!.members.length }) : tx('player.together')} label={t.isTV || t.wide ? (inRoom ? tx('app.videoPlayerScreen.together', { members: sync.room!.members.length }) : tx('player.together')) : undefined} onPress={() => setSheet('together')} size={iconSize} color={inRoom ? t.colors.primary : undefined} /> : null}
              {!isLive && !offlineUri && target.kind === 'vod' ? (
                <CtrlButton
                  icon="musical-notes-outline"
                  a11y={tx('app.videoPlayerScreen.song')}
                  label={t.isTV || t.wide ? tx('app.videoPlayerScreen.song') : undefined}
                  onPress={() => {
                    setSong('busy');
                    setSheet('songid');
                    api
                      .post<SongIdResponse>(`/songid/items/${encodeURIComponent(target.itemId)}`, { positionMs: Math.round(posRef.current), audioIndex: (info && audioIndex) ?? null, mediaId: info?.mediaId })
                      .then(setSong)
                      .catch((e) => setSong({ available: false, reason: e instanceof Error ? e.message : String(e), source: 'file', match: null, positionMs: null, cached: false }));
                  }}
                  size={iconSize}
                />
              ) : null}
              {!isLive ? <CtrlButton icon={marathon.sleepOn ? 'moon' : 'moon-outline'} a11y={tx('app.music.sleep2')} label={t.isTV || t.wide ? tx('app.music.sleep2') : undefined} onPress={() => setSheet('sleep')} size={iconSize} color={marathon.sleepOn ? t.colors.primary : undefined} /> : null}
              {nextId && !isLive ? <CtrlButton icon="play-skip-forward" a11y={tx('player.next')} label={t.isTV || t.wide ? tx('player.next') : undefined} onPress={() => goNext(nextId)} size={iconSize} /> : null}
              {canPlayOn && t.isTV ? <CtrlButton icon="phone-portrait-outline" a11y={tx('app.music.playOn')} label={tx('app.music.playOn')} onPress={() => setSheet('playon')} size={iconSize} /> : null}
            </View>
          </LinearGradient>
        </View>
      ) : null}

      {intro && !error ? (
        <View style={{ position: 'absolute', right: t.isTV ? t.space.gutter : Math.max(insets.right, 20), top: t.isTV ? t.s(60) : Math.max(insets.top, 16) + 56 }}>
          <Button label={tx('player.skipToMovie')} icon="play-skip-forward" variant="overlay" size="lg" hasTVPreferredFocus onPress={intro.skip} />
        </View>
      ) : null}

      {/* Skip intro / credits */}
      {skipShown ? (
        <View style={{ position: 'absolute', right: t.isTV ? t.space.gutter : Math.max(insets.right, 20), bottom: t.isTV ? (controls ? t.s(200) : t.s(60)) : skipButtonBottom({ controls: showControls, barHeight, barFade: BAR_FADE, insetBottom: insets.bottom }) }}>
          <Button
            label={({ intro: tx('player.skip.intro'), recap: tx('player.skip.recap'), credits: tx('player.skip.credits'), preview: tx('player.skip.preview'), commercial: tx('player.skip.commercial') } as Record<string, string>)[activeMarker.type]}
            icon="play-skip-forward"
            variant="overlay"
            size="lg"
            hasTVPreferredFocus={!controls}
            onPress={() => userSeek(activeMarker.endMs)}
          />
        </View>
      ) : null}

      {/* Up next */}
      {upNext && !error ? (
        <UpNextCard
          item={upNext.item}
          seconds={upNext.secondsLeft}
          onPlay={() => nextId && goNext(nextId)}
          onCancel={() => {
            setUpNext(null);
            setUpNextDismissed(true);
          }}
        />
      ) : null}

      {/* Error: a steady overlay (fail()) that always has a way out: Close, the chevron on phones, Back. The top bar is
          hidden under it, and iOS full-screen modals can't be swiped away. */}
      {error ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.85)' }]}>
          {/* Scrolls when a long message, large text or landscape doesn't fit; the buttons wrap. */}
          <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: t.space.md, padding: t.space.xl, paddingTop: t.isTV ? t.space.xl : Math.max(t.space.xl, insets.top + 48) }}>
            <Icon name="alert-circle-outline" size={t.s(48)} color={inkOn(t.colors.danger, DARK_BACKDROP, AA_NON_TEXT)} />
            <T variant="heading" color="#fff" center>
              {tx('app.videoPlayerScreen.playbackProblem')}
            </T>
            <T color="rgba(255,255,255,0.8)" center style={{ maxWidth: 520 }}>
              {error}
            </T>
            <View style={{ alignSelf: 'stretch', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: t.space.sm }}>
              <Button label={tx('settings.retry')} icon="refresh" onPress={retry} hasTVPreferredFocus />
              {/* overlay: the theme's secondary is near-black in light themes (Close was 1.13:1 here). Not when already
                  at 3 Mbps or lower: selectQuality ignores the same choice, so the button would do nothing. */}
              {!offlineUri && !isLive && status === 'signed-in' && (autoQuality || maxBitrate == null || maxBitrate > 3000) ? <Button label={tx('app.videoPlayerScreen.lowerQuality')} variant="overlay" onPress={() => selectQuality('3000')} /> : null}
              <Button label={tx('player.close')} variant="overlay" onPress={exit} />
            </View>
          </ScrollView>
          {!t.isTV ? (
            <Focusable onPress={exit} style={{ position: 'absolute', top: insets.top + 8, left: Math.max(insets.left, 12), padding: 6 }} accessibilityRole="button" accessibilityLabel={tx('web.miniPlayer.closePlayer')}>
              <Icon name="chevron-down" color="#fff" size={28} />
            </Focusable>
          ) : null}
        </View>
      ) : null}

      <OptionSheet visible={sheet === 'audio'} title={tx('item.audio')} options={audioOptions} onSelect={selectAudio} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'subs'} title={tx('settings.subtitles')} sections={subSections} onSelect={selectSub} onClose={() => setSheet(null)} />
      <Sheet visible={sheet === 'sync'} title={tx('player.syncDelay')} subtitle={sub.kind === 'server' ? sub.track.title ?? languageName(sub.track.language) : undefined} onClose={() => setSheet(null)}>
        <View style={{ gap: t.space.md, paddingBottom: t.space.md }}>
          <T weight="700">{tx('player.subDelay')}</T>
          {/* ±0.1 s and ±1 s steps: on a remote, 0.1 s at a time is slow for a subtitle that is seconds out. */}
          <FocusGuide style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space.sm }}>
            <Chip label="−1s" onPress={() => nudgeSubtitles(-10 * SUB_DELAY_STEP)} accessibilityLabel={`${tx('player.subsEarlier')} 1 s`} />
            <Button icon="remove" variant="secondary" size="sm" onPress={() => nudgeSubtitles(-SUB_DELAY_STEP)} accessibilityLabel={tx('player.subsEarlier')} hasTVPreferredFocus />
            <T variant="heading" style={{ minWidth: t.isTV ? t.s(110) : 76, textAlign: 'center' }} accessibilityLiveRegion="polite">{formatSubDelay(subDelayMs)}</T>
            <Button icon="add" variant="secondary" size="sm" onPress={() => nudgeSubtitles(SUB_DELAY_STEP)} accessibilityLabel={tx('player.subsLater')} />
            <Chip label="+1s" onPress={() => nudgeSubtitles(10 * SUB_DELAY_STEP)} accessibilityLabel={`${tx('player.subsLater')} 1 s`} />
            <Button label={tx('common.reset')} variant="ghost" size="sm" disabled={!subDelayMs} onPress={() => nudgeSubtitles(null)} />
          </FocusGuide>
          <T variant="small" tone="muted">{tx('app.subtitles.delayHint')}</T>
          {autoSyncRefs.length && sub.kind === 'server' && vodItemId && info?.mediaId ? (
            <View style={{ gap: t.space.sm }}>
              <T weight="700">{tx('player.autoSync')} · <T tone="muted" weight="400">{syncMap ? tx('player.autoSyncApplied') : tx('player.autoSyncMatch')}</T></T>
              <T variant="caption" tone="muted">{tx('player.referenceTrack')}</T>
              <FocusGuide style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space.sm }}>
                {autoSyncRefs.map((r) => (
                  <Chip key={r.index} label={r.title || languageName(r.language)} selected={r.index === syncRef} onPress={() => setAutoRefIndex(r.index)} />
                ))}
              </FocusGuide>
              <FocusGuide style={{ flexDirection: 'row', gap: t.space.sm }}>
                <Button label={autoBusy ? tx('player.syncing') : tx('player.sync')} icon="sync-outline" size="sm" loading={autoBusy} disabled={autoBusy} onPress={() => void runAutoSync()} />
                {syncMap ? <Button label={tx('player.undo')} variant="ghost" size="sm" onPress={() => sub.kind === 'server' && setSyncMaps((m) => ({ ...m, [sub.track.index]: null }))} /> : null}
              </FocusGuide>
            </View>
          ) : null}
        </View>
      </Sheet>
      {onlineVod && vodItemId ? <OnlineSubtitlesSheet visible={sheet === 'online'} itemId={vodItemId} mediaId={info?.mediaId} onClose={() => setSheet(null)} onDownloaded={(updated, mediaId) => subtitleDownloadedRef.current(updated, mediaId)} /> : null}
      {canPlayOn ? (
        <PlayOnSheet
          visible={sheet === 'playon'}
          what={isLive ? { channelId, title: channel?.name } : { itemId: vodItemId ?? undefined, positionMs: posRef.current, title }}
          onClose={() => setSheet(null)}
          onSent={() => pauseAny()}
        />
      ) : null}
      {syncOn && vodItemId ? <WatchTogetherSheet visible={sheet === 'together'} itemId={vodItemId} onClose={() => setSheet(null)} /> : null}
      <OptionSheet
        visible={sheet === 'songid'}
        title={tx('app.videoPlayerScreen.whatsThisSong')}
        options={
          song === 'busy' || !song
            ? [{ key: 'busy', label: tx('app.videoPlayerScreen.listening'), description: tx('app.videoPlayerScreen.identifyingTheMusicAt'), icon: 'musical-notes-outline', disabled: true }]
            : song.match
              ? [
                  { key: 'match', label: song.match.title, description: [song.match.artists.join(', '), song.match.album].filter(Boolean).join(' · '), icon: 'musical-note' },
                  ...(song.match.libraryTrack?.albumId ? [{ key: 'album', label: tx('app.videoPlayerScreen.openTheAlbum'), description: tx('app.videoPlayerScreen.itIsInYour'), icon: 'albums-outline' as const }] : []),
                ]
              : [{ key: 'none', label: song.available ? tx('admin.serverImport.noMatch') : tx('app.videoPlayerScreen.cantIdentifySongsHere'), description: song.reason ?? tx('app.videoPlayerScreen.tryAgainDuringA'), icon: 'help-circle-outline', disabled: true }]
        }
        onSelect={(k) => {
          if (k === 'album' && song && song !== 'busy' && song.match?.libraryTrack?.albumId) {
            setSheet(null);
            router.push(`/item/${song.match.libraryTrack.albumId}` as never);
          }
        }}
        onClose={() => setSheet(null)}
      />
      <OptionSheet visible={sheet === 'sleep'} title={tx('web.marathon.sleepTimer')} options={marathon.sleepOptions} onSelect={(k) => { setSheet(null); marathon.selectSleep(k); }} onClose={() => setSheet(null)} />
      {marathon.card && !error ? <UpNextCard item={marathon.card.item} seconds={marathon.card.seconds} onPlay={marathon.play} onCancel={marathon.cancel} /> : null}
      {marathon.stillWatching}
      <OptionSheet visible={sheet === 'quality'} title={tx('player.quality')} options={qualityOptions} onSelect={selectQuality} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'speed'} title={tx('player.speedLabel')} options={SPEEDS.map((s) => ({ key: String(s), label: s === 1 ? tx('player.normal') : `${s}×`, selected: s === rate }))}
        onSelect={(k) => { setSheet(null); setRate(Number(k)); }} onClose={() => setSheet(null)} />
      <OptionSheet visible={sheet === 'episodes'} title={vodItem?.parentTitle ?? tx('item.episodes')}
        options={episodes.map((e) => ({ key: e.id, label: `${e.index ?? '?'}. ${e.title}`, description: e.userData.played ? tx('item.watched') : undefined, selected: e.id === vodItemId }))}
        onSelect={(id) => { setSheet(null); if (id !== vodItemId) goNext(id); }} onClose={() => setSheet(null)} />
      <OptionSheet
        visible={sheet === 'channels'}
        title={tunedChannel?.radio ? tx('app.videoPlayerScreen.radioStations') : tx('admin.overview.channels')}
        options={channelSheetOptions}
        onSelect={(id) => {
          if (id === FAV_TOGGLE) return toggleFavOnly();
          setSheet(null);
          tune(id === LAST_CHANNEL ? lastChannelRef.current ?? channelId : id);
        }}
        onClose={() => setSheet(null)}
      />
    </View>
    </FocusRingColor.Provider>
  );
}

/** `a11y`: the screen reader label (always translated text; the visible `label` only shows on TV / wide screens). */
function CtrlButton({ icon, a11y, label, onPress, size, color, checked }: { icon: React.ComponentProps<typeof Icon>['name']; a11y: string; label?: string; onPress: () => void; size: number; color?: string; /** An on / off toggle: announced as a switch with its state. */ checked?: boolean }) {
  const t = useTheme();
  return (
    <Focusable onPress={onPress} ringRadius={999} focusScale={t.isTV ? 1.08 : 1} accessibilityLabel={a11y} accessibilityRole={checked === undefined ? 'button' : 'switch'} accessibilityState={checked === undefined ? undefined : { checked }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: t.isTV ? t.s(10) : 8, paddingHorizontal: t.isTV ? t.s(16) : 10, borderRadius: 999, backgroundColor: t.isTV ? 'rgba(255,255,255,0.12)' : 'transparent' }}>
      {({ focused }) => (
        <>
          <Icon name={icon} size={size} color={color ?? (focused ? t.colors.primary : '#fff')} />
          {label ? (
            <T variant="small" weight="700" color="#fff">
              {label}
            </T>
          ) : null}
        </>
      )}
    </Focusable>
  );
}

function UpNextCard({ item, seconds, onPlay, onCancel }: { item: Item | null; seconds: number; onPlay: () => void; onCancel: () => void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const w = t.isTV ? t.s(300) : 200;
  return (
    <View style={{ position: 'absolute', right: t.isTV ? t.space.gutter : Math.max(insets.right, 16), bottom: t.isTV ? t.s(60) : Math.max(insets.bottom, 16) + 8, width: w + t.space.md * 2, backgroundColor: 'rgba(20,20,28,0.94)', borderRadius: t.radius * 1.2, padding: t.space.md, gap: t.space.sm, borderWidth: 1, borderColor: t.alpha(t.colors.primary, 0.4) }}>
      <T variant="caption" tone="primary" on={DARK_BACKDROP} style={{ textTransform: 'uppercase' }}>
        {tx('app.videoPlayerScreen.upNextInSeconds', { seconds })}
      </T>
      <View style={{ width: w, height: (w * 9) / 16, borderRadius: t.radius, overflow: 'hidden', backgroundColor: '#111' }}>
        {item ? <Img path={item.thumbUrl ?? item.backdropUrl ?? item.posterUrl} width={w} style={{ width: '100%', height: '100%' }} /> : null}
        <View style={{ position: 'absolute', left: 0, bottom: 0, height: 4, width: `${((10 - seconds) / 10) * 100}%`, backgroundColor: t.colors.primary }} />
      </View>
      {item ? (
        <T weight="700" color="#fff" numberOfLines={2}>
          {item.type === 'episode' ? tx('app.videoPlayerScreen.sE', { parentIndex: item.parentIndex, index: item.index, title: item.title }) : item.title}
        </T>
      ) : null}
      <View style={{ flexDirection: 'row', gap: t.space.sm }}>
        <Button label={tx('player.playNow')} icon="play" size="sm" onPress={onPlay} hasTVPreferredFocus />
        <Button label={tx('player.cancel')} variant="overlay" size="sm" onPress={onCancel} />
      </View>
    </View>
  );
}

/** Shown in place of the picture while the video plays on a Chromecast. */
function CastingPanel({ deviceName, title, art }: { deviceName: string | null; title: string; art: string | null }) {
  const t = useTheme();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#000' }]}>
      {art ? <Img path={art} width={600} blurRadius={30} style={[StyleSheet.absoluteFill, { opacity: 0.45 }]} /> : null}
      <View style={{ alignItems: 'center', gap: t.space.sm, paddingHorizontal: t.space.xl }}>
        <Icon name="tv-outline" size={56} color={t.colors.primary} />
        <T variant="heading" color="#fff" center>
          {tx('app.player.castingToName', { name: deviceName ?? 'Chromecast' })}
        </T>
        {title ? (
          <T color="rgba(255,255,255,0.75)" center numberOfLines={2}>
            {title}
          </T>
        ) : null}
      </View>
    </View>
  );
}
