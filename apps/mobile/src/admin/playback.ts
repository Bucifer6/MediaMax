/**
 * Pure helpers for the playback admin screens (Transcoding, Subtitles, AI, AI DJ, Karaoke). No React Native imports, so
 * the plain-Node tests can load them. Mirrors web/src/admin/{HardwareDetect,TranscodeTargets,OtherComputers}.tsx,
 * web/src/admin/aiChain.ts and web/src/utils/hwText.ts.
 */
import type {
  AiLlmKind,
  AiLlmProvider,
  AiProviderHealth,
  AiTtsProvider,
  CardAsideInfo,
  ComputersAsking,
  HwMethodResult,
  HwDetectReport,
  JoinRequest,
  ServerSettings,
  TranscodeBalancing,
  TranscodeTarget,
  TranscodeTargetConditions,
  TranscodeVideoCodec,
  TranscodeWorkerInfo,
  UpdateStatus,
  UseIt,
} from '@/api/types';
import { ApiError } from '@/api/client';
import { t as tr, type MessageKey } from '@/i18n';
import { formatDate, formatTime } from '@/utils/format';
import { RELEASES_URL } from './askToHelp';
import { canUpdate, codeText, computerLines, lineText, listDecides, requestLine, twiceHere, updateLine, waitsFor, type Line } from './computerLines';
import { relativeTime } from './format';

type Transcoding = ServerSettings['transcoding'];
type Vars = Record<string, string | number>;
const k = (key: string, vars?: Vars) => tr(key as MessageKey, vars);

/* ------------------------------------------------------------------ */
/* Hardware detection texts (server writes English; see web hwText.ts)  */
/* ------------------------------------------------------------------ */

type Rule = [RegExp, string, (m: RegExpMatchArray) => Vars];
const none = () => ({});
const RULES: Rule[] = [
  [/^Converts with its processor\.$/, 'admin.hwText.noHwEncoder', none],
  // (As older servers and workers say it.)
  [/^No working hardware encoder was found, so transcoding stays on the CPU\.$/, 'admin.hwText.noHwEncoder', none],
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
  [/^(\S+) only works in low-power mode \(-low_power 1\)\.$/, 'admin.hwText.lowPowerOnly', (m) => ({ encoder: m[1] })],
  [/^Subtitles are burned in on the CPU: the GPU overlay test failed\.$/, 'admin.hwText.overlayFailed', none],
  [/^Hardware decoding failed; encoding still works \(frames are decoded on the CPU\)\.$/, 'admin.hwText.hwDecodeFailed', none],
  [/^10-bit HEVC could not be decoded on this device\.$/, 'admin.hwText.tenBitFailed', none],
  [/^AMD on Linux uses VA-API through Mesa \(radeonsi\)\.$/, 'admin.hwText.amdMesa', none],
  [/^No HDR tone-mapping path works; HDR sources would look washed out on SDR screens\.$/, 'admin.hwText.noToneMapping', none],
  [/^Runs over DXVA2: the D3D11 test failed \((.+)\)\. This is normal for 6th–10th gen Intel graphics\.$/s, 'admin.hwText.runsOverDxva2', (m) => ({ error: m[1] === 'unknown error' ? k('admin.plugins.unknownError') : hwText(m[1]) })],
  [/^Also tried over DXVA2: (.+)\.$/s, 'admin.hwText.alsoTriedDxva2', (m) => ({ error: m[1] === 'failed' ? k('admin.hwText.failed') : hwText(m[1]) })],
  [/^Could not create the H\.264 test clip: (.+)$/s, 'admin.hwText.h264ClipFailed', (m) => ({ error: hwText(m[1]) })],
  [/^Could not create the HDR10 test clip: (.+)$/s, 'admin.hwText.hdrClipFailed', (m) => ({ error: hwText(m[1]) })],
  [/^10-bit and tone-mapping tests need libx265 in ffmpeg to create the HDR test clip\.$/, 'admin.hwText.needLibx265', none],
  [/^ffmpeg was not found\.$/, 'admin.hwText.ffmpegNotFound', none],
];
const RECOMMENDATION = /^(.+?)(?: on (.+?))? encodes H\.264(?: and (HEVC and AV1|HEVC|AV1))?(?: at (\d+) fps)?\.(?: HDR tone-mapping: (\S+)\.)?$/;

