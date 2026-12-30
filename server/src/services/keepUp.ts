/**
 * Keeping up with the film. A conversion that is slower than its film plays makes the player stop again and again. How far
 * a run falls behind is measured part by part (DelayMeter), and when a player runs short because of that, the converter
 * goes on with a faster setting, and if that isn't enough at another machine, or with a smaller picture (nextStep). It never goes
 * back during a film: each step is a new run, and going back would bring the trouble back. What a film has shown is remembered
 * instead (SpeedMemory), and the next ones begin with it.
 * Pure, but for that memory: TranscodeJob measures the parts, gathers the facts, and acts on the answer.
 */
import type { ConverterWord, TranscodeVideoCodec } from '@mediamax/shared';
import { withinLast } from '../util/misc.js';

/**
 * Parts that were found finished in one look count for no more delay than this, one part or several: half of what a step
 * needs, so one hiccup can't bring it about.
 */
const PART_DELAY_S = 1;
/** A step needs this much delay. */
const STEP_DELAY_S = 2;
/** To be sure that a run is slower than its film takes this much of it, and so much delay: parts are timed no more exactly. */
export const SURE_FILM_S = 8;
const SURE_DELAY_S = 0.5;
/** With this much it seems so: enough for how a player in Auto changes the size, not for what the next films learn. */
const SEEMS_DELAY_S = 0.3;

export class DelayMeter {
  /** Seconds spent on each part since the last reset, the latest one last, and on all of them; and how many are the present run's. */
  private spent: number[] = [];
  private total = 0;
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
    this.total += seconds;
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

  /**
   * This run is slower than the film, for sure, though it may not have fallen far behind yet: lately, now, and with more than one
   * part, so that a single stall doesn't look like that.
   */
  get slower(): boolean {
    return this.lost(SURE_DELAY_S);
  }

  /** The same, but it may still turn out to keep up. */
  get seemsSlower(): boolean {
    return this.lost(SEEMS_DELAY_S);
  }

  private lost(seconds: number): boolean {
    if (this.own < Math.max(2, this.parts(SURE_FILM_S))) return false;
    const late = this.spent.slice(-Math.min(this.own, this.parts(160))).map((s) => s - this.partSeconds);
    return late.filter((s) => s > 0).length > 1 && late.reduce((sum, s) => sum + s, 0) >= seconds && this.behind(1) >= seconds;
  }

  /** How much film was made since the last reset, in seconds, and how fast that was on the whole. */
  get measured(): { film: number; speed: number } {
    const film = this.spent.length * this.partSeconds;
    return { film, speed: film / this.total };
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
    this.total = 0;
  }
}

export type Step =
  | { do: 'nothing' }
  /** Go on with FASTER_PRESET, or let the next film begin with it. */
  | { do: 'faster' } | { do: 'faster-next-film' }
  /** Go on at another machine, with everything else as it is. */
  | { do: 'move' }
  /** Go on with a smaller picture, or let the next film begin with it. */
  | { do: 'smaller'; height: number } | { do: 'smaller-next-film'; height: number }
  /** Find out whether the file can be read fast enough; it can't. */
  | { do: 'test-reading' } | { do: 'reading-is-slow' };

