/**
 * Vibe's own player view (Android / Android TV): a Media3 (ExoPlayer) engine and, in builds with libmpv
 * (VIBE_MPV not 0), an mpv engine that plays what Media3 can't and draws ASS / PGS / VobSub subtitles itself.
 * With engine "auto" playback starts on ExoPlayer and moves to mpv when ExoPlayer can't decode or parse the file.
 * Not on iOS yet (MPVKit is planned): `nativePlayerAvailable` is false there and the app keeps expo-video.
 */
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';
import { Platform } from 'react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';

export type PlayerEngineName = 'auto' | 'exo' | 'mpv';
export type HwDecMode = 'auto-safe' | 'hw-copy' | 'hw-direct' | 'sw';

export interface NativePlayerSource {
  uri: string;
  headers?: Record<string, string>;
  startMs?: number;
  title?: string;
  /**
   * Sidecar subtitles. ExoPlayer side-loads `uri` (WebVTT / SRT; skipped when `image`); mpv loads `rawUri` (the
   * original format: ASS, PGS …) when set, else `uri`. Keep this stable: toggling display is `subtitlesVisible`.
   */
  subtitles?: { uri: string; rawUri?: string | null; image?: boolean; language?: string | null; title?: string | null; mimeType?: string | null }[];
}

export interface NativePlayerStatus {
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'tick';
  positionMs: number;
  durationMs: number;
  buffering: boolean;
}

export interface NativePlayerViewProps extends ViewProps {
  source: NativePlayerSource | null;
  engine?: PlayerEngineName;
  hwdec?: HwDecMode;
  /** Move to mpv when ExoPlayer fails on the file (default true). */
  autoSwitch?: boolean;
  paused?: boolean;
  /** Show the side-loaded subtitles (default true); changes without reloading the stream. */
  subtitlesVisible?: boolean;
  rate?: number;
  volume?: number;
  onStatus?: (e: { nativeEvent: NativePlayerStatus }) => void;
  onError?: (e: { nativeEvent: { message: string; engine: string } }) => void;
  onEngine?: (e: { nativeEvent: { engine: 'exo' | 'mpv'; mpvAvailable: boolean } }) => void;
  onEnd?: () => void;
}

export interface NativePlayerHandle {
  seekTo(ms: number): Promise<void>;
}

interface MediaMaxPlayerModule {
  mpvAvailable(): boolean;
}

const mod = Platform.OS === 'android' ? requireOptionalNativeModule<MediaMaxPlayerModule>('MediaMaxPlayer') : null;

/** This app build has Vibe's own player view. */
export const nativePlayerAvailable = !!mod;
/** This build also has the mpv engine. */
export const mpvAvailable = (): boolean => !!mod?.mpvAvailable();

export const NativePlayerView: ComponentType<NativePlayerViewProps & { ref?: React.Ref<NativePlayerHandle> }> | null = mod
  ? (requireNativeView('MediaMaxPlayer') as ComponentType<NativePlayerViewProps>)
  : null;
