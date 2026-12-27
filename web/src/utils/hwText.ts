/**
 * Hardware detection report texts (Admin → Server settings → Transcoding → Detect hardware) in the viewer's language.
 * The server (server/src/services/hwdetect.ts) writes them in English and keeps doing so; this maps each known form to a
 * message key, the same way translateReason (shared/src/i18n.ts) does for transcode reasons. Raw tool output embedded
 * in a text (ffmpeg's stderr, paths, encoder / filter / device / product names) is kept as it is; text it doesn't know
 * is shown unchanged.
 *
 * Forms covered (hwdetect.ts):
 *  recommendation.reason (recommend)
 *   - "Converts with its processor."  (older servers and workers: "No working hardware encoder was found, so transcoding stays on the CPU.")
 *   - "${label}[ on ${deviceName}] encodes H.264[ and HEVC| and AV1| and HEVC and AV1][ at N fps].[ HDR tone-mapping: ${path}.]"
 *  method.error when unavailable (planCandidates, runDetection)
 *   - "This ffmpeg build has no ${encoder} encoder."  (also "… no libx264 encoder.")
 *   - "No /dev/dri/renderD* device found. In Docker, pass --device /dev/dri (and add the render group)."
 *   - "No Intel GPU found (Quick Sync needs an Intel iGPU or Arc card)."
 *   - "No /dev/dri render device found."
 *   - "No NVIDIA GPU found (nvidia-smi not available). In Docker, use the NVIDIA Container Toolkit (--gpus all)."
 *   - "No V4L2 memory-to-memory encoder found (/dev/video*). Raspberry Pi 5 has no hardware H.264 encoder."
 *   - "${rockchipName} detected, but this ffmpeg build has no rkmpp encoders — use an ffmpeg-rockchip / jellyfin-ffmpeg build."
 *   - "No Rockchip MPP device (/dev/mpp_service) found."
 *   - "Not a Rockchip device (and this ffmpeg build has no rkmpp encoders)."
 *   - "No NVIDIA GPU found." / "No Intel GPU found." / "No AMD GPU found."
 *   - "ffmpeg not found at ${path}"
 *  test results' error (testMethod, runFfmpeg) — also method.error (= the H.264 encode error)
 *   - "not tested"
 *   - "${label} has no ${CODEC} encoder"
 *   - "HEVC/AV1 are only encoded with hardware"
 *   - "${encoder} is not in this ffmpeg build"
 *   - "H.264 encoding failed, so this was not tried"
 *   - "Timed out after ${n}s"
 *   - "ffmpeg exited with code ${code}"
 *   - "No H.264 test clip" / "No 10-bit test clip (needs libx265)" / "No HDR test clip (needs libx265)"
 *   - "${label} decodes on the CPU"
 *   - "ffmpeg has no ${filter[, filter…]} filter"
 *   (ffmpeg's stderr snippet and spawn error messages stay as they are)
 *  method.notes (testMethod, withQsvFallback, ensureSamples, runDetection)
 *   - "${encoder} only works in low-power mode (-low_power 1)."
 *   - "Subtitles are burned in on the CPU: the GPU overlay test failed."
 *   - "Hardware decoding failed; encoding still works (frames are decoded on the CPU)."
 *   - "10-bit HEVC could not be decoded on this device."
 *   - "AMD on Linux uses VA-API through Mesa (radeonsi)."
 *   - "No HDR tone-mapping path works; HDR sources would look washed out on SDR screens."
 *   - "Runs over DXVA2: the D3D11 test failed (${error | 'unknown error'}). This is normal for 6th–10th gen Intel graphics."
 *   - "Also tried over DXVA2: ${error | 'failed'}."
 *   - "Could not create the H.264 test clip: ${error}" / "Could not create the HDR10 test clip: ${error}"
 *   - "10-bit and tone-mapping tests need libx265 in ffmpeg to create the HDR test clip."
 *   - "ffmpeg was not found."
 *  Nested ${error} values are translated with the same table.
 */
