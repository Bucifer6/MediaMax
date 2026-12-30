/**
 * Who converts a film, where that goes by what every device has to spare: puts together what the rule (share.ts) wants to know about the
 * devices that could take the film. How fast they are comes from deviceSpeed.ts, what they have to do from gpuSelect.ts, how their computers
 * are from workers/helpers.ts, and how fast the lines to them from workers/line.ts. All of that is known here: no computer is asked anything. (Only
 * when a figure keeps films from a device for long does somebody look whether it is still true: lookForKeptOut.)
 *
 * Which devices can take a film at all is for gpuSelect.ts to say (buildChain). It gets from here what stands for choice (candidates), who takes
 * no film just now (notNow) and the order (inRuleOrder), or whether a film that is playing goes elsewhere (inPlaceOf, fasterByRule); and where the list
 * decides, what a helper can carry (toSpareAt), who comes last, and who takes a film that is too slow where it is (fasterInList). For both: who takes
 * one from a computer that takes none just now (betterElsewhere).
 *
 * This file, deviceSpeed.ts and transcoder.ts need each other, so nothing of theirs is called while the modules load.
 */
import type { HwDetectReport, ServerSettings, TranscodeTarget } from '@mediamax/shared';
import { logger } from '../util/log.js';
import { againTiming, filmSpeed, getsFilm, keptOut, speedAtBest, speedReport, type FilmWork } from './deviceSpeed.js';
import { configuredTargets, conversionsOn, devicesOf, mbpsOf, newOn, worksOn, type Chain, type Leaving, type ResolvedTarget } from './gpuSelect.js';
import { fits, speedMemory } from './keepUp.js';
import { atLeast, atSkip, fasterPlace, inOrder, shareLimits, toSpare, whoConverts, type DeviceNow, type Here, type Line, type Place, type Question } from './share.js';
import { sentMbps } from './throughput.js';
import { filmMbps, filmWork, workKind, type TranscodeOptions } from './transcoder.js';
import { chosenToHelp, helperNow, helpers, useOf } from './workers/helpers.js';
import { helperLineMbps, serverLineMbps } from './workers/line.js';

const log = logger('placing');
type Transcoding = ServerSettings['transcoding'];

/* ----------------------------- whether it is in use ----------------------------- */

/** Whether films go by the rule: in Advanced mode when that is chosen, in Basic mode while a computer is there that may help. */
export const usesRule = (t: Transcoding): boolean => (t.mode === 'advanced' ? t.balancing === 'automatic' : helpers().length > 0);
/**
 * The same for a film that is playing. In Basic mode one that a helper has converted (`helped`) goes on by the rule also while no helper is there: the
 * films of one that was lost aren't all to end on a small card of this server.
 */
export const filmUsesRule = (t: Transcoding, helped: boolean): boolean => usesRule(t) || (helped && t.mode !== 'advanced');

/** Whether it matters how fast this server is: a film could go to another computer or not, by that. */
export const figuresMatter = (t: Transcoding): boolean =>
  (t.mode === 'advanced' && t.balancing === 'automatic') || chosenToHelp().length > 0 || configuredTargets(t).some((x) => x.workerId);

/** Whether films go to this computer at all, by what somebody has chosen for it: with a list unless that is *Never*, in Basic mode only when it is to help. */
export const mayHelp = (t: Transcoding, workerId: string): boolean => (t.mode === 'advanced' ? useOf(workerId) !== 'never' : helpers().includes(workerId));

/** Whether this computer gets films now: somebody lets it help, it is there, and nothing at that computer speaks against it. */
export const takesFilms = (t: Transcoding, workerId: string): boolean => mayHelp(t, workerId) && helperNow(workerId).takesNew;

/* ------------------------------- who could take it ------------------------------- */

/**
 * What stands for choice, besides this server's processor: in Advanced mode the entries of the list, without those of a computer that is never
 * to help, in Basic mode this server's card and all devices of the helpers. `reportOf`: a worker's hardware report.
 */
