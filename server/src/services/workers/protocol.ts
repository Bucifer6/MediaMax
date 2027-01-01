/**
 * Remote transcoding: the messages between the server and a worker (another computer running `vibe worker`), and the
 * pure steps that make an ffmpeg command run there:
 *  - rewriteArgsForWorker (server): the local file input becomes an authenticated HTTP URL on this server, and the HLS
 *    output (playlist, segments, init) is uploaded back with HTTP PUT into the job folder, so the worker needs no
 *    network share, path mapping or copy of the library;
 *  - validateWorkerArgs (worker): what the worker agrees to run. ffmpeg can read and write local files, so the worker only
 *    accepts commands whose inputs and outputs are URLs on its own server (and GPU device nodes), never local paths or
 *    other protocols. Defence in depth: the worker already only takes commands from the server it was paired with;
 *  - withCudaIndex, throughRelay and withInputProtocols (worker): what it puts into a command it has agreed to.
 */
import path from 'node:path';
import type { HwAccel, HwDetectReport } from '@mediamax/shared';
import { trimTrailingSlashes } from '../../util/misc.js';
import type { UpdateState } from '../../worker/update.js';
import { vendorFromName } from '../hwaccel.js';

/** What becomes of a run that a worker still had when it came back: it goes on, stands still (its film has enough for now) or ends. */
export interface RunAnswer { jobId: string; do: 'keep' | 'pause' | 'end' }

/** One card, by the names that its computer's own hardware report has for it. */
export interface NamedCard { hwAccel: HwAccel; deviceKey: string }

/**
 * How a worker's computer is doing, as far as the worker can tell. `paused`: somebody has paused it, there or in Admin. `battery`: it runs
 * on that. `inUse`: somebody is at it, which counts when it converts `onlyWhenUnused`. `fullScreen`: a game or a film fills its screen.
 * `free`: what other programs leave of its processor, 0 to 1. `freeMemory`: in bytes. null: it can't tell.
 */
export interface GuestState {
  paused: boolean;
  battery: boolean;
  inUse: boolean;
  onlyWhenUnused: boolean;
  fullScreen: boolean;
  free: number | null;
  freeMemory: number | null;
}

/**
 * What an approved computer is told of itself and of this server, for the page there: right after the welcome, and whenever something of it is new.
 * `name`: its own, as it is called here; `server` and `version`: the server's. `films`: how many it has to convert. `othersHaveCard`: another machine has a
 * graphics card that converts films. `update`: the version that it is to have, and what that waits for; null: there is none for it.
 */
export interface About {
  type: 'about'; name: string; server: string; version: string; films: number; othersHaveCard: boolean; update: { to: string; waits: 'films' | 'admin' | null } | null;
}

