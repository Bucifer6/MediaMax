// Computers for the tests of who converts a film: this server and those that help it, with the devices and the figures that a test gives
// them. Nothing is converted. Everything is as before when the test is over.
import type { TestContext } from 'node:test';
import path from 'node:path';
import type { HwDetectReport, HwMethodResult, ServerSettings, UseIt } from '@mediamax/shared';
import { devicesOf, jobLoad, resolveTarget, type ResolvedTarget } from '../src/services/gpuSelect.ts';
import { getKv, getSettings, setKv, updateSettings } from '../src/services/settings.ts';
import { filmMbps, filmWork, setDetectReport, type TranscodeOptions } from '../src/services/transcoder.ts';
import { setUse } from '../src/services/workers/helpers.ts';
import type { GuestState, ServerToWorker } from '../src/services/workers/protocol.ts';
import * as reg from '../src/services/workers/registry.ts';

/* ---------------------------------- devices ---------------------------------- */

const passed = { works: true, error: null, fps: 200 };
const failed = { works: false, error: 'No capable devices found', fps: null };
const figure = (times: number | undefined) => (times === undefined ? null : { times, at: '2026-12-28T05:00:00.000Z', others: 0 });
const method = (o: Partial<HwMethodResult> & Pick<HwMethodResult, 'id' | 'hwAccel' | 'encode'>): HwMethodResult => ({
  label: o.hwAccel, device: null, gpuIndex: null, deviceName: null, available: true, works: true, error: null,
  decode: null, tenBit: null, toneMapping: { path: null, tried: [] }, fps: 200, recommended: false, notes: [], ...o,
});

/** `fullHd`: its figure; without one it hasn't been measured. */
export const processor = ({ threads = 4, fullHd }: { threads?: number; fullHd?: number } = {}): HwMethodResult => method({
  id: 'none:default', hwAccel: 'none', deviceName: `CPU (a processor, ${threads} threads)`, deviceKey: 'cpu',
  encode: { h264: { ...passed, encoder: 'libx264' }, hevc: { ...failed, skipped: true, encoder: 'libx265' }, av1: { ...failed, skipped: true, encoder: 'libsvtav1' } },
  ...(fullHd ? { speed: { fullHd: figure(fullHd) } } : {}),
});

/** NVIDIA's, as in every build of the converter, unless `hw` says otherwise. It makes H.264, and what `makes` says. */
export const card = ({ hw = 'nvenc', key = 'pci:1', gpuIndex = 0, makes = ['hevc'], fullHd, hdr4k, ...more }: Partial<Omit<HwMethodResult, 'speed'>> & {
  hw?: 'nvenc' | 'qsv' | 'vaapi'; key?: string; makes?: ('hevc' | 'av1')[]; fullHd?: number; hdr4k?: number;
} = {}): HwMethodResult => method({
  id: `${hw}:${gpuIndex}`, hwAccel: hw, gpuIndex, deviceName: hw === 'nvenc' ? 'NVIDIA GeForce RTX 3060' : 'Intel UHD Graphics 770', deviceKey: key,
  encode: {
    h264: { ...passed, encoder: `h264_${hw}` }, hevc: { ...(makes.includes('hevc') ? passed : failed), encoder: `hevc_${hw}` }, av1: { ...(makes.includes('av1') ? passed : failed), encoder: `av1_${hw}` },
  },
  ...(fullHd ? { speed: { fullHd: figure(fullHd), ...(hdr4k ? { hdr4k: figure(hdr4k) } : {}) } } : {}), ...more,
});

export const report = (methods: HwMethodResult[]): HwDetectReport => ({
  ranAt: '2026-12-28T04:00:00.000Z', durationMs: 1, platform: 'linux', arch: 'x64', devices: [], methods,
  ffmpeg: { path: 'ffmpeg', version: '8.1.3', hwaccels: [], encoders: methods.flatMap((m) => Object.values(m.encode).flatMap((test) => (test.works && test.encoder) || [])), filters: [] },
  recommendation: { id: 'none:default', hwAccel: 'none', device: null, gpuIndex: null, reason: '' },
});

/* ---------------------------------- computers ---------------------------------- */

const usual = getSettings().transcoding;
/** This server has these devices, and these settings instead of the usual ones. */
export function thisServer(t: TestContext, methods: HwMethodResult[], transcoding: Partial<ServerSettings['transcoding']> = {}): void {
  t.after(() => {
    setDetectReport(null);
    updateSettings({ transcoding: usual });
  });
  updateSettings({ transcoding: { ...usual, ...transcoding } });
  setDetectReport(report(methods));
}

/** All is well at that computer. */
const WELL: GuestState = { paused: false, battery: false, inUse: false, onlyWhenUnused: false, fullScreen: false, free: 1, freeMemory: null };

