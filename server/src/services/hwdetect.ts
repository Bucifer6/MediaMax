/**
 * Hardware transcoding detection: what the ffmpeg build supports, which GPUs/devices exist, and — for each
 * method — real 2-second test transcodes built with the same pipeline builders playback uses.
 *
 * POST /api/v1/admin/transcoding/detect runs it; the last report is persisted (transcoder.ts setDetectReport: JSON in
 * <cacheDir>/hwdetect/report.json, valid for the device settings and ffmpeg build it ran with), re-run in the background
 * at startup when there is no valid one, and steers playback (failed encoders and tone-mappers are skipped).
 *
 * At every start and every 6 hours the graphics cards, their drivers and the way Vibe runs are compared with those of the last
 * report (compareCards). Only what has changed is tested, and what was left incomplete (watchHardware, testDevices). All tests
 * stand in one queue.
 *
 * The processor comes first, then one card after the other, and each result is stored at once: a card that hangs keeps
 * nobody from using what works. Until its turn comes, a card keeps what the last report says of it. One that has hung isn't
 * tested any more, whatever other methods it has; the next test begins with those.
 *
 * A card that is set aside because it failed in a film (cardsAside.ts) has a test of its own, one conversion (testCard). It stands in
 * the same queue, but is no hardware test for anybody who waits for one, and leaves the report as it is.
 *
 * How fast the devices that work are is measured after that (measureSpeeds), when nothing is converted here. Those tests stand in the
 * queue one by one, and are no hardware test for anybody either. Each is noted in the data folder while it runs: a computer that goes down at one doesn't
 * begin it again at each start (speedNote.ts).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { HwAccel, HwDetectReport, HwDevice, HwMethodResult, HwTestResult, QsvWindowsApi, SpeedFigure, ToneMapPath, TranscodeVideoCodec } from '@mediamax/shared';
import { config } from '../config.js';
import { freeMemory } from '../util/freeMemory.js';
import { logger } from '../util/log.js';
import { askTool } from '../util/tool.js';
import { cardTester, type CardRecord, type CardTest } from './cardsAside.js';
import { getKv, getSettings, setKv, updateSettings } from './settings.js';
import { anotherModel, asPlacedNow, configuredTargets, methodDeviceKey, modelOf, resolveTarget, untested, untilTested } from './gpuSelect.js';
import { conversionTest } from './pauseControl.js';
import { forgetNotes, noteTest, readNotes, wentDownWith, type NotedDevice } from './speedNote.js';
import { firstErrors, runSpeed, speedPicture, speedTiming, watchOthers, type speedPictures } from './speedTest.js';
import { askFeatures, autoDetectEnabled, ffmpegCaps, initDetectReport, setDetectReport, getDetectReport } from './transcoder.js';
import { GPU_OVERLAY_FILTER, HW_LABELS, PRIORITY, TONEMAP_FILTERS, buildVideoPipeline, cudaIndexes, encoderArgs, encoderFor, hwInputArgs, keyframeArgs, noFreePlace, rateArgs, toneMapCandidates, vendorFromName, type FfmpegFeatures, type HwTarget } from './hwaccel.js';

const log = logger('hwdetect');
const CODECS: TranscodeVideoCodec[] = ['h264', 'hevc', 'av1'];
const TEST_TIMEOUT_MS = 20000;

/* ------------------------------ helpers ------------------------------ */

/** `stderr`: when it has failed, all that it said, or the end of that; `error` is only the reason, as people read it. */
export interface RunResult { ok: boolean; error: string | null; fps: number | null; timedOut: boolean; stillThere?: () => boolean; stderr?: string }

/** Run ffmpeg with a timeout; parse -progress output for the frame rate. */
export async function runFfmpeg(args: string[], timeoutMs = TEST_TIMEOUT_MS, bin = config.ffmpeg): Promise<RunResult> {
  const t0 = Date.now();
  // (Some drivers say a great deal, which `-loglevel` doesn't change, and work all the same. `+level`: so ffmpeg's own errors can be told from that.)
  const r = await askTool(bin, ['-hide_banner', '-nostdin', '-loglevel', '+level+error', '-progress', 'pipe:1', '-nostats', ...args], timeoutMs, 8000);
  const ended = { timedOut: r.timedOut, ...(r.stillThere ? { stillThere: r.stillThere } : {}) };
  if (r.status !== 0) {
    const error = r.failed ?? (r.timedOut ? `Timed out after ${Math.round(timeoutMs / 1000)}s` : firstErrors(r.stderr) || `ffmpeg exited with code ${r.status}`);
    return { ok: false, error, fps: null, stderr: r.stderr, ...ended };
  }
  const frames = Number([...r.stdout.matchAll(/^frame=(\d+)/gm)].pop()?.[1] ?? 0);
  const secs = (Date.now() - t0) / 1000;
  return { ok: true, error: null, fps: frames > 0 ? Math.round((frames / Math.max(secs, 0.05)) * 10) / 10 : null, ...ended };
}

/** The answer to the question which cards there are. */
export interface CardList {
  devices: HwDevice[];
  /** Kinds nobody answered for: that is no "none". */
  unanswered: HwDevice['kind'][];
  /** Windows: before anybody signs in, or on somebody's desktop. null: not known. */
  runsIn: 'background' | 'desktop' | null;
  /** The processor's cores. Absent: not known. */
  cores?: number;
  /** Vibe runs as another account than at its last hardware test (runsAs). */
  otherAccount?: boolean;
}
type Cards = HwDevice[] | CardList | Promise<HwDevice[] | CardList>;
const cardList = (cards: HwDevice[] | CardList): CardList => (Array.isArray(cards) ? { devices: cards, unanswered: [], runsIn: null } : cards);

/** What the hardware tests run, and the devices they are for (tests give others). `speed` and `picture`: for how fast those are. */
export const hardwareTest = { run: runFfmpeg, cards: (): Cards => askCards(), speed: runSpeed, picture: speedPicture };

/**
 * Whether somebody uses this computer over Remote Desktop, where Windows may keep the cards from Vibe. null: that isn't known yet, and no card is tested until it
 * is, or until that has taken too long: what fails then counts as if it were on. (Only a worker that runs on somebody's desktop puts its own answer here. Once that is yes or no it is never null again.)
 */
export const remoteDesktop = { now: (): boolean | null => false };
/** How often it is asked again while that isn't known, and for how long at most: whoever would say it may never do so. (Tests shorten it.) */
export const desktopTiming = { askMs: 250, longestMs: 60_000 };

/**
 * As which account Vibe runs, for one that can be given another: Windows can let that one have cards that it kept from the first, or the other way round. null: nobody
 * says it. (Only Vibe Worker as an app puts its answer here.)
 */
export const runsAs = { now: (): string | null => null };
/** As which account the last hardware test was made. (In this computer's own database, and not in the report, which a worker's server gets as well.) */
const TESTED_AS_KEY = 'hardwareTestedAs';
/** (What isn't known says nothing.) */
function hasOtherAccount(): boolean {
  const [now, before] = [runsAs.now(), getKv<string | null>(TESTED_AS_KEY, null)];
  return !!now && !!before && now !== before;
}

/** What a program says; null when it can't be started, fails or isn't done in time. Exported for tests. */
export async function cmd(bin: string, args: string[], timeout = 5000): Promise<string | null> {
  const r = await askTool(bin, args, timeout);
  return r.status === 0 ? r.stdout + r.stderr : null;
}

const readText = (p: string) => { try { return fs.readFileSync(p, 'utf8').trim(); } catch { return null; } };

export function parseHwaccels(out: string): string[] {
  return out.split('\n').map((l) => l.trim()).filter((l) => l && !/hardware acceleration methods/i.test(l));
}

const RELEVANT_ENCODER = /^(h264|hevc|av1)_(vaapi|nvenc|qsv|videotoolbox|v4l2m2m|amf|rkmpp|mf)$|^(libx264|libx265|libsvtav1|libaom-av1)$/;
const RELEVANT_FILTER = /^(scale_(vaapi|cuda|qsv|rkrga|vt|npp)|vpp_qsv|tonemap(_vaapi|_opencl|_cuda|_videotoolbox)?|libplacebo|zscale|hwupload(_cuda)?|hwmap|hwdownload|overlay_(vaapi|cuda|qsv)|deinterlace_vaapi|yadif_cuda|bwdif(_cuda)?|subtitles)$/;

/* ------------------------------ devices ------------------------------ */

const VENDORS: Record<string, HwDevice['vendor']> = { '0x8086': 'intel', '0x1002': 'amd', '0x1022': 'amd', '0x10de': 'nvidia' };
const DRIVER_VENDOR: Record<string, HwDevice['vendor']> = { i915: 'intel', xe: 'intel', amdgpu: 'amd', radeon: 'amd', nouveau: 'nvidia', nvidia: 'nvidia', v3d: 'broadcom', vc4: 'broadcom', rockchip: 'rockchip', panfrost: 'rockchip', panthor: 'rockchip' };

/** Parse `nvidia-smi -L`: "GPU 0: NVIDIA GeForce RTX 3060 (UUID: GPU-…)". */
export function parseNvidiaSmi(out: string): HwDevice[] {
  return [...out.matchAll(/^GPU (\d+):\s*(.+?)(?:\s*\(UUID.*)?$/gm)].map((m) => ({
    kind: 'nvidia' as const, path: null, name: m[2].trim(), driver: 'nvidia', vendor: 'nvidia' as const, index: Number(m[1]),
  }));
}

/** Normalise a PCI address ("00000000:01:00.0" from nvidia-smi, "0000:01:00.0" from sysfs) to "0000:01:00.0". */
export function normPci(addr: string | null | undefined): string | null {
  const m = addr?.trim().toLowerCase().match(/^(?:[0-9a-f]*?)([0-9a-f]{0,4}):([0-9a-f]{2}):([0-9a-f]{2})\.([0-7])$/);
  return m ? `${m[1].padStart(4, '0')}:${m[2]}:${m[3]}.${m[4]}` : null;
}

/** The lines of `nvidia-smi --query-gpu=index,pci.bus_id,driver_version --format=csv,noheader`, with or without the last column. */
const nvidiaLines = (out: string) => [...out.matchAll(/^\s*(\d+)\s*,\s*([^\s,]+)\s*(?:,\s*(.*?)\s*)?$/gm)].map((m) => ({ index: Number(m[1]), pci: normPci(m[2]), driver: m[3] ?? '' }));
/** GPU index → PCI address. */
export const parseNvidiaPci = (out: string) => new Map(nvidiaLines(out).flatMap((l) => (l.pci ? [[l.index, l.pci] as const] : [])));
/** GPU index → version of its driver, where that is known. (Else it says something like "[N/A]".) */
export const parseNvidiaDrivers = (out: string) => new Map(nvidiaLines(out).flatMap((l) => (/^\d/.test(l.driver) ? [[l.index, l.driver] as const] : [])));

/** The line of windowsQuestion that says in which session Vibe runs: 0 is the one of services, where nobody is signed in. */
const SESSION = /^session\|(\d+)$/;
export function parseRunsIn(out: string): CardList['runsIn'] {
  const session = out.split(/\r?\n/).flatMap((l) => l.trim().match(SESSION)?.[1] ?? [])[0];
  return session === undefined ? null : Number(session) === 0 ? 'background' : 'desktop';
}

/** The line of windowsQuestion that says how many cores the processor has, those of all sockets together. */
const CORES = /^cores\|(\d*)$/;
export function parseCores(out: string): number | null {
  return Number(out.split(/\r?\n/).flatMap((l) => l.trim().match(CORES)?.[1] ?? [])[0]) || null;
}

/** The same from Linux' /proc/cpuinfo, which has a paragraph for each thread. null: it doesn't say (on ARM). */
export function parseCpuinfo(text: string): number | null {
  const cores = text.split(/\n\s*\n/).flatMap((thread) => {
    const [socket, core] = ['physical id', 'core id'].map((name) => thread.match(new RegExp(`^${name}\\s*:\\s*(\\d+)`, 'm'))?.[1]);
    return socket && core ? [`${socket}/${core}`] : [];
  });
  return new Set(cores).size || null;
}

/**
 * Windows adapters from PowerShell (windowsQuestion: "Name|PNPDeviceID|DriverVersion" per line) or wmic (names only). The PNP id
 * ("PCI\VEN_10DE&DEV_2504&…\4&2283F6E1&0&0008") names the card and its slot, so it survives adapter reordering.
 */
export function parseWindowsAdapters(out: string): HwDevice[] {
  return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l.toLowerCase() !== 'name' && !SESSION.test(l) && !CORES.test(l))
    .map((l) => { const [name, pnp, version] = l.split('|').map((x) => x.trim()); return { name, pnp: pnp || null, version: version || null }; })
    .filter((a) => a.name && !/basic display|remote display/i.test(a.name))
    .map((a, index) => {
      const ids = a.pnp?.match(/VEN_([0-9A-F]{4})&DEV_([0-9A-F]{4})/i);
      return {
        kind: 'windows-gpu' as const, path: null, name: a.name, driver: null, vendor: vendorFromName(a.name), index,
        pci: a.pnp ? a.pnp.toUpperCase() : null, pciId: ids ? `${ids[1]}:${ids[2]}`.toLowerCase() : null, driverVersion: a.version,
      };
    });
}

