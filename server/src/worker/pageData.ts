/**
 * What the page of Vibe Worker shows (workerPage.ts), made of what the parts of the program know. Pure: app.ts asks the parts, and everything that has to be decided
 * for the page is decided here.
 */
import type { HwDetectReport, HwMethodResult } from '@mediamax/shared';
import type { TriedCard } from '../services/hwdetect.js';
import { speedFactors } from '../services/deviceSpeed.js';
import { devicesOf, makerOf, methodDeviceKey, untested } from '../services/gpuSelect.js';
import { lineMbps } from '../services/workers/line.js';
import type { About } from '../services/workers/protocol.js';
import { nameOfProcessor, plainName } from '../util/deviceName.js';
import { isObject, objectOr } from '../util/misc.js';
import { compareSemver } from '../util/semver.js';
import type { Guest, SessionReport } from './guest.js';
import type { PairedServer } from './identity.js';
import type { Joining } from './joining.js';
import type { LinkNow, ServerAddress, WhyNot, WorkerProgram } from './main.js';
import type { FoundServer } from './search.js';
import type { PageStatus, PageStep, SeenServer, ServerProblem, WorkerPage } from './workerPage.js';

type Full = NonNullable<WorkerPage['full']>;
type Hardware = NonNullable<Full['hardware']>;

/** mostMs: so long somebody waits for the test. againMs: how long after that it begins again. */
export const testLimits = { mostMs: 180_000, againMs: 600_000 };

/**
 * What the program keeps of its page. `name`: '' until somebody has given it one. `at`: how far setup has come once a server is paired. `setupAt`: when it began. `mode`: the
 * other way to run that somebody has chosen, until it is so or somebody takes that back, and `chosen`: what setup had left here at that time (app.ts). `stays`: the cards
 * for which somebody has chosen to stay in the background though they work only while somebody is signed in (cardsThatStay).
 */
export interface KeptPage { name: string; at: 'hardware' | 'done' | 'status'; setupAt: number | null; mode: Full['mode'] | null; chosen: string | null; stays: string[] }
export const KEPT: KeptPage = { name: '', at: 'hardware', setupAt: null, mode: null, chosen: null, stays: [] };
export function readKept(row: unknown): KeptPage {
  const { name, at, setupAt, mode, chosen, stays }: { [member in keyof KeptPage]?: unknown } = objectOr(row);
  return {
    name: typeof name === 'string' ? name : KEPT.name, at: at === 'done' || at === 'status' ? at : KEPT.at, setupAt: typeof setupAt === 'number' ? setupAt : KEPT.setupAt,
    mode: mode === 'background' || mode === 'tray' ? mode : KEPT.mode, chosen: typeof chosen === 'string' ? chosen : KEPT.chosen,
    stays: Array.isArray(stays) && stays.every((card) => typeof card === 'string') ? stays : KEPT.stays,
  };
}

/**
 * The last pairing, until its yes or until somebody has seen how it has ended. `server`: whom somebody wanted to ask, and as soon as one has answered, that one, with its
 * `key` (null: none has). `at`: where it went. `now`: what it has said last (joining.ts), and when (`since`). `trying`: the line broke off when the server could approve
 * already, so it is tried whether it has.
 */
export interface Pairing { server: SeenServer; key: string | null; at: ServerAddress; now: Joining | { state: 'trying' }; since: number }

