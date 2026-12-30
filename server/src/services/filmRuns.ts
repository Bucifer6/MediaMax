/**
 * The rules for the converter runs of one film. A film is cut into parts of a fixed length, part n beginning at
 * n × part length; a run makes them one after the other from its first part on, and the finished ones stay on disk
 * (partStore.ts). These rules say which run comes next, when one is over, and when to try again after a failure, so that
 * no part is made twice and nobody waits for a run that is working somewhere else.
 * Pure: TranscodeJob gathers the facts, asks here, and starts or ends its one converter.
 */

/** Limits are seconds of film. The part counts are for whole parts of the film's own length. */
export interface PartLimits {
  seconds: number;
  /** Pause with more finished parts than this ahead of the player, go on with fewer than `resumeBelow`. */
  pauseAbove: number;
  resumeBelow: number;
  /** A request up to this many parts beyond the one being made waits for it. */
  waitAhead: number;
  /** The next run starts when the first missing part is less than this many parts away from the player. */
  startWithin: number;
  /** How long a part may be missing before it counts as a gap: a worker's uploads can arrive out of order. */
  gapMs: number;
  /** At most one start in this time comes from skipping. */
  skipEveryMs: number;
  /** Requests that a player sends together arrive within this time of each other. */
  togetherMs: number;
  stuckFloorMs: number;
  firstPartMs: number;
}

/** 4 s parts: pause above 45 ahead (3 minutes), go on below 20 (80 s), wait for up to 3 more (12 s). */
export function partLimits(partSeconds: number): PartLimits {
  // "More than" and "up to" round down and "less than" rounds up: then a whole number of parts passes exactly when its
  // seconds do, also at 7 or 9 s a part.
  return {
    seconds: partSeconds,
    pauseAbove: Math.floor(180 / partSeconds),
    resumeBelow: Math.ceil(80 / partSeconds),
    waitAhead: Math.floor(12 / partSeconds),
    startWithin: Math.ceil(80 / partSeconds),
    gapMs: 1000,
    skipEveryMs: 500,
    togetherMs: 200,
    stuckFloorMs: Math.max(20_000, 5 * partSeconds * 1000),
    firstPartMs: Math.max(40_000, 10 * partSeconds * 1000),
  };
}

/** Whether part n is finished (PartStore.has). */
export type Has = (n: number) => boolean;

/** The lead: finished parts without a gap, counted from the part the player last asked for. */
export function leadOf(has: Has, asked: number, total: number): number {
  let n = asked;
  while (n < total && has(n)) n++;
  return n - asked;
}

/** The first part from `from` on that isn't finished; null when the film is finished from there to its end. */
export function firstMissing(has: Has, from: number, total: number): number | null {
  for (let n = from; n < total; n++) if (!has(n)) return n;
  return null;
}

/** The first finished part from `from` on, which is where a run from `from` must stop; null: it runs to the film's end. */
export function firstFinished(has: Has, from: number, total: number): number | null {
  for (let n = from; n < total; n++) if (has(n)) return n;
  return null;
}

/* -------------------------------- next run -------------------------------- */

/** The run at work (or the last one, when `running` is false) and what the player wants. */
export interface RunView {
  running: boolean;
  /** The run's first part. */
  start: number;
  /** The finished part it must stop before (firstFinished). */
  stopBefore: number | null;
  /** The newest part of this run, `start` - 1 before the first. The part being made is the one after it. */
  made: number;
  /** The part last asked for, and when. */
  asked: number;
  askedAt: number;
  /** Parts with an open request. */
  waiting: number[];
  /** Parts of this run that are on their way here: a worker's uploads. */
  arriving: number[];
  /** `gapSince` of the last answer; null after a start. */
  gapSince: number | null;
  now: number;
  /** Parts in the whole film. */
  total: number;
  /** When the last run with `why` 'skip' was started, not when the viewer skipped. */
  lastSkipAt: number;
  /** false: a quality the player has left. It never starts by itself. */
  auto: boolean;
}

export type RunAction =
  | { do: 'nothing'; gapSince: number | null }
  /** 'first' is the job's own first start; nextRun never answers it. */
  | { do: 'start'; from: number; stopBefore: number | null; why: 'first' | 'skip' | 'next' | 'gap' }
  | { do: 'end'; why: 'reached' | 'gap' };

/** Requests up to this far from the part last asked for, or from the finished ones right before it, belong to the same place. */
const NEAR_PARTS = 8;
/** With a lead of this many seconds a player can do without the converter for a while (as when a film makes room for another). */
const LEAVE_WITH_SECONDS = 16;

/**
 * The lowest missing part near `asked` that somebody waits for. One further away belongs to a place the player has left, or
 * to another player, unless every part from there to `asked` is finished or waited for itself: a player that asks for
 * several parts at once is given the finished ones behind a hole straight away, so it gets far past the part it still
 * waits for without having skipped.
 *
 * A near one can also be a place the player has left, when a part in between is missing and nobody waits for that: the
 * player has just skipped, and its old request is closed late, or never. This must not hold up the skip, nor take the run
 * away from the player again after every part. So such a one doesn't count
 * - while `asked` itself is waited for. Only at the very first (togetherMs) does it, if the run is about to make it: of several
 *   requests sent at once the last can arrive first, and those for the parts in between are still coming. (Not for longer:
 *   the run can finish a part meanwhile, and a short skip would then be waited for instead of getting a run of its own.)
 * - while the run is about to make what the player needs next and the player's lead is under 16 s, unless the run makes it
 *   on its way. (After that it gets its turn: it can be another player's.)
 */
