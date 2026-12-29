/**
 * How often a player asks for a subtitle that the server is still reading. A track inside the film is read along with it:
 * the player shows what is there now and asks again until it has it all, instead of waiting minutes for a long file to be
 * read to the end. (Tests: web/test/subtitlePoll.test.ts, apps/mobile/tests/subtitle-load.test.mjs.)
 *
 * The canonical copy lives in shared/src/subtitlePoll.ts; `node scripts/sync-types.mjs` copies it verbatim to
 * web/src/player and apps/mobile/src/player.
 */
const FIRST_WAIT_MS = 2000;
const LONGEST_WAIT_MS = 10_000;
/** After a skip. Presses in a row count as one: the server reads from two places at most, so not from where each one passed. */
const SKIP_WAIT_MS = 500;

export interface SubtitlePoll {
  /** The viewer skipped to another place in the film. */
  moved(): void;
  stop(): void;
}

/** `ask`: one request, with the place where the viewer is by then. It handles its own errors, and says whether there is more to come. */
export function pollSubtitle(ask: () => Promise<boolean>): SubtitlePoll {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = FIRST_WAIT_MS;
  let asking = false;
  let skipped = false;
  const again = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(round, ms);
  };
  const round = async () => {
    asking = true;
    skipped = false;
    const more = await ask();
    asking = false;
    if (!more) alive = false;
    if (!alive) return;
    if (skipped) return again(SKIP_WAIT_MS);
    again(wait);
    wait = Math.min(LONGEST_WAIT_MS, wait * 1.5);
  };
  void round();
  return {
    moved() {
      if (!alive) return;
      wait = FIRST_WAIT_MS;
      skipped = true;
      if (!asking) again(SKIP_WAIT_MS);
    },
    stop() {
      alive = false;
      clearTimeout(timer);
    },
  };
}
