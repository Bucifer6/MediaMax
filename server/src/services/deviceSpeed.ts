/**
 * How fast a device converts a film: in times its playing speed, when it is alone there. A hardware test measures each device with one
 * kind of film or two (HwSpeed). All other kinds are worked out from that, and a device without a figure gets an assumed one. Once films of
 * a kind have shown there how fast they are, that counts instead (filmShows).
 * It is answered at once, from memory and the last report that is stored here: no computer is asked. (That of a helper is read from the
 * database at every call that doesn't bring it.) Only when a figure has kept films of a kind from a device for a week does what films have shown of it go,
 * and a helper is asked to measure that device again (keptOut). Nobody waits for that.
 */
import type { HwAccel, HwDetectReport, HwMethodResult, HwSpeed, SpeedFigure } from '@mediamax/shared';
import { logger } from '../util/log.js';
import { isObject, median, objectOr, withinLast } from '../util/misc.js';
import { cardsOf, workerOf } from './cardsAside.js';
import { methodDeviceKey, modelOf, type ResolvedTarget } from './gpuSelect.js';
import { FASTER_PRESET, SETTING_COSTS, isAsFast, type WorkKind } from './keepUp.js';
import { getKv, getSettings, setKv } from './settings.js';
import { getDetectReport } from './transcoder.js';
import { lineKeepsOut } from './workers/line.js';
import { requestSpeedTest, workerPaired, workerReport } from './workers/registry.js';

const log = logger('speed');

/** A film's work, as far as a device's speed depends on it. */
export interface FilmWork extends WorkKind {
  /** The encoder's setting on a processor. */
  preset: string;
  /** More than 30 pictures a second are made of it: of an interlaced source that can be one for each field, so twice as many as it has. */
  fast: boolean;
  /** Of the picture that is made (keepUp.ts pictureSize, cleanSize); 1080 when it isn't known. */
  size: number;
  /** null: not known. */
  sourceKbps: number | null;
}

/** `hw`: an Intel card has two methods under one key. `method`: the card that is there now, which `physicalKey` can't always say (keyOf). */
export type Device = Pick<ResolvedTarget, 'physicalKey' | 'hw' | 'workerId'> & Partial<Pick<ResolvedTarget, 'method'>>;

export const speedFactors = {
  /** What another kind of film makes of a processor's Full HD figure. A film that is several of these takes them all. */
  processor: {
    hdr: 0.55,
    above1080: 0.42,
    /** (Instead of the two above.) */
    above1080Hdr: 0.34,
    /** The picture made is 720p or smaller. */
    upTo720: 1.6,
    /** The same from a source above 1080p: reading that is most of the work. */
    upTo720FromAbove1080: 1.2,
    pictureAbove1080: 0.45,
    fast: 0.5,
    /** The source has more than `highBitrateKbps`. */
    highBitrate: 0.8,
    /** The settings that are faster than the one it was measured with. (What the slower ones cost: SETTING_COSTS.) */
    fasterSetting: 1.4,
    fasterSettingAbove1080Hdr: 1.1,
  },
  highBitrateKbps: { upTo1080: 30_000, above1080: 80_000 },
  /** The same for a card. `above1080`: only without a figure of its own, or where that can be too low (onCard). */
  card: { above1080: 0.25, fast: 0.5 },
  /** For a device without a figure. `threads`: of a processor that doesn't say how many it has. */
  assumed: { perThread: 0.5, threads: 4, processorAtMost: 4, card: 4, cardAbove1080: 2 },
  /** Every answer lies between these, and a figure that doesn't counts as none. */
  least: 0.01,
  most: 1000,
};

const canBe = (times: unknown): times is number => typeof times === 'number' && times >= speedFactors.least && times <= speedFactors.most;
const timesOf = (f: SpeedFigure | null | undefined): number | null => (canBe(f?.times) ? f.times : null);

/** The film's own bitrate is so high that reading it slows a processor down. */
const highBitrate = ({ above1080, sourceKbps }: FilmWork): boolean =>
  sourceKbps !== null && sourceKbps > (above1080 ? speedFactors.highBitrateKbps.above1080 : speedFactors.highBitrateKbps.upTo1080);

