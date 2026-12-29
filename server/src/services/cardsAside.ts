/**
 * Graphics cards that are set aside. One that has failed in a film gets no new conversion until it has passed a test of its own: one
 * short conversion on that card alone. Meanwhile the other cards of the list get its films, and behind them its computer's processor
 * (gpuSelect.ts processorStandsIn).
 *
 * A failure alone doesn't say that it was the card: the film can be damaged there, or the computer have no network. So the card is only
 * suspected at first (suspect), and set aside when another device has made the very place at which it failed (placeMade). When the
 * processor of its own computer fails in that film as well, before it or after it, it wasn't the card (clearSuspects). For some minutes
 * the film itself avoids a card that was suspected, and any machine that has failed when no other could go on at once (avoid).
 *
 * When it is tested: at once, after a few minutes, then every hour (retestTiming), and whenever Vibe starts. One that fails in
 * another film within a day of passing has shown that its test says little: it is held, for an hour at first and then for twice as
 * long each time, and isn't tested before that is over. A whole hardware test in which it works brings it back as well, and a new
 * driver starts everything afresh. So does another card in its place, also with the same driver.
 *
 * The first half is pure. The second keeps the list, in memory and in the settings, and has the cards tested while they are watched
 * (watchCardsAside). Who tests them is said in cardTester: hwdetect.ts for this server's, workers/registry.ts for those of a worker,
 * which is asked. The times are kept here for all of them. What films have shown a moment ago is in memory only.
 */
import path from 'node:path';
import type { CardAsideInfo, HwAccel, HwDetectReport, TranscodeTarget } from '@mediamax/shared';
import { logger } from '../util/log.js';
import { redactUrl } from '../util/redact.js';
import { logActivity } from './activity.js';
import { anotherModel, configuredTargets, methodDeviceKey, modelOf, processorGetsFilms, processorStandsIn, resolveTarget, type ResolvedTarget } from './gpuSelect.js';
import { HW_LABELS } from './hwaccel.js';
import { speedMemory } from './keepUp.js';
import { getKv, getSettings, setKv } from './settings.js';

const log = logger('cards');
const KV = 'transcodeCardsAside';

/** A card that is set aside, or was until it passed its test. */
export interface CardRecord {
  /** ResolvedTarget.physicalKey: all that the card can do is set aside together. */
  key: string;
  /** The method with which it failed, and is tested. */
  hwAccel: HwAccel;
  /** What its computer's report calls it (null: it has no key there). */
  deviceKey: string | null;
  name: string;
  driverVersion: string | null;
  /** Which model it is (gpuSelect.ts modelOf). null: not known. (What older versions have stored doesn't say.) */
  pciId: string | null;
  /** The converter's words. */
  why: string;
  /** A file of this server; null: an address, which may hold a password. */
  film: string | null;
  /** null: it passed, and is remembered for a day. */
  since: number | null;
  /** How many tests it has had since then without passing one. (Of its whole computer: counted when it is asked for, whatever comes of it.) */
  tests: number;
  nextAt: number | null;
  passedAt: number | null;
  /** How often in a row it has failed again within a day of passing. */
  holds: number;
  heldUntil: number | null;
  /** `ranAt` of its computer's report when it failed. */
  reportRanAt: string | null;
}

/** `film` can be an address here: that is only compared, never kept (setAside). `computer`: the name of the worker it is in (null: this server). */
export type FailedCard = Pick<CardRecord, 'key' | 'hwAccel' | 'deviceKey' | 'name' | 'driverVersion' | 'pciId' | 'why' | 'film' | 'reportRanAt'> & { computer: string | null };

/**
 * 'busy': it couldn't be tried just now, as when there is no free place on it. 'unreachable': its computer is offline. 'byReport': its
 * computer can't test one card alone and tests everything now. What that finds out comes with its report (reportArrived).
 */
export type CardTest = { works: boolean; error: string | null } | 'busy' | 'unreachable' | 'byReport';

/**
 * When a card is tested: `stepsMs` after it has failed, then every `thenMs`. `wholeStepsMs`: where each time everything is tested, which
 * keeps a computer busy for a minute or more. (Chosen, not measured: to be changed here.)
 */
