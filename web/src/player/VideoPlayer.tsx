import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type TouchEvent as ReactTouchEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import '../styles/player.css';
import '../styles/audio.css';
import { RecapCard } from '../components/RecapCard';
import type { AudioComforts, Item, Marker, PlaybackInfo, PlaybackRequest, Renderer, SubtitleDownloadAnswer, SubtitleStyle, TrickplayInfo } from '@mediamax/shared';
import { api } from '../api/endpoints';
import { ApiRequestError, errorMessage } from '../api/client';
import { useApp } from '../state/app';
import { useToast } from '../state/toast';
import { useMusic } from './music';
import { attachStream, preloadHls, type Attached } from './engine';
import { headerPerPart, midFilmSize, profileWithBitrate, QUALITY_OPTIONS } from './deviceProfile';
import { capabilitiesReady } from './capabilities';
import { audioCaps, audioCapsReady } from './audioCaps';
import { AudioFx, clientFx, comfortRequest, deviceComforts, fxActive } from './audioFx';
import { AudioBadges, audioDecisionText, audioSummary } from '../components/AudioBadge';
import { getDeviceId } from '../api/device';
import { RangeBadge, rangeDeliveryText } from '../components/HdrBadge';
import { OptionList, Popover, SeekBar, VolumeControl } from './controls';
import { useSyncPlay } from './syncplay';
import { absoluteUrl, castContentType, castDeviceProfile, claimCast, useCast, type CastMedia } from './cast';
import { castPause } from './castPause';
import { CastMenu } from './CastMenu';
import { useAirPlay, useRendererRemote } from './renderers';
import { Icon } from '../components/Icon';
import { Img, Spinner } from '../components/ui';
import { canSearchSubtitles, SubtitleSearchModal } from '../components/SubtitleSearch';
import { ChapterList } from './MiniPlayer';
import { DEFAULT_PREFERENCES } from '../theme/defaults';
import { isTypingTarget } from '../hooks';
import { formatClock, languageName } from '../utils/format';
import { useRemoteTarget } from '../remote/useRemoteTarget';
import { openPairDialog } from '../remote/api';
import { isResumable } from '../utils/items';
import { SUBTITLE_FIELD_LABELS, SUBTITLE_OPTIONS, subtitlePreviewStyle, subtitleStyleOf, type SubtitlePresetField } from './subtitleStyle';
import '../styles/screens-player.css';
import { SubtitleOverlay, type SubtitleStatus } from './subtitles/SubtitleOverlay';
import { hdrActive, hdrControlsOpacity, hdrSubtitleColor, shouldAutoSkip, visibleSubtitles, type SyncMap } from './playerPrefs';
import { ParentalGuideCard, SegmentSubmit } from './SegmentTools';
import { EpisodesDrawer, PauseOverlay, PlayerClock, PostPlayRecs, useLetterbox } from './PlayerExtras';
import { PICTURE_MODES, pictureStyle, type PictureMode } from './letterbox';
import { useAdaptive, type AutoTarget } from './useAdaptive';
import { initialBandwidth } from './bandwidth';
import { formatBps } from './abr';
import { VideoPair, whenPlayable } from './videoPair';
import { helpForReason, helpPath, reasonLabel } from '../utils/helpLinks';
import { useMarathon } from './Marathon';
import { buildCastRequest, buildPlaybackRequest, SUBTITLE_FORMATS } from './warmupCore';
import { prepareItem } from './warmup';
import { formatLocale, t as tr, type MessageKey } from '../i18n';
import { withTextFilter } from './profanity';
import { reconnectBudget } from './reconnect';
import { fileFields, fileGone, fileShown, fileStopped, fileTracks, mainLeft, newFollow, playedFile, type FileKind } from './fileFollow';
import { answerOf, kindOver, linkedTracks, olderTracks, streamHas, subtitleRestarts, subtitlesChanged, tracksAfter } from './filmStart';
import { afterRefusal, copyCutOff, fileAfter, mainAbove, stepKind, subtitleLost } from './mainStep';
import { afterStreamFailure, hasRest, watchEnd } from './streamFailure';
import { skipReports } from './skipReports';
import { PAST_END, type FatalCause } from './hlsRecovery';

const pictureLabel = (m: PictureMode) => tr(`player.picture.${m}` as MessageKey);
const skipLabel = (type: string) => tr(`player.skip.${type}` as MessageKey);
const SKIP_TYPES = new Set(['intro', 'recap', 'preview', 'commercial', 'credits']);

/** Subtitle formats our own renderer draws (SubtitleOverlay). VobSub/DVB still need server burn-in. */
/** Seamless switches start the new stream this far ahead of the playhead, so it is ready when the old one gets there. */
const SWITCH_LEAD_MS = 4000;
const isTvMode = () => typeof document !== 'undefined' && document.documentElement.classList.contains('tv');

type Menu = null | 'audio' | 'subs' | 'subStyle' | 'sync' | 'quality' | 'speed' | 'together' | 'chapters' | 'picture';

/** The picture mode is a per-device choice (a TV and a laptop want different ones). */
const PICTURE_KEY = 'vibe.pictureMode';
const loadPictureMode = (): PictureMode => {
  try {
    const v = localStorage.getItem(PICTURE_KEY) as PictureMode | null;
    return v && PICTURE_MODES.includes(v) ? v : 'fit';
  } catch {
    return 'fit';
  }
};
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
/** Subtitle delay range / step (ms), as in VLC's G/H. */
const SUB_DELAY_MAX = 10000;
const SUB_DELAY_STEP = 100;
/** Audio delay (ms): Web Audio can only hold the sound back, so it is 0..+AUDIO_DELAY_MAX. */
const AUDIO_DELAY_MAX = 3000;
const AUDIO_DELAY_STEP = 50;
/** Two taps within this window count as a double tap (touch: skip 10s on the left/right third). */
const DOUBLE_TAP_MS = 300;

const syncKey = (id: string) => `mm.sync.${id}`;
/** Sync offsets are remembered per item for the browser session. */
function loadSync(id: string): { sub: number; audio: number } {
  try {
    const v = JSON.parse(sessionStorage.getItem(syncKey(id)) ?? '{}') as { sub?: number; audio?: number };
    return { sub: Number(v.sub) || 0, audio: Number(v.audio) || 0 };
  } catch {
    return { sub: 0, audio: 0 };
  }
}
function saveSync(id: string, sub: number, audio: number) {
  try {
    if (!sub && !audio) sessionStorage.removeItem(syncKey(id));
    else sessionStorage.setItem(syncKey(id), JSON.stringify({ sub, audio }));
  } catch {
    /* ignore */
  }
}
export function formatDelay(ms: number) {
  const r = Math.round(ms / 10) * 10;
  const abs = Math.abs(r / 1000).toFixed(r % 100 ? 2 : 1);
  return `${r > 0 ? '+' : r < 0 ? '\u2212' : ''}${abs}s`;
}

interface Stats {
  engine: string;
  method: string;
  resolution: string;
  videoCodec: string;
  audioCodec: string;
  bitrate: string;
  bandwidth: string;
  buffer: string;
  dropped: string;
  extra: string;
  /** HDR format and how it reaches this device (e.g. "Dolby Vision 8.1 → HDR10 base layer"). */
  range?: string;
  /** Why the server remuxes / transcodes (each reason links to its Help Centre explanation). */
  why?: string[];
  /** Adaptive quality: mode, level, estimated bandwidth. */
  abr?: string;
  /** Subtitle renderer in use. */
  subs?: string;
  /** Listening comforts and where they run (server / this browser). */
  audioFx?: string;
}

/** "night mode (server), dialogue boost (browser)" for the stats overlay. */
function audioFxText(pi: PlaybackInfo | null, c: AudioComforts, webFx: boolean): string | undefined {
  const applied = new Set(pi?.audio?.applied ?? []);
  const names: [keyof AudioComforts, string][] = [['nightMode', tr('player.nightMode')], ['dialogueBoost', tr('player.dialogueBoost')], ['normalize', tr('player.normalize')], ['delayMs', tr('web.videoPlayer.fxLipSync', { delay: formatDelay(c.delayMs ?? 0) })]];
  const parts = names.filter(([k]) => c[k]).map(([k, n]) => (applied.has(k) ? tr('web.videoPlayer.fxOnServer', { effect: n }) : webFx && k !== 'normalize' && !(k === 'delayMs' && (c.delayMs ?? 0) < 0) ? tr('web.videoPlayer.fxInBrowser', { effect: n }) : tr('web.videoPlayer.fxOff', { effect: n })));
  return parts.length ? parts.join(', ') : undefined;
}

interface StartOpts {
  /** Whether the server may choose the file or carries on with the one playing now. The file and its track numbers: followRef. */
  kind: FileKind;
  startMs: number;
  /** Draw the chosen subtitle into the picture. */
  burn: boolean;
  maxBitrate: number | null;
  /** Automatic quality: adaptive stream + measured bandwidth (abr.ts / useAdaptive.ts). */
  auto?: boolean;
  /** Bandwidth (kbps) to report for this start (an ABR restart); otherwise the current estimate / probe is used. */
  measuredKbps?: number | null;
  /** The player's own doing, after a failure or for another quality, or a skip on a Cast device: a film the viewer has paused stays paused. Every other start plays. */
  keepPause?: boolean;
}
/** What the next start keeps of the last one: each says its own kind. */
type KeptOpts = Omit<StartOpts, 'kind'>;

const stopStream = (sessionId: string) => void api.playback.stop(sessionId).catch(() => {});