/**
 * Stable identity of a device for TranscodeTarget.deviceKey: its PCI address (or Windows PNP id) when known, else
 * the kind of device and where it is now. CPU and Apple are single devices.
 */
export function deviceKeyOf(d: Pick<HwDevice, 'kind' | 'path' | 'index' | 'pci'> | null, hw?: HwAccel): string | null {
  if (hw === 'none') return PROCESSOR;
  if (!d) return null;
  if (d.pci) return d.kind === 'windows-gpu' ? `pnp:${d.pci}` : `pci:${d.pci}`;
  if (d.kind === 'apple') return 'apple';
  if (d.kind === 'rockchip') return 'rockchip';
  if (d.path) return `${d.kind}:${d.path}`;
  return d.index != null ? `${d.kind}:${d.index}` : null;
}

/** VA-API driver name from vainfo output, e.g. "Intel iHD driver …" or "Mesa Gallium driver … for AMD Radeon …". */
export function parseVainfo(out: string): string | null {
  const m = out.match(/Driver version:\s*(.+)/i);
  return m ? m[1].trim() : null;
}

async function linuxDevices(): Promise<CardList> {
  const devs: HwDevice[] = [];
  const unanswered: HwDevice['kind'][] = [];
  let nodes: string[] = [];
  try { nodes = fs.readdirSync('/dev/dri').filter((n) => /^renderD\d+$/.test(n)).sort(); } catch { /* none */ }
  for (const n of nodes) {
    const sys = `/sys/class/drm/${n}/device`;
    let driver: string | null = null;
    try { driver = path.basename(fs.readlinkSync(`${sys}/driver`)); } catch { /* unknown */ }
    const vendorId = readText(`${sys}/vendor`);
    const deviceId = readText(`${sys}/device`);
    let pci: string | null = null;
    try { pci = normPci(path.basename(fs.realpathSync(sys))); } catch { /* not a PCI device (ARM SoC) */ }
    const vendor = (vendorId && VENDORS[vendorId]) || (driver && DRIVER_VENDOR[driver]) || 'unknown';
    const va = await cmd('vainfo', ['--display', 'drm', '--device', `/dev/dri/${n}`]);
    const vaDriver = va ? parseVainfo(va) : null;
    devs.push({
      kind: 'dri', path: `/dev/dri/${n}`, name: vaDriver ?? `${vendor === 'unknown' ? 'GPU' : vendor.toUpperCase()} (${driver ?? 'unknown driver'})`, driver: vaDriver ? `${driver ?? '?'} / ${vaDriver}` : driver, vendor, index: null,
      // (That the card is there is known without vainfo.)
      pci, pciId: vendorId && deviceId ? `${vendorId.replace(/^0x/, '')}:${deviceId.replace(/^0x/, '')}` : null, driverVersion: vaDriver,
    });
  }
  const smi = await askTool('nvidia-smi', ['-L'], 5000);
  if (smi.timedOut) unanswered.push('nvidia');
  if (smi.status === 0 && smi.stdout) {
    const ask = (fields: string) => askTool('nvidia-smi', [`--query-gpu=${fields}`, '--format=csv,noheader'], 5000);
    let more = await ask('index,pci.bus_id,driver_version');
    // (A version that this driver doesn't tell must not cost the address.)
    if (!more.timedOut && !parseNvidiaPci(more.stdout).size) more = await ask('index,pci.bus_id');
    if (more.timedOut) unanswered.push('nvidia');
    const [pcis, drivers] = [parseNvidiaPci(more.stdout), parseNvidiaDrivers(more.stdout)];
    devs.push(...parseNvidiaSmi(smi.stdout).map((d) => ({ ...d, pci: pcis.get(d.index!) ?? null, driverVersion: drivers.get(d.index!) ?? null })));
  }
  else if (fs.existsSync('/dev/nvidia0')) devs.push({ kind: 'nvidia', path: '/dev/nvidia0', name: 'NVIDIA GPU (nvidia-smi not found)', driver: 'nvidia', vendor: 'nvidia', index: 0 });
  // V4L2 memory-to-memory encoders (Raspberry Pi 4 and other ARM boards).
  try {
    for (const v of fs.readdirSync('/sys/class/video4linux')) {
      const name = readText(`/sys/class/video4linux/${v}/name`) ?? '';
      if (/enc/i.test(name)) devs.push({ kind: 'v4l2', path: `/dev/${v}`, name, driver: null, vendor: /bcm2835/i.test(name) ? 'broadcom' : 'unknown', index: null });
    }
  } catch { /* none */ }
  const compat = readText('/proc/device-tree/compatible')?.replace(/\0/g, ' ') ?? '';
  const rk = compat.match(/rockchip,(rk\d+)/);
  if (rk || fs.existsSync('/dev/mpp_service')) devs.push({ kind: 'rockchip', path: fs.existsSync('/dev/mpp_service') ? '/dev/mpp_service' : null, name: `Rockchip ${rk?.[1]?.toUpperCase() ?? 'SoC'}`, driver: 'rkmpp', vendor: 'rockchip', index: null });
  const cores = parseCpuinfo(readText('/proc/cpuinfo') ?? '');
  return { devices: devs, unanswered, runsIn: null, ...(cores ? { cores } : {}) };
}

/** So many seconds may Windows take to say how many cores there are. */
const CORES_S = 3;
/**
 * What PowerShell is to run: it says in which session Vibe runs, and which graphics cards there are. With `Stop` a question that goes
 * wrong makes it fail; else the answer would be that of a computer without cards. Only the last one, how many cores the processor has,
 * may go wrong or take too long: then its line has no number. (With no line at all PowerShell would still end as failed.) Exported for
 * tests (they ask for other classes).
 */
export const windowsQuestion = (cards = 'Win32_VideoController', processors = 'Win32_Processor') => ['-NoProfile', '-Command',
  `$ErrorActionPreference='Stop'; "session|$([Diagnostics.Process]::GetCurrentProcess().SessionId)"; Get-CimInstance ${cards} | ForEach-Object { "$($_.Name)|$($_.PNPDeviceID)|$($_.DriverVersion)" }; `
  + `try { "cores|$((Get-CimInstance ${processors} -Property NumberOfCores -OperationTimeoutSec ${CORES_S} | Measure-Object NumberOfCores -Sum).Sum)" } catch { 'cores|' }`];

async function windowsDevices(): Promise<CardList> {
  // (The time for the cores comes on top: when it is up, what has been said of the cards would be lost as well.)
  const out = await cmd('powershell', windowsQuestion(), 10_000 + CORES_S * 1000);
  // (The older program knows their names only.)
  const names = out ?? (await cmd('wmic', ['path', 'win32_VideoController', 'get', 'name'], 10000));
  if (!names?.trim()) return { devices: [], unanswered: ['windows-gpu'], runsIn: null };
  const cores = parseCores(names);
  return { devices: parseWindowsAdapters(names), unanswered: [], runsIn: parseRunsIn(names), ...(cores ? { cores } : {}) };
}

/** Asks for the graphics cards and other devices of this computer, and on Windows how Vibe runs. */
export async function askCards(platform = process.platform): Promise<CardList> {
  if (platform === 'linux') return linuxDevices();
  if (platform === 'win32') return windowsDevices();
  if (platform === 'darwin') return cardList([{ kind: 'apple', path: null, name: (await cmd('sysctl', ['-n', 'machdep.cpu.brand_string']))?.trim() || 'Apple VideoToolbox', driver: null, vendor: 'apple', index: null }]);
  return cardList([]);
}
/** The processor's cores as last heard. null: not known. */
let cores: number | null = null;
/** Asks which cards there are, for a look or a hardware test. */
async function askedFor(cards: () => Cards): Promise<CardList> {
  const list = cardList(await cards());
  cores = list.cores ?? cores;
  return { ...list, otherAccount: hasOtherAccount() };
}
export const findDevices = async (platform = process.platform): Promise<HwDevice[]> => (await askCards(platform)).devices;

/** A device as it is now. What nobody has said of it this time is as it was. */
const stillKnown = (now: HwDevice, before: HwDevice): HwDevice => ({
  ...now,
  ...(!now.pci && before.pci ? { pci: before.pci } : {}),
  ...(!now.pciId && before.pciId ? { pciId: before.pciId } : {}),
  // (On Linux the name of an Intel or AMD card is what its driver says of itself.)
  ...(!now.driverVersion && before.driverVersion ? { name: before.name, driver: before.driver, driverVersion: before.driverVersion } : {}),
});

/**
 * What is different now from the cards that a report is about. `devices` and `runsIn`: what is known now, the new answers with those
 * from before where there is none. `test`: a card that wasn't there, is another model than the one in its place before, or has another driver;
 * all of them when Vibe runs in another way or as another account, in which Windows may keep them from it. Its name alone says nothing. Pure.
 */
export function compareCards(before: Pick<HwDetectReport, 'devices' | 'runsIn'>, now: CardList): {
  devices: HwDevice[]; runsIn: CardList['runsIn'];
  /** Device keys. */
  test: string[]; gone: string[];
} {
  const answered = (d: HwDevice) => !now.unanswered.includes(d.kind);
  const last = before.devices ?? [];
  /** Those from before that haven't been found again. */
  const left = last.filter(answered);
  const take = (same: (b: HwDevice) => boolean) => {
    const i = left.findIndex(same);
    return i < 0 ? undefined : left.splice(i, 1)[0];
  };
  const here = now.devices.filter(answered);
  // (With the kind: on Linux an NVIDIA card can be there twice under one address.)
  const known = new Map(here.map((d) => [d, take((b) => b.kind === d.kind && deviceKeyOf(b) === deviceKeyOf(d))]));
  // One of which only the name was said this time.
  for (const d of here) if (!known.get(d) && !d.pci) known.set(d, take((b) => b.kind === d.kind && !!b.pci && b.name === d.name));

  const changed: HwDevice[] = [];
  const devices = here.map((d) => {
    const inItsPlace = known.get(d);
    // (On Linux two Intel cards with one driver have one name, and in one slot one key.)
    const b = inItsPlace && !anotherModel(inItsPlace, d) ? inItsPlace : undefined;
    const card = b ? stillKnown(d, b) : d;
    if (!b || (b.driverVersion && d.driverVersion && b.driverVersion !== d.driverVersion)) changed.push(card);
    return card;
  });
  devices.push(...last.filter((d) => !answered(d)));
  const otherWay = !!now.otherAccount || (!!before.runsIn && !!now.runsIn && before.runsIn !== now.runsIn);
  const keys = (list: HwDevice[]) => [...new Set(list.flatMap((d) => deviceKeyOf(d) ?? []))];
  return { devices, runsIn: now.runsIn ?? before.runsIn ?? null, test: keys(otherWay ? devices : changed), gone: keys(left) };
}