export const retestTiming = { stepsMs: [0, 60_000, 300_000, 1_800_000], wholeStepsMs: [0, 1_800_000], thenMs: 3_600_000, busyMs: 300_000, dayMs: 86_400_000, holdMs: 3_600_000, maxHoldMs: 86_400_000 };

/* ------------------------------- the rules ------------------------------- */

const anotherDriver = (a: string | null | undefined, b: string | null | undefined): boolean => !!a && !!b && a !== b;

/** It has failed in a film. `was`: what is still known of it. null and null are the same film: that it is another one has to be known. */
export function cardFailed(was: CardRecord | undefined, card: FailedCard, now: number): CardRecord {
  const { key, hwAccel, deviceKey, name, driverVersion, pciId, why, film, reportRanAt } = card;
  // (Some films are too much for a card for good: the same one says nothing new about it.)
  const again = was?.passedAt != null && now - was.passedAt < retestTiming.dayMs && film !== was.film && !anotherDriver(driverVersion, was.driverVersion) && !anotherModel(card, was);
  const holds = again ? was.holds + 1 : 0;
  const heldUntil = again ? now + Math.min(retestTiming.holdMs * 2 ** (holds - 1), retestTiming.maxHoldMs) : null;
  return { key, hwAccel, deviceKey, name, driverVersion, pciId, why, film, reportRanAt, since: now, tests: 0, nextAt: heldUntil ?? now, passedAt: null, holds, heldUntil };
}

/** It has been tested, or couldn't be. */
export function cardTested(was: CardRecord, result: CardTest, now: number): CardRecord {
  if (was.since === null || result === 'unreachable') return was;
  if (result === 'busy') return { ...was, nextAt: now + retestTiming.busyMs };
  if (typeof result === 'object' && result.works) return { ...was, since: null, nextAt: null, heldUntil: null, passedAt: now };
  const steps = result === 'byReport' ? retestTiming.wholeStepsMs : retestTiming.stepsMs;
  const next = steps.map((ms) => was.since! + ms).find((at) => at > now);
  return { ...was, tests: was.tests + 1, nextAt: next ?? now + retestTiming.thenMs };
}

/** Vibe has started on its computer, perhaps because somebody has mended something there. */
export function cardAtStart(was: CardRecord, now: number): CardRecord {
  return was.since === null || (was.heldUntil !== null && now < was.heldUntil) ? was : { ...was, nextAt: now };
}

/* ------------------------------- the list ------------------------------- */

/** How the keys of a computer's devices begin (null: this server's). */
export const cardsOf = (workerId: string | null) => (workerId ? `worker:${workerId}:` : 'local:');
export const workerOf = (key: string): string | null => /^worker:([^:]+):/.exec(key)?.[1] ?? null;

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** A stored record, whatever has become of it there; null: nothing can be made of it. */
function readRecord(stored: unknown): CardRecord | null {
  const r = (stored && typeof stored === 'object' ? stored : {}) as Record<keyof CardRecord, unknown>;
  const [key, since, passedAt] = [text(r.key), number(r.since), number(r.passedAt)];
  if (!key || typeof r.hwAccel !== 'string' || !Object.hasOwn(HW_LABELS, r.hwAccel) || (since === null && passedAt === null)) return null;
  return {
    key, hwAccel: r.hwAccel as HwAccel, deviceKey: text(r.deviceKey), name: text(r.name) ?? key, driverVersion: text(r.driverVersion), pciId: text(r.pciId), why: text(r.why) ?? '', film: text(r.film), reportRanAt: text(r.reportRanAt),
    since, tests: number(r.tests) ?? 0, nextAt: since === null ? null : number(r.nextAt) ?? since, passedAt, holds: number(r.holds) ?? 0, heldUntil: number(r.heldUntil),
  };
}

let known: Map<string, CardRecord> | null = null;
/** By key. Every start of a conversion asks, so the stored list is read only once. */
function cards(): Map<string, CardRecord> {
  if (!known) {
    const stored = getKv<unknown>(KV, []);
    known = new Map((Array.isArray(stored) ? stored : []).flatMap((x) => readRecord(x) ?? []).map((c) => [c.key, c]));
  }
  return known;
}