export default function VideoPlayer() {
  const { itemId = '' } = useParams();
  const [sp] = useSearchParams();
  /** The title page's track choice (?audio= / ?sub=), handed along the cinema-mode intro chain to the film. */
  const trackParams = ['audio', 'sub'].filter((k) => sp.get(k) != null).map((k) => `&${k}=${encodeURIComponent(sp.get(k)!)}`).join('');
  const navigate = useNavigate();
  const { user, system, setUser } = useApp();
  const toast = useToast();
  const music = useMusic();
  const cast = useCast(true);
  const castRef = useRef(cast);
  castRef.current = cast;
  /** True while playback happens on a Cast device (the local <video> is idle). */
  const castingRef = useRef(false);
  const castSidRef = useRef<string | null>(null);
  const castOffsetRef = useRef(0);
  /** Where the Cast device goes, until it says it is there: a stream is made and loaded for it, the one it has is checked for that place, or it was told. */
  const castGoing = useRef<{ ms: number; state: 'loading' | 'checking' | 'told' } | null>(null);
  /** Whether the Cast device is to stay paused when a skip needs a new stream (castPause.ts). */
  const castHold = useRef(castPause());
  const [casting, setCasting] = useState(false);
  const prefs = { ...DEFAULT_PREFERENCES, ...(user?.preferences ?? {}) };
  const subStyle = subtitleStyleOf(prefs.subtitleStyle);
  const subStyleRef = useRef(subStyle);
  subStyleRef.current = subStyle;
  /** AutoSync results per subtitle track (index → time map), applied to the cues in place. */
  const [syncMaps, setSyncMaps] = useState<Record<number, SyncMap | null>>({});
  const [autoRef, setAutoRef] = useState<number | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  /** Markers saved by an admin during this session (Submit intro) replace the stream's. */
  const [markersOverride, setMarkersOverride] = useState<Marker[] | null>(null);

  /** The <video> currently playing: one of two elements, swapped for seamless quality switches (videoPair.ts). */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const pairRef = useRef<VideoPair | null>(null);
  const [activeVideo, setActiveVideo] = useState<HTMLVideoElement | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const attached = useRef<Attached | null>(null);
  const sessionRef = useRef<string | null>(null);
  const offsetRef = useRef(0);
  const pendingSeek = useRef<number | null>(null);
  const [autoQuality, setAutoQuality] = useState(prefs.maxBitrate == null && prefs.autoQuality !== false);
  const optsRef = useRef<KeptOpts>({ startMs: 0, burn: false, maxBitrate: prefs.maxBitrate, auto: autoQuality });
  /** The file being played, and the sound track and subtitle as numbers of that file (fileFollow.ts). */
  const followRef = useRef(newFollow());
  /** The kind of the last start for as long as it has no answer. */
  const openKind = useRef<FileKind | null>(null);
  /** The number a subtitle in the menu has now: a download or delete moves it, and the menu is as old as `info`. */
  const numberNow = useRef<(index: number) => number | null>((index) => index);
  const skippedMarkers = useRef(new Set<string>());
  /** The files that have shown a picture in this film: a later failure is a dropout to recover from, not a bad file. */
  const shownFiles = useRef(new Set<string>());
  const hasShown = (mediaId: string | null | undefined) => shownFiles.current.has(mediaId ?? '');
  /** The copy that played until Auto left it for the main file. */
  const leftCopy = useRef<string | null>(null);
  /**
   * The main file failed or lacks the subtitle that is on: Auto doesn't try it again in this film. A refusal for another reason passes.
   * In a step up to it an answer that its stream has to start again (START_AGAIN) counts as failed too: `reconnects` limits the starts
   * of the film that plays, nothing limits these steps, and the film just plays on from the copy.
   */
  const mainOut = useRef(false);
  /** The viewer has paused the film. `video.paused` doesn't tell: it is also true while a stream loads, and after an error. */
  const viewerPaused = useRef(false);
  /** The stream that has reached the end of a film shorter than its file claims: nothing more is loaded. `reach`: see FatalCause. */
  const lastStream = useRef<{ me: Attached; reach: number } | null>(null);
  const allLoaded = () => lastStream.current !== null && lastStream.current.me === attached.current;
  /** The film has ended there. */
  const endedEarly = useRef(false);
  /** The viewer's skips within the stream, on their way to the server. */
  const skips = useRef(skipReports());

  const [item, setItem] = useState<Item | null>(null);
  const [info, setInfo] = useState<PlaybackInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [buffering, setBuffering] = useState(true);
  const bufferingRef = useRef(true);
  bufferingRef.current = buffering;
  const [paused, setPaused] = useState(true);
  const pausedRef = useRef(true);
  pausedRef.current = paused;
  const [positionMs, setPositionMs] = useState(0);
  const [bufferedMs, setBufferedMs] = useState(0);
  const [volume, setVolume] = useState(() => {
    try {
      const v = Number(localStorage.getItem('mm.videoVolume'));
      return isFinite(v) && v > 0 && v <= 1 ? v : 1;
    } catch {
      return 1;
    }
  });
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [controls, setControls] = useState(true);
  const [pictureMode, setPictureModeState] = useState<PictureMode>(loadPictureMode);
  const setPictureMode = (m: PictureMode) => {
    setPictureModeState(m);
    try {
      localStorage.setItem(PICTURE_KEY, m);
    } catch {
      /* private mode */
    }
  };
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const [postPlayDismissed, setPostPlayDismissed] = useState(false);
  const [menu, setMenu] = useState<Menu>(null);
  const menuRef = useRef<Menu>(null);
  menuRef.current = menu;
  const [subtitleIndex, setSubtitleIndex] = useState<number | null>(null);
  // The admin dashboard shows which subtitle is on (text subtitles are rendered here, so only the player knows).
  const subtitleIndexRef = useRef<number | null>(null);
  subtitleIndexRef.current = subtitleIndex;
  const [burned, setBurned] = useState(false);
  const [audioIndex, setAudioIndex] = useState<number | undefined>(undefined);
  const [maxBitrate, setMaxBitrate] = useState<number | null>(prefs.maxBitrate);
  const [nextItem, setNextItem] = useState<Item | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [ended, setEnded] = useState(false);
  const [osd, setOsd] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [trickplay, setTrickplay] = useState<TrickplayInfo | null>(null);
  /** Arrow-key / TV-remote seeks: where the preview should show for a moment. */
  const [keySeekMs, setKeySeekMs] = useState<number | null>(null);
  const keySeekTimer = useRef<number | null>(null);
  const previewKeySeek = (ms: number) => {
    setKeySeekMs(Math.max(0, durationMs ? Math.min(durationMs, ms) : ms));
    if (keySeekTimer.current) window.clearTimeout(keySeekTimer.current);
    keySeekTimer.current = window.setTimeout(() => setKeySeekMs(null), 1500);
  };
  const [subSearch, setSubSearch] = useState(false);
  /** Subtitle / audio sync offsets (ms); positive = later. */
  const [subDelayMs, setSubDelayMs] = useState(() => loadSync(itemId).sub);
  const [audioDelayMs, setAudioDelayMs] = useState(() => Math.max(0, loadSync(itemId).audio));
  const subDelayRef = useRef(subDelayMs);
  subDelayRef.current = subDelayMs;
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [showStats, setShowStats] = useState(false);
  /** Listening comforts (night mode, dialogue boost, normalise, lip-sync) for this device: see audioFx.ts. */
  const [comforts, setComforts] = useState<AudioComforts>(() => deviceComforts(user?.preferences, getDeviceId()));
  const comfortsRef = useRef(comforts);
  comfortsRef.current = comforts;
  const [tapSkip, setTapSkip] = useState<{ side: 'left' | 'right'; n: number } | null>(null);

  const durationMs = info?.durationMs ?? item?.durationMs ?? 0;
  const markers: Marker[] = markersOverride ?? (info?.markers?.length ? info.markers : item?.markers ?? []);
  // HDR comfort: dimmer subtitles (and controls) while HDR reaches the display.
  const hdrOn = hdrActive(info?.videoRange);
  const hdrSubColor = hdrSubtitleColor(subStyle, hdrOn);
  const controlsDim = hdrControlsOpacity(subStyle, hdrOn);
  // Picture mode (fit / auto / fill / zoom / stretch) on whichever <video> is showing.
  const autoZoom = useLetterbox(activeVideo, pictureMode === 'auto', itemId);
  useEffect(() => {
    if (!activeVideo) return;
    const ps = pictureStyle(pictureMode, autoZoom, activeVideo.clientWidth / Math.max(1, activeVideo.clientHeight), (activeVideo.videoWidth || 16) / Math.max(1, activeVideo.videoHeight || 9));
    activeVideo.style.objectFit = ps.objectFit;
    activeVideo.style.transform = ps.scale !== 1 ? `scale(${ps.scale})` : '';
    activeVideo.style.transition = 'transform 0.4s ease';
  }, [activeVideo, pictureMode, autoZoom]);
  const runAutoSync = async (referenceIndex: number) => {
    const track = activeSubRef.current;
    if (!track || !item || !info?.mediaId) return;
    setAutoBusy(true);
    try {
      const r = await api.subtitles.autoSync(item.id, { mediaId: info.mediaId, subtitleIndex: track.index, referenceIndex });
      if (infoRef.current?.mediaId !== info.mediaId) return; // another file plays by now: the number is another subtitle's
      if (r.score < 0.3) {
        toast.show(tr('player.autoSyncNoMatch'));
        return;
      }
      setSyncMaps((m) => ({ ...m, [track.index]: r.map }));
      const moved = r.map.groups.length ? tr('web.videoPlayer.syncInParts') : r.map.ratio !== 1 ? tr('web.videoPlayer.syncFrameRateFixed') : `${(r.map.offsetMs / 1000).toFixed(2)} s`;
      flash(tr('web.videoPlayer.subtitlesSynced', { moved }));
    } catch (e) {
      toast.show(tr('player.autoSyncError', { error: errorMessage(e) }));
    } finally {
      setAutoBusy(false);
    }
  };
  // "Previously on…" card at the start of an episode (dismissed by the viewer or when it scrolls past 2 minutes).
  const [showRecap, setShowRecap] = useState(true);
  useEffect(() => setShowRecap(true), [itemId]);

  /* ---------------- adaptive quality (Auto) ---------------- */
  const restartRef = useRef<(kbps: number, target: AutoTarget) => void>(() => {});
  const adaptive = useAdaptive({
    enabled: autoQuality && !casting,
    info,
    attached,
    // Another quality is no use for the last seconds of a film that is all here.
    video: () => (allLoaded() ? null : videoRef.current),
    mainKbps: (pi) => (mainOut.current ? null : mainAbove(followRef.current, pi)),
    onRestart: (kbps, _direction, target) => restartRef.current(kbps, target),
    notify: (text, kind) => (kind === 'down' ? toast.show(text) : flash(text)),
  });
  const adaptiveRef = useRef(adaptive);
  adaptiveRef.current = adaptive;
  /** Stream that is being replaced by a seamless switch: its errors (its session has ended) are expected. */
  const retiringRef = useRef<Attached | null>(null);
  /** The stream of a seamless switch, in the standby <video> until it takes over. */
  const standbyRef = useRef<Attached | null>(null);
  /** Bumped by every (re)start, so an in-flight seamless switch knows it was overtaken. */
  const genRef = useRef(0);
  /** The seamless switch to the main file that is under way, for as long as nothing overtook it (`gen`). */
  const climbing = useRef<{ gen: number; kbps: number } | null>(null);
  const reconnects = useRef(reconnectBudget());

  /** Playback request: the subtitle formats we render, and in Auto mode the adaptive flag + measured bandwidth. */
  const playbackRequest = async (opts: StartOpts): Promise<PlaybackRequest> => {
    let kbps: number | null = null;
    if (opts.auto) {
      const est = adaptiveRef.current.estimator.current.estimate;
      if (opts.measuredKbps != null) kbps = opts.measuredKbps;
      else if (est) kbps = Math.round(est / 1000);
      else {
        const bw = await initialBandwidth();
        adaptiveRef.current.seed(bw.bps);
        kbps = bw.bps ? Math.round(bw.bps / 1000) : null;
      }
    }
    // Same builder as the instant-play warm-up (warmup.ts), so a prepared stream is adopted.
    return buildPlaybackRequest({
      startMs: opts.startMs, file: fileFields(followRef.current, opts.kind), burn: opts.burn, maxBitrate: opts.maxBitrate ?? null,
      auto: !!opts.auto, kbps, profile: profileWithBitrate, comforts: comfortRequest(comfortsRef.current, audioCaps()?.webAudioFx ?? false),
      midFilmSize: midFilmSize(), headerPerPart: headerPerPart(),
    });
  };
  const filmAttachOptions = (opts: StartOpts) => ({
    film: true,
    manualLevels: !!opts.auto,
    onFragment: adaptiveRef.current.onFragment,
    onLevelSwitched: adaptiveRef.current.onLevelSwitched,
  });

  /** The element of this stream is emptied and loaded again at the same place, which counts until the picture is there, as for a new stream. */
  const keepPlace = (me: Attached | null, at: number) => {
    if (me && attached.current === me) pendingSeek.current ??= offsetRef.current + at * 1000;
  };

  // The two <video> elements (videoPair.ts) live in a host div the player owns.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const pair = new VideoPair(host, 'player-video');
    pairRef.current = pair;
    videoRef.current = pair.active;
    setActiveVideo(pair.active);
    return () => {
      pair.destroy();
      pairRef.current = null;
      videoRef.current = null;
    };
  }, []);

  /* ---------------- helpers ---------------- */
  const flash = useCallback((text: string) => {
    setOsd(text);
    window.clearTimeout((flash as unknown as { t?: number }).t);
    (flash as unknown as { t?: number }).t = window.setTimeout(() => setOsd(null), 900);
  }, []);

  const showSyncToast = useCallback((text: string) => {
    setSyncToast(text);
    window.clearTimeout((showSyncToast as unknown as { t?: number }).t);
    (showSyncToast as unknown as { t?: number }).t = window.setTimeout(() => setSyncToast(null), 1400);
  }, []);

  const infoRef = useRef(info);
  infoRef.current = info;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const rateRef = useRef(rate);
  rateRef.current = rate;

  const castMs = useCallback(() => castGoing.current?.ms ?? castOffsetRef.current + castRef.current.remote.currentTime * 1000, []);
  const currentMs = useCallback(() => {
    if (castingRef.current) return castMs();
    if (pendingSeek.current != null) return pendingSeek.current;
    const v = videoRef.current;
    return v ? offsetRef.current + v.currentTime * 1000 : 0;
  }, [castMs]);

  /** `skippedTo`: the viewer has just skipped there (ProgressReport.seeked), and the player may not be there yet. */
  const report = useCallback((state: 'playing' | 'paused' | 'stopped', keepalive = false, skippedTo?: number) => {
    const sid = sessionRef.current;
    if (!sid) return;
    if (!attached.current && state !== 'stopped') return;
    // A film that ended before the length its file claims has been watched to its end.
    const at = skippedTo ?? ((endedEarly.current && durationMs) || currentMs());
    // What it really plays at: watching together moves it a little. Of a Cast device's speed this page knows nothing.
    const speed = castingRef.current ? 1 : videoRef.current?.playbackRate ?? 1;
    api.playback.progress(sid, { positionMs: Math.round(at), durationMs: durationMs || undefined, state, sessionId: sid, itemId, subtitleIndex: subtitleIndexRef.current, ...(speed !== 1 ? { playbackRate: speed } : {}), ...(skippedTo !== undefined ? { seeked: true } : {}) }, keepalive).catch(() => {});
  }, [currentMs, durationMs, itemId]);

  const endSession = useCallback((keepalive = false, replacing = false) => {
    const sid = sessionRef.current;
    if (!sid) return;
    if (!replacing) report('stopped', keepalive);
    api.playback.stop(sid, keepalive).catch(() => {});
    sessionRef.current = null;
  }, [report]);

  const reportCast = useCallback((state: 'playing' | 'paused' | 'stopped', keepalive = false) => {
    const sid = castSidRef.current;
    if (!sid) return;
    api.playback.progress(sid, { positionMs: Math.round(castMs()), durationMs: durationMs || undefined, state, sessionId: sid, itemId }, keepalive).catch(() => {});
  }, [castMs, durationMs, itemId]);

  const endCastSession = useCallback((keepalive = false) => {
    const sid = castSidRef.current;
    if (!sid) return;
    reportCast('stopped', keepalive);
    api.playback.stop(sid, keepalive).catch(() => {});
    castSidRef.current = null;
  }, [reportCast]);

  const itemRef = useRef(item);
  itemRef.current = item;

  /** A stream takes over: show it, with the sound and subtitle the server found in its file. */
  const showStream = (pi: PlaybackInfo, burn: boolean) => {
    const shown = tracksAfter(followRef.current, pi, burn);
    followRef.current = shown.follow;
    openKind.current = null;
    numberNow.current = (index) => index;
    optsRef.current = { ...optsRef.current, burn: shown.burned };
    infoRef.current = pi;
    setInfo(pi);
    setBurned(shown.burned);
    setAudioIndex(shown.audio);
    if (shown.subtitle !== undefined) setSubtitleIndex(shown.subtitle);
    if (shown.newFile) {
      // AutoSync results go by the numbers of the file they were made for.
      setSyncMaps({});
      setAutoRef(null);
    }
    return shown;
  };

  /** The stream of the last answer shows its picture: a later failure is a dropout to reconnect from. */
  const pictureShown = (mediaId: string | undefined) => {
    shownFiles.current.add(mediaId ?? '');
    followRef.current = fileShown(followRef.current);
  };

  /** Start (or restart) playback on the Cast device with a Chromecast-friendly stream. */
  const startCastRef = useRef<(opts: StartOpts) => Promise<void>>(async () => {});
  startCastRef.current = async (opts: StartOpts) => {
    const gen = ++genRef.current;
    // Overtaken by another start, or no longer casting.
    const stale = () => gen !== genRef.current || !castingRef.current;
    const loadStream = castHold.current.streamAsked(!!opts.keepPause);
    optsRef.current = { ...opts, keepPause: undefined };
    openKind.current = kindOver(openKind.current, opts.kind);
    setError(null);
    endCastSession();
    castGoing.current = { ms: opts.startMs, state: 'loading' };
    try {
      const request = buildCastRequest({ startMs: opts.startMs, file: fileFields(followRef.current, openKind.current), burn: opts.burn, deviceProfile: castDeviceProfile(opts.maxBitrate) });
      const pi = await answerOf(api.playback.start(itemId, request), stale, stopStream);
      if (!pi) return;
      castSidRef.current = pi.sessionId;
      castOffsetRef.current = pi.streamStartMs ?? 0;
      const shown = showStream(pi, opts.burn);
      setBuffering(false);
      setPositionMs(opts.startMs);
      const base = system?.publicUrl;
      const it = itemRef.current;
      const subs = shown.burned ? [] : pi.subtitles;
      const subtitleNow = shown.subtitle === undefined ? subtitleIndexRef.current : shown.subtitle;
      const active = subs.findIndex((x) => x.index === subtitleNow);
      claimCast('video');
      const device = { loadMedia: (m: CastMedia) => castRef.current.load(m), play: async () => castRef.current.setPaused(false), pause: async () => castRef.current.setPaused(true) };
      const paused = await loadStream<CastMedia>(device, {
        url: absoluteUrl(pi.url, base)!,
        contentType: castContentType(pi.mimeType, pi.isHls),
        kind: it?.type === 'episode' ? 'episode' : it?.type === 'movie' ? 'movie' : 'generic',
        title: pi.title || it?.title || '',
        subtitle: pi.subtitle ?? (it?.type === 'episode' ? it.grandparentTitle : it?.year ? String(it.year) : null),
        imageUrl: absoluteUrl(pi.posterUrl ?? it?.posterUrl ?? pi.backdropUrl, base),
        startSeconds: Math.max(0, (opts.startMs - castOffsetRef.current) / 1000),
        // The Cast device loads the files itself: ask the server for them with this viewer's word filter applied.
        subtitles: subs.map((x) => ({ url: withTextFilter(absoluteUrl(x.url, base)!, prefs.subtitleFilter), language: x.language, label: x.title || languageName(x.language) })),
        activeSubtitle: active >= 0 ? active : null,
      }, () => null); // a room's Play and Pause come through castPlay
      if (stale()) return;
      setPaused(paused);
      reportCast(paused ? 'paused' : 'playing');
      castGoing.current = { ms: opts.startMs, state: 'told' };
    } catch (e) {
      if (!stale()) setError(errorMessage(e));
    }
  };

  /* ---------------- start / restart playback ---------------- */
  const start = useCallback(async (opts: StartOpts) => {
    skips.current.cancel();
    const v = videoRef.current;
    if (!v) return;
    if (castingRef.current) {
      await startCastRef.current(opts);
      return;
    }
    const kind = kindOver(openKind.current, opts.kind);
    openKind.current = kind;
    optsRef.current = { ...opts, measuredKbps: undefined, keepPause: undefined };
    if (!opts.keepPause) viewerPaused.current = false;
    const gen = ++genRef.current;
    // Overtaken by another (re)start, an item change / unmount, or casting while a step was in flight.
    const stale = () => gen !== genRef.current || castingRef.current;
    retiringRef.current = null;
    endedEarly.current = false;
    setError(null);
    setBuffering(true);
    // Until the new stream plays, the position is where it will start: another skip or change goes on from there.
    pendingSeek.current = opts.startMs;
    endSession(false, true);
    attached.current?.destroy();
    attached.current = null;
    try {
      preloadHls();
      await Promise.all([capabilitiesReady(), audioCapsReady()]); // HDR / 10-bit + multichannel detection in parallel
      if (stale()) return;
      const request = await playbackRequest({ ...opts, kind });
      if (stale()) return; // sent now, it would end the start that replaced it
      const pi = await answerOf(api.playback.start(itemId, request), stale, stopStream);
      if (!pi) return;
      if (kind === 'main' && subtitleLost(followRef.current.subtitle, infoRef.current?.subtitles ?? [], pi)) {
        mainOut.current = true;
        stopStream(pi.sessionId);
        void start({ ...opts, kind: 'carry' });
        return;
      }
      sessionRef.current = pi.sessionId;
      offsetRef.current = pi.streamStartMs ?? 0;
      pendingSeek.current = opts.startMs > 0 ? opts.startMs : pi.startMs > 0 ? pi.startMs : null;
      showStream(pi, opts.burn);
      let me: Attached | null = null;
      const seekTo = pendingSeek.current != null ? (pendingSeek.current - (pi.streamStartMs ?? 0)) / 1000 : 0;
      // A film that stays paused shows its picture without playing.
      v.addEventListener(opts.keepPause && viewerPaused.current ? 'canplay' : 'playing', () => {
        if (gen === genRef.current) pictureShown(pi.mediaId);
      }, { once: true });
      me = await attachStream(v, pi, {
        ...filmAttachOptions(opts),
        // hls.js fetches the resume fragment first instead of segment 0 (a transcode would encode both).
        // Zero is intentional. The HLS default joins an unfinished film at its live edge.
        startPosition: Math.max(0, seekTo),
        onReload: (at) => keepPlace(me, at),
        onFatal: (_kind, msg, cause) => streamFailedRef.current(me, msg, cause, pi),
      });
      if (stale()) {
        me.destroy();
        if (sessionRef.current === pi.sessionId) endSession();
        return;
      }
      attached.current = me;
      // If loadedmetadata already fired synchronously during attachStream, try applying the initial resume seek now
      // (leave pendingSeek armed until onMeta/canplay confirms the element actually seeked).
      if (v.readyState >= HTMLMediaElement.HAVE_METADATA && pendingSeek.current != null) {
        const local = (pendingSeek.current - offsetRef.current) / 1000;
        if (local <= 0.5 || Math.abs(v.currentTime - local) <= 1.5) pendingSeek.current = null;
        else if (v.seekable.length > 0) v.currentTime = local;
      }
      v.playbackRate = rateRef.current;
      if (opts.keepPause && viewerPaused.current) report('paused'); // no 'pause' event comes to tell the server
      else await v.play().catch(() => setPaused(true));
    } catch (e) {
      if (stale()) return;
      // The file asked for. Where the server chose, the one it chose before.
      const asked = fileFields(followRef.current, kind).mediaId ?? followRef.current.playing;
      const next = afterRefusal(e instanceof ApiRequestError ? e.code : null, { kind, copy: leftCopy.current, shown: hasShown(asked), left: mainLeft(followRef.current) });
      if (next === 'file' && nextFileRef.current(asked, opts.startMs)) return;
      if (next === 'copy') {
        leftCopy.current = null;
        void start({ ...opts, kind: 'carry' });
        return;
      }
      setError(errorMessage(e));
      setBuffering(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, endSession, rate]);

  /** `failed` can't be played here: go on at the same place with what comes next. False: nothing is left. */
  const nextFileRef = useRef<(failed: string | null, startMs: number) => boolean>(() => false);
  nextFileRef.current = (failed, startMs) => {
    const next = fileAfter(followRef.current, failed, leftCopy.current);
    if (!next) return false;
    followRef.current = next;
    leftCopy.current = null;
    mainOut.current = true;
    toast.show(tr('player.switchingStream'));
    void start({ ...optsRef.current, kind: 'carry', startMs, keepPause: true });
    return true;
  };

  /** The film is shorter than its file claims, and this stream has its end: it ends normally, once that has been played. */
  const playOut = (me: Attached | null, reach: number, msg: string) => {
    const v = videoRef.current;
    if (!v) return;
    lastStream.current = me && { me, reach };
    watchEnd(v, reach, (over) => {
      if (!over) {
        if (reconnects.current.take()) void start({ ...optsRef.current, kind: 'carry', startMs: currentMs() });
        else {
          v.pause();
          setError(msg);
        }
        return;
      }
      endedEarly.current = true;
      setEnded(true);
      setBuffering(false);
      setPositionMs(durationMs);
      report('stopped');
      v.pause();
    }, () => attached.current === me);
  };

  /** A stream (from start() or a seamless switch) failed for good. */
  const streamFailedRef = useRef<(me: Attached | null, msg: string, cause: FatalCause | undefined, pi: PlaybackInfo) => void>(() => {});
  streamFailedRef.current = (me, msg, cause, pi) => {
    // A stream that was already replaced (seamless switch) may fail as its session ends: not an error.
    if (me && (attached.current !== me || retiringRef.current === me)) return;
    const startMs = currentMs() || optsRef.current.startMs;
    if (cause?.status !== PAST_END && !cause?.again) followRef.current = fileStopped(followRef.current);
    // 'reconnect': the session ended (long pause, server restart), the server asks for a new one, or the network dropped for
    // longer than hls.js retries.
    // Pick up where it was with a fresh session instead of ending on an error.
    const next = afterStreamFailure({ ...cause, shown: hasShown(pi.mediaId), gone: fileGone(followRef.current), canReconnect: reconnects.current.take });
    if (next === 'end') playOut(me, cause?.reach ?? 0, msg);
    else if (next === 'reconnect') void start({ ...optsRef.current, kind: 'carry', startMs, keepPause: true });
    else if (next === 'error' || !nextFileRef.current(pi.mediaId ?? null, startMs)) setError(msg);
  };

  /**
   * Switch to another stream without a visible restart (Auto quality: direct play ↔ transcode, another bitrate).
   * The new stream starts a few seconds ahead in the standby <video> while the current one keeps playing from its
   * buffer; when the playhead reaches the switch point the elements swap. Falls back to a plain restart when that
   * isn't possible (paused, Picture-in-Picture, Web Audio delay routing, casting).
   * Another quality of the same file, except from a copy up `to` the main file: the copy, which plays, carries on when
   * that doesn't work out.
   */
  const seamlessRestart = async (kbps: number, to: AutoTarget) => {
    const old = videoRef.current;
    const pair = pairRef.current;
    const up = to === 'main';
    // In place of a switch that is under way (another subtitle, or none like it in the main file): the viewer may have paused since.
    const again = climbing.current?.gen === genRef.current;
    const opts: StartOpts = { ...optsRef.current, kind: stepKind(to), auto: true };
    if (!old || !pair || castingRef.current || (old.paused && !again) || audioGraph.current || document.pictureInPictureElement === old) {
      if (up) leftCopy.current = followRef.current.playing;
      void start({ ...opts, startMs: currentMs() || opts.startMs, measuredKbps: kbps, keepPause: true });
      return;
    }
    const gen = ++genRef.current;
    climbing.current = up ? { gen, kbps } : null;
    standbyRef.current?.destroy();
    standbyRef.current = null;
    const stale = () => gen !== genRef.current || castingRef.current;
    /** The new stream is no use. `replaced`: the server has ended the session of the old one, which only has its buffer left. */
    const carryOn = (replaced: boolean) => {
      climbing.current = null;
      if (replaced) void start({ ...opts, kind: 'carry', startMs: currentMs(), measuredKbps: kbps, keepPause: true });
      else if (up) adaptiveRef.current.refused();
    };
    /** The main file is no use, and the server has ended the session of the copy, which plays: a new one takes over before what is loaded of it runs out. */
    const copyAgain = () => {
      retiringRef.current = attached.current;
      mainOut.current = true;
      void seamlessRestart(kbps, 'original');
    };
    const nv = pair.standby;
    const startAt = currentMs() + SWITCH_LEAD_MS;
    let pi: PlaybackInfo | null;
    try {
      const request = await playbackRequest({ ...opts, startMs: startAt, measuredKbps: kbps });
      if (stale()) return;
      pi = await answerOf(api.playback.start(itemId, request), stale, stopStream);
    } catch (e) {
      if (stale()) return;
      if (up && copyCutOff(e instanceof ApiRequestError ? e.code : null)) copyAgain();
      else carryOn(retiringRef.current !== null); // else keep playing what we have
      return;
    }
    if (!pi) return;
    if (up && subtitleLost(followRef.current.subtitle, infoRef.current?.subtitles ?? [], pi)) {
      stopStream(pi.sessionId);
      copyAgain();
      return;
    }
    // The server replaced the previous session: the old element plays on from its buffer (direct play keeps streaming).
    retiringRef.current = attached.current;
    sessionRef.current = pi.sessionId;
    optsRef.current = { ...opts, measuredKbps: undefined };
    nv.muted = true;
    nv.volume = volumeRef.current;
    nv.playbackRate = rateRef.current;
    let me: Attached | null = null;
    // Before the swap this stream isn't the current one: a failure then only ends the waiting for it. An error of the element
    // does too, before hls.js has given up.
    const failures: [string, FatalCause | undefined][] = [];
    let broken = false;
    nv.addEventListener('error', () => (broken = true), { once: true });
    let giveUp = () => {};
    const failed = new Promise<false>((res) => (giveUp = () => res(false)));
    try {
      me = await attachStream(nv, pi, {
        ...filmAttachOptions(opts),
        startPosition: Math.max(0, (startAt - (pi.streamStartMs ?? 0)) / 1000),
        onReload: (at) => keepPlace(me, at),
        onFatal: (_kind, msg, cause) => {
          failures.push([msg, cause]);
          giveUp();
          if (me) streamFailedRef.current(me, msg, cause, pi);
        },
      });
    } catch {
      stopStream(pi.sessionId);
      if (!stale()) carryOn(true);
      return;
    }
    if (gen !== genRef.current || !pairRef.current) {
      me.destroy();
      return;
    }
    standbyRef.current = me;
    const drop = () => {
      if (standbyRef.current !== me) return; // another switch has the element by now
      standbyRef.current = null;
      me?.destroy();
    };
    const base = pi.streamStartMs ?? 0;
    await Promise.race([failed, new Promise<void>((res) => {
      if (nv.readyState >= 1) return res();
      const finish = () => {
        window.clearTimeout(timer);
        res();
      };
      const timer = window.setTimeout(finish, 15000);
      nv.addEventListener('loadedmetadata', finish, { once: true });
    })]);
    if (gen !== genRef.current || !pairRef.current) {
      drop();
      return;
    }
    const seekLocal = Math.max(0, (startAt - base) / 1000);
    if (seekLocal > 0.5) nv.currentTime = seekLocal;
    const ok = await Promise.race([failed, whenPlayable(nv, 20000)]);
    if (!ok || gen !== genRef.current) {
      drop();
      if (gen !== genRef.current) return;
      // Not when it only took too long.
      if (up && (broken || failures.length)) mainOut.current = true;
      carryOn(true);
      return;
    }
    // Let the old element play up to the switch point (it may run dry first).
    const deadline = performance.now() + SWITCH_LEAD_MS + 3000;
    while (currentMs() < startAt - 60 && performance.now() < deadline && !old.paused && !old.ended && gen === genRef.current) await new Promise((r) => window.setTimeout(r, 40));
    if (gen !== genRef.current) {
      drop();
      return;
    }
    const userPaused = old.paused && !old.ended;
    const target = Math.max(0, (currentMs() - base) / 1000);
    if (Math.abs(nv.currentTime - target) > 0.3) nv.currentTime = target;
    nv.volume = volumeRef.current;
    nv.playbackRate = rateRef.current;
    nv.muted = mutedRef.current;
    const prev = attached.current;
    attached.current = me;
    standbyRef.current = null;
    retiringRef.current = null;
    climbing.current = null;
    pair.swap();
    videoRef.current = nv;
    offsetRef.current = base;
    pendingSeek.current = null;
    if (up) leftCopy.current = followRef.current.playing;
    setActiveVideo(nv);
    showStream(pi, opts.burn);
    pictureShown(pi.mediaId);
    setBuffering(false);
    // The media listeners move to `nv` only when React runs the effect again, after its 'play' event may have gone.
    setPaused(userPaused);
    viewerPaused.current = userPaused;
    if (!userPaused) void nv.play().catch(() => setPaused(true));
    old.pause();
    prev?.destroy();
    // It may have failed further on since it became playable, or have the film's end already.
    if (failures.length) streamFailedRef.current(me, ...failures[0], pi);
  };
  restartRef.current = (kbps, target) => void seamlessRestart(kbps, target);

  // Initial load whenever the item changes.
  useEffect(() => {
    let cancelled = false;
    music.pause();
    followRef.current = newFollow();
    openKind.current = null;
    numberNow.current = (index) => index;
    shownFiles.current.clear();
    leftCopy.current = null;
    mainOut.current = false;
    endedEarly.current = false;
    pendingSeek.current = null;
    setItem(null);
    setInfo(null);
    setNextItem(null);
    setUpNextDismissed(false);
    setCountdown(null);
    setEnded(false);
    // The previous title's position would otherwise count as "near the end" of this one until it plays (Up next,
    // credits auto-skip, the marathon's sleep fade).
    setPositionMs(0);
    setBufferedMs(0);
    setSubSearch(false);
    skippedMarkers.current.clear();
    setEpisodesOpen(false);
    setPostPlayDismissed(false);
    setSyncMaps({});
    setAutoRef(null);
    setMarkersOverride(null);
    const sy = loadSync(itemId);
    setSubDelayMs(sy.sub);
    setAudioDelayMs(Math.max(0, sy.audio));
    (async () => {
      const it = await api.items.get(itemId).catch(() => null);
      if (cancelled) return;
      setItem(it);
      itemRef.current = it;
      const fromParam = sp.get('start');
      const startMs = fromParam != null ? Number(fromParam) || 0 : it && isResumable(it) ? it.userData.positionMs : 0;
      setPositionMs(startMs);
      // Cinema mode: play trailers / a pre-roll first when a movie starts from the beginning. Not in a random marathon
      // (as in the mobile app): the intro chain would drop ?marathon and stop it after the first film.
      if (it?.type === 'movie' && startMs === 0 && !sp.get('nointro') && !sp.get('then') && !sp.get('marathon') && prefs.cinemaMode !== false) {
        const intros = await api.items.intros(itemId).catch(() => []);
        if (cancelled) return;
        if (intros.length) {
          const [first, ...rest] = intros.map((x) => x.id);
          navigate(`/play/${first}?start=0&then=${encodeURIComponent(itemId)}${rest.length ? `&intros=${rest.join(',')}` : ''}${trackParams}`, { replace: true });
          return;
        }
      }
      // Tracks chosen on the title page win over the viewer's settings, which the server goes by. Those in the link of a
      // cinema-mode intro are the film's.
      // A Cast device draws text only. Burning in is converting, which a viewer may not be allowed.
      const linked = sp.get('then') ? null : linkedTracks(it?.media?.[0], sp.get('audio'), sp.get('sub'), castingRef.current ? [] : SUBTITLE_FORMATS);
      const burn = !!linked?.burn && user?.allowTranscode !== false;
      if (linked) followRef.current = linked.follow;
      setAudioIndex(followRef.current.audio);
      if (burn) toast.show(tr('player.burnIn'));
      await start({ kind: 'start', startMs, burn, maxBitrate: prefs.maxBitrate, auto: autoQuality });
    })();
    return () => {
      cancelled = true;
      genRef.current++;
      endSession();
      attached.current?.destroy();
      attached.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  // Scrub previews of the file that plays (404 until the server has generated them — just go without).
  useEffect(() => {
    setTrickplay(null);
    if (!info || info.itemId !== itemId) return;
    const ctrl = new AbortController();
    api.items.trickplay(itemId, info.mediaId, ctrl.signal).then((tp) => {
      if (!ctrl.signal.aborted && tp.count > 0 && tp.sheets.length) setTrickplay(tp);
    }).catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, info?.itemId, info?.mediaId]);

  /* ---------------- Google Cast ---------------- */
  // Hand playback over to / back from the Cast device.
  useEffect(() => {
    if (cast.connected && !castingRef.current) {
      const pos = currentMs() || optsRef.current.startMs;
      castingRef.current = true;
      setCasting(true);
      videoRef.current?.pause();
      endSession();
      attached.current?.destroy();
      attached.current = null;
      void startCastRef.current({ ...optsRef.current, kind: 'start', startMs: pos });
    } else if (!cast.connected && castingRef.current) {
      const pos = currentMs();
      castingRef.current = false;
      setCasting(false);
      endCastSession();
      if (videoRef.current) void start({ ...optsRef.current, kind: 'start', startMs: pos });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cast.connected]);

  // Mirror the remote player's position and state.
  const remote = cast.remote;
  useEffect(() => {
    if (!casting) return;
    // Of a stream on its way the device says nothing: castPlay shows what is asked for.
    if (castGoing.current?.state !== 'loading') setPaused(remote.isPaused);
    setBuffering(false);
    // Until it was told where to go, the device says where it was before.
    if (castGoing.current && castGoing.current.state !== 'told') return;
    castGoing.current = null;
    setPositionMs(castMs());
  }, [casting, castMs, remote.currentTime, remote.isPaused]);
  useEffect(() => {
    if (!casting || !castSidRef.current) return;
    castHold.current.said(remote.playerState?.toLowerCase() ?? null);
    if (remote.playerState === 'IDLE' && remote.idleReason === 'FINISHED') {
      setEnded(true);
      reportCast('stopped');
    } else if (remote.playerState === 'PLAYING' || remote.playerState === 'PAUSED') {
      setEnded(false);
      reportCast(remote.isPaused ? 'paused' : 'playing');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [casting, remote.playerState, remote.isPaused, remote.idleReason]);
  // Progress every 10s from the remote player, and clean up when leaving the player.
  useEffect(() => {
    if (!casting) return;
    const iv = window.setInterval(() => {
      if (!castRef.current.remote.isPaused) reportCast('playing');
    }, 10000);
    const unload = () => endCastSession(true);
    window.addEventListener('pagehide', unload);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener('pagehide', unload);
    };
  }, [casting, reportCast, endCastSession]);
  useEffect(() => () => {
    if (castingRef.current) {
      castRef.current.stop();
      castingRef.current = false;
    }
    const sid = castSidRef.current;
    if (sid) {
      api.playback.stop(sid).catch(() => {});
      castSidRef.current = null;
    }
  }, []);

  // An older server doesn't say which tracks play: worked out here for the title's first stream. A restart (new session)
  // keeps the viewer's choice, Off included.
  useEffect(() => {
    if (!info || info.subtitleIndex !== undefined) return;
    const { audio, subtitle } = olderTracks(followRef.current, info, prefs);
    followRef.current = fileTracks(followRef.current, burned ? { audio } : { audio, subtitle });
    setAudioIndex(audio);
    if (!burned) setSubtitleIndex(subtitle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.sessionId]);

  const setSync = useCallback((sub: number, audio: number) => {
    setSubDelayMs(sub);
    setAudioDelayMs(audio);
    saveSync(itemId, sub, audio);
  }, [itemId]);
  const nudgeSubtitles = useCallback((delta: number | null) => {
    const next = delta == null ? 0 : Math.max(-SUB_DELAY_MAX, Math.min(SUB_DELAY_MAX, Math.round((subDelayRef.current + delta) / SUB_DELAY_STEP) * SUB_DELAY_STEP));
    setSync(next, audioDelayMs);
    showSyncToast(tr('web.videoPlayer.subtitleDelay', { delay: formatDelay(next) }));
  }, [audioDelayMs, setSync, showSyncToast]);
  const nudgeAudio = useCallback((delta: number | null) => {
    const next = delta == null ? 0 : Math.max(0, Math.min(AUDIO_DELAY_MAX, Math.round((audioDelayMs + delta) / AUDIO_DELAY_STEP) * AUDIO_DELAY_STEP));
    setSync(subDelayRef.current, next);
    showSyncToast(tr('web.videoPlayer.audioDelay', { delay: formatDelay(next) }));
  }, [audioDelayMs, setSync, showSyncToast]);

  /* ---------------- audio delay + comforts (Web Audio, audioFx.ts) ---------------- */
  // The element's sound is routed through Web Audio the first time a delay or a local comfort is needed
  // (night mode, dialogue boost during direct play). Web Audio can only hold audio back (positive delay); the
  // routing stays in place for the life of the player. Comforts the server applied are not applied again.
  const audioGraph = useRef<AudioFx | null>(null);
  const webFx = audioCaps()?.webAudioFx ?? false;
  const localFx = clientFx(comforts, info, webFx && !casting);
  const fxDelay = Math.min(AUDIO_DELAY_MAX, localFx.delayMs + audioDelayMs);
  useEffect(() => {
    const v = videoRef.current;
    const fx = { ...localFx, delayMs: fxDelay };
    if (!v || (!fxActive(fx) && !audioGraph.current)) return;
    if (!audioGraph.current) {
      try {
        audioGraph.current = new AudioFx(v);
      } catch {
        toast.show(tr('player.noAudioFx'));
        setAudioDelayMs(0);
        return;
      }
    }
    audioGraph.current.set(fx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fxDelay, localFx.nightMode, localFx.dialogueBoost, toast]);
  useEffect(() => () => {
    audioGraph.current?.close();
    audioGraph.current = null;
  }, []);

  /** Change a comfort (saved to the user's preferences). Restarts the stream when the server has to (re)do it. */
  const setComfort = useCallback(async (key: 'nightMode' | 'dialogueBoost' | 'normalize', on: boolean) => {
    const next = { ...comfortsRef.current, [key]: on };
    setComforts(next);
    comfortsRef.current = next;
    const serverSide = !webFx || key === 'normalize' || info?.audio?.delivery === 'transcode' || info?.audio?.delivery === 'dts-core' || !!info?.audio?.applied.includes(key);
    if (serverSide && info && !castingRef.current) void start({ ...optsRef.current, kind: 'carry', startMs: currentMs() });
    if (!user) return;
    const audio = { ...(user.preferences.audio ?? {}), [key]: on };
    try {
      setUser(await api.auth.updateMe({ preferences: { audio } }));
    } catch (e) {
      toast.error(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [webFx, info, user, setUser, toast]);

  const saveSubStyle = useCallback(async (patch: Partial<SubtitleStyle>) => {
    if (!user) return;
    const next = { ...subStyleRef.current, ...patch };
    setUser({ ...user, preferences: { ...user.preferences, subtitleStyle: next } });
    try {
      setUser(await api.auth.updateMe({ preferences: { subtitleStyle: next } }));
    } catch (e) {
      toast.error(e);
    }
  }, [user, setUser, toast]);

  // Apply subtitle track modes.
  useEffect(() => {
    if (castingRef.current && info) {
      const i = info.subtitles.findIndex((x) => x.index === subtitleIndex);
      castRef.current.setSubtitle(burned || i < 0 ? null : i);
    }
  }, [subtitleIndex, info, burned]);

  /* ---------------- media element events ---------------- */
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    // After a seamless switch the old element still sends events (its pause, a timeupdate at 0 as it is emptied) until
    // this effect runs again for the new one: they are not about what is on screen.
    const shown = () => v === videoRef.current;
    const applyPendingSeek = () => {
      const curInfo = infoRef.current;
      if (!curInfo || !shown()) return;
      // Stream time 0 corresponds to media position `streamStartMs` (0 for full-timeline streams).
      offsetRef.current = curInfo.streamStartMs ?? 0;
      const target = pendingSeek.current;
      if (target == null) return;
      const local = (target - offsetRef.current) / 1000;
      if (local <= 0.5 || Math.abs(v.currentTime - local) <= 1.5) {
        pendingSeek.current = null;
        return;
      }
      // Some TV/WebKit browsers ignore currentTime writes at loadedmetadata before seekable ranges exist;
      // keep pendingSeek armed so loadeddata/canplay can retry until the seek actually lands.
      if (v.seekable.length > 0 || v.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        v.currentTime = local;
      }
    };
    const onSeeked = () => {
      const target = pendingSeek.current;
      if (target == null || !shown()) return;
      const local = (target - offsetRef.current) / 1000;
      if (Math.abs(v.currentTime - local) <= 2) pendingSeek.current = null;
    };
    const onTime = () => {
      if (!shown() || endedEarly.current) return;
      // While waiting for the initial resume seek to land, don't clobber positionMs back to 0.
      if (pendingSeek.current != null && offsetRef.current + v.currentTime * 1000 < 1000) return;
      setPositionMs(offsetRef.current + v.currentTime * 1000);
      if (v.buffered.length) setBufferedMs(offsetRef.current + v.buffered.end(v.buffered.length - 1) * 1000);
    };
    const onPlay = () => {
      if (!shown()) return;
      endedEarly.current = false;
      viewerPaused.current = false;
      setPaused(false);
      setEnded(false);
      report('playing');
    };
    const onPause = () => {
      if (!shown()) return;
      setPaused(true);
      if (v.ended || endedEarly.current) return;
      // The browser also stops the picture for an error, and the player when it takes a stream away.
      if (attached.current && !v.error) viewerPaused.current = true;
      report('paused');
    };
    const onWaiting = () => {
      if (shown()) setBuffering(true);
    };
    const onPlaying = () => {
      if (shown()) setBuffering(false);
    };
    const onEnded = () => {
      // Only a stream that actually loaded can end: a stray 'ended' while the next source is being attached (the old
      // element's state) must not count as this title finishing (it would skip a marathon title).
      if (!shown() || !attached.current || v.readyState < HTMLMediaElement.HAVE_METADATA || !(v.duration > 0)) return;
      setEnded(true);
      report('stopped');
    };
    const onCanPlay = () => {
      applyPendingSeek();
      onPlaying();
    };
    v.addEventListener('loadedmetadata', applyPendingSeek);
    v.addEventListener('loadeddata', applyPendingSeek);
    v.addEventListener('seeked', onSeeked);
    v.addEventListener('timeupdate', onTime);
    v.addEventListener('progress', onTime);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('waiting', onWaiting);
    v.addEventListener('playing', onPlaying);
    v.addEventListener('canplay', onCanPlay);
    v.addEventListener('ended', onEnded);
    return () => {
      v.removeEventListener('loadedmetadata', applyPendingSeek);
      v.removeEventListener('loadeddata', applyPendingSeek);
      v.removeEventListener('seeked', onSeeked);
      v.removeEventListener('timeupdate', onTime);
      v.removeEventListener('progress', onTime);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('waiting', onWaiting);
      v.removeEventListener('playing', onPlaying);
      v.removeEventListener('canplay', onCanPlay);
      v.removeEventListener('ended', onEnded);
    };
  }, [info, durationMs, report]);

  // Progress every 10s + on background / unload.
  useEffect(() => {
    const iv = window.setInterval(() => {
      if (videoRef.current && !videoRef.current.paused) report('playing');
    }, 10000);
    const onVis = () => {
      if (document.visibilityState === 'hidden') report(videoRef.current?.paused ? 'paused' : 'playing', true);
    };
    const unload = () => endSession(true);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', unload);
    return () => {
      window.clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', unload);
    };
  }, [report, endSession]);

  useEffect(() => {
    const v = videoRef.current;
    if (castingRef.current) {
      castRef.current.setVolume(volume);
      castRef.current.setMuted(muted);
    } else if (v) {
      v.volume = volume;
      v.muted = muted;
    }
    try {
      localStorage.setItem('mm.videoVolume', String(volume));
    } catch {
      /* ignore */
    }
  }, [volume, muted]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = rate;
  }, [rate]);

  /* ---------------- stats overlay (I) ---------------- */
  useEffect(() => {
    if (!showStats) {
      setStats(null);
      return;
    }
    const kbps = (bps: number | null | undefined) => (bps ? (bps >= 1e6 ? `${(bps / 1e6).toFixed(1)} Mbps` : `${Math.round(bps / 1000)} kbps`) : '—');
    const tick = () => {
      const v = videoRef.current;
      const pi = info;
      if (!v) return;
      const media = playedFile(itemRef.current?.media, pi?.mediaId);
      const es = attached.current?.stats?.() ?? {};
      const direct = pi?.method === 'direct' || pi?.method === 'remux';
      const aIdx = followRef.current.audio;
      const audio = media?.audioStreams.find((a) => a.index === aIdx) ?? media?.audioStreams.find((a) => a.default) ?? media?.audioStreams[0];
      let ahead = 0;
      for (let i = 0; i < v.buffered.length; i++) {
        if (v.buffered.start(i) <= v.currentTime + 0.1 && v.buffered.end(i) >= v.currentTime) ahead = v.buffered.end(i) - v.currentTime;
      }
      const q = typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality() : null;
      const dropped = q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}${q.totalVideoFrames ? ` (${((q.droppedVideoFrames / q.totalVideoFrames) * 100).toFixed(1)}%)` : ''}` : '—';
      setStats({
        engine: attached.current?.engine ?? (castingRef.current ? 'cast' : '—'),
        method: pi ? (pi.method === 'direct' ? tr('player.method.direct') : pi.method === 'remux' ? tr('web.videoPlayer.directStreamRemux') : pi.method === 'transcode' ? tr('web.useAdaptive.transcode') : pi.method) : '—',
        resolution: v.videoWidth ? (media?.width && media.width !== v.videoWidth ? tr('web.videoPlayer.statResolutionFromSource', { size: `${v.videoWidth}×${v.videoHeight}`, source: `${media.width}×${media.height}` }) : `${v.videoWidth}×${v.videoHeight}`) : '—',
        videoCodec: es.videoCodec || (direct ? media?.videoCodec : null) || (pi?.method === 'transcode' ? tr('web.videoPlayer.statTranscodedCodec', { codec: 'h264' }) : '—'),
        audioCodec: pi?.audio ? audioDecisionText(pi.audio) : es.audioCodec || (audio ? `${audio.codec}${audio.channels ? ` · ${audio.channels}ch` : ''}` : '—'),
        audioFx: audioFxText(pi, comfortsRef.current, webFx),
        // MediaSource.bitrate is in kbps.
        bitrate: kbps(es.bitrate ?? (direct && media?.bitrate ? media.bitrate * 1000 : null)),
        bandwidth: es.bandwidth ? kbps(es.bandwidth) : adaptiveRef.current.state.estimate ? tr('web.videoPlayer.statEstimated', { value: kbps(adaptiveRef.current.state.estimate) }) : attached.current?.engine === 'native' ? tr('web.videoPlayer.statProgressiveDownload') : '—',
        abr: optsRef.current.auto ? adaptiveRef.current.describe() : tr('web.videoPlayer.statFixedQuality', { quality: QUALITY_OPTIONS.find((q) => q.kbps === optsRef.current.maxBitrate)?.label ?? tr('web.abr.original') }),
        subs: subStatusRef.current?.renderer ? (!subStatusRef.current.loading ? subStatusRef.current.renderer : subStatusRef.current.progress != null ? tr('web.videoPlayer.statSubsLoadingPercent', { renderer: subStatusRef.current.renderer, percent: Math.round(subStatusRef.current.progress * 100) }) : tr('web.videoPlayer.statSubsLoading', { renderer: subStatusRef.current.renderer })) : undefined,
        buffer: `${ahead.toFixed(1)} s`,
        dropped,
        extra: tr('web.videoPlayer.statSpeedSync', { rate, subs: formatDelay(subDelayRef.current), audio: formatDelay(audioDelayMs) }),
        range: pi?.videoRange ? rangeDeliveryText(pi.videoRange, pi.dolbyVision) : media?.videoRange?.label ?? (media?.hdr ? tr('web.videoPlayer.hdr') : tr('web.videoPlayer.sdr')),
        why: pi?.reasons?.length ? pi.reasons : undefined,
      });
    };
    tick();
    const iv = window.setInterval(tick, 1000);
    return () => window.clearInterval(iv);
  }, [showStats, info, rate, audioDelayMs, webFx]);

  /* ---------------- controls ---------------- */
  const seekTo = useCallback((ms: number, fromRemote = false) => {
    const v = videoRef.current;
    if (!v || !info) return;
    const target = Math.max(0, Math.min(durationMs || Infinity, ms));
    if (castingRef.current) {
      // While it has no stream (one is on its way, or failed) there is nothing to seek in.
      const loading = castGoing.current?.state === 'loading';
      const going = { ms: target, state: 'checking' as const };
      castGoing.current = going;
      const pi = infoRef.current ?? info;
      void (loading ? Promise.resolve(false) : streamHas(pi, target, (signal) => fetch(pi.url, { signal }).then((r) => r.text()))).then((has) => {
        if (castGoing.current !== going || !castingRef.current) return; // another seek or stream since
        if (!has) return start({ ...optsRef.current, kind: 'carry', startMs: target, keepPause: true });
        castGoing.current = { ms: target, state: 'told' };
        castRef.current.seek((target - castOffsetRef.current) / 1000);
      });
      setPositionMs(target);
      setEnded(false);
      if (!fromRemote) sync.broadcast('seek', target);
      return;
    }
    endedEarly.current = false;
    const local = (target - offsetRef.current) / 1000;
    let ok = info.method === 'direct' || !info.isHls;
    if (!ok && local >= 0 && v.seekable.length) {
      const endS = v.seekable.end(v.seekable.length - 1);
      ok = local <= endS + 1;
    }
    // Nothing more is loaded: elsewhere, and after a gap, there is only what another stream brings.
    if (allLoaded() && !hasRest(v, local, lastStream.current!.reach)) ok = false;
    // Between two streams there is nothing to seek in: ask for the next one at this spot instead.
    if (ok && local >= 0 && attached.current) {
      // A resume seek still waiting to land would take the playhead back there later: this seek replaces it.
      if (pendingSeek.current != null) pendingSeek.current = target;
      v.currentTime = local;
      // The server reckons what a player of a converted film has in hand: from here on, not from the next report.
      if (info.method === 'transcode') skips.current.skipped(() => report(videoRef.current?.paused ? 'paused' : 'playing', false, target));
    } else void start({ ...optsRef.current, kind: 'carry', startMs: target });
    setPositionMs(target);
    if (!fromRemote) sync.broadcast('seek', target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, durationMs, start, report]);

  /** Play or Pause for the Cast device. A stream on its way to it comes up as asked for last. */
  const castPlay = (play: boolean) => {
    castHold.current.asked(!play);
    if (castGoing.current?.state === 'loading') setPaused(!play);
    castRef.current.setPaused(!play);
  };

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (castingRef.current) {
      const { isPaused, playerState } = castRef.current.remote;
      // At the end of a film the device is idle, not paused.
      const play = castGoing.current?.state === 'loading' ? pausedRef.current : isPaused || playerState === 'IDLE';
      castPlay(play);
      sync.broadcast(play ? 'play' : 'pause', currentMs());
      return;
    }
    if (v.paused) {
      if (endedEarly.current) seekTo(0); // from the beginning, as a browser does after a film's end
      void v.play();
      sync.broadcast('play', currentMs());
    } else {
      v.pause();
      sync.broadcast('pause', currentMs());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentMs, seekTo]);

  // Pause / resume from the admin dashboard or a paired phone: handled by useRemoteTarget below.
  useEffect(() => {
    if (sessionRef.current) report(videoRef.current?.paused ? 'paused' : 'playing');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtitleIndex]);

  const sync = useSyncPlay({
    itemId,
    userId: user?.id ?? '',
    userName: user?.displayName || user?.username,
    getPositionMs: currentMs,
    isPaused: () => videoRef.current?.paused ?? true,
    apply: (action, pos) => {
      const v = videoRef.current;
      if (!v) return;
      if (action === 'seek' || Math.abs(currentMs() - pos) > 1500) seekTo(pos, true);
      if (castingRef.current) {
        if (action !== 'seek') castPlay(action === 'play');
        return;
      }
      if (action === 'play') void v.play();
      if (action === 'pause') v.pause();
    },
    load: (id) => navigate(`/play/${id}?start=0`, { replace: true }),
    // Drift correction nudges the element's rate around the viewer's chosen speed (watch-together plays at 1×).
    setRate: (r) => {
      const v = videoRef.current;
      if (v && !castingRef.current) v.playbackRate = rate * r;
    },
    isBuffering: () => bufferingRef.current,
  });

  // Cinema-mode intro chain: ?then=<movie>&intros=<remaining ids>
  const introThen = sp.get('then');
  const nextIntro = useCallback(() => {
    if (!introThen) return;
    const [n, ...rest] = (sp.get('intros') ?? '').split(',').filter(Boolean);
    navigate(n ? `/play/${n}?start=0&then=${encodeURIComponent(introThen)}${rest.length ? `&intros=${rest.join(',')}` : ''}${trackParams}` : `/play/${introThen}?start=0&nointro=1${trackParams}`, { replace: true });
  }, [introThen, sp, navigate]);
  const skipIntros = useCallback(() => {
    if (introThen) navigate(`/play/${introThen}?start=0&nointro=1${trackParams}`, { replace: true });
  }, [introThen, navigate]);
  useEffect(() => {
    if (ended && introThen) nextIntro();
  }, [ended, introThen, nextIntro]);

  const goNext = useCallback(() => {
    if (!info?.nextItemId) return;
    sync.broadcast('load', 0, info.nextItemId);
    navigate(`/play/${info.nextItemId}?start=0`, { replace: true });
  }, [info?.nextItemId, navigate, sync]);
  /** Play another title (episodes drawer, suggestions): the watch-together room follows, as with Next. */
  const playOther = useCallback((id: string) => {
    sync.broadcast('load', 0, id);
    navigate(`/play/${id}?start=0`, { replace: true });
  }, [navigate, sync]);
  // Watch together runs on one clock at 1×: another speed would only make everyone seek.
  useEffect(() => {
    if (sync.room && rate !== 1) setRate(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.room?.id, rate]);

  const exit = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    if (window.history.length > 1) navigate(-1);
    else navigate(item ? `/item/${item.id}` : '/');
  }, [navigate, item]);

  /* Random marathon (?marathon=…) and the sleep timer. */
  const marathonId = sp.get('marathon');
  const marathon = useMarathon({ videoRef, item, marathonId, ended, positionMs, durationMs, exit });

  /* "Play to" a network renderer (DLNA TV, Kodi): the server takes over, this page becomes a remote. */
  const rendererRemote = useRendererRemote();
  const getVideoEl = useCallback(() => videoRef.current, []);
  const airplay = useAirPlay(getVideoEl);
  const playToRenderer = useCallback(async (r: Renderer) => {
    if (!item) return;
    await rendererRemote.start(r, { itemId: item.id, startMs: Math.round(currentMs()), audioStreamIndex: audioIndex, subtitleStreamIndex: burned ? null : subtitleIndex, tracksFrom: info?.mediaId });
    videoRef.current?.pause();
    toast.show(tr('player.playingOn', { name: r.name }));
    exit();
  }, [item, info?.mediaId, rendererRemote, currentMs, audioIndex, burned, subtitleIndex, toast, exit]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shellRef.current?.requestFullscreen?.().catch(() => {});
  }, []);
  useEffect(() => {
    const h = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', h);
    return () => document.removeEventListener('fullscreenchange', h);
  }, []);

  const togglePip = useCallback(async () => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch (e) {
      toast.error(e);
    }
  }, [toast]);

  const selectAudio = (idx: number) => {
    setMenu(null);
    setAudioIndex(idx);
    followRef.current = fileTracks(followRef.current, { audio: idx });
    void start({ ...optsRef.current, kind: 'carry', startMs: currentMs() });
  };

  const textSubs = info?.subtitles ?? [];
  // Bitmap formats our renderer can't draw (VobSub, DVB): the server burns them in — an explicit, last-resort choice.
  const burnOnly = info?.burnInSubtitles
    ?? (playedFile(item?.media, info?.mediaId)?.subtitleStreams ?? []).filter((s) => !textSubs.some((t) => t.index === s.index)).map((s) => ({ ...s, url: '' }));
  const selectSubtitle = (idx: number | null, burn = false) => {
    setMenu(null);
    setSubtitleIndex(idx);
    followRef.current = fileTracks(followRef.current, { subtitle: idx === null ? null : numberNow.current(idx) });
    if (burn) toast.show(tr('player.burnIn'));
    const kind = subtitleRestarts(followRef.current, burn, burned, openKind.current, optsRef.current.burn);
    if (kind) void start({ ...optsRef.current, kind, startMs: currentMs(), burn });
    // The answer on its way is for the one before, and only the server knows which one it is in the main file: ask again.
    else if (climbing.current?.gen === genRef.current) restartRef.current(climbing.current.kbps, 'main');
  };
  /** The track our overlay renders (null when off or burned in). */
  const activeSubTrack = !burned && subtitleIndex != null ? textSubs.find((s) => s.index === subtitleIndex) ?? null : null;
  const activeSubRef = useRef(activeSubTrack);
  activeSubRef.current = activeSubTrack;
  const burnRef = useRef<(idx: number) => void>(() => {});
  burnRef.current = (idx) => selectSubtitle(idx, true);
  const subStatusRef = useRef<SubtitleStatus | null>(null);
  const onSubStatus = useCallback((st: SubtitleStatus) => {
    const prev = subStatusRef.current;
    subStatusRef.current = st;
    if (!st.error || st.error === prev?.error) return;
    const track = activeSubRef.current;
    // Last resort for bitmap subtitles we couldn't decode: let the server burn them in.
    if (track?.isImage) burnRef.current(track.index);
    else toast.show(tr('player.subtitleError', { error: st.error }));
  }, [toast]);
  const cycleSubtitles = () => {
    const list = [null, ...textSubs.map((s) => s.index)];
    const i = list.indexOf(subtitleIndex);
    const next = list[(i + 1) % list.length] ?? null;
    selectSubtitle(next);
    flash(next == null ? tr('web.videoPlayer.subtitlesOff') : tr('web.videoPlayer.subtitles', { value: textSubs.find((s) => s.index === next)?.title ?? languageName(textSubs.find((s) => s.index === next)?.language) }));
  };

  const openSubSearch = () => {
    setMenu(null);
    setSubSearch(true);
  };
  /**
   * A subtitle was downloaded or removed for the file `mediaId`: re-request playback at the current spot so the track list
   * updates. Always called through the ref: it can be done long after it was asked for, and only what plays now counts.
   */
  const subtitlesChangedRef = useRef<(updated: SubtitleDownloadAnswer, mediaId?: string) => void>(() => {});
  subtitlesChangedRef.current = (updated, mediaId) => {
    const before = itemRef.current;
    if (updated.id !== itemId || before?.id !== itemId) return; // another title plays by now
    itemRef.current = updated;
    setItem(updated);
    const change = subtitlesChanged(followRef.current, optsRef.current.burn, before.media, updated.media, mediaId, updated.addedSubtitle);
    if (!change) return;
    followRef.current = change.follow;
    // The menu and AutoSync's results go by number. What is on screen stays until the answer, except a deleted one.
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
    if (change.follow.subtitle === null) setSubtitleIndex(null);
    // Between two streams the element is always paused.
    const wasPaused = !!attached.current && !!videoRef.current?.paused;
    void start({ ...optsRef.current, kind: 'carry', startMs: currentMs(), burn: change.burn }).then(() => {
      if (wasPaused) videoRef.current?.pause();
    });
  };

  const selectQuality = (q: number | null | 'auto') => {
    setMenu(null);
    if (q === 'auto') {
      setAutoQuality(true);
      setMaxBitrate(null);
      void start({ ...optsRef.current, kind: 'start', startMs: currentMs(), maxBitrate: null, auto: true });
      return;
    }
    setAutoQuality(false);
    setMaxBitrate(q);
    void start({ ...optsRef.current, kind: 'start', startMs: currentMs(), maxBitrate: q, auto: false });
  };

  /* ---------------- auto-hide controls ---------------- */
  /** Focus is on one of the player's own buttons, sliders or menus (not the video or the page). */
  const focusInControls = (el: EventTarget | null = document.activeElement) =>
    el instanceof HTMLElement && el !== document.body && el.tagName !== 'VIDEO' && !!shellRef.current?.contains(el);
  const blurControls = () => {
    const a = document.activeElement;
    if (focusInControls(a)) (a as HTMLElement).blur();
  };
  /** TV: show the controls with focus on Play/Pause, from where the D-pad reaches every button (tv/spatial.ts). */
  const focusControls = () => {
    shellRef.current?.querySelector<HTMLElement>('.player-controls .pc-left button')?.focus();
  };
  const hideTimer = useRef<number | null>(null);
  const poke = useCallback(() => {
    setControls(true);
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        // TV: a menu stays open while the viewer reads it with the remote (each key press restarts the timer).
        if (isTvMode() && menuRef.current) return;
        setControls(false);
        setMenu(null);
        // TV: focus leaves the hidden controls, so the D-pad seeks again (see the keyboard handler).
        if (isTvMode()) blurControls();
      }
    }, 3200);
  }, []);
  useEffect(() => {
    if (paused) setControls(true);
    else poke();
  }, [paused, poke]);

  /* ---------------- touch: tap = controls, double tap on a side = skip 10s ---------------- */
  const lastTap = useRef<{ t: number; side: 'left' | 'right' | 'center' } | null>(null);
  const tapTimer = useRef<number | null>(null);
  /** Whether the controls were up when the finger came down (the shell's touchstart shows them). */
  const controlsAtTouch = useRef(true);
  const onVideoTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    if (!touch || e.touches.length) return;
    // Handle taps ourselves: no synthesized click (which would toggle play) or dblclick (fullscreen).
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    const x = (touch.clientX - r.left) / r.width;
    const side = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : 'center';
    const now = performance.now();
    const prev = lastTap.current;
    if (prev && now - prev.t < DOUBLE_TAP_MS && prev.side === side && side !== 'center') {
      if (tapTimer.current) window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
      lastTap.current = { t: now, side }; // keep tapping to skip further
      seekTo(currentMs() + (side === 'left' ? -10000 : 10000));
      setTapSkip((cur) => ({ side, n: cur?.side === side ? cur.n + 1 : 1 }));
      window.clearTimeout((setTapSkip as unknown as { t?: number }).t);
      (setTapSkip as unknown as { t?: number }).t = window.setTimeout(() => setTapSkip(null), 700);
      return;
    }
    lastTap.current = { t: now, side };
    if (tapTimer.current) window.clearTimeout(tapTimer.current);
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = null;
      // Single tap: show the controls, or hide them when they're already up.
      if (controlsAtTouch.current && !videoRef.current?.paused) {
        setControls(false);
        setMenu(null);
      } else poke();
    }, DOUBLE_TAP_MS);
  };

  /* ---------------- keyboard ---------------- */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (subSearch || isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const v = videoRef.current;
      if (!v) return;
      if (isTvMode()) {
        // TV remote. Hidden controls (focus on the video): Left/Right seek, Up/Down bring up the controls (the remote
        // has its own volume keys), OK plays/pauses and brings them up. In the controls, the D-pad moves between the
        // buttons and menus (tv/spatial.ts) and OK presses the focused one; Back hides them, a second Back exits.
        // The media keys reach us re-dispatched at the focused element (tv/spatial.ts handleRemote) and keep their
        // meaning there; the Back key arrives the same way, as Escape.
        const back = e.key === 'Escape' || e.key === 'Backspace';
        if (focusInControls(e.target) && (e.isTrusted || back)) {
          poke();
          if (back) {
            e.preventDefault();
            if (menu) {
              // Close the menu and put focus back on the button that opened it.
              const t = e.target as HTMLElement;
              const opener = t.closest('.pc-menu')?.querySelector<HTMLElement>(':scope > button') ?? (avOpen ? shellRef.current?.querySelector<HTMLElement>('.vp-av-btn') : null);
              setMenu(null);
              opener?.focus();
            } else {
              blurControls();
              if (!v.paused) setControls(false);
            }
            return;
          }
          if (e.key.startsWith('Arrow') || e.key === 'Enter' || e.key === ' ') return;
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter') {
          e.preventDefault();
          if (e.key === 'Enter') {
            togglePlay();
            flash(v.paused ? tr('player.pause') : tr('common.play'));
          }
          poke();
          focusControls();
          return;
        }
      }
      let handled = true;
      switch (e.key) {
        case ' ':
        case 'k':
        case 'MediaPlayPause':
          togglePlay();
          flash(v.paused ? tr('player.pause') : tr('common.play'));
          break;
        case 'ArrowLeft':
        case 'j': {
          // Step from the target still being previewed, so holding the D-pad keeps moving.
          const to = (keySeekMs ?? currentMs()) - (e.shiftKey ? 30000 : 10000);
          seekTo(to);
          previewKeySeek(to);
          if (!trickplay) flash('« 10s');
          break;
        }
        case 'ArrowRight':
        case 'l': {
          const to = (keySeekMs ?? currentMs()) + (e.shiftKey ? 30000 : 10000);
          seekTo(to);
          previewKeySeek(to);
          if (!trickplay) flash('10s »');
          break;
        }
        case 'ArrowUp':
          setVolume((x) => Math.min(1, +(x + 0.05).toFixed(2)));
          setMuted(false);
          flash(tr('web.videoPlayer.volume', { value: Math.round(Math.min(1, volume + 0.05) * 100) }));
          break;
        case 'ArrowDown':
          setVolume((x) => Math.max(0, +(x - 0.05).toFixed(2)));
          flash(tr('web.videoPlayer.volume', { value: Math.round(Math.max(0, volume - 0.05) * 100) }));
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'm':
          setMuted((m) => !m);
          flash(muted ? tr('player.unmuted') : tr('player.muted'));
          break;
        case 'c':
          cycleSubtitles();
          break;
        case 'a':
        case 'A': {
          // Next audio track (TV remotes: green key).
          if (audioStreams.length < 2) break;
          const i = audioStreams.findIndex((x) => x.index === currentAudio);
          const nx = audioStreams[(i + 1) % audioStreams.length];
          selectAudio(nx.index);
          flash(tr('web.videoPlayer.audio2', { value: nx.title ?? languageName(nx.language) }));
          break;
        }
        case 'p':
          void togglePip();
          break;
        case 'g':
        case 'G':
          nudgeSubtitles(-SUB_DELAY_STEP);
          break;
        case 'h':
        case 'H':
          nudgeSubtitles(SUB_DELAY_STEP);
          break;
        case 'i':
        case 'I':
          setShowStats((x) => !x);
          break;
        case 'e':
        case 'E':
          if (item?.type === 'episode' && item.parentId) setEpisodesOpen((x) => !x);
          break;
        case 'z':
        case 'Z': {
          const next = PICTURE_MODES[(PICTURE_MODES.indexOf(pictureMode) + 1) % PICTURE_MODES.length];
          setPictureMode(next);
          flash(pictureLabel(next));
          break;
        }
        case 'n':
        case 'MediaTrackNext':
          goNext();
          break;
        case '>':
          if (sync.room) break; // watch together plays at 1× (see below)
          setRate((r) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(r) + 1)] ?? r);
          break;
        case '<':
          if (sync.room) break;
          setRate((r) => SPEEDS[Math.max(0, SPEEDS.indexOf(r) - 1)] ?? r);
          break;
        case 'Escape':
        case 'Backspace':
          if (menu) setMenu(null);
          else if (!document.fullscreenElement) exit();
          break;
        default:
          if (/^[0-9]$/.test(e.key) && durationMs) seekTo((Number(e.key) / 10) * durationMs);
          else handled = false;
      }
      if (handled) {
        e.preventDefault();
        poke();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  /* ---------------- markers, up next ---------------- */
  const activeSkip = markers.find((m) => m.type !== 'credits' && positionMs >= m.startMs && positionMs < m.endMs - 1000);
  const inCredits = markers.find((m) => m.type === 'credits' && positionMs >= m.startMs && positionMs < m.endMs);

  // Auto-skip once the stream can play: before that seekTo does nothing, and the segment would still count as skipped
  // (a title resumed inside its intro played the whole intro).
  const streamReady = !!info && !buffering;
  useEffect(() => {
    if (!activeSkip || !streamReady || !shouldAutoSkip(prefs, activeSkip.type)) return;
    // The viewer asked to watch the recap segment ("Play the recap clip").
    if (activeSkip.type === 'recap' && sp.get('keeprecap')) return;
    const key = `${activeSkip.type}-${activeSkip.startMs}`;
    if (skippedMarkers.current.has(key)) return;
    skippedMarkers.current.add(key);
    seekTo(activeSkip.endMs);
    flash(SKIP_TYPES.has(activeSkip.type) ? tr(`web.videoPlayer.skippedSegment.${activeSkip.type}` as MessageKey) : tr('web.videoPlayer.skipped', { type: activeSkip.type }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSkip?.startMs, streamReady]);

  // End credits skipped by themselves (Settings → Playback → Skip automatically): next episode, or the end.
  useEffect(() => {
    if (!inCredits || !streamReady || !shouldAutoSkip(prefs, 'credits') || marathon.blockAutoplay) return;
    const key = `credits-${inCredits.startMs}`;
    if (skippedMarkers.current.has(key)) return;
    skippedMarkers.current.add(key);
    if (info?.nextItemId && prefs.autoplayNext) goNext();
    else seekTo(inCredits.endMs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inCredits?.startMs, streamReady]);

  const remaining = durationMs ? durationMs - positionMs : Infinity;
  const nearEnd = !!info?.nextItemId && (!!inCredits || remaining < 30000) && positionMs > 0;
  useEffect(() => {
    if (!info?.nextItemId || nextItem?.id === info.nextItemId) return;
    if (remaining < 90000 || inCredits) api.items.get(info.nextItemId).then(setNextItem).catch(() => {});
  }, [info?.nextItemId, remaining < 90000, !!inCredits]); // eslint-disable-line react-hooks/exhaustive-deps

  const showUpNext = (nearEnd || ended) && !!nextItem && !upNextDismissed && !marathon.blockAutoplay;
  // Instant play: warm up the next episode while "Up next" is on screen (re-sent so long credits don't outlast it).
  useEffect(() => {
    if (!showUpNext || !nextItem) return;
    void prepareItem(nextItem, user, 'next');
    const t = window.setInterval(() => void prepareItem(nextItem, user, 'next'), 25000);
    return () => window.clearInterval(t);
  }, [showUpNext, nextItem?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!showUpNext || !prefs.autoplayNext || paused && !ended) {
      setCountdown(null);
      return;
    }
    setCountdown((c) => c ?? 10);
  }, [showUpNext, prefs.autoplayNext, paused, ended]);
  useEffect(() => {
    if (countdown == null) return;
    if (countdown <= 0) {
      goNext();
      return;
    }
    const t = window.setTimeout(() => setCountdown((c) => (c == null ? c : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [countdown, goNext]);

  /* ---------------- render ---------------- */
  const title = info?.title ?? item?.title ?? '';
  const subtitle = info?.subtitle ?? (item?.type === 'episode' ? `${item.grandparentTitle ?? ''} · S${item.parentIndex ?? '?'} E${item.index ?? '?'}` : item?.year ? String(item.year) : '');
  const qualityLabel = autoQuality ? tr('web.videoPlayer.auto', { value: adaptive.state.level ? ` · ${adaptive.state.level}` : '' }) : QUALITY_OPTIONS.find((q) => q.kbps === maxBitrate)?.label ?? tr('web.abr.original');
  const audioStreams = info?.audioStreams ?? playedFile(item?.media, info?.mediaId)?.audioStreams ?? [];
  const currentAudio = audioIndex ?? audioStreams.find((a) => a.default)?.index ?? audioStreams[0]?.index;

  const backdrop = useMemo(() => info?.backdropUrl ?? item?.backdropUrl ?? null, [info?.backdropUrl, item?.backdropUrl]);

  /* Remote control target (your other devices, a paired phone remote / second screen). */
  const remoteSkip = introThen ? { type: 'intro', label: tr('player.skipToMovie') }
    : activeSkip && !shouldAutoSkip(prefs, activeSkip.type) ? { type: activeSkip.type, label: skipLabel(activeSkip.type) }
      : inCredits ? { type: 'credits', label: info?.nextItemId ? tr('player.nextEpisode') : tr('player.skip.credits') } : null;
  useRemoteTarget(item ? {
    itemId: item.id, title, subtitle: subtitle || null, posterUrl: item.posterUrl ?? null, positionMs, durationMs: durationMs || null, paused, volume: muted ? 0 : volume,
    audioTracks: audioStreams.map((a) => ({ index: a.index, label: a.title ?? languageName(a.language) })), audioIndex: currentAudio ?? null,
    subtitleTracks: textSubs.map((t) => ({ index: t.index, label: t.title || languageName(t.language) })), subtitleIndex: subtitleIndex ?? null,
    skip: remoteSkip, nextItemId: info?.nextItemId ?? null, mediaId: info?.mediaId ?? null,
  } : null, {
    togglePlay, seekTo, setVolume: (v) => { setVolume(v); setMuted(false); }, next: goNext, stop: exit,
    setAudio: (i) => selectAudio(i), setSubtitle: (i) => selectSubtitle(i),
    skip: () => (introThen ? skipIntros() : activeSkip ? seekTo(activeSkip.endMs) : inCredits ? (info?.nextItemId ? goNext() : seekTo(inCredits.endMs)) : undefined),
  });

  // The audio & subtitles panel (and its style / sync sub-views); focus moves into it when it opens.
  const avOpen = menu === 'subs' || menu === 'audio' || menu === 'subStyle' || menu === 'sync';
  const avRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!avOpen) return;
    const el = avRef.current;
    // In this order (one selector list would take whichever comes first on the page: the header's close button).
    (el?.querySelector<HTMLElement>('.option.selected') ?? el?.querySelector<HTMLElement>('.chip.active') ?? el?.querySelector<HTMLElement>('.btn-icon') ?? el)?.focus();
  }, [avOpen, menu]);

  return (
    <div
      ref={shellRef}
      className={`player vp ${controls ? 'show-controls' : 'hide-controls'} ${fullscreen ? 'is-fs' : ''} ${paused ? 'is-paused' : ''} ${controlsDim < 1 ? 'hdr-dim' : ''}`}
      style={controlsDim < 1 ? ({ '--vp-hdr-dim': controlsDim } as React.CSSProperties) : undefined}
      onMouseMove={poke}
      onTouchStart={poke}
    >
      {backdrop && buffering && positionMs < 1000 && <div className="player-backdrop"><Img src={backdrop} width={1920} /></div>}
      <div
        ref={hostRef}
        className="player-video-host"
        onClick={() => { togglePlay(); poke(); }}
        onDoubleClick={toggleFullscreen}
        onTouchStart={() => { controlsAtTouch.current = controls; }}
        onTouchEnd={onVideoTouchEnd}
      />
      {!casting && (
        <SubtitleOverlay
          track={activeSubTrack}
          video={activeVideo}
          streamStartMs={info?.streamStartMs ?? 0}
          delayMs={subDelayMs}
          style={subStyle}
          textFilter={prefs.subtitleFilter}
          tv={isTvMode()}
          controlsVisible={controls}
          onStatus={onSubStatus}
          syncMap={activeSubTrack ? syncMaps[activeSubTrack.index] ?? null : null}
          hdrColor={hdrSubColor}
        />
      )}

      {(buffering && !error && !casting) && <div className="player-center"><Spinner size={56} /></div>}
      {!buffering && !error && !ended && !casting && (
        <div className="vp-center" onClick={(e) => e.stopPropagation()}>
          <button className="vp-center-skip" onClick={() => { seekTo(currentMs() - 10000); poke(); }} aria-label={tr('player.back10')} tabIndex={-1}><Icon name="rewind10" size={30} /></button>
          <button className="vp-center-play" onClick={() => { togglePlay(); poke(); }} aria-label={paused ? tr('common.play') : tr('player.pause')} tabIndex={-1}><Icon name={paused ? 'play' : 'pause'} size={40} /></button>
          <button className="vp-center-skip" onClick={() => { seekTo(currentMs() + 10000); poke(); }} aria-label={tr('player.forward10')} tabIndex={-1}><Icon name="forward10" size={30} /></button>
        </div>
      )}
      {casting && (
        <div className="cast-overlay">
          {backdrop && <div className="cast-overlay-bg"><Img src={backdrop} width={1280} /></div>}
          <div className="cast-overlay-body" role="status">
            <Icon name="cast" size={40} />
            <small>{tr('player.castingTo')}</small>
            <strong>{cast.deviceName ?? tr('web.livePlayer.yourCastDevice')}</strong>
            <span className="muted">{remote.playerState === 'BUFFERING' ? tr('web.videoPlayer.buffering') : remote.isPaused ? tr('player.paused') : title}</span>
            <button className="btn btn-glass btn-sm" onClick={cast.disconnect}><Icon name="x" size={14} /> {tr('player.stopCasting')}</button>
          </div>
        </div>
      )}
      {osd && <div className="player-osd">{osd}</div>}
      <PauseOverlay item={item} paused={paused && !buffering && !ended} controlsVisible={controls || !!menu} />
      {episodesOpen && item?.type === 'episode' && <EpisodesDrawer item={item} onClose={() => setEpisodesOpen(false)} onPlay={playOther} />}
      {item?.type === 'movie' && !info?.nextItemId && !postPlayDismissed && !introThen && durationMs > 0
        && (prefs.postPlayThreshold ?? 96) < 100 && positionMs / durationMs * 100 >= (prefs.postPlayThreshold ?? 96) && <PostPlayRecs item={item} onDismiss={() => setPostPlayDismissed(true)} onPlay={playOther} />}
      {prefs.parentalGuideOverlay && item && (item.type === 'movie' || item.type === 'episode') && !introThen && <ParentalGuideCard itemId={item.id} positionMs={positionMs} />}
      {syncToast && <div className="player-sync-toast" role="status">{syncToast}</div>}
      {tapSkip && (
        <div className={`tap-skip tap-skip-${tapSkip.side}`} aria-hidden="true">
          <Icon name={tapSkip.side === 'left' ? 'rewind10' : 'forward10'} size={34} />
          <span>{tr('web.videoPlayer.seconds', { count: tapSkip.n * 10 })}</span>
        </div>
      )}
      {showStats && stats && (
        <div className="player-stats" role="dialog" aria-label={tr('player.statsLabel')}>
          <div className="player-stats-head">
            <strong>{tr('player.stats')}</strong>
            <button className="btn-icon" onClick={() => setShowStats(false)} aria-label={tr('player.closeStats')}><Icon name="x" size={14} /></button>
          </div>
          <dl>
            <dt>{tr('player.stat.playback')}</dt><dd>{stats.method} · {stats.engine}</dd>
            <dt>{tr('player.stat.resolution')}</dt><dd>{stats.resolution}</dd>
            <dt>{tr('player.stat.videoCodec')}</dt><dd>{stats.videoCodec}</dd>
            {stats.range && <><dt>{tr('player.stat.range')}</dt><dd>{info?.videoRange && <RangeBadge format={info.videoRange.source} label={info.videoRange.label} />} {stats.range}</dd></>}
            {stats.why && (
              <><dt>{tr('player.stat.why')}</dt><dd className="stats-why">{stats.why.map((r, i) => (
                <span key={i}>{i > 0 && '; '}<a href={helpPath(helpForReason(r))} target="_blank" rel="noopener" title={tr('player.whatMeans')}>{reasonLabel(r)}</a></span>
              ))}</dd></>
            )}
            <dt>{tr('item.audio')}</dt><dd>{(() => { const a = info?.audioStreams.find((x) => x.index === currentAudio); return a ? <AudioBadges stream={a} channels={false} /> : null; })()} {stats.audioCodec}</dd>
            {stats.audioFx && <><dt>{tr('player.stat.audioFx')}</dt><dd>{stats.audioFx}</dd></>}
            <dt>{tr('item.bitrate')}</dt><dd>{stats.bitrate}</dd>
            <dt>{tr('player.stat.network')}</dt><dd>{stats.bandwidth}</dd>
            {stats.abr && <><dt>{tr('player.quality')}</dt><dd>{stats.abr}</dd></>}
            {stats.subs && <><dt>{tr('settings.subtitles')}</dt><dd>{stats.subs}</dd></>}
            <dt>{tr('player.stat.buffer')}</dt><dd>{stats.buffer}</dd>
            <dt>{tr('player.stat.dropped')}</dt><dd>{stats.dropped}</dd>
            <dt>{tr('player.stat.speedSync')}</dt><dd>{stats.extra}</dd>
          </dl>
          <button className="btn btn-glass btn-sm player-stats-pair" onClick={() => { setShowStats(false); openPairDialog(); }}><Icon name="device" size={14} /> {tr('player.phoneRemote')}</button>
        </div>
      )}

      {error && (
        <div className="player-error">
          <Icon name="alert" size={40} />
          <h2>{tr('player.error')}</h2>
          <p>{error}</p>
          <div className="row-gap">
            <button className="btn btn-primary" onClick={() => start({ ...optsRef.current, kind: 'carry', startMs: currentMs() || optsRef.current.startMs })}>
              <Icon name="refresh" size={16} /> {tr('settings.retry')}
            </button>
            <button className="btn" onClick={() => start({ ...optsRef.current, kind: 'carry', startMs: currentMs() || optsRef.current.startMs, maxBitrate: 8000, auto: false })}>{tr('player.tryLower')}</button>
            <button className="btn btn-ghost" onClick={exit}>{tr('player.exit')}</button>
          </div>
        </div>
      )}

      {/* Top bar */}
      <div className="player-top">
        <button className="btn-icon btn-icon-lg" onClick={exit} aria-label={tr('player.back')}><Icon name="arrowLeft" size={26} /></button>
        <div className="player-titles">
          <div className="player-title">{title}</div>
          {subtitle && <div className="player-subtitle">{subtitle}</div>}
        </div>
        {info && <span className={`badge player-method method-${info.method}`} title={tr('player.method')}>{tr(`player.method.${info.method === 'direct' || info.method === 'remux' || info.method === 'transcode' ? info.method : 'live'}` as MessageKey)}</span>}
        {sync.room && <span className="badge badge-accent"><Icon name="together" size={12} /> {tr('web.videoPlayer.lengthWatching', { length: sync.room.members.length })}</span>}
        {sync.waiting && <span className="badge" role="status">{tr('web.pair.waitingFor')} {sync.room?.members.filter((m) => m.buffering).map((m) => m.displayName).join(', ') || 'someone'}…</span>}
        {marathonId && <span className="badge badge-accent"><Icon name="shuffle" size={12} /> {tr('roulette.marathon')}</span>}
        {marathon.sleepButton}
        <PlayerClock positionMs={positionMs} durationMs={durationMs} rate={rate} />
        {item?.type === 'episode' && item.parentId && (
          <button className={`btn-icon ${episodesOpen ? 'active' : ''}`} onClick={() => setEpisodesOpen((o) => !o)} aria-label={tr('item.episodes')} aria-pressed={episodesOpen} title={`${tr('item.episodes')} (E)`}><Icon name="list" size={22} /></button>
        )}
        <button className={`btn-icon vp-info-btn ${showStats ? 'active' : ''}`} onClick={() => setShowStats((x) => !x)} aria-label={tr('player.info')} aria-pressed={showStats} title={`${tr('player.info')} (I)`}><Icon name="info" size={22} /></button>
      </div>
      {marathon.overlay}

      {introThen && (
        <button className="skip-btn" onClick={skipIntros}>
          {item?.extraType === 'trailer' ? `${tr('web.videoPlayer.trailer', { value: item.parentTitle ?? '' })} ` : ''}{tr('player.skipToMovie')} <Icon name="skipFwd" size={16} />
        </button>
      )}

      {/* Skip intro / credits */}
      {item?.type === 'episode' && showRecap && !sp.get('keeprecap') && positionMs < 120000 && (
        <div className="player-recap">
          <RecapCard itemId={item.id} variant="player" onClose={() => setShowRecap(false)} onPlayClip={(c) => {
            skippedMarkers.current.add(`recap-${c.startMs}`);
            setShowRecap(false);
            seekTo(c.startMs);
          }} />
        </div>
      )}
      {activeSkip && !shouldAutoSkip(prefs, activeSkip.type) && (
        <button className="skip-btn" onClick={() => seekTo(activeSkip.endMs)}>
          {skipLabel(activeSkip.type)} <Icon name="skipFwd" size={16} />
        </button>
      )}
      {inCredits && !showUpNext && (
        <button className="skip-btn" onClick={() => (info?.nextItemId ? goNext() : seekTo(inCredits.endMs))}>
          {info?.nextItemId ? tr('player.nextEpisode') : tr('player.skip.credits')} <Icon name="skipFwd" size={16} />
        </button>
      )}

      {/* Up next */}
      {showUpNext && nextItem && (
        <div className="upnext">
          <div className="upnext-art">
            <Img src={nextItem.thumbUrl ?? nextItem.backdropUrl ?? nextItem.posterUrl} width={400} />
            {countdown != null && (
              <svg className="upnext-ring" viewBox="0 0 40 40">
                <circle cx="20" cy="20" r="17" />
                <circle cx="20" cy="20" r="17" className="ring-fill" style={{ strokeDashoffset: `${(countdown / 10) * 107}` }} />
              </svg>
            )}
          </div>
          <div className="upnext-body">
            <small>{countdown != null ? tr('player.upNextIn', { s: countdown }) : tr('item.upNext')}</small>
            <strong>{nextItem.title}</strong>
            {nextItem.type === 'episode' && <span className="muted">S{nextItem.parentIndex} · E{nextItem.index}</span>}
            <div className="row-gap">
              <button className="btn btn-primary btn-sm" onClick={goNext}><Icon name="play" size={14} /> {tr('player.playNow')}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => { setUpNextDismissed(true); setCountdown(null); }}>{tr('player.cancel')}</button>
            </div>
          </div>
        </div>
      )}

      {ended && !showUpNext && (!marathonId || marathon.cancelled) && (
        <div className="player-center ended">
          <button className="btn btn-primary btn-lg" autoFocus onClick={() => { seekTo(0); togglePlay(); }}><Icon name="refresh" size={18} /> {tr('player.watchAgain')}</button>
          <button className="btn btn-glass btn-lg" onClick={exit}>{tr('player.back')}</button>
        </div>
      )}

      {/* Bottom controls */}
      <div className="player-bottom" onClick={(e) => e.stopPropagation()}>
        <div className="player-seek-row">
          <span className="player-time">{formatClock(positionMs)}</span>
          <SeekBar positionMs={positionMs} durationMs={durationMs} bufferedMs={bufferedMs} onSeek={(ms) => seekTo(ms)} markers={markers} trickplay={trickplay} previewMs={keySeekMs} chapters={item?.chapters} />
          <span className="player-time">-{formatClock(Math.max(0, durationMs - positionMs))}</span>
        </div>
        <div className="player-controls">
          <div className="pc-left">
            <button className="btn-icon btn-icon-lg" onClick={togglePlay} aria-label={paused ? tr('common.play') : tr('player.pause')}><Icon name={paused ? 'play' : 'pause'} size={30} /></button>
            <button className="btn-icon" onClick={() => seekTo(currentMs() - 10000)} aria-label={tr('player.back10')}><Icon name="rewind10" size={26} /></button>
            <button className="btn-icon" onClick={() => seekTo(currentMs() + 10000)} aria-label={tr('player.forward10')}><Icon name="forward10" size={26} /></button>
            {info?.nextItemId && <button className="btn-icon" onClick={goNext} aria-label={tr('player.next')}><Icon name="next" size={24} /></button>}
            <VolumeControl volume={volume} muted={muted} onVolume={setVolume} onMute={setMuted} />
          </div>
          <div className="pc-right">
            <button className={`btn-icon vp-av-btn ${subtitleIndex != null ? 'active' : ''}`} onClick={() => setMenu(avOpen ? null : 'subs')} aria-label={tr('player.audioSubs')} aria-expanded={avOpen} aria-haspopup="dialog" title={`${tr('player.audioSubs')} (C / A)`}><Icon name="subtitles" size={24} /></button>
            {(item?.chapters?.length ?? 0) > 0 && (
              <div className="pc-menu">
                <button className={`btn-icon ${menu === 'chapters' ? 'active' : ''}`} onClick={() => setMenu(menu === 'chapters' ? null : 'chapters')} aria-label={tr('item.chapters')}><Icon name="chapters" size={22} /></button>
                <Popover open={menu === 'chapters'} onClose={() => setMenu(null)} className="chapters-popover">
                  <div className="option-title">{tr('item.chapters')}</div>
                  <ChapterList chapters={item!.chapters!} positionMs={positionMs} onSeek={(ms) => { setMenu(null); seekTo(ms); }} />
                </Popover>
              </div>
            )}
            <div className="pc-menu">
              <button className="btn-icon" onClick={() => setMenu(menu === 'quality' ? null : 'quality')} aria-label={tr('player.quality')}><Icon name="gauge" size={22} /></button>
              <Popover open={menu === 'quality'} onClose={() => setMenu(null)}>
                <OptionList<number | null | 'auto'>
                  title={tr('web.videoPlayer.qualityQualitylabel', { qualityLabel })}
                  value={autoQuality ? 'auto' : maxBitrate}
                  onSelect={selectQuality}
                  options={[
                    { label: tr('player.auto'), value: 'auto' as const, sub: adaptive.state.estimate ? `${tr('player.adapts')} · ${formatBps(adaptive.state.estimate)}` : tr('player.adapts') },
                    ...QUALITY_OPTIONS.map((q) => ({ label: q.label, value: q.kbps })),
                  ]}
                />
              </Popover>
            </div>
            <div className="pc-menu">
              <button className={`btn-icon ${pictureMode !== 'fit' ? 'active' : ''}`} onClick={() => setMenu(menu === 'picture' ? null : 'picture')} aria-label={tr('player.pictureSize')}><Icon name="fullscreen" size={22} /></button>
              <Popover open={menu === 'picture'} onClose={() => setMenu(null)}>
                <OptionList<PictureMode> title={tr('player.picture')} value={pictureMode} onSelect={(m) => { setPictureMode(m); setMenu(null); flash(pictureLabel(m)); }}
                  options={PICTURE_MODES.map((m) => ({ label: pictureLabel(m), value: m, sub: m === 'auto' && pictureMode === 'auto' && autoZoom > 1 ? tr('player.zoomed', { pct: Math.round((autoZoom - 1) * 100) }) : undefined }))} />
              </Popover>
            </div>
            <div className="pc-menu">
              <button className="btn-icon pc-speed" onClick={() => setMenu(menu === 'speed' ? null : 'speed')} aria-label={tr('player.speedLabel')} disabled={!!sync.room} title={sync.room ? tr('player.togetherSpeed') : undefined}>{rate === 1 ? <Icon name="speed" size={22} /> : <span>{rate}×</span>}</button>
              <Popover open={menu === 'speed'} onClose={() => setMenu(null)}>
                <OptionList<number> title={tr('player.speed')} value={rate} onSelect={(r) => { setRate(r); setMenu(null); }} options={SPEEDS.map((s) => ({ label: s === 1 ? tr('player.normal') : `${s.toLocaleString(formatLocale())}×`, value: s }))} />
              </Popover>
            </div>
            <div className="pc-menu">
              <button className={`btn-icon ${sync.room ? 'active' : ''}`} onClick={() => setMenu(menu === 'together' ? null : 'together')} aria-label={tr('player.together')}><Icon name="together" size={22} /></button>
              <Popover open={menu === 'together'} onClose={() => setMenu(null)} className="together-panel">
                <div className="option-title">{tr('player.together')}</div>
                {sync.room ? (
                  <div className="together-room">
                    <p className="muted">{tr('player.shareCode')}</p>
                    <div className="room-code">
                      {sync.room.code}
                      <button className="btn-icon" onClick={() => { void navigator.clipboard?.writeText(sync.room!.code); toast.success(tr('player.codeCopied')); }} aria-label={tr('player.copyCode')}><Icon name="copy" size={16} /></button>
                    </div>
                    <ul className="room-members">
                      {sync.room.members.map((m) => (
                        <li key={m.userId}><Icon name="user" size={14} /> {m.displayName} {m.userId === sync.room!.ownerId && <span className="badge badge-muted">{tr('player.host')}</span>}</li>
                      ))}
                    </ul>
                    <button className="btn btn-ghost btn-sm" onClick={sync.leave}>{tr('player.leaveRoom')}</button>
                  </div>
                ) : (
                  <div className="together-start">
                    <p className="muted">{tr('player.togetherHint')}</p>
                    <button className="btn btn-primary btn-block" onClick={sync.create} disabled={!!sync.pending}>
                      {sync.pending === 'create' ? <Spinner size={16} /> : <Icon name="plus" size={16} />} {tr('player.startRoom')}
                    </button>
                    <form className="inline-form" onSubmit={(e) => { e.preventDefault(); if (joinCode.trim()) sync.join(joinCode); }}>
                      <input className="input" value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase())} placeholder={tr('player.roomCode')} aria-label={tr('player.roomCode')} />
                      <button className="btn" disabled={!joinCode.trim() || !!sync.pending}>{sync.pending === 'join' ? <Spinner size={16} /> : tr('player.join')}</button>
                    </form>
                    {sync.error && <p className="form-error">{sync.error}</p>}
                  </div>
                )}
              </Popover>
            </div>
            <CastMenu cast={cast} airplay={airplay} media="video" onPlayTo={playToRenderer} />
            {!casting && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled && (
              <button className="btn-icon" onClick={togglePip} aria-label={tr('player.pip')}><Icon name="pip" size={22} /></button>
            )}
            <button className="btn-icon" onClick={toggleFullscreen} aria-label={tr('player.fullscreen')}><Icon name={fullscreen ? 'fullscreenExit' : 'fullscreen'} size={22} /></button>
          </div>
        </div>
      </div>
      {/* Audio & subtitles: one panel on the right, with a live preview of the caption style. */}
      <Popover open={avOpen} onClose={() => setMenu(null)} className="vp-panel">
        <div ref={avRef} className="vp-panel-inner" role="dialog" aria-label={menu === 'subStyle' ? tr('player.subStyle') : menu === 'sync' ? tr('player.syncDelay') : tr('player.audioSubs')} onKeyDown={(e) => {
          e.stopPropagation();
          // TV: every press keeps the controls up (the player's own key handler doesn't see these).
          if (isTvMode()) poke();
          if (e.key === 'Escape') {
            setMenu(null);
            // TV: back on the button that opened the panel, so the D-pad carries on from there.
            if (isTvMode()) shellRef.current?.querySelector<HTMLElement>('.vp-av-btn')?.focus();
          }
        }}>
          <div className="vp-panel-head">
            {menu === 'subStyle' || menu === 'sync' ? (
              <button className="btn-icon" onClick={() => setMenu('subs')} aria-label={tr('player.backToAudioSubs')}><Icon name="chevronLeft" size={18} /></button>
            ) : null}
            <strong>{menu === 'subStyle' ? tr('player.subStyle') : menu === 'sync' ? tr('player.syncDelay') : tr('player.audioSubs')}</strong>
            <button className="btn-icon vp-panel-close" onClick={() => setMenu(null)} aria-label={tr('player.close')}><Icon name="x" size={18} /></button>
          </div>
          <div className={`vp-caption-preview ${subStyle.position === 'raised' ? 'raised' : ''}`} aria-hidden="true">
            <span className="vp-caption-label">{subtitleIndex == null && menu !== 'subStyle' ? tr('player.subsOffPreview') : tr('player.preview')}</span>
            <span className="vp-caption-text" style={subtitlePreviewStyle(subStyle, 18)}>{tr('web.videoPlayer.whereDoYouThink')}</span>
          </div>
          {menu === 'subStyle' ? (
            <div className="vp-panel-body substyle-body">
                {(Object.keys(SUBTITLE_OPTIONS) as SubtitlePresetField[]).map((field) => (
                  <div className="substyle-row" key={field} role="radiogroup" aria-label={SUBTITLE_FIELD_LABELS[field]}>
                    <span className="substyle-label">{SUBTITLE_FIELD_LABELS[field]}</span>
                    <div className="substyle-chips">
                      {SUBTITLE_OPTIONS[field].map((o) => (
                        <button
                          key={o.value}
                          role="radio"
                          aria-checked={subStyle[field] === o.value}
                          className={`chip ${subStyle[field] === o.value ? 'active' : ''}`}
                          onClick={() => void saveSubStyle({ [field]: o.value } as Partial<SubtitleStyle>)}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          ) : menu === 'sync' ? (
            <div className="vp-panel-body sync-body">
                <div className="sync-row">
                  <span className="sync-label">{tr('settings.subtitles')}<small>G / H</small></span>
                  <button className="btn-icon" onClick={() => nudgeSubtitles(-SUB_DELAY_STEP)} aria-label={tr('player.subsEarlier')}><Icon name="minus" size={16} /></button>
                  <output className="sync-value" aria-live="polite">{formatDelay(subDelayMs)}</output>
                  <button className="btn-icon" onClick={() => nudgeSubtitles(SUB_DELAY_STEP)} aria-label={tr('player.subsLater')}><Icon name="plus" size={16} /></button>
                  <button className="btn btn-ghost btn-sm" onClick={() => nudgeSubtitles(null)} disabled={!subDelayMs}>{tr('common.reset')}</button>
                </div>
                <input
                  className="sync-slider"
                  type="range"
                  min={-SUB_DELAY_MAX}
                  max={SUB_DELAY_MAX}
                  step={SUB_DELAY_STEP}
                  value={subDelayMs}
                  onChange={(e) => nudgeSubtitles(Number(e.target.value) - subDelayMs)}
                  aria-label={tr('player.subDelay')}
                />
                {!casting && (
                  <>
                    <div className="sync-row">
                      <span className="sync-label">{tr('item.audio')}<small>{tr('player.delayOnly')}</small></span>
                      <button className="btn-icon" onClick={() => nudgeAudio(-AUDIO_DELAY_STEP)} aria-label={tr('player.audioEarlier')} disabled={!audioDelayMs}><Icon name="minus" size={16} /></button>
                      <output className="sync-value" aria-live="polite">{formatDelay(audioDelayMs)}</output>
                      <button className="btn-icon" onClick={() => nudgeAudio(AUDIO_DELAY_STEP)} aria-label={tr('player.audioLater')}><Icon name="plus" size={16} /></button>
                      <button className="btn btn-ghost btn-sm" onClick={() => nudgeAudio(null)} disabled={!audioDelayMs}>{tr('common.reset')}</button>
                    </div>
                    <p className="sync-hint">{tr('player.syncHint')}</p>
                  </>
                )}
                {activeSubTrack && item && info?.mediaId && (() => {
                  const refs = textSubs.filter((s) => s.index !== activeSubTrack.index && !s.external && !s.isImage);
                  if (!refs.length || activeSubTrack.isImage) return null;
                  const ref = refs.some((r) => r.index === autoRef) ? autoRef! : refs[0].index;
                  return (
                    <div className="sync-row sync-auto">
                      <span className="sync-label">AutoSync<small>{syncMaps[activeSubTrack.index] ? tr('player.autoSyncApplied') : tr('player.autoSyncMatch')}</small></span>
                      <select className="select select-sm" value={ref} onChange={(e) => setAutoRef(Number(e.target.value))} aria-label={tr('player.referenceTrack')}>
                        {refs.map((r) => <option key={r.index} value={r.index}>{r.title || languageName(r.language)}</option>)}
                      </select>
                      <button className="btn btn-glass btn-sm" disabled={autoBusy} onClick={() => void runAutoSync(ref)}>{autoBusy ? tr('player.syncing') : tr('player.sync')}</button>
                      {syncMaps[activeSubTrack.index] && <button className="btn btn-ghost btn-sm" onClick={() => setSyncMaps((m) => ({ ...m, [activeSubTrack.index]: null }))}>{tr('player.undo')}</button>}
                    </div>
                  );
                })()}
                {user?.isAdmin && item && (item.type === 'episode' || item.type === 'movie') && (
                  <SegmentSubmit itemId={item.id} positionMs={positionMs} onSaved={(saved) => setMarkersOverride([...saved, ...markers.filter((m) => m.source && m.source !== 'user' && !saved.some((s) => s.type === m.type))])} />
                )}
            </div>
          ) : (
            <div className={`vp-panel-body vp-panel-cols ${audioStreams.length > 0 ? 'two' : ''}`}>
              {audioStreams.length > 0 && (
                <div className="vp-col">
                  <OptionList<number | undefined>
                    title={tr('item.audio')}
                    value={currentAudio}
                    onSelect={(v) => v !== undefined && v !== currentAudio && selectAudio(v)}
                    options={audioStreams.map((a) => ({
                      label: a.title || languageName(a.language),
                      value: a.index,
                      sub: <span className="audio-track-sub">{audioSummary(a)} <AudioBadges stream={a} channels={false} /></span>,
                    }))}
                  />
                  {info?.audio && info.audio.delivery !== 'direct' && <p className="audio-delivery">{audioDecisionText(info.audio)}</p>}
                  {!casting && (
                    <div className="audio-panel" role="group" aria-label={tr('player.listening')}>
                      {([
                        ['nightMode', tr('player.nightMode'), tr('player.nightModeHint')],
                        ['dialogueBoost', tr('player.dialogueBoost'), tr('player.dialogueBoostHint')],
                        ['normalize', tr('player.normalize'), tr('player.normalizeHint')],
                      ] as const).map(([key, label, hint]) => (
                        <button key={key} type="button" role="switch" aria-checked={!!comforts[key]} className="audio-toggle" onClick={() => void setComfort(key, !comforts[key])}>
                          <span>{label}<small>{hint}</small></span>
                          <i className="audio-switch" aria-hidden="true" />
                        </button>
                      ))}
                      {!webFx && <p className="audio-note">{tr('player.serverFxNote')}</p>}
                      {(comforts.delayMs ?? 0) !== 0 && <p className="audio-note">{tr('web.videoPlayer.lipSyncForThisDevice', { delay: formatDelay(comforts.delayMs ?? 0) })}</p>}
                    </div>
                  )}
                </div>
              )}
              <div className="vp-col">
                <OptionList<string>
                  title={tr('settings.subtitles')}
                  value={subtitleIndex == null ? 'off' : `${burned ? 'b' : 't'}${subtitleIndex}`}
                  onSelect={(v) => (v === 'off' ? selectSubtitle(null) : selectSubtitle(Number(v.slice(1)), v[0] === 'b'))}
                  options={[
                    { label: tr('player.off'), value: 'off' },
                    ...visibleSubtitles(textSubs, prefs).concat(activeSubTrack && !visibleSubtitles(textSubs, prefs).includes(activeSubTrack) ? [activeSubTrack] : []).map((s) => ({ label: s.title || languageName(s.language), value: `t${s.index}`, sub: [s.forced && tr('item.forced'), s.default && tr('item.default'), s.format && s.format !== 'srt' && s.format !== 'vtt' && s.format.toUpperCase()].filter(Boolean).join(' · ') || undefined })),
                    ...burnOnly.map((s) => ({ label: s.title || languageName(s.language), value: `b${s.index}`, sub: tr('web.videoPlayer.burnInTranscodes', { value: (s.codec ?? 'bitmap').toUpperCase() }) })),
                  ]}
                />
                <button className="option option-action" onClick={() => setMenu('subStyle')}>
                  <span className="option-check"><Icon name="type" size={16} /></span>
                  <span className="option-label">{tr('player.subStyleMenu')}</span>
                </button>
                <button className="option option-action option-action-plain" onClick={() => setMenu('sync')}>
                  <span className="option-check"><Icon name="clock" size={16} /></span>
                  <span className="option-label">
                    {tr('web.videoPlayer.syncDelay')}
                    {(subDelayMs !== 0 || audioDelayMs !== 0) && <small>{tr('web.videoPlayer.subtitleAudioDelays', { subs: formatDelay(subDelayMs), audio: formatDelay(audioDelayMs) })}</small>}
                  </span>
                </button>
                {canSearchSubtitles(item) && (
                  <button className="option option-action option-action-plain" onClick={openSubSearch}>
                    <span className="option-check"><Icon name="search" size={16} /></span>
                    <span className="option-label">{tr('player.searchOnline')}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </Popover>
      {canSearchSubtitles(item) && (
        <SubtitleSearchModal open={subSearch} onClose={() => setSubSearch(false)} item={item} mediaId={info?.mediaId} onUpdated={(it, file) => subtitlesChangedRef.current(it, file)} container={shellRef.current} />
      )}
    </div>
  );
}
