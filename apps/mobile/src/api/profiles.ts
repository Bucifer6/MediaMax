/** Device profiles sent with POST /playback so the server picks direct play vs remux vs transcode. */
import { Dimensions, PixelRatio, Platform } from 'react-native';
import type { DeviceProfile } from './types';
import { nativeCapabilities } from '../../modules/mediamax-media';
import { t as tr } from '@/i18n';
import { maxOutputHeightFor, onOuterDisplay } from '@/player/outputHeight';
import { staticMaxWidth } from './decodeFloor';
import { getHinge, isAvailable as isHingeAvailable } from 'expo-hinge';

/** The app is on a foldable's small outer display (iPhone Duo, Galaxy Z Fold, Pixel Fold folded). */
function outerDisplay(screenShort: number): boolean {
  try {
    return isHingeAvailable() && onOuterDisplay({ os: Platform.OS, hinge: getHinge()?.status, screenShort });
  } catch {
    return false; // no native module (Expo Go)
  }
}

/**
 * Video profile with HDR / 10-bit / passthrough capabilities from the MediaMaxMedia native module (display HDR
 * modes, MediaCodecList / VideoToolbox decoders, HDMI audio). Without the module (Expo Go) the static profile is
 * sent without `videoRange`, so the server keeps its legacy behaviour.
 */
export function videoDeviceProfile(maxBitrate?: number | null, opts: { external?: boolean } = {}): DeviceProfile {
  const base = staticVideoProfile(maxBitrate);
  const n = nativeCapabilities();
  if (!n) return base;
  const screen = Dimensions.get('screen');
  const screenShort = Math.min(screen.width, screen.height);
  // Transcodes no taller than this screen shows (a 4K film for an iPhone comes out at 1440p, not 2160p); not while
  // AirPlay sends the picture to another screen (`external`) or on a foldable's outer display.
  const maxOutputHeight = maxOutputHeightFor({ displayHeight: n.displayHeight, screenShortPx: Math.round(screenShort * PixelRatio.get()), isTV: Platform.isTV, external: !!opts.external, outerDisplay: outerDisplay(screenShort) });
  const merge = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  // Only codecs the hardware decodes (h264 always), so 4K HEVC/AV1 isn't direct-played onto a software decoder.
  const videoCodecs = merge(['h264'], n.videoCodecs.filter((c) => (base.videoCodecs ?? []).includes(c) || c === 'av1' || c === 'hevc'));
  const maxHeight = n.maxDecodeHeight || null;
  return {
    ...base,
    videoCodecs: Platform.OS === 'ios' ? videoCodecs.filter((c) => c !== 'vp9') : videoCodecs,
    // + what Media3's FFmpeg extension decodes in software (DTS / DTS-HD / TrueHD / MP2 …, Android; see docs/HDR.md).
    audioCodecs: merge(merge(base.audioCodecs, n.audioCodecs.filter((c) => c !== 'pcm')), n.softwareAudioCodecs),
    audioPassthrough: merge(n.audioPassthrough, n.directAudioFormats),
    // Smart audio decisions (E-AC-3 / DTS core / AAC 7.1): only when the native build reports the output channels.
    // FFmpeg decodes every channel, so its codecs count as multichannel.
    ...(n.maxAudioChannels ? { maxAudioChannels: n.maxAudioChannels, multichannelAudioCodecs: merge(n.multichannelAudioCodecs, n.softwareAudioCodecs) } : {}),
    tenBitCodecs: n.tenBitCodecs,
    maxHeight,
    maxWidth: maxHeight ? Math.max(base.maxWidth ?? 0, Math.round((maxHeight * 16) / 9)) : base.maxWidth,
    ...(maxOutputHeight ? { maxOutputHeight } : {}),
    player: Platform.OS === 'ios' ? 'avplayer' : 'exoplayer',
    videoRange: {
      hdr10: n.hdr10,
      hdr10Plus: n.hdr10Plus,
      hlg: n.hlg,
      dolbyVision: n.dolbyVision,
      dolbyVisionProfiles: n.dolbyVisionProfiles,
      hdrDisplay: n.hdrDisplay,
    },
  };
}

function staticVideoProfile(maxBitrate?: number | null): DeviceProfile {
  const { width, height } = Dimensions.get('screen');
  const px = Math.round(Math.max(width, height) * PixelRatio.get());
  const maxWidth = staticMaxWidth(px, Platform.isTV);
  if (Platform.OS === 'ios') {
    return {
      maxBitrate: maxBitrate ?? null,
      maxWidth,
      videoCodecs: ['h264', 'hevc'],
      audioCodecs: ['aac', 'ac3', 'eac3', 'mp3', 'alac', 'flac'],
      // AVPlayer: no MKV/WebM; MPEG-TS only inside HLS.
      containers: ['mp4', 'm4v', 'mov'],
      supportsHls: true,
    };
  }
  return {
    maxBitrate: maxBitrate ?? null,
    maxWidth,
    videoCodecs: ['h264', 'hevc', 'vp9'],
    audioCodecs: ['aac', 'ac3', 'eac3', 'mp3', 'opus', 'flac', 'vorbis'],
    // ExoPlayer (Media3) handles these natively.
    containers: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ts'],
    supportsHls: true,
  };
}

export function audioDeviceProfile(): DeviceProfile {
  return Platform.OS === 'ios'
    ? { audioCodecs: ['aac', 'mp3', 'alac', 'flac'], containers: ['mp3', 'm4a', 'mp4', 'flac', 'wav'], supportsHls: true, videoCodecs: [] }
    : { audioCodecs: ['aac', 'mp3', 'flac', 'opus', 'vorbis'], containers: ['mp3', 'm4a', 'mp4', 'flac', 'ogg', 'oga', 'wav', 'webm'], supportsHls: true, videoCodecs: [] };
}

/** Quality menu (kbps). null = original. */
export const QUALITY_OPTIONS: { label: string; kbps: number | null }[] = [
  { get label() { return tr('web.abr.original'); }, kbps: null },
  { get label() { return tr('web.deviceProfile.4k40Mbps'); }, kbps: 40000 },
  { get label() { return tr('web.deviceProfile.1080p20Mbps'); }, kbps: 20000 },
  { get label() { return tr('web.deviceProfile.1080p10Mbps'); }, kbps: 10000 },
  { get label() { return tr('app.profiles.720p6Mbps'); }, kbps: 6000 },
  { get label() { return tr('web.deviceProfile.720p3Mbps'); }, kbps: 3000 },
  { get label() { return tr('web.deviceProfile.480p15Mbps'); }, kbps: 1500 },
  { get label() { return tr('web.deviceProfile.360p720Kbps'); }, kbps: 720 },
];

/**
 * What a Chromecast (default media receiver) plays natively. Sent instead of the
 * phone's own profile while casting, so the server remuxes/transcodes for the TV.
 */
export function castDeviceProfile(kind: 'video' | 'audio', maxBitrate?: number | null): DeviceProfile {
  if (kind === 'audio') return { audioCodecs: ['aac', 'mp3'], containers: ['mp4', 'm4a', 'mp3'], supportsHls: true, videoCodecs: [] };
  return {
    maxBitrate: maxBitrate ?? null,
    maxWidth: 1920,
    videoCodecs: ['h264'],
    audioCodecs: ['aac', 'mp3'],
    containers: ['mp4'],
    supportsHls: true,
  };
}