import type { CardAsideInfo, HwDetectReport, HwMethodResult } from '@mediamax/shared';
import { t as tr, type MessageKey } from '../i18n';
import { formatDateTime, formatTime } from './format';

type Vars = Record<string, string | number>;
type Rule = [RegExp, string, (m: RegExpMatchArray) => Vars];

const k = (key: string, vars?: Vars) => tr(key as MessageKey, vars);
/** A nested error text: one of ours is translated, ffmpeg's output is kept. */
const inner = (text: string) => hwText(text);
const none = () => ({});

const RULES: Rule[] = [
  // Recommendation
  [/^Converts with its processor\.$/, 'admin.hwText.noHwEncoder', none],
  // (As older servers and workers say it.)
  [/^No working hardware encoder was found, so transcoding stays on the CPU\.$/, 'admin.hwText.noHwEncoder', none],
  // Unavailable methods
  [/^This ffmpeg build has no (\S+) encoder\.$/, 'admin.hwText.noEncoderInBuild', (m) => ({ encoder: m[1] })],
  [/^No \/dev\/dri\/renderD\* device found\. In Docker, pass --device \/dev\/dri \(and add the render group\)\.$/, 'admin.hwText.noRenderDeviceDocker', none],
  [/^No Intel GPU found \(Quick Sync needs an Intel iGPU or Arc card\)\.$/, 'admin.hwText.noIntelQuickSync', none],
  [/^No \/dev\/dri render device found\.$/, 'admin.hwText.noRenderDevice', none],
  [/^No NVIDIA GPU found \(nvidia-smi not available\)\. In Docker, use the NVIDIA Container Toolkit \(--gpus all\)\.$/, 'admin.hwText.noNvidiaDocker', none],
  [/^No V4L2 memory-to-memory encoder found \(\/dev\/video\*\)\. Raspberry Pi 5 has no hardware H\.264 encoder\.$/, 'admin.hwText.noV4l2', none],
  [/^(.+) detected, but this ffmpeg build has no rkmpp encoders — use an ffmpeg-rockchip \/ jellyfin-ffmpeg build\.$/, 'admin.hwText.rkmppNoEncoders', (m) => ({ device: m[1] })],
  [/^No Rockchip MPP device \(\/dev\/mpp_service\) found\.$/, 'admin.hwText.noRockchipDevice', none],
  [/^Not a Rockchip device \(and this ffmpeg build has no rkmpp encoders\)\.$/, 'admin.hwText.notRockchip', none],
  [/^No NVIDIA GPU found\.$/, 'admin.hwText.noNvidiaGpu', none],
  [/^No Intel GPU found\.$/, 'admin.hwText.noIntelGpu', none],
  [/^No AMD GPU found\.$/, 'admin.hwText.noAmdGpu', none],
  [/^ffmpeg not found at (.+)$/, 'admin.hwText.ffmpegNotFoundAt', (m) => ({ path: m[1] })],
  // Test results
  [/^not tested$/, 'admin.hardwareDetect.notTested', none],
  [/^HEVC\/AV1 are only encoded with hardware$/, 'admin.hwText.hevcAv1HardwareOnly', none],
  [/^(.+) has no (H264|HEVC|AV1) encoder$/, 'admin.hwText.methodHasNoEncoder', (m) => ({ method: m[1], codec: m[2] })],
  [/^(\S+) is not in this ffmpeg build$/, 'admin.hwText.encoderNotInBuild', (m) => ({ encoder: m[1] })],
  [/^H\.264 encoding failed, so this was not tried$/, 'admin.hwText.h264FailedNotTried', none],
  [/^Timed out after (\d+)s$/, 'admin.hwText.timedOut', (m) => ({ seconds: Number(m[1]) })],
  [/^ffmpeg exited with code (\S+)$/, 'admin.hwText.ffmpegExitCode', (m) => ({ code: m[1] })],
  [/^No H\.264 test clip$/, 'admin.hwText.noH264Clip', none],
  [/^No 10-bit test clip \(needs libx265\)$/, 'admin.hwText.no10BitClip', none],
  [/^No HDR test clip \(needs libx265\)$/, 'admin.hwText.noHdrClip', none],
  [/^(.+) decodes on the CPU$/, 'admin.hwText.decodesOnCpu', (m) => ({ method: m[1] })],
  [/^ffmpeg has no (\S+) filter$/, 'admin.hwText.noFilter', (m) => ({ filter: m[1] })],
  [/^ffmpeg has no (\S+(?:, \S+)+) filter$/, 'admin.hwText.noFilters', (m) => ({ filters: m[1] })],
  // Notes
  [/^(\S+) only works in low-power mode \(-low_power 1\)\.$/, 'admin.hwText.lowPowerOnly', (m) => ({ encoder: m[1] })],
  [/^Subtitles are burned in on the CPU: the GPU overlay test failed\.$/, 'admin.hwText.overlayFailed', none],
  [/^Hardware decoding failed; encoding still works \(frames are decoded on the CPU\)\.$/, 'admin.hwText.hwDecodeFailed', none],
  [/^10-bit HEVC could not be decoded on this device\.$/, 'admin.hwText.tenBitFailed', none],
  [/^AMD on Linux uses VA-API through Mesa \(radeonsi\)\.$/, 'admin.hwText.amdMesa', none],
  [/^No HDR tone-mapping path works; HDR sources would look washed out on SDR screens\.$/, 'admin.hwText.noToneMapping', none],
  [/^Runs over DXVA2: the D3D11 test failed \((.+)\)\. This is normal for 6th–10th gen Intel graphics\.$/s, 'admin.hwText.runsOverDxva2', (m) => ({ error: m[1] === 'unknown error' ? k('admin.plugins.unknownError') : inner(m[1]) })],
  [/^Also tried over DXVA2: (.+)\.$/s, 'admin.hwText.alsoTriedDxva2', (m) => ({ error: m[1] === 'failed' ? k('admin.hwText.failed') : inner(m[1]) })],
  [/^Could not create the H\.264 test clip: (.+)$/s, 'admin.hwText.h264ClipFailed', (m) => ({ error: inner(m[1]) })],
  [/^Could not create the HDR10 test clip: (.+)$/s, 'admin.hwText.hdrClipFailed', (m) => ({ error: inner(m[1]) })],
  [/^10-bit and tone-mapping tests need libx265 in ffmpeg to create the HDR test clip\.$/, 'admin.hwText.needLibx265', none],
  [/^ffmpeg was not found\.$/, 'admin.hwText.ffmpegNotFound', none],
];

