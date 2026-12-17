/**
 * Connects the car (CarPlay / Android Auto, via modules/mediamax-car) to the phone app.
 *
 * Mounted once, inside MusicProvider and DjProvider, in app/_layout.tsx. It
 *  - answers the car's browse and search requests from `CarTree` (REST API, current session),
 *  - plays what is picked in the car through the existing queue (`useMusic().playQueue`), so the
 *    phone's mini player, lock screen, Chromecast hand-off and progress reporting stay in charge,
 *  - applies transport commands from the car (play/pause, skip, ±15/30 s, speed, voice seeks) and a song's
 *    Now Playing buttons (Like, Mix it up, Start radio, Report damaged),
 *  - plays voice requests (Google Assistant / Android Auto "play …", Siri "Play … in Vibe"),
 *    waiting for the session to be restored when the app was cold-started by the request,
 *  - mirrors the player state to the car (`updateNowPlaying`; Android Auto shows it as its Now
 *    Playing screen, CarPlay uses it for the Up Next, speed and long-track ±15/30 s buttons).
 *
 * Renders nothing, and is not mounted at all where the native module does not exist (Expo Go, web,
 * TV builds, builds made without the config plugin).
 */
import { Platform } from 'react-native';
import { damageReport } from '@/state/damage';
import { useDamageReport } from '@/state/useDamageReport';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { SPEEDS, useMusic } from '@/state/music';
import { useCapabilities, useSession } from '@/state/session';
import { useDj } from '@/state/dj';
import { djPlayer } from './djPlayer';
import { likeStore, toggleLike } from '@/state/likes';
import { ownerOf } from '@/state/downloadScope';
import { localArtwork } from '@/state/localAudio';
import { useDownloadedLists } from '@/state/downloadedLists';
import { playableLists } from '@/utils/savedLists';
import { useDownloads } from '@/state/downloads';
import { MediaMaxCar, type CarCommand, type CarNowPlaying, type CarPlayFromSearch, type MediaMaxCarNativeModule } from '../../modules/mediamax-car';
import { nextSpeed, normalizeSpeed, syncCarLanguage, type VoiceSearchHints } from './policy';
import { CarTree, type PlayRequest } from './tree';
import { radioLabel, radioRequest } from '@/player/radioOptions';
import { isStation } from '@/player/station';
import { t as tr, type LocaleCode } from '@/i18n';
import { explicitTitle, isExplicit } from '@/utils/explicit';

/** `locale`: the app's interface language (`syncLocale` in app/_layout.tsx), passed to native for its own strings. */
export function CarBridge({ locale }: { locale: LocaleCode }) {
  if (!MediaMaxCar) return null;
  return <CarBridgeInner car={MediaMaxCar} locale={locale} />;
}

/** A radio from one song (the Now Playing button, or a pick in Song radio), as Start radio on the phone. */
function startRadioFrom(m: ReturnType<typeof useMusic>, seed: { id: string; title: string }) {
  // A failure is logged here, not left in the player's error under the song that keeps playing.
  m.startRadio(radioRequest({ seed }), radioLabel({ seed }), { onError: (e) => console.warn('[car] could not start radio:', e) }).then(
    (ok) => ok || console.warn('[car] not enough music for a radio from', seed.id),
    (e: unknown) => console.warn('[car] could not start radio:', errorMessage(e)),
  );
}

const errorMessage = (e: unknown) => (e instanceof Error && e.message ? e.message : tr('web.subtitleSearch.somethingWentWrong'));