function onProcessor(fullHd: number | null, threads: number | null, w: FilmWork): number {
  const { processor: p, assumed } = speedFactors;
  const speed = fullHd ?? Math.min(assumed.processorAtMost, assumed.perThread * (threads || assumed.threads));
  const hdr4k = w.above1080 && w.hdr;
  const source = hdr4k ? p.above1080Hdr : w.above1080 ? p.above1080 : w.hdr ? p.hdr : 1;
  const bitrate = highBitrate(w) ? p.highBitrate : 1;
  const picture = w.size > 1080 ? p.pictureAbove1080 : w.size > 720 ? 1 : w.above1080 ? p.upTo720FromAbove1080 : p.upTo720;
  const testSetting = SETTING_COSTS.veryfast!;
  const setting = isAsFast(w.preset) ? (hdr4k ? p.fasterSettingAbove1080Hdr : p.fasterSetting) : testSetting / (SETTING_COSTS[w.preset] ?? testSetting);
  return speed * source * bitrate * picture * setting * (w.fast ? p.fast : 1);
}

function onCard(fullHd: number | null, hdr4k: number | null, toneMapsOnCard: boolean, w: FilmWork): number {
  const { card, assumed } = speedFactors;
  const fromFullHd = fullHd === null ? assumed.cardAbove1080 : fullHd * card.above1080;
  // (With its tone mapping on the processor the 4K HDR figure can be far too low for 4K without HDR. Too high it isn't: that is less work.)
  const above1080 = w.hdr || toneMapsOnCard ? hdr4k ?? fromFullHd : Math.max(hdr4k ?? 0, fromFullHd);
  return (w.above1080 ? above1080 : fullHd ?? assumed.card) * (w.fast ? card.fast : 1);
}

/** The speed of a device with this film, from what its hardware test has measured. `threads`: a processor's; null: not known. */
export function workedOut(speed: HwSpeed | undefined, d: { processor: boolean; threads: number | null; toneMapsOnCard: boolean }, work: FilmWork): number {
  const fullHd = timesOf(speed?.fullHd);
  const times = d.processor ? onProcessor(fullHd, d.threads, work) : onCard(fullHd, timesOf(speed?.hdr4k), d.toneMapsOnCard, work);
  return Math.min(speedFactors.most, Math.max(speedFactors.least, times));
}

/** How many threads a processor has, by its name in a hardware report (hwdetect.ts planCandidates). */
function threadsOf(deviceName: string | null | undefined): number | null {
  const threads = /, (\d+) threads\)$/.exec(deviceName ?? '')?.[1];
  return threads === undefined ? null : Number(threads);
}

/**
 * A device's key in its computer's report. An entry that was made for a card that has been replaced still has the old one's in
 * `physicalKey`. (Only a method of the same kind counts: in a card's entry the processor can be the one that converts.)
 */
const keyOf = (d: Device, platform: string) => (d.method?.hwAccel === d.hw ? methodDeviceKey(d.method, platform) : d.physicalKey.slice(cardsOf(d.workerId).length));

/** The last hardware report of a computer (null: this server's). */
export const speedReport = (workerId: string | null): HwDetectReport | null => (workerId ? workerReport(workerId) : getDetectReport(false));

/** What a report says of the device with this key there. */
const resultOf = (hw: HwAccel, key: string, report: HwDetectReport | null) => report?.methods.find((m) => m.hwAccel === hw && methodDeviceKey(m, report.platform) === key);

/** The speed of a device with these figures, by what else the report says of it (`its`). */
function withFigures(speed: HwSpeed | undefined, { hw }: Device, its: HwMethodResult | undefined, work: FilmWork): number {
  // (Where none is known to work it counts as done by the processor.)
  const toneMap = its?.toneMapping.path ?? 'software';
  return workedOut(speed, { processor: hw === 'none', threads: threadsOf(its?.deviceName), toneMapsOnCard: toneMap !== 'software' }, work);
}

