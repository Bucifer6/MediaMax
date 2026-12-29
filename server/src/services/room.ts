/**
 * Making room. A film that has just been started, or whose player runs short, needs the device that converts it for itself: the
 * other films converted there stand still meanwhile, for as long as their own viewers don't notice. A device is one graphics card
 * or the processor of one computer; films on any other go on. Who asks for that, who gives way and until when is decided here
 * (planRoom, pure), for all of them at once. Each film's job says how it is getting on, and pauses its converter when it is told
 * to (transcoder.ts, pauseControl.ts). Live TV, copied video, downloads and Play To neither ask nor give.
 */
import type { FilmInHand } from './filmInHand.js';
import { conversionTest } from './pauseControl.js';
import { filmTiming } from './transcoder.js';
import { logger } from '../util/log.js';

const log = logger('transcoder');

/** Whose film a job converts. One object per film, shared by all its qualities. */
export interface FilmFor {
  /** The device it is played on. */
  viewer: string;
  /**
   * Whether the film can give way because of what its player has in hand. Not in Auto on a phone or a TV: their players
   * choose the size of the picture themselves, and could take the wait for a slow network.
   */
  handCounts: boolean;
  /** Whether the picture may get smaller in the middle of the film: the player can go on with that, and isn't in Auto. */
  midFilm: boolean;
  /** Whether each part may bring its own stream header: the player can go on with that, in Auto too. */
  headerPerPart: boolean;
  hand: FilmInHand;
  /** One of its sizes was too much for the converter: the next films begin with a smaller one. */
  lowered?: boolean;
  /** In Auto, once a size was too much: the largest one that its player is told to go to (as pictureSize). */
  largest?: number;
}

/* --------------------------------- the rule -------------------------------- */

/** A film asks while less than this is finished ahead of its player, so soon after a start, a skip or another quality, */
const ASK_LEAD_MS = 8_000;
const ASK_WITHIN_MS = 20_000;
/** (and once it has had that much, only with less than this: else every part that its player takes could be another ask) */
const ASK_AGAIN_MS = 4_000;
/** or whenever the player waits with less than this in hand. */
const SHORT_MS = 10_000;
/** It gives way with this much finished ahead of its player, until that is down to so much, */
const GIVE_LEAD_MS = 16_000;
const KEEP_LEAD_MS = 8_000;
/** or with this much film in its player's hands, until that is down to so much. */
const GIVE_HAND_MS = 30_000;
const KEEP_HAND_MS = 16_000;
/** For one viewer others stand still no longer than this in any minute: somebody who keeps skipping must not starve them. */
const ROOM_MS = 20_000;
const MINUTE_MS = 60_000;
/**
 * A film that has been let go is left alone for this long by those that somebody was held for already: on Windows its
 * converter reads one key every half a second, and would be standing still for what was decided some keys ago. And whoever
 * has run short goes on asking for this long.
 */
const SETTLE_MS = 2_000;
/** A film is not held while a request for a part of it has been open for longer than this, whoever asks: it gives up after 30 s. */
const WAIT_MS = 20_000;

/** Running short: a player waits for a part that isn't finished, and has little left. Not when nobody knows how much (null). */
export const runningShort = (waitedOn: boolean, inHandMs: number | null): boolean => waitedOn && inHandMs !== null && inHandMs < SHORT_MS;

/** The player has no more than that in hand, or nobody knows how much it has. */
export const littleInHand = (inHandMs: number | null): boolean => inHandMs === null || inHandMs < SHORT_MS;

/** Why a film can do without its converter: nobody watches it, or enough of it is finished, or in its player's hands. */
export type Gives = 'spare' | 'lead' | 'hand';

