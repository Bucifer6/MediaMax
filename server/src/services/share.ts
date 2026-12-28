/**
 * Who converts a film: this server or one of the computers that help it, on a card or on the processor. Whoever has most to
 * spare gets it, cards before processors and helpers before this server; at a skip a film goes on where it is as long as that
 * does it comfortably, and one that is too slow where it is goes to a faster place. Pure: the caller gathers the facts, asks
 * here and acts on the answer.
 */

/** One film's work for the device it is on. */
export interface Work {
  /** How fast the device converts it when it is alone there, in times its playing speed. */
  speed: number;
  /** Its source is larger than 1080p. */
  above1080: boolean;
}

/** A device that could convert the asking film. */
export interface DeviceNow {
  id: string;
  /** The helper it belongs to; null: it is this server's. */
  workerId: string | null;
  card: boolean;
  /** As in Work, for the asking film. */
  speed: number;
  /** The share of it that other programs leave for films: 1 is all of it. */
  free: number;
  /** The films that count there, without the asking one. */
  films: readonly Work[];
  /** It is asked only when none of those without this mark is comfortable. */
  onlyWhenBusy?: boolean;
}

export interface Line {
  /** The slower of its two directions; null: not measured. */
  mbps: number | null;
  /** What goes over it already, without the asking film. */
  usedMbps: number;
}

export interface Question {
  film: {
    above1080: boolean;
    /** What it takes on the way to a helper and back. */
    mbps: number;
    /** It is playing already, so it is never refused as long as there is any device. */
    playing?: boolean;
  };
  /** Every device that could take the film now. The server's are in it also when the server is at its limit (serverRoom). */
  devices: readonly DeviceNow[];
  /** The helpers' lines, by worker id. */
  lines: ReadonlyMap<string, Line>;
  /** This server's own line, which the films of all helpers share. */
  serverLine: Line;
  /** Whether there is room below the server's limit. 'ignore': it doesn't count, for a film that moves because it is too slow. */
  serverRoom: 'yes' | 'no' | 'ignore';
}

export interface Place {
  id: string;
  toSpare: number;
  /**
   * 3: comfortable. 4: well enough. 5: what is left when nobody that may take the film does it well enough. (`toSpare` can still be
   * high there: for a film that is playing the server goes above its limit.)
   */
  step: 3 | 4 | 5;
  /** The server has no room below its limit, and goes above that with this film. */
  aboveLimit?: true;
}

/** All in times what the film needs to play, but for those that say how many times as much one has as the other. */
export const shareLimits = {
  /** With so much to spare a device does it comfortably: figures and films differ by up to a quarter. */
  comfortable: 1.5,
  /** With so much it does it well enough (a helper's device in a list takes a further film only then), */
  enough: 1,
  /** but a processor with a source above 1080p on it needs more: the faster setting, its way out, gains little there. */
  enoughAbove1080: 1.3,
  /** A helper's card gets the film with more than so many times as much as the server's card. */
  helperCard: 1.25,
  /** The server keeps a film with more than so many times as much as the helper: every start and skip takes longer there. */
  serverKeeps: 2,
  /** Two that are no further apart than this count as equally good. */
  near: 1.25,
  /** What a helper's network must have to spare to get the film from the server's processor, when both do it well enough, */
  helperNetwork: 1.5,
  /** and to get it from any device of the server, when neither does. */
  leastNetwork: 1,
  /** A film that is too slow moves only for so many times what it gets now. */
  move: 1.25,
};

/** Sums of fractions can end a hair below what they should be: 9 with six films is 1.4999999999999998. */
const HAIR = 1e-9;
export const atLeast = (a: number, b: number): boolean => a >= b - HAIR;
const moreThan = (a: number, b: number) => a > b + HAIR;

const ofHelper = (d: DeviceNow) => d.workerId !== null;
const ofServer = (d: DeviceNow) => d.workerId === null;
/** Cards come first (0), then helpers' processors (1), then the server's (2). */
export type Kind = 0 | 1 | 2;
export const kindOf = ({ card, workerId }: Pick<DeviceNow, 'card' | 'workerId'>): Kind => (card ? 0 : workerId !== null ? 1 : 2);

const lineToSpare = (line: Line | undefined, mbps: number) => (line === undefined || line.mbps === null ? Infinity : line.mbps / (line.usedMbps + mbps));

/**
 * What a device has to spare with the asking film on it, in times that film's playing speed: `all` counts everything, `network`
 * only the lines (Infinity: it needs none, or none was measured).
 */
export function toSpare(d: DeviceNow, q: Question): { all: number; network: number } {
  const work = d.films.reduce((sum, film) => sum + 1 / film.speed, 1 / d.speed);
  const network = d.workerId === null ? Infinity : Math.min(lineToSpare(q.lines.get(d.workerId), q.film.mbps), lineToSpare(q.serverLine, q.film.mbps));
  return { all: Math.min(d.free / work, network), network };
}

type Weighed = DeviceNow & ReturnType<typeof toSpare>;

/** Whoever has most to spare; with equal figures the better kind, the server's card before a helper's, then the order of the list. */
function best(devices: Weighed[]): Weighed | null {
  const before = (a: Weighed, b: Weighed) => kindOf(a) < kindOf(b) || (kindOf(a) === kindOf(b) && ofServer(a) && ofHelper(b));
  return devices.reduce<Weighed | null>((a, b) => (!a || moreThan(b.all, a.all) || (atLeast(b.all, a.all) && before(b, a)) ? b : a), null);
}

