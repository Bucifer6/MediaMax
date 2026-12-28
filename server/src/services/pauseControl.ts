/**
 * Pausing a converter: why, and how. Several reasons can hold at once, and it goes on when the last of them is gone. A signal
 * stops it, except on Windows, which has none: there it is done with the keys that the ffmpeg shipped with Vibe reads from its
 * input, `p` and `u`. Somebody's own ffmpeg may not know them, so its answer is waited for: a line on its error output.
 */
import type { Writable } from 'node:stream';
import { envVar } from '../env.js';
import { logger } from '../util/log.js';
import { conversionBegins } from './speedTest.js';

const log = logger('transcoder');

/** Far ahead of its player; prepared, and waiting for Play; or it gives way to a film that somebody waits for. */
export type HoldReason = 'ahead' | 'prepared' | 'room';
export type PauseWay = 'signals' | 'keys' | 'none';

/** Live: always 'none', so its arguments and input stay as they are. Otherwise a worker is always 'signals': it translates them itself. */
export function pauseWay(o: { platform: string; remote: boolean; mode: 'transcode' | 'remux' | 'live' }): PauseWay {
  if (o.mode === 'live') return 'none';
  return o.platform === 'win32' && !o.remote ? 'keys' : 'signals';
}

export function readConversionTest(words: string | undefined): { pause: PauseWay | null; room: boolean; keepUp: boolean; speeds: boolean } {
  const list = (words ?? '').split(',').map((w) => w.trim());
  return { pause: list.includes('keys') ? 'keys' : list.includes('signals') ? 'signals' : null, room: !list.includes('no-room'), keepUp: !list.includes('no-keep-up'), speeds: !list.includes('no-speed') };
}

/**
 * For tests and measurements only, not a setting: VIBE_CONVERSION_TEST, a comma list of `keys`, `signals`, `no-room`, `no-keep-up`
 * and `no-speed`, read once at the start. `pause` replaces pauseWay's answer for the films and remuxes that this server converts
 * itself. `room`, `keepUp` and `speeds` are false when nobody is held (room.ts), when a slow conversion stays as it is (keepUp.ts),
 * and when no device's speed is measured (speedTest.ts).
 */
export const conversionTest = readConversionTest(envVar('CONVERSION_TEST'));
if (envVar('CONVERSION_TEST')) log.warn(`VIBE_CONVERSION_TEST=${envVar('CONVERSION_TEST')}: conversions don't work as they usually do. This is for tests only.`);

/**
 * Whether a converter (by its path) knows the pause key, once a run of it has answered one, or has ignored one while it was at
 * work. For as long as this process runs. One that has answered may still be too busy to do so another time.
 */
const knowsKeys = new Map<string, boolean>();

/** `way`, unless that is the keys and an earlier run of this converter has ignored them. */
export const usableWay = (converter: string, way: PauseWay): PauseWay => (way === 'keys' && knowsKeys.get(converter) === false ? 'none' : way);

/** The command and the input a converter is started with. The keys: its input is open, and -nostdin, which shuts it, is gone. */
export function converterStart(args: string[], way: PauseWay): { args: string[]; stdin: 'ignore' | 'pipe' } {
  return way === 'keys' ? { args: args.filter((a) => a !== '-nostdin'), stdin: 'pipe' } : { args, stdin: 'ignore' };
}

/** What pausing needs of a converter: a local process, or a worker's (RemoteProcess). */
interface Pausable {
  kill(signal: NodeJS.Signals): boolean;
  stdin?: Writable | null;
}

/**
 * Exactly the one letter: every key but `p` lets the converter go on, a line end too, and others are commands to it (`q` ends
 * it). It reads one key at a time and in their order, so a `u` right after a `p` isn't lost. Its input is never closed while it
 * runs: on Linux that lets it go on as well, and on Windows nothing could any more.
 */
export function sendPause(p: Pausable, way: PauseWay, on: boolean): void {
  if (way === 'signals') p.kill(on ? 'SIGSTOP' : 'SIGCONT');
  else if (way === 'keys') p.stdin?.write(on ? 'p' : 'u');
}

const PAUSE_LINE = 'Transcoding is paused. Press [u] to resume.';
/** As the converter writes it: with an empty line before it. */
const WRITTEN = ['\n', '\r\n'].map((end) => end + PAUSE_LINE + end);
const WHOLE = /(?:\r?\n)?Transcoding is paused\. Press \[u\] to resume\.\r?\n/g;

/** Takes the converter's answer to the pause key out of what it says. It can come in pieces. */
export class PauseLineFilter {
  /** What could be the beginning of the line, until more is there. */
  private held = '';
  /** What has been given out so far ends a line. */
  private atLineStart = true;

  push(chunk: string): { text: string; paused: boolean } {
    const all = this.held + chunk;
    let text = all.replace(WHOLE, '');
    const paused = text !== all;
    const from = this.beginning(text);
    this.held = text.slice(from);
    text = text.slice(0, from);
    if (text) this.atLineStart = text.endsWith('\n');
    return { text, paused };
  }

  /**
   * Where the line could begin at the end of `text`. A line end alone is only held back when it would make an empty line:
   * others end what the converter says before, and with its last words nothing comes after them.
   */
  private beginning(text: string): number {
    for (let i = Math.max(0, text.length - WRITTEN[1].length); i < text.length; i++) {
      const tail = text.slice(i);
      if (/^[\r\n]+$/.test(tail) && !(i ? text[i - 1] === '\n' : this.atLineStart)) continue;
      if (WRITTEN.some((line) => line.startsWith(tail) || line.trimStart().startsWith(tail))) return i;
    }
    return text.length;
  }
}