/** Server → worker. */
export type ServerToWorker =
  /**
   * The answer to `link`, on the line of an approved computer (proof.ts). `address`: where the worker has reached this server (addressOf). `state`: what the
   * worker's key is to it. `proof`: the server has signed all that the two have said, and this with it (serverSays). After any other state than `known` the
   * line ends.
   */
  | { type: 'server'; v: number; id: string; key: string; nonce: string; address: string; state: 'known' | 'unknown' | 'removed'; proof: string }
  /**
   * The answer to the hello on every line. `partReports`: this server takes reports from the middle of a hardware test. Older ones
   * don't say, and don't. `runs`: an answer for each run that the hello has named, so an empty list for an empty one. Missing: an
   * older server, for which every run ends with the line, or a hello without `runs`, or with a list that isn't taken (WorkerToServer).
   */
  | { type: 'welcome'; workerId: string; name: string; partReports?: true; runs?: RunAnswer[] }
  | { type: 'job.start'; jobId: string; args: string[] }
  /** `atWork`: something of the run has arrived, so its source is open. Older servers don't say. */
  | { type: 'job.signal'; jobId: string; signal: 'SIGSTOP' | 'SIGCONT' | 'SIGKILL' | 'SIGTERM'; atWork?: boolean }
  /**
   * Detect hardware. `card`: only try whether this one works, and answer with `card.tested`. (For a worker whose hello has `cardTests`.
   * An older one doesn't know it, and runs its whole test.)
   */
  | { type: 'detect'; card?: NamedCard }
  /** Somebody has paused this worker in Admin, or lets it go on. It keeps that and answers with `guest`. (Older ones don't know it, and don't.) */
  | { type: 'pause'; on: boolean }
  /** The ticket that the worker has asked for. */
  | { type: 'ticket'; for: TicketFor; ticket: string }
  /**
   * Test how fast this line is (line.ts), unless something is converted there just now, and answer with `line.tested`. (Older ones don't know it, and
   * don't.)
   */
  | { type: 'line.test' }
  /**
   * Measure anew how fast these devices are (their keys, as in the worker's report), as soon as nothing is converted there; the next report says it. (Older
   * ones don't know it, and don't.)
   */
  | { type: 'speeds.test'; devices: string[] }
  /**
   * An administrator has removed this computer, and its line is about to be cut. Only for one that was approved. (This word isn't signed, so it is only a
   * reason to ask this server again at once: what it answers then is.)
   */
  | { type: 'removed' }
  /** Only for an approved computer. */
  | About
  /**
   * Only for Vibe Worker, and after its `about`: it is to come to this version, which is the server's own. `install`: now, for nothing is converted there; else it
   * is only fetched. `byHand`: somebody has pressed it, so an earlier failure doesn't count. (worker/update.ts)
   */
  | { type: 'update'; version: string; install: boolean; byHand?: true }
  | { type: 'ping' };

/** What a ticket is for: a test of the network between the two, or a hardware report from a worker that has no key for that. */
export type TicketFor = 'network' | 'report';

/** Worker → server. The detect report is large, so it goes by HTTP POST (/workers/report), not over the socket. */
export type WorkerToServer =
  /** The first word of an approved computer (WORKER_API.link), before its hello: its public key and a new random number (proof.ts). */
  | { type: 'link'; v: number; key: string; nonce: string }
  /**
   * `key`: of a worker by command. `proof`: of an approved computer instead, which has signed what the two have said, and its `startId` (workerSays). That one
   * has to say `startId`, `oneAddress` and `port`.
   * `runs`: this worker's runs go on while its line is gone, and these (their `jobId`) it still has, also those whose converter has
   * ended meanwhile. Missing: an older worker, whose runs all end with the line.
   * `startId`: another one at each start of the program, the same when it only connects again. `cardTests`: it can test a single card.
   * `guest`: how its computer is doing. Missing: an older worker, of which that isn't known.
   * `oneAddress`: all it asks for its runs comes from the address that this line has at its computer. The exception: when a request can't go
   * out from that one, the system chooses the address for some seconds (relay.ts `withoutMs`). Older ones always leave it to the system.
   * When this line comes from the home network, the server gives a run's film to that address only, and takes its uploads only from there
   * (registry.ts jobAccess). To any other one it says "not now", so that a run gets over those seconds.
   * `port`: the one that this line has at its computer. When the server sees another one, somebody stands between them (routes/workers.ts).
   * `selfUpdate`: it comes to another version by itself when it is asked to (`update`). Only Vibe Worker says so, and only where its task that updates is there.
   */
  | { type: 'hello'; version: string; host: string; platform: string; arch: string; ffmpegVersion: string | null; serverUrl: string; detecting?: boolean; key?: string; runs?: string[]; startId?: string; cardTests?: boolean; guest?: GuestState; oneAddress?: true; port?: number; proof?: string; selfUpdate?: true }
  | { type: 'job.started'; jobId: string }
  /**
   * What its converter says. After `keep` and `pause` its last words come once more, since nobody knows what of them has arrived: always
   * LAST_WORDS characters, with empty lines before them if need be, so that they take the place of what the server has of them.
   * `again`: this is only said again after a break (here and in `job.alive`). It counts for what it says, but isn't a sign of life: that is
   * only what is new.
   */
  | { type: 'job.stderr'; jobId: string; data: string; again?: true }
  | { type: 'job.exit'; jobId: string; code: number | null; signal: string | null }
  | { type: 'job.error'; jobId: string; message: string }
  /**
   * The run is at work, and what it waits for at present, if the worker can tell. Older ones never say so. The server forgets what a run
   * waits for when its line goes, so after `keep` and `pause` the worker says that `again`, unless it can't tell or the run is over.
   */
  | { type: 'job.alive'; jobId: string; waitsFor: 'network' | 'converter' | null; again?: true }
  /** What the hello has said about its computer has changed, or this answers `pause`. */
  | { type: 'guest'; guest: GuestState }
  /**
   * The worker leaves on purpose, and is about to close its line. Older ones only close it. `why`: its computer goes to sleep or is shut
   * down, or the worker is updated or stopped. Missing: an older worker.
   */
  | { type: 'goodbye'; why?: 'sleep' | 'shutdown' | 'update' | 'stop' }
  /**
   * How far it is with the version that `update` has asked for. `offline`: it couldn't fetch it, and tries again by itself: it can't reach the
   * place of the release, or the task on that computer that updates didn't start or said nothing. (Older servers don't take that word, and show it as still at it.)
   * `message`: what went wrong, for the log, and with `offline` for Admin: it tells which of these it was.
   */
  | { type: 'update.state'; state: UpdateState; message?: string }
  /** An approved computer leaves for good: the server forgets it, as if an administrator had removed it. */
  | { type: 'leaves' }
  | { type: 'detecting'; running: boolean }
  /** What has come of the test of one card. 'busy': it couldn't be tried just now. */
  | { type: 'card.tested'; card: NamedCard; result: 'works' | 'fails' | 'busy'; error: string | null }
  /**
   * It wants a ticket (tickets.ts) for one request that is no run's (TicketFor). The answer is a `ticket` too, for the same, and
   * the worker sends that in the header `x-worker-ticket`, never in an address. Older servers don't answer.
   */
  | { type: 'ticket'; for: TicketFor }
  /**
   * What has come of the test of its line, in Mbit/s: `down` from the server, as this worker has counted it, `up` to it, as the server has. null: that
   * way couldn't be measured. Both null: the test was broken off by a run, or couldn't be just now.
   */
  | { type: 'line.tested'; down: number | null; up: number | null }
  | { type: 'pong' };

