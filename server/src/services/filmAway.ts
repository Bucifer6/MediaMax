/**
 * A film whose machine can't go on with it: the worker is gone, its card has failed, or another machine's header doesn't fit.
 * Whether the film waits for that machine, moves to the next one, or its player has to start again at the same place, goes by what
 * is in hand: the viewer shouldn't notice, and a player that starts again throws away what it has. Pure: the caller gathers the
 * facts, asks here again and again, and acts on the answer.
 */

/** Why its machine can't go on with a film. */
export type Gone =
  | 'away' // its worker is gone, and the run goes on there; or no run was at work there when it went, so none is lost
  | 'lost' // its worker is gone, and the run ended with that or was away for too long (lostMs); the worker may come back
  | 'left' // its worker said goodbye while a run was at work there, or was removed
  | 'failed' // its card failed
  | 'header'; // the machine tried next writes another header

export interface GoneView {
  why: Gone;
  /**
   * For how long its machine can't go on with it. (`lost`: since the worker went away, not since its run was lost. A film that had no
   * run at work then stays `away` however long this gets: lostMs is for runs.)
   */
  goneMs: number;
  /** The next machine: the film goes on there without a stop, or it may (its header is compared first); null: there is none. */
  next: 'yes' | 'compare' | null;
  /** What the player has plus the finished parts after it; Infinity: up to the film's end; null: unknown. */
  inHandMs: number | null;
  /** How long ago the player first asked for a part that isn't there; null: it hasn't. */
  missingMs: number | null;
}

export const goneLimits = {
  /** With less than this in hand a film moves. */
  moveMs: 15_000,
  /** When nobody knows what is in hand: so long after the player's first request for a missing part it moves, or starts again. */
  askedMs: 15_000,
  /**
   * For so long a worker that is gone is only waited for, unless the film goes on elsewhere without a stop: most drops are short.
   * And when nobody knows what is in hand, a machine whose header may not fit is tried so long after that first request.
   */
  waitMs: 5_000,
  /** A run whose worker has been away for so long is lost: the caller then says so (Gone). */
  lostMs: 60_000,
  /** With less than this the film in hand is used up: a player stops a little before the end of what it has. */
  usedUpMs: 1_000,
  /**
   * A worker that is there all the time and has lost so many runs of a film in a row, without a finished part in between, counts as gone for
   * that film (`lost`). One or two can be a program that was started again.
   */
  runsLostThere: 3,
};

export function whatNow(v: GoneView, l = goneLimits): 'wait' | 'move' | 'start-again' {
  const { why, goneMs, next, inHandMs, missingMs } = v;
  /** Less than `ms` in hand; unknown: the player has waited for a missing part for `waitedMs`. */
  const under = (ms: number, waitedMs: number) => (inHandMs !== null ? inHandMs < ms : missingMs !== null && missingMs >= waitedMs);
  if (inHandMs === Infinity) return 'wait';
  // Only a run that goes on is worth waiting for. (Or its worker, when no run was lost: it can be back before one is needed.)
  if (next === 'yes') return why !== 'away' || under(l.moveMs, l.askedMs) ? 'move' : 'wait';
  // The worker may be back in a moment, and to try another machine can end in a start again. (With `away` it also gives up the run there.)
  if ((why === 'away' || why === 'lost') && goneMs < l.waitMs) return 'wait';
  if (next === 'compare' && under(l.moveMs, l.waitMs)) return 'move';
  // (When nobody asks it is a film that was only prepared, or its player has enough.)
  if (missingMs !== null && under(l.usedUpMs, l.askedMs)) return 'start-again';
  return 'wait';
}
