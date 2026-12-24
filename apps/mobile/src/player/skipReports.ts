/**
 * How often a player tells the server that the viewer skips (ProgressReport.seeked): at once, since the server plans with
 * it before the player has got there, then at most once in SKIP_REPORT_MS for as long as they go on, and always the last
 * place. (Tests: web/test/skipReports.test.ts, apps/mobile/tests/skip-reports.test.mjs.)
 *
 * The canonical copy lives in shared/src/skipReports.ts; `node scripts/sync-types.mjs` copies it verbatim to
 * web/src/player and apps/mobile/src/player.
 */
export const SKIP_REPORT_MS = 500;

export function skipReports() {
  let waiting: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const send = () => {
    const report = waiting;
    waiting = null;
    timer = report && setTimeout(send, SKIP_REPORT_MS);
    report?.();
  };
  return {
    /** The viewer skips. `report` tells the server, in place of one that still waits. */
    skipped(report: () => void) {
      waiting = report;
      if (!timer) send();
    },
    /** Another stream takes over: the one that waits says nothing about that. */
    cancel() {
      waiting = null;
    },
  };
}
