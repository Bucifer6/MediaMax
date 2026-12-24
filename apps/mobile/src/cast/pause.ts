/**
 * A paused Chromecast and a skip that needs a new stream (used by the web player and the app; tests:
 * apps/mobile/tests/cast-pause.test.mjs, web/test/castPause.test.ts).
 *
 * A load starts to play unless it says otherwise, and until the receiver has the new stream, Play and Pause reach only
 * the one before it. So what was asked for last is remembered here, and holds for the new stream too.
 *
 * The canonical copy lives in shared/src/castPause.ts; `node scripts/sync-types.mjs` copies it verbatim to
 * web/src/player/castPause.ts and apps/mobile/src/cast/pause.ts.
 */

/** What a player's Cast library does here; `L` is what it wants for a load, beside `autoplay`. */
interface Receiver<L> {
  loadMedia(load: L & { autoplay: boolean }): Promise<unknown>;
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
}
interface Room {
  state: 'playing' | 'paused';
  waiting?: boolean;
}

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
      return async <L extends object>(client: Receiver<L>, load: L, room: () => Room | null): Promise<boolean> => {
        const held = () => {
          const r = keep ? room() : null;
          return paused || (!!r && (r.state !== 'playing' || !!r.waiting));
        };
        const before = held();
        await client.loadMedia({ ...load, autoplay: !before });
        if (mine !== streams) return false; // the next one is on its way
        coming = false;
        const now = (paused = held());
        if (now !== before) void (now ? client.pause() : client.play()).catch(() => undefined);
        return now;
      };
    },
  };
}
