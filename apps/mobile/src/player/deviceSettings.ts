/**
 * Player settings kept on this device (not in the user's server preferences, since they depend on the device):
 *  - external player (Android): hand videos to VLC / Kodi / Just Player … instead of the built-in player;
 *  - frame-rate matching (Android TV / Fire TV): switch the TV's refresh rate to the video's;
 *  - "Decode live TV on this device": live channels as the tuner sends them (liveCaps.ts).
 */
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { currentPlatform } from '@/api/device';
import { getJSON, setJSON } from '@/api/storage';
import { MediaMaxMedia } from '../../modules/mediamax-media';
import { EXTERNAL_DEFAULT, normalizeExternalSetting, type ExternalPlayerSetting } from './external';
import { liveDecodeOn } from './liveCaps';
import { nativePlayerAvailable, type HwDecMode, type PlayerEngineName } from '../../modules/mediamax-player';

const EXTERNAL_KEY = 'mm.player.external';
const ENGINE_KEY = 'mm.player.engine';
const FRAME_RATE_KEY = 'mm.player.matchFrameRate';
const LIVE_DECODE_KEY = 'mm.player.liveDecode';

/** The native build can launch external players (Android with a MediaMaxMedia build that has openExternalPlayer). */
export const externalPlayerSupported = Platform.OS === 'android' && typeof MediaMaxMedia?.openExternalPlayer === 'function';
/** Frame-rate matching is offered on Android TV (Apple TV follows the system's "Match Content" setting). */
export const frameRateMatchingSupported = Platform.OS === 'android' && Platform.isTV && !!MediaMaxMedia;

function store<T>(key: string, fallback: T, normalize: (v: unknown) => T) {
  let cache: T | null = null;
  const listeners = new Set<(v: T) => void>();
  const get = async (): Promise<T> => {
    if (cache !== null) return cache;
    cache = normalize(await getJSON<unknown>(key, fallback));
    return cache;
  };
  const set = async (v: T) => {
    cache = v;
    for (const l of listeners) l(v);
    await setJSON(key, v);
  };
  const use = (): T => {
    const [v, setV] = useState<T>(cache ?? fallback);
    useEffect(() => {
      void get().then(setV);
      listeners.add(setV);
      return () => {
        listeners.delete(setV);
      };
    }, []);
    return v;
  };
  return { get, set, use };
}

const external = store<ExternalPlayerSetting>(EXTERNAL_KEY, EXTERNAL_DEFAULT, normalizeExternalSetting);
const frameRate = store<boolean>(FRAME_RATE_KEY, false, (v) => v === true);

export const getExternalPlayer = external.get;
export const setExternalPlayer = external.set;
export const useExternalPlayer = external.use;

export const getMatchFrameRate = frameRate.get;
export const setMatchFrameRate = frameRate.set;
export const useMatchFrameRate = frameRate.use;

/**
 * "Decode live TV on this device" (Settings → Playback → This device). 'auto' until changed: it follows the platform's
 * default (liveCaps.ts liveDecodeDefault: on for Android and Fire TV, off for Apple devices), so a default that changes
 * in a later build reaches devices where nobody touched it.
 */
type LiveDecodeChoice = 'auto' | 'on' | 'off';
const liveDecode = store<LiveDecodeChoice>(LIVE_DECODE_KEY, 'auto', (v) => (v === 'on' || v === 'off' ? v : 'auto'));
const liveDecodeIn = (v: LiveDecodeChoice) => liveDecodeOn(v === 'auto' ? null : v === 'on', currentPlatform());
export const getLiveDecode = async () => liveDecodeIn(await liveDecode.get());
export const setLiveDecode = (on: boolean) => liveDecode.set(on ? 'on' : 'off');
export const useLiveDecode = () => liveDecodeIn(liveDecode.use());

/**
 * Player engine (Android): 'default' keeps the standard player; 'vibe' uses Vibe's own player view with the chosen
 * engine (auto = ExoPlayer, moving to mpv when ExoPlayer can't play the file) and hardware-decoding mode.
 */
export interface PlayerEngineSetting {
  player: 'default' | 'vibe';
  engine: PlayerEngineName;
  hwdec: HwDecMode;
}
export const ENGINE_DEFAULT: PlayerEngineSetting = { player: 'default', engine: 'auto', hwdec: 'auto-safe' };
export const playerEngineSupported = nativePlayerAvailable;
export function normalizeEngineSetting(v: unknown): PlayerEngineSetting {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<PlayerEngineSetting>;
  return {
    player: o.player === 'vibe' && nativePlayerAvailable ? 'vibe' : 'default',
    engine: o.engine === 'exo' || o.engine === 'mpv' ? o.engine : 'auto',
    hwdec: o.hwdec === 'hw-copy' || o.hwdec === 'hw-direct' || o.hwdec === 'sw' ? o.hwdec : 'auto-safe',
  };
}
const engine = store<PlayerEngineSetting>(ENGINE_KEY, ENGINE_DEFAULT, normalizeEngineSetting);
export const getPlayerEngine = engine.get;
export const setPlayerEngine = engine.set;
export const usePlayerEngine = engine.use;

/**
 * Android TV display switching: also match the resolution (the TV's upscaler handles e.g. 1080p on a 4K panel), and
 * when to switch back — 'start-stop' after playback ends, 'start' keeps the mode (no second blank for the next video).
 */
export interface DisplayModeSetting {
  matchResolution: boolean;
  afr: 'start' | 'start-stop';
}
const DISPLAY_KEY = 'mm.player.displayMode';
const display = store<DisplayModeSetting>(DISPLAY_KEY, { matchResolution: false, afr: 'start-stop' }, (v) => {
  const o = (v && typeof v === 'object' ? v : {}) as Partial<DisplayModeSetting>;
  return { matchResolution: o.matchResolution === true, afr: o.afr === 'start' ? 'start' : 'start-stop' };
});
export const getDisplayMode = display.get;
export const setDisplayMode = display.set;
export const useDisplayMode = display.use;