/**
 * How long a converter may take to answer the pause key (the shipped one reads one every half a second), and how long after
 * its start: it reads its keys only once its source is open. Tests shorten them.
 */
export const answerTiming = { ms: 2000, afterStartMs: 40_000 };
/** How often it is looked whether the answer is overdue. */
const LOOK_MS = 250;

/** The pausing of one run. A restart makes a new one. */
export class PauseControl {
  private readonly held = new Set<HoldReason>();
  private readonly startedAt: number;
  /** What was sent last: true is "pause". */
  private sent = false;
  private canPause: boolean;
  private over = false;
  private overdue: ReturnType<typeof setInterval> | undefined;
  /** Since when it stands still, and how long it did before. */
  private since: number | null = null;
  private stoodMs = 0;

  /** `ignored`: the converter has not answered the key in time. Called once, unless an answer still comes (sawPauseLine). */
  constructor(private readonly o: { send(on: boolean): void; way: PauseWay; now(): number; ignored(): void }) {
    this.startedAt = o.now();
    this.canPause = o.way !== 'none';
  }

  get way(): PauseWay {
    return this.o.way;
  }

  /** It has been told to pause, and does so as far as is known. */
  get paused(): boolean {
    return this.sent && this.canPause && !this.over;
  }

  /** Since when it really stands still: a signal needs no answer, a key does. null: it is at work, as far as is known. */
  get stillSince(): number | null {
    return this.since;
  }

  /** false: it can't be paused, or has ignored the key. */
  get works(): boolean {
    return this.canPause;
  }

  get reasons(): ReadonlySet<HoldReason> {
    return this.held;
  }

  set(reason: HoldReason, on: boolean): void {
    if (on) this.held.add(reason);
    else this.held.delete(reason);
    this.tell();
  }

  private tell() {
    const on = this.held.size > 0;
    if (this.over || !this.canPause || on === this.sent) return;
    try {
      this.o.send(on);
    } catch {
      return; // on its way out
    }
    this.sent = on;
    clearInterval(this.overdue);
    if (!on) this.count(false);
    else if (this.o.way === 'keys') this.waitForAnswer();
    else this.count(true);
  }

  private count(still: boolean) {
    const now = this.o.now();
    if (this.since !== null) this.stoodMs += now - this.since;
    this.since = still ? now : null;
  }

  private waitForAnswer() {
    let last = this.o.now();
    let left = Math.max(answerTiming.ms, answerTiming.afterStartMs - (last - this.startedAt));
    this.overdue = setInterval(() => {
      const now = this.o.now();
      // When the server was held up, or the PC slept, the answer may be there and not read yet: no more than two looks count.
      left -= Math.min(now - last, 2 * LOOK_MS);
      last = now;
      if (left > 0) return;
      clearInterval(this.overdue);
      this.canPause = false;
      this.sent = false;
      try {
        // It may stand still all the same, without a word that Vibe knows, and nothing else would ever let it go on. One that
        // hasn't read its keys yet finds this one right behind the other.
        this.o.send(false);
      } catch {
        /* on its way out */
      }
      this.o.ignored();
    }, LOOK_MS);
    this.overdue.unref?.();
  }

  /** The converter's answer to the key has come (PauseLineFilter). */
  sawPauseLine(): void {
    clearInterval(this.overdue);
    if (this.over) return;
    if (this.sent && this.since === null) this.count(true);
    if (this.canPause) return;
    // So late that nobody reckoned with it any more. The key to go on is on its way already: pause it again if it is still to.
    this.canPause = true;
    this.tell();
  }

  /** How long the run has stood still so far. */
  pausedMs(): number {
    return this.stoodMs + (this.since === null ? 0 : this.o.now() - this.since);
  }

  /** The run is over: nothing is sent to it any more, and an answer that is missing says nothing. */
  end(): void {
    clearInterval(this.overdue);
    this.over = true;
    this.count(false);
  }
}

/**
 * The pausing of a converter that has just been started by this process, as it was started (converterStart), or by a worker.
 * `said`: what it says on its error output, without its answer to the pause key. `run`: its name in the log, and whether it has
 * made something, which shows that its source is open: before that no converter reads its keys, whether it knows them or not;
 * `remote`: it runs on another computer, a worker's run on the server.
 */
export function pausing(p: Pausable, way: PauseWay, converter: string, now: () => number, run: { name: string; atWork(): boolean; remote?: boolean }): { pause: PauseControl; said(chunk: string): string } {
  // It can be gone by the time a key gets there.
  p.stdin?.on('error', () => {});
  const pause = new PauseControl({
    way, now,
    send: (on) => {
      if (!on && !run.remote) conversionBegins();
      sendPause(p, way, on);
    },
    ignored: () => {
      if (knowsKeys.has(converter) || !run.atWork()) return log.debug(`${run.name}: didn't answer the pause key, so it goes on`);
      knowsKeys.set(converter, false);
      log.info(`${converter} can't be paused: it doesn't answer to the pause key as the FFmpeg that comes with Vibe does. Its conversions run on to the end of the film at full speed.`);
    },
  });
  if (way !== 'keys') return { pause, said: (chunk) => chunk };
  const filter = new PauseLineFilter();
  return {
    pause,
    said: (chunk) => {
      const { text, paused } = filter.push(chunk);
      if (paused) {
        if (knowsKeys.get(converter) === false) log.info(`${converter} can be paused after all: its answer came late`);
        knowsKeys.set(converter, true);
        pause.sawPauseLine();
      }
      return text;
    },
  };
}
