/**
 * What the video player and the warm-up (warmup.ts, which fills in what this device plays and the viewer's sound settings)
 * ask the server for. The two have to match, or a prepared stream isn't used. Pure, with type imports only, for the
 * plain-Node tests and server/test/file-choice-apps.test.ts.
 */
import type { DeviceProfile, PlaybackRequest, SubtitleFormat } from '@/api/types';
import type { FileFields } from './fileFollow';

/** Subtitles our overlay draws, from the server's WebVTT. Picture subtitles (PGS, VobSub, DVB) go into the video, on request. */
export const DRAWN_SUBTITLES: SubtitleFormat[] = ['srt', 'vtt', 'ass'];

export function videoPlaybackBody(o: {
  /** Undefined: the server resumes from the saved position. */
  startMs: number | undefined;
  /** The file, its sound track and its subtitle (fileFollow.ts). */
  file: FileFields;
  /** Draw that subtitle into the picture. */
  burn: boolean;
  auto: boolean;
  /** Measured bandwidth (bits/s), Auto quality. */
  measuredBps: number | null;
  deviceProfile: DeviceProfile;
  /** Night mode / dialogue boost / normalise / lip-sync: applied by the server (audio-only re-encode). */
  comforts: Pick<PlaybackRequest, 'audioProcessing' | 'forceAudioProcessing'>;
}): PlaybackRequest {
  return {
    // 0 would mean "from the beginning" and override the server's resume point.
    startMs: o.startMs != null ? Math.round(o.startMs) : undefined,
    ...o.file,
    ...burnFields(o),
    subtitleFormats: DRAWN_SUBTITLES,
    deviceProfile: o.deviceProfile,
    ...o.comforts,
    ...(o.auto ? { adaptive: true, measuredBandwidth: o.measuredBps ? Math.round(o.measuredBps / 1000) : null } : {}),
  };
}

const burnFields = (o: { file: FileFields; burn: boolean }) => ({
  subtitleStreamIndex: o.burn ? o.file.subtitleShown : null,
  ...(o.burn ? { burnSubtitles: true } : {}),
});

/** The request for a Chromecast, which plays the file and tracks this player is on. It gets the text subtitles as WebVTT tracks. */
export function castPlaybackBody(o: { startMs: number | undefined; file: FileFields; burn: boolean; deviceProfile: DeviceProfile }): PlaybackRequest {
  return { startMs: o.startMs != null ? Math.round(o.startMs) : undefined, ...o.file, ...burnFields(o), deviceProfile: o.deviceProfile };
}
