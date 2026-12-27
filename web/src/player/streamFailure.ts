/**
 * A film's stream that failed for good (VideoPlayer.tsx): the film is over, another file is next, the same one again, or
 * there is an error to show. Pure, unit-tested in test/streamFailure.test.ts. Which file is next: fileFollow.ts.
 */
import { afterFailure } from './fileFollow';
import { PAST_END, type FatalCause } from './hlsRecovery';

/** `shown`: this file has shown a picture in this film. `gone`: see `fileGone`. 'end': the film is over where what is loaded ends (`watchEnd`). */
export function afterStreamFailure(o: FatalCause & { shown: boolean; gone?: boolean; canReconnect: () => boolean }): 'end' | 'file' | 'reconnect' | 'error' {
  if (o.status === PAST_END) return 'end';
  // The server asks for it, so it is no matter of the file, also before a picture.
  if (o.again) return o.canReconnect() ? 'reconnect' : 'error';
  return afterFailure({ shown: o.shown, decode: !!o.decode, gone: o.gone, canReconnect: o.canReconnect });
}

type Loaded = Pick<HTMLMediaElement, 'currentTime'> & { readonly buffered: Pick<TimeRanges, 'length' | 'start' | 'end'> };

/** hls.js jumps over a hole this long (seconds) in what is loaded. */
const HOLE = 1;

/** Where what is loaded from this place on ends (seconds of the stream); null: it isn't loaded. */
function loadedTo(v: Loaded, at: number): number | null {
  let end: number | null = null;
  for (let i = 0; i < v.buffered.length; i++) {
    const from = v.buffered.start(i) - HOLE;
    if (end === null ? at >= from && at <= v.buffered.end(i) : end >= from) end = v.buffered.end(i);
  }
  return end;
}

/** Whether the film is loaded from this place to its end, once nothing more will be. `reach`: see FatalCause. */
export function hasRest(v: Loaded, at: number, reach: number): boolean {
  const end = loadedTo(v, at);
  return end !== null && end >= reach - HOLE;
}

/** A picture that stands still this long with film left to play won't go on. */
const STUCK_MS = 10_000;

/**
 * Nothing more will be loaded (`reach`: see FatalCause): calls `onStop` when the picture has come to the end of what is. A
 * player doesn't say so itself, it waits for more. `over`: that is the end of the film; else the viewer went back to a part
 * with a gap after it, and the rest has to be asked for. `onStop` has to pause it or replace it; played again, it can come
 * to the end again. For as long as `current`.
 */
export function watchEnd(v: Loaded & { readonly paused: boolean }, reach: number, onStop: (over: boolean) => void, current: () => boolean, everyMs = 250): void {
  let last = -1;
  let still = 0;
  const iv = setInterval(() => {
    if (!current()) {
      clearInterval(iv);
      return;
    }
    const at = v.currentTime;
    still = !v.paused && at === last ? still + everyMs : 0;
    last = at;
    if (v.paused) return;
    const end = loadedTo(v, at) ?? at;
    // Sound and picture don't end at the same moment, so it can stop a little before the end.
    if (end - at > 0.1 && !(still > 0 && end - at < 1) && still < STUCK_MS) return;
    // Nothing loaded at all: a start past the end.
    onStop(!v.buffered.length || end >= reach - HOLE);
  }, everyMs);
}
