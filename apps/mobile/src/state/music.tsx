/**
 * Audio queue + background audio via expo-audio, with lock-screen / control
 * centre metadata and server progress reporting. Plays music tracks plus
 * spoken-word audio (audiobook parts, podcast episodes), which additionally
 * resume where you left off, offer playback speed and expose chapters.
 *
 * While a Chromecast session is connected the queue plays on the receiver
 * instead: the local player is paused, transport controls are mirrored to the
 * cast session and progress is reported from the receiver's media status.
 *
 * Spoken audio also gets a sleep timer (minutes / end of chapter, with a short
 * fade-out) and remembers its playback speed per book or show (AsyncStorage).
 *
 * Fades and gapless joins (src/player/crossfade.ts): music plays on two
 * expo-audio players. The "live" one is the current track (status, lock screen,
 * progress reports); the "standby" one loads the next song about 15 s before
 * the current one ends (or before the fade's mix-out), whatever the fade
 * setting (`musicCrossfadeSec`, 0 = Off; the server's 0 plays 5 s until a
 * value is picked in this phone's Crossfade sheet, effectiveFadeSec). A fade
 * starts the standby player at the mix-out point and both volumes follow an
 * equal-power curve; when it ends the players swap roles and the lock
 * screen moves to the new live player. A gapless album join, or a join with the
 * fade Off, swaps to the standby when the current song ends. A pause, seek or
 * track change during a fade cuts it (the current track stays at full level);
 * skipping completes it. The fade is stepped by a 50 ms timer and by every
 * player status update, because Android pauses JS timers while the app is in
 * the background (native status events still arrive, as they do for the normal
 * end-of-track advance). Casting plays without fades or a standby. A Radio is
 * topped up by POST /dj/mix (`mode: 'radio'`). Only the Vibe server is contacted.
 */
import { reportProblem } from '@/utils/problemReports';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus, type AudioPlayer } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { audioDeviceProfile, castDeviceProfile } from '@/api/profiles';
import { getJSON, removeJSON, setJSON } from '@/api/storage';
import { lockScreenOptions, transportMode, type LockScreenOptions } from '@/car/policy';
import { syncCarRemoteCommands } from '@/car/remote';
import { castMediaInfo, isOurMedia, useCast } from '@/cast';
import type { MediaMaxClient } from '@/api/client';
import type { Chapter, DjMixRequest, DjTransition, Item, PlaybackInfo, TrackAnalysis, UserPreferences } from '@/api/types';
import { useOnline } from '@/utils/connectivity';
import {
  effectiveFadeSec, fadeApplies, FadeRunner, handoverAction, joinPlan, nextQueueIndex, pausedFromOutside, prepareFade, previousAction, seekExact, standbyExpired, trackEndLoadsNext,
  type FadeDeck, type Join,
} from '@/player/crossfade';
import { isAudioItem, isSpokenAudio } from '@/utils/library';
import { radioFailure } from '@/player/radioFailure';
import { lowOnQueue, topUpDue, topUpFailedAt } from '@/player/topUp';
import { radioStartRequest, radioTopUpRequest } from '@/player/radioOptions';
import { isEarlySkip } from '@/player/skipFeedback';
import { addToQueueAt, upNextAt } from '@/player/songActions';
import { useDownloads } from './downloads';
import { localLoadState, LOCAL_LOAD_TIMEOUT_MS } from './localAudio';
import { useCapabilities, useSession } from './session';
import { useKeepReadySetting, useSongCache } from './songCache';
import { useFadeChosen } from '@/state/fadeChoice';
import { flushFilePlays, sendFilePlay } from './filePlayReports';
import { t as tx } from '@/i18n';
import { explicitTitle } from '@/utils/explicit';
import { isStation, setStationPlayer, stationChannelId, stationItem } from '@/player/station';
import { openNowPlaying } from '@/utils/nav';
import { isPluginItem, startPluginItem } from '@/player/pluginItem';
import { fromSaved, resumeKey, resumeStartMs, toSaved } from '@/player/musicResume';
import { newForQueue, shuffledQueue, startCounter } from '@/player/radioQueue';
import { radioToSave, restoredRadio, type RandomPages } from '@/player/radioResume';

/** A library stream, or a radio station's live stream (Live TV, audio-only HLS). */
function startStream(api: MediaMaxClient, item: Item, body: Parameters<MediaMaxClient['playback']>[1]): Promise<PlaybackInfo> {
  if (isStation(item)) return api.playChannel(stationChannelId(item), { forceHls: true });
  // A plugin's song: the same PlaybackInfo through POST /sources/start, played from the server's proxy.
  if (isPluginItem(item)) return startPluginItem(api, item, body?.startMs);
  return api.playback(item.id, body);
}