function recommendation(m: RegExpMatchArray): string {
  const method = m[2] ? k('admin.hwText.methodOnDevice', { method: m[1], device: m[2] }) : m[1];
  const c = ['H.264', ...(m[3] ? m[3].split(' and ') : [])];
  const codecs = c.length === 3 ? k('admin.hwText.list3', { a: c[0], b: c[1], c: c[2] }) : c.length === 2 ? k('admin.hwText.list2', { a: c[0], b: c[1] }) : c[0];
  const head = m[4] ? k('admin.hwText.encodesFps', { method, codecs, fps: Number(m[4]) }) : k('admin.hwText.encodes', { method, codecs });
  return m[5] ? `${head} ${k('admin.hwText.toneMapPath', { path: m[5] })}` : head;
}

/** A hardware detection text (recommendation, a method's error or note, a test's error) in the interface language. */
export function hwText(text: string): string {
  const s = text.trim();
  for (const [re, key, vars] of RULES) {
    const m = s.match(re);
    if (m) return k(key, vars(m));
  }
  const rec = s.match(RECOMMENDATION);
  return rec ? recommendation(rec) : text;
}

/**
 * The line above the results: what the test recommends, or, when nothing can convert, why not. None while the card that it recommends
 * is set aside: a line of its own says so.
 */
export const hwReason = ({ methods, recommendation: { reason } }: Pick<HwDetectReport, 'methods' | 'recommendation'>, cards?: CardAsideInfo[]): { tone: 'success' | 'danger'; text: string } | null =>
  methods.some((m) => m.recommended && hwAside(m, cards)) ? null : { tone: methods.some((m) => m.works) ? 'success' : 'danger', text: hwText(reason) };

/** A method's label: product names as they are; the CPU entry in the interface language. */
export const hwLabel = (label: string) => (label === 'Software (CPU)' ? tr('admin.sessionText.software') : label);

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
export const asideSince = (since: string, now = new Date()): string => (new Date(since).toDateString() === now.toDateString() ? formatTime(since) : `${formatDate(since)} ${formatTime(since)}`);

/** What people read about a card that is set aside. `time`: since when (asideSince). */
export function cardAsideText(c: CardAsideInfo, time: string, where: 'computer' | 'server'): string {
  const since = tr('admin.workers.cardAside', { card: c.name, time });
  return c.processor ? `${since} ${tr(where === 'server' ? 'admin.hardwareDetect.cardAsideProcessor' : 'admin.workers.cardAsideProcessor')}` : since;
}

/* ------------------------------------------------------------------ */
/* Transcoding                                                         */
/* ------------------------------------------------------------------ */

/** True when a detect result is the accelerator/device set in the form (Advanced: one of the entries). */
export function isCurrentMethod(m: HwMethodResult, t: Transcoding): boolean {
  if (t.mode === 'advanced') {
    return (t.targets ?? []).some(
      (x) => x.hwAccel === m.hwAccel && !x.workerId && (m.deviceKey && x.deviceKey ? m.deviceKey === x.deviceKey : (x.vaapiDevice ?? null) === (m.device ?? null) && (x.gpuIndex ?? null) === (m.gpuIndex ?? null)),
    );
  }
  if (m.hwAccel !== t.hwAccel) return false;
  if (m.qsvApi && m.qsvApi !== (t.qsvApi ?? 'd3d11')) return false;
  if (m.device && (m.hwAccel === 'vaapi' || m.hwAccel === 'qsv')) return m.device === t.vaapiDevice;
  if (m.gpuIndex != null) return m.gpuIndex === (t.gpuIndex ?? 0);
  return true;
}

export type DevicePatch = Pick<TranscodeTarget, 'hwAccel' | 'deviceKey' | 'vaapiDevice' | 'gpuIndex' | 'qsvApi' | 'workerId'>;
export interface DeviceOption {
  key: string;
  label: string;
  patch: DevicePatch;
}

export function deviceFromMethod(m: HwMethodResult, workerId: string | null = null): DevicePatch {
  return { hwAccel: m.hwAccel, deviceKey: m.deviceKey ?? null, vaapiDevice: m.device ?? null, gpuIndex: m.gpuIndex ?? null, ...(m.qsvApi ? { qsvApi: m.qsvApi } : {}), workerId };
}