/** Whether there is another card now where the one with this key was: what was measured there says nothing about it. */
const hasReplaced = (now: HwDevice[], before: HwDevice[] | undefined, key: string | null | undefined): boolean => {
  const at = (list: HwDevice[]) => list.filter((d) => deviceKeyOf(d) === key);
  return !!key && at(now).some((d) => at(before ?? []).some((b) => anotherModel(b, d)));
};

/** The name that a hardware test gives this computer's processor. */
const processorName = () => `CPU (${os.cpus()[0]?.model?.trim() ?? os.arch()}, ${os.cpus().length} threads)`;
const PROCESSOR = 'cpu';
/** The processor's key, when it is another one than in this report. (One that doesn't name it says nothing.) */
function anotherProcessor({ methods }: Pick<HwDetectReport, 'methods'>): string[] {
  const before = methods.find((m) => m.hwAccel === 'none')?.deviceName;
  return before && before !== processorName() ? [PROCESSOR] : [];
}

/* ------------------------------ methods ------------------------------ */

/** A method to test (or to report as unavailable). */
export interface Candidate {
  hwAccel: HwAccel;
  label: string;
  device: string | null;
  gpuIndex: number | null;
  /** NVENC on Windows: the card's number among NVIDIA's cards (HwMethodResult.cudaIndex). */
  cudaIndex?: number;
  deviceName: string | null;
  /** QSV on Windows: the graphics API to test on. */
  qsvApi?: QsvWindowsApi;
  /** Stable device identity (deviceKeyOf). */
  deviceKey?: string | null;
  driverVersion?: string | null;
  /** Why it can't be tested here (null = test it). */
  unavailable: string | null;
}

/** Which methods apply to this platform, with the device each one would use. Pure: unit tested. */
export function planCandidates(platform: string, devices: HwDevice[], encoders: Set<string>): Candidate[] {
  const out: Candidate[] = [];
  const has = (e: string) => encoders.has(e);
  const missingEnc = (hw: HwAccel) => (has(encoderFor(hw, 'h264')!) ? null : `This ffmpeg build has no ${encoderFor(hw, 'h264')} encoder.`);
  const c = (hw: HwAccel, d: Partial<Candidate>): Candidate => ({ hwAccel: hw, label: HW_LABELS[hw], device: null, gpuIndex: null, deviceName: null, unavailable: null, ...d });
  const of = (d: HwDevice) => ({ deviceName: d.name, deviceKey: deviceKeyOf(d), ...(d.driverVersion ? { driverVersion: d.driverVersion } : {}) });
  if (platform === 'linux') {
    const dri = devices.filter((d) => d.kind === 'dri' && d.vendor !== 'nvidia');
    if (!dri.length) out.push(c('vaapi', { unavailable: 'No /dev/dri/renderD* device found. In Docker, pass --device /dev/dri (and add the render group).' }));
    for (const d of dri) {
      const amd = d.vendor === 'amd';
      out.push(c('vaapi', { label: amd ? 'VA-API (AMD Radeon)' : d.vendor === 'intel' ? 'VA-API (Intel)' : HW_LABELS.vaapi, device: d.path, ...of(d), unavailable: missingEnc('vaapi') }));
    }
    const intel = dri.filter((d) => d.vendor === 'intel');
    if (!intel.length) out.push(c('qsv', { unavailable: dri.length ? 'No Intel GPU found (Quick Sync needs an Intel iGPU or Arc card).' : 'No /dev/dri render device found.' }));
    for (const d of intel) out.push(c('qsv', { device: d.path, ...of(d), unavailable: missingEnc('qsv') }));
    const nv = devices.filter((d) => d.kind === 'nvidia');
    if (!nv.length) out.push(c('nvenc', { unavailable: 'No NVIDIA GPU found (nvidia-smi not available). In Docker, use the NVIDIA Container Toolkit (--gpus all).' }));
    for (const d of nv) out.push(c('nvenc', { gpuIndex: d.index ?? 0, ...of(d), unavailable: missingEnc('nvenc') }));
    const v4l = devices.filter((d) => d.kind === 'v4l2');
    out.push(c('v4l2m2m', v4l.length ? { device: v4l[0].path, ...of(v4l[0]), unavailable: missingEnc('v4l2m2m') } : { unavailable: 'No V4L2 memory-to-memory encoder found (/dev/video*). Raspberry Pi 5 has no hardware H.264 encoder.' }));
    const rk = devices.find((d) => d.kind === 'rockchip');
    out.push(c('rkmpp', rk
      ? { device: rk.path, ...of(rk), unavailable: has('h264_rkmpp') ? null : `${rk.name} detected, but this ffmpeg build has no rkmpp encoders — use an ffmpeg-rockchip / jellyfin-ffmpeg build.` }
      : { unavailable: has('h264_rkmpp') ? 'No Rockchip MPP device (/dev/mpp_service) found.' : 'Not a Rockchip device (and this ffmpeg build has no rkmpp encoders).' }));
  } else if (platform === 'win32') {
    const gpus = devices.filter((d) => d.kind === 'windows-gpu');
    const pick = (vendor: HwDevice['vendor']) => gpus.filter((g) => g.vendor === vendor || g.vendor === 'unknown');
    const add = (hw: HwAccel, vendor: HwDevice['vendor'], none: string) => {
      const list = pick(vendor);
      if (!list.length) out.push(c(hw, { unavailable: none }));
      const numbers = hw === 'nvenc' ? cudaIndexes(list.map((g) => g.vendor)) : null;
      for (const [i, g] of list.entries()) out.push(c(hw, { gpuIndex: g.index ?? 0, ...(numbers ? { cudaIndex: numbers[i] } : {}), ...of(g), unavailable: missingEnc(hw), ...(hw === 'qsv' ? { qsvApi: 'd3d11' as const } : {}) }));
    };
    add('nvenc', 'nvidia', 'No NVIDIA GPU found.');
    add('qsv', 'intel', 'No Intel GPU found.');
    add('amf', 'amd', 'No AMD GPU found.');
  } else if (platform === 'darwin') {
    out.push(c('videotoolbox', { deviceName: devices[0]?.name ?? null, deviceKey: 'apple', unavailable: missingEnc('videotoolbox') }));
  }
  out.push(c('none', { deviceName: processorName(), deviceKey: PROCESSOR, unavailable: has('libx264') ? null : 'This ffmpeg build has no libx264 encoder.' }));
  return out;
}

/** Pick the method to recommend: the highest-priority one where H.264 encode works (decode working breaks ties, then speed). */
export function recommend(methods: HwMethodResult[]): HwDetectReport['recommendation'] {
  const ok = methods.filter((m) => m.works && m.hwAccel !== 'none');
  ok.sort((a, b) => PRIORITY[a.hwAccel] - PRIORITY[b.hwAccel] || Number(!!b.decode?.works) - Number(!!a.decode?.works) || (b.fps ?? 0) - (a.fps ?? 0));
  const best = ok[0];
  if (!best) {
    const sw = methods.find((m) => m.hwAccel === 'none');
    // (When that can't convert either, nothing does. This is the one line that everybody reads, so it says why.)
    const why = sw && !sw.works && !untested(sw) ? sw.error : null;
    return { id: sw?.id ?? 'none', hwAccel: 'none', device: null, gpuIndex: null, reason: why ?? 'Converts with its processor.' };
  }
  const extras = [best.encode.hevc.works && 'HEVC', best.encode.av1.works && 'AV1'].filter(Boolean).join(' and ');
  const tm = best.toneMapping.path ? ` HDR tone-mapping: ${best.toneMapping.path}.` : '';
  return {
    id: best.id, hwAccel: best.hwAccel, device: best.device, gpuIndex: best.gpuIndex, ...(best.qsvApi ? { qsvApi: best.qsvApi } : {}),
    reason: `${best.label}${best.deviceName ? ` on ${best.deviceName}` : ''} encodes H.264${extras ? ` and ${extras}` : ''}${best.fps ? ` at ${Math.round(best.fps)} fps` : ''}.${tm}`,
  };
}

/* ------------------------------- tests ------------------------------- */

const skipped = (error: string): HwTestResult => ({ works: false, error, fps: null, skipped: true });
const fromRun = (r: RunResult): HwTestResult => ({ works: r.ok, error: r.error, fps: r.fps });

/** Test clips: an 8-bit H.264 file (decode test) and an HDR10 10-bit HEVC file (10-bit and tone-mapping tests). */
async function ensureSamples(encoders: Set<string>): Promise<{ h264: string | null; hdr: string | null; notes: string[] }> {
  const dir = path.join(config.cacheDir, 'hwdetect');
  fs.mkdirSync(dir, { recursive: true });
  const notes: string[] = [];
  const h264 = path.join(dir, 'sample-h264.mp4');
  const hdr = path.join(dir, 'sample-hdr10.mp4');
  if (!fs.existsSync(h264) && encoders.has('libx264')) {
    const r = await hardwareTest.run(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', h264 + '.tmp.mp4']);
    if (r.ok) fs.renameSync(h264 + '.tmp.mp4', h264);
    else notes.push(`Could not create the H.264 test clip: ${r.error}`);
  }
  if (!fs.existsSync(hdr) && encoders.has('libx265')) {
    const r = await hardwareTest.run(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30', '-t', '2', '-pix_fmt', 'yuv420p10le',
      '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50):max-cll=1000,400',
      '-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc', '-tag:v', 'hvc1', hdr + '.tmp.mp4'], 60000);
    if (r.ok) fs.renameSync(hdr + '.tmp.mp4', hdr);
    else notes.push(`Could not create the HDR10 test clip: ${r.error}`);
  }
  if (!encoders.has('libx265') && !fs.existsSync(hdr)) notes.push('10-bit and tone-mapping tests need libx265 in ffmpeg to create the HDR test clip.');
  return { h264: fs.existsSync(h264) ? h264 : null, hdr: fs.existsSync(hdr) ? hdr : null, notes };
}

/** The ffmpeg command for one test, built with the playback pipeline builders. Exported for tests. */
export function testArgs(t: HwTarget, o: { codec: TranscodeVideoCodec; input: string | 'testsrc'; toneMap: ToneMapPath | null; decode: boolean; lowPower?: boolean; features?: FfmpegFeatures }): string[] {
  const pipe = buildVideoPipeline({ target: t, codec: o.codec, height: 720, sourceHeight: 1080, toneMap: o.toneMap, decode: o.decode && o.input !== 'testsrc', features: o.features });
  const input = o.input === 'testsrc' ? ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=30'] : ['-i', o.input];
  return ['-y', ...pipe.inputArgs, ...input, '-t', '2', '-an', '-vf', pipe.filters.join(','), ...encoderArgs(pipe.encoder, { bitrate: 4000, preset: 'veryfast', threads: 0, lowPower: o.lowPower }), ...rateArgs(4000), '-f', 'null', '-'];
}

/** GPU subtitle-overlay test: the full pipeline with a translucent RGBA picture overlaid on the GPU. null: no GPU overlay. */
export function overlayTestArgs(t: HwTarget, input: string, lowPower = false, features?: FfmpegFeatures): string[] | null {
  const pipe = buildVideoPipeline({ target: t, codec: 'h264', height: 720, sourceHeight: 1080, toneMap: null, decode: true, features, gpuOverlay: { w: 1280, h: 720, text: false } });
  if (!pipe.overlay) return null;
  return ['-y', ...pipe.inputArgs, '-i', input, '-f', 'lavfi', '-i', 'color=c=white@0.5:s=1280x720:r=30,format=rgba', '-t', '2', '-an',
    '-filter_complex', `[0:v:0]${pipe.filters.join(',')}[mv];[1:v]${pipe.overlay.sub.join(',')}[sv];[mv][sv]${pipe.overlay.filter}[v]`, '-map', '[v]',
    ...encoderArgs(pipe.encoder, { bitrate: 4000, preset: 'veryfast', threads: 0, lowPower }), ...rateArgs(4000), '-f', 'null', '-'];
}