/**
 * The addresses of films, by the key of the card that failed in them last: its record doesn't have it. Only here, never stored and
 * never in the log, for it may hold a password. So after a restart nobody can tell two of them apart.
 */
const addresses = new Map<string, string>();

/** Writes to the database. When that fails (the disk is full) the film that has just lost its card goes on all the same. */
function write(what: () => void) {
  try {
    what();
  } catch (e) {
    log.warn(`Could not save which graphics cards are set aside: ${(e as Error).message}`);
  }
}

/** Keep the list as it is now, without those that passed more than a day ago. */
function store() {
  const now = Date.now();
  for (const c of [...cards().values()]) if (c.passedAt !== null && now - c.passedAt >= retestTiming.dayMs) cards().delete(c.key);
  for (const key of addresses.keys()) if (!cards().has(key)) addresses.delete(key);
  write(() => setKv(KV, [...cards().values()]));
}

const listeners = new Set<() => void>();
/** Hear when a card is set aside and when one is back. Call what this answers to hear no more. */
export function onCardChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
const tell = () => {
  for (const hear of listeners) hear();
};

export const isAside = (key: string): boolean => (cards().get(key)?.since ?? null) !== null;

/**
 * Whether the device of an entry is set aside. Everybody who chooses asks here: the list of entries, Basic mode with its sentence, and
 * the plan of the codec. As long as nobody knows which card the entry means (`placeOnly`), each one of its computer that failed in the
 * same way of converting counts as this one: a card that works does without films for a few minutes then, but none goes to a broken one.
 */
export const deviceAside = ({ physicalKey, placeOnly, workerId, hw }: Pick<ResolvedTarget, 'physicalKey' | 'placeOnly' | 'workerId' | 'hw'>): boolean =>
  isAside(physicalKey) || (!!placeOnly && cardsAside(workerId).some((c) => c.hwAccel === hw));

/** The cards of one computer that are set aside now (null: this server's). */
export const cardsAside = (workerId: string | null): CardRecord[] => [...cards().values()].filter((c) => c.since !== null && c.key.startsWith(cardsOf(workerId)));

/**
 * What the admin pages say of them. `report`: that computer's. `canConvert`: its processor can be given a film now (a worker is online and
 * may help, and the processor makes H.264 there). It goes on when it also has an entry of its own, or when it stands in for a card that has
 * one, unless that entry leaves out what a processor makes. (This server's is the last resort for every film as long as CPU fallback is
 * on, whatever the entries are for.) Nor does it while another card of the list takes the films of that entry: `anotherCard` knows. In
 * Basic mode this server's does unless a card that works is switched on, and that of a computer that helps gets films like its card.
 */
export function cardsAsideInfo(workerId: string | null, report: HwDetectReport | null, canConvert: boolean, anotherCard: (entryId: string) => boolean): CardAsideInfo[] {
  const aside = cardsAside(workerId);
  if (!aside.length) return [];
  const t = getSettings().transcoding;
  const entries = configuredTargets(t).filter((x) => (x.workerId ?? null) === workerId);
  const failed = (x: TranscodeTarget) => deviceAside(resolveTarget(x, report, t, report?.platform));
  const lastResort = workerId === null && t.softwareFallback !== false;
  const processor = canConvert && (t.mode === 'advanced'
    ? entries.some((x) => (lastResort || processorGetsFilms(x)) && (x.hwAccel === 'none' || (processorStandsIn(t, workerId) && failed(x))) && !anotherCard(x.id))
    : workerId !== null || entries.every(failed));
  return aside.map(({ deviceKey, name, since }) => ({ deviceKey, name, since: new Date(since!).toISOString(), processor }));
}

/** How a line in the log begins that is about one conversion. */
const about = (job?: string) => (job ? `Conversion ${job}: ` : '');

/**
 * A card has failed in a film: it is offered to nobody until it works again. false: it already was set aside, or it is a processor.
 * `job`: the conversion in which it failed, for the log.
 */
