/**
 * `vibe worker --server <url> --key <key>`: run this program as a remote transcoding worker instead of a server.
 * Imported first by index.ts so the worker gets its own data folder (its detect report and settings) before config.ts
 * reads the environment: a worker on a computer that also runs a Vibe server must never open that server's database.
 */
import os from 'node:os';
import path from 'node:path';

const at = process.argv.indexOf('worker');
/** argv[1] for `node index.js worker`, argv[1] or [2] for the packaged program (Node SEA repeats the executable). */
export const WORKER_MODE = at >= 1 && at <= 2;
const workerArgv = WORKER_MODE ? process.argv.slice(at + 1) : [];

/** `--name value` from the worker's arguments. */
export const workerOption = (name: string): string | undefined => {
  const i = workerArgv.indexOf(`--${name}`);
  return i >= 0 ? workerArgv[i + 1] : undefined;
};

if (WORKER_MODE) {
  const data = path.resolve(workerOption('data') ?? process.env.VIBE_WORKER_DATA ?? path.join(os.homedir(), '.vibe-worker'));
  // The server's own places, under each name that a setting can have.
  for (const p of ['VIBE_', 'KINORA_', 'MEDIAMAX_']) for (const place of ['DATA', 'DB', 'TRANSCODE_DIR', 'LOG_DIR']) delete process.env[p + place];
  // VIBE_* wins over KINORA_* and MEDIAMAX_* (env.ts): set the newest name, and the old one the rest of the code reads.
  for (const p of ['VIBE_', 'MEDIAMAX_']) {
    process.env[`${p}DATA`] = data;
    // Only the server's own background detection is off (autoDetectEnabled): a worker looks at its cards by itself (main.ts).
    process.env[`${p}NO_HWDETECT`] = '1';
  }
  const ffmpeg = workerOption('ffmpeg');
  if (ffmpeg) for (const p of ['VIBE_', 'MEDIAMAX_']) process.env[`${p}FFMPEG`] = ffmpeg;
}
