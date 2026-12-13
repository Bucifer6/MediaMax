/**
 * Live TV on this device (VideoPlayerScreen, live/multiview). Pure: no React Native imports, so the plain-Node tests
 * can load it.
 *
 * - What the player decodes itself, sent with POST /livetv/channels/:id/play as `capabilities`: the server copies a
 *   channel this device decodes and re-encodes only one it can't (shared LiveDecodeCapabilities). Without the native
 *   module (Expo Go) nothing is sent and the server keeps its platform rule.
 * - "Decode live TV on this device" (Settings → Playback, deviceSettings.ts): whether interlaced broadcast video may come
 *   as the tuner sends it. On by default on Android phones and Fire TV / Android TV (ExoPlayer plays the copies, as in
 *   0.9.x); off on iPhone / iPad / Apple TV, where copied tuner channels kept loading (1.0.22) and AVPlayer has no
 *   deinterlacer: the server keeps deinterlacing there until a device test says otherwise.
 * - Channels that needed the server's re-encode on this device (a decode error, or no picture after 20 s), remembered
 *   for the app session so the next tune asks for it at once. Retry forgets it.
 * - Live start errors the server names by code, in the interface language.
 */
import type { LiveDecodeCapabilities, Platform } from '@/api/types';
import { t as tr, type MessageKey } from '@/i18n';

/** Codec names (ffprobe's) a live channel can carry that the server tells apart. */
const LIVE_VIDEO_CODECS = ['h264', 'hevc', 'av1', 'mpeg2video'] as const;

/** The default for "Decode live TV on this device": on for Android phones and TVs, off for Apple devices. */
export function liveDecodeDefault(platform: Platform): boolean {
  return platform === 'android' || platform === 'androidtv';
}

/** The setting in effect: the saved choice, else the platform's default. */
export function liveDecodeOn(saved: boolean | null | undefined, platform: Platform): boolean {
  return typeof saved === 'boolean' ? saved : liveDecodeDefault(platform);
}

/**
 * The `capabilities` for a live play request. `native` is the MediaMaxMedia module's report (null in Expo Go: then
 * undefined, and the server decides by platform as for older app builds). Only the hardware decoders the module lists,
 * plus H.264, which every device here decodes. iPhone / iPad / Apple TV: H.264 only, whatever the list says. Live HLS
 * comes in MPEG-TS segments (server transcoder.ts: fMP4 only when not live), AVPlayer takes HEVC / AV1 only in fMP4
 * (hwaccel.ts needsFmp4), and it has no MPEG-2 decoder.
 */
export function liveDecodeCapabilities(native: { videoCodecs: readonly string[] } | null | undefined, platform: Platform, decodeSetting: boolean): LiveDecodeCapabilities | undefined {
  if (!native) return undefined;
  const listed = new Set(['h264', ...native.videoCodecs.map((c) => c.toLowerCase())]);
  const apple = platform === 'ios' || platform === 'tvos';
  const videoCodecs = LIVE_VIDEO_CODECS.filter((c) => listed.has(c) && (!apple || c === 'h264'));
  return { videoCodecs, interlaced: decodeSetting };
}

/* ----- channels that needed the re-encode (this app session) ----- */

const reencoded = new Set<string>();

/** One channel on one server. */
export const liveReencodeKey = (baseUrl: string, channelId: string) => `${baseUrl}|${channelId}`;
export const rememberLiveReencode = (key: string) => void reencoded.add(key);
export const liveReencodeRemembered = (key: string) => reencoded.has(key);
export const forgetLiveReencode = (key: string) => void reencoded.delete(key);

/* ----- start errors by code ----- */

/** Server codes the interface says in its own words (the server's message stays English). */
const LIVE_ERRORS: Record<string, MessageKey> = {
  tuner_busy: 'web.livePlayer.tunerBusy',
  source_busy: 'web.livePlayer.sourceBusy',
  no_signal: 'web.livePlayer.noSignal',
  transcoder_busy: 'web.livePlayer.transcoderBusy',
};

/**
 * The text to show for a failed play request: a known code in the interface language, else the error's own message,
 * else `fallback`. `e` is an ApiError (status, code, message) or anything thrown.
 */
export function liveStartErrorText(e: unknown, fallback: string): string {
  const code = e && typeof e === 'object' && 'code' in e ? (e as { code?: unknown }).code : undefined;
  const key = typeof code === 'string' ? LIVE_ERRORS[code] : undefined;
  if (key) return tr(key);
  return e instanceof Error && e.message ? e.message : fallback;
}
