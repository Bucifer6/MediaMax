/**
 * What the page of Vibe Worker says in each state, line by line, with the buttons that belong to a line: pure rules, from what the program behind the page says of
 * itself. The words are in the catalogues; a page reads a line with `lineText`. The headline comes first (`strong`).
 *
 * Buttons that are there in every state of a step aren't in these lines ("Search again", "Continue", "Pause"), nor is the code: the page has them by itself.
 *
 * A computer without a graphics card helps as well as any other: nothing here says "only", "no" or "fallback" about its processor.
 * (Tests: web/test/workerLines.test.ts, with a made-up page for each state in worker-states.ts.)
 */
import { filmsAtOnce, type Line } from '../src/admin/computerLines';
import type { PageAction, PageStatus, SeenServer, ServerProblem, WorkerPage } from './workerPage';

type Full = NonNullable<WorkerPage['full']>;
type Hardware = NonNullable<Full['hardware']>;

/** `why`: shows what the line has as its `error`. `details`: shows the hardware report. Everything else is asked of the program behind the page. */
interface Button { key: string; what: PageAction | 'why' | 'details'; body?: object }
export type Mode = Full['mode'];
export interface ModeButton extends Button { body: { mode: Mode; stays?: true } }
/** With `picked` its buttons are those of a choice between the ways to run, and this one is picked now; null: nobody has chosen yet. */
export interface PageLine extends Line { does?: Button[]; picked?: Mode | null; strong?: true }

/**
 * searchMs, awayMs: after so long without a server the page says what may be the cause. fourKHdr: a computer that converts such a film less than so many times as
 * fast as it plays leaves it to others. networkMbps: a slower network is too slow for large 4K films. againMs: when to ask again, if the server hasn't said it: it
 * counts for 10 minutes.
 */
export const pageLimits = { searchMs: 10_000, awayMs: 30_000, fourKHdr: 1.3, networkMbps: 150, againMs: 600_000 };

const TYPE_ADDRESS: Button = { key: 'worker.do.typeAddress', what: 'address' };
const ASK_AGAIN: Button = { key: 'worker.do.askAgain', what: 'askAgain' };
const BACK: Button = { key: 'worker.do.back', what: 'stop' };
const CHANGE_SERVER: Button = { key: 'worker.do.changeServer', what: 'forget' };
const WHY: Button = { key: 'worker.do.why', what: 'why' };
const TEST_AGAIN: Button = { key: 'worker.do.testAgain', what: 'test' };

const PLUG_IN: PageLine = { key: 'worker.hardware.battery', tone: 'warn' };
/** All that is said to somebody who may only look, but for the status. */
const ONLY_LOOKS: PageLine = { key: 'worker.page.viewOnly' };

/** The server, as people call it. */
export const serverOf = ({ serverName, full }: WorkerPage): string => serverName || full?.server?.name || 'Vibe';
const minutes = (ms: number): number => Math.max(1, Math.ceil(ms / 60_000));

/** This doesn't work here, and why, where the test has said so: without that there is nothing to show. */
const fails = (line: Line, error?: string | null): PageLine => ({ ...line, tone: 'warn', ...(error ? { does: [WHY, TEST_AGAIN], error } : { does: [TEST_AGAIN] }) });

const headline = ([first, ...rest]: PageLine[]): PageLine[] => (first ? [{ ...first, strong: true }, ...rest] : []);

/* ----------------------------- the server ----------------------------- */

/** An address as somebody has typed it, or one with `http://`. Without a port Vibe's own is meant. */
function portOf(address: string): string {
  const [, scheme, rest] = /^(?:(https?):\/\/)?(.*)$/i.exec(address)!;
  const port = /^(?:\[[^\]]*\]|[^:/]*):(\d+)/.exec(rest)?.[1];
  return port ?? (scheme ? (scheme.toLowerCase() === 'https' ? '443' : '80') : '8484');
}

type At = Pick<SeenServer, 'name' | 'address' | 'url'>;
const problemLine = (problem: ServerProblem, { name, address, url }: At, version: string): PageLine => ({
  key: `worker.problem.${problem}`,
  // (Whoever is to open it needs all of its address.)
  vars: { server: name, address: problem === 'notSetUp' ? url : address, port: portOf(url), version },
  tone: 'warn',
  ...(problem === 'elsewhere' ? { does: [TYPE_ADDRESS] } : {}),
});
/** Those whose line names an address. */
const NAMES_ADDRESS: ServerProblem[] = ['blocked', 'certificate', 'notHome', 'notSetUp', 'nothing'];

