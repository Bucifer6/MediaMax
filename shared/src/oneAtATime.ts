/**
 * One request at a time about something that an admin page shows, like another computer that helps convert films: what is asked for while
 * one is on its way isn't sent, also not later. `show`: what is on its way now, null when nothing is.
 *
 * One that never ended would lock its card for good, so whoever sends it has to give up on it: `api.admin` does on the web, `inTime` in the
 * phone app.
 * (Test: web/test/computerCards.test.ts.)
 *
 * The canonical copy lives in shared/src/oneAtATime.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin. (So it imports nothing.)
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