/**
 * How fast this device converts such a film: as films have shown, else by its computer's last hardware report. (Not by `fps` there: that is a
 * clean picture's, which is far easier.) `report`: that report, for whoever asks about several films or devices of one computer.
 */
export function filmSpeed(device: Device, work: FilmWork, report = speedReport(device.workerId)): number {
  const { id, its } = placeOf(device, work, report);
  const [shown, faster] = [shownThere(id, report, its), shownFaster(device, work, report)];
  const times = shown ? timesShown(shown) : withFigures(its?.speed, device, its, work);
  return faster && latest(shown, faster) === faster ? Math.min(times, timesShown(faster)) : times;
}
const timesShown = ({ values }: Shown) => median(values.map(({ times }) => times));

/**
 * What films of the same kind have shown there with FASTER_PRESET: with a slower setting it is no faster than that. Films begin with the faster one where it
 * was needed (playback.ts levelFor), so without this none would ever show there that the figure for their own is too high. (A card goes by no such setting:
 * there it is the same work.)
 */
function shownFaster(device: Device, work: FilmWork, report: HwDetectReport | null): Shown | null {
  if (isAsFast(work.preset)) return null;
  const { id, its } = placeOf(device, { ...work, preset: FASTER_PRESET }, report);
  return shownThere(id, report, its);
}
/** Which of them films have shown last: that one knows better. */
const latest = (own: Shown | null, faster: Shown | null) => (own && faster ? (own.at > faster.at ? own : faster) : own ?? faster);

/** The same, but null while it is only assumed: nothing has been measured there that says anything about such a film, and none has shown it. */
export function knownSpeed(device: Device, work: FilmWork, report = speedReport(device.workerId)): number | null {
  const { id, its } = placeOf(device, work, report);
  const { fullHd, hdr4k } = its?.speed ?? {};
  // (A card without a figure for 4K HDR goes by the other one there as well: onCard.)
  const measured = [fullHd, device.hw !== 'none' && work.above1080 ? hdr4k : null].some((f) => timesOf(f) !== null);
  const times = filmSpeed(device, work, report);
  const faster = shownFaster(device, work, report);
  // (What films have shown with the faster setting counts here when it is less than what is assumed. Else that is still what counts.)
  return measured || shownThere(id, report, its) || (faster && timesShown(faster) === times) ? times : null;
}

/**
 * What it could count for with this film if none had shown anything: by its hardware test alone, or by the assumed figures if they are better. (A fast processor
 * does more than is assumed of any, and a test can have come out too low.) `report`: as for filmSpeed.
 */
export function speedAtBest(device: Device, work: FilmWork, report = speedReport(device.workerId)): number {
  const { its } = placeOf(device, work, report);
  return Math.max(withFigures(its?.speed, device, its, work), withFigures(undefined, device, its, work));
}

/* ------------------------------ what films have shown ------------------------------ */

/**
 * What a film shows (transcoder.ts takeShown) counts from `filmS` seconds of it on when that is less than the device's figure, from `leavesS` on when the
 * film goes on elsewhere since the device was too slow for it, or the next one would begin there again, and from `upFilmS` on
 * when it is more: an opening and credits are made several times as fast as the rest, and for somebody who only looks into a film for two minutes up to
 * 360 s are made. After `upFilmS` it is measured anew. Below `diskBelow` times the figure it may be the disk that is slow. The `last` films for a device
 * and a kind of film count. They are written every `writeMs` at most, for so many `rows` of devices and kinds. (Tests change them.)
 */
export const figureLimits = { filmS: 60, leavesS: 16, upFilmS: 420, last: 5, writeMs: 60_000, rows: 500, diskBelow: 0.7 };

/**
 * What a device was tested with, and its own name and model in the report; null: not known. With another FFmpeg, driver or processor, or another card in
 * the same slot, it is another device: what films have shown before says nothing then. (Two cards can have the same name: on Linux that of an Intel card is
 * what its driver says of itself.) So is this server's processor with another number of `threads`: how many its films may use there is a setting. (0: all.)
 */