export type Hello = Extract<WorkerToServer, { type: 'hello' }>;

/** API paths under the server's base URL. */
export const WORKER_API = {
  /** The line of a worker that was paired by the command, and that of an approved computer. */
  connect: '/api/v1/workers/connect',
  link: '/api/v1/workers/link',
  /** Where a computer asks to join (routes/workerJoining.ts). */
  pair: '/api/v1/workers/pair',
  report: '/api/v1/workers/report',
  media: (token: string) => `/api/v1/workers/media/${token}`,
  out: (token: string) => `/api/v1/workers/out/${token}`,
  /** Both ways of a test of the line: GET and PUT, each with a ticket. */
  line: '/api/v1/workers/line',
};

/** File names a worker may upload into a job folder (and the HLS muxer may delete in live mode). */
export const OUTPUT_FILE = /^(seg\d+\.(ts|m4s)|init\.mp4|ff\.m3u8)$/;
/** So many characters, from the end, the server keeps of what a converter says. A worker keeps as many, to say them again after a break. */
export const LAST_WORDS = 4000;
/** Largest segment a worker may upload (at 4K and a high bitrate one is tens of MB). */
export const MAX_UPLOAD = 512 * 1024 * 1024;
/** Largest playlist or stream header: they are read as a whole. (The list of a film of 3 hours has some hundred KB, a header a few.) */
const MAX_SMALL_UPLOAD = 4 * 1024 * 1024;
/** How many bytes the server takes of an upload with this name (OUTPUT_FILE). */
export const uploadLimit = (file: string): number => (file.startsWith('seg') ? MAX_UPLOAD : MAX_SMALL_UPLOAD);

export const trimBase = (url: string) => trimTrailingSlashes(url);

/**
 * An ffmpeg command built for this server's job folder, turned into one that runs on a worker: the input file is read
 * from `${base}/api/v1/workers/media/<token>`, and the playlist, segments and fMP4 init are written with HTTP PUT to
 * `${base}/api/v1/workers/out/<token>/`. \`temp_file\` is dropped (it renames, which HTTP can't do; the server writes
 * each upload atomically instead).
 */