/** Where the page has it all from. */
export interface PageParts {
  version: string;
  startId: string;
  /** What the computer calls itself. */
  hostname: string;
  /** It may help a server on this same computer (packaged.ts). */
  thisComputer: boolean;
  kept(): KeptPage;
  /** How the program runs. */
  started: Full['mode'];
  /** As somebody has chosen it, also while that isn't done yet. */
  mode(): Full['mode'];
  /** Names the last choice of that: another word each time, and at each start for one that still waits. null: there is none. */
  choice(): string | null;
  /** Whether setup knows whose icon is to see to that (Watch.person). null: that hasn't been said. */
  person(): boolean | null;
  guest(): Pick<Guest, 'state' | 'busy' | 'rests' | 'remote'>;
  /** null: it doesn't search for the page. */
  search(): { sinceMs: number; found: FoundServer[] } | null;
  /** The server at the address that somebody has typed. */
  chosen(): FoundServer | null;
  /** `seen`: the server there names this address instead, and it isn't the first time that it is paired. */
  typed(): { text: string; problem: ServerProblem | null; seen: string | null } | null;
  pairing(): Pairing | null;
  paired(): PairedServer | null;
  /** null: nothing goes to a server now. */
  program(): Pick<WorkerProgram, 'link' | 'lostMs' | 'runs' | 'testing' | 'line'> | null;
  /** What the server has said last on this line. */
  about(): About | null;
  /** The version of the paired server, as far as that is known. */
  serverVersion(): string | null;
  /** Its FFmpeg is there. */
  complete(): boolean;
  report(): HwDetectReport | null;
  /** Its hardware is being tested. */
  detecting(): boolean;
  /** Since when that is waited for, by the clock on the wall. */
  testBegan(): number | null;
  /** This device (its key) isn't measured by itself: the computer went down at that once (speedNote.ts). */
  keptFromTest(device: string): boolean;
  /** What was tried in the session of the person at setup. null: nothing yet. */
  cardsThere(): CardsThere | null;
  /** Somebody uses this computer over Remote Desktop. */
  remote(): boolean;
  /** Watch.sleepAfterS. */
  sleepAfterS(): number | null;
  /** The server that was left last, and whether it has heard of that. null: none was left. */
  left(): { name: string; heard: boolean } | null;
  /** The version to which this computer couldn't be updated. null: none, or it is being tried again. */
  updateFailed(): string | null;
}

/* ---------------------------------- the steps ---------------------------------- */

export function stepOf({ name, at }: KeptPage, pairing: Pairing | null, paired: PairedServer | null): PageStep {
  if (!name) return 'welcome';
  if (pairing) return 'approval';
  return paired ? at : 'server';
}
/** Where "Continue" leads that was pressed at `pressed`. null: nowhere, for that step is over, as with a double click. */
export function goesOnTo(step: PageStep, pressed: unknown): KeptPage['at'] | null {
  if (step !== pressed) return null;
  return step === 'hardware' ? 'done' : step === 'done' ? 'status' : null;
}

/* ---------------------------------- the server ---------------------------------- */

const FOUND: Record<FoundServer['state'], ServerProblem | null> = { checking: null, ready: null, 'this-pc': 'self', 'not-set-up': 'notSetUp', unreachable: 'blocked' };
/** What keeps a server from being helped that was found, or is at an address that somebody has typed. */
export const problemOf = ({ state }: FoundServer, thisComputer: boolean): ServerProblem | null => (state === 'this-pc' && thisComputer ? null : FOUND[state]);

const keyOf = (id: string, address: string, port: number | string) => `${id}@${address}:${port}`;
export const seenServer = (s: FoundServer, thisComputer: boolean): SeenServer => ({
  key: keyOf(s.id, s.address, s.port), id: s.id, name: s.name, address: s.address, url: s.url, version: s.version, checking: s.state === 'checking', problem: problemOf(s, thisComputer),
});
/** A server as it is stored. */
export function storedServer({ id, name, at: { url } }: PairedServer, version: string | null): SeenServer {
  const { hostname, port, protocol } = URL.parse(url) ?? { hostname: url, port: '', protocol: '' };
  return { key: keyOf(id, hostname, port || (protocol === 'https:' ? 443 : 80)), id, name, address: hostname, url, version: version ?? '', checking: false, problem: null };
}

/** Which of the two is too old when they don't understand each other. (A server that says no version has never heard of this.) */
const tooOld = (server: string | null, own: string): ServerProblem => (server && compareSemver(server, own) > 0 ? 'workerTooOld' : 'serverTooOld');

