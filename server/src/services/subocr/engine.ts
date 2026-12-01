/**
 * Subtitle OCR, the programs: ffmpeg draws a bitmap subtitle track as pictures, Tesseract reads them.
 *
 *  - ffmpeg: one pass per track that never decodes the video. The subtitle stream goes through ffmpeg's sub2video
 *    (each change of what is shown becomes a frame the size of the subtitle's own canvas), premultiplied onto black,
 *    turned to grayscale and negated (black text on white), and written as PGM frames to a pipe; `showinfo` reports
 *    each frame's time. Frames are read as they come (the pipe holds ffmpeg back while Tesseract works).
 *  - Tesseract (`tesseract`): optional, from VIBE_TESSERACT or the PATH (a program is never chosen in the web settings,
 *    see config.ts). Text blocks are read in batches with one start of the program: a list file in, pages separated by
 *    form feeds out.
 * Both run at the lowest CPU priority, Tesseract on one thread.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import type { OcrEngineReport } from '@mediamax/shared';
import { config } from '../../config.js';
import { REMOTE_PROTOCOLS } from '../../util/misc.js';
import { findOnPath } from '../subtitleProviders/tools.js';
import { translator } from '../translate.js';
import type { Translate } from '../i18n/core.js';
import { cropText, encodePgm, inkBox, inkRegions, inkSignature, inkWeight, isTopRegion, ocrMargin, ocrScale, PgmStream, type Box, type GrayFrame } from './image.js';
import { splitPages } from './text.js';

/* ----------------------------------- Tesseract ----------------------------------- */

/** Tesseract: VIBE_TESSERACT (a path, or a program name on the PATH), else `tesseract` on the PATH. */
export function resolveTesseract(): string | null {
  const fromEnv = process.env.MEDIAMAX_TESSERACT;
  if (fromEnv) return fs.existsSync(fromEnv) ? fromEnv : findOnPath([fromEnv]);
  return findOnPath(['tesseract']);
}

export interface CaptureResult { ok: boolean; code: number | null; stdout: string; stderr: string; aborted: boolean }

/** Run a program at the lowest priority and collect its output; killed on timeout or abort. */
export function runCapture(bin: string, args: string[], opts: { timeoutMs: number; signal?: AbortSignal; env?: NodeJS.ProcessEnv }): Promise<CaptureResult> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let aborted = false;
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: opts.env ?? process.env });
    } catch (e) {
      resolve({ ok: false, code: null, stdout: '', stderr: (e as Error).message, aborted: false });
      return;
    }
    try {
      if (p.pid) os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW);
    } catch {
      /* not permitted: normal priority */
    }
    const kill = () => {
      aborted = true;
      p.kill('SIGKILL');
    };
    const timer = setTimeout(kill, opts.timeoutMs);
    opts.signal?.addEventListener('abort', kill, { once: true });
    p.stdout?.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
    p.stderr?.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-4000)));
    p.on('error', (e) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, stdout, stderr: e.message, aborted });
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', kill);
      resolve({ ok: code === 0 && !aborted, code, stdout, stderr, aborted });
    });
  });
}

/** One thread per Tesseract (it would otherwise use every core for a few lines of text). */
const tesseractEnv = () => ({ ...process.env, OMP_THREAD_LIMIT: '1' });

interface TesseractInfo { binary: string | null; version: string | null; languages: string[] }
let info: { at: number; value: Promise<TesseractInfo> } | null = null;

/** The program, its version and installed language data (cached for a minute; `force` checks again). */
export function tesseractInfo(force = false): Promise<TesseractInfo> {
  if (!force && info && Date.now() - info.at < 60_000) return info.value;
  const value = (async (): Promise<TesseractInfo> => {
    const binary = resolveTesseract();
    if (!binary) return { binary: null, version: null, languages: [] };
    const [v, l] = await Promise.all([
      runCapture(binary, ['--version'], { timeoutMs: 15_000 }),
      runCapture(binary, ['--list-langs'], { timeoutMs: 15_000 }),
    ]);
    // Versions print to stdout (5.x) or stderr (4.x): "tesseract 5.3.4".
    const version = /tesseract\s+v?(\d+(?:\.\d+)+)/i.exec(`${v.stdout}\n${v.stderr}`)?.[1] ?? null;
    const languages = `${l.stdout}\n${l.stderr}`.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[a-z]{3}(?:_[a-z]+)*$/i.test(s) && s !== 'osd');
    return { binary: v.ok || l.ok ? binary : null, version, languages };
  })();
  info = { at: Date.now(), value };
  return value;
}

/** Whether OCR can run, and what is missing, in the reader's language (`t`; English for logs). */
export async function ocrEngineReport(t: Translate = translator('en'), force = false): Promise<OcrEngineReport> {
  const i = await tesseractInfo(force);
  const problems: string[] = [];
  if (!i.binary) problems.push(process.env.MEDIAMAX_TESSERACT ? t('server.ocr.notFoundAt', { path: process.env.MEDIAMAX_TESSERACT }) : t('server.ocr.notInstalled'));
  else if (!i.languages.length) problems.push(t('server.ocr.noLanguages'));
  return { ready: !problems.length, binary: i.binary, version: i.version, languages: i.languages, problems };
}

