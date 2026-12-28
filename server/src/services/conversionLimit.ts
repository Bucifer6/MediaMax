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

/**
 * Whether something that counts here ends with a start. Then the start isn't refused, also when there is no room below the limit: the server can
 * stand above it, and this one adds nothing.
 */
export const freesPlace = (leaving: Leaving): boolean => conversionsHere(leaving) < conversionsHere();
