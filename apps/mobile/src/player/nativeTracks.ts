/** Embedded (in-stream) subtitle tracks of expo-video's player. */
import type { SubtitleTrack } from 'expo-video';

/**
 * Same embedded subtitle track? Reading `player.subtitleTrack` is cheap (the track expo-video last reported), but
 * setting it on iOS looks the track up with AVAsset's synchronous media-selection call, which holds the JS thread until
 * a loading stream's asset is ready (seconds for a transcode that is still starting): set it only when it changes.
 * iOS tells tracks apart by label + language; Android also by id.
 */
export function sameSubtitleTrack(a: SubtitleTrack | null | undefined, b: SubtitleTrack | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return (a.id ?? null) === (b.id ?? null) && a.language === b.language && a.label === b.label;
}