export function candidates(t: Transcoding, reportOf: (workerId: string) => HwDetectReport | null): TranscodeTarget[] {
  const configured = configuredTargets(t);
  if (t.mode === 'advanced') return configured.filter((x) => !x.workerId || useOf(x.workerId) !== 'never');
  return [...configured, ...helpers().flatMap((id) => devicesOf(reportOf(id), id))];
}

/**
 * What a film is asked for: `leaving` is what isn't there any more when it begins, `at` the computer that it is playing on already, or is prepared on (null:
 * this server), `playing` and `room` are as in Question.
 */
export interface FilmFacts { opts: TranscodeOptions; leaving?: Leaving; at?: string | null; playing?: boolean; room: Question['serverRoom'] }

/**
 * How much memory a film needs, in bytes: `above1080` when its source is larger than 1080p, `large` when the picture made is. A film that came to
 * a computer within the last `justTakenMs` isn't in what that says of its free memory yet. (To be changed here.)
 */
export const memoryNeeds = { base: 0.5e9, above1080: 1.3e9, large: 2e9, justTakenMs: 60_000 };
const memoryFor = ({ above1080, size }: FilmWork) => (size > 1080 ? memoryNeeds.large : above1080 ? memoryNeeds.above1080 : memoryNeeds.base);

/**
 * Why the computer of this device takes no such film just now, whatever it has to spare; null: it does. (This server is never asked that. And
 * where the film is it has its memory already.)
 */
export function notNow(e: ResolvedTarget, { opts, leaving, at }: Pick<FilmFacts, 'opts' | 'leaving' | 'at'>): string | null {
  if (!e.workerId) return null;
  const { takesNew, freeMemory } = helperNow(e.workerId);
  if (!takesNew) return 'takes no films just now';
  if (freeMemory === null || e.workerId === at) return null;
  const taken = newOn(e.workerId, memoryNeeds.justTakenMs, leaving).reduce((sum, work) => sum + memoryFor(work), 0);
  return freeMemory - taken < memoryFor(filmWork(opts, e)) ? 'has too little free memory' : null;
}

/**
 * Whether a list gives a film to this device only when no other has room: its computer is lost often, or runs a full-screen program. (That
 * somebody has chosen it counts by the rule alone.)
 */
export function comesLast(e: ResolvedTarget): boolean {
  const why = e.workerId ? helperNow(e.workerId).onlyWhenBusy : null;
  return why === 'lostOften' || why === 'fullScreen';
}

/* ------------------------------- the question ------------------------------- */

/** The hardware report of each computer that one of these devices is in (null: this server). They are looked up once: a worker's comes from the database. */
const reportsOf = (offered: ResolvedTarget[]) => new Map([...new Set(offered.map((e) => e.workerId))].map((id) => [id, speedReport(id)]));

/**
 * Whether films have shown in the last week that this device needs a smaller picture than this one's (keepUp.ts speedMemory, as playback.ts levelFor asks it
 * for the film that begins there). Then it is asked only when nobody else does the film comfortably in its full size. Not for longer: how fast the device is
 * says nothing of that, so nobody would ever look whether it has become better.
 */
function needsSmaller(e: ResolvedTarget, opts: TranscodeOptions, leaving: Leaving = {}): boolean {
  const { running } = conversionsOn(e.physicalKey, leaving.film ?? opts.film ?? {}, leaving.ending);
  return !fits(filmWork(opts, e).size, speedMemory.sizeLearned(e.physicalKey, workKind(opts, e.hw, e.codec), running, againTiming.speedMs));
}

