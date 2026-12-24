/**
 * How much film a player has in hand: what it can still play if nothing more reaches it. No player says so; it is
 * estimated from the parts that have gone out to it and from where the viewer is now, which is the position it last
 * reported (every 10 s or so) and the time since then. One per session of a converted film. Pure: the times come from the
 * caller (filmTiming.now).
 */
import type { PartLimits } from './filmRuns.js';

/** Parts closer together than this follow each other. Not "up to": a part can be one second long, and one that is missing is a gap. */
const TOUCH_MS = 1000;

/** The speed that a player says it plays at. Anything it can't be, or nothing at all, counts as the normal one. */
const speedOf = (rate: unknown) => (typeof rate === 'number' && rate >= 0.25 && rate <= 4 ? rate : 1);

export class FilmInHand {
  /** The stretches of film that were sent since the last start, in the film's order. Those that touch are one. */
  private stretches: { from: number; until: number }[] = [];
  /** What the player reported last since then, and when. */
  private place: { ms: number; playing: boolean; rate: number; at: number } | null = null;
  private hasReported = false;

  /** `partMs`: the length of the film's parts. `startedAt`: when the last start, skip or change of quality was. */
  constructor(private readonly partMs: number, public startedAt: number) {}

  /** A start, a skip or a change of quality: what the player had may be thrown away, and the position it reported is another one. */
  started(now: number): void {
    this.startedAt = now;
    this.stretches = [];
    this.place = null;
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

  /**
   * In ms; null: unknown. It is measured in the stretch that holds the reported position, not up to the last part sent: a
   * part in between can still be on its way, and a report that was sent just before a skip names the old place. Up to one
   * part behind a stretch counts as its end, since a player that has run dry reports the very end; up to one part before
   * the first as its beginning.
   */
  value(now: number): number | null {
    const { place } = this;
    if (!place) return null;
    const s = this.stretches.findLast((x) => x.from <= place.ms) ?? this.stretches[0];
    if (!s || place.ms < s.from - this.partMs || place.ms > s.until + this.partMs) return null;
    const played = place.playing ? Math.max(0, now - place.at) * place.rate : 0;
    return Math.max(0, s.until - Math.max(place.ms, s.from) - played);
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