/** How a film's conversion is getting on. */
export interface KeepUpView {
  /** A processor converts the picture, with the film's own speed setting. Else there is nothing to make faster. */
  cpu: boolean;
  /**
   * What the worker that converts it says its run mostly waits for; null: it is converted here. With 'network' it is the line that is slow: how
   * fast the converter is doesn't show then. 'unknown': an older worker, or one that hasn't said it yet, so it can be either.
   */
  worker: 'converter' | 'network' | 'unknown' | null;
  /** It comes from an address (a provider's film): that connection can be what is slow. */
  address: boolean;
  /** Another machine would take it now and is so much faster, and it can go on there without a stop. */
  elsewhere: boolean;
  /** The film's speed setting. */
  preset: string;
  fmp4: boolean;
  /** It has gone over to FASTER_PRESET. */
  faster: boolean;
  /**
   * DelayMeter: behind(1.1), behind(1), average(16) and, since the last step, averageUpTo(160). (With a slow line the last three are of the meter
   * that also counts the time in which that holds things up.)
   */
  behind11: number;
  behind10: number;
  average16s: number | null;
  average160s: number | null;
  /** DelayMeter's. And the faster setting has come in this film, but there aren't SURE_FILM_S with it yet. */
  seemsSlower: boolean;
  slower: boolean;
  helped: boolean;
  /** Finished parts lie ahead of what the player has asked for: whatever it waits for, it isn't the converter. */
  ahead: boolean;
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
  /** What this film has already passed on to the next ones on the device that converts it now. */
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

/** What steps make of the usual sizes. */
const CLEAN_SIZES = [2160, 1440, 1080, 960, 720, 640, 480, 360];
/**
 * A size as it is remembered. Widths are rounded, and many films are a little wider than 16:9 (1332x720 has the size 749): what
 * is as good as a usual size counts as that. (A little closer than SAME_SIZE. Else a film of this shape might never find one step
 * up from there among its own sizes.)
 */
export const cleanSize = (size: number): number => CLEAN_SIZES.find((clean) => Math.abs(size / clean - 1) < 0.045) ?? size;

/** The next smaller picture: two thirds of the height, so less than half as many pixels. null: it is small enough. */
export function smallerHeight(h: number): number | null {
  return h <= LEAST_HEIGHT ? null : Math.max(LEAST_HEIGHT, Math.round(h / 3) * 2);
}

/** FASTER_PRESET would make nothing faster that is converted with this setting. */
export const isAsFast = (preset: string): boolean => preset === FASTER_PRESET || preset === 'ultrafast';
/** Its picture could still be converted with a faster setting, in this film or the next one. */
const hasFaster = (v: KeepUpView): boolean => v.cpu && !v.faster && !isAsFast(v.preset);

/** The player can only be given a smaller picture with the next film: it can't change the size now, or chooses it itself. */
const onlyNext = (v: KeepUpView): boolean => v.adaptive || !v.midFilm;

/** The smaller picture that this film, or the next one, can still go on with. */
const smallerLeft = (v: KeepUpView): number | null =>
  (v.stepsDown >= STEPS_DOWN || (onlyNext(v) && v.learned.height !== null) ? null : smallerHeight(v.height));

/**
 * It gets on more slowly than it plays: lately, and on the whole, so that one hard scene doesn't make the picture small of a film that
 * its machine manages, nor take it from there. And its player runs short, though others have made room if they could.
 */
const fallsBehind = (v: KeepUpView): boolean =>
  v.short && v.roomTried && v.behind10 >= STEP_DELAY_S && [v.average16s, v.average160s].every((speed) => speed !== null && speed < 1);

/** It can be a connection that is slow, and from here that looks the same: a provider's, or a worker's that doesn't say that its converter is what is slow. */
const overConnection = (v: KeepUpView): boolean => v.address || (v.worker !== null && v.worker !== 'converter');

/** As fast as it can be, and still too slow. (Never when it can be a connection: a smaller picture wouldn't help then.) */
const tooSlow = (v: KeepUpView): boolean => !hasFaster(v) && !overConnection(v) && fallsBehind(v);

/** Another machine takes it, and that would help whatever is slow: not where nobody knows what that is, nor for an address, which is as slow for everybody. */
const mayMove = (v: KeepUpView): boolean => v.elsewhere && v.worker !== 'unknown' && !v.address;

/** Only when the file is read fast enough is it the picture's fault. null: it is. */
function readingFirst(v: KeepUpView): Step | null {
  if (v.reading === 'fine') return null;
  return v.reading === 'testing' ? NOTHING : { do: v.reading === 'slow' ? 'reading-is-slow' : 'test-reading' };
}

/** The film can go on with the faster setting, not just the next one. */
const canChange = (v: KeepUpView): boolean => !v.fmp4 || v.preset === SAME_HEADER;

/** What to do about a conversion that doesn't keep up. */
export function nextStep(v: KeepUpView): Step {
  // (With a slow line a faster converter would only wait longer. And where the next film is to have that setting, this one can still move.)
  if (v.worker !== 'network' && hasFaster(v) && (canChange(v) || !v.learned.faster)) {
    if (!(v.short || v.asksWithoutReports) || v.behind11 < STEP_DELAY_S) return NOTHING;
    return { do: canChange(v) ? 'faster' : 'faster-next-film' };
  }
  if (mayMove(v) && fallsBehind(v)) return readingFirst(v) ?? { do: 'move' };
  // (A film that would need the faster setting gets no smaller picture: first of all the next one shows how far that gets.)
  const height = smallerLeft(v);
  if (height === null || !tooSlow(v)) return NOTHING;
  return readingFirst(v) ?? { do: onlyNext(v) ? 'smaller-next-film' : 'smaller', height };
}

/**
 * For 4K HDR that this server's processor converts, when nextStep has nothing left: say so, for a graphics card would
 * manage it. (Its picture has to be decoded in full size, however small the one is that comes out.)
 */
export function tooMuch(v: KeepUpView): Step | { do: 'too-much' } {
  if (!v.cpu || v.worker !== null || smallerLeft(v) !== null || !tooSlow(v)) return NOTHING;
  return readingFirst(v) ?? { do: 'too-much' };
}

/**
 * What a player in Auto is told of its converter with each part, for it chooses the size itself and can't see why it runs short.
 * `helping` also when the film is about to go on at another machine: it does that in its size, if the player waits. Not `slow` when it can
 * be a connection, or when the file is read too slowly: a smaller size wouldn't help then. (That `elsewhere` is false counts as the answer: it has to be
 * asked as soon as the film seems too slow.) `mayGrow`: the next larger size is none that was too much here (fits).
 */
export function converterWord(v: KeepUpView, mayGrow: boolean): ConverterWord | null {
  const moves = mayMove(v) && v.reading !== 'slow';
  // No faster setting comes that would be worth waiting for, and nobody knows how fast the converter is. (Well ahead it is fast enough.)
  if (v.worker === 'network' && !v.ahead) return moves ? 'helping' : null;
  if (!v.helped && !v.seemsSlower) return mayGrow ? 'free' : null;
  if (v.ahead) return null;
  if (v.helped || moves || (hasFaster(v) && canChange(v))) return 'helping';
  return overConnection(v) || v.reading === 'slow' ? null : 'slow';
}

/** The player in Auto goes on with a smaller size, and its converter is why. A connection only looks like that from the player's side. */
export const wasTooMuch = (v: KeepUpView): boolean => v.slower && !v.helped && !v.ahead && v.short && !overConnection(v);

/**
 * The player in Auto goes on with a smaller size: what the next films need if that was because of the converter. It has seen
 * less film by then than nextStep wants to, but the player has shown that it was too slow. (`short` is whether it had little in
 * hand. Others have made room by now if they could: a film asks for that from its start on.)
 */
export function leaving(v: KeepUpView): Step {
  if (!wasTooMuch(v)) return NOTHING;
  if (hasFaster(v)) return v.learned.faster ? NOTHING : { do: 'faster-next-film' };
  const height = smallerLeft(v);
  return height === null ? NOTHING : { do: 'smaller-next-film', height };
}

/* ----------------------- what the next films begin with ----------------------- */

/** Kinds of work that are remembered apart: how fast a device is at one says little about another. */
export interface WorkKind { codec: TranscodeVideoCodec; above1080: boolean; hdr: boolean; burnIn: boolean }
/** What a film needs to keep up: FASTER_PRESET, and a picture no larger than this size (pictureSize). null: any size will do. */
export interface Level { faster: boolean; height: number | null }

/** Sizes that are this close are the same: widths are rounded, and many films are a little wider or narrower than 16:9. */
const SAME_SIZE = 1.05;
const noLarger = (size: number, than: number): boolean => size <= than * SAME_SIZE;
/** A film of this size may begin with it, for all that is remembered (null: nothing). */
export const fits = (size: number, remembered: number | null): boolean => remembered === null || noLarger(size, remembered);
/** One step back from a size that was made smaller. */
export const stepBack = (size: number): number => Math.round(size * 1.5);

/** What was learned with one number of conversions running. `faster`: the largest size that needed it. `heightAt`: when a size was last learned (Date.now). */
interface Learned { faster: number | null; height: number | null; heightAt: number }
/** The smallest size among these; null: none was learned. */
const smallest = (all: Learned[]): number | null => {
  const sizes = all.flatMap(({ height }) => height ?? []);
  return sizes.length ? Math.min(...sizes) : null;
};

/**
 * What devices manage, as films have found out there, by kind of work and by how many conversions ran at the time: what
 * was too much with two is too much with three. All sizes are pictureSize's, and clean. In memory only: after a restart it is
 * learned again.
 */
export class SpeedMemory {
  /** `latest`: the number of the last thing that was learned there. */
  private readonly known = new Map<string, { latest: number; counts: Map<number, Learned> }>();
  private lessons = 0;