/** What has become of an address, by the word for it (search.ts AddressError). */
export const ADDRESS_PROBLEMS: Record<string, ServerProblem> = { bad_address: 'badAddress', not_home: 'notHome', certificate: 'certificate' };

/* ---------------------------------- the approval ---------------------------------- */

/** The server's words for a refusal that are about the server or the way to it (services/workers/fromHome.ts, asking.ts), and this side's own (joining.ts). */
const REFUSED: Record<string, ServerProblem> = { this_computer: 'self', not_set_up: 'notSetUp', not_home: 'notHome', proxied: 'proxied', certificate: 'certificate', another: 'another' };

type Ended = NonNullable<Full['pairing']>['ended'];
/** What a refusal means for the page. null: this version doesn't know the word. */
export function refusal(why: string): { ended: Ended } | { problem: ServerProblem } | null {
  if (Object.hasOwn(REFUSED, why)) return { problem: REFUSED[why]! };
  if (why === 'pairing_off') return { ended: 'off' };
  if (why === 'too_many_codes') return { ended: 'tooOften' };
  // (The last one: a server lets one address ask only so often, whatever it asks for.)
  if (why.startsWith('too_many_') || why === 'rate_limited') return { ended: 'full' };
  return null;
}

/** `problem` stands at the server. A pairing has ended when there is a word for that; with a problem it has as well, and that says it. */
function approvalOf({ now, at, since }: Pairing, version: string, clock: number): { pairing: NonNullable<Full['pairing']>; problem: ServerProblem | null; confirm: Full['confirm'] } {
  const has = (its: Partial<NonNullable<Full['pairing']>> = {}, more: { problem?: ServerProblem; confirm?: Full['confirm'] } = {}) =>
    ({ pairing: { code: null, ended: null, againInMs: null, ...its }, problem: more.problem ?? null, confirm: more.confirm ?? null });
  switch (now.state) {
    case 'waiting': return has({ code: clock < now.until ? now.code : null });
    case 'declined': case 'expired': case 'off': case 'brokenOff': return has({ ended: now.state });
    case 'version': return has({}, { problem: tooOld(now.server, version) });
    case 'otherAddress': return at.found ? has({}, { problem: 'elsewhere' }) : has({}, { confirm: { typed: at.typed ?? at.url, seen: now.says } });
    case 'refused': {
      const is = refusal(now.why);
      if (is && 'problem' in is) return has({}, is);
      return has({ ended: is?.ended ?? 'brokenOff', againInMs: is && now.againMs !== null ? Math.max(0, now.againMs - Math.max(0, clock - since)) : null });
    }
    default: return has();
  }
}

/* ---------------------------------- the line ---------------------------------- */

/** Those after which it isn't let in again before somebody does something. */
const NOT_ITS_SERVER: Partial<Record<WhyNot, PageStatus['link']>> = { removed: 'removed', unknown: 'unknown', changed: 'posing', taken: 'twice' };
const AWAY: Partial<Record<WhyNot, ServerProblem>> = { otherAddress: 'elsewhere', not_home: 'notHome', proxied: 'proxied', this_computer: 'self', certificate: 'certificate' };
/** What keeps a line from being let in, where that is about the server or the way to it. */
export const lineProblem = (why: WhyNot): ServerProblem | null => AWAY[why] ?? null;
/** Somebody has to ask the server again. */
export const asksAnew = (link: LinkNow): boolean => link.state === 'refused' && link.why in NOT_ITS_SERVER;
/**
 * Who has refused the line, where somebody has to ask again. 'itsOwn': the server whose key is stored, for these words count only once it has signed them (link.ts greet).
 * 'anybody': another one answers there, or nothing can be said. (`taken` is only the code with which a line was closed, and that needs no proof.) null: nobody has.
 */
export const refusedBy = (link: LinkNow): 'itsOwn' | 'anybody' | null =>
  (link.state !== 'refused' || !asksAnew(link) ? null : link.why === 'unknown' || link.why === 'removed' ? 'itsOwn' : 'anybody');