/** Who does it comfortably: the best of the first kind that somebody is of. */
function comfortable(devices: Weighed[]): Weighed | null {
  const able = devices.filter((d) => atLeast(d.all, shareLimits.comfortable));
  const own = best(able.filter((d) => d.card && ofServer(d)));
  const theirs = best(able.filter((d) => d.card && ofHelper(d)));
  const card = own && theirs ? (moreThan(theirs.all, shareLimits.helperCard * own.all) ? theirs : own) : own ?? theirs;
  const first = card ?? best(able.filter(ofHelper)) ?? best(able);
  if (!first || ofServer(first)) return first;
  const server = best(able.filter(ofServer));
  return server && moreThan(server.all, shareLimits.serverKeeps * first.all) ? server : first;
}

/** Nobody is comfortable: who does it well enough. */
function wellEnough(devices: Weighed[], q: Question): Weighed | null {
  const large = (d: Weighed) => q.film.above1080 || d.films.some((film) => film.above1080);
  const able = devices.filter((d) => atLeast(d.all, !d.card && large(d) ? shareLimits.enoughAbove1080 : shareLimits.enough));
  const most = best(able);
  if (!most || most.card || ofHelper(most)) return most;
  // The server's processor has other things to do as well, so a helper that is about as good spares it the film.
  return best(able.filter((d) => ofHelper(d) && atLeast(d.network, shareLimits.helperNetwork) && atLeast(d.all * shareLimits.near, most.all))) ?? most;
}

/** Nobody does it well enough either. `allowed`: without the server's devices when it is at its limit. null: the film is refused. */
function asGoodAsItGets(devices: Weighed[], allowed: Weighed[], q: Question): Weighed | null {
  const server = best(allowed.filter(ofServer));
  if (server) {
    const helper = best(allowed.filter((d) => ofHelper(d) && atLeast(d.network, shareLimits.leastNetwork)));
    return helper && moreThan(helper.all, shareLimits.near * server.all) ? helper : server;
  }
  const helper = best(allowed);
  if (helper && atLeast(helper.all, shareLimits.enough)) return helper;
  // For a film that is playing the server goes above its limit.
  return q.film.playing ? best(devices.filter(ofServer)) ?? helper : null;
}

/** Who converts the film; null: it is refused. */
export function whoConverts(q: Question): Place | null {
  const devices = q.devices.map((d): Weighed => ({ ...d, ...toSpare(d, q) }));
  const allowed = devices.filter((d) => ofHelper(d) || q.serverRoom !== 'no');
  const place = (d: Weighed, step: Place['step']): Place => ({ id: d.id, toSpare: d.all, step });
  const first = comfortable(allowed.filter((d) => !d.onlyWhenBusy)) ?? comfortable(allowed);
  if (first) return place(first, 3);
  const second = wellEnough(allowed, q);
  if (second) return place(second, 4);
  const last = asGoodAsItGets(devices, allowed, q);
  return last && { ...place(last, 5), ...(allowed.includes(last) ? {} : { aboveLimit: true }) };
}

/** Everybody who would take the film: the first is the answer, each of the others is it when those before it fail at once. */
export function inOrder(q: Question): Place[] {
  const places: Place[] = [];
  let { devices } = q;
  for (;;) {
    const next = whoConverts({ ...q, devices });
    if (!next) return places;
    places.push(next);
    devices = devices.filter((d) => d.id !== next.id);
  }
}

/** The device that a film is on. */
export interface Here {
  id: string;
  /** A new film could get a place there: its computer takes films, and if it is the server's, there is room below the limit. */
  takesNew: boolean;
  /** The film has had to leave a better kind of machine than this one. */
  movedAway: boolean;
  /** It can go on elsewhere without a stop. */
  movesFreely: boolean;
}

/**
 * Where a film goes on after a skip or a change of quality: the converter begins anew there anyway. null: where it is. The question
 * is asked without the film's own share and place. Its own machine has to be among the devices, also when that takes no new films:
 * without it this throws, for null would mean that the film stays there.
 */
export function atSkip(here: Here, q: Question): Place | null {
  const own = q.devices.find((d) => d.id === here.id);
  if (!own) throw new Error(`The film's own machine (${here.id}) isn't in the question`);
  if (!here.movesFreely) return null;
  const has = toSpare(own, q).all;
  const isComfortable = atLeast(has, shareLimits.comfortable);
  if (isComfortable && here.takesNew && !here.movedAway) return null;
  const next = whoConverts({ ...q, film: { ...q.film, playing: true }, devices: here.takesNew ? q.devices : q.devices.filter((d) => d !== own) });
  if (!next || next.id === here.id) return null;
  // It is only asked to leave, so it does that for a machine that does it well enough, not for just any.
  if (!here.takesNew) return next.step === 5 ? null : next;
  if (isComfortable) return kindOf(q.devices.find((d) => d.id === next.id)!) < kindOf(own) ? next : null;
  // The rule favours helpers in one place and the server in another. For a film that is there already that is no reason to go.
  return moreThan(next.toSpare, has) ? next : null;
}

/**
 * Where a film goes that is too slow where it is and that nothing else has helped. `now`: how fast it gets on there, which can be
 * less than the figures promise. null: nowhere, for nobody would do it well enough and so much faster.
 */
export function fasterPlace(hereId: string, now: number, q: Question): Place | null {
  const devices = q.devices.filter((d) => d.id !== hereId && atLeast(toSpare(d, q).all, shareLimits.move * now));
  const next = whoConverts({ ...q, devices, serverRoom: 'ignore' });
  return next && next.step !== 5 ? next : null;
}