export function wantedPart(v: RunView, has: Has, l: PartLimits): number | null {
  const open = v.waiting.filter((n) => n < v.total && !has(n));
  // Look back no further than the lowest of them, so not at all while nobody waits for a part before `asked`.
  const lowest = Math.min(...open);
  let from = v.asked;
  while (from > lowest && (has(from - 1) || open.includes(from - 1))) from--;
  const joined = open.filter((n) => n >= from && n <= v.asked);
  let others = open.filter((n) => (n < from && n >= from - NEAR_PARTS) || (n > v.asked && n <= v.asked + NEAR_PARTS));
  if (others.length) {
    /** The run at work gets there soon, or it is a gap in its own parts (rule 3 of nextRun). */
    const onItsWay = (n: number) => v.running && n >= v.start && n <= v.made + 1 + l.waitAhead && (v.stopBefore === null || n < v.stopBefore);
    if (open.includes(v.asked)) others = v.now - v.askedAt < l.togetherMs ? others.filter(onItsWay) : [];
    else {
      const next = firstMissing(has, v.asked, v.total);
      if (v.auto && next !== null && onItsWay(next) && (next - v.asked) * l.seconds < LEAVE_WITH_SECONDS) others = others.filter(onItsWay);
    }
  }
  const wanted = [...joined, ...others];
  return wanted.length ? Math.min(...wanted) : null;
}

/** What to do with the converter now. The four rules are asked in this order; the first that has an answer decides. */
export function nextRun(v: RunView, has: Has, l: PartLimits): RunAction {
  const start = (from: number, why: 'skip' | 'next' | 'gap'): RunAction => ({ do: 'start', from, stopBefore: firstFinished(has, from, v.total), why });
  /** The run has yet to make this part. */
  const ahead = (n: number) => v.running && n > v.made && (v.stopBefore === null || n < v.stopBefore);
  const arriving = (n: number) => v.arriving.includes(n);

  // 1. A part somebody waits for: only the lowest one near `asked` decides, so that two players far apart, or one that
  //    asks for several parts at once, don't pull the converter to and fro. It is made at once, unless the run gets
  //    there soon, it is on its way here, it is a gap in the run's own parts (3), or a skip started a run a moment ago.
  const wanted = wantedPart(v, has, l);
  if (wanted !== null) {
    const soon = ahead(wanted) && wanted <= v.made + 1 + l.waitAhead;
    const lost = wanted >= v.start && wanted <= v.made;
    const justSkipped = v.now - v.lastSkipAt < l.skipEveryMs;
    if (!soon && !arriving(wanted) && !lost && !justSkipped) return start(wanted, has(wanted - 1) ? 'next' : 'skip');
  }

  // 2. The run has come to a finished stretch. Its end would break off what is still on its way.
  const reached = v.running && v.stopBefore !== null && v.made >= v.stopBefore - 1;
  if (reached && !v.arriving.length) return { do: 'end', why: 'reached' };

  // 3. The run works past the viewer's place: a part between the two is missing (a lost upload, or the viewer has gone
  //    back), or the run is still behind a finished stretch the viewer has skipped into. After a moment it goes on at
  //    the missing part, or ends when that is far away. While somebody waits only that part counts: another gap would
  //    take away the run that is about to make it, and rule 1 would start that run again, for ever. In a quality the
  //    player has left no other part is made at all. A run without its first part is left alone, or two players far
  //    apart would throw away each other's runs before they have made anything.
  const there = (n: number) => has(n) || arriving(n);
  const gap = firstMissing(there, wanted ?? v.asked, Math.min(v.made + 1, v.total));
  const behind = v.running && !reached && v.asked > v.made + 1 && has(v.asked) && !v.waiting.some((n) => ahead(n) && !has(n));
  const gapSince = gap !== null || behind ? v.gapSince ?? v.now : null;
  if (gapSince !== null) {
    const noneYet = v.running && v.made < v.start;
    if (noneYet || v.now - gapSince <= l.gapMs) return { do: 'nothing', gapSince };
    if (gap !== null && (gap === wanted || (v.auto && gap - v.asked < l.startWithin))) return start(gap, 'gap');
    if (v.running) return { do: 'end', why: 'gap' };
  }

  // 4. Nothing runs, and the viewer comes near the end of what is finished. (A part still waited for here is held back
  //    by the half second of rule 1, which starts it in a moment.)
  if (!v.running && v.auto && wanted === null) {
    const next = firstMissing(there, v.asked, v.total);
    if (next !== null && next - v.asked < l.startWithin) return start(next, 'next');
  }
  return { do: 'nothing', gapSince };
}

