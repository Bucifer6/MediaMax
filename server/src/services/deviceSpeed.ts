/**
 * How fast a device converts a film: in times its playing speed, when it is alone there. A hardware test measures each device with one
 * kind of film or two (HwSpeed). All other kinds are worked out from that, and a device without a figure gets an assumed one.
 * It is answered at once, from the last report that is stored here: no computer is asked. (That of a helper is read from the database
 * at every call that doesn't bring it.)
 */
import type { HwDetectReport, HwSpeed, SpeedFigure } from '@mediamax/shared';
import { cardsOf } from './cardsAside.js';
import { methodDeviceKey, type ResolvedTarget } from './gpuSelect.js';
import { SETTING_COSTS, isAsFast, type WorkKind } from './keepUp.js';
import { getDetectReport } from './transcoder.js';
import { workerReport } from './workers/registry.js';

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

const timesOf = (f: SpeedFigure | null | undefined): number | null => (f && f.times >= speedFactors.least && f.times <= speedFactors.most ? f.times : null);

function onProcessor(fullHd: number | null, threads: number | null, w: FilmWork): number {
  const { processor: p, assumed, highBitrateKbps: high } = speedFactors;
  const speed = fullHd ?? Math.min(assumed.processorAtMost, assumed.perThread * (threads || assumed.threads));
  const hdr4k = w.above1080 && w.hdr;
  const source = hdr4k ? p.above1080Hdr : w.above1080 ? p.above1080 : w.hdr ? p.hdr : 1;
  const bitrate = w.sourceKbps !== null && w.sourceKbps > (w.above1080 ? high.above1080 : high.upTo1080) ? p.highBitrate : 1;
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

/**
 * How fast this device converts such a film, by its computer's last hardware report. (Not by `fps` there: that is a clean picture's, which is
 * far easier.) `report`: that report, for whoever asks about several films or devices of one computer.
 */
export function filmSpeed(device: Device, work: FilmWork, report = speedReport(device.workerId)): number {
  const its = report?.methods.find((m) => m.hwAccel === device.hw && methodDeviceKey(m, report.platform) === keyOf(device, report.platform));
  // (Where none is known to work it counts as done by the processor.)
  const toneMap = its?.toneMapping.path ?? 'software';
  return workedOut(its?.speed, { processor: device.hw === 'none', threads: threadsOf(its?.deviceName), toneMapsOnCard: toneMap !== 'software' }, work);
}
