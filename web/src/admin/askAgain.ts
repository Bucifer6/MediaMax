/**
 * An admin page that shows something of the server which changes by itself asks for it again and again while it is open. An
 * answer can be late: it never replaces that to a later question, nor what the server has said meanwhile in another way
 * (`newest`: the report of a detection that has just ended). A question that fails changes nothing of what is shown; a page that is to say so
 * hears of it (`failing`).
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

/**
 * What the page shows of an answer about the server's own hardware. One without a report leaves the last report where it is: a server on
 * which another card is saved throws its report away and tests again, and what the admin has just chosen from would be gone until then.
 * All the rest of the answer counts.
 */
export function withReport<T extends { report: object | null }>(shown: T, answer: T): T {
  return answer.report ? answer : { ...answer, report: shown.report };
}

/** `failing`: a question has failed, and so many have since the last answer. One that is older than what is shown doesn't count. */
export function askAgain<T>(ask: () => Promise<T>, show: (answer: T) => void, everyMs: number, failing?: (times: number, error: unknown) => void): AskAgain<T> {
  /** The questions are numbered: the last one so far, and the one whose answer is shown. */
  let last = 0;
  let shown = 0;
  let failed = 0;
  const take = (question: number, answer: T) => {
    if (question < shown) return;
    shown = question;
    failed = 0;
    show(answer);
  };
  const again = () => {
    const question = ++last;
    ask().then((answer) => take(question, answer), (error) => {
      if (question > shown) failing?.(++failed, error);
    });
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