/**
 * Read text blocks with Tesseract (`--psm 6`: one block of text). All pictures go through one run of the program
 * (a list file in, form-feed separated pages out); if that fails or the pages don't line up, one run per picture.
 */
export async function recognise(images: GrayFrame[], language: string, dir: string, signal?: AbortSignal, bin = resolveTesseract()): Promise<string[]> {
  if (!images.length) return [];
  if (!bin) throw new Error('Tesseract is not installed');
  fs.mkdirSync(dir, { recursive: true });
  const files = images.map((img, i) => {
    const f = path.join(dir, `block-${i}.pgm`);
    fs.writeFileSync(f, encodePgm(img));
    return f;
  });
  const args = (input: string) => [input, 'stdout', '-l', language, '--psm', '6'];
  try {
    if (files.length > 1) {
      const list = path.join(dir, 'blocks.txt');
      fs.writeFileSync(list, files.join('\n') + '\n');
      const r = await runCapture(bin, args(list), { timeoutMs: 10 * 60_000, signal, env: tesseractEnv() });
      if (r.aborted) throw new Error('stopped');
      const pages = r.ok ? splitPages(r.stdout, files.length) : null;
      if (pages) return pages;
    }
    const out: string[] = [];
    for (const f of files) {
      const r = await runCapture(bin, args(f), { timeoutMs: 2 * 60_000, signal, env: tesseractEnv() });
      if (r.aborted) throw new Error('stopped');
      if (!r.ok) throw new Error(`Tesseract failed: ${r.stderr.trim().split('\n').slice(-2).join(' ').slice(0, 300) || `exit ${r.code}`}`);
      out.push(r.stdout.replace(/\f/g, ''));
    }
    return out;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------- ffmpeg ------------------------------------ */

/**
 * ffmpeg arguments that draw one bitmap subtitle stream as grayscale PGM frames on stdout (black text on white), one
 * per change of what is shown, with `showinfo` printing each frame's time on stderr. Video and audio packets are
 * dropped by the demuxer, nothing is decoded but the subtitles. `streamIndex` null = the input's first subtitle
 * stream (a sidecar file).
 */
export function ocrExtractArgs(input: string, streamIndex: number | null): string[] {
  const args = ['-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info'];
  if (!path.isAbsolute(input)) args.push(...REMOTE_PROTOCOLS);
  if (streamIndex != null) args.push('-discard:v', 'all', '-discard:a', 'all');
  args.push('-i', input);
  const src = streamIndex != null ? `0:${streamIndex}` : '0:s:0';
  args.push(
    '-filter_complex', `[${src}]premultiply=inplace=1,format=gray,negate,showinfo[ocr]`,
    '-map', '[ocr]', '-fps_mode', 'passthrough', '-c:v', 'pgm', '-f', 'image2pipe', 'pipe:1',
  );
  return args;
}

/** `showinfo` frame lines → frame time in ms ("n:   3 pts:   2500 pts_time:2.5 …"). */
export function parseShowinfoTime(line: string): number | null {
  const m = /\bn:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(-?[\d.]+(?:e[+-]?\d+)?)/.exec(line);
  if (!m) return null;
  const s = Number(m[1]);
  return Number.isFinite(s) ? Math.round(s * 1000) : null;
}

/** One text block of a closed screen change, cut out for Tesseract. */
export interface BlockImage { image: GrayFrame; top: boolean; box: Box }
/** A screen change that has ended: its time and text blocks. */
export interface RawEvent { startMs: number; endMs: number; blocks: BlockImage[] }

/**
 * Turns frame after frame into screen changes. Repeats of the same picture (ffmpeg's heartbeat frames, a fade's
 * steps) extend the current change; the clearest frame of it is the one cut out. A blank frame ends it.
 */
export class EventCollector {
  private cur: { startMs: number; sig: Buffer; frame: GrayFrame; box: Box; weight: number } | null = null;
  private lastMs = 0;

  constructor(private readonly maxEndMs: number | null) {}

  /** Feed one frame; returns the change it closed, if any. */
  push(frame: GrayFrame, ms: number): RawEvent | null {
    // ffmpeg's last flush frame can carry a nonsense time: treat it as the end of the track.
    const valid = ms >= this.lastMs && (this.maxEndMs == null || ms <= this.maxEndMs);
    const at = valid ? ms : null;
    if (at != null) this.lastMs = at;
    const box = inkBox(frame);
    if (!box) return this.close(at);
    const sig = inkSignature(frame, box);
    if (this.cur && this.cur.sig.equals(sig)) {
      const w = inkWeight(frame, box);
      // The clearest step of a fade; the frame's pixels are copied since the pipe buffer is shared.
      if (w > this.cur.weight) Object.assign(this.cur, { frame: copyFrame(frame), weight: w });
      return null;
    }
    const closed = this.close(at);
    if (at == null) return closed;
    this.cur = { startMs: at, sig, frame: copyFrame(frame), box, weight: inkWeight(frame, box) };
    return closed;
  }

  /** End of the track: close what is still showing (at `endMs`, else 5 s after it started). */
  finish(endMs: number | null): RawEvent | null {
    return this.close(endMs);
  }

  private close(at: number | null): RawEvent | null {
    const c = this.cur;
    if (!c) return null;
    this.cur = null;
    const endMs = at != null && at > c.startMs ? at : c.startMs + 5000;
    const h = c.frame.height;
    const blocks = inkRegions(c.frame).map((box) => ({ box, top: isTopRegion(h, box), image: cropText(c.frame, box, ocrMargin(h), ocrScale(h, box)) }));
    return blocks.length ? { startMs: c.startMs, endMs, blocks } : null;
  }
}

const copyFrame = (f: GrayFrame): GrayFrame => ({ width: f.width, height: f.height, data: Uint8Array.from(f.data) });

/**
 * Read one bitmap subtitle track: `onEvent` gets each screen change once it has ended (awaited: reading pauses, and
 * ffmpeg waits, while it works). `onTime` reports how far into the film the track has been read.
 */
export async function readBitmapTrack(
  input: string, streamIndex: number | null,
  opts: { durationMs?: number | null; signal?: AbortSignal; onEvent: (e: RawEvent) => Promise<void> | void; onTime?: (ms: number) => void },
): Promise<number> {
  if (opts.signal?.aborted) throw new Error('stopped');
  const proc = spawn(config.ffmpeg, ocrExtractArgs(input, streamIndex), { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_LOW);
  } catch {
    /* normal priority */
  }
  const kill = () => proc.kill('SIGKILL');
  opts.signal?.addEventListener('abort', kill, { once: true });
  // Frame times from showinfo, in frame order; a frame may arrive on stdout before its line on stderr.
  const times: number[] = [];
  let waiting: (() => void) | null = null;
  let stderrDone = false;
  let errTail = '';
  let line = '';
  proc.stderr.on('data', (d: Buffer) => {
    const s = d.toString();
    errTail = (errTail + s).slice(-3000);
    line += s;
    let i: number;
    while ((i = line.indexOf('\n')) >= 0) {
      const t = parseShowinfoTime(line.slice(0, i));
      line = line.slice(i + 1);
      if (t != null) times.push(t);
    }
    waiting?.();
  });
  proc.stderr.on('end', () => {
    stderrDone = true;
    waiting?.();
  });
  // showinfo logs a frame before ffmpeg writes it, so its time is there at once. If it never comes (an ffmpeg that logs
  // differently), stop: waiting here would hold ffmpeg on a full pipe for ever, and guessed times would be wrong.
  const nextTime = async (): Promise<number | null> => {
    const deadline = Date.now() + 30_000;
    while (!times.length && !stderrDone) {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('ffmpeg did not report the subtitle frame times (showinfo)');
      await new Promise<void>((r) => {
        const t = setTimeout(r, left);
        waiting = () => {
          clearTimeout(t);
          r();
        };
      });
    }
    waiting = null;
    return times.shift() ?? null;
  };
  const exited = new Promise<number | null>((resolve) => {
    proc.on('error', (e) => {
      errTail += `\n${e.message}`;
      resolve(null);
    });
    proc.on('close', (code) => resolve(code));
  });
  const maxEnd = opts.durationMs ? opts.durationMs + 60_000 : null;
  const collector = new EventCollector(maxEnd);
  const pgm = new PgmStream();
  let events = 0;
  let lastMs: number | null = null;
  try {
    for await (const chunk of proc.stdout as AsyncIterable<Buffer>) {
      for (const frame of pgm.push(chunk)) {
        const ms = await nextTime();
        if (ms != null && (maxEnd == null || ms <= maxEnd)) {
          lastMs = ms;
          opts.onTime?.(ms);
        }
        const ev = collector.push(frame, ms ?? -1);
        if (ev) {
          events++;
          await opts.onEvent(ev);
        }
      }
    }
    const code = await exited;
    if (opts.signal?.aborted) throw new Error('stopped');
    if (code !== 0) throw new Error(`ffmpeg could not read the subtitle track: ${errTail.trim().split('\n').filter((l) => !/showinfo|^\s*(Stream|Input|Output|Duration|Metadata|Side data)/.test(l)).slice(-3).join(' ').slice(0, 400) || `exit ${code}`}`);
    const last = collector.finish(lastMs != null && opts.durationMs ? Math.min(opts.durationMs, lastMs + 5000) : null);
    if (last) {
      events++;
      await opts.onEvent(last);
    }
    return events;
  } finally {
    opts.signal?.removeEventListener('abort', kill);
    if (proc.exitCode == null) proc.kill('SIGKILL');
  }
}