/**
 * A computer whose worker is there. `use`: what somebody has chosen for it, if anybody has. `guest`: what it says about itself; null: nothing, as
 * an older worker. `ffmpeg`: its version, as `ffmpeg -version` says it. `keepsRuns`: they go on there while its line is gone, and it names them when
 * it is back; else they end with the line, as an older worker's do. `mbps`: how fast its line is, by a test; else nobody knows. `here`: the address of
 * this server that it has reached.
 */
export function helper(t: TestContext, name: string, methods: HwMethodResult[], { use, guest = {}, ffmpeg = 'ffmpeg version 8.1.3', keepsRuns = false, mbps, here }: {
  use?: UseIt; guest?: Partial<GuestState> | null; ffmpeg?: string | null; keepsRuns?: boolean; mbps?: number; here?: string;
} = {}) {
  const { worker: { id } } = reg.createWorker(name);
  t.after(() => void reg.deleteWorker(id));
  reg.saveReport(id, reg.normaliseReport(report(methods))!);
  if (mbps) setKv('transcodeWorkers', getKv<{ id: string }[]>('transcodeWorkers', []).map((r) => (r.id === id ? { ...r, line: { down: mbps, up: mbps, at: new Date().toISOString() } } : r)));
  let line: Parameters<typeof reg.attach>[2];
  const runs: Extract<ServerToWorker, { type: 'job.start' }>[] = [];
  const ended: string[] = [];
  const toMeasure: string[][] = [];
  const comes = () => {
    line = (m) => {
      if (m.type === 'job.start') runs.push(m);
      if (m.type === 'job.signal' && m.signal === 'SIGKILL') ended.push(m.jobId);
      if (m.type === 'speeds.test') toMeasure.push(m.devices);
    };
    reg.attach(id, {
      type: 'hello', version: 't', host: 'pc', platform: 'linux', arch: 'x64', ffmpegVersion: ffmpeg, serverUrl: 'http://127.0.0.1:1', ...(guest ? { guest: { ...WELL, ...guest } } : {}),
      ...(keepsRuns ? { runs: runs.map(({ jobId }) => jobId) } : {}),
    }, line, () => {}, '192.168.1.5', here);
  };
  comes();
  if (use) setUse(id, use);
  return {
    id, comes,
    leaves: () => reg.detach(id, line),
    isRemoved: () => reg.deleteWorker(id),
    /** Something about its computer is another way now. */
    is: (now: Partial<GuestState>) => reg.onWorkerMessage(id, { type: 'guest', guest: { ...WELL, ...guest, ...now } }, line),
    /** The runs that it was told to start: it takes them, and makes nothing. And those that it was told to end (by `jobId`). */
    runs, ended,
    /** The devices that it was asked to measure again, each time that it was asked. (It never does.) */
    toMeasure,
    /** The converter of its latest run has ended with an error. */
    fails: (message: string) => {
      const { jobId } = runs.at(-1)!;
      reg.onWorkerMessage(id, { type: 'job.stderr', jobId, data: `${message}\n` }, line);
      reg.onWorkerMessage(id, { type: 'job.exit', jobId, code: 1, signal: null }, line);
    },
    /** Its devices as entries. */
    entries: () => entriesOf(reg.workerReport(id)!, id),
  };
}

/** The devices of a computer as entries for a film in H.264 (null: this server's). */
export const entriesOf = (its: HwDetectReport, workerId: string | null = null): ResolvedTarget[] =>
  devicesOf(its, workerId).map((target) => ({ ...resolveTarget(target, its, getSettings().transcoding, its.platform), codec: 'h264' as const }));

/* ---------------------------------- films ---------------------------------- */

export const FULL_HD: TranscodeOptions = {
  input: path.resolve('/films/film.mkv'), startSec: 0, durationSec: 7200, mode: 'transcode', audioIndex: null, audioCopy: false, videoCopy: false, hasVideo: true,
  bitrate: 8000, maxHeight: 1080, sourceWidth: 1920, sourceHeight: 1080, sourceKbps: 10_000, frameRate: 24, sourceCodec: 'h264', hdr: false,
};
/** Made into a Full HD picture. */
export const UHD_HDR: TranscodeOptions = { ...FULL_HD, sourceWidth: 3840, sourceHeight: 2160, sourceKbps: 60_000, sourceCodec: 'hevc', hdr: true };
/** Made into a 4K picture. */
export const TO_UHD: TranscodeOptions = { ...UHD_HDR, bitrate: 40_000, maxHeight: null };

let films = 0;
/** From now on a film has its place there. Answers its id. `more`: what else is said about it, or the id of one that is there already. */
export function takesPlace(t: TestContext, at: ResolvedTarget, o: TranscodeOptions = FULL_HD, { id = `film-${++films}`, ...more }: { id?: string } & Partial<Parameters<typeof jobLoad.set>[1]> = {}): string {
  const { entryId, physicalKey, limitKey, workerId } = at;
  jobLoad.set(id, { entryId, physicalKey, limitKey, workerId, work: filmWork(o, at), mbps: filmMbps(o), film: o.film ?? {}, ...more });
  t.after(() => jobLoad.delete(id));
  return id;
}