/** How a film is getting on whose converter is at work. */
export interface RoomView {
  id: string;
  /** Its FilmFor: the qualities of one film have the same. */
  film: object;
  /** The device that converts it (ResolvedTarget.physicalKey). Every card of a computer is one of its own, and so is its processor. */
  machine: string;
  viewer: string;
  /** What is finished ahead of the player. */
  leadMs: number;
  /** What the player has in hand. null: unknown, or it doesn't count (FilmFor.handCounts). */
  handMs: number | null;
  /** Since the last start, skip or change of quality. For a prepared film Play is the start. */
  sinceStartMs: number;
  /** runningShort. (It counts for every player, also when handMs doesn't.) */
  short: boolean;
  /** A player waits for a part that isn't finished, and for how long the first of them has. */
  waitedOn: boolean;
  waitingMs: number;
  /** Prepared and not started, or a quality the player has left. (One that is still waited for is not to spare.) */
  spare: boolean;
  /** What it is held for already; nothing: it isn't. */
  held: readonly Gives[];
  /** Since when its converter really stands still (PauseControl.stillSince). null: it doesn't, or hasn't said so yet. */
  stillSince: number | null;
  /** false also while it stands still for another reason: then it has nothing to give, and must not use up anybody's 20 s. */
  canPause: boolean;
}

/** What the looks before this one say about a film. */
export interface Past {
  /** It has had enough ahead of its player to stop asking, and neither a new start nor less than ASK_AGAIN_MS since. */
  hadEnough: boolean;
  /**
   * It has run short within SETTLE_MS, and has not had enough ahead since. With each part that comes nobody waits for it any
   * more, until the player asks for the next one.
   */
  shortLately: boolean;
  /** Somebody has been held for it since its last start. */
  served: boolean;
  /** How long ago it was let go. Infinity: it never was held, or is held again. */
  letGoMs: number;
}

/** What this film can give way for now. Once it is held it stays so down to the lower limits, each for its own reason. */
function gives(v: RoomView): Gives[] {
  const enough = (why: Gives, ms: number, from: number, until: number) => ms >= from || (v.held.includes(why) && ms > until);
  const why: Gives[] = [];
  // (The parts of a quality that the player has left can still be waited for. When none is, its run is ended anyway.)
  if (v.spare && !v.waitedOn) why.push('spare');
  if (!v.waitedOn && enough('lead', v.leadMs, GIVE_LEAD_MS, KEEP_LEAD_MS)) why.push('lead');
  // Also while its player waits for a part: players ask for the next one as soon as they have room for it.
  if (v.handMs !== null && enough('hand', v.handMs, GIVE_HAND_MS, KEEP_HAND_MS)) why.push('hand');
  return why;
}

/** Whether it needs room now. */
const needs = (v: RoomView & Past): boolean => v.short || v.shortLately || (v.sinceStartMs < ASK_WITHIN_MS && v.leadMs < (v.hadEnough ? ASK_AGAIN_MS : ASK_LEAD_MS));

export interface RoomPlan {
  /** Who is held, for what reason of its own, and for whom. */
  hold: Map<string, { why: Gives[]; for: RoomView[] }>;
  /** Who asks, whether or not somebody gives way. */
  asking: Set<string>;
}

/** Who makes room for whom. `left`: for how much longer others can be held for this viewer (RoomBudget). */
export function planRoom(all: (RoomView & Past)[], left: (viewer: string) => number): RoomPlan {
  const films = all.map((view) => ({ view, why: gives(view) }));
  // (One that could give way itself needs no room, however new it is.)
  const asking = films.filter(({ view: v, why }) => !why.length && needs(v)).map(({ view }) => view);
  const served = asking.filter((a) => left(a.viewer) > 0);
  const hold: RoomPlan['hold'] = new Map();
  for (const { view: v, why } of films) {
    if (!why.length || !v.canPause || v.waitingMs >= WAIT_MS) continue;
    // The qualities of one film don't make room for each other: with one film alone nobody is ever held.
    const others = served.filter((a) => a.machine === v.machine && a.film !== v.film && (v.letGoMs >= SETTLE_MS || !a.served));
    if (others.length) hold.set(v.id, { why, for: others });
  }
  return { hold, asking: new Set(asking.map((a) => a.id)) };
}

/** For how long somebody stood still for each viewer in the last minute. The time counts once, however many did. */
export class RoomBudget {
  private readonly spent = new Map<string, { from: number; until: number }[]>();

