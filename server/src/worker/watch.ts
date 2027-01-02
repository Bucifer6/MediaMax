/**
 * The program beside a worker that does what Node can't do on Windows: VibeWorkerTray.exe --watch (packaging/windows-worker/VibeWorkerTray.cs, which lists the words
 * that go both ways, a line each). It keeps the computer awake, tells when that goes to sleep, wakes up or is shut down, and says how it is used. The worker runs
 * without it as well: then the computer sleeps by its power plan, and nothing is known of its battery or of what other programs use.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { logger } from '../util/log.js';
import { objectOr } from '../util/misc.js';
import type { WorkerRun } from './main.js';

const log = logger('worker');

/**
 * `awake`: it is being kept awake. `cpu`: the processor time so far of each converter that it was told of (Watch.films) and that is still there. `sessions`: those that
 * somebody uses, and whether they are locked; null: that isn't known.
 */
export interface WatchState { battery: boolean; awake: boolean; cpu: [pid: number, ms: number][]; sessions: [id: number, locked: boolean | null][] }

/**
 * answerMs: how long Windows is held up before sleep and shutdown; it doesn't wait much longer by itself. againMs: how long after its end the program is started again,
 * the last one from then on. stillMs: how long a film that stands still keeps the computer awake. afterMs: how long the last film does after its end. (Tests may change them.)
 */
export const watchTiming = { answerMs: 1500, againMs: [5000, 10_000, 20_000, 60_000], stillMs: 1_800_000, afterMs: 120_000 };

const PROGRAM = 'VibeWorkerTray.exe';
/** Starts the program. null: there is none, for it is only for Windows. (A worker by command has none either, and makes no Watch.) */
export const watchSpawn: { run(): ChildProcess | null } = {
  run: () => (process.platform === 'win32' ? spawn(path.join(path.dirname(process.execPath), PROGRAM), ['--watch'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }) : null),
};

/**
 * Whether a film counts here, so that the computer isn't to go to sleep. A converter that is far ahead rests again and again, and its film counts; one that stands still
 * for long has a viewer who has paused. `lastEndedAt`: when the last run ended. That and `now` by performance.now(), as WorkerRun has it.
 */
export function keepsAwake(runs: WorkerRun[], lastEndedAt: number | null, now: number): boolean {
  return runs.some(({ stillSince }) => stillSince === null || now - stillSince < watchTiming.stillMs) || (lastEndedAt !== null && now - lastEndedAt < watchTiming.afterMs);
}

/** What the program says. Its hello says more, which nobody needs here. */
type Word = ({ type: 'state'; ends?: boolean } & WatchState) | { type: 'hello'; sleepAfterS: number | null; person?: boolean } | { type: 'sleep' | 'wake' | 'shutdown' | 'quit' } | { type: 'error'; what: string; code: number };

/** The program, started again whenever it ends, and all that it says. */
export class Watch {
  private copy: ChildProcess | null = null;
  private startedAt = 0;
  /** How often it has ended soon after its start. */
  private losses = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  private closed = false;
  private keeps = false;
  private pids = '';
  private sleepAfter: number | null = null;
  private hasPerson: boolean | null = null;
  private endsNow = false;

  /**
   * `state`: every 2 s; null: the program is gone, or couldn't be started, so nothing is known until the next one. (Before the first word it is the same.) `sleep`,
   * `shutdown`: Windows is held up until that is done, for `answerMs` at most. `quit`: the setup program wants the worker to end. None is called before this has returned.
   */
  constructor(private readonly on: { state(s: WatchState | null): void; sleep(): Promise<void>; wake(): void; shutdown(): Promise<void>; quit(): void }) {
    this.start();
  }

  /** Whether the computer is to be kept awake. */
  awake(on: boolean): void {
    if (on === this.keeps) return;
    this.keeps = on;
    this.tell(`awake ${on ? 1 : 0}`);
  }

