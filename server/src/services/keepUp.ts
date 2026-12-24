/**
 * Keeping up with the film. A conversion that is slower than its film plays makes the player stop again and again. How far
 * a run falls behind is measured part by part (DelayMeter), and when a player runs short because of that, the converter
 * goes on with a faster setting (nextStep). It never goes back during a film: each step is a new run, and going back would
 * bring the trouble back.
 * Pure: TranscodeJob measures the parts, gathers the facts, and acts on the answer.
 */

/**
 * Parts that were found finished in one look count for no more delay than this, one part or several: half of what a step
 * needs, so one hiccup can't bring it about.
 */
const PART_DELAY_S = 1;
/** A step needs this much delay. */
const STEP_DELAY_S = 2;

export class DelayMeter {
  /** Seconds spent on each part since the last reset, the latest one last, and how many of them are the present run's. */
  private spent: number[] = [];
  private own = 0;
  private readonly delay = { 1: 0, 1.1: 0 };

  /** `partSeconds`: the length of the film's parts. */
  constructor(private readonly partSeconds: number) {}

  /**
   * A part was finished that took this long, without pauses; or `count` of them, which took this long together. (Not for a
   * run's first one, nor with it: its start is in that.)
   */
  part(wallMs: number, count = 1): void {
    const seconds = wallMs / 1000;
    for (let i = 0; i < count; i++) this.spent.push(seconds / count);
    this.own += count;
    // A part that was made faster only makes good what was lost before: an hour of them must not hide a slowdown.
    for (const speed of [1, 1.1] as const) this.delay[speed] = Math.max(0, this.delay[speed] + Math.min(PART_DELAY_S, seconds - (count * this.partSeconds) / speed));
  }

  /** How many seconds the run is behind this many times the film's own speed. */
  behind(speed: 1 | 1.1): number {
    return this.delay[speed];
  }

  /** The speed over the run's latest parts that make up this much film; null: it hasn't made that many yet. */
  average(filmSeconds: number): number | null {
    return this.own < this.parts(filmSeconds) ? null : this.averageUpTo(filmSeconds);
  }

  /** The same over as much as there is, also from the runs before this one. */
  averageUpTo(filmSeconds: number): number | null {
    const latest = this.spent.slice(-this.parts(filmSeconds));
    return latest.length ? (latest.length * this.partSeconds) / latest.reduce((sum, s) => sum + s, 0) : null;
  }

  private parts(filmSeconds: number): number {
    return Math.ceil(filmSeconds / this.partSeconds);
  }

  /** Another run in the same way: the delay belongs to the place in the film that the last one was at. */
  newRun(): void {
    this.own = 0;
    this.delay[1] = this.delay[1.1] = 0;
  }

  /** From now on it is converted in another way: what was measured before says nothing about that. */
  reset(): void {
    this.newRun();
    this.spent = [];
  }
}

export type Step =
  | { do: 'nothing' }
  /** Go on with FASTER_PRESET, or let the next film begin with it. */
  | { do: 'faster' } | { do: 'faster-next-film' }
  /** Go on with a smaller picture, or let the next film begin with it. */
  | { do: 'smaller'; height: number } | { do: 'smaller-next-film'; height: number }
  /** Find out whether the file can be read fast enough; it can't. */
  | { do: 'test-reading' } | { do: 'reading-is-slow' };

/** How a film's conversion is getting on. */
export interface KeepUpView {
  /** A processor converts the picture, with the film's own speed setting. Else there is nothing to make faster. */
  cpu: boolean;
  /** On a worker. */
  remote: boolean;
  /** The film's speed setting. */
  preset: string;
  fmp4: boolean;
  /** It has gone over to FASTER_PRESET. */
  faster: boolean;
  /** DelayMeter: behind(1.1), behind(1), average(16) and, since the last step, averageUpTo(160). */
  behind11: number;
  behind10: number;
  average16s: number | null;
  average160s: number | null;
  /** The player is running short (room.ts runningShort). */
  short: boolean;
  /** A player that has never said where it is waits for a part: nobody knows whether it runs short. */
  asksWithoutReports: boolean;
  /** Making room was tried first and didn't help, or can't be done. */
  roomTried: boolean;
  /** Whether the film's file can be read fast enough. */
  reading: 'untested' | 'testing' | 'fine' | 'slow';
  /** This player can take a smaller picture now. */
  midFilm: boolean;
  /** The player chooses the size itself. */
  adaptive: boolean;
  /** Of the picture now, and how often it was made smaller. */
  height: number;
  stepsDown: number;
  /** What this film has already passed on to the next one. */
  learned: { faster: boolean; height: number | null };
}

/** About 1.4 times as fast as `veryfast` at 1080p, with almost the same picture. */
export const FASTER_PRESET = 'superfast';
/**
 * The only slower setting whose fMP4 stream header is the same: a film has one header, from its first part to its last.
 * (In H.264. A processor makes nothing else here; in HEVC every setting has a header of its own.)
 */
const SAME_HEADER = 'veryfast';
const NOTHING: Step = { do: 'nothing' };

/** What to do about a conversion that doesn't keep up. */
export function nextStep(v: KeepUpView): Step {
  if (!v.cpu || v.faster || [FASTER_PRESET, 'ultrafast'].includes(v.preset)) return NOTHING;
  if (!(v.short || v.asksWithoutReports) || v.behind11 < STEP_DELAY_S) return NOTHING;
  if (!v.fmp4 || v.preset === SAME_HEADER) return { do: 'faster' };
  return v.learned.faster ? NOTHING : { do: 'faster-next-film' };
}