const TESTED_WITH = ['ffmpeg', 'driver', 'processor', 'device', 'pciId', 'threads'] as const;
type TestedWith = Record<(typeof TESTED_WITH)[number], string | null>;
/** The kinds of film that have values of their own. */
type Kind = Omit<FilmWork, 'sourceKbps'> & { highBitrate: boolean };
/** `device`: its key, with that of its computer (cardsOf). `values`: one for each film. `at`: when the latest one came. */
interface Stored { device: string; hw: HwAccel; work: Kind; values: number[]; at: string; by: TestedWith }
/**
 * What one film counts for: the median of all that it has `shown` there. `file`: which film that is. Both are only known in memory, never stored and never
 * in the log: a film that goes on after a restart has a second value.
 */
interface Value { times: number; shown?: number[]; file?: string }
interface Shown extends Omit<Stored, 'values'> { values: Value[] }

const KV = 'deviceSpeeds';
/** By device and kind of film, the one with the latest value last. null: not read yet. */
let kept: Map<string, Shown> | null = null;

const idOf = (device: string, hw: HwAccel, w: Kind) => [device, hw, w.codec, w.above1080, w.hdr, w.burnIn, w.preset, w.fast, w.size, w.highBitrate].join('|');

const kindOf = ({ sourceKbps, ...film }: FilmWork): Kind => ({ ...film, highBitrate: highBitrate({ ...film, sourceKbps }) });

/** Where the values for this device and film are, its key at its computer, and what the report of that says of it. The card that is there now counts (keyOf). */
function placeOf(device: Device, work: FilmWork, report: HwDetectReport | null) {
  const key = keyOf(device, report?.platform ?? process.platform);
  const row = { device: cardsOf(device.workerId) + key, hw: device.hw, work: kindOf(work) };
  return { key, row, id: idOf(row.device, row.hw, row.work), its: resultOf(device.hw, key, report) };
}

const testedWith = (report: HwDetectReport | null, its: HwMethodResult | undefined, { device, hw }: Pick<Stored, 'device' | 'hw'>): TestedWith => ({
  ffmpeg: report?.ffmpeg.version ?? null, driver: its?.driverVersion ?? null, processor: report?.methods.find((m) => m.hwAccel === 'none')?.deviceName ?? null,
  device: its?.deviceName ?? null, pciId: modelOf(its, report), threads: hw === 'none' && !workerOf(device) ? String(getSettings().transcoding.threads) : null,
});
/** What isn't known speaks against nothing. */
const fits = (before: TestedWith, now: TestedWith): boolean =>
  TESTED_WITH.every((what) => before[what] == null || now[what] == null || before[what] === now[what]);

function rows(): Map<string, Shown> {
  if (kept) return kept;
  const all = new Map<string, Shown>();
  const { films } = objectOr(getKv<unknown>(KV, null)) as { films?: unknown };
  for (const row of Array.isArray(films) ? films : []) {
    const { device, hw, work, values, by } = objectOr(row) as Partial<Stored>;
    const good = Array.isArray(values) ? values.filter(canBe) : [];
    if (typeof device === 'string' && typeof hw === 'string' && isObject(work) && isObject(by) && good.length) all.set(idOf(device, hw, work), { ...row, values: good.map((times) => ({ times })) });
  }
  return (kept = all);
}

/** What films have shown there, if it still counts. */
function shownThere(id: string, report: HwDetectReport | null, its: HwMethodResult | undefined): Shown | null {
  const shown = rows().get(id);
  return shown && fits(shown.by, testedWith(report, its, shown)) ? shown : null;
}

/** Until then nothing is written. */
let resting: NodeJS.Timeout | undefined;
let unwritten = false;
/** The last time it couldn't be written, as the log says. */
let failing = false;