export function rewriteArgsForWorker(args: string[], o: { input: string; outDir: string; base: string; token: string }): string[] {
  const base = trimBase(o.base);
  const media = `${base}${WORKER_API.media(o.token)}`;
  const up = `${base}${WORKER_API.out(o.token)}`;
  const out = [...args];
  const inside = (p: string) => path.dirname(p) === o.outDir || path.dirname(p) === path.resolve(o.outDir);
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i] === '-i' && out[i + 1] === o.input) out[i + 1] = media;
    else if (out[i] === '-hls_segment_filename' && inside(out[i + 1])) out[i + 1] = `${up}/${path.basename(out[i + 1])}`;
    else if (out[i] === '-hls_flags') out[i + 1] = out[i + 1].split('+').filter((f) => f !== 'temp_file').join('+');
  }
  const last = out.length - 1;
  if (inside(out[last])) {
    out.splice(last, 1, '-method', 'PUT', `${up}/${path.basename(out[last])}`);
  }
  return out;
}

/** Device nodes a hardware command may name. */
const DEVICE_PATH = /^\/dev\/(dri\/renderD\d+|video\d+|mpp_service)$/;
/** HLS muxer flags the transcoder writes (temp_file is dropped by rewriteArgsForWorker, but harmless over HTTP). */
const HLS_FLAGS = new Set(['independent_segments', 'delete_segments', 'omit_endlist', 'temp_file']);

/** Options without a value. */
const FLAGS = new Set(['-hide_banner', '-nostdin', '-y', '-sn', '-dn']);
/**
 * Options that take a value, with the values allowed (a pattern, or a check). These are exactly the options buildArgs
 * produces for a job a worker may run (remoteEligible: a local file, VOD, no text-subtitle file).
 */
const word = /^[\w.:+-]{1,64}$/;
const VALUE_OPTIONS: Record<string, RegExp | ((v: string) => boolean)> = {
  '-loglevel': /^(error|warning|info|quiet)$/,
  // type=name:<index or device node>, or type=name@<another device's name>. Never a bare word: VA-API reads one as a path.
  '-init_hw_device': (v) => /^\w+=\w+(:\d{1,2}|@\w+)$/.test(v) || DEVICE_PATH.test(v.replace(/^\w+=\w+:/, '')),
  '-filter_hw_device': /^\w{1,16}$/,
  '-hwaccel': /^\w{1,16}$/,
  '-hwaccel_device': (v) => /^\w{1,16}$/.test(v) || DEVICE_PATH.test(v),
  '-hwaccel_output_format': /^\w{1,16}$/,
  '-ss': /^\d+(\.\d+)?$/,
  '-map': /^(\[\w+\]|0:[\w:]+\??)$/,
  '-map_metadata': /^-?\d+$/,
  '-map_chapters': /^-?\d+$/,
  '-c:v': word, '-c:a': word, '-tag:v': word, '-profile:v': word, '-level': word, '-preset': word, '-tune': word,
  '-threads': /^\d+$/, '-forced-idr': /^\d$/, '-forced_idr': /^\d$/, '-low_power': /^\d$/, '-async_depth': /^\d+$/,
  '-usage': word, '-quality': word, '-rc': word, '-rc_mode': word,
  '-x265-params': /^log-level=error$/,
  '-b:v': /^\d+k$/, '-maxrate': /^\d+k$/, '-bufsize': /^\d+k$/, '-b:a': /^\d+k$/,
  '-force_key_frames': /^expr:gte\(t,n_forced\*[\d.]+\)$/,
  '-sc_threshold': /^\d+$/, '-g': /^\d+$/, '-keyint_min': /^\d+$/,
  // Copied DTS sound: its core, and no other filter.
  '-bsf:a': /^dca_core$/,
  '-strict': /^-?\d+$/, '-copypriorss:a': /^\d$/, '-ac': /^\d+$/, '-ar': /^\d+$/,
  '-output_ts_offset': /^\d+(\.\d+)?$/, '-max_muxing_queue_size': /^\d+$/,
  '-hls_segment_options': /^movflags=\+frag_discont$/,
  '-f': /^hls$/, '-hls_time': /^\d+$/, '-hls_segment_type': /^(mpegts|fmp4)$/, '-hls_fmp4_init_filename': /^init\.mp4$/,
  '-start_number': /^\d+$/, '-hls_list_size': /^\d+$/, '-hls_playlist_type': /^(event|vod)$/, '-method': /^PUT$/,
  '-hls_flags': (v) => v.split('+').every((f) => HLS_FLAGS.has(f)),
  // Checked below: the one input, the segment pattern and the filter graphs.
  '-i': () => true, '-hls_segment_filename': () => true, '-vf': () => true, '-af': () => true, '-filter_complex': () => true,
};
/** An option of the allow-list: own keys only, so names like \`constructor\` or \`__proto__\` never match inherited members. */
const optionCheck = (a: string) => (Object.hasOwn(VALUE_OPTIONS, a) ? VALUE_OPTIONS[a] : undefined);
/** Longest argument accepted (the longest real filter graph is a few hundred characters). */
const MAX_ARG = 4096;

