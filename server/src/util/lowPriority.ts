import os from 'node:os';
import type { ChildProcess } from 'node:child_process';

/**
 * Drop a background child process (thumbnails, trickplay, intro fingerprints …) to the lowest CPU priority
 * (nice 19 on Linux/macOS, IDLE class on Windows), so it only uses CPU time nothing else wants and never slows
 * playback, transcodes or the web UI. Best effort: failures (process already gone, no permission) are ignored.
 */
export function lowPriority<T extends ChildProcess>(p: T): T {
  try {
    if (p.pid) os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW);
  } catch { /* ignore */ }
  return p;
}

/**
 * Let a worker's converter run below normal priority (nice 10 on Linux/macOS, BELOW_NORMAL class on Windows): the programs of
 * whoever sits at that computer come first. Never raised: one that has a lower priority already, as its worker was started, keeps it.
 * On Windows the worker raises itself to normal before it starts any (worker/main.ts raiseToNormal), so there they get below normal,
 * however low the worker was started. Best effort, as above.
 */
export function belowNormal<T extends ChildProcess>(p: T): T {
  const { PRIORITY_BELOW_NORMAL } = os.constants.priority;
  try {
    if (p.pid && os.getPriority(p.pid) < PRIORITY_BELOW_NORMAL) os.setPriority(p.pid, PRIORITY_BELOW_NORMAL);
  } catch { /* ignore */ }
  return p;
}
