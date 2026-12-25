/**
 * Keeping up with the film. A conversion that is slower than its film plays makes the player stop again and again. How far
 * a run falls behind is measured part by part (DelayMeter), and when a player runs short because of that, the converter
 * goes on with a faster setting, and if that isn't enough with a smaller picture (nextStep). It never goes back during a
 * film: each step is a new run, and going back would bring the trouble back.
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
  /** This player can take a smaller picture now, and leaves that to the server (FilmFor.midFilm). */
  midFilm: boolean;
  /** One of several qualities: the player chooses the size itself. */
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
/** The picture gets no smaller than this, and is made smaller no more often than that during a film. */
const LEAST_HEIGHT = 360;
const STEPS_DOWN = 2;

/**
 * The size of a picture this high that is made from a source of these dimensions: the height of a 16:9 one as wide. Wide and
 * narrow films can be compared by it (1920x800 is 1080, and so is 1440x1080). Without the source's width or height it is
 * the height.
 */
export function pictureSize(height: number, source: { width?: number | null; height?: number | null }): number {
  return source.width && source.height ? Math.max(height, Math.round((height * source.width * 9) / (source.height * 16))) : height;
}

/** The next smaller picture: two thirds of the height, so less than half as many pixels. null: it is small enough. */
export function smallerHeight(h: number): number | null {
  return h <= LEAST_HEIGHT ? null : Math.max(LEAST_HEIGHT, Math.round(h / 3) * 2);
}

/** Its picture could still be converted with a faster setting, in this film or the next one. */
const hasFaster = (v: KeepUpView): boolean => v.cpu && !v.faster && ![FASTER_PRESET, 'ultrafast'].includes(v.preset);

/** The player can only be given a smaller picture with the next film: it can't change the size now, or chooses it itself. */
const onlyNext = (v: KeepUpView): boolean => v.adaptive || !v.midFilm;

/** The smaller picture that this film, or the next one, can still go on with. */
const smallerLeft = (v: KeepUpView): number | null =>
  (v.stepsDown >= STEPS_DOWN || (onlyNext(v) && v.learned.height !== null) ? null : smallerHeight(v.height));

/**
 * As fast as it can be, and still slower than the film: lately, and on the whole, so that one hard scene doesn't make the
 * picture small of a film that the server manages. And its player runs short, though others have made room if they could. (A
 * worker's owner chose it: nothing is held against it.)
 */
const tooSlow = (v: KeepUpView): boolean =>
  !hasFaster(v) && !v.remote && v.short && v.roomTried && v.behind10 >= STEP_DELAY_S && [v.average16s, v.average160s].every((speed) => speed !== null && speed < 1);

/** Only when the file is read fast enough is it the picture's fault. null: it is. */
function readingFirst(v: KeepUpView): Step | null {
  if (v.reading === 'fine') return null;
  return v.reading === 'testing' ? NOTHING : { do: v.reading === 'slow' ? 'reading-is-slow' : 'test-reading' };
}

/** What to do about a conversion that doesn't keep up. */
export function nextStep(v: KeepUpView): Step {
  if (hasFaster(v)) {
    if (!(v.short || v.asksWithoutReports) || v.behind11 < STEP_DELAY_S) return NOTHING;
    if (!v.fmp4 || v.preset === SAME_HEADER) return { do: 'faster' };
    // (Nothing more in this film: first of all the next one shows how far that gets.)
    return v.learned.faster ? NOTHING : { do: 'faster-next-film' };
  }
  const height = smallerLeft(v);
  if (height === null || !tooSlow(v)) return NOTHING;
  return readingFirst(v) ?? { do: onlyNext(v) ? 'smaller-next-film' : 'smaller', height };
}

/**
 * For 4K HDR that this server's processor converts, when nextStep has nothing left: say so, for a graphics card would
 * manage it. (Its picture has to be decoded in full size, however small the one is that comes out.)
 */
export function tooMuch(v: KeepUpView): Step | { do: 'too-much' } {
  if (!v.cpu || smallerLeft(v) !== null || !tooSlow(v)) return NOTHING;
  return readingFirst(v) ?? { do: 'too-much' };
}