  /** Somebody stood still for this viewer in the `ms` up to now. */
  spend(viewer: string, ms: number, now: number): void {
    for (const [who, stretches] of this.spent) {
      const recent = stretches.filter((s) => s.until > now - MINUTE_MS);
      if (recent.length) this.spent.set(who, recent);
      else this.spent.delete(who);
    }
    if (!(ms > 0)) return;
    const stretches = this.spent.get(viewer) ?? [];
    const last = stretches.at(-1);
    // (Going on from the last one, but for what is lost in counting.)
    if (last && last.until >= now - ms - 1) last.until = now;
    else stretches.push({ from: now - ms, until: now });
    this.spent.set(viewer, stretches);
  }

  left(viewer: string, now: number): number {
    const since = now - MINUTE_MS;
    const used = (this.spent.get(viewer) ?? []).reduce((sum, s) => sum + Math.max(0, s.until - Math.max(s.from, since)), 0);
    return Math.max(0, ROOM_MS - used);
  }
}

/* --------------------------------- all of them -------------------------------- */

/** A film's job. */
export interface RoomMember {
  /** null: its converter isn't at work (between two runs, failed, or everything made that it can), so it neither asks nor gives. */
  view(now: number): RoomView | null;
  /** It is held for these reasons, or let go (none). It is told when that changes. */
  hold(why: readonly Gives[]): void;
}

/** How often it is looked who needs room, besides whenever a film's job has looked at its run (TranscodeJob.step). */
const LOOK_MS = 500;

/** Who takes part, and what is remembered of each (Past): the time since its start at the last look, and when what was. */
const members = new Map<RoomMember, { sinceStartMs: number; hadEnough: boolean; shortAt: number; served: boolean; letGoAt: number }>();
const budget = new RoomBudget();
/** What the last look has led to: who is held, and who asks. And when that was. */
let held = new Map<RoomMember, { id: string; why: Gives[]; for: RoomView[] }>();
let asking = new Set<string>();
let lookedAt = 0;
let timer: ReturnType<typeof setInterval> | undefined;
let waking = false;
/** Members that something went wrong with, said once. */
const broken = new WeakSet<RoomMember>();

/** One film's trouble must not keep the others from being held, nor (worse) from being let go. */
function attempt<T>(member: RoomMember, what: () => T): T | null {
  try {
    return what();
  } catch (e) {
    if (!broken.has(member)) log.warn(`Making room: something is wrong with a conversion (${(e as Error).message})`);
    broken.add(member);
    return null;
  }
}

/** The views and what the looks before say, which this look adds to. Asked twice at the same time it says the same. */
function survey(now: number) {
  const views = new Map<RoomMember, RoomView & Past>();
  for (const [member, past] of members) {
    const view = attempt(member, () => member.view(now));
    if (!view) continue;
    const enough = view.leadMs >= ASK_LEAD_MS;
    // A new start. (Each one wakes this up, so the time can't have grown past the old one again unseen.)
    if (view.sinceStartMs < past.sinceStartMs) past.hadEnough = past.served = false;
    if (view.short) past.shortAt = now;
    else if (enough) past.shortAt = -Infinity;
    views.set(member, { ...view, hadEnough: past.hadEnough, shortLately: now - past.shortAt < SETTLE_MS, served: past.served, letGoMs: now - past.letGoAt });
    past.sinceStartMs = view.sinceStartMs;
    past.hadEnough = enough || (past.hadEnough && view.leadMs >= ASK_AGAIN_MS);
  }
  // A film that is held can still be at work: its converter hasn't answered the key yet, or never will. That is room for nobody.
  const stood = new Map<string, number>();
  for (const [member, { for: others }] of held) {
    const since = views.get(member)?.stillSince ?? null;
    if (since !== null) for (const { viewer } of others) stood.set(viewer, Math.max(stood.get(viewer) ?? 0, now - Math.max(since, lookedAt)));
  }
  for (const [viewer, ms] of stood) budget.spend(viewer, ms, now);
  lookedAt = now;
  const left = (viewer: string) => (conversionTest.room ? budget.left(viewer, now) : 0);
  return { views, left, plan: planRoom([...views.values()], left) };
}

const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const ids = (list: RoomView[]) => list.map((a) => a.id).join(', ');
const how = (v: RoomView) => `${seconds(v.leadMs)} ahead, ${v.handMs === null ? 'unknown' : seconds(v.handMs)} in hand${v.waitedOn ? ', a player waits for it' : ''}`;