export function setAside(card: FailedCard, job?: string): boolean {
  if (card.hwAccel === 'none' || card.key.endsWith(':cpu') || isAside(card.key)) return false;
  const was = cards().get(card.key);
  const file = card.film && path.isAbsolute(card.film) ? card.film : null;
  const [last, address] = [addresses.get(card.key), file ? null : card.film];
  const why = redactUrl(card.why).trim().slice(0, 300);
  const both = was && last && address;
  const c = { ...cardFailed(both ? { ...was, film: last } : was, { ...card, why, film: both ? address : file }, Date.now()), film: file };
  cards().set(c.key, c);
  if (address) addresses.set(c.key, address);
  else addresses.delete(c.key);
  store();
  const held = c.heldUntil ? `, and not before ${new Date(c.heldUntil).toISOString()} since it has failed again within a day of passing` : '';
  log.warn(`${about(job)}${c.name} (${c.key}) failed in a film and is set aside until it passes its test${held}: ${c.why}`);
  write(() => logActivity('transcoding', `${card.computer ? `${card.computer}: ` : ''}${c.name} failed in a film and is set aside until it passes its test`, { severity: 'warning' }));
  tell();
  look();
  return true;
}

/** Nothing is known of this card any more. `what`: what that means for one that was set aside. */
function forget(c: CardRecord, what: string) {
  cards().delete(c.key);
  store();
  if (c.since !== null) back(c, what);
}

/** It isn't set aside any more. */
function back(c: CardRecord, what: string) {
  // (A film that failed on it before this shows nothing about it any more.)
  suspicions = suspicions.filter((s) => s.card.key !== c.key);
  // (What films found out about its speed may be from when it was already failing.)
  speedMemory.clear(`${c.key}|`);
  log.info(`${c.name} (${c.key}) ${what}`);
  tell();
}

/** One more thing is known of a card that is set aside: `result`, found out by `test`. */
function learned(c: CardRecord, result: CardTest, test: string) {
  const now = cardTested(c, result, Date.now());
  if (now === c) return;
  cards().set(c.key, now);
  store();
  const why = typeof result === 'object' ? result.error : result === 'busy' ? 'it couldn\'t be tried just now' : 'its computer tests everything now, and its report will say more';
  if (now.since === null) back(c, `is used again: it has passed ${test}`);
  else log.debug(`${c.name} (${c.key}) stays set aside: ${why}. Its next test is at ${new Date(now.nextAt!).toISOString()}`);
}

/**
 * A computer's report has come (null: this server's). Workers send the one they have each time they connect, so what counts is
 * whether it is another one than when the card failed. (By its time, but never whether that is later: each computer has its own clock.)
 */
export function reportArrived(workerId: string | null, report: HwDetectReport): void {
  const prefix = cardsOf(workerId);
  /** What it says about a card, the method with which that failed, if that works, and whether another model has its place now. */
  const said = (c: Pick<FailedCard, 'key' | 'deviceKey' | 'hwAccel' | 'pciId'>) => {
    const device = c.deviceKey ?? c.key.slice(prefix.length);
    const its = report.methods.filter((m) => (m.deviceKey || m.available) && methodDeviceKey(m, report.platform) === device);
    // (Of a card that waits for its turn, or hangs, a report still tells what an earlier test has found.)
    return { its, works: its.find((m) => m.hwAccel === c.hwAccel && m.works && !m.incomplete), replaced: its.some((m) => anotherModel(c, { pciId: modelOf(m, report) })) };
  };
  noSuspects(suspicions.filter(({ card }) => card.key.startsWith(prefix) && said(card).replaced), 'its computer has another card now');
  // (Those that are only suspected are in no list yet, or there as having passed before.)
  const passed = suspicions.filter(({ card }) => card.key.startsWith(prefix) && report.ranAt !== card.reportRanAt && !!said(card).works);
  noSuspects(passed, 'it has passed a new hardware test');
  for (const c of [...cards().values()].filter(({ key }) => key.startsWith(prefix))) {
    const { its, works, replaced } = said(c);
    if (replaced || (!its.length && !report.incomplete)) forget(c, 'is no longer set aside: its computer has another card now, or none');
    else if (works && anotherDriver(works.driverVersion, c.driverVersion)) forget(c, 'is used again: it works with another driver');
    else if (works && report.ranAt !== c.reportRanAt) learned(c, { works: true, error: null }, 'a new hardware test');
  }
}