/**
 * Hardware-decode-only test command. ffmpeg silently falls back to software decoding when the hardware decoder can't
 * set up, and the playback pipeline's `format=…|vaapi,hwupload` prefix would upload those frames anyway, so a full
 * pipeline test passes either way. Here the decoder must output hardware frames (-hwaccel_output_format) and
 * `hwdownload` rejects software frames, so the test only passes when the GPU really decoded. null = the method has no
 * hardware decoding (V4L2 M2M, software). `swFormats`: extra download formats this build has (e.g. Rockchip's nv15).
 */
export function decodeTestArgs(t: HwTarget, input: string, swFormats: string[] = [], tenBit = false): string[] | null {
  let inArgs: string[];
  // Windows surfaces (DXVA2 and D3D11: QSV and AMF) only download in their own format: "nv12|p010le" picks nv12 and
  // fails on a 10-bit frame, which reported working 10-bit decoders as failed (Intel HD 630 over D3D11, 2026-12-05).
  const exact = t.platform === 'win32' && (t.hw === 'qsv' || t.hw === 'amf');
  switch (t.hw) {
    case 'vaapi': case 'qsv': case 'nvenc': case 'rkmpp': inArgs = hwInputArgs(t, 'full', true); break;
    case 'amf': inArgs = ['-hwaccel', 'd3d11va', '-hwaccel_device', String(t.gpuIndex ?? 0), '-hwaccel_output_format', 'd3d11']; break;
    case 'videotoolbox': inArgs = ['-hwaccel', 'videotoolbox', '-hwaccel_output_format', 'videotoolbox_vld']; break;
    default: return null;
  }
  const formats = exact ? [tenBit ? 'p010le' : 'nv12'] : ['nv12', 'p010le', ...swFormats];
  return ['-y', ...inArgs, '-i', input, '-t', '2', '-an', '-vf', `hwdownload,format=${formats.join('|')}`, '-f', 'null', '-'];
}

/**
 * Encoders that only expose the low-power (VDEnc) entrypoint fail without -low_power 1 (Jasper Lake, Alder Lake-N /
 * N100, Arc): VA-API always, and Quick Sync with some driver / oneVPL runtime combinations.
 */
const LOW_POWER_RETRY: Partial<Record<HwAccel, true>> = { vaapi: true, qsv: true };

/** What a test is for, as far as the log names it. */
type Tested = Pick<Candidate, 'hwAccel' | 'deviceName' | 'label'>;
/** A test that had to be given up: what it was for, and when that was. `told`: the log says that its program is stuck. */
interface GivenUp { result: RunResult; cand: Tested; at: number; told?: boolean }
/** By device key: the last one on each card. */
const givenUp = new Map<string, GivenUp>();
/** In place of a device key, for a test on whichever card Vulkan picks. */
const ANY_CARD = 'vulkan';
/** What a program that has been ended gets to be gone. */
const GOING_MS = 2000;

/**
 * The test whose program is stuck in a card's driver: it can't be ended, and is still there after the time it gets to be gone. No
 * other one joins it, or each new test would leave one more behind. On `ANY_CARD` that goes for a program on any of them: a
 * test could join it.
 */
async function stuckOn(card: string): Promise<GivenUp | undefined> {
  const there = () => (card === ANY_CARD ? [...givenUp.values()] : [givenUp.get(card)]).flatMap((g) => (g?.result.stillThere?.() ? [g] : []));
  while (there().some((g) => performance.now() - g.at < GOING_MS)) await sleep(50);
  const [stuck] = there();
  if (stuck && !stuck.told) {
    stuck.told = true;
    // (Nobody knows which card Vulkan has picked for the processor's.)
    const name = stuck.cand.hwAccel === 'none' ? 'a graphics card (tone mapping with libplacebo)' : stuck.cand.deviceName ?? stuck.cand.label;
    log.warn(`The last test program on ${name} is stuck and can't be ended, so a new test was left out. Restarting the computer helps.`);
  }
  return stuck;
}

/** One test on one card. While the program of an earlier one is stuck there, the answer is the same as before. */
async function testOn(card: string, args: string[], cand: Tested): Promise<RunResult> {
  const stuck = await stuckOn(card);
  if (stuck) return stuck.result;
  givenUp.delete(card);
  const result = await hardwareTest.run(args);
  if (result.stillThere) givenUp.set(card, { result, cand, at: performance.now() });
  return result;
}

const NOT_TESTED = 'not tested';
const methodId = (cand: Candidate) => `${cand.hwAccel}:${cand.device ?? cand.gpuIndex ?? 'default'}`;
/** The card a method is for: some have more than one (Intel: VA-API and Quick Sync). */
const cardOf = (cand: Candidate) => cand.deviceKey ?? methodId(cand);

/** What there is to say about a method before its test: it waits for its turn, or it can't be tested here. */
function untried(cand: Candidate): HwMethodResult {
  const encode = Object.fromEntries(CODECS.map((c) => [c, { ...skipped(NOT_TESTED), encoder: encoderFor(cand.hwAccel, c) }])) as HwMethodResult['encode'];
  return {
    id: methodId(cand), hwAccel: cand.hwAccel, label: cand.label, device: cand.device, gpuIndex: cand.gpuIndex, deviceName: cand.deviceName,
    ...(cand.cudaIndex !== undefined ? { cudaIndex: cand.cudaIndex } : {}), ...(cand.qsvApi ? { qsvApi: cand.qsvApi } : {}), ...(cand.deviceKey ? { deviceKey: cand.deviceKey } : {}),
    ...(cand.driverVersion ? { driverVersion: cand.driverVersion } : {}),
    available: !cand.unavailable, works: false, error: cand.unavailable ?? NOT_TESTED, encode, decode: null, tenBit: null,
    toneMapping: { path: null, tried: [] }, fps: null, recommended: false, notes: [], ...(cand.unavailable ? {} : { incomplete: true }),
  };
}

/** A result of which a test ran into its time limit. */
const timedOut = (m: HwMethodResult, at = new Date().toISOString()) => Object.assign(m, { incomplete: true, timedOutAt: at });
/** A result of which something has failed over Remote Desktop. */
const overRemote = (m: HwMethodResult) => Object.assign(m, { failedOverRemote: true });
/** What these tests have shown. It isn't complete when one of them wasn't done in time, or had no free place on the card. */
const shownBy = (tests: MethodTests, m: HwMethodResult) => {
  if (tests.remote) overRemote(m);
  return tests.late ? timedOut(m) : tests.noPlace ? Object.assign(m, { incomplete: true }) : m;
};

/** Where a method converts on this computer. */
const targetOf = (m: Pick<Candidate, 'hwAccel' | 'device' | 'gpuIndex' | 'cudaIndex' | 'qsvApi'>, platform: string): HwTarget =>
  ({ hw: m.hwAccel, platform, vaapiDevice: m.device ?? getSettings().transcoding.vaapiDevice, gpuIndex: m.cudaIndex ?? m.gpuIndex ?? 0, qsvApi: m.qsvApi });

/** What this converter can do. */
interface Build { platform: string; encoders: Set<string>; filters: Set<string>; pixFmts: Set<string>; features: FfmpegFeatures }
interface Samples { h264: string | null; hdr: string | null }

/** The tests of one method. */
class MethodTests {
  readonly sw: boolean;
  readonly target: HwTarget;
  /** One of them wasn't done in time. */
  late = false;
  /** NVIDIA had no free place for one of them: that says nothing about the card, which doesn't hang either. */
  noPlace = false;
  /** One of them has failed over Remote Desktop: that can be the only reason, and says nothing about the card. */
  remote = false;

  constructor(readonly cand: Candidate, readonly build: Build) {
    this.sw = cand.hwAccel === 'none';
    this.target = targetOf(cand, build.platform);
  }

  /**
   * No more of them: a card that has hung once would hang again, and each time cost the whole time limit. (The processor goes on:
   * one that is late with libplacebo has waited for a card.)
   */
  get over(): boolean {
    return this.late && !this.sw;
  }

  async run(args: string[], toneMap: ToneMapPath | null = null): Promise<RunResult> {
    // The processor's own tests always run: what is stuck in a card's driver says nothing about it. Only its tone mapping with
    // libplacebo (Vulkan) runs on a card.
    const r = await (!this.sw ? testOn(cardOf(this.cand), args, this.cand) : toneMap === 'libplacebo' ? testOn(ANY_CARD, args, this.cand) : hardwareTest.run(args));
    this.late ||= r.timedOut;
    this.noPlace ||= !r.ok && noFreePlace(r.stderr ?? '');
    this.remote ||= !r.ok && !this.sw && remoteDesktop.now() !== false;
    return r;
  }
}

/** A method's first tests, which need no test clip: what it encodes. */
async function testEncoders(tests: MethodTests): Promise<HwMethodResult> {
  const { cand, build, target, sw } = tests;
  const base: HwMethodResult = { ...untried(cand), error: null };
  delete base.incomplete;
  // 1) Encode: testsrc2 → scale → encode, per codec. Software only tests H.264 (HEVC/AV1 are hardware-only at runtime).
  for (const codec of CODECS) {
    const enc = encoderFor(cand.hwAccel, codec);
    if (!enc) { base.encode[codec] = { ...skipped(`${cand.label} has no ${codec.toUpperCase()} encoder`), encoder: null }; continue; }
    if (sw && codec !== 'h264') { base.encode[codec] = { ...skipped('HEVC/AV1 are only encoded with hardware'), encoder: enc }; continue; }
    if (!build.encoders.has(enc)) { base.encode[codec] = { ...skipped(`${enc} is not in this ffmpeg build`), encoder: enc }; continue; }
    if (codec !== 'h264' && !base.encode.h264.works) { base.encode[codec] = { ...skipped('H.264 encoding failed, so this was not tried'), encoder: enc }; continue; }
    if (tests.over) continue;
    let r = await tests.run(testArgs(target, { codec, input: 'testsrc', toneMap: null, decode: false, features: build.features }));
    let lowPower = false;
    if (!r.ok && !tests.over && LOW_POWER_RETRY[cand.hwAccel]) {
      const lp = await tests.run(testArgs(target, { codec, input: 'testsrc', toneMap: null, decode: false, lowPower: true, features: build.features }));
      if (lp.ok) { r = lp; lowPower = true; }
    }
    base.encode[codec] = { ...fromRun(r), encoder: enc };
    if (lowPower) {
      // Read by transcoder.ts encoderLowPower(): playback adds -low_power 1 for this encoder.
      Object.assign(base.encode[codec], { lowPower: true });
      base.notes.push(`${enc} only works in low-power mode (-low_power 1).`);
    }
  }
  base.works = base.encode.h264.works;
  base.fps = base.encode.h264.fps;
  if (!base.works) base.error = base.encode.h264.error;
  return shownBy(tests, base);
}