/** "${label}[ on ${device}] encodes H.264[ and HEVC[ and AV1]][ at N fps].[ HDR tone-mapping: ${path}.]" */
const RECOMMENDATION = /^(.+?)(?: on (.+?))? encodes H\.264(?: and (HEVC and AV1|HEVC|AV1))?(?: at (\d+) fps)?\.(?: HDR tone-mapping: (\S+)\.)?$/;

function recommendation(m: RegExpMatchArray): string {
  const method = m[2] ? k('admin.hwText.methodOnDevice', { method: m[1], device: m[2] }) : m[1];
  const c = ['H.264', ...(m[3] ? m[3].split(' and ') : [])];
  const codecs = c.length === 3 ? k('admin.hwText.list3', { a: c[0], b: c[1], c: c[2] }) : c.length === 2 ? k('admin.hwText.list2', { a: c[0], b: c[1] }) : c[0];
  const head = m[4] ? k('admin.hwText.encodesFps', { method, codecs, fps: Number(m[4]) }) : k('admin.hwText.encodes', { method, codecs });
  return m[5] ? `${head} ${k('admin.hwText.toneMapPath', { path: m[5] })}` : head;
}

/** A hardware detection text (recommendation reason, a method's error or note, a test's error) in the viewer's language. */
/** A method's label: product names as they are; the CPU entry ("Software (CPU)") in the viewer's language. */
export function hwLabel(label: string): string {
  return label === 'Software (CPU)' ? tr('admin.sessionText.software') : label;
}

