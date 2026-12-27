/**
 * How much film a player has in hand: what it can still play if nothing more reaches it. No player says so; it is
 * estimated from the parts that have gone out to it and from where the viewer is now, which is the position it last
 * reported (every 10 s or so, and when the viewer skips) and the time since then. One per session of a converted film.
 * Pure: the times come from the caller (filmTiming.now).
 */
import type { PartLimits } from './filmRuns.js';

/** Parts closer together than this follow each other. Not "up to": a part can be one second long, and one that is missing is a gap. */
const TOUCH_MS = 1000;

/** Whatever comes sooner than this after a start, a skip or a change of quality belongs to the same request. */
const SAME_REQUEST_MS = 50;

/** The speed that a player says it plays at. Anything it can't be, or nothing at all, counts as the normal one. */
const speedOf = (rate: unknown) => (typeof rate === 'number' && rate >= 0.25 && rate <= 4 ? rate : 1);

export class FilmInHand {
  /**
   * The stretches of film that were sent since the last start, in the film's order. Those that touch are one. A part that
   * was asked for and hasn't gone out ends the one before it, or else is an empty one at its beginning.
   */
  private stretches: { from: number; until: number }[] = [];
  /** What the player reported last since then, and when. */
  private place: { ms: number; playing: boolean; rate: number; at: number } | null = null;
  private hasReported = false;
  /** The value right before the latest start, skip or change of quality. */
  private had: number | null = null;

  /** `partMs`: the length of the film's parts. `startedAt`: when the last start, skip or change of quality was. */
  constructor(private readonly partMs: number, public startedAt: number) {}

  /**
   * A start or a skip: what the player had may be thrown away, and the position it reported is another one. Unless that lies
   * in the part the skip goes to, which begins at `toMs`: a player tells of its skip just before it asks for that part.
   */
  started(now: number, toMs = NaN): void {
    this.had = this.value(now);
    this.startedAt = now;
    this.stretches = [];
    if (this.place && !(this.place.ms >= toMs && this.place.ms < toMs + this.partMs)) this.place = null;
  }

  /**
   * The player goes on in another quality, with the part that begins here. It keeps what comes before that, and the viewer
   * is still in the same place: a player that changes by itself goes on after its last part, and one that throws away what
   * it had goes on from where that began.
   */
  changed(fromMs: number, now: number): void {
    this.had = this.value(now);
    this.startedAt = now;
    this.lacks(fromMs, Infinity);
  }

  /** The player asks for the part that begins here: it doesn't have it, or not any more, until it has gone out (again). */
  asked(fromMs: number): void {
    this.lacks(fromMs, fromMs + this.partMs);
  }

  /** The player reports where it is. `rate`: its speed as it sent it, if it did. */
  position(ms: number, playing: boolean, rate: unknown, now: number): void {
    this.hasReported = true;
    this.place = { ms, playing, rate: speedOf(rate), at: now };
  }

  /** A part has gone out completely: the film between these two points. */
  sent(fromMs: number, untilMs: number): void {
    const touches = (s: { from: number; until: number }) => s.from - untilMs < TOUCH_MS && fromMs - s.until < TOUCH_MS;
    const joined = this.stretches.filter(touches);
    const one = { from: Math.min(fromMs, ...joined.map((s) => s.from)), until: Math.max(untilMs, ...joined.map((s) => s.until)) };
    this.stretches = [...this.stretches.filter((s) => !touches(s)), one].sort((a, b) => a.from - b.from);
  }

  /** Nothing between these two points is in hand, whatever was sent. */
  private lacks(fromMs: number, untilMs: number): void {
    this.stretches = [
      ...this.stretches.filter((s) => s.from < fromMs).map((s) => ({ from: s.from, until: Math.min(s.until, fromMs) })),
      ...this.stretches.filter((s) => s.from >= untilMs || s.until > untilMs).map((s) => ({ from: Math.max(s.from, untilMs), until: s.until })),
    ];
    this.sent(fromMs, fromMs);
  }

  /**
   * The stretch of the position reported last. Up to one part behind a stretch counts as its end, since a player that has
   * run dry reports the very end; up to one part before the first as its beginning.
   */
  private around(place: { ms: number }): { from: number; until: number } | null {
    const s = this.stretches.findLast((x) => x.from <= place.ms) ?? this.stretches[0];
    return s && place.ms >= s.from - this.partMs && place.ms <= s.until + this.partMs ? s : null;
  }

  /** Whether the player has the film from where it reported to be up to this point, or had it on the way there. */
  reaches(ms: number): boolean {
    const s = this.place && this.around(this.place);
    return !!s && s.from <= ms && ms <= s.until;
  }

  /**
   * The player has nothing since the last start or skip, wherever it says that it is: nothing has gone out, or it has asked for all of
   * it again.
   */
  get nothingSent(): boolean {
    // (A part that was asked for leaves an empty stretch.)
    return this.stretches.every((s) => s.from === s.until);
  }

  /**
   * The part after the film that the player has where the viewer is, counted from the start of the film; null: unknown.
   * (Only the film's last part can be shorter than the others.)
   */
  next(): number | null {
    const s = this.place && this.around(this.place);
    return s ? Math.ceil(s.until / this.partMs) : null;
  }

  /**
   * In ms; null: unknown. It is measured in the stretch that holds the reported position, not up to the last part sent: a
   * part in between can still be on its way, and a report that was sent just before a skip names the old place.
   */
  value(now: number): number | null {
    const { place } = this;
    const s = place && this.around(place);
    if (!s) return null;
    const played = place.playing ? Math.max(0, now - place.at) * place.rate : 0;
    return Math.max(0, s.until - Math.max(place.ms, s.from) - played);
  }

  /**
   * The value before the start, skip or change of quality that is going on now, for the player can throw most of it away with that.
   * (When a change begins with the one header for all parts of the new quality, it is the value itself: that isn't told of here.)
   */
  before(now: number): number | null {
    return now - this.startedAt < SAME_REQUEST_MS ? this.had : this.value(now);
  }

  /** Whether this player has ever reported a position. */
  get reports(): boolean {
    return this.hasReported;
  }
}

/**
 * Whether a request for part n is a skip, after one for `lastAsked` (null: the first one). A player that carries on asks
 * for the next part, for several at once in any order, or again for one it has given up. `atOnce`: how many it asks for
 * at a time. Then `lastAsked` is the furthest of them: of the next ones the last can arrive first, and it may ask again
 * for the first of these.
 */
export function isSkip(lastAsked: number | null, n: number, l: PartLimits, atOnce = 1): boolean {
  return lastAsked !== null && (n < lastAsked - Math.max(2, atOnce - 1) || n > lastAsked + Math.max(l.waitAhead + 1, atOnce));
}