/** Its other tests, when it encodes H.264: what it decodes, tone mapping and subtitles. */
async function testRest(encoded: HwMethodResult, tests: MethodTests, samples: Samples): Promise<HwMethodResult> {
  if (!encoded.works) return encoded;
  const { cand, build, target } = tests;
  const base: HwMethodResult = { ...encoded, toneMapping: { path: null, tried: [] }, notes: [...encoded.notes] };
  const h264LowPower = !!(base.encode.h264 as { lowPower?: boolean }).lowPower;

  // 2) Hardware decode of H.264 (decode-only: the frames must come out of the GPU decoder, see decodeTestArgs).
  const swFormats = build.pixFmts.has('nv15') ? ['nv15'] : [];
  const decodeTest = async (input: string | null, missing: string, tenBit = false) => {
    // (First of all: what decodes on the CPU has no such test, with a clip or without one.)
    const a = decodeTestArgs(target, input ?? '', swFormats, tenBit);
    if (!a) return skipped(`${cand.label} decodes on the CPU`);
    if (!input) return skipped(missing);
    return tests.over ? skipped(NOT_TESTED) : fromRun(await tests.run(a));
  };
  base.decode = await decodeTest(samples.h264, 'No H.264 test clip');
  // 3) 10-bit HEVC decode.
  base.tenBit = await decodeTest(samples.hdr, 'No 10-bit test clip (needs libx265)', true);
  // 4) HDR → SDR tone-mapping: the first path that works is the default. libplacebo is still tested after a GPU path
  //    won, because Dolby Vision profile 5 sources prefer it (only it applies the RPU reshaping).
  for (const path of toneMapCandidates(cand.hwAccel, build.platform)) {
    if (tests.over) break;
    if (base.toneMapping.path && path !== 'libplacebo') continue;
    const missing = TONEMAP_FILTERS[path].filter((f) => !build.filters.has(f));
    if (missing.length) { base.toneMapping.tried.push({ path, ...skipped(`ffmpeg has no ${missing.join(', ')} filter`) }); continue; }
    if (!samples.hdr) { base.toneMapping.tried.push({ path, ...skipped('No HDR test clip (needs libx265)') }); continue; }
    const r = fromRun(await tests.run(testArgs(target, { codec: 'h264', input: samples.hdr, toneMap: path, decode: true, lowPower: h264LowPower, features: build.features }), path));
    base.toneMapping.tried.push({ path, ...r });
    if (r.works && !base.toneMapping.path) base.toneMapping.path = path;
  }
  const noToneMapping = !base.toneMapping.path && !tests.over;
  // 5) Subtitle burn-in on the GPU: hardware decode → overlay of a translucent RGBA picture (what an image subtitle or a
  //    libass canvas becomes) → encode. Playback only overlays on the GPU after this passed.
  const ovFilter = GPU_OVERLAY_FILTER[cand.hwAccel];
  if (ovFilter) {
    const a = samples.h264 ? overlayTestArgs(target, samples.h264, h264LowPower, build.features) : null;
    base.overlay = !build.filters.has(ovFilter) ? skipped(`ffmpeg has no ${ovFilter} filter`) : !a ? skipped('No H.264 test clip') : tests.over ? skipped(NOT_TESTED) : fromRun(await tests.run(a));
    if (base.overlay && !base.overlay.works && !base.overlay.skipped) base.notes.push('Subtitles are burned in on the CPU: the GPU overlay test failed.');
  }
  if (base.decode && !base.decode.works && !base.decode.skipped) base.notes.push('Hardware decoding failed; encoding still works (frames are decoded on the CPU).');
  if (base.tenBit && !base.tenBit.works && !base.tenBit.skipped) base.notes.push('10-bit HEVC could not be decoded on this device.');
  if (cand.hwAccel === 'vaapi' && /amd|radeon|radeonsi/i.test(`${cand.deviceName}`)) base.notes.push('AMD on Linux uses VA-API through Mesa (radeonsi).');
  if (noToneMapping) base.notes.push('No HDR tone-mapping path works; HDR sources would look washed out on SDR screens.');
  return shownBy(tests, base);
}

/** All tests of a method. */
async function testMethod(cand: Candidate, build: Build, samples: Samples): Promise<HwMethodResult> {
  const tests = new MethodTests(cand, build);
  return testRest(await testEncoders(tests), tests, samples);
}

/**
 * QSV on Windows: when it fails over D3D11, test it again over DXVA2. Intel's older runtime (6th–10th gen iGPUs) can't
 * use D3D11 texture arrays, which the upload and decode paths need, but works through DXVA2. One that hangs over D3D11 is
 * left alone. Exported for tests.
 */
export async function withQsvFallback(first: HwMethodResult, cand: Candidate, test: (c: Candidate) => Promise<HwMethodResult>): Promise<HwMethodResult> {
  if (cand.hwAccel !== 'qsv' || cand.qsvApi !== 'd3d11' || !first.available || first.works || first.timedOutAt) return first;
  const second = await test({ ...cand, qsvApi: 'dxva2' });
  // (Also when this one works: a newer card is to go back to D3D11.)
  if (first.failedOverRemote || second.failedOverRemote) [first, second].forEach(overRemote);
  if (second.works) {
    second.notes.unshift(`Runs over DXVA2: the D3D11 test failed (${first.error ?? 'unknown error'}). This is normal for 6th–10th gen Intel graphics.`);
    return second;
  }
  first.notes.push(`Also tried over DXVA2: ${second.error ?? 'failed'}.`);
  return second.timedOutAt ? timedOut(first, second.timedOutAt) : first;
}

/** A graphics card (its key as in a report), whether one of its methods works here, and else why the first that was tested doesn't. */
export interface TriedCard { key: string; name: string; works: boolean; error: string | null }

/**
 * Only whether the graphics cards of this computer work for the account and in the session in which this runs. No report is read, and none is stored. Neither the
 * processor nor, on Windows, an adapter of a maker that nobody knows is named: most likely that is no card at all. It throws when ffmpeg doesn't say what it can do.
 */
export function tryCards(): Promise<TriedCard[]> {
  return inQueue(async () => {
    const { platform } = process;
    const devices = cardList(await hardwareTest.cards()).devices.filter(({ vendor }) => platform !== 'win32' || vendor !== 'unknown');
    if (!devices.length) return [];
    const [encoders, filters] = [await ffmpegCaps('-encoders'), await ffmpegCaps('-filters')];
    if (!encoders.whole || !filters.whole) throw new Error(`${path.basename(config.ffmpeg)} hasn't said what it can do`);
    const cards = planCandidates(platform, devices, encoders.list).filter(({ hwAccel, deviceName }) => hwAccel !== 'none' && deviceName);
    // (These tests map no tones.)
    const features: FfmpegFeatures = { openclBt2390: false, hasFilter: (f) => filters.list.has(f) };
    const build: Build = { platform, encoders: encoders.list, filters: filters.list, pixFmts: new Set(), features };
    const tests = (cand: Candidate) => testEncoders(new MethodTests(cand, build));
    const tried = new Map<string, TriedCard>();
    for (const cand of cards) {
      const key = cardOf(cand);
      if (tried.get(key)?.works) continue;
      const { works, error } = await withQsvFallback(await tests(cand), cand, tests);
      if (works || !tried.has(key)) tried.set(key, { key, name: cand.deviceName!, works, error: works ? null : error });
    }
    return [...tried.values()];
  });
}

/* ------------------------------ public ------------------------------- */

export const cachedReport = () => getDetectReport();

/**
 * Startup hook: load the persisted report and, when none is valid for the current settings and ffmpeg build, run
 * detection in the background (skipped under `node --test`, with MEDIAMAX_NO_HWDETECT=1, and without ffmpeg).
 * Never blocks; transcoder.ts also does this lazily on the first playback decision. Under the same conditions it also looks whether
 * the graphics cards are still those of the report (the scheduled task does so later on).
 */
export function initHardwareDetection(): void {
  try {
    initDetectReport();
    const cached = getDetectReport();
    // (A test that was broken off hasn't seen all cards. One that got to its end has switched on what it recommends itself.)
    if (cached && !cached.incomplete) autoApplyRecommendation(cached);
    if (autoDetectEnabled()) watchHardware();
  } catch (e) {
    log.warn(`Hardware detect cache: ${(e as Error).message}`);
  }
}

const AUTO_APPLIED_KEY = 'hwAccelAutoApplied';

/**
 * Out of the box transcoding is set to software (hwAccel 'none'), so a server with a working Quick Sync / VA-API /
 * NVENC device still encoded every stream on the CPU until an admin opened Transcoding settings and picked it.
 * When detection recommends a hardware method and nobody has chosen one yet (setting still 'none', no
 * KINORA_HWACCEL / MEDIAMAX_HWACCEL in the environment), switch to it once. The flag makes it a one-time step: an admin
 * who later sets Software on purpose keeps it. Returns true when the setting changed.
 */
export function autoApplyRecommendation(report: HwDetectReport, env: NodeJS.ProcessEnv = process.env): boolean {
  const rec = report.recommendation;
  if (!rec || rec.hwAccel === 'none') return false;
  if (env.MEDIAMAX_HWACCEL) return false;
  if (getKv<boolean>(AUTO_APPLIED_KEY, false)) return false;
  const t = getSettings().transcoding;
  if (t.hwAccel !== 'none') return false;
  const next = { ...t, hwAccel: rec.hwAccel };
  if (rec.device && (rec.hwAccel === 'vaapi' || rec.hwAccel === 'qsv')) next.vaapiDevice = rec.device;
  if (rec.gpuIndex != null) next.gpuIndex = rec.gpuIndex;
  if (rec.qsvApi) next.qsvApi = rec.qsvApi;
  updateSettings({ transcoding: next });
  setKv(AUTO_APPLIED_KEY, true);
  // The report is keyed on the device settings: re-save it under the new key instead of detecting again.
  if (next.vaapiDevice !== t.vaapiDevice || next.gpuIndex !== t.gpuIndex) setDetectReport(report);
  log.info(`Hardware transcoding switched on automatically: ${rec.reason}`);
  return true;
}

interface TestListener { running?: (on: boolean) => void; stored?: (r: HwDetectReport) => void }
const listeners = new Set<TestListener>();

/**
 * Hear when tests begin and when none is left to do, and each report they store: only the last one of a test has no `part`. Call
 * what this answers to hear no more.
 */
export function onHardwareTest(l: TestListener): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}

/** `forget`: as for setDetectReport. */
function store(report: HwDetectReport, forget?: string[]) {
  setDetectReport(report, forget);
  for (const l of listeners) l.stored?.(report);
}

type Progress = (p: number) => void;

/** ffmpeg is there and hasn't said what it can do, so a test has left everything as it was. */
class NoAnswer extends Error {}

/** The end of the last test that runs or waits, whatever it is for: they go one after the other. */
let queue: Promise<unknown> = Promise.resolve();
/** How many of them are hardware tests, and the end of the last of those. It says whether that one got a NoAnswer. */
let inLine = 0;
let line: Promise<boolean> = Promise.resolve(false);
/** A test of everything. `asked`: somebody has asked for it. */
interface WholeTest { report: Promise<HwDetectReport>; begun: boolean; asked: boolean }
/** The one that runs or waits. */
let whole: WholeTest | null = null;

/** Hardware tests run or wait: what the listeners were told last. */
export const hardwareTestRunning = (): boolean => inLine > 0;

/** For a test that is no hardware test: it waits for its turn as well. */
function inQueue<T>(test: () => Promise<T>): Promise<T> {
  const turn = queue.then(test);
  queue = turn.catch(() => {});
  return turn;
}

function inTurn(test: () => Promise<HwDetectReport>): Promise<HwDetectReport> {
  if (!inLine++) for (const l of listeners) l.running?.(true);
  const turn = queue.then(test).finally(() => {
    if (!--inLine) for (const l of listeners) l.running?.(false);
  });
  queue = line = turn.then(() => false, (e) => e instanceof NoAnswer);
  return turn;
}

/**
 * Test everything (concurrent callers share one test; `progress` gets 0–100 from the caller that asked first). `asked`: false for
 * a test that begins by itself. That one fails, and leaves everything as it is, when ffmpeg is there and doesn't say what it can do.
 * One that somebody has asked for, if only while it was running, goes on with what has been said.
 */
export function detectHardware(progress?: Progress, { asked = true }: { asked?: boolean } = {}): Promise<HwDetectReport> {
  if (!whole) {
    const mine: WholeTest = { begun: false, asked, report: inTurn(() => {
      mine.begun = true;
      return runDetection(progress, { asked: () => mine.asked }).finally(() => {
        whole = null;
      });
    }) };
    whole = mine;
  }
  whole.asked ||= asked;
  return whole.report;
}