export const optionKey = (p: Pick<TranscodeTarget, 'hwAccel' | 'deviceKey' | 'vaapiDevice' | 'gpuIndex' | 'workerId'>) =>
  [p.workerId ?? 'local', p.hwAccel, p.deviceKey ?? p.vaapiDevice ?? p.gpuIndex ?? ''].join('|');

/** The working methods of a detect report as entry devices (a remote worker's get its name as a prefix). */
export function methodOptions(report: HwDetectReport | null | undefined, workerId: string | null = null, prefix = ''): DeviceOption[] {
  return (report?.methods ?? [])
    .filter((m) => m.works)
    .map((m) => {
      const patch = deviceFromMethod(m, workerId);
      const where = [m.deviceName, m.device, m.gpuIndex != null && m.hwAccel !== 'none' ? `GPU ${m.gpuIndex}` : null].filter(Boolean).join(' · ');
      return { key: optionKey(patch), label: `${prefix}${hwLabel(m.label)}${where ? ` — ${where}` : ''}`, patch };
    });
}

export const newEntryId = () => `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A new Advanced-mode entry on a device. */
export function newTarget(patch: DevicePatch | { hwAccel: 'none' }): TranscodeTarget {
  return { id: newEntryId(), enabled: true, softwareDecode: true, onFailure: 'next', encoderProfile: 'default', ...patch } as TranscodeTarget;
}

/** The ways of balancing that Advanced mode offers, in this order. The same list as in web/src/admin/balancing.ts. */
export const BALANCING: TranscodeBalancing[] = ['automatic', 'priority', 'least-busy', 'proportional'];
/** Those of a server that doesn't say which ones it knows: it would take any other for the order of the list, without a word. */
const KNOWN_TO_ALL: readonly string[] = ['priority', 'least-busy', 'proportional'];
/** Which of them this server gets: those that it `knows` (undefined: it hasn't said), and the one that is set `now`. */
export const balancingsFor = (knows: readonly string[] | undefined, now: TranscodeBalancing): TranscodeBalancing[] =>
  BALANCING.filter((b) => b === now || (knows ?? KNOWN_TO_ALL).includes(b));

/** Number of conditions set on an entry (empty lists and "any" don't count). */
export function conditionCount(c: TranscodeTargetConditions | null | undefined): number {
  return Object.values(c ?? {}).filter((v) => (Array.isArray(v) ? v.length : v != null && v !== 'any')).length;
}

/** Select value for the preferred codec order (H.264 always last). */
export const codecOrderValue = (c: TranscodeVideoCodec[] | undefined) => [...(c ?? ['hevc', 'h264']).filter((x) => x !== 'h264'), 'h264'].join(',');

/* ------------------------------------------------------------------ */
/* Other computers                                                     */
/* ------------------------------------------------------------------ */

const USES: UseIt[] = ['auto', 'busy', 'never'];
const said = (line: Line) => ({ text: lineText(line, k, hwText), tone: line.tone });

/**
 * What the card of another computer says and offers. `transcoding`: as it is set on the page. `page`: this server's version, and all the computers in the list.
 * `hint`: what is missing before it gets films at all, or that its choice doesn't count because the list decides.
 * `notes`: how its update stands, and that it is in the list twice. `update`: whether somebody can press *Update*.
 * `uses` and `pause` come with what is sent for them, and only when the server's answer has `use` and `paused`: an older one doesn't know them, and takes a change
 * without a name for a new name, so the computer would be called "Worker". (A newer one leaves out `paused` when that computer can't be paused.)
 */
export function aboutComputer(c: TranscodeWorkerInfo, transcoding: Pick<Transcoding, 'mode' | 'targets' | 'balancing'>, page: { version?: string; all?: TranscodeWorkerInfo[] } = {}) {
  const waits = waitsFor(c, transcoding);
  const hint = waits ?? listDecides(c, transcoding);
  const update = updateLine({ ...c, serverVersion: page.version });
  return {
    lines: computerLines(c, { time: asideSince, waits }).map(said),
    notes: [...(update ? [update] : []), ...(twiceHere(c, page.all ?? []) ? [{ key: 'admin.workers.twice' }] : [])].map(said),
    update: canUpdate(c),
    hint: hint && k(hint),
    uses: c.use === undefined ? [] : USES.map((use) => ({ value: use, label: k(`admin.workers.use.${use}`), sends: { use } })),
    pause: c.paused === undefined ? null : { label: tr(c.paused ? 'admin.workers.goOn' : 'admin.workers.pause'), sends: { paused: !c.paused } },
    removeQuestion: tr(c.paired === 'approved' ? 'admin.workers.removeApproved' : 'admin.workers.removeMessage'),
  };
}

/** Another text when a computer or its hardware report is new: then the server may have put its devices on the list of Advanced mode. */
export const reportsOf = (computers: Pick<TranscodeWorkerInfo, 'id' | 'report'>[]): string => JSON.stringify(computers.map(({ id, report }) => [id, report]));

/** What the card of a computer says that asks to help. (This phone's clock can be behind the server's: what has just been asked for isn't asked for "soon".) */
export function aboutRequest(r: JoinRequest) {
  const ago = (iso: string) => relativeTime(new Date(Math.min(Date.parse(iso), Date.now())).toISOString());
  return {
    title: tr('server.notif.computerAsks', { name: r.name }),
    from: said(requestLine(r, { ago })).text,
    lines: [
      ...(r.before ? [tr('admin.workers.asks.before', { name: r.before })] : []),
      ...(r.helpsAlready ? [tr('admin.workers.asks.helpsAlready', { name: r.helpsAlready })] : []),
      ...(r.namesake ? [tr('admin.workers.asks.namesake')] : []),
      tr('admin.workers.asks.sameCode'),
    ],
    code: codeText(r.code),
  };
}

/**
 * What the page has for adding another computer. `asking`: what the server says of new computers, null: nothing yet; `askingFailed`: it hasn't answered a
 * question about them. `server`: what it says of its own updates, undefined: nothing yet.
 * `program`: Vibe Worker can be had, so this is how it is added, with `updatesAlone`, whether the others are updated by themselves: null where the page has no
 * switch for it, for a server that updates itself has that one on its Updates page. `command`: there is only the command.
 */
export function waysToAdd(asking: ComputersAsking | null, askingFailed: boolean, server: Pick<UpdateStatus, 'canSelfUpdate' | 'autoInstall'> | undefined) {
  if (asking?.out) return { program: { asking, updatesAlone: server && !server.canSelfUpdate ? server.autoInstall : null }, command: false };
  return { program: null, command: !!asking || askingFailed };
}

/** How another computer is added, once Vibe Worker can be had. `download`: it is installed on that computer, so here is its address. `lines`: who hasn't pressed Connect there yet, and who met a limit. */
export function addingComputer({ download, seen, limited }: ComputersAsking) {
  return {
    download: download
      ? { label: tr('admin.workers.join.download', { version: download.version }), url: download.url }
      : { label: tr('admin.workers.join.downloadPage'), url: RELEASES_URL },
    lines: [
      ...seen.map(({ name }): Line => ({ key: 'admin.workers.join.seen', vars: { name } })),
      ...limited.map(({ address }): Line => ({ key: 'admin.workers.join.limited', vars: { address }, tone: 'warn' })),
    ].map(said),
  };
}

const COMPUTER_ERRORS = new Map<string, MessageKey>([
  ['worker_offline', 'admin.workers.notConnected'],
  ['worker_too_old', 'admin.workers.tooOldToPause'],
  ['worker_unknown', 'admin.workers.notPaired'],
  ['worker_cant_update', 'admin.workers.update.cant'],
  ['request_approved', 'admin.workers.asks.approvedAlready'],
]);

/** Why another computer can't do what was asked of it, or isn't one any more, or can't be answered, by the server's code. null: another error, which keeps its own words. */
export function computerErrorText(e: unknown): string | null {
  const key = e instanceof ApiError ? COMPUTER_ERRORS.get(e.code) : undefined;
  return key ? tr(key) : null;
}

/** The command that starts Vibe's worker on another computer. */
export function workerCommand(serverUrl: string, key: string, windows = false): string {
  return `${windows ? 'vibe.exe' : 'vibe'} worker --server ${serverUrl.replace(/\/+$/, '')} --key ${key}`;
}

/* ------------------------------------------------------------------ */
/* Subtitles / AI                                                      */
/* ------------------------------------------------------------------ */

/** "ro, en ,fr" → ["ro","en","fr"] (lower case, no duplicates). */
export function parseLanguages(text: string): string[] {
  return Array.from(new Set(text.split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean)));
}

/** Seconds left as "≈ 40 s" / "≈ 12 min" / "≈ 1.5 h". */
export function etaText(s: number | null | undefined): string {
  if (s == null) return '';
  return s < 90 ? tr('admin.aiSettings.etaSec', { n: Math.max(1, Math.round(s)) }) : s < 5400 ? tr('admin.aiSettings.etaMin', { n: Math.round(s / 60) }) : tr('admin.aiSettings.etaHours', { n: (s / 3600).toFixed(1) });
}

/** The server's progress phase ("transcribing 3/12") in the interface language; anything unknown as sent. */
export function phaseLabel(phase: string | null | undefined): string {
  if (!phase) return '';
  const m = phase.match(/^(transcribing|translating) (\d+)\/(\d+)$/);
  if (m) return k(`admin.aiSettings.phase.${m[1]}`, { done: Number(m[2]), total: Number(m[3]) });
  const fixed: Record<string, string> = { waiting: 'waiting', 'extracting audio': 'extracting', 'finding pauses': 'pauses', 'paused (resumes in the next window)': 'paused' };
  return fixed[phase] ? k(`admin.aiSettings.phase.${fixed[phase]}`) : phase;
}

export type JobTone = 'success' | 'danger' | 'warning' | 'primary' | 'muted';
export const jobTone = (status: string): JobTone =>
  status === 'done' ? 'success' : status === 'error' ? 'danger' : status === 'skipped' ? 'warning' : status === 'running' ? 'primary' : 'muted';

/** True when a provider URL points at this machine or a private network (a hosted one sees the prompts). */
export const isLocalUrl = (url: string) => /localhost|127\.0\.0\.1|^http:\/\/(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(url);

/** Provider chain health: working, cooling down, last call failed, or idle / off. */
export function healthTone(p: { enabled: boolean }, h: AiProviderHealth | undefined, now = Date.now()): 'ok' | 'cooling' | 'error' | 'idle' {
  if (!p.enabled || !h) return 'idle';
  if (h.cooldownUntil && Date.parse(h.cooldownUntil) > now) return 'cooling';
  if (!h.ok && h.lastError) return 'error';
  return h.lastUsedAt ? 'ok' : 'idle';
}

export type ProviderGroup = 'local' | 'free' | 'paid';
export const groupLabel = (g: ProviderGroup) => (g === 'local' ? tr('admin.aiChain.local') : g === 'free' ? tr('admin.aiChain.freeTier') : tr('admin.aiChain.paid'));

export interface ProviderPreset<P> {
  id: string;
  label: string;
  group: ProviderGroup;
  note: string;
  make: () => P;
}

const newProviderId = (base: string) => `${base}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

