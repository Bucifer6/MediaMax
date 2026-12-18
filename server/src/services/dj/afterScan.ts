/**
 * How long after the last scan that found new music DJ analysis is asked for. Every scan path (Scan all libraries,
 * folder watchers, Lidarr/arr webhooks, DVR) announces new items; watcher scans come in bursts while files are copied,
 * so one quiet minute gathers them into one analysis run.
 */
export const ANALYSE_AFTER_SCAN_DELAY_MS = 60_000;

/** After a library scan: start DJ analysis if new or changed tracks are waiting. Resolves whether it started it. */
export async function analyseAfterScan(pending: () => number, run: () => Promise<boolean>): Promise<boolean> {
  if (pending() <= 0) return false;
  await run();
  return true;
}

/**
 * A debounced analyseAfterScan: `poke()` on every scan that may have added music; once `delayMs` pass without another
 * poke, analysis is asked for if tracks are waiting. While `busy()` (the analysis task is running: tracks it has not
 * reached yet still count as waiting) it waits another `delayMs` and checks again, so one run is not followed by a
 * second for the same tracks. The timer never keeps the process alive; `stop()` drops it.
 */
export function analyseAfterScans(pending: () => number, run: () => Promise<boolean>, delayMs = ANALYSE_AFTER_SCAN_DELAY_MS,
  onError: (e: Error) => void = () => {}, busy: () => boolean = () => false): { poke(): void; stop(): void } {
  let timer: NodeJS.Timeout | null = null;
  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const poke = () => {
    stop();
    timer = setTimeout(() => {
      timer = null;
      if (busy()) poke();
      else analyseAfterScan(pending, run).catch(onError);
    }, delayMs);
    timer.unref?.();
  };
  return { poke, stop };
}