/**
 * Test these devices (their keys) with everything, and whatever has changed by then; the others keep their results. A test of
 * everything that waits for its turn does it as well. One that has begun can be past them, so this one comes after it. (A look at the
 * cards that meets a test goes by the report that is stored then, and needs no other one.) Without a report to start from it becomes
 * a test of everything. It fails, and leaves the report as it is, when ffmpeg doesn't say what it can do.
 */
export function testDevices(keys: string[], progress?: Progress): Promise<HwDetectReport> {
  return whole && !whole.begun ? whole.report : inTurn(() => runDetection(progress, { these: keys }));
}

/** A card to test. `key`: that of its record. (A worker is only asked about cards that its report names, and doesn't get it.) */
type CardToTest = Pick<CardRecord, 'hwAccel' | 'deviceKey'> & Partial<Pick<CardRecord, 'key'>>;

/**
 * Whether one card works: a single conversion, done as the last report knows that it works there, or, for a card that the report doesn't
 * name, as a film on its entry would be. It waits for its turn among the hardware tests. The report stays as it is; only when that says
 * that the card doesn't work, and it does by now, it is tested with everything after this.
 */
export function testCard(c: CardToTest): Promise<CardTest> {
  return inQueue(() => convertOn(c));
}
cardTester.here = testCard;

async function convertOn({ hwAccel, deviceKey, key }: CardToTest): Promise<CardTest> {
  const report = getDetectReport(false);
  const known = report?.methods.find((m) => m.hwAccel === hwAccel && (m.deviceKey ?? null) === deviceKey);
  // (Without a report nobody knows where this one is, and what another card can do says nothing. There will be a hardware test.)
  if (!report && deviceKey) return 'busy';
  const t = getSettings().transcoding;
  // A film can have failed on a card that no result names, since its entry has another number or path for it: that is what its key says.
  const entry = known || !key ? undefined : configuredTargets(t).map((x) => resolveTarget(x, report, t)).find((x) => x.hw === hwAccel && x.physicalKey === key);
  if (report && !known && !entry) return { works: false, error: 'It isn\'t among the cards of the last hardware test' };
  const target: HwTarget = {
    hw: hwAccel, platform: process.platform, vaapiDevice: known?.device ?? entry?.vaapiDevice ?? t.vaapiDevice,
    gpuIndex: known?.cudaIndex ?? known?.gpuIndex ?? entry?.gpuIndex ?? t.gpuIndex ?? 0, qsvApi: known?.qsvApi ?? entry?.qsvApi ?? t.qsvApi,
  };
  const { lowPower } = (known?.encode.h264 ?? {}) as { lowPower?: boolean };
  const card = deviceKey ?? known?.id ?? hwAccel;
  const r = await testOn(card, testArgs(target, { codec: 'h264', input: 'testsrc', toneMap: null, decode: false, lowPower }), known ?? { hwAccel, deviceName: null, label: HW_LABELS[hwAccel] });
  if (!r.ok) return noFreePlace(r.stderr ?? '') ? 'busy' : { works: false, error: r.error };
  if (known && !known.works) testDevices([card]).catch((e) => log.warn(`Could not test ${known.deviceName ?? known.label}, which works again, with everything: ${(e as Error).message}`));
  return { works: true, error: null };
}

/** Its test was broken off, by a restart or because something went wrong. (A card that hangs doesn't do that: it has an incomplete method.) */
const brokenOff = (r: HwDetectReport) => !!r.part || (!!r.incomplete && !r.methods.some((m) => m.incomplete));

/** The part of a report that says what it is about. */
const listed = ({ devices, runsIn }: Pick<HwDetectReport, 'devices' | 'runsIn'>) => ({ devices, ...(runsIn ? { runsIn } : {}) });

/** When the cards are looked at again while something is open: first after `soonMs`, then every `hourMs`. (Tests shorten them.) */
export const watchTiming = { firstMs: 5000, soonMs: 600_000, hourMs: 3_600_000 };
/** Watches hear after each look and each test, whoever wanted it, whether something is open. */
const watches = new Set<(open: boolean) => void>();
const tellWatches = (open: boolean) => {
  for (const hear of watches) hear(open);
};

/**
 * Look at the cards after `firstMs`, and again for as long as something was different, nobody answered or something is incomplete:
 * Windows may still be starting, or in the middle of installing a driver. `restMs`: and then this often. Call what this answers to
 * end it.
 */
export function watchHardware({ firstMs = watchTiming.firstMs, restMs }: { firstMs?: number; restMs?: number } = {}): () => void {
  let timer: NodeJS.Timeout | undefined;
  let ended = false;
  /** It has looked again since something is open. */
  let again = false;
  const lookIn = (ms: number, open: boolean) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      again = open;
      lookAtCards({ wanted: () => !ended }).catch((e) => {
        log.warn(`Could not look at the graphics cards: ${(e as Error).message}`);
        if (!ended) hear(true);
      });
    }, ms).unref();
  };
  const hear = (open: boolean) => {
    if (open) return lookIn(again ? watchTiming.hourMs : watchTiming.soonMs, true);
    again = false;
    clearTimeout(timer);
    if (restMs !== undefined) lookIn(restMs, false);
  };
  watches.add(hear);
  lookIn(firstMs, false);
  return () => {
    ended = true;
    watches.delete(hear);
    clearTimeout(timer);
  };
}

/**
 * Compares the graphics cards with those of the last report, and tests what has changed or was left incomplete (everything when
 * there is no valid report: another ffmpeg build or other device settings). Answers whether there was something. That ffmpeg hasn't
 * said what it can do is no failure, as with the programs that know the cards: there will be another look. `wanted`: whether whoever
 * looks is still there once the cards are known.
 */
async function lookAtCards({ progress, cards = () => hardwareTest.cards(), wanted = () => true }: { progress?: Progress; cards?: () => Cards; wanted?: () => boolean }): Promise<boolean> {
  /** It has met a test: what that has left is for the next look. `silent`: ffmpeg hasn't answered that one. */
  let [met, silent] = [false, false];
  while (inLine) [met, silent] = [true, await line];
  const now = await askedFor(cards);
  // Somebody may have pressed "Detect hardware" or changed the device settings in the meantime. (Nothing is waited for between this
  // and its own test: of two looks that have waited for the same one, the second is to meet that of the first.)
  while (inLine) [met, silent] = [true, await line];
  if (!wanted() || silent) return false;
  const last = getDetectReport(false);
  let found = true;
  let open = now.unanswered.length > 0;
  try {
    if (!last || (!met && brokenOff(last))) {
      log.info(`${last ? 'The last hardware test was broken off' : 'There is no valid hardware test'}: testing everything`);
      await detectHardware(progress, { asked: false });
    } else {
      const { devices, runsIn, test: cardsToTest, gone } = compareCards(last, now);
      const test = [...cardsToTest, ...anotherProcessor(last)];
      const before = last.devices ?? [];
      const incomplete = met ? [] : last.methods.filter((m) => m.incomplete).map((m) => m.deviceKey ?? m.id);
      const names = (keys: string[]) => keys.map((key) => (key === PROCESSOR ? processorName() : [...devices, ...before].find((d) => deviceKeyOf(d) === key)?.name ?? key)).join(', ');
      if (test.length) log.info(`New, with another driver or run in another way since the last hardware test: ${names(test)}`);
      if (gone.length) log.info(`Gone since the last hardware test: ${names(gone)}`);
      if (incomplete.length) log.info(`Not completely tested in the last hardware test: ${names(incomplete)}`);
      found = test.length + gone.length + incomplete.length > 0;
      // (A version or a model that wasn't known before, or another number for a card, is only stored.)
      if (found || !isDeepStrictEqual(devices, before) || runsIn !== (last.runsIn ?? null)) await testDevices([...test, ...incomplete], progress);
      else log.debug('Hardware unchanged since the last hardware test');
    }
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    log.warn(e.message);
    open = true;
  }
  if (now.unanswered.length) log.info(`Nobody has said which graphics cards there are (${now.unanswered.join(', ')}): the last list still holds`);
  tellWatches(found || open || !!getDetectReport(false)?.incomplete);
  return found;
}

/**
 * The scheduled "Detect transcoding hardware" task: a look at the cards (lookAtCards). `force` (Run now) always tests everything.
 * Returns whether there was something to do.
 */
export async function detectIfChanged(progress?: Progress, force = false, cards?: () => Cards): Promise<boolean> {
  if (!force) return lookAtCards({ progress, cards });
  await detectHardware(progress);
  return true;
}

/* ------------------------------ how fast ----------------------------- */

/**
 * `lookMs`: how often it is looked whether there is something to measure. A figure is disturbed when other programs have used more than
 * `quiet` of the processor meanwhile: it is measured again after `soonMs`, and then every `hourMs`, each time as soon as they have used no more
 * than that between two looks. One whose picture couldn't be written is tried again at the same times, and so is one with a film in 4K while less than
 * `memory` bytes are free: its picture alone takes 0.9 GB. (Tests shorten them.)
 */
export const speedWatch = { lookMs: 60_000, soonMs: 600_000, hourMs: 3_600_000, quiet: 0.1, memory: 2e9 };
/** A look that comes so much later than it should: the computer was asleep, or held up by something. What was used of it on average says nothing then. */
const LATE_MS = 30_000;

type Film = keyof typeof speedPictures;
/** The films of the speed tests: the height of the picture, which stays as it is, and the bitrate. */
const SPEED_FILMS: Record<Film, { name: string; height: number; kbps: number }> = {
  fullHd: { name: 'a Full HD film', height: 1080, kbps: 8000 },
  hdr4k: { name: 'a 4K HDR film', height: 2160, kbps: 20_000 },
};

/**
 * What gives one figure of one method in this report. `device`: its key. `threads`: how many the processor may use; 0: all. `figure`: the one that is there,
 * unless that is a processor's with another number of threads.
 */
interface SpeedTest { id: string; device: string; method: HwMethodResult; film: Film; report: HwDetectReport; threads: number; figure: SpeedFigure | null }

/** A worker's films use all threads of its processor: the setting for those is about the server's (measureSpeeds). */
let allThreads = false;

/** In their order: the processor, then each card. Only what works, and 4K HDR only on a card that has a way to map the tones. */
function speedTestsOf(report: HwDetectReport): SpeedTest[] {
  const [processor, cards] = [true, false].map((is) => report.methods.filter((m) => m.works && (m.hwAccel === 'none') === is));
  const test = (method: HwMethodResult, film: Film): SpeedTest => {
    const device = methodDeviceKey(method, report.platform);
    const threads = method.hwAccel === 'none' && !allThreads ? getSettings().transcoding.threads : 0;
    const last = method.speed?.[film];
    return { id: `${device}|${method.hwAccel}|${film}`, device, method, film, report, threads, figure: last && (last.threads ?? 0) === threads ? last : null };
  };
  return [...processor.map((m) => test(m, 'fullHd')), ...cards.flatMap((m) => [test(m, 'fullHd'), ...(m.toneMapping.path ? [test(m, 'hdr4k')] : [])])];
}

/** Its device, as it is noted while this test is running (speedNote.ts). */
const notedAs = ({ device, method: m, report }: SpeedTest): NotedDevice =>
  ({ device, label: m.deviceName ?? m.label, name: m.deviceName, driver: m.driverVersion ?? null, model: modelOf(m, report) });

/**
 * By id, when a test's time comes (performance.now()), where the report alone doesn't say it: that has a figure, or none. `again`: the last
 * one has given none that is good, and that wasn't the device's fault (laterAgain). `threads`: those of the test that it is about.
 */