/** Filters the pipeline builders use (video: scaling, tone-mapping, deinterlacing, GPU upload, subtitle overlay; audio plan). */
const FILTERS = new Set([
  'scale', 'scale_vaapi', 'scale_qsv', 'scale_cuda', 'scale_rkrga', 'format', 'hwupload', 'hwupload_cuda', 'hwmap', 'hwdownload',
  'zscale', 'tonemap', 'tonemap_vaapi', 'tonemap_opencl', 'tonemap_cuda', 'libplacebo', 'vpp_qsv', 'deinterlace_vaapi', 'yadif_cuda',
  'bwdif', 'bwdif_cuda', 'overlay', 'overlay_vaapi', 'overlay_qsv', 'overlay_cuda', 'setpts', 'fps',
  'aformat', 'pan', 'equalizer', 'acompressor', 'loudnorm', 'aresample', 'alimiter', 'adelay', 'atrim', 'asetpts',
]);
/** Filter options that name files or load code (libplacebo custom shaders and the like). */
const FILE_OPTION = /(^|[=:])\w*(file|path|shader|model|lib|dir)\w*=/i;

/**
 * Characters the pipeline's filter graphs are written with. No quotes or backslashes: with ffmpeg's escaping, a quoted
 * or escaped "[" is plain text to ffmpeg but a label start to the scan below, which would then skip the filters between
 * it and the next "]". A graph that uses them is refused rather than parsed.
 */
const GRAPH_CHARS = /^[\w()*+,\-./:;=[\]|]*$/;