/** Those whose line asks for an address. (That of `elsewhere` does too, and has its button at every step.) */
const ASKS_ADDRESS: ServerProblem[] = ['certificate', 'notHome', 'proxied'];

const asking = (server: string): PageLine => ({ key: 'worker.server.asking', vars: { server } });

const SWITCH_OFF_VPN: PageLine = { key: 'worker.hint.vpn', does: [TYPE_ADDRESS] };
/** What can keep a server from being found, or from being reached. */
const hints = (version: string): PageLine[] => [
  { key: 'worker.hint.on' }, { key: 'worker.hint.sameNetwork' }, { key: 'worker.hint.private' }, { key: 'worker.hint.older', vars: { version } }, SWITCH_OFF_VPN,
];

/** What has become of an address that somebody has typed. */
function typedLines({ typed }: Full, version: string): PageLine[] {
  if (!typed) return [];
  const { text, problem } = typed;
  return [problem ? problemLine(problem, { name: text, address: text, url: text }, version) : asking(text)];
}

/** The server at the typed address names another one: whoever has typed it decides. */
const confirmLines = ({ typed, seen }: NonNullable<Full['confirm']>): PageLine[] => [
  { key: 'worker.confirm.addresses', vars: { typed, seen }, tone: 'warn' },
  { key: 'worker.confirm.normal', does: [{ key: 'worker.do.stop', what: 'stop' }, { key: 'admin.workers.goOn', what: 'goOn' }] },
];

function seenLines(s: SeenServer, version: string): PageLine[] {
  const { key, name, address, checking, problem } = s;
  const line: PageLine = { key: 'worker.server.found', vars: { name, address, version: s.version } };
  if (problem) return [line, problemLine(problem, s, version)];
  if (checking) return [line, asking(name)];
  return [{ ...line, does: [{ key: 'app.connect.connect', what: 'connect', body: { key } }] }];
}

export function serverLines({ full, version }: WorkerPage): PageLine[] {
  if (!full) return [ONLY_LOOKS];
  if (full.confirm) return headline(confirmLines(full.confirm));
  const { server, search } = full;
  const found = search?.found ?? [];
  const servers = server && !found.some(({ key }) => key === server.key) ? [server, ...found] : found;
  const said = (): PageLine[] => {
    if (servers.length > 1) return [{ key: 'worker.server.several' }, ...servers.flatMap((s) => seenLines(s, version))];
    if (servers.length) return seenLines(servers[0], version);
    if (!search || search.sinceMs < pageLimits.searchMs) return [{ key: 'worker.server.searching' }];
    return [{ key: 'worker.server.none' }, ...hints(version)];
  };
  // (It would stand in that list for good as one that can't be reached.)
  const left: PageLine[] = full.left === undefined ? [] : [{ key: 'worker.server.left', vars: { server: full.left }, tone: 'warn' }];
  return headline([...said(), ...left, ...typedLines(full, version)]);
}

/* ----------------------------- the approval ----------------------------- */

export function approvalLines(p: WorkerPage): PageLine[] {
  const { full, version } = p;
  if (!full) return [ONLY_LOOKS];
  if (full.confirm) return headline(confirmLines(full.confirm));
  const { pairing, server: at } = full;
  const server = serverOf(p);
  const over = (line: PageLine, does = [ASK_AGAIN, BACK]): PageLine[] => headline([{ ...line, tone: 'warn', does }]);
  if (pairing?.ended) return over({ key: `worker.approval.${pairing.ended}`, vars: { server, count: minutes(pairing.againInMs ?? pageLimits.againMs) } });
  if (at?.problem) {
    // Unlike the step before, this one has no "Type the address" of its own. A server that names another address says the same however often it is asked.
    const does = at.problem === 'elsewhere' ? [TYPE_ADDRESS, BACK] : ASKS_ADDRESS.includes(at.problem) ? [TYPE_ADDRESS, ASK_AGAIN, BACK] : undefined;
    return [...over(problemLine(at.problem, at, version), does), ...typedLines(full, version)];
  }
  // (It can be the wrong server that is asked, and nothing else on the page ends that.)
  const does = [BACK];
  if (!pairing?.code) return headline([{ ...asking(server), does }]);
  const another: PageLine[] = pairing.insteadOf === undefined ? [] : [{ key: 'worker.approval.another', vars: { before: pairing.insteadOf }, tone: 'warn' }];
  return headline([{ key: 'worker.approval.waiting', does }, ...another, { key: 'worker.approval.how', vars: { server } }, { key: 'worker.approval.where' }]);
}