const nextAt = new Map<string, { at: number; again?: boolean; threads: number }>();
/** What that says of this test. With another number of threads it is another one. */
const nextOf = ({ id, threads }: SpeedTest) => {
  const next = nextAt.get(id);
  return next?.threads === threads ? next : undefined;
};
/** After `soonMs`, and from then on every `hourMs`, until there is a figure that is good. */
const laterAgain = (t: SpeedTest) => void nextAt.set(t.id, { at: performance.now() + (nextOf(t)?.again ? speedWatch.hourMs : speedWatch.soonMs), again: true, threads: t.threads });

/**
 * The tests whose time has come. One that only makes a figure better that is there already waits until the computer is `quiet`: on one that others keep busy
 * for hours it would begin every hour, and be disturbed again. (A first one doesn't wait, nor does one that somebody has asked for: measureAgain.) None of a
 * device that a note keeps from its test (speedNote.ts).
 */
function dueTests(quiet: boolean): SpeedTest[] {
  const report = getDetectReport(false);
  const now = performance.now();
  return !report ? [] : speedTestsOf(report).filter((t) => {
    const { figure } = t;
    if (wentDownWith(notedAs(t))) return false;
    // (From before this program started.)
    if (figure && figure.others > speedWatch.quiet && !nextOf(t)) laterAgain(t);
    const next = nextOf(t);
    return next ? now >= next.at && (quiet || !next.again || !figure) : !figure;
  });
}

/** A note keeps this device from its speed test (speedNote.ts): that isn't measured again by itself. */
export const keptFromSpeedTest = (report: HwDetectReport, device: string): boolean => speedTestsOf(report).some((t) => t.device === device && wentDownWith(notedAs(t)));

/**
 * Measure these devices (their keys) anew as soon as nothing is converted, also where the last test has failed; all of them when none is
 * named. Until then their figures count. (Not one that a note keeps from its test: only somebody can want that again, runDetection.)
 */
export function measureAgain(devices?: string[]): void {
  const report = getDetectReport(false);
  for (const { id, device, threads } of report ? speedTestsOf(report) : []) if (!devices || devices.includes(device)) nextAt.set(id, { at: 0, threads });
}

/**
 * These devices have a new result, and the others weren't tested. A figure that they still have holds (withItsFigures has taken those of another driver, of
 * another card and of another way to convert away): a device whose hardware test never gets complete is tested again every hour, and would be measured each
 * time. What has none is measured now. One that couldn't be measured is tried once more, but not before all of its device is tested, or that would come every
 * hour as well.
 */
function measureMissing(report: HwDetectReport, devices: Set<string>): void {
  const incomplete = new Set(report.methods.filter((m) => m.incomplete).map((m) => methodDeviceKey(m, report.platform)));
  for (const { id, device, method, film } of speedTestsOf(report)) {
    const figure = method.speed?.[film];
    if (devices.has(device) && !figure && (figure === undefined || !incomplete.has(device))) nextAt.delete(id);
  }
}

/** How this method converts such a film: of what a hardware test has found out, all that the command of its speed test goes by (speedArgs). */
const waysOf = ({ decode, tenBit, toneMapping, qsvApi, encode }: HwMethodResult, film: Film) => ({
  decode: !!(film === 'hdr4k' ? tenBit : decode)?.works, toneMap: film === 'hdr4k' ? toneMapping.path : null, qsvApi, lowPower: !!(encode.h264 as { lowPower?: boolean }).lowPower,
});

/**
 * A new result with the figures that its device had: they count until it is measured anew. Not those of another card or processor in its
 * place, or of another driver. (Another card with the same name and driver isn't seen here, but by hasReplaced.) Nor one from when it converted such films in
 * another way, as while its decoding test hung: that would stay for good, and say too little or too much. (Without the one for Full HD both are measured anew.)
 */
function withItsFigures(m: HwMethodResult, before: HwMethodResult[] = []): HwMethodResult {
  const { speed: _speed, cores: _cores, ...result } = m;
  const last = before.find((b) => b.hwAccel === m.hwAccel && (m.deviceKey ? b.deviceKey === m.deviceKey : b.id === m.id));
  const another = (what: 'deviceName' | 'driverVersion') => !!last?.[what] && !!m[what] && last[what] !== m[what];
  if (!m.works || !last || another('deviceName') || another('driverVersion')) return result;
  // (Without a way to map the tones any more there won't be a new figure for 4K HDR.)
  const holds = (film: Film) => isDeepStrictEqual(waysOf(last, film), waysOf(m, film));
  const speed = last.speed && holds('fullHd') && (m.toneMapping.path && holds('hdr4k') ? last.speed : { fullHd: last.speed.fullHd });
  return { ...result, ...(speed ? { speed } : {}), ...(last.cores ? { cores: last.cores } : {}) };
}

/** The command of a speed test: that of a film, with the setting `veryfast` on every computer. `picture`: the name of its list, in whose folder it runs. */
function speedArgs({ method: m, film, report, threads }: SpeedTest, picture: string): string[] {
  const { height, kbps } = SPEED_FILMS[film];
  const { features } = report.ffmpeg as { features?: FfmpegFeatures };
  const decode = !!(film === 'hdr4k' ? m.tenBit : m.decode)?.works;
  const pipe = buildVideoPipeline({ target: targetOf(m, process.platform), codec: 'h264', height, sourceHeight: height, toneMap: film === 'hdr4k' ? m.toneMapping.path : null, decode, features });
  const { lowPower } = m.encode.h264 as { lowPower?: boolean };
  return [...pipe.inputArgs, '-f', 'concat', '-i', picture, '-an', '-vf', pipe.filters.join(','),
    ...encoderArgs(pipe.encoder, { bitrate: kbps, preset: 'veryfast', threads, height, fps: 24, lowPower }), ...rateArgs(kbps), ...keyframeArgs(4, 24), '-f', 'null', '-'];
}

/**
 * What came out of this test goes into the report that is stored now. null: the device can't be measured with this film. Not so when there is a figure already:
 * then it could be, and something was in the way this time (a game can have filled the card's memory). That figure stays, and the test comes again.
 */
function storeFigure(t: SpeedTest, made: SpeedFigure | null) {
  const { id, film, threads } = t;
  const figure = made && threads ? { ...made, threads } : made;
  const last = getDetectReport(false);
  // (None when the number of threads has changed meanwhile: with that it is measured anew.)
  const now = last && speedTestsOf(last).find((x) => x.id === id && x.threads === threads);
  if (!now) return;
  const { method, report, figure: before } = now;
  const disturbed = !!figure && figure.others > speedWatch.quiet;
  if (disturbed || (!figure && before)) laterAgain(t);
  else if (figure) nextAt.delete(id);
  else nextAt.set(id, { at: Infinity, threads });
  // (What other programs take only lowers a figure.)
  const stays = before && (!figure || (disturbed && before.times > figure.times));
  const speed = { fullHd: null, ...method.speed, [film]: stays ? before : figure };
  const measured = { ...method, speed, ...(method.hwAccel === 'none' && cores ? { cores } : {}) };
  store({ ...report, methods: report.methods.map((m) => (m === method ? measured : m)) }, []);
}

/** Looks at once whether there is something to measure. null: nobody measures here. */
let lookNow: (() => void) | null = null;

/**
 * Somebody waits for the figures: what has none is measured now instead of after the next look, also where the last test has failed. While that can't be (a film is
 * converted) it waits as ever, and what has a figure keeps its time. `anew`: false when only something was in the way of a look, and that is over. Then all keep
 * their time, also one that is to be tried again later (laterAgain).
 */
export function lookAtSpeeds({ anew = true } = {}): void {
  const report = anew ? getDetectReport(false) : null;
  for (const { id, figure } of report ? speedTestsOf(report) : []) if (!figure) nextAt.delete(id);
  lookNow?.();
}

/** A speed test runs just now, or its picture is being made. */
let measuring = false;
export const speedTestRunning = (): boolean => measuring;

/**
 * From now on measure how fast the devices are that work here, one after the other, whenever a figure is missing or is to be measured
 * again. Only while `idle` (no conversion is at work on this computer, and it isn't to have its rest) and `wanted`; one that begins ends the test. `below`: at the
 * priority of a worker's films, and with all threads: the setting for those is about the server's processor. Call what this answers to
 * end it.
 */
export function measureSpeeds({ idle, wanted, below }: { idle: () => boolean; wanted: () => boolean; below: boolean }): () => void {
  if (!conversionTest.speeds) return () => {};
  const end = new AbortController();
  const o = { below, stop: end.signal };
  allThreads = below;
  readNotes();
  const goesOn = () => !end.signal.aborted && idle() && wanted();
  /** Since the last look, and what that has shown. */
  let used = watchOthers();
  let quiet = false;
  /** One step of this test, in a turn of its own: a card that is set aside is asked about within a minute. `isTest`: it is the test itself. undefined: not now. */
  const inItsTurn = <T>(id: string, isTest: boolean, step: (t: SpeedTest) => Promise<T>): Promise<T | undefined> => inQueue(async () => {
    const t = goesOn() ? dueTests(quiet).find((x) => x.id === id) : undefined;
    if (!t || lacksMemory(t)) return undefined;
    measuring = true;
    try {
      const over = await noteTest(notedAs(t)).catch((e) => notNow(t, e));
      try {
        // (A film can have begun while that was written.)
        return over && goesOn() ? await step(t) : undefined;
      } finally {
        await over?.(isTest);
      }
    } finally {
      measuring = false;
    }
  });
  const says = ({ method: { deviceName, label }, film }: SpeedTest, what: string) => `The speed of ${deviceName ?? label} with ${SPEED_FILMS[film].name} ${what}`;
  /** Those of which the log has said that they lack memory. It can be so for good. */
  const lacked = new Set<string>();
  /** The computer hasn't so much memory free as this test takes: it would begin to swap, or the system would end some program. That says nothing about the device. */
  const lacksMemory = (t: SpeedTest): boolean => {
    const free = t.film === 'hdr4k' ? freeMemory.bytes() : null;
    if (free === null || free >= speedWatch.memory) return false;
    const gb = (bytes: number) => (bytes / 1e9).toFixed(1);
    if (!lacked.has(t.id)) log.info(says(t, `isn't measured while less than ${gb(speedWatch.memory)} GB of memory are free (now: ${gb(free)} GB)`));
    lacked.add(t.id);
    laterAgain(t);
    return true;
  };
  /** The system hasn't let something be written: that says nothing about the device. */
  const notNow = (t: SpeedTest, e: unknown): undefined => {
    log.warn(says(t, `can't be measured now: ${(e as Error).message}`));
    laterAgain(t);
  };

  /** null: there can't be one. undefined: not now, for its making was broken off, or the system hasn't let it be written (then it is tried again later). */
  const pictureFor = async (t: SpeedTest): Promise<string | null | undefined> => {
    try {
      return await hardwareTest.picture(t.film, o);
    } catch (e) {
      return (e as Error).name === 'AbortError' ? undefined : notNow(t, e);
    }
  };
  const run = async (t: SpeedTest, picture: string | null) => {
    if (picture === null) return storeFigure(t, null);
    const { method: m, device } = t;
    const onCard = m.hwAccel !== 'none';
    if (onCard && ((await stuckOn(device)) || !goesOn())) return;
    if (onCard) givenUp.delete(device);
    const r = await hardwareTest.speed(speedArgs(t, path.basename(picture)), { ...o, folder: path.dirname(picture) });
    const timedOut = `Timed out after ${Math.round((speedTiming.mostMs + speedTiming.endMs) / 1000)}s`;
    if (onCard && r.stillThere) givenUp.set(device, { result: { ok: false, error: timedOut, fps: null, timedOut: true, stillThere: r.stillThere }, cand: m, at: performance.now() });
    if (r.figure) log.debug(says(t, `is ${r.figure.times.toFixed(2)} times its playing speed (other programs used ${Math.round(r.figure.others * 100)} % of the processor)`));
    // It was broken off, or NVIDIA has no free place: that says nothing about the device. (One that can't be ended doesn't tell which it was.)
    else if (r.ended === 'stopped' || !goesOn() || noFreePlace(r.stderr)) return;
    else log.warn(says(t, `can't be measured: ${[r.stillThere && timedOut, firstErrors(r.stderr)].filter(Boolean).join(' | ') || 'the test made nothing'}`));
    storeFigure(t, r.figure);
    // (Somebody has begun to use this computer: what else is to be measured again waits too.)
    if (r.figure && r.figure.others > speedWatch.quiet) quiet = false;
  };

  let looking = false;
  /** Somebody has asked for a look during this one, which may be past a device that is to be measured since then. */
  let onceMore = false;
  /** `inTime`: it has come after its pause. One that hasn't knows too little to call the computer quiet, and leaves that to the next one. */
  const look = async (inTime: boolean) => {
    if (looking) {
      onceMore ||= !inTime;
      return;
    }
    looking = true;
    if (inTime) {
      const { ms, others } = used();
      quiet = others <= speedWatch.quiet && ms < speedWatch.lookMs + LATE_MS;
      used = watchOthers();
    } else quiet = false;
    try {
      for (const { id } of goesOn() ? dueTests(quiet) : []) {
        const picture = await inItsTurn(id, false, pictureFor);
        if (picture !== undefined) await inItsTurn(id, true, (t) => run(t, picture));
      }
    } catch (e) {
      log.warn(`Could not measure how fast this computer is: ${(e as Error).message}`);
    } finally {
      looking = false;
    }
    if (!onceMore) return;
    onceMore = false;
    void look(false);
  };
  const timer = setInterval(() => void look(true), speedWatch.lookMs).unref();
  const atOnce = () => void look(false);
  lookNow = atOnce;
  return () => {
    clearInterval(timer);
    end.abort();
    if (lookNow === atOnce) lookNow = null;
  };
}

