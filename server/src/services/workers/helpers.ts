/**
 * What is known of each computer that helps this server, answered at once and without asking it: whether somebody has chosen when it is to
 * help (stored), whether it takes films now, and whether it gets one only when nobody else does it comfortably.
 *
 * registry.ts, which knows the workers and their lines, needs this file as well. So nothing of it is called while the modules load.
 */
import type { ComputerState, UseIt } from '@mediamax/shared';
import { logger } from '../../util/log.js';
import { objectOr } from '../../util/misc.js';
import { computersRow, storeInRow } from './asking.js';
import { onWorkerChange, workerGuest, workerIds, workerOnline, workerPaired } from './registry.js';
import { installsUpdate } from './updates.js';

const log = logger('workers');

/* ----------------------------- what is chosen ---------------------------- */

/** By worker id, in the row that asking.ts reads and writes. Always in this shape: what a damaged row has instead isn't carried on. (A later version can have stored more for a computer, and it stays.) */
const stored = (): Record<string, { use?: unknown }> => Object.fromEntries(Object.entries(objectOr(computersRow().choices)).map(([id, choice]) => [id, objectOr(choice)]));

const USES: readonly unknown[] = ['auto', 'busy', 'never'] satisfies UseIt[];
export const isUse = (v: unknown): v is UseIt => USES.includes(v);

/** When a computer is to help, as somebody has chosen it. null: not chosen yet. */
export function useOf(id: string): UseIt | null {
  const use = stored()[id]?.use;
  return isUse(use) ? use : null;
}

/** Only the row, for who stores more than this in one go and calls lookForChanges once all of it is there. null: nothing is chosen for it any more. */
export function storeUse(id: string, use: UseIt | null): void {
  const choices = stored();
  if (!use && !choices[id]) return;
  if (use) choices[id] = { ...choices[id], use };
  else delete choices[id];
  storeInRow({ choices });
}

/** false: no such computer. */
export function setUse(id: string, use: UseIt): boolean {
  if (!workerPaired(id)) return false;
  storeUse(id, use);
  lookForChanges();
  return true;
}

/* --------------------------------- losses -------------------------------- */

/**
 * A computer that was lost so many times `withinMs` gets films only when nobody else does them comfortably, until `untilMs` have gone by
 * without another loss.
 */
export const lossLimits = { times: 3, withinMs: 3_600_000, untilMs: 3_600_000 };

/** By worker id: when its last losses were (performance.now), and what ends it when they were too many. Only in memory: a restart of the server is no loss. */
const losses = new Map<string, { at: number[]; often?: NodeJS.Timeout }>();

/** A computer's line has broken, and it hadn't said goodbye. (registry.ts, which says so here, tells of the change right after.) */
export function noteLoss(id: string): void {
  const { times, withinMs, untilMs } = lossLimits;
  const before = losses.get(id);
  const at = [...(before?.at ?? []), performance.now()].slice(-times);
  let often: NodeJS.Timeout | undefined;
  if (before?.often || (at.length === times && at[times - 1] - at[0] <= withinMs)) {
    clearTimeout(before?.often);
    often = setTimeout(() => {
      losses.delete(id);
      lookForChanges();
    }, untilMs).unref();
  }
  losses.set(id, { at, often });
}

/** A computer was removed. (registry.ts, which has also taken away what was chosen for it, tells of the change.) */
export function forgetLosses(id: string): void {
  clearTimeout(losses.get(id)?.often);
  losses.delete(id);
}

/* ------------------------------ how it is now ----------------------------- */

export interface HelperNow {
  use: UseIt | null;
  reachable: boolean;
  /** It is there and isn't about to go for its update, and nothing at that computer speaks against a new film (speaksAgainst). Whether it is to help at all is `use`. */
  takesNew: boolean;
  /** Why it gets a film only when nobody else does it comfortably: the first of these that holds. null: it needn't wait for that. */
  onlyWhenBusy: 'lostOften' | 'fullScreen' | 'chosen' | null;
  /** The share of its processor that other programs leave for films. 1 also when that isn't known. */
  free: number;
  /** In bytes; null: not known. */
  freeMemory: number | null;
}

/**
 * What at a computer speaks against a new film there: the first of these that holds. null: nothing. (An older worker says nothing about its computer:
 * it takes films.) Who chooses a machine goes by it (`takesNew`), and so do the pages (registry.ts stateOf).
 */
export function speaksAgainst(id: string): Extract<ComputerState, 'paused' | 'battery' | 'inUse'> | null {
  const guest = workerGuest(id);
  if (guest?.paused) return 'paused';
  if (guest?.battery) return 'battery';
  return guest?.inUse && guest.onlyWhenUnused ? 'inUse' : null;
}

export function helperNow(id: string): HelperNow {
  const use = useOf(id);
  const reachable = workerOnline(id);
  const guest = workerGuest(id);
  return {
    use, reachable,
    takesNew: reachable && !installsUpdate(id) && speaksAgainst(id) === null,
    onlyWhenBusy: losses.get(id)?.often ? 'lostOften' : guest?.fullScreen ? 'fullScreen' : use === 'busy' ? 'chosen' : null,
    free: guest?.free ?? 1, freeMemory: guest?.freeMemory ?? null,
  };
}

/** The computers for which somebody has chosen that they are to help, whether they are there or not. */
export const chosenToHelp = (): string[] => Object.keys(stored()).filter((id) => {
  const use = useOf(id);
  return use === 'auto' || use === 'busy';
});

/** The computers that may help in Basic mode: somebody has chosen that, and they can be reached. (One that is away isn't among them, also while it still has films.) */
export const helpers = (): string[] => chosenToHelp().filter(workerOnline);

/* --------------------------------- changes -------------------------------- */

const listeners = new Set<() => void>();
/** What they have been told of. null: nobody has asked to hear anything yet. */
let told: string | null = null;

/** What is known of the computers, but for what changes all the time. (Of one that was only paired there is nothing to say yet.) */
const known = () => JSON.stringify(workerIds().flatMap((id) => {
  const { free: _free, freeMemory: _freeMemory, ...now } = helperNow(id);
  return now.use || now.reachable || now.onlyWhenBusy ? [{ id, ...now }] : [];
}));

/**
 * Hear when something in `helperNow` has changed for any computer, but not of its free share and memory. So `helpers` and `chosenToHelp` answer
 * the same until then. Call what this answers to hear no more.
 */
export function onHelperChange(fn: () => void): () => void {
  if (told === null) {
    told = known();
    onWorkerChange(lookForChanges);
  }
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** What goes wrong when one of them hears it is its own affair: the others hear it as well. */
export function lookForChanges(): void {
  if (told === null) return;
  const now = known();
  if (now === told) return;
  told = now;
  for (const hear of listeners) {
    try {
      hear();
    } catch (e) {
      log.warn(`Something about a computer that helps has changed, and what goes by that could not follow: ${(e as Error).message}`);
    }
  }
}
