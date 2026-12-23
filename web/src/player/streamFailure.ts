/**
 * A film's stream that failed for good (VideoPlayer.tsx): the film is over, another file is next, the same one again, or
 * there is an error to show. Pure, unit-tested in test/streamFailure.test.ts. Which file is next: fileFollow.ts.
 */
import { afterFailure } from './fileFollow';
import { PAST_END, type FatalCause } from './hlsRecovery';

/** `shown`: this file has shown a picture in this film. 'end': the film is over where what is loaded ends (`watchEnd`). */
export function afterStreamFailure(o: FatalCause & { shown: boolean; canReconnect: () => boolean }): 'end' | 'file' | 'reconnect' | 'error' {
  return o.status === PAST_END ? 'end' : afterFailure({ shown: o.shown, decode: !!o.decode, canReconnect: o.canReconnect });
}

type Loaded = Pick<HTMLMediaElement, 'currentTime'> & { readonly buffered: Pick<TimeRanges, 'length' | 'start' | 'end'> };

/** Whether this place (seconds) of the stream is loaded. */
export function isBuffered(v: Loaded, at: number): boolean {
  for (let i = 0; i < v.buffered.length; i++) if (at >= v.buffered.start(i) && at <= v.buffered.end(i)) return true;
  return false;
}

/** A picture that stands still this long with film left to play won't go on. */
const STUCK_MS = 10_000;

/**
 * Nothing more will be loaded: calls `onEnd` when the picture has come to the end of what is. A player doesn't say so
 * itself, it waits for more. `onEnd` has to pause it; played again, it can come to the end again. For as long as `current`.
 */
export function watchEnd(v: Loaded & { readonly paused: boolean }, onEnd: () => void, current: () => boolean, everyMs = 250): void {
  let last = -1;
  let still = 0;
  const iv = setInterval(() => {
    if (!current()) {
      clearInterval(iv);
      return;
    }
    still = !v.paused && v.currentTime === last ? still + everyMs : 0;
    last = v.currentTime;
    if (v.paused) return;
    const left = v.buffered.length ? v.buffered.end(v.buffered.length - 1) - v.currentTime : 0;
    // Sound and picture don't end at the same moment, so it can stop a little before the end.
    if (left <= 0.1 || (still > 0 && left < 1) || still >= STUCK_MS) onEnd();
  }, everyMs);
}