/**
 * Where "Ask again" goes: to where the line was refused, or once more to where the last request went. null: neither is there.
 *   Its own server has refused the line     There: that is the one to ask, whatever was asked before.
 *   Anybody else has                        To the address that somebody has typed for the last request, unless the last try there has shown that the server that was asked
 *                                           is gone from it. Without such an address to where the line was refused.
 *   Nobody has                              To where the last request went.
 */
export function asksAgainAt(refused: ReturnType<typeof refusedBy>, last: { typed: boolean; isGone: boolean } | null): 'refused' | 'last' | null {
  if (!refused) return last && 'last';
  return refused === 'anybody' && last?.typed && !last.isGone ? 'last' : 'refused';
}

function linkOf(link: LinkNow | undefined, server: string | null, own: string): Pick<PageStatus, 'link' | 'why'> {
  if (link?.state === 'connected') return { link: 'ok', why: null };
  if (link?.state !== 'refused') return { link: 'away', why: null };
  if (link.why === 'version') return { link: 'versions', why: tooOld(server, own) };
  const not = NOT_ITS_SERVER[link.why];
  return not ? { link: not, why: null } : { link: 'away', why: lineProblem(link.why) };
}

/* ---------------------------------- the hardware test ---------------------------------- */

const processorIn = (report: HwDetectReport | null) => report?.methods.find((m) => m.hwAccel === 'none');
/** The whole test is over, and nothing here converts. */
const nothingWorks = (report: HwDetectReport | null) => !!report && !report.incomplete && !report.part && !report.methods.some((m) => m.works);

/** What somebody waits for isn't there yet: how fast its processor is, or that this can't be measured. */
export function isUntested(report: HwDetectReport | null): boolean {
  const its = processorIn(report);
  if (!its) return !report || !!report.incomplete;
  return its.works ? its.speed?.fullHd === undefined : untested(its);
}
/** The test was given up long enough ago. */
export const startsAgain = (began: number, now: number): boolean => now - began >= testLimits.mostMs + testLimits.againMs;
/** The key of the processor, when the hardware test is through with it and only its speed is missing. */
function onlyItsSpeed(report: HwDetectReport | null): string | null {
  const its = processorIn(report);
  return report && its?.works && !its.incomplete && !report.part ? methodDeviceKey(its, report.platform) : null;
}
/**
 * What is missing isn't tested now: this computer is to have its rest, or converts a film (one whose converter stands still is no work: main.ts idle), or only the
 * processor's speed is missing, and that is measured only when somebody asks for it.
 */
function testWaits(p: Pick<PageParts, 'guest' | 'program' | 'report' | 'keptFromTest'>): boolean {
  const its = onlyItsSpeed(p.report());
  return p.guest().rests || !!p.program()?.runs.some(({ stillSince }) => stillSince === null) || (its !== null && p.keptFromTest(its));
}
/**
 * What is to begin again now, by itself, for somebody who has waited in vain. 'all': the whole test, which hasn't come to its end. Else the devices whose speed alone is
 * missing: the processor. All others keep their results then, or its cards would be tested again and again for as long as something keeps the processor from its test.
 */
export function testsAgain(p: Pick<PageParts, 'guest' | 'program' | 'report' | 'testBegan' | 'keptFromTest'>, now: number): 'all' | string[] | null {
  const [began, report] = [p.testBegan(), p.report()];
  if (began === null || !startsAgain(began, now) || !isUntested(report) || testWaits(p)) return null;
  const its = onlyItsSpeed(report);
  return its === null ? 'all' : [its];
}

