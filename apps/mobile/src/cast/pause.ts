/**
 * A paused Chromecast and a skip that needs a new stream (used by VideoPlayerScreen; tests: tests/cast-pause.test.mjs).
 *
 * A load starts to play unless it says otherwise, and until the receiver has the new stream, Play and Pause reach only
 * the one before it. So what was asked for last is remembered here, and holds for the new stream too.
 */
import type { MediaLoadRequest, RemoteMediaClient } from 'react-native-google-cast';
import type { SyncPlayRoom } from '@/api/types';

type Receiver = Pick<RemoteMediaClient, 'loadMedia' | 'play' | 'pause'>;
type Room = Pick<SyncPlayRoom, 'state' | 'waiting'>;

export function castPause() {
  let paused = false;
  /** Streams asked for so far. The last one is on its way while `coming`. */
  let streams = 0;
  let coming = false;
  return {
    /** Play or Pause: pressed here, or by someone in the room. */
    asked(pause: boolean) {
      paused = pause;
    },
    /** The receiver's own word: its remote plays and pauses too. While a stream is on its way it speaks of the one before. */
    said(state: string | null) {
      if (!coming && (state === 'playing' || state === 'paused')) paused = state === 'paused';
    },
    /**
     * A new stream is asked for. With `keep` (a skip) a pause stays, the watch-together room's too; without, it plays.
     * Returns how to load it, which answers whether it came up paused.
     */
    streamAsked(keep: boolean) {
      const mine = ++streams;
      coming = true;
      if (!keep) paused = false;
      return async (client: Receiver, request: Omit<MediaLoadRequest, 'autoplay'>, room: () => Room | null): Promise<boolean> => {
        const held = () => {
          const r = keep ? room() : null;
          return paused || (!!r && (r.state !== 'playing' || !!r.waiting));
        };
        const before = held();
        await client.loadMedia({ ...request, autoplay: !before });
        if (mine !== streams) return false; // the next one is on its way
        coming = false;
        const now = (paused = held());
        if (now !== before) void (now ? client.pause() : client.play()).catch(() => undefined);
        return now;
      };
    },
  };
}
