// Playlist transfer: long loops (reading an export file, indexing the library, matching songs) give the event loop a
// turn by time, not by a count of rows: one row can cost from microseconds to a few milliseconds (a hostile title is
// cut to 500 characters, but it is still read), so a fixed count can't bound how long the server is held up.

/** Work done between two turns of the event loop. */
export const SLICE_MS = 10;

let longest = 0;

export interface Pacer {
  /** True once this slice has run for SLICE_MS. Cheap: call it after every row. */
  due(): boolean;
  /** A turn of the event loop (setImmediate), then a new slice. */
  pause(): Promise<void>;
}

/** A pacer for one loop; `if (p.due()) await p.pause();` after each unit of work. */
export function pacer(): Pacer {
  let start = performance.now();
  return {
    due: () => performance.now() - start >= SLICE_MS,
    async pause() {
      const ran = performance.now() - start;
      if (ran > longest) longest = ran;
      await new Promise<void>((r) => setImmediate(r));
      start = performance.now();
    },
  };
}

/** Tests: the longest slice any pacer ran before pausing since the last reset (ms). */
export const _longestSlice = (): number => longest;
export const _resetLongestSlice = (): void => void (longest = 0);
