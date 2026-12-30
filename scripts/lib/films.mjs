/**
 * Test films for the scripts: a picture that FFmpeg draws by itself, with noise, for a clean one is far easier to convert than any film.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { say } from './programs.mjs';

/** Runs a program to its end, and answers what it has written. */
export function run(command, args) {
  const r = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 26 });
  if (r.error || r.status !== 0) throw new Error(`${command} failed: ${r.error?.message ?? r.stderr.slice(-500)}`);
  return r.stdout;
}

/**
 * Makes these films in this folder, unless a file there (`note`) says that they were made this way. `converter`: as findProgram gives it. `make` gets what
 * makes one, and where it goes.
 */
export function makeOnce(converter, folder, note, made, make) {
  const done = path.join(folder, note);
  if (fs.existsSync(done) && fs.readFileSync(done, 'utf8') === made) return;
  say(`Making the films in ${folder}`);
  const file = (title, more = '') => {
    const it = path.join(folder, `${title} (2001)`, `${title} (2001)${more}.mkv`);
    fs.mkdirSync(path.dirname(it), { recursive: true });
    return it;
  };
  const ffmpeg = (...args) => run(converter('ffmpeg'), ['-hide_banner', '-v', 'error', '-nostdin', '-y', ...args]);
  const stretch = path.join(folder, 'stretch.mkv');
  /** A short stretch is encoded and then repeated without encoding it again. `marks`: a filter that is added to the picture's. */
  const film = (minutes, out, size, noise, video, sound, marks = '', rate = 24) => {
    ffmpeg('-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=${rate},noise=alls=${noise}:allf=t${marks && `,${marks}`}`, '-f', 'lavfi', '-i', 'sine=frequency=300:sample_rate=48000', '-t', '20', ...video, '-g', String(2 * rate), ...sound, stretch);
    ffmpeg('-stream_loop', String(minutes * 3 - 1), '-i', stretch, '-map', '0', '-c', 'copy', out);
  };
  make(film, file);
  fs.rmSync(stretch);
  fs.writeFileSync(done, made);
}

/** The same film once more under another name. */
export function sameFilm(file, other) {
  fs.rmSync(other, { force: true });
  try {
    fs.linkSync(file, other);
  } catch {
    fs.copyFileSync(file, other);
  }
}

export const h264 = (preset, mbits, most) => ['-c:v', 'libx264', '-preset', preset, '-pix_fmt', 'yuv420p', '-b:v', `${mbits}M`, '-maxrate', `${most}M`, '-bufsize', `${2 * mbits}M`];
export const surround = ['-c:a', 'ac3', '-ac', '6', '-b:a', '448k'];