/** Why a filter graph is refused, or null: only known filters, no file-naming options. */
function badFilterGraph(graph: string): string | null {
  if (!GRAPH_CHARS.test(graph)) return 'filter graph refused: quoting or characters the pipeline never writes';
  if (graph.includes('..')) return 'filter graph refused: names a path';
  // ffmpeg 7+ loads an option's value from a file when the option name starts with "/" (scale=/w=<file>).
  if (/(^|[=:,;[\]])\//.test(graph)) return 'filter graph refused: an option read from a file';
  // Labels: "[" up to the next "]" with no "[" inside, so a run of "[" can't make the scan quadratic.
  for (const chunk of graph.replace(/\[[^\][]*\]/g, '').split(/[,;]/)) {
    const c = chunk.trim();
    if (!c) continue;
    const name = c.split('=')[0];
    if (!FILTERS.has(name)) return `filter refused: ${name}`;
    // The options only: the name "libplacebo" itself contains "lib".
    if (FILE_OPTION.test(c.slice(name.length))) return `filter option refused: ${c}`;
  }
  return null;
}

/**
 * Whether a worker may run this ffmpeg command for the server at `serverUrl`. Strict allow-list: only the options
 * buildArgs produces for a remote job, each with the values it can have; exactly one input (a media URL of this server's
 * worker API), and exactly one output, the last argument (an upload URL there); filter graphs only use the pipeline's
 * filters. Nothing else can name a file, so a compromised server can't make the worker read, write or load local files.
 * Returns the reason when it is refused.
 */
export function validateWorkerArgs(args: string[], serverUrl: string): string | null {
  const base = trimBase(serverUrl);
  const media = `${base}/api/v1/workers/media/`;
  const out = `${base}/api/v1/workers/out/`;
  const ours = (v: string, prefix: string) => v.startsWith(prefix) && /^[\w-]+(\/[\w%.-]+)?$/.test(v.slice(prefix.length)) && !v.includes('..');
  if (!Array.isArray(args) || args.length < 3 || args.length > 200 || !args.every((a) => typeof a === 'string' && a.length <= MAX_ARG)) return 'arguments must be strings of a sensible length';
  let inputs = 0;
  const last = args.length - 1;
  for (let i = 0; i < last; i++) {
    const a = args[i];
    if (FLAGS.has(a)) continue;
    const check = optionCheck(a);
    if (!check) return a.startsWith('-') ? `option refused: ${a}` : `unexpected argument: ${a}`;
    const v = args[++i];
    if (v === undefined || i >= last) return `${a} needs a value`;
    if (typeof check === 'function' ? !check(v) : !check.test(v)) return `value refused for ${a}: ${v}`;
    if (a === '-i') {
      inputs++;
      if (!ours(v, media)) return `input is not on this server: ${v}`;
    }
    if (a === '-hls_segment_filename' && !ours(v, out)) return `output is not on this server: ${v}`;
    if ((a === '-vf' || a === '-af' || a === '-filter_complex') && badFilterGraph(v)) return badFilterGraph(v);
  }
  if (inputs !== 1) return 'exactly one input expected';
  if (!ours(args[last], out)) return 'output is not on this server';
  return null;
}

/**
 * A checked command with NVIDIA's own number for its card. The server names a card by its place among all graphics cards of
 * the computer (gpuIndex). On Windows NVIDIA counts only its own, and the worker has tried those numbers: `report` is what
 * its last hardware detection has found. A card that isn't in there, or has no such number, keeps the one it came with. So
 * does a virtual display (a card of unknown maker that didn't pass): the number it was tried with is no card of NVIDIA's.
 */
export function withCudaIndex(args: string[], report: HwDetectReport | null): string[] {
  return args.map((value, i) => {
    const place = args[i - 1] === '-init_hw_device' ? /^cuda=cu:(\d+)$/.exec(value)?.[1] : undefined;
    if (place === undefined) return value;
    const card = report?.methods.find((m) => m.hwAccel === 'nvenc' && m.gpuIndex === Number(place));
    if (card?.cudaIndex === undefined || (!card.works && vendorFromName(card.deviceName ?? '') === 'unknown')) return value;
    return `cuda=cu:${card.cudaIndex}`;
  });
}

/**
 * A checked command with the input limited to HTTP(S): what the server returns for the media URL can't make ffmpeg
 * open local files or other protocols (an HLS playlist or concat list naming file: URLs, for instance).
 */
export function withInputProtocols(args: string[]): string[] {
  const i = args.indexOf('-i');
  return i < 0 ? args : [...args.slice(0, i), '-protocol_whitelist', 'http,https,tcp,tls,httpproxy', ...args.slice(i)];
}

/**
 * A command that validateWorkerArgs has passed for this `server`, with its film and its uploads at the worker's own relay
 * (worker/relay.ts) instead. That changes the value after -i, the one after -hls_segment_filename and the last argument: no other one
 * can be such an address. They are known by that and not by their places, since an option can have "-i" for its value, and what the check
 * has passed must stay as it is. `media` and `out`: the tokens in the addresses, by which the relay knows the run.
 */
export function throughRelay(args: string[], server: string, relay: string): { args: string[]; media: string; out: string } {
  const base = trimBase(server);
  const [media, out] = [base + WORKER_API.media(''), base + WORKER_API.out('')];
  const token = (prefix: string) => args.find((a) => a.startsWith(prefix))!.slice(prefix.length).split('/')[0];
  return { args: args.map((a) => (a.startsWith(media) || a.startsWith(out) ? relay + a.slice(base.length) : a)), media: token(media), out: token(out) };
}
