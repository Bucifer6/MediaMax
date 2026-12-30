/**
 * One request at a time about something that an admin page shows, like another computer that helps convert films: what is asked for while
 * one is on its way isn't sent, also not later. `show`: what is on its way now, null when nothing is.
 *
 * `mayWait`: whether this may wait behind that one all the same. Then the last of its kind is sent as soon as that one has ended, however it did, and is
 * shown at once. It is for choices: with the arrow keys on a closed select each step on the way to the one that somebody wants is a choice too.
 *
 * One that never ended would lock its card for good, so whoever sends it has to give up on it: `requestWithin` does, on the web and in the
 * phone app.
 * (Test: web/test/computerCards.test.ts.)
 *
 * The canonical copy lives in shared/src/oneAtATime.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin. (So it imports nothing.)
 */
export function oneAtATime<T>(show: (onItsWay: T | null) => void, mayWait: (what: T, onItsWay: T) => boolean = () => false): (what: T, request: () => Promise<void>) => Promise<void> {
  interface One { what: T; request: () => Promise<void> }
  let onItsWay: One | null = null;
  let next: One | null = null;
  const send = async (one: One): Promise<void> => {
    onItsWay = one;
    show(one.what);
    try {
      await one.request();
    } finally {
      const then = next;
      onItsWay = next = null;
      if (then) await send(then);
      else show(null);
    }
  };
  return async (what, request) => {
    if (!onItsWay) return send({ what, request });
    if (!mayWait(what, onItsWay.what)) return;
    next = { what, request };
    show(what);
  };
}