function CarBridgeInner({ car, locale }: { car: MediaMaxCarNativeModule; locale: LocaleCode }) {
  // Native strings (CarPlay "Vibe is starting…" / Up Next, Android Auto buttons and errors) follow the app's
  // language, not only the system's; a change also reloads the JS-translated lists. Declared before `setReady`
  // so the language is in place when the car asks for the tree.
  const sentLanguage = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    sentLanguage.current = syncCarLanguage(car, locale, sentLanguage.current);
  }, [car, locale]);

  const { api, status, needsProfilePick, server, user } = useSession();
  const caps = useCapabilities();
  const music = useMusic();
  const dj = useDj();
  const djRef = useRef(dj);
  djRef.current = dj;
  const player = djPlayer(dj) ?? music;
  const playerRef = useRef(player);
  playerRef.current = player;
  const musicRef = useRef(music);
  musicRef.current = music;
  const apiRef = useRef(api);
  apiRef.current = api;
  // Songs downloaded on the phone (the car's Downloads list; they play with no connection), newest first.
  const { records, get, artwork } = useDownloads();
  const { lists } = useDownloadedLists(ownerOf(server?.id, user?.id));
  const getRef = useRef(get);
  getRef.current = get;
  const downloadedSongs = useMemo(
    () => records.filter((r) => r.state === 'done' && r.fileUri && r.item.type === 'track').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((r) => r.item),
    [records],
  );
  const downloadedRef = useRef(downloadedSongs);
  downloadedRef.current = downloadedSongs;

  const offline = useMemo(() => playableLists(lists, new Map(downloadedSongs.map((s) => [s.id, s]))), [lists, downloadedSongs]);
  const offlineRef = useRef(offline);
  offlineRef.current = offline;

  const tree = useMemo(
    () =>
      new CarTree({
        api,
        status,
        needsProfilePick,
        musicEnabled: caps.music,
        liveTvEnabled: caps.liveTv,
        player: () => {
          const m = playerRef.current;
          return { currentId: m.current?.id ?? null, queue: m.queue, index: m.index };
        },
        downloadedSongs: () => downloadedRef.current,
        downloadedLists: () => offlineRef.current,
        // Android Auto's artwork provider only accepts server URLs.
        cover: Platform.OS === 'ios' ? (id) => localArtwork(getRef.current(id)) : undefined,
      }),
    [api, status, needsProfilePick, caps.music, caps.liveTv, server?.id, user?.id],
  );
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const gated = useRef(needsProfilePick);
  gated.current = needsProfilePick;
  const statusRef = useRef(status);
  statusRef.current = status;
  /** Requests that arrived while the session was still being restored (cold start). */
  const pendingSearch = useRef<CarPlayFromSearch | null>(null);
  const pendingPlay = useRef<string | null>(null);
  const playFromSearchRef = useRef<(e: CarPlayFromSearch) => void>(() => undefined);
  const playMediaIdRef = useRef<(mediaId: string) => void>(() => undefined);

  // The native side waits for this before asking for the browse tree.
  useEffect(() => {
    car.setReady(true);
    return () => car.setReady(false);
  }, [car]);

  // Sign-in / sign-out, server switch or feature flags changed: reload the car's lists.
  const firstTree = useRef(true);
  useEffect(() => {
    if (firstTree.current) {
      firstTree.current = false;
      return;
    }
    car.invalidate(null);
  }, [tree, car]);

  // The first download, or the last one deleted: the Downloads list appears in (or leaves) the Music tab.
  const hasDownloads = downloadedSongs.length > 0;
  const firstDownloads = useRef(true);
  useEffect(() => {
    if (firstDownloads.current) {
      firstDownloads.current = false;
      return;
    }
    car.invalidate(null);
  }, [hasDownloads, car]);

  // Requests from the car.
  useEffect(() => {
    const apply = (req: PlayRequest) => {
      const m = musicRef.current;
      if (req.kind === 'queue' && req.items.length) m.playQueue(req.items, req.index, req.shuffle ? { shuffle: true } : undefined);
      else if (req.kind === 'jump') m.jumpTo(req.index);
      else if (req.kind === 'radio') startRadioFrom(m, req.seed);
    };
    const play = (resolve: () => Promise<PlayRequest>) => {
      const source = treeRef.current;
      resolve().then((request) => { if (source === treeRef.current) apply(request); }, (e: unknown) => console.warn('[car] could not start playback:', errorMessage(e)));
    };
    const command = (name: CarCommand, value: number | null | undefined, itemId?: string | null) => {
      const m = musicRef.current;
      const mix = djRef.current;
      const cur = playerRef.current.current;
      if (gated.current || (itemId && itemId !== cur?.id)) return; // A tap on a button from before a transition.
      if (mix.active) {
        switch (name) {
          case 'play': if (mix.phase === 'paused') mix.resume(); return;
          case 'pause': mix.pause(); return;
          case 'stop': mix.stop(); return;
          case 'toggle': mix.toggle(); return;
          case 'next':
          case 'mixItUp': mix.mixNow(); return;
          case 'previous':
          case 'seekTo':
          case 'seekBy':
          case 'rate': return;
        }
      }
      switch (name) {
        case 'play':
          if (!m.current) playFromSearchRef.current({ query: '' });
          else if (!m.playing) m.toggle();
          break;
        case 'pause':
        case 'stop':
          m.pause();
          break;
        case 'toggle':
          m.toggle();
          break;
        case 'next':
          m.next();
          break;
        case 'previous':
          m.previous();
          break;
        case 'seekTo':
          if (typeof value === 'number') m.seek(value);
          break;
        case 'seekBy':
          if (typeof value === 'number') m.skip(value);
          break;
        case 'shuffle':
        case 'repeat':
          if (mix.active || m.spoken || cur?.type !== 'track' || isStation(cur)) break;
          if (name === 'shuffle') m.setShuffle(!m.shuffle);
          else m.cycleRepeat();
          break;
        case 'mixItUp':
          // Your DJ: a different style; otherwise what's coming is shuffled.
          if (m.yourDj) void m.djSwitch();
          else m.setShuffle(true);
          break;
        case 'radio': {
          if (cur?.type === 'track' && !isStation(cur)) startRadioFrom(m, { id: cur.id, title: cur.title });
          break;
        }
        case 'like': {
          const a = apiRef.current;
          if (!a || cur?.type !== 'track' || isStation(cur)) break;
          const liked = likeStore.get(cur.id) ?? cur.userData?.favorite ?? false;
          void toggleLike(cur.id, liked, (id, fav) => a.setFavorite(id, fav),
            (e) => console.warn('[car] could not like the song:', errorMessage(e)));
          break;
        }
        case 'reportDamaged': {
          const id = cur?.type === 'track' && !isStation(cur) ? cur.id : null;
          const a = apiRef.current;
          if (id && a) void damageReport(a, id).toggle().catch((e) => console.warn('[car] could not report the song:', errorMessage(e)));
          break;
        }
        case 'rate': {
          // Music always plays at 1x. No value: the speed button (next speed); a value: the speed
          // the system asked for (e.g. Assistant "play at 1.5x speed").
          if (!m.spoken) break;
          const r = typeof value === 'number' ? normalizeSpeed(value, SPEEDS) : nextSpeed(m.rate, SPEEDS);
          if (r != null) m.setRate(r);
          break;
        }
      }
    };

    playFromSearchRef.current = (e: CarPlayFromSearch) => {
      const m = musicRef.current;
      const query = e.query ?? '';
      const hints: VoiceSearchHints = { type: e.type ?? null, artist: e.artist ?? null, album: e.album ?? null };
      const empty = !query.trim() && !hints.artist && !hints.album;
      // "Play Vibe" with something already queued: just resume it.
      if (gated.current) return;
      if (empty && djRef.current.active) {
        if (djRef.current.phase === 'paused') djRef.current.resume();
        return;
      }
      if (empty && m.current) {
        if (!m.playing) m.toggle();
        return;
      }
      // Cold start from a voice request: wait until the saved session has been restored.
      if (statusRef.current === 'booting') {
        pendingSearch.current = e;
        return;
      }
      play(() => treeRef.current.resolveSearchPlay(query, hints));
    };

    playMediaIdRef.current = (mediaId: string) => {
      if (statusRef.current === 'booting') {
        pendingPlay.current = mediaId;
        return;
      }
      play(() => treeRef.current.resolvePlay(mediaId));
    };

    const subs = [
      car.addListener('onGetChildren', ({ requestId, parentId }) => {
        treeRef.current.children(parentId).then(
          (nodes) => car.resolveChildren(requestId, nodes, null),
          (e: unknown) => car.resolveChildren(requestId, null, errorMessage(e)),
        );
      }),
      car.addListener('onSearch', ({ requestId, query }) => {
        treeRef.current.search(query).then(
          (nodes) => car.resolveChildren(requestId, nodes, null),
          (e: unknown) => car.resolveChildren(requestId, null, errorMessage(e)),
        );
      }),
      car.addListener('onPlay', ({ mediaId }) => playMediaIdRef.current(mediaId)),
      car.addListener('onPlayFromSearch', (e) => playFromSearchRef.current(e)),
      car.addListener('onCommand', ({ command: name, value, itemId }) => command(name, value, itemId)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, [car]);

  useEffect(() => {
    if (status === 'booting') return;
    if (pendingSearch.current) {
      const e = pendingSearch.current;
      pendingSearch.current = null;
      playFromSearchRef.current(e);
    } else if (pendingPlay.current) {
      const id = pendingPlay.current;
      pendingPlay.current = null;
      playMediaIdRef.current(id);
    }
  }, [status, tree]);

  // Mirror the player into the car. Positions are extrapolated natively while playing, so only
  // send on changes and when the position jumps (seek, buffering).
  const { current, playing, buffering, positionMs, durationMs, spoken, longTrack, rate, queue, index, error } = player;
  const cover = Platform.OS === 'ios' ? artwork(current) : current?.posterUrl ?? current?.thumbUrl;
  const artworkUrl = cover?.startsWith('file://') ? cover : api?.image(cover, 600) ?? null;
  const track = current?.type === 'track' && !isStation(current);
  const canChangeQueue = track && !spoken && !dj.active;
  const shuffle = canChangeQueue && music.shuffle;
  const repeatMode = canChangeQueue ? music.repeat : 'off';
  useEffect(() => {
    if (Platform.OS === 'ios' && canChangeQueue && !needsProfilePick) car.invalidate('queue');
  }, [car, canChangeQueue, needsProfilePick, shuffle]);
  // Whether this listener already reported the song playing (maybe from the phone): asked once per song.
  const trackId = track ? current.id : null;
  const liked = useSyncExternalStore(likeStore.subscribe, () => trackId ? likeStore.get(trackId) ?? current?.userData?.favorite ?? false : false);
  const isReported = useDamageReport(needsProfilePick ? null : trackId);
  const lastSent = useRef<{ at: number; positionMs: number; key: string } | null>(null);
  useEffect(() => {
    const key = JSON.stringify([current?.id ?? null, playing, buffering, Math.round(durationMs / 1000), spoken, longTrack, rate, queue.length, index, error, artworkUrl, track, isReported, liked, dj.active, needsProfilePick, shuffle, repeatMode]);
    const now = Date.now();
    const prev = lastSent.current;
    if (prev && prev.key === key) {
      const expected = prev.positionMs + (playing && !buffering ? (now - prev.at) * (spoken ? rate : 1) : 0);
      if (Math.abs(positionMs - expected) < 3000) return;
    }
    lastSent.current = { at: now, positionMs, key };
    const state: CarNowPlaying | null = current && !needsProfilePick
      ? {
          id: current.id,
          title: explicitTitle(current.title, current),
          subtitle: current.grandparentTitle ?? current.parentTitle ?? null,
          album: current.parentTitle ?? null,
          artworkUrl,
          durationMs,
          positionMs,
          playing,
          buffering,
          spoken,
          longTrack,
          rate: spoken ? rate : 1,
          hasNext: index < queue.length - 1,
          hasPrevious: index > 0,
          queueLength: queue.length,
          shuffle,
          repeatMode,
          error,
          explicit: isExplicit(current),
          track,
          reported: isReported,
          liked,
          dj: dj.active,
        }
      : null;
    try {
      car.updateNowPlaying(state);
    } catch {
      /* ignore */
    }
  }, [car, current, playing, buffering, positionMs, durationMs, spoken, longTrack, rate, queue.length, index, error, artworkUrl, track, isReported, liked, dj.active, needsProfilePick, shuffle, repeatMode]);

  return null;
}
