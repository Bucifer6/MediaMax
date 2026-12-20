/** Jellyfin apps: MediaSourceInfo and MediaStream DTOs (filled in with playback). */
import type { Item, MediaSource, PlaybackInfo } from '@mediamax/shared';

export function mediaSourceDto(_it: Item, _m: MediaSource, _play: null | { info: PlaybackInfo; token: string }): unknown {
  return {};
}