  /** The converters whose processor time is wanted. */
  films(pids: number[]): void {
    const now = pids.join(',');
    if (now === this.pids) return;
    this.pids = now;
    this.tell(`films ${now}`);
  }

  /** After how many seconds without use Windows puts this computer to sleep, on mains power. 0: never; null: that isn't known. */
  get sleepAfterS(): number | null {
    return this.sleepAfter;
  }

  /** Whether setup knows who set this computer up. null: that hasn't been said. */
  get person(): boolean | null {
    return this.hasPerson;
  }

  /** Whether Windows is just ending the session of this program. */
  get ends(): boolean {
    return this.endsNow;
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.again);
    // (It ends with its input.)
    this.copy?.stdin?.end();
  }

  private start(): void {
    this.startedAt = performance.now();
    let p: ChildProcess | null;
    try {
      p = watchSpawn.run();
    } catch (e) {
      // (Not at once: whoever makes this one doesn't have it yet.)
      return queueMicrotask(() => this.gone((e as Error).message));
    }
    if (!p) return;
    this.copy = p;
    let why: string | null = null;
    // (One that couldn't be started has no process id, and there may be no 'close' of it either.)
    p.once('error', (e) => {
      why = e.message;
      if (p.pid === undefined) this.gone(why, p);
    });
    // (Not at 'exit': its last words can still be on their way then.)
    p.once('close', (code, signal) => this.gone(why ?? `it has ended with ${signal ?? code}`, p));
    // (It can be gone by the time a word gets there.)
    p.stdin?.on('error', () => {});
    if (p.stdout) createInterface({ input: p.stdout }).on('line', (line) => this.hear(p, line));
    // (Another one before it may have been told, not this one.)
    if (this.keeps) this.tell('awake 1');
    if (this.pids) this.tell(`films ${this.pids}`);
  }

  /** @param p this one; without it none was started. */
  private gone(why: string, p: ChildProcess | null = null): void {
    if (this.closed || this.copy !== p) return;
    this.copy = null;
    this.endsNow = false;
    const { againMs } = watchTiming;
    if (performance.now() - this.startedAt > againMs.at(-1)!) this.losses = 0;
    if (!this.losses) log.warn(`${PROGRAM} isn't running (${why}). Until it is, this computer can go to sleep in the middle of a film, and it isn't known what other programs use. It is started again from time to time.`);
    this.again = setTimeout(() => this.start(), againMs[Math.min(this.losses++, againMs.length - 1)]).unref();
    this.on.state(null);
  }

  private tell(line: string, p = this.copy): void {
    if (p?.stdin?.writable) p.stdin.write(`${line}\n`);
  }

  private hear(p: ChildProcess, line: string): void {
    if (this.closed) return;
    let word: Word;
    try {
      word = objectOr(JSON.parse(line)) as Word;
    } catch {
      return log.debug(`${PROGRAM} says something that means nothing: ${line}`);
    }
    switch (word.type) {
      case 'hello': [this.sleepAfter, this.hasPerson] = [word.sleepAfterS, word.person ?? null]; break;
      case 'state': {
        const { battery, awake, cpu, sessions } = word;
        this.endsNow = word.ends === true;
        this.on.state({ battery, awake, cpu, sessions });
        break;
      }
      case 'sleep': case 'shutdown': void this.answer(p, word.type); break;
      case 'wake': this.on.wake(); break;
      case 'quit': this.on.quit(); break;
      case 'error': log.warn(`${PROGRAM}: Windows has refused "${word.what}" (error ${word.code})`); break;
    }
  }

  /** Windows goes on once it is answered. */
  private async answer(p: ChildProcess, what: 'sleep' | 'shutdown'): Promise<void> {
    let late: ReturnType<typeof setTimeout> | undefined;
    const done = (async () => this.on[what]())().catch((e: Error) => log.warn(`Before "${what}": ${e.message}`));
    await Promise.race([done, new Promise((r) => (late = setTimeout(r, watchTiming.answerMs)))]);
    clearTimeout(late);
    this.tell(`done ${what}`, p);
  }
}