/** Its cards by their keys: first those that work, each by the best of its methods. */
function cardsByKey(report: HwDetectReport): Map<string, Hardware['cards'][number]> {
  const best = new Set(devicesOf(report, null).map(({ id }) => id));
  const keyIn = (m: HwMethodResult) => methodDeviceKey(m, report.platform);
  const good = report.methods.filter((m) => m.hwAccel !== 'none' && best.has(`local:${m.id}`));
  const working = new Set(good.map(keyIn));
  const failed = new Map<string, HwMethodResult>();
  for (const m of report.methods) {
    const key = keyIn(m);
    if (m.hwAccel === 'none' || !m.deviceName || untested(m) || working.has(key)) continue;
    // (Most likely that is no card at all, and a PC without one has no fault.)
    if (report.platform === 'win32' && makerOf(m) === 'unknown') continue;
    // The first of its methods that was tested says why, if one was: that this FFmpeg lacks another one's encoder says nothing about the card.
    if (!failed.has(key) || (m.available && !failed.get(key)!.available)) failed.set(key, m);
  }
  const cards = new Map<string, Hardware['cards'][number]>();
  for (const m of good) cards.set(keyIn(m), { name: plainName(m.deviceName ?? m.label), works: true, error: null, fullHd: m.speed?.fullHd?.times ?? null, fourKHdr: m.speed?.hdr4k?.times ?? null });
  for (const [key, m] of failed) cards.set(key, { name: plainName(m.deviceName!), works: false, error: m.error, fullHd: null, fourKHdr: null });
  return cards;
}

/* In the background a program has no desktop, and there are cards that need one. */

/** What the graphics cards did in the session of somebody who is signed in, by their keys: these work there, and these didn't in the background when that was tried. */
export interface CardsThere { work: string[]; failedHere: string[] }

/** The cards that somebody thinks could work and that don't, by their keys, once a whole test is over. */
function failingCards(report: HwDetectReport | null): Map<string, string> {
  if (!report || report.incomplete || report.part) return new Map();
  return new Map([...cardsByKey(report)].flatMap(([key, { name, works }]) => (works ? [] : [[key, name] as const])));
}
export const cardsThere = (work: string[], report: HwDetectReport | null): CardsThere => ({ work, failedHere: [...failingCards(report).keys()] });

/** A card by its key and its name: another one, or this one at another place, is a new one. */
const cardId = (key: string, name: string) => `${key} ${name}`;
/** What is kept when somebody has chosen to stay in the background: the cards that are there now and work only while somebody is signed in, also those of an earlier answer. */
export function cardsThatStay(p: Pick<PageParts, 'kept' | 'report' | 'cardsThere'>): string[] {
  const { stays } = p.kept();
  return [...failingCards(p.report())].filter(([key, name]) => p.cardsThere()?.work.includes(key) || stays.includes(cardId(key, name))).map(([key, name]) => cardId(key, name));
}

/** The most that somebody can say of the cards, and how long the key of one can be. */
const MOST_CARDS = 100;
const LONGEST_KEY = 1000;
/** The keys of the cards that work, out of what an icon says (hwdetect.ts TriedCard). null: it is nothing of that kind. */
export function readCards(body: unknown): string[] | null {
  const cards: unknown = isObject(body) ? (body as { cards?: unknown }).cards : null;
  if (!Array.isArray(cards) || cards.length > MOST_CARDS) return null;
  const work: string[] = [];
  for (const card of cards) {
    const { key, works }: { [member in keyof TriedCard]?: unknown } = objectOr(card);
    if (typeof key !== 'string' || key.length > LONGEST_KEY || typeof works !== 'boolean') return null;
    if (works) work.push(key);
  }
  return work;
}