/* ----------------------------- the hardware test ----------------------------- */

function processorLine(fullHd: number | null): PageLine {
  if (fullHd === null) return { key: 'worker.hardware.processor' };
  const count = filmsAtOnce(fullHd);
  if (count) return { key: 'worker.hardware.processorFilms', vars: { count } };
  return { key: fullHd >= 1 ? 'worker.hardware.processorWhenBusy' : 'worker.hardware.processorTooMuch' };
}

/** A card that works. */
function cardLine({ name: card, fullHd, fourKHdr }: Hardware['cards'][number]): PageLine {
  if (fourKHdr !== null && filmsAtOnce(fourKHdr)) return { key: 'worker.hardware.card4k', vars: { card }, tone: 'ok' };
  const count = fullHd === null ? 0 : filmsAtOnce(fullHd);
  return { key: count ? 'worker.hardware.cardFilms' : 'worker.hardware.card', vars: { card, count }, tone: 'ok' };
}

/* ----------------------------- how it runs ----------------------------- */

const modeButton = (key: string, mode: Mode, stays = false): ModeButton => ({ key, what: 'mode', body: { mode, ...(stays && { stays }) } });
/** The choice in the settings. */
export const MODES: ModeButton[] = [modeButton('worker.mode.background', 'background'), modeButton('worker.mode.tray', 'tray')];
/** What stands beside a choice of that: the other way was chosen, and isn't so yet. `stays`: the choice is about a card. */
export const modeLines = ({ mode, modeWaits }: Full, stays = false): PageLine[] =>
  (modeWaits ? [{ key: modeWaits === 'setup' ? 'worker.mode.waitsSetup' : 'worker.mode.waitsPerson', does: [modeButton('worker.do.leaveMode', mode, stays)] }] : []);

/** A card works only while somebody is signed in, and somebody is to choose. Nothing is picked before that, for it is a question. */
function desktopLines({ cards, cardNeedsDesktop: card }: Hardware, full: Full): PageLine[] {
  if (card === null) return [];
  const [stay, use] = [modeButton('worker.do.stayBackground', 'background', true), modeButton('worker.do.useCard', 'tray')];
  return [{ key: 'worker.hardware.cardNeedsDesktop', vars: { card }, does: [stay, use], picked: isAsked(cards, card, full) ? null : full.mode }, ...modeLines(full, true)];
}
/** In the background: nobody has chosen yet what is to become of this card. */
const isAsked = (cards: Hardware['cards'], card: string | null, { mode }: Full) => mode === 'background' && cards.some(({ name, works, stays }) => name === card && !works && !stays);
/** After the hardware test it is asked for as long as nobody has chosen: the test can end long after somebody has gone on, and a new card can come at any time. */
const askedLines = (full: Full): PageLine[] => (full.hardware && isAsked(full.hardware.cards, full.hardware.cardNeedsDesktop, full) ? desktopLines(full.hardware, full) : []);

/** What is said of the cards that don't work. */
function failingLines({ cards, cardNeedsDesktop, remote }: Pick<Hardware, 'cards' | 'cardNeedsDesktop' | 'remote'>, mode: Mode): PageLine[] {
  const failing = cards.filter(({ works, name }) => !works && name !== cardNeedsDesktop);
  // (In the background it runs outside of what somebody sees over Remote Desktop, so there the test counts.)
  const untested = remote && mode === 'tray' && failing.length > 0;
  if (untested) return cards.some(({ works }) => works) ? [] : [{ key: 'worker.hardware.remote' }];
  return failing.map(({ name: card, error }) => fails({ key: 'worker.hardware.cardFails', vars: { card } }, error));
}