type LlmDef = [id: string, labelKey: string, group: ProviderGroup, kind: AiLlmKind, url: string, model: string, noteKey: string];
// Same presets as the web admin (web/src/admin/aiChain.ts); model names are starting points, editable after adding.
const LLM_DEFS: LlmDef[] = [
  ['ollama', 'admin.aiChain.ollama', 'local', 'ollama', 'http://localhost:11434', 'llama3.2:3b', 'admin.aiChain.freeAndPrivateInstall'],
  ['lmstudio', 'admin.aiChain.lmStudio', 'local', 'openai', 'http://localhost:1234/v1', 'local-model', 'admin.aiChain.startTheLocalServer'],
  ['llamacpp', 'admin.aiChain.llamaCppServer', 'local', 'openai', 'http://localhost:8080/v1', 'local', 'admin.aiChain.llamaServerLlamaCpp'],
  ['localai', 'admin.aiChain.localai', 'local', 'openai', 'http://localhost:8080/v1', 'llama-3.2-3b-instruct', 'admin.aiChain.selfHostedOpenaiCompatible'],
  ['groq', 'admin.aiChain.groq', 'free', 'openai', 'https://api.groq.com/openai/v1', 'llama-3.1-8b-instant', 'admin.aiChain.veryFastFreeTier'],
  ['gemini', 'admin.aiChain.googleGeminiFreeTier', 'free', 'gemini', 'https://generativelanguage.googleapis.com', 'gemini-2.0-flash', 'admin.aiChain.freeTierViaGoogle'],
  ['openrouter', 'admin.aiChain.openrouterFreeModels', 'free', 'openai', 'https://openrouter.ai/api/v1', 'openrouter/free', 'admin.aiChain.modelsEndingInFree'],
  ['mistral', 'admin.aiChain.mistral', 'free', 'openai', 'https://api.mistral.ai/v1', 'mistral-small-latest', 'admin.aiChain.freeExperimentPlanAt'],
  ['cerebras', 'admin.aiChain.cerebras', 'free', 'openai', 'https://api.cerebras.ai/v1', 'llama3.1-8b', 'admin.aiChain.freeTierWithDaily'],
  ['openai', 'admin.aiChain.openai', 'paid', 'openai', 'https://api.openai.com/v1', 'gpt-4o-mini', 'admin.aiChain.smallModelsCostFractions'],
  ['anthropic', 'admin.aiChain.anthropic', 'paid', 'anthropic', 'https://api.anthropic.com', 'claude-haiku-5-5', 'admin.aiChain.messagesApiWithYour'],
  ['gemini-paid', 'admin.aiChain.googleGeminiPaid', 'paid', 'gemini', 'https://generativelanguage.googleapis.com', 'gemini-2.5-flash', 'admin.aiChain.aBillingEnabledGemini'],
  ['deepseek', 'admin.aiChain.deepseek', 'paid', 'openai', 'https://api.deepseek.com', 'deepseek-chat', 'admin.aiChain.payAsYouGo'],
];

