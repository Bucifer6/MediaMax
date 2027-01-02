/**
 * What Admin says of another computer that helps convert films, line by line, the same on the web and in the phone app: what it is doing
 * just now, what it converts with and how much of that it manages, its network, and what holds it back. And where one that asks to help comes from. The words
 * are in the catalogues; a page reads a line with `lineText`.
 *
 * A computer without a graphics card helps as well as any other: nothing here says "only" or "no" about its processor.
 * (Tests: web/test/computerLines.test.ts.)
 *
 * The canonical copy lives in shared/src/computerLines.ts; `node scripts/sync-types.mjs` copies it verbatim to web/src/admin and
 * apps/mobile/src/admin. (So it imports nothing.)
 */

/** What these lines read of a computer: all of it is in the server's TranscodeWorkerInfo. */
export interface ComputerFacts {
  online: boolean;
  /** ComputerState. Missing: the server is an older one, which says only whether the computer is connected. */
  state?: string;
  /** Since when it has been away, as the server writes a time. */
  since?: string;
  films?: number;
  /** The figures: how many times as fast as it plays such a film is converted there; null: not known. `works` missing: it isn't said that it doesn't. */
  processor?: { name: string; cores: number | null; fullHd: number | null; works?: boolean; error?: string | null };
  /** `error`, here and above: what the test of a device that doesn't work has found, in English as the hardware report has it. (Cards that are set aside aren't here: a page has a line of its own for them.) */
  cards?: { name: string; works: boolean; fullHd: number | null; fourKHdr: number | null; error?: string | null }[];
  networkMbps?: number | null;
  /** UseIt: what somebody has chosen for it. */
  use?: string | null;
  last?: 'lostOften' | 'fullScreen' | null;
  /** What it calls itself, and its system. */
  host?: string | null;
  platform?: string | null;
  /** How it came to help: 'approved', or by the 'command'. */
  paired?: string;
  /** How its update to this server's version stands. Missing: there is none for it. */
  update?: string;
  updateReason?: string;
  /** That version. A page adds it: it isn't in what the server says of a computer. */
  serverVersion?: string;
}

export interface Line {
  key: string;
  vars?: Record<string, string | number>;
  tone?: 'ok' | 'warn';
  /** What stands behind it on the same line. (A text goes by one number, and here a processor's cores and its films each have their own.) */
  more?: Pick<Line, 'key' | 'vars'>[];
  /** Why that is so, in English as the hardware report has it. */
  error?: string;
}

/** The line as people read it. `say`: the page's translator. `because`: how it words what a hardware test has found (hwText). */
export const lineText = (line: Line, say: (key: string, vars?: Line['vars']) => string, because: (error: string) => string): string =>
  [line, ...(line.more ?? [])].map(({ key, vars }) => say(key, vars)).join(' · ') + (line.error ? ` ${because(line.error)}` : '');

/** The code that two people compare, in two halves that stay on one line: 482 913. */
export const codeText = (code: string): string => `${code.slice(0, 3)}\u00a0${code.slice(3)}`;

const SYSTEMS = new Map([['win32', 'Windows'], ['darwin', 'macOS'], ['linux', 'Linux']]);

/**
 * Where a computer that asks to help comes from, and when it asked (JoinRequest). That it is at home is only said where the server has seen that itself: not in a
 * container, and not of one that a proxy has passed on (`via`). `ago`: how the page says how long ago a time is.
 */
export function requestLine(r: { platform: string; address: string; via: string | null; place: string; askedAt: string }, page: { ago: (iso: string) => string }): Line {
  const vars = { system: SYSTEMS.get(r.platform) ?? r.platform, address: r.address, ago: page.ago(r.askedAt) };
  if (r.via) return { key: 'admin.workers.asks.passedOn', vars: { ...vars, via: r.via } };
  return { key: r.place === 'home' ? 'admin.workers.asks.home' : 'admin.workers.asks.somewhere', vars };
}

