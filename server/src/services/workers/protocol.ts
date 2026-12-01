/**
 * Remote transcoding: the messages between the server and a worker (another computer running `vibe worker`), and the
 * two pure steps that make an ffmpeg command run there:
 *  - rewriteArgsForWorker (server): the local file input becomes an authenticated HTTP URL on this server, and the HLS
 *    output (playlist, segments, init) is uploaded back with HTTP PUT into the job folder, so the worker needs no
 *    network share, path mapping or copy of the library;
 *  - validateWorkerArgs (worker): what the worker agrees to run. ffmpeg can read and write local files, so the worker only
 *    accepts commands whose inputs and outputs are URLs on its own server (and GPU device nodes), never local paths or
 *    other protocols. Defence in depth: the worker already only takes commands from the server it was paired with.
 */
import path from 'node:path';

/** Server → worker. */
export type ServerToWorker =
  | { type: 'welcome'; workerId: string; name: string }
  | { type: 'job.start'; jobId: string; args: string[] }
  | { type: 'job.signal'; jobId: string; signal: 'SIGSTOP' | 'SIGCONT' | 'SIGKILL' | 'SIGTERM' }
  | { type: 'detect' }
  | { type: 'ping' };

/** Worker → server. The detect report is large, so it goes by HTTP POST (/workers/report), not over the socket. */
export type WorkerToServer =
  | { type: 'hello'; version: string; host: string; platform: string; arch: string; ffmpegVersion: string | null; serverUrl: string; detecting?: boolean }
  | { type: 'job.started'; jobId: string }
  | { type: 'job.stderr'; jobId: string; data: string }
  | { type: 'job.exit'; jobId: string; code: number | null; signal: string | null }
  | { type: 'job.error'; jobId: string; message: string }
  | { type: 'detecting'; running: boolean }
  | { type: 'pong' };

/** API paths under the server's base URL. */
export const WORKER_API = {
  connect: '/api/v1/workers/connect',
  report: '/api/v1/workers/report',
  media: (token: string) => `/api/v1/workers/media/${token}`,
  out: (token: string) => `/api/v1/workers/out/${token}`,
};

/** File names a worker may upload into a job folder (and the HLS muxer may delete in live mode). */
export const OUTPUT_FILE = /^(seg\d+\.(ts|m4s)|init\.mp4|ff\.m3u8)$/;

export const trimBase = (url: string) => url.replace(/\/+$/, '');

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
const DEVICE_PATH = /^(\/dev\/dri\/renderD\d+|\/dev\/video\d+|\/dev\/mpp_service)$/;
const OTHER_PROTOCOL = /(^|[=:,'"\s])(file|pipe|tcp|udp|rtmp|rtp|unix|data|concat|subfile|crypto|async|cache|ftp|sftp|smb):/i;

/**
 * Whether a worker may run this ffmpeg command for the server at \`serverUrl\`: every input and output is a URL under that
 * server's worker API (or a lavfi test source / GPU device node), and nothing names a local path or another protocol.
 * Returns the reason when it is refused.
 */
export function validateWorkerArgs(args: string[], serverUrl: string): string | null {
  const base = trimBase(serverUrl);
  const ours = (v: string) => v.startsWith(`${base}/api/v1/workers/`);
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) return 'arguments must be strings';
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const prev = args[i - 1];
    if (prev === '-i' && !ours(a) && !(args[i - 2] === 'lavfi' && args[i - 3] === '-f')) return `input is not on this server: ${a}`;
    if ((prev === '-hls_segment_filename' || prev === '-hls_fmp4_init_filename') && !ours(a) && a.includes('/')) return `output is not on this server: ${a}`;
    if (/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(a) && !DEVICE_PATH.test(a)) return `local path refused: ${a}`;
    if (/^https?:/i.test(a) && !ours(a)) return `URL is not on this server: ${a}`;
    if (OTHER_PROTOCOL.test(a)) return `protocol refused: ${a}`;
    // Filter graphs may not name files (movie=, subtitles=, ass=, sendcmd …).
    if ((prev === '-vf' || prev === '-filter_complex' || prev === '-af') && /(^|[,;\]])\s*(movie|amovie|subtitles|ass|sendcmd|asendcmd|zmq|azmq)\s*=/.test(a)) return 'filter reading files refused';
  }
  const output = args[args.length - 1];
  if (!output || !ours(output)) return 'output is not on this server';
  return null;
}