const testing = (p: WorkerPage): PageLine => ({ key: 'worker.hardware.testing', vars: { name: p.name, server: serverOf(p) } });
const cantConvert = (error?: string | null): PageLine => fails({ key: 'worker.hardware.broken' }, error);

export function hardwareLines(p: WorkerPage): PageLine[] {
  const { full, name } = p;
  if (!full) return [ONLY_LOOKS];
  const h = full.hardware;
  if (!h) return headline([testing(p)]);
  if (h.test === 'broken') return headline([cantConvert(h.error)]);
  const plugIn = h.battery ? [PLUG_IN] : [];
  // (The processor's figure is what this page waits for. On battery that doesn't come.)
  if (h.test === 'running' && (h.processor?.fullHd ?? null) === null) return headline(h.battery ? plugIn : [testing(p)]);

  const works = h.cards.filter((card) => card.works);
  const { fourKHdr, networkMbps } = h;
  const [unfinished, manages4k] = [h.test === 'unfinished', fourKHdr !== null && fourKHdr >= pageLimits.fourKHdr];
  return headline([
    { key: unfinished ? 'worker.hardware.unfinished' : 'worker.hardware.ready', vars: { name } },
    ...works.map(cardLine),
    ...(h.processor && !works.length ? [processorLine(h.processor.fullHd)] : []),
    ...desktopLines(h, full),
    ...failingLines(h, full.mode),
    ...(fourKHdr !== null && !manages4k ? [{ key: 'worker.hardware.hdrElsewhere' }] : []),
    ...(networkMbps === null ? [] : [{ key: 'worker.hardware.network', vars: { server: serverOf(p), mbps: Math.round(networkMbps) } }]),
    ...(networkMbps !== null && networkMbps < pageLimits.networkMbps && manages4k ? [{ key: 'worker.hardware.slowNetwork' }] : []),
    ...plugIn,
    ...(unfinished && !h.battery && h.againInMs !== null ? [{ key: 'worker.hardware.testsAgain', vars: { count: minutes(h.againInMs) } }] : []),
  ]);
}

/** What stands under "Details", above the report: with a card that works the page itself says nothing of the processor. */
export function detailLines({ full }: WorkerPage): PageLine[] {
  const h = full?.hardware;
  return h?.processor && h.cards.some(({ works }) => works) ? [processorLine(h.processor.fullHd)] : [];
}

/* ----------------------------- done ----------------------------- */

export function doneLines(p: WorkerPage): PageLine[] {
  const { full, name, status } = p;
  if (!full) return [ONLY_LOOKS];
  const server = serverOf(p);
  const broken = full.hardware?.test === 'broken' || !!status?.broken;
  // (On battery it takes no film. A test that still runs keeps it from none.)
  const battery = full.hardware?.battery || status?.battery;
  const now: PageLine[] = broken ? [{ key: 'worker.done.broken', vars: { name }, tone: 'warn' }]
    : battery ? [{ key: 'worker.done.battery', vars: { name, server } }, PLUG_IN, { key: 'worker.done.rest' }]
    : [{ key: 'worker.done.ready', vars: { name, server }, tone: 'ok' }, { key: 'worker.done.rest' }];
  return headline([
    ...now,
    { key: 'worker.done.listed', vars: { server }, does: [{ key: 'worker.do.isntThere', what: 'forget' }] },
    ...askedLines(full),
    ...(full.sleepsAfterMin ? [{ key: 'worker.done.sleeps', vars: { count: full.sleepsAfterMin } }] : []),
  ]);
}

/* ----------------------------- the status ----------------------------- */

function awayLines(p: WorkerPage, { why, lostMs }: PageStatus): PageLine[] {
  const { full, version } = p;
  const away: PageLine = { key: 'worker.status.away', tone: 'warn' };
  const long = lostMs !== null && lostMs >= pageLimits.awayMs;
  // (With a VPN a computer that is at home can look as if it weren't.)
  if (why === 'notHome') return [away, { key: 'worker.status.notHome' }, ...(long ? [SWITCH_OFF_VPN] : [])];
  const at = full?.server ?? null;
  // (Somebody who only looks isn't told where the server is.)
  const reason = why && (at || !NAMES_ADDRESS.includes(why)) ? [problemLine(why, at ?? { name: serverOf(p), address: '', url: '' }, version)] : [];
  // That nothing answers there has all the causes that a server has which isn't found. Every other problem says by itself what is to be done.
  if (!why || why === 'nothing') return [away, ...reason, ...(long ? hints(version) : [])];
  return [away, ...reason.map((line) => (long ? { ...line, does: [TYPE_ADDRESS] } : line))];
}