/** Whether a card's turn in the hardware test hasn't come yet: nobody knows whether it works. */
export const hwWaits = (m: Pick<HwMethodResult, 'incomplete' | 'encode'>) => !!m.incomplete && !!m.encode.h264.skipped;

/** The word on a result's card that says how the test went. */
export function hwBadge(m: Pick<HwMethodResult, 'works' | 'available' | 'incomplete' | 'encode'>): { tone: 'success' | 'danger' | 'muted'; text: string } {
  if (m.works) return { tone: 'success', text: tr('admin.hardwareDetect.works') };
  if (!m.available) return { tone: 'muted', text: tr('admin.hardwareDetect.notAvailable') };
  if (hwWaits(m)) return { tone: 'muted', text: tr('admin.hardwareDetect.notTested') };
  return { tone: 'danger', text: tr('admin.serverImport.failed') };
}

/** What a result's card says about HDR tone mapping: the way that works, that none of those tried does, or that none was tried. */
export function hwToneMapping({ path, tried }: HwMethodResult['toneMapping']): { tone: 'success' | 'danger' | 'muted'; text: string } {
  if (path) return { tone: 'success', text: path };
  return tried.length ? { tone: 'danger', text: tr('admin.hardwareDetect.noneWorks') } : { tone: 'muted', text: tr('admin.hardwareDetect.notTested') };
}

/** Whether a result of the hardware test is about one of these cards. They have failed in a film since, so they don't count as working. */
export const hwAside = (m: Pick<HwMethodResult, 'label' | 'deviceKey' | 'deviceName'>, cards: CardAsideInfo[] = []): boolean =>
  cards.some((c) => (m.deviceKey ?? null) === c.deviceKey && (c.deviceKey !== null || (m.deviceName ?? m.label) === c.name));

/** Whether a result is the one that the hardware test recommends. Not while its card is set aside: nobody should choose it then. */
export const hwRecommended = (m: Pick<HwMethodResult, 'recommended' | 'label' | 'deviceKey' | 'deviceName'>, cards?: CardAsideInfo[]): boolean => m.recommended && !hwAside(m, cards);

/** Since when a card is set aside: a clock time, with the date when that isn't today. */
export const asideSince = (since: string, now = new Date()): string => (new Date(since).toDateString() === now.toDateString() ? formatTime(since) : formatDateTime(since));

/** The line above the results: what the test recommends. None while that card is set aside: a line of its own says so. */
export const hwReason = ({ methods, recommendation: { reason } }: Pick<HwDetectReport, 'methods' | 'recommendation'>, cards?: CardAsideInfo[]): string | null =>
  methods.some((m) => m.recommended && hwAside(m, cards)) ? null : hwText(reason);

/** What people read about a card that is set aside. `time`: since when (asideSince). */
export function cardAsideText(c: CardAsideInfo, time: string, where: 'computer' | 'server'): string {
  const since = tr('admin.workers.cardAside', { card: c.name, time });
  return c.processor ? `${since} ${tr(where === 'server' ? 'admin.hardwareDetect.cardAsideProcessor' : 'admin.workers.cardAsideProcessor')}` : since;
}

export function hwText(text: string): string {
  const s = text.trim();
  for (const [re, key, vars] of RULES) {
    const m = s.match(re);
    if (m) return k(key, vars(m));
  }
  const rec = s.match(RECOMMENDATION);
  if (rec) return recommendation(rec);
  return text;
}
