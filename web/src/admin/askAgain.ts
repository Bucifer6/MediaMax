/**
 * An admin page that shows something of the server which changes by itself asks for it again and again while it is open. An
 * answer can be late: it never replaces that to a later question, nor what the server has said meanwhile in another way
 * (`newest`: the report of a detection that has just ended). A question that fails changes nothing.
 * (Tests: web/test/askAgain.test.ts, apps/mobile/tests/ask-again.test.mjs.)
 *
 * The canonical copy lives in shared/src/askAgain.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin.
 */
export interface AskAgain<T> {
  /** Ask now as well. */
  again(): void;
  /** This is newer than the answer to everything that has been asked for so far. */
  newest(answer: T): void;
  /** The page is closed: nothing more is asked for or shown. */
  stop(): void;
}

export function askAgain<T>(ask: () => Promise<T>, show: (answer: T) => void, everyMs: number): AskAgain<T> {
  /** The questions are numbered: the last one so far, and the one whose answer is shown. */
  let last = 0;
  let shown = 0;
  const take = (question: number, answer: T) => {
    if (question < shown) return;
    shown = question;
    show(answer);
  };
  const again = () => {
    const question = ++last;
    ask().then((answer) => take(question, answer), () => {});
  };
  again();
  const timer = setInterval(again, everyMs);
  return {
    again,
    newest: (answer) => take(++last, answer),
    stop: () => {
      clearInterval(timer);
      shown = Infinity;
    },
  };
}