/** Writes what is kept. When that fails (the disk is full) the film that has shown something goes on all the same. It is tried again after `writeMs`. */
function write(): void {
  clearTimeout(resting);
  resting = setTimeout(() => {
    resting = undefined;
    writeFigures();
  }, figureLimits.writeMs).unref();
  unwritten = true;
  try {
    store();
    unwritten = failing = false;
  } catch (e) {
    if (!failing) log.warn(`Could not save how fast films show the devices to be. They count all the same, and it is tried again: ${(e as Error).message}`);
    failing = true;
  }
}

/** The same at once when the last time is long enough ago, else as soon as it is. */
function writeSoon(): void {
  if (resting) unwritten = true;
  else write();
}

/** The server ends: what isn't written yet can't wait. */
export function writeFigures(): void {
  if (unwritten) write();
}

/** What films have shown, as it is stored: a value for each film, and never which film that was. */
export const shownByFilms = (): Stored[] => [...rows().values()].map((row) => ({ ...row, values: row.values.map(({ times }) => times) }));

/** What is kept, without what doesn't fit any more, and the oldest when there is too much. What a later version keeps there as well stays. */
function store(): void {
  const all = rows();
  const reports = new Map([...new Set([...all.values()].map(({ device }) => workerOf(device)))].map((workerId) => [workerId, speedReport(workerId)]));
  for (const [id, { device, hw, by }] of all) {
    const workerId = workerOf(device);
    const report = reports.get(workerId) ?? null;
    if (!fits(by, testedWith(report, resultOf(hw, device.slice(cardsOf(workerId).length), report), { device, hw }))) all.delete(id);
  }
  for (const id of [...all.keys()].slice(0, -figureLimits.rows)) all.delete(id);
  setKv(KV, { ...objectOr(getKv<unknown>(KV, null)), format: 1, films: shownByFilms() });
}

/** With so many digits a speed is kept. */
const rounded = (times: number) => Number(times.toPrecision(3));

/**
 * A film has shown how fast this device does such a one when it is alone there. `film`: its file. `upwardsOnly`: something else may have held it up, so the
 * device is at least as fast as that.
 */
export function filmShows(device: Device, work: FilmWork, speed: number, film: string, upwardsOnly = false): void {
  // (A film can say it when its computer has just been removed.)
  if (!canBe(speed) || (device.workerId && !workerPaired(device.workerId))) return;
  const report = speedReport(device.workerId);
  const before = filmSpeed(device, work, report);
  const { row, id, its } = placeOf(device, work, report);
  const now = testedWith(report, its, row);
  const all = rows();
  const old = all.get(id);
  const goesOn = old && fits(old.by, now) ? old : null;
  const values = goesOn?.values ?? [];
  const own = values.find(({ file }) => file === film);
  // (A value of its own that is higher would come down with it.)
  if (upwardsOnly && speed <= Math.max(before, own?.times ?? 0)) return;
  const shown = [...(own?.shown ?? []), rounded(speed)];
  all.delete(id);
  all.set(id, {
    ...goesOn, ...row, values: [...values.filter((value) => value !== own), { times: rounded(median(shown)), shown, file: film }].slice(-figureLimits.last), at: new Date().toISOString(),
    // (What was known once stays known while it can't be found out.)
    by: Object.fromEntries(TESTED_WITH.map((what) => [what, now[what] ?? goesOn?.by[what] ?? null])) as TestedWith,
  });
  const { codec, above1080, hdr, burnIn, preset, fast, size, highBitrate } = row.work;
  const kind = [codec, above1080 && 'above 1080p', hdr && 'HDR', burnIn && 'burned-in subtitles', highBitrate && 'high bitrate', fast && 'above 30 pictures/s', `to ${size}`, preset];
  const counts = `${filmSpeed(device, work, report).toFixed(2)}x counts now, ${before.toFixed(2)}x before`;
  log.debug(`A film shows ${speed.toFixed(2)}x at ${[row.device, row.hw, ...kind].filter(Boolean).join(', ')}: ${counts}`);
  writeSoon();
}

