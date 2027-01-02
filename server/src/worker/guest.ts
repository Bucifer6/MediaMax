/**
 * What a worker says about its computer (services/workers/protocol.ts GuestState): the server gives its films to others while somebody
 * needs that one for something else. This program knows two of these things itself: whether it is paused, and how much memory is free. The others come from the
 * icons of those who are signed in there (`report`), and from the program beside it (watch.ts). A worker by command has neither: it says "no" or "unknown" there.
 */
import { performance } from 'node:perf_hooks';
import { getKv, setKv } from '../services/settings.js';
import type { GuestState } from '../services/workers/protocol.js';
import { freeMemory } from '../util/freeMemory.js';
import { logger } from '../util/log.js';
import type { Load } from './load.js';
import type { WatchState } from './watch.js';

const log = logger('worker');

/**
 * lookMs: how often it looks at the free memory, and whether what was reported still holds. restMs: what changes all the time is said again only after so long.
 * inputMs: a computer is in use for so long after a key or the mouse, and after others had it busy. reportMs: how long a report of an icon counts. busyShare: others
 * have it busy when they have taken more than this part of the processor, over busyWindowMs. shareWindowMs: over so long goes what they leave, and that has
 * changed when it did by freeStep. (Tests change them.)
 */
export const guestTiming = { lookMs: 30_000, restMs: 5000, inputMs: 300_000, reportMs: 15_000, busyShare: 0.5, busyWindowMs: 60_000, shareWindowMs: 10_000, freeStep: 0.05 };
/** The free memory has changed when it did by this part of what was said last. */
const CHANGED = 1 / 4;
/** Where the worker keeps what somebody has chosen for this computer: in the settings of its own data folder. `is`: what that means, for the log. */
const KEPT = {
  paused: { key: 'workerPaused', is: 'this computer is paused' },
  onlyWhenUnused: { key: 'workerOnlyWhenUnused', is: 'this computer converts only when nobody uses it' },
};

/**
 * What an icon says of its session, every few seconds. `idleMs`: since the last key or the mouse. `remote`: somebody uses it over Remote Desktop. `going`: the
 * computer is about to sleep or to be shut down (nothing for the guest: whoever gets the report tells the program).
 */
export interface SessionReport { session: number; idleMs: number; fullScreen: boolean; locked: boolean; remote: boolean; going?: 'sleep' | 'shutdown' }

export class Guest {
  private now: GuestState;
  private toldAt = -Infinity;
  private waiting: ReturnType<typeof setTimeout> | undefined;
  private readonly looks: ReturnType<typeof setInterval>;
  /** The last report of each session, and when that came. Those that are too old are taken away. */
  private readonly reports = new Map<number, SessionReport & { at: number }>();
  /** What the program beside this one has said last. null: nobody knows. */
  private copy: WatchState | null = null;
  /** The computer runs on battery, by the last word of that program: that it has ended doesn't say that somebody has plugged the computer in. */
  private onBattery = false;
  /** What others have used and left of the processor, one time after the other. */
  private loads: (Load & { from: number; to: number })[] = [];
  /** Until when that was heard. null: the next word about it begins it. */
  private loadHeard: number | null = null;
  /** So long it counts as in use because of what others have taken. */
  private busyUntil = -Infinity;
  private why: Guest['busy'] = null;
  private overRemote: boolean | null = null;

  /** @param tell hears of every change, and of each word about what somebody has chosen, also when that changes nothing: it is the answer to it. */
  constructor(private readonly tell: (g: GuestState) => void) {
    this.now = { paused: getKv<boolean>(KEPT.paused.key, false), battery: false, inUse: false, onlyWhenUnused: getKv<boolean>(KEPT.onlyWhenUnused.key, false), fullScreen: false, free: null, freeMemory: freeMemory.bytes() };
    this.now = { ...this.now, ...this.signs() };
    this.looks = setInterval(() => this.look(), guestTiming.lookMs).unref();
  }

  get state(): GuestState {
    return this.now;
  }

  get paused(): boolean {
    return this.now.paused;
  }

  set paused(on: boolean) {
    this.keep('paused', on);
  }

  /** It is to convert only when nobody uses this computer. */
  get onlyWhenUnused(): boolean {
    return this.now.onlyWhenUnused;
  }

  set onlyWhenUnused(on: boolean) {
    this.keep('onlyWhenUnused', on);
  }

  /** Why this computer counts as in use. `programs`: others have its processor busy. `noReport`: nobody can tell that it isn't. null: it doesn't. */
  get busy(): 'input' | 'fullScreen' | 'programs' | 'noReport' | null {
    return this.why;
  }

  /** Somebody uses it over Remote Desktop, by the last icon that has said something. null: none has yet. */
  get remote(): boolean | null {
    return this.overRemote;
  }

  /** Neither its speed nor its line is to be tested now. (Being in use alone holds no test back: at setup somebody always is at the computer.) */
  get rests(): boolean {
    return this.now.paused || this.now.battery || this.now.fullScreen;
  }