/** Forget all cards whose key begins like this, and what films have shown about them: 'worker:<id>:' when a computer is removed. */
export function forgetCards(prefix: string): void {
  avoided = avoided.filter((a) => !a.key.startsWith(prefix));
  suspicions = suspicions.filter((s) => !s.card.key.startsWith(prefix));
  failedProcessors = failedProcessors.filter((p) => !p.computer.startsWith(prefix));
  const gone = [...cards().values()].filter((c) => c.key.startsWith(prefix));
  if (!gone.length) return;
  for (const c of gone) cards().delete(c.key);
  store();
  tell();
}

/* ------------------------------- what a film shows ------------------------------- */

/** For so long a film avoids a machine that it had to leave, and for so long its card can be shown to be at fault. (Chosen, not measured.) */
export const suspectMs = 600_000;
const recent = ({ at }: { at: number }) => Date.now() - at < suspectMs;

/** The machines that films had to leave. A film is known by its input. In memory only, and never in the log: that may hold a password. */
let avoided: { input: string; key: string; why: string; slow: boolean; at: number }[] = [];
/** The cards that failed in films, each with the place in the film (seconds) and the conversion: so far nobody has shown that it was the card. */
let suspicions: { card: FailedCard; input: string; atSec: number; at: number; job?: string }[] = [];
/** The computers ('local:' or 'worker:<id>:') whose processor has failed in a film. */
let failedProcessors: { input: string; computer: string; at: number }[] = [];

/**
 * The film has left this machine, whoever is to blame: for `suspectMs` it isn't offered to this film while there is another. `key`: that of
 * a device, or what the keys of all devices of its computer begin with (cardsOf). `slow`: nothing has failed there, it was only too slow for the film.
 */
export function avoid(input: string, key: string, why: string, o: { slow?: true } = {}): void {
  avoided = avoided.filter((a) => recent(a) && !(a.input === input && a.key === key));
  avoided.push({ input, key, why, slow: !!o.slow, at: Date.now() });
}

/** A film is still open: the machines that were too slow for it go on being avoided, however long it plays. */
export function keepAvoiding(input: string): void {
  for (const a of avoided) if (a.slow && a.input === input && recent(a)) a.at = Date.now();
}

const reasons = (input: string, key: string) => avoided.filter((a) => a.input === input && (a.key === key || a.key === cardsOf(workerOf(key))) && recent(a));
/** Why this film avoids a machine; null: it may use it. */
export const avoidedIn = (input: string, key: string): string | null => reasons(input, key)[0]?.why ?? null;
/** Whether it does so only because it was too slow there. */
export function onlyTooSlowIn(input: string, key: string): boolean {
  const why = reasons(input, key);
  return why.length > 0 && why.every(({ slow }) => slow);
}

/**
 * It failed in this film at this place: for `suspectMs` this film isn't offered to it, and whoever makes that place proves that it was the
 * card. false: that can't be, for the processor of its computer has failed in this film a moment ago; the film only avoids it.
 */
export function suspect(card: FailedCard, input: string, atSec: number, job?: string): boolean {
  avoid(input, card.key, card.why);
  if (failedProcessors.some((p) => p.input === input && card.key.startsWith(p.computer) && recent(p))) return false;
  suspicions = suspicions.filter((s) => recent(s) && !(s.input === input && s.card.key === card.key && s.atSec === atSec));
  suspicions.push({ card, input, atSec, at: Date.now(), job });
  return true;
}

/** Whether a card is suspected in this film: only then does it matter who makes which place. */
export const isSuspected = (input: string): boolean => suspicions.some((s) => s.input === input && recent(s));

