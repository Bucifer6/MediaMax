/**
 * What Server settings → Transcoding → Other computers goes by. (Without React, so that a test can load it: web/test/computerCards.test.ts.)
 */
import type { TranscodeWorkerInfo } from '@mediamax/shared';

type Elsewhere = Pick<TranscodeWorkerInfo, 'id' | 'name' | 'online' | 'report'>;
const elsewhere = (computers: Elsewhere[]) => JSON.stringify(computers.map(({ id, name, online, report }) => [id, name, online, report]));

/**
 * Whether what the rest of the settings page shows of the computers is another than before. Only then it is told of them: that draws the whole page
 * again, also a field in which something is just being typed, and there is an answer every few seconds. `before` null: this is the first one.
 */
export const changedElsewhere = (before: Elsewhere[] | null, now: Elsewhere[]): boolean => !before || elsewhere(now) !== elsewhere(before);

/**
 * One request at a time: what is asked for while one is on its way isn't sent, also not later. `show`: what is on its way now, null when nothing is.
 * (Every request comes to an end: `api.admin` gives up on those about computers that nobody answers.)
 */
export function oneAtATime<T>(show: (onItsWay: T | null) => void): (what: T, request: () => Promise<void>) => Promise<void> {
  let waiting = false;
  return async (what, request) => {
    if (waiting) return;
    waiting = true;
    show(what);
    try {
      await request();
    } finally {
      waiting = false;
      show(null);
    }
  };
}