/** With so much a device converts a film comfortably: as share.ts of the server has it (shareLimits). */
const COMFORTABLE = 1.5;

/** How many films a device converts comfortably side by side that converts one so many times as fast as it plays. */
export const filmsAtOnce = (speed: number): number => Math.floor(speed / COMFORTABLE);

/** How much a device manages. Nothing is said while that isn't known, and never that it manages 0 films. */
function manages(fullHd: number | null): Pick<Line, 'key' | 'vars'>[] {
  if (fullHd === null) return [];
  const count = filmsAtOnce(fullHd);
  if (count) return [{ key: 'admin.workers.films', vars: { count } }];
  return [{ key: fullHd >= 1 ? 'admin.workers.filmWhenBusy' : 'admin.workers.smallerFilms' }];
}

function stateLine({ online, state, since, films, processor, cards = [], paired }: ComputerFacts, time: (iso: string) => string): Line {
  // (Its first test begins once it is there, and then it is no longer new: see `state` in the server's answer.)
  if (paired === 'approved' && !online && state === 'testing') return { key: 'admin.workers.state.approved' };
  // (Where nothing can convert, the lines below say why: a green tick above them would say that all is well.)
  if (state === 'ready') return { key: 'admin.workers.state.ready', ...(processor?.works === false && !cards.some((card) => card.works) ? {} : { tone: 'ok' }) };
  if (state === 'converting' && films) return { key: 'admin.workers.state.converting', vars: { count: films }, tone: 'ok' };
  if (state === 'new' || state === 'testing') return { key: `admin.workers.state.${state}` };
  if (state === 'paused' || state === 'battery' || state === 'inUse') {
    // (It takes no new films, but those that can't move are finished there: whoever wants to switch it off has to see that.)
    return { key: `admin.workers.state.${state}`, ...(films ? { more: [{ key: 'admin.workers.state.converting', vars: { count: films } }] } : {}) };
  }
  if (state === 'asleep' && since) return { key: 'admin.workers.state.asleep', vars: { time: time(since) } };
  if (state === 'away' && since) return { key: 'admin.workers.state.away', vars: { time: time(since) }, tone: 'warn' };
  // An older server says no more than this, a newer one can have a state that isn't known here, and sometimes nobody knows since when.
  return online ? { key: 'admin.workers.online', tone: 'ok' } : { key: 'admin.workers.offline' };
}

const failsLine = (name: string, error?: string | null): Line => ({ key: 'admin.workers.cardFails', vars: { name }, tone: 'warn', ...(error ? { error } : {}) });

function processorLine({ name, cores, fullHd, works, error }: NonNullable<ComputerFacts['processor']>): Line {
  if (works === false) return failsLine(name, error);
  const more = manages(fullHd);
  return cores === null ? { key: 'admin.workers.processor', vars: { name }, more } : { key: 'admin.workers.processorCores', vars: { name, count: cores }, more };
}

function cardLine({ name, works, fullHd, fourKHdr, error }: NonNullable<ComputerFacts['cards']>[number]): Line {
  if (!works) return failsLine(name, error);
  const goodFor4k = fourKHdr !== null && fourKHdr >= COMFORTABLE;
  return { key: 'admin.workers.card', vars: { name }, more: [...manages(fullHd), ...(goodFor4k ? [{ key: 'admin.workers.films4k' }] : [])] };
}

/**
 * What is missing before a computer gets films at all: in Basic mode a choice when it is to help, in Advanced mode an entry of the list that is on it
 * and switched on. null: nothing is, or somebody has chosen that it is never to help: then it gets none, whatever is in the list. An older server says
 * nothing of a choice (`use` is missing), and in Basic mode it uses no other computers: the phone app can meet one, for a store updates it first.
 */