/* ------------------------------ a hardware test ----------------------------- */

/** `these`: only the devices with these keys. `asked`: whether somebody has asked for it by now. */
async function runDetection(progress?: Progress, { these, asked = () => false }: { these?: string[]; asked?: () => boolean } = {}): Promise<HwDetectReport> {
  const t0 = Date.now();
  const platform = process.platform;
  /** The questions to which ffmpeg hasn't given a whole answer. */
  const unsaid: string[] = [];
  /** It could be started for one of them. If not, that is an answer too: there is none. */
  let there = false;
  const heard = (question: string, whole: boolean, started: boolean) => {
    if (!whole) unsaid.push(question);
    there ||= started;
  };
  const says = async (question: string) => {
    const { status, stdout, stderr, failed } = await askTool(config.ffmpeg, ['-hide_banner', question], 5000);
    heard(question, status === 0, failed === null);
    return status === 0 ? stdout + stderr : null;
  };
  const versionOut = await says('-version');
  const version = versionOut?.match(/ffmpeg version (\S+)/)?.[1] ?? null;
  const hwaccels = parseHwaccels((await says('-hwaccels')) ?? '');
  const caps = async (kind: Parameters<typeof ffmpegCaps>[0]) => {
    const { list, whole, started } = await ffmpegCaps(kind);
    heard(kind, whole, started);
    return list;
  };
  const encoders = await caps('-encoders');
  const filters = await caps('-filters');
  const pixFmts = await caps('-pix_fmts');
  const list = await askedFor(() => hardwareTest.cards());
  const last = getDetectReport(false);
  const { devices, runsIn, test, gone } = last ? compareCards(last, list) : { ...list, test: [], gone: [] };
  /** The devices to test. null: all of them. */
  const only = these && last && !brokenOff(last) ? new Set([...these, ...test, ...anotherProcessor(last)]) : null;
  // With half a list a card would fail for good that has only been given a new driver, and a worker's other devices would lose
  // their films. (Programs are slow while a computer starts or a driver is being installed.) Somebody who asks for a test gets one
  // all the same.
  const goesOn = () => !only && (asked() || !there);
  const noAnswer = (questions: string[]) => {
    tellWatches(true);
    return new NoAnswer(`ffmpeg hasn't said what it can do (${questions.join(', ')}), so nothing was tested`);
  };
  // (A test of single devices leaves what is known from -hwaccels, and about the filters, as it is.)
  const needed = only ? unsaid.filter((question) => question !== '-hwaccels') : unsaid;
  if (needed.length && !goesOn()) throw noAnswer(needed);
  // (Nor does it remember a no for the films when ffmpeg hasn't said what its filters can do: they ask that again.)
  const { openclBt2390, subtitlesAlpha, known } = await askFeatures(goesOn);
  if (!known && !only) throw noAnswer(['-h filter']);
  const features: FfmpegFeatures = { openclBt2390, hasFilter: (f) => filters.has(f) };
  const said = { version, encoders: [...encoders].filter((e) => RELEVANT_ENCODER.test(e)).sort(), filters: [...filters].filter((f) => RELEVANT_FILTER.test(f)).sort() };
  // A report is for one ffmpeg build only. So in a test of single devices the rest stays as it is: there a question that has failed
  // looks like a no. (Observed build features: not part of the shared type; kept in the persisted report for diagnostics.)
  const ffmpeg: HwDetectReport['ffmpeg'] = only
    ? { ...last!.ffmpeg, ...said }
    : Object.assign({ path: config.ffmpeg, hwaccels, ...said }, { features: { openclBt2390, subtitlesAlpha } });
  const candidates = planCandidates(platform, devices, encoders);
  if (!versionOut) for (const cand of candidates) cand.unavailable = `ffmpeg not found at ${config.ffmpeg}`;
  const build: Build = { platform, encoders, filters, pixFmts, features };
  /** The results that this test leaves as they are. */
  const kept = candidates.map((cand) => (only && cand.deviceKey && !only.has(cand.deviceKey) ? last!.methods.find((m) => m.hwAccel === cand.hwAccel && m.deviceKey === cand.deviceKey) : undefined));
  /** With the figures of the last report, unless there was another card in its place. */
  const withFigures = (m: HwMethodResult) => withItsFigures(m, hasReplaced(devices, last?.devices, m.deviceKey) ? [] : last?.methods);
  /** In the report's order. What hasn't been tested yet is as the last report has it. */
  const methods = candidates.map((cand, i) => (kept[i] ? asPlacedNow(kept[i], untried(cand)) : withFigures(untilTested(untried(cand), last?.methods))));
  const keys = candidates.map(cardOf);
  // What is stuck on a card that has gone keeps no other one from its test. (On which card a program of Vulkan's is nobody knows:
  // it can have been that one.)
  for (const card of givenUp.keys()) if (card === ANY_CARD ? gone.length : !keys.includes(card)) givenUp.delete(card);
  /**
   * Those that this test, or the last one of their card, has left out because their card hangs. What is known of them still holds,
   * but isn't complete. (Not NVENC: a card of NVIDIA's has no other method at which it could have hung. That one had no free place, and
   * what it has shown it can do.)
   */
  const leftOut = new Set(kept.flatMap((m, i) => (m?.incomplete && !m.timedOutAt && m.hwAccel !== 'nvenc' ? [i] : [])));
  const reportOf = (more: Pick<HwDetectReport, 'ranAt' | 'durationMs' | 'devices' | 'runsIn' | 'incomplete' | 'part'>): HwDetectReport => {
    // (A card that hangs isn't recommended, or switched on, for what it could do in an earlier test.)
    const recommendation = recommend(methods.filter((_, i) => !leftOut.has(i)));
    return { ...more, platform, arch: process.arch, ffmpeg, methods: methods.map((m) => ({ ...m, recommended: m.id === recommendation.id })), recommendation };
  };
  /**
   * What is known by now, also for the next start if this one ends before the test does. It is as old as the last test, and has
   * that one's devices: another card or driver is still news after that.
   */
  const storeSoFar = () => store(reportOf({ ranAt: last?.ranAt ?? new Date(t0).toISOString(), durationMs: last?.durationMs ?? 0, ...listed(last ?? { devices, runsIn }), incomplete: true, part: true }), []);
  progress?.(5);

  const cpu = candidates.findIndex((cand) => cand.hwAccel === 'none');
  const processor = new MethodTests(candidates[cpu], build);
  let encoded = untried(candidates[cpu]);
  if (!kept[cpu] && encoded.available) {
    // This one needs no test clip, and making those takes a while. (Of its other tests the last report tells until then.)
    encoded = await testEncoders(processor);
    const before = methods[cpu];
    methods[cpu] = !encoded.works ? encoded : before.works ? { ...before, encode: encoded.encode, fps: encoded.fps } : { ...encoded, incomplete: true };
    storeSoFar();
  }
  const timedOutAt = methods.map((m) => (m.timedOutAt ? Date.parse(m.timedOutAt) : 0));
  /**
   * The methods of the cards, one card after the other. On each card the one at which it has hung comes last (of several the one
   * that did so last): it ends the test of its card if it does so again, and the others would never get their turn.
   */
  const cards = candidates.flatMap((cand, i) => (i === cpu || cand.unavailable || kept[i] ? [] : [i])).sort((a, b) => keys.indexOf(keys[a]) - keys.indexOf(keys[b]) || timedOutAt[a] - timedOutAt[b]);
  const samples = versionOut && (cards.length || !kept[cpu]) ? await ensureSamples(encoders) : { h264: null, hdr: null, notes: ['ffmpeg was not found.'] };
  if (!kept[cpu]) {
    const tested = await testRest(encoded, processor, samples);
    methods[cpu] = withFigures({ ...tested, notes: [...tested.notes, ...samples.notes] });
  }
  /** Cards that have hung in this test. */
  const hung = new Set<string>();
  /** Whether the card hangs, now or since an earlier test that was for another method. */
  const hangs = async (i: number) => {
    if (hung.has(keys[i])) return true;
    const stuck = await stuckOn(keys[i]);
    return !!stuck && stuck.cand.hwAccel !== candidates[i].hwAccel;
  };
  const progressAfter = (done: number) => progress?.(Math.round(5 + (done / (1 + cards.length)) * 95));
  progressAfter(1);
  // (What failed on a card before that is known would count as broken. This alone doesn't keep the program going.)
  const waitsUntil = performance.now() + desktopTiming.longestMs;
  while (cards.length && remoteDesktop.now() === null && performance.now() < waitsUntil) await sleep(desktopTiming.askMs, undefined, { ref: false });
  for (const [done, i] of cards.entries()) {
    if (await hangs(i)) {
      methods[i] = { ...methods[i], incomplete: true };
      leftOut.add(i);
    } else {
      storeSoFar();
      methods[i] = withFigures(await withQsvFallback(await testMethod(candidates[i], build, samples), candidates[i], (c) => testMethod(c, build, samples)));
      if (methods[i].timedOutAt) hung.add(keys[i]);
    }
    progressAfter(2 + done);
  }
  const durationMs = Date.now() - t0;
  // (How old the results of a report are goes by its last test of everything.)
  const when = only ? { ranAt: last!.ranAt, durationMs: last!.durationMs } : { ranAt: new Date().toISOString(), durationMs };
  const report = reportOf({ ...when, ...listed({ devices, runsIn }), ...(methods.some((m) => m.incomplete) ? { incomplete: true } : {}) });
  store(report, only ? [...only, ...gone] : undefined);
  const account = runsAs.now();
  // (Also after a test of single cards: with another account that was one of all cards.)
  if (account) setKv(TESTED_AS_KEY, account);
  if (asked()) forgetNotes();
  if (only) measureMissing(report, only);
  else measureAgain();
  autoApplyRecommendation(report);
  log.info(`Hardware detection: ${methods.filter((m) => m.works).map((m) => m.id).join(', ') || 'nothing works'} — recommend ${report.recommendation.hwAccel} (${durationMs} ms)`);
  if (report.incomplete || list.unanswered.length) tellWatches(true);
  return report;
}