/* ---------------------------- stuck, cut short ---------------------------- */

/**
 * How long a run may work on one part, without paused time, before it counts as stuck while somebody waits. Slow is not
 * stuck, so its own slowest part counts; the first part takes longest (4K HDR on a busy processor needs over 20 s).
 */
export function stuckAfterMs(l: PartLimits, firstPart: boolean, slowestPartMs: number): number {
  return firstPart ? l.firstPartMs : Math.max(l.stuckFloorMs, 3 * slowestPartMs);
}

/**
 * The parts in a converter's own list (ff.m3u8), with their lengths: a line with the length, then one with the part's name, with nothing but
 * other tags in between. It is read line by line, because the server does nothing else meanwhile: so that takes as long as the list
 * is, whatever is in it. (One pattern for all of it can begin anew at each line.)
 */
export function listedParts(playlist: string): { n: number; seconds: number }[] {
  const parts: { n: number; seconds: number }[] = [];
  let length: string | undefined;
  for (const line of playlist.split('\n')) {
    if (line.startsWith('#EXTINF:')) length = /^#EXTINF:([\d.]+)/.exec(line)?.[1];
    else if (length !== undefined && !line.startsWith('#')) {
      const n = /seg(\d+)\.(?:ts|m4s)/.exec(line)?.[1];
      if (n !== undefined) parts.push({ n: Number(n), seconds: Number(length) });
      length = undefined;
    }
  }
  return parts;
}
/** Parts end on a frame, so their lengths differ a little from the planned one. */
const SHORT_BY_SECONDS = 0.25;

/**
 * The run's last part when it is shorter than planned (more than 0.25 s); the film's last planned part never is. The
 * converter ends such a run with success when its source dropped out, so only the length tells.
 */
export function shortLastPart(playlist: string, partSeconds: number, total: number): { n: number; seconds: number } | null {
  const last = listedParts(playlist).at(-1);
  if (!last) return null;
  const { n, seconds } = last;
  return n < total - 1 && partSeconds - seconds > SHORT_BY_SECONDS ? { n, seconds } : null;
}

/**
 * Whether the converter's list gives part n as whole. For a part that arrives when its run is over (a worker's last
 * upload): there is no run any more whose end would tell that it was cut short.
 */
export function listedWhole(playlist: string, n: number, partSeconds: number, total: number): boolean {
  const entry = listedParts(playlist).find((part) => part.n === n);
  if (!entry || n >= total) return false;
  const { seconds } = entry;
  return seconds > 0 && (n === total - 1 || partSeconds - seconds <= SHORT_BY_SECONDS);
}

/* ------------------------------- trying again ------------------------------ */

const FIRST_WAIT_MS = 1000;
const NEXT_WAIT_MS = 3000;
const SAME_FAILURES = 3;
/** A network share or a disk that went to sleep gets this long to come back. */
const SOURCE_AWAY_MS = 120_000;

/**
 * An error text without what differs from run to run: addresses (`0x56007e374600`; the Windows builds leave out the
 * `0x`: `0000013a11fe3140`) and numbers.
 */
const withoutNumbers = (message: string) => message.replace(/\b(?:0x[\da-f]+|[\da-f]{8,})\b/gi, '').replace(/\d+/g, '');

/** Whether to try again after failed runs. Waits 1 s, then 3 s; given up at the third failure in a row that is the same. */
export class RetryRule {
  /** The failure of the present row: its words, or 'source' whatever they were (a share fails in other words on its way out and back). */
  private kind = '';
  private count = 0;
  private firstAt = 0;
  private lastAt = 0;

  /**
   * `source`: the run could not read its file. It then waits 1 s, then 3 s each time, and gives up only two minutes after
   * the first of these failures. Judged when a run fails, never by the clock alone, and a failure more than two minutes
   * after the last one begins a new row: while the film is paused nobody tries, and the source may be back long since.
   */
  failed(message: string, now: number, source = false): void {
    const kind = source ? 'source' : `run: ${withoutNumbers(message)}`;
    if (kind !== this.kind || (source && now - this.lastAt > SOURCE_AWAY_MS)) {
      this.kind = kind;
      this.count = 0;
      this.firstAt = now;
    }
    this.count++;
    this.lastAt = now;
  }

  /** A run has finished a part. */
  ok(): void {
    this.kind = '';
    this.count = 0;
  }

  /** The last run failed, and none has finished a part since. */
  get failing(): boolean {
    return this.count > 0;
  }

  /** Whether it is given up when the run at work fails like this as well. (Never for a source: that goes by the clock.) */
  isLast(message: string): boolean {
    return this.kind === `run: ${withoutNumbers(message)}` && this.count >= SAME_FAILURES - 1;
  }

  state(now: number): 'try' | 'wait' | 'given-up' {
    if (!this.count) return 'try';
    if (this.kind === 'source' ? this.lastAt - this.firstAt >= SOURCE_AWAY_MS : this.count >= SAME_FAILURES) return 'given-up';
    return now - this.lastAt < (this.count === 1 ? FIRST_WAIT_MS : NEXT_WAIT_MS) ? 'wait' : 'try';
  }
}