/** What counts first of all that this computer does or lacks, and what belongs to that. */
function nowLines(p: WorkerPage, s: PageStatus): PageLine[] {
  const { full, version } = p;
  const server = serverOf(p);
  switch (s.link) {
    case 'removed': case 'unknown': case 'posing':
      return [{ key: `worker.status.${s.link}`, vars: { server }, tone: 'warn', does: [ASK_AGAIN, CHANGE_SERVER] }, ...(s.link === 'posing' && full ? [{ key: 'worker.status.posingAsk' }] : [])];
    case 'twice':
      return [{ key: 'worker.status.twice', tone: 'warn', does: [{ key: 'worker.do.pairAnew', what: 'askAgain' }, CHANGE_SERVER] }];
    case 'versions':
      return [problemLine(s.why === 'workerTooOld' ? s.why : 'serverTooOld', { name: server, address: '', url: '' }, version)];
  }
  if (s.broken) return [s.broken === 'ffmpeg' ? { key: 'worker.hardware.partMissing', tone: 'warn' } : cantConvert(full?.hardware?.error)];
  if (s.link === 'away') return awayLines(p, s);
  // (It takes no new films, but those that can't move are finished here: whoever wants to switch it off has to see that.)
  const finishing: PageLine[] = s.films ? [{ key: 'worker.status.finishing', vars: { count: s.films } }] : [];
  if (s.paused) return [{ key: 'admin.workers.state.paused' }, ...finishing];
  if (s.battery) return [{ key: 'admin.workers.state.battery' }, ...finishing];
  if (s.inUse) return [{ key: 'worker.status.inUse' }, ...(s.noIcon ? [{ key: 'worker.status.noIcon' }] : []), ...finishing];
  if (s.testing) return [testing(p)];
  if (s.films) return [{ key: 'admin.workers.state.converting', vars: { count: s.films }, tone: 'ok' }];
  return [{ key: 'admin.workers.state.ready', tone: 'ok' }, ...(!s.hasCard && s.othersHaveCard ? [{ key: 'worker.status.whenBusy' }] : [])];
}

function updateLines(update: PageStatus['update']): PageLine[] {
  if (!update) return [];
  const { to: version, waits, failed } = update;
  if (failed) return [{ key: 'worker.status.updateFailed', vars: { version }, tone: 'warn' }];
  const more = waits === 'films' ? [{ key: 'worker.status.updateFilms', vars: { version } }] : waits === 'admin' ? [{ key: 'worker.status.updateAdmin' }] : [];
  return [{ key: 'worker.status.updateReady', more }];
}

/** The button that is filled, for what is wrong comes first. Where the server may be another one none is: that is for somebody to look into before. */
export const filledOnStatus = (p: WorkerPage): 'askAgain' | undefined =>
  p.status?.link !== 'posing' && statusLines(p).some(({ does }) => does?.some(({ what }) => what === 'askAgain')) ? 'askAgain' : undefined;

/** What is to be said of its cards on the status page: when none of its devices works, the headline says it. */
function cardLines(s: PageStatus, full: Full | null): PageLine[] {
  const h = full?.hardware;
  if (!full || !h || s.broken) return [];
  // (Those for which somebody has chosen are no news any more. And while it is tested, nobody knows.)
  return [...askedLines(full), ...(s.testing ? [] : failingLines({ ...h, cards: h.cards.filter(({ stays }) => !stays) }, full.mode))];
}

export function statusLines(p: WorkerPage): PageLine[] {
  const { status, full, version } = p;
  const now = status ? headline([...nowLines(p, status), ...(full?.confirm ? confirmLines(full.confirm) : full ? typedLines(full, version) : []), ...cardLines(status, full), ...updateLines(status.update)]) : [];
  // (Pause is for everybody, and it isn't in these lines.)
  return full ? now : [...now.map(({ does: _does, ...line }) => line), ONLY_LOOKS];
}