/** What the rule is asked about a film and the devices that can take it now. A device's id is that of its entry. */
export function question(offered: ResolvedTarget[], { opts, leaving, playing, room }: FilmFacts, reports = reportsOf(offered)): Question {
  const ids = [...reports.keys()];
  const computers = new Map(ids.map((id) => [id, { report: reports.get(id) ?? null, helper: id === null ? null : helperNow(id) }]));
  const line = (id: string): Line => ({ mbps: helperLineMbps(id), usedMbps: mbpsOf(id, leaving) });
  return {
    film: { above1080: workKind(opts, 'none', 'h264').above1080, mbps: filmMbps(opts), playing },
    devices: offered.map((e): DeviceNow => {
      const { report, helper } = computers.get(e.workerId)!;
      const speed = (work: FilmWork) => filmSpeed(e, work, report);
      const card = e.hw !== 'none';
      return {
        id: e.entryId, workerId: e.workerId, card, speed: speed(filmWork(opts, e)), free: card || !helper ? 1 : helper.free,
        films: worksOn(e.physicalKey, leaving).map((work) => ({ speed: speed(work), above1080: work.above1080 })), onlyWhenBusy: !!helper?.onlyWhenBusy || needsSmaller(e, opts, leaving),
      };
    }),
    lines: new Map(ids.flatMap((id) => (id === null ? [] : [[id, line(id)] as const]))), serverLine: { mbps: serverLineMbps(), usedMbps: mbpsOf(null, leaving) + sentMbps(leaving?.sessions) }, serverRoom: room,
  };
}

/** What a device has to spare with this film on it as well, by its figures. */
export function figureAt(e: ResolvedTarget, film: FilmFacts): number {
  const asked = question([e], film);
  return toSpare(asked.devices[0], asked).all;
}

/** The same for a list. Infinity while nothing else is there: whatever it is, it can have one film. */
export const toSpareAt = (e: ResolvedTarget, film: FilmFacts): number => (worksOn(e.physicalKey, film.leaving).length ? figureAt(e, film) : Infinity);

/** Everybody who would take the film, best first, with what each has to spare then. None: it is refused. */
export function inRuleOrder(offered: ResolvedTarget[], film: FilmFacts): { entry: ResolvedTarget; place: Place }[] {
  const byId = new Map(offered.map((entry) => [entry.entryId, entry]));
  const reports = reportsOf(offered);
  const asked = question(offered, film, reports);
  const order = inOrder(asked).map((place) => ({ entry: byId.get(place.id)!, place }));
  lookForKeptOut(offered, film, asked, reports);
  return order;
}

/** How well a device would do the film if there were no other (share.ts Place.step): 3 comfortably, 4 well enough, 5 less than that. */
const stepAlone = (d: DeviceNow, asked: Question): Place['step'] => whoConverts({ ...asked, devices: [d] })?.step ?? 5;

/**
 * Which devices, this server's too, don't do the film comfortably, or well enough, by their figures, and would by better ones: `asked` is what the rule goes
 * by. That is for keptOut to know, or a figure that is too low would leave them out for good. How fast a device is it can only be where no film counts: else
 * the films there can be why it has no more to spare. Where only both would do, a faster device and a faster line, it is the line's turn: its test is short,
 * and after that the device's figure stands alone. `reports`: reportsOf them.
 */
function lookForKeptOut(offered: ResolvedTarget[], { opts }: FilmFacts, asked: Question, reports: ReturnType<typeof reportsOf>): void {
  for (const [i, e] of offered.entries()) {
    const d = asked.devices[i];
    const now = stepAlone(d, asked);
    if (now === 3) continue;
    const work = filmWork(opts, e);
    const report = reports.get(e.workerId);
    const atBest = d.films.length ? d : { ...d, speed: Math.max(d.speed, speedAtBest(e, work, report)) };
    if (stepAlone(atBest, asked) < now) keptOut(e, work, 'speed', report);
    // (No line is in that question then, but there is no other device in it either. For this server's it is the same question again.)
    else if (stepAlone(atBest, { ...asked, lines: new Map() }) < now) keptOut(e, work, 'line', report);
  }
}

/**
 * Where a film that is playing at `own` goes on when its converter begins anew there anyway (share.ts atSkip), and what it has to spare then. null: it
 * stays. `others`: who else could take it now.
 */
export function inPlaceOf(own: ResolvedTarget, others: ResolvedTarget[], here: Omit<Here, 'id'>, film: FilmFacts): { entry: ResolvedTarget; place: Place } | null {
  // (By a name of its own: the processor that stands in for a card has the id of that card's entry.)
  const id = 'where it is';
  const place = atSkip({ ...here, id }, question([{ ...own, entryId: id }, ...others], film));
  return place && { entry: others.find((e) => e.entryId === place.id)!, place };
}