function hardwareOf(p: PageParts, now: number): Hardware {
  const report = p.report();
  const its = processorIn(report);
  const processor = its?.works ? { name: nameOfProcessor(its), fullHd: its.speed?.fullHd?.times ?? null } : null;
  const { stays } = p.kept();
  const isSettled = (key: string, name: string) => p.started === 'background' && stays.includes(cardId(key, name));
  const cards = report ? [...cardsByKey(report)].map(([key, card]): Hardware['cards'][number] => (!card.works && isSettled(key, card.name) ? { ...card, stays: true } : card)) : [];
  const needDesktop = [...failingCards(report)].filter(([key]) => p.cardsThere()?.work.includes(key));
  const figures = [...cards.map(({ fourKHdr }) => fourKHdr), processor?.fullHd ? processor.fullHd * speedFactors.processor.above1080Hdr : null].filter((times) => times !== null);
  const test = (): Pick<Hardware, 'test' | 'error' | 'againInMs'> => {
    const is = (state: Hardware['test'], error: string | null = null, againInMs: number | null = null) => ({ test: state, error, againInMs });
    // (In the words of the hardware report, for which the page has its own.)
    if (!p.complete()) return is('broken', 'ffmpeg was not found.');
    const runs = p.detecting();
    if (!runs && nothingWorks(report)) return is('broken', its?.error ?? report!.methods.find((m) => m.error)?.error);
    if (!runs && !isUntested(report)) return is('done');
    const passed = Math.max(0, now - (p.testBegan() ?? now));
    if (passed < testLimits.mostMs) return is('running');
    return is('unfinished', null, testWaits(p) ? null : Math.max(0, testLimits.mostMs + testLimits.againMs - passed));
  };
  return {
    ...test(), processor, cards, fourKHdr: figures.length ? Math.max(...figures) : null,
    cardNeedsDesktop: (needDesktop.find((card) => !isSettled(...card)) ?? needDesktop[0])?.[1] ?? null,
    remote: p.remote(), battery: p.guest().state.battery, networkMbps: lineMbps(p.program()?.line ? { ...p.program()!.line!, at: null } : undefined),
  };
}

/* ---------------------------------- the page ---------------------------------- */

function statusNow(p: PageParts): PageStatus {
  const [program, about, report] = [p.program(), p.about(), p.report()];
  const { state: guest, busy } = p.guest();
  const inUse = guest.inUse && guest.onlyWhenUnused;
  const failed = p.updateFailed();
  return {
    ...linkOf(program?.link, p.serverVersion(), p.version), lostMs: program?.lostMs ?? null,
    films: about?.films ?? program?.runs.length ?? 0, paused: guest.paused, battery: guest.battery, inUse, noIcon: inUse && busy === 'noReport', testing: program?.testing ?? false,
    broken: !p.complete() ? 'ffmpeg' : nothingWorks(report) ? 'nothing' : null,
    hasCard: !!report?.methods.some((m) => m.hwAccel !== 'none' && m.works), othersHaveCard: about?.othersHaveCard ?? false,
    // (That it went wrong this computer knows first, and also while its server is away.)
    update: failed ? { to: failed, waits: null, failed: true } : about?.update ? { ...about.update } : null,
  };
}

export function workerPage(p: PageParts, access: 'view' | 'full', now = Date.now()): WorkerPage {
  const [kept, pairing, paired] = [p.kept(), p.pairing(), p.paired()];
  const page = {
    version: p.version, startId: p.startId, access, step: stepOf(kept, pairing, paired), name: kept.name || p.hostname,
    serverName: pairing?.server.name ?? paired?.name ?? null, status: paired ? statusNow(p) : null,
  };
  if (access === 'view') return { ...page, full: null };
  const [search, chosen, typed, after, left] = [p.search(), p.chosen(), p.typed(), p.sleepAfterS(), p.left()];
  const approval = pairing && approvalOf(pairing, p.version, now);
  const seen = (s: FoundServer) => seenServer(s, p.thisComputer);
  const insteadOf = pairing?.key && paired && paired.key !== pairing.key ? paired.name : null;
  return {
    ...page,
    full: {
      mode: p.started,
      ...(p.mode() !== p.started && { modeWaits: p.person() === false ? 'setup' : 'person' }),
      server: pairing ? { ...pairing.server, problem: approval!.problem } : paired ? storedServer(paired, p.serverVersion()) : chosen && seen(chosen),
      onlyWhenUnused: p.guest().state.onlyWhenUnused,
      ...(left && { leaveHeard: left.heard, ...(!left.heard && { left: left.name }) }),
      sleepsAfterMin: after === null ? null : Math.ceil(after / 60),
      search: search && { sinceMs: search.sinceMs, found: search.found.map(seen) },
      typed: typed && typed.seen === null ? { text: typed.text, problem: typed.problem } : null,
      confirm: approval?.confirm ?? (typed && typed.seen !== null ? { typed: typed.text, seen: typed.seen } : null),
      pairing: approval && { ...approval.pairing, ...(insteadOf !== null && { insteadOf }) },
      hardware: paired ? hardwareOf(p, now) : null,
    },
  };
}