  /** From the icon of one session. */
  report(r: SessionReport): void {
    this.reports.set(r.session, { ...r, at: performance.now() });
    this.judge();
  }

  /** What the program beside this one says, every 2 s. null: it is gone. */
  watched(s: WatchState | null): void {
    this.copy = s;
    if (s) this.onBattery = s.battery;
    else [this.loads, this.loadHeard] = [[], null];
    this.judge(s ? {} : { free: null });
  }

  /**
   * What others have used since the last call of this. null: nobody knows, as at the first call. (So it is to be called for the times that are left out, too.) Without the
   * program beside this one it is the same whatever is said: only that one knows what our own films use, and they would count as others' work.
   */
  load(l: Load | null): void {
    if (!this.copy) l = null;
    const { busyShare, busyWindowMs, inputMs, shareWindowMs, freeStep } = guestTiming;
    const at = performance.now();
    this.loads = this.loads.filter(({ to }) => to > at - busyWindowMs);
    if (l && this.loadHeard !== null) this.loads.push({ ...l, from: this.loadHeard, to: at });
    this.loadHeard = at;
    // (Of a time that nobody knows of it counts as if they had used nothing.)
    if (this.over(busyWindowMs, at, 'others').sum > busyShare * busyWindowMs) this.busyUntil = at + inputMs;
    const { sum, known } = this.over(shareWindowMs, at, 'free');
    const [before, free] = [this.now.free, known ? Math.round((sum / known) * 100) / 100 : null];
    // (0.6 less 0.55 is a little less than 0.05.)
    this.judge(free !== null && (before === null || Math.abs(free - before) > freeStep - 1e-9) ? { free } : {});
  }

  close(): void {
    clearInterval(this.looks);
    clearTimeout(this.waiting);
  }

  /** Its sum over the last `windowMs`, and how much of that time is known. */
  private over(windowMs: number, at: number, what: keyof Load): { sum: number; known: number } {
    let [sum, known] = [0, 0];
    for (const l of this.loads) {
      const ms = Math.max(0, l.to - Math.max(l.from, at - windowMs));
      sum += l[what] * ms;
      known += ms;
    }
    return { sum, known };
  }

  /** How this computer is used, by all that is known now. */
  private signs(): Pick<GuestState, 'battery' | 'inUse' | 'fullScreen'> {
    const at = performance.now();
    const { inputMs, reportMs } = guestTiming;
    for (const [session, r] of this.reports) if (at - r.at > reportMs) this.reports.delete(session);
    const reports = [...this.reports.values()];
    // (When no icon says anything any more nobody has said that it is over.)
    if (reports.length) this.overRemote = reports.some(({ remote }) => remote);
    // (Behind a lock nobody sees it.)
    const fullScreen = reports.some((r) => r.fullScreen && !r.locked);
    // (Whether a session is locked can be unknown.)
    const silent = this.copy ? this.copy.sessions.some(([id, locked]) => locked !== true && !this.reports.has(id)) : this.now.onlyWhenUnused;
    this.why = reports.some((r) => r.idleMs + at - r.at < inputMs) ? 'input' : fullScreen ? 'fullScreen' : at < this.busyUntil ? 'programs' : silent ? 'noReport' : null;
    return { battery: this.onBattery, inUse: this.why !== null, fullScreen };
  }

  /** Says what has changed: how the computer is used at once, `more` when its time has come. */
  private judge(more: Partial<Pick<GuestState, 'free' | 'freeMemory'>> = {}): void {
    const { battery, inUse, fullScreen } = this.now;
    const signs = this.signs();
    const atOnce = signs.battery !== battery || signs.inUse !== inUse || signs.fullScreen !== fullScreen;
    const later = (more.free !== undefined && more.free !== this.now.free) || more.freeMemory !== undefined;
    if (!atOnce && !later) return;
    this.now = { ...this.now, ...signs, ...more };
    if (atOnce) return this.say();
    this.waiting ??= setTimeout(() => this.say(), Math.max(0, this.toldAt + guestTiming.restMs - performance.now())).unref();
  }

  private look(): void {
    const [before, free] = [this.now.freeMemory, freeMemory.bytes()];
    this.judge(before === null || free === null || Math.abs(free - before) < before * CHANGED ? {} : { freeMemory: free });
  }

  private keep(what: keyof typeof KEPT, on: boolean): void {
    // (Stored first: what this program would have forgotten after a restart doesn't count before it either.)
    try {
      setKv(KEPT[what].key, on);
      this.now = { ...this.now, [what]: on };
      this.now = { ...this.now, ...this.signs() };
    } catch (e) {
      log.warn(`Whether ${KEPT[what].is} could not be stored, so it stays as it was: ${(e as Error).message}`);
    }
    this.say();
  }

  /** All of it, so nothing is left that has to wait. */
  private say(): void {
    clearTimeout(this.waiting);
    this.waiting = undefined;
    this.toldAt = performance.now();
    this.tell(this.now);
  }
}
