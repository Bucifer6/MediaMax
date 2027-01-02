/**
 * What the web and the phone app both go by when another computer asks to help convert films, or is to be added.
 * (Test: web/test/computerCards.test.ts.)
 *
 * The canonical copy lives in shared/src/askToHelp.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin. (So it imports nothing.)
 */

/** So long after the cards of those that ask have changed nothing on them can be pressed (start): longer than a double click or tap takes, or a hand that is already on its way. */
export const STILL_MS = 1000;

/** The code of an error with which the server says that it has no such request any more. */
export const requestIsGone = (code: string): boolean => code === 'request_gone' || code === 'request_unknown';
/** One that says that a request can't be answered any more: somebody else has answered it, or the computer has gone. */
export const requestIsOver = (code: string): boolean => requestIsGone(code) || code === 'request_approved';

/** Where Vibe Worker is, when the server doesn't know a download: it isn't allowed to look for one, or hasn't found one. */
export const RELEASES_URL = 'https://github.com/Bucifer6/MediaMax/releases';