/** It wasn't these cards, or nobody can say so any more. */
function noSuspects(cleared: typeof suspicions, why: string, job?: string) {
  suspicions = suspicions.filter((s) => !cleared.includes(s));
  for (const s of cleared) log.debug(`${about(job ?? s.job)}${s.card.name} (${s.card.key}) isn't suspected any more: ${why}`);
}

/**
 * `byKey` has made this stretch of the film: other cards that failed in it since they last passed their test are set aside. A failure
 * from before that pass proves nothing any more (back); the film only goes on avoiding the card.
 */
export function placeMade(input: string, byKey: string, fromSec: number, toSec: number): void {
  const proved = suspicions.filter((s) => s.input === input && s.card.key !== byKey && s.atSec >= fromSec && s.atSec < toSec);
  suspicions = suspicions.filter((s) => !proved.includes(s));
  for (const s of proved) if (recent(s)) setAside(s.card, s.job);
}

/**
 * The processor of a computer ('local:' or 'worker:<id>:') has failed in this film, in the conversion `job`: it wasn't a card there, nor is it
 * one that fails in the film within `suspectMs` from now on.
 */
export function clearSuspects(input: string, computer: string, job?: string): void {
  failedProcessors = failedProcessors.filter((p) => recent(p) && !(p.input === input && p.computer === computer));
  failedProcessors.push({ input, computer, at: Date.now() });
  noSuspects(suspicions.filter((s) => s.input === input && s.card.key.startsWith(computer)), 'the processor of its computer has failed in that film as well', job);
}

/* ------------------------------- their tests ------------------------------- */

/** Test one card, on this server or on a worker. (Said by those who can: they need this module, so it can't ask for them.) */
export const cardTester: { here(c: CardRecord): Promise<CardTest>; there(workerId: string, c: CardRecord): Promise<CardTest> } = {
  here: async () => 'unreachable',
  there: async () => 'unreachable',
};

/** At least this often is looked for tests that are due: a computer that was offline can be back, and this one can have slept. */
const LOOK_MS = 60_000;
/** Start the tests that are due, while the cards are watched. */
let look = () => {};

/**
 * Vibe has started on a computer (null: this server): its cards that are set aside are tested now, unless they are held. That is kept
 * as well: a worker says it only once, and can be gone again before it has answered.
 */
export function startedOn(workerId: string | null): void {
  const now = Date.now();
  const due = cardsAside(workerId).map((was) => [was, cardAtStart(was, now)]).filter(([was, c]) => c !== was);
  for (const [, c] of due) cards().set(c.key, c);
  if (due.length) store();
  look();
}

/** Vibe has started: from now on the cards that are set aside are tested whenever it is time. Call what this answers to end it. */
export function watchCardsAside(): () => void {
  let timer: NodeJS.Timeout | undefined;
  const underTest = new Set<string>();
  const run = async (c: CardRecord) => {
    const workerId = workerOf(c.key);
    let result: CardTest;
    try {
      result = await (workerId ? cardTester.there(workerId, c) : cardTester.here(c));
    } catch (e) {
      result = { works: false, error: (e as Error).message };
    }
    underTest.delete(c.key);
    // (In the meantime it can have come back, and even have failed again: then this says nothing about it.)
    const now = cards().get(c.key);
    if (now && now.since === c.since) learned(now, result, 'its test');
    // (Nobody asks a computer that is gone again and again. But it can have started anew at that moment, and then the test is due.)
    if ((result !== 'unreachable' || cards().get(c.key) !== c) && look === mine) mine();
  };
  const mine = () => {
    clearTimeout(timer);
    const now = Date.now();
    const waiting = [...cards().values()].flatMap((c) => (c.nextAt === null ? [] : [{ c, inMs: c.nextAt - now }]));
    for (const { c, inMs } of waiting) {
      if (inMs > 0 || underTest.has(c.key)) continue;
      underTest.add(c.key);
      void run(c);
    }
    if (waiting.length) timer = setTimeout(mine, Math.min(LOOK_MS, ...waiting.map((w) => w.inMs).filter((ms) => ms > 0))).unref();
  };
  look = mine;
  startedOn(null);
  return () => {
    if (look === mine) look = () => {};
    clearTimeout(timer);
  };
}