export type RepeatMode = 'off' | 'all' | 'one';
export const SPEEDS = [0.8, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** Sleep timer: pause after some minutes, at the end of the current chapter, or at the end of the current part/track. */
export type SleepTimer =
  | { mode: 'time'; minutes: number; endsAt: number }
  | { mode: 'chapter'; itemId: string; endMs: number }
  | { mode: 'part'; itemId: string };
/** `'chapter'` falls back to the end of the current part when the item has no (further) chapters. */
export type SleepOption = { minutes: number } | 'chapter';
/** How long the volume fades out before the sleep timer pauses (local playback only). */
const SLEEP_FADE_MS = 10000;
/** Playback speed is remembered per book (parent of a part) or per podcast show. */
const speedKey = (item: Item) => `mediamax.speed.${item.parentId ?? item.id}`;
/** Handover scheduler / fade step (foreground; player status updates drive it in the background). */
const HANDOVER_TICK_MS = 50;
/** Radio: fetch more when fewer than this many tracks are left after the current one. */
const RADIO_LOW_WATER = 5;

interface MusicValue {
  queue: Item[];
  index: number;
  current: Item | null;
  playing: boolean;
  buffering: boolean;
  positionMs: number;
  durationMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  error: string | null;
  /** Current item is an audiobook part / podcast episode. */
  spoken: boolean;
  /**
   * Current item is a music track longer than LONG_TRACK_MS (src/car/policy.ts): DJ mix, live set,
   * concert… It gets ±15/30 s skips in addition to next/previous.
   */
  longTrack: boolean;
  /** Spoken-word playback speed (music always plays at 1x). */
  rate: number;
  setRate: (rate: number) => void;
  /** Chapters of the current item (from GET /items/:id), if any. */
  chapters: Chapter[];
  /** Relative seek, e.g. -15 s / +30 s for spoken audio. */
  skip: (deltaMs: number) => void;
  /** `startMs` overrides the resume position of the first item. */
  /** `open: false` keeps the screen where it is (car, remote control); otherwise starting music opens Now Playing. */
  playQueue: (items: Item[], startIndex?: number, opts?: { shuffle?: boolean; startMs?: number; open?: boolean }) => void;
  enqueue: (items: Item[]) => void;
  playNextInQueue: (item: Item) => void;
  toggle: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seek: (ms: number) => void;
  /** `startMs` starts that queue entry at a position (e.g. a bookmark) instead of its resume point. */
  jumpTo: (index: number, startMs?: number) => void;
  stop: () => void;
  setShuffle: (v: boolean) => void;
  cycleRepeat: () => void;
  /** Name of the Chromecast the queue is playing on, or null when playing locally. */
  castingTo: string | null;
  /** 0–1 (local player, or the receiver's stream volume while casting). */
  volume: number;
  setVolume: (v: number) => void;
  sleep: SleepTimer | null;
  /** Wall-clock time left on the sleep timer (null when off or unknown). */
  sleepRemainingMs: number | null;
  setSleep: (opt: SleepOption | null) => void;
  /** Karaoke: server path the current track plays from instead of its own stream (the stems mix), or null. */
  altSource: string | null;
  /** Switch the current track to / from an alternative source at the same position. */
  setAltSource: (path: string | null) => void;
  /**
   * Radio from the library (POST /dj/mix, like the web player): from a song, album or artist (`seedItemId`), or from
   * genres, a mood (energy band), a beat (BPM) or a decade. Plain Radio (never a Mix), topped up as it plays.
   * False when nothing matched or the request failed: a failure goes to `onError` when given (the caller shows it),
   * else to the player's `error`. Nothing matched is not a failure: the caller shows its own, translated, message.
   * Null when something else was started before the answer came: that plays on, and there is nothing to say or open.
   */
  startRadio: (req: DjMixRequest, label: string, opts?: { onError?: (message: string) => void }) => Promise<boolean | null>;
  /** Random play: random library tracks (optionally of one library / genre), fading like any other queue. As startRadio. */
  playRandom: (opts?: { libraryId?: string; genre?: string; label?: string; onError?: (message: string) => void }) => Promise<boolean | null>;
  /** The radio or random play the queue is, if any (its label, and whether it is random play). */
  radio: { label: string; random: boolean } | null;
  /** BPM / beat grid / energy of a track (cached; null when it can't be analysed). Drives the visualiser. */
  analysisFor: (id: string) => Promise<TrackAnalysis | null>;
}

const Ctx = createContext<MusicValue | null>(null);
/**
 * The latest music value behind a stable ref. The value changes 4×/s while music plays (the position), so screens
 * that only call actions (pause, playQueue, enqueue…) use `useMusicRef()` and don't re-render with every tick.
 */
const RefCtx = createContext<{ readonly current: MusicValue } | null>(null);

/** Video players on screen: they own the Chromecast, so connecting one does not hand the music queue over. */
let videoCastHolds = 0;

/** Called by a video player: while it is mounted, a Chromecast that connects is the video's, not the music's. */
export function useVideoOwnsCast() {
  useEffect(() => {
    videoCastHolds++;
    return () => {
      videoCastHolds--;
    };
  }, []);
}

function shuffled<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** ReplayGain factor for `item`: lower loud tracks to a common loudness (local playback only; never amplifies past 1×). */
function replayGainFor(item: Item | null | undefined, queue: Item[], shuffle: boolean, rgMode: NonNullable<UserPreferences['replayGain']>): number {
  const rg = item?.type === 'track' ? item.replayGain : null;
  if (!rg || rgMode === 'off') return 1;
  const albumInOrder = queue.length > 1 && !shuffle && queue.every((q) => q.parentId === item?.parentId);
  const db = rgMode === 'album' || (rgMode === 'auto' && albumInOrder) ? rg.albumGainDb ?? rg.trackGainDb : rg.trackGainDb ?? rg.albumGainDb;
  if (db == null) return 1;
  const peak = (rgMode === 'album' || albumInOrder ? rg.albumPeak : rg.trackPeak) ?? null;
  let f = Math.pow(10, db / 20);
  if (peak && peak > 0) f = Math.min(f, 1 / peak); // avoid clipping
  return Math.max(0.05, Math.min(1, f));
}

/** A player as the fade runner drives it. */
function deckOf(p: AudioPlayer): FadeDeck {
  return {
    setVolume: (v) => {
      try {
        p.volume = Math.max(0, Math.min(1, v));
      } catch {
        /* not ready */
      }
    },
    play: () => {
      try {
        p.play();
      } catch {
        /* ignore */
      }
    },
    pause: () => {
      try {
        p.pause();
      } catch {
        /* ignore */
      }
    },
  };
}

/** The standby player: the next track, being prepared or ready (cued at `startMs`). */
interface Standby {
  itemId: string | null;
  startMs: number;
  state: 'none' | 'loading' | 'ready' | 'failed';
  token: number;
  session: PlaybackInfo | null;
  /** Source replaced, waiting for it to load (then seek to startMs). */
  awaiting: boolean;
  replacedAt: number;
}

interface RunningFade {
  runner: FadeRunner;
  into: Item;
  /** When the outgoing player was first seen stopped (outside-pause detection). */
  stoppedSince: number | null;
}

export function MusicProvider({ children }: { children: React.ReactNode }) {
  const { api, user, server, status: sessionStatus } = useSession();
  /** Whose kept stop reports these are (src/state/filePlayReports.ts). */
  const reportOwner = server?.id && user?.id ? `${server.id}.${user.id}` : null;
  const reportOwnerRef = useRef(reportOwner);
  reportOwnerRef.current = reportOwner;
  useEffect(() => {
    if (api && reportOwner) void flushFilePlays(api, reportOwner);
  }, [api, reportOwner]);
  const apiRef = useRef(api);
  apiRef.current = api;
  const downloads = useDownloads();
  // Read through a ref: the downloads value changes every progress tick, which would otherwise
  // re-run (and cancel) the track load and reset the progress timer.
  const downloadsRef = useRef(downloads);
  downloadsRef.current = downloads;
  // Two players for fades and gapless joins: `live` is the current track's; the other one is the standby (next track).
  const playerA = useAudioPlayer(null, { updateInterval: 250, preferredForwardBufferDuration: 30 });
  const playerB = useAudioPlayer(null, { updateInterval: 250, preferredForwardBufferDuration: 30 });
  const statusA = useAudioPlayerStatus(playerA);
  const statusB = useAudioPlayerStatus(playerB);
  const [live, setLive] = useState<0 | 1>(0);
  const liveRef = useRef<0 | 1>(0);
  const playersRef = useRef<[AudioPlayer, AudioPlayer]>([playerA, playerB]);
  playersRef.current = [playerA, playerB];
  const status = live === 0 ? statusA : statusB;
  /** The current track's player (always read through this: it changes when a fade completes or the standby takes over). */
  const livePlayer = useCallback(() => playersRef.current[liveRef.current], []);
  const standbyPlayer = useCallback(() => playersRef.current[liveRef.current === 0 ? 1 : 0], []);
  const [queue, setQueue] = useState<Item[]>([]);
  const [index, setIndex] = useState(0);
  const [shuffle, setShuffleState] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [error, setError] = useState<string | null>(null);
  const [rate, setRateState] = useState(1);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const chaptersRef = useRef<Chapter[]>(chapters);
  chaptersRef.current = chapters;
  const [volume, setVolumeState] = useState(1);
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const [sleep, setSleepState] = useState<SleepTimer | null>(null);
  const sleepRef = useRef<SleepTimer | null>(sleep);
  sleepRef.current = sleep;
  /** Sleep-timer fade factor (0–1) on top of the volume; a running fade applies it to both players. */
  const sleepFactorRef = useRef(1);
  const [sleepRemainingMs, setSleepRemaining] = useState<number | null>(null);
  const session = useRef<PlaybackInfo | null>(null);
  /** The song playing from a file on the phone (downloaded or kept ready): no server session, so its stop is reported on its own. */
  const filePlayRef = useRef<string | null>(null);
  const loadedId = useRef<string | null>(null);
  const retryStream = useRef<string | null>(null);
  /** Resume position to apply once the source has loaded (spoken audio). */
  const pendingSeek = useRef<number | null>(null);
  /**
   * Where the current track started playing (ms into it): 0 normally, its mix-in point after a fade. Previous goes
   * back a track while less than PREVIOUS_RESTART_MS has played since then (a faded-in track can start seconds in, so
   * measuring from 0:00 made Previous restart the song every time after a fade).
   */
  const trackStartPos = useRef(0);
  /** One-shot start override from playQueue(…, { startMs }). */
  const startOverride = useRef<{ id: string; ms: number } | null>(null);
  const current = queue[index] ?? null;
  const queueLenRef = useRef(queue.length);
  queueLenRef.current = queue.length;
  const spoken = !!current && isSpokenAudio(current.type);
  const spokenRef = useRef(spoken);
  spokenRef.current = spoken;
  const rateRef = useRef(rate);
  rateRef.current = rate;
  const currentRef = useRef<Item | null>(current);
  currentRef.current = current;
  /**
   * The item the live player holds, so a report is about what played: when the next track loads, `current` has
   * already moved on while the player still holds the last one.
   */
  const playerItemRef = useRef<{ id: string; spoken: boolean } | null>(null);
  /** What the lock screen was last set up with (re-applied when a long track's duration shows up late). */
  const lockScreen = useRef<{ itemId: string; meta: Record<string, string | undefined>; options: LockScreenOptions } | null>(null);

  /** Library radio / random play (see startRadio, playRandom). Both follow the fade setting like any other queue. */
  const [radio, setRadio] = useState<{ label: string; random: boolean } | null>(null);
  /** A fade is running (keeps the step timer going while the outgoing player stops: outside-pause detection). */
  const [fading, setFading] = useState(false);

  const rgMode = user?.preferences.replayGain ?? 'auto';
  const gain = useMemo(() => replayGainFor(current, queue, shuffle, rgMode), [current, queue, shuffle, rgMode]);
  const gainRef = useRef(gain);
  gainRef.current = gain;

  // ----- Chromecast -----
  const cast = useCast();
  const castOn = cast.connected && !!cast.client && !!api;
  /** Whether the current item is loaded on the receiver (vs. the local player). */
  const castModeRef = useRef(false);
  /** URL we loaded on the receiver, to tell our media apart from another sender's. */
  const castUrl = useRef<string | null>(null);
  const castPosRef = useRef(0);
  castPosRef.current = cast.positionMs;
  const castClientRef = useRef(cast.client);
  castClientRef.current = cast.client;
  const ours = castOn && isOurMedia(cast.mediaStatus, castUrl.current);
  const castState = ours ? cast.mediaStatus?.playerState ?? null : null;
  const castPlaying = castState === 'playing' || castState === 'buffering';
  const castPlayingRef = useRef(castPlaying);
  castPlayingRef.current = castPlaying;
  const oursRef = useRef(ours);
  oursRef.current = ours;
  /** Load the next source paused (handing playback back from the TV). */
  const loadPaused = useRef(false);
  /** The next load on the receiver starts playing (false: the music was paused when the Chromecast connected). */
  const castAutoplayRef = useRef(true);
  /** Connected while a video owned the receiver: our item was not loaded there (position kept for Play / disconnect). */
  const castHeldRef = useRef<{ id: string; ms: number } | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  /**
   * A queue restored from the last time (src/player/musicResume.ts): shown in the mini player and Now Playing, but
   * nothing loads and no play session starts until Play, which starts this song at `ms`. `parkedMs` shows its position.
   */
  const parkedRef = useRef<{ id: string; ms: number } | null>(null);
  const [parkedMs, setParkedMs] = useState<number | null>(null);
  /** While it waits, nothing is asked of the server for it either: no plan, no songs kept ready, no more songs. */
  const isParked = parkedMs != null;
  const unpark = useCallback(() => {
    parkedRef.current = null;
    setParkedMs(null);
  }, []);
  /** The song a restored queue waited on starts at its kept place (books and podcasts use their own resume). */
  const startWhereLeft = (parked: { id: string; ms: number } | null, item: Item) => {
    if (parked?.id === item.id && !isStation(item) && !isSpokenAudio(item.type)) startOverride.current = { id: item.id, ms: resumeStartMs(parked.ms, item.durationMs) };
  };
  /** Karaoke mix for the current track (kept only while that track plays). */
  const altRef = useRef<{ itemId: string; path: string } | null>(null);
  const [altSource, setAltSourceState] = useState<string | null>(null);

  /**
   * The fade in seconds (0 = Off): the server's 0 plays 5 s until a value is picked in this phone's Crossfade sheet,
   * then the stored value, Off included (crossfade.ts effectiveFadeSec, state/fadeChoice.ts).
   */
  const fadeChosen = useFadeChosen();
  const fadeSec = effectiveFadeSec(user?.preferences.musicCrossfadeSec, fadeChosen);
  /**
   * Songs hand over on the phone's own two players: local playback (not while casting). Which pairs join this way is
   * decided per pair: music tracks only (fadeApplies), never Repeat One.
   */
  const localJoins = !castOn;
  const stRef = useRef({ queue, index, repeat, shuffle, rgMode, localJoins, radio });
  stRef.current = { queue, index, repeat, shuffle, rgMode, localJoins, radio };

  const fadeRef = useRef<RunningFade | null>(null);
  const sbRef = useRef<Standby>({ itemId: null, startMs: 0, state: 'none', token: 0, session: null, awaiting: false, replacedAt: 0 });
  // Songs kept ready (Settings; null until read, so nothing is saved before a 0 there is known).
  const keepReady = useKeepReadySetting();
  const caps = useCapabilities();
  const { get: keptFile } = useSongCache({
    api,
    // Saved through the download route, so only for accounts that may download.
    count: downloads.supported && caps.downloads ? keepReady ?? 0 : 0,
    queue: isParked ? [] : queue,
    index,
    repeat,
    downloaded: (id) => downloadsRef.current.get(id)?.state === 'done',
    inUse: () => [sbRef.current.itemId, fadeRef.current?.into.id],
  });
  /** One-shot timer that starts a fade exactly on its mix-out point. */
  const armRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const online = useOnline();
  const signedIn = sessionStatus === 'signed-in' && !!api;
  const netRef = useRef({ signedIn, online });
  netRef.current = { signedIn, online };
  /** Songs added with Play next / Add to queue since the queue was last replaced: Add to queue goes after them. */
  const addedRef = useRef(new Set<string>());
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  useEffect(() => {
    if (castModeRef.current || sleepRef.current || fadeRef.current) return; // the sleep fade / a song fade owns the volume while it runs
    try {
      livePlayer().volume = clamp01(volumeRef.current * gain);
    } catch {
      /* player not ready */
    }
  }, [gain, livePlayer]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: 'doNotMix' }).catch(() => undefined);
  }, []);

  const report = useCallback(
    (state: 'playing' | 'paused' | 'stopped') => {
      // Set before any return: the status listener reports again once this is 10 s old. A downloaded book (no session)
      // returns early, and would otherwise have its position saved 4 times a second.
      lastReportAtRef.current = Date.now();
      const s = session.current;
      const remote = castModeRef.current;
      const p = livePlayer();
      const positionMs = remote ? castPosRef.current : Math.round(p.currentTime * 1000);
      const durationMs = remote ? s?.durationMs ?? currentRef.current?.durationMs ?? undefined : Math.round(p.duration * 1000) || undefined;
      // Offline spoken audio: keep the resume position locally, like offline video (the player's item, see playerItemRef).
      const held = playerItemRef.current;
      if (!s && !remote && held?.spoken && positionMs > 0) downloadsRef.current.updateLocalPosition(held.id, positionMs);
      if (!api) return;
      if (!s) {
        // A song played from a file has no server session: its play (history row, play count, Last.fm / ListenBrainz)
        // is sent when it stops, by its own id (when the next song loads, the current one has already
        // moved on), with how long it was listened to (a song mixed in starts part-way through).
        const fileId = filePlayRef.current;
        if (state !== 'stopped') return;
        filePlayRef.current = null;
        if (fileId && positionMs > 0) {
          const listenedMs = Math.max(0, positionMs - trackStartPos.current);
          sendFilePlay(api, reportOwnerRef.current, fileId, { positionMs, durationMs, state, listenedMs, endedAt: new Date().toISOString() });
        }
        return;
      }
      // The session's own item: the server falls back to it when the session is gone (reaped, or a restart).
      const body = { positionMs, durationMs, state, sessionId: s.sessionId, itemId: s.itemId ?? undefined };
      const req = api.sessionProgress(s.sessionId, body).catch(() => undefined);
      if (state === 'stopped') {
        const sid = s.sessionId;
        void req.finally(() => api.stopSession(sid).catch(() => undefined));
      }
    },
    [api, livePlayer],
  );

  /** Set up the lock screen / control centre (and CarPlay's next/previous) for `item` on player `p`. */
  const applyLockScreen = useCallback((p: AudioPlayer, item: Item, queueLength: number) => {
    const a = apiRef.current;
    if (!a) return;
    const isSpoken = isSpokenAudio(item.type);
    const rawArt = downloadsRef.current.artwork(item);
    const artwork = rawArt?.startsWith('file://') ? rawArt : (netRef.current.online && netRef.current.signedIn) ? (a.image(rawArt, 600) ?? undefined) : undefined;
    const meta = { title: explicitTitle(item.title, item), artist: item.grandparentTitle ?? item.parentTitle ?? undefined, albumTitle: item.parentTitle ?? undefined, artworkUrl: artwork };
    // Same ±15/30 s as the now-playing screen (also used by CarPlay / Android Auto). Long music
    // tracks add them on Android; see lockScreenOptions for why iOS keeps next/previous only.
    const options = lockScreenOptions(transportMode(isSpoken, item.durationMs || null), Platform.OS, queueLength);
    lockScreen.current = { itemId: item.id, meta, options };
    try {
      // Moving it to another player hands the lock screen over (expo-audio keeps one active player; the
      // previous one is released by the native side, so it is not cleared here: that would clear the new one on iOS).
      p.setActiveForLockScreen(true, meta, options);
      // iOS: route next/previous track (lock screen, CarPlay) to this queue; see src/car/remote.ts.
      syncCarRemoteCommands(!isSpoken);
    } catch {
      /* not supported on this platform */
    }
  }, []);

  /* ---------------- Fades and gapless joins: the standby player (src/player/crossfade.ts) ---------------- */

  const clearArm = () => {
    if (armRef.current) clearTimeout(armRef.current);
    armRef.current = null;
  };

  /** Drop whatever the standby player holds (stops its server session). Never during a fade (it is the incoming track). */
  const releaseStandby = useCallback(() => {
    clearArm();
    const sb = sbRef.current;
    sb.token++;
    if (sb.session) apiRef.current?.stopSession(sb.session.sessionId).catch(() => undefined);
    const had = sb.itemId != null;
    sb.session = null;
    sb.itemId = null;
    sb.state = 'none';
    sb.awaiting = false;
    if (had) {
      const p = standbyPlayer();
      try {
        p.pause();
        p.volume = 0;
      } catch {
        /* ignore */
      }
    }
  }, [standbyPlayer]);

  /** Prepare `item` on the standby player, paused and silent, cued at `startMs` (its mix-in point, or 0). */
  const preloadStandby = useCallback(
    (item: Item, startMs: number) => {
      const a = apiRef.current;
      if (!a) return;
      releaseStandby();
      const sb = sbRef.current;
      const token = ++sb.token;
      sb.itemId = item.id;
      sb.startMs = startMs;
      sb.state = 'loading';
      const p = standbyPlayer();
      void (async () => {
        let uri: string;
        let headers: Record<string, string> | undefined;
        const local = downloadsRef.current.getAudio(item.id);
        // A kept song plays from its file, without a server session (its play is counted when it stops: report).
        const kept = keptFile(item.id);
        if (local?.state === 'done' && local.fileUri) uri = local.fileUri;
        else if (kept) uri = kept;
        else {
          try {
            // Full timeline (no startMs): positions stay the track's own, the player seeks to the mix-in point.
            const info = await startStream(a, item, { deviceProfile: audioDeviceProfile() });
            if (token !== sb.token) {
              a.stopSession(info.sessionId).catch(() => undefined);
              return;
            }
            sb.session = info;
            uri = a.absolute(info.url);
            headers = a.headersFor(info.url);
          } catch {
            // Plays normally once the current track ends (the regular load retries it).
            if (token === sb.token) sb.state = 'failed';
            return;
          }
        }
        if (token !== sb.token) return;
        try {
          p.pause();
          p.volume = 0;
          p.replace(headers ? { uri, headers } : { uri });
          p.shouldCorrectPitch = true;
          // The pitch algorithm music plays with ('high', see the load effect), so taking over never switches it mid-play.
          p.setPlaybackRate(1, 'high');
        } catch {
          /* ignore */
        }
        sb.awaiting = true;
        sb.replacedAt = Date.now();
      })();
    },
    [releaseStandby, standbyPlayer, keptFile],
  );

  /**
   * The standby player becomes the live one, playing `into` (after a fade or a gapless join): server sessions,
   * queue position, lock screen and progress move over.
   */
  const swapToStandby = useCallback(
    (into: Item) => {
      const st = stRef.current;
      let n = st.queue.findIndex((q, i) => i > st.index && q.id === into.id);
      if (n < 0) n = st.queue.findIndex((q) => q.id === into.id);
      if (n < 0) {
        // Removed from the queue while it was fading in: keep it, right after the current track.
        n = st.index + 1;
        setQueue((q) => [...q.slice(0, st.index + 1), into, ...q.slice(st.index + 1)]);
      }
      report('stopped');
      clearArm();
      playerItemRef.current = { id: into.id, spoken: isSpokenAudio(into.type) };
      const sb = sbRef.current;
      trackStartPos.current = Math.max(0, sb.startMs);
      filePlayRef.current = !sb.session && into.type === 'track' ? into.id : null;
      session.current = sb.session;
      sb.session = null;
      sb.itemId = null;
      sb.state = 'none';
      sb.awaiting = false;
      sb.token++;
      const next: 0 | 1 = liveRef.current === 0 ? 1 : 0;
      liveRef.current = next;
      setLive(next);
      if (altRef.current) {
        altRef.current = null;
        setAltSourceState(null);
      }
      pendingSeek.current = null;
      loadedId.current = into.id;
      setError(null);
      setChapters([]);
      setIndex(n);
      applyLockScreen(livePlayer(), into, st.queue.length);
      report('playing');
    },
    [report, applyLockScreen, livePlayer],
  );

  /** Cut a running fade (pause, seek, track change): the current track stays at full level, the incoming one is dropped. */
  const cutFade = useCallback(() => {
    clearArm();
    const f = fadeRef.current;
    if (!f) return false;
    fadeRef.current = null;
    setFading(false);
    f.runner.cut();
    releaseStandby();
    return true;
  }, [releaseStandby]);

  /** Finish a running fade now (it ran its course, the outgoing track ended, or the listener skipped). */
  const completeFade = useCallback(() => {
    const f = fadeRef.current;
    if (!f) return false;
    fadeRef.current = null;
    setFading(false);
    f.runner.complete();
    swapToStandby(f.into);
    return true;
  }, [swapToStandby]);

  /**
   * The current track ended and the next one is ready on the standby player (a gapless join, a join with the fade
   * Off, or a fade that never started): it plays on from there.
   */
  const swapAtEnd = useCallback(() => {
    const st = stRef.current;
    if (!st.localJoins || st.repeat === 'one') return false;
    const n = nextQueueIndex(st.queue.length, st.index, st.repeat);
    const into = n >= 0 ? st.queue[n] : null;
    const sb = sbRef.current;
    if (!into || sb.state !== 'ready' || sb.itemId !== into.id) return false;
    const p = standbyPlayer();
    try {
      p.volume = clamp01(volumeRef.current * replayGainFor(into, st.queue, st.shuffle, st.rgMode) * sleepFactorRef.current);
      p.play();
    } catch {
      return false;
    }
    swapToStandby(into);
    return true;
  }, [standbyPlayer, swapToStandby]);

  /* ---------------- Plans: how the current song joins the next ---------------- */
  /** Track analysis per item (the server's own API; analysed on demand there). */
  const analysesRef = useRef(new Map<string, Promise<TrackAnalysis | null>>());
  /** Analyses that have arrived: a plan uses only these (playback never waits for analysis). */
  const knownAnalysesRef = useRef(new Map<string, TrackAnalysis | null>());
  const analysisFor = useCallback((id: string) => {
    const m = analysesRef.current;
    let p = m.get(id);
    if (!p) {
      if (!netRef.current.online || !netRef.current.signedIn) return Promise.resolve(null);
      const a = apiRef.current;
      let failed = false;
      p = a
        ? a.trackAnalysis(id).catch(() => {
            // Do not permanently poison the cache on transient network/airplane-mode errors.
            failed = true;
            if (m.get(id) === p) m.delete(id);
            return null;
          })
        : Promise.resolve(null);
      m.set(id, p);
      if (m.size > 500) m.delete(m.keys().next().value!);
      void p.then((x) => {
        // A failed request is not an answer: leave it unknown so a later call asks again.
        if (failed) return;
        const known = knownAnalysesRef.current;
        known.set(id, x);
        if (known.size > 500) known.delete(known.keys().next().value!);
      });
    }
    return p;
  }, []);
  const seedAnalyses = useCallback((list: Record<string, TrackAnalysis | null> | { item: Item; analysis: TrackAnalysis | null }[]) => {
    const m = analysesRef.current;
    const known = knownAnalysesRef.current;
    const entries = Array.isArray(list) ? list.map((t) => [t.item.id, t.analysis] as const) : Object.entries(list);
    for (const [id, a] of entries) {
      if (!a) continue;
      m.set(id, Promise.resolve(a));
      known.set(id, a);
    }
  }, []);
  /** The join from the current track into the next (crossfade.ts joinPlan). */
  const planRef = useRef<{ key: string; join: Join } | null>(null);
  const planKey = (a: Item, b: Item) => `${a.id}>${b.id}>${stRef.current.shuffle ? 1 : 0}>${fadeSec}`;
  const nextIdx = nextQueueIndex(queue.length, index, repeat);
  const nextItem = nextIdx >= 0 ? queue[nextIdx] ?? null : null;
  useEffect(() => {
    const a = current;
    const b = nextItem;
    if (isParked || !localJoins || !api || !a || !b || a.id === b.id || !fadeApplies(a, b) || repeat === 'one') {
      planRef.current = null;
      return;
    }
    const key = planKey(a, b);
    if (planRef.current?.key === key) return;
    // Planned at once with the analysis already here (playback never waits for it). Analysis that arrives later
    // refines the plan while the next track isn't on the standby player yet.
    const known = knownAnalysesRef.current;
    const plan = () => joinPlan(a, known.get(a.id) ?? null, b, known.get(b.id) ?? null, fadeSec, shuffle);
    planRef.current = { key, join: plan() };
    if (known.has(a.id) && known.has(b.id)) return;
    void Promise.all([analysisFor(a.id), analysisFor(b.id)]).then(() => {
      if (planRef.current?.key === key && sbRef.current.itemId !== b.id) planRef.current = { key, join: plan() };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, nextItem?.id, localJoins, shuffle, repeat, api, fadeSec, isParked]);

  /** Start the planned fade into the prepared standby player. */
  const startFade = useCallback(
    (tr: DjTransition) => {
      clearArm();
      const st = stRef.current;
      const n = nextQueueIndex(st.queue.length, st.index, st.repeat);
      const into = n >= 0 ? st.queue[n] : null;
      const sb = sbRef.current;
      if (fadeRef.current || !into || sb.state !== 'ready' || sb.itemId !== into.id) return false;
      const out = livePlayer();
      const inc = standbyPlayer();
      let posMs = 0;
      let durMs = 0;
      try {
        if (!out.playing) return false;
        posMs = out.currentTime * 1000;
        durMs = out.duration * 1000 || (currentRef.current?.durationMs ?? 0);
      } catch {
        return false;
      }
      const plan = prepareFade(tr, { posMs, durMs, rate: 1 });
      // The incoming track starts on its mix-in point: the standby was cued there; cue it again if it has moved.
      try {
        if (Math.abs(inc.currentTime * 1000 - plan.startInMs) > 60) void seekExact(inc, plan.startInMs).catch(() => undefined);
      } catch {
        /* ignore */
      }
      const intoGain = replayGainFor(into, st.queue, st.shuffle, st.rgMode);
      const runner = new FadeRunner(plan, deckOf(out), deckOf(inc), {
        now: Date.now,
        levels: () => ({ out: volumeRef.current * gainRef.current * sleepFactorRef.current, inc: volumeRef.current * intoGain * sleepFactorRef.current }),
      });
      fadeRef.current = { runner, into, stoppedSince: null };
      runner.start();
      setFading(true);
      return true;
    },
    [livePlayer, standbyPlayer],
  );

  /** The current join, when it is for the current → next pair (undefined when none is planned). */
  const planNow = (): Join | undefined => {
    const st = stRef.current;
    const a = st.queue[st.index];
    const n = nextQueueIndex(st.queue.length, st.index, st.repeat);
    const b = n >= 0 ? st.queue[n] : undefined;
    const p = planRef.current;
    if (!a || !b || p?.key !== planKey(a, b)) return undefined;
    return p.join;
  };

  /**
   * One scheduler / fade step: finish loading the standby, run the fade (and notice an outside pause), then
   * preload / arm / start the next handover. Idempotent; reads only refs.
   */
  const drive = () => {
    const now = Date.now();
    const sb = sbRef.current;
    const st = stRef.current;
    if (castModeRef.current) return;

    // 1. The standby source loaded: cue it at its mix-in point.
    if (sb.awaiting && now - sb.replacedAt >= 250) {
      const p = standbyPlayer();
      let loaded = false;
      try {
        loaded = p.isLoaded;
      } catch {
        /* ignore */
      }
      if (loaded) {
        sb.awaiting = false;
        const tok = sb.token;
        const done = () => {
          if (tok === sb.token && sb.state === 'loading') sb.state = 'ready';
        };
        if (sb.startMs > 20) void seekExact(p, sb.startMs).catch(() => undefined).finally(done);
        else done();
      }
    }

    const out = livePlayer();
    let playing = false;
    let buffering = false;
    let posMs = 0;
    let durMs = 0;
    try {
      playing = out.playing;
      buffering = out.isBuffering;
      posMs = out.currentTime * 1000;
      durMs = out.duration * 1000 || 0;
    } catch {
      return;
    }

    // 2. A running fade.
    const f = fadeRef.current;
    if (f) {
      if (!playing && !buffering) f.stoppedSince ??= now;
      else f.stoppedSince = null;
      if (!playing && durMs > 0 && posMs >= durMs - 500) {
        completeFade(); // the outgoing track ran out
        return;
      }
      if (pausedFromOutside({ playing, buffering, posMs, durMs, stoppedSinceMs: f.stoppedSince, now })) {
        // Lock screen / headset / a call paused the current track: cut the fade so the incoming one doesn't play on alone.
        cutFade();
        report('paused');
        return;
      }
      f.runner.step();
      if (f.runner.state === 'done') completeFade();
      return;
    }

    // 3. Schedule the next handover (not with a sleep timer "end of this track": the track must end on its own instead
    // of moving on to the next one).
    if (sleepRef.current?.mode === 'part') {
      if (armRef.current) {
        clearTimeout(armRef.current);
        armRef.current = null;
      }
      if (sb.itemId) releaseStandby();
      return;
    }
    const cur = st.queue[st.index];
    const n = st.localJoins && st.repeat !== 'one' ? nextQueueIndex(st.queue.length, st.index, st.repeat) : -1;
    const nx = n >= 0 ? st.queue[n] : undefined;
    // The queue / repeat changed, or casting started: a stale preload.
    if (sb.itemId && sb.itemId !== nx?.id) releaseStandby();
    // Prepared before a long pause: the server has ended (or soon ends) its idle stream session. Prepare it again.
    if (sb.itemId && standbyExpired(sb.session != null, sb.replacedAt, now)) releaseStandby();
    if (!cur || !nx || loadedId.current !== cur.id || nx.id === cur.id || !fadeApplies(cur, nx)) return;
    const join = planNow();
    const mine = sb.itemId === nx.id;
    const stale = mine && sb.state !== 'failed' && join !== undefined && (join.kind === 'fade' ? Math.abs(sb.startMs - join.tr.mixInMs) > 50 : sb.startMs > 0);
    const action = handoverAction({
      posMs, durMs, rate: 1, playing, join,
      standby: !mine ? 'none' : sb.state === 'failed' ? 'loading' : sb.state, standbyStale: stale,
    });
    // Only while playing: a paused song would otherwise prepare a fresh standby every STANDBY_MAX_AGE_MS.
    if (action.kind === 'preload') {
      if (playing) preloadStandby(nx, action.startMs);
    }
    else if (action.kind === 'start' && join?.kind === 'fade') startFade(join.tr);
    else if (action.kind === 'arm' && join?.kind === 'fade' && !armRef.current) {
      armRef.current = setTimeout(() => {
        armRef.current = null;
        const j = planNow();
        if (j?.kind === 'fade' && !fadeRef.current) startFade(j.tr);
      }, Math.max(0, action.waitMs - 8));
    }
  };
  const driveRef = useRef(drive);
  driveRef.current = drive;

  // Player status updates drive fades / handovers and background progress reporting (Android pauses JS setInterval
  // while the screen is off / driving on Android Auto, whereas native playbackStatusUpdate keeps firing).
  const lastReportAtRef = useRef(0);
  const reportRef = useRef(report);
  reportRef.current = report;
  const playingRef = useRef(false);
  /** Asks a failed Radio top-up again when it is due (set in the Radio section below). */
  const topUpRetryRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const subs = [playerA, playerB].map((p) =>
      p.addListener('playbackStatusUpdate', () => {
        driveRef.current();
        topUpRetryRef.current();
        if (playingRef.current && Date.now() - lastReportAtRef.current >= 10_000) {
          reportRef.current('playing');
        }
      }),
    );
    return () => subs.forEach((s) => s.remove());
  }, [playerA, playerB]);

  // Cast connected / disconnected: hand the current item over at the same position. Paused music stays paused on the
  // receiver; while a video player is open it owns the receiver, so the song is not loaded over the video (Play loads
  // it later: toggle() sees the receiver playing something else).
  useEffect(() => {
    if (castOn) {
      cutFade();
      releaseStandby();
    }
    if (castOn === castModeRef.current) return;
    const cur = currentRef.current;
    if (cur && loadedId.current === cur.id) {
      if (castOn) {
        const p = livePlayer();
        let pos = 0;
        let wasPlaying = false;
        try {
          pos = Math.round(p.currentTime * 1000);
          wasPlaying = p.playing;
        } catch {
          /* nothing loaded */
        }
        startOverride.current = { id: cur.id, ms: pos };
        if (videoCastHolds > 0) {
          castModeRef.current = true;
          castHeldRef.current = { id: cur.id, ms: pos };
          try {
            p.pause();
          } catch {
            /* ignore */
          }
        } else {
          castAutoplayRef.current = wasPlaying;
          loadedId.current = null;
        }
      } else {
        const held = castHeldRef.current?.id === cur.id ? castHeldRef.current.ms : null;
        startOverride.current = { id: cur.id, ms: held ?? castPosRef.current };
        loadPaused.current = true;
        loadedId.current = null;
      }
    } else if (!cur) {
      castModeRef.current = castOn;
    }
    if (!castOn) {
      castUrl.current = null;
      castHeldRef.current = null;
    }
  }, [castOn, livePlayer, cutFade, releaseStandby]);

  // Load the current track.
  const downloadsReady = !downloads.supported || downloads.ready;
  useEffect(() => {
    if (!current || !api || !downloadsReady) return;
    // Restored from last time: wait for Play (toggle), then load at the saved place.
    if (parkedRef.current) {
      if (parkedRef.current.id === current.id) return;
      unpark();
    }
    if (loadedId.current === current.id) return;
    loadedId.current = current.id;
    const streamOnly = retryStream.current === current.id;
    retryStream.current = null;
    // A real track change (not a fade or gapless join handing over): any fade in progress is cut.
    cutFade();
    const player = livePlayer();
    let alive = true;
    let started = false;
    let unwatch: (() => void) | undefined;
    const failFile = () => {
      unwatch?.();
      if (!alive || loadedId.current !== current.id || livePlayer() !== player) return;
      filePlayRef.current = null;
      playerItemRef.current = null;
      pendingSeek.current = null;
      reportProblem('music', 'Local audio did not load', current.id);
      if (netRef.current.online && netRef.current.signedIn) {
        retryStream.current = current.id;
        loadedId.current = null;
        setReloadTick((n) => n + 1);
      } else setError(tx('app.externalPlayerScreen.playbackFailed'));
    };
    (async () => {
      setError(null);
      // A downloaded book keeps where it was left (it has no session, so no other stop report).
      if (session.current || filePlayRef.current || playerItemRef.current?.spoken) report('stopped');
      session.current = null;
      castModeRef.current = castOn;
      const local = streamOnly ? undefined : downloadsRef.current.getAudio(current.id);
      const kept = streamOnly ? null : keptFile(current.id);
      const isSpoken = isSpokenAudio(current.type);
      // Spoken audio resumes; music always starts at the top.
      const override = startOverride.current?.id === current.id ? startOverride.current.ms : null;
      startOverride.current = null;
      const dur = current.durationMs ?? 0;
      const saved = local?.state === 'done' && local.positionMs ? local.positionMs : current.userData?.positionMs ?? 0;
      let startMs = override ?? (isSpoken ? (dur && saved > dur * 0.95 ? 0 : saved) : 0);
      setChapters(local?.item?.chapters ?? current.chapters ?? []);
      // Remembered speed for this book / show (read in parallel with the playback request).
      const savedSpeed = isSpoken ? getJSON<number | null>(speedKey(current), null) : Promise.resolve(null);
      const applySavedSpeed = async () => {
        const r = await savedSpeed;
        if (alive && typeof r === 'number' && r >= 0.5 && r <= 3) {
          rateRef.current = r;
          setRateState(r);
        }
      };
      if (isSpoken && netRef.current.online && netRef.current.signedIn) {
        api
          .item(current.id)
          .then((full) => alive && setChapters(full.chapters ?? []))
          .catch(() => undefined);
      }
      const client = castClientRef.current;
      if (castOn && client) {
        started = true;
        // Play on the Chromecast: ask the server for something the receiver can decode.
        loadPaused.current = false;
        const autoplay = castAutoplayRef.current;
        castAutoplayRef.current = true;
        castHeldRef.current = null;
        try {
          player.pause();
        } catch {
          /* nothing loaded yet */
        }
        try {
          const info = await startStream(api, current, { deviceProfile: castDeviceProfile('audio'), startMs: startMs > 0 ? Math.round(startMs) : undefined });
          await applySavedSpeed();
          if (!alive) {
            api.stopSession(info.sessionId).catch(() => undefined);
            return;
          }
          session.current = info;
          const from = info.startMs || startMs;
          const mediaInfo = castMediaInfo(api, info, { audio: true, title: current.title, subtitle: current.grandparentTitle ?? current.parentTitle, posterPath: current.posterUrl ?? current.thumbUrl });
          castUrl.current = mediaInfo.contentUrl;
          await client.loadMedia({ mediaInfo, autoplay, startTime: from > 1000 ? from / 1000 : 0, playbackRate: isSpoken ? rateRef.current : 1 });
        } catch (e) {
          if (alive) setError(e instanceof Error ? e.message : tx('app.music.couldNotCastThis'));
        }
        return;
      }
      let uri: string;
      let mine: string | null = null;
      if (altRef.current && altRef.current.itemId !== current.id) {
        altRef.current = null;
        setAltSourceState(null);
      }
      if (altRef.current) {
        uri = api.absolute(altRef.current.path);
      } else if (local?.state === 'done' && local.fileUri) {
        uri = local.fileUri;
      } else if (kept) {
        uri = kept;
      } else {
        if (local?.state === 'done' && (!netRef.current.online || !netRef.current.signedIn)) {
          setError(tx('app.externalPlayerScreen.playbackFailed'));
          return;
        }
        try {
          const info = await startStream(api, current, { deviceProfile: audioDeviceProfile(), startMs: startMs > 0 ? Math.round(startMs) : undefined });
          if (!alive) {
            api.stopSession(info.sessionId).catch(() => undefined);
            return;
          }
          session.current = info;
          mine = info.sessionId;
          if (isSpoken && info.startMs) startMs = info.startMs;
          uri = api.absolute(info.url);
        } catch (e) {
          if (!alive) return;
          const message = e instanceof Error ? e.message : tx('app.externalPlayerScreen.playbackFailed');
          setError(message);
          reportProblem('music', `"${current.title}": ${message}`, current.id);
          return;
        }
      }
      await applySavedSpeed();
      if (!alive) {
        if (mine) api.stopSession(mine).catch(() => undefined);
        if (session.current?.sessionId === mine) session.current = null;
        return;
      }
      filePlayRef.current = !mine && !altRef.current && current.type === 'track' ? current.id : null;
      const fromFile = !mine && !altRef.current;
      try {
        playerItemRef.current = { id: current.id, spoken: isSpoken };
        player.replace(fromFile ? { uri } : { uri, headers: api.headersFor(uri) });
      } catch {
        if (fromFile) failFile();
        else setError(tx('app.externalPlayerScreen.playbackFailed'));
        return;
      }
      started = true;
      // A native decode error may arrive asynchronously. Only the owning load
      // can retry, and the next attempt bypasses both local sources.
      if (fromFile) {
        const timer = setTimeout(() => {
          if (localLoadState(player.isLoaded, LOCAL_LOAD_TIMEOUT_MS) === 'failed') failFile();
          else unwatch?.();
        }, LOCAL_LOAD_TIMEOUT_MS);
        const sub = player.addListener('playbackStatusUpdate', (s) => {
          const state = localLoadState(s.isLoaded, 0, !!('error' in s && s.error) || s.playbackState === 'failed');
          if (state === 'failed') failFile();
          else if (state === 'ready') unwatch?.();
        });
        unwatch = () => { clearTimeout(timer); sub.remove(); unwatch = undefined; };
      }
      try {
        player.volume = clamp01(volumeRef.current * gainRef.current * sleepFactorRef.current);
      } catch {
        /* ignore */
      }
      pendingSeek.current = startMs > 1000 ? startMs : null;
      trackStartPos.current = Math.max(0, startMs);
      try {
        // Music: the 'high' pitch algorithm, set once per track (switching it on a playing item is a dropout); the
        // standby player is prepared the same way.
        if (isSpoken) player.setPlaybackRate(rateRef.current);
        else player.setPlaybackRate(1, 'high');
      } catch {
        /* ignore */
      }
      if (loadPaused.current) loadPaused.current = false;
      else player.play();
      applyLockScreen(player, current, queue.length);
    })().catch(() => {
      if (alive) setError(tx('app.externalPlayerScreen.playbackFailed'));
    });
    return () => {
      alive = false;
      unwatch?.();
      if (!started && loadedId.current === current.id) loadedId.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, api, report, castOn, reloadTick, downloadsReady]);

  // Apply the resume position once the new source is ready.
  useEffect(() => {
    if (!status.isLoaded || pendingSeek.current == null) return;
    const ms = pendingSeek.current;
    pendingSeek.current = null;
    void livePlayer().seekTo(ms / 1000);
  }, [status.isLoaded, livePlayer]);

  // Progress every 10s (from the receiver's position while casting).
  const playing = castOn ? castPlaying : status.playing;
  // TVs: no screensaver while music plays here (Fire TV / Android TV dim to their ambient screen otherwise);
  // paused, stopped or casting elsewhere, the TV's own screensaver comes back. Phones keep their normal sleep.
  const keepAwake = Platform.isTV && !castOn && status.playing;
  useEffect(() => {
    if (!keepAwake) return;
    void activateKeepAwakeAsync('vibe-music').catch(() => undefined);
    return () => {
      void deactivateKeepAwake('vibe-music').catch(() => undefined);
    };
  }, [keepAwake]);
  playingRef.current = playing;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (Date.now() - lastReportAtRef.current >= 10_000) report('playing');
      topUpRetryRef.current();
    }, 10000);
    return () => clearInterval(timer);
  }, [playing, report]);

  // Handover scheduler / fade step in the foreground (player status updates cover the background).
  useEffect(() => {
    if (!localJoins || (!playing && !fading)) return;
    const timer = setInterval(() => driveRef.current(), HANDOVER_TICK_MS);
    return () => clearInterval(timer);
  }, [localJoins, playing, fading]);

  // Casting started: no more fades; a preload is dropped.
  useEffect(() => {
    if (localJoins) return;
    if (!fadeRef.current) releaseStandby();
  }, [localJoins, releaseStandby]);

  // Long-track buttons depend on the duration. When the item had none in its metadata, the player
  // reports it once loaded: set the lock screen up again if that changes its buttons.
  const durationMs = castOn
    ? Math.round((ours && cast.mediaStatus?.mediaInfo?.streamDuration ? cast.mediaStatus.mediaInfo.streamDuration * 1000 : 0) || (current?.durationMs ?? 0))
    : Math.round((status.duration || (current?.durationMs ?? 0) / 1000) * 1000);
  const mode = transportMode(spoken, durationMs);
  useEffect(() => {
    const applied = lockScreen.current;
    const cur = currentRef.current;
    if (!applied || !cur || applied.itemId !== cur.id || loadedId.current !== cur.id || castModeRef.current) return;
    const options = lockScreenOptions(transportMode(spokenRef.current, durationMs), Platform.OS, queue.length);
    if (JSON.stringify(options) === JSON.stringify(applied.options)) return;
    lockScreen.current = { ...applied, options };
    try {
      livePlayer().setActiveForLockScreen(true, applied.meta, options);
      syncCarRemoteCommands(!spokenRef.current);
    } catch {
      /* not supported on this platform */
    }
  }, [mode.longTrack, livePlayer]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The listener moved on from a Radio track early: tell the server ("not for me"). Fire and forget, online only; never disturbs playback. */
  const noteSkipRef = useRef<() => void>(() => undefined);
  noteSkipRef.current = () => {
    try {
      const st = stRef.current;
      const cur = st.queue[st.index];
      const a = apiRef.current;
      if (!st.radio || st.radio.random || !cur || cur.type !== 'track' || !a || !netRef.current.online || spokenRef.current) return;
      const positionMs = parkedRef.current?.ms ?? (castModeRef.current ? castPosRef.current : Math.round(livePlayer().currentTime * 1000));
      if (isEarlySkip(positionMs, durationMs)) a.djFeedback({ itemId: cur.id, kind: 'skip' }).catch(() => undefined);
    } catch {
      /* feedback is best effort */
    }
  };

  const advance = useCallback(
    (dir: 1 | -1, auto = false) => {
      if (!queue.length) return;
      if (auto && repeat === 'one') {
        // Load the item again (the receiver is idle after finishing; locally the track-end handler has just stopped
        // the server session, so seeking back would replay without progress reports, or on a dead stream URL).
        loadedId.current = null;
        setReloadTick((n) => n + 1);
        return;
      }
      let ni = index + dir;
      if (ni >= queue.length) {
        if (repeat === 'all' || !auto) ni = 0;
        else {
          report('stopped');
          session.current = null;
          return;
        }
      }
      if (ni < 0) ni = queue.length - 1;
      unpark();
      loadedId.current = null;
      // Same index (Repeat All with one track), or the same song object twice in a row: `current` stays the same, so
      // force the reload as playItems does.
      if (ni === index || queue[ni] === queue[index]) setReloadTick((n) => n + 1);
      setIndex(ni);
    },
    [queue, index, repeat, livePlayer, report, unpark],
  );

  // Track finished.
  const finishedRef = useRef(false);
  useEffect(() => {
    if (status.didJustFinish && !finishedRef.current) {
      finishedRef.current = true;
      // The outgoing track ran out during a fade, or the next one waits on the standby player (not with a
      // sleep timer "end of this track": the next one must not start).
      const endOfPart = sleepRef.current?.mode === 'part';
      if (completeFade() || (!endOfPart && swapAtEnd())) return;
      report('stopped');
      session.current = null;
      if (endOfPart) {
        // Sleep timer "end of part": move on, but load the next part paused. At the end of the queue nothing loads, so
        // there is nothing to hold (a flag left set would start the next Play paused).
        const st = stRef.current;
        if (trackEndLoadsNext(st.queue.length, st.index, st.repeat)) loadPaused.current = true;
        setSleepState(null);
      }
      advance(1, true);
    } else if (!status.didJustFinish) finishedRef.current = false;
  }, [status.didJustFinish, advance, report, completeFade, swapAtEnd]);

  // Track finished on the Chromecast.
  const castEndedFor = useRef<string | null>(null);
  useEffect(() => {
    const st = cast.mediaStatus;
    const s = session.current;
    if (!castOn || !ours || !s || st?.playerState !== 'idle' || st.idleReason !== 'finished') return;
    if (castEndedFor.current === s.sessionId) return;
    castEndedFor.current = s.sessionId;
    report('stopped');
    session.current = null;
    advance(1, true);
  }, [cast.mediaStatus, castOn, ours, report, advance]);

  /** Seek on whichever player is active (ms). A seek cuts a running fade. */
  const seekAny = useCallback(
    (ms: number) => {
      const client = castClientRef.current;
      if (castModeRef.current && client) void client.seek({ position: Math.max(0, ms / 1000) }).catch(() => undefined);
      else {
        cutFade();
        void livePlayer().seekTo(Math.max(0, ms / 1000));
      }
    },
    [livePlayer, cutFade],
  );

  /** Pause whichever player is active (cuts a running fade). */
  const pauseAny = useCallback(() => {
    const client = castClientRef.current;
    if (castModeRef.current && client) {
      if (castPlayingRef.current) {
        void client.pause().catch(() => undefined);
        report('paused');
      }
      return;
    }
    cutFade();
    const p = livePlayer();
    if (p.playing) {
      p.pause();
      report('paused');
    }
  }, [livePlayer, report, cutFade]);

  // ----- Sleep timer -----
  const setSleep = useCallback(
    (opt: SleepOption | null) => {
      sleepFactorRef.current = 1;
      try {
        if (!castModeRef.current && !fadeRef.current) livePlayer().volume = clamp01(volumeRef.current * gainRef.current);
      } catch {
        /* ignore */
      }
      if (!opt) {
        setSleepState(null);
        setSleepRemaining(null);
        return;
      }
      if (opt === 'chapter') {
        const cur = currentRef.current;
        if (!cur) return;
        const pos = castModeRef.current ? castPosRef.current : livePlayer().currentTime * 1000;
        const nextStart = chaptersRef.current.find((c) => c.startMs > pos + 500)?.startMs;
        setSleepState(nextStart != null ? { mode: 'chapter', itemId: cur.id, endMs: nextStart } : { mode: 'part', itemId: cur.id });
        return;
      }
      setSleepState({ mode: 'time', minutes: opt.minutes, endsAt: Date.now() + opt.minutes * 60000 });
    },
    [livePlayer],
  );

  useEffect(() => {
    if (!sleep) return;
    const fire = () => {
      setSleepState(null);
      setSleepRemaining(null);
      pauseAny();
      setTimeout(() => {
        sleepFactorRef.current = 1;
        try {
          livePlayer().volume = clamp01(volumeRef.current * gainRef.current);
        } catch {
          /* ignore */
        }
      }, 300);
    };
    const tick = () => {
      const remote = castModeRef.current;
      const player = livePlayer();
      const pos = remote ? castPosRef.current : player.currentTime * 1000;
      const isPlaying = remote ? castPlayingRef.current : player.playing;
      const cur = currentRef.current;
      let remaining: number;
      if (sleep.mode === 'time') remaining = sleep.endsAt - Date.now();
      else {
        if (!cur) {
          setSleepState(null);
          setSleepRemaining(null);
          return;
        }
        // The chapter/part we were waiting for has ended and the queue moved on.
        if (cur.id !== sleep.itemId) return fire();
        const endMs = sleep.mode === 'chapter' ? sleep.endMs : (remote ? cur.durationMs ?? 0 : player.duration * 1000) || (cur.durationMs ?? 0);
        remaining = endMs > 0 ? (endMs - pos) / (spokenRef.current ? rateRef.current : 1) : NaN;
      }
      setSleepRemaining(Number.isFinite(remaining) ? Math.max(0, Math.ceil(remaining / 1000) * 1000) : null);
      if (sleep.mode !== 'time' && !isPlaying) return;
      if (remaining <= 0 && sleep.mode !== 'part') return fire();
      // Fade out over the last few seconds (local playback; "end of part" is handled when the track finishes).
      if (!remote && isPlaying && sleep.mode !== 'part' && Number.isFinite(remaining)) {
        sleepFactorRef.current = Math.max(0, Math.min(1, remaining / SLEEP_FADE_MS));
        // During a fade the runner applies the factor to both players.
        if (!fadeRef.current) {
          try {
            player.volume = clamp01(volumeRef.current * gainRef.current * sleepFactorRef.current);
          } catch {
            /* ignore */
          }
        }
      }
    };
    tick();
    const timer = setInterval(tick, 500);
    return () => {
      clearInterval(timer);
      sleepFactorRef.current = 1;
    };
  }, [sleep, livePlayer, pauseAny]);

  /** Counts the starts of a queue, so an answer that comes after another start is dropped (radioQueue.ts). */
  const newStart = useRef(startCounter()).current;
  const playQueue = useCallback(
    (items: Item[], startIndex = 0, opts: { shuffle?: boolean; startMs?: number; open?: boolean } = {}) => {
      const wanted = items[startIndex];
      const tracks = items.filter((i) => isAudioItem(i.type));
      if (!tracks.length) return;
      newStart();
      addedRef.current.clear();
      cutFade();
      unpark();
      // A normal Play ends a radio.
      setRadio(null);
      topUpFailedAtRef.current = null;
      loadPaused.current = false;
      let list = tracks;
      // A saved playlist can repeat the same downloaded Item instance.
      const selected = tracks[startIndex] === wanted ? startIndex : tracks.indexOf(wanted);
      let start = Math.max(0, wanted ? selected : Math.min(startIndex, tracks.length - 1));
      if (opts.startMs != null && tracks[start]) startOverride.current = { id: tracks[start].id, ms: opts.startMs };
      // A normal Play after a Shuffle play is in album order again (button, gapless joins, ReplayGain).
      setShuffleState(!!opts.shuffle);
      if (opts.shuffle) {
        const first = tracks[start];
        list = [first, ...shuffled(tracks.filter((_, i) => i !== start))];
        start = 0;
      }
      loadedId.current = null;
      setQueue(list);
      setIndex(start);
      // Replaying the same track at the same index (e.g. after the queue ended) leaves `current` unchanged, so the load
      // effect would not run: force it.
      setReloadTick((n) => n + 1);
      // Music started on this phone opens Now Playing full screen (audiobooks and podcasts keep the mini player).
      if (opts.open !== false && list.some((i) => i.type === 'track' || i.type === 'station')) openNowPlaying();
    },
    [newStart, cutFade, unpark],
  );

  // Live TV radio stations (utils/nav playChannel) play here, like music.
  useEffect(() => {
    setStationPlayer((c) => playQueue([stationItem(c)]));
    return () => setStationPlayer(null);
  }, [playQueue]);

  /* ---------------- Library radio and random play ---------------- */
  /** What a radio's top-ups ask for (the server's resolved request: its anchor keeps them close to the start). */
  const radioReqRef = useRef<DjMixRequest>({});
  /** Random play: where its shuffle is. */
  const randomRef = useRef<RandomPages | null>(null);
  /** The radio a top-up is running for: one that has ended must not hold up the next. */
  const radioFetching = useRef<typeof radio>(null);
  /** When the last top-up failed (null: it didn't), and a bump that runs the top-up effect again (topUpDue). */
  const topUpFailedAtRef = useRef<number | null>(null);
  const [topUpTick, setTopUpTick] = useState(0);
  topUpRetryRef.current = () => {
    const st = stRef.current;
    if (!st.radio) return;
    if (!topUpDue({ remaining: st.queue.length - st.index - 1, lowWater: RADIO_LOW_WATER, fetching: radioFetching.current === st.radio, failedAt: topUpFailedAtRef.current, now: Date.now() })) return;
    topUpFailedAtRef.current = null;
    setTopUpTick((n) => n + 1);
  };

  /** Start a new queue for a radio / random play (keeps `keep` playing when it is the track already playing). */
  const startRadioQueue = (tracks: Item[], label: string, random: boolean, keep: Item | null) => {
    cutFade();
    unpark();
    loadPaused.current = false;
    setShuffleState(false);
    setRepeat('off');
    topUpFailedAtRef.current = null;
    setRadio({ label, random });
    if (keep) {
      // The seed keeps playing; the radio is what comes after it.
      setQueue([keep, ...tracks.filter((t) => t.id !== keep.id)]);
      setIndex(0);
      return;
    }
    startOverride.current = null;
    loadedId.current = null;
    setQueue(tracks);
    setIndex(0);
    setReloadTick((n) => n + 1);
  };

  const startRadio = useCallback(
    async (req: DjMixRequest, label: string, opts: { onError?: (message: string) => void } = {}): Promise<boolean | null> => {
      const a = apiRef.current;
      if (!a) return false;
      const isNewest = newStart();
      const base = radioStartRequest(req);
      try {
        const mix = await a.djMix({ ...base, count: 25 });
        if (!isNewest()) return null;
        seedAnalyses(mix.tracks);
        const tracks = mix.tracks.map((t) => t.item).filter((i) => i.type === 'track');
        if (!tracks.length) return false;
        // Top-ups: the resolved request (its anchor), without the seed.
        radioReqRef.current = { ...(mix.request ?? base), seedItemId: undefined };
        randomRef.current = null;
        const cur = currentRef.current;
        const keep = cur && req.seedItemId === cur.id && playingRef.current && loadedId.current === cur.id ? cur : null;
        startRadioQueue(tracks, label, false, keep);
        return true;
      } catch (e) {
        if (!isNewest()) return null;
        // Nothing matched is no failure: false, and the caller says so in the viewer's language.
        const message = radioFailure(e);
        if (message == null) return false;
        if (opts.onError) opts.onError(message);
        else setError(message);
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [newStart, seedAnalyses, cutFade],
  );

  const randomPage = async (r: RandomPages, limit: number): Promise<Item[]> => {
    const a = apiRef.current;
    if (!a) return [];
    const page = await a.items({ type: 'track', sort: 'random', seed: r.seed, offset: r.offset, limit, ...r.query });
    r.offset += page.items.length;
    if (page.items.length < limit) r.done = true;
    return page.items.filter((i) => i.type === 'track');
  };

  const playRandom = useCallback(
    async (opts: { libraryId?: string; genre?: string; label?: string; onError?: (message: string) => void } = {}): Promise<boolean | null> => {
      const isNewest = newStart();
      const r: RandomPages = { query: { libraryId: opts.libraryId, genre: opts.genre }, seed: Math.floor(Math.random() * 1e9), offset: 0, done: false };
      try {
        const tracks = await randomPage(r, 50);
        if (!isNewest()) return null;
        if (!tracks.length) return false;
        randomRef.current = r;
        startRadioQueue(tracks, opts.label ?? tx('app.radio.randomPlay'), true, null);
        return true;
      } catch (e) {
        if (!isNewest()) return null;
        const message = radioFailure(e);
        if (message == null) return false;
        if (opts.onError) opts.onError(message);
        else setError(message);
        return false;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [newStart, cutFade],
  );

  // Keep a radio / random play going: more when only a few tracks are left.
  useEffect(() => {
    const a = api;
    if (!radio || !a || isParked || radioFetching.current === radio || !queue.length) return;
    if (!lowOnQueue(queue.length, index, RADIO_LOW_WATER)) return;
    const rnd = randomRef.current;
    if (radio.random && (!rnd || rnd.done)) return;
    radioFetching.current = radio;
    const ids = queue.map((q) => q.id);
    const more: Promise<Item[]> = radio.random && rnd
      ? randomPage(rnd, 50)
      : a.djMix(radioTopUpRequest(radioReqRef.current, ids)).then((m) => {
          seedAnalyses(m.tracks);
          return m.tracks.map((t) => t.item);
        });
    more
      .then((list) => {
        const st = stRef.current;
        if (st.radio !== radio) return;
        topUpFailedAtRef.current = null;
        const songs = list.filter((t) => t.type === 'track');
        const seen = new Set(st.queue.map((q) => q.id));
        // The pages of Shuffle All never repeat a song; a Radio goes round again when everything that fits was played.
        const add = radio.random ? songs.filter((t) => !seen.has(t.id)) : newForQueue(st.queue, st.index, songs);
        if (!add.length) return;
        // Back as the radio's own pick: Add to queue no longer goes after it.
        for (const t of add) addedRef.current.delete(t.id);
        setQueue((q) => [...q, ...add]);
      })
      .catch((e: unknown) => {
        // Asked again in TOP_UP_RETRY_MS while the queue is still low (topUpRetryRef), not only on the next track;
        // "nothing matched" is not asked again every 20 s (topUpFailedAt), only once on each new track while low.
        if (stRef.current.radio === radio) topUpFailedAtRef.current = topUpFailedAt(e, Date.now());
      })
      .finally(() => {
        if (radioFetching.current === radio) radioFetching.current = null;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radio, queue, index, api, seedAnalyses, topUpTick, isParked]);

  /* ---------------- pick up where you left off ---------------- */
  // The queue, song and position are kept on this phone per server and profile, and restored paused at start, with the
  // Radio or Shuffle All it came from (radioResume.ts): that goes on after Play.
  const resumeStore = server && user ? resumeKey(server.id, user.id) : null;
  const resumeStoreRef = useRef<string | null>(null);
  const restoredFor = useRef<string | null>(null);
  useEffect(() => {
    if (!resumeStore || restoredFor.current === resumeStore) return;
    let alive = true;
    void getJSON<unknown>(resumeStore, null).then((raw) => {
      if (!alive) return;
      restoredFor.current = resumeStore;
      resumeStoreRef.current = resumeStore;
      const saved = fromSaved<Item>(raw);
      // Something started playing meanwhile (a link, the car): that wins.
      if (!saved || stRef.current.queue.length) return;
      parkedRef.current = { id: saved.queue[saved.index].id, ms: saved.positionMs };
      setParkedMs(saved.positionMs);
      const back = restoredRadio(saved.radio);
      radioReqRef.current = back.request;
      randomRef.current = back.random;
      setRadio(back.radio);
      setShuffleState(saved.shuffle);
      setQueue(saved.queue);
      setIndex(saved.index);
    });
    return () => {
      alive = false;
    };
  }, [resumeStore]);
  const saveResume = useCallback(() => {
    const key = resumeStoreRef.current;
    if (!key || restoredFor.current !== key) return;
    const st = stRef.current;
    let pos = parkedRef.current?.ms ?? 0;
    if (!parkedRef.current) {
      try {
        pos = castModeRef.current ? castPosRef.current : livePlayer().currentTime * 1000;
      } catch {
        pos = 0;
      }
    }
    const data = toSaved(st.queue, st.index, pos, st.shuffle, Date.now(), radioToSave({ radio: st.radio, request: radioReqRef.current, random: randomRef.current }));
    if (data) void setJSON(key, data).catch(() => undefined);
  }, [livePlayer]);
  useEffect(() => saveResume(), [queue, index, shuffle, radio, saveResume]);
  useEffect(() => {
    if (!playing) {
      saveResume();
      return;
    }
    const iv = setInterval(saveResume, 10000);
    return () => {
      clearInterval(iv);
      saveResume();
    };
  }, [playing, saveResume]);

  const value = useMemo<MusicValue>(
    () => ({
      queue,
      index,
      current,
      playing,
      buffering: castOn ? castState === 'buffering' || castState === 'loading' : status.isBuffering,
      positionMs: parkedMs ?? (castOn ? (ours ? cast.positionMs : 0) : Math.round((status.currentTime ?? 0) * 1000)),
      durationMs: parkedMs != null ? current?.durationMs ?? 0 : durationMs,
      shuffle,
      repeat,
      error,
      spoken,
      longTrack: mode.longTrack,
      rate,
      setRate: (r) => {
        setRateState(r);
        const cur = currentRef.current;
        if (cur && spokenRef.current) void setJSON(speedKey(cur), r).catch(() => undefined);
        try {
          if (spokenRef.current && castModeRef.current) void castClientRef.current?.setPlaybackRate(r).catch(() => undefined);
          else if (spokenRef.current) livePlayer().setPlaybackRate(r);
        } catch {
          /* ignore */
        }
      },
      chapters,
      skip: (deltaMs) => {
        if (castModeRef.current) return seekAny(castPosRef.current + deltaMs);
        const p = livePlayer();
        const d = p.duration > 0 ? p.duration : Infinity;
        seekAny(Math.max(0, Math.min(d - 1, p.currentTime + deltaMs / 1000)) * 1000);
      },
      playQueue,
      enqueue: (items) => {
        const add = items.filter((i) => isAudioItem(i.type));
        if (!add.length) return;
        setQueue((q) => {
          const at = addToQueueAt(q, index, fadeRef.current?.into.id, addedRef.current);
          return [...q.slice(0, at), ...add, ...q.slice(at)];
        });
        for (const i of add) addedRef.current.add(i.id);
      },
      playNextInQueue: (item) => {
        setQueue((q) => {
          const at = upNextAt(q, index, fadeRef.current?.into.id);
          return [...q.slice(0, at), item, ...q.slice(at)];
        });
        addedRef.current.add(item.id);
      },
      toggle: () => {
        const parked = parkedRef.current;
        if (parked && currentRef.current?.id === parked.id) {
          // Play on a restored queue: load the song now, at the saved place.
          const cur = currentRef.current;
          unpark();
          startWhereLeft(parked, cur);
          loadedId.current = null;
          setReloadTick((n) => n + 1);
          return;
        }
        const client = castClientRef.current;
        if (castModeRef.current && client) {
          if (!oursRef.current) {
            // Something else took over the receiver (e.g. a video was cast): load our item again.
            loadedId.current = null;
            setReloadTick((n) => n + 1);
          } else if (castPlayingRef.current) {
            void client.pause().catch(() => undefined);
            report('paused');
          } else void client.play().catch(() => undefined);
          return;
        }
        const p = livePlayer();
        if (p.playing) {
          cutFade();
          p.pause();
          report('paused');
        } else p.play();
      },
      pause: () => {
        pauseAny();
      },
      next: () => {
        // Skipping during a fade completes it: the incoming track simply takes over.
        if (completeFade()) return;
        noteSkipRef.current();
        advance(1);
      },
      previous: () => {
        // Mid-fade the incoming track is what you hear: Previous goes back to the outgoing one, at its start.
        if (fadeRef.current) {
          cutFade();
          trackStartPos.current = 0;
          seekAny(0);
          return;
        }
        cutFade();
        const posMs = castModeRef.current ? castPosRef.current : livePlayer().currentTime * 1000;
        const st = stRef.current;
        const action = previousAction({ posMs, startPosMs: trackStartPos.current, index: st.index, repeat: st.repeat });
        if (action === 'restart') {
          trackStartPos.current = 0;
          seekAny(0);
        } else advance(-1);
      },
      seek: (ms) => {
        if (parkedRef.current) {
          parkedRef.current.ms = Math.max(0, ms);
          setParkedMs(Math.max(0, ms));
          return;
        }
        seekAny(ms);
      },
      jumpTo: (i, startMs) => {
        if (!Number.isInteger(i) || i < 0 || i >= queue.length) return;
        if (i !== index) noteSkipRef.current();
        cutFade();
        const parked = parkedRef.current;
        unpark();
        const target = queue[i];
        if (target && startMs != null) startOverride.current = { id: target.id, ms: startMs };
        // A tap on the song a restored queue waits on is Play.
        else if (target && i === index) startWhereLeft(parked, target);
        loadedId.current = null;
        setIndex(i);
        // Same entry (or the same song object in another one): the load effect would not re-run, so reload it.
        if (i === index || target === queue[index]) setReloadTick((n) => n + 1);
      },
      stop: () => {
        newStart();
        cutFade();
        releaseStandby();
        if (castModeRef.current) void castClientRef.current?.stop().catch(() => undefined);
        const p = livePlayer();
        p.pause();
        report('stopped');
        session.current = null;
        try {
          p.clearLockScreenControls();
        } catch {
          /* ignore */
        }
        syncCarRemoteCommands(false);
        lockScreen.current = null;
        loadPaused.current = false;
        setSleepState(null);
        setSleepRemaining(null);
        setRadio(null);
        topUpFailedAtRef.current = null;
        loadedId.current = null;
        unpark();
        if (resumeStoreRef.current) void removeJSON(resumeStoreRef.current).catch(() => undefined);
        setQueue([]);
        setIndex(0);
      },
      setShuffle: (v) => {
        cutFade();
        setShuffleState(v);
        if (v && queue.length > 1) {
          const cur = queue[index];
          setQueue(shuffledQueue(queue, index));
          setIndex(0);
          loadedId.current = cur.id;
        }
      },
      cycleRepeat: () => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')),
      castingTo: castOn ? cast.deviceName ?? 'Chromecast' : null,
      volume,
      setVolume: (v) => {
        const vol = Math.max(0, Math.min(1, v));
        setVolumeState(vol);
        volumeRef.current = vol;
        try {
          if (castModeRef.current) void castClientRef.current?.setStreamVolume(vol).catch(() => undefined);
          // During a fade the runner picks the new volume up on its next step.
          else if (!fadeRef.current) livePlayer().volume = clamp01(vol * gainRef.current * sleepFactorRef.current);
        } catch {
          /* ignore */
        }
      },
      sleep,
      sleepRemainingMs,
      setSleep,
      altSource,
      setAltSource: (path: string | null) => {
        const cur = currentRef.current;
        if (!cur || (altRef.current?.path ?? null) === path) return;
        cutFade();
        altRef.current = path ? { itemId: cur.id, path } : null;
        setAltSourceState(path);
        startOverride.current = { id: cur.id, ms: Math.round(livePlayer().currentTime * 1000) };
        loadedId.current = null;
        setReloadTick((n) => n + 1);
      },
      startRadio,
      playRandom,
      radio,
      analysisFor,
    }),
    [queue, index, current, status, durationMs, parkedMs, mode.longTrack, shuffle, repeat, error, spoken, rate, chapters, playQueue, livePlayer, report, advance, playing, castOn, castState, ours, cast.positionMs, cast.mediaStatus, cast.deviceName, seekAny, pauseAny, volume, sleep, sleepRemainingMs, setSleep, altSource,
      startRadio, playRandom, radio, cutFade, completeFade, releaseStandby, unpark,
      analysisFor],
  );

  // Signed out, or another user / profile took over: the previous queue (maybe explicit, maybe a parent's) must not
  // keep playing, nor stay on the lock screen or in the car. Its server session belongs to the old token: drop it
  // without reporting with the new one.
  const stopRef = useRef(value.stop);
  stopRef.current = value.stop;
  const userId = user?.id ?? null;
  const prevUser = useRef(userId);
  useEffect(() => {
    const was = prevUser.current;
    prevUser.current = userId;
    if (was === null || was === userId) return;
    if (!currentRef.current && !queueLenRef.current) return;
    session.current = null;
    filePlayRef.current = null; // the last account's song is not this account's play
    playerItemRef.current = null; // nor its book's position this account's
    stopRef.current();
  }, [userId]);

  const valueRef = useRef(value);
  valueRef.current = value;

  return (
    <RefCtx.Provider value={valueRef}>
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
    </RefCtx.Provider>
  );
}

export function useMusic(): MusicValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useMusic outside MusicProvider');
  return v;
}

/**
 * The music value through a stable ref, for calling actions (`ref.current.pause()`) from event handlers and effects
 * without re-rendering 4×/s while music plays. Read state with useMusic() instead (a ref doesn't re-render).
 */
export function useMusicRef(): { readonly current: MusicValue } {
  const v = useContext(RefCtx);
  if (!v) throw new Error('useMusicRef outside MusicProvider');
  return v;
}