  /** `device`: ResolvedTarget.physicalKey. It comes first, for clear(). */
  private static key(device: string, k: WorkKind): string {
    return [device, k.codec, k.above1080, k.hdr, k.burnIn].join('|');
  }

  /** A film needed this. `height`: the size of its picture then. */
  learn(device: string, kind: WorkKind, level: Partial<Level>, running: number, height: number): void {
    const key = SpeedMemory.key(device, kind);
    const counts = this.known.get(key)?.counts ?? new Map<number, Learned>();
    const { faster, height: size, heightAt } = counts.get(running) ?? { faster: null, height: null, heightAt: 0 };
    counts.set(running, {
      faster: level.faster ? Math.max(faster ?? 0, height) : faster,
      height: level.height ? Math.min(size ?? Infinity, level.height) : size,
      heightAt: level.height ? Date.now() : heightAt,
    });
    this.known.set(key, { latest: ++this.lessons, counts });
  }

  /**
   * Another number with everything that is learned there about this kind of work, and never the same one again. What a film has
   * measured before that can't undo it.
   */
  latest(device: string, kind: WorkKind): number {
    return this.known.get(SpeedMemory.key(device, kind))?.latest ?? 0;
  }

  /** What a film should begin with when so many run, itself included: everything that was learned with as many or fewer. */
  level(device: string, kind: WorkKind, running: number): Level {
    const all = this.upTo(device, kind, running);
    return { faster: all.some(({ faster }) => faster !== null), height: smallest(all) };
  }

