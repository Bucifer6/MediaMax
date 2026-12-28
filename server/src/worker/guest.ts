/**
 * What a worker says about its computer (services/workers/protocol.ts GuestState): the server gives its films to others while somebody
 * needs that one for something else. This program knows two of these things: whether it is paused, and how much memory is free.
 */
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { getKv, setKv } from '../services/settings.js';
import type { GuestState } from '../services/workers/protocol.js';
import { logger } from '../util/log.js';

const log = logger('worker');

/** lookMs: how often it looks at the free memory. restMs: what changes all the time is said again only after so long. (Tests change them.) */
export const guestTiming = { lookMs: 30_000, restMs: 5000 };
/** The free memory has changed when it did by this part of what was said last. */
const CHANGED = 1 / 4;
/** Where the worker keeps whether it is paused: in the settings of its own data folder. */
const PAUSED = 'workerPaused';

/** In bytes. macOS: null, for its figure leaves out what the system would give back at once. */
const freeMemory = () => (process.platform === 'darwin' ? null : os.freemem());

export class Guest {
  private now: GuestState = { paused: getKv<boolean>(PAUSED, false), battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: null, freeMemory: freeMemory() };
  private toldAt = -Infinity;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private readonly looks: ReturnType<typeof setInterval>;

  /** @param tell hears of every change, and of each word about the pause, also when that changes nothing: it is the answer to it. */
  constructor(private readonly tell: (g: GuestState) => void) {
    this.looks = setInterval(() => this.look(), guestTiming.lookMs).unref();
  }

  get state(): GuestState {
    return this.now;
  }

  get paused(): boolean {
    return this.now.paused;
  }

  set paused(on: boolean) {
    // (Stored first: what this program would have forgotten after a restart doesn't count before it either.)
    try {
      setKv(PAUSED, on);
      this.now = { ...this.now, paused: on };
    } catch (e) {
      log.warn(`Whether this computer is paused could not be stored, so it stays as it was: ${(e as Error).message}`);
    }
    this.say();
  }

  close(): void {
    clearInterval(this.looks);
    clearTimeout(this.waiting);
  }

  private look(): void {
    const [before, free] = [this.now.freeMemory, freeMemory()];
    if (before === null || free === null || Math.abs(free - before) < before * CHANGED) return;
    this.now = { ...this.now, freeMemory: free };
    this.waiting ??= setTimeout(() => this.say(), Math.max(0, this.toldAt + guestTiming.restMs - performance.now())).unref();
  }

  /** All of it, so nothing is left that has to wait. */
  private say(): void {
    clearTimeout(this.waiting);
    this.waiting = undefined;
    this.toldAt = performance.now();
    this.tell(this.now);
  }
}