function whyLetGo(v: RoomView | undefined, all: RoomView[], left: (viewer: string) => number): string {
  if (!v) return 'its converter has nothing to do';
  const others = all.filter((a) => asking.has(a.id) && a.machine === v.machine && a.film !== v.film);
  if (!others.length) return 'nobody needs room any more';
  if (!others.some((a) => left(a.viewer) > 0)) return 'the 20 s of this minute are used up';
  if (!v.canPause) return 'it stands still anyway, or can\'t be paused';
  if (v.waitingMs >= WAIT_MS) return `a player has waited for it for ${seconds(v.waitingMs)}`;
  return how(v);
}

/** Look who needs room, and hold and let go whom that takes. */
export function lookAtRoom(now = filmTiming.now()): void {
  const { views, left, plan } = survey(now);
  const all = [...views.values()];
  for (const a of all) if (plan.asking.has(a.id) && !asking.has(a.id)) log.debug(`Room: ${a.id} asks for it (${a.short ? 'running short' : `${seconds(a.sinceStartMs)} after a start`}, ${how(a)})`);
  asking = plan.asking;
  const before = held;
  held = new Map();
  for (const [member, past] of members) {
    const view = views.get(member);
    const hold = view && plan.hold.get(view.id);
    const was = view ? view.held : before.get(member)?.why ?? [];
    const why = hold?.why ?? [];
    if (why.join() !== was.join() && attempt(member, () => (member.hold(why), true)) === null) continue;
    if (hold) held.set(member, { id: view.id, ...hold });
    if (hold) past.letGoAt = -Infinity;
    else if (was.length) past.letGoAt = now;
    if (hold && !was.length) log.debug(`Room: ${view.id} is held for ${ids(hold.for)} (${view.spare ? 'nobody watches it' : how(view)})`);
    const old = before.get(member);
    if (!hold && old) log.debug(`Room: ${old.id} is let go, held for ${ids(old.for)} until now (${whyLetGo(view, all, left)})`);
  }
  const served = new Set([...held.values()].flatMap((h) => h.for.map((a) => a.id)));
  for (const [member, past] of members) if (served.has(views.get(member)?.id ?? '')) past.served = true;
}

/** The same in a moment, when whoever starts or stops a film, or has just been asked for another part of it, is done with that. */
export function wakeRoom(): void {
  if (waking) return;
  waking = true;
  queueMicrotask(() => {
    waking = false;
    lookAtRoom();
  });
}

/**
 * A film job takes part from its first start on. Answers how it leaves. Those held for it are let go when the present turn of
 * the event loop is over: by then they may have ended too, or another film may need the room.
 */
export function joinRoom(member: RoomMember): () => void {
  members.set(member, { sinceStartMs: 0, hadEnough: false, shortAt: -Infinity, served: false, letGoAt: -Infinity });
  timer ??= setInterval(() => lookAtRoom(), LOOK_MS);
  timer.unref?.();
  wakeRoom();
  return () => {
    if (!members.delete(member)) return;
    if (!members.size) {
      clearInterval(timer);
      timer = undefined;
    }
    wakeRoom();
  };
}

/** Whether the player of any film runs short, or did a moment ago (Past.shortLately). */
export const anyoneRunsShort = (now = filmTiming.now()): boolean =>
  [...members].some(([member, { shortAt }]) => now - shortAt < SETTLE_MS || !!attempt(member, () => member.view(now))?.short);

/**
 * True while this film is asking and either its viewer's 20 s for this minute are used up, or no other film on this device
 * gives way right now: there is none, none has enough lead or film in hand, or none can be paused. A film that is held
 * gives way only once its converter really stands still: with keys that takes up to a second, and longer when its run has
 * just begun. So this is true for a moment, too, when a film begins to ask, and while one that could give way is left alone
 * (SETTLE_MS). null: it isn't asking, so nobody can tell.
 */
export function roomTried(id: string, now: number): boolean | null {
  const { views, plan } = survey(now);
  if (!plan.asking.has(id)) return null;
  const standsStillForIt = (v: RoomView) => v.stillSince !== null && !!plan.hold.get(v.id)?.for.some((a) => a.id === id);
  return ![...views.values()].some(standsStillForIt);
}