/* ---------------------------------- the icon ---------------------------------- */

/** What the icon of a session shows (VibeWorkerTray.cs): it is told every few seconds, as the answer to its report. */
export interface SessionAnswer {
  /** The first of these that holds, as on the page. setup: no server is paired. changed: the server has another key than the one that was stored. update: one waits. */
  state: 'setup' | 'removed' | 'unknown' | 'changed' | 'twice' | 'versions' | 'broken' | 'away' | 'paused' | 'battery' | 'inUse' | 'testing' | 'converting' | 'update' | 'ready';
  films: number;
  serverName: string | null;
  paused: boolean;
  onlyWhenUnused: boolean;
  /** For somebody who doesn't look: Windows shows it once. update: one went wrong. */
  message: 'removed' | 'unknown' | 'changed' | 'update' | null;
  /** Somebody has chosen that it runs like this, and it doesn't yet. */
  switchTo: Full['mode'] | null;
  /** PageParts.choice: by this the icon knows one that it has seen to from the same one chosen anew. */
  choice: string | null;
  /** A card fails here in the background: the icon of the person at setup is to try the cards in its session (POST /local/cards). */
  tryCards: boolean;
}

const LINK_STATES: Partial<Record<PageStatus['link'], SessionAnswer['state']>> = { removed: 'removed', unknown: 'unknown', posing: 'changed', twice: 'twice', versions: 'versions' };
function sessionState(s: PageStatus | null): SessionAnswer['state'] {
  if (!s) return 'setup';
  const link = LINK_STATES[s.link];
  if (link) return link;
  if (s.broken) return 'broken';
  if (s.link === 'away') return 'away';
  if (s.paused) return 'paused';
  if (s.battery) return 'battery';
  if (s.inUse) return 'inUse';
  if (s.testing) return 'testing';
  if (s.films) return 'converting';
  return s.update && !s.update.failed ? 'update' : 'ready';
}

export function sessionAnswer(p: PageParts): SessionAnswer {
  const [paired, started, mode, { paused, onlyWhenUnused }] = [p.paired(), p.started, p.mode(), p.guest().state];
  const status = paired && statusNow(p);
  const state = sessionState(status);
  const message = state === 'removed' || state === 'unknown' || state === 'changed' ? state : status?.update?.failed ? 'update' : null;
  const there = p.cardsThere();
  // (Over Remote Desktop Windows may keep the cards from that session as well, and what is said of one counts until the program ends.)
  const tryCards = started === 'background' && !p.detecting() && p.guest().remote === false && [...failingCards(p.report()).keys()].some((key) => !there?.failedHere.includes(key));
  return { state, films: status?.films ?? 0, serverName: paired?.name ?? null, paused, onlyWhenUnused, message, switchTo: mode === started ? null : mode, choice: p.choice(), tryCards };
}

/** The report of an icon, which every account can send. null: it is none. */
export function readSession(body: unknown): SessionReport | null {
  if (!isObject(body)) return null;
  const { session, idleMs, fullScreen, locked, remote, going } = body as { [member in keyof SessionReport]?: unknown };
  // (Windows counts sessions with 32 bits.)
  if (typeof session !== 'number' || !Number.isInteger(session) || session < 0 || session >= 2 ** 32) return null;
  if (typeof idleMs !== 'number' || !Number.isFinite(idleMs) || idleMs < 0) return null;
  if (typeof fullScreen !== 'boolean' || typeof locked !== 'boolean' || typeof remote !== 'boolean') return null;
  if (going !== undefined && going !== 'sleep' && going !== 'shutdown') return null;
  return { session, idleMs, fullScreen, locked, remote, ...(going && { going }) };
}
