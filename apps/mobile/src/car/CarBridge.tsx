/**
 * Connects the car (CarPlay / Android Auto, via modules/mediamax-car) to the phone app.
 *
 * Mounted once, inside MusicProvider, in app/_layout.tsx. It
 *  - answers the car's browse and search requests from `CarTree` (REST API, current session),
 *  - plays what is picked in the car through the existing queue (`useMusic().playQueue`), so the
 *    phone's mini player, lock screen, Chromecast hand-off and progress reporting stay in charge,
 *  - applies transport commands from the car (play/pause, skip, ±15/30 s, speed, voice seeks),
 *  - plays voice requests (Google Assistant / Android Auto "play …", Siri "Play … in Vibe"),
 *    waiting for the session to be restored when the app was cold-started by the request,
 *  - mirrors the player state to the car (`updateNowPlaying`; Android Auto shows it as its Now
 *    Playing screen, CarPlay uses it for the Up Next, speed and long-track ±15/30 s buttons).
 *
 * Renders nothing, and is not mounted at all where the native module does not exist (Expo Go, web,
 * TV builds, builds made without the config plugin).
 */
import { useEffect, useMemo, useRef } from 'react';
import { SPEEDS, useMusic } from '@/state/music';
import { useCapabilities, useSession } from '@/state/session';
import { MediaMaxCar, type CarCommand, type CarNowPlaying, type CarPlayFromSearch, type MediaMaxCarNativeModule } from '../../modules/mediamax-car';
import { nextSpeed, normalizeSpeed, syncCarLanguage, type VoiceSearchHints } from './policy';
import { CarTree, type PlayRequest } from './tree';
import { t as tr, type LocaleCode } from '@/i18n';
import { explicitTitle, isExplicit } from '@/utils/explicit';

/** `locale`: the app's interface language (`syncLocale` in app/_layout.tsx), passed to native for its own strings. */
export function CarBridge({ locale }: { locale: LocaleCode }) {
  if (!MediaMaxCar) return null;
  return <CarBridgeInner car={MediaMaxCar} locale={locale} />;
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

  const { api, status, needsProfilePick } = useSession();
  const caps = useCapabilities();
  const music = useMusic();
  const musicRef = useRef(music);
  musicRef.current = music;

  const tree = useMemo(
    () =>
      new CarTree({
        api,
        status,
        needsProfilePick,
        musicEnabled: caps.music,
        liveTvEnabled: caps.liveTv,
        player: () => {
          const m = musicRef.current;
          return { currentId: m.current?.id ?? null, queue: m.queue, index: m.index };
        },
      }),
    [api, status, needsProfilePick, caps.music, caps.liveTv],
  );
  const treeRef = useRef(tree);
  treeRef.current = tree;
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

  // Requests from the car.
  useEffect(() => {
    const apply = (req: PlayRequest) => {
      const m = musicRef.current;
      if (req.kind === 'queue' && req.items.length) m.playQueue(req.items, req.index, req.shuffle ? { shuffle: true } : undefined);
      else if (req.kind === 'jump') m.jumpTo(req.index);
    };
    const play = (resolve: () => Promise<PlayRequest>) => {
      resolve().then(apply, (e: unknown) => console.warn('[car] could not start playback:', errorMessage(e)));
    };
    const command = (name: CarCommand, value: number | null | undefined) => {
      const m = musicRef.current;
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
      car.addListener('onCommand', ({ command: name, value }) => command(name, value)),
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
  const { current, playing, buffering, positionMs, durationMs, spoken, longTrack, rate, queue, index, error } = music;
  const artworkUrl = current && api ? api.image(current.posterUrl ?? current.thumbUrl, 600) : null;
  const lastSent = useRef<{ at: number; positionMs: number; key: string } | null>(null);
  useEffect(() => {
    const key = JSON.stringify([current?.id ?? null, playing, buffering, Math.round(durationMs / 1000), spoken, longTrack, rate, queue.length, index, error, artworkUrl]);
    const now = Date.now();
    const prev = lastSent.current;
    if (prev && prev.key === key) {
      const expected = prev.positionMs + (playing && !buffering ? (now - prev.at) * (spoken ? rate : 1) : 0);
      if (Math.abs(positionMs - expected) < 3000) return;
    }
    lastSent.current = { at: now, positionMs, key };
    const state: CarNowPlaying | null = current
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
          error,
          explicit: isExplicit(current),
        }
      : null;
    try {
      car.updateNowPlaying(state);
    } catch {
      /* ignore */
    }
  }, [car, current, playing, buffering, positionMs, durationMs, spoken, longTrack, rate, queue.length, index, error, artworkUrl]);

  return null;
}