  /** The size of that alone, as it was learned in the last `ms`. */
  sizeLearned(device: string, kind: WorkKind, running: number, ms: number): number | null {
    return smallest(this.upTo(device, kind, running).filter(({ heightAt }) => withinLast(ms, heightAt)));
  }

  private upTo(device: string, kind: WorkKind, running: number): Learned[] {
    return [...this.known.get(SpeedMemory.key(device, kind))?.counts ?? []].filter(([n]) => n <= running).map(([, learned]) => learned);
  }

  /** Sizes that weren't learned in the last `ms` hold no longer for this kind of work. */
  forgetSizes(device: string, kind: WorkKind, ms: number): void {
    const counts = this.known.get(SpeedMemory.key(device, kind))?.counts;
    for (const [n, learned] of counts ?? []) if (!withinLast(ms, learned.heightAt)) counts!.set(n, { ...learned, height: null });
  }

  /**
   * A film of this size had plenty to spare with so many running, so with fewer the next ones would as well. For its size
   * (PLENTY_FOR_SIZE): then one step more is fine, whatever size is remembered. Or with FASTER_PRESET (plentyForSetting): then
   * films up to this size don't need that any more. Answers whether that is news.
   */
  plenty(device: string, kind: WorkKind, running: number, what: keyof Level, size: number): boolean {
    const after = (l: Learned): Learned => (what === 'height'
      ? { ...l, height: l.height && Math.max(l.height, stepBack(size)) }
      : { ...l, faster: l.faster !== null && noLarger(l.faster, size) ? null : l.faster });
    const counts = this.known.get(SpeedMemory.key(device, kind))?.counts ?? new Map<number, Learned>();
    let news = false;
    for (const [n, learned] of counts) {
      if (n > running) continue;
      const left = after(learned);
      news ||= left[what] !== learned[what];
      counts.set(n, left);
    }
    return news;
  }

