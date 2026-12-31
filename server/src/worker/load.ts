/**
 * How much of its processor a worker's computer has to spare, worked out from what has been used of it between two samples. The server gives it films by that
 * (services/workers/protocol.ts GuestState.free).
 */
import { fraction, othersPart } from '../services/speedTest.js';

/**
 * All that has been used up to one moment. `at`: that moment, by performance.now(). `busyMs`, `threads`: of the whole processor (services/speedTest.ts cpuTimes).
 * `ownMs`: this program's own part (process.cpuUsage). `films`: that of each converter that is at work, by its process id (watch.ts WatchState.cpu).
 */
export interface LoadSample { at: number; busyMs: number; threads: number; ownMs: number; films: ReadonlyMap<number, number> }
/**
 * Parts of the processor, from 0 to 1. `others`: what other programs use, so without any film of ours. `free`: what is left for films. What a film on a graphics card
 * uses of the processor isn't free; what one on the processor uses is, for the server counts those films itself.
 */
export interface Load { others: number; free: number }

/** The times of the films aren't taken in the same moment as the sample, so theirs can seem so much more than the whole processor could do. */
const ROOM = 1.1;

/**
 * null: these two say nothing, so they are left out. One of our converters has ended between them, and nobody knows what it still used, or its process id is another
 * program's by now. Or our films have more time than there was between them: then one was at work before the first, which doesn't name it, as when watch.ts has just
 * started its program anew. (A speed test isn't known here and would look like others' work: whoever takes the samples leaves those out during which one runs.)
 */
export function loadBetween(a: LoadSample, b: LoadSample, onCard: (pid: number) => boolean): Load | null {
  const all = (b.at - a.at) * b.threads;
  if (!(all > 0)) return null;
  for (const [pid, ms] of a.films) if (!((b.films.get(pid) ?? -1) >= ms)) return null;
  let [films, onCards] = [0, 0];
  for (const [pid, ms] of b.films) {
    const its = ms - (a.films.get(pid) ?? 0);
    films += its;
    if (onCard(pid)) onCards += its;
  }
  if (films > all * ROOM) return null;
  const others = othersPart(all, b.busyMs - a.busyMs, b.ownMs - a.ownMs, films);
  return { others, free: fraction(1 - others - onCards / all) };
}