export function llmPresets(): ProviderPreset<AiLlmProvider>[] {
  return LLM_DEFS.map(([id, labelKey, group, kind, url, model, noteKey]) => {
    const label = k(labelKey);
    return { id, label, group, note: k(noteKey), make: () => ({ id: newProviderId(id), name: label, kind, url, model, enabled: true, paid: group === 'paid', dailyCap: group === 'paid' ? 200 : null }) };
  });
}

type TtsDef = [id: string, labelKey: string, group: ProviderGroup, patch: Omit<AiTtsProvider, 'id' | 'name' | 'enabled'>, noteKey: string];
const TTS_DEFS: TtsDef[] = [
  ['piper', 'admin.aiChain.piperProgramOnThis', 'local', { kind: 'piper', url: '', voiceModel: '/config/voices/en_GB-alan-medium.onnx' }, 'admin.aiChain.openSourceNeuralVoices'],
  ['piper-http', 'admin.aiChain.piperHttpServer', 'local', { kind: 'piper', url: 'http://localhost:5000' }, 'admin.aiChain.pipersOwnWebServer'],
  ['kokoro', 'admin.aiChain.kokoroFastapi', 'local', { kind: 'kokoro', url: 'http://localhost:8880/v1', model: 'kokoro', voice: 'af_heart' }, 'admin.aiChain.naturalOpenSourceVoices'],
  ['openai-local', 'admin.aiChain.openaiCompatibleSelfHosted', 'local', { kind: 'openai', url: 'http://localhost:8000/v1', model: 'tts-1', voice: 'alloy' }, 'admin.aiChain.openedaiSpeechLocalaiOr'],
  ['elevenlabs', 'admin.aiChain.elevenlabs', 'paid', { kind: 'elevenlabs', url: 'https://api.elevenlabs.io', model: 'eleven_flash_v2_5', voice: '' }, 'admin.aiChain.veryNaturalVoicesSmall'],
  ['openai-tts', 'admin.aiChain.openaiSpeech', 'paid', { kind: 'openai', url: 'https://api.openai.com/v1', model: 'tts-1', voice: 'alloy' }, 'admin.aiChain.payPerCharacterHost'],
];

export function ttsPresets(): ProviderPreset<AiTtsProvider>[] {
  return TTS_DEFS.map(([id, labelKey, group, patch, noteKey]) => {
    const label = k(labelKey);
    return { id, label, group, note: k(noteKey), make: () => ({ id: newProviderId(id), name: label, enabled: true, paid: group === 'paid', dailyCap: group === 'paid' ? 300 : null, ...patch }) };
  });
}

/** Megabytes, rounded ("?" when unknown). */
export const mb = (n: number | null | undefined) => (n ? `${Math.round(n / 1048576)} MB` : '?');