  /** Forget everything, or what is known of the devices whose key begins like this. Answers whether there was anything. */
  clear(devices = ''): boolean {
    let any = false;
    for (const [key, { counts }] of this.known) {
      if (!key.startsWith(devices)) continue;
      any ||= [...counts.values()].some(({ faster, height }) => faster !== null || height !== null);
      this.known.delete(key);
    }
    return any;
  }
}

export const speedMemory = new SpeedMemory();

/**
 * Whether there is plenty to spare shows over this much film at least, and over all that was measured: a logo on black at its
 * beginning, or the credits, can be converted several times as fast as the film itself.
 */
export const PLENTY_S = 300;
/** So fast must a film be for the next ones to begin one step larger: that is 2.25 times the pixels. */
export const PLENTY_FOR_SIZE = 2.5;
/**
 * And so fast with FASTER_PRESET for them to go without it: what each setting costs compared with that, and 15 % more.
 * (Measured with FFmpeg 8.1.3 at 1080p on one core and on four; the larger of the two.)
 */
export const SETTING_COSTS: Partial<Record<string, number>> = { veryfast: 1.6, faster: 2.4, fast: 3, medium: 3.8, slow: 6.5, slower: 7.8, veryslow: 11.8 };
/** null: nothing to go back to. */
export const plentyForSetting = (preset: string): number | null => SETTING_COSTS[preset] ?? null;

/** How a film begins with a smaller picture than it would have had. */
export interface Beginning {
  /** Its picture is no taller than this, and that is so many steps down (STEPS_DOWN). */
  height: number;
  stepsDown: number;
  /** The size of that picture. */
  size: number;
  /** What was too much: one step above what is remembered, or above `size` where that is as large already. At most its own size. */
  tooMuch: number;
}

/** The smallest size that a film may begin with which would have had the size `own`: STEPS_DOWN steps below that. */
function leastAtStart(own: number): number {
  let least = own;
  for (let i = 0; i < STEPS_DOWN; i++) least = smallerHeight(least) ?? least;
  return least;
}

/** `height` makes a picture of the size `made`. */
function beginsWith(height: number, made: number, own: number, remembered: number): Beginning {
  let stepsDown = 0;
  for (let s: number | null = own; s !== null && !noLarger(s, made); s = smallerHeight(s)) stepsDown++;
  const size = cleanSize(made);
  const above = stepBack(remembered);
  return { height, stepsDown, size, tooMuch: Math.min(own, noLarger(above, size) ? stepBack(size) : above) };
}

/** The same for a film whose picture would be this high. null: it is no larger than what is remembered anyway. */
export function beginning(remembered: number | null, ownHeight: number, source: Parameters<typeof pictureSize>[1]): Beginning | null {
  const own = pictureSize(ownHeight, source);
  if (remembered === null || noLarger(own, remembered)) return null;
  const size = Math.max(remembered, leastAtStart(own));
  const height = Math.max(LEAST_HEIGHT, Math.round((ownHeight * size) / own / 2) * 2);
  return height < ownHeight ? beginsWith(height, pictureSize(height, source), own, remembered) : null;
}

/**
 * And for a film in Auto: those of its sizes that its player can still choose from. (From abr.ts buildLadder: the largest
 * first, and all with a height.) One that is larger than what is remembered stays as well when the next smaller one is more
 * than STEPS_DOWN steps down, or there is none: these sizes can lie further apart than steps. `above`: the one of those that go
 * which is nearest to what was too much.
 */
export function cutToSize<R extends { height: number | null }>(ladder: R[], remembered: number | null, source: Parameters<typeof pictureSize>[1]): { ladder: R[]; begins: Beginning; above: R } | null {
  if (remembered === null || !ladder.length) return null;
  const size = (r: R) => pictureSize(r.height!, source);
  const own = size(ladder[0]);
  const mayBegin = (r?: R): boolean => !!r && noLarger(leastAtStart(own), size(r));
  const left = ladder.filter((r, i) => noLarger(size(r), remembered) || !mayBegin(ladder[i + 1]));
  if (left.length === ladder.length) return null;
  const begins = beginsWith(left[0].height!, size(left[0]), own, remembered);
  const away = (r: R): number => Math.abs(size(r) - begins.tooMuch);
  return { ladder: left, begins, above: ladder.slice(0, -left.length).reduce((a, b) => (away(b) < away(a) ? b : a)) };
}