export function waitsFor({ id, use }: { id: string; use?: string | null }, { mode, targets = [] }: { mode?: string; targets?: { workerId?: string | null; enabled: boolean }[] }): string | null {
  if (use === 'never') return null;
  if (mode !== 'advanced') return use === undefined ? 'admin.workers.advancedOnly' : use === null ? 'admin.workers.chooseFirst' : null;
  return targets.some((x) => x.enabled && x.workerId === id) ? null : 'admin.workers.listFirst';
}

/**
 * What is said under what somebody has chosen for a computer that gets films (waitsFor has nothing to say): with a list that is worked through in another way
 * than *Automatic* only *Never* makes a difference, and "only when the server is busy" would else be a promise that nobody keeps. (Settings without
 * `balancing` go by the order of the list.) null: the choice counts.
 */
export const listDecides = ({ use }: { use?: string | null }, { mode, balancing }: { mode?: string; balancing?: string }): string | null =>
  (mode === 'advanced' && balancing !== 'automatic' && use === 'busy' ? 'admin.workers.listDecides' : null);

/**
 * What is said of a computer with an older version than this server's, or one that is only half updated. It goes on converting meanwhile, so this is no state.
 * null: there is nothing to say.
 */
export function updateLine({ update, updateReason, serverVersion = '' }: ComputerFacts): Line | null {
  const vars = { version: serverVersion };
  if (update === 'wanted' || update === 'running') return { key: `admin.workers.update.${update}`, vars };
  if (update === 'notYet') return { key: 'admin.workers.update.notYet', vars, ...(updateReason ? { error: updateReason } : {}) };
  if (update === 'serverFirst') return { key: 'admin.workers.update.serverFirst', tone: 'warn' };
  if (update === 'failed') return { key: 'admin.workers.update.failed', vars, tone: 'warn' };
  return null;
}

/** Whether somebody can press Update for it. Else there is nothing to update, or it goes on by itself, or this server has to come first. */
export const canUpdate = ({ update }: ComputerFacts): boolean => update === 'wanted' || update === 'failed';

/**
 * Whether the same computer is in the list a second time, and both are there: it was approved, and its worker by command still runs.
 * (Two that were approved are two computers, whatever they are called.)
 */
export const twiceHere = (c: ComputerFacts, all: ComputerFacts[]): boolean =>
  c.online && all.some((x) => x.online && isSame(c, x) && [c.paired, x.paired].sort().join() === 'approved,command');
const isSame = (a: ComputerFacts, b: ComputerFacts): boolean => !!a.host && a.host === b.host && a.platform === b.platform;

/**
 * What is said before a computer is removed. An approved one can be in the list by its command as well, which was set to "Never" when it was approved: it stays so, and
 * whoever goes back to the command has to know that.
 */
export function removeLines(c: ComputerFacts, all: (ComputerFacts & { name: string })[]): Line[] {
  if (c.paired !== 'approved') return [{ key: 'admin.workers.removeMessage' }];
  const command = all.find((x) => x.paired === 'command' && x.use === 'never' && isSame(c, x));
  return [{ key: 'admin.workers.removeApproved' }, ...(command ? [{ key: 'admin.workers.removeCommand', vars: { name: command.name } }] : [])];
}

/**
 * What is said of a computer: its state first, then what it converts with, then its network, then what holds it back. `time`: how the page writes a time.
 * `waits`: what is missing before it gets films at all (waitsFor).
 */
export function computerLines(c: ComputerFacts, { time, waits }: { time: (iso: string) => string; waits?: string | null }): Line[] {
  const { processor, cards = [], networkMbps, use } = c;
  // (That it helps only when the others are busy would be wrong for one that gets no films at all.)
  const last = waits || use === 'never' ? null : c.last;
  return [
    stateLine(c, time),
    ...(processor ? [processorLine(processor)] : []),
    ...cards.map(cardLine),
    ...(typeof networkMbps === 'number' ? [{ key: 'admin.workers.network', vars: { mbps: Math.round(networkMbps) } }] : []),
    ...(last === 'lostOften' || last === 'fullScreen' ? [{ key: `admin.workers.${last}`, tone: 'warn' as const }] : []),
  ];
}
