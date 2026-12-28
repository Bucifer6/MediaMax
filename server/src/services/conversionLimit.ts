/**
 * What this server converts itself, and whether there is room for one more: the limit in the settings (transcoding.maxConcurrent) counts that
 * alone, wherever it is asked for. What another computer converts doesn't count, but for muted previews: they count wherever they are made.
 */
import { filmsHere, type Leaving } from './gpuSelect.js';
import { getSettings } from './settings.js';

/** `except`: without what only these sessions use. `film`: without this one. */
type Count = (except?: Set<string>, film?: object) => number;
const otherEncoders = new Map<string, Count>();

/**
 * Whatever converts something here and isn't a film with a place of its own (gpuSelect.ts jobLoad) says how many it has at work: play sessions
 * (playback.ts), converted downloads (routes/playback.ts), DLNA and Play To (renderers) and live re-encodes (livetv.ts).
 */
export function countEncoders(kind: string, count: Count): void {
  otherEncoders.set(kind, count);
}

/** Everything that this server converts now, a film once whatever the number of its qualities. */
export function conversionsHere(leaving: Leaving = {}): number {
  const { sessions, film } = leaving;
  return [...otherEncoders.values()].reduce((n, count) => n + count(sessions, film), filmsHere(leaving).size);
}

export const roomHere = (leaving?: Leaving): boolean => conversionsHere(leaving) < getSettings().transcoding.maxConcurrent;

/** The starts that have a place here but no picture yet, which takes a channel seconds: the sessions that each of them ends when it has one. */
const starting = new Set<Set<string>>();

/** A start has a place here from now on, and ends these sessions later. To be called back when it has done so, or has failed. */
export function takesOver(sessions: Set<string>): () => void {
  starting.add(sessions);
  return () => void starting.delete(sessions);
}

/**
 * Whether something that counts here ends with a start. Then the start isn't refused, also when there is no room below the limit: the server can
 * stand above it, and this one adds nothing. Each place is given away once: what these sessions free is no longer there for this start as far
 * as others, which end them too, have it already. (`leaving.kept`: one of them doesn't count any more, since it has ended or all of its film is
 * made, but its place is still the device's.)
 */
export function freesPlace(leaving: Leaving): boolean {
  const given = [...starting].filter((ids) => [...ids].some((id) => leaving.sessions?.has(id))).length;
  return conversionsHere(leaving) + given < conversionsHere() + (leaving.kept ? 1 : 0);
}