/**
 * Where a film goes that gets on too slowly, `now` times as fast as it plays (share.ts fasterPlace), and what it has to spare there. null: nobody does
 * it well enough and so much faster. `others`: who could take it now, without the place where it is too slow.
 */
export function fasterByRule(others: ResolvedTarget[], now: number, film: FilmFacts): { entry: ResolvedTarget; place: Place } | null {
  const place = fasterPlace('where it is', now, question(others, film));
  return place && { entry: others.find((e) => e.entryId === place.id)!, place };
}

/**
 * The same by a list: the next one there that does it well enough and so much faster. `rest`: those that have room, in the order of the list. (Also where
 * nothing else is it goes by the device's figures, not as in toSpareAt: what the film gets on with now is no guess.)
 */
export function fasterInList(rest: ResolvedTarget[], now: number, film: FilmFacts): ResolvedTarget | null {
  const asked = question(rest, film);
  const least = Math.max(shareLimits.enough, shareLimits.move * now);
  return rest.find((_, i) => atLeast(toSpare(asked.devices[i], asked).all, least)) ?? null;
}

/**
 * Where a film goes on whose computer takes none just now: to whoever does it comfortably, or else well enough (share.ts Place.step), by a list to the next
 * one there that does it well enough; this server only below its limit. null: there is nobody, so the film finishes where it is. `offered`: who else could
 * take it now, by a list (`byRule` is false) those that have room, in its order.
 */
export function betterElsewhere(offered: ResolvedTarget[], film: FilmFacts, byRule = true): ResolvedTarget | null {
  if (!byRule) return fasterInList(offered.filter((e) => e.workerId || film.room !== 'no'), 0, film);
  const [first] = inRuleOrder(offered, film);
  return first && first.place.step < 5 ? first.entry : null;
}

/* ------------------------------- what was chosen ------------------------------- */

/** Which device got a conversion, when, and why. `toSpare`: with that conversion on it; null: nobody asked for that. Never a film's title. */
interface Choice { at: string; id: string; to: string; toSpare: number | null; why: string }
const KEPT = 50;
const choices: Choice[] = [];

const ODD = { aboveLimit: 'above the limit', full: 'on a full entry', nobody: 'nobody else takes it', header: 'for the header that its player has' };
/**
 * Why a conversion goes to this machine. `place`: what the rule says of it; null: it wasn't the rule that chose. `odd`: what is out of the ordinary
 * about the first of a list (gpuSelect.ts Chain). `goesAhead`: why it isn't refused, where another one would be.
 */
export function whyThere(place: Place | null, odd: Chain['odd'], goesAhead: string | null = null): string {
  // (The limit isn't asked for the first one alone: a film can have to pass over that, for the header that its player has.)
  const special = odd ?? (place?.aboveLimit ? 'aboveLimit' : null);
  const usual = place ? { 3: 'comfortable', 4: 'well enough', 5: 'the best that is left' }[place.step] : 'by the settings';
  return [special ? ODD[special] : usual, goesAhead].filter(Boolean).join(', ');
}

/** Somebody has chosen who gets a conversion (by its job's id), with what it was asked for: one line in the log for each choice. */
export function noteChoice(id: string, e: ResolvedTarget, opts: TranscodeOptions, why: string, place: Pick<Place, 'toSpare'> | null = null): void {
  log.debug(`Conversion ${id}: goes to ${e.label}${place ? `, ${place.toSpare.toFixed(2)} to spare` : ''} (${why})`);
  getsFilm(e, filmWork(opts, e));
  choices.push({ at: new Date().toISOString(), id, to: e.label, toSpare: place?.toSpare ?? null, why });
  if (choices.length > KEPT) choices.shift();
}

/** The last choices, the latest last. */
export const lastChoices = (): readonly Choice[] => [...choices];