/** A computer was removed: nothing is left of what films have shown there, also when the server ends right after. `devices`: how their keys begin (cardsOf). */
export function forgetFigures(devices: string): void {
  for (const what of lastTime.keys()) if (what.startsWith(devices)) lastTime.delete(what);
  const all = rows();
  const theirs = [...all].filter(([, { device }]) => device.startsWith(devices));
  if (!theirs.length) return;
  for (const [id] of theirs) all.delete(id);
  write();
}

/* ------------------------------ nobody is left out for good ------------------------------ */

/**
 * A figure can be too low, and where it keeps films away none will ever show that. So it doesn't do that for longer than this: that of a device, and that of
 * a helper's line. (To be changed here.)
 */
export const againTiming = { speedMs: 604_800_000, lineMs: 86_400_000 };

/**
 * When a helper's device got its last film of a kind, or that kind was last asked about there (weekOf); and by device, when it was last asked to be measured
 * again. Only known in memory: after a restart the week counts from the figures' own times.
 */
const lastTime = new Map<string, number>();
const inLastWeek = (at: string | number | undefined) => withinLast(againTiming.speedMs, at);
/** What is older than a week says nothing any more, so it goes. */
function noteNow(what: string): void {
  for (const [other, at] of lastTime) if (!inLastWeek(at)) lastTime.delete(other);
  lastTime.set(what, Date.now());
}
/** (By the entry's own key for the device, so that no report is needed for it.) */
const weekOf = ({ physicalKey, hw }: Device, work: FilmWork) => idOf(physicalKey, hw, kindOf(work));

/** Such a film goes to this device, so nothing keeps its kind away: the week of that begins anew. */
export function getsFilm(device: Device, work: FilmWork): void {
  if (device.workerId) noteNow(weekOf(device, work));
}

/**
 * A figure keeps such a film from this device (placing.ts lookForKeptOut): how fast the device is, or the line to its computer. The line is tested again once
 * a day. For the device each kind of film has its own week, for one evening can spoil the figure for 4K HDR at a card that gets Full HD films every day. It
 * counts from the latest value that films have shown for that kind, the last such film that the device got, and the last time that the kind was asked about.
 * Then its values go, with those of the faster setting that hold it down as well (filmSpeed), also at an older worker, which can't be asked. The device is
 * measured again as soon as nothing is converted there, unless its test, or the last request for one, is less than a week old: then that one stands.
 * `report`: as for filmSpeed. (When both are to be measured at one computer it does that one after the other: worker/main.ts.)
 *
 * This server's own devices have the same week: half a minute in which something else ran here would else give every further film to a slower computer, for
 * good. For them it counts from the latest value alone. Their test stands: hwdetect.ts makes it again by itself when other programs have disturbed it.
 */
export function keptOut(e: ResolvedTarget, work: FilmWork, by: 'speed' | 'line', report = speedReport(e.workerId)): void {
  const { workerId } = e;
  if (by === 'line') {
    if (workerId) lineKeepsOut(workerId, againTiming.lineMs);
    return;
  }
  const { key, row, id, its } = placeOf(e, work, report);
  const faster = shownFaster(e, work, report);
  const shown = latest(shownThere(id, report, its), faster);
  const week = weekOf(e, work);
  if (inLastWeek(shown?.at) || inLastWeek(lastTime.get(week))) return;
  // (Of a test that has failed there is no time: it speaks against nothing.)
  const { fullHd, hdr4k } = its?.speed ?? {};
  const testStands = !workerId || [fullHd?.at, hdr4k?.at, lastTime.get(row.device)].some(inLastWeek);
  if (testStands && !shown) return;
  noteNow(week);
  const follows = [shown && 'what films have shown of that goes', !testStands && 'it is to be measured again'].filter(Boolean).join(', and ');
  log.debug(`${e.label}: its speed has kept such films away for a week, so ${follows}`);
  if (!testStands) {
    noteNow(row.device);
    requestSpeedTest(workerId, [key]);
  }
  if (!shown) return;
  rows().delete(id);
  if (faster) rows().delete(idOf(faster.device, faster.hw, faster.work));
  writeSoon();
}
